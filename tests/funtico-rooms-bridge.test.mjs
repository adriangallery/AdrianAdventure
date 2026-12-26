// F12.6a: salas en el puente. Simulado (sin red) con dos jugadores sobre el mismo storage, y live de punta a punta: el SDK
// VENDORIZADO de verdad → relay del save-server → Funtico simulado (así se comprueba el cable, no una copia de él).
//   npm run test:funtico-server
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import { loadFunticoSdk } from './funtico-sdk-loader.mjs';
import { createFunticoRelay, FUNTICO_API_BASE } from '../save-server/funtico.js';
import { createTriageRuns, loadServerCatalog } from '../save-server/funtico-triage-runs.js';
import { decrypt, attemptKey } from '../save-server/funtico-crypto.js';
import { generateRun, scoreRun, catalogId, RUN_VERSION } from '../save-server/funtico-triage/triage.js';

const B = await import('../src/funtico/FunticoBridge.ts');
const val = (r) => { assert.equal(r.ok, true, r.ok ? '' : JSON.stringify(r.error)); return r.value; };
const err = (r, serverCode, code) => { assert.equal(r.ok, false); assert.equal(r.error.serverCode, serverCode); if (code) assert.equal(r.error.code, code); };
const memStore = () => { const d = {}; return { d, getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = String(v); } }; };
const yes = (entryFee, extra = {}) => ({ confirmed: true, entryFee, currency: entryFee ? 1 : 0, ...extra });

async function mock(user, storage, clock) {
  const b = B.createBridge({ search: `?mock=1&mockUser=${user}`, storage, now: () => clock.t, fetch: () => { throw new Error('red'); }, sdkLoader: () => { throw new Error('sdk'); } });
  val(await b.init());
  return b;
}

test('simulado: cuatro niveles de 5 plazas; la gratis es la 3', async () => {
  const b = await mock('a', memStore(), { t: 1 });
  assert.equal(val(await b.getRoomsEnabled()), true);
  const rooms = val(await b.listRooms());
  assert.deepEqual(rooms.map((r) => [r.tier, r.size, r.isFree]), [[0, 5, false], [1, 5, false], [2, 5, false], [3, 5, true]]);
  for (const r of rooms) assert.equal(r.prePaid, false);
});

test('simulado: dos jugadores comparten sala (misma semilla) y clasificación', async () => {
  const storage = memStore(); const clock = { t: 1000 };
  const a = await mock('a', storage, clock); const b = await mock('b', storage, clock);
  const [room, other] = val(await a.listRooms());
  err(await a.startRoom(room.id), 'room_not_joined');
  err(await a.getRoomLeaderboard(room.id), 'room_not_joined');
  for (const p of [a, b]) val(await p.joinRoom(room.id, yes(room.entryFee)));
  assert.equal(val(await a.listRooms())[0].prePaid, true);
  const ta = val(await a.startRoom(room.id));
  clock.t += 5000;
  const tb = val(await b.startRoom(room.id));
  assert.equal(ta.seed, tb.seed); assert.notEqual(ta.runId, tb.runId);
  // recargar: mismo intento y mismo reloj
  const again = val(await (await mock('a', storage, clock)).startRoom(room.id));
  assert.equal(again.runId, ta.runId); assert.equal(again.startedAt, 1000); assert.equal(again.resumed, true);
  val(await a.joinRoom(other.id, yes(other.entryFee)));
  assert.notEqual(val(await a.startRoom(other.id)).seed, ta.seed);
  assert.deepEqual(val(await a.submitRoom(room.id, 900, [])), { score: 900, alreadySent: false });
  assert.deepEqual(val(await a.submitRoom(room.id, 5000, [])), { score: 900, alreadySent: true });
  val(await b.submitRoom(room.id, 1200, []));
  const board = val(await a.getRoomLeaderboard(room.id));
  assert.deepEqual(board.LeaderboardItems.map((x) => [x.Place, x.PlayerName, x.Score]), [[1, 'Room Pilot B', 1200], [2, 'Room Pilot A', 900]]);
  assert.equal(board.UserPlace, '2'); assert.equal(board.IsPending, true);
  err(await a.startRoom(room.id), 'room_already_played'); err(await a.joinRoom(room.id, yes(room.entryFee)), 'room_already_played');
});

