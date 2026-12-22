// S3 (plan STEAM): mapeo de logros internos → ids de Steamworks (informe § 3.2). Los ids de Steam son estables:
// una vez publicados en Steamworks no se cambian nunca (los jugadores perderían el logro). Este test congela la lista.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { ACHIEVEMENTS, ACHIEVEMENT_TEXT_TO_ID } = await import('../src/config/achievements.config.ts');
const { STEAM_ACHIEVEMENTS, steamAchievementFor, isSteamAchievementId } =
  await import('../src/platform/steamAchievements.ts');

// Congelado. Añadir es válido; cambiar o quitar uno ya publicado, no.
const FROZEN = {
  ch1_complete: 'CH1_COMPLETE',
  ch2_complete: 'CH2_COMPLETE',
  ch3_complete: 'CH3_COMPLETE',
  ch4_complete: 'CH4_COMPLETE',
  patient_zero: 'PATIENT_ZERO',
  game_complete: 'GAME_COMPLETE',
  holder_vip_floppy: 'COLLECTOR_VIP_FLOPPY',
  vip_access: 'VIP_ACCESS',
  holder_rig: 'COLLECTOR_RIG',
  holder_wall: 'COLLECTOR_WALL',
  archivist: 'ARCHIVIST',
  alpha_leak: 'ALPHA_LEAK',
  genesis_miner: 'GENESIS_MINER',
  sector_zero: 'SECTOR_ZERO',
  medical_records: 'MEDICAL_RECORDS',
  preserved: 'PRESERVED',
  signal_boost: 'SIGNAL_BOOST',
  diamond_hands: 'DIAMOND_HANDS',
  meme_achievement: 'MEME_ACHIEVEMENT',
};

test('todo logro interno tiene id de Steam', () => {
  for (const a of ACHIEVEMENTS) assert.ok(steamAchievementFor(a.id), `falta mapeo para ${a.id}`);
  assert.equal(Object.keys(STEAM_ACHIEVEMENTS).length, ACHIEVEMENTS.length, 'mapeo con ids internos que no existen');
});

test('ids de Steam estables (congelados)', () => {
  for (const [internal, steam] of Object.entries(FROZEN)) assert.equal(steamAchievementFor(internal), steam, internal);
});

test('ids de Steam únicos y en MAYÚSCULAS', () => {
  const ids = Object.values(STEAM_ACHIEVEMENTS);
  assert.equal(new Set(ids).size, ids.length, 'ids de Steam repetidos');
  for (const id of ids) {
    assert.match(id, /^[A-Z][A-Z0-9_]{0,63}$/, id);
    assert.ok(isSteamAchievementId(id));
  }
  // Ningún id de Steam habla de cartera/holder (§ 1.4: se renombran a collector_*)
  for (const id of ids) assert.ok(!/HOLDER|WALLET|NFT/.test(id), id);
});

test('cada texto de escena lleva a su id de Steam', () => {
  for (const [text, internal] of Object.entries(ACHIEVEMENT_TEXT_TO_ID)) {
    assert.equal(steamAchievementFor(internal), FROZEN[internal], text);
  }
});

test('eventos desconocidos se ignoran (null, sin lanzar)', () => {
  for (const bad of ['', 'nope', 'CH1_COMPLETE', 'toString', '__proto__', 'constructor', undefined, null, 42, {}]) {
    assert.equal(steamAchievementFor(bad), null, String(bad));
  }
  assert.equal(isSteamAchievementId('ch1_complete'), false);
  assert.equal(isSteamAchievementId('NOPE'), false);
});

test('los logros que anuncia UIScene (game_complete) también se mandan a Steam en el momento', () => {
  const src = readFileSync(new URL('../src/scenes/UIScene.ts', import.meta.url), 'utf8');
  const i = src.indexOf("this.events.on('showAchievement'");
  assert.ok(i > 0);
  assert.match(src.slice(i, i + 900), /steamAchievement\(achDef\.id\)/);
});
