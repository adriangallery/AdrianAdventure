/**
 * F10.4 (plan FUNTICO_ADVENTURE): música de la portada (MenuScene) en el juego normal, con el iMUSE del juego.
 *
 * - Nada suena ni se descarga antes del primer gesto. Escuchadores en CAPTURA sobre `document` (touchend, pointerup,
 *   click, keydown; pasivos, sin preventDefault, que en iOS anula el gesto), como `audioUnlock` del otro build: en el
 *   gesto, dentro de su pila, `musicManager.unlockFromGesture()` y se pide el tema de portada.
 * - `adrian_adventure_muted` manda: solo suena si el jugador ya eligió sonido ('false'). Con 'true' (silencio) o sin
 *   nada guardado (primera visita) no se toca el audio ni se descarga nada: en la primera visita el aviso «Enable
 *   Sound» de New Game/Continue sigue siendo lo primero que da música (en iOS, antes de ninguna pista) y guarda la
 *   elección; si el jugador pulsa «No thanks» no se pide ni un mp3 (A1.5, smoke «silencio»).
 * - Tema de portada = el tema de la escena con la que arranca la partida (`currentSceneId`, `outside` por defecto) en
 *   su nivel de CALMA, fijado con `setLevelOverride` (el gancho neutro de MusicManager). Al salir de la portada se quita
 *   el gancho sin parar la música: la escena pide su pista con `transitionToScene` y MusicManager sigue con la misma
 *   (mismo tema y nivel: ni corte ni doble pista) o cambia en compás.
 * QA: `window.__titleMusic.state()`.
 */
import type Phaser from 'phaser';
import type { MusicManager } from '@/systems/MusicManager';
import { MUTED_STORAGE_KEY } from '@/systems/AudioPolicy';
import { titleMusicFor, titleMusicAllowed } from '@/systems/titleMusicPick';
import musicMapJson from '../../assets/config/music-map.json';

const GESTURES = ['touchend', 'pointerup', 'click', 'keydown'] as const;
const MODIFIERS = ['Shift', 'Control', 'Alt', 'Meta'];

export interface TitleMusicState {
  gestures: number;
  started: boolean;
  /** el jugador eligió silencio: no se pidió nada */
  silenced: boolean;
  track: string | null;
  context: string | null;
  done: boolean;
}

/** Engancha la música de portada a `scene` (MenuScene). Devuelve la limpieza (para su shutdown). */
export function installTitleMusic(scene: Phaser.Scene, storage: Pick<Storage, 'getItem'> | null = safeStorage()): () => void {
  const game = scene.game;
  const mm = game.registry.get('musicManager') as MusicManager | null | undefined;
  const sceneId = (game.registry.get('currentSceneId') as string | undefined) ?? null;
  const pick = titleMusicFor((musicMapJson as { themes?: Record<string, { levels: string[]; scenes: string[] }> }).themes, sceneId);
  const st: TitleMusicState = { gestures: 0, started: false, silenced: false, track: pick?.track ?? null, context: null, done: false };
  const ctxOf = (): AudioContext | null => (game.sound as unknown as { context?: AudioContext } | undefined)?.context ?? null;
  (window as unknown as { __titleMusic?: unknown }).__titleMusic = { state: () => ({ ...st, context: ctxOf()?.state ?? null }) };
  if (!mm || !pick) return () => {};

  const read = () => { try { return storage?.getItem(MUTED_STORAGE_KEY) ?? null; } catch { return null; } };
  let overrideSet = false;
  const start = () => {
    if (st.started) return;
    st.started = true;
    overrideSet = true;
    mm.setLevelOverride({ theme: pick.theme, level: pick.level });
    mm.transitionToScene({ music: pick.track, crossfadeDuration: 1500 });
  };
  const stop = () => {
    if (st.done) return;
    st.done = true;
    for (const e of GESTURES) document.removeEventListener(e, onGesture, true);
  };
  function onGesture(ev: Event): void {
    if (st.done) return;
    if (ev.type === 'keydown' && MODIFIERS.includes((ev as KeyboardEvent).key)) return;
    st.gestures++;
    if (!titleMusicAllowed(read())) { st.silenced = true; stop(); return; }
    mm!.unlockFromGesture();
    if (mm!.isMuted()) mm!.setMuted(false); // eligió sonido ('false') y aun así arrancó en silencio
    start();
    const c = ctxOf();
    if (c?.state === 'running') stop();
    else c?.resume().then(() => { if (c.state === 'running') stop(); }, () => { /* el siguiente gesto */ });
  }

  if (!titleMusicAllowed(read())) {
    st.silenced = true;
    st.done = true;
  } else if (mm.isUnlockedThisSession()) {
    // vuelta a la portada con el audio ya desbloqueado (y la elección hecha): suena ya
    if (!mm.isMuted()) start();
    st.done = true;
  } else {
    for (const e of GESTURES) document.addEventListener(e, onGesture, { capture: true, passive: true });
  }

  return () => {
    stop();
    // la música sigue: la escena de juego pide la suya y MusicManager decide (misma pista = sin corte)
    if (overrideSet) mm.setLevelOverride(null);
  };
}

function safeStorage(): Storage | null {
  try { return localStorage; } catch { return null; }
}
