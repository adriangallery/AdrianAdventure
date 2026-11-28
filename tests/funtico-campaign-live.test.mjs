// F3.4 (plan FUNTICO_ADVENTURE): la Campaign en live sobre el puente (src/funtico/campaign/live.ts, levels.ts):
// niveles → mapa, preparar (Config + state_id + Start + ConfigVersion), Complete y cada código de error de §9, con el
// puente SIMULADO (niveles de campaign_levels.json) y con un SDK falso en live.
// node --experimental-strip-types --test tests/funtico-campaign-live.test.mjs (en `npm run test:funtico`)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

// live.ts importa './levels' sin extensión (como el resto del código de Vite): en Node se prueba también con `.ts`
const HOOK = `export async function resolve(s, c, n) {
  try { return await n(s, c); } catch (e) {
    if (e && e.code === 'ERR_MODULE_NOT_FOUND' && /^\\.{1,2}\\//.test(s) && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c);
    throw e;
  }
}`;
register('data:text/javascript,' + encodeURIComponent(HOOK));

const B = await import('../src/funtico/FunticoBridge.ts');
const L = await import('../src/funtico/campaign/levels.ts');
const LIVE = await import('../src/funtico/campaign/live.ts');
const root = new URL('..', import.meta.url).pathname;
const file = JSON.parse(fs.readFileSync(`${root}docs/funtico/campaign_levels.json`, 'utf8'));
const states = JSON.parse(fs.readFileSync(`${root}src/funtico/campaign/states.json`, 'utf8')).chapters;

const TOKEN = 'tok-123456';
const memStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const val = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error ?? r)); return r.value; };
const metrics = (o = {}) => ({ completed: 1, time_s: 100, hints: 0, hint_max_level: 0, fails: 0, duel_losses: 0, optional: 0, actions: 9, ...o });

class FakeCampaignError extends Error {
  constructor(code, message) { super(message); this.name = 'CampaignError'; this.Code = code; }
}

/** Niveles «del servidor»: los del JSON con ids del portal; los N primeros abiertos, el resto bloqueados (sin datos). */
function serverLevels(open = 1, { best = {}, version = 1, available = true } = {}) {
  return {
    IsAvailable: available,
    TotalLevels: 5, CompletedLevels: open - 1, TotalStarsEarned: Object.values(best).reduce((a, b) => a + b, 0), MaxStars: 15,
    Levels: file.Levels.map((l, i) => ({
      Id: `srv-${i + 1}`, Order: i + 1, Name: l.Name, Description: l.Description,
      Status: i < open - 1 ? 2 : i < open ? 1 : 0, BestStars: best[i + 1] ?? 0, BestMetrics: null,
      LevelConfigJson: i < open ? JSON.stringify(l.LevelData) : null, StarRules: i < open ? l.StarRules : null,
      MinDurationSeconds: l.MinDurationSeconds, ConfigVersion: version, Rewards: [], CompletedAt: null,
    })),
  };
}

function liveBridge(overrides = {}) {
  const calls = [];
  const rec = (name, fn) => (...a) => { calls.push([name, ...a]); return typeof fn === 'function' ? fn(...a) : fn; };
  const instance = {
    Initialize: async () => {},
    GetUserData: async () => ({ UserId: 77, PlatformId: 1, Name: 'p' }),
    GetCampaignLevels: rec('GetCampaignLevels', async () => serverLevels(1)),
    GetCampaignLevelConfig: rec('GetCampaignLevelConfig', (level) => {
      if (level.LevelConfigJson === null) throw new Error('locked');
      return JSON.parse(level.LevelConfigJson);
    }),
    StartCampaignLevel: rec('StartCampaignLevel', async (id) => ({ AttemptId: `att-${id}`, LevelId: id, ConfigVersion: 1, StartedAt: 'x' })),
    CompleteCampaignLevel: rec('CompleteCampaignLevel', async () => ({ IsWin: true, Stars: 2, BestStars: 2, IsNewBest: true, LevelCompletedFirstTime: true, UnlockedLevelId: 'srv-2', Rewards: [], RewardsGranted: false, TotalLevels: 5, CompletedLevels: 1, TotalStarsEarned: 2, MaxStars: 15 })),
    AbandonCampaignAttempt: rec('AbandonCampaignAttempt', undefined),
    ...overrides,
  };
  const loader = async () => ({
    FunticoSDK: { Instance: instance },
    FunticoEnvironment: { STAGING: 'staging', PRODUCTION: 'production' },
    HallOfFamePeriodMode: {}, HallOfFameGameModeFilter: {}, GameTypeEnum: {},
  });
  const bridge = B.createBridge({ search: `?token=${TOKEN}`, origin: '', storage: memStore(), sdkLoader: loader });
  return { bridge, calls, instance };
}

