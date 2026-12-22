/**
 * F8.2: demos animadas del HOW TO PLAY. Cada paso enseña en el panel izquierdo exactamente lo que explica Dex, en el
 * motor (tweens y timers de Phaser sobre el arte real del juego). Bucle corto; `stop()` lo destruye todo (sin fugas).
 *
 *   const d = startDemo(scene, 'triage.2', { x, y, w, h });   // recolocar = stop() + startDemo() de nuevo
 *   d.stop();
 */
import Phaser from 'phaser';
import { overrideAsset } from '@/platform/Localize';
import { t } from '../i18n';
import { C, txt, type Rect } from '../ui';
import { ART, type ArtId } from '../lobby/widgets';
import { Highlight } from './Guide';

export type DemoId = 'triage.1' | 'triage.2' | 'triage.3' | 'campaign.1' | 'campaign.2' | 'campaign.3';

export const DEMO_ART: Record<DemoId, ArtId> = {
  'triage.1': 'triage', 'triage.2': 'triage2', 'triage.3': 'triage3',
  'campaign.1': 'campaign', 'campaign.2': 'campaign2', 'campaign.3': 'campaign3',
};

const ITEMS = ['keycard', 'floppy_disk', 'rubber_duck', 'energy_drink'] as const;
const itemKey = (n: string) => `guide-item-${n}`;
export const HAND = 'guide-hand';

export function preloadDemos(scene: Phaser.Scene): void {
  for (const n of ITEMS) if (!scene.textures.exists(itemKey(n))) scene.load.image(itemKey(n), overrideAsset(`assets/sprites/items/${n}.png`));
}

/** Mano píxel que señala (se genera una vez: celdas de 3 px, contorno oscuro y relleno claro). */
function ensureHand(scene: Phaser.Scene): void {
  if (scene.textures.exists(HAND)) return;
  const rows = [
    '...##.......',
    '..#oo#......',
    '..#oo#......',
    '..#oo###....',
    '..#oo#oo###.',
    '###oo#oo#oo#',
    '#oooooooooo#',
    '#oooooooooo#',
    '.#ooooooooo#',
    '.#ooooooooo#',
    '..#oooooooo#',
    '..#ooooooo#.',
    '...#oooooo#.',
    '...########.',
  ];
  const s = 3;
  const g = scene.make.graphics({}, false);
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === '#') g.fillStyle(C.bgN, 1).fillRect(x * s, y * s, s, s);
    else if (ch === 'o') g.fillStyle(0xf4f0ff, 1).fillRect(x * s, y * s, s, s);
  }));
  g.generateTexture(HAND, 12 * s, rows.length * s);
  g.destroy();
}

/**
 * `phase()`: momento de la vuelta (QA). Cada demo marca su momento clave (`KEY_PHASE`) para que el e2e capture lo que
 * explica el texto: campaign.1 «picked» (verbos en pantalla con uno elegido), triage.2 «hit», triage.3 «picked».
 */
export interface DemoHandle { id: DemoId; stop(): void; cycles(): number; phase(): string }
export const KEY_PHASE: Partial<Record<DemoId, string>> = { 'campaign.1': 'picked', 'triage.2': 'hit', 'triage.3': 'picked' };

/** Herramientas de una demo: todo lo que se crea pasa por aquí para poder pararlo entero. */
class Demo {
  readonly c: Phaser.GameObjects.Container;
  private maskG: Phaser.GameObjects.Graphics;
  private tweens: Phaser.Tweens.Tween[] = [];
  private timers: Phaser.Time.TimerEvent[] = [];
  private loop: Phaser.Time.TimerEvent | null = null;
  private hls: Highlight[] = [];
  private dead = false;
  n = 0;
  phase = 'start';

