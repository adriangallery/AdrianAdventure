// F12.9 (plan FUNTICO_ADVENTURE): candado de los expedientes 3-5 (src/funtico/campaign/gates.ts).  npm run test:funtico
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// Como en funtico-campaign-live.test.mjs: los imports sin extensión de Vite, en Node con `.ts`
const HOOK = `export async function resolve(s, c, n) {
  try { return await n(s, c); } catch (e) {
    if (e && e.code === 'ERR_MODULE_NOT_FOUND' && /^\\.{1,2}\\//.test(s) && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c);
    throw e;
  }
}`;
register('data:text/javascript,' + encodeURIComponent(HOOK));
const G = await import('../src/funtico/campaign/gates.ts');
const H = await import('../src/funtico/campaign/hints.ts');
const P = await import('../src/funtico/campaign/progress.ts');
const L = await import('../src/funtico/campaign/levels.ts');

const UID = 42;
const CONFIG = { price: 11, productId: 'prod', itemId: 'thing', itemCount: 3 };
const ENV = { VITE_FUNTICO_GATES: '1', VITE_FUNTICO_GATES_PRICE: '11', VITE_FUNTICO_GATES_PRODUCT: 'prod', VITE_FUNTICO_GATES_ITEM: 'thing', VITE_FUNTICO_GATES_ITEM_COUNT: '3' };
const kv = (d = {}) => ({ d, getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = String(v); }, removeItem: (k) => { delete d[k]; } });
const done = (...ns) => ({ v: 1, active: {}, cases: Object.fromEntries(ns.map((n) => [n, { stars: 1, bestTimeS: 9, completions: 1 }])) });
const bag = (n) => async () => ({ ok: true, value: [{ gameItemId: 'otro', count: 99 }, { gameItemId: 'thing', count: n }] });
const lock = (_n, fn) => fn();

/** Tienda que contesta lo de `replies` por orden (por defecto, cobra) e idempotente por id. */
function shop(replies = [], balance = 50) {
  const s = { blocked: null, sent: [], charged: new Map(), balance: async () => balance };
  s.purchase = async (p) => {
    s.sent.push(p);
    const r = replies.shift() ?? 'confirmed';
    if (r === 'confirmed' || r === 'lost') s.charged.set(p.id, p.price);
    if (r === 'lost') throw new Error('respuesta perdida');
    return r;
  };
  return s;
}
/** Ventana que contesta `answers` por orden y apunta lo que se le enseñó; sin respuestas, cancela. */
function ui(...answers) {
  const u = { seen: [], views: [], open: false, busy() { u.open = true; }, close() { u.open = false; } };
  u.ask = async (v) => { u.seen.push(v.kind); u.views.push(v); return answers.shift() ?? 'cancel'; };
  return u;
}
let ids = 0;
/** Expediente 2 recién terminado con el candado encendido. */
function setup(o = {}) {
  const store = o.store ?? kv();
  const u = o.ui ?? ui();
  const s = o.shop ?? shop();
  const g = new G.CaseGates({ config: CONFIG, store, userId: UID, read: o.read ?? bag(0), shop: s, ui: u, newId: () => `id${++ids}`, lock: o.lock ?? lock, timeoutMs: 20, bagMs: 20 });
  if (!o.store) g.noteFinished(2, 'locked');
  return { store, u, s, g };
}

test('configuración: apagado por defecto; a medias, apagado con aviso; sin cifras por defecto', () => {
  for (const env of [{}, { ...ENV, VITE_FUNTICO_GATES: '' }, { ...ENV, VITE_FUNTICO_GATES: '0' }]) assert.equal(G.gatesConfig(env, assert.fail), null);
  assert.deepEqual(G.gatesConfig(ENV, assert.fail), CONFIG);
  for (const k of Object.keys(ENV).slice(1)) for (const bad of [undefined, '', '0'].slice(0, /PRODUCT|ITEM$/.test(k) ? 2 : 3)) {
    const warns = [];
    assert.equal(G.gatesConfig({ ...ENV, [k]: bad }, (m) => warns.push(m)), null, k);
    assert.equal(warns.length, 1, k);
  }
  assert.ok(G.qaGatesConfig('?mock=1&qa=1&gates=1'));
  for (const q of ['?gates=1', '?mock=1&gates=1', '?qa=1&gates=1', '?mock=1&qa=1', '?token=x&qa=1&gates=1']) assert.equal(G.qaGatesConfig(q), null, q);
});

