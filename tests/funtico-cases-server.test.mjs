// F12.9b: los expedientes con candado en el save-server (funtico-cases.js tras el relay).  npm run test:funtico-server
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFunticoRelay } from '../save-server/funtico.js';
import { HOLD_MS, LOCK_STALE_MS, LOCK_WAIT_MS, TMP_STALE_MS, createCases } from '../save-server/funtico-cases.js';

const USERS = { 'Bearer jwt-ana': 11, 'Bearer jwt-bea': 22 };
const ANA = 'Bearer jwt-ana';
const BEA = 'Bearer jwt-bea';
const ITEM = 'lab_floppy';
const baseEnv = () => ({
  FUNTICO_ENABLED: '1', FUNTICO_PUBLIC_KEY: 'pub-0123456789', FUNTICO_PRIVATE_KEY: 'priv-ABCDEFGH-0123456789-zyxwvuts',
  FUNTICO_CASES_ENABLED: '1', FUNTICO_CASES_ITEM: ITEM, FUNTICO_CASES_ITEM_COUNT: '3',
});
const item = (Count, GameItemId = ITEM, IsGameItem = true) => ({ ItemId: 5, GameItemId, Name: 'x', Count, IsGameItem });

function mk({ env = baseEnv(), dataDir = mkdtempSync(join(tmpdir(), 'cases-')), verifyPurchase, timeoutMs, now, slowUser = 0, bags = {} } = {}) {
  const f = { calls: [], bags, bag: null };
  const warns = [];
  const res = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    const user = USERS[init.headers.Authorization];
    f.calls.push(`${init.method} ${u.pathname}${u.search}`);
    if (user === undefined) return res(401, 'no');
    if (u.pathname === '/User/get-full-data' && slowUser) await new Promise((r) => { setTimeout(r, slowUser); });
    if (u.pathname === '/User/get-full-data') return res(200, { UserId: user });
    if (u.pathname === '/Inventory') return f.bag ? f.bag(res) : res(200, { Items: f.bags[user] ?? [] });
    return res(404, 'nope');
  };
  const relay = createFunticoRelay({ env, fetch, dataDir, verifyPurchase, timeoutMs, now, log: { warn: (m) => warns.push(m), error() {} } });
  const call = async (method, path, body, auth = ANA) => {
    const r = await relay({ method, path, headers: auth ? { authorization: auth } : {}, bodyText: body === undefined ? '' : JSON.stringify(body) });
    let parsed = r.body;
    try { parsed = JSON.parse(r.body); } catch { /* texto */ }
    return { status: r.status, body: parsed };
  };
  return {
    f, warns, dataDir, call,
    list: (auth) => call('GET', '/cases', undefined, auth),
    needs: (chapter, auth) => call('POST', '/cases/needs', { chapter }, auth),
    open: (chapter, by = 'items', auth = ANA) => call('POST', '/cases/open', { chapter, by }, auth),
    reserve: (id, auth = ANA, chapter = 3) => call('POST', '/cases/reserve', { chapter, id }, auth),
    release: (turn, auth = ANA, chapter = 3) => call('POST', '/cases/release', { chapter, turn }, auth),
    bagReads: () => f.calls.filter((c) => c === 'GET /Inventory').length,
  };
}

test('expedientes: apagado o a medias, 404 y ni una llamada a Funtico', async () => {
  const off = [{ FUNTICO_CASES_ENABLED: undefined }, { FUNTICO_CASES_ENABLED: '0' }, { FUNTICO_CASES_ITEM: '' },
    ...[undefined, '', '0', '-1', '1.5', 'x'].map((v) => ({ FUNTICO_CASES_ITEM_COUNT: v }))];
  for (const o of off) {
    const s = mk({ env: { ...baseEnv(), ...o } });
    const none = await s.call('GET', '/no-existe');
    for (const r of [await s.list(), await s.needs(3), await s.open(3), await s.reserve('a'), await s.release('t')]) assert.deepEqual(r, none, JSON.stringify(o));
    assert.equal(none.status, 404);
    assert.equal(s.f.calls.length, 0);
    assert.equal(s.warns.length, 'FUNTICO_CASES_ENABLED' in o ? 0 : 1);
  }
});

test('expedientes: sin sesión o con una que Funtico no reconoce, 401', async () => {
  const s = mk({ bags: { 11: [item(3)] } });
  for (const auth of [null, 'Bearer otro', 'Basic abc']) {
    for (const r of [await s.list(auth), await s.needs(3, auth), await s.open(3, 'items', auth), await s.reserve('a', auth), await s.release('t', auth)]) assert.equal(r.status, 401, String(auth));
  }
  assert.equal(s.bagReads(), 0);
});

test('expedientes: con los ítems abre; otro jugador no ve nada ni puede decir que es otro', async () => {
  const s = mk({ bags: { 11: [item(2), item(1)] } });
  assert.deepEqual((await s.list()).body, { open: [], needs: [] });
  assert.deepEqual(await s.needs(3), { status: 200, body: { open: [], needs: [3] } });
  assert.deepEqual(await s.open(3), { status: 200, body: { open: [3], needs: [] } });
  assert.deepEqual((await s.list(BEA)).body, { open: [], needs: [] });
  assert.equal((await s.open(3, 'items', BEA)).status, 409);
  assert.equal((await s.call('POST', '/cases/open', { chapter: 3, by: 'items', userId: 11 }, BEA)).status, 400);
  assert.deepEqual((await s.list(BEA)).body, { open: [], needs: [] });
});

