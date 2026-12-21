import { STEAM_BUILD } from '@/config/steamBuild';
import Phaser from 'phaser';
import { GAME_CONFIG, DEFAULT_SCENE_ID } from '@/config/game.config';
import { IS_NATIVE, IS_WEB } from '@/config/platform';
import { setLayoutProfile, STACKED_PORTRAIT_LAYOUT } from '@/platform/LayoutProfile';
import { gameUrlParams } from '@/config/debugParams';
import { iconSvg, setIconLabel } from '@/ui/icons';
import { configureI18n, getLang, langFromQuery } from '@/i18n/core';
import { configureGuide } from '@/ui/guide/config';
import { GAME_MUTE } from '@/ui/hover';

/**
 * F10.2/F10.3: idiomas de la aventura (src/i18n/). Idioma = `?lang=en|es|ja` > el elegido en Ajustes
 * (`adrian_adventure_lang`) > el del navegador. Solo si no es inglés se carga el traductor (y la fuente japonesa) antes
 * de crear el juego; en inglés el arranque es el de siempre. Las voces siguen en inglés: solo cambia el texto pintado.
 */
configureI18n({ query: langFromQuery(window.location.search) });
// F10.5b: la guía común (Dex del tutorial del HUD) usa el silencio guardado del juego normal, como el botón de sonido
configureGuide({ storedSilence: () => { try { return GAME_MUTE.muted(localStorage.getItem(GAME_MUTE.key)); } catch { return true; } } });
const bootLang = getLang();
if (bootLang !== 'en') {
  import('@/i18n/boot')
    .then(({ startLang }) => startLang())
    .catch((err) => console.warn('[i18n] idioma no cargado', err))
    .finally(boot);
} else {
  boot();
}

function boot(): void {
  // F10.6: en web, el perfil de Funtico (F3.2b): en móvil vertical se juega apilado (escena arriba, verbos grandes y
  // bocadillo ancho abajo) con giro en caliente, en vez de pedir girar el móvil. Steam (Electron) y Android
  // (Capacitor) siguen con el clásico. Antes de crear el juego: las escenas lo leen al montarse.
  if (IS_WEB) setLayoutProfile(STACKED_PORTRAIT_LAYOUT);
  const game = new Phaser.Game(GAME_CONFIG);

  // Hide loading screen once Phaser is ready
  game.events.once('ready', () => {
    const loading = document.getElementById('loading');
    if (loading) {
      loading.classList.add('hidden');
      setTimeout(() => loading.remove(), 500);
    }
    game.scale.refresh();

    // Native app: dismiss splash screen and hide status bar
    if (IS_NATIVE) {
      import('@capacitor/splash-screen').then(({ SplashScreen }) => SplashScreen.hide());
      import('@capacitor/status-bar').then(({ StatusBar, Style }) => {
        StatusBar.setStyle({ style: Style.Dark });
        StatusBar.hide();
      });
    }

    // A1.8: ?scene, ?skip y ?dev solo en dev o con ?qa=1 (src/config/debugParams.ts)
    const params = gameUrlParams(window.location.search, import.meta.env.DEV);

    // ?scene=sceneId — jump directly to any scene (dev/testing)
    const sceneParam = params.get('scene');
    if (sceneParam) {
      game.registry.set('currentSceneId', sceneParam);
      game.scene.stop('MenuScene');
      game.scene.stop('StudioIntroScene');
      game.scene.start('PreloadScene');
    }
    // ?skip — bypass menu, load default scene
    else if (params.has('skip')) {
      game.registry.set('currentSceneId', DEFAULT_SCENE_ID);
      game.scene.stop('MenuScene');
      game.scene.stop('StudioIntroScene');
      game.scene.start('PreloadScene');
    }

    // ?dev — show floating scene selector button
    if (params.has('dev')) {
      createSceneSelector(game);
    }
  });

  // Native app: Android back button handling
  if (IS_NATIVE) {
    import('@capacitor/app').then(({ App }) => {
      App.addListener('backButton', () => {
        const scenes = game.scene.getScenes(true);
        const onMenu = scenes.some(s => s.scene.key === 'MenuScene');
        if (onMenu) App.exitApp();
      });
    });
  }

  // Expose for debugging
  (window as unknown as { __game?: Phaser.Game }).__game = game;

  // S9 (Steam): mando como cursor virtual (Steam Deck). Solo en el build de Steam: en los demás no queda ni el chunk.
  if (STEAM_BUILD) import('@/steam/gamepad').then(({ installGamepad }) => installGamepad(game));

  // A0.1 (plan SCUMM): API de QA para el recorrido automático (window.__qa). Solo con ?qa=1 y en un chunk aparte.
  // S1b (plan STEAM): en el build de Steam la API de QA solo entra si se compila con VITE_STEAM_QA=1 (build de test del
  // walkthrough); el build que se publica no la lleva (el minificador quita la rama y el chunk).
  if ((!STEAM_BUILD || import.meta.env.VITE_STEAM_QA === '1') && new URLSearchParams(window.location.search).get('qa') === '1') {
    import('@/qa/QaApi').then(({ installQa }) => installQa(game));
  }
}