test('apagado = como ahora: ni el progreso ni el servidor saben nada del candado', () => {
  for (let n = 1; n <= 5; n++) assert.equal(P.caseState(done(1, 2, 3, 4), n), 'open');
  assert.equal(P.caseState(done(1), 3), 'locked');
  const vm = { IsAvailable: true, Levels: [1, 2, 1, 0, 0].map((Status, i) => ({ Id: `l${i}`, Order: i, Status, BestStars: 0, LevelConfigJson: null, StarRules: null })) };
  assert.deepEqual(L.serverMap(vm).cases.map((c) => c.state), ['open', 'open', 'open', 'locked', 'locked']);
});

test('terminar el 2 con el candado encendido cierra el 3; el 1 y el 2 nunca; lo bloqueado sigue bloqueado', () => {
  const { g } = setup();
  assert.equal(g.state('open', 3, done(1, 2)), 'gated');
  assert.equal(g.state('locked', 3, done(1)), 'locked');
  assert.equal(g.state('soon', 3, done(1)), 'soon');
  g.noteFinished(1, 'locked');
  assert.equal(g.state('open', 2, done(1)), 'open');
  g.noteFinished(5, 'soon');
  for (const n of [3, 4]) { g.noteFinished(n, 'locked'); assert.equal(g.state('open', n + 1, done(1, 2)), 'gated'); }
});

test('ítems suficientes: abre sin cobrar y queda abierto aunque luego no los tenga', async () => {
  const { g, u, s, store } = setup({ read: bag(3), ui: ui('items') });
  assert.equal(await g.enter(3, done(1, 2)), true);
  assert.deepEqual(u.seen, ['ready']);
  assert.equal(u.views[0].have, 3);
  assert.equal(s.sent.length, 0);
  assert.equal(u.open, false, 'la ventana se cierra');
  const later = setup({ store, read: bag(0) });
  assert.equal(await later.g.enter(3, done(1, 2)), true);
  assert.deepEqual(later.u.seen, []);
});

test('ítems insuficientes: no abre con ítems, aunque se conteste que sí', async () => {
  const { g, u, s } = setup({ read: bag(2), ui: ui('items') });
  assert.equal(await g.enter(3, done(1, 2)), false);
  assert.deepEqual(u.seen, ['offer', 'offer']);
  assert.deepEqual([u.views[0].have, u.views[0].need, u.views[0].price, u.views[0].canPay], [2, 3, 11, true]);
  assert.equal(s.sent.length, 0);
  assert.equal(g.closed(3, done(1, 2)), true);
});

test('pago correcto: pide confirmación, cobra una vez y abre; cancelar la confirmación no cobra', async () => {
  const no = setup({ ui: ui('buy', 'cancel') });
  assert.equal(await no.g.enter(3, done(1, 2)), false);
  assert.deepEqual(no.u.seen, ['offer', 'confirm', 'offer']);
  assert.equal(no.s.sent.length, 0);
  const { g, u, s, store } = setup({ ui: ui('buy', 'buy') });
  assert.equal(await g.enter(3, done(1, 2)), true);
  assert.deepEqual(u.seen, ['offer', 'confirm']);
  assert.deepEqual(s.sent.map(({ productId, price }) => ({ productId, price })), [{ productId: 'prod', price: 11 }]);
  assert.deepEqual(G.readGate(store, G.gateKey(UID, 3)), { v: 1, needs: true, open: true, pending: null });
});

test('pago rechazado o sin saldo: sigue cerrado, se dice, y otro intento lleva id nuevo', async () => {
  const { g, u, s } = setup({ shop: shop(['rejected', 'insufficient']), ui: ui('buy', 'buy', 'buy', 'buy') });
  assert.equal(await g.enter(3, done(1, 2)), false);
  assert.deepEqual(u.seen, ['offer', 'confirm', 'failed', 'confirm', 'poor']);
  assert.equal(new Set(s.sent.map((p) => p.id)).size, 2);
  assert.equal(s.charged.size, 0);
  const poor = setup({ shop: shop([], 10), ui: ui('buy') });
  assert.equal(await poor.g.enter(3, done(1, 2)), false);
  assert.deepEqual(poor.u.seen, ['offer', 'poor']);
  assert.equal(poor.s.sent.length, 0);
});

