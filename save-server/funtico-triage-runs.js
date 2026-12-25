// F2.2 (plan FUNTICO_ADVENTURE): Triage en servidor. Dos piezas que index.js engancha en el relay (funtico.js):
//   - `local['POST /run/start']`: abre una carrera para el jugador del token. Id aleatorio (crypto) y semilla =
//     HMAC-SHA256(FUNTICO_SEED_SALT, runId): sin la sal no se puede precalcular ni elegir la semilla.
//   - `validators['POST /User/complete-practice']`: antes de re-firmar con la clave real, comprueba la carrera (existe,
//     es de ese jugador, no se envió ya, no caducó), el registro de toques (validateTaps + hora del servidor) y
//     RECALCULA la puntuación con scoreRun. La que firma el relay es la del servidor; la del cliente se ignora.
//
// Estado en el volumen (<dataDir>/funtico/triage/): `open/<runId>.json` = carrera abierta (sobrevive a un reinicio);
// `runs/<runId>.jsonl` = registro por carrera (inicio, toques, veredicto). Enviar = borrar `open/<runId>.json`
// (unlink es atómico: de dos envíos simultáneos, o de dos contenedores sobre el mismo volumen, solo gana uno).
// Nunca registra la sal, las claves ni el token. Contrato para el cliente y límites: docs/progreso/F2.2.md.
//
// F9.2 (detrás de FUNTICO_DAILY_ENABLED, APAGADO por defecto; apagado = rutas y respuestas idénticas a F2.2):
//   - `POST /run/start` con cuerpo `{"mode":"daily"}`: carrera del día (00:00 UTC). Semilla = HMAC(clave diaria, día),
//     clave diaria = HMAC(sal, etiqueta propia): otro espacio de semillas, el cliente no la puede calcular. Un intento
//     por jugador y día: `daily/<día>/<userId>.json` se crea con 'wx' (atómico); el segundo start → 400.
//   - `POST /daily/submit` `{"runId","events"}`: mismo replay y antibots que CompletePractice; el segundo envío → 400.
//     Una carrera diaria NUNCA se acepta por CompletePractice (400 daily_not_practice).
//   - `GET /daily/status` (¿encendido?, ¿jugado hoy?) y `GET /daily/ranking` (top N + fila del jugador), de
//     `daily/<día>/results.jsonl` (solo carreras validadas).
//
// F9.3 (mismo interruptor FUNTICO_DAILY_ENABLED):
//   - Un 409 catalog_mismatch en /daily/submit NO gasta el intento: si el cliente manda otra cabecera, la carrera
//     sigue abierta (se puede reenviar bien; no hubo replay, así que no da información); si cambió el catálogo del
//     servidor desde el start (despliegue), la carrera se cierra y se libera el intento del día para empezar otra.
//   - El resultado cuenta en el día en que se INICIÓ la carrera (s.day), aunque el envío cruce las 00:00 UTC.
//   - Las carreras marcadas `repeat_perfect` se guardan pero no entran en el ranking diario (ni en la liga semanal).
//   - `GET /daily/weekly`: liga semanal (lunes→domingo UTC) = suma de las 5 mejores diarias de la semana; hacen
//     falta 5 diarias validadas para clasificar. Solo datos del servidor (results.jsonl, ya validados por el replay).
//
// F9.4 (detrás de FUNTICO_DUELS_ENABLED, APAGADO por defecto; apagado = ni rutas ni directorio, idéntico a main):
//   Duelos 1v1 asíncronos con semilla propia = HMAC(sal, 'duel:' + duelId) (un runId es hex: nunca empieza por
//   'duel:', así que no coincide con ninguna de práctica; la diaria usa otra clave derivada).
//   - `POST /duel/create` → { duelId, link: '?duel=<id>', expiresAt } (caduca a los 7 días; límite por hora).
//   - `POST /duel/:id/start`: carrera del duelo. El creador juega como 'creator'; cualquier otro como 'rival' (el
//     primero que llega: `rival.json` con 'wx', atómico). Un intento por jugador y duelo; un tercero → 409 duel_full.
//   - `POST /duel/:id/submit` `{"runId","events"}`: mismo replay y antibots que la práctica/diaria; una carrera de
//     duelo no vale como práctica ni como diaria.
//   - `GET /duel/:id`: estado; con los dos resultados (o caducado) da el ganador: más puntos, luego menos fallos,
//     luego menos tiempo (endMs); igual en todo → empate. Una carrera rechazada por el replay pierde.
//   Pendiente: emparejamiento por nivel (aquí solo reto por enlace/código).
//
// F12.6a (detrás de FUNTICO_ROOMS_ENABLED, APAGADO por defecto): salas de Funtico, en funtico-triage-rooms.js.
import { mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync, unlinkSync, existsSync, renameSync, statSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHmac, randomBytes } from 'node:crypto';
import { generateRun, scoreRun, validateTaps, catalogId, RUN_VERSION, RULES } from './funtico-triage/triage.js';
import { isEnabled } from './funtico.js';
import { antibotCheck, ANTIBOT } from './funtico-triage-antibot.js';
import { createTriageRooms, unconfiguredRooms } from './funtico-triage-rooms.js';

/** F12.6a: a partir de aquí, el envío de una carrera de sala se marca `late_send`. */
const ROOM_LATE_SEND_MS = 30 * 1000;

export const START_ROUTE = 'POST /run/start';
export const PRACTICE_ROUTE = 'POST /User/complete-practice';
export const DAILY_SUBMIT_ROUTE = 'POST /daily/submit';
export const DAILY_STATUS_ROUTE = 'GET /daily/status';
export const DAILY_RANKING_ROUTE = 'GET /daily/ranking';
export const WEEKLY_RANKING_ROUTE = 'GET /daily/weekly';
/** Etiqueta de la clave diaria: separa el espacio de semillas del día del de práctica (HMAC(sal, runId)). */
export const DUEL_CREATE_ROUTE = 'POST /duel/create';
export const DUEL_START_ROUTE = 'POST /duel/:id/start';
export const DUEL_SUBMIT_ROUTE = 'POST /duel/:id/submit';
export const DUEL_GET_ROUTE = 'GET /duel/:id';
const DUEL_ID_RE = /^[0-9a-f]{20}$/;
const DAILY_KEY_LABEL = 'funtico-triage/daily-seed/v1';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const LIMITS = Object.freeze({
  /** Desde run/start hasta que el envío deja de aceptarse: carrera (180 s) + carga/transiciones + red. */
  expiryMarginMs: 3 * 60 * 1000,
  /** Lo que el último toque puede pasarse de la hora del servidor transcurrida (relojes/latencias). */
  clockToleranceMs: 1000,
  maxOpenPerUser: 3,
  maxStartsPerHour: 30,
  maxOpenTotal: 5000,
  /** Mínimo de la sal (caracteres): menos es «sin sal». */
  minSaltChars: 32,
  /** F9.2: filas del ranking diario. */
  dailyTop: 10,
  /** F9.3: liga semanal: cuántas diarias suman y mínimo de diarias jugadas para clasificar; filas del top. */
  weeklyBestOf: 5,
  weeklyMinDays: 5,
  weeklyTop: 10,
  /** F9.4: vida de un duelo desde que se crea, y duelos que puede crear un jugador por hora. */
  duelTtlMs: 7 * 24 * 3600 * 1000,
  maxDuelsPerHour: 20,
  /** F9.2: días de `daily/<día>` que se conservan (la liga semanal solo lee la semana en curso). */
  dailyKeepDays: 14,
  /** F9.4: un duelo caducado se borra pasado este margen (las carreras abiertas ya habrán caducado). */
  duelPurgeGraceMs: 24 * 3600 * 1000,
});