  constructor(readonly scene: Phaser.Scene, readonly r: Rect) {
    this.c = scene.add.container(r.x, r.y).setDepth(5);
    this.maskG = scene.make.graphics({}, false);
    this.maskG.fillStyle(0xffffff, 1).fillRect(r.x, r.y, r.w, r.h);
    this.c.setMask(this.maskG.createGeometryMask());
  }

  add<T extends Phaser.GameObjects.GameObject>(o: T): T { this.c.add(o); return o; }

  tw(cfg: Phaser.Types.Tweens.TweenBuilderConfig): void { if (!this.dead) this.tweens.push(this.scene.tweens.add(cfg)); }

  at(ms: number, fn: () => void): void { if (!this.dead) this.timers.push(this.scene.time.delayedCall(ms, () => { if (!this.dead) fn(); })); }

  /** Repite `cycle` cada `ms` (y la primera vez ya). Antes de cada vuelta se cancelan los tweens y timers de la anterior. */
  every(ms: number, cycle: () => void): void {
    const run = () => {
      this.clearRound();
      this.n++;
      this.phase = 'start';
      cycle();
    };
    run();
    this.loop = this.scene.time.addEvent({ delay: ms, loop: true, callback: run });
  }

  private clearRound(): void {
    for (const t of this.tweens) t.remove();
    for (const t of this.timers) t.remove();
    this.tweens = [];
    this.timers = [];
  }

  stop(): void {
    if (this.dead) return;
    this.dead = true;
    this.clearRound();
    this.loop?.remove();
    for (const hl of this.hls) hl.destroy();
    this.c.clearMask(true);
    this.c.destroy(true);
    this.maskG.destroy();
  }

  /** Fondo (arte real de la escena) que cubre el panel, con `zoom` extra para poder desplazarlo. */
  bg(art: ArtId, zoom = 1): Phaser.GameObjects.Image {
    const img = this.add(this.scene.add.image(this.r.w / 2, this.r.h / 2, ART[art].key));
    const s = Math.max(this.r.w / (img.width || 1), this.r.h / (img.height || 1)) * zoom;
    return img.setScale(s);
  }

  highlight(): Highlight {
    const hl = new Highlight(this.scene, 30);
    hl.objects.forEach((o) => this.c.add(o));
    this.hls.push(hl);
    return hl;
  }

  hand(): Phaser.GameObjects.Image {
    return this.add(this.scene.add.image(-100, -100, HAND).setOrigin(0.3, 0.02));
  }

  /** Anillo de acierto que se expande y se desvanece, con «+n» que sube. */
  hit(x: number, y: number, label?: string): void {
    const ring = this.add(this.scene.add.graphics());
    ring.setPosition(x, y);
    const st = { r: 6, a: 1 };
    const draw = () => ring.clear().lineStyle(5, C.bgN, st.a * 0.8).strokeCircle(0, 0, st.r + 2).lineStyle(3, C.greenN, st.a).strokeCircle(0, 0, st.r);
    draw();
    this.tw({ targets: st, r: 34, a: 0, duration: 750, ease: 'Cubic.easeOut', onUpdate: draw, onComplete: () => ring.destroy() });
    if (label) {
      const tx = this.add(txt(this.scene, label, 16, C.green, 'center').setOrigin(0.5, 1).setPosition(x, y - 18).setStroke(C.bg, 4));
      this.tw({ targets: tx, y: y - 52, alpha: 0, delay: 250, duration: 900, onComplete: () => tx.destroy() });
    }
  }

  /** Pulsación de la mano (se encoge y vuelve). */
  press(hand: Phaser.GameObjects.Image, delay = 0): void {
    this.tw({ targets: hand, scale: 0.8, duration: 110, yoyo: true, delay });
  }

  /** La mano siempre encima de lo demás. */
  front(o: Phaser.GameObjects.GameObject): void { this.c.bringToTop(o); }
}

function panel(d: Demo, x: number, y: number, w: number, h: number, stroke = C.borderN): Phaser.GameObjects.Rectangle {
  return d.add(d.scene.add.rectangle(x, y, w, h, C.panelN, 0.94).setOrigin(0, 0).setStrokeStyle(2, stroke));
}

