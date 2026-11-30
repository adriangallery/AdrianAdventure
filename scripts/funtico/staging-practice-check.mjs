// F2.3 (plan FUNTICO_ADVENTURE): diagnóstico SIN navegador de Practice contra Funtico (staging) a través del relay
// público del save-server, con un token real de jugador. Hace lo mismo que el cliente live (FunticoBridge + SDK):
//   1. POST /Auth/funtico-auth {Token}         → token de juego (JWT del SDK)
//   2. GET  /User/get-full-data                 → UserId (para la clave de cifrado de Practice)
//   3. POST /run/start                          → runId + semilla (F2.2)
//   4. generateRun(seed, catálogo del repo) y toques válidos con tiempos humanos EN TIEMPO REAL (el servidor compara
//      con su reloj: `time_ahead_of_server`), uno por estación, en el centro de la caja de acierto
//   5. POST /User/complete-practice             → cifrado con la clave de RELLENO, como el SDK; el relay re-firma
//   6. GET  /HallOfFame/{monthly,global}?gameMode=2 (Practice) → posición del jugador
// Imprime solo estados HTTP, códigos de error, la puntuación y la posición. NUNCA el token ni cuerpos con él.
//
// Uso (el token no se escribe en ningún sitio):
//   FUNTICO_PLAYER_TOKEN="$(ssh macmini 'grep ^FUNTICO_PLAYER_TOKEN= ~/.secrets/funtico-staging.env | cut -d= -f2-')" \
//     node scripts/funtico/staging-practice-check.mjs [--session]
// Variables: BASE_URL (por defecto https://funtico-adventure.adrianzero.com), PUBLIC_KEY (la del puente; el relay la
// sustituye por la real), DRY=1 (para después de run/start, sin enviar), TRIAGE_DIR (carpeta con triage.js, rng.js y
// catalog.json de OTRA versión, p. ej. los del contenedor desplegado si aún no lleva los de main; por defecto los del repo).
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { encrypt, hmacSha256, practiceKey, sessionKey, signKey } from '../../save-server/funtico-crypto.js';

const BASE = (process.env.BASE_URL || 'https://funtico-adventure.adrianzero.com').replace(/\/$/, '');
const API = `${BASE}/save-api/funtico`;
const PAD = 'public-placeholder-not-a-secret-zeroadventure'; // = FUNTICO_PLACEHOLDER del puente (no es secreto)
const PUBLIC_KEY = process.env.PUBLIC_KEY || 'public-placeholder-public-key';
const TOKEN = (process.env.FUNTICO_PLAYER_TOKEN || '').trim();
if (!TOKEN) { console.error('falta FUNTICO_PLAYER_TOKEN en el entorno'); process.exit(2); }

const TRIAGE_DIR = process.env.TRIAGE_DIR ? pathToFileURL(`${process.env.TRIAGE_DIR.replace(/\/$/, '')}/`) : new URL('../../src/funtico/triage/', import.meta.url);
const { generateRun, scoreRun, validateTaps, catalogId, RUN_VERSION } = await import(new URL('triage.js', TRIAGE_DIR).href);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const secrets = [TOKEN];
/** Quita cualquier secreto conocido de un texto (el token de plataforma y el de juego). */
const scrub = (s) => secrets.reduce((t, k) => (k ? t.split(k).join('[redacted]') : t), String(s));
/** Lo único que se enseña de un cuerpo de error: el código `{"error":"…"}` o un trozo corto ya tachado. */
function errOf(text) {
  const m = /"error"\s*:\s*"([A-Za-z0-9_ .:-]{1,80})"/.exec(text);
  if (m) return m[1];
  return scrub(text).replace(/\s+/g, ' ').slice(0, 160);
}

