// F9.4: duelos 1v1 asíncronos de Triage en el save-server (detrás de FUNTICO_DUELS_ENABLED, apagado por defecto).
// Sin red: Funtico es un fetch simulado (UserId por token; CompletePractice se apunta si llega).
//   npm run test:funtico-server
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { createFunticoRelay, DEFAULT_CLIENT_PAD_KEY } from '../save-server/funtico.js';
import { createTriageRuns, loadServerCatalog, seedFor, dailySeedFor, duelSeedFor, duelWinner, utcDay, START_ROUTE } from '../save-server/funtico-triage-runs.js';
import { encrypt, hmacSha256, practiceKey, signKey } from '../save-server/funtico-crypto.js';
import { generateRun, scoreRun, catalogId, RUN_VERSION } from '../save-server/funtico-triage/triage.js';

const realKey = ['Real', 'Test', 'Key-'].join('') + 'xyz-' + randomBytes(8).toString('hex');
const publicKey = ['pub', 'lic'].join('') + '-test-' + 'g'.repeat(10);
const padKey = DEFAULT_CLIENT_PAD_KEY;
const testSalt = () => randomBytes(32).toString('hex');
const USERS = { 'Bearer tok-ana': 101, 'Bearer tok-bob': 202, 'Bearer tok-cai': 303 };
const ANA = 'Bearer tok-ana';
const BOB = 'Bearer tok-bob';
const CAI = 'Bearer tok-cai';
const catalog = loadServerCatalog();
const T0 = Date.parse('2026-12-12T10:00:00.000Z');
const DAY = 24 * 3600 * 1000;

function fakeFuntico() {
  const practice = [];
  const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    const key = `${init.method || 'GET'} ${u.pathname}`;
    const userId = USERS[init.headers?.Authorization];
    if (key === 'GET /User/get-full-data') return userId ? res(200, { UserId: userId }) : res(401, {});
    if (key === 'POST /User/complete-practice') { practice.push({ userId }); return res(200, true); }
    return res(404, 'nope');
  };
  return { fetch, practice };
}

function boot(dir, { salt = testSalt(), clock, duels = '1', daily = '1', limits } = {}) {
  const log = { warn: () => {}, error: () => {} };
  const env = { FUNTICO_ENABLED: '1', FUNTICO_ENV: 'staging', FUNTICO_PUBLIC_KEY: publicKey, FUNTICO_PRIVATE_KEY: realKey, FUNTICO_SEED_SALT: salt };
  if (duels !== null) env.FUNTICO_DUELS_ENABLED = duels;
  if (daily !== null) env.FUNTICO_DAILY_ENABLED = daily;
  const now = () => clock.t;
  const fx = fakeFuntico();
  const triage = createTriageRuns({ env, dataDir: dir, now, log, limits });
  const relay = createFunticoRelay({ env, dataDir: dir, fetch: fx.fetch, now, log, validators: triage.validators, local: triage.local });
  return { relay, triage, salt, ...fx };
}