test('expedientes: repetir da lo mismo; abierto es para siempre, sin ítems, con otro `needs` y tras reiniciar', async () => {
  const s = mk({ bags: { 11: [item(3)] } });
  const first = await s.open(4);
  s.f.bags[11] = [];
  assert.deepEqual(await s.open(4), first);
  assert.deepEqual(await s.open(4, 'purchase'), first);
  assert.equal(s.bagReads(), 1);
  assert.deepEqual(await s.needs(4), first);
  assert.deepEqual(await s.needs(5), await s.needs(5));
  assert.deepEqual((await mk({ dataDir: s.dataDir }).list()).body, { open: [4], needs: [5] });
});

test('expedientes: ítems insuficientes, de otro tipo o de otro juego no abren', async () => {
  for (const items of [[], [item(2)], [item(9, 'otro')], [item(9, ITEM, false)], [item('9')], [item(-3), item(2)]]) {
    const s = mk({ bags: { 11: items } });
    assert.deepEqual(await s.open(3), { status: 409, body: { error: 'not_enough_items' } }, JSON.stringify(items));
    assert.deepEqual((await s.list()).body.open, []);
  }
});

test('expedientes: mochila caída o ilegible no abre ni se toma por vacía', async () => {
  const s = mk({ bags: { 11: [item(3)] } });
  for (const bag of [(res) => res(500, 'x'), (res) => res(200, 'no es json'), (res) => res(200, { Items: 'x' }), () => { throw new TypeError('red'); }]) {
    s.f.bag = bag;
    assert.equal((await s.open(3)).status, 502);
  }
  s.f.bag = null;
  assert.deepEqual((await s.open(3)).body.open, [3]);
});

test('expedientes: compra sin verificador = no disponible, aunque tenga los ítems', async () => {
  const s = mk({ bags: { 11: [item(3)] } });
  assert.deepEqual(await s.open(3, 'purchase'), { status: 409, body: { error: 'purchase_unavailable' } });
  assert.deepEqual((await s.list()).body, { open: [], needs: [] });
});

test('expedientes: con verificador, solo un true abre y solo un false dice que no está comprada', async () => {
  const asked = [];
  let answer = () => false;
  const s = mk({ verifyPurchase: async ({ userId, chapter }) => { asked.push([userId, chapter]); return answer(); } });
  answer = () => false;
  assert.deepEqual(await s.open(5, 'purchase'), { status: 409, body: { error: 'purchase_not_found' } });
  assert.equal(s.warns.length, 0);
  // Ni sí ni no: nunca `purchase_not_found`, que es el permiso para cobrar
  const doubts = [undefined, null, {}, 1, 0, '', 'true', 'false'];
  for (const v of doubts) {
    answer = () => v;
    assert.deepEqual(await s.open(5, 'purchase'), { status: 502, body: { error: 'funtico_unavailable' } }, JSON.stringify(v));
  }
  assert.equal(s.warns.length, doubts.length);
  assert.deepEqual(readdirSync(booksOf(s)), [], 'el libro no se toca');
  answer = () => { throw new Error('caído'); };
  assert.equal((await s.open(5, 'purchase')).status, 502);
  assert.deepEqual((await s.list()).body.open, []);
  answer = () => true;
  assert.deepEqual((await s.open(5, 'purchase')).body.open, [5]);
  assert.deepEqual(asked[0], [11, 5]);
});

test('expedientes: capítulo o cuerpo inválido, 400 sin leer la mochila', async () => {
  const s = mk({ bags: { 11: [item(3)] } });
  for (const chapter of [0, 1, 2, 6, -3, 3.5, '3', null, [3], undefined]) {
    assert.equal((await s.open(chapter)).status, 400, JSON.stringify(chapter));
    assert.equal((await s.needs(chapter)).status, 400, JSON.stringify(chapter));
  }
  for (const b of [undefined, null, [], { chapter: 3 }, { chapter: 3, by: 'gratis' }, { chapter: 3, by: 'items', x: 1 }]) {
    assert.equal((await s.call('POST', '/cases/open', b)).status, 400, JSON.stringify(b));
  }
  assert.equal(s.bagReads(), 0);
});

test('expedientes: aperturas a la vez del mismo jugador, ni se pisan ni se comprueban dos veces', async () => {
  const s = mk({ bags: { 11: [item(3)] } });
  await s.list(); // jugador ya identificado: las cuatro entran por orden
  const [a, b, c] = await Promise.all([s.open(3), s.open(3), s.open(4), s.needs(5)]);
  assert.deepEqual([a.body, b.body, c.body.open], [{ open: [3], needs: [] }, { open: [3], needs: [] }, [3, 4]]);
  assert.equal(s.bagReads(), 2);
  assert.deepEqual((await s.list()).body, { open: [3, 4], needs: [5] });
});

