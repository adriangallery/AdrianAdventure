/**
 * F0.1 (plan FUNTICO_ADVENTURE): entrada del build Funtico (funtico/index.html, `vite build --mode funtico`).
 * F1.2: menú Funtico (F1.5: lobby, lobby/LobbyScene.ts), Triage (TriageScene) y resultado (TriageResultScene), todos con
 * `Scale.RESIZE` y recolocación en caliente al girar o redimensionar. F3.2a: mapa de Campaign (CampaignMapScene); cada
 * expediente se juega en su página (campaign.html?chapter=N, src/funtico/campaignMain.ts). No importa nada de web3: IS_FUNTICO apaga
 * WEB3_ENABLED como en Steam.
 */
import Phaser from 'phaser';
import { IS_FUNTICO, WEB3_ENABLED } from '@/config/platform';
import { createBridge, duelFromQuery, type FunticoBridge } from './FunticoBridge';
import { parseTriage, resumeSceneData } from './triage/resume';
import { generateRun } from './triage/triage.js';
import type { TriageCatalog } from './triage/triage';
import catalog from './triage/catalog.json';
import { LobbyScene } from './lobby/LobbyScene';
import { HallOfFameScene } from './lobby/HallOfFameScene';
import { MyResultsScene } from './lobby/MyResultsScene';
import { HowToPlayScene } from './lobby/HowToPlayScene';
import { SettingsScene } from './lobby/SettingsScene';
import { RoomsScene } from './rooms/RoomsScene';
import { RoomScene } from './rooms/RoomScene';
import { pendingRoom, roomsEnabled } from './rooms/flow';
import { LanguageScene } from './lobby/LanguageScene';
import { getSettings, onSettingsChange } from './settings';
import { bindAudioSettings } from './audioSettings';
import { TriageAudio } from './triage/TriageAudio';
import { SFX_GAIN } from '@/systems/AudioMix';
import { TriageScene, funticoHook } from './TriageScene';
import { TriageResultScene } from './TriageResultScene';
import { TriageStartScene } from './TriageStartScene';
import { CampaignMapScene } from './campaign/CampaignMapScene';
import { FONT, REG } from './ui';
import { ensureLangFont } from './i18n';
import { installCleanContent } from './cleanContent';
import { installAudioUnlock } from './audioUnlock';
import { installLobbyMusic } from './lobby/LobbyMusic';
import { installHover } from './hover';
import { StudioIntroScene } from '@/scenes/StudioIntroScene';
import { introAllowed } from '@/scenes/introGate';
import { LOBBY } from './lobby/Screen';
import { TRIAGE_MUTED_KEY } from './audioUnlock';

/** F1.5: pantallas del lobby (Hall of Fame, Mis resultados, How to play, Ajustes). */
const LOBBY_SCREENS = [HallOfFameScene, MyResultsScene, HowToPlayScene, SettingsScene, LanguageScene, RoomsScene, RoomScene];

/** Intro del estudio antes del lobby (no al volver de un expediente ni al abrir un duelo). */
function studioIntro(): Phaser.Scene[] {
  const q = new URLSearchParams(location.search);
  if (q.has('view') || q.has('duel') || !introAllowed()) return [];
  return [new StudioIntroScene({
    next: LOBBY,
    // Aquí el sonido viene encendido salvo que se apague en Ajustes: no se pregunta
    choice: () => { try { return localStorage.getItem(TRIAGE_MUTED_KEY) === '1' ? 'off' : 'on'; } catch { return 'on'; } },
    choose: (game) => TriageAudio.for(game).mm.unlockFromGesture(),
    volume: () => 1, // el de Ajustes ya va en el volumen general (bindAudioSettings)
  })];
}

