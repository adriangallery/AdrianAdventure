// F9.2: semilla diaria común de Triage en el save-server (detrás de FUNTICO_DAILY_ENABLED, apagado por defecto).
// Sin red: Funtico es un fetch simulado (UserId por token; CompletePractice se apunta si llega).
//   npm run test:funtico-server
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { createFunticoRelay, DEFAULT_CLIENT_PAD_KEY } from '../save-server/funtico.js';
import { createTriageRuns, loadServerCatalog, seedFor, dailySeedFor, utcDay, rankDaily, rankWeekly, utcWeekDays, START_ROUTE } from '../save-server/funtico-triage-runs.js';
import { encrypt, decrypt, hmacSha256, practiceKey, signKey } from '../save-server/funtico-crypto.js';
import { generateRun, scoreRun, catalogId, RUN_VERSION } from '../save-server/funtico-triage/triage.js';

// Claves y sal de PRUEBA construidas por código en cada ejecución (nunca una real ni una constante).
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
    if (key === 'POST /User/complete-practice') {
      const body = JSON.parse(init.body);
      practice.push({ userId, payload: JSON.parse(decrypt(body.Data, practiceKey(userId, realKey))) });
      return res(200, true);
    }
    return res(404, 'nope');
  };
  return { fetch, practice };
}

function boot(dir, { salt = testSalt(), clock, daily = '1', limits } = {}) {
  const log = { warn: () => {}, error: () => {} };
  const env = { FUNTICO_ENABLED: '1', FUNTICO_ENV: 'staging', FUNTICO_PUBLIC_KEY: publicKey, FUNTICO_PRIVATE_KEY: realKey, FUNTICO_SEED_SALT: salt };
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
const startDaily = (relay, auth = ANA) => call(relay, 'POST', '/run/start', auth, '{"mode":"daily"}');
const submitDaily = (relay, auth, runId, ev) => call(relay, 'POST', '/daily/submit', auth, JSON.stringify({ runId, events: ev }));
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
  const dir = mkdtempSync(join(tmpdir(), 'funtico-daily-'));
  try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

test('semilla diaria: estable dentro del día, distinta entre días y fuera del espacio de práctica', () => {
  const salt = testSalt();
  const d1 = dailySeedFor(salt, '2026-12-12');
  assert.match(d1, /^[0-9a-f]{64}$/);
  assert.equal(dailySeedFor(salt, '2026-12-12'), d1);
  assert.notEqual(dailySeedFor(salt, '2026-12-13'), d1);
  assert.notEqual(dailySeedFor(testSalt(), '2026-12-12'), d1, 'depende del secreto');
  // la etiqueta separa los espacios: ni la fecha ni «daily:<fecha>» como runId de práctica dan la semilla del día
  assert.notEqual(seedFor(salt, '2026-12-12'), d1);
  assert.notEqual(seedFor(salt, 'daily:2026-12-12'), d1);
  assert.equal(utcDay(Date.parse('2026-12-12T23:59:59.999Z')), '2026-12-12');
  assert.equal(utcDay(Date.parse('2026-12-13T00:00:00.000Z')), '2026-12-13');
});

test('apagado (por defecto): ni rutas nuevas ni modo daily; run/start igual que main', withDir(async (dir) => {
  const clock = { t: T0 };
  for (const daily of [null, '0', '']) { // null = variable sin poner
    const { relay, triage } = boot(dir, { clock, daily });
    assert.deepEqual(Object.keys(triage.local), [START_ROUTE]);
    assert.equal((await startDaily(relay)).status, 400);
    assert.equal((await startDaily(relay)).body.error, 'unexpected_body');
    assert.equal((await call(relay, 'GET', '/daily/status', ANA)).status, 404);
    assert.equal((await call(relay, 'GET', '/daily/ranking', ANA)).status, 404);
    assert.equal((await call(relay, 'GET', '/daily/weekly', ANA)).status, 404);
    assert.equal((await call(relay, 'POST', '/daily/submit', ANA, '{}')).status, 404);
  }
  assert.equal(existsSync(join(dir, 'funtico', 'triage', 'daily')), false);
}));

test('run/start daily: misma semilla para todos ese día (la del servidor), otra al día siguiente; un intento por día', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, salt } = boot(dir, { clock });
  const st = await call(relay, 'GET', '/daily/status', ANA);
  assert.equal(st.status, 200);
  assert.deepEqual({ ...st.body, resetsAt: 0 }, { enabled: true, day: '2026-12-12', played: false, submitted: false, resetsAt: 0 });
  assert.equal(st.body.resetsAt, Date.parse('2026-12-13T00:00:00.000Z'));
  const a = await startDaily(relay, ANA);
  const b = await startDaily(relay, BOB);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.mode, 'daily');
  assert.equal(a.body.day, '2026-12-12');
  assert.equal(a.body.seed, b.body.seed);
  assert.equal(a.body.seed, dailySeedFor(salt, '2026-12-12'));
  assert.notEqual(a.body.runId, b.body.runId);
  // segundo intento del mismo día → 400 claro
  clock.t += 3600 * 1000;
  const again = await startDaily(relay, ANA);
  assert.equal(again.status, 400);
  assert.equal(again.body.error, 'daily_already_played');
  assert.equal((await call(relay, 'GET', '/daily/status', ANA)).body.played, true);
  // al día siguiente, otra semilla y otro intento
  clock.t = T0 + DAY;
  const next = await startDaily(relay, ANA);
  assert.equal(next.status, 200);
  assert.equal(next.body.day, '2026-12-13');
  assert.notEqual(next.body.seed, a.body.seed);
  // la práctica sigue igual: semilla HMAC(sal, runId), nunca la del día
  const p = await call(relay, 'POST', '/run/start', ANA, '');
  assert.equal(p.status, 200);
  assert.equal(p.body.seed, seedFor(salt, p.body.runId));
  assert.equal(p.body.mode, undefined);
  // un segundo arranque (mismo volumen) recuerda el intento
  const { relay: relay2 } = boot(dir, { clock, salt });
  assert.equal((await startDaily(relay2, ANA)).body.error, 'daily_already_played');
}));

