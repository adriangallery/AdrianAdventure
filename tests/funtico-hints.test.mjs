// F12.7 (plan FUNTICO_ADVENTURE): pistas de pago de Campaign (campaign/hints.ts) y el gancho neutro `beforeHint`.
// node --experimental-strip-types --test tests/funtico-hints.test.mjs (en `npm run test:funtico`)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const H = await import('../src/funtico/campaign/hints.ts');
const P = await import('../src/platform/PlatformHooks.ts');

const KEY = 'ch1_hints';
const CONFIG = { price: 10, maxPaid: 2, productId: 'hint', ads: false };
const hint = (level, puzzle = 'p', repeat = false) => ({ level, puzzle, chapter: 1, repeat });

function memStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } };
}

/** Ventana de mentira: contesta por orden y apunta lo que se le enseña. Sin respuesta preparada, falla la prueba. */
function fakeUi(...answers) {
  const views = [];
  return {
    views, answers, closed: 0,
    ask(v) { views.push(v); if (!answers.length) throw new Error(`ventana inesperada: ${v.kind}`); return Promise.resolve(answers.shift()); },
    busy() {},
    close() { this.closed++; },
  };
}

let ids = 0;
function setup({ store = memStore(), balance = 100, answers = [], config = {}, shop, ui = fakeUi(...answers), ...rest } = {}) {
  const s = shop ?? new H.MockHintShop(store, balance);
  const gate = new H.HintGate({ config: { ...CONFIG, ...config }, store, key: KEY, shop: s, ui, newId: () => `id${++ids}`, timeoutMs: 40, ...rest });
  return { store, ui, shop: s, gate };
}
const kinds = (ui) => ui.views.map((v) => v.kind);

test('gancho: sin plataforma, allow al momento; roto o rechazado, deny; se quita con null', async () => {
  P.setPlatformHooks(null);
  assert.equal(P.beforeHint(hint(1)), 'allow');
  P.setPlatformHooks({ onHint() {} });
  assert.equal(P.beforeHint(hint(1)), 'allow');
  const warn = console.warn;
  console.warn = () => {};
  try {
    P.setPlatformHooks({ beforeHint() { throw new Error('x'); } });
    assert.equal(P.beforeHint(hint(1)), 'deny');
    P.setPlatformHooks({ beforeHint: () => Promise.reject(new Error('x')) });
    assert.equal(await P.beforeHint(hint(1)), 'deny');
  } finally { console.warn = warn; }
  P.setPlatformHooks(null);
  assert.equal(P.beforeHint(hint(1)), 'allow');
});

test('configuración: apagada por defecto y con cualquier cosa a medias', () => {
  const full = { VITE_FUNTICO_HINTS: '1', VITE_FUNTICO_HINTS_PRICE: '12', VITE_FUNTICO_HINTS_MAX: '3', VITE_FUNTICO_HINTS_PRODUCT: 'x' };
  assert.equal(H.hintsConfig({}), null);
  assert.equal(H.hintsConfig({ ...full, VITE_FUNTICO_HINTS: '' }), null);
  assert.equal(H.hintsConfig({ ...full, VITE_FUNTICO_HINTS: '0' }), null);
  for (const k of ['PRICE', 'MAX', 'PRODUCT']) {
    for (const v of [undefined, '', ...(k === 'PRODUCT' ? [] : ['0', '-1', '1.5', 'x'])]) {
      let warned = 0;
      assert.equal(H.hintsConfig({ ...full, [`VITE_FUNTICO_HINTS_${k}`]: v }, () => warned++), null, `${k}=${v}`);
      assert.equal(warned, 1);
    }
  }
  assert.deepEqual(H.hintsConfig(full), { price: 12, maxPaid: 3, productId: 'x', ads: false });
  assert.equal(H.qaHintsConfig('?mock=1&hints=1'), null);
  assert.equal(H.qaHintsConfig('?mock=1&qa=1'), null);
  assert.equal(H.qaHintsConfig('?qa=1&hints=1'), null);
  assert.equal(H.qaHintsConfig('?mock=0&qa=1&hints=1'), null);
  assert.equal(H.qaHintsConfig('?mock=1&qa=1&hints=1&hintBalance=0').balance, 0);
});

