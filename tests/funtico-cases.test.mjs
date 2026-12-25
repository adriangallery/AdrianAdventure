// F12.9b: el candado de los expedientes y el save-server, en el cliente (gates.ts, cases.js y el puente).  npm run test:funtico
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOOK = `export async function resolve(s, c, n) {
  try { return await n(s, c); } catch (e) {
    if (e && e.code === 'ERR_MODULE_NOT_FOUND' && /^\\.{1,2}\\//.test(s) && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c);
    throw e;
  }
}`;
register('data:text/javascript,' + encodeURIComponent(HOOK));
const G = await import('../src/funtico/campaign/gates.ts');
const P = await import('../src/funtico/campaign/progress.ts');
const C = await import('../src/funtico/campaign/cases.js');
const B = await import('../src/funtico/FunticoBridge.ts');
const S = await import('../save-server/funtico-cases.js');
const { createFunticoRelay } = await import('../save-server/funtico.js');

const UID = 42;
const CONFIG = { price: 11, productId: 'prod', itemId: 'thing', itemCount: 3 };
const ENV = { VITE_FUNTICO_GATES: '1', VITE_FUNTICO_GATES_PRICE: '11', VITE_FUNTICO_GATES_PRODUCT: 'prod', VITE_FUNTICO_GATES_ITEM: 'thing', VITE_FUNTICO_GATES_ITEM_COUNT: '3' };
const kv = (d = {}) => ({ d, getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = String(v); }, removeItem: (k) => { delete d[k]; } });
const done = (...ns) => ({ v: 1, active: {}, cases: Object.fromEntries(ns.map((n) => [n, { stars: 1, bestTimeS: 9, completions: 1 }])) });
const bag = (n) => async () => ({ ok: true, value: [{ gameItemId: 'thing', count: n }] });
const settle = () => new Promise((r) => setTimeout(r, 5));
const never = () => new Promise(() => {});

const refusal = (serverCode, status = 409) => Object.assign(new Error(`rejected: ${serverCode}`), { serverCode, status });

/** Save-server de mentira (no le consta ninguna compra): `refuse` rechaza las aperturas; `down` = 'fail' (error) o 'mute' (no contesta). */
function server(o = {}) {
  const s = { calls: [], open: [], needs: [], refuse: false, down: null, ...o };
  const answer = (name, fn = () => {}) => {
    s.calls.push(name);
    if (s.down === 'mute') return never();
    if (s.down === 'fail') return Promise.reject(new Error('caído'));
    try { fn(); } catch (e) { return Promise.reject(e); }
    return Promise.resolve({ open: [...s.open], needs: s.needs.filter((n) => !s.open.includes(n)) });
  };
  let turns = 0;
  s.remote = {
    reserve: async (n) => { const v = await answer(`reserve ${n}`); return v.open.includes(n) ? v : { ...v, turn: `t${++turns}`, seconds: 120 }; },
    release: (n, turn) => answer(`release ${n} ${turn}`),
    read: () => answer('read'),
    needs: (n) => answer(`needs ${n}`, () => { if (!s.needs.includes(n)) s.needs.push(n); }),
    open: (n, by) => answer(`open ${n} ${by}`, () => {
      if (s.refuse) throw new Error('rejected: not_enough_items');
      if (s.open.includes(n)) return;
      if (by === 'purchase') throw refusal('purchase_not_found');
      s.open.push(n);
    }),
  };
  return s;
}
function device({ srv = null, store = kv(), answers = [], items = 0, shop } = {}) {
  const seen = [];
  const ui = { busy() {}, close() {}, ask: async (v) => { seen.push(v.kind); return answers.shift() ?? 'cancel'; } };
  let ids = 0;
  const gates = new G.CaseGates({
    config: CONFIG, store, userId: UID, read: bag(items), ui, newId: () => `id${++ids}`, lock: (_n, fn) => fn(), timeoutMs: 20, bagMs: 20,
    shop: shop ?? { blocked: 'live', balance: never, purchase: never }, remote: srv?.remote ?? null, remoteMs: 20,
  });
  return { gates, store, seen, led: (n) => gates.ledger(n) };
}
const ledger = (o) => ({ [G.gateKey(UID, 3)]: JSON.stringify({ v: 1, needs: false, open: false, pending: null, ...o }) });

test('expedientes: los mismos con candado en el cliente y en el servidor', () => {
  assert.deepEqual([...S.GATED_CASES], [...G.GATED_CASES]);
});

test('el servidor deja de esperar al verificador antes de que el cliente deje de esperar al servidor', () => {
  assert.ok(S.VERIFY_MS < G.REMOTE_TIMEOUT_MS);
});

test('interruptor del cliente: apagado por defecto; ni en simulado ni sin jugador', () => {
  for (const flag of [undefined, '', '0', 'false', null]) assert.equal(C.casesOn({ flag, live: true, player: UID }), false);
  assert.equal(C.casesOn({ flag: '1', live: true, player: UID }), true);
  assert.equal(C.casesOn({ flag: '1', live: true, player: 0 }), true);
  assert.equal(C.casesOn({ flag: '1', live: false, player: UID }), false);
  for (const player of [null, '']) assert.equal(C.casesOn({ flag: '1', live: true, player }), false);
});

test('respuesta del servidor con forma rara = nada', () => {
  assert.deepEqual(C.parseCases({ open: [3], needs: [], otra: 1 }), { open: [3], needs: [] });
  for (const b of [null, undefined, 'x', {}, { open: [3] }, { open: 3, needs: [] }, { open: ['3'], needs: [] }, { open: [], needs: [0] }]) assert.equal(C.parseCases(b), null);
});

