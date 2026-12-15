/**
 * S3 (plan STEAM): logros internos → ids de logro de Steamworks (informe § 3.2). Módulo puro, sin Phaser ni Electron.
 *
 * Los ids de Steam son API names de Steamworks: MAYÚSCULAS, estables. Una vez publicados NO SE CAMBIAN NUNCA
 * (quien ya lo tenga lo perdería). Añadir es válido. `tests/steam-achievements.test.mjs` congela la lista.
 * Los de holder se renombran a COLLECTOR_* (§ 1.4): en Steam se consiguen por la vía sin cartera.
 */
// Sin imports en tiempo de ejecución: se prueba con `node --test` tal cual (sin alias `@/`).

export const STEAM_ACHIEVEMENTS: Readonly<Record<string, string>> = Object.freeze({
  // capítulo
  ch1_complete: 'CH1_COMPLETE',
  ch2_complete: 'CH2_COMPLETE',
  ch3_complete: 'CH3_COMPLETE',
  ch4_complete: 'CH4_COMPLETE',
  patient_zero: 'PATIENT_ZERO',
  game_complete: 'GAME_COMPLETE',
  // antes «holder» (secretos jugables en Steam)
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
  // explorador y secretos
  signal_boost: 'SIGNAL_BOOST',
  diamond_hands: 'DIAMOND_HANDS',
  meme_achievement: 'MEME_ACHIEVEMENT',
});

const STEAM_IDS: ReadonlySet<string> = new Set(Object.values(STEAM_ACHIEVEMENTS));

/** Id interno (`ch1_complete`) → id de Steam (`CH1_COMPLETE`); desconocido → null. */
export function steamAchievementFor(internalId: unknown): string | null {
  if (typeof internalId !== 'string' || !Object.prototype.hasOwnProperty.call(STEAM_ACHIEVEMENTS, internalId)) return null;
  return STEAM_ACHIEVEMENTS[internalId];
}

export function isSteamAchievementId(id: unknown): boolean {
  return typeof id === 'string' && STEAM_IDS.has(id);
}
