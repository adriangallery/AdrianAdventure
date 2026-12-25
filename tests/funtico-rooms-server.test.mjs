// F12.6a: salas de Funtico (5 plazas, singleplayer) para Triage en el save-server, detrás de FUNTICO_ROOMS_ENABLED.
// Sin red: Funtico es un fetch simulado con salas, sesiones por jugador y fallos a voluntad.
//   npm run test:funtico-server
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs, { mkdirSync, mkdtempSync, rmSync, existsSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import { createFunticoRelay, DEFAULT_CLIENT_PAD_KEY, ROOM_ROUTES } from '../save-server/funtico.js';
import { createTriageRuns, loadServerCatalog, seedFor, dailySeedFor, duelSeedFor, START_ROUTE } from '../save-server/funtico-triage-runs.js';
import { roomSeedFor } from '../save-server/funtico-triage-rooms.js';
import { encrypt, decrypt, hmacSha256, verifyHmac, practiceKey, attemptKey, signKey } from '../save-server/funtico-crypto.js';
import { generateRun, scoreRun, catalogId, RUN_VERSION } from '../save-server/funtico-triage/triage.js';

/** Lo que el servidor espera antes de creer que una entrada enviada no se cobró. */
const DOUBT_MS = 2 * 60 * 1000;
const realKey = ['Real', 'Test', 'Key-'].join('') + 'xyz-' + randomBytes(8).toString('hex');
const publicKey = ['pub', 'lic'].join('') + '-test-' + 'g'.repeat(10);
const padKey = DEFAULT_CLIENT_PAD_KEY;
const USERS = { 'Bearer tok-ana': 101, 'Bearer tok-ana-movil': 101, 'Bearer tok-bob': 202, 'Bearer tok-cai': 303 };
const ANA = 'Bearer tok-ana'; const BOB = 'Bearer tok-bob'; const CAI = 'Bearer tok-cai'; const ANA2 = 'Bearer tok-ana-movil';
const R1 = '11111111-aaaa-4aaa-8aaa-111111111111';
const R2 = '22222222-bbbb-4bbb-8bbb-222222222222';
const BIG = '33333333-cccc-4ccc-8ccc-333333333333';
const ITEM = '44444444-dddd-4ddd-8ddd-444444444444';
const catalog = loadServerCatalog();
const T0 = Date.parse('2026-12-22T10:00:00.000Z');
const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));

function fakeFuntico(clock) {
  const seen = [];                       // toda petición salvo get-full-data
  const ends = [];                       // end-room-sp que llegaron a Funtico (cuerpo descifrado con la clave real)
  const fail = {};                       // 'POST /Rooms/…' → 'net' | 'lost' (Funtico lo aplica y se pierde la respuesta) | nº de estado
  const sessions = new Map();            // sessionId → { userId, eventId, scoredAt, score }
  const quotes = new Map();
  const charges = [];                    // reserva de cada cobro: tiene que haber UNO por jugador y sala
  // ctl.spent = qué hace start-room-sp con una reserva ya gastada (el SDK no lo aclara): 'charge' cobra otra vez y abre otra
  // sesión (lo peor, y por eso lo normal aquí) | 'same' idempotente, la misma sesión | '5xx' | '4xx'
  const starts = [];                     // reserva de cada start-room-sp que llegó a Funtico
  const ctl = { down: false, hold: {}, prePaid: [], vouchers: [], spent: 'charge' }; // down = 503 en todo; hold: clave → promesa
  const cfg = (id, over = {}) => ({
    id, type: 'singleplayer', size: 5, ticket: { type: 1, currency_amount: 250, item_id: null, item: null },
    computed: { stake: 1250, deposit_stake: 1250, platform_fee: 250 }, prize_distribution: [], details: { name: 'x', tier: 0, has_password: false }, ...over,
  });
  const rooms = { [R1]: cfg(R1), [R2]: cfg(R2), [BIG]: cfg(BIG, { size: 50 }), [ITEM]: cfg(ITEM, { ticket: { type: 2, currency_amount: null, item_id: 9, item: null } }) };
  const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const handle = (key, u, init, userId) => {
    const q = u.searchParams;
    if (key === 'GET /Rooms/get-room') { const r = rooms[q.get('roomId').toLowerCase()]; return r ? res(200, r) : res(404, {}); }
    if (key === 'GET /Rooms/get-rooms') return res(200, { Data: Object.values(rooms), Cursor: '' });
    if (key === 'POST /Rooms/join-room') {
      if (ctl.answer !== undefined) return new Response(ctl.answer, { status: 200 });
      const ev = JSON.parse(init.body).tournamentId.toLowerCase();
      for (const [id, s] of sessions) if (s.userId === userId && s.eventId === ev && !s.scoredAt) return res(200, { id: ev, game_session_id_or_match_id: id, lobby_quote: null });
      const quote = randomUUID();
      quotes.set(quote, { userId, ev });
      return res(200, { id: ev, game_session_id_or_match_id: null, lobby_quote: { id: quote, exp: 'x' } });
    }
    if (key === 'POST /Rooms/start-room-sp') {
      const quote = q.get('sessionOrMatchId');
      starts.push(quote);
      const used = quotes.get(quote)?.sid;
      if (used && ctl.spent === 'same') return res(200, { id: used, game_session_id_or_match_id: null, lobby_quote: null });
      if (used && ctl.spent !== 'charge') return res(ctl.spent === '5xx' ? 500 : 409, { message: 'quote already used' });
      charges.push(quote);
      const id = randomUUID();
      if (quotes.has(quote)) quotes.get(quote).sid = id;
      sessions.set(id, { userId, eventId: q.get('eventId').toLowerCase(), scoredAt: null, score: null });
      return res(200, { id, game_session_id_or_match_id: null, lobby_quote: null });
    }
    if (key === 'GET /Rooms/get-history') {
      const s = sessions.get(q.get('sessionId'));
      return s ? res(200, { game_session: { id: q.get('sessionId'), scored_at: s.scoredAt, score: s.score } }) : res(404, {});
    }
    if (key === 'POST /Rooms/end-room-sp') {
      const sid = q.get('gameSessionIrOrMatchId');
      const b = JSON.parse(init.body);
      assert.ok(verifyHmac(b.EncryptedData, signKey(realKey), b.Hash), 'firma con la clave real');
      const payload = JSON.parse(decrypt(b.EncryptedData, attemptKey(sid, realKey)));
      const s = sessions.get(sid);
      if (!s || s.scoredAt) return res(400, { message: 'already ended' });
      s.scoredAt = 'now'; s.score = payload.Score;
      ends.push({ sid, eventId: q.get('eventId'), tournament: b.TournamentId, userId, payload });
      return res(200, { ok: 1 });
    }
    if (key === 'GET /Rooms/pre-paid') return res(200, { data: ctl.prePaid });
    if (key === 'GET /User/vouchers') return res(200, { Data: ctl.vouchers });
    if (key === 'POST /User/complete-practice') return res(200, true);
    if (key.startsWith('GET /Rooms/')) return res(200, { data: [] });
    return res(404, 'nope');
  };
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    const key = `${init.method || 'GET'} ${u.pathname}`;
    const userId = USERS[init.headers?.Authorization];
    if (ctl.down) return res(503, {});
    if (key === 'GET /User/get-full-data') return userId ? res(200, { UserId: userId }) : res(401, {});
    seen.push(key);
    if (ctl.hold[key]) await ctl.hold[key];
    const f = fail[key];
    if (f === 'net') throw new TypeError('fetch failed');
    if (typeof f === 'number') return res(f, { message: 'down' });
    const r = handle(key, u, init, userId);
    if (f === 'lost') throw new TypeError('fetch failed');
    return r;
  };
  return { fetch, seen, ends, fail, sessions, rooms, clock, starts, charges, ctl };
}

const DEFAULT_SALT = randomBytes(32).toString('hex');
function boot(dir, { salt = DEFAULT_SALT, clock, rooms = '1', fx, cat, logs = [] } = {}) {
  const log = { warn: (m) => logs.push(m), error: (m) => logs.push(m) };
  const env = { FUNTICO_ENABLED: '1', FUNTICO_ENV: 'staging', FUNTICO_PUBLIC_KEY: publicKey, FUNTICO_PRIVATE_KEY: realKey, FUNTICO_SEED_SALT: salt, FUNTICO_DAILY_ENABLED: '1', FUNTICO_DUELS_ENABLED: '1' };
  if (rooms !== null) env.FUNTICO_ROOMS_ENABLED = rooms;
  const now = () => clock.t;
  fx ??= fakeFuntico(clock);
  const triage = createTriageRuns({ env, dataDir: dir, now, log, catalog: cat });
  const relay = createFunticoRelay({ env, dataDir: dir, fetch: fx.fetch, now, log, validators: triage.validators, local: triage.local, rooms: triage.rooms });
  return { relay, triage, salt, fx, logs, ends: fx.ends, fail: fx.fail };
}
const call = async (relay, method, path, auth, { search = '', body = '' } = {}) => {
  const r = await relay({ method, path, search, headers: auth ? { authorization: auth } : {}, bodyText: typeof body === 'string' ? body : JSON.stringify(body) });
  let b = r.body;
  try { b = JSON.parse(r.body); } catch { /* texto */ }
  return { status: r.status, body: b };
};
const joinLeg = (relay, room, auth, over = {}, search = `?idempotencyKey=${randomUUID()}&getLobbyQuote=true`) =>
  call(relay, 'POST', '/Rooms/join-room', auth, { search, body: { tournamentId: room, communityId: null, password: '', UseVoucher: false, EntryFee: 250, Currency: 1, ...over } });
const startLeg = (relay, room, auth, id, lobby = true) =>
  call(relay, 'POST', '/Rooms/start-room-sp', auth, { search: `?eventId=${room}&sessionOrMatchId=${id}&isLobby=${lobby}` });
/** Lo que hace `JoinRoom` del SDK: dos pasos. → sessionId */
async function enter(relay, room, auth) {
  const j = await joinLeg(relay, room, auth);
  assert.equal(j.status, 200, JSON.stringify(j.body));
  if (j.body.game_session_id_or_match_id) return j.body.game_session_id_or_match_id;
  const s = await startLeg(relay, room, auth, j.body.lobby_quote.id);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  return s.body.id;
}
const begin = (relay, room, auth) => call(relay, 'POST', `/room/${room}/start`, auth, { body: '{}' });
const state = (relay, room, auth) => call(relay, 'GET', `/room/${room}`, auth);
const events = (taps) => [JSON.stringify({ triage: RUN_VERSION, catalog: catalogId(catalog) }), ...taps.map((e) => JSON.stringify(e))];
/** Lo que hace `EndRoomSP` del SDK con la clave de relleno. */
function end(relay, room, auth, sid, { score = 1, ev = [], userId = USERS[auth], tournament = room } = {}) {
  const EncryptedData = encrypt(JSON.stringify({ Score: score, UserId: userId, Ip: '127.0.0.1', GameEvents: ev }), attemptKey(sid, padKey));
  return call(relay, 'POST', '/Rooms/end-room-sp', auth, { search: `?eventId=${room}&gameSessionIrOrMatchId=${sid}`, body: { TournamentId: tournament, Hash: hmacSha256(EncryptedData, signKey(padKey)), EncryptedData } });
}
const human = (b, i) => {
  const fx = [0.31, 0.62, 0.44, 0.71, 0.27, 0.58][i % 6];
  const fy = [0.57, 0.36, 0.68, 0.42, 0.33, 0.61][i % 6];
  return { x: Math.round((b.x + b.w * fx) * 100) / 100, y: Math.round((b.y + b.h * fy) * 100) / 100 };
};
const honestTaps = (run, gap = 2300) => run.stations.map((st, i) => {
  const p = st.kind === 'relapse' ? { x: st.correct, y: 0 } : human(st.bounds, i);
  return { t: (i + 1) * gap + (i % 3) * 170, est: i, obj: st.obj, x: p.x, y: p.y };
});
const withDir = (fn) => async () => {
  const dir = mkdtempSync(join(tmpdir(), 'funtico-rooms-'));
  try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};
/** Entra, empieza y prepara unos toques honrados; deja el reloj justo después del último. */
async function ready(relay, clock, room, auth, gap) {
  const sid = await enter(relay, room, auth);
  const s = await begin(relay, room, auth);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const run = generateRun(s.body.seed, catalog);
  const taps = honestTaps(run, gap);
  clock.t += taps.at(-1).t + 800;
  return { sid, seed: s.body.seed, run, taps, ev: events(taps), score: scoreRun(run, taps).score, ticket: s.body };
}

test('apagado (por defecto): rutas /Rooms y /room → 404 sin salir a la red, sin directorio', withDir(async (dir) => {
  const clock = { t: T0 };
  for (const rooms of [null, '0', '']) {
    const { relay, triage, fx } = boot(dir, { clock, rooms });
    assert.equal(triage.rooms, null);
    assert.ok(!Object.keys(triage.local).some((k) => k.includes('room')));
    for (const k of Object.keys(ROOM_ROUTES)) {
      const [m, p] = k.split(' ');
      assert.equal((await call(relay, m, p, ANA)).status, 404, k);
    }
    assert.equal((await begin(relay, R1, ANA)).status, 404);
    assert.equal((await state(relay, R1, ANA)).status, 404);
    assert.equal((await call(relay, 'GET', '/rooms/status', ANA)).status, 404);
    assert.deepEqual(fx.seen, []);
  }
  assert.equal(existsSync(join(dir, 'funtico', 'triage', 'rooms')), false);
}));

test('encendido sin sal: 503 y nadie paga una entrada que no se podría jugar', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx } = boot(dir, { clock, salt: 'corta' });
  assert.equal((await joinLeg(relay, R1, ANA)).status, 503);
  assert.equal((await begin(relay, R1, ANA)).status, 503);
  assert.deepEqual(fx.seen, []);
}));