test('fusión: abierto en otro dispositivo entra sin preguntar; el candado también viaja', async () => {
  const srv = server();
  const a = device({ srv, answers: ['items'], items: 3 });
  a.gates.noteFinished(2, 'locked');
  assert.equal(await a.gates.request(3), true);
  a.gates.noteFinished(3, 'locked');
  await settle();
  assert.deepEqual([srv.open, srv.needs], [[3], [3, 4]]);

  const b = device({ srv });
  assert.equal(b.gates.closed(4, done(1, 2, 3)), false, 'antes de leer no se sabe');
  assert.equal(await b.gates.sync(), true);
  assert.equal(b.gates.closed(4, done(1, 2, 3)), true);
  assert.equal(await b.gates.enter(3, done(1, 2)), true);
  assert.deepEqual(b.seen, []);
});

test('fusión: el servidor abre lo cerrado aquí y nunca cierra lo abierto aquí', async () => {
  const opened = device({ srv: server({ open: [3] }), store: kv(ledger({ needs: true })) });
  assert.equal(await opened.gates.sync(), true);
  assert.equal(opened.gates.closed(3, done(1, 2)), false);
  const kept = device({ srv: server({ needs: [3], refuse: true }), store: kv(ledger({ needs: true, open: true })) });
  assert.equal(await kept.gates.sync(), false);
  await settle();
  assert.equal(kept.gates.closed(3, done(1, 2)), false);
});

test('por URL en un dispositivo nuevo: se pregunta al servidor antes de decidir', async () => {
  const gated = device({ srv: server({ needs: [3] }) });
  assert.equal(await gated.gates.enter(3, done(1, 2)), false);
  assert.deepEqual(gated.seen, ['offer']);
  const finished = device({ srv: server({ needs: [3] }) });
  assert.equal(await finished.gates.enter(3, done(1, 2, 3), true), true, 'completado: como siempre');
  const srv = server();
  assert.equal(await device({ srv }).gates.enter(2, done(1)), true);
  assert.deepEqual(srv.calls, [], 'el 1 y el 2 no llevan candado: ni una llamada');
});

test('tocar el caso antes de que conteste el servidor: se espera y entra sin ventana', async () => {
  const d = device({ srv: server({ open: [3] }), store: kv(ledger({ needs: true })) });
  const sync = d.gates.sync();
  assert.equal(await d.gates.request(3), true);
  assert.deepEqual(d.seen, []);
  await sync;
});

test('servidor caído o mudo: manda lo local, con tope, y lo no subido se reintenta en la carga siguiente', async () => {
  for (const down of ['fail', 'mute']) {
    const srv = server({ down });
    const d = device({ srv, answers: ['items'], items: 3 });
    d.gates.noteFinished(2, 'locked');
    assert.equal(await d.gates.request(3), true, down);
    assert.equal(d.led(3).open, true);

    const still = device({ srv, store: d.store });
    srv.calls.length = 0;
    assert.equal(await still.gates.sync(), false, down);
    await settle();
    assert.deepEqual(srv.calls, ['read'], 'caído: no insiste');

    srv.down = null;
    await device({ srv, store: d.store }).gates.sync();
    await settle();
    assert.deepEqual(srv.open, [3], down);
  }
});

test('rechazo del servidor: no cierra en local y se vuelve a intentar', async () => {
  const srv = server({ refuse: true });
  const store = kv(ledger({ needs: true, open: true, by: 'purchase' }));
  for (let i = 0; i < 2; i++) {
    const d = device({ srv, store });
    await d.gates.sync();
    await settle();
    assert.equal(d.led(3).open, true);
    assert.equal(await d.gates.enter(3, done(1, 2)), true);
  }
  assert.deepEqual(srv.calls.filter((c) => c.startsWith('open')), ['open 3 purchase', 'open 3 purchase']);
});

test('pagado: queda abierto aquí aunque al servidor aún no le conste, y se pide como compra', async () => {
  const srv = server();
  let charged = 0;
  const d = device({ srv, answers: ['buy', 'buy'], shop: { blocked: null, balance: async () => 50, purchase: async () => { charged++; return 'confirmed'; } } });
  d.gates.noteFinished(2, 'locked');
  assert.equal(await d.gates.request(3), true);
  assert.equal(charged, 1);
  assert.deepEqual(d.led(3), { v: 1, needs: true, open: true, pending: null, by: 'purchase' });
  assert.deepEqual(srv.calls.filter((c) => /^(open|reserve|release)/.test(c)), ['open 3 purchase', 'reserve 3', 'open 3 purchase'], 'antes de mirar el saldo, turno para cobrar y después');
});

/** Tienda que cobra siempre; `sent` = lo enviado. */
const till = () => {
  const s = { blocked: null, sent: [], balance: async () => 50 };
  s.purchase = async (p) => { s.sent.push(p); return 'confirmed'; };
  return s;
};
const PENDING = { id: 'viejo', productId: 'prod', price: 11 };

test('antes de cobrar se pregunta al servidor: abierto en otro dispositivo → se abre sin cobrar', async () => {
  for (const pending of [null, PENDING]) {
    const srv = server({ needs: [3] });
    const shop = till();
    const d = device({ srv, shop, store: kv(ledger({ needs: true, pending })), answers: pending ? ['buy'] : ['buy', 'buy'] });
    await d.gates.sync();
    srv.open.push(3); // el otro dispositivo, con esta página ya sincronizada
    assert.equal(await d.gates.request(3), true);
    assert.deepEqual(d.seen, pending ? ['retry'] : ['offer']);
    assert.equal(shop.sent.length, 0);
    assert.equal(d.led(3).open, true);
  }
});