const call = async (relay, method, path, auth, bodyText = '') => {
  const r = await relay({ method, path, headers: { authorization: auth }, bodyText });
  let body = null;
  try { body = JSON.parse(r.body); } catch { body = r.body; }
  return { status: r.status, body };
};
const create = (relay, auth = ANA) => call(relay, 'POST', '/duel/create', auth, '');
const start = (relay, id, auth) => call(relay, 'POST', `/duel/${id}/start`, auth, '');
const submit = (relay, id, auth, runId, ev) => call(relay, 'POST', `/duel/${id}/submit`, auth, JSON.stringify({ runId, events: ev }));
const get = (relay, id, auth) => call(relay, 'GET', `/duel/${id}`, auth);
const events = (taps) => [JSON.stringify({ triage: RUN_VERSION, catalog: catalogId(catalog) }), ...taps.map((e) => JSON.stringify(e))];
function practiceBody(userId, payload) {
  const Data = encrypt(JSON.stringify(payload), practiceKey(userId, padKey));
  return JSON.stringify({ Data, Hash: hmacSha256(Data, signKey(padKey)) });
}
const human = (b, i) => {
  const fx = [0.31, 0.62, 0.44, 0.71, 0.27, 0.58][i % 6];
  const fy = [0.57, 0.36, 0.68, 0.42, 0.33, 0.61][i % 6];
  return { x: Math.round((b.x + b.w * fx) * 100) / 100, y: Math.round((b.y + b.h * fy) * 100) / 100 };
};
function honestTaps(run, gap = 2300) {
  return run.stations.map((st, i) => {
    const p = st.kind === 'relapse' ? { x: st.correct, y: 0 } : human(st.bounds, i);
    return { t: (i + 1) * gap + (i % 3) * 170, est: i, obj: st.obj, x: p.x, y: p.y };
  });
}
const withDir = (fn) => async () => {
  const dir = mkdtempSync(join(tmpdir(), 'funtico-duel-'));
  try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};
/** Juega una carrera de duelo entera (start + toques + submit) y devuelve el envío. */
async function play(relay, clock, id, auth, tapsFn = honestTaps) {
  const s = await start(relay, id, auth);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const taps = tapsFn(generateRun(s.body.seed, catalog));
  const t0 = clock.t;
  clock.t += taps.at(-1).t + 800;
  const r = await submit(relay, id, auth, s.body.runId, events(taps));
  clock.t = t0 + 1000;
  return { s, r, taps };
}

test('apagado (por defecto): ni rutas de duelo ni directorio → 404', withDir(async (dir) => {
  const clock = { t: T0 };
  for (const duels of [null, '0', '']) {
    const { relay, triage } = boot(dir, { clock, duels, daily: null });
    assert.deepEqual(Object.keys(triage.local), [START_ROUTE]);
    assert.equal((await create(relay)).status, 404);
    assert.equal((await start(relay, 'a'.repeat(20), ANA)).status, 404);
    assert.equal((await submit(relay, 'a'.repeat(20), ANA, 'b'.repeat(32), [])).status, 404);
    assert.equal((await get(relay, 'a'.repeat(20), ANA)).status, 404);
  }
  assert.equal(existsSync(join(dir, 'funtico', 'triage', 'duels')), false);
}));

test('semilla del duelo: propia del duelo, distinta de la diaria y de la práctica; no vale como práctica', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, salt, practice } = boot(dir, { clock });
  const c = await create(relay, ANA);
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.match(c.body.duelId, /^[0-9a-f]{20}$/);
  assert.equal(c.body.link, `?duel=${c.body.duelId}`);
  assert.equal(c.body.expiresAt, T0 + 7 * DAY);
  const c2 = await create(relay, ANA);
  assert.notEqual(c2.body.duelId, c.body.duelId);
  const a = await start(relay, c.body.duelId, ANA);
  const b = await start(relay, c.body.duelId, BOB);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.deepEqual([a.body.mode, a.body.role, b.body.role], ['duel', 'creator', 'rival']);
  assert.equal(a.body.seed, b.body.seed, 'los dos juegan la misma carrera');
  assert.equal(a.body.seed, duelSeedFor(salt, c.body.duelId));
  assert.notEqual(a.body.seed, duelSeedFor(salt, c2.body.duelId));
  assert.notEqual(a.body.seed, dailySeedFor(salt, utcDay(T0)));
  assert.notEqual(a.body.seed, seedFor(salt, a.body.runId));
  assert.notEqual(a.body.seed, seedFor(salt, c.body.duelId));
  const d = await startDaily(relay);
  assert.notEqual(d.body.seed, a.body.seed);
  const p = await call(relay, 'POST', '/run/start', ANA, '');
  assert.notEqual(p.body.seed, a.body.seed);
  // una carrera de duelo no se acepta como práctica (ni como diaria)
  const run = generateRun(a.body.seed, catalog);
  const taps = honestTaps(run);
  clock.t += taps.at(-1).t + 800;
  const asPractice = await relay({ method: 'POST', path: '/User/complete-practice', headers: { authorization: ANA }, bodyText: practiceBody(101, { Score: scoreRun(run, taps).score, RunId: a.body.runId, GameEvents: events(taps) }) });
  assert.equal(asPractice.status, 400);
  assert.match(asPractice.body, /duel_not_practice/);
  assert.equal(practice.length, 0);
  const asDaily = await call(relay, 'POST', '/daily/submit', ANA, JSON.stringify({ runId: a.body.runId, events: events(taps) }));
  assert.equal(asDaily.status, 400);
  assert.equal(asDaily.body.error, 'not_a_daily_run');
  // y sigue valiendo en su duelo
  assert.equal((await submit(relay, c.body.duelId, ANA, a.body.runId, events(taps))).status, 200);
}));
const startDaily = (relay, auth = ANA) => call(relay, 'POST', '/run/start', auth, '{"mode":"daily"}');

