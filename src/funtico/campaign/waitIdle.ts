import type Phaser from 'phaser';

/** El resultado sale cuando el juego lleva este tiempo quieto tras cerrar el capítulo (acaba la cinemática). */
const IDLE_BEFORE_RESULT_MS = 1200;
const MAX_WAIT_RESULT_MS = 30_000;

/** Espera a que la escena esté quieta (sin script, cinemática, diálogo, fundido ni cambio de escena) un rato. */
export function waitIdle(game: Phaser.Game): Promise<void> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let calmSince = 0;
    const tick = () => {
      const gs = game.scene.getScene('GameScene') as unknown as {
        qaIsInputBlocked?: () => boolean;
        qaBusy?: () => { script: boolean; walking: boolean; fading: boolean };
        qaCinematic?: () => { animating?: boolean } | null;
      } | null;
      const reg = game.registry;
      const busy = !game.scene.isActive('GameScene') || game.scene.isActive('PreloadScene') || !!reg.get('sceneTransition')
        || !gs || gs.qaIsInputBlocked?.() === true || Object.values(gs.qaBusy?.() ?? {}).some(Boolean)
        || !!gs.qaCinematic?.()?.animating;
      const now = Date.now();
      if (busy) calmSince = 0;
      else if (!calmSince) calmSince = now;
      if ((calmSince && now - calmSince >= IDLE_BEFORE_RESULT_MS) || now - t0 > MAX_WAIT_RESULT_MS) resolve();
      else window.setTimeout(tick, 150);
    };
    tick();
  });
}
