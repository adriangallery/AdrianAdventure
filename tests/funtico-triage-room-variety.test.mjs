// F12.5 (plan FUNTICO_ADVENTURE): quien juega 20 salas seguidas no se sabe la 21. Usa la generateRun real con 1.000
// jugadores (~1 s). Si falla tras tocar el catálogo: node scripts/funtico/triage-room-variety.mjs --curve
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureRoomVariety, neededPool, ROOM_SEEN_MAX } from '../scripts/funtico/triage-room-variety.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/funtico/triage/catalog.json'), 'utf8'));
const m = measureRoomVariety(catalog);
const pct = (v) => `${(v * 100).toFixed(1)} %`;

test('sala 21: como mucho la mitad de las rondas de RELAPSE ya vistas', () => {
  assert.equal(ROOM_SEEN_MAX, 0.5);
  assert.ok(m.relapse <= ROOM_SEEN_MAX, pct(m.relapse));
});

// PENDIENTE: faltan objetivos por escena (sobre todo «easy»). Al llegar al tope, quitar `todo` y borrar el test de abajo.
test('sala 21: como mucho la mitad de los objetivos SAMPLE/SYMPTOM ya vistos', { todo: 'faltan objetivos por escena' }, () => {
  assert.ok(m.targets <= ROOM_SEEN_MAX, pct(m.targets));
});

test('sala 21: los objetivos SAMPLE/SYMPTOM no empeoran respecto a la medida «antes» (74,6 %)', () => {
  assert.ok(m.targets <= 0.76, pct(m.targets));
});

test('el simulador es reproducible y nadie ha visto nada antes de su primera sala', () => {
  const o = { players: 100, rooms: 5 };
  const a = measureRoomVariety(catalog, o);
  assert.deepEqual(measureRoomVariety(catalog, o), a);
  assert.equal(a.curve[0].all, 0);
  // (1 − 3/89)^20 = 0,504 → 49,6 % visto; con 88 ya pasa del 50 %
  assert.equal(neededPool(3), 89);
});
