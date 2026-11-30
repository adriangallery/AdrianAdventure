// F8.1 (plan FUNTICO_ADVENTURE): reglas antibot del replay de Triage en el servidor. Puras (sin red, sin disco, sin
// reloj): reciben la carrera regenerada con la semilla y los toques ya validados por validateTaps. Criterio y cifras en
// docs/funtico/VERIFIER.md («Antibots»).
//
// - Reacción inhumana REPETIDA: el primer toque de una estación llega menos de FAST_REACTION_MS después de que se abrió.
//   La vista tarda SWAP_MS = 280 ms en enseñar la estación nueva (TriageScene), así que 450 ms son ~170 ms para ver,
//   encontrar y tocar: posible de chiripa una vez (un toque que ya iba de camino), no tres veces. Rechaza desde
//   FAST_REACTION_MIN estaciones.
// - Toques en el CENTRO EXACTO de la caja de acierto (o del recorte de SAMPLE): lo que hace un bot que lee los bounds.
//   El cliente redondea a centésimas del % del mundo; tolerancia CENTER_EPS. Un humano cae ahí ~1 de cada 10⁴ toques:
//   uno suelto es casualidad, CENTER_MIN o más (o la mayoría de los aciertos, con al menos 2) no.
// - Las carreras perfectas repetidas del mismo jugador NO se rechazan: se marcan (`repeat_perfect`) en el veredicto.

export const ANTIBOT = Object.freeze({
  fastReactionMs: 450,
  fastReactionMin: 3,
  centerEps: 0.01,
  centerMin: 3,
  /** Carreras perfectas previas del jugador desde las que la nueva se marca `repeat_perfect`. */
  repeatPerfectMin: 1,
});

const isCenter = (x, y, b, eps) => Math.abs(x - (b.x + b.w / 2)) <= eps && Math.abs(y - (b.y + b.h / 2)) <= eps;

/**
 * Señales de una carrera (toques ya validados): reacciones rápidas y toques al centro exacto.
 * @returns {{ fastReactions: number[], centerHits: number[], spotHits: number }} índices de toque
 */
export function antibotSignals(run, taps, cfg = ANTIBOT) {
  const fastReactions = [];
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
      if (k > 0 && e.t - openedAt < cfg.fastReactionMs) fastReactions.push(k);
    }
    prevT = e.t;
    const st = run.stations[e.est];
    if (!st || st.kind === 'relapse') return;
    const hit = e.x >= st.bounds.x && e.x <= st.bounds.x + st.bounds.w && e.y >= st.bounds.y && e.y <= st.bounds.y + st.bounds.h;
    if (!hit) return;
    spotHits++;
    if (isCenter(e.x, e.y, st.bounds, cfg.centerEps) || (st.crop && isCenter(e.x, e.y, st.crop, cfg.centerEps))) centerHits.push(k);
  });
  return { fastReactions, centerHits, spotHits };
}

/**
 * Veredicto antibot: { ok: true } o { ok: false, reason, at, detail } con reason `bot_fast_reaction` o
 * `bot_center_taps` (el servidor responde 422 con ese código y lo registra).
 */
export function antibotCheck(run, taps, cfg = ANTIBOT) {
  const s = antibotSignals(run, taps, cfg);
  if (s.fastReactions.length >= cfg.fastReactionMin) {
    return { ok: false, reason: 'bot_fast_reaction', at: s.fastReactions[cfg.fastReactionMin - 1], detail: { count: s.fastReactions.length, thresholdMs: cfg.fastReactionMs } };
  }
  const majority = s.spotHits >= 2 && s.centerHits.length * 2 > s.spotHits;
  if (s.centerHits.length >= cfg.centerMin || (majority && s.centerHits.length >= 2)) {
    return { ok: false, reason: 'bot_center_taps', at: s.centerHits[s.centerHits.length - 1], detail: { count: s.centerHits.length, spotHits: s.spotHits } };
  }
  return { ok: true, reason: null, signals: { fastReactions: s.fastReactions.length, centerHits: s.centerHits.length } };
}