test('envío diario: replay en servidor; el segundo envío → 400; una diaria NO se acepta como práctica', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay, practice } = boot(dir, { clock });
  const { body: s } = await startDaily(relay, ANA);
  const run = generateRun(s.seed, catalog);
  const taps = honestTaps(run);
  const expected = scoreRun(run, taps);
  clock.t += taps.at(-1).t + 800;
  // por CompletePractice: 400 y no llega nada a Funtico (ni se quema el intento)
  const asPractice = await relay({ method: 'POST', path: '/User/complete-practice', headers: { authorization: ANA }, bodyText: practiceBody(101, { Score: expected.score, RunId: s.runId, GameEvents: events(taps) }) });
  assert.equal(asPractice.status, 400);
  assert.match(asPractice.body, /daily_not_practice/);
  assert.equal(practice.length, 0);
  // otro jugador no la puede enviar
  assert.equal((await submitDaily(relay, BOB, s.runId, events(taps))).status, 403);
  const r = await submitDaily(relay, ANA, s.runId, events(taps));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.score, expected.score);
  assert.equal(r.body.rank, 1);
  assert.equal(practice.length, 0, 'la diaria no va a Funtico como práctica');
  const again = await submitDaily(relay, ANA, s.runId, events(taps));
  assert.equal(again.status, 400);
  assert.equal(again.body.error, 'daily_already_submitted');
  // y ya cerrada, tampoco como práctica
  const late = await relay({ method: 'POST', path: '/User/complete-practice', headers: { authorization: ANA }, bodyText: practiceBody(101, { Score: 1, RunId: s.runId, GameEvents: events(taps) }) });
  assert.notEqual(late.status, 200);
  assert.equal(practice.length, 0);
  const st = await call(relay, 'GET', '/daily/status', ANA);
  assert.deepEqual([st.body.played, st.body.submitted], [true, true]);
  // registro sin la sal
  const logText = readFileSync(join(dir, 'funtico', 'triage', 'runs', `${s.runId}.jsonl`), 'utf8');
  assert.ok(!logText.includes(s.seed), 'el registro diario no guarda la semilla del día');
}));

