#!/usr/bin/env node
// F8.1 (plan FUNTICO_ADVENTURE): ¿cuánto se repite Triage entre carreras? Con N semillas, para cada par de carreras:
// fracción de objetivos SAMPLE/SYMPTOM de una que también salen en la otra, y lo mismo con las rondas de RELAPSE. Da la
// media de todos los pares (lo que «aprende» quien juega dos veces). Objetivo < 25 % en las dos
// (tests/funtico-triage-overlap.test.mjs).
//
//   node scripts/funtico/triage-overlap.mjs            50 semillas sobre src/funtico/triage/catalog.json
//   node scripts/funtico/triage-overlap.mjs --seeds 200
//
// Cifras (30-nov): antes de F8.1 (32 objetivos en 3 escenas fijas, 3 rondas) objetivos 25,8 %, RELAPSE 100 %.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateRun } from '../../src/funtico/triage/triage.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const OVERLAP_MAX = 0.25;

const share = (a, b) => (a.size ? [...a].filter((x) => b.has(x)).length / a.size : 0);

/** → { targets, relapse, scenes, pairs } medias (0–1) sobre todos los pares de `seeds` carreras. */
export function measureOverlap(catalog, seeds = 50, prefix = 'overlap') {
  const runs = Array.from({ length: seeds }, (_, i) => generateRun(`${prefix}-${i}`, catalog));
  const sets = runs.map((r) => ({
    targets: new Set(r.stations.filter((s) => s.kind !== 'relapse').map((s) => s.obj)),
    relapse: new Set(r.stations.filter((s) => s.kind === 'relapse').map((s) => s.obj)),
    scenes: new Set(Object.keys(r.scenes)),
  }));
  const sum = { targets: 0, relapse: 0, scenes: 0 };
  let pairs = 0;
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      for (const k of Object.keys(sum)) sum[k] += share(sets[i][k], sets[j][k]);
      pairs++;
    }
  }
  return { targets: sum.targets / pairs, relapse: sum.relapse / pairs, scenes: sum.scenes / pairs, pairs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--seeds');
  const seeds = i >= 0 ? Number(args[i + 1]) : 50;
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/funtico/triage/catalog.json'), 'utf8'));
  const m = measureOverlap(catalog, seeds);
  const pct = (v) => `${(v * 100).toFixed(1)} %`;
  console.log(`${seeds} semillas, ${m.pairs} pares: objetivos ${pct(m.targets)} · RELAPSE ${pct(m.relapse)} · escenas ${pct(m.scenes)} (tope ${pct(OVERLAP_MAX)})`);
  if (m.targets >= OVERLAP_MAX || m.relapse >= OVERLAP_MAX) process.exit(1);
}