test('expedientes: un libro ilegible da error y no se pisa', async () => {
  const s = mk({ bags: { 11: [item(3)] } });
  await s.open(3);
  const dir = join(s.dataDir, 'funtico', 'cases', 'staging');
  assert.deepEqual(readdirSync(dir), ['11.json']);
  for (const bad of ['{"3":', '[]', 'null']) {
    writeFileSync(join(dir, '11.json'), bad);
    for (const r of [await s.list(), await s.needs(4), await s.open(4)]) assert.equal(r.status, 500, bad);
  }
  assert.deepEqual((await s.list(BEA)).body, { open: [], needs: [] });
});

test('expedientes: verificador colgado, 504 con tope y aviso; ni abre ni pierde el derecho, y no bloquea al jugador', async () => {
  let answer = () => new Promise(() => {});
  const s = mk({ timeoutMs: 30, verifyPurchase: () => answer() });
  await s.needs(3);
  let timer;
  const hung = new Promise((r) => { timer = setTimeout(r, 2000, 'colgado'); });
  const r = await Promise.race([s.open(3, 'purchase'), hung]);
  clearTimeout(timer);
  assert.deepEqual(r, { status: 504, body: { error: 'purchase_timeout' } });
  assert.equal(s.warns.filter((w) => /30 ms/.test(w)).length, 1);
  assert.deepEqual((await s.list()).body, { open: [], needs: [3] });
  // Contesta que sí, pero tarde: esa respuesta no abre
  answer = () => new Promise((ok) => { setTimeout(ok, 60, true); });
  assert.equal((await s.open(3, 'purchase')).status, 504);
  await new Promise((ok) => { setTimeout(ok, 60); });
  assert.deepEqual((await s.list()).body.open, []);
  answer = async () => true;
  assert.deepEqual((await s.open(3, 'purchase')).body.open, [3]);
});

test('expedientes: el tope del verificador es el suyo (2,5 s), no el del resto del relay', async () => {
  const s = mk({ verifyPurchase: () => new Promise(() => {}) });
  assert.deepEqual(await s.open(3, 'purchase'), { status: 504, body: { error: 'purchase_timeout' } });
  assert.equal(s.warns.filter((w) => / 2500 ms/.test(w)).length, 1);
});

const booksOf = (s) => join(s.dataDir, 'funtico', 'cases', 'staging');

test('expedientes: cada escritura va a su propio .tmp y a disco (fsync) antes de sustituir el libro; después, el directorio', async () => {
  const s = mk();
  mkdirSync(join(booksOf(s), '11.json.tmp')); // el nombre fijo de antes, ocupado
  const { fsyncSync, renameSync } = fs;
  const steps = [];
  fs.fsyncSync = (fd) => { steps.push(fs.fstatSync(fd).isDirectory() ? 'dir' : 'file'); return fsyncSync(fd); };
  fs.renameSync = (a, b) => { steps.push(a); return renameSync(a, b); };
  syncBuiltinESMExports();
  try {
    assert.equal((await s.needs(3)).status, 200);
    assert.equal((await s.needs(4)).status, 200);
  } finally {
    Object.assign(fs, { fsyncSync, renameSync });
    syncBuiltinESMExports();
  }
  assert.deepEqual([steps.length, steps[0], steps[2], steps[3], steps[5]], [6, 'file', 'dir', 'file', 'dir']);
  assert.notEqual(steps[1], steps[4]);
  assert.deepEqual((await s.list()).body, { open: [], needs: [3, 4] });
  assert.deepEqual(readdirSync(booksOf(s)).sort(), ['11.json', '11.json.tmp']);
});

test('F12.6b18-2: las carpetas del libro recién creadas quedan en disco al arrancar; si no se puede, avisa y sigue', async () => {
  const { openSync, fsyncSync } = fs;
  for (const broken of [false, true]) {
    const synced = new Set(); const fds = new Map();
    fs.openSync = (f, ...a) => { const fd = openSync(f, ...a); fds.set(fd, f); return fd; };
    fs.fsyncSync = (fd) => { if (broken) throw new Error('disco'); synced.add(fds.get(fd)); return fsyncSync(fd); };
    syncBuiltinESMExports();
    let s;
    try { s = mk(); } finally { Object.assign(fs, { openSync, fsyncSync }); syncBuiltinESMExports(); }
    const root = join(s.dataDir, 'funtico');
    if (!broken) for (const d of [s.dataDir, root, join(root, 'cases')]) assert.ok(synced.has(d), d);
    assert.equal(s.warns.some((w) => /una carpeta del libro/.test(w)), broken);
    assert.equal((await s.needs(3)).status, 200);
  }
});

test('expedientes: si no se puede sustituir el libro, error y sin .tmp olvidado', async () => {
  const s = mk({ verifyPurchase: async () => true });
  await s.needs(3);
  const { renameSync } = fs;
  fs.renameSync = () => { throw new Error('disco'); };
  syncBuiltinESMExports();
  try {
    assert.equal((await s.open(3, 'purchase')).status, 500);
  } finally {
    fs.renameSync = renameSync;
    syncBuiltinESMExports();
  }
  assert.deepEqual(readdirSync(booksOf(s)), ['11.json']);
  assert.deepEqual((await s.list()).body, { open: [], needs: [3] });
});

