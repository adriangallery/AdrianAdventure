// F12.9b (plan FUNTICO_ADVENTURE): el derecho a los expedientes con candado (3-5) también en el servidor, para no perderlo
// al cambiar de dispositivo. APAGADO por defecto: FUNTICO_CASES_ENABLED + FUNTICO_CASES_ITEM (GameItemId) +
// FUNTICO_CASES_ITEM_COUNT. Rutas propias del relay, siempre con el jugador del token (nunca el del cuerpo):
//   GET  /cases                                        → { open: [3], needs: [4] }  (needs = con candado y sin abrir)
//   POST /cases/needs { chapter }                      → apunta que ese expediente tiene candado; uno abierto sigue abierto
//   POST /cases/open  { chapter, by: items|purchase }  → lo abre para siempre; repetirlo da lo mismo
//   POST /cases/reserve { chapter, id }                → turno para cobrar: { …, turn, seconds } | { …, busy: segundos } | ya abierto
//   POST /cases/release { chapter, turn }              → suelta ese turno (el cliente sabe que no se cobró)
// F12.6b13: el turno evita que dos dispositivos del mismo jugador cobren a la vez. `id` es de quien compra y está guardado en
// su libro: repetirlo renueva SU turno. Cada concesión lleva un `turn` nuevo, así que un release que llega tarde no suelta
// una posterior. Un turno sin soltar es una compra dudosa: dura HOLD_MS y ni siquiera después se da otro sin que
// `verifyPurchase` diga que SEGURO que no hay compra.
// Varios procesos pueden compartir el libro (en un deploy conviven dos contenedores con el mismo /data, en la misma
// máquina): todo leer-decidir-guardar va dentro de `<jugador>.lock` (locked), que nunca se tiene cogido esperando a la red;
// lo decidido antes de esa espera se vuelve a decidir con el libro recién leído.
// `needs` lo dice el cliente (solo él sabe si el expediente ya estaba abierto antes de encender el candado) y únicamente
// puede perjudicar a quien lo manda. `open` no se lo cree: por ítems, este servidor lee la mochila con el token del
// jugador (no se gasta nada); por compra hace falta `verifyPurchase`, que HOY NO EXISTE: Funtico no ha dicho cómo se
// cobra ni cómo se consulta una compra. Sin él se contesta 409 `purchase_unavailable` y no se abre.
import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { mkdirGrown, syncDir, writeSynced } from './funtico-durable.js';

/** Expedientes que pueden llevar candado (los de src/funtico/campaign/gates.ts; un test comprueba que coinciden). */
export const GATED_CASES = Object.freeze([3, 4, 5]);

const reply = (status, error) => ({ status, body: { error } });
const INVALID = Object.freeze(reply(400, 'Invalid body'));
const UNAVAILABLE = Object.freeze(reply(502, 'funtico_unavailable'));
const LATE = Symbol('late');
/** Tope de `verifyPurchase` en el relay: menos que lo que espera el cliente (REMOTE_TIMEOUT_MS, gates.ts), para que el 504 llegue. */
export const VERIFY_MS = 2500;
/** Lo que dura un turno para cobrar sin soltarlo: de sobra sobre lo que el cliente espera un cobro (15 s, gates.ts). */
export const HOLD_MS = 120_000;
/** Lo que se espera al cerrojo del libro (con VERIFY_MS, aún menos que lo que espera el cliente). Pasado: error, sin turno. */
export const LOCK_WAIT_MS = 400;
/** Edad a la que un cerrojo se da por abandonado (proceso muerto): su tramo son milisegundos. */
export const LOCK_STALE_MS = 10_000;
/** Edad a la que, al arrancar, se borra un .tmp de quien murió escribiendo: escribirlo son milisegundos. */
export const TMP_STALE_MS = 3_600_000;
/** .tmp de la versión anterior, sueltos entre los libros: `<jugador>.json.<pid>.<uuid>.tmp`. */
const TMP_RE = /^([^.]+)\.json\.\d+\.[0-9a-f-]{36}\.tmp$/;
/** Carpeta de los .tmp de un jugador; solo existe mientras se escribe su libro (o si alguien murió escribiéndolo). */
const TMP_DIR_RE = /^[^.]+\.tmp$/;
/** Dos peticiones del mismo id llegadas con menos diferencia que esta no se dan por ordenadas (relojes de dos procesos). */
const ASKED_SLACK_MS = 50;
const HOLDER_RE = /^[A-Za-z0-9_-]{1,64}$/;