test('servidor caído o mudo al ir a cobrar: no se cobra, se dice, y al volver se puede pagar', async () => {
  for (const down of ['fail', 'mute']) {
    const srv = server({ needs: [3] });
    const shop = till();
    const answers = ['buy']; // se pregunta al servidor antes de confirmar: no hay segundo toque
    const d = device({ srv, shop, store: kv(ledger({ needs: true })), answers });
    await d.gates.sync();
    srv.down = down;
    assert.equal(await d.gates.request(3), false, down);
    assert.deepEqual(d.seen, ['offer', 'unsure'], down);
    assert.equal(shop.sent.length, 0, down);
    assert.equal(d.led(3).pending, null, down);
    srv.down = null;
    answers.push('buy', 'buy');
    assert.equal(await d.gates.request(3), true, down);
    assert.equal(shop.sent.length, 1, down);
  }
});

test('comprado en otro dispositivo y sin tokens: entra sin «no te llega»; sin comprar, sí se dice', async () => {
  for (const bought of [true, false]) {
    const srv = server({ needs: [3] });
    const shop = { ...till(), balance: async () => 0 };
    const d = device({ srv, shop, store: kv(ledger({ needs: true })), answers: ['buy'] });
    await d.gates.sync();
    if (bought) srv.open.push(3);
    assert.equal(await d.gates.request(3), bought);
    assert.deepEqual(d.seen, bought ? ['offer'] : ['offer', 'poor']);
    assert.equal(shop.sent.length, 0);
  }
});

test('entre la confirmación y el cobro se vuelve a preguntar: caído, no se cobra; abierto en otro sitio, entra sin cobrar', async () => {
  for (const [change, ok, seen] of [[{ down: 'fail' }, false, ['offer', 'confirm', 'notsent']], [{ open: [3] }, true, ['offer', 'confirm']]]) {
    const srv = server({ needs: [3] });
    const shop = till();
    shop.balance = async () => { Object.assign(srv, change); return 50; }; // después de la primera pregunta
    const d = device({ srv, shop, store: kv(ledger({ needs: true })), answers: ['buy', 'buy'] });
    assert.equal(await d.gates.request(3), ok);
    assert.deepEqual(d.seen, seen);
    assert.equal(shop.sent.length, 0);
  }
});

test('compra sin confirmar y servidor mudo: no se reenvía ni se dice que no se ha cobrado; su id se conserva', async () => {
  const shop = till();
  const d = device({ srv: server({ down: 'mute' }), shop, store: kv(ledger({ needs: true, pending: PENDING })), answers: ['buy'] });
  assert.equal(await d.gates.request(3), false);
  assert.deepEqual(d.seen, ['retry', 'retry']);
  assert.equal(shop.sent.length, 0);
  assert.deepEqual(d.led(3).pending, PENDING);
});

test('interruptor de casos apagado (sin `remote`): se cobra como siempre', async () => {
  const shop = till();
  const d = device({ shop, store: kv(ledger({ needs: true })), answers: ['buy', 'buy'] });
  assert.equal(await d.gates.request(3), true);
  assert.deepEqual(d.seen, ['offer', 'confirm']);
  assert.equal(shop.sent.length, 1);
  assert.equal(d.led(3).open, true);
});

test('solo se cobra con `purchase_not_found`: 404, red, 5xx, otro rechazo o respuesta rara, no; y se dice', async () => {
  const fail = (e) => async () => { throw e; };
  const cases = {
    404: fail(refusal(undefined, 404)),
    red: fail(new TypeError('Failed to fetch')),
    500: fail(refusal(undefined, 500)),
    502: fail(refusal('funtico_unavailable', 502)),
    504: fail(refusal('purchase_timeout', 504)),
    'sin verificador': fail(refusal('purchase_unavailable')),
    'nombrado en el mensaje, no como código': fail(new Error('purchase_not_found')),
    'error vacío': fail(undefined),
    'no lo abre ni lo niega': async () => ({ open: [], needs: [3] }),
    vacía: async () => null,
  };
  for (const [name, open] of Object.entries(cases)) {
    for (const read of [async () => ({ open: [], needs: [3] }), async () => null]) {
      const shop = till();
      const d = device({ srv: { remote: { read, needs: read, open } }, shop, store: kv(ledger({ needs: true })), answers: ['buy'] });
      assert.equal(await d.gates.request(3), false, name);
      assert.deepEqual(d.seen, ['offer', 'unsure'], name);
      assert.equal(shop.sent.length, 0, name);
      assert.deepEqual([d.led(3).open, d.led(3).pending], [false, null], name);
    }
  }
});

test('dos dispositivos, una sola compra: pagado en uno sin llegar a apuntarse en el servidor, el otro abre sin cobrar', async () => {
  const paid = new Set();
  const srv = S.createCases({ itemId: 'thing', itemCount: '3', env: 'staging', dir: mkdtempSync(join(tmpdir(), 'cases-')), verifyPurchase: async ({ chapter }) => paid.has(chapter) });
  const un = (r) => { if (r.status !== 200) throw refusal(r.body.error, r.status); return r.body; };
  const send = (o) => ({ userId: UID, bodyText: JSON.stringify(o) });
  let cut = false; // sin red justo después de cobrar
  const remote = {
    read: async () => un(await srv.list({ userId: UID })),
    needs: async (chapter) => un(await srv.needs(send({ chapter }))),
    open: async (chapter, by) => { if (cut) throw new TypeError('Failed to fetch'); return un(await srv.open(send({ chapter, by }))); },
    reserve: async (chapter, id) => un(await srv.reserve(send({ chapter, id }))),
    release: async (chapter, turn) => un(await srv.release(send({ chapter, turn }))),
  };
  let charges = 0;
  const shop = { blocked: null, balance: async () => 50, purchase: async () => { charges++; paid.add(3); cut = true; return 'confirmed'; } };
  const a = device({ srv: { remote }, shop, answers: ['buy', 'buy'] });
  a.gates.noteFinished(2, 'locked');
  await settle();
  assert.equal(await a.gates.request(3), true);
  assert.equal(charges, 1);
  cut = false;
  assert.deepEqual((await remote.read()).open, [], 'el servidor no se enteró');
  const b = device({ srv: { remote }, shop, answers: ['buy', 'buy'] });
  assert.equal(await b.gates.request(3), true);
  assert.equal(charges, 1);
  assert.equal(b.led(3).open, true);
  assert.deepEqual((await remote.read()).open, [3]);
});