test('la primera es gratis y al momento; la frase de relleno no la gasta', () => {
  const { gate, ui } = setup();
  assert.equal(gate.beforeHint({ ...hint(0), puzzle: null }), 'allow');
  assert.equal(gate.ledger().freeUsed, false);
  assert.equal(gate.beforeHint(hint(1)), 'allow');
  assert.equal(gate.ledger().freeUsed, true);
  assert.equal(ui.views.length, 0);
});

test('la segunda se paga una vez, con precio, saldo y las que quedan; repetirla no se cobra', async () => {
  const { gate, ui, shop } = setup({ answers: ['buy'] });
  gate.beforeHint(hint(1));
  assert.equal(await gate.beforeHint(hint(2)), 'allow');
  assert.deepEqual(ui.views, [{ kind: 'offer', price: 10, balance: 100, left: 2, max: 2, ad: false }]);
  assert.equal(shop.read().balance, 90);
  assert.equal(gate.beforeHint(hint(2)), 'allow');
  assert.equal(gate.beforeHint(hint(3, 'viejo', true)), 'allow');
  assert.equal(shop.read().balance, 90);
  assert.equal(gate.ledger().pending, null);
  assert.equal(ui.closed, 1);
});

test('cancelar: ni pista, ni cobro, ni cuenta', async () => {
  const { gate, shop } = setup({ answers: ['cancel'] });
  gate.beforeHint(hint(1));
  const before = gate.ledger();
  assert.equal(await gate.beforeHint(hint(2)), 'deny');
  assert.deepEqual(gate.ledger(), before);
  assert.equal(shop.read().balance, 100);
});

test('sin saldo: aviso, sin pista y sin cobro (aunque la ventana conteste comprar)', async () => {
  const { gate, ui, shop } = setup({ balance: 9, answers: ['buy'] });
  gate.beforeHint(hint(1));
  assert.equal(await gate.beforeHint(hint(2)), 'deny');
  assert.deepEqual(kinds(ui), ['poor']);
  assert.deepEqual(shop.read(), { balance: 9, done: {} });
});

test('saldo que se queda corto entre la ventana y el cobro: aviso y compra olvidada', async () => {
  const shop = { blocked: null, balance: async () => 100, purchase: async () => 'insufficient' };
  const { gate, ui } = setup({ shop, answers: ['buy', 'cancel'] });
  gate.beforeHint(hint(1));
  assert.equal(await gate.beforeHint(hint(2)), 'deny');
  assert.deepEqual(kinds(ui), ['offer', 'poor']);
  assert.equal(gate.ledger().pending, null);
});

test('tope de pistas de pago por partida', async () => {
  const { gate, ui, shop } = setup({ answers: ['buy', 'buy', 'cancel'] });
  gate.beforeHint(hint(1));
  assert.equal(await gate.beforeHint(hint(2)), 'allow');
  assert.equal(await gate.beforeHint(hint(3)), 'allow');
  assert.equal(await gate.beforeHint(hint(1, 'q')), 'deny');
  assert.deepEqual(kinds(ui), ['offer', 'offer', 'cap']);
  assert.equal(shop.read().balance, 80);
});

test('doble petición con la ventana abierta: la segunda no se atiende y hay un solo cobro', async () => {
  const { gate, shop, ui } = setup({ answers: ['buy'] });
  gate.beforeHint(hint(1));
  const first = gate.beforeHint(hint(2));
  assert.equal(gate.beforeHint(hint(2)), 'deny');
  assert.equal(await first, 'allow');
  assert.equal(ui.views.length, 1);
  assert.equal(Object.keys(shop.read().done).length, 1);
});