test('entrar exige confirmación explícita y con la entrada vigente (también gratis)', async () => {
  const b = await mock('a', memStore(), { t: 1 });
  const [paid, , , free] = val(await b.listRooms());
  for (const c of [undefined, null, true, {}, { confirmed: true }, { confirmed: 'true', entryFee: paid.entryFee }, { entryFee: paid.entryFee }]) err(await b.joinRoom(paid.id, c), 'not_confirmed', 'invalid');
  err(await b.joinRoom(paid.id, yes(1)), 'fee_changed', 'rejected');
  err(await b.joinRoom(free.id, undefined), 'not_confirmed');
  assert.equal(val(await b.getRoomState(paid.id)).joined, false);
  assert.equal((await b.joinRoom('../x', yes(0))).error.code, 'invalid');
  val(await b.joinRoom(free.id, yes(0)));
});

// ── live: SDK real → relay → Funtico simulado ──
const ROOM = '11111111-aaaa-4aaa-8aaa-111111111111';
const FEE = 250;
async function liveSetup(dir, { rooms = '1' } = {}) {
  const clock = { t: Date.now() };
  const up = { reqs: [], joins: [], ends: [], fail: null, session: null, voucherCount: 3, fee: FEE, prePaid: false, down: false, clientReads: new Set() };
  const realKey = 'Real' + 'TestKey-xyz-' + randomBytes(8).toString('hex');
  const res = (s, b) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
  const cfg = (id, size) => ({
    id, type: 'singleplayer', size, ticket: { type: 1, currency_amount: up.fee, item_id: null, item: null }, prize_pool: { platform_fee: { value: 20 } },
    computed: { stake: 1250, deposit_stake: 1250, platform_fee: 250 }, prize_distribution: [{ place: 1, prizes: [], xp: null }],
    details: { name: 'Contender', description: null, tier: 0, has_password: false },
  });
  const funtico = async (url, init = {}) => {
    const u = new URL(url); const key = `${init.method || 'GET'} ${u.pathname}`;
    up.reqs.push(key);
    if (up.down) return res(503, {});
    if (key === 'POST /Auth/funtico-auth') return res(200, { Token: 'jwt-1', token: 'jwt-1', AccessToken: 'jwt-1' });
    if (key === 'GET /User/get-full-data') return res(200, { UserId: 77, PlatformId: 1058, Name: 'p49' });
    if (key === 'GET /User/vouchers') return res(200, { Data: [{ item_id: 1, item_name: 'v', item_image: '', tier: 0, play_count: 5, plays_required_to_activate: 5, count: up.voucherCount }] });
    if (key === 'GET /Rooms/get-rooms') return res(200, { Data: [cfg(ROOM, 5), cfg(randomUUID(), 10), { ...cfg(randomUUID(), 5), ticket: { type: 2, currency_amount: null, item_id: 9, item: null } }], Cursor: '' });
    if (key === 'GET /Rooms/get-room') {
      const r = cfg(ROOM, 5);
      const lastRead = up.reqs.at(-1) === key && !up.clientReads.has(up.reqs.length);
      if (up.feeAfterReads && lastRead) r.ticket.currency_amount = up.feeAfterReads;
      return res(200, r);
    }
    if (key === 'GET /Rooms/pre-paid' && up.prePaidFails) return res(503, {});
    if (key === 'GET /Rooms/pre-paid') return res(200, { data: up.prePaid ? [{ id: ROOM, attempts_left: 1 }] : [] });
    if (key === 'POST /Rooms/join-room' && up.joinFails?.()) return res(up.joinStatus ?? 503, { message: 'room is full' });
    if (key === 'POST /Rooms/join-room') { up.joins.push(JSON.parse(init.body)); return res(200, { id: ROOM, game_session_id_or_match_id: up.session, lobby_quote: up.session ? null : { id: 'quote-1', exp: 'x' } }); }
    if (key === 'POST /Rooms/start-room-sp' && up.startMode === 'used') return res(409, { message: 'quote used' });
    if (key === 'POST /Rooms/start-room-sp' && up.startMode === 'lost') { up.session = randomUUID(); return res(504, {}); }
    if (key === 'POST /Rooms/start-room-sp') { up.session = randomUUID(); return res(200, { id: up.session, game_session_id_or_match_id: null, lobby_quote: null }); }
    if (key === 'POST /Rooms/end-room-sp') {
      if (up.fail) return res(up.fail, {});
      up.ends.push(JSON.parse(decrypt(JSON.parse(init.body).EncryptedData, attemptKey(up.session, realKey))));
      return res(200, {});
    }
    if (key === 'GET /Rooms/get-history') return res(200, { game_session: { id: up.session, scored_at: null, score: null, voucher_used: false } });
    if (key === 'GET /Rooms/leaders') return res(200, { state: 0, leaders: [{ id: 1058, score: up.ends[0]?.Score ?? 0, place: 1, prizes: [], finish_reason: 0 }], items: [], match_id: null });
    return res(404, {});
  };
  const env = { FUNTICO_ENABLED: '1', FUNTICO_ENV: 'staging', FUNTICO_PUBLIC_KEY: B.FUNTICO_PUBLIC_PLACEHOLDER, FUNTICO_PRIVATE_KEY: realKey, FUNTICO_SEED_SALT: randomBytes(32).toString('hex') };
  if (rooms) env.FUNTICO_ROOMS_ENABLED = rooms;
  const log = { warn() {}, error() {} };
  const triage = createTriageRuns({ env, dataDir: dir, now: () => clock.t, log });
  const relay = createFunticoRelay({ env, dataDir: dir, now: () => clock.t, log, fetch: funtico, validators: triage.validators, local: triage.local, rooms: triage.rooms });
  const API = 'https://game.example/save-api/funtico';
  const browser = async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith(API)) { assert.ok(!u.startsWith(FUNTICO_API_BASE.staging), 'el cliente no habla con la API de juegos'); return res(404, {}); }
    const p = new URL(u);
    if (p.pathname.endsWith('/Rooms/get-room')) up.clientReads.add(up.reqs.length + 1); // lectura del cliente, no la del relay
    const r = await relay({ method: init.method ?? 'GET', path: p.pathname.slice('/save-api/funtico'.length), search: p.search, headers: { authorization: new Headers(init.headers).get('authorization') ?? undefined }, bodyText: init.body ?? '' });
    return new Response(r.body, { status: r.status, headers: { 'content-type': r.contentType } });
  };
  const prev = globalThis.fetch;
  globalThis.fetch = browser;
  const b = B.createBridge({ search: '?token=platform-tok', origin: 'https://game.example', storage: memStore(), sdkLoader: loadFunticoSdk, fetch: browser });
  val(await b.init());
  return { b, up, clock, restore: () => { globalThis.fetch = prev; } };
}
const live = (fn, opts) => async () => {
  const dir = mkdtempSync(join(tmpdir(), 'funtico-rooms-live-'));
  let x;
  try { x = await liveSetup(dir, opts); await fn(x); } finally { x?.restore(); rmSync(dir, { recursive: true, force: true }); }
};