function fit(o: Phaser.GameObjects.Text, maxW: number): Phaser.GameObjects.Text {
  let px = parseFloat(String(o.style.fontSize)) || 14;
  while (o.width > maxW && px > 8) o.setFontSize(--px);
  return o;
}

// ───────────────────────────── Triage ─────────────────────────────

/** Paso 1: el reloj del turno baja, la barra de rapidez se vacía y los pacientes van pasando (1/12 → 2/12 …). */
function triage1(d: Demo): void {
  const { w, h } = d.r;
  d.bg('triage');
  const hudH = Math.max(36, Math.round(h * 0.16));
  d.add(d.scene.add.rectangle(0, 0, w, hudH, C.bgN, 0.9).setOrigin(0, 0));
  const timer = d.add(txt(d.scene, '0:30', 16, C.yellow).setOrigin(0, 0.5).setPosition(12, hudH / 2));
  const prog = d.add(txt(d.scene, '1/12', 14, C.white, 'right').setOrigin(1, 0.5).setPosition(w - 12, hudH / 2));
  const barW = w - 24;
  d.add(d.scene.add.rectangle(12, hudH + 6, barW, 8, 0x2a2450).setOrigin(0, 0).setStrokeStyle(1, C.bgN));
  const bar = d.add(d.scene.add.rectangle(12, hudH + 6, barW, 8, C.greenN).setOrigin(0, 0));
  const hl = d.highlight();
  const cardW = Math.min(170, Math.round(w * 0.5));
  const cardH = Math.max(46, Math.round(h * 0.22));
  const cardY = Math.round(h * 0.5);
  const card = d.add(d.scene.add.container(w + 20, cardY));
  card.add(d.scene.add.rectangle(0, 0, cardW, cardH, C.panelN, 0.95).setOrigin(0, 0).setStrokeStyle(2, C.borderN));
  card.add(fit(txt(d.scene, t('triage.patientSays'), 14, C.yellow, 'center').setOrigin(0.5, 0.5).setPosition(cardW / 2, cardH / 2), cardW - 12));
  const state = { s: 30 };
  d.every(5400, () => {
    state.s = 30;
    let p = 1;
    timer.setText('0:30').setColor(C.yellow).setAlpha(1);
    prog.setText('1/12');
    bar.setSize(barW, 8).setFillStyle(C.greenN);
    hl.show({ x: 6, y: 5, w: Math.max(64, timer.width + 14), h: hudH - 10 });
    d.tw({
      targets: state, s: 0, duration: 5000, onUpdate: () => {
        const s = Math.ceil(state.s);
        timer.setText(`0:${String(s).padStart(2, '0')}`).setColor(s <= 10 ? C.red : C.yellow);
        timer.setAlpha(s <= 10 && Math.floor(state.s * 3) % 2 ? 0.4 : 1);
        const f = state.s / 30;
        bar.setSize(Math.max(0, barW * f), 8).setFillStyle(f > 0.5 ? C.greenN : f > 0.2 ? C.yellowN : C.redN);
      },
    });
    const patient = (k: number) => {
      d.at(k, () => {
        card.setX(w + 20);
        d.tw({ targets: card, x: Math.round(w / 2 - cardW / 2), duration: 350, ease: 'Back.easeOut' });
      });
      d.at(k + 900, () => {
        d.hit(w / 2, cardY + cardH / 2, '+100');
        p++;
        prog.setText(`${p}/12`);
      });
      d.at(k + 1250, () => d.tw({ targets: card, x: -cardW - 20, duration: 300, ease: 'Cubic.easeIn' }));
    };
    patient(150);
    patient(1750);
    patient(3350);
  });
}

