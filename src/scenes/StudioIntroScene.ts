/**
 * 20-dic: intro del estudio (~4,5 s, se salta con un toque o una tecla), común al juego normal y al build hermano. Entran
 * los corchetes, se enciende [ZERO] letra a letra, sale «STUDIO» con el golpe y debajo quién lo ha hecho. Siempre en
 * inglés (decisión de Adrián): estos textos no pasan por `localize`.
 *
 * El navegador no deja sonar nada antes de un gesto: si el audio está parado se pide uno primero. En la primera visita
 * del juego normal ese toque es ya la elección de sonido (la de «Enable Sound»), así la portada no vuelve a preguntar.
 * Quien eligió silencio la ve muda y no descarga ningún audio.
 */
import Phaser from 'phaser';
import { FONT } from '@/config/theme';
import { MUTED_STORAGE_KEY } from '@/systems/AudioPolicy';
import type { MusicManager } from '@/systems/MusicManager';
import { getMix } from '@/systems/Settings';
import { setIconLabel } from '@/ui/icons';
import studioFontUrl from './studio/ZeroStudio.woff2?url';

/** De dónde sale el sonido en cada juego y a qué escena se pasa al acabar. */
export interface StudioIntroHost {
  next: string;
  /** Lo que ya eligió el jugador; 'ask' = primera visita, se pregunta en el primer toque */
  choice(game: Phaser.Game): 'on' | 'off' | 'ask';
  /** Dentro del gesto del jugador: desbloquea el audio y guarda la elección */
  choose(game: Phaser.Game, sound: boolean): void;
  /** Volumen de los efectos que ha puesto el jugador (0–1) */
  volume(): number;
}

const readMuted = (): string | null => { try { return localStorage.getItem(MUTED_STORAGE_KEY); } catch { return null; } };

/** Juego normal: MusicManager y `adrian_adventure_muted`. */
export const GAME_INTRO_HOST: StudioIntroHost = {
  next: 'MenuScene',
  choice: () => { const v = readMuted(); return v === null ? 'ask' : v === 'true' ? 'off' : 'on'; },
  choose: (game, sound) => {
    const mm = game.registry.get('musicManager') as MusicManager | null;
    if (sound) mm?.unlockFromGesture();
    if (mm && mm.isMuted() === sound) mm.toggleMute();
    else try { localStorage.setItem(MUTED_STORAGE_KEY, String(!sound)); } catch { /* el ajuste dura la sesión */ }
  },
  volume: () => getMix().effects,
};

/** Logo de ZERO, un carácter por píxel */
const LOGO = [
  '##.#.............##',
  '#.###.###.###.###.#',
  '#...#.....#.#.#.#.#',
  '#..#..###.##..#.#.#',
  '#.#.......#.#.#.#.#',
  '#.###.###.#.#.###.#',
  '##.#.............##',
];
const LOGO_COLOR = 0xedff00;
/** Columnas de cada pieza: corchete, Z, E, R, O, corchete */
const PIECES: Array<[number, number]> = [[0, 1], [2, 4], [6, 8], [10, 12], [14, 16], [17, 18]];

const STUDIO_FONT = 'Zero Studio';
const SFX = 'studio_logo';
/** Tiempos casados con la receta `studio_logo` (scripts/audio/sfx-recipes.mjs) */
const T = { letters: 620, letterGap: 120, hit: 1120, credit: 1500, gag: 2350, honk: 2450, end: 4600 } as const;

export class StudioIntroScene extends Phaser.Scene {
  private gate: HTMLDivElement | null = null;
  private leaving = false;
  private startedAt = 0;
  private built: Phaser.GameObjects.GameObject[] = [];