test('respuesta perdida: el id se guardó antes de enviar; otra página repite el mismo y se cobra una vez', async () => {
  const s = shop(['lost']);
  let before = null;
  const send = s.purchase;
  const first = setup({ shop: s, ui: ui('buy', 'buy') });
  s.purchase = (p) => { before ??= first.g.ledger(3).pending; return send(p); };
  assert.equal(await first.g.enter(3, done(1, 2)), false);
  assert.deepEqual(first.u.seen, ['offer', 'confirm', 'retry']);
  assert.deepEqual(before, s.sent[0], 'guardado antes de enviar');
  const again = setup({ store: first.store, shop: s, ui: ui('buy') });
  assert.equal(await again.g.enter(3, done(1, 2)), true);
  assert.deepEqual(again.u.seen, ['retry']);
  assert.deepEqual(s.sent[1], s.sent[0]);
  assert.equal(s.charged.size, 1);
});

test('dos pestañas pagando a la vez: un solo cobro', async () => {
  const s = shop();
  let tail = Promise.resolve();
  const queue = (_n, fn) => { const r = tail.then(fn); tail = r.catch(() => {}); return r; };
  const a = setup({ shop: s, ui: ui('buy', 'buy'), lock: queue });
  const b = setup({ store: a.store, shop: s, ui: ui('buy', 'buy'), lock: queue });
  assert.deepEqual(await Promise.all([a.g.enter(3, done(1, 2)), b.g.enter(3, done(1, 2))]), [true, true]);
  assert.equal(s.sent.length, 1);
});

test('sin poder guardar: ni cobra ni abre', async () => {
  const { store } = setup();
  store.setItem = () => { throw new Error('lleno'); };
  const pay = setup({ store, ui: ui('buy', 'buy') });
  assert.equal(await pay.g.enter(3, done(1, 2)), false);
  assert.deepEqual(pay.u.seen, ['offer', 'confirm', 'notsent']);
  assert.equal(pay.s.sent.length, 0);
  const own = setup({ store, read: bag(3), ui: ui('items') });
  assert.equal(await own.g.enter(3, done(1, 2)), false);
  assert.deepEqual(own.u.seen, ['ready', 'nosave']);
});

test('ya abierto antes de encenderlo: superado el anterior, jugado, completado o con partida guardada, no se pierde', () => {
  const g = (store) => setup({ store }).g;
  assert.equal(g(kv()).closed(3, done(1, 2)), false, 'el 2 se superó sin candado');
  const { store, g: on } = setup();
  assert.equal(on.closed(3, done(1, 2)), true);
  assert.equal(on.closed(3, done(1, 2, 3)), false, 'con estrellas');
  assert.equal(on.closed(3, done(1, 2), true), false, 'completado en el servidor');
  store.setItem(P.campaignKey(UID, 'ch3_save'), JSON.stringify({ 0: { state: { currentScene: 'basement' } } }));
  assert.equal(on.closed(3, done(1, 2)), false, 'con partida guardada');
  const old = setup({ store: kv() });
  old.g.noteFinished(2, 'open'); // rejugar el 2 con el 3 ya abierto no lo cierra
  assert.equal(old.g.closed(3, done(1, 2)), false);
});

test('mochila caída, muda o con basura: se dice, no abre ni cobra, y al volver se puede abrir', async () => {
  const reads = [async () => ({ ok: false, error: { code: 'network', message: 'x' } }), async () => { throw new Error('x'); }, () => new Promise(() => {}), async () => ({ ok: true, value: null }), bag(3)];
  const { g, u, s } = setup({ read: () => reads.shift()(), ui: ui('buy', 'items', 'again', 'again', 'items') });
  assert.equal(await g.enter(3, done(1, 2)), true);
  assert.deepEqual(u.seen, ['bag', 'bag', 'bag', 'bag', 'ready']);
  assert.equal(u.views[0].have, null);
  assert.equal(s.sent.length, 0);
});

