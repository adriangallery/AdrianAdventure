// F12.11 (plan FUNTICO_ADVENTURE): objetivo de comunidad de Funtico («historias y pistas entre todos»). APAGADO por
// defecto (FUNTICO_COMMUNITY_ENABLED + FUNTICO_COMMUNITY_CHAIN). Rutas propias del relay: 'GET /community/goal' y
// 'POST /community/contribute'. El navegador NO toca los intentos del objetivo (las rutas /CommunityGoal/* no están en
// la lista blanca): los abre y los firma este servidor con la clave real, y la cifra la pone él:
//   1 (historia) + min(pistas declaradas, notas del diario de ese capítulo), una vez por jugador y capítulo.
// Qué se puede comprobar y qué no: docs/funtico/VERIFIER.md §8.
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { encrypt, hmacSha256, attemptKey, signKey } from './funtico-crypto.js';

/** Notas del diario por capítulo (`assets/journal/chapter-<n>.json`; un test comprueba que coinciden). */
export const CLUE_CAP = Object.freeze({ 1: 9, 2: 12, 3: 10, 4: 16, 5: 6 });

const CHAIN_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
/** Rechazos definitivos de `attempt/complete`: ese intento ya no contará; se puede empezar otro más adelante. */
const DEAD_ATTEMPT = new Set(['AttemptNotFound', 'AttemptExpired', 'CompletionTooFast', 'InvalidContribution', 'InvalidSignature', 'GoalNotFound']);
/**
 * F12.13a: un intento apuntado que Funtico rechaza con un motivo que no conocemos se descarta al tercer rechazo (si no,
 * ese jugador recibiría 502 para siempre). Solo cuentan rechazos y no el tiempo, para no contar dos veces: si una
 * respuesta perdida SÍ contó, repetir el intento devuelve su primer resultado y nunca un rechazo; tirarlo por viejo,
 * sin respuesta, podría duplicarlo. Descartarlo no libera nada mientras siga vivo en Funtico: `attempt/start` devuelve
 * el mismo intento hasta su `ExpiresAt`, y entonces se abre otro.
 */
export const MAX_REJECTIONS = 3;
/** 4xx que no hablan del intento: sesión, permiso (o un cortafuegos), espera y límite de peticiones. */
const NOT_A_REJECTION = new Set([401, 403, 408, 425, 429]);
const CLOSED = Object.freeze({ status: 200, body: { open: false } });
const reply = (status, error) => ({ status, body: { error } });
const UNAVAILABLE = Object.freeze(reply(502, 'funtico_unavailable'));

const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ok2xx = (r) => r.status >= 200 && r.status < 300;
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

