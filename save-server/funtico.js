// F2.1 (plan FUNTICO_ADVENTURE): relay del build Funtico hacia la API de juegos de Funtico. Lo monta index.js en
// /funtico (desde fuera: https://funtico.adventure.adrianzero.com/save-api/funtico/... vía nginx, mismo origen que el
// juego, sin CORS nuevo). Sin framework, como stats-routes.js: petición → { status, body, contentType }.
//
// - Interruptor FUNTICO_ENABLED (apagado por defecto): apagado, TODO /funtico/* es 404 y no se lee nada más.
// - Encendido: FUNTICO_ENV (staging|production), FUNTICO_PUBLIC_KEY, FUNTICO_PRIVATE_KEY (la real, solo en la config de
//   Dokku) y FUNTICO_CLIENT_PAD_KEY (relleno PÚBLICO del cliente; por defecto el de src/funtico/FunticoBridge.ts).
//   Claves ausentes o inválidas → 503 en todas las rutas y un único aviso en el log, sin el valor.
// - Lista blanca método+ruta (ROUTES): lo demás es 404 sin salir a la red. Lecturas: se reenvían con el
//   `Authorization` del jugador y la X-User-Key pública de la config. Envíos firmados: se comprueba la firma y se
//   descifra con el relleno, se valida la forma (y el validador enganchado, F2.2) y se re-cifra/firma con la real.
// - Nunca calcula ni devuelve X-Server-Key, nunca copia cabeceras de Funtico al cliente, el host no lo elige el
//   cliente, y ni las claves ni los cuerpos descifrados van a los logs. Timeout o red caída → 502 genérico.
// - F12.6a: salas (ROOM_ROUTES) solo con FUNTICO_ROOMS_ENABLED (apagado por defecto: 404 como cualquier ruta que no está).
// - F12.8: mochila (ITEM_ROUTES, solo lectura) solo con FUNTICO_ITEMS_ENABLED (apagado por defecto: 404).
// - F12.11: objetivo de comunidad ('/community/*', funtico-community.js) solo con FUNTICO_COMMUNITY_ENABLED y
//   FUNTICO_COMMUNITY_CHAIN (apagado por defecto: 404).
// - F12.9b: expedientes con candado ('/cases', funtico-cases.js) solo con FUNTICO_CASES_ENABLED, FUNTICO_CASES_ITEM y
//   FUNTICO_CASES_ITEM_COUNT (apagado por defecto: 404). Lee la mochila por su cuenta: no necesita FUNTICO_ITEMS_ENABLED.
// Ver docs/progreso/F2.1.md.
import { mkdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { encrypt, decrypt, hmacSha256, verifyHmac, practiceKey, attemptKey, sessionKey, signKey } from './funtico-crypto.js';
import { createCommunity } from './funtico-community.js';
import { VERIFY_MS, createCases } from './funtico-cases.js';

/**
 * Relleno público que el cliente pasa al SDK como `privateGameKey` (`FUNTICO_PLACEHOLDER` del puente). NO es secreto:
 * va en el bundle. Solo sirve para que el SDK arranque y cifre algo que este relay sabe deshacer.
 */
export const DEFAULT_CLIENT_PAD_KEY = 'public-placeholder-not-a-secret-zeroadventure';

/** URL base de la API de juegos por entorno (la misma que pone el SDK cuando no hay `apiBaseUrl`). */
export const FUNTICO_API_BASE = Object.freeze({
  staging: 'https://funtico-sdk-staging.azurewebsites.net',
  production: 'https://funtico-sdk.azurewebsites.net',
});

export const MAX_BODY_BYTES = 64 * 1024;
const MAX_UPSTREAM_BYTES = 512 * 1024;
const MAX_EVENTS = 2000;
const MAX_EVENT_CHARS = 2048;
const ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const BEARER_RE = /^Bearer [A-Za-z0-9._~+/=-]{1,8192}$/;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NOT_FOUND = Object.freeze({ status: 404, body: '404 Not Found', contentType: 'text/plain; charset=UTF-8' });
const json = (status, body) => ({ status, body: JSON.stringify(body), contentType: 'application/json' });

export function isEnabled(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());
}

/**
 * Las reglas de `FunticoSDK.validateConfig` (sin formato fijo: el SDK avisa de que hay claves de más de un formato).
 * Devuelve null si vale o el motivo SIN los valores.
 */
export function keyProblem(publicKey, privateKey, label = 'FUNTICO_PRIVATE_KEY') {
  if (typeof publicKey !== 'string' || publicKey.length === 0) return 'FUNTICO_PUBLIC_KEY falta o está vacía';
  if (typeof privateKey !== 'string' || privateKey.length === 0) return `${label} falta o está vacía`;
  if (publicKey !== publicKey.trim()) return 'FUNTICO_PUBLIC_KEY tiene espacios o saltos de línea alrededor';
  if (privateKey !== privateKey.trim()) return `${label} tiene espacios o saltos de línea alrededor`;
  // ≥ 8 lo exige el SDK; aquí además hace falta algo después del carácter 8 para la clave de firma.
  if (privateKey.length < 9) return `${label} es demasiado corta (${privateKey.length} caracteres)`;
  if (privateKey === publicKey) return `${label} es igual que FUNTICO_PUBLIC_KEY`;
  if (privateKey.includes(publicKey) || publicKey.includes(privateKey)) return `${label} y FUNTICO_PUBLIC_KEY se solapan`;
  if (Buffer.byteLength(privateKey.substring(0, 8)) !== 8 || Buffer.byteLength(privateKey.slice(-8)) !== 8) {
    return `${label} tiene caracteres no ASCII en los extremos`;
  }
  return null;
}

/** Lee la config SOLO si el interruptor está encendido. → { enabled:false } | { enabled, ok, config? , reason? } */
export function loadFunticoConfig(env = process.env) {
  if (!isEnabled(env.FUNTICO_ENABLED)) return { enabled: false };
  const envName = String(env.FUNTICO_ENV ?? 'staging').trim().toLowerCase();
  const apiBase = FUNTICO_API_BASE[envName === 'prod' ? 'production' : envName];
  if (!apiBase) return { enabled: true, ok: false, reason: 'FUNTICO_ENV no es staging ni production' };
  const publicKey = env.FUNTICO_PUBLIC_KEY;
  const privateKey = env.FUNTICO_PRIVATE_KEY;
  const padKey = env.FUNTICO_CLIENT_PAD_KEY || DEFAULT_CLIENT_PAD_KEY;
  const bad = keyProblem(publicKey, privateKey) || keyProblem(publicKey, padKey, 'FUNTICO_CLIENT_PAD_KEY');
  if (bad) return { enabled: true, ok: false, reason: bad };
  if (padKey === privateKey) return { enabled: true, ok: false, reason: 'FUNTICO_CLIENT_PAD_KEY es igual que FUNTICO_PRIVATE_KEY' };
  return { enabled: true, ok: true, config: { env: envName === 'prod' ? 'production' : envName, apiBase, publicKey, privateKey, padKey } };
}