test('turno: dos a la vez, uno solo; el mismo id lo renueva; cada jugador y cada caso, el suyo', async () => {
  const s = mk({ verifyPurchase: async () => false });
  await s.needs(3);
  const [a, b] = await Promise.all([s.reserve('a'), s.reserve('b')]);
  const [won, lost] = a.body.turn ? [a, b] : [b, a];
  const winner = won === a ? 'a' : 'b';
  assert.deepEqual([won.status, won.body.seconds, won.body.busy], [200, HOLD_MS / 1000, undefined]);
  assert.deepEqual(lost, { status: 200, body: { open: [], needs: [3], busy: lost.body.busy } });
  assert.ok(lost.body.busy > 0 && lost.body.busy <= HOLD_MS / 1000);
  const again = await s.reserve(winner);
  assert.ok(again.body.turn && again.body.turn !== won.body.turn);
  assert.ok((await s.reserve('b', BEA)).body.turn);
  assert.ok((await s.reserve('c', ANA, 4)).body.turn);
  assert.deepEqual((await s.list()).body, { open: [], needs: [3] }, 'el turno no se enseña');
  assert.ok((await mk({ dataDir: s.dataDir, verifyPurchase: async () => false }).reserve('otro')).body.busy, 'sobrevive a un reinicio');
});

test('turno: soltar vale solo con el vigente; uno viejo que llega tarde no suelta el nuevo', async () => {
  const s = mk({ verifyPurchase: async () => false });
  const first = (await s.reserve('a')).body.turn;
  const second = (await s.reserve('a')).body.turn;
  assert.equal((await s.release(first)).status, 200);
  assert.ok((await s.reserve('b')).body.busy);
  await s.release(second, BEA);
  assert.ok((await s.reserve('b')).body.busy);
  assert.deepEqual(await s.release(second), { status: 200, body: { open: [], needs: [] } });
  assert.ok((await s.reserve('b')).body.turn);
});

test('turno: caducado, se vuelve a comprobar avisando de la compra dudosa; sin un «no» seguro no se da', async () => {
  let t = 1e12;
  let answer = () => false;
  const asked = [];
  const s = mk({ now: () => t, verifyPurchase: async ({ doubt }) => { asked.push(doubt); return answer(); } });
  await s.reserve('a');
  t += HOLD_MS - 1;
  assert.equal((await s.reserve('b')).body.busy, 1);
  assert.deepEqual(asked, [null], 'ocupado: ni se pregunta');
  t += 1;
  for (const bad of [() => undefined, () => { throw new Error('puede ir con retraso'); }]) {
    answer = bad;
    assert.equal((await s.reserve('b')).status, 502);
  }
  answer = () => false;
  assert.ok((await s.reserve('b')).body.turn);
  assert.deepEqual(asked.slice(1), Array(3).fill({ since: 1e12 }));
  assert.ok((await s.reserve('a')).body.busy, 'el primero ya no lo tiene');
  t += HOLD_MS;
  answer = () => true;
  assert.deepEqual(await s.reserve('a'), { status: 200, body: { open: [3], needs: [] } });
  assert.equal(JSON.parse(readFileSync(join(booksOf(s), '11.json'), 'utf8'))[3].hold, undefined);
  assert.deepEqual((await s.reserve('b')).body, { open: [3], needs: [] });
});

test('turno: con el reloj atrasado no se da ni se alarga más de un turno', async () => {
  let t = 1e12;
  const s = mk({ now: () => t, verifyPurchase: async () => false });
  await s.reserve('a');
  t -= 1e9;
  assert.equal((await s.reserve('b')).body.busy, HOLD_MS / 1000);
});

test('turno: sin verificador, cuerpo inválido o turno dañado, no se da', async () => {
  assert.deepEqual(await mk().reserve('a'), { status: 409, body: { error: 'purchase_unavailable' } });
  const s = mk({ verifyPurchase: async () => false });
  for (const id of [undefined, null, '', 7, 'a b', 'x'.repeat(65), ['a']]) {
    assert.equal((await s.reserve(id)).status, 400, JSON.stringify(id));
    assert.equal((await s.release(id)).status, 400, JSON.stringify(id));
  }
  assert.equal((await s.call('POST', '/cases/reserve', { chapter: 3, id: 'a', userId: 22 })).status, 400);
  assert.equal((await s.reserve('a', ANA, 2)).status, 400);
  for (const entry of [null, 'x', { open: 'yes' }, { hold: null }, { hold: {} }, { hold: { turn: 't', at: 1 } }, { hold: { id: 'a', turn: 't' } }, { hold: { id: 'a', turn: 't', at: '1' } }]) {
    writeFileSync(join(booksOf(s), '11.json'), JSON.stringify({ 3: entry }));
    assert.deepEqual((await s.reserve('a')).body, { open: [], needs: [], busy: HOLD_MS / 1000 }, JSON.stringify(entry));
  }
});

test('el tope cuenta desde que llega la petición: identificar al jugador y la cola incluidos', async () => {
  let asked = 0;
  const slow = mk({ timeoutMs: 40, slowUser: 60, verifyPurchase: async () => { asked++; return false; } });
  assert.deepEqual(await slow.reserve('a'), { status: 504, body: { error: 'purchase_timeout' } });
  assert.equal(asked, 0);
  const s = mk({ timeoutMs: 40, verifyPurchase: () => { asked++; return new Promise(() => {}); } });
  await s.list();
  const t0 = performance.now();
  const all = await Promise.all([s.reserve('a'), s.reserve('a'), s.reserve('a'), s.reserve('a'), s.reserve('a'), s.reserve('a'), s.reserve('a'), s.reserve('a')]);
  assert.ok(all.every((r) => r.status === 504));
  assert.ok(performance.now() - t0 < 8 * 40, 'no se suman los topes');
  assert.ok(asked < 8);
});