const RUN_ID_RE = /^[0-9a-f]{32}$/;
const TAP_KEYS = ['t', 'est', 'obj', 'x', 'y'];
const HERE = dirname(fileURLToPath(import.meta.url));

/** Catálogo que trae el save-server (copia byte a byte de src/funtico/triage/catalog.json). */
export function loadServerCatalog() {
  return JSON.parse(readFileSync(join(HERE, 'funtico-triage', 'catalog.json'), 'utf8'));
}

/** Semilla de una carrera: HMAC-SHA256(sal, runId) en hex. Determinista, no se guarda. */
export function seedFor(salt, runId) {
  return createHmac('sha256', Buffer.from(salt, 'utf8')).update(runId, 'utf8').digest('hex');
}

/** F9.2: día UTC ('AAAA-MM-DD') de una hora en ms. */
export function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** F9.2: semilla del día = HMAC-SHA256(HMAC-SHA256(sal, etiqueta), 'daily:' + día). Nunca coincide con una de práctica. */
export function dailySeedFor(salt, day) {
  const key = createHmac('sha256', Buffer.from(salt, 'utf8')).update(DAILY_KEY_LABEL, 'utf8').digest();
  return createHmac('sha256', key).update(`daily:${day}`, 'utf8').digest('hex');
}

/** F9.4: semilla de un duelo = HMAC-SHA256(sal, 'duel:' + duelId). */
export function duelSeedFor(salt, duelId) {
  return createHmac('sha256', Buffer.from(salt, 'utf8')).update(`duel:${duelId}`, 'utf8').digest('hex');
}

/** F9.4: ganador de un duelo entre dos resultados ({ok, score, misses, endMs} o null): 'creator' | 'rival' | 'draw' | null. */
export function duelWinner(c, r) {
  const okC = !!c?.ok; const okR = !!r?.ok;
  if (!okC && !okR) return c || r ? 'draw' : null;
  if (okC !== okR) return okC ? 'creator' : 'rival';
  const d = r.score - c.score || c.misses - r.misses || c.endMs - r.endMs;
  return d > 0 ? 'rival' : d < 0 ? 'creator' : 'draw';
}

/** F9.2: orden del ranking diario: más puntos, menos fallos, menos tiempo, antes enviado. */
export function rankDaily(results) {
  return [...results].sort((a, b) => b.score - a.score || a.misses - b.misses || a.endMs - b.endMs || a.at - b.at);
}

/** F9.3: ¿entra la fila en los rankings? Fuera las perfectas repetidas (señal de bot que no rechaza). */
export function rankable(r) {
  return !(Array.isArray(r?.flags) && r.flags.includes('repeat_perfect'));
}

const DAY_MS = 24 * 3600 * 1000;
/** F9.3: los 7 días UTC ('AAAA-MM-DD', lunes→domingo) de la semana de una hora en ms. */
export function utcWeekDays(ms) {
  const d = new Date(Date.parse(`${utcDay(ms)}T00:00:00.000Z`));
  const monday = d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY_MS;
  return Array.from({ length: 7 }, (_, i) => utcDay(monday + i * DAY_MS));
}

/**
 * F9.3: liga semanal a partir de los resultados diarios de la semana (`{ [día]: filas }`, una fila por jugador y día).
 * Puntos = suma de las `bestOf` mejores; clasifica quien tenga al menos `minDays` diarias. Orden: puntos, menos fallos
 * (en las que suman), menos tiempo (ídem), userId. Devuelve todos (clasificados primero, con rank; el resto rank null).
 */
export function rankWeekly(resultsByDay, { bestOf = LIMITS.weeklyBestOf, minDays = LIMITS.weeklyMinDays } = {}) {
  const per = new Map();
  for (const rows of Object.values(resultsByDay)) {
    for (const r of rows) {
      if (!rankable(r) || !Number.isSafeInteger(r.userId) || !Number.isFinite(r.score)) continue;
      if (!per.has(r.userId)) per.set(r.userId, []);
      per.get(r.userId).push(r);
    }
  }
  const rows = [...per].map(([userId, list]) => {
    const best = rankDaily(list).slice(0, bestOf);
    const sum = (k) => best.reduce((a, x) => a + (Number.isFinite(x[k]) ? x[k] : 0), 0);
    return { userId, score: sum('score'), days: list.length, counted: best.length, misses: sum('misses'), endMs: sum('endMs'), qualified: list.length >= minDays };
  });
  const q = rows.filter((x) => x.qualified)
    .sort((a, b) => b.score - a.score || a.misses - b.misses || a.endMs - b.endMs || a.userId - b.userId)
    .map((x, i) => ({ rank: i + 1, ...x }));
  const rest = rows.filter((x) => !x.qualified).map((x) => ({ rank: null, ...x }));
  return [...q, ...rest];
}

const reject = (status, error) => ({ ok: false, status, error });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * GameEvents de CompletePractice → { header, taps } o null si la forma no vale.
 * GameEvents[0] = '{"triage":1,"catalog":"<catalogId>"}'; GameEvents[1..] = un toque por cadena, '{"t","est","obj","x","y"}'.
 */
export function parseGameEvents(events, maxTaps) {
  if (!Array.isArray(events) || events.length < 1 || events.length > maxTaps + 1) return null;
  let header;
  try { header = JSON.parse(events[0]); } catch { return null; }
  if (!isObj(header) || Object.keys(header).length !== 2 || !Number.isInteger(header.triage) || typeof header.catalog !== 'string') return null;
  const taps = [];
  for (const s of events.slice(1)) {
    let e;
    try { e = JSON.parse(s); } catch { return null; }
    if (!isObj(e) || Object.keys(e).length !== TAP_KEYS.length || !TAP_KEYS.every((k) => Object.hasOwn(e, k))) return null;
    if (!Number.isInteger(e.t) || !Number.isInteger(e.est) || typeof e.obj !== 'string' || e.obj.length > 128
      || typeof e.x !== 'number' || !Number.isFinite(e.x) || typeof e.y !== 'number' || !Number.isFinite(e.y)) return null;
    taps.push({ t: e.t, est: e.est, obj: e.obj, x: e.x, y: e.y });
  }
  return { header, taps };
}