test('un intento por jugador y duelo; tercer jugador rechazado; el creador no ocupa el sitio de rival', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  const { body: { duelId } } = await create(relay, ANA);
  const { r: ra } = await play(relay, clock, duelId, ANA);
  assert.equal(ra.status, 200, JSON.stringify(ra.body));
  assert.equal(ra.body.status, 'open');
  assert.equal(ra.body.creator.score, ra.body.score, 'su propia puntuación sí la ve');
  // el creador no puede volver a jugar (ni como rival)
  const again = await start(relay, duelId, ANA);
  assert.equal(again.status, 400);
  assert.equal(again.body.error, 'duel_already_played');
  // antes del resultado, otro no ve la puntuación del creador
  const peek = await get(relay, duelId, CAI);
  assert.equal(peek.body.creator.submitted, true);
  assert.equal(peek.body.creator.score, undefined);
  assert.equal(peek.body.you, null);
  const sb = await start(relay, duelId, BOB);
  assert.equal(sb.status, 200);
  assert.equal(sb.body.role, 'rival');
  // tercero → 409; el rival no repite
  const third = await start(relay, duelId, CAI);
  assert.equal(third.status, 409);
  assert.equal(third.body.error, 'duel_full');
  assert.equal((await start(relay, duelId, BOB)).body.error, 'duel_already_played');
  // nadie más envía la carrera del rival; ni dos veces
  const taps = honestTaps(generateRun(sb.body.seed, catalog));
  clock.t += taps.at(-1).t + 800;
  assert.equal((await submit(relay, duelId, CAI, sb.body.runId, events(taps))).status, 403);
  const rb = await submit(relay, duelId, BOB, sb.body.runId, events(taps));
  assert.equal(rb.status, 200, JSON.stringify(rb.body));
  assert.equal(rb.body.status, 'finished');
  const rb2 = await submit(relay, duelId, BOB, sb.body.runId, events(taps));
  assert.equal(rb2.status, 400);
  assert.equal(rb2.body.error, 'duel_already_submitted');
  // un reinicio (mismo volumen) recuerda todo
  const { relay: relay2 } = boot(dir, { clock, salt: undefined });
  assert.equal((await start(relay2, duelId, CAI)).body.error, 'duel_full');
}));

// un toque fuera del recuadro pero dentro de la escena: basta con salirse por UN lado que tenga sitio (hay recuadros
// pegados a dos bordes; moverse a la vez en x e y se salía de la escena con algunas semillas)
const missAt = ({ bounds: b, scene }) => { // coordenadas en % de la escena
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const p = [[b.x - 10, cy], [b.x + b.w + 10, cy], [cx, b.y - 10], [cx, b.y + b.h + 10]]
    .find(([x, y]) => x >= 0 && x <= 100 && y >= 0 && y <= 100);
  assert.ok(p, `sin sitio para fallar en ${scene}`);
  return { x: p[0], y: p[1] };
};