/** Paso 2: tarjeta FIND THIS SAMPLE resaltada; la mano arrastra para mirar la sala y toca el sitio correcto. */
function triage2(d: Demo): void {
  const { w, h } = d.r;
  const img = d.bg('triage2', 1.5);
  const panX = (img.displayWidth - w) / 2;
  // Objetivo: un punto del fondo (fracción de la imagen); el recorte de la tarjeta sale de ahí
  const fx = 0.74;
  const fy = 0.5;
  const cardW = Math.min(170, Math.round(w * 0.46));
  const cardH = Math.round(Math.min(h * 0.46, cardW * 0.85));
  const card = panel(d, 8, 8, cardW, cardH, C.yellowN);
  const title = d.add(fit(txt(d.scene, t('triage.findSample'), 14, C.yellow).setPosition(14, 13), cardW - 12));
  const box = { x: 14, y: 14 + title.height + 6, w: cardW - 12, h: Math.max(20, cardH - title.height - 26) };
  const thumb = d.add(d.scene.add.image(0, 0, img.texture.key).setOrigin(0, 0));
  const fw = img.width;
  const fh = img.height;
  const cw = fw * 0.14;
  const ch = cw * (box.h / box.w);
  const cx = fw * fx - cw / 2;
  const cy = fh * fy - ch / 2;
  const ts = box.w / cw;
  thumb.setScale(ts).setCrop(cx, cy, cw, ch).setPosition(box.x - cx * ts, box.y - cy * ts);
  const hl = d.highlight();
  const hand = d.hand();
  const targetAt = () => ({ x: img.x - img.displayWidth / 2 + fx * img.displayWidth, y: img.y - img.displayHeight / 2 + fy * img.displayHeight });
  d.every(5800, () => {
    img.setX(w / 2 + panX * 0.9);
    card.setStrokeStyle(2, C.yellowN);
    hand.setPosition(w * 0.55, h * 0.75).setAlpha(0).setScale(1);
    hl.show({ x: 8, y: 8, w: cardW, h: cardH });
    // 1) la tarjeta (1,3 s)  2) arrastre a la izquierda: la sala se desplaza con la mano  3) toque en el sitio
    d.at(1300, () => { hl.hide(); d.tw({ targets: hand, alpha: 1, duration: 200 }); });
    d.at(1550, () => {
      d.press(hand);
      d.tw({ targets: hand, x: w * 0.15, duration: 1100, delay: 150, ease: 'Sine.easeInOut' });
      d.tw({ targets: img, x: w / 2 - panX * 0.5, duration: 1100, delay: 150, ease: 'Sine.easeInOut' });
    });
    d.at(3000, () => {
      const p = targetAt();
      d.tw({ targets: hand, x: p.x, y: p.y, duration: 650, ease: 'Sine.easeInOut' });
    });
    d.at(3750, () => {
      const p = targetAt();
      d.press(hand);
      d.hit(p.x, p.y, '+100');
      card.setStrokeStyle(3, C.greenN);
      d.phase = 'hit';
    });
    d.at(5200, () => { d.phase = 'end'; d.tw({ targets: hand, alpha: 0, duration: 250 }); });
  });
}

