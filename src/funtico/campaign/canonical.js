// F3.2a (plan FUNTICO_ADVENTURE): estado inicial canónico de un capítulo a partir de la partida que deja la ruta
// crítica al cerrar el anterior. JS puro (sin imports): lo usan el navegador (states.ts), el generador
// (scripts/funtico/build-campaign-states.mjs) y los tests de Node.
//
// Se queda con lo que es MUNDO (escena, flags, inventario, visitas, triggers, diálogos, diario, logros, posición) y
// tira lo que es de ESTA partida: runId, savedAt, saveVersion, playTimeMs, chapterTimes, finishedAt. Así el reloj y
// las marcas de capítulo empiezan de cero en el capítulo nuevo (PlayStats no vuelve a avisar del cierre del anterior).

/** Claves de GameState que pasan al estado canónico, en este orden (el JSON sale estable). */
export const CANON_KEYS = [
  'currentScene', 'flags', 'inventory', 'visited', 'firedTriggers', 'dialogueProgress', 'dialogueUsed', 'journal',
  'achievements',
];

const sortObj = (o) => {
  if (Array.isArray(o)) return o.map(sortObj);
  if (o && typeof o === 'object') {
    const out = {};
    for (const k of Object.keys(o).sort()) out[k] = sortObj(o[k]);
    return out;
  }
  return o;
};

// Posición redondeada al 1 % (el reloj del navegador mueve décimas entre una ejecución y otra)
const round2 = (n) => Math.round(Number(n));

/**
 * @param {Record<string, unknown>} state  GameState del juego
 * @param {{ x: number, y: number } | null} [pos]  posición del jugador en % de la escena (spawn)
 */
export function canonicalChapterState(state, pos = null) {
  if (!state || typeof state !== 'object') throw new Error('canonicalChapterState: no hay estado');
  const out = {};
  for (const k of CANON_KEYS) {
    if (state[k] === undefined) continue;
    let v = state[k];
    if (k === 'flags') v = Object.fromEntries(Object.entries(v ?? {}).filter(([, b]) => b === true));
    if (k === 'visited' || k === 'firedTriggers' || k === 'achievements') v = [...new Set(v)].sort();
    out[k] = sortObj(v);
  }
  const p = pos ?? (state.playerPosition ? { x: state.playerPosition.pctX, y: state.playerPosition.pctY } : null);
  if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) out.spawn = { x: round2(p.x), y: round2(p.y) };
  return out;
}

/** Expedientes cuyo estado inicial sale de la ruta crítica (el 1 empieza de cero). */
export const CANON_CHAPTERS = [2, 3, 4, 5];

/**
 * El JSON versionado (`src/funtico/campaign/states.json`). F3.5: `byChapter` = `{ 2: estado, 3: …, 4: …, 5: … }` (el
 * estado al cerrar el capítulo anterior); un objeto con `currentScene` suelto se toma como el del 2 (forma de F3.2a).
 * @param {Record<string, unknown>} byChapter
 */
export function statesFile(byChapter) {
  const map = byChapter && typeof byChapter.currentScene === 'string' ? { 2: byChapter } : (byChapter ?? {});
  const chapters = { 1: { fresh: true, scene: 'outside' } };
  for (const n of CANON_CHAPTERS) if (map[n]) chapters[n] = map[n];
  return {
    version: 1,
    note: 'Generado por scripts/funtico/build-campaign-states.mjs (ruta-critica de qa/walkthrough.json: el estado de N es el que deja al cerrar el capítulo N-1). No editar a mano.',
    chapters,
  };
}

// F3.4: identificador estable del estado inicial de un expediente (va en `LevelData.state_id` del nivel de Funtico).
// El estado en sí es contenido del juego (como un «mapa») y se queda en el build; el nivel del portal solo lo nombra y,
// con el hash, el build comprueba que el nivel que le manda el servidor corresponde al estado que lleva dentro.

/** JSON con las claves ordenadas (mismo texto para el mismo estado, venga del orden que venga). */
export function stableStringify(v) {
  return JSON.stringify(sortObj(v));
}

// FNV-1a de 32 bits (dos semillas → 16 hex). No es criptográfico: solo detecta que el estado cambió.
const fnv1a = (s, seed) => {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};

/** Hash corto (16 hex) del estado inicial de un expediente tal como está en `states.json`. */
export function stateHash(entry) {
  const s = stableStringify(entry ?? null);
  return fnv1a(s, 0x811c9dc5) + fnv1a(s, 0x01000193 ^ 0x9e3779b9);
}

/** `ch<N>-<hash>`: el `state_id` del nivel N (p. ej. `ch2-1a2b3c4d5e6f7a8b`). */
export function stateId(chapter, entry) {
  return `ch${chapter}-${stateHash(entry)}`;
}