/** El servidor de verdad (sin relay), con reloj propio. `paid` = lo que Funtico da por comprado. */
function realServer() {
  const w = { t: 1e12, paid: false, doubts: [], down: false, releases: 0 };
  const srv = S.createCases({
    itemId: 'thing', itemCount: '3', env: 'staging', dir: mkdtempSync(join(tmpdir(), 'cases-')), now: () => w.t, log: { warn() {} },
    verifyPurchase: async ({ doubt }) => { w.doubts.push(doubt); if (w.paid === null) throw new Error('no se sabe'); return w.paid; },
  });
  const call = async (fn, o) => {
    if (w.down) throw new TypeError('Failed to fetch');
    const r = await srv[fn]({ userId: UID, bodyText: JSON.stringify(o) });
    if (r.status !== 200) throw refusal(r.body.error, r.status);
    return r.body;
  };
  w.remote = {
    read: () => call('list'), needs: (chapter) => call('needs', { chapter }), open: (chapter, by) => call('open', { chapter, by }),
    reserve: async (chapter, id) => { const v = C.parseTurn(await call('reserve', { chapter, id }), chapter); assert.ok(v); return v; },
    release: (chapter, turn) => { w.releases++; return call('release', { chapter, turn }); },
  };
  return w;
}
const buyer = (srv, id, purchase, o = {}) => {
  const shop = { blocked: null, sent: [], balance: async () => 50, purchase: async (p) => { shop.sent.push(p); return purchase(p); } };
  const d = device({ srv, shop, answers: ['buy', 'buy'], ...o, store: o.store ?? kv(ledger({ needs: true })) });
  let n = 0;
  Object.assign(d.gates.d, { newId: () => `${id}${++n}`, now: () => srv.t, remoteMs: 2000 });
  return { ...d, shop };
};

test('dos dispositivos confirman a la vez: un solo cobro; el otro ve «ocupado» y, cuando se apunta, entra sin pagar', async () => {
  const srv = realServer();
  let settlePay;
  const pay = () => new Promise((ok) => { settlePay = () => { srv.paid = true; ok('confirmed'); }; });
  // Los dos con la confirmación a la vista antes de que ninguno pague
  let ready = 0; let go;
  const both = new Promise((r) => { go = r; });
  const [a, b] = ['a', 'b'].map((id) => {
    const d = buyer(srv, id, pay);
    const { ui } = d.gates.d;
    const ask = ui.ask;
    d.views = [];
    ui.ask = async (v) => { d.views.push(v); if (v.kind === 'confirm') { if (++ready === 2) go(); await both; } return ask(v); };
    d.gates.timeoutMs = 2000;
    return d;
  });
  const runs = [a, b].map((d) => d.gates.request(3));
  const loser = await Promise.race(runs.map(async (r, i) => { await r; return i; }));
  assert.equal(await runs[loser], false);
  const [lost, won] = loser === 0 ? [a, b] : [b, a];
  assert.deepEqual([lost.shop.sent.length, won.shop.sent.length], [0, 1]);
  assert.deepEqual(lost.views.map((v) => [v.kind, v.wait]), [['offer', undefined], ['confirm', undefined], ['busy', 120]]);
  assert.equal(lost.led(3).pending, null);
  settlePay();
  assert.equal(await runs[1 - loser], true);
  assert.equal(won.led(3).hold, undefined, 'abierto: el libro ya no lo necesita');
  const again = buyer(srv, 'c', pay, { store: lost.store });
  assert.equal(await again.gates.request(3), true);
  assert.equal(again.shop.sent.length, 0);
});

test('compra dudosa: no suelta el turno; recargar y reintentar repite el mismo cobro sin bloquearse; otro dispositivo espera', async () => {
  const srv = realServer();
  const a = buyer(srv, 'a', async () => 'unknown');
  assert.equal(await a.gates.request(3), false);
  assert.equal(srv.releases, 0);
  const b = buyer(srv, 'b', async () => 'confirmed');
  assert.equal(await b.gates.request(3), false);
  assert.deepEqual([b.shop.sent.length, b.seen.at(-1)], [0, 'busy']);
  const a2 = buyer(srv, 'z', async () => 'confirmed', { store: a.store, answers: ['buy'] });
  assert.equal(await a2.gates.request(3), true);
  assert.deepEqual(a2.shop.sent, a.shop.sent, 'mismo id de compra');
});

test('turno caducado con una compra dudosa: solo se da otro si Funtico asegura que no hubo compra', async () => {
  for (const [paid, charges, ok] of [[true, 0, true], [null, 0, false], [false, 1, true]]) {
    const srv = realServer();
    const a = buyer(srv, 'a', async () => 'unknown');
    await a.gates.request(3);
    const { t } = srv;
    srv.t += S.HOLD_MS;
    const b = buyer(srv, 'b', async () => 'confirmed');
    b.gates.d.ui.ask = ((ask) => async (v) => { if (v.kind === 'confirm') srv.paid = paid; return ask(v); })(b.gates.d.ui.ask);
    assert.equal(await b.gates.request(3), ok, String(paid));
    assert.equal(b.shop.sent.length, charges, String(paid));
    assert.ok(srv.doubts.some((d) => d?.since === t), 'el verificador sabe que hay una dudosa');
    if (paid !== false) continue;
    // Y el primero, al volver, ya no puede cobrar por su cuenta
    const a2 = buyer(srv, 'z', async () => 'confirmed', { store: a.store, answers: ['buy'] });
    assert.equal(await a2.gates.request(3), false);
    assert.deepEqual([a2.shop.sent.length, a2.seen], [0, ['retry', 'busy']]);
  }
});

