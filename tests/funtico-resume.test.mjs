// F3.3 (plan FUNTICO_ADVENTURE): (de)serialización de la reanudación de Triage (src/funtico/triage/resume.ts),
// reproducción de toques y reloj de pared (TriageModel.resume), y decisión de reanudar Campaign
// (src/funtico/campaign/resume.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRun, scoreRun } from '../src/funtico/triage/triage.js';
import { TriageModel, replayTaps } from '../src/funtico/triage/TriageModel.ts';
import { parseTriage, serializeTriage, elapsedSince, newSessionId, sessionSaver } from '../src/funtico/triage/resume.ts';
import { campaignResume, metricsAhead } from '../src/funtico/campaign/resume.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/funtico/triage/catalog.json', import.meta.url), 'utf-8'));
const center = (b) => [b.x + b.w / 2, b.y + b.h / 2];

/** Juega `n` estaciones acertando, con un reloj falso. */
function play(seed, n) {
  let now = 0;
  const run = generateRun(seed, catalog);
  const m = new TriageModel(run, () => now);
  for (let k = 0; k < n; k++) {
    now += 1500;
    const st = m.station;
    if (st.kind === 'relapse') m.pickOption(st.correct);
    else m.tapWorld(...center(st.bounds));
  }
  return { run, m, at: () => now, set: (v) => { now = v; } };
}

test('serialize/parse ida y vuelta; basura y otra versión dan null', () => {
  const { m } = play('resume-a', 3);
  const raw = serializeTriage({ sessionId: 's1', seed: 'resume-a', runId: null, startedWallMs: 1000, taps: m.taps, events: ['{"e":1}'] });
  const back = parseTriage(raw);
  assert.equal(back.seed, 'resume-a');
  assert.deepEqual(back.taps, m.taps);
  assert.deepEqual(back.events, ['{"e":1}']);
  assert.equal(parseTriage(null), null);
  assert.equal(parseTriage('{'), null);
  assert.equal(parseTriage(JSON.stringify({ ...JSON.parse(raw), v: 2 })), null);
  assert.equal(parseTriage(JSON.stringify({ ...JSON.parse(raw), taps: [{ t: 'x' }] })), null);
});

test('resume: misma estación, toques, puntuación y racha; el reloj sigue desde el tiempo real', () => {
  const { run, m } = play('resume-b', 3);
  let now = 50_000;
  const r = TriageModel.resume(run, m.taps, 9_000, () => now);
  assert.ok(r);
  assert.equal(r.current, m.current);
  assert.equal(r.openedAt, m.openedAt);
  assert.deepEqual(r.score, m.score);
  assert.equal(r.streak, m.streak);
  assert.equal(r.now(), 9_000);
  now += 500;
  assert.equal(r.now(), 9_500);
  assert.equal(replayTaps(run, m.taps).current, 3);
});

test('resume con el reloj vencido: carrera acabada (sin tiempo extra) y la puntuación = scoreRun', () => {
  const { run, m } = play('resume-c', 2);
  const r = TriageModel.resume(run, m.taps, run.durationMs + 10, () => 0);
  assert.ok(r.finished);
  assert.deepEqual(r.result(), scoreRun(run, m.taps));
  assert.equal(r.tapWorld(50, 50).kind, 'ignored');
});

test('toques que no cuadran con la carrera no se reanudan', () => {
  const { run, m } = play('resume-d', 2);
  const bad = m.taps.map((t) => ({ ...t, est: t.est + 1 }));
  assert.equal(replayTaps(run, bad), null);
  assert.equal(TriageModel.resume(run, bad, 0), null);
  const back = [...m.taps].reverse();
  assert.equal(replayTaps(run, back), null);
});

test('elapsedSince y newSessionId', () => {
  assert.equal(elapsedSince(1000, 900), 0);
  assert.equal(elapsedSince(1000, 4000), 3000);
  assert.match(newSessionId(123, () => 0.5), /^triage-/);
});

test('Campaign: reanuda con partida con progreso; fresh o vacío empiezan de cero', () => {
  const save = JSON.stringify({ 0: { state: { currentScene: 'lobby', inventory: ['x'], flags: { a: true } }, sceneName: 'Lobby', timestamp: 1 } });
  assert.equal(campaignResume(save, null, false).resume, true);
  assert.equal(campaignResume(save, null, true).resume, false);
  assert.equal(campaignResume(null, '{}', false).resume, false);
  assert.equal(campaignResume('garbage', null, false).resume, false);
  const ok = campaignResume(save, '{"v":1}', false);
  assert.deepEqual(ok.metrics, { v: 1 });
  assert.equal(campaignResume(save, '{', false).metrics, null);
  assert.equal(metricsAhead({ actions: 3, time_s: 5 }, { actions: 2, time_s: 5 }), true);
  assert.equal(metricsAhead({ actions: 1, time_s: 5 }, { actions: 2, time_s: 5 }), false);
});

test('sessionSaver: uno en vuelo, solo el último pendiente; al primer fallo calla con un único aviso', async () => {
  const sent = [];
  const warns = [];
  let fail = false;
  const gates = [];
  const update = (j) => { sent.push(j); return new Promise((res) => gates.push(() => res(fail ? { ok: false, error: {} } : { ok: true, value: true }))); };
  const s = sessionSaver(update, (m) => warns.push(m));
  s.save('a'); s.save('b'); s.save('c');
  assert.deepEqual(sent, ['a'], 'uno a la vez');
  gates.shift()(); await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, ['a', 'c'], 'el intermedio se salta: solo el último');
  fail = true;
  s.save('d');
  gates.shift()(); await new Promise((r) => setImmediate(r));
  assert.equal(s.disabled, true);
  for (const j of ['e', 'f', 'g']) s.save(j);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, ['a', 'c'], 'tras el fallo (409) no se manda nada más; d quedó descartado');
  assert.equal(warns.length, 1);
});

test('sessionSaver: ok con value false o excepción también cuentan como fallo', async () => {
  for (const update of [async () => ({ ok: true, value: false }), async () => { throw new Error('x'); }]) {
    const warns = [];
    const s = sessionSaver(update, (m) => warns.push(m));
    s.save('a'); await new Promise((r) => setImmediate(r));
    s.save('b'); await new Promise((r) => setImmediate(r));
    assert.equal(s.disabled, true);
    assert.equal(warns.length, 1);
  }
});