test('lista blanca: consultas y cuerpos raros → 400; rutas de salas no previstas → 404', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx } = boot(dir, { clock });
  const get = (p, search = '') => call(relay, 'GET', p, ANA, { search });
  assert.equal((await get('/Rooms/tiers')).status, 200);
  assert.equal((await get('/Rooms/pre-paid')).status, 200);
  assert.equal((await get('/Rooms/get-rooms', '?roomType=0&limit=10')).status, 200);
  assert.equal((await get('/Rooms/get-room', `?roomId=${R1}`)).status, 200);
  assert.equal((await get('/Rooms/leaders', `?eventId=${R1}&session_or_match_id=abc`)).status, 200);
  const before = fx.seen.length;
  assert.equal((await get('/Rooms/get-rooms', '?roomType=1&limit=10')).status, 400, 'solo singleplayer');
  assert.equal((await get('/Rooms/get-rooms', '?roomType=0&limit=9999')).status, 400);
  assert.equal((await get('/Rooms/get-room', '?roomId=../x')).status, 400);
  assert.equal((await get('/Rooms/get-room')).status, 400);
  assert.equal((await call(relay, 'GET', '/Rooms/tiers', null)).status, 401);
  assert.equal((await get('/Rooms/game-settings', `?eventId=${R1}`)).status, 404);
  assert.equal((await call(relay, 'POST', '/Rooms/finish-room', ANA)).status, 404);
  assert.equal((await joinLeg(relay, R1, ANA, { extra: 1 })).status, 400);
  assert.equal((await joinLeg(relay, R1, ANA, { password: 'x' })).status, 400);
  assert.equal((await joinLeg(relay, R1, ANA, { UseVoucher: 'yes' })).status, 400);
  assert.equal((await joinLeg(relay, 'no-uuid', ANA)).status, 400);
  for (const k of ['EntryFee', 'Currency']) for (const v of [undefined, null, 'x', -1]) {
    const m = await joinLeg(relay, R1, ANA, { [k]: v });
    assert.equal(m.status, 400, `${k}=${v}`); assert.equal(m.body.error, 'fee_required');
  }
  assert.equal((await joinLeg(relay, R1, ANA, {}, '?getLobbyQuote=true')).status, 400, 'falta idempotencyKey');
  assert.equal((await joinLeg(relay, R1, ANA, {}, `?idempotencyKey=${randomUUID()}&getLobbyQuote=false`)).status, 400);
  assert.equal(fx.seen.length, before, 'nada de eso sale a la red');
}));

test('solo salas de 5 plazas y con entrada en moneda o gratis: el resto se rechaza ANTES de pagar', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  for (const id of [BIG, ITEM]) {
    const r = await joinLeg(relay, id, ANA);
    assert.equal(r.status, 409); assert.equal(r.body.error, 'room_unsupported');
  }
  fail['GET /Rooms/get-room'] = 'net';
  assert.equal((await joinLeg(relay, R1, ANA)).status, 502);
  assert.ok(!fx.seen.includes('POST /Rooms/join-room'));
}));

test('dos jugadores (en y ja) en la misma sala → mismos objetivos; el idioma solo cambia los textos', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  await enter(relay, R1, ANA); await enter(relay, R1, BOB);
  const a = await begin(relay, R1, ANA);
  clock.t += 60_000;
  const b = await begin(relay, R1, BOB);
  assert.equal(a.body.seed, b.body.seed);
  assert.notEqual(a.body.runId, b.body.runId);
  assert.equal(b.body.mode, 'room'); assert.equal(b.body.roomId, R1);
  const ra = generateRun(a.body.seed, catalog); const rb = generateRun(b.body.seed, catalog);
  assert.deepEqual(ra, rb);
  // en: la clave es el propio texto inglés; ja: la tabla del cliente tiene traducción para lo que sale en ESTA carrera
  const ja = read('src/funtico/i18n/triage/ja.json').strings;
  const byId = new Map(catalog.targets.map((t) => [t.id, t]));
  const shown = rb.stations.map((s) => byId.get(s.obj)?.name).filter(Boolean);
  assert.ok(shown.length >= 6);
  for (const s of shown) assert.ok(ja[s] && ja[s] !== s, s);
}));

test('salas distintas → semillas distintas; nunca la de práctica, diaria ni duelo; no depende de mayúsculas', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, salt } = boot(dir, { clock });
  await enter(relay, R1, ANA); await enter(relay, R2, ANA);
  const s1 = (await begin(relay, R1, ANA)).body.seed; const s2 = (await begin(relay, R2, ANA)).body.seed;
  assert.notEqual(s1, s2);
  assert.notDeepEqual(generateRun(s1, catalog).stations, generateRun(s2, catalog).stations);
  assert.equal(s1, roomSeedFor(salt, R1));
  for (const id of [R1, `room:${R1}`]) for (const f of [seedFor, dailySeedFor, duelSeedFor]) assert.notEqual(f(salt, id), s1);
  assert.equal((await begin(relay, R1.toUpperCase(), ANA)).body.resumed, true, 'mismo intento, no otro');
}));

test('pedir la semilla sin haber entrado → 403; ni la entrada de otro ni media entrada valen', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail } = boot(dir, { clock });
  const denied = async (auth) => {
    const r = await begin(relay, R1, auth);
    assert.equal(r.status, 403); assert.equal(r.body.error, 'room_not_joined'); assert.equal(r.body.seed, undefined);
  };
  await denied(ANA);
  await enter(relay, R1, BOB);
  await denied(ANA);
  const st = await state(relay, R1, ANA);
  assert.equal(st.body.joined, false); assert.ok(!JSON.stringify(st.body).includes('seed'));
  // solo el primer paso (reserva sin convertir)
  const j = await joinLeg(relay, R1, ANA);
  await denied(ANA);
  // segundo paso con un id que este relay no vio, o como si fuera una sesión: no llega a Funtico
  assert.equal((await startLeg(relay, R1, ANA, randomUUID())).status, 409);
  assert.equal((await startLeg(relay, R1, ANA, j.body.lobby_quote.id, false)).status, 409);
  assert.equal((await startLeg(relay, R1, CAI, j.body.lobby_quote.id)).status, 409);
  await denied(ANA);
  // Funtico dice que no
  fail['POST /Rooms/start-room-sp'] = 402;
  assert.equal((await startLeg(relay, R1, ANA, j.body.lobby_quote.id)).status, 402);
  await denied(ANA);
  delete fail['POST /Rooms/start-room-sp'];
  assert.equal((await startLeg(relay, R1, ANA, j.body.lobby_quote.id)).status, 200);
  assert.equal((await begin(relay, R1, ANA)).status, 200);
  // el usuario no se puede dar en el cuerpo, y sin token no hay nada
  assert.equal((await call(relay, 'POST', `/room/${R1}/start`, CAI, { body: { userId: 101 } })).status, 400);
  assert.equal((await call(relay, 'POST', `/room/${R1}/start`, null, { body: '{}' })).status, 401);
  assert.equal((await call(relay, 'POST', `/room/${R1}/start`, 'Bearer falso', { body: '{}' })).status, 401);
}));

test('respuesta de la entrada perdida: volver a entrar recupera la sesión ya pagada', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail, fx } = boot(dir, { clock });
  const j = await joinLeg(relay, R1, ANA);
  fail['POST /Rooms/start-room-sp'] = 'lost';
  assert.equal((await startLeg(relay, R1, ANA, j.body.lobby_quote.id)).status, 502);
  assert.equal((await begin(relay, R1, ANA)).status, 403);
  delete fail['POST /Rooms/start-room-sp'];
  const sid = await enter(relay, R1, ANA);
  assert.equal(fx.sessions.size, 1, 'una sola sesión');
  assert.ok(fx.sessions.has(sid));
  assert.equal((await begin(relay, R1, ANA)).status, 200);
}));

test('un intento: reanudar (también tras reiniciar el servidor) da el mismo, sin reiniciar el reloj; dos a la vez, uno', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx } = boot(dir, { clock });
  const sid = await enter(relay, R1, ANA);
  const [a, b] = await Promise.all([begin(relay, R1, ANA), begin(relay, R1, ANA)]);
  assert.equal(a.body.runId, b.body.runId);
  clock.t += 40_000;
  const again = boot(dir, { clock, fx });
  const c = await begin(again.relay, R1, ANA);
  assert.equal(c.status, 200);
  assert.equal(c.body.runId, a.body.runId); assert.equal(c.body.startedAt, T0); assert.equal(c.body.expiresAt, a.body.expiresAt);
  assert.equal(c.body.serverTime, T0 + 40_000); assert.equal(c.body.resumed, true); assert.equal(c.body.sessionId, sid);
  clock.t = a.body.expiresAt + 1;
  const late = await begin(again.relay, R1, ANA);
  assert.equal(late.status, 410); assert.equal(late.body.seed, undefined);
}));

test('jugada la sala, no hay otro intento ni se puede volver a pagar', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: p.ev })).status, 200);
  const s = await begin(relay, R1, ANA);
  assert.equal(s.status, 409); assert.equal(s.body.error, 'room_already_played');
  const n = fx.seen.filter((k) => k === 'POST /Rooms/join-room').length;
  const j = await joinLeg(relay, R1, ANA);
  assert.equal(j.status, 409); assert.equal(j.body.error, 'room_already_played');
  assert.equal(fx.seen.filter((k) => k === 'POST /Rooms/join-room').length, n, 'no llega a Funtico: no cobra');
}));

test('puntuación falseada: a Funtico llega la del servidor, con el usuario del token y sin los toques', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  const r = await end(relay, R1, ANA, p.sid, { ev: p.ev, score: 999999, userId: 202 });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { ok: true, score: p.score, alreadySent: false });
  assert.equal(ends.length, 1);
  assert.equal(ends[0].payload.Score, p.score); assert.equal(ends[0].payload.UserId, 101);
  assert.equal(ends[0].tournament, R1); assert.equal(ends[0].sid, p.sid);
  assert.ok(!JSON.stringify(ends[0].payload).includes('"est'), 'los toques delatarían los objetivos a quien aún no ha jugado');
  assert.equal((await state(relay, R1, ANA)).body.score, p.score);
}));

test('toques falsos o de bot → 422, no llega a Funtico y no se puede probar con otros', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  const bot = p.taps.map((t, i) => { const st = p.run.stations[i]; return st.kind === 'relapse' ? t : { ...t, x: st.bounds.x + st.bounds.w / 2, y: st.bounds.y + st.bounds.h / 2 }; });
  const r = await end(relay, R1, ANA, p.sid, { ev: events(bot) });
  assert.equal(r.status, 422);
  const again = await end(relay, R1, ANA, p.sid, { ev: p.ev });
  assert.equal(again.status, 422); assert.equal(again.body.error, r.body.error);
  assert.equal(ends.length, 0);
  // toques adelantados al reloj del servidor
  const sid = await enter(relay, R1, BOB);
  await begin(relay, R1, BOB);
  assert.equal((await end(relay, R1, BOB, sid, { ev: p.ev })).body.error, 'time_ahead_of_server');
}));

test('envío mal formado, firma mala, otra sesión o sin empezar: 4xx sin gastar el intento', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, ends } = boot(dir, { clock });
  const early = await enter(relay, R2, ANA);
  assert.equal((await end(relay, R2, ANA, early, { ev: events([]) })).body.error, 'room_not_started');
  const p = await ready(relay, clock, R1, ANA);
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: ['basura'] })).status, 400);
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: [JSON.stringify({ triage: RUN_VERSION, catalog: 'otro' })] })).status, 409);
  assert.equal((await end(relay, R1, ANA, randomUUID(), { ev: p.ev })).status, 409);
  assert.equal((await end(relay, R1, ANA, early, { ev: p.ev })).status, 409, 'la sesión de otra sala');
  assert.equal((await end(relay, R1, BOB, p.sid, { ev: p.ev })).status, 403);
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: p.ev, tournament: R2 })).status, 400);
  assert.equal((await call(relay, 'POST', '/Rooms/end-room-sp', ANA, { search: `?eventId=${R1}&gameSessionIrOrMatchId=${p.sid}`, body: { TournamentId: R1, Hash: '0'.repeat(64), EncryptedData: encrypt('{}', attemptKey(p.sid, padKey)) } })).status, 400);
  assert.equal(ends.length, 0);
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: p.ev })).status, 200);
}));

test('envío doble (seguido y a la vez): Funtico lo recibe UNA vez', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  const both = await Promise.all([end(relay, R1, ANA, p.sid, { ev: p.ev }), end(relay, R1, ANA, p.sid, { ev: p.ev })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(both.find((r) => r.status === 409).body.error, 'room_submit_in_progress');
  const again = await end(relay, R1, ANA, p.sid, { ev: p.ev });
  assert.deepEqual(again.body, { ok: true, score: p.score, alreadySent: true });
  assert.equal(ends.length, 1);
}));

test('Funtico caído al enviar: la partida se guarda y se reintenta, pasada la caducidad y tras reiniciar; no se puede mejorar', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail, fx, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA, 9000);
  for (const f of ['net', 500]) {
    fail['POST /Rooms/end-room-sp'] = f;
    const r = await end(relay, R1, ANA, p.sid, { ev: p.ev });
    assert.equal(r.status, 502); assert.equal(r.body.error, 'funtico_unavailable');
  }
  const st = await state(relay, R1, ANA);
  assert.equal(st.body.validated, true); assert.equal(st.body.submitted, false); assert.equal(st.body.score, p.score);
  delete fail['POST /Rooms/end-room-sp'];
  clock.t += 3600 * 1000;
  const again = boot(dir, { clock, fx });
  const better = events(honestTaps(p.run, 1500));
  const r = await end(again.relay, R1, ANA, p.sid, { ev: better, score: 999999 });
  assert.deepEqual(r.body, { ok: true, score: p.score, alreadySent: false });
  assert.equal(ends.length, 1); assert.equal(ends[0].payload.Score, p.score);
}));

test('Funtico aplicó el envío pero se perdió la respuesta: el reintento lo ve en su historial y no reenvía', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail, fx, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  fail['POST /Rooms/end-room-sp'] = 'lost';
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: p.ev })).status, 502);
  delete fail['POST /Rooms/end-room-sp'];
  fail['GET /Rooms/get-history'] = 'net';
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: p.ev })).status, 502, 'sin saberlo, no reenvía');
  delete fail['GET /Rooms/get-history'];
  const n = fx.seen.filter((k) => k === 'POST /Rooms/end-room-sp').length;
  assert.deepEqual((await end(relay, R1, ANA, p.sid, { ev: [] })).body, { ok: true, score: p.score, alreadySent: true });
  assert.equal(fx.seen.filter((k) => k === 'POST /Rooms/end-room-sp').length, n);
  assert.equal(ends.length, 1);
}));

test('Funtico cerró la sesión con otra puntuación: el reintento da error, no un falso «enviado»', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail, fx, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  fail['POST /Rooms/end-room-sp'] = 'net';
  await end(relay, R1, ANA, p.sid, { ev: p.ev });
  delete fail['POST /Rooms/end-room-sp'];
  Object.assign(fx.sessions.get(p.sid), { scoredAt: 'now', score: 0 });
  const r = await end(relay, R1, ANA, p.sid, { ev: p.ev });
  assert.equal(r.status, 409); assert.equal(r.body.error, 'funtico_rejected');
  assert.equal((await state(relay, R1, ANA)).body.submitted, false);
  assert.equal(ends.length, 0);
}));