test('live con las salas apagadas: getRoomsEnabled → false; listar y entrar fallan sin llegar a Funtico', live(async ({ b, up }) => {
  assert.equal(val(await b.getRoomsEnabled()), false);
  assert.equal((await b.listRooms()).ok, false);
  assert.equal((await b.joinRoom(ROOM, yes(FEE))).ok, false);
  assert.ok(!up.reqs.some((k) => k.includes('/Rooms/')));
}, { rooms: null }));

test('live: listar → entrar → empezar → Funtico caído → reintentar → clasificación, con el SDK real', live(async ({ b, up, clock }) => {
  up.prePaid = true;
  assert.equal(val(await b.getRoomsEnabled()), true);
  const rooms = val(await b.listRooms());
  assert.equal(rooms.length, 1, 'solo la de 5 plazas y con entrada en moneda');
  const { prizes, ...info } = rooms[0];
  assert.deepEqual(info, { id: ROOM, name: 'Contender', tier: 0, size: 5, entryFee: FEE, currency: 1, isFree: false, prizePool: 1000, prePaid: true, canUseVoucher: true });
  assert.equal(prizes.length, 1);

  up.prePaid = false;
  err(await b.joinRoom(ROOM), 'not_confirmed'); err(await b.joinRoom(ROOM, { confirmed: true, entryFee: FEE }), 'not_confirmed'); err(await b.joinRoom(ROOM, yes(FEE - 1)), 'fee_changed');
  err(await b.startRoom(ROOM), 'room_not_joined'); err(await b.submitRoom(ROOM, 1, []), 'room_not_joined');
  assert.equal(up.joins.length, 0, 'nada cobrado');
  const [j1, j2] = await Promise.all([b.joinRoom(ROOM, yes(FEE)), b.joinRoom(ROOM, yes(FEE))]);
  assert.deepEqual(val(j1), { roomId: ROOM, sessionId: up.session }); assert.deepEqual(j1, j2);
  assert.equal(up.joins.length, 1, 'doble toque: una entrada');
  assert.equal(up.joins[0].UseVoucher, false, 'el vale no se gasta sin pedirlo');

  const t = val(await b.startRoom(ROOM));
  const catalog = loadServerCatalog();
  const run = generateRun(t.seed, catalog);
  const taps = run.stations.map((st, i) => ({ t: (i + 1) * 2300 + (i % 3) * 170, est: i, obj: st.obj,
    x: st.kind === 'relapse' ? st.correct : Math.round((st.bounds.x + st.bounds.w * [0.31, 0.62, 0.44][i % 3]) * 100) / 100,
    y: st.kind === 'relapse' ? 0 : Math.round((st.bounds.y + st.bounds.h * [0.57, 0.36, 0.68][i % 3]) * 100) / 100 }));
  clock.t += taps.at(-1).t + 500;
  const events = [JSON.stringify({ triage: RUN_VERSION, catalog: catalogId(catalog) }), ...taps.map((x) => JSON.stringify(x))];
  const score = scoreRun(run, taps).score;
  up.fail = 503;
  err(await b.submitRoom(ROOM, 999999, events), 'funtico_unavailable', 'network');
  assert.equal(val(await b.getRoomState(ROOM)).validated, true);
  up.fail = null;
  assert.deepEqual(val(await b.submitRoom(ROOM, 999999, [])), { score, alreadySent: false });
  assert.deepEqual(val(await b.submitRoom(ROOM, 999999, [])), { score, alreadySent: true });
  assert.equal(up.ends.length, 1); assert.equal(up.ends[0].Score, score); assert.equal(up.ends[0].UserId, 77);
  const board = val(await b.getRoomLeaderboard(ROOM));
  assert.equal(board.UserPlace, '1'); assert.equal(board.LeaderboardItems[0].Score, score); assert.equal(board.IsPending, true);
}));