test('rechazada o sin saldo: seguro que no se cobró, se suelta y otro dispositivo puede pagar ya', async () => {
  for (const no of ['rejected', 'insufficient']) {
    const srv = realServer();
    const a = buyer(srv, 'a', async () => no);
    assert.equal(await a.gates.request(3), false);
    await settle();
    assert.equal(srv.releases, 1, no);
    const b = buyer(srv, 'b', async () => { srv.paid = true; return 'confirmed'; });
    assert.equal(await b.gates.request(3), true, no);
    assert.equal(b.shop.sent.length, 1, no);
  }
});

test('servidor caído al pedir turno, turno de forma rara o libro que no guarda: no se cobra', async () => {
  const view = { open: [], needs: [3] };
  const odd = [async () => { throw new TypeError('Failed to fetch'); }, async () => view, async () => null, async () => ({ ...view, turn: 't' }), never];
  for (const reserve of odd) {
    const srv = realServer();
    srv.remote.reserve = reserve;
    const a = buyer(srv, 'a', async () => 'confirmed');
    a.gates.d.remoteMs = 50;
    assert.equal(await a.gates.request(3), false);
    assert.deepEqual([a.shop.sent.length, a.seen.at(-1), a.led(3).pending], [0, 'notsent', null]);
  }
  const srv = realServer();
  const store = kv(ledger({ needs: true }));
  store.setItem = () => { throw new Error('lleno'); };
  const a = buyer(srv, 'a', async () => 'confirmed', { store });
  assert.equal(await a.gates.request(3), false);
  assert.deepEqual([a.shop.sent.length, a.seen.at(-1)], [0, 'notsent']);
});

test('dormido con el turno en la mano: no se cobra con uno que puede caducar', async () => {
  for (const jump of [S.HOLD_MS, -5000]) {
    const srv = realServer();
    const { reserve } = srv.remote;
    srv.remote.reserve = async (...q) => { const r = await reserve(...q); srv.t += jump; return r; };
    const a = buyer(srv, 'a', async () => 'confirmed');
    assert.equal(await a.gates.request(3), false);
    assert.deepEqual([a.shop.sent.length, a.seen.at(-1)], [0, 'notsent']);
    assert.deepEqual([srv.releases, a.led(3).hold], [1, undefined], 'no se cobró: se suelta');
    assert.ok((await srv.remote.reserve(3, 'otro')).turn);
  }
});

test('la compra que se iba a repetir ya no está al recibir el turno («changed»): no se cobra y se suelta', async () => {
  const srv = realServer();
  const store = kv(ledger({ needs: true, pending: PENDING }));
  const { reserve } = srv.remote;
  srv.remote.reserve = async (...q) => {
    const r = await reserve(...q);
    store.setItem(G.gateKey(UID, 3), JSON.stringify({ ...JSON.parse(store.getItem(G.gateKey(UID, 3))), pending: null }));
    return r;
  };
  const a = buyer(srv, 'a', async () => 'confirmed', { store, answers: ['buy'] });
  assert.equal(await a.gates.request(3), false);
  assert.deepEqual([a.shop.sent.length, a.seen, srv.releases], [0, ['retry', 'offer'], 1]);
  assert.ok((await reserve(3, 'otro')).turn);
});

test('dos pestañas (mismo libro, mismo id de turno): con cerrojo, un cobro; sin él, los dos envíos llevan el mismo id de compra', async () => {
  for (const locked of [true, false]) {
    const srv = realServer();
    const store = kv(ledger({ needs: true, hold: 'h1' }));
    const pay = async () => { await settle(); srv.paid = true; return 'confirmed'; };
    let tail = Promise.resolve();
    const mutex = (_n, fn) => { const run = tail.then(fn); tail = run.catch(() => {}); return run; };
    let ready = 0; let go;
    const both = new Promise((r) => { go = r; });
    const tabs = ['a', 'b'].map((id) => {
      const d = buyer(srv, id, pay, { store });
      const { ask } = d.gates.d.ui;
      d.gates.d.ui.ask = async (v) => { if (v.kind === 'confirm') { if (++ready === 2) go(); await both; } return ask(v); };
      d.gates.timeoutMs = 2000;
      if (locked) d.gates.lock = mutex;
      return d;
    });
    assert.deepEqual(await Promise.all(tabs.map((d) => d.gates.request(3))), [true, true]);
    const sent = tabs.flatMap((d) => d.shop.sent.map((p) => p.id));
    assert.equal(new Set(sent).size, 1, String(sent));
    if (locked) assert.equal(sent.length, 1);
  }
});

test('id de turno: nuevo tras soltarlo; el mismo si no se sabe si se soltó o la compra es dudosa', async () => {
  for (const [status, lost, same] of [['rejected', false, false], ['rejected', true, true], ['unknown', false, true]]) {
    const srv = realServer();
    const ids = [];
    const { reserve, release } = srv.remote;
    srv.remote.reserve = (n, id) => { ids.push(id); return reserve(n, id); };
    srv.remote.release = lost ? async () => { throw new TypeError('Failed to fetch'); } : release;
    const a = buyer(srv, 'a', async () => status, { answers: ['buy', 'buy', 'buy', 'buy'] });
    assert.equal(await a.gates.request(3), false);
    assert.ok(ids.length >= 2);
    assert.equal(ids[0] === ids[1], same, `${status} ${lost}`);
    assert.equal(a.seen.includes('busy'), false, 'no se bloquea a sí mismo');
  }
});

