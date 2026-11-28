/**
 * P1 (plan FUNTICO_ADVENTURE): desbloqueo del audio en móvil en el build funtico.
 *
 * En el juego normal el AudioContext se desbloquea en el aviso de sonido de MenuScene («Enable Sound» llama a
 * `musicManager.unlockFromGesture()` dentro del touchend/click). La página de un expediente (campaign.html) entra por
 * CampaignEntryScene sin MenuScene y el mapa navega con una página nueva (el gesto no viaja), así que nadie desbloqueaba
 * y en iPhone no sonaba nada (ni salía «Tap to enable sound», que exige un desbloqueo previo).
 *
 * Aquí: escuchadores en CAPTURA sobre `document` (touchend, pointerup, click, keydown; pasivos, sin preventDefault, que
 * en iOS anula el gesto). En cada gesto, dentro de su pila (iOS solo acepta `resume()` ahí):
 *   - si ya existe `musicManager` en el registro: `unlockFromGesture()` y, si el jugador no eligió silencio, se quita
 *     el silencio por defecto de la primera visita. Con silencio guardado sigue en silencio (el contexto se reanuda
 *     igual: si luego activa el sonido desde los ajustes, suena sin otro aviso);
 *   - si aún no existe (se crea en BootScene) o no es la página del juego (menú/Triage): se reanuda el contexto de
 *     Phaser y se sigue escuchando.
 * Los escuchadores se quitan en cuanto el gestor queda desbloqueado con el contexto en marcha (desde ahí manda su
 * propio `installResumeOnGesture`, que reanuda tras bloquear la pantalla o cambiar de app).
 */
import type Phaser from 'phaser';

/** = `MUTED_STORAGE_KEY` de AudioPolicy (copiado para que este archivo no tenga imports y se pruebe en Node; el test lo compara). */
export const GAME_MUTED_KEY = 'adrian_adventure_muted';
/** Silencio de Triage (TriageScene). Si nunca se tocó el ajuste del juego, vale el de Triage. */
export const TRIAGE_MUTED_KEY = 'adrian_adventure_funtico_muted';

interface MusicLike {
  unlockFromGesture(): void;
  isMuted(): boolean;
  toggleMute(): boolean;
  isUnlockedThisSession(): boolean;
}

/**
 * ¿Eligió el jugador silencio? `adrian_adventure_muted` guardado manda ('true' = silencio, 'false' = sonido); sin él
 * (primera visita, que en el juego normal resuelve el aviso del menú) vale el silencio de Triage ('1'); sin nada, sonido.
 * Pura, para el test.
 */
export function playerChoseSilence(gameMuted: string | null, triageMuted: string | null): boolean {
  if (gameMuted !== null) return gameMuted === 'true';
  return triageMuted === '1';
}

export interface AudioUnlockState {
  gestures: number;
  unlocked: boolean;
  muted: boolean | null;
  context: string | null;
  done: boolean;
}

const EVENTS = ['touchend', 'pointerup', 'click', 'keydown'] as const;

/**
 * `adjustMute` false (menú/Triage): solo desbloquea; el silencio lo lleva TriageAudio con su propia clave (F1.4) y aquí
 * no se toca (ni se escribe el ajuste del juego).
 */
export function installAudioUnlock(game: Phaser.Game, storage: Pick<Storage, 'getItem'> | null = safeStorage(), adjustMute = true): () => AudioUnlockState {
  let gestures = 0;
  let done = false;
  let silenceApplied = false;
  const read = (k: string) => { try { return storage?.getItem(k) ?? null; } catch { return null; } };
  const ctxOf = (): AudioContext | null => (game.sound as unknown as { context?: AudioContext } | undefined)?.context ?? null;
  const mm = () => (game.registry?.get('musicManager') as MusicLike | undefined) ?? null;

  const onGesture = (ev: Event) => {
    if (done) return;
    // keydown de teclas que no son gesto de activación (modificadores) no sirven en iOS ni en Chrome
    if (ev.type === 'keydown' && ['Shift', 'Control', 'Alt', 'Meta'].includes((ev as KeyboardEvent).key)) return;
    gestures++;
    const music = mm();
    if (!music) {
      // Aún no hay gestor (o es el menú/Triage): basta reanudar el contexto de Phaser en el gesto
      const c = ctxOf();
      if (c && c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => { /* el siguiente gesto */ });
      return;
    }
    if (!silenceApplied) {
      silenceApplied = true;
      const silence = playerChoseSilence(read(GAME_MUTED_KEY), read(TRIAGE_MUTED_KEY));
      music.unlockFromGesture();
      if (adjustMute && !silence && music.isMuted()) music.toggleMute();
    } else {
      music.unlockFromGesture();
    }
    const c = ctxOf();
    if (music.isUnlockedThisSession() && c?.state === 'running') stop();
    else c?.resume().then(() => { if (c.state === 'running') stop(); }, () => { /* el siguiente gesto */ });
  };
  const stop = () => {
    done = true;
    for (const e of EVENTS) document.removeEventListener(e, onGesture, true);
  };
  for (const e of EVENTS) document.addEventListener(e, onGesture, { capture: true, passive: true });

  return () => {
    const music = mm();
    return {
      gestures,
      unlocked: music?.isUnlockedThisSession() ?? false,
      muted: music ? music.isMuted() : null,
      context: ctxOf()?.state ?? null,
      done,
    };
  };
}

function safeStorage(): Storage | null {
  try { return localStorage; } catch { return null; }
}
