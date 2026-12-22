// F8.1: anti-memorización de Triage — solapamiento entre carreras, tamaño del bote y selección por semilla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateRun, BUCKETS, SCENES_PER_RUN } from '../src/funtico/triage/triage.js';
import { measureOverlap, OVERLAP_MAX } from '../scripts/funtico/triage-overlap.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/funtico/triage/catalog.json'), 'utf8'));

test('50 semillas: solapamiento medio entre pares < 25 % en objetivos y en rondas de RELAPSE', () => {
  const m = measureOverlap(catalog, 50);
  assert.ok(m.targets < OVERLAP_MAX, `objetivos ${(m.targets * 100).toFixed(1)} %`);
  assert.ok(m.relapse < OVERLAP_MAX, `RELAPSE ${(m.relapse * 100).toFixed(1)} %`);
});

test('bote: ≥ 89 rondas de RELAPSE (F12.5: neededPool(3)), ≥ 8 objetivos por cubo en el bote y redacciones de SYMPTOM', () => {
  assert.ok(catalog.relapse.rounds.length >= 89, `${catalog.relapse.rounds.length} rondas`);
  for (const b of BUCKETS) {
    const n = catalog.targets.filter((t) => t.bucket === b).length;
    assert.ok(n >= 8, `${b}: ${n}`);
  }
  const multi = catalog.targets.filter((t) => (t.phrases ?? []).length >= 2).length;
  assert.ok(multi === catalog.targets.length, `${catalog.targets.length - multi} objetivos con una sola redacción`);
  for (const t of catalog.targets) assert.equal(t.phrases[0].text, t.phrase, t.id);
});

test('selección por semilla: 3 escenas del bote con cubos completos, RELAPSE 3 distintas, redacción del catálogo', () => {
  const seenScenes = new Set();
  const seenRounds = new Set();
  const seenPhrases = new Set();
  for (let n = 0; n < 200; n++) {
    const run = generateRun(`f8-${n}`, catalog);
    assert.equal(Object.keys(run.scenes).length, SCENES_PER_RUN);
    for (const s of Object.keys(run.scenes)) seenScenes.add(s);
    const spots = run.stations.filter((s) => s.kind !== 'relapse');
    assert.equal(spots.length, 6);
    for (const b of BUCKETS) assert.equal(spots.filter((s) => s.bucket === b).length, 2, `semilla ${n} ${b}`);
    const rel = run.stations.filter((s) => s.kind === 'relapse');
    assert.equal(new Set(rel.map((s) => s.obj)).size, 3);
    for (const r of rel) seenRounds.add(r.obj);
    for (const s of spots.filter((x) => x.kind === 'symptom')) {
      const t = catalog.targets.find((x) => x.id === s.obj);
      assert.ok(t.phrases.some((p) => p.text === s.phrase), `${s.obj}: ${s.phrase}`);
      seenPhrases.add(s.phrase);
    }
    assert.deepEqual(generateRun(`f8-${n}`, catalog), run);
  }
  assert.equal(seenScenes.size, Object.keys(catalog.scenes).length, 'todas las escenas del bote salen alguna vez');
  assert.ok(seenRounds.size >= 20, `${seenRounds.size} rondas vistas en 200 carreras`);
  assert.ok(seenPhrases.size > 150, `${seenPhrases.size} frases distintas`);
});

test('rondas escritas para Triage: 1 buena + 3 buenas de otras rondas, sin repetir y con la buena dentro', () => {
  const goods = new Set(catalog.relapse.rounds.map((r) => r.options[r.correct].text));
  assert.equal(goods.size, catalog.relapse.rounds.length, 'cada ronda tiene su réplica buena propia');
  for (const r of catalog.relapse.rounds.filter((x) => x.source === 'triage')) {
    assert.equal(r.options.length, 4, r.id);
    assert.equal(new Set(r.options.map((o) => o.text)).size, 4, r.id);
    for (const o of r.options) assert.ok(goods.has(o.text), `${r.id}: ${o.text}`);
  }
});
