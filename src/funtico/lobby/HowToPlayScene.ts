/**
 * F1.5 (plan FUNTICO_ADVENTURE): «HOW TO PLAY» (pantalla «howto» del kit). Tres pasos deslizables por modo.
 * F8.2: cada paso ANIMA en el panel izquierdo lo que explica (guide/demos.ts: tarjeta resaltada, mano que arrastra y
 * toca, reloj bajando, RELAPSE, verbos, inventario, estrellas) y Dex lo cuenta (guide/Guide.ts: sprite hablando,
 * bocadillo con subtítulos y voz de ElevenLabs en en/es/ja cargada en diferido). SKIP y «no volver a mostrar»
 * (HOWTO_SEEN_KEY, marcada por defecto): se abre sola la primera vez y siempre desde el botón HOW TO PLAY.
 */
import { getLang, t } from '../i18n';
import Phaser from 'phaser';
import { Button, C, MIN_TEXT, MIN_TOUCH, textBound, txt, type Rect, type UiBound } from '../ui';
import { Screen } from './Screen';
import { preloadArt, IconButton, type ArtId } from './widgets';
import { Guide } from '../guide/Guide';
import { DEMO_ART, preloadDemos, startDemo, type DemoHandle, type DemoId } from '../guide/demos';

export const HOWTO_SEEN_KEY = 'adrian_adventure_funtico_howto_seen';
export type HowMode = 'triage' | 'campaign';

export const STEPS: Record<HowMode, Array<{ demo: DemoId; art: ArtId; title: string; body: string }>> = {
  triage: [1, 2, 3].map((n) => step('triage', n)),
  campaign: [1, 2, 3].map((n) => step('campaign', n)),
};

function step(mode: HowMode, n: number): { demo: DemoId; art: ArtId; title: string; body: string } {
  const demo = `${mode}.${n}` as DemoId;
  return { demo, art: DEMO_ART[demo], title: `howto.${mode}.${n}.title`, body: `howto.${mode}.${n}.body` };
}

/** Pista de voz de Dex de un paso (generada por scripts/funtico/howto-voices.mjs). */
export function howtoVoice(mode: HowMode, n: number, lang: string = getLang()): { key: string; url: string } {
  return { key: `howto-${lang}-${mode}-${n}`, url: `assets/audio/funtico/howto/${lang}/${mode}_${n}.mp3` };
}

function readSeen(): boolean {
  try { return !!localStorage.getItem(HOWTO_SEEN_KEY); } catch { return false; }
}

function writeSeen(on: boolean): void {
  try {
    if (on) localStorage.setItem(HOWTO_SEEN_KEY, '1');
    else localStorage.removeItem(HOWTO_SEEN_KEY);
  } catch { /* sin almacén */ }
}

export class HowToPlayScene extends Screen {
  private mode: HowMode = 'triage';
  private step = 0;
  private auto = false;
  private noShow = true;
  private sub!: Phaser.GameObjects.Text;
  private demoFrame!: Phaser.GameObjects.Rectangle;
  private demo: DemoHandle | null = null;
  private demoKey = '';
  private demoRect: Rect = { x: 0, y: 0, w: 1, h: 1 };
  private guide!: Guide;
  private prev!: IconButton;
  private next!: IconButton;
  private skip!: Button;
  private done!: Button;
  private cbHit!: Phaser.GameObjects.Rectangle;
  private cbBox!: Phaser.GameObjects.Rectangle;
  private cbTick!: Phaser.GameObjects.Rectangle;
  private cbLabel!: Phaser.GameObjects.Text;
  private swipeX: number | null = null;
  private swipeTop = 0;

  constructor() { super('HowToPlayScene'); }

  init(data?: { from?: string; mode?: HowMode; auto?: boolean }): void {
    super.init(data);
    this.mode = data?.mode === 'campaign' ? 'campaign' : 'triage';
    this.auto = !!data?.auto;
    this.step = 0;
    this.demo = null;
    this.demoKey = '';
  }

  preload(): void {
    preloadArt(this, STEPS[this.mode].map((s) => s.art));
    preloadDemos(this);
    Guide.preload(this);
  }

