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
// Estados de un jugador en una sala y qué hace cada llamada. Solo cobra start-room-sp; join-room va siempre con
// `getLobbyQuote=true` (da la sesión que ya hubiera o una reserva, sin cobrar). Todo bajo `paying.json`: con otro
// dispositivo a medias → 409 room_join_in_progress. El estado está en disco, así que reiniciar no lo cambia.
//
//   estado       en disco               POST join-room                          POST start-room-sp (isLobby=true)
//   sin reserva  nada (o quote          comprueba sala, precio y vale;          409 room_join_first
//                `rejected`)            reenvía → reservada / con entrada
//   reservada    quote                  como sin reserva: la nueva sustituye    solo con ESA reserva: pasa a incierta y se
//                                       a la vieja, que deja de poder pagarse   envía. 2xx → con entrada; 4xx → reservada;
//                                                                               5xx, 408, 429, corte → sigue incierta
//   incierta     quote `uncertain`      PREGUNTA (otro join-room, sin vale):    PREGUNTA igual: sesión → con entrada, sin
//                                       sesión → con entrada, sin mirar el      cobrar; fallo o ambiguo → 502; otra reserva →
//                                       precio; fallo o ambiguo → 502; otra     se tira, y se envía la VIEJA. Si ahora da
//                                       reserva (no hubo cobro) → se tira, y    4xx → `rejected` y 409 room_quote_rejected
//                                       si precio, moneda y vale confirmados
//                                       son los de la vieja, devuelve la vieja;
//                                       si no, 409 fee_changed                  (de pago y antes de DOUBT_MS desde el
//                                                                               último envío: 409 room_entry_unsettled)
//   con entrada  entry                  la sesión, sin salir a Funtico          la sesión, sin salir a Funtico
//   jugada       result, sent o         409 room_already_played                 409 room_already_played
//                attempt caducado
//
// Con isLobby=false nunca se reenvía: con entrada → la sesión, jugada → 409 room_already_played, resto → 409
// room_join_first. Incierta sin cobro y con el catálogo cambiado → 409 room_catalog_changed (join y start).
//
// Volumen: `<dataDir>/funtico/triage/rooms/<eventId>/room.json` (catálogo con el que se empezó a jugar) y
// `<eventId>/<userId>/`: quote.json (reserva y lo que confirmó el jugador, `fee`; `uncertain` = se mandó el start y no se sabe si cobró), entry.json (sesión pagada), attempt.json (el intento), result.json
// (veredicto; una vez escrito, los reintentos mandan ESE y no otros toques), tried.json (ya se intentó enviar),
// sending.json (envío en curso), paying.json (entrada en curso) y sent.json (Funtico lo aceptó).
// De sent.json solo cuenta que exista: su contenido no se lee. Un result.json corrupto se rehace con el veredicto que el
// replay dejó en `runs/<runId>.jsonl`, y el dañado queda al lado (`result.json.<azar>.corrupt`, los 3 últimos). Sin un
// veredicto claro → 503 room_result_corrupt y nada se toca: ni se repite la partida ni se aceptan otros toques. Hay que
// mirarlo a mano. entry, attempt y quote dañados → 503 storage_unavailable, nunca «no existe»: se volvería a cobrar o a
// jugar. Con room.json dañado no se sabe con qué catálogo se juega la sala: nadie más paga (503) hasta que se arregle.
// Preguntar sin pagar sí contesta (409 room_unavailable, o room_entry_used si consta pagada y sin intentos), para poder
// renunciar. Antes de DOUBT_MS desde un envío sin aclarar, preguntar da 409 room_entry_unsettled, esté room.json sano o no.
// `<eventId>/tokens/<sha256 del token>.json`: de quién es el token con el que se entró o empezó, para poder validar y
// guardar la carrera aunque Funtico no conteste. No se purga: es lo que impide un segundo intento.
import { readFileSync, readdirSync, writeFileSync, linkSync, renameSync, unlinkSync, existsSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirGrown, syncDir, writeSynced } from './funtico-durable.js';