/** Paso 3: RELAPSE: Chad habla, tres curas; la mano elige la buena, se pone verde y sube la racha. */
function triage3(d: Demo): void {
  const { w, h } = d.r;
  d.bg('triage3');
  d.add(d.scene.add.rectangle(0, 0, w, h, C.bgN, 0.55).setOrigin(0, 0));
  const head = d.add(fit(txt(d.scene, t('howto.triage.3.title'), 18, C.red, 'center').setOrigin(0.5, 0).setPosition(w / 2, 8).setStroke(C.bg, 4), w - 16));
  const chad = d.add(fit(txt(d.scene, t('triage.chadSays'), 14, C.lilac, 'center').setOrigin(0.5, 0).setPosition(w / 2, head.y + head.height + 4), w - 16));
  const top = chad.y + chad.height + 8;
  const bw = Math.min(w - 24, 300);
  const gap = 6;
  const bh = Math.max(28, Math.min(44, (h - top - 30 - gap * 2) / 3));
  const opts = [1, 2, 3].map((i, k) => {
    const y = top + k * (bh + gap);
    const bg = d.add(d.scene.add.rectangle(w / 2 - bw / 2, y, bw, bh, C.panel2N).setOrigin(0, 0).setStrokeStyle(2, C.borderN));
    const label = d.add(fit(txt(d.scene, t(`howto.demo.opt${i}`), 14, C.yellow, 'center').setOrigin(0.5, 0.5).setPosition(w / 2, y + bh / 2), bw - 12));
    return { bg, label };
  });
  const streak = d.add(txt(d.scene, 'x1.5', 18, C.yellow, 'center').setOrigin(0.5, 0.5).setStroke(C.bg, 4));
  const hand = d.hand();
  const good = 1;
  d.every(4600, () => {
    opts.forEach((o) => { o.bg.setFillStyle(C.panel2N).setStrokeStyle(2, C.borderN); o.label.setAlpha(1); });
    head.setScale(1.5).setAlpha(0);
    d.tw({ targets: head, scale: 1, alpha: 1, duration: 350, ease: 'Back.easeOut' });
    streak.setAlpha(0).setPosition(w / 2, Math.min(h - 16, top + 3 * (bh + gap) + 12)).setScale(0.6);
    hand.setPosition(w * 0.85, h + 20).setAlpha(1).setScale(1);
    const o = opts[good];
    d.at(700, () => d.tw({ targets: hand, x: w / 2 + bw * 0.2, y: o.bg.y + bh / 2, duration: 700, ease: 'Sine.easeInOut' }));
    d.at(1550, () => {
      d.press(hand);
      o.bg.setFillStyle(0x1f4a2c).setStrokeStyle(3, C.greenN);
      opts.forEach((x, k) => { if (k !== good) x.label.setAlpha(0.35); });
      d.hit(w / 2 + bw * 0.2, o.bg.y + bh / 2);
      d.phase = 'picked';
    });
    d.at(1900, () => d.tw({ targets: streak, alpha: 1, scale: 1.2, duration: 300, ease: 'Back.easeOut', yoyo: true, hold: 900 }));
    d.at(3900, () => d.tw({ targets: hand, alpha: 0, duration: 250 }));
  });
}

// ───────────────────────────── Campaign ─────────────────────────────

