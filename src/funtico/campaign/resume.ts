/**
 * F3.3 (plan FUNTICO_ADVENTURE): ¿se reanuda el intento en curso de un expediente? Puro (tests/funtico-resume.test.mjs).
 *
 * El intento en curso es el autoguardado del juego (slot 0 de `…_ch<N>_save`, mismo formato que `adrian_adventure_save`:
 * `{ "0": { state, sceneName, timestamp } }`; el juego solo lo escribe con progreso) + el recolector de métricas
 * (`…_ch<N>_metrics`, `CampaignMetrics.toJSON()`). Se reanuda si hay partida en el slot 0 y no se pide empezar de cero
 * (`?fresh=1`). Las métricas se restauran si se pueden leer (si no, se empieza a contar de cero sobre la partida).
 * El tiempo con la página cerrada no cuenta: `time_s` sale de `onPlayTime` (deltas de juego), no de la hora.
 */

export interface CampaignResume<S = Record<string, unknown>> {
  resume: boolean;
  /** Estado de la partida (slot 0) si se reanuda. */
  state: S | null;
  /** JSON del recolector si se pudo leer. */
  metrics: unknown | null;
}

export function savedState(saveRaw: string | null | undefined): Record<string, unknown> | null {
  if (!saveRaw) return null;
  try {
    const slots = JSON.parse(saveRaw) as Record<string, { state?: unknown } | null> | null;
    const st = slots && typeof slots === 'object' ? slots['0']?.state : null;
    if (!st || typeof st !== 'object' || typeof (st as { currentScene?: unknown }).currentScene !== 'string') return null;
    return st as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function campaignResume(saveRaw: string | null | undefined, metricsRaw: string | null | undefined, fresh: boolean): CampaignResume {
  const state = fresh ? null : savedState(saveRaw);
  if (!state) return { resume: false, state: null, metrics: null };
  let metrics: unknown = null;
  try { metrics = metricsRaw ? JSON.parse(metricsRaw) : null; } catch { metrics = null; }
  return { resume: true, state, metrics };
}

/** true si `now` no tiene ningún contador por debajo de `before` (las métricas solo crecen al reanudar). */
export function metricsAhead(now: Record<string, unknown>, before: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(before)) {
    if (typeof v === 'number' && !(typeof now[k] === 'number' && (now[k] as number) >= v)) return false;
  }
  return true;
}