test('resultado: mismas jugadas → empate; con un fallo pierde; toques falsos pierden', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  // empate total: los dos hacen exactamente lo mismo
  const { body: { duelId: d1 } } = await create(relay, ANA);
  await play(relay, clock, d1, ANA);
  await play(relay, clock, d1, BOB);
  const g1 = await get(relay, d1, CAI);
  assert.equal(g1.body.status, 'finished');
  assert.equal(g1.body.winner, 'draw');
  assert.equal(g1.body.creator.score, g1.body.rival.score);
  // el rival falla una estación: pierde (o, con los mismos puntos, por fallos)
  const { body: { duelId: d2 } } = await create(relay, ANA);
  await play(relay, clock, d2, ANA);
  const miss = (run) => honestTaps(run).flatMap((e, i) => (i === 2 && run.stations[i].kind !== 'relapse'
    ? [{ ...e, t: e.t - 600, ...missAt(run.stations[i]) }, e] : [e]));
  const { r } = await play(relay, clock, d2, BOB, miss);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const g2 = await get(relay, d2, BOB);
  assert.equal(g2.body.you, 'rival');
  assert.ok(g2.body.rival.misses > g2.body.creator.misses || g2.body.rival.score < g2.body.creator.score, JSON.stringify(g2.body));
  assert.equal(g2.body.winner, 'creator');
  assert.equal(g2.body.winnerUserId, 101);
  // toques falsos: rechazado por el replay y pierde
  const { body: { duelId: d3 } } = await create(relay, BOB);
  const { r: bad } = await play(relay, clock, d3, BOB, (run) => honestTaps(run).map((e) => ({ ...e, x: -50, y: -50 })));
  assert.equal(bad.status, 422);
  await play(relay, clock, d3, ANA);
  const g3 = await get(relay, d3, ANA);
  assert.deepEqual([g3.body.status, g3.body.winner, g3.body.creator.ok], ['finished', 'rival', false]);
}));

test('desempates de duelWinner: puntos, luego fallos, luego tiempo', () => {
  const row = (score, misses, endMs) => ({ ok: true, score, misses, endMs });
  assert.equal(duelWinner(row(900, 0, 1), row(800, 0, 1)), 'creator');
  assert.equal(duelWinner(row(800, 0, 1), row(900, 5, 9)), 'rival');
  assert.equal(duelWinner(row(800, 2, 1), row(800, 1, 9)), 'rival');
  assert.equal(duelWinner(row(800, 1, 5000), row(800, 1, 6000)), 'creator');
  assert.equal(duelWinner(row(800, 1, 5000), row(800, 1, 5000)), 'draw');
  assert.equal(duelWinner({ ok: false }, row(1, 9, 9)), 'rival');
  assert.equal(duelWinner({ ok: false }, { ok: false }), 'draw');
  assert.equal(duelWinner(null, null), null);
});

test('caducidad: a los 7 días no se empieza; con un solo resultado, gana ese; duelo desconocido → 404', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  const { body: { duelId } } = await create(relay, ANA);
  await play(relay, clock, duelId, ANA);
  assert.equal((await get(relay, duelId, ANA)).body.status, 'open');
  clock.t = T0 + 7 * DAY + 1;
  const late = await start(relay, duelId, BOB);
  assert.equal(late.status, 410);
  assert.equal(late.body.error, 'duel_expired');
  const g = await get(relay, duelId, BOB);
  assert.deepEqual([g.body.status, g.body.winner], ['finished', 'creator']);
  const { body: { duelId: empty } } = await create(relay, ANA);
  clock.t += 7 * DAY + 1;
  assert.deepEqual([(await get(relay, empty, ANA)).body.status, (await get(relay, empty, ANA)).body.winner], ['expired', null]);
  assert.equal((await get(relay, 'f'.repeat(20), ANA)).status, 404);
  assert.equal((await get(relay, '../daily', ANA)).status, 404);
  assert.equal((await start(relay, 'zz', ANA)).status, 404);
}));

