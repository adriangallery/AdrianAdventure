/**
 * F8.3b/F10.4 (plan FUNTICO_ADVENTURE): el hover de escritorio vive ahora en `src/ui/hover.ts` (común a los dos builds).
 * Aquí, la instalación de Funtico tal cual era: su clave de silencio (`adrian_adventure_funtico_muted` = '1'), todo lo
 * que lleva mano o `hoverable()`, y el gancho de QA en `window.__funtico.hover`.
 */
import type Phaser from 'phaser';
import { installHover as installCommonHover, deviceCanHover, type MuteRule } from '../ui/hover';

/** Silencio de Funtico (TriageScene/Ajustes): '1' = silencio; sin nada, sonido. */
export const FUNTICO_MUTE: MuteRule = { key: 'adrian_adventure_funtico_muted', muted: (v) => v === '1' };

export {
  HOVER_SFX, HOVER_SFX_URL, HOVER_SFX_VOLUME, HOVER_YELLOW, HOVER_LILAC,
  deviceCanHover, hoverApplies, hoverColor, isHoverTarget, hoverable, onSceneCreate,
} from '../ui/hover';

export function installHover(game: Phaser.Game, canHover = deviceCanHover()): void {
  installCommonHover(game, {
    mute: FUNTICO_MUTE,
    canHover,
    onlyMarked: false,
    publish: (api) => {
      const hook = ((window as unknown as { __funtico?: Record<string, unknown> }).__funtico ??= {});
      hook.hover = api;
    },
  });
}
