// F3.2a / F3.5: comparar/escribir src/funtico/campaign/states.json, por capítulo (lo usan build-campaign-states.mjs,
// campaign-e2e.mjs y campaign-chapter-e2e.mjs). El estado del expediente N es el que deja la ruta crítica al cerrar el
// N-1 (2..5).
import { readFileSync, writeFileSync } from 'node:fs';
import { canonicalChapterState, statesFile } from '../../../src/funtico/campaign/canonical.js';

export const STATES_PATH = 'src/funtico/campaign/states.json';

/** Estado canónico (del expediente siguiente) a partir de lo que se ve al cerrar un capítulo. */
export function canonFromSnapshot(snap) {
  if (!snap?.state) throw new Error('no hay gameState al cerrar el capítulo');
  return canonicalChapterState(snap.state, snap.pos);
}

/** F3.2a: el archivo entero con solo el 2 (compatibilidad). */
export function statesFromSnapshot(snap) {
  return statesFile({ 2: canonFromSnapshot(snap) });
}

export const serialize = (obj) => JSON.stringify(obj, null, 2) + '\n';

function readFile() {
  try { return JSON.parse(readFileSync(STATES_PATH, 'utf-8')); } catch { return null; }
}

/** null si cuadra; si no, un texto con la primera diferencia del estado del expediente `chapter`. */
export function diffChapterState(chapter, canon) {
  const file = readFile();
  if (!file) return `${STATES_PATH} no existe o no es JSON`;
  const have = file.chapters?.[String(chapter)];
  if (!have) return `${STATES_PATH} no tiene el estado del expediente ${chapter}`;
  const a = serialize(have).split('\n');
  const b = serialize(canon).split('\n');
  if (a.join('\n') === b.join('\n')) return null;
  const i = a.findIndex((l, k) => l !== b[k]);
  return `${STATES_PATH} desfasado en el expediente ${chapter} (línea ${i + 1} del estado: versionado «${(a[i] ?? '').trim()}», generado «${(b[i] ?? '').trim()}»)`;
}

/** F3.2a: compara el estado del 2 de un archivo generado (`statesFromSnapshot`). */
export function diffStates(generated) {
  return diffChapterState(2, generated.chapters[2]);
}

/** El archivo con estos estados (`{ 2: …, 3: … }`) sobre los que ya hay. */
export function mergedStates(byChapter) {
  const prev = readFile()?.chapters ?? {};
  const map = {};
  for (const [k, v] of Object.entries(prev)) if (k !== '1') map[k] = v;
  for (const [k, v] of Object.entries(byChapter)) map[k] = v;
  return statesFile(map);
}

export function writeStates(fileObj) {
  writeFileSync(STATES_PATH, serialize(fileObj));
}