test('cruce de modos: una carrera de sala no vale como práctica/diaria/duelo, ni al revés', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  const Data = encrypt(JSON.stringify({ Score: p.score, RunId: p.ticket.runId, GameEvents: p.ev }), practiceKey(101, padKey));
  const pr = await call(relay, 'POST', '/User/complete-practice', ANA, { body: { Data, Hash: hmacSha256(Data, signKey(padKey)) } });
  assert.equal(pr.status, 400); assert.equal(pr.body.error, 'room_not_practice');
  const body = { runId: p.ticket.runId, events: p.ev };
  assert.ok((await call(relay, 'POST', '/daily/submit', ANA, { body })).status >= 400);
  const duel = (await call(relay, 'POST', '/duel/create', ANA)).body.duelId;
  assert.ok((await call(relay, 'POST', `/duel/${duel}/submit`, ANA, { body })).status >= 400);
  assert.ok(!fx.seen.includes('POST /User/complete-practice'));
  assert.equal((await state(relay, R1, ANA)).body.validated, false, 'no la quema');
  // al revés: toques de una carrera de práctica enviados a la sala
  const [m, path] = START_ROUTE.split(' ');
  const prac = (await call(relay, m, path, BOB, { body: '{}' })).body;
  const sid = await enter(relay, R1, BOB);
  await begin(relay, R1, BOB);
  clock.t += 60_000;
  assert.equal((await end(relay, R1, BOB, sid, { ev: events(honestTaps(generateRun(prac.seed, catalog))) })).status, 422);
  assert.equal(ends.length, 0);
}));

test('catálogo cambiado por un despliegue: quien ya pagó puede empezar de nuevo; nadie más entra a pagar', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx } = boot(dir, { clock });
  await enter(relay, R1, ANA);
  const old = await begin(relay, R1, ANA);
  const next = boot(dir, { clock, fx, cat: { ...catalog, hash: 'f'.repeat(String(catalog.hash).length) } });
  const j = await joinLeg(next.relay, R1, BOB);
  assert.equal(j.status, 409); assert.equal(j.body.error, 'room_catalog_changed');
  const s = await begin(next.relay, R1, ANA);
  assert.equal(s.status, 200); assert.notEqual(s.body.runId, old.body.runId); assert.notEqual(s.body.catalog, old.body.catalog);
}));

test('ni claves, ni sal, ni token en logs; la semilla no se guarda en el volumen', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, logs, salt, fail } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  fail['POST /Rooms/end-room-sp'] = 'net';
  await end(relay, R1, ANA, p.sid, { ev: p.ev });
  delete fail['POST /Rooms/end-room-sp'];
  await end(relay, R1, ANA, p.sid, { ev: p.ev });
  let all = logs.join('\n');
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = join(d, e.name); if (e.isDirectory()) walk(f); else all += readFileSync(f, 'utf8'); } };
  walk(dir);
  for (const s of [realKey, salt, 'tok-ana', p.seed]) assert.ok(!all.includes(s));
}));

// ── Revisión de F12.6a: los tres bloqueos y los menores ──
const count = (fx, key) => fx.seen.filter((k) => k === key).length;
const JOIN = 'POST /Rooms/join-room'; const START = 'POST /Rooms/start-room-sp'; const END = 'POST /Rooms/end-room-sp';
const tick = () => new Promise((ok) => setTimeout(ok, 5));
const filesUnder = (d) => readdirSync(d, { recursive: true }).map(String);

test('B1: Funtico caído del todo al enviar, con la identidad caducada: la partida queda guardada y luego llega', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, ends } = boot(dir, { clock });
  await call(relay, 'GET', '/rooms/status', ANA); // identidad preguntada aquí
  clock.t += 200_000;
  const p = await ready(relay, clock, R1, ANA, 9000);
  clock.t += 60_000; // más de 5 min desde que se preguntó
  fx.ctl.down = true;
  const r = await end(relay, R1, ANA, p.sid, { ev: p.ev });
  assert.equal(r.status, 502); assert.equal(r.body.error, 'funtico_unavailable');
  const st = await state(relay, R1, ANA);
  assert.equal(st.status, 200); assert.equal(st.body.validated, true); assert.equal(st.body.score, p.score);
  clock.t += 3600_000;
  fx.ctl.down = false;
  assert.deepEqual((await end(relay, R1, ANA, p.sid, { ev: p.ev })).body, { ok: true, score: p.score, alreadySent: false });
  assert.equal(ends.length, 1); assert.equal(ends[0].payload.UserId, 101);
}));

test('B1: lo mismo tras reiniciar el servidor a media carrera; un token sin vínculo se valida como siempre', withDir(async (dir) => {
  const clock = { t: T0 };
  const first = boot(dir, { clock });
  const p = await ready(first.relay, clock, R1, ANA);
  await enter(first.relay, R1, BOB); await begin(first.relay, R1, BOB);
  const { relay, fx, ends } = boot(dir, { clock, fx: first.fx });
  fx.ctl.down = true;
  // ni otro jugador, ni un token que no empezó esta carrera, aunque el cuerpo diga que es Ana
  assert.equal((await end(relay, R1, BOB, p.sid, { ev: p.ev, userId: 101 })).status, 409);
  for (const t of [CAI, ANA2]) assert.equal((await end(relay, R1, t, p.sid, { ev: p.ev, userId: 101 })).body.error, 'Upstream unavailable');
  assert.equal((await state(relay, R2, ANA)).status, 502, 'el vínculo solo vale en su sala');
  assert.equal((await begin(relay, R1, ANA)).body.resumed, true, 'se puede reanudar');
  const r = await end(relay, R1, ANA, p.sid, { ev: p.ev });
  assert.equal(r.status, 502); assert.equal(r.body.error, 'funtico_unavailable');
  assert.equal((await state(relay, R1, ANA)).body.validated, true);
  fx.ctl.down = false;
  assert.equal((await end(relay, R1, ANA2, p.sid, { ev: [] })).body.score, p.score, 'con otro token del mismo jugador, ya validado');
  assert.equal(ends.length, 1);
}));

test('B2: dos dispositivos a la vez: con un start en curso no entra ni otro join ni otro start; una sola sesión', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx } = boot(dir, { clock });
  const j = await joinLeg(relay, R1, ANA);
  let open; fx.ctl.hold[START] = new Promise((ok) => { open = ok; });
  const a = startLeg(relay, R1, ANA, j.body.lobby_quote.id);
  await tick();
  const other = boot(dir, { clock, fx }).relay; // y desde otro contenedor sobre el mismo volumen
  const same = startLeg(relay, R1, ANA2, j.body.lobby_quote.id);
  const again = [joinLeg(relay, R1, ANA2), joinLeg(other, R1, ANA2)];
  await tick(); open();
  for (const r of await Promise.all([same, ...again])) { assert.equal(r.status, 409); assert.equal(r.body.error, 'room_join_in_progress'); }
  const sid = (await a).body.id;
  assert.equal(await enter(relay, R1, ANA2), sid, 'el segundo recibe la misma entrada');
  assert.equal(fx.starts.length, 1); assert.equal(fx.sessions.size, 1);
}));

test('B2: start cortado sin cobrar: se sigue con la MISMA reserva, también desde otro dispositivo y tras reiniciar', withDir(async (dir) => {
  for (const [room, spent] of [[R1, 'same'], [R2, '4xx']]) {
    const clock = { t: T0 };
    const { relay, fx, fail } = boot(dir, { clock });
    fx.ctl.spent = spent;
    const quote = (await joinLeg(relay, room, ANA)).body.lobby_quote.id;
    fail[START] = 'net';
    assert.equal((await startLeg(relay, room, ANA, quote)).status, 502);
    delete fail[START];
    const next = boot(dir, { clock, fx }).relay;
    const n = count(fx, JOIN);
    const j = await joinLeg(next, room, ANA2);
    assert.equal(j.body.lobby_quote?.id, quote, 'la reserva nueva de Funtico no sale de aquí');
    assert.equal(count(fx, JOIN), n + 1, 'pregunta antes si cobró');
    clock.t += DOUBT_MS; // antes, `room_entry_unsettled` (F12.15)
    const s = await startLeg(next, room, ANA2, quote);
    assert.equal(s.status, 200);
    assert.deepEqual(fx.charges, [quote]); assert.equal(fx.sessions.size, 1);
    assert.equal((await begin(next, room, ANA)).status, 200);
  }
}));

/** Como el puente: join → (sesión | start) → si room_quote_rejected, se pregunta otra vez y no se empieza otra reserva. → { sid } | { status, error } */
async function bridgeEnter(relay, room, auth, over) {
  for (let rejected = null; ;) {
    const j = await joinLeg(relay, room, auth, over);
    if (j.status !== 200) return { status: j.status, error: j.body.error };
    if (j.body.game_session_id_or_match_id) return { sid: j.body.game_session_id_or_match_id };
    if (rejected) return rejected;
    const s = await startLeg(relay, room, auth, j.body.lobby_quote.id);
    if (s.status === 200) return { sid: s.body.id };
    if (s.body.error !== 'room_quote_rejected') return { status: s.status, error: s.body.error };
    rejected = { status: s.status, error: s.body.error };
  }
}

for (const spent of ['same', 'charge', '5xx']) {
  test(`C1: start cobrado sin respuesta, y repetirlo (${spent}): exactamente un cobro y el jugador entra`, withDir(async (dir) => {
    // vuelve por el puente, repitiendo el start a pelo, desde otro dispositivo, y tras reiniciar
    const ways = {
      puente: (relay) => bridgeEnter(relay, R1, ANA),
      'start directo': async (relay, quote) => ({ sid: (await startLeg(relay, R1, ANA, quote)).body.id }),
      'otro dispositivo': (relay) => bridgeEnter(relay, R1, ANA2),
      'dos a la vez': async (relay, quote) => { await Promise.all([bridgeEnter(relay, R1, ANA), startLeg(relay, R1, ANA2, quote)]); return bridgeEnter(relay, R1, ANA); },
    };
    for (const [name, back] of Object.entries(ways)) for (const restart of [false, true]) {
      const at = join(dir, `${name}-${restart}`); mkdirSync(at);
      const clock = { t: T0 };
      const b = boot(at, { clock }); const { fx, fail } = b;
      fx.ctl.spent = spent;
      const quote = (await joinLeg(b.relay, R1, ANA)).body.lobby_quote.id;
      fail[START] = 'lost';
      assert.equal((await startLeg(b.relay, R1, ANA, quote)).status, 502);
      delete fail[START];
      const relay = restart ? boot(at, { clock, fx }).relay : b.relay;
      const { sid } = await back(relay, quote);
      assert.equal(fx.charges.length, 1, `${name}: cobros`);
      assert.ok(fx.sessions.has(sid), `${name}: entra`);
      assert.equal((await begin(relay, R1, ANA)).body.sessionId, sid);
      assert.equal(await enter(relay, R1, ANA2), sid);
      assert.equal(fx.starts.length, 1, `${name}: ni un start más`);
    }
  }));
}

test('C1: reserva incierta y join-room caído, ambiguo o que dice que no: error reintentable y ningún start', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  const quote = (await joinLeg(relay, R1, ANA)).body.lobby_quote.id;
  fail[START] = 'lost'; await startLeg(relay, R1, ANA, quote); delete fail[START];
  const legs = async (status, why) => {
    for (const r of [await joinLeg(relay, R1, ANA), await startLeg(relay, R1, ANA, quote)]) assert.equal(r.status, status, why);
    assert.equal((await startLeg(relay, R1, ANA, quote, false)).status, 409, 'isLobby=false no se reenvía');
  };
  for (const f of ['net', 500, 429, 400, 409]) { fail[JOIN] = f; await legs(502, String(f)); }
  fail[JOIN] = 401; await legs(401, '401');
  delete fail[JOIN];
  for (const body of ['', '[]', '{}', '{"game_session_id_or_match_id":"no vale","lobby_quote":{"id":"q-2"}}', '{"game_session_id_or_match_id":null,"lobby_quote":{}}']) {
    fx.ctl.answer = body; await legs(502, body);
  }
  delete fx.ctl.answer;
  assert.equal(fx.starts.length, 1);
  assert.ok(fx.sessions.has((await bridgeEnter(relay, R1, ANA)).sid));
  assert.equal(fx.starts.length, 1); assert.equal(fx.charges.length, 1);
}));

test('C2: reserva incierta sin cobro y ahora se confirma otro precio, moneda o vale: 409 fee_changed y ningún start', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  fail[START] = 'net';
  assert.equal((await bridgeEnter(relay, R1, ANA)).status, 502);
  delete fail[START];
  fx.starts.length = 0; const n = count(fx, START);
  const ticket = fx.rooms[R1].ticket;
  fx.ctl.vouchers = [{ tier: 0, count: 1, play_count: 5, plays_required_to_activate: 5 }];
  for (const [over, now] of [[{ EntryFee: 100 }, { currency_amount: 100 }], [{ EntryFee: 0, Currency: 0 }, { type: 0, currency_amount: 0 }], [{ UseVoucher: true }, {}], [{ EntryFee: 100, UseVoucher: true }, { currency_amount: 100 }]]) {
    fx.rooms[R1].ticket = { ...ticket, ...now };
    assert.deepEqual(await bridgeEnter(relay, R1, ANA, over), { status: 409, error: 'fee_changed' }, JSON.stringify(over));
  }
  assert.equal(count(fx, START), n, '0 starts nuevos');
  fx.rooms[R1].ticket = ticket;
  clock.t += DOUBT_MS;
  assert.ok((await bridgeEnter(relay, R1, ANA)).sid, 'con lo mismo que confirmó, entra');
  assert.equal(fx.charges.length, 1);
}));

test('C2: el vale con el que se reservó también cuenta; y si aquel start cobró, se entra confirme lo que confirme', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  fx.ctl.vouchers = [{ tier: 0, count: 1, play_count: 5, plays_required_to_activate: 5 }];
  fail[START] = 'net'; await bridgeEnter(relay, R1, ANA, { UseVoucher: true }); delete fail[START];
  assert.deepEqual(await bridgeEnter(relay, R1, ANA), { status: 409, error: 'fee_changed' }, 'reservó con vale y ahora sin él');
  clock.t += DOUBT_MS;
  assert.ok((await bridgeEnter(relay, R1, ANA, { UseVoucher: true })).sid);
  fail[START] = 'lost'; await bridgeEnter(relay, R2, ANA); delete fail[START];
  fx.rooms[R2].ticket.currency_amount = 100;
  const { sid } = await bridgeEnter(relay, R2, ANA, { EntryFee: 100, UseVoucher: true });
  assert.equal(fx.sessions.get(sid)?.eventId, R2);
  assert.equal(fx.charges.length, 2, 'uno por sala');
}));