/** Entra, empieza y devuelve los toques de una carrera honrada, con el reloj justo después. */
async function play({ b, clock }) {
  val(await b.joinRoom(ROOM, yes(FEE)));
  const run = generateRun(val(await b.startRoom(ROOM)).seed, loadServerCatalog());
  const taps = run.stations.map((st, i) => ({ t: (i + 1) * 2300 + (i % 3) * 170, est: i, obj: st.obj,
    x: st.kind === 'relapse' ? st.correct : Math.round((st.bounds.x + st.bounds.w * [0.31, 0.62, 0.44][i % 3]) * 100) / 100,
    y: st.kind === 'relapse' ? 0 : Math.round((st.bounds.y + st.bounds.h * [0.57, 0.36, 0.68][i % 3]) * 100) / 100 }));
  clock.t += taps.at(-1).t + 500;
  return { score: scoreRun(run, taps).score, events: [JSON.stringify({ triage: RUN_VERSION, catalog: catalogId(loadServerCatalog()) }), ...taps.map((x) => JSON.stringify(x))] };
}

test('B1 live: Funtico caído al enviar, con las cachés del SDK y del relay caducadas → network, guardada, y luego llega', live(async (x) => {
  const { b, up, clock } = x;
  const { score, events } = await play(x);
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 31_000; // la caché del SDK dura 30 s
    clock.t += 300_000;                  // la del relay, 5 min
    up.down = true;
    err(await b.submitRoom(ROOM, score, events), 'funtico_unavailable', 'network');
    assert.equal(val(await b.getRoomState(ROOM)).validated, true);
    up.down = false;
    assert.deepEqual(val(await b.submitRoom(ROOM, score, [])), { score, alreadySent: false });
    assert.equal(up.ends.length, 1);
  } finally { Date.now = realNow; }
}));