/** Paso 1: tocar algo de la escena abre los verbos (LOOK/USE/TALK/TAKE); la mano elige uno. */
function campaign1(d: Demo): void {
  const { w, h } = d.r;
  d.bg('campaign');
  const px = w * 0.6;
  const py = h * 0.55;
  const verbs = ['look', 'use', 'talk', 'take'];
  const vw = Math.min(100, Math.round(w * 0.3));
  const vh = 30;
  const offs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const boxes = verbs.map((v, i) => {
    const [ox, oy] = offs[i];
    const x = Phaser.Math.Clamp(px + ox * (vw * 0.8) - vw / 2, 4, w - vw - 4);
    const y = Phaser.Math.Clamp(py + oy * (vh + 10) - vh / 2, 4, h - vh - 4);
    const bg = d.add(d.scene.add.rectangle(x, y, vw, vh, C.panelN, 0.95).setOrigin(0, 0).setStrokeStyle(2, C.borderN));
    const label = d.add(fit(txt(d.scene, t(`howto.demo.${v}`), 14, C.yellow, 'center').setOrigin(0.5, 0.5).setPosition(x + vw / 2, y + vh / 2), vw - 8));
    return { bg, label };
  });
  const hand = d.hand();
  // Vuelta de 4,8 s: el menú de verbos está en pantalla de ~0,7 s a ~4,5 s (≈ 80 %) y LOOK resaltado desde 1,75 s (≈ 55 %)
  d.every(4800, () => {
    boxes.forEach((b) => { b.bg.setAlpha(0).setScale(1).setFillStyle(C.panelN, 0.95).setStrokeStyle(2, C.borderN); b.label.setAlpha(0).setScale(1).setColor(C.yellow); });
    hand.setPosition(px - w * 0.18, py + h * 0.25).setAlpha(1).setScale(1);
    d.at(100, () => d.tw({ targets: hand, x: px, y: py, duration: 450, ease: 'Sine.easeInOut' }));
    d.at(600, () => {
      d.press(hand);
      d.hit(px, py);
      d.phase = 'verbs';
      boxes.forEach((b, i) => d.tw({ targets: [b.bg, b.label], alpha: 1, duration: 160, delay: 40 + i * 50 }));
    });
    // Elige LOOK (arriba)
    d.at(1250, () => d.tw({ targets: hand, x: boxes[0].label.x, y: boxes[0].label.y, duration: 450, ease: 'Sine.easeInOut' }));
    d.at(1750, () => {
      d.press(hand);
      boxes[0].bg.setFillStyle(0x3a2f7a, 1).setStrokeStyle(3, C.yellowN);
      boxes[0].label.setColor(C.white);
      boxes.forEach((b, i) => { if (i) { b.bg.setAlpha(0.6); b.label.setAlpha(0.5); } });
      d.phase = 'picked';
      d.tw({ targets: boxes[0].label, scale: 1.15, duration: 380, yoyo: true, repeat: 2, ease: 'Sine.easeInOut' });
    });
    d.at(4250, () => { d.phase = 'end'; boxes.forEach((b) => d.tw({ targets: [b.bg, b.label], alpha: 0, duration: 250 })); });
  });
}

/** Paso 2: el cajón de inventario sube; la mano arrastra un objeto a la escena y lo usa. */
function campaign2(d: Demo): void {
  const { w, h } = d.r;
  d.bg('campaign2');
  const dh = Math.round(Math.max(60, Math.min(84, h * 0.32)));
  const drawer = d.add(d.scene.add.container(0, h));
  drawer.add(d.scene.add.rectangle(0, 0, w, dh, C.panelN, 0.97).setOrigin(0, 0).setStrokeStyle(2, C.borderN));
  drawer.add(d.scene.add.rectangle(w / 2 - 20, 5, 40, 5, 0x8078b0).setOrigin(0, 0));
  const slot = Math.round(Math.min(dh - 22, (w - 24) / 4 - 8));
  const icons = ITEMS.map((n, i) => {
    const sx = 12 + i * (slot + 8);
    drawer.add(d.scene.add.rectangle(sx, 15, slot, slot, C.panel2N).setOrigin(0, 0).setStrokeStyle(2, C.borderN));
    const im = d.scene.add.image(sx + slot / 2, 15 + slot / 2, d.scene.textures.exists(itemKey(n)) ? itemKey(n) : HAND);
    im.setScale(Math.min((slot - 8) / (im.width || 1), (slot - 8) / (im.height || 1)));
    drawer.add(im);
    return im;
  });
  const fly = d.add(d.scene.add.image(0, 0, icons[0].texture.key).setScale(icons[0].scale));
  const hl = d.highlight();
  const hand = d.hand();
  const tx = w * 0.55;
  const ty = h * 0.36;
  d.every(5400, () => {
    drawer.setY(h);
    fly.setVisible(false).setAlpha(1).setScale(icons[0].scale);
    icons[0].setAlpha(1);
    hl.hide();
    hand.setPosition(w / 2, h - 6).setAlpha(1).setScale(1);
    // 1) desliza hacia arriba: el cajón sube con la mano
    d.at(300, () => {
      d.press(hand);
      d.tw({ targets: hand, y: h - dh + 8, duration: 650, ease: 'Sine.easeOut' });
      d.tw({ targets: drawer, y: h - dh, duration: 650, ease: 'Sine.easeOut' });
    });
    d.at(1050, () => hl.show({ x: 4, y: h - dh + 3, w: w - 8, h: dh - 7 }));
    // 2) coge el primer objeto y lo arrastra a la escena
    const ix = icons[0].x;
    const iy = h - dh + icons[0].y;
    d.at(2000, () => { hl.hide(); d.tw({ targets: hand, x: ix, y: iy, duration: 450, ease: 'Sine.easeInOut' }); });
    d.at(2550, () => {
      d.press(hand);
      icons[0].setAlpha(0.3);
      fly.setPosition(ix, iy).setVisible(true);
      d.tw({ targets: [hand, fly], x: tx, y: ty, duration: 900, delay: 150, ease: 'Sine.easeInOut' });
    });
    d.at(3700, () => { d.hit(tx, ty, '!'); d.tw({ targets: fly, alpha: 0, scale: fly.scale * 1.6, duration: 400 }); });
    d.at(4500, () => {
      d.tw({ targets: drawer, y: h, duration: 400 });
      d.tw({ targets: hand, alpha: 0, duration: 300 });
    });
  });
}

