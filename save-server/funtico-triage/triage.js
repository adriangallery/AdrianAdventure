// F1.1 (plan FUNTICO_ADVENTURE): lógica PURA de Triage — generador de carrera por semilla, puntuación desde el
// registro de toques y validación de plausibilidad. Sin Phaser, sin DOM, sin red, sin reloj ni azar propios: la
// semilla y los tiempos entran como datos. ESM puro con tipos en triage.d.ts, para que lo importen igual el cliente
// (Vite) y el save-server (F2.2, Node sin paso de build). Reglas y decisiones: docs/progreso/F1.1.md.

import { createRng } from './rng.js';

/** Versión del formato de carrera (sube si cambian reglas, generador o forma del objeto). */
export const RUN_VERSION = 2;
/** Bote de escenas por defecto (F8.1): si el catálogo no trae las suyas. Cada carrera usa SCENES_PER_RUN. */
export const DEFAULT_SCENES = Object.freeze(['outside', 'lobby', 'rooftop', 'basement', 'clinic_exterior', 'clinic_interior', 'memelab', 'mountain', 'server_room', 'treatment_room', 'upstairs']);
export const SCENES_PER_RUN = 3;
export const BUCKETS = Object.freeze(['easy', 'medium', 'hard']);

/** Reglas por defecto. Viajan dentro de cada carrera (`run.rules`) y la puntuación usa las de la carrera. */
export const RULES = Object.freeze({
  durationMs: 180000,
  hitBase: 1000,
  speedMax: 1000,
  missPenalty: 250,
  /** Multiplicador de racha en milésimas por aciertos consecutivos previos (×1,1 cada uno, tope ×2), entero exacto. */
  streakPermille: Object.freeze([1000, 1100, 1210, 1331, 1464, 1611, 1772, 1949, 2000]),
  leftoverPerSecond: 50,
  /** La bonificación de rapidez es completa hasta graceMs y baja en línea recta hasta 0 en graceMs + windowMs. */
  windowMs: 10000,
  graceBaseMs: 1500,
  graceSymptomPerCharMs: 50,
  graceRelapsePerCharMs: 20,
  /** Fallos que cierran una estación: SAMPLE/SYMPTOM admiten reintentos; RELAPSE es a una (como el duelo). */
  maxMissesSpot: 3,
  maxMissesRelapse: 1,
  /** Plausibilidad (validateTaps): separación mínima entre toques y reacción mínima desde que abre una estación. */
  minGapMs: 150,
  minReactionMs: 300,
  /** Recorte de SAMPLE: lado en píxeles del mundo. */
  cropMinPx: 128,
  cropMaxPx: 384,
});

/**
 * Cajas de acierto (28-nov, docs/progreso/TRIAGE_AREAS.md). En píxeles del mundo, aparte de RULES (no viajan en la
 * carrera: la caja ya va calculada en `st.bounds`).
 * - minPx: lado mínimo de cualquier caja = 44 px CSS en el layout más apretado (horizontal 844×390 con la franja del
 *   indicador de inicio: 44 / (357/1152) ≈ 142 px del mundo; vertical 390×844 pide 120). Se amplía centrada.
 * - SAMPLE: el recorte enseñado ampliado ×sampleScale alrededor de su centro (con tope de lado sampleMaxPx), limitado
 *   al rectángulo que envuelve objetivo y recorte: hay que tocar donde está ESE trozo, no en cualquier punto del hotspot.
 */
export const HIT = Object.freeze({ minPx: 144, sampleScale: 1.5, sampleMaxPx: 400 });

const SPOT_KINDS = ['sample', 'symptom'];
const r2 = (n) => Math.round(n * 100) / 100;
const roundTo = (n, step) => Math.round(n / step) * step;

/** «<schema>:<12 primeros del hash>»: lo que registra el servidor con cada carrera. */
export function catalogId(catalog) {
  return `${catalog.schema}:${String(catalog.hash).slice(0, 12)}`;
}