test('B1 live: un 5xx sin código (nginx) o «Upstream unavailable» al enviar es network, no rejected', live(async (x) => {
  const { b, up } = x;
  const { score, events } = await play(x);
  const plain = globalThis.fetch;
  for (const body of ['<html>502 Bad Gateway</html>', '{"error":"Upstream unavailable"}', '{"error":"Internal error"}']) {
    globalThis.fetch = async (u, i) => (String(u).includes('end-room-sp') ? new Response(body, { status: 502 }) : plain(u, i));
    const r = await b.submitRoom(ROOM, score, events);
    assert.equal(r.ok, false); assert.equal(r.error.code, 'network', body);
  }
  globalThis.fetch = async (u, i) => (String(u).includes('end-room-sp') ? new Response('{"error":"Invalid payload"}', { status: 400 }) : plain(u, i));
  assert.equal((await b.submitRoom(ROOM, score, events)).error.code, 'rejected');
  globalThis.fetch = plain;
  assert.equal(up.ends.length, 0);
  val(await b.submitRoom(ROOM, score, events));
}));

test('B3 live: el precio sube entre la lista (o la última lectura del cliente) y el cobro → fee_changed sin cobrar', live(async ({ b, up }) => {
  up.prePaid = false;
  assert.equal(val(await b.listRooms())[0].entryFee, FEE);
  // el jugador confirmó FEE; la ÚLTIMA lectura antes de cobrar (la del relay) ya da otro precio
  up.reqs.length = 0; up.feeAfterReads = 400;
  err(await b.joinRoom(ROOM, yes(FEE)), 'fee_changed');
  assert.equal(up.joins.length, 0); assert.ok(!up.reqs.includes('POST /Rooms/start-room-sp'));
}));

test('live: vale pedido sin tenerlo → voucher_unavailable sin cobrar; reserva gastada → se recupera la sesión pagada', live(async ({ b, up }) => {
  up.voucherCount = 0; up.prePaid = false;
  err(await b.joinRoom(ROOM, yes(FEE, { useVoucher: true })), 'voucher_unavailable');
  assert.equal(up.joins.length, 0);
  up.startMode = 'lost';
  assert.equal((await b.joinRoom(ROOM, yes(FEE))).error.code, 'network');
  const paid = up.session; assert.ok(paid);
  up.startMode = 'used';
  assert.equal(val(await b.joinRoom(ROOM, yes(FEE))).sessionId, paid);
}));

test('F12.6b live: comprobar la entrada (una cifra que ninguna sala tiene) nunca cobra: da la sesión pagada o fee_changed', live(async ({ b, up }) => {
  const ask = { confirmed: true, entryFee: Number.MIN_VALUE, currency: 0 };
  const starts = () => up.reqs.filter((k) => k === 'POST /Rooms/start-room-sp').length;
  up.prePaid = false;
  for (const fee of [FEE, 0]) { up.fee = fee; err(await b.joinRoom(ROOM, ask), 'fee_changed'); }
  assert.equal(up.joins.length + starts(), 0, 'ni reserva ni cobro, tampoco en una gratis');
  assert.equal(val(await b.getRoomState(ROOM)).joined, false);
  up.fee = FEE; up.startMode = 'lost';
  assert.equal((await b.joinRoom(ROOM, yes(FEE))).error.code, 'network');
  const paid = up.session; assert.ok(paid);
  assert.equal(val(await b.joinRoom(ROOM, ask)).sessionId, paid);
  assert.equal(starts(), 1, 'un solo cobro');
}));

test('F12.6b live: entrada dudosa que no se cobró → comprobar no la repite', live(async ({ b, up, clock }) => {
  up.prePaid = false; up.startMode = 'lost';
  assert.equal((await b.joinRoom(ROOM, yes(FEE))).error.code, 'network');
  up.session = null; // aquel start no llegó a cobrar
  err(await b.joinRoom(ROOM, { confirmed: true, entryFee: Number.MIN_VALUE, currency: 0 }), 'room_entry_unsettled', 'rejected');
  assert.equal(up.reqs.filter((k) => k === 'POST /Rooms/start-room-sp').length, 1);
  up.startMode = undefined;
  err(await b.joinRoom(ROOM, yes(FEE)), 'room_entry_unsettled', 'rejected');
  clock.t += 120000; // F12.15: antes pudo cobrarse y no verse aún
  val(await b.joinRoom(ROOM, yes(FEE)));
}));

