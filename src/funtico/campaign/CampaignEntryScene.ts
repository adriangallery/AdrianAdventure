/**
 * F3.2a (plan FUNTICO_ADVENTURE): en la página del capítulo ocupa el sitio de MenuScene (misma clave), así que BootScene
 * entra directo en el expediente sin el menú del juego normal (New Game / Continue / web3). Pone el estado inicial
 * canónico del capítulo (states.ts) con los cosméticos activos y arranca PreloadScene. Si el juego vuelve a «la
 * portada» se vuelve al mapa de campaña, salvo que la página lo atienda (F3.5: tras el final del juego, el resultado
 * del expediente 5).
 */
import Phaser from 'phaser';
import { chapterStart } from './states';
import { mapUrl, go } from './context';

export const CAMPAIGN_CTX = 'funtico.campaign';

export interface CampaignCtx {
  chapter: number;
  userId: number | string | null;
  costume: boolean;
  phoneTheme: boolean;
  /** F3.3: partida del intento en curso (slot 0 de `…_ch<N>_save`); null = estado canónico. */
  resumeState?: Record<string, unknown> | null;
  /**
   * F3.5: el juego vuelve a «la portada» (tras los créditos y «THE END» del epílogo). true = ya lo atiende la página
   * (el resultado del expediente 5); false/ausente = de vuelta al mapa, como antes.
   */
  onReturnToTitle?: () => boolean;
  /** F3.4: el jugador vuelve al mapa sin terminar (live: `AbandonCampaignAttempt`). */
  onLeave?: () => void;
}

export class CampaignEntryScene extends Phaser.Scene {
  constructor() {
    super('MenuScene');
  }

  create(): void {
    if (this.registry.get('funtico.campaignStarted')) {
      const ctx = this.registry.get(CAMPAIGN_CTX) as CampaignCtx | undefined;
      if (ctx?.onReturnToTitle?.() === true) return;
      ctx?.onLeave?.();
      go(mapUrl());
      return;
    }
    this.registry.set('funtico.campaignStarted', true);
    const ctx = this.registry.get(CAMPAIGN_CTX) as CampaignCtx;
    if (ctx.resumeState) {
      // F3.3: reanudar = como «Continue» del juego con el slot 0 (MenuScene.startGame): mismos rellenos
      const state = structuredClone(ctx.resumeState) as Record<string, unknown> & { currentScene: string };
      if (!state.firedTriggers) state.firedTriggers = [];
      if (!state.dialogueProgress) state.dialogueProgress = {};
      if (!state.achievements) state.achievements = [];
      if (!Array.isArray(state.visited)) state.visited = [state.currentScene];
      this.registry.set('gameState', state);
      this.registry.set('currentSceneId', state.currentScene);
      this.scene.start('PreloadScene');
      return;
    }
    const { state, spawn } = chapterStart(ctx.chapter);
    if (ctx.costume) state.flags.ape_costume_worn = true;
    this.registry.set('gameState', state);
    this.registry.set('currentSceneId', state.currentScene);
    if (spawn) this.registry.set('spawnOverride', spawn);
    this.scene.start('PreloadScene');
  }
}