test('otro dispositivo está pagando y el verificador, por eso, no se pronuncia: «ocupado», no «no se pudo iniciar»', async () => {
  const srv = realServer();
  const held = await srv.remote.reserve(3, 'otro');
  srv.paid = null;
  const b = buyer(srv, 'b', async () => 'confirmed', { answers: ['buy'] });
  assert.equal(await b.gates.request(3), false);
  assert.deepEqual([b.seen, b.shop.sent.length, srv.releases], [['offer', 'busy'], 0, 0]);
  // Nadie lo tiene y sigue sin saberse: no se cobra y se dice
  await srv.remote.release(3, held.turn);
  const c = buyer(srv, 'c', async () => 'confirmed', { answers: ['buy'] });
  assert.equal(await c.gates.request(3), false);
  assert.deepEqual([c.seen, c.shop.sent.length], [['offer', 'unsure'], 0]);
});

test('sin cerrojo, otra pestaña paga con el mismo turno mientras esta pregunta quién lo tiene: no se le suelta', async () => {
  for (const [name, before, during, releases, alone] of [
    ['con cerrojo, nadie más', {}, null, 1, true],
    ['sin cerrojo, la otra puede haber leído el id recién escrito', {}, null, 0, false],
    ['cerrojo que no dice si lo es', {}, null, 0, undefined],
    ['la otra ya lo ha enviado', {}, { pending: PENDING }, 0, true],
    ['la otra ha pedido el turno y aún no lo ha enviado', { hold: 'h1' }, null, 0, true],
  ]) {
    const srv = realServer();
    srv.paid = null;
    const store = kv(ledger({ needs: true, ...before }));
    const { reserve } = srv.remote;
    srv.remote.reserve = async (n, id) => {
      srv.paid = false; // ya se puede saber: se concede
      const r = await reserve(n, id);
      if (during) store.setItem(G.gateKey(UID, 3), JSON.stringify({ ...JSON.parse(store.getItem(G.gateKey(UID, 3))), ...during }));
      return r;
    };
    const b = buyer(srv, 'b', async () => 'confirmed', { store, answers: ['buy'] });
    b.gates.lock = (_n, fn) => fn(alone);
    assert.equal(await b.gates.request(3), false, name);
    assert.deepEqual([srv.releases, b.shop.sent.length], [releases, 0], name);
    assert.equal((await reserve(3, 'otro')).busy === undefined, releases === 1, name);
  }
});

test('el cerrojo entre pestañas dice si de verdad lo es', async () => {
  const { webLock } = await import('../src/funtico/campaign/hints.ts');
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const granted = { request: async (_n, _o, fn) => fn({}) };
  const refused = { request: async () => { throw new Error('SecurityError'); } };
  try {
    for (const [locks, alone] of [[granted, true], [undefined, false], [refused, false]]) {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks } });
      assert.equal(await webLock(50)('x', async (a) => a), alone);
    }
  } finally {
    if (was) Object.defineProperty(globalThis, 'navigator', was); else delete globalThis.navigator;
  }
});

test('libro local con la compra pendiente dañada: se pide turno con otro id, no con el que ya cobró', () => {
  const at = (o) => G.readGate(kv(ledger(o)), G.gateKey(UID, 3)).hold;
  assert.equal(at({ hold: 'h1' }), 'h1');
  assert.equal(at({ hold: 'h1', pending: PENDING }), 'h1');
  assert.equal(at({ hold: 'h1', pending: { id: 'x' } }), undefined);
  for (const pending of [0, '', false]) assert.equal(at({ hold: 'h1', pending }), undefined, JSON.stringify(pending));
  for (const hold of [7, '', 'a b', null]) assert.equal(at({ hold }), undefined);
});

test('turno: solo valen concedido, ocupado o ya abierto', () => {
  const v = { open: [], needs: [3] };
  assert.deepEqual(C.parseTurn({ ...v, turn: 't', seconds: 9 }, 3), { ...v, turn: 't', seconds: 9 });
  assert.deepEqual(C.parseTurn({ ...v, busy: 9 }, 3), { ...v, busy: 9 });
  assert.deepEqual(C.parseTurn({ open: [3], needs: [] }, 3), { open: [3], needs: [] });
  for (const o of [{}, { turn: 't' }, { turn: '', seconds: 9 }, { turn: 't', seconds: 0 }, { turn: 't', seconds: '9' }, { busy: 0 }, { busy: null }, { busy: 9, turn: 't', seconds: 9 }]) {
    assert.equal(C.parseTurn({ ...v, ...o }, 3), null, JSON.stringify(o));
  }
  assert.equal(C.parseTurn({ open: [4], needs: [] }, 3), null);
});

test('sincronización fallida: no queda fijada, el siguiente intento la repite; la buena no se repite', async () => {
  const srv = server({ open: [3], down: 'fail' });
  const d = device({ srv, store: kv(ledger({ needs: true })) });
  assert.equal(await d.gates.sync(), false);
  srv.down = null;
  assert.equal(await d.gates.request(3), true);
  assert.deepEqual(d.seen, [], 'abierto en el servidor: sin ventana');
  await d.gates.sync();
  assert.deepEqual(srv.calls, ['read', 'read']);
});