test('en vivo no hay cobro: sin botón de tokens, y contestar «comprar» no cobra ni abre', async () => {
  const closed = H.closedShop('unavailable');
  const { g, u } = setup({ shop: closed, ui: ui('buy') });
  assert.equal(g.canPay, false);
  assert.equal(await g.enter(3, done(1, 2)), false);
  assert.deepEqual(u.views.map((v) => [v.kind, v.canPay]), [['offer', false], ['offer', false]]);
});

test('URL directa: entra sin preguntar si no hay candado; con él, pregunta y cancelar no entra', async () => {
  const { g, u } = setup();
  assert.equal(await g.enter(2, done(1)), true);
  assert.deepEqual(u.seen, []);
  assert.equal(await g.enter(3, done(1, 2)), false);
  assert.deepEqual(u.seen, ['offer']);
});

// ─── Revisión 1 ───

const down = async () => { throw new Error('sin red'); };

test('compra perdida y mochila caída: se repite la misma compra; un solo id y un solo cobro', async () => {
  const s = shop(['lost']);
  const reads = [bag(0), down];
  const { g, u, store } = setup({ shop: s, read: () => (reads.shift() ?? down)(), ui: ui('buy', 'buy', 'buy') });
  assert.equal(await g.enter(3, done(1, 2)), true);
  assert.deepEqual(u.seen, ['offer', 'confirm', 'retry'], 'nunca «bag», que dice que no se ha cobrado nada');
  assert.equal(u.views[2].have, null);
  assert.equal(new Set(s.sent.map((p) => p.id)).size, 1);
  assert.equal(s.sent.length, 2);
  assert.equal(s.charged.size, 1);
  assert.deepEqual(G.readGate(store, G.gateKey(UID, 3)), { v: 1, needs: true, open: true, pending: null });
});

test('caso abierto con partida guardada: entrar lo deja abierto para siempre, aunque la partida se borre', async () => {
  const { store, g, u } = setup();
  const save = P.campaignKey(UID, 'ch3_save');
  store.setItem(save, JSON.stringify({ 0: { state: { currentScene: 'basement' } } }));
  assert.equal(await g.enter(3, done(1, 2)), true);
  store.removeItem(save); // START OVER, o el servidor no acepta el resultado
  assert.equal(g.closed(3, done(1, 2)), false);
  assert.deepEqual(u.seen, []);
  // Sin marca que anular no se escribe nada
  const clean = setup({ store: kv() });
  assert.equal(await clean.g.enter(3, done(1, 2)), true);
  assert.deepEqual(clean.store.d, {});
});

test('acabar el anterior marca el siguiente si no estaba abierto, también si aún no existía en el servidor', () => {
  for (const was of ['locked', 'soon']) {
    const { g } = setup({ store: kv() });
    g.noteFinished(2, was);
    assert.equal(g.closed(3, done(1, 2)), true, was);
  }
});

