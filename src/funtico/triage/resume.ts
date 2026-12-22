/**
 * F3.3 (plan FUNTICO_ADVENTURE): estado persistido de una carrera de Triage en curso, para recargar y seguir.
 *
 * Lo que se guarda (JSON, en la sesión del puente: `CreateSession_Client`/`UpdateSession_Client`; en simulado el puente
 * mock la deja en localStorage con prefijo `adrian_adventure_funtico_`):
 *   - `seed` (la carrera se regenera con `generateRun(seed)`), `runId` del servidor (live) o null (simulado);
 *   - `startedWallMs`: hora de pared (Date.now) del t = 0 de la carrera. Al reanudar, el reloj sigue según el tiempo
 *     REAL transcurrido desde ahí: recargar no da tiempo extra (y si ya venció, la carrera está acabada);
 *   - `taps`: los toques registrados (F1.1 `{t, est, obj, x, y}`); estación, fallos, puntuación y racha salen de
 *     reproducirlos (nunca se guardan aparte: no se puede «des-resolver» una estación);
 *   - `events`: el registro de eventos del Verifier (las líneas de RecordEvent_Client) enviado hasta ahora;
 *   - F9.2: `daily: true` solo si es la carrera del día (al reanudar se envía por `daily/submit`, no CompletePractice).
 *   - F12.6b: `room` solo en la carrera de una sala (al reanudar se entrega con `submitRoom`).
 *     En una carrera normal la clave no aparece (el JSON es el mismo que antes).
 *
 * Servidor (save-server/funtico-triage-runs.js): la carrera es de un solo uso y se mide con la hora del servidor; al
 * reanudar se conserva el mismo `runId` (no se pide otro run/start) y los `t` de los toques son relativos al inicio
 * local, que es posterior al del servidor, así que nunca quedan «por delante» de su reloj.
 *
 * La reproducción de toques (`replayTaps`) está en TriageModel.ts. Puro (sin Phaser ni DOM): tests/funtico-resume.test.mjs.
 */
import type { TapEvent } from './triage';

export const TRIAGE_SAVE_VERSION = 1;
/** `eventId` de CreateSession_Client para Triage (Practice). */
export const TRIAGE_SESSION_EVENT = 'triage';

export interface TriageSave {
  v: 1;
  kind: 'triage';
  /** Id propio de la sesión guardada (saveSessionId de CreateSession_Client). */
  sessionId: string;
  seed: string;
  runId: string | null;
  startedWallMs: number;
  taps: TapEvent[];
  events: string[];
  /** F9.2: carrera del día (semilla diaria común). Ausente en las normales. */
  daily?: true;
  /** F12.6b: id de la sala. Ausente en las demás. */
  room?: string;
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function validTap(x: unknown): x is TapEvent {
  if (!x || typeof x !== 'object') return false;
  const t = x as Record<string, unknown>;
  return isNum(t.t) && t.t >= 0 && Number.isInteger(t.est) && typeof t.obj === 'string' && isNum(t.x) && isNum(t.y);
}

export function serializeTriage(s: Omit<TriageSave, 'v' | 'kind' | 'daily' | 'room'> & { daily?: boolean; room?: string | null }): string {
  const { daily, room, ...rest } = s;
  const out: TriageSave = { v: 1, kind: 'triage', ...rest, taps: s.taps.map((t) => ({ ...t })), events: [...s.events], ...(daily ? { daily: true as const } : {}), ...(room ? { room } : {}) };
  return JSON.stringify(out);
}

/** Lee un estado guardado; null si no es nuestro, es de otra versión o está corrupto. Nunca lanza. */
export function parseTriage(raw: string | null | undefined): TriageSave | null {
  if (!raw) return null;
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return null; }
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  if (r.v !== TRIAGE_SAVE_VERSION || r.kind !== 'triage') return null;
  if (typeof r.seed !== 'string' || !r.seed || typeof r.sessionId !== 'string' || !isNum(r.startedWallMs)) return null;
  if (r.runId !== null && typeof r.runId !== 'string') return null;
  if (!Array.isArray(r.taps) || !r.taps.every(validTap)) return null;
  const events = Array.isArray(r.events) ? r.events.filter((e): e is string => typeof e === 'string') : [];
  const out: TriageSave = { v: 1, kind: 'triage', sessionId: r.sessionId, seed: r.seed, runId: (r.runId as string | null) ?? null, startedWallMs: r.startedWallMs, taps: r.taps as TapEvent[], events };
  if (r.daily === true) out.daily = true;
  if (typeof r.room === 'string' && r.room) out.room = r.room;
  return out;
}

/**
 * Datos de TriageScene para reanudar una carrera guardada (main.ts). F9.2: conserva `daily`, para que la carrera del día
 * reanudada se envíe por `daily/submit` (CompletePractice la rechaza con 400 y se perdería el intento).
 */
export function resumeSceneData<R>(saved: TriageSave, run: R): { run: R; runId: string | null; daily: boolean; room?: string; resume: TriageSave } {
  return { run, runId: saved.runId, daily: saved.daily === true, ...(saved.room ? { room: saved.room } : {}), resume: saved };
}

/** ms de carrera transcurridos (hora de pared) desde `startedWallMs`; nunca negativo. */
export function elapsedSince(startedWallMs: number, nowWall: number): number {
  return Math.max(0, Math.round(nowWall - startedWallMs));
}

/** Id propio de sesión guardada (no hace falta que sea secreto: solo distingue intentos). */
export function newSessionId(nowWall: number, rnd: () => number = Math.random): string {
  return `triage-${nowWall.toString(36)}-${Math.floor(rnd() * 0x7fffffff).toString(36)}`;
}

/**
 * Guardado de la sesión (UpdateSession_Client) que no llena la consola: un envío cada vez (si llegan varios estados
 * mientras uno está en vuelo, solo se manda el último) y, al primer fallo (p. ej. el 409 del relay cuando no conoce la
 * sesión), se deja de guardar para el resto de la carrera con UN aviso. El navegador apunta cada respuesta HTTP fallida
 * en la consola y eso no se puede silenciar desde JS: la única forma es no repetir la petición. La carrera sigue igual;
 * solo se pierde poder reanudarla.
 */
export interface SessionSaver {
  save(json: string): void;
  readonly disabled: boolean;
}

export function sessionSaver(
  update: (json: string) => Promise<{ ok: boolean; value?: unknown }>,
  warn: (msg: string) => void = (m) => console.warn(m),
): SessionSaver {
  let dead = false;
  let busy = false;
  let pending: string | null = null;
  async function pump(): Promise<void> {
    busy = true;
    while (pending !== null && !dead) {
      const json = pending;
      pending = null;
      let ok = false;
      try { const r = await update(json); ok = r.ok && r.value !== false; } catch { ok = false; }
      if (!ok) {
        dead = true;
        pending = null;
        warn('[triage] no se pudo guardar la carrera en Funtico; se sigue sin poder reanudarla');
      }
    }
    busy = false;
  }
  return {
    save(json: string) {
      if (dead) return;
      pending = json;
      if (!busy) void pump();
    },
    get disabled() { return dead; },
  };
}