test('serverMap: GetCampaignLevels → expedientes (open/locked), estrellas del servidor, reglas para las pistas', () => {
  const sm = L.serverMap(serverLevels(3, { best: { 1: 3, 2: 1 } }));
  assert.equal(sm.available, true);
  assert.deepEqual(sm.cases.map((c) => c.state), ['open', 'open', 'open', 'locked', 'locked']);
  assert.deepEqual(sm.cases.map((c) => c.bestStars), [3, 1, 0, 0, 0]);
  assert.deepEqual(sm.cases.map((c) => c.completed), [true, true, false, false, false]);
  assert.deepEqual(sm.cases.map((c) => c.levelId), ['srv-1', 'srv-2', 'srv-3', 'srv-4', 'srv-5']);
  assert.equal(sm.totalStars, 4);
  assert.equal(sm.maxStars, 15);
  assert.deepEqual(L.ruleLines(sm.cases[0].rules), ['FINISH THE CASE', 'HINTS: DIRECTION ONLY', 'NO HINTS AND UNDER 10:00']);
  assert.equal(sm.cases[4].rules, null, 'bloqueado: sin reglas');
  // Campaign vacía (staging hoy) o apagada
  assert.equal(L.serverMap({ IsAvailable: false, Levels: [] }).available, false);
  assert.equal(L.serverMap(null).available, false);
  // menos niveles en el servidor: el resto «soon»
  const two = serverLevels(1); two.Levels = two.Levels.slice(0, 2);
  assert.deepEqual(L.serverMap(two).cases.map((c) => c.state), ['open', 'locked', 'soon', 'soon', 'soon']);
});

test('campaignErrorKind: la tabla de errores de §9', () => {
  const k = (campaignCode) => L.campaignErrorKind({ code: 'campaign', campaignCode });
  assert.equal(k('LevelLocked'), 'refresh');
  assert.equal(k('LevelNotFound'), 'refresh');
  assert.equal(k('CampaignNotAvailable'), 'unavailable');
  assert.equal(k('CompletionTooFast'), 'too_fast');
  assert.equal(k('AttemptNotFound'), 'restart');
  assert.equal(k('InvalidMetrics'), 'bug');
  assert.equal(k('InvalidSignature'), 'bug');
  assert.equal(k('NoActiveAttempt'), 'bug');
  assert.equal(k('Unknown'), 'retry');
  assert.equal(L.campaignErrorKind({ code: 'network' }), 'retry');
});

test('live: prepareLevel = GetCampaignLevels(false) → Config → state_id → Start del nivel del servidor', async () => {
  const { bridge, calls } = liveBridge();
  val(await bridge.init());
  const p = await LIVE.prepareLevel(bridge, 1, states);
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(p.level.Id, 'srv-1');
  assert.equal(p.data.chapter, 1);
  assert.equal(p.attempt.AttemptId, 'att-srv-1');
  assert.deepEqual(calls.map((c) => c[0]), ['GetCampaignLevels', 'GetCampaignLevelConfig', 'StartCampaignLevel']);
  assert.equal(calls[0][1], false, 'sin caché');
  assert.equal(calls[2][1], 'srv-1');
});

test('live: prepareLevel no arranca si el nivel no corresponde (state_id, capítulo, datos) ni si está bloqueado', async () => {
  const bad = serverLevels(2);
  bad.Levels[1].LevelConfigJson = JSON.stringify({ ...file.Levels[1].LevelData, state_id: 'ch2-ffffffffffffffff' });
  const { bridge, calls } = liveBridge({ GetCampaignLevels: async () => bad });
  val(await bridge.init());
  const p = await LIVE.prepareLevel(bridge, 2, states);
  assert.equal(p.ok, false);
  assert.equal(p.kind, 'mismatch');
  assert.equal(p.messageKey, 'camp.errMismatch');
  assert.match(p.detail, /state_id/);
  assert.ok(!calls.some((c) => c[0] === 'StartCampaignLevel'), 'sin Start');

  const locked = await LIVE.prepareLevel(bridge, 3, states);
  assert.equal(locked.ok, false);
  assert.equal(locked.kind, 'refresh');

  const off = liveBridge({ GetCampaignLevels: async () => ({ IsAvailable: false, Levels: [], TotalLevels: 0, CompletedLevels: 0, TotalStarsEarned: 0, MaxStars: 0 }) });
  val(await off.bridge.init());
  const na = await LIVE.prepareLevel(off.bridge, 1, states);
  assert.equal(na.kind, 'unavailable');
  assert.equal(na.messageKey, 'camp.notAvailable');
});

test('live: ConfigVersion distinto en el Start → se piden los niveles y se construye otra vez', async () => {
  let n = 0;
  const { bridge, calls } = liveBridge({
    GetCampaignLevels: async () => serverLevels(1, { version: ++n === 1 ? 1 : 2 }),
    StartCampaignLevel: async (id) => ({ AttemptId: `a${n}`, LevelId: id, ConfigVersion: 2, StartedAt: 'x' }),
  });
  val(await bridge.init());
  const p = await LIVE.prepareLevel(bridge, 1, states);
  assert.equal(p.ok, true);
  assert.equal(p.attempt.AttemptId, 'a2');
  assert.equal(p.level.ConfigVersion, 2);
  assert.equal(calls.filter((c) => c[0] === 'GetCampaignLevelConfig').length, 2);
});