/** Lo que toca Phaser o el DOM, empaquetado con un Phaser de mentira y el candado encendido en la compilación. */
async function page() {
  const { build } = await import('esbuild');
  const root = new URL('..', import.meta.url).pathname;
  const out = await build({
    stdin: {
      contents: `export { installGates } from './src/funtico/campaign/installGates';
        export { GateDialog } from './src/funtico/campaign/gateDialog';
        export { CampaignResultScene } from './src/funtico/campaign/CampaignResultScene';
        export { CampaignMapScene } from './src/funtico/campaign/CampaignMapScene';`,
      resolveDir: root, loader: 'ts',
    },
    bundle: true, write: false, format: 'esm', logLevel: 'error', alias: { '@': `${root}src` },
    define: { 'import.meta.env': JSON.stringify(ENV) }, loader: { '.woff2': 'empty', '.png': 'empty' },
    plugins: [{
      name: 'phaser', setup(b) {
        b.onResolve({ filter: /^phaser$/ }, () => ({ path: 'phaser', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'const P = new Proxy(function () {}, { get: (_t, k) => (k === "prototype" ? {} : k === Symbol.toPrimitive ? () => 0 : P), apply: () => P }); module.exports = P;' }));
      },
    }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}
const element = () => {
  const e = { style: {}, dataset: {}, children: [], on: {}, setAttribute() {}, focus() {}, remove() {} };
  e.addEventListener = (k, f) => { e.on[k] = f; };
  e.appendChild = (c) => e.children.push(c);
  e.replaceChildren = (...c) => { e.children = c; };
  return e;
};
function browser(search, store = kv()) {
  const body = element();
  Object.assign(globalThis, { window: globalThis, location: new URL(`http://x/campaign.html${search}`), localStorage: store, document: { body, createElement: element }, addEventListener() {}, removeEventListener() {} });
  return { store, body };
}
const liveBridge = (user) => ({
  mode: 'live', init: async () => {}, getInventory: bag(0),
  getUser: async () => (user === null ? { ok: false, error: { code: 'network', message: 'x' } } : { ok: true, value: { UserId: user } }),
  getCampaignLevels: async () => ({ ok: true, value: { IsAvailable: true, Levels: [2, 2, 1, 0, 0].map((Status, i) => ({ Id: `l${i}`, Order: i, Status, BestStars: Status === 2 ? 1 : 0, LevelConfigJson: null, StarRules: null })) } }),
});

test('en vivo el libro es el del jugador del token, también con guest=1; sin usuario no hay candado que valga', async () => {
  const { installGates, CampaignMapScene } = await page();
  for (const search of ['?token=x&guest=1&chapter=3', '?token=x&chapter=3']) {
    const { store } = browser(search);
    store.setItem(G.gateKey(UID, 3), JSON.stringify({ v: 1, needs: true, open: false, pending: null }));
    const guest = P.isGuestSearch(search);
    const g = installGates(liveBridge(UID), { guest, userId: P.campaignUserId(guest, UID), player: UID, search });
    assert.equal(g.closed(3, P.emptyProgress()), true, search);
    assert.equal(installGates(liveBridge(null), { guest, userId: P.campaignUserId(guest, null), player: null, search }), 'no-user', search);

    // El mapa, con las mismas reglas
    const map = (user) => {
      const m = Object.create(CampaignMapScene.prototype);
      return Object.assign(m, {
        guest, server: null, gates: null, ready: false, registry: { get: () => liveBridge(user) }, sys: { isActive: () => true }, scale: {}, rewardTiers: new Map(),
        said: [], showNotice(x) { m.said.push(x); }, refresh() {}, layout() {},
      });
    };
    const ok = map(UID);
    await ok.loadUser();
    assert.equal(ok.ready, true);
    assert.equal(ok.stateOf(3), 'gated', search);
    const no = map(null);
    await no.loadUser();
    assert.deepEqual([no.ready, no.gates, no.said.length], [false, null, 1], search);
  }
  // En simulado, el de siempre
  browser('?mock=1');
  assert.ok(installGates({ mode: 'mock' }, { guest: false, userId: null, player: null, search: '?mock=1' }).closed);
});

test('el resultado no pide el candado de un caso ya completado en el servidor', async () => {
  const { CampaignResultScene } = await page();
  const { g } = setup();
  const scene = (nextCompleted) => Object.assign(Object.create(CampaignResultScene.prototype), { outcome: { progress: done(1, 2) }, data0: { gates: g, nextCompleted } });
  assert.equal(scene(true).gated(3), false);
  assert.equal(scene(false).gated(3), true);
});

test('doble toque en PAGAR: la confirmación recién pintada no se contesta sin leerla', async () => {
  const { GateDialog } = await page();
  const { body } = browser('?mock=1');
  const d = new GateDialog();
  const view = { chapter: 3, have: 0, need: 3, itemId: 'thing', price: 11, canPay: true, balance: 50 };
  const tap = (ms) => body.children[0].children[0].children.at(-1).children[0].on.click({ timeStamp: performance.now() + ms });
  let said = null;
  void d.ask({ ...view, kind: 'offer' }).then((a) => { said = a; });
  tap(0);
  await null;
  assert.equal(said, 'buy', 'las demás ventanas contestan al momento');
  said = null;
  void d.ask({ ...view, kind: 'confirm' }).then((a) => { said = a; });
  tap(0); tap(300);
  await null;
  assert.equal(said, null);
  tap(500);
  await null;
  assert.equal(said, 'buy');
  // Mochila sin leer: no se dice cuántos tiene
  void d.ask({ ...view, kind: 'retry', have: null });
  assert.ok(!body.children[0].children[0].children.some((e) => e.dataset.id === 'gate-have'));
});