/** Dos procesos con el mismo /data (los dos contenedores de un deploy): cada uno con su memoria y su verificador, que se contesta a mano. */
function twoProcesses() {
  const dir = mkdtempSync(join(tmpdir(), 'cases-'));
  const book = join(dir, 'cases', 'staging');
  const proc = () => {
    const p = { asked: [] };
    const srv = createCases({
      itemId: ITEM, itemCount: '3', env: 'staging', dir, log: { warn() {} },
      verifyPurchase: () => new Promise((ok) => { p.asked.push(ok); }),
    });
    const send = (fn) => (body) => srv[fn]({ userId: 11, bodyText: JSON.stringify({ chapter: 3, ...body }) }).then((r) => r.body);
    for (const fn of ['needs', 'open', 'reserve', 'release']) p[fn] = send(fn);
    p.waiting = async (n) => { for (let i = 0; i < 200 && p.asked.length < n; i++) await new Promise((r) => { setTimeout(r, 5); }); assert.equal(p.asked.length, n); };
    return p;
  };
  return { old: proc(), fresh: proc(), dir, book, file: join(book, '11.json'), lock: join(book, '11.lock') };
}
const entryOf = (w) => JSON.parse(readFileSync(w.file, 'utf8'))[3];

test('dos procesos, reserve: los dos preguntan a la vez y solo uno da turno; el otro no pisa el libro', async () => {
  const w = twoProcesses();
  await w.old.needs({});
  const a = w.old.reserve({ id: 'a' });
  await w.old.waiting(1);
  const b = w.fresh.reserve({ id: 'b' });
  await w.fresh.waiting(1);
  w.fresh.asked[0](false);
  const won = await b;
  assert.ok(won.turn);
  w.old.asked[0](false);
  const lost = await a;
  assert.equal(lost.turn, undefined);
  assert.ok(lost.busy > 0 && lost.busy <= HOLD_MS / 1000);
  assert.deepEqual([entryOf(w).hold.id, entryOf(w).hold.turn], ['b', won.turn]);
  assert.deepEqual(readdirSync(w.book), ['11.json'], 'sin cerrojos olvidados');
  // Soltado mientras el otro preguntaba: tampoco vale aquel «no»
  const c = w.old.reserve({ id: 'b' });
  await w.old.waiting(2);
  await w.fresh.release({ turn: won.turn });
  w.old.asked[1](false);
  assert.equal((await c).busy, 1);
  assert.equal(entryOf(w).hold, undefined);
});

test('dos procesos, abierto en uno mientras el otro pregunta: el otro lo ve abierto, sin turno', async () => {
  const w = twoProcesses();
  const a = w.old.reserve({ id: 'a' });
  const o = w.old;
  await o.waiting(1);
  const b = w.fresh.open({ by: 'purchase' });
  await w.fresh.waiting(1);
  w.fresh.asked[0](true);
  assert.deepEqual((await b).open, [3]);
  o.asked[0](false);
  assert.deepEqual(await a, { open: [3], needs: [] });
  assert.equal(entryOf(w).open, true);
});

test('dos procesos, open: no pisa con un libro viejo lo que el otro ha guardado; y con un «no», si ya está abierto, lo dice', async () => {
  const w = twoProcesses();
  const a = w.old.open({ by: 'purchase' });
  await w.old.waiting(1);
  await w.fresh.needs({ chapter: 5 });
  const c = w.fresh.open({ chapter: 4, by: 'purchase' });
  await w.fresh.waiting(1);
  w.fresh.asked[0](true);
  await c;
  w.old.asked[0](true);
  assert.deepEqual(await a, { open: [3, 4], needs: [5] });
  const d = w.old.open({ chapter: 5, by: 'purchase' });
  await w.old.waiting(2);
  const e = w.fresh.open({ chapter: 5, by: 'purchase' });
  await w.fresh.waiting(2);
  w.fresh.asked[1](true);
  await e;
  w.old.asked[1](false);
  assert.deepEqual((await d).open, [3, 4, 5]);
});

test('cerrojo del libro: cogido por otro, error y sin turno; abandonado, se quita; perdido a medias, no se escribe', async () => {
  const s = mk({ verifyPurchase: async () => false });
  await s.needs(3);
  const lock = join(booksOf(s), '11.lock');
  writeFileSync(lock, 'otro');
  assert.equal((await s.reserve('a')).status, 500);
  assert.equal((await s.needs(4)).status, 500);
  assert.equal(readFileSync(lock, 'utf8'), 'otro', 'uno vivo no se toca');
  assert.deepEqual((await s.list()).body, { open: [], needs: [3] });
  for (const age of [-2 * LOCK_STALE_MS, 2 * LOCK_STALE_MS]) { // en el futuro: el reloj se atrasó
    writeFileSync(lock, 'muerto');
    const at = (Date.now() + age) / 1000;
    utimesSync(lock, at, at);
    const r = await s.reserve('a');
    assert.ok(r.body.turn);
    assert.equal((await s.release(r.body.turn)).status, 200);
    assert.deepEqual(readdirSync(booksOf(s)), ['11.json']);
  }
  // Parado en la escritura tanto tiempo que otro le quita el cerrojo
  const { fsyncSync } = fs;
  fs.fsyncSync = (fd) => { writeFileSync(lock, 'nuevo'); return fsyncSync(fd); };
  syncBuiltinESMExports();
  try {
    assert.equal((await s.reserve('a')).status, 500);
  } finally {
    fs.fsyncSync = fsyncSync;
    syncBuiltinESMExports();
  }
  assert.equal(readFileSync(lock, 'utf8'), 'nuevo', 'ni suelta el del otro');
  assert.equal(JSON.parse(readFileSync(join(booksOf(s), '11.json'), 'utf8'))[3].hold, undefined);
  assert.deepEqual(readdirSync(booksOf(s)).sort(), ['11.json', '11.lock']);
});