test('respuesta perdida: sin pista; se reintenta con el MISMO id y se cobra una sola vez', async () => {
  const { gate, ui, shop } = setup({ balance: 10, answers: ['buy', 'buy'] });
  gate.beforeHint(hint(1));
  shop.lose = true;
  assert.equal(await gate.beforeHint(hint(2)), 'allow');
  assert.deepEqual(kinds(ui), ['offer', 'retry']); // con saldo 0 se puede reintentar: ya estaba cobrada
  assert.equal(shop.read().balance, 0);
  assert.equal(Object.keys(shop.read().done).length, 1);
  assert.equal(gate.ledger().paid, 1);
});

test('cobro que no contesta: se agota el tiempo y queda pendiente', async () => {
  const sent = [];
  const shop = { blocked: null, balance: async () => 100, purchase: (p) => { sent.push(p); return sent.length === 1 ? new Promise(() => {}) : Promise.resolve('confirmed'); } };
  const { gate, ui } = setup({ shop, answers: ['buy', 'buy'] });
  gate.beforeHint(hint(1));
  assert.equal(await gate.beforeHint(hint(2)), 'allow');
  assert.deepEqual(kinds(ui), ['offer', 'retry']);
  assert.deepEqual(sent[0], sent[1]);
});

test('recargar: ni otra gratis, ni se pierde la pagada, ni la compra pendiente (mismo id y precio)', async () => {
  const a = setup({ answers: ['buy', 'buy', 'cancel'] });
  a.gate.beforeHint(hint(1));
  await a.gate.beforeHint(hint(2));
  a.shop.lose = true;
  assert.equal(await a.gate.beforeHint(hint(3)), 'deny');
  const pending = a.gate.ledger().pending;
  assert.ok(pending);

  const b = setup({ store: a.store, answers: ['buy'], config: { price: 99 } });
  assert.equal(b.gate.beforeHint(hint(1)), 'allow');
  assert.equal(b.gate.beforeHint(hint(2)), 'allow');
  assert.equal(await b.gate.beforeHint(hint(3)), 'allow');
  assert.deepEqual(kinds(b.ui), ['retry']);
  assert.equal(b.ui.views[0].price, 10);
  assert.deepEqual(Object.keys(b.shop.read().done).at(-1), pending.id);
  assert.equal(b.shop.read().balance, 80);
});

test('partida de cero: otra gratis, pero la compra pendiente no se olvida', async () => {
  const { gate, store, shop } = setup({ answers: ['buy', 'cancel'] });
  gate.beforeHint(hint(1));
  shop.lose = true;
  await gate.beforeHint(hint(2));
  const { pending } = gate.ledger();
  H.resetLedger(store, KEY);
  assert.deepEqual(gate.ledger(), { v: 1, freeUsed: false, paid: 0, given: [], pending });
});

test('rechazada: sin pista ni pendiente; el siguiente intento lleva otro id', async () => {
  const sent = [];
  const shop = { blocked: null, balance: async () => 100, purchase: async (p) => { sent.push(p.id); return sent.length === 1 ? 'rejected' : 'confirmed'; } };
  const { gate, ui } = setup({ shop, answers: ['buy', 'buy'] });
  gate.beforeHint(hint(1));
  assert.equal(await gate.beforeHint(hint(2)), 'allow');
  assert.deepEqual(kinds(ui), ['offer', 'failed']);
  assert.notEqual(sent[0], sent[1]);
});

test('sin poder guardar el id no se envía la compra', async () => {
  const store = memStore();
  let sent = 0;
  const shop = { blocked: null, balance: async () => 100, purchase: async () => { sent++; return 'confirmed'; } };
  const { gate, ui } = setup({ store, shop, answers: ['buy', 'cancel'] });
  gate.beforeHint(hint(1));
  store.setItem = () => { throw new Error('lleno'); };
  assert.equal(await gate.beforeHint(hint(2)), 'deny');
  assert.deepEqual(kinds(ui), ['offer', 'notsent']);
  assert.equal(sent, 0);
});