test('reserva incierta sin cobro y catálogo cambiado por un despliegue: ni join ni start llevan a pagar', withDir(async (dir) => {
  const clock = { t: T0 };
  const b = boot(dir, { clock }); const { fx, fail } = b;
  await enter(b.relay, R1, BOB); await begin(b.relay, R1, BOB);
  const quote = (await joinLeg(b.relay, R1, ANA)).body.lobby_quote.id;
  fail[START] = 'net'; await startLeg(b.relay, R1, ANA, quote); delete fail[START];
  const { relay } = boot(dir, { clock, fx, cat: { ...catalog, hash: 'f'.repeat(String(catalog.hash).length) } });
  for (const r of [await joinLeg(relay, R1, ANA), await startLeg(relay, R1, ANA, quote)]) { assert.equal(r.status, 409); assert.equal(r.body.error, 'room_catalog_changed'); }
  assert.equal(fx.charges.length, 1, 'solo Bob');
}));

test('B2: con entrada válida, start devuelve esa y no llega a Funtico; jugada la sala, 409 (lobby o no)', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx } = boot(dir, { clock });
  const quote = (await joinLeg(relay, R1, ANA)).body.lobby_quote.id;
  const sid = (await startLeg(relay, R1, ANA, quote)).body.id;
  for (const [id, lobby] of [[quote, true], [sid, false], [sid, true]]) {
    const r = await startLeg(relay, R1, ANA, id, lobby);
    assert.equal(r.status, 200); assert.equal(r.body.id, sid);
  }
  assert.equal(fx.starts.length, 1);
  const seed = (await begin(relay, R1, ANA)).body.seed;
  const taps = honestTaps(generateRun(seed, catalog));
  clock.t += taps.at(-1).t + 800;
  const finish = async (status) => {
    assert.equal((await end(relay, R1, ANA, sid, { ev: events(taps) })).status, status);
    for (const [id, lobby] of [[quote, true], [sid, false]]) {
      const r = await startLeg(relay, R1, ANA, id, lobby);
      assert.equal(r.status, 409); assert.equal(r.body.error, 'room_already_played');
    }
  };
  fx.fail[END] = 503; await finish(502); // validada, sin enviar
  delete fx.fail[END]; await finish(200); // enviada
  assert.equal(fx.starts.length, 1);
}));

test('B2: el proceso muere con el cerrojo echado: se recupera solo, con la misma reserva', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx } = boot(dir, { clock });
  const quote = (await joinLeg(relay, R1, ANA)).body.lobby_quote.id;
  fx.ctl.hold[START] = new Promise(() => {});
  startLeg(relay, R1, ANA, quote); // nunca vuelve
  await tick(); fx.ctl.hold = {};
  const next = boot(dir, { clock, fx }).relay;
  assert.equal((await joinLeg(next, R1, ANA)).body.error, 'room_join_in_progress');
  // F12.13c-6: siete llamadas de 10 s caben con el cerrojo echado: a los 75 s su dueño puede seguir vivo
  clock.t += 75_000;
  assert.equal((await joinLeg(next, R1, ANA)).body.error, 'room_join_in_progress');
  clock.t += 16_000;
  assert.equal((await joinLeg(next, R1, ANA)).body.lobby_quote.id, quote);
  clock.t += DOUBT_MS - 91_000; // F12.15: aquel start pudo cobrar; se repite a los 2 min de enviarlo
  assert.equal((await startLeg(next, R1, ANA, quote)).status, 200);
  assert.equal(fx.sessions.size, 1);
}));

test('B3: la entrada cambia entre lo que vio el jugador y el cobro: 409 fee_changed sin cobrar', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx } = boot(dir, { clock });
  const ticket = fx.rooms[R1].ticket;
  for (const now of [{ ...ticket, currency_amount: 400 }, { ...ticket, currency_amount: 100 }, { ...ticket, currency_amount: null }, { ...ticket, type: 0 }]) {
    fx.rooms[R1].ticket = now;
    const r = await joinLeg(relay, R1, ANA);
    assert.equal(r.status, 409, JSON.stringify(now)); assert.equal(r.body.error, 'fee_changed');
  }
  assert.equal(count(fx, JOIN), 0);
  fx.rooms[R1].ticket = { type: null, currency_amount: null, item_id: null, item: null };
  assert.equal((await joinLeg(relay, R1, ANA, { EntryFee: 0, Currency: 0 })).status, 200, 'gratis confirmada como gratis');
}));

test('429 y 408 de Funtico son pasajeros: al enviar, 502 reintentable; al entrar, no se pierde la reserva', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail, fx, ends } = boot(dir, { clock });
  const quote = (await joinLeg(relay, R1, ANA)).body.lobby_quote.id;
  fail[START] = 429;
  assert.equal((await startLeg(relay, R1, ANA, quote)).status, 502);
  delete fail[START];
  assert.equal((await joinLeg(relay, R1, ANA)).body.lobby_quote.id, quote);
  clock.t += DOUBT_MS;
  const p = await ready(relay, clock, R1, ANA);
  for (const c of [429, 408]) {
    fail[END] = c;
    const r = await end(relay, R1, ANA, p.sid, { ev: p.ev });
    assert.equal(r.status, 502); assert.equal(r.body.error, 'funtico_unavailable');
  }
  delete fail[END];
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: p.ev })).status, 200);
  assert.equal(ends.length, 1); assert.equal(fx.sessions.size, 1);
}));

test('historial con retraso: tras el 4xx del reintento se relee antes de dar funtico_rejected', withDir(async (dir) => {
  const clock = { t: T0 };
  const fx = fakeFuntico(clock); const orig = fx.fetch; let lag = 1;
  fx.fetch = async (u, i) => (String(u).includes('get-history') && lag-- > 0 ? new Response('{"game_session":{"scored_at":null,"score":null}}') : orig(u, i));
  const { relay, fail, ends } = boot(dir, { clock, fx });
  const p = await ready(relay, clock, R1, ANA);
  fail[END] = 'lost'; await end(relay, R1, ANA, p.sid, { ev: p.ev }); delete fail[END];
  assert.deepEqual((await end(relay, R1, ANA, p.sid, { ev: p.ev })).body, { ok: true, score: p.score, alreadySent: true });
  assert.equal(ends.length, 1);
}));

test('vale pedido sin tener uno que valga: 409 sin cobrar', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  const v = { item_id: 1, tier: 0, count: 1, play_count: 5, plays_required_to_activate: 5 };
  for (const list of [[], [{ ...v, count: 0 }], [{ ...v, play_count: 4 }], [{ ...v, tier: 1 }]]) {
    fx.ctl.vouchers = list;
    const r = await joinLeg(relay, R1, ANA, { UseVoucher: true });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'voucher_unavailable');
  }
  fail['GET /User/vouchers'] = 500;
  assert.equal((await joinLeg(relay, R1, ANA, { UseVoucher: true })).status, 502);
  delete fail['GET /User/vouchers'];
  assert.equal(count(fx, JOIN), 0);
  fx.ctl.vouchers = [v];
  assert.equal((await joinLeg(relay, R1, ANA, { UseVoucher: true })).status, 200);
}));

test('entrada ya pagada: ni el catálogo, ni el precio, ni get-room caído impiden recuperarla', withDir(async (dir) => {
  const clock = { t: T0 };
  const b = boot(dir, { clock });
  const { fx, fail } = b;
  await enter(b.relay, R1, BOB); await begin(b.relay, R1, BOB); // la sala ya tiene catálogo
  // Ana pagó, pero aquí no hay ni reserva: solo Funtico sabe que está dentro
  fx.sessions.set(randomUUID(), { userId: USERS[ANA], eventId: R1, scoredAt: null, score: null });
  const { relay } = boot(dir, { clock, fx, cat: { ...catalog, hash: 'f'.repeat(String(catalog.hash).length) } });
  fx.rooms[R1].ticket.currency_amount = 400;
  fail['GET /Rooms/get-room'] = 'net';
  assert.equal((await joinLeg(relay, R1, ANA)).status, 409, 'sin constancia del pago no se reenvía');
  fx.ctl.prePaid = [{ id: R1, attempts_left: 0 }];
  assert.equal((await joinLeg(relay, R1, ANA)).status, 409);
  fx.ctl.prePaid = [{ id: R1, attempts_left: 1 }];
  const sid = await enter(relay, R1, ANA);
  assert.ok(fx.sessions.has(sid)); assert.equal(fx.sessions.size, 2);
  // apuntada aquí, ya no hace falta ni preguntar a Funtico
  fx.ctl.prePaid = []; fx.ctl.down = true;
  assert.equal(await enter(relay, R1, ANA), sid);
}));

test('un envío que murió a medias se recupera pasado el minuto y medio, y sin dejar restos', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  fx.ctl.hold[END] = new Promise(() => {});
  end(relay, R1, ANA, p.sid, { ev: p.ev });
  await tick(); fx.ctl.hold = {};
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: p.ev })).body.error, 'room_submit_in_progress');
  clock.t += 91_000;
  const two = await Promise.all([end(relay, R1, ANA, p.sid, { ev: [] }), end(relay, R1, ANA, p.sid, { ev: [] })]);
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]);
  assert.equal(ends.length, 1);
  assert.deepEqual(filesUnder(dir).filter((f) => /sending|paying|\.tmp|\.old/.test(f)), []);
}));

test('envío muy posterior al último toque: vale, pero queda marcado en el veredicto', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  const result = (user) => JSON.parse(readFileSync(join(dir, 'funtico', 'triage', 'rooms', R1, String(user), 'result.json'), 'utf8'));
  const a = await ready(relay, clock, R1, ANA);
  assert.equal((await end(relay, R1, ANA, a.sid, { ev: a.ev })).status, 200);
  assert.equal(result(101).sendGapMs, 800); assert.ok(!result(101).flags.includes('late_send'));
  const b = await ready(relay, clock, R1, BOB);
  clock.t = b.ticket.startedAt + 355_000;
  assert.equal((await end(relay, R1, BOB, b.sid, { ev: b.ev })).status, 200);
  assert.equal(result(202).sendGapMs, 355_000 - b.taps.at(-1).t); assert.ok(result(202).flags.includes('late_send'));
}));

test('F12.13b-1: pagada según pre-paid y sin sesión: ni join ni start llevan a cobrar otra vez', withDir(async (dir) => {
  const { relay, fx, fail } = boot(dir, { clock: { t: T0 } });
  // con «no pagarás» (0) y con el precio de la sala
  fx.ctl.prePaid = [{ id: R1, attempts_left: 1 }];
  for (const over of [{ EntryFee: 0, Currency: 0 }, {}]) assert.deepEqual(await bridgeEnter(relay, R1, ANA, over), { status: 409, error: 'room_paid_no_session' }, JSON.stringify(over));
  assert.deepEqual(fx.starts, []);
  // si luego resulta que no lo estaba, la reserva de antes no estorba
  fx.ctl.prePaid = [];
  assert.ok((await bridgeEnter(relay, R1, ANA)).sid);
  // start cortado y Funtico dice que está pagada, sin dar la sesión
  fail[START] = 'net'; await bridgeEnter(relay, R2, ANA); delete fail[START];
  fx.ctl.prePaid = [{ id: R2, attempts_left: 1 }];
  assert.deepEqual(await bridgeEnter(relay, R2, ANA), { status: 409, error: 'room_paid_no_session' });
  assert.equal(fx.charges.length, 1);
}));

test('F12.13b-2: catálogo cambiado entre la reserva y el PRIMER start: tampoco se cobra', withDir(async (dir) => {
  const clock = { t: T0 };
  const b = boot(dir, { clock }); const { fx } = b;
  await enter(b.relay, R1, BOB); await begin(b.relay, R1, BOB);
  const quote = (await joinLeg(b.relay, R1, ANA)).body.lobby_quote.id;
  const { relay } = boot(dir, { clock, fx, cat: { ...catalog, hash: 'f'.repeat(String(catalog.hash).length) } });
  const s = await startLeg(relay, R1, ANA, quote);
  assert.equal(s.status, 409); assert.equal(s.body.error, 'room_catalog_changed');
  assert.equal(fx.charges.length, 1, 'solo Bob');
}));

test('F12.13b-4: start cortado y al repetirlo un 4xx: room_quote_rejected y ningún cobro con otra reserva', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  fail[START] = 'net'; assert.equal((await bridgeEnter(relay, R1, ANA)).status, 502);
  clock.t += DOUBT_MS;
  fail[START] = 409; assert.deepEqual(await bridgeEnter(relay, R1, ANA), { status: 409, error: 'room_quote_rejected' });
  delete fail[START];
  assert.deepEqual(fx.starts, []);
  clock.t += DOUBT_MS;
  assert.ok((await bridgeEnter(relay, R1, ANA)).sid, 'con otra confirmación, entra');
  assert.equal(fx.charges.length, 1);
}));

test('F12.13b-4: reserva retirada cuyo cobro aparece tarde: se recupera aunque haya cambiado el precio', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  const quote = (await joinLeg(relay, R1, ANA)).body.lobby_quote.id;
  fail[START] = 'net'; await startLeg(relay, R1, ANA, quote);
  clock.t += DOUBT_MS;
  fail[START] = 409; assert.equal((await startLeg(relay, R1, ANA, quote)).body.error, 'room_quote_rejected');
  delete fail[START];
  const sid = randomUUID();
  fx.sessions.set(sid, { userId: 101, eventId: R1, scoredAt: null, score: null });
  fx.rooms[R1].ticket.currency_amount = 400;
  assert.deepEqual(await bridgeEnter(relay, R1, ANA), { sid });
  assert.deepEqual(fx.charges, []);
}));

test('F12.13b-6: si pre-paid falla no se dice «no está pagada»: error reintentable y ningún start', withDir(async (dir) => {
  const { relay, fx, fail } = boot(dir, { clock: { t: T0 } });
  for (const f of ['net', 500, 404]) {
    fail['GET /Rooms/pre-paid'] = f;
    for (const over of [{ EntryFee: 0, Currency: 0 }, {}]) assert.equal((await bridgeEnter(relay, R1, ANA, over)).status, 502, `${f} ${JSON.stringify(over)}`);
  }
  assert.deepEqual(fx.starts, []);
  delete fail['GET /Rooms/pre-paid'];
  assert.ok((await bridgeEnter(relay, R1, ANA)).sid);
  // en una gratis no hay nada que cobrar: pre-paid no la para
  fx.rooms[R2].ticket = { type: 0, currency_amount: 0 };
  fail['GET /Rooms/pre-paid'] = 500;
  assert.ok((await bridgeEnter(relay, R2, ANA, { EntryFee: 0, Currency: 0 })).sid);
}));

