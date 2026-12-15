/**
 * S3 (plan STEAM): avisos del juego al proceso main de Electron (steamworks.js) por el preload (`window.zaDesktop`).
 * Solo en el build de Steam (`IS_STEAM_BUILD`); en web, Funtico o Android no hace nada. Sin Steam, el main los ignora.
 * Nunca lanza: un fallo aquí no puede romper la partida.
 */
import { IS_STEAM_BUILD } from '@/config/platform';
import { steamAchievementFor } from '@/platform/steamAchievements';

interface ZaDesktop {
  achievement?: (id: string) => void;
  presence?: (scene: string) => void;
}

function desktop(): ZaDesktop | undefined {
  if (!IS_STEAM_BUILD || typeof window === 'undefined') return undefined;
  return (window as unknown as { zaDesktop?: ZaDesktop }).zaDesktop;
}

const sent = new Set<string>();

/** Logro interno conseguido (`ch1_complete`) → `zaDesktop.achievement('CH1_COMPLETE')`. Una vez por sesión. */
export function steamAchievement(internalId: string): void {
  const d = desktop();
  const steamId = steamAchievementFor(internalId);
  if (!d?.achievement || !steamId || sent.has(steamId)) return;
  sent.add(steamId);
  try { d.achievement(steamId); } catch { /* sin puente: nada */ }
}

/** Partidas con logros de antes (o de otra sesión): los vuelve a mandar; Steam ignora los ya concedidos. */
export function steamSyncAchievements(ids: readonly string[] | undefined): void {
  if (!ids) return;
  for (const id of ids) steamAchievement(id);
}

/** Rich Presence: escena actual. */
export function steamPresence(sceneId: string): void {
  const d = desktop();
  if (!d?.presence || typeof sceneId !== 'string') return;
  try { d.presence(sceneId); } catch { /* sin puente: nada */ }
}
