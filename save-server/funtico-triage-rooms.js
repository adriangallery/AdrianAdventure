// F12.6a (plan FUNTICO_ADVENTURE): salas de Funtico para Triage, detrás de FUNTICO_ROOMS_ENABLED (APAGADO por defecto;
// apagado = ni rutas ni directorio). Solo salas de 5 plazas, singleplayer (roomType 0): cada uno juega por su cuenta, UN
// intento, todos con la MISMA semilla. La entrada y el bote son dinero real y los lleva Funtico.
//
// La semilla sale del EventId (el `id` de la sala: `RoomViewModel.Guid`, `tournamentId` de join-room), NO del id de
// sesión. En el SDK, start-room-sp devuelve un id de sesión por jugador (`game_session` lleva `user_id` y `event_id`):
// sembrar con él daría a cada uno objetivos distintos. El EventId es el único id que comparten todos los de la sala y
// que se conoce antes de jugar (`match_id` viene null en los ejemplos del SDK). Lo que el SDK NO aclara es si Funtico
// reutiliza un EventId para otra tanda de 5 cuando se llena: si lo hiciera, dos tandas compartirían objetivos. Por eso
// el intento es único por jugador y EventId, y a quien ya jugó no se le deja volver a pagar esa sala. Preguntar a Funtico.
//
// Orden: el relay (funtico.js) apunta aquí la entrada solo cuando Funtico responde bien (join-room con sesión, o
// start-room-sp de la reserva que él mismo vio) → `POST /room/:id/start` da la semilla y arranca el reloj → end-room-sp
// pasa por el replay y se manda la puntuación del servidor.
//
// Volumen: `<dataDir>/funtico/triage/rooms/<eventId>/room.json` (catálogo con el que se empezó a jugar) y
// `<eventId>/<userId>/`: quote.json (reserva), entry.json (sesión pagada), attempt.json (el intento), result.json
// (veredicto; una vez escrito, los reintentos mandan ESE y no otros toques), tried.json (ya se intentó enviar),
// sending.json (envío en curso) y sent.json (Funtico lo aceptó). No se purga: es lo que impide un segundo intento.
import { mkdirSync, readFileSync, writeFileSync, linkSync, renameSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';

export const ROOM_SIZE = 5;
export const ROOM_STATUS_ROUTE = 'GET /rooms/status';
export const ROOM_START_ROUTE = 'POST /room/:id/start';
export const ROOM_GET_ROUTE = 'GET /room/:id';
/** Id de sala: UUID con guiones. Se compara en minúsculas: para Funtico (.NET) las mayúsculas son la misma sala. */
export const ROOM_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROOM_KEY_LABEL = 'funtico-triage/room-seed/v1';
/** Un `sending.json` más viejo que esto es de un proceso que murió a medias (el relay corta a los 10 s por llamada). */
const SENDING_STALE_MS = 60 * 1000;

/** Semilla de una sala = HMAC(HMAC(sal, etiqueta propia), 'room:' + eventId). Nunca coincide con otro modo. */
export function roomSeedFor(salt, eventId) {
  const key = createHmac('sha256', Buffer.from(salt, 'utf8')).update(ROOM_KEY_LABEL, 'utf8').digest();
  return createHmac('sha256', key).update(`room:${String(eventId).toLowerCase()}`, 'utf8').digest('hex');
}

const fail = (status, error) => ({ ok: false, status, error });
const reply = (status, body) => ({ status, body });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * ¿Se puede jugar aquí la sala? (config cruda de `GET /Rooms/get-room`.) Se mira ANTES de reenviar la entrada: fuera
 * otros tamaños o tipos, las de contraseña y las que cobran un objeto (el SDK las pinta como gratis).
 */
export function supportedRoom(cfg, eventId) {
  return isObj(cfg) && typeof cfg.id === 'string' && cfg.id.toLowerCase() === eventId.toLowerCase()
    && cfg.type === 'singleplayer' && cfg.size === ROOM_SIZE && cfg.details?.has_password !== true
    && isObj(cfg.ticket) && [null, undefined, 0, 1].includes(cfg.ticket.type);
}

/** Con el interruptor encendido pero sin sal o sin disco: todo 503 (el relay no reenvía ni la entrada). */
export function unconfiguredRooms() {
  const off = async () => reply(503, { error: 'triage_unconfigured' });
  return { rooms: { configured: false }, local: { [ROOM_STATUS_ROUTE]: off, [ROOM_START_ROUTE]: off, [ROOM_GET_ROUTE]: off } };
}

/**
 * @param {object} o
 * @param {string} o.dir          <dataDir>/funtico/triage/rooms (ya creado)
 * @param {Function} o.replay     el replay de funtico-triage-runs.js (toques, reloj, antibots, puntuación)
 * @param {Function} o.parseEvents
 * @param {Function} o.logRun
 */
export function createTriageRooms({ dir, salt, now, log, catId, catHash, version, durationMs, expiryMarginMs, maxTaps, replay, parseEvents, logRun }) {
  const userDir = (eventId, userId) => join(dir, eventId.toLowerCase(), String(userId));
  const readJson = (f) => { try { const x = JSON.parse(readFileSync(f, 'utf8')); return isObj(x) ? x : null; } catch { return null; } };
  const drop = (f) => { try { unlinkSync(f); } catch { /* ya no está */ } };
  const tmpFor = (f) => `${f}.${randomBytes(6).toString('hex')}.tmp`;
  function replaceJson(f, data) {
    const tmp = tmpFor(f);
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, f);
  }
  /** Crea `f` solo si no existe y ya con todo el contenido (link es atómico). false = ya estaba. */
  function createJson(f, data) {
    const tmp = tmpFor(f);
    writeFileSync(tmp, JSON.stringify(data), { flag: 'wx' });
    try { linkSync(tmp, f); return true; } catch (e) { if (e?.code === 'EEXIST') return false; throw e; } finally { drop(tmp); }
  }
  const seat = (eventId, userId) => {
    const d = userDir(eventId, userId);
    const f = (n) => join(d, `${n}.json`);
    return { f, entry: readJson(f('entry')), attempt: readJson(f('attempt')), result: readJson(f('result')), sent: existsSync(f('sent')) };
  };
  const sameCatalog = (a) => a.catalog === catId && a.v === version;
  const storage = () => { log.error('[funtico-triage] no se pudo guardar el estado de una sala'); return fail(503, 'storage_unavailable'); };

  // ---- lo que usa el relay (userId siempre del token) ----
  const rooms = {
    configured: true,
    supported: supportedRoom,

    /** Antes de reenviar join-room (que puede cobrar). null = adelante. */
    beforeJoin({ userId, eventId }) {
      const s = seat(eventId, userId);
      if (s.result || s.sent || (s.attempt && now() > s.attempt.expiresAt)) return fail(409, 'room_already_played');
      const room = readJson(join(dir, eventId.toLowerCase(), 'room.json'));
      if (!s.entry && room && !sameCatalog(room)) return fail(409, 'room_catalog_changed');
      // que se pueda escribir AHORA: cobrar y no poder apuntarlo dejaría al jugador sin partida
      try {
        mkdirSync(userDir(eventId, userId), { recursive: true });
        replaceJson(s.f('joining'), { at: now() });
      } catch { return storage(); }
      return null;
    },

    /** join-room respondió bien: reserva (quoteId) o sesión que ya existía (sessionId = entrada hecha). */
    joined({ userId, eventId, quoteId, sessionId }) {
      const { f } = seat(eventId, userId);
      try {
        if (sessionId) replaceJson(f('entry'), { sessionId, at: now() });
        else replaceJson(f('quote'), { quoteId, at: now() });
      } catch { return storage(); }
      return null;
    },

    /** start-room-sp solo con la reserva o la sesión que este relay vio de este jugador en esta sala. */
    beforeStart({ userId, eventId, id, isLobby }) {
      const { f, entry } = seat(eventId, userId);
      const known = isLobby ? readJson(f('quote'))?.quoteId : entry?.sessionId;
      return known && known === id ? null : fail(409, 'room_join_first');
    },

    started({ userId, eventId, sessionId }) {
      const { f } = seat(eventId, userId);
      try { replaceJson(f('entry'), { sessionId, at: now() }); drop(f('quote')); } catch { return storage(); }
      return null;
    },

    /**
     * end-room-sp ya descifrado. → { ok, done } (Funtico ya lo tiene) | { ok, score, retry, events } (hay que enviarlo y
     * llamar a `finishEnd` pase lo que pase) | { ok:false, status, error }.
     */
    beginEnd({ userId, eventId, sessionId, gameEvents, clientScore }) {
      const t = now();
      const s = seat(eventId, userId);
      if (!s.entry) return fail(403, 'room_not_joined');
      if (s.entry.sessionId !== sessionId) return fail(409, 'room_session_mismatch');
      let result = s.result;
      if (s.sent) return { ok: true, done: true, score: result?.score };
      if (!result) {
        const a = s.attempt;
        if (!a) return fail(409, 'room_not_started');
        // forma o catálogo equivocados: no hubo replay, así que no se gasta el intento
        const header = parseEvents(gameEvents, maxTaps)?.header;
        if (!header) return fail(400, 'bad_events');
        if (!sameCatalog(a)) return fail(409, 'room_restart_required');
        if (header.triage !== version || header.catalog !== a.catalog) return fail(409, 'catalog_mismatch');
        const r = replay({ ...a, mode: 'room', roomId: eventId.toLowerCase() }, a.runId, userId, gameEvents, clientScore, t, roomSeedFor(salt, eventId));
        const row = r.ok
          ? { ok: true, runId: a.runId, score: r.score.score, hits: r.score.hits, misses: r.score.misses, endMs: r.score.endMs, flags: r.flags, at: t }
          : { ok: false, runId: a.runId, status: r.status, error: r.error, at: t };
        try { result = createJson(s.f('result'), row) ? row : readJson(s.f('result')); } catch { return storage(); }
        if (!result) return storage();
      }
      if (!result.ok) return fail(result.status, result.error);

      // un solo envío en curso, también entre dos contenedores sobre el mismo volumen
      const lock = s.f('sending');
      const held = readJson(lock);
      if (held && t - held.at > SENDING_STALE_MS) drop(lock);
      try {
        if (!createJson(lock, { at: t })) return fail(409, 'room_submit_in_progress');
        const retry = !createJson(s.f('tried'), { at: t });
        // rastro para Funtico: la versión del contenido, SIN los toques (nombran los objetivos, y otros aún no han jugado)
        return { ok: true, score: result.score, retry, events: [JSON.stringify({ triage: version, catalog: s.attempt?.catalog ?? catId })] };
      } catch { drop(lock); return storage(); }
    },

    /** Cierra el envío: `sent` = Funtico lo tiene; si no, queda reintentable con el mismo resultado. */
    finishEnd({ userId, eventId, sent }) {
      const { f, result } = seat(eventId, userId);
      if (sent) {
        // si esto falla, el reintento lo verá en el historial de Funtico (tried.json)
        try { createJson(f('sent'), { at: now() }); } catch { storage(); }
        if (result) logRun(result.runId, { ev: 'room_sent', runId: result.runId, userId, score: result.score });
      }
      drop(f('sending'));
    },
  };

  // ---- rutas propias ----
  const badId = reply(404, { error: 'room_unknown' });

  async function status({ bodyText = '' }) {
    return bodyText ? reply(400, { error: 'unexpected_body' }) : reply(200, { enabled: true, size: ROOM_SIZE });
  }

  async function start({ userId, bodyText = '', params = {} }) {
    if (bodyText && bodyText.trim() !== '' && bodyText.trim() !== '{}') return reply(400, { error: 'unexpected_body' });
    if (!ROOM_ID_RE.test(params.id ?? '')) return badId;
    const eventId = params.id.toLowerCase();
    const s = seat(eventId, userId);
    if (!s.entry) return reply(403, { error: 'room_not_joined' });
    if (s.result || s.sent) return reply(409, { error: 'room_already_played' });
    const t = now();
    let a = s.attempt;
    if (a && t > a.expiresAt) return reply(410, { error: 'run_expired' });
    const resumed = !!a && sameCatalog(a);
    if (!resumed) {
      try {
        if (a) {
          // un despliegue cambió el catálogo a media carrera: esa ya no se puede validar y la entrada está pagada
          logRun(a.runId, { ev: 'room_released', runId: a.runId, userId, serverCatalog: catId });
          drop(s.f('attempt'));
        }
        const fresh = { runId: randomBytes(16).toString('hex'), startedAt: t, expiresAt: t + durationMs + expiryMarginMs, catalog: catId, v: version };
        createJson(join(dir, eventId, 'room.json'), { catalog: catId, v: version, at: t });
        if (createJson(s.f('attempt'), fresh)) {
          a = fresh;
          logRun(a.runId, { ev: 'start', mode: 'room', roomId: eventId, runId: a.runId, userId, startedAt: new Date(t).toISOString(), expiresAt: new Date(a.expiresAt).toISOString(), catalog: catId, v: version, durationMs });
        } else a = readJson(s.f('attempt')); // otro proceso ganó la carrera: su intento es EL intento
        if (!a) throw new Error('attempt');
      } catch { return reply(503, { error: storage().error }); }
    }
    return reply(200, {
      runId: a.runId, seed: roomSeedFor(salt, eventId), serverTime: t, v: a.v, catalog: a.catalog, catalogHash: catHash, durationS: durationMs / 1000,
      expiresAt: a.expiresAt, mode: 'room', roomId: eventId, sessionId: s.entry.sessionId, startedAt: a.startedAt, resumed,
    });
  }

  async function get({ userId, bodyText = '', params = {} }) {
    if (bodyText) return reply(400, { error: 'unexpected_body' });
    if (!ROOM_ID_RE.test(params.id ?? '')) return badId;
    const eventId = params.id.toLowerCase();
    const { entry, attempt, result, sent } = seat(eventId, userId);
    return reply(200, {
      roomId: eventId, joined: !!entry, sessionId: entry?.sessionId ?? null, started: !!attempt,
      startedAt: attempt?.startedAt ?? null, expiresAt: attempt?.expiresAt ?? null, serverTime: now(),
      validated: result?.ok === true, submitted: sent, score: result?.ok ? result.score : null,
      rejected: result && !result.ok ? result.error : null,
    });
  }

  return { rooms, local: { [ROOM_STATUS_ROUTE]: status, [ROOM_START_ROUTE]: start, [ROOM_GET_ROUTE]: get } };
}