// ─── Lista blanca (derivada de los métodos del SDK que usa src/funtico/FunticoBridge.ts) ───
// kind: read = reenvío tal cual · sessions = reenvío y re-cifrado de las sesiones guardadas de la respuesta ·
// signed = descifrar con relleno, validar, re-cifrar/firmar con la real.
export const ROUTES = Object.freeze({
  'POST /Auth/funtico-auth': { kind: 'read', body: 'auth', auth: false },           // Initialize / Authentication
  'GET /User/get-full-data': { kind: 'read' },                                         // GetUserData
  'GET /User/get-balance': { kind: 'read' },                                           // GetBalance
  'GET /User/vouchers': { kind: 'read' },                                              // GetVouchers
  'GET /HallOfFame/global': { kind: 'read', query: ['page', 'limit', 'gameMode'] },     // GetHallOfFame(Global)
  'GET /HallOfFame/monthly': { kind: 'read', query: ['page', 'limit', 'gameMode'] },    // GetHallOfFame(Monthly)
  'GET /Campaign/availability': { kind: 'read', auth: false },                         // GetCampaignAvailability
  'GET /Campaign/levels': { kind: 'read' },                                            // GetCampaignLevels
  'POST /Campaign/start-level': { kind: 'read', query: ['levelId'] },                  // StartCampaignLevel
  'GET /Session/any-unfinished-sessions': { kind: 'sessions' },                        // UserHasUnfinishedSession_Client
  'GET /Session/reconnect-to-session': { kind: 'sessions', query: ['id'] },            // ReconnectToUnfinishedSession_Client
  'POST /User/complete-practice': { kind: 'signed' },                                  // CompletePractice
  'POST /Campaign/complete-level': { kind: 'signed' },                                 // CompleteCampaignLevel
  'POST /Session/create-session': { kind: 'signed' },                                  // CreateSession_Client
  'POST /Session/update-session': { kind: 'signed' },                                  // UpdateSession_Client
});

// F12.8: la mochila del jugador, SOLO lectura y solo los ítems de este juego (sin `all`), con FUNTICO_ITEMS_ENABLED.
export const ITEM_ROUTES = Object.freeze({
  'GET /Inventory': { kind: 'read' },                                                  // GetInventory
});

// F12.6a: salas. Aparte de ROUTES porque solo existen con FUNTICO_ROOMS_ENABLED. `query` = nombre → forma; todos son
// obligatorios salvo los de `optional`. kind: read = reenvío · join/start/end = además pasan por funtico-triage-rooms.js.
const isId = (v) => ID_RE.test(v);
const isUuid = (v) => UUID_RE.test(v);
const oneOf = (...xs) => (v) => xs.includes(v);
export const ROOM_ROUTES = Object.freeze({
  'GET /Rooms/tiers': { kind: 'read', query: {} },                                                  // GetTiers
  'GET /Rooms/get-rooms': { kind: 'read', query: { roomType: oneOf('0'), limit: (v) => /^[1-9]\d?$/.test(v) } }, // GetRooms(0, ≤ 99)
  'GET /Rooms/get-room': { kind: 'read', query: { roomId: isUuid } },                                // GetRoom, GetPrizePoolDistribution
  'GET /Rooms/pre-paid': { kind: 'read', query: {} },                                               // GetPrePaid
  'GET /Rooms/leaders': { kind: 'read', query: { eventId: isUuid, session_or_match_id: isId, matchId: isId }, optional: ['matchId'] }, // GetLeaderboard
  'GET /Rooms/get-history': { kind: 'read', query: { sessionId: isId, withEvent: oneOf('true', 'false') } }, // GetLeaderboard
  'POST /Rooms/join-room': { kind: 'join', query: { idempotencyKey: isId, getLobbyQuote: oneOf('true') } },  // JoinRoom
  'POST /Rooms/start-room-sp': { kind: 'start', query: { eventId: isUuid, sessionOrMatchId: isId, isLobby: oneOf('true', 'false') } }, // StartRoomSP
  'POST /Rooms/end-room-sp': { kind: 'end', query: { eventId: isUuid, gameSessionIrOrMatchId: isId } },      // EndRoomSP
});

class Reject extends Error {
  constructor(status, error) { super(error); this.status = status; this.error = error; }
}
const bad = (error = 'Invalid body') => new Reject(400, error);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const onlyKeys = (o, allowed) => Object.keys(o).every((k) => allowed.includes(k));
const int32 = (n) => Number.isInteger(n) && n >= -2147483648 && n <= 2147483647;

function checkEvents(ev) {
  if (ev === undefined) return;
  if (!Array.isArray(ev) || ev.length > MAX_EVENTS || !ev.every((e) => typeof e === 'string' && e.length <= MAX_EVENT_CHARS)) {
    throw bad('Invalid GameEvents');
  }
}

/** Forma del texto que cifra `CompletePractice`. */
function checkPracticePayload(p) {
  if (!isObj(p) || !onlyKeys(p, ['Score', 'RunId', 'Collected', 'GameEvents'])) throw bad('Invalid payload');
  if (!int32(p.Score)) throw bad('Invalid Score');
  if (typeof p.RunId !== 'string' || !ID_RE.test(p.RunId)) throw bad('Invalid RunId');
  if (p.Collected !== undefined) {
    if (!isObj(p.Collected) || Object.keys(p.Collected).length > 64) throw bad('Invalid Collected');
    for (const [k, v] of Object.entries(p.Collected)) if (!ID_RE.test(k) || !Number.isInteger(v) || v <= 0 || v > 1e6) throw bad('Invalid Collected');
  }
  checkEvents(p.GameEvents);
}

/** Forma del texto que cifra `CompleteCampaignLevel` (mismas reglas de métricas que el SDK). */
function checkCampaignPayload(p, attemptId) {
  if (!isObj(p) || !onlyKeys(p, ['AttemptId', 'LevelId', 'Metrics', 'GameEvents'])) throw bad('Invalid payload');
  if (p.AttemptId !== attemptId) throw bad('AttemptId mismatch');
  if (typeof p.LevelId !== 'string' || !ID_RE.test(p.LevelId)) throw bad('Invalid LevelId');
  if (!isObj(p.Metrics)) throw bad('Invalid Metrics');
  const m = Object.entries(p.Metrics);
  if (m.length < 1 || m.length > 32) throw bad('Invalid Metrics');
  for (const [k, v] of m) if (k.length < 1 || k.length > 64 || typeof v !== 'number' || !Number.isFinite(v)) throw bad('Invalid Metrics');
  checkEvents(p.GameEvents);
}

