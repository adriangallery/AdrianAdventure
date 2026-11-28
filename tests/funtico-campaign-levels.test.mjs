// F3.4 (plan FUNTICO_ADVENTURE): docs/funtico/campaign_levels.json contra las reglas del portal de Funtico (agents.md §9)
// y la copia simulada (levels.generated.js) al día.
// node --experimental-strip-types --test tests/funtico-campaign-levels.test.mjs (en `npm run test:funtico`)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const file = JSON.parse(fs.readFileSync(`${root}docs/funtico/campaign_levels.json`, 'utf8'));
const states = JSON.parse(fs.readFileSync(`${root}src/funtico/campaign/states.json`, 'utf8'));
const { stateId } = await import('../src/funtico/campaign/canonical.js');
const L = await import('../src/funtico/campaign/levels.ts');
const R = await import('../src/funtico/campaign/rules.js');
const { MOCK_CAMPAIGN_FILE } = await import('../src/funtico/campaign/levels.generated.js');
const { CampaignMetrics } = await import('../src/funtico/CampaignMetrics.ts');

const METRICS = Object.keys(new CampaignMetrics().metrics(1));

test('formato: FileVersion 1 y 5 niveles en orden (el epílogo va dentro del 5)', () => {
  assert.equal(file.FileVersion, 1);
  assert.equal(file.Levels.length, 5);
  assert.deepEqual(file.Levels.map((l) => l.LevelData.chapter), [1, 2, 3, 4, 5]);
  assert.deepEqual(file.Levels.map((l) => l.LevelData.includes_epilogue), [false, false, false, false, true]);
});

test('nombres únicos, no vacíos; descripción corta', () => {
  const names = file.Levels.map((l) => l.Name);
  assert.equal(new Set(names).size, names.length);
  for (const l of file.Levels) {
    assert.equal(typeof l.Name, 'string');
    assert.ok(l.Name.trim().length > 0 && l.Name === l.Name.trim());
    assert.match(l.Name, /^Case [1-5]: /);
    if (l.Description !== undefined) assert.ok(typeof l.Description === 'string' && l.Description.length <= 120, l.Name);
  }
});

test('MinDurationSeconds entero ≥ 0; Rewards []; IsEnabled ausente o booleano', () => {
  for (const l of file.Levels) {
    assert.ok(Number.isInteger(l.MinDurationSeconds) && l.MinDurationSeconds >= 0, l.Name);
    assert.ok(l.MinDurationSeconds < R.parFromRules(l.StarRules), `${l.Name}: el mínimo por debajo del par`);
    assert.deepEqual(l.Rewards, []);
    assert.ok(l.IsEnabled === undefined || typeof l.IsEnabled === 'boolean');
  }
});

test('LevelData: mismas claves y tipos simples en los cinco; parsea con parseLevelData', () => {
  const keys = Object.keys(file.Levels[0].LevelData).sort();
  assert.deepEqual(keys, [...L.LEVEL_DATA_KEYS].sort());
  for (const l of file.Levels) {
    assert.deepEqual(Object.keys(l.LevelData).sort(), keys, l.Name);
    for (const [k, v] of Object.entries(l.LevelData)) assert.ok(['number', 'string', 'boolean'].includes(typeof v), `${l.Name}.${k}`);
    const p = L.parseLevelData(JSON.stringify(l.LevelData));
    assert.equal(p.ok, true, l.Name);
    assert.equal(l.LevelData.par_s, R.parFromRules(l.StarRules), `${l.Name}: par_s = el time_s del tier 3`);
  }
});

test('state_id coincide con states.json (y start_scene con su escena)', () => {
  for (const l of file.Levels) {
    const n = l.LevelData.chapter;
    const entry = states.chapters[String(n)];
    assert.equal(l.LevelData.state_id, stateId(n, entry), l.Name);
    assert.equal(l.LevelData.start_scene, entry.currentScene ?? entry.scene, l.Name);
    assert.deepEqual(L.checkLevelState(l.LevelData, states.chapters), { ok: true });
  }
  const bad = { ...file.Levels[1].LevelData, state_id: 'ch2-0000000000000000' };
  assert.equal(L.checkLevelState(bad, states.chapters).ok, false);
});

test('StarRules: Win = completed == 1; tiers 1, 2 y 3; Ops válidos; métricas ⊂ las de CampaignMetrics', () => {
  assert.deepEqual([...L.METRIC_NAMES].sort(), [...METRICS].sort(), 'METRIC_NAMES = las de CampaignMetrics.metrics()');
  for (const l of file.Levels) {
    const r = l.StarRules;
    assert.deepEqual(r.Win, [{ Metric: 'completed', Op: '==', Value: 1 }], l.Name);
    assert.deepEqual(r.Stars.map((s) => s.Star), [1, 2, 3], l.Name);
    for (const c of [...r.Win, ...r.Stars.flatMap((s) => s.Conditions)]) {
      assert.ok(L.OPS.includes(c.Op), `${l.Name}: Op ${c.Op}`);
      assert.ok(METRICS.includes(c.Metric), `${l.Name}: métrica ${c.Metric}`);
      assert.ok(typeof c.Value === 'number' && Number.isFinite(c.Value));
      assert.ok(c.Metric.length >= 1 && c.Metric.length <= 64);
    }
  }
});

test('las reglas dan lo de siempre: ★ terminar, ★★ pista ≤ 1, ★★★ sin pistas y bajo el par; sin terminar 0', () => {
  for (const l of file.Levels) {
    const par = R.parFromRules(l.StarRules);
    const ev = (m) => R.evaluateRules(l.StarRules, { completed: 1, time_s: 10, hints: 0, hint_max_level: 0, fails: 0, duel_losses: 0, optional: 0, actions: 5, ...m });
    assert.deepEqual(ev({ completed: 0 }), { isWin: false, stars: 0, tiers: [false, false, false] });
    assert.equal(ev({ completed: true }).stars, 3, 'booleano = 1');
    assert.equal(ev({ hints: 2, hint_max_level: 2 }).stars, 1);
    assert.equal(ev({ hints: 2, hint_max_level: 1 }).stars, 2);
    assert.equal(ev({ time_s: par }).stars, 3);
    assert.equal(ev({ time_s: par + 0.5 }).stars, 2, 'fracciones: sin redondear');
  }
});

test('la copia simulada (levels.generated.js) es la del JSON: build-campaign-levels.mjs --check', () => {
  assert.deepEqual(MOCK_CAMPAIGN_FILE, file);
  const out = execFileSync(process.execPath, [`${root}scripts/funtico/build-campaign-levels.mjs`, '--check'], { encoding: 'utf8' });
  assert.match(out, /^OK/);
});

test('ruleLines: las del JSON en inglés y cualquier otra regla en texto genérico', () => {
  assert.deepEqual(R.ruleLines(file.Levels[0].StarRules), ['FINISH THE CASE', 'HINTS: DIRECTION ONLY', 'NO HINTS AND UNDER 10:00']);
  const other = { Win: [{ Metric: 'completed', Op: '==', Value: 1 }], Stars: [
    { Star: 1, Conditions: [] }, { Star: 2, Conditions: [{ Metric: 'fails', Op: '<=', Value: 3 }] },
    { Star: 3, Conditions: [{ Metric: 'time_s', Op: '<', Value: 90 }, { Metric: 'duel_losses', Op: '==', Value: 0 }] },
  ] };
  assert.deepEqual(R.ruleLines(other), ['FINISH THE CASE', 'FAILS <= 3', 'TIME_S < 01:30 + DUEL_LOSSES == 0']);
});
