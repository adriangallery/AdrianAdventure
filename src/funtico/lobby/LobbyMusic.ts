/**
 * F8.3a (plan FUNTICO_ADVENTURE): música de fondo en el menú (lobby, How to play, Hall of Fame, Mis resultados, Ajustes)
 * con el iMUSE del juego, CENTRALIZADA: escucha el arranque de cada escena y pide a TriageAudio (la única instancia de
 * MusicManager del juego) el tema/nivel de la tabla `lobbyMusicMap.ts`. Ninguna pantalla sabe nada de esto.
 *
 * - Sin corte: todas las pantallas comparten tema; al cambiar de pantalla solo cambia el nivel, en compás
 *   (MusicManager). La carrera de Triage empieza en CALMA del mismo tema, la misma pista que ya suena en el lobby.
 * - Gesto: hasta el primer toque/clic/tecla no se crea el audio (nada suena ni se descarga). En el primer gesto se crea
 *   TriageAudio (que lee el silencio de Funtico y los volúmenes guardados) con la música de la pantalla actual; si
 *   Phaser sigue bloqueado, MusicManager espera a UNLOCKED (installAudioUnlock reanuda el contexto en ese gesto).
 * - Silencio y volumen: los de Ajustes, que ya mandan sobre TriageAudio (setMuted / bindAudioSettings).
 * QA: `window.__funtico.lobbyMusic` = { scene, want, gestured, audio }.
 */
import type Phaser from 'phaser';
import { funticoHook } from '../TriageScene';
import { TriageAudio } from '../triage/TriageAudio';
import type { ThemeLevel } from '../triage/triageMusic.js';
import { onSceneCreate } from '../hover';
import { lobbyMusicFor } from './lobbyMusicMap';

const GESTURES = ['pointerup', 'touchend', 'click', 'keydown'] as const;

export function installLobbyMusic(game: Phaser.Game): void {
  let scene: string | null = null;
  let want: ThemeLevel | null = null;
  // Si el audio ya existe (p. ej. se creó en Triage), ya hubo gesto
  let gestured = TriageAudio.peek(game) !== null;

  const apply = () => {
    if (!gestured || !want) return;
    TriageAudio.for(game).setMusic(want);
  };

  const onGesture = (ev: Event) => {
    if (ev.type === 'keydown' && ['Shift', 'Control', 'Alt', 'Meta'].includes((ev as KeyboardEvent).key)) return;
    if (gestured) return;
    gestured = true;
    for (const e of GESTURES) document.removeEventListener(e, onGesture, true);
    if (!want) return; // pantalla sin música de menú: el audio se creará al llegar a una que la tenga
    // Dentro de la pila del gesto (iOS solo reanuda el contexto ahí); no toca el silencio
    TriageAudio.for(game).mm.unlockFromGesture();
    apply();
  };
  if (!gestured) for (const e of GESTURES) document.addEventListener(e, onGesture, { capture: true, passive: true });

  onSceneCreate(game, (s) => {
    const m = lobbyMusicFor(s.scene.key);
    if (!m) return; // Triage, su resultado y el mapa llevan (o dejan) su música
    scene = s.scene.key;
    want = m;
    if (!gestured && TriageAudio.peek(game)) gestured = true;
    apply();
  });

  funticoHook().lobbyMusic = {
    scene: () => scene,
    want: () => (want ? { ...want } : null),
    gestured: () => gestured,
    audio: () => TriageAudio.peek(game)?.state() ?? null,
  };
}