test('envío diario con toques falsos: rechazado por el replay y fuera del ranking', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  const { body: s } = await startDaily(relay, ANA);
  const run = generateRun(s.seed, catalog);
  const taps = honestTaps(run).map((e) => ({ ...e, x: -50, y: -50 }));
  clock.t += 60_000;
  const r = await submitDaily(relay, ANA, s.runId, events(taps));
  assert.equal(r.status, 422);
  const rk = await call(relay, 'GET', '/daily/ranking', ANA);
  assert.equal(rk.body.players, 0);
  assert.equal(rk.body.me, null);
}));

test('ranking diario: ordenado (puntos, menos fallos, menos tiempo), top N y fila del jugador; solo el día de hoy', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  const play = async (auth, cut) => {
    const { body: s } = await startDaily(relay, auth);
    const taps = honestTaps(generateRun(s.seed, catalog)).slice(0, cut);
    clock.t += (taps.at(-1)?.t ?? 0) + 800;
    const r = await submitDaily(relay, auth, s.runId, events(taps));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.score;
  };
  const sCai = await play(CAI, 3);
  const sAna = await play(ANA, undefined);
  const sBob = await play(BOB, 6);
  assert.ok(sAna > sBob && sBob > sCai, `${sAna} ${sBob} ${sCai}`);
  const rk = await call(relay, 'GET', '/daily/ranking', BOB);
  assert.equal(rk.status, 200);
  assert.equal(rk.body.day, '2026-12-12');
  assert.equal(rk.body.players, 3);
  assert.deepEqual(rk.body.top.map((x) => [x.rank, x.userId]), [[1, 101], [2, 202], [3, 303]]);
  assert.deepEqual(rk.body.top.map((x) => x.score), [sAna, sBob, sCai]);
  assert.deepEqual([rk.body.me.rank, rk.body.me.userId, rk.body.me.score], [2, 202, sBob]);
  // ruta de solo lectura: sin cuerpo ni query
  assert.equal((await call(relay, 'GET', '/daily/ranking', BOB, '{"x":1}')).status, 400);
  assert.equal((await relay({ method: 'GET', path: '/daily/ranking', search: '?top=1000', headers: { authorization: BOB } })).status, 400);
  assert.equal((await relay({ method: 'GET', path: '/daily/ranking', headers: {} })).status, 401);
  // al día siguiente el ranking empieza vacío
  clock.t = T0 + DAY;
  const tomorrow = await call(relay, 'GET', '/daily/ranking', BOB);
  assert.deepEqual([tomorrow.body.day, tomorrow.body.players, tomorrow.body.me], ['2026-12-13', 0, null]);
}));

test('rankDaily: desempates por fallos, tiempo y hora de envío', () => {
  const rows = [
    { userId: 1, score: 50, misses: 2, endMs: 1000, at: 1 },
    { userId: 2, score: 50, misses: 1, endMs: 9000, at: 2 },
    { userId: 3, score: 50, misses: 1, endMs: 5000, at: 3 },
    { userId: 4, score: 80, misses: 5, endMs: 9999, at: 4 },
    { userId: 5, score: 50, misses: 1, endMs: 5000, at: 0 },
  ];
  assert.deepEqual(rankDaily(rows).map((r) => r.userId), [4, 5, 3, 2, 1]);
});

// ---- F9.3: menores de F9.2 y liga semanal ----
const playDaily = async (relay, clock, auth, cut, { at } = {}) => {
  if (at !== undefined) clock.t = at;
  const { body: s } = await startDaily(relay, auth);
  assert.ok(s.runId, JSON.stringify(s));
  const taps = honestTaps(generateRun(s.seed, catalog)).slice(0, cut);
  clock.t += (taps.at(-1)?.t ?? 0) + 800;
  const r = await submitDaily(relay, auth, s.runId, events(taps));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};