/** Señales de bot que NO rechazan (quedan en el registro para revisar premios). */
function botFlags(score) {
  const hitTimes = score.stations.filter((s) => s.hit && s.kind !== 'relapse').map((s) => s.elapsedMs);
  const flags = [];
  if (hitTimes.length >= 4) {
    const mean = hitTimes.reduce((a, b) => a + b, 0) / hitTimes.length;
    const sd = Math.sqrt(hitTimes.reduce((a, b) => a + (b - mean) ** 2, 0) / hitTimes.length);
    if (sd < 80) flags.push('uniform_reaction');
    if (mean < 700) flags.push('fast_mean_reaction');
  }
  if (score.misses === 0 && score.hits === score.stations.length) flags.push('perfect_run');
  return flags;
}

/**
 * @param {object} o
 * @param {Record<string,string|undefined>} [o.env]
 * @param {string} [o.dataDir]     directorio de datos del save-server; se usa <dataDir>/funtico/triage
 * @param {() => number} [o.now]
 * @param {{warn:Function,error:Function}} [o.log]
 * @param {object} [o.catalog]     por defecto el de save-server/funtico-triage/
 * @param {Partial<typeof LIMITS>} [o.limits]
 * @returns {{ enabled: boolean, configured: boolean, local: Record<string,Function>, validators: Record<string,Function> }}
 */