test('saldo ilegible: error y se puede volver a probar', async () => {
  let n = 0;
  const shop = { blocked: null, balance: async () => { if (!n++) throw new Error('red'); return 50; }, purchase: async () => 'confirmed' };
  const { gate, ui } = setup({ shop, answers: ['buy', 'buy'] });
  gate.beforeHint(hint(1));
  assert.equal(await gate.beforeHint(hint(2)), 'allow');
  assert.deepEqual(kinds(ui), ['error', 'offer']);
});

test('invitado y en vivo: la gratis sí, comprar no (y en vivo queda registrado)', async () => {
  for (const why of ['guest', 'unavailable']) {
    const logs = [];
    const { gate, ui } = setup({ shop: H.closedShop(why), answers: ['cancel'], log: (m) => logs.push(m) });
    assert.equal(gate.beforeHint(hint(1)), 'allow');
    assert.equal(await gate.beforeHint(hint(2)), 'deny');
    assert.deepEqual(kinds(ui), [why]);
    assert.equal(logs.length, why === 'unavailable' ? 1 : 0);
  }
});

test('anuncio: el botón solo sale encendido Y con quien lo ponga; visto entero da la pista sin cobrar', async () => {
  const off = setup({ answers: ['cancel'], config: { ads: true } });
  off.gate.beforeHint(hint(1));
  await off.gate.beforeHint(hint(2));
  assert.equal(off.ui.views[0].ad, false);
  const on = setup({ answers: ['ad'], config: { ads: true }, watchAd: async () => true });
  on.gate.beforeHint(hint(1));
  assert.equal(await on.gate.beforeHint(hint(2)), 'allow');
  assert.equal(on.ui.views[0].ad, true);
  assert.equal(on.gate.ledger().paid, 0);
  assert.equal(on.shop.read().balance, 100);
});

test('libro estropeado: se empieza limpio, nunca lanza', () => {
  for (const raw of [null, '', '{', '[]', '{"v":2}', 'null']) assert.equal(H.parseLedger(raw).freeUsed, false);
  assert.equal(H.parseLedger('{"v":1,"paid":-3,"given":[1,"a:1"],"pending":{"id":""}}').paid, 0);
});

/** Cerrojo de mentira compartido por varias «pestañas» (como navigator.locks: por nombre y en orden). */
function sharedLock() {
  const tail = new Map();
  return (name, fn) => {
    const run = (tail.get(name) ?? Promise.resolve()).then(fn);
    tail.set(name, run.catch(() => {}));
    return run;
  };
}
/** Respuesta de la ventana que se da cuando la prueba quiere. */
function later() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}
const settle = () => new Promise((r) => { setTimeout(r, 5); });

for (const [name, lock] of [['con cerrojo', sharedLock()], ['sin navigator.locks', undefined]]) {
  test(`dos pestañas, la misma pista (${name}): un solo cobro, compren a la vez o una después de otra`, async () => {
    for (const together of [false, true]) {
      const store = memStore();
      const [wa, wb] = [later(), later()];
      const a = setup({ store, answers: [wa.promise], lock });
      const b = setup({ store, answers: [wb.promise], lock });
      a.gate.beforeHint(hint(1));
      const ra = a.gate.beforeHint(hint(2));
      const rb = b.gate.beforeHint(hint(2));
      await settle(); // las dos ventanas abiertas con el mismo libro
      wa.resolve('buy');
      if (!together) await ra;
      wb.resolve('buy');
      assert.deepEqual([await ra, await rb], ['allow', 'allow']);
      assert.equal(a.shop.read().balance, 90, `a la vez: ${together}`);
      assert.deepEqual(a.gate.ledger(), { v: 1, freeUsed: true, paid: 1, given: ['p:1', 'p:2'], pending: null });
    }
  });

  test(`dos pestañas, pistas distintas y tope 1 (${name}): la segunda ve el tope y no paga`, async () => {
    const store = memStore();
    const [wa, wb] = [later(), later()];
    const a = setup({ store, answers: [wa.promise], config: { maxPaid: 1 }, lock });
    const b = setup({ store, answers: [wb.promise, 'cancel'], config: { maxPaid: 1 }, lock });
    a.gate.beforeHint(hint(1));
    const ra = a.gate.beforeHint(hint(2));
    const rb = b.gate.beforeHint(hint(1, 'q'));
    await settle();
    wa.resolve('buy');
    assert.equal(await ra, 'allow');
    wb.resolve('buy');
    assert.equal(await rb, 'deny');
    assert.deepEqual(kinds(b.ui), ['offer', 'cap']);
    assert.equal(a.shop.read().balance, 90);
    assert.equal(a.gate.ledger().paid, 1);
  });
}

