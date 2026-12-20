/**
 * 20-dic: intro del estudio antes de la portada (~4,5 s, se salta con un toque o una tecla). ZERO cae en su cuadro verde,
 * se escribe «ZERO STUDIO», sale quién lo ha hecho y ZERO mira de reojo al remate.
 *
 * El navegador no deja sonar nada antes de un gesto: si el audio está parado se pide uno primero. En la primera visita
 * ese toque es ya la elección de sonido (la de «Enable Sound»), así la portada no vuelve a preguntar. Quien eligió
 * silencio la ve muda y no descarga ningún audio.
 */
import Phaser from 'phaser';
import { FONT } from '@/config/theme';
import { localize } from '@/platform/Localize';
import { fontStack } from '@/i18n/font';
import { MUTED_STORAGE_KEY } from '@/systems/AudioPolicy';
import type { MusicManager } from '@/systems/MusicManager';
import { sfxOf } from '@/systems/Sfx';
import { setIconLabel } from '@/ui/icons';
import studioFontUrl from './studio/ZeroStudio.woff2?url';
import zeroUrl from './studio/zero.png?url';

const STUDIO_FONT = 'Zero Studio';
const SFX = 'studio_logo';
/** Tiempos casados con la receta `studio_logo` (scripts/audio/sfx-recipes.mjs) */
const T = { letters: 620, letterGap: 120, hit: 1120, credit: 1500, gag: 2350, look: 2450, end: 4600 } as const;

export class StudioIntroScene extends Phaser.Scene {
  private gate: HTMLDivElement | null = null;
  private leaving = false;
  private startedAt = 0;
  private built: Phaser.GameObjects.GameObject[] = [];

  constructor() {
    super({ key: 'StudioIntroScene' });
  }

  preload(): void {
    this.load.spritesheet('studio-zero', zeroUrl, { frameWidth: 37, frameHeight: 37 });
  }

  create(): void {
    this.leaving = false;
    this.startedAt = 0;
    this.cameras.main.setBackgroundColor('#000000');
    this.events.once('shutdown', () => this.cleanup());
    (window as unknown as { __studioIntro?: unknown }).__studioIntro = {
      state: () => ({ gate: !!this.gate, playing: this.startedAt > 0, t: this.startedAt ? this.time.now - this.startedAt : 0 }),
    };
    void this.loadFont().then(() => { if (this.sys.isActive() && !this.leaving) this.begin(); });
  }

  private async loadFont(): Promise<void> {
    try {
      const face = new FontFace(STUDIO_FONT, `url(${studioFontUrl}) format('woff2')`);
      document.fonts.add(await face.load());
    } catch { /* sin la fuente sale en Press Start 2P */ }
  }

  private begin(): void {
    let stored: string | null = null;
    try { stored = localStorage.getItem(MUTED_STORAGE_KEY); } catch { /* sin almacenamiento */ }
    const mm = this.game.registry.get('musicManager') as MusicManager | null;
    const ctx = (this.sound as unknown as { context?: AudioContext }).context;
    if (stored === 'true' || !mm || !ctx) { this.play(false); return; }
    if (stored === 'false' && ctx.state === 'running') { void this.loadSfx().then(() => this.play(true)); return; }
    this.showGate(stored === null, (sound) => {
      if (!sound) {
        if (!mm.isMuted()) mm.toggleMute();
        else try { localStorage.setItem(MUTED_STORAGE_KEY, 'true'); } catch { /* el ajuste dura la sesión */ }
        this.play(false);
        return;
      }
      mm.unlockFromGesture();
      if (mm.isMuted()) mm.toggleMute();
      else try { localStorage.setItem(MUTED_STORAGE_KEY, 'false'); } catch { /* el ajuste dura la sesión */ }
      void this.loadSfx().then(() => this.play(true));
    });
  }

  /** El efecto, con tope de 1,5 s: sin red la intro sale igual. */
  private loadSfx(): Promise<void> {
    if (this.cache.audio.has(SFX)) return Promise.resolve();
    return new Promise((resolve) => {
      this.time.delayedCall(1500, () => resolve());
      this.load.once('complete', () => resolve());
      this.load.audio(SFX, `assets/audio/sfx/${SFX}.mp3`);
      this.load.start();
    });
  }

  /** Toque previo (HTML, no lienzo: en iOS solo un touchend/click nativo desbloquea el audio). */
  private showGate(firstVisit: boolean, done: (sound: boolean) => void): void {
    const gate = document.createElement('div');
    gate.id = 'studio-intro-gate';
    gate.style.cssText = `position:fixed;inset:0;z-index:9000;background:#000;display:flex;flex-direction:column;gap:14px;align-items:center;justify-content:center;font-family:${fontStack()};-webkit-tap-highlight-color:transparent;`;
    let acted = false;
    const act = (sound: boolean) => () => {
      if (acted) return;
      acted = true;
      done(sound);
      // El clic emulado tras el touchend no debe caer en la intro y saltarla
      gate.style.opacity = '0';
      setTimeout(() => gate.remove(), 350);
      this.gate = null;
    };
    const button = (id: string, icon: 'note' | 'mute', text: string, sound: boolean, main: boolean) => {
      const b = document.createElement('button');
      setIconLabel(b, icon, text, 14);
      b.dataset.action = id;
      b.style.cssText = `font:inherit;font-size:12px;min-height:48px;width:min(320px,80vw);padding:12px 16px;border-radius:6px;cursor:pointer;${main
        ? 'background:#5b3a8c;color:#f8e848;border:2px solid #f8e848;' : 'background:transparent;color:#a8a0c0;border:1px solid #504878;'}`;
      b.addEventListener('touchend', act(sound));
      b.addEventListener('click', act(sound));
      gate.append(b);
      return b;
    };
    const main = button('intro-sound', 'note', firstVisit ? localize('Play with sound', 'ui') : localize('Press to start', 'ui'), true, true);
    if (firstVisit) button('intro-silent', 'mute', localize('Play without sound', 'ui'), false, false);
    document.body.append(gate);
    main.focus({ preventScroll: true });
    this.gate = gate;
  }