/** Forma del texto que cifra `EndRoomSP`. `Collected` y `Ip` se admiten (los pone el SDK) pero no se reenvían. */
function checkRoomPayload(p) {
  if (!isObj(p) || !onlyKeys(p, ['Score', 'UserId', 'Ip', 'GameEvents', 'Collected'])) throw bad('Invalid payload');
  if (!int32(p.Score)) throw bad('Invalid Score');
  checkEvents(p.GameEvents);
}

/**
 * Cuerpo de `JoinRoom` (sin contraseña ni comunidad, y con el vale decidido por el cliente) más lo que el jugador
 * confirmó: `EntryFee` y `Currency` (tipo de `ticket`). Sin esos dos datos no se paga nada; a Funtico no se reenvían.
 */
function checkJoinBody(b) {
  if (!isObj(b) || !onlyKeys(b, ['tournamentId', 'communityId', 'password', 'UseVoucher', 'EntryFee', 'Currency'])) throw bad();
  if (!Number.isFinite(b.EntryFee) || b.EntryFee < 0 || ![0, 1].includes(b.Currency)) throw bad('fee_required');
  if (typeof b.tournamentId !== 'string' || !UUID_RE.test(b.tournamentId)) throw bad('Invalid tournamentId');
  if (b.communityId !== null || b.password !== '' || typeof b.UseVoucher !== 'boolean') throw bad();
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { throw bad('Invalid JSON'); }
}

function decryptOr400(data, key) {
  try { return decrypt(data, key); } catch { throw bad('Invalid payload'); }
}

const tokenHash = (auth) => createHash('sha256').update(auth).digest('hex');

/**
 * @param {object} o
 * @param {Record<string,string|undefined>} [o.env]       process.env (o uno de prueba)
 * @param {typeof fetch} [o.fetch]                       inyectable para tests
 * @param {string} [o.dataDir]                           directorio de datos del save-server; se usa <dataDir>/funtico
 * @param {Record<string,Function>} [o.validators]       'POST /User/complete-practice' → (payload, ctx) (F2.2)
 * @param {Record<string,Function>} [o.local]            rutas propias del save-server (F2.2: 'POST /run/start'), con el
 *                                                       jugador ya identificado: ({ userId, bodyText, now }) → { status, body }
 * @param {object|null} [o.rooms]                        F12.6a: `createTriageRuns().rooms`; solo con FUNTICO_ROOMS_ENABLED
 * @param {Function|null} [o.verifyPurchase]              F12.9b: comprueba en Funtico la compra de un expediente (contrato en funtico-cases.js); hoy no hay
 * @param {{warn:Function,error:Function}} [o.log]
 * @param {number} [o.timeoutMs]
 * @returns {(req:{method:string,path:string,search?:string,headers?:Record<string,string|undefined>,bodyText?:string}) => Promise<{status:number,body:string,contentType:string}>}
 */
