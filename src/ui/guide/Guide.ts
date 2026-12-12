/**
 * F8.2: guía reutilizable (Dex + bocadillo con subtítulos + voz + resalte con flecha). La usa el HOW TO PLAY y la usará
 * el tutorial del HUD de la aventura (F8.4). F10.5a: común a los dos builds (antes en la carpeta de un build);
 * paleta, fuente, idioma y silencio se inyectan con `configureGuide` (./config.ts). API en la doc de la guía.
 *
 *   Guide.preload(scene);                              // en preload()
 *   const g = new Guide(scene);                        // en create()
 *   g.layout({ x, y, w, h });                          // zona de Dex + bocadillo (Dex a la izquierda, bocadillo al lado)
 *   g.say({ title, text, voice: { key, url } });       // habla: anima a Dex, subtítulos siempre, voz si se puede
 *   g.point({ x, y, w, h } | null);                    // resalta un rectángulo de la pantalla con marco y flecha
 *   g.destroy();                                       // para voz, tweens y timers (solo, también al cerrar la escena)
 */
import Phaser from 'phaser';
import { jaWrapCallback } from '@/i18n/phaserText';
import { guideConfig, textBound, type Rect, type UiBound } from './config';
import { DEX_ANIM, DEX_SPRITE, ensureDexAnims, preloadDex } from './dex';
import { GuideVoice, type VoiceLine } from './voice';

export { configureGuide, DEFAULT_GUIDE_CONFIG, type GuideConfig, type GuideColors, type Rect, type UiBound } from './config';

export interface GuideLine { title?: string; text: string; voice?: VoiceLine | null }

/** Marco parpadeante + flecha píxel que rebota apuntando a un rectángulo. Sirve suelta (p. ej. dentro de una demo). */
export class Highlight {
  private g: Phaser.GameObjects.Graphics;
  private arrow: Phaser.GameObjects.Graphics;
  private tweens: Phaser.Tweens.Tween[] = [];

  constructor(private scene: Phaser.Scene, depth = 50) {
    this.g = scene.add.graphics().setDepth(depth);
    this.arrow = scene.add.graphics().setDepth(depth + 1);
    this.drawArrow();
    this.hide();
  }

  private drawArrow(): void {
    // Flecha píxel hacia abajo (bloques de 4 px), amarilla con borde oscuro; la punta en (0, 22)
    const C = guideConfig().colors;
    const a = this.arrow.clear();
    const rows: Array<[number, number]> = [[-1, 2], [-1, 2], [-1, 2], [-3, 6], [-2, 4], [-1, 2]];
    rows.forEach(([x0, n], r) => a.fillStyle(C.bgN, 1).fillRect(x0 * 4 - 2, r * 4 - 2, n * 4 + 4, 8));
    rows.forEach(([x0, n], r) => a.fillStyle(C.yellowN, 1).fillRect(x0 * 4, r * 4, n * 4, 4));
  }

  get objects(): Phaser.GameObjects.GameObject[] { return [this.g, this.arrow]; }
  /** Posición de la flecha (null si está oculta); para QA, sin depender del orden de `objects`. */
  get arrowPos(): { x: number; y: number } | null { return this.arrow.visible ? { x: this.arrow.x, y: this.arrow.y } : null; }