function start(): void {
  installCleanContent(); // F12.8b: $ZERO y NFT solo en los créditos
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game-container',
    backgroundColor: '#06060c',
    scale: {
      mode: Phaser.Scale.RESIZE,
      autoCenter: Phaser.Scale.NO_CENTER,
      width: '100%',
      height: '100%',
    },
    render: { pixelArt: true, antialias: false, roundPixels: true },
    // F3.2a: `?view=campaign` (vuelta desde un expediente) abre directamente el mapa de campaña
    scene: new URLSearchParams(location.search).get('view') === 'campaign'
      ? [CampaignMapScene, LobbyScene, TriageStartScene, TriageScene, TriageResultScene, ...LOBBY_SCREENS]
      : [...studioIntro(), LobbyScene, TriageStartScene, TriageScene, TriageResultScene, CampaignMapScene, ...LOBBY_SCREENS],
  });
  // F1.5: último volumen maestro escrito en Phaser (evento GLOBAL_VOLUME). El getter `sound.volume` lee
  // `masterVolumeNode.gain.value`, que Chrome solo refresca mientras el nodo se procesa (algo sonando): con todo en
  // silencio devuelve el valor anterior aunque el nuevo ya esté programado. Para el e2e (window.__funtico.masterVolume).
  let masterApplied: number | null = null;
  game.sound.on('volume', (_m: unknown, v: number) => { masterApplied = v; });
  // F1.5 + F1.4: los volúmenes de Ajustes mandan sobre el audio de Triage (música iMUSE y efectos); sin él, solo efectos
  bindAudioSettings({
    get: getSettings,
    subscribe: onSettingsChange,
    sink: () => TriageAudio.peek(game),
    fallback: (st) => { game.sound.volume = SFX_GAIN * st.sfx; },
  });
  game.registry.set('platform', { funtico: IS_FUNTICO, web3: WEB3_ENABLED });
  const bridge = createBridge();
  game.registry.set(REG.bridge, bridge);
  // F3.3: si hay una carrera de Triage a medias en la sesión guardada (recarga), se reanuda tal cual
  void bridge.init().then(() => resumeTriage(game, bridge));
  // Para el smoke y las pruebas de F1: sabe que es el build Funtico y que web3 está apagado. F1.2 añade `menu`,
  // `triage` y `result` (los registra cada escena mientras está activa).
  // P1: el primer gesto reanuda el contexto de audio (iOS) por si la escena no lo hace
  const audio = installAudioUnlock(game, undefined, false); // el silencio de Triage lo lleva TriageAudio (F1.4)
  Object.assign(funticoHook(), { game, web3: WEB3_ENABLED, bridgeMode: bridge.mode, audio, masterVolume: () => masterApplied });
  // F8.3: música iMUSE en el menú (por pantalla) y hover de escritorio en todo lo pulsable, centralizados
  installLobbyMusic(game);
  installHover(game);
}

/**
 * Cambia la pantalla de arranque (lobby o intro del estudio) por otra, con la seguridad de que no queda viva debajo.
 *
 * Lo que cuenta es `game.scene.isBooted`, no `game.isBooted`: este último ya es true antes de que el gestor de escenas
 * arranque (espera a las texturas), y en ese hueco no hay nada que parar y un `start` solo se apunta, AL LADO del
 * arranque automático de la primera escena: se abrirían las dos. En 'ready' el gestor va primero (se apuntó antes) y
 * esto detrás, en la misma pasada: el lobby no llega a pintarse.
 *
 * `onlyFrom` (F12.6b): solo si lo que está abierto son esas escenas. Mientras se preguntaba al servidor el jugador pudo
 * entrar en otra pantalla, y ahí no se le corta.
 */
function replaceBootScene(game: Phaser.Game, open: () => void, onlyFrom?: readonly string[]): void {
  const go = () => {
    // Un `this.scene.start()` ya pedido (intro → lobby, How to play automático) espera en cola: se resuelve antes de parar
    game.scene.processQueue();
    // Por estado y no con `getScenes(true)`: una escena a medio `preload` también acabaría de crearse
    const live = game.scene.getScenes(false).filter(({ sys }) => sys.settings.status > Phaser.Scenes.INIT && sys.settings.status < Phaser.Scenes.SHUTDOWN);
    if (onlyFrom && live.some((s) => !onlyFrom.includes(s.scene.key))) return;
    for (const s of live) game.scene.stop(s.scene.key);
    open();
  };
  if (game.scene.isBooted) go();
  else game.events.once('ready', go);
}

/** F3.3: carrera de Triage en curso (sesión guardada del puente) → TriageScene con su estado; si no, nada. */
async function resumeTriage(game: Phaser.Game, bridge: FunticoBridge): Promise<void> {
  const r = await bridge.getSession();
  const saved = r.ok && r.value ? parseTriage(r.value.json) : null;
  if (!saved) {
    // F9.4: `?duel=<id>` en live abre la carrera de ese duelo (sin carrera a medias que reanudar)
    const duel = bridge.mode === 'live' ? duelFromQuery(location.search) : null;
    // F12.6b: entró (o estaba entrando) en una sala y no la ha terminado: se abre esa sala, con lo que pasa con su plaza
    const room = duel ? null : await pendingRoom(bridge);
    if (!duel && !(room && await roomsEnabled(bridge))) return; // sin sesión, o no es una carrera nuestra: el lobby sigue
    replaceBootScene(game, () => {
      if (duel) game.scene.start('TriageStartScene', { duel });
      else game.scene.start('RoomScene', { roomId: room });
    }, duel ? undefined : [LOBBY, 'StudioIntroScene']);
    return;
  }
  const run = generateRun(saved.seed, catalog as unknown as TriageCatalog);
  replaceBootScene(game, () => game.scene.start('TriageScene', resumeSceneData(saved, run)));
}

// La fuente se carga antes de pintar el texto (si no llega en 3 s, arranca con la de reserva)
// F5.1a: y la del idioma (DotGothic16 solo si es japonés)
const fontReady = Promise.all([document.fonts?.load(`16px ${FONT}`) ?? Promise.resolve(), ensureLangFont()]);
Promise.race([fontReady, new Promise((r) => setTimeout(r, 3000))]).catch(() => undefined).then(start);