/** (x, y) dentro de `bounds` (mismas unidades, bordes incluidos). */
export function inBounds(x, y, b) {
  return Number.isFinite(x) && Number.isFinite(y) && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
}

/** Caja en % del mundo con cada lado ≥ minPx píxeles del mundo (ampliada centrada, sin salir del mundo). */
export function ensureMinBox(box, world, minPx = HIT.minPx) {
  const axis = (start, extent, total) => {
    const min = Math.min((minPx / total) * 100, 100);
    if (extent >= min) return [start, extent];
    const lo = Math.min(Math.max(start + extent / 2 - min / 2, 0), 100 - min);
    return [r2(lo), r2(min)];
  };
  const [x, w] = axis(box.x, box.w, world.width);
  const [y, h] = axis(box.y, box.h, world.height);
  return { x, y, w, h };
}

/**
 * Caja de acierto de una estación SAMPLE (en % del mundo), derivada solo del recorte, del objetivo y del mundo:
 * cuadrado del recorte ampliado ×HIT.sampleScale (lado ≤ HIT.sampleMaxPx salvo que el recorte ya sea mayor), recortado
 * al rectángulo que envuelve objetivo y recorte, y con el mínimo táctil. Siempre contiene el recorte entero.
 */
export function sampleHitBox(crop, bounds, world) {
  const W = world.width;
  const H = world.height;
  const cw = (crop.w / 100) * W;
  const ch = (crop.h / 100) * H;
  const side = (c) => Math.max(c, Math.min(c * HIT.sampleScale, HIT.sampleMaxPx));
  const sw = (side(cw) / W) * 100;
  const sh = (side(ch) / H) * 100;
  const cx = crop.x + crop.w / 2;
  const cy = crop.y + crop.h / 2;
  const hx0 = Math.min(bounds.x, crop.x);
  const hy0 = Math.min(bounds.y, crop.y);
  const hx1 = Math.max(bounds.x + bounds.w, crop.x + crop.w);
  const hy1 = Math.max(bounds.y + bounds.h, crop.y + crop.h);
  const x0 = Math.max(cx - sw / 2, hx0, 0);
  const y0 = Math.max(cy - sh / 2, hy0, 0);
  const x1 = Math.min(cx + sw / 2, hx1, 100);
  const y1 = Math.min(cy + sh / 2, hy1, 100);
  // redondeo hacia fuera a centésimas: la caja nunca queda más pequeña que el recorte
  const fl = (n) => Math.floor(n * 100 + 1e-6) / 100;
  const ce = (n) => Math.ceil(n * 100 - 1e-6) / 100;
  const bx = Math.max(0, fl(x0));
  const by = Math.max(0, fl(y0));
  const box = { x: bx, y: by, w: r2(Math.min(100, ce(x1)) - bx), h: r2(Math.min(100, ce(y1)) - by) };
  return ensureMinBox(box, world);
}

/** Recorte cuadrado (en píxeles) de SAMPLE dentro del hotspot, en % del mundo. */
export function makeCrop(rng, bounds, world, rules) {
  const W = world.width;
  const H = world.height;
  const b = { x: (bounds.x / 100) * W, y: (bounds.y / 100) * H, w: (bounds.w / 100) * W, h: (bounds.h / 100) * H };
  const side = Math.min(Math.max(Math.min(b.w, b.h), rules.cropMinPx), rules.cropMaxPx, W, H);
  const axis = (start, extent, limit) => {
    // si cabe dentro del hotspot, en cualquier punto de él; si no, conteniéndolo entero en ese eje
    const lo = side <= extent ? start : start + extent - side;
    const hi = side <= extent ? start + extent - side : start;
    const v = lo + rng.next() * (hi - lo);
    return Math.min(Math.max(v, 0), limit - side);
  };
  const cx = axis(b.x, b.w, W);
  const cy = axis(b.y, b.h, H);
  return { x: r2((cx / W) * 100), y: r2((cy / H) * 100), w: r2((side / W) * 100), h: r2((side / H) * 100) };
}