export function createTriageRuns({ env = process.env, dataDir, now = () => Date.now(), log = console, catalog, limits = {} } = {}) {
  // Interruptor apagado: no se lee ninguna otra variable ni se toca el volumen (como el relay).
  if (!isEnabled(env.FUNTICO_ENABLED)) return { enabled: false, configured: false, local: {}, validators: {}, rooms: null };
  const L = { ...LIMITS, ...limits };
  // F9.2: semilla diaria, apagada por defecto. Apagada: ni rutas nuevas ni directorio nuevo (idéntico a F2.2).
  const dailyOn = isEnabled(env.FUNTICO_DAILY_ENABLED);
  // F9.4: duelos, apagados por defecto. Apagados: ni rutas ni directorio.
  const duelsOn = isEnabled(env.FUNTICO_DUELS_ENABLED);
  // F12.6a: salas de Funtico, apagadas por defecto. Apagadas: ni rutas ni directorio.
  const roomsOn = isEnabled(env.FUNTICO_ROOMS_ENABLED);
  const salt = typeof env.FUNTICO_SEED_SALT === 'string' ? env.FUNTICO_SEED_SALT : '';
  const unconfigured = salt.length < L.minSaltChars || salt !== salt.trim();
  let baseDir = null;
  if (!unconfigured && dataDir) {
    baseDir = join(dataDir, 'funtico', 'triage');
    try {
      mkdirSync(join(baseDir, 'open'), { recursive: true });
      mkdirSync(join(baseDir, 'runs'), { recursive: true });
      mkdirSync(join(baseDir, 'players'), { recursive: true });
      if (dailyOn) mkdirSync(join(baseDir, 'daily'), { recursive: true });
      if (duelsOn) mkdirSync(join(baseDir, 'duels'), { recursive: true });
      if (roomsOn) mkdirSync(join(baseDir, 'rooms'), { recursive: true });
    } catch { log.error('[funtico-triage] no se pudo crear el directorio de datos'); baseDir = null; }
  }
  if (unconfigured || !baseDir) {
    log.warn(unconfigured
      ? `[funtico-triage] FUNTICO_SEED_SALT falta o es corta (mínimo ${L.minSaltChars} caracteres): run/start y CompletePractice responden 503.`
      : '[funtico-triage] sin directorio de datos: run/start y CompletePractice responden 503.');
    const off = async () => reject(503, 'triage_unconfigured');
    const off503 = async () => ({ status: 503, body: { error: 'triage_unconfigured' } });
    const offRooms = roomsOn ? unconfiguredRooms() : null;
    return {
      enabled: true,
      configured: false,
      rooms: offRooms?.rooms ?? null,
      local: { [START_ROUTE]: off503, ...(dailyOn ? { [DAILY_SUBMIT_ROUTE]: off503, [DAILY_STATUS_ROUTE]: off503, [DAILY_RANKING_ROUTE]: off503, [WEEKLY_RANKING_ROUTE]: off503 } : {}), ...(duelsOn ? { [DUEL_CREATE_ROUTE]: off503, [DUEL_START_ROUTE]: off503, [DUEL_SUBMIT_ROUTE]: off503, [DUEL_GET_ROUTE]: off503 } : {}), ...(offRooms?.local ?? {}) },
      validators: { [PRACTICE_ROUTE]: off },
    };
  }

  const cat = catalog ?? loadServerCatalog();
  const catId = catalogId(cat);
  const durationMs = RULES.durationMs;
  const openDir = join(baseDir, 'open');
  const runsDir = join(baseDir, 'runs');
  const playersDir = join(baseDir, 'players');
  /** F8.1: historial mínimo por jugador (carreras aceptadas y perfectas) para marcar perfectas repetidas. */
  const playerFile = (userId) => join(playersDir, `${userId}.json`);
  function readPlayer(userId) {
    try { const p = JSON.parse(readFileSync(playerFile(userId), 'utf8')); return isObj(p) ? p : {}; } catch { return {}; }
  }
  function writePlayer(userId, p) {
    try { writeFileSync(playerFile(userId), JSON.stringify(p)); }
    catch { log.error('[funtico-triage] no se pudo guardar el historial de un jugador'); }
  }
  /** runId → { runId, userId, startedAt, expiresAt, catalog, v } */
  const open = new Map();
  /** userId → [hora de cada run/start de la última hora] (memoria: se pierde al reiniciar) */
  const starts = new Map();

  const openFile = (id) => join(openDir, `${id}.json`);
  const logFile = (id) => join(runsDir, `${id}.jsonl`);
  function logRun(id, entry) {
    try { appendFileSync(logFile(id), JSON.stringify({ at: new Date(now()).toISOString(), ...entry }) + '\n'); }
    catch { log.error('[funtico-triage] no se pudo escribir el registro de una carrera'); }
  }
  /** Registro entero de una carrera. Lanza si no está o si alguna línea no se puede leer. */
  const readRun = (id) => readFileSync(logFile(id), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  function readOpen(id) {
    try {
      const s = JSON.parse(readFileSync(openFile(id), 'utf8'));
      return isObj(s) && s.runId === id && Number.isSafeInteger(s.userId) ? s : null;
    } catch { return null; }
  }
  function isRoomRun(id) {
    if (!roomsOn) return false;
    try { return JSON.parse(readFileSync(logFile(id), 'utf8').split('\n', 1)[0]).mode === 'room'; } catch { return false; }
  }
  /** Cierra una carrera abierta. true solo para quien de verdad la borra (atómico entre peticiones y procesos). */
  function claim(id) {
    open.delete(id);
    try { unlinkSync(openFile(id)); return true; } catch { return false; }
  }
  function pruneExpired() {
    const t = now();
    for (const [id, s] of open) {
      if (s.expiresAt < t && claim(id)) logRun(id, { ev: 'expired', runId: id, userId: s.userId });
    }
  }

  // Al arrancar: recarga las carreras abiertas del volumen (sobreviven a un reinicio).
  for (const f of readdirSync(openDir)) {
    const id = f.endsWith('.json') ? f.slice(0, -5) : '';
    if (!RUN_ID_RE.test(id)) continue;
    const s = readOpen(id);
    if (s) open.set(id, s);
  }
  pruneExpired();

  async function start({ userId, bodyText = '' }) {
    if (dailyOn && isDailyBody(bodyText)) return startDaily(userId);
    if (bodyText && bodyText.trim() !== '' && bodyText.trim() !== '{}') return { status: 400, body: { error: 'unexpected_body' } };
    pruneExpired();
    const t = now();
    const recent = (starts.get(userId) ?? []).filter((x) => x > t - 3600 * 1000);
    if (recent.length >= L.maxStartsPerHour) return { status: 429, body: { error: 'rate_limited' } };
    let mine = 0;
    for (const s of open.values()) if (s.userId === userId && !s.mode) mine++;
    if (mine >= L.maxOpenPerUser) return { status: 429, body: { error: 'too_many_open_runs' } };
    if (open.size >= L.maxOpenTotal) return { status: 503, body: { error: 'busy' } };

    const runId = randomBytes(16).toString('hex');
    const seed = seedFor(salt, runId);
    const state = { runId, userId, startedAt: t, expiresAt: t + durationMs + L.expiryMarginMs, catalog: catId, v: RUN_VERSION };
    try {
      // tmp + rename: un fichero abierto a medias no se ve nunca
      const tmp = join(openDir, `.${runId}.tmp`);
      writeFileSync(tmp, JSON.stringify(state), { flag: 'wx' });
      renameSync(tmp, openFile(runId));
    } catch {
      log.error('[funtico-triage] no se pudo guardar una carrera nueva');
      return { status: 503, body: { error: 'storage_unavailable' } };
    }
    open.set(runId, state);
    recent.push(t);
    starts.set(userId, recent);
    if (starts.size > 50000) starts.delete(starts.keys().next().value);
    logRun(runId, { ev: 'start', runId, userId, seed, startedAt: new Date(t).toISOString(), expiresAt: new Date(state.expiresAt).toISOString(), catalog: catId, v: RUN_VERSION, durationMs });
    return {
      status: 200,
      body: { runId, seed, serverTime: t, v: RUN_VERSION, catalog: catId, catalogHash: cat.hash, durationS: durationMs / 1000, expiresAt: state.expiresAt },
    };
  }

  /** Validador de CompletePractice (payload ya descifrado y con forma comprobada por el relay). */
  async function validatePractice(payload, ctx) {
    const id = payload.RunId;
    const userId = ctx.userId;
    const t = Number.isFinite(ctx.now) ? ctx.now : now();
    if (!RUN_ID_RE.test(id)) return reject(404, 'run_unknown');
    const s = open.get(id) ?? readOpen(id);
    // F12.6a: las carreras de sala no viven en open/; aquí solo se las distingue de una ya cerrada
    if (!s && isRoomRun(id)) return reject(400, 'room_not_practice');
    if (!s) return reject(existsSync(logFile(id)) ? 409 : 404, existsSync(logFile(id)) ? 'run_closed' : 'run_unknown');
    if (s.userId !== userId) {
      // no la quema: el dueño la puede seguir enviando
      logRun(id, { ev: 'foreign_submit', runId: id, userId });
      return reject(403, 'run_not_owner');
    }
    // F9.2: una carrera diaria no vale como práctica (ni la quema: se puede enviar por /daily/submit)
    if (s.mode === 'daily') {
      logRun(id, { ev: 'daily_as_practice', runId: id, userId });
      return reject(400, 'daily_not_practice');
    }
    // F9.4: tampoco una de duelo
    if (s.mode) {
      logRun(id, { ev: 'mode_as_practice', mode: s.mode, runId: id, userId });
      return reject(400, 'duel_not_practice');
    }
    if (!claim(id)) return reject(409, 'run_closed');
    const r = replay(s, id, userId, payload.GameEvents, payload.Score, t, seedFor(salt, id));
    if (!r.ok) return r;
    // Lo que se firma y va a Funtico: la puntuación del servidor. `Collected` del cliente no pasa (no lo controla el
    // servidor); GameEvents va tal cual (cabecera + toques ya validados) como rastro en Funtico.
    return { ok: true, payload: { Score: r.score.score, RunId: id, GameEvents: payload.GameEvents } };
  }

  /** Replay de una carrera ya reclamada (práctica o diaria): toques, reloj, antibots y puntuación del servidor. */
  function replay(s, id, userId, gameEvents, clientScore, t, seed) {
    const verdict = (ok, extra) => logRun(id, { ev: 'verdict', runId: id, userId, ok, ...extra });
    const elapsed = t - s.startedAt;
    if (t > s.expiresAt) { verdict(false, { reason: 'run_expired', elapsedMs: elapsed }); return reject(410, 'run_expired'); }

    const parsed = parseGameEvents(gameEvents, 64);
    logRun(id, {
      ev: 'submit', runId: id, userId, elapsedMs: elapsed, clientScore,
      header: parsed?.header ?? null, taps: parsed?.taps ?? null, events: parsed ? undefined : (Array.isArray(gameEvents) ? gameEvents.length : null),
    });
    if (!parsed) { verdict(false, { reason: 'bad_events' }); return reject(400, 'bad_events'); }
    const { header, taps } = parsed;
    if (header.triage !== RUN_VERSION || header.catalog !== s.catalog || s.catalog !== catId || s.v !== RUN_VERSION) {
      verdict(false, { reason: 'catalog_mismatch', clientCatalog: header.catalog, serverCatalog: catId });
      return reject(409, 'catalog_mismatch');
    }

    const run = generateRun(seed, cat);
    const v = validateTaps(run, taps);
    if (!v.ok) {
      // El cliente avanzó de estación tras un toque que, con los bounds de ESTA semilla, no acierta.
      const reason = v.reason === 'wrong_station' && v.at > 0 && taps[v.at].est === taps[v.at - 1].est + 1
        ? 'hit_out_of_bounds' : `taps_${v.reason}`;
      verdict(false, { reason, at: v.at });
      return reject(422, reason);
    }
    const lastT = taps.length ? taps[taps.length - 1].t : 0;
    if (lastT > elapsed + L.clockToleranceMs) {
      verdict(false, { reason: 'time_ahead_of_server', lastTapMs: lastT, elapsedMs: elapsed });
      return reject(422, 'time_ahead_of_server');
    }

    // F8.1: antibots del replay (reacción inhumana repetida, toques al centro exacto): rechazo con código propio;
    // reacción rápida repetida pero humana → solo marca `fast_reaction` (abajo, en los flags del veredicto)
    const bot = antibotCheck(run, taps);
    if (!bot.ok) {
      verdict(false, { reason: bot.reason, at: bot.at, ...bot.detail });
      log.warn(`[funtico-triage] carrera rechazada por antibot: ${bot.reason}`);
      return reject(422, bot.reason);
    }

    const score = scoreRun(run, taps);
    const flags = [...botFlags(score), ...bot.flags];
    // F12.6a: hueco entre el último toque y el envío. En una sala no se rechaza (pudo cortarse la red), pero se marca si
    // llega mucho después de acabar la carrera: es tiempo de sobra para rehacer los toques fuera del juego
    const sendGapMs = elapsed - lastT;
    if (s.mode === 'room' && elapsed - (score.endMs ?? durationMs) > ROOM_LATE_SEND_MS) flags.push('late_send');
    // F8.1: perfectas repetidas del mismo jugador → marca (no bloquea), con el recuento en el veredicto
    const player = readPlayer(userId);
    const perfect = flags.includes('perfect_run');
    const prevPerfect = Number.isSafeInteger(player.perfect) ? player.perfect : 0;
    if (perfect && prevPerfect >= ANTIBOT.repeatPerfectMin) flags.push('repeat_perfect');
    writePlayer(userId, {
      accepted: (Number.isSafeInteger(player.accepted) ? player.accepted : 0) + 1,
      perfect: prevPerfect + (perfect ? 1 : 0),
      lastPerfectAt: perfect ? new Date(t).toISOString() : player.lastPerfectAt ?? null,
    });
    verdict(true, {
      score: score.score, raw: score.raw, hits: score.hits, misses: score.misses, completed: score.completed,
      endMs: score.endMs, leftoverBonus: score.leftoverBonus, clientScore,
      scoreMismatch: clientScore !== null && clientScore !== score.score, flags, perfectRuns: prevPerfect + (perfect ? 1 : 0),
      ...(s.mode === 'daily' ? { mode: 'daily', day: s.day } : {}),
      ...(s.mode === 'duel' ? { mode: 'duel', duelId: s.duelId, role: s.role } : {}),
      ...(s.mode === 'room' ? { mode: 'room', roomId: s.roomId, sendGapMs } : {}),
    });
    return { ok: true, score, flags, sendGapMs };
  }

  // ---- F9.2: semilla diaria (solo con FUNTICO_DAILY_ENABLED) ----
  const dailyDir = join(baseDir, 'daily');
  const dayDir = (day) => join(dailyDir, day);
  const attemptFile = (day, userId) => join(dayDir(day), `${userId}.json`);
  const resultsFile = (day) => join(dayDir(day), 'results.jsonl');
  function isDailyBody(bodyText) {
    let b;
    try { b = JSON.parse(bodyText); } catch { return false; }
    return isObj(b) && Object.keys(b).length === 1 && b.mode === 'daily';
  }
  function readAttempt(day, userId) {
    try { const a = JSON.parse(readFileSync(attemptFile(day, userId), 'utf8')); return isObj(a) ? a : null; } catch { return null; }
  }
  /** Filas validadas del día (una por jugador). `all` = también las que no entran en rankings (repeat_perfect). */
  /** día → { sig: 'mtime:size', rows } : results.jsonl solo se vuelve a parsear si cambió el fichero. */
  const resultsCache = new Map();
  function parseResults(day) {
    let sig;
    try { const st = statSync(resultsFile(day)); sig = `${st.mtimeMs}:${st.size}`; } catch { resultsCache.delete(day); return []; }
    const hit = resultsCache.get(day);
    if (hit && hit.sig === sig) return hit.rows;
    let text = '';
    try { text = readFileSync(resultsFile(day), 'utf8'); } catch { return []; }
    const seen = new Set();
    const rows = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      let r;
      try { r = JSON.parse(line); } catch { continue; }
      // una fila por jugador (el intento es único; por si acaso, vale la primera)
      if (!isObj(r) || !Number.isSafeInteger(r.userId) || seen.has(r.userId) || !Number.isFinite(r.score)) continue;
      seen.add(r.userId);
      rows.push(r);
    }
    resultsCache.set(day, { sig, rows });
    if (resultsCache.size > 16) resultsCache.delete(resultsCache.keys().next().value);
    return rows;
  }
  function readResults(day, { all = false } = {}) {
    return parseResults(day).filter((r) => all || rankable(r));
  }
  /** Borra `daily/<día>` de más de L.dailyKeepDays días (como mucho una vez por día UTC). */
  let dailyPurgedOn = '';
  function purgeDaily() {
    const t = now();
    const today = utcDay(t);
    if (dailyPurgedOn === today) return;
    dailyPurgedOn = today;
    const cutoff = utcDay(t - L.dailyKeepDays * DAY_MS);
    try {
      for (const name of readdirSync(dailyDir)) {
        if (DAY_RE.test(name) && name < cutoff) { rmSync(dayDir(name), { recursive: true, force: true }); resultsCache.delete(name); }
      }
    } catch { /* sin directorio o sin permisos: se reintenta mañana */ }
  }
  const nextResetMs = (t) => Date.parse(`${utcDay(t)}T00:00:00.000Z`) + 24 * 3600 * 1000;

  async function startDaily(userId) {
    pruneExpired();
    purgeDaily();
    const t = now();
    const day = utcDay(t);
    if (open.size >= L.maxOpenTotal) return { status: 503, body: { error: 'busy' } };
    const runId = randomBytes(16).toString('hex');
    const state = { runId, userId, startedAt: t, expiresAt: t + durationMs + L.expiryMarginMs, catalog: catId, v: RUN_VERSION, mode: 'daily', day };
    try {
      mkdirSync(dayDir(day), { recursive: true });
      // 'wx': de dos starts a la vez (o dos contenedores), solo uno crea el intento
      writeFileSync(attemptFile(day, userId), JSON.stringify({ runId, startedAt: t }), { flag: 'wx' });
    } catch (e) {
      if (e?.code === 'EEXIST') return { status: 400, body: { error: 'daily_already_played', message: 'Only one daily attempt per player and day (UTC).', day } };
      log.error('[funtico-triage] no se pudo guardar un intento diario');
      return { status: 503, body: { error: 'storage_unavailable' } };
    }
    try {
      const tmp = join(openDir, `.${runId}.tmp`);
      writeFileSync(tmp, JSON.stringify(state), { flag: 'wx' });
      renameSync(tmp, openFile(runId));
    } catch {
      try { unlinkSync(attemptFile(day, userId)); } catch { /* queda gastado */ }
      log.error('[funtico-triage] no se pudo guardar una carrera diaria');
      return { status: 503, body: { error: 'storage_unavailable' } };
    }
    open.set(runId, state);
    const seed = dailySeedFor(salt, day);
    logRun(runId, { ev: 'start', mode: 'daily', day, runId, userId, startedAt: new Date(t).toISOString(), expiresAt: new Date(state.expiresAt).toISOString(), catalog: catId, v: RUN_VERSION, durationMs });
    return {
      status: 200,
      body: { runId, seed, serverTime: t, v: RUN_VERSION, catalog: catId, catalogHash: cat.hash, durationS: durationMs / 1000, expiresAt: state.expiresAt, mode: 'daily', day },
    };
  }

  async function submitDaily({ userId, bodyText = '', now: reqNow }) {
    const t = Number.isFinite(reqNow) ? reqNow : now();
    let b;
    try { b = JSON.parse(bodyText); } catch { return { status: 400, body: { error: 'bad_body' } }; }
    if (!isObj(b) || Object.keys(b).length !== 2 || typeof b.runId !== 'string' || !Array.isArray(b.events)) return { status: 400, body: { error: 'bad_body' } };
    const id = b.runId;
    if (!RUN_ID_RE.test(id)) return { status: 404, body: { error: 'run_unknown' } };
    const s = open.get(id) ?? readOpen(id);
    if (!s) {
      // ya enviada (o caducada): ¿era el intento de hoy o de ayer de este jugador?
      for (const day of [utcDay(t), utcDay(t - 24 * 3600 * 1000)]) {
        if (readAttempt(day, userId)?.runId === id) return { status: 400, body: { error: 'daily_already_submitted', message: 'This daily attempt was already sent.', day } };
      }
      return { status: 404, body: { error: 'run_unknown' } };
    }
    if (s.mode !== 'daily' || !DAY_RE.test(s.day ?? '')) return { status: 400, body: { error: 'not_a_daily_run' } };
    if (s.userId !== userId) {
      logRun(id, { ev: 'foreign_submit', runId: id, userId });
      return { status: 403, body: { error: 'run_not_owner' } };
    }
    // F9.3: catálogo distinto → 409 SIN gastar el intento (antes de reclamar la carrera y sin replay)
    const header = parseGameEvents(b.events, 64)?.header;
    const serverChanged = s.catalog !== catId || s.v !== RUN_VERSION;
    if (serverChanged || (header && (header.triage !== RUN_VERSION || header.catalog !== s.catalog))) {
      logRun(id, { ev: 'daily_catalog_mismatch', runId: id, userId, clientCatalog: header?.catalog ?? null, serverCatalog: catId, released: serverChanged });
      if (serverChanged) {
        // la carrera ya no se puede validar con este catálogo: se cierra y se libera el intento del día
        if (claim(id) && readAttempt(s.day, userId)?.runId === id) {
          try { unlinkSync(attemptFile(s.day, userId)); } catch { /* sin intento que liberar */ }
        }
      }
      return { status: 409, body: { error: 'catalog_mismatch', attemptKept: true, retry: serverChanged ? 'start' : 'resubmit', day: s.day } };
    }
    if (!claim(id)) return { status: 400, body: { error: 'daily_already_submitted', message: 'This daily attempt was already sent.', day: s.day } };
    // F9.3: todo lo del envío va al día del START (s.day), no al de la hora de envío (cruce de las 00:00 UTC)
    const r = replay(s, id, userId, b.events, null, t, dailySeedFor(salt, s.day));
    if (!r.ok) return { status: r.status, body: { error: r.error } };
    const row = { userId, runId: id, score: r.score.score, hits: r.score.hits, misses: r.score.misses, endMs: r.score.endMs, completed: r.score.completed, flags: r.flags, at: t };
    try { appendFileSync(resultsFile(s.day), JSON.stringify(row) + '\n'); }
    catch { log.error('[funtico-triage] no se pudo guardar un resultado diario'); return { status: 503, body: { error: 'storage_unavailable' } }; }
    const ranked = rankDaily(readResults(s.day));
    const rank = ranked.findIndex((x) => x.userId === userId) + 1;
    // F9.3: una perfecta repetida queda guardada pero fuera del ranking: rank 0 y `ranked: false`
    return { status: 200, body: { day: s.day, score: row.score, hits: row.hits, misses: row.misses, rank, players: ranked.length, ...(rank ? {} : { ranked: false }) } };
  }

  async function dailyStatus({ userId, bodyText = '' }) {
    if (bodyText) return { status: 400, body: { error: 'unexpected_body' } };
    const t = now();
    const day = utcDay(t);
    const a = readAttempt(day, userId);
    const sent = !!a && readResults(day, { all: true }).some((x) => x.userId === userId);
    return { status: 200, body: { enabled: true, day, played: !!a, submitted: sent, resetsAt: nextResetMs(t) } };
  }

  async function dailyRanking({ userId, bodyText = '' }) {
    if (bodyText) return { status: 400, body: { error: 'unexpected_body' } };
    const day = utcDay(now());
    const ranked = rankDaily(readResults(day)).map((x, i) => ({ rank: i + 1, userId: x.userId, score: x.score, hits: x.hits, misses: x.misses, endMs: x.endMs }));
    return { status: 200, body: { day, players: ranked.length, top: ranked.slice(0, L.dailyTop), me: ranked.find((x) => x.userId === userId) ?? null } };
  }

  /** F9.3: liga semanal de la semana UTC en curso (lunes→domingo). Solo lectura, sin cuerpo ni query. */
  async function weeklyRanking({ userId, bodyText = '' }) {
    if (bodyText) return { status: 400, body: { error: 'unexpected_body' } };
    const t = now();
    const days = utcWeekDays(t);
    const byDay = {};
    for (const d of days) byDay[d] = readResults(d);
    const all = rankWeekly(byDay, { bestOf: L.weeklyBestOf, minDays: L.weeklyMinDays });
    const q = all.filter((x) => x.qualified);
    return {
      status: 200,
      body: {
        weekStart: days[0], weekEnd: days[6], bestOf: L.weeklyBestOf, minDays: L.weeklyMinDays,
        resetsAt: Date.parse(`${days[6]}T00:00:00.000Z`) + DAY_MS,
        players: q.length, top: q.slice(0, L.weeklyTop), me: all.find((x) => x.userId === userId) ?? null,
      },
    };
  }

  // ---- F9.4: duelos 1v1 asíncronos (solo con FUNTICO_DUELS_ENABLED) ----
  const duelsDir = join(baseDir, 'duels');
  const duelDir = (id) => join(duelsDir, id);
  const duelFile = (id) => join(duelDir(id), 'duel.json');
  const duelAttempt = (id, role) => join(duelDir(id), `${role}.json`);
  const duelResult = (id, role) => join(duelDir(id), `${role}.result.json`);
  /** userId → [hora de cada /duel/create de la última hora] */
  const duelCreates = new Map();
  const readJson = (f) => { try { const x = JSON.parse(readFileSync(f, 'utf8')); return isObj(x) ? x : null; } catch { return null; } };
  function readDuel(id) {
    if (!DUEL_ID_RE.test(id ?? '')) return null;
    const d = readJson(duelFile(id));
    return d && d.duelId === id && Number.isSafeInteger(d.creator) ? d : null;
  }
  const noDuel = { status: 404, body: { error: 'duel_unknown' } };
  /** Borra los duelos caducados hace más de L.duelPurgeGraceMs (como mucho una vez por hora). */
  let duelsPurgedAt = 0;
  function purgeDuels() {
    const t = now();
    if (t - duelsPurgedAt < 3600 * 1000 && duelsPurgedAt) return;
    duelsPurgedAt = t;
    try {
      for (const id of readdirSync(duelsDir)) {
        if (!DUEL_ID_RE.test(id)) continue;
        const d = readDuel(id);
        // sin duel.json legible: solo se borra si el directorio es viejo
        let expired = d ? d.expiresAt + L.duelPurgeGraceMs < t : false;
        if (!d) { try { expired = statSync(duelDir(id)).mtimeMs + L.duelTtlMs + L.duelPurgeGraceMs < t; } catch { /* nada */ } }
        if (expired) rmSync(duelDir(id), { recursive: true, force: true });
      }
    } catch { /* se reintenta en la próxima hora */ }
  }
  if (duelsOn) purgeDuels();
  if (dailyOn) purgeDaily();

  async function createDuel({ userId, bodyText = '' }) {
    if (bodyText && bodyText.trim() !== '' && bodyText.trim() !== '{}') return { status: 400, body: { error: 'unexpected_body' } };
    purgeDuels();
    const t = now();
    const recent = (duelCreates.get(userId) ?? []).filter((x) => x > t - 3600 * 1000);
    if (recent.length >= L.maxDuelsPerHour) return { status: 429, body: { error: 'rate_limited' } };
    const duelId = randomBytes(10).toString('hex');
    const d = { duelId, creator: userId, createdAt: t, expiresAt: t + L.duelTtlMs, catalog: catId, v: RUN_VERSION };
    try {
      mkdirSync(duelDir(duelId));
      writeFileSync(duelFile(duelId), JSON.stringify(d), { flag: 'wx' });
    } catch {
      log.error('[funtico-triage] no se pudo guardar un duelo nuevo');
      return { status: 503, body: { error: 'storage_unavailable' } };
    }
    recent.push(t);
    duelCreates.set(userId, recent);
    if (duelCreates.size > 50000) duelCreates.delete(duelCreates.keys().next().value);
    return { status: 200, body: { duelId, code: duelId, link: `?duel=${duelId}`, expiresAt: d.expiresAt } };
  }

  async function startDuel({ userId, bodyText = '', params = {} }) {
    if (bodyText && bodyText.trim() !== '' && bodyText.trim() !== '{}') return { status: 400, body: { error: 'unexpected_body' } };
    const d = readDuel(params.id);
    if (!d) return noDuel;
    pruneExpired();
    const t = now();
    if (t > d.expiresAt) return { status: 410, body: { error: 'duel_expired' } };
    const recent = (starts.get(userId) ?? []).filter((x) => x > t - 3600 * 1000);
    if (recent.length >= L.maxStartsPerHour) return { status: 429, body: { error: 'rate_limited' } };
    if (open.size >= L.maxOpenTotal) return { status: 503, body: { error: 'busy' } };
    const role = userId === d.creator ? 'creator' : 'rival';
    const runId = randomBytes(16).toString('hex');
    try {
      // 'wx': un intento por papel; el primer no-creador se queda el de rival y los demás quedan fuera
      writeFileSync(duelAttempt(d.duelId, role), JSON.stringify({ userId, runId, startedAt: t }), { flag: 'wx' });
    } catch (e) {
      if (e?.code !== 'EEXIST') { log.error('[funtico-triage] no se pudo guardar un intento de duelo'); return { status: 503, body: { error: 'storage_unavailable' } }; }
      const a = readJson(duelAttempt(d.duelId, role));
      if (role === 'rival' && a?.userId !== userId) return { status: 409, body: { error: 'duel_full', message: 'This duel already has two players.' } };
      return { status: 400, body: { error: 'duel_already_played', message: 'Only one attempt per player and duel.' } };
    }
    const state = { runId, userId, startedAt: t, expiresAt: t + durationMs + L.expiryMarginMs, catalog: catId, v: RUN_VERSION, mode: 'duel', duelId: d.duelId, role };
    try {
      const tmp = join(openDir, `.${runId}.tmp`);
      writeFileSync(tmp, JSON.stringify(state), { flag: 'wx' });
      renameSync(tmp, openFile(runId));
    } catch {
      try { unlinkSync(duelAttempt(d.duelId, role)); } catch { /* queda gastado */ }
      log.error('[funtico-triage] no se pudo guardar una carrera de duelo');
      return { status: 503, body: { error: 'storage_unavailable' } };
    }
    open.set(runId, state);
    recent.push(t);
    starts.set(userId, recent);
    if (starts.size > 50000) starts.delete(starts.keys().next().value);
    logRun(runId, { ev: 'start', mode: 'duel', duelId: d.duelId, role, runId, userId, startedAt: new Date(t).toISOString(), expiresAt: new Date(state.expiresAt).toISOString(), catalog: catId, v: RUN_VERSION, durationMs });
    return {
      status: 200,
      body: { runId, seed: duelSeedFor(salt, d.duelId), serverTime: t, v: RUN_VERSION, catalog: catId, catalogHash: cat.hash, durationS: durationMs / 1000, expiresAt: state.expiresAt, mode: 'duel', duelId: d.duelId, role },
    };
  }

  async function submitDuel({ userId, bodyText = '', now: reqNow, params = {} }) {
    const t = Number.isFinite(reqNow) ? reqNow : now();
    const d = readDuel(params.id);
    if (!d) return noDuel;
    let b;
    try { b = JSON.parse(bodyText); } catch { return { status: 400, body: { error: 'bad_body' } }; }
    if (!isObj(b) || Object.keys(b).length !== 2 || typeof b.runId !== 'string' || !Array.isArray(b.events)) return { status: 400, body: { error: 'bad_body' } };
    const id = b.runId;
    if (!RUN_ID_RE.test(id)) return { status: 404, body: { error: 'run_unknown' } };
    const s = open.get(id) ?? readOpen(id);
    if (!s) {
      for (const role of ['creator', 'rival']) {
        const a = readJson(duelAttempt(d.duelId, role));
        if (a?.runId === id && a.userId === userId) return { status: 400, body: { error: 'duel_already_submitted' } };
      }
      return { status: 404, body: { error: 'run_unknown' } };
    }
    if (s.mode !== 'duel' || s.duelId !== d.duelId) return { status: 400, body: { error: 'not_a_duel_run' } };
    if (s.userId !== userId) {
      logRun(id, { ev: 'foreign_submit', runId: id, userId });
      return { status: 403, body: { error: 'run_not_owner' } };
    }
    // F9.4: pasado expiresAt el duelo no admite más envíos (no se reclama la carrera: caduca sola)
    if (t > d.expiresAt) return { status: 410, body: { error: 'duel_expired' } };
    // como la diaria (F9.3): catálogo distinto → 409 sin replay; si cambió el del servidor, se libera el intento
    const header = parseGameEvents(b.events, 64)?.header;
    const serverChanged = s.catalog !== catId || s.v !== RUN_VERSION;
    if (serverChanged || (header && (header.triage !== RUN_VERSION || header.catalog !== s.catalog))) {
      logRun(id, { ev: 'duel_catalog_mismatch', runId: id, userId, clientCatalog: header?.catalog ?? null, serverCatalog: catId, released: serverChanged });
      if (serverChanged && claim(id) && readJson(duelAttempt(d.duelId, s.role))?.runId === id) {
        try { unlinkSync(duelAttempt(d.duelId, s.role)); } catch { /* sin intento que liberar */ }
      }
      return { status: 409, body: { error: 'catalog_mismatch', retry: serverChanged ? 'start' : 'resubmit' } };
    }
    if (!claim(id)) return { status: 400, body: { error: 'duel_already_submitted' } };
    const r = replay(s, id, userId, b.events, null, t, duelSeedFor(salt, d.duelId));
    const row = r.ok
      ? { ok: true, userId, runId: id, score: r.score.score, hits: r.score.hits, misses: r.score.misses, endMs: r.score.endMs, completed: r.score.completed, flags: r.flags, at: t }
      : { ok: false, userId, runId: id, reason: r.error, at: t };
    try { writeFileSync(duelResult(d.duelId, s.role), JSON.stringify(row), { flag: 'wx' }); }
    catch { log.error('[funtico-triage] no se pudo guardar un resultado de duelo'); return { status: 503, body: { error: 'storage_unavailable' } }; }
    if (!r.ok) return { status: r.status, body: { error: r.error } };
    return { status: 200, body: { duelId: d.duelId, role: s.role, score: row.score, hits: row.hits, misses: row.misses, endMs: row.endMs, ...duelView(d, userId, t) } };
  }

  /** Estado público del duelo (las puntuaciones solo cuando está resuelto; la propia, siempre). */
  function duelView(d, userId, t) {
    const res = { creator: readJson(duelResult(d.duelId, 'creator')), rival: readJson(duelResult(d.duelId, 'rival')) };
    const att = { creator: readJson(duelAttempt(d.duelId, 'creator')), rival: readJson(duelAttempt(d.duelId, 'rival')) };
    const expired = t > d.expiresAt;
    const resolved = (!!res.creator && !!res.rival) || (expired && (!!res.creator || !!res.rival));
    const side = (role) => {
      const r = res[role];
      const uid = role === 'creator' ? d.creator : att.rival?.userId ?? null;
      const out = { userId: uid, played: !!att[role], submitted: !!r };
      if (r && (resolved || uid === userId)) Object.assign(out, r.ok ? { ok: true, score: r.score, hits: r.hits, misses: r.misses, endMs: r.endMs } : { ok: false });
      return out;
    };
    const winner = resolved ? duelWinner(res.creator, res.rival) : null;
    return {
      status: resolved ? 'finished' : expired ? 'expired' : 'open',
      createdAt: d.createdAt, expiresAt: d.expiresAt,
      creator: side('creator'), rival: side('rival'),
      winner, ...(winner && winner !== 'draw' ? { winnerUserId: winner === 'creator' ? d.creator : att.rival?.userId ?? null } : {}),
      you: userId === d.creator ? 'creator' : att.rival?.userId === userId ? 'rival' : null,
    };
  }

  async function getDuel({ userId, bodyText = '', params = {} }) {
    if (bodyText) return { status: 400, body: { error: 'unexpected_body' } };
    const d = readDuel(params.id);
    if (!d) return noDuel;
    return { status: 200, body: { duelId: d.duelId, ...duelView(d, userId, now()) } };
  }

  const local = { [START_ROUTE]: start };
  if (dailyOn) Object.assign(local, { [DAILY_SUBMIT_ROUTE]: submitDaily, [DAILY_STATUS_ROUTE]: dailyStatus, [DAILY_RANKING_ROUTE]: dailyRanking, [WEEKLY_RANKING_ROUTE]: weeklyRanking });
  if (duelsOn) Object.assign(local, { [DUEL_CREATE_ROUTE]: createDuel, [DUEL_START_ROUTE]: startDuel, [DUEL_SUBMIT_ROUTE]: submitDuel, [DUEL_GET_ROUTE]: getDuel });
  const triageRooms = roomsOn ? createTriageRooms({
    dir: join(baseDir, 'rooms'), salt, now, log, catId, catHash: cat.hash, version: RUN_VERSION, durationMs, expiryMarginMs: L.expiryMarginMs,
    maxTaps: 64, replay, parseEvents: parseGameEvents, logRun, readRun,
  }) : null;
  if (triageRooms) Object.assign(local, triageRooms.local);
  return { enabled: true, configured: true, daily: dailyOn, duels: duelsOn, rooms: triageRooms?.rooms ?? null, local, validators: { [PRACTICE_ROUTE]: validatePractice }, catalogId: catId };
}