test('dos pestañas a la vez, pistas distintas y tope 1, con cerrojo: se cobra una', async () => {
  const store = memStore();
  const lock = sharedLock();
  const [wa, wb] = [later(), later()];
  const a = setup({ store, answers: [wa.promise], config: { maxPaid: 1 }, lock });
  const b = setup({ store, answers: [wb.promise, 'cancel'], config: { maxPaid: 1 }, lock });
  a.gate.beforeHint(hint(1));
  const ra = a.gate.beforeHint(hint(2));
  const rb = b.gate.beforeHint(hint(1, 'q'));
  await settle();
  wa.resolve('buy');
  wb.resolve('buy');
  assert.deepEqual([await ra, await rb], ['allow', 'deny']);
  assert.equal(a.shop.read().balance, 90);
});

test('reintento de una compra que otra pestaña ya resolvió: se vuelve a preguntar, no se cobra otra sin avisar', async () => {
  const store = memStore();
  const a = setup({ store, answers: ['buy', 'cancel'] });
  a.gate.beforeHint(hint(1));
  a.shop.lose = true;
  await a.gate.beforeHint(hint(2)); // cobrada, respuesta perdida: pendiente
  const wb = later();
  const b = setup({ store, answers: [wb.promise, 'cancel'] });
  const rb = b.gate.beforeHint(hint(1, 'q'));
  await settle();
  a.ui.answers.push('buy');
  assert.equal(await a.gate.beforeHint(hint(2)), 'allow');
  wb.resolve('buy');
  assert.equal(await rb, 'deny');
  assert.deepEqual(kinds(b.ui), ['retry', 'offer']);
  assert.equal(b.shop.read().balance, 90);
});

test('el cerrojo no llega nunca: aviso sin cobro, y se puede cancelar', async () => {
  const { gate, ui, shop } = setup({ answers: ['buy', 'cancel'], lock: () => Promise.reject(new Error('AbortError')) });
  gate.beforeHint(hint(1));
  assert.equal(await gate.beforeHint(hint(2)), 'deny');
  assert.deepEqual(kinds(ui), ['offer', 'notsent']);
  assert.equal(shop.read().balance, 100);
});

test('almacén que no se puede escribir: el libro vale en memoria (una gratis, no todas)', async () => {
  const store = { getItem: () => null, setItem() { throw new Error('lleno'); } };
  const { gate, ui } = setup({ store, shop: H.closedShop('guest'), answers: ['cancel', 'cancel'] });
  assert.equal(gate.beforeHint(hint(1)), 'allow');
  assert.equal(gate.beforeHint(hint(1)), 'allow'); // ya dada
  assert.equal(await gate.beforeHint(hint(2)), 'deny');
  assert.deepEqual(kinds(ui), ['guest']);
  gate.reset(); // partida nueva: otra gratis
  assert.equal(gate.beforeHint(hint(2)), 'allow');
});

test('webLock: pide navigator.locks por nombre, no espera para siempre y sin él ejecuta igual', async () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const nav = (locks) => Object.defineProperty(globalThis, 'navigator', { value: { locks }, configurable: true });
  const run = () => H.webLock(20)('k', async () => 'hecho');
  try {
    const names = [];
    nav({ request: async (name, _o, fn) => { names.push(name); return fn(); } });
    assert.equal(await run(), 'hecho');
    assert.deepEqual(names, ['k']);
    nav({ request: (_n, o) => new Promise((_r, reject) => { o.signal.addEventListener('abort', () => reject(new Error('AbortError'))); }) });
    await assert.rejects(run(), /AbortError/);
    nav({ request: () => Promise.reject(new Error('SecurityError')) });
    assert.equal(await run(), 'hecho');
    nav(undefined);
    assert.equal(await run(), 'hecho');
  } finally {
    if (old) Object.defineProperty(globalThis, 'navigator', old);
    else delete globalThis.navigator;
  }
});

