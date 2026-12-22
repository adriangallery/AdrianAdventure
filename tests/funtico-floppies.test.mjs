// F12.8 (plan FUNTICO_ADVENTURE): disquetes de la mochila de Funtico en la Campaign (src/funtico/campaign/floppies.ts),
// el gancho neutro de objetos y que sus efectos no abren nada de la historia.  npm run test:funtico
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const F = await import('../src/funtico/campaign/floppies.ts');
const I = await import('../src/platform/ItemText.ts');
const B = await import('../src/funtico/FunticoBridge.ts');
const S = await import('../src/systems/SaveSlots.ts');

const kv = () => { const d = {}; return { d, getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = String(v); }, removeItem: (k) => { delete d[k]; } }; };
const item = (id) => ({ id, name: id, icon: null, fromNFT: false });
const state = (...ids) => ({ currentScene: 'basement', flags: { found_floppy: true }, inventory: ids.map(item), savedAt: 1 });
const own = (gameItemId, count) => ({ gameItemId, count });

test('interruptor: apagado por defecto; las pruebas solo con mock=1 y qa=1', () => {
  for (const v of [undefined, '', '0', 'false', 'off', null]) assert.equal(F.itemsEnabled(v), false, String(v));
  for (const v of ['1', 'true', ' ON ']) assert.equal(F.itemsEnabled(v), true, v);
  assert.equal(F.qaFloppies('?mock=1&qa=1&floppies=3'), 3);
  assert.equal(F.qaFloppies('?mock=1&qa=1&floppies=0'), 0);
  assert.equal(F.qaFloppies('?mock=1&qa=1&floppies=fail'), 'fail');
  for (const q of ['', '?mock=1&qa=1', '?floppies=3', '?qa=1&floppies=3', '?token=x&qa=1&floppies=3', '?mock=1&qa=1&floppies=-1', '?mock=1&qa=1&floppies=x']) {
    assert.equal(F.qaFloppies(q), null, q);
  }
});

test('contar: 0, 1 y N; solo nuestro ítem; una cantidad rara no cuenta', () => {
  const k = F.FLOPPY_GAME_ITEM_ID;
  assert.equal(F.countFloppies([]), 0);
  assert.equal(F.countFloppies([own(k, 1)]), 1);
  assert.equal(F.countFloppies([own('otro', 9), own(null, 4), own(k, 5), own(k, 2)]), 7);
  for (const c of [0, -3, 1.5, NaN, '4', null, undefined]) assert.equal(F.countFloppies([own(k, c)]), 0, String(c));
});

test('la lectura que falla, lanza, devuelve basura o no contesta → 0 y registrado', async () => {
  const logs = [];
  const log = (m) => logs.push(m);
  assert.equal(await F.readFloppies(async () => ({ ok: false, error: { code: 'network', message: 'x' } }), log), 0);
  assert.equal(await F.readFloppies(async () => { throw new Error('boom'); }, log), 0);
  assert.equal(await F.readFloppies(async () => ({ ok: true, value: null }), log), 0);
  assert.equal(await F.readFloppies(() => new Promise(() => {}), log, 20), 0);
  assert.equal(logs.length, 4);
  assert.match(logs[0], /network/); assert.match(logs[1], /boom/); assert.match(logs[3], /timeout/);
  assert.equal(await F.readFloppies(async () => ({ ok: true, value: [own(F.FLOPPY_GAME_ITEM_ID, 2)] }), log), 2);
  assert.equal(logs.length, 4);
});

test('puente simulado: vacía sin parámetro, N con él, y el fallo como error del puente', async () => {
  const bridge = async (search) => { const b = B.createBridge({ search, storage: kv() }); await b.init(); return b; };
  assert.deepEqual(await (await bridge('?mock=1&qa=1')).getInventory(), { ok: true, value: [] });
  assert.deepEqual(await (await bridge('?mock=1&qa=1&floppies=4')).getInventory(), { ok: true, value: [own(F.FLOPPY_GAME_ITEM_ID, 4)] });
  const r = await (await bridge('?mock=1&qa=1&floppies=fail')).getInventory();
  assert.equal(r.ok, false); assert.equal(r.error.code, 'network');
});

test('guardar no escribe el disquete; leer lo pone una vez; el de la historia no se toca', () => {
  const base = kv();
  let name = 'Lab Floppies x3';
  const store = F.floppySaveStore(base, () => name);
  const game = state('ledger', 'floppy_box', 'floppy_disk');
  // el guardado verificado del juego (relee y compara) da por bueno lo escrito
  assert.equal(S.writeSlotVerified(store, 0, game, 'Basement', 5).ok, true);
  assert.ok(!base.d[S.SAVE_KEY].includes('floppy_box'));
  const inv = () => S.readSlots(store)[0].state.inventory.map((i) => i.id);
  assert.deepEqual(inv(), ['ledger', 'floppy_disk', 'floppy_box']);
  for (let i = 2; i < 5; i++) assert.equal(S.writeSlotVerified(store, i % 3, S.readSlots(store)[0].state, 'Basement', 5 + i).ok, true);
  assert.deepEqual(inv(), ['ledger', 'floppy_disk', 'floppy_box']);
  name = null; // ya no lo tiene (o aún no se sabe)
  assert.deepEqual(inv(), ['ledger', 'floppy_disk']);
  assert.equal(S.writeSlotVerified(store, 0, state('ledger'), 'Basement', 9).ok, true);
});