test('live: errores del Start (LevelLocked, CampaignNotAvailable, red) → lo que hace el juego', async () => {
  for (const [thrown, kind] of [
    [new FakeCampaignError('LevelLocked', 'l'), 'refresh'],
    [new FakeCampaignError('LevelNotFound', 'n'), 'refresh'],
    [new FakeCampaignError('CampaignNotAvailable', 'c'), 'unavailable'],
    [new TypeError('Failed to fetch'), 'retry'],
  ]) {
    const { bridge } = liveBridge({ StartCampaignLevel: async () => { throw thrown; } });
    val(await bridge.init());
    const p = await LIVE.prepareLevel(bridge, 1, states);
    assert.equal(p.ok, false);
    assert.equal(p.kind, kind, thrown.message);
  }
});

test('live: liveMetrics sin redondear y con booleanos; Complete una vez con el intento; resultado del servidor', async () => {
  const lm = LIVE.liveMetrics(metrics({ time_s: 61 }), 61.734);
  assert.deepEqual(lm, { completed: true, time_s: 61.734, hints: 0, hint_max_level: 0, fails: 0, duel_losses: 0, optional: 0, actions: 9 });
  assert.equal(LIVE.liveMetrics(metrics({ completed: 0 })).completed, false);
  const { bridge, calls } = liveBridge();
  val(await bridge.init());
  const p = await LIVE.prepareLevel(bridge, 1, states);
  const r = await LIVE.completeLevel(bridge, lm, p.attempt);
  assert.equal(r.ok, true);
  assert.equal(r.result.Stars, 2);
  assert.equal(r.result.UnlockedLevelId, 'srv-2');
  const sent = calls.filter((c) => c[0] === 'CompleteCampaignLevel');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0][1], lm);
  assert.equal(sent[0][2].AttemptId, 'att-srv-1');
  bridge.abandonCampaignAttempt();
  assert.equal(calls.at(-1)[0], 'AbandonCampaignAttempt');
});

test('live: cada error del Complete; Unknown y red se pueden reenviar (el MISMO envío)', async () => {
  for (const [thrown, kind, final] of [
    [new FakeCampaignError('CompletionTooFast', 'f'), 'too_fast', true],
    [new FakeCampaignError('AttemptNotFound', 'a'), 'restart', true],
    [new FakeCampaignError('LevelLocked', 'l'), 'refresh', true],
    [new FakeCampaignError('LevelNotFound', 'n'), 'refresh', true],
    [new FakeCampaignError('CampaignNotAvailable', 'c'), 'unavailable', true],
    [new FakeCampaignError('InvalidMetrics', 'm'), 'bug', true],
    [new FakeCampaignError('Unknown', 'u'), 'retry', false],
    [new TypeError('Failed to fetch'), 'retry', false],
  ]) {
    let first = true;
    const sent = [];
    const { bridge } = liveBridge({
      CompleteCampaignLevel: async (m, at) => {
        sent.push([m, at]);
        if (first) { first = false; throw thrown; }
        return { IsWin: true, Stars: 1 };
      },
    });
    val(await bridge.init());
    const at = { AttemptId: 'x', LevelId: 'srv-1', ConfigVersion: 1, StartedAt: 'x' };
    const m = LIVE.liveMetrics(metrics(), 99.5);
    const r = await LIVE.completeLevel(bridge, m, at);
    assert.equal(r.ok, false);
    assert.equal(r.kind, kind, thrown.message);
    assert.equal(LIVE.completeIsFinal(r), final);
    assert.ok(r.messageKey.startsWith('camp.'));
    if (!final) {
      const again = await LIVE.completeLevel(bridge, m, at);
      assert.equal(again.ok, true);
      assert.deepEqual(sent[1], sent[0], 'mismo envío');
    }
  }
});

test('mock: los niveles simulados son los del JSON (mismas reglas, datos y nombres) y dan las mismas estrellas', async () => {
  const bridge = B.createBridge({ search: '', storage: memStore() });
  val(await bridge.init());
  const lv = val(await bridge.getCampaignLevels(false));
  assert.deepEqual(lv.Levels.map((l) => l.Name), file.Levels.map((l) => l.Name));
  assert.deepEqual(lv.Levels[0].StarRules, file.Levels[0].StarRules);
  assert.deepEqual(val(bridge.getCampaignLevelConfig(lv.Levels[0])), file.Levels[0].LevelData);
  assert.equal(bridge.getCampaignLevelConfig(lv.Levels[1]).ok, false, 'bloqueado: sin datos');
  const p = await LIVE.prepareLevel(bridge, 1, states);
  assert.equal(p.ok, true, JSON.stringify(p));
  const r = await LIVE.completeLevel(bridge, LIVE.liveMetrics(metrics({ time_s: 600 }), 600.4), p.attempt);
  assert.equal(r.ok, true);
  assert.equal(r.result.Stars, 2, 'pasado el par por 0,4 s: sin redondear, 2 (como el servidor)');
  const p2 = await LIVE.prepareLevel(bridge, 2, states);
  assert.equal(p2.ok, true, 'el 2 se abre tras ganar el 1');
  bridge.abandonCampaignAttempt();
  assert.equal(bridge.getActiveCampaignAttempt(), null);
});
