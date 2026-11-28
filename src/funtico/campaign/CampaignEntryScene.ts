/**
 * F3.2a (plan FUNTICO_ADVENTURE): en la página del capítulo ocupa el sitio de MenuScene (misma clave), así que BootScene
 * entra directo en el expediente sin el menú del juego normal (New Game / Continue / web3). Pone el estado inicial
 * canónico del capítulo (states.ts) con los cosméticos activos y arranca PreloadScene. Si el juego vuelve a «la
 * portada» (p. ej. tras el final), se vuelve al mapa de campaña.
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
}

export class CampaignEntryScene extends Phaser.Scene {
  constructor() {
    super('MenuScene');
  }

  create(): void {
    if (this.registry.get('funtico.campaignStarted')) {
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