test('F9.4 menores: no se admite el envío tras expiresAt', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  const { body: { duelId } } = await create(relay, ANA);
  const s = await start(relay, duelId, ANA);
  const taps = honestTaps(generateRun(s.body.seed, catalog));
  clock.t = T0 + 7 * DAY + 1;
  // la carrera sigue abierta en el servidor (arrancó hace 7 días, así que se le da por caducada al limpiar): se reabre a mano
  const r = await submit(relay, duelId, ANA, s.body.runId, events(taps));
  assert.equal(r.status, 410);
  assert.equal(r.body.error, 'duel_expired');
  const g = await get(relay, duelId, ANA);
  assert.equal(g.body.creator.submitted, false);
}));

test('F9.4 menores: startDuel respeta maxStartsPerHour (429) y se libera con la hora', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock, limits: { maxStartsPerHour: 2 } });
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await create(relay, ANA)).body.duelId);
  assert.equal((await start(relay, ids[0], BOB)).status, 200);
  assert.equal((await start(relay, ids[1], BOB)).status, 200);
  const r = await start(relay, ids[2], BOB);
  assert.equal(r.status, 429);
  assert.equal(r.body.error, 'rate_limited');
  assert.equal((await get(relay, ids[2], ANA)).body.rival.played, false, 'el 429 no deja intento');
  clock.t += 3600 * 1000 + 1;
  assert.equal((await start(relay, ids[2], BOB)).status, 200);
}));

test('F9.4 menores: limpieza de duelos caducados (con margen) al arrancar y al crear', withDir(async (dir) => {
  const clock = { t: T0 };
  let b = boot(dir, { clock });
  const { body: { duelId: old } } = await create(b.relay, ANA);
  const { body: { duelId: fresh } } = await create(b.relay, ANA);
  const dirOf = (id) => join(dir, 'funtico', 'triage', 'duels', id);
  // caducado pero dentro del margen: se conserva (y se sigue viendo como caducado)
  clock.t = T0 + 7 * DAY + 3600 * 1000;
  await create(b.relay, BOB);
  assert.equal(existsSync(dirOf(old)), true);
  assert.equal((await get(b.relay, old, ANA)).body.status, 'expired');
  // pasado el margen: se borra al crear otro; el reciente se conserva
  clock.t = T0 + 8 * DAY + 2 * 3600 * 1000;
  const { body: { duelId: newer } } = await create(b.relay, BOB);
  assert.equal(existsSync(dirOf(old)), false);
  assert.equal((await get(b.relay, old, ANA)).status, 404);
  assert.equal(existsSync(dirOf(newer)), true);
  // y al arrancar
  clock.t += 9 * DAY;
  b = boot(dir, { clock });
  assert.equal(existsSync(dirOf(newer)), false);
  void fresh;
}));

test('F9.4 menores: pruneExpired con un intento de duelo: la carrera se cierra, el intento queda gastado', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  const { body: { duelId } } = await create(relay, ANA);
  const s = await start(relay, duelId, ANA);
  const openFile = join(dir, 'funtico', 'triage', 'open', `${s.body.runId}.json`);
  assert.equal(existsSync(openFile), true);
  clock.t += 10 * 60 * 1000;
  // un start de otro jugador dispara pruneExpired
  assert.equal((await start(relay, duelId, BOB)).status, 200);
  assert.equal(existsSync(openFile), false);
  const again = await start(relay, duelId, ANA);
  assert.equal(again.status, 400);
  assert.equal(again.body.error, 'duel_already_played');
  const late = await submit(relay, duelId, ANA, s.body.runId, events([]));
  assert.equal(late.status, 400);
  assert.equal(late.body.error, 'duel_already_submitted');
}));