// ─── F12.13a ───

/** Almacén con fallos de escritura a voluntad y tienda idempotente que apunta los ids cobrados. */
function flaky() {
  const s = memStore();
  const w = { full: false, getItem: s.getItem, setItem(k, v) { if (w.full) throw new Error('quota'); s.setItem(k, v); } };
  return w;
}
function countingShop(reply = async () => 'confirmed') {
  const ids = new Set();
  return { blocked: null, ids, balance: async () => 100, async purchase(p) { ids.add(p.id); return reply(p); } };
}
const saved = (store) => JSON.parse(store.getItem(KEY));

test('caso G: un guardado de A falla, B compra la pista y A la pide: vale la de B, un solo cobro', async () => {
  const store = flaky();
  const shop = countingShop();
  const a = setup({ store, shop, answers: ['buy'] });
  const b = setup({ store, shop, answers: ['buy'] });
  store.full = true;
  a.gate.beforeHint(hint(1));
  assert.equal(a.gate.ledger().freeUsed, true, 'mientras nadie escriba, vale la copia en memoria');
  store.full = false;
  b.gate.beforeHint(hint(1));
  assert.equal(await b.gate.beforeHint(hint(2)), 'allow');
  assert.equal(await a.gate.beforeHint(hint(2)), 'allow');
  assert.equal(shop.ids.size, 1);
  assert.deepEqual(kinds(a.ui), []);
  assert.deepEqual(saved(store).given, ['p:1', 'p:2']);
});

test('pagada sin poder apuntarla y otra pestaña escribe: la pagada sigue dada, no se vuelve a cobrar', async () => {
  for (const other of ['usa la pendiente', 'escribe sin tocarla']) {
    const store = flaky();
    let failing = true;
    const shop = countingShop(async () => { store.full = failing; return 'confirmed'; });
    const a = setup({ store, shop, answers: ['buy', 'buy'], config: { maxPaid: 5 } });
    a.gate.beforeHint(hint(1));
    assert.equal(await a.gate.beforeHint(hint(2)), 'allow');
    store.full = failing = false;
    assert.ok(saved(store).pending, 'en el almacén quedó la compra sin cerrar');
    if (other === 'usa la pendiente') {
      const b = setup({ store, shop, answers: ['buy'], config: { maxPaid: 5 } });
      assert.equal(await b.gate.beforeHint(hint(1, 'q')), 'allow');
      assert.deepEqual(kinds(b.ui), ['retry']);
    } else store.setItem(KEY, JSON.stringify({ ...saved(store), given: ['p:1', 'z:1'] }));
    assert.equal(shop.ids.size, 1);
    assert.equal(a.gate.beforeHint(hint(2)), 'allow', other);
    assert.equal(a.gate.ledger().paid, 1, other);
    // La siguiente es otra compra, y deja escrito todo
    assert.equal(await a.gate.beforeHint(hint(3)), 'allow');
    assert.equal(shop.ids.size, 2, other);
    const led = saved(store);
    assert.ok(['p:1', 'p:2', 'p:3'].every((k) => led.given.includes(k)), other);
    assert.deepEqual([led.paid, led.pending], [2, null], other);
  }
});

