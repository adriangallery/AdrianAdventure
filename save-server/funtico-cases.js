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
// `verifyPurchase` diga que SEGURO que no hay compra. Vale para un solo proceso por libro (como el resto de este fichero).
// `needs` lo dice el cliente (solo él sabe si el expediente ya estaba abierto antes de encender el candado) y únicamente
// puede perjudicar a quien lo manda. `open` no se lo cree: por ítems, este servidor lee la mochila con el token del
// jugador (no se gasta nada); por compra hace falta `verifyPurchase`, que HOY NO EXISTE: Funtico no ha dicho cómo se
// cobra ni cómo se consulta una compra. Sin él se contesta 409 `purchase_unavailable` y no se abre.
import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
  try { mkdirSync(ledgerDir, { recursive: true }); } catch {
    log.warn('[funtico] expedientes: no se pudo crear su directorio; apagados en el servidor');
    return null;
  }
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
  function save(userId, ledger) {
    const file = join(ledgerDir, `${userId}.json`);
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      const fd = openSync(tmp, 'wx');
      try {
        writeFileSync(fd, JSON.stringify(ledger));
        fsyncSync(fd); // en disco antes de sustituir al bueno: un corte de luz no deja el libro vacío
      } finally { closeSync(fd); }
      renameSync(tmp, file);
    } catch (err) {
      try { rmSync(tmp, { force: true }); } catch { /* manda el error de escritura */ }
      throw err;
    }
    // El cambio de nombre también a disco. Si esto falla el libro ya es el nuevo: se avisa y vale
    try {
      const fd = openSync(ledgerDir, 'r');
      try { fsyncSync(fd); } finally { closeSync(fd); }
    } catch { log.warn('[funtico] expedientes: no se pudo asegurar en disco el directorio del libro'); }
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

  /** El turno para cobrar sin soltar, o null. Dañado → lanza: no se sabe si alguien está cobrando, y no se da otro. */
  function holdOf(entry) {
    if (entry === undefined) return null;
    if (!isObj(entry) || (entry.open !== undefined && typeof entry.open !== 'boolean')) throw new Error('expediente ilegible');
    const { hold } = entry;
    if (hold === undefined) return null;
    if (!isObj(hold) || typeof hold.id !== 'string' || !HOLDER_RE.test(hold.id) || typeof hold.turn !== 'string' || !Number.isFinite(hold.at)) throw new Error('turno ilegible');
    return hold;
  }
  const withoutHold = ({ hold: _hold, ...rest } = {}) => rest;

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
      return oneAtATime(userId, () => {
        const ledger = load(userId);
        if (ledger[b.chapter]?.needs !== true) {
          ledger[b.chapter] = { ...ledger[b.chapter], needs: true };
          save(userId, ledger);
        }
        return view(ledger);
      });
    },

    async open({ userId, bodyText, upstream, since = performance.now() }) {
      const b = bodyOf(bodyText, ['chapter', 'by']);
      if (!b || (b.by !== 'items' && b.by !== 'purchase')) return INVALID;
      return oneAtATime(userId, async () => {
        const ledger = load(userId);
        if (ledger[b.chapter]?.open === true) return view(ledger); // para siempre, aunque ya no tenga los ítems
        const hold = b.by === 'purchase' ? holdOf(ledger[b.chapter]) : null;
        const no = await refusal({ by: b.by, userId, chapter: b.chapter, upstream, since, doubt: hold && { since: hold.at } });
        if (no) return no;
        ledger[b.chapter] = { ...withoutHold(ledger[b.chapter]), open: true, by: b.by, at: new Date(now()).toISOString() };
        save(userId, ledger);
        return view(ledger);
      });
    },

    /** Solo un 200 con `turn` permite cobrar, y durante `seconds`. */
    async reserve({ userId, bodyText, upstream, since = performance.now() }) {
      const b = bodyOf(bodyText, ['chapter', 'id']);
      if (!b || typeof b.id !== 'string' || !HOLDER_RE.test(b.id)) return INVALID;
      return oneAtATime(userId, async () => {
        const ledger = load(userId);
        const entry = ledger[b.chapter];
        const hold = holdOf(entry);
        if (entry?.open === true) return view(ledger);
        const left = hold ? Math.min(HOLD_MS, hold.at + HOLD_MS - now()) : 0; // con el reloj atrasado, nunca más de un turno
        const answer = view(ledger);
        if (left > 0 && hold.id !== b.id) return { ...answer, body: { ...answer.body, busy: Math.ceil(left / 1000) } };
        // Caducado, propio o sin turno: siempre se comprueba; el dueño anterior pudo cobrar sin llegar a decirlo
        const no = await refusal({ by: 'purchase', userId, chapter: b.chapter, upstream, since, doubt: hold && { since: hold.at } });
        if (no && no.body.error !== 'purchase_not_found') return no;
        if (!no) {
          ledger[b.chapter] = { ...withoutHold(entry), open: true, by: 'purchase', at: new Date(now()).toISOString() };
          save(userId, ledger);
          return view(ledger);
        }
        const turn = randomUUID();
        ledger[b.chapter] = { ...entry, hold: { id: b.id, turn, at: now() } };
        save(userId, ledger); // en disco antes de dar permiso
        return { ...answer, body: { ...answer.body, turn, seconds: HOLD_MS / 1000 } };
      });
    },

    /** Un turno que ya no es el vigente no suelta nada: da lo mismo que repetirlo. */
    async release({ userId, bodyText }) {
      const b = bodyOf(bodyText, ['chapter', 'turn']);
      if (!b || typeof b.turn !== 'string' || !HOLDER_RE.test(b.turn)) return INVALID;
      return oneAtATime(userId, () => {
        const ledger = load(userId);
        if (holdOf(ledger[b.chapter])?.turn === b.turn) {
          ledger[b.chapter] = withoutHold(ledger[b.chapter]);
          save(userId, ledger);
        }
        return view(ledger);
      });
    },
  };
}