export const ROOM_SIZE = 5;
export const ROOM_STATUS_ROUTE = 'GET /rooms/status';
export const ROOM_START_ROUTE = 'POST /room/:id/start';
export const ROOM_GET_ROUTE = 'GET /room/:id';
/** Id de sala: UUID con guiones. Se compara en minúsculas: para Funtico (.NET) las mayúsculas son la misma sala. */
export const ROOM_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROOM_KEY_LABEL = 'funtico-triage/room-seed/v1';
/**
 * Un cerrojo (`sending.json`, `paying.json`) más viejo que esto es de un proceso que murió a medias: el relay corta a los
 * 10 s por llamada y con un cerrojo echado hace siete como mucho (entrar con la reserva retirada: join-room, pre-paid, vouchers,
 * get-room, pre-paid, join-room y get-room), o sea 70 s. Si caducara antes, el que
 * va lento pisaría la reserva «incierta» de otro, que es lo que impide el segundo cobro.
 */
const LOCK_STALE_MS = 90 * 1000;
/**
 * Lo que se espera, desde el último envío de una entrada que pudo cobrarse, antes de creer a Funtico cuando dice que no la
 * tiene: puede tardar en enseñar el cobro. Mientras, no se envía ninguna reserva de pago, ni esa ni otra, que podría ser un
 * segundo cobro. Pasado ese rato se deja pagar, nada más: que no se cobró sigue sin constar.
 */
const DOUBT_MS = 2 * 60 * 1000;
/** Un `.tmp` más viejo que esto lo dejó un proceso que murió a medias. */
const TMP_STALE_MS = 60 * 60 * 1000;
/** Copias de un result.json dañado que se guardan por jugador y sala. */
const KEEP_CORRUPT = 3;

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
 * @param {Function} o.readRun    registro de una carrera (lista de entradas); lanza si no se puede leer entero
 */