test('F12.15: una reserva enviada que Funtico rechaza al repetirla deja constancia (`doubt`) y no deja pagar otra encima hasta pasado un rato', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail } = boot(dir, { clock });
  const get = async () => { const { reserved, doubt } = (await state(relay, R1, ANA)).body; return { reserved, doubt }; };
  const was = { entryFee: 250, currency: 1 };
  assert.deepEqual(await get(), { reserved: null, doubt: null });
  fail[START] = 'net'; await bridgeEnter(relay, R1, ANA);
  assert.deepEqual(await get(), { reserved: was, doubt: was });
  clock.t += DOUBT_MS;
  fail[START] = 409; await bridgeEnter(relay, R1, ANA);
  assert.deepEqual(await get(), { reserved: null, doubt: was }, 'retirada: pudo gastarse la primera vez');
  delete fail[START];
  assert.deepEqual(await bridgeEnter(relay, R1, ANA), { status: 409, error: 'room_entry_unsettled' });
  assert.deepEqual(await get(), { reserved: null, doubt: was }, 'pedir otra no lo borra');
  clock.t += DOUBT_MS;
  assert.deepEqual(await get(), { reserved: null, doubt: was }, 'el tiempo deja pagar, pero no aclara si se cobró');
  assert.ok((await bridgeEnter(relay, R1, ANA)).sid);
  assert.deepEqual(await get(), { reserved: null, doubt: null });
  // un «no» a la primera sí es seguro
  fail[START] = 409; await bridgeEnter(relay, R2, ANA);
  assert.equal((await state(relay, R2, ANA)).body.doubt, null);
}));

test('F12.15: cobro que Funtico tarda en enseñar y reserva rechazada al repetirla: un solo cobro y se recupera la plaza', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  fail[START] = 'lost'; await bridgeEnter(relay, R1, ANA); delete fail[START];
  const [[sid, session]] = [...fx.sessions]; fx.sessions.delete(sid); // cobrado, pero join-room y pre-paid aún no lo dicen
  fx.ctl.spent = '4xx';
  clock.t += DOUBT_MS;
  assert.equal((await bridgeEnter(relay, R1, ANA)).error, 'room_quote_rejected');
  for (let i = 0; i < 3; i++) { clock.t += 20000; await bridgeEnter(relay, R1, ANA); }
  assert.equal(fx.charges.length, 1);
  fx.sessions.set(sid, session);
  assert.deepEqual(await bridgeEnter(relay, R1, ANA), { sid });
  assert.equal(fx.charges.length, 1);
}));

test('F12.13c-1: reserva incierta y precio nuevo: la sala dice por cuánto está reservada y confirmándolo se sale, con un solo cobro', withDir(async (dir) => {
  for (const [room, gone] of [[R1, false], [R2, true]]) {
    const clock = { t: T0 };
    const { relay, fx, fail } = boot(dir, { clock });
    const reserved = async () => (await state(relay, room, ANA)).body.reserved;
    assert.equal(await reserved(), null);
    fail[START] = 'net'; await bridgeEnter(relay, room, ANA); delete fail[START];
    fx.rooms[room].ticket.currency_amount = 400;
    assert.deepEqual(await bridgeEnter(relay, room, ANA, { EntryFee: 400 }), { status: 409, error: 'fee_changed' });
    assert.deepEqual(await reserved(), { entryFee: 250, currency: 1 });
    clock.t += DOUBT_MS;
    if (gone) { // Funtico ya no quiere aquella reserva: se retira y vale el precio nuevo
      fail[START] = 409; assert.equal((await bridgeEnter(relay, room, ANA)).error, 'fee_changed'); delete fail[START];
      assert.equal(await reserved(), null);
      clock.t += DOUBT_MS; // y ya se puede creer que aquella no se cobró
    }
    assert.ok((await bridgeEnter(relay, room, ANA, { EntryFee: gone ? 400 : 250 })).sid);
    assert.equal(await reserved(), null);
    assert.equal(fx.charges.length, 1);
  }
}));

test('F12.13c-5: una sala gratis que sale en pre-paid no se queda en room_paid_no_session', withDir(async (dir) => {
  const { relay, fx, fail } = boot(dir, { clock: { t: T0 } });
  const free = { EntryFee: 0, Currency: 0 };
  fx.rooms[R1].ticket = { type: 0, currency_amount: 0 };
  fx.ctl.prePaid = [{ id: R1, attempts_left: 1 }, { id: R2, attempts_left: 1 }];
  const ask = { EntryFee: Number.MIN_VALUE, Currency: 0 };
  assert.deepEqual(await bridgeEnter(relay, R1, ANA, ask), { status: 409, error: 'fee_changed' });
  assert.deepEqual(fx.starts, []);
  assert.ok((await bridgeEnter(relay, R1, ANA, free)).sid);
  // la de pago sigue igual, también si no se puede saber si es gratis
  assert.equal((await bridgeEnter(relay, R2, ANA, ask)).error, 'room_paid_no_session');
  await joinLeg(relay, R2, BOB); fail['GET /Rooms/get-room'] = 'net';
  assert.notEqual((await bridgeEnter(relay, R2, ANA, free)).error, 'fee_changed');
  assert.equal(fx.charges.length, 1, 'solo la gratis');
}));

test('F12.15-6: cobro que Funtico tarda en enseñar y REINTENTAR enseguida: ni un start más hasta pasados 2 min desde el envío', withDir(async (dir) => {
  for (const [room, spent] of [[R1, 'charge'], [R2, '4xx']]) {
    const clock = { t: T0 };
    const { relay, fx, fail } = boot(dir, { clock });
    fx.ctl.spent = spent;
    fail[START] = 'lost'; assert.equal((await bridgeEnter(relay, room, ANA)).status, 502); delete fail[START];
    const [[sid, session]] = [...fx.sessions]; fx.sessions.delete(sid); // cobrado, pero ni join-room ni pre-paid lo dicen aún
    const sent = count(fx, START);
    const was = { entryFee: 250, currency: 1 };
    for (const ms of [5000, 50000, DOUBT_MS - 55001]) { // insistir no alarga la espera: cuenta desde el envío
      clock.t += ms;
      assert.deepEqual(await bridgeEnter(relay, room, ANA), { status: 409, error: 'room_entry_unsettled' }, `${spent} ${ms}`);
      const { reserved, doubt } = (await state(relay, room, ANA)).body;
      assert.deepEqual({ reserved, doubt }, { reserved: was, doubt: was });
    }
    assert.equal(count(fx, START), sent, `${spent}: no se ha repetido`);
    assert.equal(fx.charges.length, 1, spent);
    fx.sessions.set(sid, session);
    assert.deepEqual(await bridgeEnter(relay, room, ANA), { sid }, 'en cuanto consta, la plaza');
    assert.equal(fx.charges.length, 1, spent);
  }
}));

test('F12.15-6: si no se cobró, pasados 2 min justos se envía la misma reserva; una gratis no espera', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  fail[START] = 'net'; await bridgeEnter(relay, R1, ANA); delete fail[START];
  clock.t += DOUBT_MS - 1;
  assert.equal((await bridgeEnter(relay, R1, ANA)).error, 'room_entry_unsettled');
  clock.t += 1;
  assert.ok((await bridgeEnter(relay, R1, ANA)).sid);
  assert.equal(fx.charges.length, 1);
  fx.rooms[R2].ticket = { type: 0, currency_amount: 0 };
  const free = { EntryFee: 0, Currency: 0 };
  fail[START] = 'net'; await bridgeEnter(relay, R2, ANA, free); delete fail[START];
  assert.ok((await bridgeEnter(relay, R2, ANA, free)).sid);
}));

test('F12.15-7: el tiempo no aclara si se cobró: la entrada retirada sigue constando horas después y tras pedir otra reserva', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail } = boot(dir, { clock });
  const was = { entryFee: 250, currency: 1 };
  const get = async () => (await state(relay, R1, ANA)).body.doubt;
  fail[START] = 'net'; await bridgeEnter(relay, R1, ANA);
  clock.t += DOUBT_MS; fail[START] = 409; assert.equal((await bridgeEnter(relay, R1, ANA)).error, 'room_quote_rejected');
  delete fail[START];
  clock.t += 3600 * 1000;
  assert.deepEqual(await get(), was);
  await joinLeg(relay, R1, ANA);
  assert.deepEqual(await get(), was, 'otra reserva no la borra');
  assert.ok((await bridgeEnter(relay, R1, ANA)).sid, 'pero ya deja pagar');
  assert.equal(await get(), null, 'con la plaza, se acabó la duda');
}));

test('F12.6b9-2: `waitMs` es lo que falta de verdad para poder pagar: baja con el reloj, no lo alarga insistir y se reabre al reenviar', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  const left = async (room = R1) => (await state(relay, room, ANA)).body.waitMs;
  assert.equal(await left(), 0, 'sin entrada anterior');
  fail[START] = 'net'; await bridgeEnter(relay, R1, ANA); delete fail[START];
  assert.equal(await left(), DOUBT_MS);
  clock.t += 25000;
  assert.equal((await bridgeEnter(relay, R1, ANA)).error, 'room_entry_unsettled');
  assert.equal(await left(), DOUBT_MS - 25000);
  clock.t += DOUBT_MS - 25001;
  assert.equal(await left(), 1);
  assert.equal((await bridgeEnter(relay, R1, ANA)).error, 'room_entry_unsettled');
  clock.t += 1;
  assert.equal(await left(), 0);
  // un 401 al reenviar es del token: ese envío no pudo cobrar y no abre otra espera (F12.6b15-7)
  fail[START] = 401; await bridgeEnter(relay, R1, ANA); delete fail[START];
  assert.equal(await left(), 0, '401');
  // el reenvío que cae (429, 5xx) también pudo cobrarse: otra espera entera, y se dice
  for (const f of [429, 503]) {
    fail[START] = f; await bridgeEnter(relay, R1, ANA); delete fail[START];
    assert.equal(await left(), DOUBT_MS, String(f));
    clock.t += DOUBT_MS;
    assert.equal(await left(), 0, String(f));
  }
  assert.ok((await bridgeEnter(relay, R1, ANA)).sid);
  assert.equal(await left(), 0, 'con la plaza, nada que esperar');
  assert.equal(fx.charges.length, 1);
  // una gratis no espera
  fx.rooms[R2].ticket = { type: 0, currency_amount: 0 };
  fail[START] = 'net'; await bridgeEnter(relay, R2, ANA, { EntryFee: 0, Currency: 0 });
  assert.equal(await left(R2), 0);
}));

test('F12.6b9-6: reserva retirada en otro navegador: el estado dice que pudo cobrarse aunque `reserved` sea null', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail } = boot(dir, { clock });
  fail[START] = 'net'; await bridgeEnter(relay, R1, ANA);
  clock.t += DOUBT_MS; fail[START] = 409; await bridgeEnter(relay, R1, ANA);
  const { reserved, doubt, waitMs } = (await state(relay, R1, ANA2)).body;
  assert.deepEqual({ reserved, doubt, waitMs }, { reserved: null, doubt: { entryFee: 250, currency: 1 }, waitMs: DOUBT_MS });
}));

test('F12.6b9-8: la sala pasa a gratis con una de pago en duda: `waitMs` no enseña una espera que el servidor no pide', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  const seen = async () => { const { reserved, doubt, waitMs } = (await state(relay, R1, ANA)).body; return { reserved, doubt, waitMs }; };
  const doubt = { entryFee: 250, currency: 1 };
  fail[START] = 'net'; await bridgeEnter(relay, R1, ANA);
  clock.t += DOUBT_MS; fail[START] = 409; await bridgeEnter(relay, R1, ANA);
  assert.deepEqual(await seen(), { reserved: null, doubt, waitMs: DOUBT_MS }, 'de pago: espera');
  assert.equal((await bridgeEnter(relay, R1, ANA)).error, 'room_entry_unsettled');
  fx.rooms[R1].ticket = { type: 0, currency_amount: 0 };
  const free = { EntryFee: 0, Currency: 0 };
  fail[START] = 'net'; await bridgeEnter(relay, R1, ANA, free); delete fail[START];
  assert.deepEqual(await seen(), { reserved: { entryFee: 0, currency: 0 }, doubt, waitMs: 0 }, 'gratis: la duda sigue constando, sin espera');
  assert.ok((await bridgeEnter(relay, R1, ANA, free)).sid, 'y el servidor deja entrar');
}));

test('F12.6b11-2: con la última reserva gratis rechazada y una de pago en duda, `waitMs` es lo que falta por la duda', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  const seen = async () => { const { reserved, doubt, waitMs } = (await state(relay, R1, ANA)).body; return { reserved, doubt, waitMs }; };
  const doubt = { entryFee: 250, currency: 1 };
  fail[START] = 'net'; await bridgeEnter(relay, R1, ANA);
  clock.t += DOUBT_MS; fail[START] = 409; await bridgeEnter(relay, R1, ANA);
  fx.rooms[R1].ticket = { type: 0, currency_amount: 0 };
  await bridgeEnter(relay, R1, ANA, { EntryFee: 0, Currency: 0 }); delete fail[START];
  fx.rooms[R1].ticket = { type: 1, currency_amount: 250 };
  clock.t += 30000;
  assert.deepEqual(await seen(), { reserved: null, doubt, waitMs: DOUBT_MS - 30000 });
  assert.equal((await bridgeEnter(relay, R1, ANA)).error, 'room_entry_unsettled', 'y es lo que el servidor hace esperar');
  clock.t += DOUBT_MS - 30000;
  assert.equal((await seen()).waitMs, 0);
  assert.ok((await bridgeEnter(relay, R1, ANA)).sid);
}));

test('F12.6b11: estado ilegible o volumen caído → 503, no «sin nada»; un fichero que no existe sí es «sin nada»', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  const none = await state(relay, R1, ANA);
  assert.equal(none.status, 200);
  assert.deepEqual([none.body.joined, none.body.reserved, none.body.doubt], [false, null, null]);
  const rooms = join(dir, 'funtico', 'triage', 'rooms');
  const seat = join(rooms, R1, String(USERS[ANA]));
  mkdirSync(seat, { recursive: true });
  for (const name of ['entry', 'quote', 'attempt']) { // sent y result dañados: F12.6b12-3
    for (const bad of ['', '{"a":', 'null']) {
      writeFileSync(join(seat, `${name}.json`), bad);
      const r = await state(relay, R1, ANA);
      assert.deepEqual([r.status, r.body.error], [503, 'storage_unavailable'], `${name} ${bad}`);
    }
    rmSync(join(seat, `${name}.json`));
  }
  mkdirSync(join(seat, 'quote.json')); // no se puede leer
  assert.equal((await state(relay, R1, ANA)).status, 503);
  rmSync(rooms, { recursive: true });
  assert.equal((await state(relay, R1, ANA)).status, 503, 'volumen sin montar');
}));