test('dos pagadas sin poder apuntarlas, con otra pestaña escribiendo entre medias: ninguna se vuelve a cobrar', async () => {
  const store = flaky();
  let failing = true;
  const shop = countingShop(async () => { store.full = failing; return 'confirmed'; });
  const { gate } = setup({ store, shop, answers: ['buy', 'buy'], config: { maxPaid: 9 } });
  const other = (patch) => { store.full = false; store.setItem(KEY, JSON.stringify({ ...saved(store), ...patch })); store.full = true; };
  gate.beforeHint(hint(1));
  assert.equal(await gate.beforeHint(hint(1, 'x')), 'allow');
  other({ given: ['p:1', 'z:1'], pending: { id: 'b1', productId: 'hint', price: 10 } });
  assert.equal(await gate.beforeHint(hint(1, 'y')), 'allow'); // repite b1
  other({ given: ['p:1', 'z:1', 'w:1'], pending: null });
  assert.equal(shop.ids.size, 2);
  store.full = failing = false;
  assert.equal(await gate.beforeHint(hint(1, 'x')), 'allow');
  assert.equal(await gate.beforeHint(hint(1, 'y')), 'allow');
  assert.equal(shop.ids.size, 2);
  assert.deepEqual(gate.ledger().given, ['p:1', 'z:1', 'w:1', 'x:1', 'y:1']);
});

/** Ventana que deja cerrar durante la espera `stage`. */
function closingUi(stage, ...answers) {
  const ui = fakeUi(...answers);
  ui.stages = [];
  ui.busy = (s, cancel) => { ui.stages.push(s); if (s === stage) ui.cancel = cancel; };
  return ui;
}

test('cerrar mientras se compra: responde al momento; la pagada queda apuntada y sale sin otro cobro', async () => {
  const { promise: answer, resolve: reply } = later();
  const shop = countingShop(() => answer);
  const ui = closingUi('buying', 'buy');
  const { gate, store } = setup({ shop, ui, timeoutMs: 1000 });
  gate.beforeHint(hint(1));
  const r = gate.beforeHint(hint(2));
  await settle();
  ui.cancel?.();
  assert.equal(await Promise.race([r, settle().then(() => 'sigue abierta')]), 'deny');
  assert.equal(ui.closed, 1);
  assert.equal(saved(store).given.includes('p:2'), false);
  reply('confirmed');
  await settle();
  assert.deepEqual([saved(store).given, saved(store).paid, saved(store).pending], [['p:1', 'p:2'], 1, null]);
  assert.equal(gate.beforeHint(hint(2)), 'allow');
  assert.equal(shop.ids.size, 1);
});

test('cerrar y volver a pedirla con el cobro en camino: se espera a ese cobro, no se abre otro', async () => {
  const { promise: answer, resolve: reply } = later();
  let sent = 0;
  const shop = countingShop(() => { sent++; return answer; });
  const ui = closingUi('buying', 'buy');
  const { gate } = setup({ shop, ui, timeoutMs: 1000 });
  gate.beforeHint(hint(1));
  const first = gate.beforeHint(hint(2));
  await settle();
  ui.cancel?.();
  assert.equal(await Promise.race([first, settle().then(() => 'sigue abierta')]), 'deny');
  const again = gate.beforeHint(hint(2));
  await settle();
  reply('confirmed');
  assert.equal(await again, 'allow');
  assert.deepEqual([sent, shop.ids.size, ui.views.length], [1, 1, 1]);
});

test('cerrar antes de que la compra salga (sin turno, o mirando el saldo): no se cobra', async () => {
  const { promise: turn, resolve: go } = later();
  const shop = countingShop();
  const ui = closingUi('buying', 'buy');
  const { gate, store } = setup({ shop, ui, lock: async (_n, fn) => { await turn; return fn(); } });
  gate.beforeHint(hint(1));
  const r = gate.beforeHint(hint(2));
  await settle();
  ui.cancel?.();
  go();
  assert.equal(await r, 'deny');
  await settle();
  assert.equal(shop.ids.size, 0);
  assert.equal(saved(store).pending, null);

  const ui2 = closingUi('balance');
  const slow = { ...countingShop(), balance: () => new Promise(() => {}) };
  const b = setup({ shop: slow, ui: ui2, timeoutMs: 1000 });
  b.gate.beforeHint(hint(1));
  const q = b.gate.beforeHint(hint(2));
  await settle();
  ui2.cancel?.();
  assert.equal(await Promise.race([q, settle().then(() => 'sigue abierta')]), 'deny');
});