test('turno apuntado en el futuro: cuenta desde ahora y se acaba', async () => {
  let t = 1e12;
  const s = mk({ now: () => t, verifyPurchase: async () => false });
  await s.reserve('a');
  t -= 1e9;
  assert.equal((await s.reserve('b')).body.busy, HOLD_MS / 1000);
  t += HOLD_MS - 1000;
  assert.equal((await s.reserve('b')).body.busy, 1);
  t += 1000;
  assert.ok((await s.reserve('b')).body.turn);
});

test('entrada dañada: un sí confirmado abre, por ítems también; un «no» no da turno, ni marcándola antes', async () => {
  for (const entry of [null, 'x', { hold: null }, { needs: true, hold: { id: 'a', turn: 't' } }]) {
    const asked = [];
    let bought = false;
    const s = mk({ bags: { 11: [item(3)] }, verifyPurchase: async ({ doubt }) => { asked.push(doubt); return bought; } });
    const put = () => writeFileSync(join(booksOf(s), '11.json'), JSON.stringify({ 3: entry }));
    const name = JSON.stringify(entry);
    put();
    assert.equal((await s.needs(3)).status, 200, name);
    assert.deepEqual(await s.open(3, 'purchase'), { status: 502, body: { error: 'funtico_unavailable' } }, name);
    assert.deepEqual((await s.reserve('a')).body, { open: [], needs: [3], busy: HOLD_MS / 1000 }, name);
    assert.deepEqual(asked, [{ since: 0 }, { since: 0 }], name);
    bought = true;
    for (const go of [() => s.reserve('a'), () => s.open(3, 'purchase'), () => s.open(3)]) {
      put();
      assert.deepEqual((await go()).body, { open: [3], needs: [] }, name);
      assert.equal(JSON.parse(readFileSync(join(booksOf(s), '11.json'), 'utf8'))[3].hold, undefined, name);
    }
  }
});

test('turno dañado: se repara como compra dudosa; espera un turno entero y solo entonces, con otro «no», se da', async () => {
  let t = 1e12;
  const asked = [];
  let answer = false;
  const s = mk({ now: () => t, verifyPurchase: async ({ doubt }) => { asked.push(doubt); return answer; } });
  writeFileSync(join(booksOf(s), '11.json'), JSON.stringify({ 3: { needs: true, hold: { id: 'a', turn: 't' } }, 4: { open: true } }));
  answer = undefined;
  assert.equal((await s.reserve('a')).status, 502, 'sin un «no» seguro, ni se repara');
  answer = false;
  assert.deepEqual((await s.reserve('a')).body, { open: [4], needs: [3], busy: HOLD_MS / 1000 });
  t += HOLD_MS - 1000;
  assert.equal((await s.reserve('a')).body.busy, 1);
  t += 1000;
  answer = undefined;
  assert.equal((await s.reserve('a')).status, 502);
  answer = false;
  assert.ok((await s.reserve('a')).body.turn);
  assert.deepEqual(asked, Array(4).fill({ since: 0 }), 'nunca se da por sabida la fecha');
  assert.ok((await s.reserve('b')).body.busy);
});

test('dos procesos, el mismo id en los dos (reintento): no es «otro dispositivo»; se pregunta otra vez y se renueva', async () => {
  for (const verdict of [false, true]) {
    const w = twoProcesses();
    const a = w.old.reserve({ id: 'a' });
    await w.old.waiting(1);
    const b = w.fresh.reserve({ id: 'a' });
    await w.fresh.waiting(1);
    w.old.asked[0](false);
    const first = await a;
    assert.ok(first.turn);
    w.fresh.asked[0](false);
    await w.fresh.waiting(2); // aquel «no» era de antes del primer turno: no vale
    assert.equal(entryOf(w).hold.turn, first.turn);
    w.fresh.asked[1](verdict);
    const second = await b;
    assert.equal(second.busy, undefined);
    if (verdict) { assert.deepEqual(second.open, [3]); continue; }
    assert.ok(second.turn && second.turn !== first.turn);
    assert.equal(entryOf(w).hold.turn, second.turn);
  }
});

test('turno: si ya nadie espera la respuesta, no se concede (quedaría sin dueño)', async () => {
  const s = mk({ timeoutMs: 30, verifyPurchase: async () => {
    const end = performance.now() + 30 + LOCK_WAIT_MS + 20;
    while (performance.now() < end); // el proceso, parado
    return false;
  } });
  await s.list();
  assert.deepEqual(await s.reserve('a'), { status: 504, body: { error: 'purchase_timeout' } });
  assert.deepEqual(readdirSync(booksOf(s)), []);
});