test('enter() con el servidor mudo en un caso no abierto: un solo tope y pregunta con el libro local', async () => {
  const srv = server({ down: 'mute' });
  const d = device({ srv, store: kv(ledger({ needs: true })) });
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r('colgado'), 2000); });
  assert.equal(await Promise.race([d.gates.enter(3, done(1, 2)), late]), false);
  clearTimeout(timer);
  assert.deepEqual(d.seen, ['offer']);
  assert.deepEqual(srv.calls, ['read'], 'no se espera un segundo tope');
});

test('una compra pendiente sobrevive a la fusión, se abra o no el caso', async () => {
  for (const o of [{ open: [3] }, { needs: [3] }]) {
    const d = device({ srv: server(o), store: kv(ledger({ pending: PENDING })) });
    assert.equal(await d.gates.sync(), true);
    assert.deepEqual(d.led(3), { v: 1, needs: !!o.needs, open: !!o.open, pending: PENDING });
  }
});

test('sin servidor: el libro queda como siempre, sin campos nuevos', async () => {
  const d = device({ answers: ['items'], items: 3 });
  d.gates.noteFinished(2, 'locked');
  assert.equal(await d.gates.sync(), false);
  assert.equal(await d.gates.request(3), true);
  assert.deepEqual(d.led(3), { v: 1, needs: true, open: true, pending: null });
});

test('puente en vivo: rutas, cuerpo y token; 404, rechazo y basura son error', async () => {
  const sent = [];
  let reply = [200, { open: [3], needs: [] }];
  const p = new B.LivePlatform({
    sdkLoader: async () => ({ FunticoSDK: { Instance: { Initialize: async () => {}, getUserToken: () => 'jwt' } }, FunticoEnvironment: { PROD: 0, STAGING: 1 } }),
    token: 't', env: 'staging', apiBaseUrl: '/save-api/funtico', publicGameKey: 'pub',
    fetch: async (url, init) => {
      sent.push([init.method, url, init.body, init.headers.Authorization]);
      return { ok: reply[0] < 300, status: reply[0], text: async () => JSON.stringify(reply[1]) };
    },
  });
  await p.init();
  assert.deepEqual(await p.getCases(), { open: [3], needs: [] });
  await p.markCaseGated(4);
  await p.openCase(3, 'items');
  assert.deepEqual(sent, [
    ['GET', '/save-api/funtico/cases', undefined, 'Bearer jwt'],
    ['POST', '/save-api/funtico/cases/needs', '{"chapter":4}', 'Bearer jwt'],
    ['POST', '/save-api/funtico/cases/open', '{"chapter":3,"by":"items"}', 'Bearer jwt'],
  ]);
  sent.length = 0;
  reply = [200, { open: [], needs: [4], busy: 7 }];
  assert.deepEqual(await p.reserveCase(4, 'h1'), reply[1]);
  await p.releaseCase(4, 't1');
  assert.deepEqual(sent.map((x) => x.slice(0, 3)), [
    ['POST', '/save-api/funtico/cases/reserve', '{"chapter":4,"id":"h1"}'],
    ['POST', '/save-api/funtico/cases/release', '{"chapter":4,"turn":"t1"}'],
  ]);
  reply = [200, { open: [], needs: [4] }];
  await assert.rejects(p.reserveCase(4, 'h1'));
  for (const r of [[404, 'x'], [409, { error: 'not_enough_items' }], [502, {}], [200, { ok: true }]]) {
    reply = r;
    await assert.rejects(p.getCases(), JSON.stringify(r));
  }
});