test('F12.6b12-1: pagada según Funtico y join-room dice «llena» o «sin saldo»: room_paid_no_session, no ese motivo', withDir(async (dir) => {
  const { relay, fx, fail } = boot(dir, { clock: { t: T0 } });
  fx.ctl.prePaid = [{ id: R1, attempts_left: 1 }];
  const ask = { EntryFee: Number.MIN_VALUE, Currency: 0 }; // preguntar: con ese precio nunca se paga
  for (const status of [400, 402, 404, 409]) {
    fail[JOIN] = status;
    assert.deepEqual(await bridgeEnter(relay, R1, ANA, ask), { status: 409, error: 'room_paid_no_session' }, String(status));
  }
  // el token caducado y la caída siguen diciendo lo que son
  fail[JOIN] = 401; assert.equal((await joinLeg(relay, R1, ANA, ask)).status, 401);
  fail[JOIN] = 503; assert.deepEqual(await bridgeEnter(relay, R1, ANA, ask), { status: 502, error: 'funtico_unavailable' });
  // una gratis no tiene entrada pagada que esperar, y sin nada pagado el motivo de Funtico pasa tal cual
  fail[JOIN] = 400; fx.rooms[R1].ticket = { type: 0, currency_amount: 0 };
  assert.equal((await bridgeEnter(relay, R1, ANA)).error, 'fee_changed');
  assert.equal((await joinLeg(relay, R2, ANA)).status, 400);
  assert.deepEqual(fx.starts, []);
}));

const seatDir = (dir, room, auth) => join(dir, 'funtico', 'triage', 'rooms', room, String(USERS[auth]));

test('F12.6b12-2: reserva ilegible → 503 en join y start, sin salir a Funtico ni pisarla; si no existe, se entra', withDir(async (dir) => {
  const { relay, fx, fail } = boot(dir, { clock: { t: T0 } });
  const j = await joinLeg(relay, R1, ANA);
  const quote = join(seatDir(dir, R1, ANA), 'quote.json');
  fail[START] = 'lost'; await startLeg(relay, R1, ANA, j.body.lobby_quote.id); delete fail[START]; // cobrada
  const seen = fx.seen.length;
  for (const bad of ['', '{"quoteId":', 'null']) {
    writeFileSync(quote, bad);
    for (const r of [await joinLeg(relay, R1, ANA), await startLeg(relay, R1, ANA, j.body.lobby_quote.id)]) assert.deepEqual([r.status, r.body.error], [503, 'storage_unavailable'], bad);
    assert.equal(readFileSync(quote, 'utf8'), bad);
  }
  assert.equal(fx.seen.length, seen);
  rmSync(quote); mkdirSync(quote); // no se puede leer
  assert.equal((await joinLeg(relay, R1, ANA)).status, 503);
  rmSync(quote, { recursive: true });
  assert.ok((await bridgeEnter(relay, R1, ANA)).sid);
  assert.equal(fx.charges.length, 1);
}));

test('F12.6b12-3: sent.json dañado: entregada igual, sin volver a enviar ni a jugar', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: p.ev })).status, 200);
  writeFileSync(join(seatDir(dir, R1, ANA), 'sent.json'), '');
  const s = await state(relay, R1, ANA);
  assert.deepEqual([s.status, s.body.submitted, s.body.score], [200, true, p.score]);
  assert.deepEqual((await end(relay, R1, ANA, p.sid, { ev: [] })).body, { ok: true, score: p.score, alreadySent: true });
  assert.equal((await begin(relay, R1, ANA)).body.error, 'room_already_played');
  // y sin saber ya la puntuación, no se inventa
  writeFileSync(join(seatDir(dir, R1, ANA), 'result.json'), '');
  rmSync(join(dir, 'funtico', 'triage', 'runs', `${p.ticket.runId}.jsonl`));
  const t = await state(relay, R1, ANA);
  assert.deepEqual([t.status, t.body.submitted, t.body.score, t.body.rejected], [200, true, null, null]);
  assert.equal(ends.length, 1);
}));

test('F12.6b12-3: result.json dañado y sin entregar: se rehace con el veredicto del registro, y otros toques no cuentan', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail, ends, logs } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  fail[END] = 'net'; assert.equal((await end(relay, R1, ANA, p.sid, { ev: p.ev })).status, 502); delete fail[END];
  const file = join(seatDir(dir, R1, ANA), 'result.json');
  const good = JSON.parse(readFileSync(file, 'utf8'));
  for (const bad of ['', '{"ok":tr', 'null', '{}']) {
    writeFileSync(file, bad);
    const s = await state(relay, R1, ANA);
    assert.deepEqual([s.status, s.body.validated, s.body.submitted, s.body.score], [200, true, false, p.score], bad);
    const { recovered, ...row } = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(recovered, true); assert.deepEqual(row, good);
  }
  assert.equal(filesUnder(seatDir(dir, R1, ANA)).filter((f) => f.endsWith('.corrupt')).length, 3, 'lo dañado se aparta: quedan los 3 últimos');
  assert.ok(logs.some((m) => m.includes('rehecho') && m.includes(p.ticket.runId)));
  writeFileSync(file, ''); // y sin pasar antes por el estado
  assert.equal((await begin(relay, R1, ANA)).body.error, 'room_already_played');
  writeFileSync(file, '');
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: events([]) })).body.score, p.score);
  assert.deepEqual(ends.map((e) => e.payload.Score), [p.score]);
}));

test('F12.6b12-3: un rechazo del replay dañado se rehace como rechazo, no como otra oportunidad', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  const early = events([{ ...p.taps[0], t: 299_000 }]);
  const first = await end(relay, R1, ANA, p.sid, { ev: early });
  assert.equal(first.status, 422);
  writeFileSync(join(seatDir(dir, R1, ANA), 'result.json'), '');
  const again = await end(relay, R1, ANA, p.sid, { ev: p.ev });
  assert.deepEqual([again.status, again.body.error], [422, first.body.error]);
  assert.equal((await state(relay, R1, ANA)).body.rejected, first.body.error);
  assert.equal(ends.length, 0);
}));

test('F12.6b12-3: result.json dañado y registro ausente, roto o contradictorio: 503 room_result_corrupt en todo, sin tocar nada', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail, ends, logs, fx } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  fail[END] = 'net'; await end(relay, R1, ANA, p.sid, { ev: p.ev }); delete fail[END];
  const file = join(seatDir(dir, R1, ANA), 'result.json');
  const run = join(dir, 'funtico', 'triage', 'runs', `${p.ticket.runId}.jsonl`);
  const text = readFileSync(run, 'utf8');
  const verdict = JSON.parse(text.trim().split('\n').find((l) => l.includes('"verdict"')));
  writeFileSync(file, '');
  const cases = { ausente: null, vacio: '', roto: text.slice(0, -9), dos: `${text}${JSON.stringify({ ...verdict, score: verdict.score + 1 })}\n`, ajeno: text.replaceAll(`"userId":${USERS[ANA]}`, '"userId":9') };
  const seen = fx.seen.length;
  for (const [name, log] of Object.entries(cases)) {
    if (log === null) rmSync(run); else writeFileSync(run, log);
    for (const r of [await state(relay, R1, ANA), await begin(relay, R1, ANA), await joinLeg(relay, R1, ANA), await startLeg(relay, R1, ANA, p.sid, false), await end(relay, R1, ANA, p.sid, { ev: p.ev })]) {
      assert.deepEqual([r.status, r.body.error], [503, 'room_result_corrupt'], name);
    }
    assert.equal(readFileSync(file, 'utf8'), '', name);
    assert.equal(existsSync(run) ? readFileSync(run, 'utf8') : null, log, 'ni se vuelve a pasar el replay');
  }
  assert.equal(logs.filter((m) => m.includes('a mano')).length, 1);
  assert.equal(fx.seen.length, seen); assert.equal(ends.length, 0);
  writeFileSync(run, text); // devuelto el registro, sale sola
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: p.ev })).body.score, p.score);
}));

const PRE = 'GET /Rooms/pre-paid';
const BADS = ['', '{"a":', 'null', '{}'];

test('F12.6b13-1: entrada o intento ilegibles → 503 en todo, sin salir a Funtico ni un segundo cobro aunque Funtico tarde en enseñar el primero', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  fx.sessions.clear(); // Funtico aún no enseña el cobro: a la pregunta daría otra reserva
  const seen = fx.seen.length;
  for (const name of ['entry', 'attempt']) {
    const file = join(seatDir(dir, R1, ANA), `${name}.json`);
    const good = readFileSync(file, 'utf8');
    for (const bad of BADS) {
      writeFileSync(file, bad);
      const all = [await state(relay, R1, ANA), await begin(relay, R1, ANA), await end(relay, R1, ANA, p.sid, { ev: p.ev })];
      all.push(await joinLeg(relay, R1, ANA), await startLeg(relay, R1, ANA, randomUUID()));
      for (const r of all) assert.deepEqual([r.status, r.body.error], [503, 'storage_unavailable'], `${name} «${bad}»`);
      assert.equal(readFileSync(file, 'utf8'), bad);
    }
    writeFileSync(file, good);
  }
  assert.equal(fx.seen.length, seen); assert.equal(fx.charges.length, 1); assert.equal(ends.length, 0);
  assert.equal((await state(relay, R1, ANA)).body.sessionId, p.sid);
}));

test('F12.6b13-2: precio bien confirmado y join-room dice «llena»: se mira pre-paid antes de dar ese motivo', withDir(async (dir) => {
  const { relay, fx, fail } = boot(dir, { clock: { t: T0 } });
  for (const status of [400, 402, 404, 409]) {
    fail[JOIN] = status;
    fx.ctl.prePaid = [{ id: R1, attempts_left: 1 }];
    let r = await joinLeg(relay, R1, ANA);
    assert.deepEqual([r.status, r.body.error], [409, 'room_paid_no_session'], String(status));
    fail[PRE] = 503; r = await joinLeg(relay, R1, ANA); delete fail[PRE];
    assert.deepEqual([r.status, r.body.error], [502, 'funtico_unavailable'], 'sin saberlo no se dice que no');
    fx.ctl.prePaid = [];
    assert.equal((await joinLeg(relay, R1, ANA)).status, status, 'no pagada: el motivo de Funtico');
  }
  fail[JOIN] = 401; const asked = count(fx, PRE);
  assert.equal((await joinLeg(relay, R1, ANA)).status, 401);
  fail[JOIN] = 400; fx.rooms[R2].ticket = { type: 0, currency_amount: 0 };
  assert.equal((await joinLeg(relay, R2, ANA, { EntryFee: 0, Currency: 0 })).status, 400);
  assert.equal(count(fx, PRE), asked, 'ni con el token caducado ni en una gratis hay nada que preguntar');
  assert.deepEqual(fx.starts, []);
}));

test('F12.6b13-4: entregada y con sent y result dañados a la vez: end no reenvía y dice que no sabe la puntuación', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: p.ev })).status, 200);
  for (const n of ['sent', 'result']) writeFileSync(join(seatDir(dir, R1, ANA), `${n}.json`), '{"o');
  assert.equal((await end(relay, R1, ANA, p.sid, { score: 999, ev: p.ev })).body.score, p.score, 'con registro se rehace');
  writeFileSync(join(seatDir(dir, R1, ANA), 'result.json'), '{"o');
  rmSync(join(dir, 'funtico', 'triage', 'runs', `${p.ticket.runId}.jsonl`));
  const r = await end(relay, R1, ANA, p.sid, { score: 999, ev: p.ev });
  assert.deepEqual([r.status, r.body], [200, { ok: true, score: null, alreadySent: true }]);
  assert.equal(ends.length, 1);
}));

test('F12.6b13-5: result.json que no se deja leer pero con veredicto en el registro: vale ese, sin tocar el fichero', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail, ends } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  fail[END] = 'net'; await end(relay, R1, ANA, p.sid, { ev: p.ev }); delete fail[END];
  const file = join(seatDir(dir, R1, ANA), 'result.json');
  rmSync(file); mkdirSync(file); // EISDIR
  const s = await state(relay, R1, ANA);
  assert.deepEqual([s.status, s.body.validated, s.body.score], [200, true, p.score]);
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: events([]) })).body.score, p.score);
  assert.equal(ends.length, 1);
  assert.deepEqual(readdirSync(file), []);
}));

test('F12.6b13-6: de los result.json dañados quedan las 3 últimas copias, y el bueno siempre', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  fail[END] = 'net'; await end(relay, R1, ANA, p.sid, { ev: p.ev });
  const d = seatDir(dir, R1, ANA);
  for (let i = 0; i < 7; i++) {
    writeFileSync(join(d, 'result.json'), `roto ${i}`);
    assert.equal((await state(relay, R1, ANA)).body.score, p.score);
    await new Promise((ok) => setTimeout(ok, 15)); // la fecha del fichero va a saltos de unos ms
  }
  const copies = readdirSync(d).filter((f) => f.endsWith('.corrupt'));
  assert.deepEqual(copies.map((f) => readFileSync(join(d, f), 'utf8')).sort(), ['roto 4', 'roto 5', 'roto 6']);
  assert.equal(JSON.parse(readFileSync(join(d, 'result.json'), 'utf8')).score, p.score);
}));

test('F12.6b13-7: el resultado rehecho lleva la fecha del envío, también en un rechazo por un toque; si no se sabe, ninguna', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  assert.equal((await end(relay, R1, ANA, p.sid, { ev: events([{ ...p.taps[0], t: 299_000 }]) })).status, 422);
  const file = join(seatDir(dir, R1, ANA), 'result.json');
  const run = join(dir, 'funtico', 'triage', 'runs', `${p.ticket.runId}.jsonl`);
  const { at } = JSON.parse(readFileSync(file, 'utf8'));
  // el veredicto de un toque malo lleva en `at` su índice
  const lines = readFileSync(run, 'utf8').trim().split('\n').map((l) => { const x = JSON.parse(l); return x.ev === 'verdict' ? { ...x, at: 0 } : x; });
  const redo = async (rows) => {
    writeFileSync(run, rows.map((x) => `${JSON.stringify(x)}\n`).join(''));
    writeFileSync(file, '');
    clock.t += 3_600_000;
    assert.equal((await state(relay, R1, ANA)).status, 200);
    return JSON.parse(readFileSync(file, 'utf8'));
  };
  assert.equal((await redo(lines)).at, at);
  assert.ok(!('at' in await redo(lines.filter((x) => x.ev !== 'submit'))));
}));

test('F12.6b13-8: room.json ilegible: nadie más paga esa sala, pero quien ya pagó recupera su plaza', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  const quote = (await joinLeg(relay, R1, BOB)).body.lobby_quote.id;
  const cai = (await joinLeg(relay, R1, CAI)).body.lobby_quote.id;
  fail[START] = 'lost'; await startLeg(relay, R1, CAI, cai); delete fail[START]; // cobrada sin respuesta
  const sid = await enter(relay, R1, ANA);
  await begin(relay, R1, ANA);
  const file = join(dir, 'funtico', 'triage', 'rooms', R1, 'room.json');
  const good = readFileSync(file, 'utf8');
  for (const bad of BADS) {
    writeFileSync(file, bad);
    for (const r of [await joinLeg(relay, R1, BOB), await startLeg(relay, R1, BOB, quote)]) assert.deepEqual([r.status, r.body.error], [503, 'storage_unavailable'], bad);
    assert.equal(readFileSync(file, 'utf8'), bad);
  }
  assert.equal(fx.charges.length, 2);
  assert.equal((await joinLeg(relay, R1, ANA)).body.game_session_id_or_match_id, sid);
  assert.ok((await joinLeg(relay, R1, CAI)).body.game_session_id_or_match_id);
  writeFileSync(file, good);
  assert.ok(await enter(relay, R1, BOB));
}));