  create(): void {
    // «No volver a mostrar»: marcada al abrirse sola (= se ve una vez, como antes) o si ya estaba marcada
    this.noShow = this.auto || readSeen();
    writeSeen(this.noShow);
    this.sub = txt(this, '', MIN_TEXT, C.lilac, 'center').setOrigin(0.5, 0);
    this.demoFrame = this.add.rectangle(0, 0, 10, 10, C.bgN).setOrigin(0, 0).setStrokeStyle(2, C.borderN);
    this.guide = new Guide(this);
    this.prev = new IconButton(this, 'prev', 'left', () => this.go(-1));
    this.next = new IconButton(this, 'next', 'right', () => this.go(1));
    this.skip = new Button(this, 'skip', t('howto.skip'), () => this.goBack(), { color: C.lilac });
    this.done = new Button(this, 'done', t('howto.done'), () => this.goBack(), { fill: 0x2a2450 });
    this.cbHit = this.add.rectangle(0, 0, 10, MIN_TOUCH, 0x000000, 0.001).setOrigin(0, 0).setInteractive({ useHandCursor: true });
    this.cbBox = this.add.rectangle(0, 0, 22, 22, C.panelN).setOrigin(0, 0).setStrokeStyle(2, 0xb8a8f0);
    this.cbTick = this.add.rectangle(0, 0, 12, 12, C.yellowN).setOrigin(0, 0);
    this.cbLabel = txt(this, t('howto.noshow'), MIN_TEXT, C.lilac);
    this.cbHit.on('pointerup', () => this.toggleNoShow());
    // Deslizar sobre la demo o el bocadillo cambia de paso
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => { this.swipeX = p.y > this.swipeTop && p.y < this.skip.bg.y - 8 ? p.x : null; });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (this.swipeX === null) return;
      const dx = p.x - this.swipeX;
      this.swipeX = null;
      if (Math.abs(dx) > 40) this.go(dx < 0 ? 1 : -1);
    });
    this.input.keyboard?.on('keydown-RIGHT', () => this.go(1));
    this.input.keyboard?.on('keydown-LEFT', () => this.go(-1));
    this.input.keyboard?.on('keydown-ESC', () => this.goBack());
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.stopDemo());
    this.setupScreen('howto', t('howto.title'));
    const hook = (window as unknown as { __funtico: Record<string, unknown> }).__funtico.screen as Record<string, unknown>;
    Object.assign(hook, {
      step: () => this.step,
      mode: () => this.mode,
      noShow: () => this.noShow,
      text: (k: string) => t(k),
      demo: () => (this.demo ? { id: this.demo.id, cycles: this.demo.cycles(), phase: this.demo.phase(), rect: { ...this.demoRect } } : null),
      voice: () => ({ ...this.guide.voice.state, talking: this.guide.isTalking(), muted: this.guide.voice.muted() }),
    });
    this.show();
  }

  private toggleNoShow(): void {
    this.noShow = !this.noShow;
    writeSeen(this.noShow);
    this.cbTick.setVisible(this.noShow);
  }

  private go(d: number): void {
    const s = Phaser.Math.Clamp(this.step + d, 0, 2);
    if (s === this.step) return;
    this.step = s;
    this.show();
  }

  private show(): void {
    const s = STEPS[this.mode][this.step];
    this.sub.setText(t('howto.step', { mode: t(`mode.${this.mode}`), n: this.step + 1 }));
    this.prev.setVisible(this.step > 0);
    this.next.setVisible(this.step < 2);
    this.skip.setVisible(this.step < 2);
    this.done.setVisible(this.step === 2);
    this.cbTick.setVisible(this.noShow);
    this.doLayout();
    this.guide.say({ title: t(s.title), text: t(s.body), voice: howtoVoice(this.mode, this.step + 1) });
    if (this.step < 2) this.guide.voice.prefetch(howtoVoice(this.mode, this.step + 2));
  }

  private stopDemo(): void {
    this.demo?.stop();
    this.demo = null;
    this.demoKey = '';
  }

  protected layoutBody(a: { x: number; y: number; w: number; h: number }, portrait: boolean): void {
    const lw = Math.min(a.w, portrait ? 560 : 1100);
    const lx = Math.round(a.x + (a.w - lw) / 2);
    const navH = 48;
    const navY = a.y + a.h - navH;
    this.prev.place(lx, navY);
    this.next.place(lx + lw - 48, navY);
    const sw = Math.min(170, Math.max(110, lw * 0.3));
    let cbW: number;
    let cbX: number;
    let cbY: number;
    if (portrait) {
      this.skip.place(lx + lw / 2 - sw / 2, navY, sw, navH);
      this.done.place(lx + lw / 2 - sw / 2, navY, sw, navH);
      cbX = lx;
      cbW = lw;
      cbY = navY - 8 - MIN_TOUCH;
    } else {
      const sx = lx + lw - 48 - 10 - sw;
      this.skip.place(sx, navY, sw, navH);
      this.done.place(sx, navY, sw, navH);
      cbX = lx + 58;
      cbW = sx - 10 - cbX;
      cbY = navY + (navH - MIN_TOUCH) / 2;
    }
    this.cbLabel.setWordWrapWidth(Math.max(60, cbW - 40), true);
    const cbH = Math.max(MIN_TOUCH, this.cbLabel.height + 8);
    if (portrait) cbY = navY - 8 - cbH;
    const cbContentW = Math.min(cbW, 34 + this.cbLabel.width + 8);
    const cx = portrait ? Math.round(lx + (lw - cbContentW) / 2) : cbX;
    this.cbHit.setPosition(cx, cbY).setSize(cbContentW, cbH);
    this.cbHit.input?.hitArea.setTo(0, 0, cbContentW, cbH);
    this.cbBox.setPosition(cx + 4, Math.round(cbY + cbH / 2 - 11));
    this.cbTick.setPosition(cx + 9, Math.round(cbY + cbH / 2 - 6));
    this.cbLabel.setPosition(cx + 34, Math.round(cbY + cbH / 2 - this.cbLabel.height / 2));

    this.sub.setPosition(lx + lw / 2, a.y);
    const top = a.y + this.sub.height + 6;
    this.swipeTop = top;
    const bottom = (portrait ? cbY : navY) - 8;
    const room = bottom - top;
    let demo: Rect;
    if (portrait) {
      const dh = Math.round(Math.min(room * 0.52, lw * 0.8));
      demo = { x: lx, y: top, w: lw, h: dh };
      this.guide.layout({ x: lx, y: top + dh + 8, w: lw, h: room - dh - 8 });
    } else {
      const dw = Math.round(Math.min(lw * 0.5, room * 2));
      demo = { x: lx, y: top, w: dw, h: room };
      this.guide.layout({ x: lx + dw + 8, y: top, w: lw - dw - 8, h: room });
    }
    this.demoFrame.setPosition(demo.x, demo.y).setSize(demo.w, demo.h);
    const inner = { x: demo.x + 3, y: demo.y + 3, w: demo.w - 6, h: demo.h - 6 };
    const key = `${this.mode}.${this.step}|${inner.x},${inner.y},${inner.w},${inner.h}`;
    if (key !== this.demoKey) {
      this.stopDemo();
      this.demoRect = inner;
      this.demo = startDemo(this, STEPS[this.mode][this.step].demo, inner);
      this.demoKey = key;
    }
  }

  protected bodyBounds(): UiBound[] {
    const out: UiBound[] = [textBound('step', this.sub), ...this.guide.bounds()];
    out.push({ id: 'demo', kind: 'area', ...this.demoRect });
    out.push(this.step < 2 ? this.skip.bound() : this.done.bound());
    const b = this.cbHit;
    out.push({ id: 'noshow', kind: 'button', x: b.x, y: b.y, w: b.width, h: b.height, text: this.cbLabel.text });
    out.push(textBound('noshow-label', this.cbLabel));
    if (this.step > 0) out.push(this.prev.bound());
    if (this.step < 2) out.push(this.next.bound());
    return out;
  }
}
