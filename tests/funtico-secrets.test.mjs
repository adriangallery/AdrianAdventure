// F12.10 (plan FUNTICO_ADVENTURE): archivos secretos (src/funtico/secret/).  npm run test:funtico
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

// Como en funtico-gates.test.mjs, y además los JSON sin atributo de importación (Vite no lo pide)
const HOOK = `export async function resolve(s, c, n) {
  if (/^\\.{1,2}\\/.*\\.json$/.test(s)) return { ...(await n(s, c)), importAttributes: { type: 'json' } };
  try { return await n(s, c); } catch (e) {
    if (e && e.code === 'ERR_MODULE_NOT_FOUND' && /^\\.{1,2}\\//.test(s) && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c);
    throw e;
  }
}`;
register('data:text/javascript,' + encodeURIComponent(HOOK));
const S = await import('../src/funtico/secret/secrets.ts');
const B = await import('../src/funtico/secret/secretScene.ts');
const J = await import('../src/systems/Journal.ts');

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const beep = read('src/funtico/secret/beep.json');
const base = read(`assets/scenes/${beep.scene}/scene.json`);
const locales = Object.fromEntries(['en', 'es', 'ja'].map((l) => [l, read(`src/funtico/i18n/locales/${l}.json`)]));

const ENV = { VITE_FUNTICO_SECRETS: '1', VITE_FUNTICO_SECRETS_ITEM: 'thing', VITE_FUNTICO_SECRETS_ITEM_COUNT: '2' };
const kv = (d = {}) => ({ d, getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = String(v); }, removeItem: (k) => { delete d[k]; } });
const bag = (n) => async () => ({ ok: true, value: [{ gameItemId: 'otro', count: 99 }, { gameItemId: 'thing', count: n }] });
const files = (o = {}) => new S.SecretFiles({ config: { itemId: 'thing', itemCount: 2 }, store: kv(), userId: 7, guest: false, read: bag(0), timeoutMs: 20, ...o });

test('configuración: apagado por defecto; a medias, apagado con aviso; el QA solo en simulado', () => {
  for (const env of [{}, { ...ENV, VITE_FUNTICO_SECRETS: '' }, { ...ENV, VITE_FUNTICO_SECRETS: '0' }]) assert.equal(S.secretsConfig(env, assert.fail), null);
  assert.deepEqual(S.secretsConfig(ENV, assert.fail), { itemId: 'thing', itemCount: 2 });
  for (const bad of [{ VITE_FUNTICO_SECRETS_ITEM: '' }, { VITE_FUNTICO_SECRETS_ITEM_COUNT: '0' }, { VITE_FUNTICO_SECRETS_ITEM_COUNT: undefined }]) {
    const warns = [];
    assert.equal(S.secretsConfig({ ...ENV, ...bad }, (m) => warns.push(m)), null);
    assert.equal(warns.length, 1);
  }
  assert.ok(S.qaSecretsConfig('?mock=1&qa=1&secrets=1'));
  for (const q of ['?secrets=1', '?mock=1&secrets=1', '?qa=1&secrets=1', '?mock=1&qa=1', '?token=x&qa=1&secrets=1']) assert.equal(S.qaSecretsConfig(q), null, q);
});

test('la página: sin `secret` no es de un archivo; con un id que no existe, tampoco se abre nada', () => {
  assert.equal(S.secretParam('?chapter=2'), null);
  assert.equal(S.secretParam('?secret=beep'), 'beep');
  assert.equal(S.secretParam('?secret=__proto__'), '');
});

test('mochila: justo los que pide abre; de menos no; si falla o no contesta, no se sabe y no abre', async () => {
  for (const [n, want] of [[0, 'closed'], [1, 'closed'], [2, 'open'], [9, 'open']]) {
    const f = files({ read: bag(n) });
    assert.equal(f.access, 'checking');
    assert.equal(await f.check(), want, String(n));
    assert.equal(f.have, n);
  }
  for (const bad of [async () => { throw new Error('red'); }, async () => ({ ok: false, error: { code: 'X', message: '' } }), () => new Promise(() => {})]) {
    const f = files({ read: bad });
    assert.equal(await f.check(), 'unknown');
    assert.equal(f.have, null);
  }
});

