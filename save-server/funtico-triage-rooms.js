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
// `<eventId>/<userId>/`: quote.json (reserva; `uncertain` = se mandó el start y no se sabe si cobró), entry.json (sesión pagada), attempt.json (el intento), result.json
// (veredicto; una vez escrito, los reintentos mandan ESE y no otros toques), tried.json (ya se intentó enviar),
// sending.json (envío en curso), paying.json (entrada en curso) y sent.json (Funtico lo aceptó).
// `<eventId>/tokens/<sha256 del token>.json`: de quién es el token con el que se entró o empezó, para poder validar y
// guardar la carrera aunque Funtico no conteste. No se purga: es lo que impide un segundo intento.
import { mkdirSync, readFileSync, writeFileSync, linkSync, renameSync, unlinkSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';

export const ROOM_SIZE = 5;
export const ROOM_STATUS_ROUTE = 'GET /rooms/status';
export const ROOM_START_ROUTE = 'POST /room/:id/start';
export const ROOM_GET_ROUTE = 'GET /room/:id';
/** Id de sala: UUID con guiones. Se compara en minúsculas: para Funtico (.NET) las mayúsculas son la misma sala. */
export const ROOM_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROOM_KEY_LABEL = 'funtico-triage/room-seed/v1';
/**
 * Un cerrojo (`sending.json`, `paying.json`) más viejo que esto es de un proceso que murió a medias: el relay corta a los
 * 10 s por llamada y con un cerrojo echado hace cuatro como mucho.
 */
const LOCK_STALE_MS = 60 * 1000;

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

/** Entrada de la sala tal como hay que confirmarla, o null si no está clara. `currency` = tipo de `ticket` (0 gratis, 1 moneda). */
export function roomFee(cfg) {
  const { type, currency_amount: amount } = cfg.ticket;
  const currency = type ?? 0;
  if (Number.isFinite(amount)) return { entryFee: amount, currency };
  return currency === 0 ? { entryFee: 0, currency } : null;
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
  /**
   * Cerrojo en disco: vale entre dispositivos, procesos y contenedores del mismo volumen. → su dueño (para soltarlo), o
   * null si lo tiene otro. El caducado se aparta con rename: si dos lo intentan, solo uno se lo lleva.
   */
  function takeLock(f) {
    const t = now();
    const mine = { at: t, owner: randomBytes(12).toString('hex') };
    if (createJson(f, mine)) return mine.owner;
    const held = readJson(f);
    if (held ? t - held.at <= LOCK_STALE_MS : !staleFile(f)) return null;
    const aside = `${f}.${mine.owner}.old`;
    try { renameSync(f, aside); } catch { return null; }
    try {
      // entre leerlo y apartarlo otro pudo renovarlo: ese está vivo y se devuelve a su sitio
      if (readJson(aside)?.owner !== held?.owner) { try { linkSync(aside, f); } catch { /* ya hay otro */ } return null; }
      return createJson(f, mine) ? mine.owner : null;
    } finally { drop(aside); }
  }
  /** Cerrojo ilegible (disco lleno, corte de luz): se mira la fecha del fichero. */
  const staleFile = (f) => { try { return Date.now() - statSync(f).mtimeMs > LOCK_STALE_MS; } catch { return false; } };
  const freeLock = (f, owner) => { if (readJson(f)?.owner === owner) drop(f); };
  const tokenFile = (eventId, token) => join(dir, eventId.toLowerCase(), 'tokens', `${token}.json`);
  const played = (s) => s.result || s.sent || (s.attempt && now() > s.attempt.expiresAt);
  const sameCatalog = (a) => a.catalog === catId && a.v === version;
  const storage = () => { log.error('[funtico-triage] no se pudo guardar el estado de una sala'); return fail(503, 'storage_unavailable'); };

  // ---- lo que usa el relay (userId siempre del token) ----
  const rooms = {
    configured: true,
    supported: supportedRoom,

    feeOf: roomFee,

    /** Apunta de quién es el token (`token` = su sha256) en esta sala; el usuario lo dio Funtico con ese mismo token. */
    link({ userId, eventId, token }) {
      try {
        mkdirSync(join(dir, eventId.toLowerCase(), 'tokens'), { recursive: true });
        createJson(tokenFile(eventId, token), { userId });
      } catch { storage(); }
    },
    /** Usuario apuntado para ese token en esta sala, o null (entonces hay que preguntar a Funtico). */
    linkedUser({ eventId, token }) {
      if (!ROOM_ID_RE.test(eventId)) return null;
      const id = readJson(tokenFile(eventId, token))?.userId;
      return Number.isSafeInteger(id) && id >= 0 ? id : null;
    },

    /**
     * UN cerrojo por jugador y sala para todo lo que puede cobrar (join-room y start-room-sp). → { ok, lock } y soltarlo
     * con `endPay` pase lo que pase. De paso comprueba que se puede escribir: cobrar y no poder apuntarlo sería peor.
     */
    beginPay({ userId, eventId, create }) {
      const d = userDir(eventId, userId);
      if (!create && !existsSync(d)) return fail(409, 'room_join_first');
      try {
        mkdirSync(d, { recursive: true });
        const lock = takeLock(join(d, 'paying.json'));
        return lock ? { ok: true, lock } : fail(409, 'room_join_in_progress');
      } catch { return storage(); }
    },
    endPay({ userId, eventId, lock }) { freeLock(join(userDir(eventId, userId), 'paying.json'), lock); },

    /**
     * Antes de reenviar join-room. → { ok, sessionId } (ya está dentro) | { ok, quoteId } (hay un start de resultado
     * incierto: se repite con ESA reserva) | { ok, blocked, known } | { ok:false, … }. `blocked` = motivo para no pagar,
     * que no vale para quien ya pagó; `known` = este relay ya dio por buena la sala.
     */
    beforeJoin({ userId, eventId }) {
      const s = seat(eventId, userId);
      if (played(s)) return fail(409, 'room_already_played');
      if (s.entry) return { ok: true, sessionId: s.entry.sessionId };
      const q = readJson(s.f('quote'));
      if (q?.uncertain && !q.rejected) return { ok: true, quoteId: q.quoteId };
      const room = readJson(join(dir, eventId.toLowerCase(), 'room.json'));
      return { ok: true, blocked: room && !sameCatalog(room) ? 'room_catalog_changed' : null, known: !!(q || room) };
    },

    /** join-room respondió bien: reserva (quoteId) o sesión que ya existía (sessionId = entrada hecha). */
    joined({ userId, eventId, quoteId, sessionId }) {
      const { f } = seat(eventId, userId);
      try {
        if (sessionId) { replaceJson(f('entry'), { sessionId, at: now() }); drop(f('quote')); } else replaceJson(f('quote'), { quoteId, at: now() });
      } catch { return storage(); }
      return null;
    },

    /**
     * Antes de reenviar start-room-sp: solo con la reserva que este relay vio de este jugador en esta sala, y dejándola
     * marcada como incierta hasta saber el resultado. → { ok, sessionId } (ya está dentro) | { ok, retry } | { ok:false, … }.
     */
    beforeStart({ userId, eventId, id, isLobby }) {
      const s = seat(eventId, userId);
      if (played(s)) return fail(409, 'room_already_played');
      if (s.entry) return { ok: true, sessionId: s.entry.sessionId };
      const q = readJson(s.f('quote'));
      if (!isLobby || !q?.quoteId || q.quoteId !== id || q.rejected) return fail(409, 'room_join_first');
      try { replaceJson(s.f('quote'), { ...q, uncertain: true }); } catch { return storage(); }
      return { ok: true, retry: q.uncertain === true };
    },

    /** Funtico dijo que no (4xx claro). En un reintento la reserva pudo gastarse antes: se retira y se vuelve a preguntar. */
    startRejected({ userId, eventId, retry }) {
      const { f } = seat(eventId, userId);
      const { uncertain, ...q } = readJson(f('quote')) ?? {};
      try { replaceJson(f('quote'), retry ? { ...q, uncertain, rejected: true } : q); } catch { storage(); }
    },

    started({ userId, eventId, sessionId }) {
      const { f } = seat(eventId, userId);
      try { replaceJson(f('entry'), { sessionId, at: now() }); drop(f('quote')); } catch { return storage(); }
      return null;
    },

    /**
     * end-room-sp ya descifrado. → { ok, done } (Funtico ya lo tiene) | { ok, score, retry, events, lock } (hay que enviarlo y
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
          ? { ok: true, runId: a.runId, score: r.score.score, hits: r.score.hits, misses: r.score.misses, endMs: r.score.endMs, flags: r.flags, sendGapMs: r.sendGapMs, at: t }
          : { ok: false, runId: a.runId, status: r.status, error: r.error, at: t };
        try { result = createJson(s.f('result'), row) ? row : readJson(s.f('result')); } catch { return storage(); }
        if (!result) return storage();
      }
      if (!result.ok) return fail(result.status, result.error);

      // un solo envío en curso, también entre dos contenedores sobre el mismo volumen
      let lock = null;
      try {
        lock = takeLock(s.f('sending'));
        if (!lock) return fail(409, 'room_submit_in_progress');
        const retry = !createJson(s.f('tried'), { at: t });
        // rastro para Funtico: la versión del contenido, SIN los toques (nombran los objetivos, y otros aún no han jugado)
        return { ok: true, score: result.score, retry, lock, events: [JSON.stringify({ triage: version, catalog: s.attempt?.catalog ?? catId })] };
      } catch { if (lock) freeLock(s.f('sending'), lock); return storage(); }
    },

    /** Cierra el envío: `sent` = Funtico lo tiene; si no, queda reintentable con el mismo resultado. */
    finishEnd({ userId, eventId, sent, lock }) {
      const { f, result } = seat(eventId, userId);
      if (sent) {
        // si esto falla, el reintento lo verá en el historial de Funtico (tried.json)
        try { createJson(f('sent'), { at: now() }); } catch { storage(); }
        if (result) logRun(result.runId, { ev: 'room_sent', runId: result.runId, userId, score: result.score });
      }
      freeLock(f('sending'), lock);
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