const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Cuántos hay del ítem en la respuesta de `GET /Inventory`; null = no se entiende («no se sabe» no es 0). */
function countItem(body, itemId) {
  if (!isObj(body) || !(Array.isArray(body.Items) || body.Items === null)) return null;
  let n = 0;
  for (const it of body.Items ?? []) {
    if (it?.IsGameItem === true && it.GameItemId === itemId && Number.isSafeInteger(it.Count) && it.Count > 0) n += it.Count;
  }
  return n;
}

/**
 * @param {object} o
 * @param {string} o.itemId      GameItemId que abre
 * @param {string} o.itemCount   cuántos hay que tener
 * @param {string} o.env         staging | production (cada uno con su libro)
 * @param {string|null} o.dir    <dataDir>/funtico
 * @param {null|((q:{userId:number,chapter:number,upstream:Function,doubt:null|{since:number}}) => Promise<boolean>)} [o.verifyPurchase]
 *        true = Funtico confirma que ESE jugador compró ESE expediente. false = SEGURO que no hay compra: es el permiso
 *        para cobrar en el cliente. Ante la duda (error, respuesta rara, consulta que puede ir con retraso) se lanza;
 *        cualquier otro valor cuenta como duda: 502, sin abrir. Por defecto no hay. `doubt` = hay un turno concedido en
 *        `since` (ms) que nadie ha soltado: pudo cobrar. false afirma también que ESE cobro ya no va a aparecer.
 *        `since: 0` = el turno apuntado está (o estaba) dañado y no se sabe de cuándo es. `since` es orientativo: no
 *        sirve para descartar una compra por ser anterior.
 * @param {number} [o.verifyMs]  tope desde que llega la petición (`since`: identificar al jugador, la cola y `verifyPurchase`):
 *        pasado, 504 `purchase_timeout`, sin abrir ni tocar el libro
 * @returns {null | {list:Function, needs:Function, open:Function, reserve:Function, release:Function}} null = apagado (a medias también, con aviso)
 */