test('almacén: lo que no son partidas pasa igual', () => {
  const base = kv();
  const store = F.floppySaveStore(base, () => 'x');
  assert.equal(store.getItem('nada'), null);
  for (const raw of ['no json', 'null', '3', '{"0":null}', '{"0":{"state":{}}}']) { base.d.k = raw; assert.equal(store.getItem('k'), raw); }
  store.removeItem('k'); assert.equal(store.getItem('k'), null);
});

test('gancho neutro: sin instalar no hay textos ni puertas; un texto roto vuelve al del juego', () => {
  I.setItemTexts(null);
  assert.equal(I.itemText('floppy_box', 'LOOK'), null);
  assert.equal(I.itemText('constructor', 'LOOK'), null);
  assert.equal(I.itemGate('floppy_box', 'hs_main_computer', () => false), null);
  I.setItemTexts({ a: { look: () => 'hola', verbs: { OPEN: () => { throw new Error('x'); } } } });
  assert.equal(I.itemText('a', 'LOOK'), 'hola');
  assert.equal(I.itemText('a', 'OPEN'), null);
  assert.equal(I.itemText('a', 'PUSH'), null);
  assert.equal(I.itemText('b', 'LOOK'), null);
  I.setItemTexts(null);
});

// ─── La historia ───

const scenes = Object.fromEntries(readdirSync('assets/scenes', { withFileTypes: true }).filter((d) => d.isDirectory())
  .flatMap((d) => { try { return [[d.name, JSON.parse(readFileSync(`assets/scenes/${d.name}/scene.json`, 'utf8'))]]; } catch { return []; } }));
const walk = (o, fn) => { if (o && typeof o === 'object') { fn(o); for (const v of Object.values(o)) walk(v, fn); } };
const says = (o) => { const out = new Set(); walk(o, (x) => { if (x.op === 'say') out.add(`${x.screen ?? ''}|${x.text}`); }); return out; };

test('puertas: CRT del sótano y monitor de la sala esperan a la historia, con frases que el juego ya tiene', () => {
  const g = (hs, ...on) => F.floppyGate(hs, (f) => on.includes(f));
  const basement = says(scenes.basement);
  const room = says(scenes.treatment_room);
  const line = (r) => { assert.equal(r.length, 1); return `${r[0].screen ?? ''}|${r[0].text}`; };
  assert.ok(basement.has(line(g('hs_main_computer'))));
  assert.ok(basement.has(line(g('hs_main_computer', 'crt_powered'))));
  assert.equal(g('hs_main_computer', 'crt_powered', 'computer_unlocked'), null);
  assert.ok(room.has(line(g('hs_monitor'))));
  assert.ok(room.has(line(g('hs_monitor', 'monitor_revealed', 'pzbot_off'))));
  assert.equal(g('hs_monitor', 'monitor_revealed'), null);
  for (const hs of ['hs_monitor_desk', 'hs_desk', 'hs_computer', 'hs_reception_computer']) assert.equal(g(hs), null, hs);
});

test('los efectos del disquete no dan objetos, no cambian de escena y sus flags no abren nada', () => {
  const combos = Object.entries(scenes).flatMap(([s, d]) => (d.combos ?? []).filter((c) => c.items.includes(F.FLOPPY_ITEM)).map((c) => ({ s, c })));
  assert.equal(combos.length, 6);
  const flags = new Set();
  const ok = new Set(['say', 'setFlag', 'ifFlag', 'achievement', 'playSound']);
  for (const { s, c } of combos) walk(c.script, (o) => {
    if (o.op) assert.ok(ok.has(o.op), `${s}: ${o.op}`);
    if (o.op === 'setFlag') flags.add(o.flag);
  });
  assert.ok(flags.size >= 6);
  // fuera de los propios combos del disquete, nadie lee esas flags ni pregunta por el objeto
  const rest = structuredClone(scenes);
  for (const d of Object.values(rest)) d.combos = (d.combos ?? []).filter((c) => !c.items.includes(F.FLOPPY_ITEM));
  const text = JSON.stringify(rest) + readdirSync('assets/journal').map((f) => readFileSync(`assets/journal/${f}`, 'utf8')).join('');
  for (const f of flags) assert.ok(!new RegExp(`\\b${f}\\b`).test(text), `la flag ${f} se usa fuera del disquete`);
  assert.ok(!/(has_item|item):!?floppy_box/.test(text));
});

test('textos: sin $ZERO ni NFT en ningún idioma', () => {
  for (const l of ['en', 'es', 'ja']) {
    const d = JSON.parse(readFileSync(`src/funtico/i18n/locales/${l}.json`, 'utf8'));
    const mine = Object.entries(d).filter(([k]) => k.startsWith('items.'));
    assert.equal(mine.length, 4);
    for (const [k, v] of mine) assert.doesNotMatch(v, /\$ZERO|NFT|token|mint/i, `${l}:${k}`);
  }
});
