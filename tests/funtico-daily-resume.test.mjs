// F9.2 (plan FUNTICO_ADVENTURE): la carrera DIARIA reanudada tras recargar conserva su modo (se envía por
// daily/submit, no por CompletePractice), y el ranking diario enseña nombres (no userIds).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTriage, serializeTriage, resumeSceneData } from '../src/funtico/triage/resume.ts';
import { dailyNameRows, shortUserId } from '../src/funtico/dailyNames.ts';

const base = { sessionId: 's1', seed: 'daily-2026-12-12', runId: 'run-abc', startedWallMs: 1000, taps: [{ t: 10, est: 0, obj: 'x', x: 1, y: 2 }], events: ['{"e":1}'] };

test('carrera diaria: serializar → parsear → datos de escena conserva daily', () => {
  const raw = serializeTriage({ ...base, daily: true });
  assert.equal(JSON.parse(raw).daily, true);
  const saved = parseTriage(raw);
  assert.equal(saved.daily, true);
  const data = resumeSceneData(saved, { seed: saved.seed });
  assert.equal(data.daily, true, 'la reanudación va por la ruta diaria');
  assert.equal(data.runId, 'run-abc');
  assert.equal(data.resume, saved);
});

test('carrera normal: el JSON no cambia (sin clave daily) y la reanudación no es diaria', () => {
  for (const extra of [{}, { daily: false }]) {
    const raw = serializeTriage({ ...base, ...extra });
    assert.equal('daily' in JSON.parse(raw), false);
    assert.deepEqual(Object.keys(JSON.parse(raw)), ['v', 'kind', 'sessionId', 'seed', 'runId', 'startedWallMs', 'taps', 'events']);
    const saved = parseTriage(raw);
    assert.equal('daily' in saved, false);
    assert.equal(resumeSceneData(saved, {}).daily, false);
  }
  // un guardado antiguo (sin daily) o con un valor raro sigue siendo práctica normal
  assert.equal(resumeSceneData(parseTriage(JSON.stringify({ v: 1, kind: 'triage', ...base, daily: 'yes' })), {}).daily, false);
});

test('ranking diario: mi nombre, nombres del Hall of Fame y userId truncado solo como último recurso', () => {
  const rows = [
    { rank: 1, userId: 777, score: 900, hits: 9, misses: 0, endMs: 1 },
    { rank: 2, userId: 1234567, score: 800, hits: 8, misses: 1, endMs: 2 },
    { rank: 3, userId: 42, score: 700, hits: 7, misses: 2, endMs: 3 },
  ];
  const hof = [{ userId: 777, funticoId: 1, displayName: 'ana pixel', avatarUrl: 'https://a/x.png', rank: 1, totalPoints: 1, gamesPlayed: 1 }];
  const out = dailyNameRows(rows, { id: 42, name: 'Adrian' }, hof, { you: 'YOU', fallback: (id) => `PLAYER ${id}` });
  assert.deepEqual(out.map((r) => [r.name, r.avatar, r.me]), [['ana pixel', 'A', false], ['PLAYER …4567', 'P', false], ['Adrian', 'A', true]]);
  assert.equal(out[0].avatarUrl, 'https://a/x.png');
  assert.equal(out[0].points, 900);
  assert.equal(out.some((r) => r.name.includes('1234567')), false);
  // sin nombre propio → YOU
  assert.equal(dailyNameRows([rows[2]], { id: 42, name: '' }, [], { you: 'YOU', fallback: (id) => id })[0].name, 'YOU');
  assert.equal(shortUserId(42), '42');
});