/** Floating scene selector for dev/testing */
function createSceneSelector(g: Phaser.Game): void {
  const scenes = [
    'outside', 'mountain', 'clinic_exterior', 'clinic_interior',
    'lobby', 'upstairs', 'rooftop', 'basement', 'server_room',
    'treatment_room', 'epilogue_outside', 'recovery_pool', 'memelab',
  ];

  const btn = document.createElement('button');
  btn.innerHTML = iconSvg('clapper', 18);
  btn.title = 'Scene Selector';
  btn.setAttribute('aria-label', 'Scene Selector');
  btn.style.cssText = `
    position: fixed; bottom: 8px; left: 8px; z-index: 9999;
    width: 36px; height: 36px; border-radius: 50%;
    background: #1a1a2e; border: 2px solid #5b3a8c;
    font-size: 18px; cursor: pointer; opacity: 0.7;
  `;
  btn.onmouseenter = () => { btn.style.opacity = '1'; };
  btn.onmouseleave = () => { btn.style.opacity = '0.7'; };
  document.body.appendChild(btn);

  btn.onclick = () => {
    const existing = document.getElementById('scene-selector');
    if (existing) { existing.remove(); return; }

    const overlay = document.createElement('div');
    overlay.id = 'scene-selector';
    overlay.style.cssText = `
      position: fixed; inset: 0; z-index: 10000;
      background: rgba(6,6,12,0.92);
      display: flex; align-items: center; justify-content: center;
      font-family: 'Press Start 2P', monospace;
    `;

    const modal = document.createElement('div');
    modal.style.cssText = `
      background: #1a1a2e; border: 2px solid #5b3a8c;
      border-radius: 8px; padding: 20px; text-align: center;
      max-width: 400px; width: 90%; max-height: 80vh; overflow-y: auto;
    `;

    const title = document.createElement('div');
    setIconLabel(title, 'clapper', 'Scene Select', 12);
    title.style.cssText = 'color: #f8e848; font-size: 12px; margin-bottom: 16px;';
    modal.appendChild(title);

    for (const id of scenes) {
      const sceneBtn = document.createElement('button');
      sceneBtn.textContent = id.replace(/_/g, ' ');
      sceneBtn.style.cssText = `
        display: block; width: 100%; padding: 10px 12px; margin-bottom: 6px;
        background: #2a2a4e; border: 1px solid #5b3a8c; border-radius: 6px;
        color: #e8d5f5; font-family: 'Press Start 2P', monospace; font-size: 9px;
        cursor: pointer; text-transform: capitalize;
      `;
      sceneBtn.onmouseenter = () => { sceneBtn.style.background = '#3a3a6e'; };
      sceneBtn.onmouseleave = () => { sceneBtn.style.background = '#2a2a4e'; };
      sceneBtn.onclick = () => {
        overlay.remove();
        g.registry.set('currentSceneId', id);
        g.scene.stop('UIScene');
        g.scene.stop('GameScene');
        g.scene.stop('MenuScene');
        g.scene.start('PreloadScene');
      };
      modal.appendChild(sceneBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.textContent = 'Close';
    closeBtn.style.cssText = `
      display: block; width: 100%; padding: 8px; margin-top: 12px;
      background: transparent; border: 1px solid #444; border-radius: 6px;
      color: #888; font-family: 'Press Start 2P', monospace; font-size: 8px;
      cursor: pointer;
    `;
    closeBtn.onclick = () => overlay.remove();
    modal.appendChild(closeBtn);

    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  };
}