test('reserve: las esperas al cerrojo y la cola tienen un tope común', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cases-'));
  const book = join(dir, 'cases', 'staging');
  const srv = createCases({ itemId: ITEM, itemCount: '3', env: 'staging', dir, log: { warn() {} }, verifyMs: 30, verifyPurchase: async () => false });
  // Turno «en el futuro»: antes de preguntar ya hace falta el cerrojo, y lo tiene otro
  writeFileSync(join(book, '11.json'), JSON.stringify({ 3: { hold: { id: 'a', turn: 't', at: Date.now() + 1e9 } } }));
  writeFileSync(join(book, '11.lock'), 'otro');
  const t0 = performance.now();
  await assert.rejects(srv.reserve({ userId: 11, bodyText: '{"chapter":3,"id":"b"}', since: t0 - 30 - LOCK_WAIT_MS }), /ocupado/);
  assert.ok(performance.now() - t0 < LOCK_WAIT_MS / 2, 'gastado en la cola: no se espera otro tope');
});

/** Con `fs[name]` cambiada mientras dura `fn`. */
async function patched(name, fake, fn) {
  const real = fs[name];
  fs[name] = fake(real);
  syncBuiltinESMExports();
  try { return await fn(); } finally { fs[name] = real; syncBuiltinESMExports(); }
}

test('parado justo antes de sustituir el libro y con el cerrojo ya de otro: al despertar no lo pisa', async () => {
  const w = twoProcesses();
  await w.old.needs({});
  // El otro, un proceso de verdad: aquí `renameSync` es síncrono y nada más podría correr en medio
  const code = `import { createCases } from ${JSON.stringify(new URL('../save-server/funtico-cases.js', import.meta.url).href)};
    const s = createCases({ itemId: 'x', itemCount: '1', env: 'staging', dir: process.argv[1], log: { warn() {} } });
    await s.needs({ userId: 11, bodyText: '{"chapter":4}' });`;
  let stopped = false;
  await patched('renameSync', (real) => (a, b) => {
    if (!stopped) {
      stopped = true;
      const at = (Date.now() - 2 * LOCK_STALE_MS) / 1000;
      utimesSync(w.lock, at, at);
      execFileSync(process.execPath, ['--input-type=module', '-e', code, w.dir]);
    }
    return real(a, b);
  }, () => assert.rejects(w.old.needs({ chapter: 5 }), { code: 'ENOENT' }));
  assert.ok(stopped);
  const { needs } = await w.old.needs({});
  assert.deepEqual(needs, [3, 4], 'lo del otro sigue');
  assert.deepEqual(readdirSync(w.book), ['11.json']);
});

test('al quitar un cerrojo abandonado que ya era de otro, no queda puesto uno de quien ya acabó', async () => {
  const s = mk({ verifyPurchase: async () => false });
  await s.needs(3);
  const lock = join(booksOf(s), '11.lock');
  writeFileSync(lock, 'muerto');
  const at = (Date.now() - 2 * LOCK_STALE_MS) / 1000;
  utimesSync(lock, at, at);
  let swapped = false;
  await patched('statSync', (real) => (path, ...o) => {
    const st = real(path, ...o);
    if (path === lock && !swapped) { swapped = true; fs.rmSync(lock); writeFileSync(lock, 'vivo'); }
    return st;
  }, async () => assert.equal((await s.needs(4)).status, 200));
  assert.ok(swapped);
  assert.deepEqual(readdirSync(booksOf(s)), ['11.json']);
});

test('.tmp huérfanos: al arrancar, solo los viejos; al guardar, los de ese jugador; nada más', async () => {
  const s = mk();
  const tmp = (user, n, age = 0) => {
    const name = `${user}.json.77.${String(n).repeat(8)}-0000-4000-8000-000000000000.tmp`;
    writeFileSync(join(booksOf(s), name), '{');
    const at = (Date.now() - age) / 1000;
    utimesSync(join(booksOf(s), name), at, at);
    return name;
  };
  const old = tmp(22, 1, TMP_STALE_MS + 60_000);
  const inUse = tmp(22, 2, TMP_STALE_MS - 60_000);
  const mine = tmp(11, 3);
  const alike = tmp(111, 4);
  writeFileSync(join(booksOf(s), 'nota.tmp'), 'x');
  utimesSync(join(booksOf(s), 'nota.tmp'), 1, 1);
  const s2 = mk({ dataDir: s.dataDir });
  const left = () => readdirSync(booksOf(s)).sort();
  assert.deepEqual(left(), [inUse, mine, alike, 'nota.tmp'].sort());
  assert.equal(existsSync(join(booksOf(s), old)), false);
  await s2.needs(3);
  assert.deepEqual(left(), ['11.json', inUse, alike, 'nota.tmp'].sort());
});

test('carpeta de .tmp de quien murió escribiendo: la quita ese jugador al guardar o, si es vieja, el arranque', async () => {
  const s = mk();
  const dirOf = (user, age = 0) => {
    const d = join(booksOf(s), `${user}.tmp`);
    mkdirSync(d);
    writeFileSync(join(d, '77.x'), '{');
    const at = (Date.now() - age) / 1000;
    utimesSync(d, at, at);
  };
  dirOf(11); dirOf(22); dirOf(33, TMP_STALE_MS + 60_000);
  mk({ dataDir: s.dataDir });
  assert.deepEqual(readdirSync(booksOf(s)).sort(), ['11.tmp', '22.tmp']);
  await s.needs(3);
  assert.deepEqual(readdirSync(booksOf(s)).sort(), ['11.json', '22.tmp']);
});