/** installGates y el mapa, empaquetados con un Phaser de mentira y esas variables de compilación. */
async function page(env) {
  const { build } = await import('esbuild');
  const root = new URL('..', import.meta.url).pathname;
  const out = await build({
    stdin: {
      contents: `export { installGates } from './src/funtico/campaign/installGates';
        export { CampaignMapScene } from './src/funtico/campaign/CampaignMapScene';`,
      resolveDir: root, loader: 'ts',
    },
    bundle: true, write: false, format: 'esm', logLevel: 'error', alias: { '@': `${root}src` },
    define: { 'import.meta.env': JSON.stringify(env) }, loader: { '.woff2': 'empty', '.png': 'empty' },
    plugins: [{
      name: 'phaser', setup(b) {
        b.onResolve({ filter: /^phaser$/ }, () => ({ path: 'phaser', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'const P = new Proxy(function () {}, { get: (_t, k) => (k === "prototype" ? {} : k === Symbol.toPrimitive ? () => 0 : P), apply: () => P }); module.exports = P;' }));
      },
    }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}

test('404 de /cases = apagado en el save-server, no un fallo; y el código del rechazo llega a quien decide si cobra', async () => {
  const { installGates } = await page({ ...ENV, VITE_FUNTICO_CASES: '1' });
  for (const [error, read] of [[{ status: 404 }, null], [{ status: 404, serverCode: 'x' }, 'error'], [{ status: 502 }, 'error'], [{}, 'error']]) {
    Object.assign(globalThis, { window: globalThis, localStorage: kv() });
    const cases = async () => ({ ok: false, error: { code: 'rejected', message: 'cases', ...error } });
    const gates = installGates({ mode: 'live', getInventory: bag(0), getCases: cases, markCaseGated: cases, openCase: cases }, { guest: false, userId: UID, player: UID, search: '?token=x' });
    assert.equal(await gates.d.remote.read().catch(() => 'error'), read, JSON.stringify(error));
    assert.equal(await gates.d.remote.open(3, 'purchase').catch((e) => e.serverCode), error.serverCode, JSON.stringify(error));
  }
});

test('de punta a punta (relay, puente en vivo, installGates y buy): con un `false` del verificador se cobra; con una duda, no', async () => {
  const { installGates } = await page({ ...ENV, VITE_FUNTICO_CASES: '1' });
  for (const [verdict, charges] of [[false, 1], [undefined, 0], [true, 0]]) {
    const answers = [];
    const relay = createFunticoRelay({
      env: { FUNTICO_ENABLED: '1', FUNTICO_PUBLIC_KEY: 'pub-0123456789', FUNTICO_PRIVATE_KEY: 'priv-ABCDEFGH-0123456789-zyxwvuts', FUNTICO_CASES_ENABLED: '1', FUNTICO_CASES_ITEM: 'thing', FUNTICO_CASES_ITEM_COUNT: '3' },
      dataDir: mkdtempSync(join(tmpdir(), 'cases-')), log: { warn() {}, error() {} }, verifyPurchase: async () => verdict,
      fetch: async () => new Response(JSON.stringify({ UserId: UID }), { status: 200, headers: { 'content-type': 'application/json' } }),
    });
    const bridge = B.wrapPlatform(new B.LivePlatform({
      sdkLoader: async () => ({ FunticoSDK: { Instance: { Initialize: async () => {}, getUserToken: () => 'jwt' } }, FunticoEnvironment: { PROD: 0, STAGING: 1 } }),
      token: 't', env: 'staging', apiBaseUrl: '/save-api/funtico', publicGameKey: 'pub',
      fetch: async (url, init) => {
        const r = await relay({ method: init.method, path: url.replace('/save-api/funtico', ''), headers: { authorization: init.headers.Authorization }, bodyText: init.body ?? '' });
        if (url.endsWith('/open')) answers.push(r.status);
        return { ok: r.status < 300, status: r.status, text: async () => r.body };
      },
    }), 't');
    await bridge.init();
    Object.assign(globalThis, { window: globalThis, localStorage: kv() });
    const { remote } = installGates(bridge, { guest: false, userId: UID, player: UID, search: '?token=x' }).d;
    const shop = till(); // en vivo aún no hay cobro: la tienda es lo único de mentira
    const d = device({ srv: { remote }, shop, store: kv(ledger({ needs: true })), answers: ['buy', 'buy'] });
    d.gates.d.remoteMs = 2000;
    assert.equal(await d.gates.request(3), verdict !== undefined, String(verdict));
    assert.equal(shop.sent.length, charges, String(verdict));
    assert.equal(answers[0], { false: 409, undefined: 502, true: 200 }[verdict]);
  }
});

test('el mapa: encendido se repinta con lo del servidor; apagado, ni una llamada', async () => {
  const el = () => ({ style: {}, dataset: {}, setAttribute() {}, addEventListener() {}, appendChild() {}, replaceChildren() {}, remove() {}, focus() {} });
  for (const [env, calls, repaints, open] of [[{ ...ENV, VITE_FUNTICO_CASES: '1' }, 1, 1, true], [ENV, 0, 0, false], [{ VITE_FUNTICO_CASES: '1' }, 0, 0, false]]) {
    const { installGates, CampaignMapScene } = await page(env);
    const store = kv(ledger({ needs: true }));
    Object.assign(globalThis, { window: globalThis, location: new URL('http://x/index.html?token=x'), localStorage: store, document: { body: el(), createElement: el }, addEventListener() {}, removeEventListener() {} });
    let asked = 0;
    const cases = async () => { asked++; return { ok: true, value: { open: [3], needs: [] } }; };
    const bridge = { mode: 'live', getInventory: bag(0), getCases: cases, markCaseGated: cases, openCase: cases };
    const gates = installGates(bridge, { guest: false, userId: UID, player: UID, search: '?token=x' });
    let painted = 0;
    const map = Object.assign(Object.create(CampaignMapScene.prototype), { gates, ready: true, sys: { isActive: () => true }, scale: {}, refresh() { painted++; }, layout() {} });
    await map.syncGates();
    await settle();
    assert.deepEqual([asked, painted, G.readGate(store, G.gateKey(UID, 3)).open], [calls, repaints, open], JSON.stringify(env));
  }
});

test('invitado: su libro no llega al servidor ni al jugador; el del jugador se conserva al registrarse', async () => {
  const store = kv({ ...ledger({ needs: true, open: true }), [G.gateKey(P.GUEST_ID, 4)]: JSON.stringify({ v: 1, needs: false, open: true, pending: null }) });
  P.migrateGuest(store, UID, Object.keys(store.d));
  const srv = server();
  const d = device({ srv, store });
  await d.gates.sync();
  await settle();
  assert.deepEqual(srv.open, [3]);
  assert.equal(d.led(4).open, false);
});

test('F12.6b17: sin saber si ya está comprado, la ventana no dice «no se ha cobrado nada» sino que no se puede comprobar', () => {
  const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  assert.match(src('funtico/campaign/gateDialog.ts'), /unsure: 'gate\.unsure'/);
  const chars = src('i18n/fonts/DotGothic16-subset.chars.txt');
  const says = { en: [/ALREADY BOUGHT/, /THIS TRY CHARGED NOTHING/, /LATER/], es: [/YA ESTÁ COMPRADO/, /ESTE INTENTO NO HA COBRADO/, /MÁS TARDE/], ja: [/購入済み/, /今回の支払いは発生していません/, /後で/] };
  for (const [lang, parts] of Object.entries(says)) {
    const l = JSON.parse(src(`funtico/i18n/locales/${lang}.json`));
    for (const re of parts) assert.match(l['gate.unsure'], re, lang);
    // la misma ventana que `gate.busy`, que ya cabe a 568x320: como mucho unas letras más
    assert.ok(l['gate.unsure'].length <= l['gate.busy'].length + 8, `${lang}: ${l['gate.unsure'].length}`);
  }
  const ja = JSON.parse(src('funtico/i18n/locales/ja.json'))['gate.unsure'];
  assert.deepEqual([...ja].filter((c) => !chars.includes(c)), [], 'todo está en la fuente');
});