/**
 * Carrera determinista a partir de la semilla. F8.1: del bote de escenas (`opts.scenes` o las del catálogo) salen
 * SCENES_PER_RUN por la semilla; 2 objetivos por escena con cubos distintos (cada cubo sale el mismo número de veces en
 * todas las carreras) y, en cada escena y en cada cubo, uno SAMPLE y uno SYMPTOM; la frase de SYMPTOM, una de sus
 * redacciones; orden de las estaciones barajado; detrás, `relapseRounds` rondas de RELAPSE sacadas del bote (todas
 * las del catálogo) con respuestas barajadas.
 */
export function generateRun(seed, catalog, opts = {}) {
  if (typeof seed !== 'string' || !seed) throw new Error('triage: la semilla tiene que ser una cadena no vacía');
  if (!catalog || !Array.isArray(catalog.targets) || !catalog.relapse) throw new Error('triage: catálogo no válido');
  const rules = { ...RULES, ...(opts.rules ?? {}) };
  const scenes = opts.scenes ? [...opts.scenes] : catalog.scenes ? Object.keys(catalog.scenes) : [...DEFAULT_SCENES];
  const perRun = Math.min(opts.scenesPerRun ?? SCENES_PER_RUN, scenes.length);
  const relapseCount = opts.relapseRounds ?? 3;
  const rng = createRng(`triage:v${RUN_VERSION}:${seed}`);

  // 1. escenas barajadas: la de la posición i lleva los cubos i y i+1 (módulo 3) → con 3 escenas, cada cubo 2 veces.
  //    Para la posición i vale la primera escena del orden barajado (aún sin usar) con objetivos en los dos cubos.
  for (const scene of scenes) if (!catalog.scenes?.[scene]) throw new Error(`triage: la escena ${scene} no está en el catálogo`);
  const shuffled = rng.shuffle(scenes);
  const flip = rng.int(2);
  const poolOf = (scene, bucket) => catalog.targets.filter((t) => t.scene === scene && t.bucket === bucket);
  const order = [];
  const picks = [];
  for (let i = 0; i < perRun; i++) {
    const pair = [BUCKETS[i % 3], BUCKETS[(i + 1) % 3]];
    const left = shuffled.filter((s) => !order.includes(s));
    const scene = left.find((s) => pair.every((b) => poolOf(s, b).length)) ?? left[0];
    order.push(scene);
    pair.forEach((bucket, j) => {
      const pool = poolOf(scene, bucket);
      if (!pool.length) throw new Error(`triage: no hay objetivos ${bucket} en ${scene}`);
      picks.push({ target: rng.pick(pool), kind: SPOT_KINDS[(j + flip) % 2] });
    });
  }

  // 2. estaciones SAMPLE/SYMPTOM en orden barajado
  const spots = rng.shuffle(picks).map(({ target, kind }) => {
    const st = {
      kind,
      obj: target.id,
      scene: target.scene,
      hotspot: target.hotspot,
      name: target.name,
      bucket: target.bucket,
      bounds: { ...target.bounds },
      maxMisses: rules.maxMissesSpot,
    };
    if (kind === 'sample') {
      const world = catalog.scenes[target.scene].world;
      st.crop = makeCrop(rng, target.bounds, world, rules);
      // la estación SAMPLE se acierta alrededor del recorte enseñado, no en todo el objetivo
      st.bounds = sampleHitBox(st.crop, target.bounds, world);
      st.graceMs = rules.graceBaseMs;
    } else {
      // redacción elegida por la semilla (F8.1); catálogos sin `phrases`, la única frase
      const alts = Array.isArray(target.phrases) && target.phrases.length ? target.phrases : [{ text: target.phrase, voice: target.voice }];
      const ph = rng.pick(alts);
      st.phrase = ph.text;
      st.voice = ph.voice ? ph.voice.file : null;
      st.graceMs = roundTo(rules.graceBaseMs + rules.graceSymptomPerCharMs * ph.text.length, 100);
    }
    return st;
  });

  // 3. RELAPSE: rondas del duelo barajadas y respuestas barajadas. La entrada en RELAPSE habla siempre (como antes de
  //    F8.1): delante va la primera ronda barajada con voz de Chad (las originales); las rondas nuevas van sin voz.
  const rounds = rng.shuffle(catalog.relapse.rounds);
  const voiced = rounds.findIndex((r) => r.fudVoice);
  if (voiced > 0) rounds.unshift(...rounds.splice(voiced, 1));
  if (rounds.length < relapseCount) throw new Error(`triage: el catálogo solo tiene ${rounds.length} rondas de RELAPSE`);
  const relapse = rounds.slice(0, relapseCount).map((round) => {
    const perm = rng.shuffle(round.options.map((_, k) => k));
    const options = perm.map((k) => ({ text: round.options[k].text, voice: round.options[k].voice ? round.options[k].voice.file : null }));
    const chars = round.fud.length + options.reduce((n, o) => n + o.text.length, 0);
    return {
      kind: 'relapse',
      obj: `${catalog.relapse.tree}:${round.id}`,
      scene: catalog.relapse.scene,
      fud: round.fud,
      fudVoice: round.fudVoice ? round.fudVoice.file : null,
      options,
      correct: perm.indexOf(round.correct),
      maxMisses: rules.maxMissesRelapse,
      graceMs: roundTo(rules.graceBaseMs + rules.graceRelapsePerCharMs * chars, 100),
    };
  });

  const usedScenes = {};
  for (const s of order) usedScenes[s] = catalog.scenes[s];
  return {
    v: RUN_VERSION,
    seed,
    catalog: catalogId(catalog),
    durationMs: rules.durationMs,
    rules,
    scenes: usedScenes,
    stations: [...spots, ...relapse].map((st, i) => ({ i, ...st })),
  };
}