let failed = false;
async function call(label, method, path, { auth = null, body, query = '' } = {}) {
  const headers = { 'X-User-Key': PUBLIC_KEY };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) headers.Authorization = `Bearer ${auth}`;
  const t = Date.now();
  let res;
  try {
    res = await fetch(`${API}${path}${query}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) {
    console.log(`${label.padEnd(28)} RED  ${scrub(e.message)}`);
    failed = true;
    return { status: 0, text: '', json: null };
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* no JSON */ }
  console.log(`${label.padEnd(28)} ${res.status}${res.ok ? '' : `  ${errOf(text)}`}  (${Date.now() - t} ms)`);
  if (!res.ok) failed = true;
  return { status: res.status, text, json };
}

console.log(`Practice en staging por el relay ${API}`);

// 0. Interruptor y alcance del relay
await call('GET Campaign/availability', 'GET', '/Campaign/availability');

// 1. Autenticación
const auth = await call('POST Auth/funtico-auth', 'POST', '/Auth/funtico-auth', { body: { Token: TOKEN } });
const jwt = auth.json && typeof auth.json.Token === 'string' ? auth.json.Token : '';
if (!jwt) { console.log('sin token de juego: se para aquí'); process.exit(1); }
secrets.push(jwt);

// 2. Jugador
const me = await call('GET User/get-full-data', 'GET', '/User/get-full-data', { auth: jwt });
const user = me.json;
if (!user || !Number.isFinite(user.UserId)) { console.log('get-full-data sin UserId: se para aquí'); process.exit(1); }
console.log(`  jugador: «${user.Name}» (UserId ${user.UserId})`);

// --session: sesión guardada como el SDK (CreateSession_Client → UpdateSession_Client → UserHasUnfinishedSession_Client)
// y para. Enseña solo estados HTTP y la FORMA (claves y tipos) de las respuestas, nunca valores. El «cierre» del SDK
// (CloseCurrentSession_Client) es local: no hay llamada. La sesión queda guardada en Funtico con eventId `diag`
// (no es de Triage: `parseTriage` la ignora).
if (process.argv.includes('--session')) {
  const shape = (o) => (o && typeof o === 'object' && !Array.isArray(o)
    ? `{${Object.keys(o).map((k) => `${k}:${o[k] === null ? 'null' : Array.isArray(o[k]) ? `array(${o[k].length})` : typeof o[k]}`).join(', ')}}`
    : o === null ? 'null' : typeof o);
  const eventId = 'diag';
  const saveSessionId = `diag-${Date.now().toString(36)}`;
  const skey = sessionKey(user.UserId, PAD); // la misma que el SDK con la clave de relleno
  const mk = (state) => { const D = encrypt(JSON.stringify(state), skey); return { D, H: hmacSha256(D, eventId) }; };
  const c0 = mk({ diag: 1, step: 0 });
  const cr = await call('POST Session/create-session', 'POST', '/Session/create-session', { auth: jwt, body: { SessionId: eventId, SaveSessionId: saveSessionId, GameType: 5 /* Practice */, Data: c0.D, Hash: c0.H } });
  console.log(`  create-session → ${shape(cr.json)}; SessionId ${cr.json?.SessionId === eventId ? '= eventId' : '≠ eventId'}`);
  const id = cr.json && (typeof cr.json.Id === 'string' || typeof cr.json.Id === 'number') ? cr.json.Id : null;
  if (id === null) console.log('  create-session sin Id utilizable: el SDK mandaría update con Id undefined');
  const c1 = mk({ diag: 1, step: 1 });
  const up = await call('POST Session/update-session', 'POST', '/Session/update-session', { auth: jwt, body: { Id: id, Data: c1.D, Hash: c1.H } });
  if (up.json !== null) console.log(`  update-session → ${shape(up.json)}`);
  const un = await call('GET Session/any-unfinished', 'GET', '/Session/any-unfinished-sessions', { auth: jwt });
  console.log(`  any-unfinished-sessions → ${shape(un.json)}`);
  const mine = Array.isArray(un.json?.SavedSessions) ? un.json.SavedSessions.find((s) => s && s.SaveSessionId === saveSessionId) : null;
  for (const s of un.json?.SavedSessions ?? []) console.log(`    guardada: ${shape(s)}; SaveSessionId «${String(s?.SaveSessionId).split('-')[0]}-…»; Id ${s?.Id === id ? '= el de create' : '≠ el de create'}`);
  console.log(`  la sesión creada ${mine ? `aparece: ${shape(mine)}; Id ${mine.Id === id ? '= el de create' : '≠ el de create'}` : 'no aparece'}`);
  if (mine && typeof mine.Id === 'string') {
    const up2 = await call('POST Session/update (tras any)', 'POST', '/Session/update-session', { auth: jwt, body: { Id: mine.Id, Data: c1.D, Hash: c1.H } });
    if (up2.json !== null) console.log(`  update-session → ${shape(up2.json)}`);
  }
  console.log('  (cierre: CloseCurrentSession_Client es solo local)');
  console.log(failed ? '\nalguna llamada falló' : '\ntodo 2xx');
  process.exit(failed ? 1 : 0);
}

// HoF antes (para comparar)
async function hof(period) {
  const r = await call(`GET HallOfFame/${period}`, 'GET', `/HallOfFame/${period}`, { auth: jwt, query: '?page=1&limit=10&gameMode=2' });
  const cp = r.json?.currentPlayer;
  if (r.json) {
    const top = (r.json.leaderboard || []).map((e) => `#${e.rank} ${e.totalPoints}${e.userId === user.UserId ? '*' : ''}`).join(', ');
    console.log(`  ${period}: ${r.json.totalPlayers ?? '?'} jugadores; yo: ${cp ? `#${cp.rank} ${cp.totalPoints} (${cp.gamesPlayed} partidas)` : 'sin marca'}; top: ${top || '—'}`);
  }
  return cp ?? null;
}
const before = await hof('monthly');

// 3. Carrera del servidor
const start = await call('POST run/start', 'POST', '/run/start', { auth: jwt, body: {} });
const ticket = start.json;
if (!ticket || typeof ticket.seed !== 'string') { console.log('run/start sin semilla: se para aquí'); process.exit(1); }
const catalog = JSON.parse(await readFile(new URL('catalog.json', TRIAGE_DIR), 'utf8'));
const myCat = catalogId(catalog);
console.log(`  catálogo servidor ${ticket.catalog} / local ${myCat}${ticket.catalog === myCat ? '' : '  ¡DISTINTO! (el save-server desplegado no lleva este catálogo; ver TRIAGE_DIR)'}`);
if (ticket.catalog !== myCat) process.exit(1);
if (process.env.DRY === '1') { console.log('DRY=1: no se envía (la carrera queda abierta y caduca sola)'); process.exit(0); }

// 4. Toques en tiempo real (t = 0 al recibir la carrera), reacción 700–1900 ms por estación
const run = generateRun(ticket.seed, catalog);
const t0 = Date.now();
const taps = [];
for (const st of run.stations) {
  await sleep(700 + Math.floor(Math.random() * 1200));
  const t = Date.now() - t0;
  if (st.kind === 'relapse') taps.push({ t, est: st.i, obj: st.obj, x: st.correct, y: 0 });
  else {
    // un poco de dispersión dentro del 60 % central de la caja (2 decimales, como el cliente)
    const jx = st.bounds.x + st.bounds.w * (0.2 + Math.random() * 0.6);
    const jy = st.bounds.y + st.bounds.h * (0.2 + Math.random() * 0.6);
    taps.push({ t, est: st.i, obj: st.obj, x: Math.round(jx * 100) / 100, y: Math.round(jy * 100) / 100 });
  }
}
const v = validateTaps(run, taps);
const local = scoreRun(run, taps);
console.log(`  carrera: ${run.stations.length} estaciones en ${taps.at(-1).t} ms; validateTaps ${v.ok ? 'ok' : v.reason}; scoreRun ${local.score} (${local.hits} aciertos)`);

// 5. CompletePractice, cifrado con el relleno como el SDK
const gameEvents = [JSON.stringify({ triage: RUN_VERSION, catalog: myCat }), ...taps.map((e) => JSON.stringify({ t: e.t, est: e.est, obj: e.obj, x: e.x, y: e.y }))];
const plain = JSON.stringify({ Score: local.score, RunId: ticket.runId, GameEvents: gameEvents });
const Data = encrypt(plain, practiceKey(user.UserId, PAD));
const Hash = hmacSha256(Data, signKey(PAD));
const cp = await call('POST User/complete-practice', 'POST', '/User/complete-practice', { auth: jwt, body: { Data, Hash } });
if (cp.status === 200) console.log(`  CompletePractice ACEPTADO con ${local.score} puntos`);

// 6. HoF después
await sleep(1500);
const after = await hof('monthly');
await hof('global');
if (after && (!before || after.gamesPlayed > (before.gamesPlayed ?? 0) || after.totalPoints !== before.totalPoints)) {
  console.log(`  HoF Practice (mes): la carrera cuenta (#${after.rank}, mejor ${after.totalPoints})`);
} else if (cp.status === 200) console.log('  HoF Practice (mes): aún sin cambio visible en currentPlayer');
console.log(failed ? '\nalguna llamada falló' : '\ntodo 2xx');
process.exit(failed ? 1 : 0);
