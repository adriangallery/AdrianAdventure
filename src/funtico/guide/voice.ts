/**
 * F8.2: voz de la guía. Las pistas (mp3 pequeños) se cargan en diferido, solo cuando se piden (nada en el arranque).
 * Respeta: el volumen de Ajustes (lo aplica el volumen maestro de Phaser, ver main.ts → bindAudioSettings), el silencio
 * (MusicManager si hay, o la elección guardada: `playerChoseSilence`) y el desbloqueo por gesto (si el audio sigue
 * bloqueado no suena hasta que se desbloquee: quedan los subtítulos). Mientras habla, la música baja
 * (`setDuck('voice')`) si hay MusicManager.
 */
import Phaser from 'phaser';
import { GAME_MUTED_KEY, TRIAGE_MUTED_KEY, playerChoseSilence } from '../audioUnlock';

interface DuckLike { setDuck?(reason: string, on: boolean): void; isMuted?(): boolean }

export interface VoiceLine { key: string; url: string }
export interface GuideVoiceState { playing: string | null; played: string[]; skipped: string | null; reason: string | null }

function storedSilence(): boolean {
  try { return playerChoseSilence(localStorage.getItem(GAME_MUTED_KEY), localStorage.getItem(TRIAGE_MUTED_KEY)); } catch { return false; }
}

export class GuideVoice {
  private sound: Phaser.Sound.BaseSound | null = null;
  private wanted: VoiceLine | null = null;
  private dead = false;
  readonly state: GuideVoiceState = { playing: null, played: [], skipped: null, reason: null };

  constructor(private scene: Phaser.Scene, private onSpeaking: (on: boolean) => void = () => {}) {
    scene.sound.on(Phaser.Sound.Events.UNLOCKED, this.retry, this);
  }

  private mm(): DuckLike | null {
    return (this.scene.game.registry.get('musicManager') as DuckLike | undefined) ?? null;
  }

  muted(): boolean {
    if (this.scene.sound.mute) return true;
    const mm = this.mm();
    return mm?.isMuted ? mm.isMuted() : storedSilence();
  }

  /** Dice la línea (la descarga si hace falta). Devuelve false si no va a sonar (silencio, bloqueo o sin pista). */
  play(line: VoiceLine | null): boolean {
    this.stop();
    this.wanted = line;
    if (!line) return false;
    if (this.muted()) { this.skip(line, 'muted'); return false; }
    if (this.scene.cache.audio.exists(line.key)) return this.start(line);
    this.scene.load.audio(line.key, line.url);
    const onDone = () => { if (!this.dead && this.wanted === line) this.start(line); };
    this.scene.load.once(`filecomplete-audio-${line.key}`, onDone);
    this.scene.load.start();
    return !this.scene.sound.locked;
  }

  /** Descarga sin sonar (el paso siguiente), para que no haya espera al avanzar. */
  prefetch(line: VoiceLine | null): void {
    if (!line || this.scene.cache.audio.exists(line.key) || this.muted()) return;
    this.scene.load.audio(line.key, line.url);
    this.scene.load.start();
  }

  private start(line: VoiceLine): boolean {
    if (this.scene.sound.locked) { this.skip(line, 'locked'); return false; }
    try {
      this.sound = this.scene.sound.add(line.key);
    } catch { this.skip(line, 'decode'); return false; }
    this.sound.once(Phaser.Sound.Events.COMPLETE, () => this.finish());
    this.sound.play();
    this.state.playing = line.key;
    this.state.played.push(line.key);
    if (this.state.played.length > 20) this.state.played.shift();
    this.state.skipped = null;
    this.state.reason = null;
    this.mm()?.setDuck?.('voice', true);
    this.onSpeaking(true);
    return true;
  }

  private skip(line: VoiceLine, reason: string): void {
    this.state.skipped = line.key;
    this.state.reason = reason;
  }

  private retry(): void {
    if (this.wanted && !this.sound && !this.muted() && this.scene.cache.audio.exists(this.wanted.key)) this.start(this.wanted);
  }

  private finish(): void {
    const s = this.sound;
    this.sound = null;
    s?.destroy();
    this.state.playing = null;
    this.mm()?.setDuck?.('voice', false);
    this.onSpeaking(false);
  }

  stop(): void {
    if (this.sound) { this.sound.stop(); this.finish(); }
    this.wanted = null;
  }

  destroy(): void {
    this.stop();
    this.dead = true;
    this.scene.sound.off(Phaser.Sound.Events.UNLOCKED, this.retry, this);
  }
}