/** Puntos de rapidez (entero 0–speedMax) para `elapsed` ms en una estación con `graceMs`. */
export function speedPoints(elapsed, graceMs, rules = RULES) {
  const over = Math.max(0, elapsed - graceMs);
  if (over >= rules.windowMs) return 0;
  return Math.floor((rules.speedMax * (rules.windowMs - over)) / rules.windowMs);
}

/** Multiplicador de racha (milésimas) con `streak` aciertos consecutivos previos. */
export function streakPermille(streak, rules = RULES) {
  const t = rules.streakPermille;
  return t[Math.min(streak, t.length - 1)];
}

const isTap = (e) => !!e && typeof e === 'object' && Number.isFinite(e.t) && Number.isFinite(e.x) && Number.isFinite(e.y);
const isHit = (st, e) => (st.kind === 'relapse' ? e.x === st.correct : inBounds(e.x, e.y, st.bounds));

/**
 * Puntuación (entero ≥ 0) recalculada SOLO desde el registro de toques: no lee ningún `ok` del cliente. Recorre los
 * toques en orden como la máquina de estaciones; ignora los mal formados, los de fuera de tiempo (> durationMs), los
 * que no son de la estación abierta y los de después de acabar. No valida plausibilidad: eso es validateTaps.
 */
export function scoreRun(run, taps) {
  const rules = run.rules ?? RULES;
  const stations = run.stations;
  const duration = run.durationMs ?? rules.durationMs;
  let cur = 0;
  let openedAt = 0;
  let misses = 0;
  let streak = 0;
  let total = 0;
  let hits = 0;
  let missCount = 0;
  let endMs = null;
  const perStation = stations.map((st) => ({ i: st.i, kind: st.kind, obj: st.obj, hit: false, misses: 0, closedAt: null, elapsedMs: null, speed: 0, multiplier: 0, points: 0 }));
  for (const e of Array.isArray(taps) ? taps : []) {
    if (cur >= stations.length) break;
    if (!isTap(e) || e.t < openedAt || e.t > duration || e.est !== cur) continue;
    const st = stations[cur];
    const ps = perStation[cur];
    let closed;
    if (isHit(st, e)) {
      const elapsed = e.t - openedAt;
      const speed = speedPoints(elapsed, st.graceMs, rules);
      const mult = streakPermille(streak, rules);
      const pts = Math.floor(((rules.hitBase + speed) * mult) / 1000);
      total += pts;
      streak++;
      hits++;
      Object.assign(ps, { hit: true, elapsedMs: elapsed, speed, multiplier: mult, points: ps.points + pts });
      closed = true;
    } else {
      total -= rules.missPenalty;
      streak = 0;
      misses++;
      missCount++;
      ps.misses = misses;
      ps.points -= rules.missPenalty;
      closed = misses >= st.maxMisses;
    }
    if (closed) {
      ps.closedAt = e.t;
      cur++;
      openedAt = e.t;
      misses = 0;
      if (cur === stations.length) endMs = e.t;
    }
  }
  const completed = endMs !== null;
  const leftoverSeconds = completed ? Math.floor((duration - endMs) / 1000) : 0;
  // sobrante ×50 por segundo, en proporción a las estaciones acertadas (fallarlo todo deprisa no da puntos)
  const leftoverBonus = completed ? Math.floor((leftoverSeconds * rules.leftoverPerSecond * hits) / stations.length) : 0;
  return {
    score: Math.max(0, total + leftoverBonus),
    raw: total + leftoverBonus,
    hits,
    misses: missCount,
    completed,
    endMs,
    leftoverSeconds,
    leftoverBonus,
    stations: perStation,
  };
}

