// F12.3 (plan FUNTICO_ADVENTURE): recompensas por estrellas del nivel de Funtico (campaign/rewards.ts) y las de prueba
// del simulado (solo con ?mock=1&qa=1&rewards=1; nunca en live).
// node --experimental-strip-types --test tests/funtico-campaign-rewards.test.mjs (en `npm run test:funtico`)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const R = await import('../src/funtico/campaign/rewards.ts');
const B = await import('../src/funtico/FunticoBridge.ts');
const L = await import('../src/funtico/campaign/levels.ts');

function memStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

test('sin Rewards (vacío, ausente, null, no lista) no hay nada que pintar', () => {
  for (const raw of [[], undefined, null, {}, 'x', 3]) {
    assert.deepEqual(R.parseRewards(raw), [], String(raw));
    assert.equal(R.rewardsLine(R.parseRewards(raw)), '');
  }
});

test('con Rewards: escalones 1..3 ordenados, Name si lo trae y si no Amount + Type', () => {
  const tiers = R.parseRewards([
    { Type: 'PLAYR', Amount: 250, RequiredStars: 3 },
    { Type: 'PLAYR', Amount: 1500, RequiredStars: 1 },
    { Type: 'Item', Amount: 1, ItemId: 7, Name: 'Gift Box', RequiredStars: 2 },
    { Type: 'Item', Amount: 2, ItemId: 8, Name: 'Key', RequiredStars: 2, ImageUrl: null },
  ]);
  assert.deepEqual(tiers.map((t) => t.stars), [1, 2, 3]);
  assert.deepEqual(tiers.map((t) => t.entries.map((e) => e.label)), [['1,500 PLAYR'], ['Gift Box', '2 Key'], ['250 PLAYR']]);
  assert.equal(R.rewardsLine(tiers), '1★ 1,500 PLAYR  ·  2★ Gift Box + 2 Key  ·  3★ 250 PLAYR');
});

test('descarta lo que no se puede enseñar (sin inventar nada)', () => {
  const tiers = R.parseRewards([
    null,
    { Type: 'PLAYR', Amount: 10, RequiredStars: 0 },
    { Type: 'PLAYR', Amount: 10, RequiredStars: 4 },
    { Type: 'PLAYR', Amount: 10, RequiredStars: 1.5 },
    { Type: 'PLAYR', Amount: 0, RequiredStars: 1 },
    { Type: 'PLAYR', Amount: Number.NaN, RequiredStars: 1 },
    { Type: '', Amount: 5, RequiredStars: 1 },
    { Type: 'PLAYR', Amount: 5, RequiredStars: 2 },
  ]);
  assert.deepEqual(tiers, [{ stars: 2, entries: [{ label: '5 PLAYR', amount: 5, type: 'PLAYR' }] }]);
});

test('ganadas y nuevas se deciden por estrellas (§9)', () => {
  const tiers = R.parseRewards([1, 2, 3].map((n) => ({ Type: 'PLAYR', Amount: n, RequiredStars: n })));
  const st = R.rewardStatus(tiers, 1, 3);
  assert.deepEqual(st.map((s) => [s.stars, s.earned, s.isNew]), [[1, true, false], [2, true, true], [3, true, true]]);
  // una partida peor que el mejor no quita nada ni da nada nuevo
  assert.deepEqual(R.rewardStatus(tiers, 2, 1).map((s) => [s.earned, s.isNew]), [[true, false], [true, false], [false, false]]);
  assert.deepEqual(R.rewardStatus(tiers, 0, 0).map((s) => s.earned), [false, false, false]);
});

test('simulado: sin el parámetro de QA los niveles no traen recompensas (como staging)', async () => {
  for (const search of ['?mock=1', '?mock=1&qa=1', '?mock=1&rewards=1', '']) {
    const bridge = B.createBridge({ search, storage: memStore() });
    await bridge.init();
    const r = await bridge.getCampaignLevels(false);
    assert.ok(r.ok);
    for (const lvl of r.value.Levels) assert.deepEqual(lvl.Rewards, [], search);
  }
});

test('simulado con ?qa=1&rewards=1: recompensas de prueba en cada nivel y en la primera victoria', async () => {
  const bridge = B.createBridge({ search: '?mock=1&qa=1&rewards=1', storage: memStore() });
  await bridge.init();
  const r = await bridge.getCampaignLevels(false);
  assert.ok(r.ok);
  const lvl = L.levelForChapter(r.value, 1);
  assert.deepEqual(R.parseRewards(lvl.Rewards).map((t) => t.stars), [1, 2, 3]);
  const at = await bridge.startCampaignLevel(lvl.Id);
  assert.ok(at.ok);
  const done = await bridge.completeCampaignLevel({ completed: true, time_s: 60, hints: 0, hint_max_level: 0, fails: 0, duel_losses: 0, optional: 0, actions: 10 }, at.value);
  assert.ok(done.ok);
  assert.equal(done.value.IsWin, true);
  assert.equal(done.value.Rewards.length, 3);
  assert.equal(done.value.RewardsGranted, true);
});

test('live: el parámetro de QA no cambia de plataforma (con token sigue siendo live)', () => {
  assert.equal(B.resolveMode('?token=abc&qa=1&rewards=1'), 'live');
  assert.equal(B.wantsQaRewards('?token=abc&qa=1&rewards=1'), true); // pero createBridge solo lo mira en simulado
});

test('F12.3 mapa: los escalones van en las menos líneas sin partirse; prefijo solo si cabe; `cut` acorta los largos', () => {
  const tiers = R.parseRewards([
    { Type: 'PLAYR', Amount: 10, RequiredStars: 1 },
    { Type: 'Item', Amount: 1, Name: 'QA Gift Box', RequiredStars: 2 },
    { Type: 'PLAYR', Amount: 25, RequiredStars: 3 },
  ]);
  const w = (n) => (s) => [...s].length <= n;
  const opts = { prefix: 'REWARDS: ' };
  assert.equal(R.packRewards(tiers, w(80), opts), 'REWARDS: 1★ 10 PLAYR · 2★ QA Gift Box · 3★ 25 PLAYR');
  assert.equal(R.packRewards(tiers, w(25), opts), 'REWARDS: 1★ 10 PLAYR\n2★ QA Gift Box\n3★ 25 PLAYR');
  assert.equal(R.packRewards(tiers, w(18), opts), '1★ 10 PLAYR\n2★ QA Gift Box\n3★ 25 PLAYR');
  assert.equal(R.packRewards(tiers, w(12), { cut: true }), '1★ 10 PLAYR\n2★ QA Gif...\n3★ 25 PLAYR');
  assert.equal(R.packRewards(tiers, w(12)), '1★ 10 PLAYR\n2★ QA Gift Box\n3★ 25 PLAYR');
  assert.equal(R.packRewards([], w(80), opts), '');
});
