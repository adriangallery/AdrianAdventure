// F8.1 (plan FUNTICO_ADVENTURE): reglas antibot del replay de Triage en el servidor. Puras (sin red, sin disco, sin
// reloj): reciben la carrera regenerada con la semilla y los toques ya validados por validateTaps. Criterio y cifras en
// docs/funtico/VERIFIER.md («Antibots»).
//
// - Reacción rápida REPETIDA (primer toque de una estación medido desde que se abrió), en dos escalones (30-nov,
//   conservador: un jugador rápido que ya conoce la escena no debe perder la carrera):
//   · < REJECT_REACTION_MS (250) en FAST_REACTION_MIN estaciones o más → RECHAZO `bot_fast_reaction`. La vista tarda
//     SWAP_MS = 280 ms en enseñar la estación nueva (TriageScene): por debajo de 250 ms el toque llega antes de que se
//     vea la tarjeta; ningún humano lee y busca así tres veces. (Hoy validateTaps ya rechaza cualquier toque con
//     reacción < minReactionMs = 300 ms con `reaction_too_fast`: este escalón es la red si esa regla se relaja.)
//   · entre 250 y FLAG_REACTION_MS (450) en FAST_REACTION_MIN estaciones o más → solo MARCA `fast_reaction` (la carrera
//     se acepta y queda anotada en el veredicto del JSONL para revisarla a mano, como `repeat_perfect`).
// - Toques en el CENTRO EXACTO de la caja de acierto (o del recorte de SAMPLE): lo que hace un bot que lee los bounds.
//   El cliente redondea a centésimas del % del mundo; tolerancia CENTER_EPS. Un humano cae ahí ~1 de cada 10⁴ toques:
//   uno suelto es casualidad, CENTER_MIN o más (o la mayoría de los aciertos, con al menos 2) no.
// - Las carreras perfectas repetidas del mismo jugador NO se rechazan: se marcan (`repeat_perfect`) en el veredicto.

export const ANTIBOT = Object.freeze({
  /** Rechazo: reacción por debajo de esto en `fastReactionMin` estaciones. */
  rejectReactionMs: 250,
  /** Marca (no rechaza): reacción por debajo de esto (y ≥ rejectReactionMs) en `fastReactionMin` estaciones. */
  flagReactionMs: 450,
  fastReactionMin: 3,
  centerEps: 0.01,
  centerMin: 3,
  /** Carreras perfectas previas del jugador desde las que la nueva se marca `repeat_perfect`. */
  repeatPerfectMin: 1,
});

const isCenter = (x, y, b, eps) => Math.abs(x - (b.x + b.w / 2)) <= eps && Math.abs(y - (b.y + b.h / 2)) <= eps;

/**
 * Señales de una carrera (toques ya validados): reacciones inhumanas (< rejectReactionMs), rápidas (< flagReactionMs,
 * incluye las inhumanas) y toques al centro exacto.
 * @returns {{ fastReactions: number[], quickReactions: number[], centerHits: number[], spotHits: number }} índices
 */
export function antibotSignals(run, taps, cfg = ANTIBOT) {
  const fastReactions = [];
  const quickReactions = [];
  const centerHits = [];
  let spotHits = 0;
  let cur = -1;
  let openedAt = 0;
  let prevT = 0;
  taps.forEach((e, k) => {
    if (e.est !== cur) {
      // primer toque de una estación: la estación se abrió con el toque anterior (o al empezar)
      openedAt = k === 0 ? 0 : prevT;
      cur = e.est;
      const dt = e.t - openedAt;
      if (k > 0 && dt < cfg.flagReactionMs) quickReactions.push(k);
      if (k > 0 && dt < cfg.rejectReactionMs) fastReactions.push(k);
    }
    prevT = e.t;
    const st = run.stations[e.est];
    if (!st || st.kind === 'relapse') return;
    const hit = e.x >= st.bounds.x && e.x <= st.bounds.x + st.bounds.w && e.y >= st.bounds.y && e.y <= st.bounds.y + st.bounds.h;
    if (!hit) return;
    spotHits++;
    if (isCenter(e.x, e.y, st.bounds, cfg.centerEps) || (st.crop && isCenter(e.x, e.y, st.crop, cfg.centerEps))) centerHits.push(k);
  });
  return { fastReactions, quickReactions, centerHits, spotHits };
}

/**
 * Veredicto antibot: { ok: true, flags, signals } o { ok: false, reason, at, detail } con reason `bot_fast_reaction` o
 * `bot_center_taps` (el servidor responde 422 con ese código y lo registra). `flags` (marcas que no rechazan):
 * `fast_reaction`.
 */
export function antibotCheck(run, taps, cfg = ANTIBOT) {
  const s = antibotSignals(run, taps, cfg);
  if (s.fastReactions.length >= cfg.fastReactionMin) {
    return { ok: false, reason: 'bot_fast_reaction', at: s.fastReactions[cfg.fastReactionMin - 1], detail: { count: s.fastReactions.length, thresholdMs: cfg.rejectReactionMs } };
  }
  const majority = s.spotHits >= 2 && s.centerHits.length * 2 > s.spotHits;
  if (s.centerHits.length >= cfg.centerMin || (majority && s.centerHits.length >= 2)) {
    return { ok: false, reason: 'bot_center_taps', at: s.centerHits[s.centerHits.length - 1], detail: { count: s.centerHits.length, spotHits: s.spotHits } };
  }
  const flags = s.quickReactions.length >= cfg.fastReactionMin ? ['fast_reaction'] : [];
  return { ok: true, reason: null, flags, signals: { fastReactions: s.fastReactions.length, quickReactions: s.quickReactions.length, centerHits: s.centerHits.length } };
}