  private play(sound: boolean): void {
    if (this.leaving || this.startedAt || !this.sys.isActive()) return;
    this.startedAt = this.time.now;
    if (sound) sfxOf(this)?.play(SFX, { volume: 0.5 });
    this.build();
    this.scale.on('resize', this.build, this);
    this.input.on('pointerdown', this.leave, this);
    this.input.keyboard?.on('keydown', this.leave, this);
    this.time.delayedCall(T.end, () => this.leave());
  }

  /** Monta (o remonta al girar) la pantalla en el punto en que vaya la intro. */
  private build(): void {
    for (const o of this.built) { this.tweens.killTweensOf(o); o.destroy(); }
    this.built = [];
    const { width, height } = this.scale;
    const t = this.time.now - this.startedAt;
    const at = (ms: number, fn: () => void) => { if (t >= ms) fn(); else this.time.delayedCall(ms - t, fn); };
    const keep = <O extends Phaser.GameObjects.GameObject>(o: O): O => { this.built.push(o); return o; };
    const cx = Math.round(width / 2);

    const px = Math.max(2, Math.floor(Math.min(width * 0.42, height * 0.34) / 37));
    const tile = px * 37;
    const title = Math.round(Math.min(width * 0.1, height * 0.13, 84));
    const small = Math.max(10, Math.min(16, Math.round(width * 0.013)));
    const gap = Math.round(height * 0.045);
    const top = Math.round((height - (tile + gap + title + gap + small * 4.5)) / 2);

    // ZERO cae en su cuadro y rebota
    const zero = keep(this.add.sprite(cx, top, 'studio-zero', 0).setOrigin(0.5, 0).setScale(px));
    zero.texture.setFilter(Phaser.Textures.FilterMode.NEAREST);
    if (t < T.letters) {
      zero.setY(-tile);
      this.tweens.add({ targets: zero, y: top, duration: T.letters - t, ease: 'Bounce.easeOut' });
    }
    const alive = (fn: () => void) => () => { if (zero.active) fn(); };
    at(T.look, alive(() => zero.setFrame(1)));
    at(T.look + 900, alive(() => zero.setFrame(0)));

    // «ZERO» letra a letra y «STUDIO» con el golpe
    const ty = top + tile + gap;
    const style = { fontFamily: `"${STUDIO_FONT}", ${FONT.FAMILY}`, fontSize: `${title}px`, color: '#f8e848' };
    const word = 'ZERO STUDIO';
    const glyphs = [...word].map((ch) => keep(this.add.text(0, ty, ch, style).setOrigin(0, 0).setVisible(false)));
    const space = Math.round(title * 0.45);
    const widths = glyphs.map((g, i) => (word[i] === ' ' ? space : g.width));
    let x = Math.round(cx - widths.reduce((a, b) => a + b, 0) / 2);
    glyphs.forEach((g, i) => {
      g.setX(x);
      x += widths[i];
      if (i > 4) g.setColor('#ffffff');
      at(i < 4 ? T.letters + i * T.letterGap : T.hit, () => { if (g.active) g.setVisible(true); });
    });
    at(T.hit, alive(() => { if (this.time.now - this.startedAt < T.hit + 100) this.cameras.main.shake(140, 0.006); }));

    // Quién lo ha hecho
    const line = (y: number, text: string, color: string, when: number) => {
      const o = keep(this.add.text(cx, y, text, {
        fontFamily: fontStack(), fontSize: `${small}px`, color, align: 'center', lineSpacing: Math.round(small * 0.5),
        wordWrap: { width: width * 0.9 },
      }).setOrigin(0.5, 0).setVisible(false));
      at(when, () => { if (o.active) o.setVisible(true); });
      return o;
    };
    const by = line(ty + title + gap, localize('Created by @HalfxTiger and Adrian', 'ui'), '#e8d5f5', T.credit);
    line(by.y + by.height + small, localize('One draws it. The other one breaks it.', 'ui'), '#48d8e8', T.gag);
  }

  private leave(): void {
    if (this.leaving) return;
    this.leaving = true;
    this.cameras.main.fadeOut(250, 0, 0, 0);
    this.cameras.main.once('camerafadeoutcomplete', () => this.scene.start('MenuScene'));
  }

  private cleanup(): void {
    this.scale.off('resize', this.build, this);
    this.gate?.remove();
    this.gate = null;
    this.built = [];
    this.sound.stopByKey(SFX);
  }
}