test('se mira cada vez: sin los ítems vuelve a cerrarse; al invitado ni se le pregunta', async () => {
  let n = 2;
  const f = files({ read: () => bag(n)() });
  assert.equal(await f.check(), 'open');
  n = 0;
  assert.equal(await f.check(), 'closed');
  assert.equal(await files({ guest: true, read: assert.fail }).check(), 'closed');
});

test('guardado aparte: ninguna clave de capítulos, estrellas ni del juego', () => {
  const store = kv();
  const f = files({ store });
  const save = f.saveStore('beep');
  save.setItem('adrian_adventure_save', JSON.stringify({ 0: { state: { currentScene: 'upstairs' } } }));
  assert.ok(f.saved('beep'));
  assert.equal(f.done('beep'), false);
  assert.deepEqual(Object.keys(store.d), ['adrian_adventure_funtico_campaign_7_secret_beep_save']);
  f.finish('beep');
  assert.equal(f.saved('beep'), null);
  assert.equal(f.done('beep'), true);
  assert.equal(files({ store, userId: 8 }).done('beep'), false, 'cada jugador, lo suyo');
  assert.deepEqual(Object.keys(store.d), ['adrian_adventure_funtico_campaign_7_secret_beep']);
});

const ops = (v, out = []) => {
  if (Array.isArray(v)) v.forEach((x) => ops(x, out));
  else if (v && typeof v === 'object') { if (typeof v.op === 'string') out.push(v); Object.values(v).forEach((x) => ops(x, out)); }
  return out;
};
const scene = B.buildSecretScene(base, beep);

test('la escena: arte de siempre, nada de su guion, y sin salidas ni operaciones de la historia', () => {
  assert.deepEqual(scene.assets, base.assets);
  assert.deepEqual(scene.walkableAreas, base.walkableAreas);
  assert.deepEqual(scene.regions.triggers, []);
  assert.equal(scene.npcs, undefined);
  assert.deepEqual(scene.regions.hotspots.map((h) => h.id), beep.hotspots.map((h) => h.id));
  for (const h of scene.regions.hotspots) assert.ok(h.name && h.bounds?.w > 0, h.id);
  const used = new Set(ops(scene).map((o) => o.op));
  for (const op of used) assert.ok(['say', 'playSound', 'setFlag', 'ifFlag', 'titleCard', 'addItem', 'removeItem'].includes(op), op);
  for (const o of ops(scene)) if (o.flag) assert.match(o.flag, /^sf_/);
  assert.throws(() => B.buildSecretScene(base, { ...beep, hotspots: [{ id: 'nope', scripts: {} }] }), /nope/);
});

test('se puede terminar, y solo en orden: oír, ver, pila, ventiladores', () => {
  const flags = {};
  const items = new Set();
  const run = (list) => {
    for (const o of list ?? []) {
      if (o.op === 'setFlag') flags[o.flag] = o.value;
      else if (o.op === 'addItem') items.add(o.id);
      else if (o.op === 'removeItem') items.delete(o.id);
      else if (o.op === 'ifFlag') run(flags[o.flag] ? o.then : o.else);
    }
  };
  const act = (id, verb) => run(scene.regions.hotspots.find((h) => h.id === id).scripts[verb]);
  const swap = () => { if (items.has('broken_mouse')) run(scene.combos[0].script); };
  run(scene.onEnter);
  act('hs_boxes', 'OPEN'); act('hs_sf_mouse', 'PICK'); swap();
  assert.ok(!flags.sf_found && !flags.sf_fixed && items.has('broken_mouse'), 'sin oírlo no se adelanta nada');
  act('hs_computer', 'USE'); act('hs_boxes', 'OPEN');
  assert.ok(!flags.sf_found, 'a oscuras no');
  act('hs_desk_lamp', 'USE'); act('hs_boxes', 'OPEN');
  assert.ok(flags.sf_found);
  act('hs_computer', 'USE');
  assert.ok(!flags.sf_closed);
  swap();
  assert.ok(flags.sf_fixed && items.size === 0);
  act('hs_computer', 'USE');
  assert.equal(flags[beep.doneFlag], true);
});