/** Paso 3: caso resuelto; las tres estrellas se encienden una a una. */
function campaign3(d: Demo): void {
  const { w, h } = d.r;
  d.bg('campaign3');
  d.add(d.scene.add.rectangle(0, 0, w, h, C.bgN, 0.5).setOrigin(0, 0));
  const head = d.add(fit(txt(d.scene, t('howto.demo.solved'), 16, C.yellow, 'center').setOrigin(0.5, 0).setPosition(w / 2, h * 0.14).setStroke(C.bg, 4), w - 16));
  const size = Math.round(Math.min(56, w / 5, h * 0.3));
  const cy = Math.max(head.y + head.height + size * 0.75, h * 0.55);
  const star = (filled: boolean) => {
    const g = d.scene.add.graphics();
    const pts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = ((i % 2 ? 0.42 : 1) * size) / 2;
      pts.push(new Phaser.Math.Vector2(Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r)));
    }
    g.fillStyle(C.bgN, 1).fillPoints(pts.map((p) => new Phaser.Math.Vector2(p.x * 1.2, p.y * 1.2 + 1)), true);
    g.fillStyle(filled ? C.yellowN : 0x2a2450, 1).fillPoints(pts, true);
    return g;
  };
  const xs = [-1, 0, 1].map((k) => w / 2 + k * size * 1.3);
  xs.forEach((x) => d.add(star(false).setPosition(x, cy)));
  const full = xs.map((x) => d.add(star(true).setPosition(x, cy)));
  d.every(4400, () => {
    full.forEach((s) => s.setScale(0).setAlpha(1));
    head.setAlpha(0);
    d.tw({ targets: head, alpha: 1, duration: 300 });
    full.forEach((s, i) => d.at(700 + i * 650, () => {
      d.tw({ targets: s, scale: 1, duration: 380, ease: 'Back.easeOut' });
      d.hit(s.x, s.y);
    }));
    d.at(3500, () => d.tw({ targets: full, alpha: 0, duration: 400 }));
  });
}

const BUILDERS: Record<DemoId, (d: Demo) => void> = {
  'triage.1': triage1, 'triage.2': triage2, 'triage.3': triage3,
  'campaign.1': campaign1, 'campaign.2': campaign2, 'campaign.3': campaign3,
};

export function startDemo(scene: Phaser.Scene, id: DemoId, r: Rect): DemoHandle {
  ensureHand(scene);
  const d = new Demo(scene, { x: Math.round(r.x), y: Math.round(r.y), w: Math.max(40, Math.round(r.w)), h: Math.max(40, Math.round(r.h)) });
  BUILDERS[id](d);
  return { id, stop: () => d.stop(), cycles: () => d.n, phase: () => d.phase };
}