export function createCases({ itemId, itemCount, env, dir, verifyPurchase = null, verifyMs = VERIFY_MS, log = console, now = () => Date.now() }) {
  const item = String(itemId ?? '').trim();
  const countText = String(itemCount ?? '').trim();
  const need = /^[1-9]\d{0,8}$/.test(countText) ? Number(countText) : null;
  if (!item || need === null) {
    log.warn('[funtico] FUNTICO_CASES_ENABLED sin FUNTICO_CASES_ITEM o FUNTICO_CASES_ITEM_COUNT válidos: expedientes apagados en el servidor');
    return null;
  }
  if (!dir) {
    log.warn('[funtico] expedientes sin directorio de datos: apagados en el servidor');
    return null;
  }
  const ledgerDir = join(dir, 'cases', env);
  let grown;
  try { grown = mkdirGrown(ledgerDir); } catch {
    log.warn('[funtico] expedientes: no se pudo crear su directorio; apagados en el servidor');
    return null;
  }
  // Las carpetas recién creadas, también a disco: si un corte de luz se las llevara, se iría el turno de quien está cobrando.
  // Las de encima, siempre: las pudo crear otro (cases, funtico y el directorio de datos)
  for (const d of new Set([...grown, dirname(ledgerDir), dirname(dirname(ledgerDir)), dirname(dir)])) {
    try { syncDir(d); } catch { log.warn('[funtico] expedientes: no se pudo asegurar en disco una carpeta del libro'); }
  }
  const looseTmp = new Map(); // jugador → sus .tmp sueltos de la versión anterior vistos al arrancar y aún recientes
  try {
    for (const name of readdirSync(ledgerDir)) {
      const player = TMP_RE.exec(name)?.[1];
      if (!player && !TMP_DIR_RE.test(name)) continue;
      const path = join(ledgerDir, name);
      const s = statSync(path, { throwIfNoEntry: false }); // puede estar usándolo otro proceso (deploy)
      if (!s || (!player && !s.isDirectory())) continue;
      if (Date.now() - s.mtimeMs > TMP_STALE_MS) rmSync(path, { recursive: true, force: true });
      else if (player) looseTmp.set(player, [...(looseTmp.get(player) ?? []), path]);
    }
  } catch { log.warn('[funtico] expedientes: no se pudieron limpiar los .tmp viejos'); }
  const locks = new Map(); // userId → promesa de la última petición (una a la vez por jugador)

  /** Libro del jugador: { "3": { needs, open, by?, at? } }. Ilegible → lanza: no se pisa a ciegas un derecho ya dado. */
  function load(userId) {
    let ledger;
    try { ledger = JSON.parse(readFileSync(join(ledgerDir, `${userId}.json`), 'utf8')); } catch (err) {
      if (err?.code === 'ENOENT') return {};
      throw err;
    }
    if (!isObj(ledger)) throw new Error('libro de expedientes ilegible');
    return ledger;
  }
  const tmpDirOf = (userId) => join(ledgerDir, `${userId}.tmp`);
  /** `mine` lanza si el cerrojo ya no es de quien guarda: se mira lo último, tras la parte lenta (fsync). */
  function save(userId, ledger, mine) {
    const file = join(ledgerDir, `${userId}.json`);
    const tmpDir = tmpDirOf(userId);
    const tmp = join(tmpDir, `${process.pid}.${randomUUID()}`);
    try {
      mkdirSync(tmpDir); // dropTmp la acaba de quitar: si está, es de otro que también cree tener el cerrojo
      writeSynced(tmp, JSON.stringify(ledger)); // en disco antes de sustituir al bueno: un corte de luz no deja el libro vacío
      mine();
      renameSync(tmp, file);
    } catch (err) {
      try { rmSync(tmp, { force: true }); } catch { /* manda el error de escritura */ }
      throw err;
    } finally {
      try { rmdirSync(tmpDir); } catch { /* con algo dentro o ya quitada: lo mira dropTmp */ }
    }
    // El cambio de nombre también a disco. Si esto falla el libro ya es el nuevo: se avisa y vale
    try { syncDir(ledgerDir); } catch { log.warn('[funtico] expedientes: no se pudo asegurar en disco el directorio del libro'); }
  }

  const lockToken = (path) => { try { return readFileSync(path, 'utf8'); } catch (err) { if (err?.code === 'ENOENT') return null; throw err; } };

  /**
   * Quita un cerrojo abandonado. Si justo entonces otro ya lo había quitado y puesto el suyo, se quita ese: su dueño no
   * podrá guardar (`mine`, dropTmp) y dará error. No se le devuelve: si ya hubiera acabado, nadie soltaría lo devuelto.
   */
  function dropStale(path) {
    let age;
    try { age = Date.now() - statSync(path).mtimeMs; } catch (err) { if (err?.code === 'ENOENT') return; throw err; }
    if (Math.abs(age) < LOCK_STALE_MS) return; // en valor absoluto: un salto del reloj no lo deja puesto
    rmSync(path, { force: true });
    log.warn('[funtico] expedientes: se ha quitado un cerrojo abandonado');
  }

  /**
   * Con el cerrojo recién cogido y antes de leer: los .tmp de ese jugador son de quien murió o perdió el cerrojo. Sin su
   * .tmp, quien se quedó parado entre `mine` y el cambio de nombre ya no puede pisar el libro al despertar. Están en su
   * carpeta (y los de la versión anterior, apuntados al arrancar): no se recorre la de todos los jugadores.
   */
  function dropTmp(userId) {
    rmSync(tmpDirOf(userId), { recursive: true, force: true });
    const loose = looseTmp.get(String(userId));
    if (!loose) return;
    for (const path of loose) rmSync(path, { force: true });
    looseTmp.delete(String(userId));
  }

  /**
   * `fn(save)`, SÍNCRONA, sin que otro proceso toque el libro de ese jugador: creación exclusiva de `<jugador>.lock`. Si no
   * se consigue en LOCK_WAIT_MS (ni pasado `limit`), lanza. A quien se quedó parado y le quitaron el cerrojo, `save` le lanza sin escribir.
   */
  async function locked(userId, fn, limit = Infinity) {
    const path = join(ledgerDir, `${userId}.lock`);
    const token = randomUUID();
    const until = Math.min(performance.now() + LOCK_WAIT_MS, limit);
    for (;;) {
      let fd = null;
      try { fd = openSync(path, 'wx'); } catch (err) { if (err?.code !== 'EEXIST') throw err; }
      if (fd !== null) {
        let signed = false;
        try {
          try { writeFileSync(fd, token); signed = true; } finally { closeSync(fd); }
          dropTmp(userId);
          return fn((ledger) => save(userId, ledger, () => { if (lockToken(path) !== token) throw new Error('cerrojo del libro perdido'); }));
        } finally {
          try {
            const left = lockToken(path);
            if (left === token || (!signed && left !== null)) rmSync(path, { force: true }); // sin firmar: a medio escribir, es el nuestro
          } catch { log.warn('[funtico] expedientes: no se pudo soltar el cerrojo del libro; caducará'); }
        }
      }
      dropStale(path);
      if (performance.now() >= until) throw new Error('libro de expedientes ocupado');
      await new Promise((resolve) => { setTimeout(resolve, 15); });
    }
  }

  const view = (ledger) => ({
    status: 200,
    body: {
      open: GATED_CASES.filter((n) => ledger[n]?.open === true),
      needs: GATED_CASES.filter((n) => ledger[n]?.needs === true && ledger[n].open !== true),
    },
  });

  async function oneAtATime(userId, fn) {
    const before = locks.get(userId) ?? Promise.resolve();
    const run = before.catch(() => {}).then(fn);
    locks.set(userId, run);
    try { return await run; } finally { if (locks.get(userId) === run) locks.delete(userId); }
  }

  /** null = comprobado; si no, la respuesta que toca. */
  async function refusal({ by, userId, chapter, upstream, since, doubt }) {
    if (by === 'purchase') {
      if (typeof verifyPurchase !== 'function') return reply(409, 'purchase_unavailable');
      const left = verifyMs - (performance.now() - since);
      let bought = LATE; // sin tiempo ya (identificar al jugador o la cola lo han gastado): ni se pregunta
      let timer;
      try {
        if (left > 0) {
          const late = new Promise((resolve) => { timer = setTimeout(resolve, left, LATE); });
          bought = await Promise.race([verifyPurchase({ userId, chapter, upstream, doubt }), late]);
        }
      } catch {
        log.warn('[funtico] expedientes: no se pudo comprobar una compra');
        return UNAVAILABLE;
      } finally {
        clearTimeout(timer);
      }
      if (bought === LATE) { // si contesta después no cuenta: quien pregunte otra vez lo vuelve a comprobar
        log.warn(`[funtico] expedientes: comprobar una compra ha pasado de ${verifyMs} ms; no se abre`);
        return reply(504, 'purchase_timeout');
      }
      if (bought === true) return null;
      if (bought === false) return reply(409, 'purchase_not_found'); // con esto el cliente cobra: solo un «no» seguro
      log.warn(`[funtico] expedientes: comprobar una compra no ha dado ni sí ni no (${bought === null ? 'null' : typeof bought}); no se abre`);
      return UNAVAILABLE;
    }
    const r = await upstream('GET', '/Inventory', '');
    const have = r.status >= 200 && r.status < 300 ? countItem(parse(r.text), item) : null;
    if (have === null) return UNAVAILABLE;
    return have >= need ? null : reply(409, 'not_enough_items');
  }

  /**
   * El turno para cobrar sin soltar. `damaged` = no se entiende: no se sabe si alguien está cobrando, y no se da otro.
   * `key` cambia si cambia el turno: es lo que se compara tras esperar al verificador. Sin turno lleva el último soltado
   * (`freed`): si mientras se daba y se soltaba uno, no es la misma situación aunque tampoco haya turno.
   */
  function holdOf(entry) {
    const hold = entry?.hold;
    const fine = entry === undefined || (isObj(entry) && (entry.open === undefined || typeof entry.open === 'boolean')
      && (hold === undefined || (isObj(hold) && typeof hold.id === 'string' && HOLDER_RE.test(hold.id) && typeof hold.turn === 'string' && Number.isFinite(hold.at)
        && (hold.asked === undefined || Number.isFinite(hold.asked)))));
    if (!fine) return { hold: null, damaged: true, key: `?${JSON.stringify(entry)}` };
    return { hold: hold ?? null, damaged: false, key: hold ? `=${hold.turn}` : entry?.freed ? `-${entry.freed.turn}` : '' };
  }
  /** Lo que se le cuenta al verificador del turno sin soltar. */
  const doubtOf = ({ hold, damaged }) => (damaged || hold?.damaged ? { since: 0 } : hold && { since: Math.min(hold.at, now()) });
  const withoutHold = (entry) => { const { hold: _hold, ...rest } = isObj(entry) ? entry : {}; return rest; };
  /** Abierta. Si estaba dañada, `was` la guarda tal cual, igual que al repararla en `reserve`: es la única pista de lo que había. */
  const opened = (entry, by) => ({ ...withoutHold(entry), ...(holdOf(entry).damaged ? { was: entry } : {}), open: true, by, at: new Date(now()).toISOString() });
  const holdLeft = (hold) => (hold ? Math.min(HOLD_MS, hold.at + HOLD_MS - now()) : 0);
  const busy = (ledger, ms) => { const v = view(ledger); return { ...v, body: { ...v.body, busy: Math.max(1, Math.ceil(ms / 1000)) } }; };
  const DAMAGED = 'turno ilegible';

  /** El cuerpo, con esas claves y ninguna más, y un expediente de los que llevan candado; si no, null. */
  function bodyOf(bodyText, keys) {
    const b = parse(bodyText);
    return isObj(b) && Object.keys(b).every((k) => keys.includes(k)) && GATED_CASES.includes(b.chapter) ? b : null;
  }

  return {
    list: async ({ userId }) => view(load(userId)),

    async needs({ userId, bodyText }) {
      const b = bodyOf(bodyText, ['chapter']);
      if (!b) return INVALID;
      return oneAtATime(userId, () => locked(userId, (save) => {
        const ledger = load(userId);
        const entry = ledger[b.chapter];
        if (entry?.needs !== true) {
          // Una entrada dañada lo sigue siendo (`hold: null`): marcarla no puede borrar que quizá alguien estaba cobrando
          ledger[b.chapter] = { ...(entry === undefined || isObj(entry) ? entry : { hold: null, was: entry }), needs: true };
          save(ledger);
        }
        return view(ledger);
      }));
    },

    async open({ userId, bodyText, upstream, since = performance.now() }) {
      const b = bodyOf(bodyText, ['chapter', 'by']);
      if (!b || (b.by !== 'items' && b.by !== 'purchase')) return INVALID;
      return oneAtATime(userId, async () => {
        const before = load(userId);
        if (before[b.chapter]?.open === true) return view(before); // para siempre, aunque ya no tenga los ítems
        const held = holdOf(before[b.chapter]);
        const no = await refusal({ by: b.by, userId, chapter: b.chapter, upstream, since, doubt: b.by === 'purchase' ? doubtOf(held) : null });
        if (no) {
          const after = load(userId);
          if (after[b.chapter]?.open === true) return view(after); // lo abrió otro proceso mientras tanto
          if (b.by === 'purchase' && held.damaged && no.body.error === 'purchase_not_found') return UNAVAILABLE; // no se sabe: al pedir turno se repara
          return no;
        }
        // Con los ítems o la compra comprobados se abre sea cual sea el turno de ahora; lo demás del libro, recién leído
        return locked(userId, (save) => {
          const ledger = load(userId);
          if (ledger[b.chapter]?.open === true) return view(ledger);
          ledger[b.chapter] = opened(ledger[b.chapter], b.by);
          save(ledger);
          return view(ledger);
        });
      });
    },

    /** Solo un 200 con `turn` permite cobrar, y durante `seconds`. */
    async reserve({ userId, bodyText, upstream, since = performance.now() }) {
      const b = bodyOf(bodyText, ['chapter', 'id']);
      if (!b || typeof b.id !== 'string' || !HOLDER_RE.test(b.id)) return INVALID;
      const asked = now() - (performance.now() - since); // cuándo llegó esta petición, comparable entre procesos
      return oneAtATime(userId, async () => {
        let before = load(userId);
        const until = since + verifyMs + LOCK_WAIT_MS; // tope de toda la petición: las esperas al cerrojo no se suman
        if (before[b.chapter]?.open === true) return view(before);
        // Concedido «en el futuro» (el reloj se atrasó): cuenta desde ahora, y se guarda para que de verdad acabe
        const ahead = (ledger) => holdOf(ledger[b.chapter]).hold?.at > now();
        if (ahead(before)) {
          before = await locked(userId, (save) => {
            const ledger = load(userId);
            if (ahead(ledger)) {
              const entry = ledger[b.chapter];
              ledger[b.chapter] = { ...entry, hold: { ...entry.hold, at: now(), asked: undefined } }; // `asked` es del reloj de antes
              save(ledger);
            }
            return ledger;
          }, until);
          if (before[b.chapter]?.open === true) return view(before);
        }
        for (;;) {
          const held = holdOf(before[b.chapter]);
          const left = holdLeft(held.hold);
          if (left > 0 && held.hold.id !== b.id) return busy(before, left);
          // Caducado, propio, dañado o sin turno: siempre se comprueba; el dueño anterior pudo cobrar sin llegar a decirlo
          const no = await refusal({ by: 'purchase', userId, chapter: b.chapter, upstream, since, doubt: doubtOf(held) });
          if (no && no.body.error !== 'purchase_not_found') return no;
          const answer = await locked(userId, (save) => {
            const ledger = load(userId);
            const entry = ledger[b.chapter];
            if (entry?.open === true) return view(ledger);
            if (!no) {
              ledger[b.chapter] = opened(entry, 'purchase');
              save(ledger);
              return view(ledger);
            }
            const current = holdOf(entry);
            if (current.damaged) {
              // Quizá alguien está cobrando: se cambia por un turno de nadie que empieza ahora. Al caducar se vuelve a comprobar
              log.warn('[funtico] expedientes: turno ilegible; se cuenta como una compra dudosa desde ahora');
              // `was`: la entrada tal como estaba, para mirarla a mano (p. ej. si parecía abierta). Nada la lee
              ledger[b.chapter] = { ...(entry?.needs === true ? { needs: true } : {}), was: entry, hold: { id: `x-${randomUUID()}`, turn: randomUUID(), at: now(), damaged: true } };
              save(ledger);
              return busy(ledger, HOLD_MS);
            }
            // El turno es de una petición posterior de este mismo `id`: a esta ya no la espera nadie (recargó, o es otra
            // pestaña). Renovarlo dejaría sin efecto el `release` de aquella y a todos esperando hasta que caduque
            if (current.hold?.id === b.id && current.hold.asked > asked + ASKED_SLACK_MS && holdLeft(current.hold) > 0) return busy(ledger, holdLeft(current.hold));
            // Lo mismo si aquel turno, pedido después que este, ya se soltó. Uno «del futuro» (reloj atrasado) no dice nada
            const freed = current.hold ? null : entry?.freed;
            if (freed?.asked > asked + ASKED_SLACK_MS && freed.asked <= now()) return busy(ledger, 0);
            if (current.key !== held.key) {
              // Otro proceso ha dado o soltado un turno mientras se preguntaba: ese «no» era sobre otra situación. Si el turno
              // es de este mismo `id` (una petición anterior suya), no es otro dispositivo: se pregunta otra vez, con ese turno
              return current.hold?.id === b.id ? { again: ledger } : busy(ledger, holdLeft(current.hold));
            }
            // Quien lo pidió ya no espera: sería un turno sin dueño, que bloquea a los demás hasta caducar
            if (performance.now() > until) return reply(504, 'purchase_timeout');
            const turn = randomUUID();
            ledger[b.chapter] = { ...entry, hold: { id: b.id, turn, at: now(), asked } };
            save(ledger); // en disco antes de dar permiso
            const v = view(ledger);
            return { ...v, body: { ...v.body, turn, seconds: HOLD_MS / 1000 } };
          }, until);
          if (!answer.again) return answer;
          before = answer.again;
        }
      });
    },

    /** Un turno que ya no es el vigente no suelta nada: da lo mismo que repetirlo. */
    async release({ userId, bodyText }) {
      const b = bodyOf(bodyText, ['chapter', 'turn']);
      if (!b || typeof b.turn !== 'string' || !HOLDER_RE.test(b.turn)) return INVALID;
      return oneAtATime(userId, () => locked(userId, (save) => {
        const ledger = load(userId);
        const { hold, damaged } = holdOf(ledger[b.chapter]);
        if (damaged) throw new Error(DAMAGED);
        if (hold?.turn === b.turn) {
          ledger[b.chapter] = { ...withoutHold(ledger[b.chapter]), freed: { turn: hold.turn, asked: hold.asked } };
          save(ledger);
        }
        return view(ledger);
      }));
    },
  };
}