test('F12.6b13-9: joined, starting y startRejected con la reserva ilegible: no la pisan; una sesión sí se apunta', withDir(async (dir) => {
  const { relay, triage, logs } = boot(dir, { clock: { t: T0 } });
  await joinLeg(relay, R1, ANA);
  const who = { userId: USERS[ANA], eventId: R1 };
  const file = join(seatDir(dir, R1, ANA), 'quote.json');
  for (const bad of BADS.slice(0, 3)) {
    writeFileSync(file, bad);
    const fee = { entryFee: 250, currency: 1, useVoucher: false };
    for (const r of [triage.rooms.joined({ ...who, quoteId: 'q2', sessionId: null, fee }), triage.rooms.starting(who)]) assert.deepEqual([r.status, r.error], [503, 'storage_unavailable'], bad);
    const n = logs.length;
    for (const retry of [true, false]) triage.rooms.startRejected({ ...who, retry });
    assert.equal(logs.length, n + 2);
    assert.equal(readFileSync(file, 'utf8'), bad);
  }
  assert.equal(triage.rooms.joined({ ...who, quoteId: null, sessionId: 'sesion-1' }), null);
  assert.ok(!existsSync(file));
  assert.equal((await state(relay, R1, ANA)).body.sessionId, 'sesion-1');
}));

test('F12.6b13-9: dos procesos reparando el mismo result.json: siempre se lee el veredicto y no se acumulan restos', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  fail[END] = 'net'; await end(relay, R1, ANA, p.sid, { ev: p.ev });
  const base = join(dir, 'funtico', 'triage');
  const src = `
    import { readFileSync, writeFileSync } from 'node:fs';
    import { createTriageRooms } from ${JSON.stringify(new URL('../save-server/funtico-triage-rooms.js', import.meta.url).href)};
    const [base, room, user, score] = process.argv.slice(1);
    const log = { warn() {}, error() {} };
    const readRun = (id) => readFileSync(base + '/runs/' + id + '.jsonl', 'utf8').split('\\n').filter(Boolean).map((l) => JSON.parse(l));
    const { local } = createTriageRooms({ dir: base + '/rooms', salt: 'x', now: Date.now, log, readRun });
    process.once('message', async () => {
      const bad = [];
      for (let i = 0; i < 200; i++) {
        writeFileSync(base + '/rooms/' + room + '/' + user + '/result.json', '{"ok":tr');
        const r = await local['GET /room/:id']({ userId: Number(user), params: { id: room } });
        if (r.status !== 200 || r.body.score !== Number(score)) bad.push(r);
      }
      process.send({ bad });
      process.disconnect();
    });
    process.send('listo');`;
  const kids = [1, 2].map(() => spawn(process.execPath, ['--input-type=module', '-e', src, base, R1, String(USERS[ANA]), String(p.score)], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] }));
  const said = (k) => new Promise((ok, ko) => { k.once('message', ok); k.once('error', ko); k.once('exit', (c) => ko(new Error(`proceso cerrado: ${c}`))); });
  try {
    await Promise.all(kids.map(said));
    const done = kids.map(said);
    for (const k of kids) k.send('ya');
    for (const r of await Promise.all(done)) assert.deepEqual(r.bad, []);
  } finally { for (const k of kids) k.kill(); }
  assert.equal((await state(relay, R1, ANA)).body.score, p.score);
  const left = readdirSync(seatDir(dir, R1, ANA));
  assert.ok(left.filter((f) => f.endsWith('.corrupt')).length <= 3, left.join());
  assert.deepEqual(left.filter((f) => f.endsWith('.tmp')), []);
}));

/** Cambia una función de `fs` también para el servidor, mientras dura `fn`. */
async function withFs(name, make, fn) {
  const orig = fs[name];
  fs[name] = make(orig); syncBuiltinESMExports();
  try { return await fn(); } finally { fs[name] = orig; syncBuiltinESMExports(); }
}
const roomsDir = (dir) => join(dir, 'funtico', 'triage', 'rooms');
const otherCatalog = (c) => ({ ...catalog, hash: c.repeat(String(catalog.hash).length) });

test('F12.6b15-1: reserva con campos de menos → 503 en todo, sin salir a Funtico ni perder la duda; sin reserva no se escribe media', withDir(async (dir) => {
  const { relay, fx, fail, triage } = boot(dir, { clock: { t: T0 } });
  const id = (await joinLeg(relay, R1, ANA)).body.lobby_quote.id;
  fail[START] = 'lost'; await startLeg(relay, R1, ANA, id); delete fail[START]; // cobrada sin respuesta
  const file = join(seatDir(dir, R1, ANA), 'quote.json');
  const good = JSON.parse(readFileSync(file, 'utf8'));
  const seen = fx.seen.length;
  const doubt = { entryFee: 250, currency: 1 }; // sin fecha
  for (const over of [null, { quoteId: undefined }, { fee: undefined }, { fee: { currency: 1 } }, { at: 'ayer' }, { sentAt: null }, { uncertain: 1 }, { doubt }, { doubt: null }]) {
    const bad = JSON.stringify(over ? { ...good, ...over } : {});
    writeFileSync(file, bad);
    for (const r of [await state(relay, R1, ANA), await joinLeg(relay, R1, ANA), await startLeg(relay, R1, ANA, id)]) assert.deepEqual([r.status, r.body.error], [503, 'storage_unavailable'], bad);
    const who = { userId: USERS[ANA], eventId: R1 };
    triage.rooms.startRejected({ ...who, retry: false }); triage.rooms.startUnsent({ ...who, sentAt: 1 });
    assert.equal(triage.rooms.starting(who).status, 503);
    assert.equal(readFileSync(file, 'utf8'), bad);
  }
  assert.equal(fx.seen.length, seen);
  rmSync(file);
  assert.equal(triage.rooms.starting({ userId: USERS[ANA], eventId: R1 }).status, 503);
  for (const retry of [true, false]) triage.rooms.startRejected({ userId: USERS[ANA], eventId: R1, retry });
  assert.ok(!existsSync(file));
  writeFileSync(file, JSON.stringify(good));
  assert.ok((await bridgeEnter(relay, R1, ANA)).sid);
  assert.equal(fx.charges.length, 1);
}));

test('F12.6b15-2: otro proceso quita la copia dañada antes de releerla: el resultado se rehace igual', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fail } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  fail[END] = 'net'; await end(relay, R1, ANA, p.sid, { ev: p.ev });
  const file = join(seatDir(dir, R1, ANA), 'result.json');
  writeFileSync(file, '{"ok":tr');
  let gone = 0;
  const r = await withFs('readFileSync', (orig) => (f, ...a) => { if (String(f).endsWith('.corrupt')) { rmSync(f); gone++; } return orig(f, ...a); }, () => state(relay, R1, ANA));
  assert.equal(gone, 1);
  assert.deepEqual([r.status, r.body.score], [200, p.score]);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).score, p.score);
}));

test('F12.6b15-3: la sala ya no está o no se puede jugar aquí, pero consta pagada: no se da un motivo que diga «no cobrado»', withDir(async (dir) => {
  const { relay, fx, fail } = boot(dir, { clock: { t: T0 } });
  const gone = randomUUID();
  for (const [room, status, error] of [[gone, 404, 'room_unavailable'], [BIG, 409, 'room_unsupported']]) {
    let r = await joinLeg(relay, room, ANA);
    assert.deepEqual([r.status, r.body.error], [status, error], 'no pagada: el motivo');
    fx.ctl.prePaid = [{ id: room, attempts_left: 1 }];
    for (const over of [{}, { EntryFee: 0, Currency: 0 }]) {
      r = await joinLeg(relay, room, ANA, over);
      assert.deepEqual([r.status, r.body.error], [409, 'room_paid_no_session']);
    }
    fail[PRE] = 503; r = await joinLeg(relay, room, ANA); delete fail[PRE];
    assert.deepEqual([r.status, r.body.error], [502, 'funtico_unavailable'], 'sin saberlo no se dice que no');
    fx.ctl.prePaid = [];
  }
  assert.equal(count(fx, JOIN), 0); assert.deepEqual(fx.starts, []);
}));

test('F12.6b15-4: join-room dice «llena» y la entrada pagada ya no tiene intentos: ni «pagada y sin plaza» ni el motivo de Funtico', withDir(async (dir) => {
  const { relay, fx, fail } = boot(dir, { clock: { t: T0 } });
  fail[JOIN] = 409;
  fx.ctl.prePaid = [{ id: R1, attempts_left: 0 }];
  let r = await joinLeg(relay, R1, ANA);
  assert.deepEqual([r.status, r.body.error], [409, 'room_entry_used']);
  delete fail[JOIN];
  r = await startLeg(relay, R1, ANA, (await joinLeg(relay, R1, ANA)).body.lobby_quote.id);
  assert.deepEqual([r.status, r.body.error], [409, 'room_paid_no_session'], 'cobrar otra vez, tampoco');
  assert.deepEqual(fx.starts, []);
}));

test('F12.6b15-5: dos contenedores sueltan a la vez la carrera de un catálogo viejo: los dos dan la MISMA nueva', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx } = boot(dir, { clock });
  await enter(relay, R1, ANA);
  const old = (await begin(relay, R1, ANA)).body.runId;
  // directo a la ruta, sin red: es síncrona, así que c hace todo el cambio con b ya parado tras leer la vieja
  const [b, c] = [1, 2].map(() => boot(dir, { clock, fx, cat: otherCatalog('f') }).triage.local['POST /room/:id/start']);
  const go = (fn) => fn({ userId: USERS[ANA], params: { id: R1 } });
  const lock = join(seatDir(dir, R1, ANA), 'sending.json');
  let first = null;
  const r = await withFs('linkSync', (orig) => (from, to) => { if (to === lock && !first) { first = true; first = go(c); } return orig(from, to); }, () => go(b));
  first = await first;
  assert.deepEqual([r.status, first.status], [200, 200]);
  assert.equal(r.body.runId, first.body.runId); assert.notEqual(r.body.runId, old);
  assert.ok(!existsSync(lock));
  // con un envío en curso no se suelta
  const now = boot(dir, { clock, fx, cat: otherCatalog('e') }).relay;
  writeFileSync(lock, JSON.stringify({ at: clock.t, owner: 'x' }));
  assert.equal((await begin(now, R1, ANA)).status, 503);
  assert.equal(JSON.parse(readFileSync(join(seatDir(dir, R1, ANA), 'attempt.json'), 'utf8')).runId, r.body.runId);
}));