test('F9.3 (a): 409 catalog_mismatch no gasta el intento del día', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  // cabecera del cliente con otro catálogo: 409 y la carrera sigue abierta (se reenvía bien)
  const { body: s } = await startDaily(relay, ANA);
  const taps = honestTaps(generateRun(s.seed, catalog)).slice(0, 5);
  clock.t += taps.at(-1).t + 800;
  const bad = [JSON.stringify({ triage: RUN_VERSION, catalog: 'otro-catalogo' }), ...taps.map((e) => JSON.stringify(e))];
  const r1 = await submitDaily(relay, ANA, s.runId, bad);
  assert.equal(r1.status, 409);
  assert.deepEqual([r1.body.error, r1.body.attemptKept, r1.body.retry], ['catalog_mismatch', true, 'resubmit']);
  const ok = await submitDaily(relay, ANA, s.runId, events(taps));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.rank, 1);
  // catálogo del servidor cambiado desde el start (despliegue): 409 y el intento del día queda libre
  const salt = testSalt();
  const { relay: r2 } = boot(dir, { clock, salt });
  const { body: s2 } = await startDaily(r2, BOB);
  const other = { ...catalog, hash: 'cambiado-' + catalog.hash };
  const log = { warn: () => {}, error: () => {} };
  const env = { FUNTICO_ENABLED: '1', FUNTICO_ENV: 'staging', FUNTICO_PUBLIC_KEY: publicKey, FUNTICO_PRIVATE_KEY: realKey, FUNTICO_SEED_SALT: salt, FUNTICO_DAILY_ENABLED: '1' };
  const triage3 = createTriageRuns({ env, dataDir: dir, now: () => clock.t, log, catalog: other });
  assert.notEqual(triage3.catalogId, catalogId(catalog), 'el catálogo de prueba cambia el id');
  const fx = fakeFuntico();
  const r3 = createFunticoRelay({ env, dataDir: dir, fetch: fx.fetch, now: () => clock.t, log, validators: triage3.validators, local: triage3.local });
  const m = await submitDaily(r3, BOB, s2.runId, events(taps));
  assert.equal(m.status, 409);
  assert.deepEqual([m.body.error, m.body.retry], ['catalog_mismatch', 'start']);
  const again = await startDaily(r3, BOB);
  assert.equal(again.status, 200, 'el intento del día se puede volver a empezar');
}));

test('F9.3 (b): el envío cuenta en el día en que se inició la carrera aunque cruce las 00:00 UTC', withDir(async (dir) => {
  const clock = { t: Date.parse('2026-12-12T23:59:00.000Z') };
  const { relay } = boot(dir, { clock });
  const { body: s } = await startDaily(relay, ANA);
  assert.equal(s.day, '2026-12-12');
  const taps = honestTaps(generateRun(s.seed, catalog)).slice(0, 6);
  clock.t = Date.parse('2026-12-13T00:01:00.000Z');
  const r = await submitDaily(relay, ANA, s.runId, events(taps));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.day, '2026-12-12');
  // el ranking de hoy (13) está vacío; el resultado está en el del 12
  assert.equal((await call(relay, 'GET', '/daily/ranking', ANA)).body.players, 0);
  assert.equal(readFileSync(join(dir, 'funtico', 'triage', 'daily', '2026-12-12', 'results.jsonl'), 'utf8').split('\n').filter(Boolean).length, 1);
  assert.equal(existsSync(join(dir, 'funtico', 'triage', 'daily', '2026-12-13', 'results.jsonl')), false);
  // y el día 13 se puede jugar
  assert.equal((await startDaily(relay, ANA)).status, 200);
}));

test('F9.3 (c): las carreras repeat_perfect no entran en el ranking diario', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  // ANA: perfecta el día 11 (primera) y perfecta otra vez el 12 → repeat_perfect
  const first = await playDaily(relay, clock, ANA, undefined, { at: T0 - DAY });
  assert.equal(first.rank, 1);
  await playDaily(relay, clock, BOB, 4, { at: T0 });
  const rep = await playDaily(relay, clock, ANA, undefined);
  assert.equal(rep.rank, 0);
  assert.equal(rep.ranked, false);
  const rk = await call(relay, 'GET', '/daily/ranking', ANA);
  assert.equal(rk.body.players, 1);
  assert.deepEqual(rk.body.top.map((x) => x.userId), [202]);
  assert.equal(rk.body.me, null);
  // sigue contando como jugada (un intento por día)
  const st = await call(relay, 'GET', '/daily/status', ANA);
  assert.deepEqual([st.body.played, st.body.submitted], [true, true]);
}));