  constructor(private readonly host: StudioIntroHost = GAME_INTRO_HOST) {
    super({ key: 'StudioIntroScene' });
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
    const choice = this.host.choice(this.game);
    const ctx = (this.sound as unknown as { context?: AudioContext }).context;
    if (choice === 'off' || !ctx) { this.play(false); return; }
    if (choice === 'on' && ctx.state === 'running') { void this.loadSfx().then(() => this.play(true)); return; }
    this.showGate(choice === 'ask', (sound) => {
      this.host.choose(this.game, sound);
      if (sound) void this.loadSfx().then(() => this.play(true));
      else this.play(false);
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
    gate.style.cssText = `position:fixed;inset:0;z-index:9000;background:#000;display:flex;flex-direction:column;gap:14px;align-items:center;justify-content:center;font-family:${FONT.FAMILY};-webkit-tap-highlight-color:transparent;`;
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
    const main = button('intro-sound', 'note', firstVisit ? 'Play with sound' : 'Press to start', true, true);
    if (firstVisit) button('intro-silent', 'mute', 'Play without sound', false, false);
    document.body.append(gate);
    main.focus({ preventScroll: true });
    this.gate = gate;
  }

  private play(sound: boolean): void {
    if (this.leaving || this.startedAt || !this.sys.isActive()) return;
    this.startedAt = this.time.now;
    if (sound && this.cache.audio.has(SFX)) this.sound.play(SFX, { volume: 0.5 * this.host.volume() });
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

    const cols = LOGO[0].length;
    const px = Math.max(3, Math.floor(Math.min((width * 0.62) / cols, (height * 0.34) / LOGO.length, 40)));
    const logoH = px * LOGO.length;
    const title = Math.round(px * 2.6);
    const small = Math.max(10, Math.min(16, Math.round(width * 0.013)));
    const gap = Math.round(height * 0.05);
    const left = Math.round(cx - (px * cols) / 2);
    const top = Math.round((height - (logoH + gap + title + gap + small * 4.5)) / 2);

    // [ZERO]: cada pieza es un dibujo suyo; los corchetes entran por los lados y las letras, una por nota
    const pieces = PIECES.map(([from, to]) => {
      const g = keep(this.add.graphics({ x: left, y: top }));
      g.fillStyle(LOGO_COLOR, 1);
      LOGO.forEach((row, y) => {
        for (let x = from; x <= to; x++) if (row[x] === '#') g.fillRect(x * px, y * px, px, px);
      });
      return g;
    });
    const [open, close] = [pieces[0], pieces[5]];
    if (t < T.letters) {
      for (const [g, dx] of [[open, -width], [close, width]] as const) {
        g.setX(left + dx);
        this.tweens.add({ targets: g, x: left, duration: T.letters - t, ease: 'Cubic.easeIn' });
      }
    }
    const fresh = (when: number) => this.time.now - this.startedAt < when + 100;
    pieces.slice(1, 5).forEach((g, i) => {
      const when = T.letters + i * T.letterGap;
      g.setVisible(false);
      at(when, () => {
        if (!g.active) return;
        g.setVisible(true);
        if (fresh(when)) { g.setY(top - px); this.tweens.add({ targets: g, y: top, duration: 90 }); }
      });
    });
    // Con el pato, los corchetes dan un apretón
    at(T.honk, () => {
      if (!open.active || !fresh(T.honk)) return;
      this.tweens.add({ targets: open, x: left - px, duration: 90, yoyo: true });
      this.tweens.add({ targets: close, x: left + px, duration: 90, yoyo: true });
    });

    // «STUDIO» con el golpe
    const ty = top + logoH + gap;
    const studio = keep(this.add.text(cx, ty, 'STUDIO', {
      fontFamily: `"${STUDIO_FONT}", ${FONT.FAMILY}`, fontSize: `${title}px`, color: '#ffffff',
    }).setOrigin(0.5, 0).setVisible(false));
    at(T.hit, () => {
      if (!studio.active) return;
      studio.setVisible(true);
      if (fresh(T.hit)) this.cameras.main.shake(140, 0.006);
    });

    // Quién lo ha hecho
    const line = (y: number, text: string, color: string, when: number) => {
      const o = keep(this.add.text(cx, y, text, {
        fontFamily: FONT.FAMILY, fontSize: `${small}px`, color, align: 'center', lineSpacing: Math.round(small * 0.5),
        wordWrap: { width: width * 0.9 },
      }).setOrigin(0.5, 0).setVisible(false));
      at(when, () => { if (o.active) o.setVisible(true); });
      return o;
    };
    const by = line(ty + title + gap, 'Created by @HalfxTiger and Adrian', '#e8d5f5', T.credit);
    line(by.y + by.height + small, width < 480 ? 'One draws it.\nThe other one breaks it.' : 'One draws it. The other one breaks it.', '#48d8e8', T.gag);
  }

  private leave(): void {
    if (this.leaving) return;
    this.leaving = true;
    this.cameras.main.fadeOut(250, 0, 0, 0);
    this.cameras.main.once('camerafadeoutcomplete', () => this.scene.start(this.host.next));
  }

  private cleanup(): void {
    this.scale.off('resize', this.build, this);
    this.gate?.remove();
    this.gate = null;
    this.built = [];
    this.sound.stopByKey(SFX);
  }
}
