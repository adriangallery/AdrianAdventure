/**
 * F12.10: la página de un archivo secreto (`campaign.html?secret=<id>`). El mismo motor que un expediente, pero sin nada
 * suyo: ni intento en el servidor, ni recolector de métricas, ni estrellas, ni pistas de pago. Este módulo, con el guion
 * dentro, solo se baja al entrar en uno (import() de campaignMain.ts).
 */
import Phaser from 'phaser';
import { GAME_CONFIG } from '@/config/game.config';
import { BootScene } from '@/scenes/BootScene';
import { PreloadScene } from '@/scenes/PreloadScene';
import { GameScene } from '@/scenes/GameScene';
import { UIScene } from '@/scenes/UIScene';
import { ASSET_V, ScenePrefetcher } from '@/systems/ScenePrefetcher';
import { JOURNAL_CHAPTERS } from '@/systems/JournalData';
import { parseChapters, type JournalChapter } from '@/systems/Journal';
import { setItemTexts } from '@/platform/ItemText';
import { setLayoutProfile, STACKED_PORTRAIT_LAYOUT } from '@/platform/LayoutProfile';
import { setPlatformHooks } from '@/platform/PlatformHooks';
import { setSaveStorage } from '@/platform/SaveStorage';
import { createInitialState } from '@/types/game.types';
import type { SceneData } from '@/types/scene.types';
import { installAudioUnlock } from '../audioUnlock';
import { CAMPAIGN_CTX, CampaignEntryScene, type CampaignCtx } from '../campaign/CampaignEntryScene';
import { campaignHook, go, mapUrl } from '../campaign/context';
import { showNotice } from '../campaign/notice';
import { waitIdle } from '../campaign/waitIdle';
import { installCleanContent } from '../cleanContent';
import { t } from '../i18n';
import beep from './beep.json';
import { buildSecretScene, secretTextKey, type SecretFile } from './secretScene';
import type { SecretFiles } from './secrets';
import { withTimeout } from './openSecret';

const FILES: Readonly<Record<string, SecretFile>> = { beep: beep as unknown as SecretFile };

const secretText = (en: string): string | null => {
  const key = secretTextKey(en);
  return key ? t(key) : null;
};
const backToMap = { id: 'notice-map', get label() { return t('camp.backMap'); }, onClick: () => go(mapUrl()) };

async function fetchScene(id: string): Promise<SceneData> {
  const r = await fetch(`assets/scenes/${id}/scene.json${ASSET_V}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as SceneData;
}

/** `fail` = el aviso de que no se abre (campaignMain.ts); lo que lance de aquí también acaba en él. */
export async function startSecret(files: SecretFiles, id: string, fail: (messageKey: string, e: unknown) => void): Promise<void> {
  const file = FILES[id];
  showNotice(t('secret.checking'), []);
  const access = await files.check();
  if (access === 'closed') { go(mapUrl()); return; } // la tarjeta dice qué falta
  if (access !== 'open') { fail('gate.bag', new Error('mochila no leída')); return; }
  const scene = buildSecretScene(await withTimeout(fetchScene(file.scene)), file);
  document.getElementById('funtico-notice')?.remove();

  installCleanContent(secretText);
  setItemTexts(Object.fromEntries(Object.entries(file.itemLooks ?? {}).map(([item, en]) => [item, { look: () => secretText(en) ?? en }])));
  // El diario de esta página es solo el del archivo (las mismas reglas y pistas de Anon)
  (JOURNAL_CHAPTERS as JournalChapter[]).splice(0, JOURNAL_CHAPTERS.length, ...parseChapters([file.journal], (m) => console.warn(`[journal] ${m}`)));
  setSaveStorage(files.saveStore(id));
  setLayoutProfile(STACKED_PORTRAIT_LAYOUT);

  const saved = files.saved(id);
  const ctx: CampaignCtx = {
    chapter: 0, userId: null, costume: false, phoneTheme: false,
    resumeState: saved ?? (createInitialState(file.scene) as unknown as Record<string, unknown>),
  };
  const game = new Phaser.Game({ ...GAME_CONFIG, scene: [BootScene, CampaignEntryScene, PreloadScene, GameScene, UIScene] });
  game.registry.set(CAMPAIGN_CTX, ctx);
  ScenePrefetcher.of(game).rememberScene(file.scene, scene); // PreloadScene usa esta en vez de pedir la del juego
  (window as unknown as { __game?: Phaser.Game }).__game = game;
  installAudioUnlock(game);
  game.events.once('ready', () => game.scale.refresh());
  if (new URLSearchParams(location.search).get('qa') === '1') void import('@/qa/QaApi').then(({ installQa }) => installQa(game));

  const hook = campaignHook();
  Object.assign(hook, { secret: id, resumed: !!saved, state: 'playing' });
  let closed = false;
  setPlatformHooks({
    onPlayTime: () => {
      const flags = (game.registry.get('gameState') as { flags?: Record<string, boolean> } | undefined)?.flags;
      if (closed || !flags?.[file.doneFlag]) return;
      closed = true;
      void waitIdle(game).then(() => {
        for (const k of ['GameScene', 'UIScene']) if (game.scene.isActive(k)) game.scene.pause(k);
        files.finish(id);
        // Al salir de la página el juego guarda otra vez: que no resucite la partida ya cerrada
        const kept = new Map<string, string>();
        setSaveStorage({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); }, removeItem: (k) => { kept.delete(k); } });
        hook.state = 'result';
        showNotice(t('secret.end', { title: (secretText(file.title) ?? file.title).toUpperCase() }), [backToMap]);
      });
    },
  });
}