/** Eventos máximos de una carrera legal: cada estación se cierra, como tarde, en su fallo número maxMisses. */
export function maxEvents(run) {
  return run.stations.reduce((n, st) => n + st.maxMisses, 0);
}

/**
 * Plausibilidad del registro (la usa el servidor en F2.2 antes de puntuar). Devuelve { ok: true, reason: null } o
 * { ok: false, reason, at } con `at` = índice del primer evento que falla.
 */
export function validateTaps(run, taps) {
  const fail = (reason, at = null) => ({ ok: false, reason, at });
  if (!run || run.v !== RUN_VERSION || !Array.isArray(run.stations)) return fail('bad_run');
  if (!Array.isArray(taps)) return fail('not_array');
  if (taps.length > maxEvents(run)) return fail('too_many_events');
  const rules = run.rules ?? RULES;
  const duration = run.durationMs ?? rules.durationMs;
  const stations = run.stations;
  let cur = 0;
  let openedAt = 0;
  let misses = 0;
  let prev = null;
  for (let k = 0; k < taps.length; k++) {
    const e = taps[k];
    if (!e || typeof e !== 'object' || !Number.isInteger(e.t) || !Number.isInteger(e.est) || typeof e.obj !== 'string'
      || !Number.isFinite(e.x) || !Number.isFinite(e.y)) return fail('bad_event', k);
    if (e.t < 0 || e.t > duration) return fail('time_out_of_range', k);
    if (prev !== null && e.t <= prev) return fail('time_not_increasing', k);
    if (prev !== null && e.t - prev < rules.minGapMs) return fail('too_fast', k);
    if (cur >= stations.length) return fail('after_finish', k);
    if (e.est !== cur) return fail('wrong_station', k);
    const st = stations[cur];
    if (e.obj !== st.obj) return fail('wrong_objective', k);
    if (e.t - openedAt < rules.minReactionMs) return fail('reaction_too_fast', k);
    if (st.kind === 'relapse') {
      if (!Number.isInteger(e.x) || e.x < 0 || e.x >= st.options.length) return fail('bad_option', k);
    } else if (e.x < 0 || e.x > 100 || e.y < 0 || e.y > 100) {
      return fail('out_of_scene', k);
    }
    prev = e.t;
    if (isHit(st, e)) {
      cur++;
      openedAt = e.t;
      misses = 0;
    } else if (++misses >= st.maxMisses) {
      cur++;
      openedAt = e.t;
      misses = 0;
    }
  }
  return { ok: true, reason: null };
}