test('F12.6b15-5: dos envíos a la vez desde dos contenedores: un solo veredicto y el mismo resultado para los dos', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, triage, fx } = boot(dir, { clock });
  const p = await ready(relay, clock, R1, ANA);
  const other = boot(dir, { clock, fx }).triage;
  const lock = join(seatDir(dir, R1, ANA), 'sending.json');
  const who = { userId: USERS[ANA], eventId: R1, sessionId: p.sid, clientScore: 1 };
  // el segundo hace lo suyo entero cuando el primero ya ha visto que no hay resultado
  let second = null;
  const first = await withFs('linkSync', (orig) => (from, to) => {
    if (to === lock && !second) {
      second = true; second = other.rooms.beginEnd({ ...who, gameEvents: p.ev });
      other.rooms.finishEnd({ ...who, sent: false, lock: second.lock });
    }
    return orig(from, to);
  }, () => triage.rooms.beginEnd({ ...who, gameEvents: events([]) }));
  assert.deepEqual([second.ok, second.score, second.retry], [true, p.score, false]);
  assert.deepEqual([first.ok, first.score, first.retry], [true, p.score, true]);
  assert.equal(other.rooms.beginEnd({ ...who, gameEvents: p.ev }).error, 'room_submit_in_progress');
  triage.rooms.finishEnd({ ...who, sent: true, lock: first.lock });
  const run = readFileSync(join(dir, 'funtico', 'triage', 'runs', `${p.ticket.runId}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(run.filter((x) => x.ev === 'verdict').length, 1);
  assert.ok(!existsSync(lock));
}));

test('F12.6b15-6: los .tmp de un proceso muerto se quitan por edad, sin tocar los recientes; si falla al escribir no queda', withDir(async (dir) => {
  const { relay } = boot(dir, { clock: { t: T0 } });
  await enter(relay, R1, ANA); await begin(relay, R1, ANA);
  const seat = seatDir(dir, R1, ANA);
  const old = [join(seat, 'quote.json.aa.tmp'), join(roomsDir(dir), R1, 'room.json.aa.tmp'), join(roomsDir(dir), R1, 'tokens', 'x.json.aa.tmp')];
  const fresh = join(seat, 'entry.json.bb.tmp');
  for (const f of [...old, fresh]) writeFileSync(f, '{');
  const ago = Date.now() / 1000 - 2 * 3600;
  for (const f of old) utimesSync(f, ago, ago);
  assert.equal((await joinLeg(relay, R1, ANA)).status, 200);
  assert.deepEqual(old.map((f) => existsSync(f)), [false, false, false]);
  assert.ok(existsSync(fresh)); assert.ok(existsSync(join(seat, 'entry.json')));
  rmSync(fresh);
  const full = (orig) => (f, data, o) => { if (String(f).endsWith('.tmp')) { orig(f, '{'); throw Object.assign(new Error('lleno'), { code: 'ENOSPC' }); } return orig(f, data, o); };
  assert.equal((await withFs('writeFileSync', full, () => joinLeg(relay, R1, ANA))).status, 503);
  assert.deepEqual(filesUnder(dir).filter((f) => f.endsWith('.tmp')), []);
}));

test('F12.6b15-6: el aviso del estado dice qué fichero está dañado', withDir(async (dir) => {
  const { relay, logs } = boot(dir, { clock: { t: T0 } });
  await joinLeg(relay, R1, ANA);
  for (const name of ['entry', 'attempt', 'quote']) {
    const file = join(seatDir(dir, R1, ANA), `${name}.json`);
    writeFileSync(file, '{');
    assert.equal((await state(relay, R1, ANA)).status, 503);
    assert.ok(logs.at(-1).endsWith(`/${name}.json`), logs.at(-1));
    rmSync(file);
  }
}));

test('F12.6b15-6: room.json dañado: preguntar sin pagar da un «no» claro si no consta pagada, y así se puede renunciar', withDir(async (dir) => {
  const { relay, fx, fail } = boot(dir, { clock: { t: T0 } });
  await enter(relay, R1, BOB); await begin(relay, R1, BOB);
  writeFileSync(join(roomsDir(dir), R1, 'room.json'), '{');
  const ask = () => joinLeg(relay, R1, ANA, { EntryFee: 0, Currency: 0 });
  const is = (r, status, error) => assert.deepEqual([r.status, r.body.error], [status, error]);
  is(await ask(), 409, 'room_unavailable');
  is(await joinLeg(relay, R1, ANA), 503, 'storage_unavailable');
  fail[PRE] = 503; is(await ask(), 502, 'funtico_unavailable'); delete fail[PRE];
  fx.ctl.prePaid = [{ id: R1, attempts_left: 1 }];
  is(await ask(), 409, 'room_paid_no_session');
  fx.ctl.prePaid = [{ id: R1, attempts_left: 0 }];
  is(await ask(), 409, 'room_entry_used');
  assert.equal(fx.starts.length, 1);
}));

test('F12.6b15-junta: renunciar con room.json dañado tal como lo manda el cliente; ni otro cobro ni «no cobrado» antes de tiempo', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  const ask = (auth = ANA) => joinLeg(relay, R1, auth, { EntryFee: Number.MIN_VALUE, Currency: 0 });
  const is = (r, status, error) => assert.deepEqual([r.status, r.body.error], [status, error]);
  await enter(relay, R1, BOB); await begin(relay, R1, BOB);
  const file = join(roomsDir(dir), R1, 'room.json');
  const good = readFileSync(file, 'utf8');
  writeFileSync(file, '{');
  // sin reserva: el «no» claro, y lo que no se sabe o consta pagado, como con 0
  is(await ask(), 409, 'room_unavailable');
  fail[PRE] = 503; is(await ask(), 502, 'funtico_unavailable'); delete fail[PRE];
  fx.ctl.prePaid = [{ id: R1, attempts_left: 1 }]; is(await ask(), 409, 'room_paid_no_session');
  fx.ctl.prePaid = [{ id: R1, attempts_left: 0 }]; is(await ask(), 409, 'room_entry_used');
  fx.ctl.prePaid = [];
  // con una entrada enviada que se cobró, pero Funtico aún no lo enseña
  writeFileSync(file, good);
  const id = (await joinLeg(relay, R1, ANA)).body.lobby_quote.id;
  fail[START] = 'lost'; await startLeg(relay, R1, ANA, id); delete fail[START];
  const [sid, session] = [...fx.sessions].at(-1); fx.sessions.delete(sid);
  const [charges, starts] = [fx.charges.length, count(fx, START)];
  writeFileSync(file, '{');
  is(await ask(), 409, 'room_entry_unsettled');
  clock.t += DOUBT_MS;
  is(await ask(), 409, 'room_unavailable');
  // la renuncia no olvida nada: pagar sigue cerrado y la reserva, apuntada
  is(await joinLeg(relay, R1, ANA), 503, 'storage_unavailable');
  is(await startLeg(relay, R1, ANA, id), 503, 'storage_unavailable');
  assert.deepEqual((await state(relay, R1, ANA)).body.reserved, { entryFee: 250, currency: 1 });
  // y en cuanto consta el cobro, la plaza, aun con el fichero dañado
  fx.sessions.set(sid, session);
  assert.equal((await ask()).body.game_session_id_or_match_id, sid);
  assert.deepEqual([fx.charges.length, count(fx, START)], [charges, starts]);
}));

test('F12.6b15-7: repetir la entrada con el token caducado (401) no abre otra espera; un 5xx sí', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  const id = (await joinLeg(relay, R1, ANA)).body.lobby_quote.id;
  fail[START] = 'net'; await startLeg(relay, R1, ANA, id);
  clock.t += DOUBT_MS;
  fail[START] = 401;
  assert.equal((await startLeg(relay, R1, ANA, id)).status, 401);
  const s = (await state(relay, R1, ANA)).body;
  assert.equal(s.waitMs, 0); assert.deepEqual(s.reserved, { entryFee: 250, currency: 1 });
  fail[START] = 503; await startLeg(relay, R1, ANA, id); delete fail[START];
  assert.equal((await state(relay, R1, ANA)).body.waitMs, DOUBT_MS);
  clock.t += DOUBT_MS;
  assert.equal((await startLeg(relay, R1, ANA, id)).status, 200);
  assert.equal(fx.charges.length, 1);
}));

const ASK = { EntryFee: Number.MIN_VALUE, Currency: 0 }; // lo que manda el cliente al comprobar o renunciar
const answers = (r, status, error) => assert.deepEqual([r.status, r.body.error], [status, error]);

test('F12.6b16-3: room.json dañado y pagada sin intentos: se puede renunciar, sin decir «no cobrado»; pagar sigue cerrado', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  await enter(relay, R1, BOB); await begin(relay, R1, BOB);
  const id = (await joinLeg(relay, R1, ANA)).body.lobby_quote.id;
  fail[START] = 'net'; await startLeg(relay, R1, ANA, id);
  clock.t += DOUBT_MS; fail[START] = 409; await startLeg(relay, R1, ANA, id); delete fail[START];
  assert.equal((await joinLeg(relay, R1, ANA)).status, 200); // retirada y pedida otra: queda la duda de la primera
  writeFileSync(join(roomsDir(dir), R1, 'room.json'), '{');
  const starts = count(fx, START);
  fx.ctl.prePaid = [{ id: R1, attempts_left: 0 }];
  answers(await joinLeg(relay, R1, CAI, ASK), 409, 'room_entry_used');
  answers(await joinLeg(relay, R1, CAI), 409, 'room_entry_used');
  // con un envío reciente aún puede aparecer su plaza: se espera
  answers(await joinLeg(relay, R1, ANA, ASK), 409, 'room_entry_unsettled');
  clock.t += DOUBT_MS;
  answers(await joinLeg(relay, R1, ANA, ASK), 409, 'room_entry_used');
  answers(await joinLeg(relay, R1, ANA), 409, 'room_entry_used');
  assert.equal(count(fx, START), starts);
}));

test('F12.6b16-4: renunciar espera lo mismo con room.json sano, dañado o de otro catálogo, y nunca suelta una plaza recién cobrada', withDir(async (dir) => {
  for (const [room, kind, later] of [[R1, 'sano', 'fee_changed'], [R2, 'dañado', 'room_unavailable'], [R1, 'otro catálogo', 'room_catalog_changed']]) {
    for (const retired of [false, true]) {
      const clock = { t: T0 };
      const sub = join(dir, `${kind}-${retired}`); mkdirSync(sub);
      const b = boot(sub, { clock }); const { fx, fail } = b;
      await enter(b.relay, room, BOB); await begin(b.relay, room, BOB);
      const id = (await joinLeg(b.relay, room, ANA)).body.lobby_quote.id;
      fail[START] = 'lost'; await startLeg(b.relay, room, ANA, id); delete fail[START]; // cobrada, y Funtico aún no lo enseña
      const [sid, session] = [...fx.sessions].at(-1); fx.sessions.delete(sid);
      if (retired) { clock.t += DOUBT_MS; fail[START] = 409; await startLeg(b.relay, room, ANA, id); delete fail[START]; }
      if (kind === 'dañado') writeFileSync(join(roomsDir(sub), room, 'room.json'), '{');
      const relay = kind === 'otro catálogo' ? boot(sub, { clock, fx, salt: b.salt, cat: otherCatalog('f') }).relay : b.relay;
      const starts = count(fx, START);
      const ask = () => joinLeg(relay, room, ANA, ASK);
      answers(await ask(), 409, 'room_entry_unsettled');
      clock.t += DOUBT_MS - 1;
      answers(await ask(), 409, 'room_entry_unsettled');
      clock.t += 1;
      answers(await ask(), 409, later);
      fx.sessions.set(sid, session);
      assert.equal((await ask()).body.game_session_id_or_match_id, sid, `${kind}: en cuanto consta, la plaza`);
      assert.equal(count(fx, START), starts, 'preguntar no cobra');
    }
  }
}));

test('F12.6b16-5: pagada y sin intentos con room.json sano: nunca un motivo que diga «no cobrado», sea cual sea', withDir(async (dir) => {
  const clock = { t: T0 };
  const b = boot(dir, { clock }); const { fx } = b;
  await enter(b.relay, R1, BOB); await begin(b.relay, R1, BOB);
  const other = boot(dir, { clock, fx, salt: b.salt, cat: otherCatalog('f') }).relay;
  const [joins, starts] = [count(fx, JOIN), count(fx, START)];
  for (const [relay, room, status, error, over] of [
    [other, R1, 409, 'room_catalog_changed'], [b.relay, randomUUID(), 404, 'room_unavailable'], [b.relay, BIG, 409, 'room_unsupported'],
    [b.relay, R2, 409, 'fee_changed', { EntryFee: 1 }],
  ]) {
    for (const o of [ASK, over ?? {}]) {
      fx.ctl.prePaid = [];
      const plain = await joinLeg(relay, room, CAI, o);
      answers(plain, status, error);
      fx.ctl.prePaid = [{ id: room, attempts_left: 0 }];
      answers(await joinLeg(relay, room, CAI, o), 409, 'room_entry_used');
    }
  }
  assert.deepEqual([count(fx, JOIN), count(fx, START)], [joins, starts], 'ni se pide otra ni se cobra');
}));

test('F12.6b16-6: reserva incierta, pagada y sin intentos: al preguntar pasada la espera se deja renunciar; el start sigue cerrado', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, fx, fail } = boot(dir, { clock });
  const id = (await joinLeg(relay, R1, ANA)).body.lobby_quote.id;
  fail[START] = 'net'; await startLeg(relay, R1, ANA, id); delete fail[START];
  const starts = count(fx, START);
  fx.ctl.prePaid = [{ id: R1, attempts_left: 0 }];
  clock.t += DOUBT_MS - 1;
  answers(await joinLeg(relay, R1, ANA, ASK), 409, 'room_paid_no_session');
  clock.t += 1;
  answers(await joinLeg(relay, R1, ANA, ASK), 409, 'room_entry_used');
  answers(await joinLeg(relay, R1, ANA), 409, 'room_paid_no_session');
  for (let i = 0; i < 2; i++) { answers(await startLeg(relay, R1, ANA, id), 409, 'room_paid_no_session'); clock.t += DOUBT_MS; }
  fx.ctl.prePaid = [{ id: R1, attempts_left: 1 }];
  answers(await joinLeg(relay, R1, ANA, ASK), 409, 'room_paid_no_session');
  assert.equal(count(fx, START), starts); assert.equal(fx.charges.length, 0);
}));

/** Lo que un corte de luz se llevaría en cada momento: contenidos sin fsync y nombres nuevos de un directorio sin fsync. */
async function withDisk(fn) {
  const fds = new Map(); const synced = new Set(); const loose = new Set(); // loose = «directorio ← nombre»
  const lock = (f) => /(paying|sending)\.json$/.test(f); // un cerrojo no tiene que sobrevivir
  const named = (from, to) => { if (lock(to)) return; if (!synced.has(from)) loose.add(`contenido ← ${to}`); loose.add(`${join(to, '..')} ← ${to}`); };
  const disk = { loose: () => [...loose], failOn: null };
  const wraps = {
    openSync: (orig) => (f, ...a) => { const fd = orig(f, ...a); fds.set(fd, f); return fd; },
    fsyncSync: (orig) => (fd) => {
      const f = fds.get(fd);
      if (disk.failOn?.(f)) throw Object.assign(new Error('disco'), { code: 'EIO' });
      orig(fd); synced.add(f);
      for (const x of loose) if (x.startsWith(`${f} ← `)) loose.delete(x);
    },
    renameSync: (orig) => (a, b) => { orig(a, b); named(a, b); },
    linkSync: (orig) => (a, b) => { orig(a, b); named(a, b); },
    mkdirSync: (orig) => (d, o) => {
      const first = orig(d, o);
      if (first) for (let x = d; x.length >= first.length; x = join(x, '..')) loose.add(`${join(x, '..')} ← ${x}`);
      return first;
    },
  };
  let run = () => fn(disk);
  for (const [name, make] of Object.entries(wraps)) { const next = run; run = () => withFs(name, make, next); }
  return run();
}

test('F12.6b17-1: lo de una sala está en disco, carpetas nuevas incluidas, antes de cobrar y al contestar cada paso', withDir((dir) => withDisk(async (disk) => {
  const clock = { t: T0 };
  const fx = fakeFuntico(clock);
  const { fetch } = fx;
  const atPay = [];
  fx.fetch = (url, init) => {
    if (new URL(url).pathname === '/Rooms/start-room-sp') atPay.push([disk.loose(), JSON.parse(readFileSync(join(seatDir(dir, R1, ANA), 'quote.json'), 'utf8')).uncertain]);
    return fetch(url, init);
  };
  const { relay } = boot(dir, { clock, fx });
  assert.deepEqual(disk.loose(), [], 'al arrancar');
  const id = (await joinLeg(relay, R1, ANA)).body.lobby_quote.id;
  assert.deepEqual(disk.loose(), [], 'reserva');
  assert.equal((await startLeg(relay, R1, ANA, id)).status, 200);
  assert.deepEqual(atPay, [[[], true]], 'al salir el cobro, la marca «incierta» ya no se pierde');
  assert.deepEqual(disk.loose(), [], 'entrada');
  assert.equal((await call(relay, 'POST', `/room/${R1}/start`, ANA)).status, 200);
  for (const f of [join(roomsDir(dir), R1, 'room.json'), join(seatDir(dir, R1, ANA), 'attempt.json')]) assert.ok(existsSync(f), f);
  assert.deepEqual(disk.loose(), [], 'intento');
})));

test('F12.6b17-2: si la marca «incierta» no llega al disco no se cobra; si solo falla el directorio, se avisa y vale', withDir((dir) => withDisk(async (disk) => {
  const { relay, fx, logs } = boot(dir, { clock: { t: T0 } });
  const id = (await joinLeg(relay, R1, ANA)).body.lobby_quote.id;
  const file = join(seatDir(dir, R1, ANA), 'quote.json');
  const before = readFileSync(file, 'utf8');
  disk.failOn = (f) => f.endsWith('.tmp');
  answers(await startLeg(relay, R1, ANA, id), 503, 'storage_unavailable');
  assert.equal(count(fx, START), 0);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.deepEqual(readdirSync(seatDir(dir, R1, ANA)), ['quote.json'], 'ni temporales ni cerrojo');
  disk.failOn = (f) => !f.endsWith('.tmp');
  assert.equal((await startLeg(relay, R1, ANA, id)).status, 200);
  assert.equal(fx.charges.length, 1);
  assert.ok(logs.some((m) => m.includes('no se pudo asegurar en disco')));
})));