/** @returns {null | {goal:Function, contribute:Function}} null = sin cadena válida o sin dónde apuntar. */
export function createCommunity({ chain, env, privateKey, dir, log = console }) {
  if (!CHAIN_RE.test(chain ?? '')) {
    log.warn('[funtico] FUNTICO_COMMUNITY_ENABLED sin FUNTICO_COMMUNITY_CHAIN válida: objetivo de comunidad apagado');
    return null;
  }
  if (!dir) {
    log.warn('[funtico] objetivo de comunidad sin directorio de datos: apagado');
    return null;
  }
  const ledgerDir = join(dir, 'community', `${env}-${chain}`);
  try { mkdirSync(ledgerDir, { recursive: true }); } catch {
    log.warn('[funtico] objetivo de comunidad: no se pudo crear su directorio; apagado');
    return null;
  }
  const locks = new Map(); // userId → promesa de la última petición (una a la vez por jugador)
  let warned = false;

  function load(userId) {
    try { return JSON.parse(readFileSync(join(ledgerDir, `${userId}.json`), 'utf8')); } catch (err) {
      if (err?.code === 'ENOENT') return {};
      throw err; // ilegible: no se cuenta otra vez a ciegas
    }
  }
  function save(userId, ledger) {
    const file = join(ledgerDir, `${userId}.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify(ledger));
    renameSync(`${file}.tmp`, file);
  }

  /** El objetivo abierto de la cadena y lo aportado por el jugador, según Funtico; null = no hay nada que enseñar. */
  async function read(upstream) {
    const r = await upstream('GET', `/CommunityGoal/${chain}`, '');
    if (!ok2xx(r)) return null;
    const s = parse(r.text);
    const g = s?.Goal;
    if (!g || g.Status !== 'Open' || s.AwaitingNext) return null;
    const current = count(g.CurrentValue);
    const target = count(g.TargetValue);
    if (current === null || !target || !ID_RE.test(g.GoalId ?? '')) return null;
    // Sum (cada caso suma) y sin duración mínima (el intento se abre y se cierra aquí mismo)
    if (s.Chain?.Scoring !== 'Sum' || s.Chain?.MinAttemptSeconds > 0) {
      if (!warned) log.warn('[funtico] la cadena del objetivo de comunidad necesita Scoring Sum y MinAttemptSeconds 0');
      warned = true;
      return null;
    }
    return { goalId: g.GoalId, current, target, mine: count(s.Me?.Contributed) ?? 0 };
  }
  const view = (s, extra = {}) => (s ? { status: 200, body: { open: true, current: s.current, target: s.target, mine: s.mine, ...extra } } : CLOSED);

  /** Cierra un intento apuntado. → 'sent' | 'dead' | 'rejected' (descartado por el tope de rechazos) | 'pending'. Repetirlo devuelve en Funtico el primer resultado. */
  async function complete(upstream, userId, ledger, chapter) {
    const e = ledger[chapter];
    const id = e.attemptId.toLowerCase();
    const plain = JSON.stringify({
      AttemptId: id, GoalId: e.goalId.toLowerCase(), Contribution: e.contribution,
      ClientDurationSeconds: null, Metrics: null, FightHash: null, StrikeData: null,
    });
    const EncryptedData = encrypt(plain, attemptKey(id, privateKey));
    const r = await upstream('POST', '/CommunityGoal/attempt/complete', '',
      JSON.stringify({ AttemptId: id, EncryptedData, Hash: hmacSha256(EncryptedData, signKey(privateKey)) }));
    const body = parse(r.text);
    if (ok2xx(r)) {
      ledger[chapter] = { ...e, status: 'sent', accepted: count(body?.Accepted) ?? 0 };
      save(userId, ledger);
      return 'sent';
    }
    // Rechazo = 4xx con el `Error` de Funtico. Red caída, 5xx o una página de un proxy no lo son: el intento se conserva
    if (r.status < 400 || r.status >= 500) return 'pending';
    if (typeof body?.Error !== 'string') {
      // solo el código: el cuerpo es de fuera y no se sabe qué trae
      log.warn(`[funtico] cierre del objetivo de comunidad: ${r.status} sin Error de Funtico; el intento se conserva`);
      return 'pending';
    }
    const dead = DEAD_ATTEMPT.has(body.Error);
    if (!dead && NOT_A_REJECTION.has(r.status)) return 'pending';
    const rejected = (count(e.rejected) ?? 0) + 1;
    const drop = dead || rejected >= MAX_REJECTIONS;
    if (drop) {
      log.warn(`[funtico] intento del objetivo de comunidad descartado: ${body.Error.slice(0, 64)}`);
      delete ledger[chapter];
    } else ledger[chapter] = { ...e, rejected };
    save(userId, ledger);
    if (dead) return 'dead';
    return drop ? 'rejected' : 'pending';
  }

  /** ¿Dice Funtico que este jugador tiene COMPLETADO el nivel de ese capítulo? null = no contesta. */
  async function completed(upstream, chapter) {
    const r = await upstream('GET', '/Campaign/levels', '');
    const levels = ok2xx(r) ? parse(r.text)?.Levels : null;
    if (!Array.isArray(levels)) return null;
    return levels.some((l) => l?.Status === 2 && parse(l.LevelJsonData)?.chapter === chapter);
  }

  async function contributeNow({ userId, upstream, chapter, clues }) {
    const ledger = load(userId);
    // primero lo que quedara a medias (también con el objetivo ya cerrado: un intento empezado antes cuenta)
    for (const k of Object.keys(ledger)) {
      if (ledger[k].status !== 'pending') continue;
      const r = await complete(upstream, userId, ledger, k);
      // recién descartado por el tope: el mismo capítulo no se reabre en esta petición (volvería a bloquear a los demás)
      if (r === 'pending' || (r === 'rejected' && k === String(chapter))) return UNAVAILABLE;
    }
    const state = await read(upstream);
    if (ledger[chapter]) return view(state, { added: ledger[chapter].accepted, repeated: true });
    if (!state) return CLOSED;
    const done = await completed(upstream, chapter);
    if (done === null) return UNAVAILABLE;
    if (!done) return reply(409, 'level_not_completed');

    const s = await upstream('POST', '/CommunityGoal/attempt/start', `?goalId=${encodeURIComponent(state.goalId)}`);
    if (!ok2xx(s)) return ['GoalClosed', 'NoAttemptsLeft'].includes(parse(s.text)?.Error) ? CLOSED : UNAVAILABLE;
    const attempt = parse(s.text)?.Attempt;
    if (!ID_RE.test(attempt?.AttemptId ?? '') || !ID_RE.test(attempt?.GoalId ?? '')) return UNAVAILABLE;
    // apuntado ANTES de enviar: si esto se corta, se repite el MISMO intento con la MISMA cifra
    ledger[chapter] = { status: 'pending', attemptId: attempt.AttemptId, goalId: attempt.GoalId, contribution: 1 + Math.min(clues, CLUE_CAP[chapter]) };
    save(userId, ledger);
    if ((await complete(upstream, userId, ledger, chapter)) !== 'sent') return UNAVAILABLE;
    return view(await read(upstream), { added: ledger[chapter].accepted, repeated: false });
  }

  return {
    goal: async ({ upstream }) => view(await read(upstream)),

    async contribute({ userId, upstream, bodyText }) {
      const b = parse(bodyText);
      if (!isObj(b) || Object.keys(b).some((k) => k !== 'chapter' && k !== 'clues') || !Object.hasOwn(CLUE_CAP, b.chapter)
        || !Number.isInteger(b.chapter) || count(b.clues) === null) return reply(400, 'Invalid body');
      const before = locks.get(userId) ?? Promise.resolve();
      const run = before.catch(() => {}).then(() => contributeNow({ userId, upstream, chapter: b.chapter, clues: b.clues }));
      locks.set(userId, run);
      try { return await run; } finally { if (locks.get(userId) === run) locks.delete(userId); }
    },
  };
}