export function createFunticoRelay({ env = process.env, fetch: fetchImpl = globalThis.fetch, dataDir, validators = {}, local = {}, rooms = null, verifyPurchase = null, log = console, timeoutMs = 10000, now = () => Date.now() } = {}) {
  const loaded = loadFunticoConfig(env);
  if (!loaded.enabled) {
    const off = async () => NOT_FOUND;
    off.enabled = false;
    return off;
  }
  let funticoDir = null;
  if (dataDir) {
    funticoDir = join(dataDir, 'funtico');
    try { mkdirSync(funticoDir, { recursive: true }); } catch { log.error('[funtico] no se pudo crear el directorio de datos'); funticoDir = null; }
  }
  if (!loaded.ok) {
    log.warn(`[funtico] FUNTICO_ENABLED está encendido pero la configuración no vale: ${loaded.reason}. Todas las rutas /funtico responden 503.`);
    const unavailable = async () => json(503, { error: 'Funtico relay not configured' });
    unavailable.enabled = true;
    return unavailable;
  }
  const cfg = loaded.config;
  const roomsOn = isEnabled(env.FUNTICO_ROOMS_ENABLED);
  const routes = isEnabled(env.FUNTICO_ITEMS_ENABLED) ? { ...ROUTES, ...ITEM_ROUTES } : ROUTES;
  const community = isEnabled(env.FUNTICO_COMMUNITY_ENABLED)
    ? createCommunity({ chain: String(env.FUNTICO_COMMUNITY_CHAIN ?? '').trim(), env: cfg.env, privateKey: cfg.privateKey, dir: funticoDir, log })
    : null;
  const cases = isEnabled(env.FUNTICO_CASES_ENABLED)
    ? createCases({ itemId: env.FUNTICO_CASES_ITEM, itemCount: env.FUNTICO_CASES_ITEM_COUNT, env: cfg.env, dir: funticoDir, verifyPurchase, verifyMs: Math.min(timeoutMs, VERIFY_MS), log, now })
    : null;
  // Rutas nuestras que preguntan a Funtico con el token del jugador (F12.11, F12.9b)
  const sharedRoutes = {
    ...(community ? { 'GET /community/goal': community.goal, 'POST /community/contribute': community.contribute } : {}),
    ...(cases ? { 'GET /cases': cases.list, 'POST /cases/needs': cases.needs, 'POST /cases/open': cases.open, 'POST /cases/reserve': cases.reserve, 'POST /cases/release': cases.release } : {}),
  };
  const userCache = new Map(); // sha256(Authorization) → { userId, exp }
  const sessions = new Map();  // Id de la sesión guardada → { sessionId, userId }

  const remember = (map, k, v, max = 10000) => { map.delete(k); map.set(k, v); if (map.size > max) map.delete(map.keys().next().value); };

  function record(route, status) {
    if (!funticoDir) return;
    try { appendFileSync(join(funticoDir, 'signed.jsonl'), JSON.stringify({ t: new Date(now()).toISOString(), route, status }) + '\n'); }
    catch { log.error('[funtico] no se pudo escribir el registro de envíos'); }
  }

  /** Única salida a la red: host fijo de la config, cabeceras construidas aquí (nunca X-Server-Key). */
  async function upstream(method, path, search, auth, bodyText) {
    const headers = { 'X-User-Key': cfg.publicKey };
    if (auth) headers.Authorization = auth;
    if (bodyText !== undefined) headers['Content-Type'] = 'application/json';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${cfg.apiBase}${path}${search}`, { method, headers, body: bodyText, signal: ctrl.signal, redirect: 'error' });
      const text = await res.text();
      if (text.length > MAX_UPSTREAM_BYTES) throw new Error('upstream too large');
      return { status: res.status, text, contentType: /json/i.test(res.headers?.get?.('content-type') || '') ? 'application/json' : 'text/plain; charset=UTF-8' };
    } catch (err) {
      log.error(`[funtico] fallo hacia Funtico en ${method} ${path}: ${err?.name === 'AbortError' ? 'timeout' : 'red'}`);
      throw new Reject(502, 'Upstream unavailable');
    } finally {
      clearTimeout(timer);
    }
  }

  /** UserId del dueño del token, preguntado a Funtico con ese mismo token (no se fía de lo que diga el cliente). */
  async function userIdFor(auth) {
    if (!auth) throw new Reject(401, 'Unauthorized');
    const k = tokenHash(auth);
    const hit = userCache.get(k);
    if (hit && hit.exp > now()) return hit.userId;
    const r = await upstream('GET', '/User/get-full-data', '', auth);
    if (r.status === 401 || r.status === 403) throw new Reject(r.status, 'Unauthorized');
    if (r.status < 200 || r.status >= 300) throw new Reject(502, 'Upstream unavailable');
    let userId;
    try { userId = JSON.parse(r.text)?.UserId; } catch { /* abajo */ }
    if (!Number.isSafeInteger(userId) || userId < 0) throw new Reject(502, 'Upstream unavailable');
    remember(userCache, k, { userId, exp: now() + 5 * 60 * 1000 });
    return userId;
  }

  /** Sesión guardada de Funtico (cifrada con la real) → la misma cifrada con el relleno, para el SDK del cliente. */
  function toClientSession(s, userId) {
    if (!isObj(s) || typeof s.SessionId !== 'string') return s;
    if (typeof s.Id === 'string' && ID_RE.test(s.Id)) remember(sessions, s.Id, { sessionId: s.SessionId, userId });
    if (typeof s.Data !== 'string') return s;
    let plain;
    try { plain = decrypt(s.Data, sessionKey(userId, cfg.privateKey)); } catch { return { ...s, Data: '', Hash: '' }; }
    const Data = encrypt(plain, sessionKey(userId, cfg.padKey));
    return { ...s, Data, Hash: hmacSha256(Data, s.SessionId) };
  }

  async function runValidator(routeKey, payload, ctx) {
    const v = validators[routeKey];
    if (typeof v !== 'function') return payload;
    let r;
    try { r = await v(payload, ctx); } catch { log.error(`[funtico] el validador de ${routeKey} lanzó`); throw new Reject(500, 'Validation failed'); }
    if (r === undefined || r === true) return payload;
    if (r === false) throw bad('Rejected');
    // 4xx (o 503: validador sin configurar, p. ej. F2.2 sin FUNTICO_SEED_SALT); cualquier otro estado → 400
    if (isObj(r) && r.ok === false) throw new Reject(Number.isInteger(r.status) && ((r.status >= 400 && r.status < 500) || r.status === 503) ? r.status : 400, typeof r.error === 'string' ? r.error : 'Rejected');
    if (isObj(r) && r.ok === true) return r.payload === undefined ? payload : r.payload;
    throw new Reject(500, 'Validation failed');
  }

  /** Envíos firmados: devuelve el cuerpo a mandar a Funtico, ya con la clave real. */
  const signed = {
    async 'POST /User/complete-practice'(body, auth, routeKey) {
      if (!isObj(body) || !onlyKeys(body, ['Data', 'Hash']) || typeof body.Data !== 'string') throw bad();
      if (!verifyHmac(body.Data, signKey(cfg.padKey), body.Hash)) throw bad('Bad signature');
      const userId = await userIdFor(auth);
      const payload = parseJson(decryptOr400(body.Data, practiceKey(userId, cfg.padKey)));
      checkPracticePayload(payload);
      const out = await runValidator(routeKey, payload, { route: routeKey, userId, now: now() });
      checkPracticePayload(out);
      const Data = encrypt(JSON.stringify(out), practiceKey(userId, cfg.privateKey));
      return { Data, Hash: hmacSha256(Data, signKey(cfg.privateKey)) };
    },
    async 'POST /Campaign/complete-level'(body, auth, routeKey) {
      if (!isObj(body) || !onlyKeys(body, ['AttemptId', 'EncryptedData', 'Hash']) || typeof body.EncryptedData !== 'string') throw bad();
      if (typeof body.AttemptId !== 'string' || !ID_RE.test(body.AttemptId)) throw bad('Invalid AttemptId');
      if (!verifyHmac(body.EncryptedData, signKey(cfg.padKey), body.Hash)) throw bad('Bad signature');
      const userId = await userIdFor(auth);
      const payload = parseJson(decryptOr400(body.EncryptedData, attemptKey(body.AttemptId, cfg.padKey)));
      checkCampaignPayload(payload, body.AttemptId);
      const out = await runValidator(routeKey, payload, { route: routeKey, userId, now: now() });
      checkCampaignPayload(out, body.AttemptId);
      const EncryptedData = encrypt(JSON.stringify(out), attemptKey(body.AttemptId, cfg.privateKey));
      return { AttemptId: body.AttemptId, EncryptedData, Hash: hmacSha256(EncryptedData, signKey(cfg.privateKey)) };
    },
    async 'POST /Session/create-session'(body, auth, routeKey) {
      if (!isObj(body) || !onlyKeys(body, ['SessionId', 'SaveSessionId', 'GameType', 'Data', 'Hash']) || typeof body.Data !== 'string') throw bad();
      if (typeof body.SessionId !== 'string' || !ID_RE.test(body.SessionId)) throw bad('Invalid SessionId');
      if (typeof body.SaveSessionId !== 'string' || !ID_RE.test(body.SaveSessionId)) throw bad('Invalid SaveSessionId');
      if (!Number.isInteger(body.GameType) || body.GameType < 0 || body.GameType > 16) throw bad('Invalid GameType');
      if (!verifyHmac(body.Data, body.SessionId, body.Hash)) throw bad('Bad signature');
      const userId = await userIdFor(auth);
      const state = decryptOr400(body.Data, sessionKey(userId, cfg.padKey));
      parseJson(state);
      const out = await runValidator(routeKey, state, { route: routeKey, userId, sessionId: body.SessionId, now: now() });
      if (typeof out !== 'string') throw new Reject(500, 'Validation failed');
      const Data = encrypt(out, sessionKey(userId, cfg.privateKey));
      return { SessionId: body.SessionId, SaveSessionId: body.SaveSessionId, GameType: body.GameType, Data, Hash: hmacSha256(Data, body.SessionId) };
    },
    async 'POST /Session/update-session'(body, auth, routeKey) {
      if (!isObj(body) || !onlyKeys(body, ['Id', 'Data', 'Hash']) || typeof body.Data !== 'string') throw bad();
      if (typeof body.Id !== 'string' || !ID_RE.test(body.Id)) throw bad('Invalid Id');
      const userId = await userIdFor(auth);
      // La firma de update va con el SessionId (id del evento), que el cuerpo no lleva: lo aprendimos al crear o
      // reconectar la sesión a través de este relay.
      const known = sessions.get(body.Id);
      if (!known || known.userId !== userId) throw new Reject(409, 'Unknown session: reconnect first');
      if (!verifyHmac(body.Data, known.sessionId, body.Hash)) throw bad('Bad signature');
      const state = decryptOr400(body.Data, sessionKey(userId, cfg.padKey));
      parseJson(state);
      const out = await runValidator(routeKey, state, { route: routeKey, userId, sessionId: known.sessionId, now: now() });
      if (typeof out !== 'string') throw new Reject(500, 'Validation failed');
      const Data = encrypt(out, sessionKey(userId, cfg.privateKey));
      return { Id: body.Id, Data, Hash: hmacSha256(Data, known.sessionId) };
    },
  };

  function buildSearch(search, allowed = []) {
    const params = new URLSearchParams(search || '');
    const out = [];
    for (const [k, v] of params) {
      if (!allowed.includes(k) || !ID_RE.test(v) || out.some(([kk]) => kk === k)) throw bad('Invalid query');
      out.push([k, v]);
    }
    return out.length ? '?' + out.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&') : '';
  }

  // ─── F12.6a: salas ───
  /** Consulta estricta: solo los nombres previstos, una vez, con su forma, y ninguno obligatorio de menos. */
  function roomQuery(search, route) {
    const q = {};
    for (const [k, v] of new URLSearchParams(search || '')) {
      if (!Object.hasOwn(route.query, k) || Object.hasOwn(q, k) || !route.query[k](v)) throw bad('Invalid query');
      q[k] = v;
    }
    for (const k of Object.keys(route.query)) if (!Object.hasOwn(q, k) && !route.optional?.includes(k)) throw bad('Invalid query');
    return q;
  }
  /** Motivo de las salas para no dejar pagar: `storage_unavailable` es un fallo nuestro (503), no un «no». */
  const blockedBy = (error) => new Reject(error === 'storage_unavailable' ? 503 : 409, error);
  const orReject = (r) => { if (r) throw new Reject(r.status, r.error); };
  const ok2xx = (r) => r.status >= 200 && r.status < 300;
  const jsonOr502 = (text) => {
    let v;
    try { v = JSON.parse(text); } catch { /* abajo */ }
    if (!isObj(v)) throw new Reject(502, 'Upstream unavailable');
    return v;
  };
  /** 5xx, 408 y 429: Funtico no ha decidido nada; se puede repetir. */
  const transient = (r) => r.status >= 500 || r.status === 408 || r.status === 429;
  const orTransient = (r) => { if (transient(r)) throw new Reject(502, 'funtico_unavailable'); return r; };
  /** Usuario del token en una sala: el que se apuntó al entrar o empezar con ESE token (sin red), o preguntando a Funtico. */
  const roomUserId = async (auth, eventId) => rooms.linkedUser({ eventId, token: tokenHash(auth) }) ?? userIdFor(auth);
  const inRoom = (eventId, sessionId) => json(200, { id: eventId, game_session_id_or_match_id: sessionId, lobby_quote: null });
  const passThrough = (r) => ({ status: r.status, body: r.text, contentType: r.contentType });

  /** Por qué NO se puede cobrar ahora esta entrada (Reject), o null. Es la última lectura antes de reenviar. */
  async function joinProblem(b, eventId, auth) {
    let vouchers = null;
    if (b.UseVoucher) {
      const list = await upstream('GET', '/User/vouchers', '', auth);
      if (!ok2xx(list)) return new Reject(502, 'funtico_unavailable');
      vouchers = jsonOr502(list.text).Data;
    }
    const room = await upstream('GET', '/Rooms/get-room', `?roomId=${eventId}`, auth);
    if (!ok2xx(room)) return new Reject(room.status === 401 || room.status === 404 ? room.status : 502, 'room_unavailable');
    const cfgRoom = jsonOr502(room.text);
    if (!rooms.supported(cfgRoom, eventId)) return new Reject(409, 'room_unsupported');
    const fee = rooms.feeOf(cfgRoom);
    if (!fee || fee.entryFee !== b.EntryFee || fee.currency !== b.Currency) return new Reject(409, 'fee_changed');
    if (b.UseVoucher) {
      // mismo criterio que `UserCanJoinWithVoucher` del SDK: sin un vale que valga, Funtico podría cobrar la entrada
      const v = Array.isArray(vouchers) ? vouchers.find((x) => x?.tier === cfgRoom.details?.tier) : null;
      if (!v || !(v.count > 0) || !(v.play_count >= v.plays_required_to_activate)) return new Reject(409, 'voucher_unavailable');
    }
    return null;
  }

  /**
   * ¿Dice Funtico que este jugador ya pagó la sala? → { paid, left } (`left`: le queda jugarla). Sin una respuesta clara
   * lanza: no saberlo no es un «no», y con un «no» se le volvería a enseñar el botón de pagar.
   */
  async function prePaid(eventId, auth) {
    const r = await upstream('GET', '/Rooms/pre-paid', '', auth);
    if (r.status === 401) throw new Reject(401, 'Unauthorized');
    const { data } = ok2xx(r) ? jsonOr502(r.text) : {};
    if (!Array.isArray(data)) throw new Reject(502, 'funtico_unavailable');
    const mine = data.filter((x) => String(x?.id).toLowerCase() === eventId.toLowerCase());
    return { paid: mine.length > 0, left: mine.some((x) => x.attempts_left > 0) };
  }
  /** El «no» de join-room en una de pago, ¿vale tal cual? Pagada y sin jugar, no; y sin intentos tampoco se dice «no cobrado». */
  async function joinRefusal(eventId, auth, fee) {
    if (fee.entryFee === 0) return;
    const { paid, left } = await prePaid(eventId, auth);
    if (paid) throw new Reject(409, left ? 'room_paid_no_session' : 'room_entry_used');
  }
  /**
   * Pagada según Funtico pero sin sesión: un start podría cobrarla otra vez. En una gratis no hay nada que cobrar.
   * `settled`: solo se pregunta y ya pasó la espera. Entonces, sin intentos, no queda plaza que esperar y se deja renunciar.
   */
  async function neverTwice(eventId, auth, fee, settled = false) {
    if (fee?.entryFee === 0) return;
    const { paid, left } = await prePaid(eventId, auth);
    if (paid) throw new Reject(409, settled && !left ? 'room_entry_used' : 'room_paid_no_session');
  }

  /** ¿Es gratis ahora mismo? Solo con un sí claro de Funtico. */
  async function freeNow(eventId, auth) {
    try {
      const r = await upstream('GET', '/Rooms/get-room', `?roomId=${eventId}`, auth);
      const cfgRoom = ok2xx(r) ? jsonOr502(r.text) : null;
      return rooms.supported(cfgRoom, eventId) && rooms.feeOf(cfgRoom)?.entryFee === 0;
    } catch (err) { if (err instanceof Reject) return false; throw err; }
  }

  const joinBody = (eventId, UseVoucher) => JSON.stringify({ tournamentId: eventId, communityId: null, password: '', UseVoucher });
  /** Respuesta 2xx de join-room: la sesión que ya existía o una reserva. Cualquier otra cosa → 502. */
  function joinAnswer(text) {
    const j = jsonOr502(text);
    const existing = typeof j.game_session_id_or_match_id === 'string' ? j.game_session_id_or_match_id.trim() : '';
    const sessionId = ID_RE.test(existing) ? existing : null;
    const quoteId = !existing && typeof j.lobby_quote?.id === 'string' && ID_RE.test(j.lobby_quote.id) ? j.lobby_quote.id : null;
    if (!sessionId && !quoteId) throw new Reject(502, 'Upstream unavailable');
    return { sessionId, quoteId };
  }
  /**
   * Reserva incierta: ¿cobró aquel start? join-room con `getLobbyQuote` no cobra: si pagó, da su sesión (se apunta la
   * entrada y se devuelve); si da otra reserva y tampoco consta como pagada, no hubo cobro → null, y esa reserva se tira
   * sin guardarla. Sin una respuesta clara lanza: nunca se repite el start a ciegas. La clave de idempotencia es siempre nueva: con la del
   * cliente, Funtico podría repetir una respuesta de antes del cobro.
   */
  async function paidSession(userId, eventId, auth, fee, settled = false) {
    const r = await upstream('POST', '/Rooms/join-room', `?idempotencyKey=${randomUUID()}&getLobbyQuote=true`, auth, joinBody(eventId, false));
    record('POST /Rooms/join-room', r.status);
    if (r.status === 401) throw new Reject(401, 'Unauthorized');
    if (!ok2xx(r)) throw new Reject(502, 'funtico_unavailable');
    const { sessionId } = joinAnswer(r.text);
    if (!sessionId) { await neverTwice(eventId, auth, fee, settled); return null; }
    orReject(rooms.joined({ userId, eventId, sessionId }));
    rooms.link({ userId, eventId, token: tokenHash(auth) });
    return sessionId;
  }

  /**
   * ¿Solo se pregunta, sin pagar? El cliente (`ASK`, RoomScene.ts), al comprobar o renunciar, manda la menor cantidad que
   * existe, que ninguna sala tiene; 0 tampoco paga nada.
   */
  const asksOnly = (b) => b.EntryFee === 0 || b.EntryFee === Number.MIN_VALUE;

  async function joinRoom(qs, auth, bodyText) {
    const b = parseJson(bodyText);
    checkJoinBody(b);
    const eventId = b.tournamentId;
    const userId = await roomUserId(auth, eventId);
    const pay = rooms.beginPay({ userId, eventId, create: true });
    if (!pay.ok) throw new Reject(pay.status, pay.error);
    try {
      const s = rooms.beforeJoin({ userId, eventId });
      if (!s.ok) throw new Reject(s.status, s.error);
      if (s.sessionId) { rooms.link({ userId, eventId, token: tokenHash(auth) }); return inRoom(eventId, s.sessionId); }
      const fee = { entryFee: b.EntryFee, currency: b.Currency, useVoucher: b.UseVoucher === true };
      // Respuesta a quien solo pregunta (comprobar o renunciar), tras mirar que no conste una plaza; `e` = el motivo normal.
      // Si una entrada enviada pudo cobrarse y aún es pronto para creer que no, se dice eso, esté room.json sano o dañado:
      // cualquier otro «no» soltaría una plaza quizá pagada. Con room.json dañado un 503 no dejaría renunciar nunca: se dice
      // que la sala no está. La reserva se conserva: pagar sigue
      // dando 503 y, arreglado el fichero, lo primero es volver a preguntar si cobró. Con room.json sano, 0 no es preguntar:
      // es confirmar una gratis
      const askedBlind = s.blocked === 'storage_unavailable' && asksOnly(b);
      const asking = askedBlind || b.EntryFee === Number.MIN_VALUE;
      const early = (e) => (s.wait && asking ? new Reject(409, 'room_entry_unsettled') : e);
      const answer = (e) => early(askedBlind ? new Reject(409, 'room_unavailable') : e);
      if (s.uncertain) {
        const paid = await paidSession(userId, eventId, auth, s.fee, asking && !s.wait);
        if (paid) return inRoom(eventId, paid);
      }
      if (s.uncertain && !s.rejected) {
        if (s.blocked) throw answer(blockedBy(s.blocked));
        // la reserva cobra lo que se confirmó al pedirla, no lo de ahora. La salida: `GET /room/:id` dice por cuánto está
        // (`reserved`) y, confirmando eso, se sigue con ella; si Funtico ya no la quiere, se retira y se pide otra
        if (Object.keys(fee).some((k) => s.fee?.[k] !== fee[k])) throw answer(new Reject(409, 'fee_changed'));
        return json(200, { id: eventId, game_session_id_or_match_id: null, lobby_quote: { id: s.quoteId } });
      }
      let stop = s.blocked ? blockedBy(s.blocked) : null;
      if (!stop) {
        try { stop = await joinProblem(b, eventId, auth); } catch (err) { if (!(err instanceof Reject)) throw err; stop = err; }
      }
      // nada de esto impide recuperar una entrada ya pagada; una sala que no se sabe si se puede jugar aquí, sí
      if (stop) {
        const recover = stop.error !== 'room_unsupported' && (['fee_changed', 'voucher_unavailable'].includes(stop.error) || s.known);
        if (!recover && (stop.status >= 500 || stop.status === 401)) throw stop; // no dice nada de la entrada
        const { paid, left } = await prePaid(eventId, auth);
        // «esa sala ya no está» se leería como «no se te ha cobrado»
        if (!recover && left) throw new Reject(409, 'room_paid_no_session');
        // pagada y sin intentos: ningún otro motivo vale, que el cliente los lee como «no se te ha cobrado»
        if (paid && !left) throw early(new Reject(409, 'room_entry_used'));
        if (!left) throw answer(stop);
      }
      const r = orTransient(await upstream('POST', '/Rooms/join-room', qs, auth, joinBody(eventId, !stop && b.UseVoucher)));
      record('POST /Rooms/join-room', r.status);
      // con `stop` solo se llega aquí si Funtico la da por pagada y sin jugar: su «llena» o «sin saldo» se leería como «no se
      // te ha cobrado». El 401 es del token y no dice nada de la entrada
      if (!ok2xx(r) && !(stop && r.status !== 401)) {
        // sin `stop` aún no se ha preguntado: pagada → room_paid_no_session; si no se sabe, 502, que no dice «no cobrado»
        if (r.status !== 401) await joinRefusal(eventId, auth, fee);
        return passThrough(r);
      }
      const { sessionId, quoteId } = ok2xx(r) ? joinAnswer(r.text) : {};
      // se siguió solo para recuperar una entrada pagada: su reserva no se guarda ni se da, que empezarla podría cobrar.
      // En una gratis no hay entrada pagada que esperar: se da el motivo de verdad, que tiene salida
      if (stop && !sessionId) throw (await freeNow(eventId, auth)) ? early(stop) : new Reject(409, 'room_paid_no_session');
      orReject(rooms.joined({ userId, eventId, quoteId, sessionId, fee }));
      if (sessionId) rooms.link({ userId, eventId, token: tokenHash(auth) });
      return passThrough(r);
    } finally {
      rooms.endPay({ userId, eventId, lock: pay.lock });
    }
  }

  async function startRoom(q, qs, auth) {
    const { eventId } = q;
    const userId = await roomUserId(auth, eventId);
    const pay = rooms.beginPay({ userId, eventId, create: false });
    if (!pay.ok) throw new Reject(pay.status, pay.error);
    try {
      const s = rooms.beforeStart({ userId, eventId, id: q.sessionOrMatchId, isLobby: q.isLobby === 'true' });
      if (!s.ok) throw new Reject(s.status, s.error);
      const paid = s.sessionId ?? (s.retry ? await paidSession(userId, eventId, auth, s.fee) : null);
      if (paid) return json(200, { id: paid, game_session_id_or_match_id: null, lobby_quote: null });
      if (!s.retry) await neverTwice(eventId, auth, s.fee);
      // también sin reintento: un despliegue pudo cambiar el catálogo entre la reserva y este start, que es lo que cobra
      if (s.blocked) throw blockedBy(s.blocked);
      // Funtico no enseña el cobro de aquel start, pero puede tardar: repetirlo ya podría ser el segundo
      if (s.wait) throw new Reject(409, 'room_entry_unsettled');
      orReject(rooms.starting({ userId, eventId }));
      // a partir de aquí la reserva es «incierta»: si esto se corta, lo siguiente es preguntar a Funtico si cobró
      const r = await upstream('POST', '/Rooms/start-room-sp', qs, auth);
      record('POST /Rooms/start-room-sp', r.status);
      orTransient(r);
      if (!ok2xx(r)) {
        if (s.retry && r.status === 401) { rooms.startUnsent({ userId, eventId, sentAt: s.sentAt }); return passThrough(r); } // no dice nada de la reserva
        rooms.startRejected({ userId, eventId, retry: s.retry });
        if (s.retry) throw new Reject(409, 'room_quote_rejected');
        return passThrough(r);
      }
      const { id } = jsonOr502(r.text);
      if (typeof id !== 'string' || !ID_RE.test(id)) throw new Reject(502, 'Upstream unavailable');
      orReject(rooms.started({ userId, eventId, sessionId: id }));
      rooms.link({ userId, eventId, token: tokenHash(auth) });
      return passThrough(r);
    } finally {
      rooms.endPay({ userId, eventId, lock: pay.lock });
    }
  }

  /**
   * ¿Tiene ya Funtico la puntuación de esta sesión? Solo se pregunta al reintentar. Sin respuesta clara → lanza 502; si
   * la cerró con OTRA puntuación (p. ej. por tiempo), 409: no se puede decir al jugador que su resultado cuenta.
   */
  async function alreadyScored(sessionId, score, auth) {
    const r = await upstream('GET', '/Rooms/get-history', `?sessionId=${encodeURIComponent(sessionId)}&withEvent=false`, auth);
    if (r.status === 404) return false;
    if (!ok2xx(r)) throw new Reject(502, 'funtico_unavailable');
    const s = jsonOr502(r.text).game_session;
    if (!isObj(s) || (!s.scored_at && !(s.score > 0))) return false;
    if (Number.isFinite(s.score) && s.score !== score) throw new Reject(409, 'funtico_rejected');
    return true;
  }

  async function endRoom(q, qs, auth, bodyText) {
    const b = parseJson(bodyText);
    if (!isObj(b) || !onlyKeys(b, ['TournamentId', 'Hash', 'EncryptedData']) || typeof b.EncryptedData !== 'string') throw bad();
    if (b.TournamentId !== q.eventId) throw bad('TournamentId mismatch');
    if (!verifyHmac(b.EncryptedData, signKey(cfg.padKey), b.Hash)) throw bad('Bad signature');
    const sessionId = q.gameSessionIrOrMatchId;
    // con el token que empezó la carrera no hace falta Funtico: el replay y el resultado se guardan antes de tocar la red
    const userId = await roomUserId(auth, q.eventId);
    const p = parseJson(decryptOr400(b.EncryptedData, attemptKey(sessionId, cfg.padKey)));
    checkRoomPayload(p);
    // `score` null: Funtico ya la tiene, pero aquí ya no se sabe cuál fue. La del cliente no vale
    const sentReply = (score, alreadySent) => json(200, { ok: true, score, alreadySent });
    const run = rooms.beginEnd({ userId, eventId: q.eventId, sessionId, gameEvents: p.GameEvents, clientScore: p.Score });
    if (!run.ok) throw new Reject(run.status, run.error);
    if (run.done) return sentReply(run.score, true);
    let sent = false;
    try {
      if (run.retry && await alreadyScored(sessionId, run.score, auth)) { sent = true; return sentReply(run.score, true); }
      // puntuación del replay y usuario del token; Ip = el valor por defecto del SDK
      const plain = JSON.stringify({ Score: run.score, UserId: userId, Ip: '127.0.0.1', GameEvents: run.events });
      const EncryptedData = encrypt(plain, attemptKey(sessionId, cfg.privateKey));
      const r = await upstream('POST', '/Rooms/end-room-sp', qs, auth, JSON.stringify({ TournamentId: q.eventId, Hash: hmacSha256(EncryptedData, signKey(cfg.privateKey)), EncryptedData }));
      record('POST /Rooms/end-room-sp', r.status);
      if (ok2xx(r)) { sent = true; return sentReply(run.score, false); }
      orTransient(r);
      if (r.status === 401) throw new Reject(401, 'funtico_rejected');
      // «ya cerrada» en un reintento puede ser NUESTRO envío anterior, que el historial aún no enseñaba
      if (run.retry && await alreadyScored(sessionId, run.score, auth)) { sent = true; return sentReply(run.score, true); }
      throw new Reject(409, 'funtico_rejected');
    } catch (err) {
      if (err instanceof Reject && err.status === 502) throw new Reject(502, 'funtico_unavailable');
      throw err;
    } finally {
      rooms.finishEnd({ userId, eventId: q.eventId, sent, lock: run.lock });
    }
  }

  async function handleRoom(route, { path, search, auth, bodyText }) {
    if (!rooms?.configured) throw new Reject(503, 'triage_unconfigured');
    if (!auth) throw new Reject(401, 'Unauthorized');
    const q = roomQuery(search, route);
    const pairs = Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(v)}`);
    const qs = pairs.length ? `?${pairs.join('&')}` : '';
    if (route.kind === 'join') return joinRoom(qs, auth, bodyText);
    if (route.kind === 'end') return endRoom(q, qs, auth, bodyText);
    if (bodyText) throw bad('Unexpected body');
    if (route.kind === 'start') return startRoom(q, qs, auth);
    return passThrough(await upstream('GET', path, qs, auth));
  }

  // F9.4: claves de `local` con ':id' → patrón (id = 1..64 de [A-Za-z0-9_-]; el handler comprueba su forma)
  const localPatterns = Object.entries(local).filter(([k]) => k.includes('/:id')).map(([k, fn]) => [{
    re: new RegExp('^' + k.split(':id').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([A-Za-z0-9_-]{1,64})') + '$'),
  }, fn]);

  const handle = async function handle({ method, path, search = '', headers = {}, bodyText = '' }) {
    const routeKey = `${String(method).toUpperCase()} ${path}`;
    const route = Object.hasOwn(routes, routeKey) ? routes[routeKey] : null;
    const roomRoute = roomsOn && Object.hasOwn(ROOM_ROUTES, routeKey) ? ROOM_ROUTES[routeKey] : null;
    // Rutas propias (F2.2): no salen a Funtico salvo para saber el UserId del token; nunca tapan una de la lista blanca.
    let own = !route && Object.hasOwn(local, routeKey) && typeof local[routeKey] === 'function' ? local[routeKey] : null;
    // F9.4: rutas propias con un parámetro (`'GET /duel/:id'`): solo si no hay coincidencia exacta; el id va en params
    let params = {};
    if (!route && !own) {
      for (const [k, fn] of localPatterns) {
        const m = k.re.exec(routeKey);
        if (m && typeof fn === 'function') { own = fn; params = { id: m[1] }; break; }
      }
    }
    const shared = Object.hasOwn(sharedRoutes, routeKey) ? sharedRoutes[routeKey] : null; // F12.11, F12.9b
    if (!route && !own && !roomRoute && !shared) return NOT_FOUND;
    try {
      if (Buffer.byteLength(bodyText || '') > MAX_BODY_BYTES) return json(413, { error: 'Too large' });
      const rawAuth = headers.authorization ?? headers.Authorization;
      const auth = typeof rawAuth === 'string' && BEARER_RE.test(rawAuth) ? rawAuth : null;
      if (rawAuth && !auth) throw new Reject(401, 'Unauthorized');
      if (shared) {
        if (!auth) throw new Reject(401, 'Unauthorized');
        if (search && search !== '?') throw bad('Invalid query');
        const since = performance.now(); // el tope de los expedientes cuenta también identificar al jugador
        const userId = await userIdFor(auth);
        const call = async (m, p, qs, b) => {
          const r = await upstream(m, p, qs, auth, b);
          if (r.status === 401) throw new Reject(401, 'Unauthorized');
          if (m === 'POST') record(`${m} ${p}`, r.status);
          return r;
        };
        const r = await shared({ since, userId, bodyText, upstream: call });
        return json(r.status, r.body);
      }
      if (roomRoute) return await handleRoom(roomRoute, { path, search, auth, bodyText });
      if (own) {
        if (!auth) throw new Reject(401, 'Unauthorized');
        if (search && search !== '?') throw bad('Invalid query');
        const roomId = rooms?.configured && params.id && path.startsWith('/room/') ? params.id : null;
        const userId = roomId ? await roomUserId(auth, roomId) : await userIdFor(auth);
        let r;
        try { r = await own({ userId, bodyText, now: now(), params }); } catch { log.error(`[funtico] la ruta propia ${routeKey} lanzó`); throw new Reject(500, 'Internal error'); }
        if (roomId && r.status === 200 && routeKey.endsWith('/start')) rooms.link({ userId, eventId: roomId, token: tokenHash(auth) });
        return json(r.status, r.body);
      }
      if (route.auth !== false && !auth) throw new Reject(401, 'Unauthorized');
      const qs = buildSearch(search, route.query);

      if (route.kind === 'signed') {
        const body = await signed[routeKey](parseJson(bodyText), auth, routeKey);
        const r = await upstream('POST', path, qs, auth, JSON.stringify(body));
        record(routeKey, r.status);
        let text = r.text;
        if (routeKey === 'POST /Session/create-session' && r.status >= 200 && r.status < 300) {
          // La respuesta real de Funtico es solo `{Id, SessionId}` (sin Data/Hash; staging, nov-2026): el Id → SessionId
          // que necesita update-session se apunta con el SessionId que FIRMAMOS (el del cuerpo enviado), no con lo que
          // venga de vuelta, y antes de mirar si trae Data.
          let data = null;
          try { data = JSON.parse(r.text); } catch { /* tal cual */ }
          if (isObj(data)) {
            const userId = await userIdFor(auth);
            if (typeof data.Id === 'string' && ID_RE.test(data.Id)) remember(sessions, data.Id, { sessionId: body.SessionId, userId });
            if (typeof data.Data === 'string') {
              try { text = JSON.stringify(toClientSession({ ...data, SessionId: body.SessionId }, userId)); } catch { /* tal cual */ }
            }
          }
        }
        return { status: r.status, body: text, contentType: r.contentType };
      }

      let outBody;
      if (route.body === 'auth') {
        const b = parseJson(bodyText);
        if (!isObj(b) || !onlyKeys(b, ['Token']) || typeof b.Token !== 'string' || !b.Token || b.Token.length > 8192) throw bad();
        outBody = JSON.stringify({ Token: b.Token });
      } else if (bodyText) {
        throw bad('Unexpected body');
      }
      const r = await upstream(String(method).toUpperCase(), path, qs, auth, outBody);
      if (route.kind === 'sessions' && r.status >= 200 && r.status < 300) {
        const userId = await userIdFor(auth);
        let data;
        try { data = JSON.parse(r.text); } catch { return json(502, { error: 'Upstream unavailable' }); }
        if (routeKey === 'GET /Session/reconnect-to-session') data = toClientSession(data, userId);
        else if (isObj(data) && Array.isArray(data.SavedSessions)) data = { ...data, SavedSessions: data.SavedSessions.map((s) => toClientSession(s, userId)) };
        return { status: r.status, body: JSON.stringify(data), contentType: 'application/json' };
      }
      return { status: r.status, body: r.text, contentType: r.contentType };
    } catch (err) {
      if (err instanceof Reject) return json(err.status, { error: err.error });
      log.error(`[funtico] error interno en ${routeKey}`);
      return json(500, { error: 'Internal error' });
    }
  };
  handle.enabled = true;
  return handle;
}