  show(r: Rect, color = guideConfig().colors.yellowN): this {
    const C = guideConfig().colors;
    this.stopTweens();
    this.g.clear().lineStyle(3, C.bgN, 1).strokeRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6).lineStyle(3, color, 1).strokeRect(r.x - 1, r.y - 1, r.w + 2, r.h + 2);
    this.g.setVisible(true).setAlpha(1);
    // La flecha va encima del rectángulo; si no cabe, debajo y girada
    const above = r.y > 34;
    const ax = Math.round(r.x + r.w / 2);
    const ay = above ? r.y - 30 : r.y + r.h + 30;
    this.arrow.setVisible(true).setPosition(ax, ay).setAngle(above ? 0 : 180);
    this.tweens.push(this.scene.tweens.add({ targets: this.g, alpha: 0.35, duration: 380, yoyo: true, repeat: -1 }));
    this.tweens.push(this.scene.tweens.add({ targets: this.arrow, y: ay + (above ? 6 : -6), duration: 300, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' }));
    return this;
  }

  hide(): this {
    this.stopTweens();
    this.g.clear().setVisible(false);
    this.arrow.setVisible(false);
    return this;
  }

  private stopTweens(): void {
    for (const t of this.tweens) t.remove();
    this.tweens = [];
  }

  destroy(): void {
    this.stopTweens();
    this.g.destroy();
    this.arrow.destroy();
  }
}

export class Guide {
  readonly dex: Phaser.GameObjects.Sprite;
  readonly bubble: Phaser.GameObjects.Graphics;
  readonly title: Phaser.GameObjects.Text;
  readonly text: Phaser.GameObjects.Text;
  readonly voice: GuideVoice;
  readonly highlight: Highlight;
  private area: Rect = { x: 0, y: 0, w: 10, h: 10 };
  private talkTimer: Phaser.Time.TimerEvent | null = null;
  private speaking = false;
  private dead = false;

  static preload(scene: Phaser.Scene): void { preloadDex(scene); }

  constructor(private scene: Phaser.Scene) {
    const cfg = guideConfig();
    const C = cfg.colors;
    const first = ensureDexAnims(scene);
    this.dex = scene.add.sprite(0, 0, first).setOrigin(0.5, 1).setDepth(10);
    this.bubble = scene.add.graphics().setDepth(10);
    this.title = cfg.text(scene, '', 16, C.yellow).setDepth(11);
    this.text = cfg.text(scene, '', cfg.minText, C.white).setDepth(11);
    if (cfg.isJa()) for (const o of [this.title, this.text]) o.setWordWrapCallback(jaWrapCallback);
    this.voice = new GuideVoice(scene, (on) => this.setTalking(on));
    this.highlight = new Highlight(scene, 60);
    this.idle();
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy());
  }

  /** Zona para Dex y su bocadillo: Dex abajo a la izquierda, el bocadillo a su derecha con el pico hacia la boca. */
  layout(r: Rect): void {
    this.area = r;
    if (this.dead) return;
    const pad = 6;
    const maxH = Math.min(r.h - pad * 2, 210);
    let s = Math.max(1, Math.floor((maxH / DEX_SPRITE.height) * 2) / 2);
    while (s > 1 && (DEX_SPRITE.height * s > maxH || DEX_SPRITE.width * s > r.w * 0.2)) s -= 0.5;
    this.dex.setScale(s);
    const dexW = Math.round(DEX_SPRITE.width * s);
    this.dex.setPosition(Math.round(r.x + pad + dexW / 2), Math.round(r.y + r.h - pad));
    const bx = Math.round(r.x + pad + dexW + 16);
    const bw = Math.round(r.x + r.w - bx);
    this.fitText(bw - 24, r.h - 4);
    const inner = (this.title.text ? this.title.height + 8 : 0) + this.text.height;
    const bh = Math.round(Math.min(r.h, Math.max(inner + 24, 60)));
    const by = Math.round(r.y + Math.max(0, (r.h - bh) / 2));
    this.drawBubble(bx, by, bw, bh, this.dex.y - DEX_SPRITE.height * s * 0.8);
    this.title.setPosition(bx + 12, by + 12);
    this.text.setPosition(bx + 12, by + 12 + (this.title.text ? this.title.height + 8 : 0));
  }

  private fitText(w: number, h: number): void {
    for (let px = 16; ; px--) {
      this.text.setFontSize(px).setLineSpacing(Math.round(px * 0.45)).setWordWrapWidth(Math.max(60, w), true);
      this.title.setWordWrapWidth(Math.max(60, w), true);
      if (px <= guideConfig().minText || (this.title.text ? this.title.height + 8 : 0) + this.text.height + 24 <= h) break;
    }
  }

  private drawBubble(x: number, y: number, w: number, h: number, tailY: number): void {
    const C = guideConfig().colors;
    const b = this.bubble.clear();
    b.fillStyle(C.bgN, 1).fillRect(x - 3, y - 3, w + 6, h + 6);
    b.fillStyle(C.borderN, 1).fillRect(x - 1, y - 1, w + 2, h + 2);
    b.fillStyle(C.panelN, 1).fillRect(x + 1, y + 1, w - 2, h - 2);
    // Pico hacia la boca de Dex (escalones de 4 px)
    const ty = Phaser.Math.Clamp(Math.round(tailY), y + 6, y + h - 18);
    for (let i = 0; i < 3; i++) b.fillStyle(C.borderN, 1).fillRect(x - 4 - i * 4, ty + i * 2, 6, 12 - i * 4);
    for (let i = 0; i < 2; i++) b.fillStyle(C.panelN, 1).fillRect(x - 2 - i * 4, ty + 2 + i * 2, 6, 8 - i * 4);
  }

  /** Dex dice la línea: subtítulos siempre; voz si hay pista, sonido y desbloqueo. */
  say(line: GuideLine): void {
    if (this.dead) return;
    this.title.setText(line.title ?? '');
    this.text.setText(line.text);
    this.layout(this.area);
    this.talkTimer?.remove();
    this.talkTimer = null;
    this.setTalking(false);
    const voiced = this.voice.play(line.voice ?? null);
    if (!voiced) {
      // Sin voz: Dex mueve la boca un rato proporcional al texto
      this.setTalking(true);
      this.talkTimer = this.scene.time.delayedCall(Math.min(6000, 900 + line.text.length * 45), () => this.setTalking(false));
    }
  }

  /** Resalta un rectángulo (coordenadas de pantalla) con marco y flecha; null lo quita. */
  point(r: Rect | null): void {
    if (r) this.highlight.show(r);
    else this.highlight.hide();
  }

  private setTalking(on: boolean): void {
    if (this.dead || this.speaking === on) return;
    this.speaking = on;
    if (on && this.scene.anims.exists(DEX_ANIM.talk)) this.dex.play(DEX_ANIM.talk);
    else this.idle();
  }

  private idle(): void {
    if (this.scene.anims.exists(DEX_ANIM.idle)) this.dex.play(DEX_ANIM.idle);
  }

  isTalking(): boolean { return this.speaking; }

  setVisible(v: boolean): void {
    for (const o of [this.dex, this.bubble, this.title, this.text]) o.setVisible(v);
  }

  bounds(): UiBound[] {
    const out = [textBound('guide-text', this.text)];
    if (this.title.text) out.push(textBound('guide-title', this.title));
    return out;
  }

  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    this.talkTimer?.remove();
    this.voice.destroy();
    this.highlight.destroy();
    for (const o of [this.dex, this.bubble, this.title, this.text]) o.destroy();
  }
}