test('F12.13b-3 live: presupuesto rechazado (room_quote_rejected) → se pregunta otra vez y no se cobra con otra reserva', live(async ({ b, up, clock }) => {
  const starts = () => up.reqs.filter((k) => k === 'POST /Rooms/start-room-sp').length;
  up.startMode = 'lost';
  assert.equal((await b.joinRoom(ROOM, yes(FEE))).error.code, 'network');
  up.session = null; up.startMode = 'used'; clock.t += 120000;
  const joins = up.joins.length;
  err(await b.joinRoom(ROOM, yes(FEE)), 'room_quote_rejected', 'rejected');
  assert.equal(starts(), 2, 'el cortado y su repetición: ninguno con otra reserva');
  assert.ok(up.joins.length > joins + 1, 'ha vuelto a preguntar');
  assert.equal(val(await b.getRoomState(ROOM)).joined, false);
}));

test('F12.13b-1 live: pagada según Funtico y sin sesión → room_paid_no_session sin start', live(async ({ b, up }) => {
  up.prePaid = true;
  for (const c of [yes(0), yes(FEE)]) err(await b.joinRoom(ROOM, c), 'room_paid_no_session', 'rejected');
  assert.ok(!up.reqs.includes('POST /Rooms/start-room-sp'));
}));

test('F12.13c-3 live: reserva rechazada y la segunda pregunta cae → REINTENTAR no cobra con otra reserva sin otro sí', live(async ({ b, up, clock }) => {
  const starts = () => up.reqs.filter((k) => k === 'POST /Rooms/start-room-sp').length;
  up.startMode = 'lost';
  assert.equal((await b.joinRoom(ROOM, yes(FEE))).error.code, 'network');
  up.session = null; up.startMode = 'used'; clock.t += 120000;
  up.joinFails = () => starts() === 2; // cae justo después del rechazo
  assert.equal((await b.joinRoom(ROOM, yes(FEE))).error.code, 'network');
  assert.equal(starts(), 2);
  up.joinFails = null; up.startMode = undefined;
  err(await b.joinRoom(ROOM, yes(FEE)), 'room_quote_rejected', 'rejected');
  assert.equal(starts(), 2, 'el reintento solo pregunta');
  err(await b.joinRoom(ROOM, yes(FEE)), 'room_entry_unsettled', 'rejected');
  assert.equal(starts(), 2, 'aquella pudo cobrarse: aún no se envía otra');
  clock.t += 120000;
  val(await b.joinRoom(ROOM, yes(FEE)));
  assert.equal(starts(), 3, 'con otro sí, entra');
}));

test('F12.6b9-2 live: el estado de la sala trae lo que falta para poder pagar', live(async ({ b, up, clock }) => {
  up.startMode = 'lost'; err(await b.joinRoom(ROOM, yes(FEE)), 'funtico_unavailable', 'network');
  clock.t += 30000;
  const s = val(await b.getRoomState(ROOM));
  assert.equal(s.waitMs, 90000);
  assert.deepEqual(s.reserved, { entryFee: FEE, currency: 1 });
}));

test('F12.6b9-7 live: si falla la consulta de pagadas, la lista falla entera: ninguna sala sale como sin pagar', live(async ({ b, up }) => {
  up.prePaidFails = true;
  assert.equal((await b.listRooms()).ok, false);
  up.prePaidFails = false;
  assert.equal(val(await b.listRooms()).length, 1);
}));

test('F12.6b12-1 live: pagada según Funtico y join-room dice «llena»: al cliente le llega room_paid_no_session', live(async ({ b, up }) => {
  up.prePaid = true; up.joinFails = () => true; up.joinStatus = 400;
  err(await b.joinRoom(ROOM, yes(0)), 'room_paid_no_session', 'rejected');
  assert.ok(!up.reqs.includes('POST /Rooms/start-room-sp'));
}));

test('F12.6b13-2 live: con el precio bueno, «llena» y pagada → room_paid_no_session; si pre-paid falla, sin confirmar', live(async ({ b, up }) => {
  up.prePaid = true; up.joinFails = () => true; up.joinStatus = 400;
  err(await b.joinRoom(ROOM, yes(FEE)), 'room_paid_no_session', 'rejected');
  up.prePaidFails = true;
  err(await b.joinRoom(ROOM, yes(FEE)), 'funtico_unavailable', 'network');
  assert.ok(!up.reqs.includes('POST /Rooms/start-room-sp'));
}));