test('coger el cerrojo no recorre el directorio de todos los jugadores', async () => {
  const s = mk({ verifyPurchase: async () => false });
  await s.list();
  const seen = [];
  await patched('readdirSync', (real) => (path, ...o) => { seen.push(String(path)); return real(path, ...o); }, async () => {
    await s.needs(3);
    await s.release((await s.reserve('a')).body.turn);
  });
  assert.deepEqual(seen.filter((p) => p === booksOf(s)), []);
  assert.deepEqual(readdirSync(booksOf(s)), ['11.json']);
});

test('entrada dañada: al repararla se conserva tal como estaba, también cuando ya se da turno o se abre', async () => {
  for (const [entry, viaNeeds] of [[{ open: 'yes' }, false], [{ needs: true, open: 1, by: 'items' }, false], ['x', false], [true, true]]) {
    let t = 1e12;
    let bought = false;
    const s = mk({ now: () => t, verifyPurchase: async () => bought });
    const book = join(booksOf(s), '11.json');
    const now3 = () => JSON.parse(readFileSync(book, 'utf8'))[3];
    const kept = () => { const { was } = now3(); return viaNeeds ? was.was : was; };
    writeFileSync(book, JSON.stringify({ 3: entry }));
    if (viaNeeds) await s.needs(3);
    assert.ok((await s.reserve('a')).body.busy);
    assert.deepEqual(kept(), entry);
    assert.deepEqual((await s.list()).body.open, [], 'es una pista, no un permiso');
    t += HOLD_MS;
    const { turn } = (await s.reserve('a')).body;
    assert.ok(turn);
    await s.release(turn);
    assert.deepEqual(kept(), entry);
    bought = true;
    assert.deepEqual((await s.open(3, 'purchase')).body.open, [3]);
    assert.deepEqual(kept(), entry);
  }
});

test('petición vieja del mismo id que acaba después de una nueva: no le quita el turno, y soltarlo lo deja libre', async () => {
  const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const w = twoProcesses();
  const stale = w.old.reserve({ id: 'a' }); // recargó: a esta ya no la espera nadie
  await w.old.waiting(1);
  await pause(80);
  const live = w.fresh.reserve({ id: 'a' });
  await w.fresh.waiting(1);
  w.fresh.asked[0](false);
  const { turn } = await live;
  assert.ok(turn);
  w.old.asked[0](false);
  const r = await Promise.race([stale, pause(300)]);
  assert.ok(r?.busy > 0 && !r.turn);
  assert.equal(entryOf(w).hold.turn, turn);
  await w.fresh.release({ turn });
  assert.equal(entryOf(w).hold, undefined);
});

test('petición vieja que acaba cuando el turno nuevo ya se soltó: no recibe uno sin dueño; una posterior sí', async () => {
  const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const w = twoProcesses();
  const stale = w.old.reserve({ id: 'a' }); // lee el libro antes que la nueva
  await w.old.waiting(1);
  await pause(80);
  const live = w.fresh.reserve({ id: 'a' });
  await w.fresh.waiting(1);
  w.fresh.asked[0](false);
  await w.fresh.release({ turn: (await live).turn });
  w.old.asked[0](false);
  const r = await stale;
  assert.deepEqual([r.turn, r.busy], [undefined, 1]);
  assert.equal(entryOf(w).hold, undefined);
  // la que llegó antes pero lee el libro después de soltarse (esperaba a saber quién es el jugador)
  const srv = createCases({ itemId: ITEM, itemCount: '3', env: 'staging', dir: w.dir, log: { warn() {} }, verifyPurchase: async () => false });
  const late = await srv.reserve({ userId: 11, bodyText: '{"chapter":3,"id":"a"}', since: performance.now() - 1000 });
  assert.deepEqual([late.body.turn, late.body.busy], [undefined, 1]);
  assert.equal(entryOf(w).hold, undefined);
  await pause(80);
  const next = w.fresh.reserve({ id: 'b' });
  await w.fresh.waiting(2);
  w.fresh.asked[1](false);
  assert.ok((await next).turn, 'nadie se queda esperando');
});

test('entrada dañada: abrirla sin repararla antes también conserva lo que había; una sana no deja `was`', async () => {
  for (const entry of [null, 'x', true, [1], { needs: true, open: 1, hold: { id: 'a' } }]) {
    for (const by of ['items', 'purchase']) {
      const s = mk({ bags: { 11: [item(3)] }, verifyPurchase: async () => true });
      const book = join(booksOf(s), '11.json');
      writeFileSync(book, JSON.stringify({ 3: entry }));
      assert.deepEqual((await s.open(3, by)).body.open, [3]);
      assert.deepEqual(JSON.parse(readFileSync(book, 'utf8'))[3].was, entry);
      await s.needs(4); await s.open(4, by);
      assert.ok(!('was' in JSON.parse(readFileSync(book, 'utf8'))[4]));
    }
  }
});