export function createTriageRooms({ dir, salt, now, log, catId, catHash, version, durationMs, expiryMarginMs, maxTaps, replay, parseEvents, logRun, readRun }) {
  const userDir = (eventId, userId) => join(dir, eventId.toLowerCase(), String(userId));
  const readJson = (f) => { try { const x = JSON.parse(readFileSync(f, 'utf8')); return isObj(x) ? x : null; } catch { return null; } };
  /** Como `readJson`, pero null es solo «no existe»: lanza si el fichero no se puede leer, no pasa `good` o falta el directorio de salas. */
  function readStrict(f, good = isObj) {
    let text;
    try { text = readFileSync(f, 'utf8'); } catch (e) {
      if (e?.code !== 'ENOENT') throw e;
      statSync(dir); // volumen sin montar: también da ENOENT, y no dice nada de la plaza
      return null;
    }
    const x = JSON.parse(text);
    if (!isObj(x) || !good(x)) throw new Error('bad json');
    return x;
  }
  const goodEntry = (x) => typeof x.sessionId === 'string' && x.sessionId !== '';
  const goodRoom = (x) => typeof x.catalog === 'string' && x.v !== undefined;
  const goodAttempt = (x) => goodRoom(x) && typeof x.runId === 'string' && Number.isFinite(x.startedAt) && Number.isFinite(x.expiresAt);
  const goodPaid = (x) => isObj(x) && Number.isFinite(x.entryFee) && x.entryFee >= 0 && Number.isInteger(x.currency);
  const goodDate = (x) => x === undefined || Number.isFinite(x);
  /** Reserva entera: con una a medias se perdería el cobro en duda (`uncertain`, `doubt`) o su precio. */
  const goodQuote = (x) => typeof x.quoteId === 'string' && x.quoteId !== '' && goodPaid(x.fee) && Number.isFinite(x.at) && goodDate(x.sentAt)
    && [x.uncertain, x.rejected].every((b) => b === undefined || typeof b === 'boolean') && (x.doubt === undefined || (goodPaid(x.doubt) && Number.isFinite(x.doubt.at)));
  const drop = (f) => { try { unlinkSync(f); } catch { /* ya no está */ } };
  const tmpFor = (f) => `${f}.${randomBytes(6).toString('hex')}.tmp`;
  /** Los nombres nuevos, también a disco. Si falla, el cambio ya está hecho y vale: se avisa (como en funtico-cases.js). */
  function keepDir(d) {
    try { syncDir(d); } catch { log.warn('[funtico-triage] no se pudo asegurar en disco un directorio de salas'); }
  }
  /** Con lo recién creado ya en disco, padres incluidos: si se perdiera la carpeta, se perdería la reserva «incierta» de dentro. */
  const makeDir = (d) => { for (const x of mkdirGrown(d)) keepDir(x); };
  // `dir` y lo de encima puede ser recién creado (primer arranque): rooms, triage y funtico en el directorio de datos
  for (let d = dirname(dir), i = 0; i < 3; i++, d = dirname(d)) keepDir(d);
  function replaceJson(f, data) {
    const tmp = tmpFor(f);
    try { writeSynced(tmp, JSON.stringify(data)); renameSync(tmp, f); } catch (e) { drop(tmp); throw e; }
    keepDir(dirname(f));
  }
  /** Crea `f` solo si no existe y ya con todo el contenido (link es atómico). false = ya estaba. */
  function createJson(f, data, write = writeSynced) {
    const tmp = tmpFor(f);
    try { write(tmp, JSON.stringify(data)); } catch (e) { drop(tmp); throw e; }
    try { linkSync(tmp, f); } catch (e) { if (e?.code === 'EEXIST') return false; throw e; } finally { drop(tmp); }
    if (write === writeSynced) keepDir(dirname(f));
    return true;
  }
  /** Un cerrojo no espera al disco: tras un corte de luz no queda nadie a quien parar, y uno vacío ya caduca (`staleFile`). */
  const createLock = (f, data) => createJson(f, data, (tmp, text) => writeFileSync(tmp, text, { flag: 'wx' }));
  /** Quita los `.tmp` de un proceso que murió a medias. Uno en uso dura milisegundos: solo se tocan los viejos. */
  function pruneTmp(d) {
    try {
      for (const n of readdirSync(d)) {
        const f = join(d, n);
        if (n.endsWith('.tmp') && Date.now() - (statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > TMP_STALE_MS) drop(f);
      }
    } catch { /* no está o no se deja leer: ya se quitarán */ }
  }
  const unreadable = (f) => { log.error(`[funtico-triage] no se pudo leer el estado de una sala: ${f.slice(dir.length + 1)}`); return fail(503, 'storage_unavailable'); };
  const goodResult = (x) => isObj(x) && (x.ok === true ? Number.isFinite(x.score) : x.ok === false && Number.isInteger(x.status) && typeof x.error === 'string');
  /**
   * El resultado que dio el replay a ese intento, sacado de su registro, o null. Se escribe antes que result.json. Si hay
   * varios veredictos y no dicen lo mismo, no se sabe cuál fue el bueno: null.
   */
  function loggedResult(attempt, userId, eventId) {
    if (!/^[0-9a-f]{32}$/.test(attempt?.runId ?? '')) return null;
    let run; let all;
    try { run = readRun(attempt.runId); all = run.filter((x) => x?.ev === 'verdict' && x.runId === attempt.runId && x.userId === userId); } catch { return null; }
    const [v] = all;
    if (!v || all.some((x) => x.ok !== v.ok || x.score !== v.score || x.reason !== v.reason)) return null;
    // en un rechazo por un toque, `at` es el índice del toque y no la fecha: vale la del envío, apuntado justo antes. Sin
    // ninguna de las dos no se pone: la de la reparación no es la suya
    const sentAt = run.slice(0, run.indexOf(v)).findLast((x) => x?.ev === 'submit' && x.userId === userId)?.at;
    const ms = Date.parse(typeof v.at === 'string' ? v.at : sentAt);
    const at = Number.isFinite(ms) ? ms : undefined;
    const row = v.ok
      ? { ok: true, runId: v.runId, score: v.score, hits: v.hits, misses: v.misses, endMs: v.endMs, flags: v.flags, sendGapMs: v.sendGapMs, at, recovered: true }
      : { ok: false, runId: v.runId, status: { run_expired: 410, bad_events: 400, catalog_mismatch: 409 }[v.reason] ?? 422, error: v.reason, at, recovered: true };
    return goodResult(row) && (!v.ok || v.roomId === eventId.toLowerCase()) ? row : null;
  }
  const toldCorrupt = new Set(); // un aviso por fichero y arranque: el cliente pregunta muchas veces
  /** Deja solo las últimas copias dañadas de `file`. Nunca toca `file`, ni `mine`, que es la recién hecha. */
  function pruneCorrupt(file, mine) {
    try {
      const d = dirname(file);
      const isCopy = (n) => n.startsWith(`${basename(file)}.`) && n.endsWith('.corrupt') && join(d, n) !== mine;
      // ctime = cuándo se apartó; otro proceso puede haber quitado ya alguna
      const old = readdirSync(d).filter(isCopy).map((n) => ({ f: join(d, n), t: statSync(join(d, n), { throwIfNoEntry: false })?.ctimeMs ?? 0 }));
      for (const x of old.sort((a, b) => b.t - a.t).slice(KEEP_CORRUPT - 1)) drop(x.f);
    } catch { /* sobra alguna copia: ya se quitará */ }
  }
  /**
   * result.json, o null si no existe. Dañado: se rehace con el registro de la carrera. Si no se puede → `{ ok: false,
   * unread: true, status: 503, error }`, que cuenta como que HAY resultado: nunca se vuelve a pasar el replay ni a jugar.
   */
  function readResult(eventId, userId, attempt) {
    const file = join(userDir(eventId, userId), 'result.json');
    let text;
    try { text = readFileSync(file, 'utf8'); } catch (e) {
      if (e?.code === 'ENOENT') return null;
      // no se deja leer (permisos, disco), pero puede estar bien: vale el veredicto del registro, sin tocar el fichero
      return loggedResult(attempt, userId, eventId) ?? { ...unreadable(file), unread: true };
    }
    const parse = (s) => { try { const x = JSON.parse(s); return goodResult(x) ? x : null; } catch { return null; } };
    const good = parse(text);
    if (good) return good;
    const name = `${eventId.toLowerCase()}/${userId}/result.json (carrera ${attempt?.runId ?? 'desconocida'})`;
    const row = loggedResult(attempt, userId, eventId);
    if (!row) {
      if (!toldCorrupt.has(file)) log.error(`[funtico-triage] resultado de sala dañado y sin veredicto claro en el registro, hay que revisarlo a mano: ${name}`);
      toldCorrupt.add(file);
      return { ...fail(503, 'room_result_corrupt'), unread: true };
    }
    // primero la copia y luego el cambio, que es atómico: nunca hay un momento sin result.json
    const aside = `${file}.${randomBytes(6).toString('hex')}.corrupt`;
    try {
      for (let i = 0; ; i++) {
        // si otro proceso cambia el fichero justo mientras se enlaza, el kernel da ENOENT aunque nunca falte: otra vez
        try { linkSync(file, aside); break; } catch (e) { if (e?.code !== 'ENOENT' || i >= 20) throw e; }
      }
      let fixed = null;
      // otro proceso que también repara puede haber quitado ya esta copia: no impide rehacer el fichero
      try { fixed = parse(readFileSync(aside, 'utf8')); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
      if (fixed) { drop(aside); return fixed; } // otro proceso lo rehízo mientras tanto
      replaceJson(file, row);
    } catch { drop(aside); return { ...storage(), unread: true }; }
    pruneCorrupt(file, aside);
    log.warn(`[funtico-triage] resultado de sala dañado, rehecho con el registro: ${name}`);
    return row;
  }
  const filesOf = (eventId, userId) => (n) => join(userDir(eventId, userId), `${n}.json`);
  /** Lo que hay de un jugador en una sala. `bad`: la entrada o el intento están y no se pueden leer (503); no es «no existe». */
  const seat = (eventId, userId) => {
    const f = filesOf(eventId, userId);
    let bad = null;
    const strict = (n, good) => { try { return readStrict(f(n), good); } catch { bad ??= unreadable(f(n)); return null; } };
    const entry = strict('entry', goodEntry);
    const attempt = strict('attempt', goodAttempt);
    return { f, entry, attempt, bad, result: readResult(eventId, userId, attempt), sent: existsSync(f('sent')) };
  };
  /** Hay resultado pero no se puede leer, y no consta entregado: el motivo (503), o null. */
  const lostResult = (s) => (s.result?.unread && !s.sent ? fail(s.result.status, s.result.error) : null);
  /**
   * Cerrojo en disco: vale entre dispositivos, procesos y contenedores del mismo volumen. → su dueño (para soltarlo), o
   * null si lo tiene otro. El caducado se aparta con rename: si dos lo intentan, solo uno se lo lleva.
   */
  function takeLock(f) {
    const t = now();
    const mine = { at: t, owner: randomBytes(12).toString('hex') };
    if (createLock(f, mine)) return mine.owner;
    const held = readJson(f);
    if (held ? t - held.at <= LOCK_STALE_MS : !staleFile(f)) return null;
    const aside = `${f}.${mine.owner}.old`;
    try { renameSync(f, aside); } catch { return null; }
    try {
      // entre leerlo y apartarlo otro pudo renovarlo: ese está vivo y se devuelve a su sitio
      if (readJson(aside)?.owner !== held?.owner) { try { linkSync(aside, f); } catch { /* ya hay otro */ } return null; }
      return createLock(f, mine) ? mine.owner : null;
    } finally { drop(aside); }
  }
  /** Cerrojo ilegible (disco lleno, corte de luz): se mira la fecha del fichero. */
  const staleFile = (f) => { try { return Date.now() - statSync(f).mtimeMs > LOCK_STALE_MS; } catch { return false; } };
  const freeLock = (f, owner) => { if (readJson(f)?.owner === owner) drop(f); };
  const tokenFile = (eventId, token) => join(dir, eventId.toLowerCase(), 'tokens', `${token}.json`);
  /**
   * Entrada de pago ya enviada que Funtico rechazó al repetirla: pudo gastarse (cobrada) la primera vez, y que Funtico aún no
   * enseñe el cobro no lo desmiente. Pasa a la reserva siguiente y solo se va cuando consta la entrada: el tiempo no aclara
   * nada. → { entryFee, currency, at }, o null.
   */
  const doubtOf = (q) => (q?.uncertain && q.fee && q.fee.entryFee !== 0 ? { entryFee: q.fee.entryFee, currency: q.fee.currency, at: q.sentAt ?? q.at } : q?.doubt ?? null);
  /** Lo que falta (ms) para creer a Funtico si dice que no cobró aquella entrada; 0 = ya, o no hay ninguna. */
  const waitOf = (doubt) => (doubt ? Math.max(0, doubt.at + DOUBT_MS - now()) : 0);
  /** Lo que falta (ms) para poder enviar esta reserva. Una gratis no espera, aunque arrastre la duda de otra de pago. */
  const sendWait = (q) => (q?.fee?.entryFee === 0 ? 0 : waitOf(doubtOf(q)));
  /** ¿Es aún pronto para enviar esta reserva de pago? Lo único que caduca a los DOUBT_MS. */
  const tooSoon = (q) => sendWait(q) > 0;
  const played = (s) => s.result || s.sent || (s.attempt && now() > s.attempt.expiresAt);
  /** Lo que impide entrar o pagar, sea cual sea la reserva, o null. Jugada va antes que ilegible: lo está igual. */
  const closedSeat = (s) => lostResult(s) ?? (played(s) ? fail(409, 'room_already_played') : s.bad);
  const sameCatalog = (a) => a.catalog === catId && a.v === version;
  /**
   * ¿Se ha empezado a jugar la sala? (`live`) y, si ya no es con el catálogo de ahora, el motivo para no dejar pagar. Con
   * room.json ilegible no se sabe con cuál: cuenta como empezada y tampoco se paga.
   */
  const roomBlock = (eventId) => {
    const file = join(dir, eventId.toLowerCase(), 'room.json');
    let room;
    try { room = readStrict(file, goodRoom); } catch { return { live: true, blocked: unreadable(file).error }; }
    return { live: !!room, blocked: room && !sameCatalog(room) ? 'room_catalog_changed' : null };
  };
  const storage = () => { log.error('[funtico-triage] no se pudo guardar el estado de una sala'); return fail(503, 'storage_unavailable'); };

  // ---- lo que usa el relay (userId siempre del token) ----
  const rooms = {
    configured: true,
    supported: supportedRoom,

    feeOf: roomFee,

    /** Apunta de quién es el token (`token` = su sha256) en esta sala; el usuario lo dio Funtico con ese mismo token. */
    link({ userId, eventId, token }) {
      try {
        makeDir(join(dir, eventId.toLowerCase(), 'tokens'));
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
        makeDir(d);
        const lock = takeLock(join(d, 'paying.json'));
        for (const x of [d, dirname(d), join(dirname(d), 'tokens')]) pruneTmp(x);
        return lock ? { ok: true, lock } : fail(409, 'room_join_in_progress');
      } catch { return storage(); }
    },
    endPay({ userId, eventId, lock }) { freeLock(join(userDir(eventId, userId), 'paying.json'), lock); },

    /**
     * Antes de reenviar join-room. → { ok, sessionId } (ya está dentro) | { ok, uncertain, quoteId, fee, blocked } (hay un
     * start de resultado incierto: preguntar a Funtico si cobró y, si no, seguir con ESA reserva; con `rejected`, Funtico ya
     * no la quiere: preguntar igual y, si no cobró, pedir otra) | { ok, blocked, known } | { ok:false, … }. `blocked` = motivo para no pagar,
     * que no vale para quien ya pagó (`room_catalog_changed`, o `storage_unavailable` si no se puede saber); `known` = este relay ya dio por buena la sala;
     * `wait` = hay una entrada que pudo cobrarse y aún es pronto para creer a Funtico si dice que no.
     */
    beforeJoin({ userId, eventId }) {
      const s = seat(eventId, userId);
      const closed = closedSeat(s);
      if (closed) return closed;
      if (s.entry) return { ok: true, sessionId: s.entry.sessionId };
      let q; // una reserva que no se puede leer pudo cobrarse: no es «sin reserva»
      try { q = readStrict(s.f('quote'), goodQuote); } catch { return unreadable(s.f('quote')); }
      const { live, blocked } = roomBlock(eventId);
      const wait = waitOf(doubtOf(q)) > 0;
      if (q?.uncertain) return { ok: true, uncertain: true, rejected: q.rejected === true, quoteId: q.quoteId, fee: q.fee, blocked, known: true, wait };
      return { ok: true, blocked, known: !!q || live, wait };
    },

    /** join-room respondió bien: reserva (quoteId, con lo que confirmó el jugador en `fee`) o sesión que ya existía (sessionId = entrada hecha). */
    joined({ userId, eventId, quoteId, sessionId, fee }) {
      const f = filesOf(eventId, userId);
      try {
        if (sessionId) { replaceJson(f('entry'), { sessionId, at: now() }); drop(f('quote')); return null; }
        const doubt = doubtOf(readStrict(f('quote'), goodQuote));
        replaceJson(f('quote'), { quoteId, fee, at: now(), ...(doubt ? { doubt } : {}) });
      } catch { return storage(); }
      return null;
    },

    /**
     * Antes de reenviar start-room-sp: solo con la reserva que este relay vio de este jugador en esta sala.
     * → { ok, sessionId } (ya está dentro) | { ok, retry, wait, blocked, fee, sentAt } | { ok:false, … }.
     * `retry` = ya se envió antes sin saber qué pasó: hay que preguntar a Funtico si cobró ANTES de repetirlo. `wait` = y
     * aunque diga que no, aún es pronto para creerlo y no se repite.
     */
    beforeStart({ userId, eventId, id, isLobby }) {
      const s = seat(eventId, userId);
      const closed = closedSeat(s);
      if (closed) return closed;
      if (s.entry) return { ok: true, sessionId: s.entry.sessionId };
      let q;
      try { q = readStrict(s.f('quote'), goodQuote); } catch { return unreadable(s.f('quote')); }
      if (!isLobby || !q?.quoteId || q.quoteId !== id || q.rejected) return fail(409, 'room_join_first');
      // el join de justo antes ya ha preguntado y Funtico no enseña el cobro: aún es pronto para creerlo
      if (!q.uncertain && tooSoon(q)) return fail(409, 'room_entry_unsettled');
      return { ok: true, retry: q.uncertain === true, wait: tooSoon(q), blocked: roomBlock(eventId).blocked, fee: q.fee, sentAt: q.sentAt ?? q.at };
    },

    /** Justo antes de enviar el start: la reserva queda como incierta hasta saber el resultado. */
    starting({ userId, eventId }) {
      const f = filesOf(eventId, userId);
      try {
        const q = readStrict(f('quote'), goodQuote);
        if (!q) return storage(); // sin la reserva no quedaría constancia de por cuánto fue
        replaceJson(f('quote'), { ...q, uncertain: true, sentAt: now() });
      } catch { return storage(); }
      return null;
    },

    /** Funtico no aceptó el token al repetir el start: ese envío no pudo cobrar, así que la espera sigue contando desde el de antes. */
    startUnsent({ userId, eventId, sentAt }) {
      const f = filesOf(eventId, userId);
      try {
        const q = readStrict(f('quote'), goodQuote);
        if (q) replaceJson(f('quote'), { ...q, sentAt });
      } catch { storage(); }
    },

    /** Funtico dijo que no (4xx claro). En un reintento la reserva pudo gastarse antes: se retira y se vuelve a preguntar. */
    startRejected({ userId, eventId, retry }) {
      const f = filesOf(eventId, userId);
      try {
        const old = readStrict(f('quote'), goodQuote);
        if (!old) { storage(); return; } // no hay reserva que retirar: escribir media sería perder la duda
        const { uncertain, ...q } = old;
        replaceJson(f('quote'), retry ? { ...q, uncertain, rejected: true } : q);
      } catch { storage(); }
    },

    started({ userId, eventId, sessionId }) {
      const f = filesOf(eventId, userId);
      try { replaceJson(f('entry'), { sessionId, at: now() }); drop(f('quote')); } catch { return storage(); }
      return null;
    },

    /**
     * end-room-sp ya descifrado. → { ok, done, score } (Funtico ya lo tiene; `score` null = aquí ya no se sabe) | { ok, score, retry, events, lock } (hay que enviarlo y
     * llamar a `finishEnd` pase lo que pase) | { ok:false, status, error }.
     */
    beginEnd({ userId, eventId, sessionId, gameEvents, clientScore }) {
      const t = now();
      const s = seat(eventId, userId);
      if (!s.entry) return s.bad ?? fail(403, 'room_not_joined');
      if (s.entry.sessionId !== sessionId) return fail(409, 'room_session_mismatch');
      let result = s.result;
      if (s.sent) return { ok: true, done: true, score: result?.score ?? null };
      if (!result) {
        const a = s.attempt;
        if (!a) return s.bad ?? fail(409, 'room_not_started');
        // forma o catálogo equivocados: no hubo replay, así que no se gasta el intento
        const header = parseEvents(gameEvents, maxTaps)?.header;
        if (!header) return fail(400, 'bad_events');
        if (!sameCatalog(a)) return fail(409, 'room_restart_required');
        if (header.triage !== version || header.catalog !== a.catalog) return fail(409, 'catalog_mismatch');
      } else if (!result.ok) return fail(result.status, result.error);

      // un solo envío en curso, también entre dos contenedores sobre el mismo volumen. Va antes del replay: dos a la vez
      // dejarían dos veredictos en el registro, y con ellos no se podría rehacer un result.json dañado
      let lock = null;
      const stop = (r) => { freeLock(s.f('sending'), lock); return r; };
      try {
        lock = takeLock(s.f('sending'));
        if (!lock) return fail(409, 'room_submit_in_progress');
        // otro pudo acabar entre la primera lectura y el cerrojo
        const last = seat(eventId, userId);
        if (last.sent) return stop({ ok: true, done: true, score: last.result?.score ?? null });
        result = last.result;
        if (!result) {
          if (last.bad) return stop(last.bad);
          const a = last.attempt;
          if (a?.runId !== s.attempt.runId) return stop(fail(409, 'room_restart_required'));
          const r = replay({ ...a, mode: 'room', roomId: eventId.toLowerCase() }, a.runId, userId, gameEvents, clientScore, t, roomSeedFor(salt, eventId));
          const row = r.ok
            ? { ok: true, runId: a.runId, score: r.score.score, hits: r.score.hits, misses: r.score.misses, endMs: r.score.endMs, flags: r.flags, sendGapMs: r.sendGapMs, at: t }
            : { ok: false, runId: a.runId, status: r.status, error: r.error, at: t };
          result = createJson(s.f('result'), row) ? row : readResult(eventId, userId, a);
          if (!result) return stop(storage());
        }
        if (!result.ok) return stop(fail(result.status, result.error));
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
        if (result?.runId) logRun(result.runId, { ev: 'room_sent', runId: result.runId, userId, score: result.score });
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
    if (!s.entry) return s.bad ? reply(s.bad.status, { error: s.bad.error }) : reply(403, { error: 'room_not_joined' });
    const lost = lostResult(s);
    if (lost) return reply(lost.status, { error: lost.error });
    if (s.result || s.sent) return reply(409, { error: 'room_already_played' });
    if (s.bad) return reply(s.bad.status, { error: s.bad.error });
    const t = now();
    let a = s.attempt;
    let lock = null;
    if (a && t > a.expiresAt) return reply(410, { error: 'run_expired' });
    const resumed = !!a && sameCatalog(a);
    if (!resumed) {
      try {
        if (a) {
          // un despliegue cambió el catálogo a media carrera: esa ya no se puede validar y la entrada está pagada. Con el
          // cerrojo del envío: ni otro contenedor la suelta a la vez ni se suelta una que se está validando
          lock = takeLock(s.f('sending'));
          if (!lock) return reply(503, { error: 'room_submit_in_progress' });
          const last = seat(eventId, userId);
          if (last.result || last.sent) return reply(409, { error: 'room_already_played' });
          if (last.bad) return reply(last.bad.status, { error: last.bad.error });
          if (last.attempt?.runId === a.runId) {
            logRun(a.runId, { ev: 'room_released', runId: a.runId, userId, serverCatalog: catId });
            drop(s.f('attempt'));
          } // si no, otro ya la ha cambiado: vale la suya
        }
        const fresh = { runId: randomBytes(16).toString('hex'), startedAt: t, expiresAt: t + durationMs + expiryMarginMs, catalog: catId, v: version };
        createJson(join(dir, eventId, 'room.json'), { catalog: catId, v: version, at: t });
        if (createJson(s.f('attempt'), fresh)) {
          a = fresh;
          logRun(a.runId, { ev: 'start', mode: 'room', roomId: eventId, runId: a.runId, userId, startedAt: new Date(t).toISOString(), expiresAt: new Date(a.expiresAt).toISOString(), catalog: catId, v: version, durationMs });
        } else a = readStrict(s.f('attempt'), goodAttempt); // otro proceso ganó la carrera: su intento es EL intento
        if (!a) throw new Error('attempt');
      } catch { return reply(503, { error: storage().error }); } finally { if (lock) freeLock(s.f('sending'), lock); }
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
    // con un «sin nada» el cliente olvida la sala: si no se puede leer, se dice
    let entry; let attempt; let result; let q; let sent;
    let file = userDir(eventId, userId); // el que se está leyendo, para el aviso
    try {
      const read = (n, good) => { file = join(userDir(eventId, userId), `${n}.json`); return readStrict(file, good); };
      entry = read('entry', goodEntry);
      attempt = read('attempt', goodAttempt);
      q = entry ? null : read('quote', goodQuote);
      file = userDir(eventId, userId);
      sent = statSync(join(userDir(eventId, userId), 'sent.json'), { throwIfNoEntry: false }) !== undefined;
      result = readResult(eventId, userId, attempt);
      statSync(dir); // desmontado a media lectura: los «no existe» de arriba no valen
    } catch {
      return reply(503, { error: unreadable(file).error });
    }
    const lost = lostResult({ result, sent });
    if (lost) return reply(lost.status, { error: lost.error });
    if (result?.unread) result = null; // entregada: la puntuación la tiene Funtico, aquí ya no se sabe
    const doubt = doubtOf(q);
    const reserved = q?.uncertain && !q.rejected && q.fee ? { entryFee: q.fee.entryFee, currency: q.fee.currency } : null;
    return reply(200, {
      // entrada enviada sin saber si se cobró: solo se puede seguir confirmando ESTE precio
      reserved,
      // sin reserva que seguir, pero hubo una de ese precio que pudo cobrarse: no se puede decir «no se ha cobrado»
      doubt: doubt && { entryFee: doubt.entryFee, currency: doubt.currency },
      // lo que falta para que se deje pagar (409 room_entry_unsettled): cuenta desde el último envío, no desde que se mira.
      // Sin reserva que seguir se pagaría otra nueva, que espera por la duda aunque la última que se pidió fuera gratis
      waitMs: reserved ? sendWait(q) : waitOf(doubt),
      roomId: eventId, joined: !!entry, sessionId: entry?.sessionId ?? null, started: !!attempt,
      startedAt: attempt?.startedAt ?? null, expiresAt: attempt?.expiresAt ?? null, serverTime: now(),
      validated: result?.ok === true, submitted: sent, score: result?.ok ? result.score : null,
      rejected: result && !result.ok ? result.error : null,
    });
  }

  return { rooms, local: { [ROOM_STATUS_ROUTE]: status, [ROOM_START_ROUTE]: start, [ROOM_GET_ROUTE]: get } };
}