test('cada texto del archivo está en los tres idiomas y ninguno sobra', () => {
  const j = beep.journal;
  const said = [beep.title, ...Object.values(beep.itemLooks), ...beep.hotspots.map((h) => h.name).filter(Boolean),
    ...ops(beep).flatMap((o) => [o.text, o.chapter, o.title, o.subtitle, o.name]).filter((x) => typeof x === 'string'),
    ...j.goals.map((g) => g.text), ...j.notes.map((n) => n.text), ...j.puzzles.flatMap((p) => p.hints)];
  const keys = new Set(said.map((s) => { const k = B.secretTextKey(s); assert.ok(k, `sin clave: ${s}`); return k; }));
  assert.deepEqual([...keys].sort(), Object.keys(locales.en).filter((k) => k.startsWith('sf.')).sort());
  for (const k of keys) for (const l of ['es', 'ja']) assert.ok(locales[l][k]?.trim(), `${l}:${k}`);
  assert.equal(B.secretTextKey('Nothing to say. Keep walking.'), null);
});

test('diario: bien formado, y Anon tiene pista hasta el final', () => {
  const [ch] = J.parseChapters([beep.journal], assert.fail);
  assert.equal(ch.chapter, 1);
  const flags = {};
  for (const f of ['sf_quiet', 'sf_found', 'sf_fixed', 'sf_closed']) {
    assert.equal(J.openPuzzle(ch, { flags, items: [] })?.puzzle ?? J.openPuzzle(ch, { flags, items: [] })?.doneWhen, f);
    flags[f] = true;
  }
  assert.equal(J.openPuzzle(ch, { flags, items: [] }), null);
});

// ─── F12.13a: la carga del archivo ───

test('carga del archivo: si falla o no llega, aviso (una vez) y sin arrancar; nunca lanza', async () => {
  const { openSecret, withTimeout } = await import('../src/funtico/secret/openSecret.ts');
  const run = async (load, start = async () => {}) => {
    const log = [];
    await openSecret({ load, start: async (m) => { log.push(`start:${m}`); await start(); }, fail: (e) => log.push(`fail:${e.message}`), timeoutMs: 20 });
    return log;
  };
  assert.deepEqual(await run(async () => 'mod'), ['start:mod']);
  assert.deepEqual(await run(() => Promise.reject(new Error('chunk'))), ['fail:chunk']);
  assert.deepEqual(await run(() => { throw new Error('sync'); }), ['fail:sync']);
  assert.deepEqual(await run(async () => 'mod', async () => { throw new Error('escena'); }), ['start:mod', 'fail:escena']);
  // Llega tarde: ya se avisó, no arranca por detrás del aviso
  let arrive;
  const late = await run(() => new Promise((r) => { arrive = r; }));
  arrive('mod');
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(late.length, 1);
  assert.match(late[0], /^fail:.*20 ms/);
  await assert.rejects(withTimeout(new Promise(() => {}), 5));
  assert.equal(await withTimeout(Promise.resolve(3), 5), 3);
});

test('la página usa esa carga: el import() y la escena van con tope, y el aviso lleva al mapa', () => {
  const src = (p) => readFileSync(new URL(`../src/funtico/${p}`, import.meta.url), 'utf8');
  assert.match(src('campaignMain.ts'), /openSecret\(\{\s*load: \(\) => import\('\.\/secret\/secretMain'\)/);
  assert.match(src('campaignMain.ts'), /secretFail[\s\S]{0,400}camp\.backMap[\s\S]{0,60}go\(mapUrl\(\)\)/);
  assert.match(src('secret/secretMain.ts'), /withTimeout\(fetchScene/);
});