test('F9.3: límites de la semana UTC (lunes 00:00 → domingo 23:59:59.999)', () => {
  const sat = utcWeekDays(T0); // sábado 2026-12-12
  assert.deepEqual(sat, ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
  assert.deepEqual(utcWeekDays(Date.parse('2026-12-07T00:00:00.000Z')), sat, 'lunes 00:00 abre la semana');
  assert.deepEqual(utcWeekDays(Date.parse('2026-12-13T23:59:59.999Z')), sat, 'domingo 23:59 sigue en ella');
  assert.equal(utcWeekDays(Date.parse('2026-12-14T00:00:00.000Z'))[0], '2026-12-14', 'lunes siguiente: semana nueva');
  assert.equal(utcWeekDays(Date.parse('2026-12-06T23:59:59.999Z'))[6], '2026-12-06', 'domingo anterior: semana anterior');
  // cruce de año
  assert.deepEqual(utcWeekDays(Date.parse('2027-01-01T12:00:00.000Z')).at(0), '2026-12-28');
});

test('F9.3: rankWeekly suma las 5 mejores de 7; con menos de 5 no clasifica', () => {
  const row = (userId, score, extra = {}) => ({ userId, score, misses: 0, endMs: 1000, at: 0, flags: [], ...extra });
  const days = utcWeekDays(T0);
  const byDay = Object.fromEntries(days.map((d) => [d, []]));
  [10, 70, 30, 50, 20, 60, 40].forEach((s, i) => byDay[days[i]].push(row(1, s)));         // 7 diarias: 70+60+50+40+30
  [80, 80, 80, 80, 80].forEach((s, i) => byDay[days[i]].push(row(2, s)));                 // 5 justas: 400
  [99, 99, 99, 99].forEach((s, i) => byDay[days[i]].push(row(3, s)));                     // 4: no clasifica
  [90, 90, 90, 90].forEach((s, i) => byDay[days[i]].push(row(4, s)));
  byDay[days[6]].push(row(4, 90, { flags: ['perfect_run', 'repeat_perfect'] }));          // la 5.ª no cuenta
  const r = rankWeekly(byDay);
  const by = Object.fromEntries(r.map((x) => [x.userId, x]));
  assert.deepEqual([by[1].score, by[1].days, by[1].counted, by[1].rank], [250, 7, 5, 2]);
  assert.deepEqual([by[2].score, by[2].rank], [400, 1]);
  assert.deepEqual([by[3].qualified, by[3].rank, by[3].days, by[3].score], [false, null, 4, 396]);
  assert.deepEqual([by[4].qualified, by[4].days], [false, 4]);
  assert.deepEqual(r.filter((x) => x.qualified).map((x) => x.userId), [2, 1]);
  // desempate: menos fallos en las que suman
  const tie = { [days[0]]: [], [days[1]]: [], [days[2]]: [], [days[3]]: [], [days[4]]: [] };
  for (const d of Object.keys(tie)) tie[d].push(row(7, 50, { misses: 2 }), row(8, 50, { misses: 1 }));
  assert.deepEqual(rankWeekly(tie).map((x) => x.userId), [8, 7]);
});

test('F9.3: GET /daily/weekly con datos del servidor (5 de 7, mínimo 5, semana UTC)', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  const monday = Date.parse('2026-12-07T09:00:00.000Z');
  const anaScores = [];
  // ANA juega los 7 días con cortes distintos (nunca perfecta); BOB 5 días; CAI 4 días (+1 la semana anterior)
  const cuts = [2, 7, 3, 6, 4, 8, 5];
  for (let i = 0; i < 7; i++) anaScores.push((await playDaily(relay, clock, ANA, cuts[i], { at: monday + i * DAY })).score);
  let bobSum = 0;
  for (let i = 0; i < 5; i++) bobSum += (await playDaily(relay, clock, BOB, 3, { at: monday + i * DAY + 3600e3 })).score;
  for (let i = 0; i < 4; i++) await playDaily(relay, clock, CAI, 4, { at: monday + i * DAY + 7200e3 });
  // la semana anterior no cuenta
  await playDaily(relay, clock, CAI, 4, { at: monday - DAY });
  clock.t = Date.parse('2026-12-13T23:59:59.000Z');
  const w = await call(relay, 'GET', '/daily/weekly', CAI);
  assert.equal(w.status, 200, JSON.stringify(w.body));
  assert.deepEqual([w.body.weekStart, w.body.weekEnd, w.body.bestOf, w.body.minDays], ['2026-12-07', '2026-12-13', 5, 5]);
  assert.equal(w.body.resetsAt, Date.parse('2026-12-14T00:00:00.000Z'));
  const anaBest5 = [...anaScores].sort((a, b) => b - a).slice(0, 5).reduce((a, b) => a + b, 0);
  assert.equal(w.body.players, 2);
  const top = Object.fromEntries(w.body.top.map((x) => [x.userId, x]));
  assert.equal(top[101].score, anaBest5);
  assert.equal(top[101].days, 7);
  assert.equal(top[202].score, bobSum);
  assert.equal(top[303], undefined, 'CAI (4 diarias) no aparece');
  assert.deepEqual([w.body.me.userId, w.body.me.qualified, w.body.me.days, w.body.me.rank], [303, false, 4, null]);
  // lunes siguiente: semana nueva y vacía
  clock.t = Date.parse('2026-12-14T00:00:00.000Z');
  const next = await call(relay, 'GET', '/daily/weekly', ANA);
  assert.deepEqual([next.body.weekStart, next.body.players, next.body.me], ['2026-12-14', 0, null]);
  // solo lectura
  assert.equal((await call(relay, 'GET', '/daily/weekly', ANA, '{"x":1}')).status, 400);
  assert.equal((await relay({ method: 'GET', path: '/daily/weekly', search: '?week=1', headers: { authorization: ANA } })).status, 400);
}));

test('F9 menores: purga de daily/ antiguo al arrancar y al primer start del día; lo reciente se conserva', withDir(async (dir) => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const base = join(dir, 'funtico', 'triage', 'daily');
  mkdirSync(join(base, '2026-10-01'), { recursive: true });
  writeFileSync(join(base, '2026-10-01', 'results.jsonl'), '');
  mkdirSync(join(base, '2026-12-10'), { recursive: true });
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  assert.equal(existsSync(join(base, '2026-10-01')), false, 'purgado al arrancar');
  assert.equal(existsSync(join(base, '2026-12-10')), true, 'reciente: se conserva');
  // un día viejo que aparece más tarde se purga con el primer start de un día nuevo
  mkdirSync(join(base, '2026-11-01'), { recursive: true });
  clock.t += DAY;
  assert.equal((await startDaily(relay, ANA)).status, 200);
  assert.equal(existsSync(join(base, '2026-11-01')), false);
  assert.equal(existsSync(join(base, '2026-12-13')), true);
}));

test('F9 menores: la caché de results.jsonl se invalida al cambiar el fichero', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  for (const auth of [ANA, BOB]) {
    const { body: s } = await startDaily(relay, auth);
    const taps = honestTaps(generateRun(s.seed, catalog)).slice(0, auth === ANA ? 8 : 5);
    clock.t += taps.at(-1).t + 800;
    assert.equal((await submitDaily(relay, auth, s.runId, events(taps))).status, 200);
    const rk = await call(relay, 'GET', '/daily/ranking', auth);
    assert.equal(rk.body.players, auth === ANA ? 1 : 2, 'la lectura siguiente ve la fila nueva');
    assert.equal((await call(relay, 'GET', '/daily/ranking', auth)).body.players, rk.body.players, 'y es estable con la caché');
  }
}));

test('F9 menores: pruneExpired cierra la carrera abierta pero el intento del día queda gastado', withDir(async (dir) => {
  const clock = { t: T0 };
  const { relay } = boot(dir, { clock });
  const { body: s } = await startDaily(relay, ANA);
  const openFile = join(dir, 'funtico', 'triage', 'open', `${s.runId}.json`);
  assert.equal(existsSync(openFile), true);
  clock.t += 10 * 60 * 1000;
  // otro jugador arranca: pruneExpired caduca la de Ana
  assert.equal((await startDaily(relay, BOB)).status, 200);
  assert.equal(existsSync(openFile), false);
  const again = await startDaily(relay, ANA);
  assert.equal(again.status, 400);
  assert.equal(again.body.error, 'daily_already_played');
  assert.equal((await submitDaily(relay, ANA, s.runId, events([]))).status, 400);
}));
