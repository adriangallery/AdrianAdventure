/**
 * F10.5b (plan FUNTICO_ADVENTURE, cierra F8.4): tutorial de los iconos del HUD de la aventura (arriba a la izquierda:
 * disquete = guardar y ajustes, trofeo = logros, móvil = notas) con Dex, común a los dos builds (vive en UIScene).
 *
 * - La primera vez que el HUD queda libre (sin cinemática, diálogo ni script: `ready()`), Dex resalta cada icono con
 *   marco + flecha y lo cuenta en su bocadillo (subtítulos siempre; voz en en/es/ja si hay sonido). El último paso
 *   insiste en que las NOTAS guardan las pistas.
 * - «Saltar» lo quita en esta sesión; «No volver a mostrar» y terminarlo lo apuntan en localStorage (HUD_TUTORIAL_KEY).
 * - Repetible desde Ajustes (menú del disquete): `scene.events.emit(HUD_TUTORIAL_REPLAY)`.
 * - `hudPress()`: tooltip de cada icono al pasar el ratón (escritorio) y con pulsación larga (táctil; el toque corto
 *   abre como siempre, al soltar).
 * - Con navegador automatizado (`navigator.webdriver`) no sale solo, para no tapar los e2e de siempre, salvo
 *   `?hudtutorial=1`. QA: `window.__hudTutorial`.
 * Textos con `localize(…, 'ui')` (catálogo común src/i18n/adventure/; los saca scripts/i18n/i18n-extract.mjs).
 * Voces: assets/audio/hud/<lang>/hud_<n>.mp3 (scripts/funtico/howto-voices.mjs --set hud).
 */
import Phaser from 'phaser';
import { localize } from '@/platform/Localize';
import { getLang } from '@/i18n/core';
import { Guide, type Rect } from './guide/Guide';
import { guideConfig } from './guide/config';
import { deviceCanHover, hoverApplies } from './hover';

export const HUD_TUTORIAL_KEY = 'adrian_adventure_hud_tutorial_done';
export const HUD_TUTORIAL_REPLAY = 'hud-tutorial:replay';
export type HudIconId = 'save' | 'badges' | 'notes' | 'audio';

const LONG_PRESS_MS = 450;
/** Tooltip de la pulsación larga: se va solo a este tiempo de soltar (suelte donde suelte el dedo). */
const TIP_HIDE_MS = 1400;
const READY_MS = 1200;
const DEPTH = 1000;

interface Step { id: HudIconId; title: () => string; body: () => string }

/** Orden y textos de los pasos (el script de voces lee los `body` en inglés de aquí, en este orden). */
export const HUD_STEPS: Step[] = [
  { id: 'save', title: () => localize('SAVE', 'ui'), body: () => localize('The floppy saves your game. Settings live here too.', 'ui') },
  { id: 'badges', title: () => localize('ACHIEVEMENTS', 'ui'), body: () => localize('The trophy shows your achievements.', 'ui') },
  { id: 'notes', title: () => localize('NOTES', 'ui'), body: () => localize('My phone keeps the NOTES: every clue goes there. Stuck? Read them!', 'ui') },
];

export const HUD_TIPS: Record<HudIconId, () => string> = {
  save: () => localize('Save / Settings', 'ui'),
  badges: () => localize('Achievements', 'ui'),
  notes: () => localize('Notes (clues)', 'ui'),
  audio: () => localize('Sound', 'ui'),
};

export function hudVoice(n: number, lang: string = getLang()): { key: string; url: string } {
  return { key: `hud-${lang}-${n}`, url: `assets/audio/hud/${lang}/hud_${n}.mp3` };
}

function store(): Storage | null { try { return localStorage; } catch { return null; } }
export function hudTutorialDone(): boolean { return store()?.getItem(HUD_TUTORIAL_KEY) === '1'; }

function forcedByUrl(): boolean {
  try { return new URLSearchParams(location.search).get('hudtutorial') === '1'; } catch { return false; }
}
function automated(): boolean {
  try { return navigator.webdriver === true; } catch { return false; }
}

/** Texto de la paleta de la guía con fondo (tooltip y botones). */
function label(scene: Phaser.Scene, s: string, px: number, color: string): Phaser.GameObjects.Text {
  return guideConfig().text(scene, s, px, color).setScrollFactor(0).setOrigin(0.5);
}

// ─── Tooltip (hover de escritorio y pulsación larga en táctil) ────────────────────────────────────────────────────

interface TipState { text: string | null; id: HudIconId | null }
const tips = new WeakMap<Phaser.Scene, { box: Phaser.GameObjects.Container; st: TipState }>();

function tipOf(scene: Phaser.Scene) {
  let t = tips.get(scene);
  if (!t || !t.box.active) {
    const box = scene.add.container(0, 0).setDepth(DEPTH + 40).setScrollFactor(0).setVisible(false);
    t = { box, st: { text: null, id: null } };
    tips.set(scene, t);
  }
  return t;
}

export function showHudTip(scene: Phaser.Scene, id: HudIconId, r: Rect): void {
  const t = tipOf(scene);
  const C = guideConfig().colors;
  t.box.removeAll(true);
  const txt = label(scene, HUD_TIPS[id](), guideConfig().minText, C.white).setOrigin(0, 0);
  const w = Math.ceil(txt.width) + 16;
  const h = Math.ceil(txt.height) + 12;
  const bg = scene.add.rectangle(0, 0, w, h, C.panelN, 0.95).setOrigin(0, 0).setStrokeStyle(2, C.yellowN, 1);
  txt.setPosition(8, 6);
  t.box.add([bg, txt]);
  const W = scene.scale.width;
  const x = Phaser.Math.Clamp(Math.round(r.x + r.w / 2 - w / 2), 4, Math.max(4, W - w - 4));
  t.box.setPosition(x, Math.round(r.y + r.h + 10)).setVisible(true);
  t.st = { text: txt.text, id };
}

export function hideHudTip(scene: Phaser.Scene): void {
  const t = tips.get(scene);
  if (!t || !t.box.active) return;
  t.box.setVisible(false);
  t.st = { text: null, id: null };
}

/**
 * Pulsación de un icono del HUD: ratón = abre al pulsar (como siempre) y tooltip al pasar por encima; táctil = abre al
 * soltar si fue un toque corto, y con pulsación larga enseña el tooltip en vez de abrir.
 */
export function hudPress(obj: Phaser.GameObjects.Rectangle, id: HudIconId, onTap: () => void): void {
  const scene = obj.scene;
  const canHover = deviceCanHover();
  let timer: Phaser.Time.TimerEvent | null = null;
  let hideTimer: Phaser.Time.TimerEvent | null = null;
  let pressing = false;
  let long = false;
  const rect = (): Rect => { const b = obj.getBounds(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
  const cancel = () => { timer?.remove(); timer = null; pressing = false; };
  const stopHide = () => { hideTimer?.remove(); hideTimer = null; };
  // El tooltip de la pulsación larga se va a TIP_HIDE_MS de soltar, aunque el dedo se suelte fuera del icono
  const hideLater = () => {
    stopHide();
    hideTimer = scene.time.delayedCall(TIP_HIDE_MS, () => { hideTimer = null; long = false; hideHudTip(scene); });
  };
  obj.on('pointerover', (p: Phaser.Input.Pointer) => { if (hoverApplies(p, canHover)) { stopHide(); showHudTip(scene, id, rect()); } });
  obj.on('pointerout', () => { cancel(); if (!long) hideHudTip(scene); });
  obj.on('pointerdown', (p: Phaser.Input.Pointer) => {
    if (!p.wasTouch) { stopHide(); hideHudTip(scene); onTap(); return; }
    cancel();
    stopHide();
    pressing = true;
    long = false;
    timer = scene.time.delayedCall(LONG_PRESS_MS, () => {
      timer = null;
      long = true;
      showHudTip(scene, id, rect());
      scene.input.once(Phaser.Input.Events.POINTER_UP, hideLater);
    });
  });
  obj.on('pointerup', (p: Phaser.Input.Pointer) => {
    if (!p.wasTouch || !pressing) return;
    const wasLong = long;
    cancel();
    if (wasLong) { hideLater(); return; }
    onTap();
  });
  obj.once(Phaser.GameObjects.Events.DESTROY, () => { cancel(); stopHide(); scene.input?.off(Phaser.Input.Events.POINTER_UP, hideLater); });
}

// ─── Tutorial ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface HudTutorialDeps {
  /** Rectángulo (px de pantalla) de cada icono, o null si no está. */
  target: (id: HudIconId) => Rect | null;
  /** ¿El HUD está libre (nada en marcha ni ningún panel abierto)? */
  ready: () => boolean;
  /** Borde de arriba (px) del panel de verbos: los botones del tutorial no bajan de ahí. Sin él, el alto de la pantalla. */
  floor?: () => number;
}

/** Juegos con el tutorial abierto: lo que vive debajo (p. ej. «Connect») no responde mientras tanto. */
const openIn = new WeakSet<Phaser.Game>();
export function hudTutorialOpen(scene: Phaser.Scene): boolean { return openIn.has(scene.game); }

interface BtnDef { id: 'next' | 'skip' | 'never'; text: string; run: () => void }

export class HudTutorial {
  private guide: Guide | null = null;
  private blocker: Phaser.GameObjects.Rectangle | null = null;
  private buttons: Array<{ id: string; c: Phaser.GameObjects.Container; r: Rect }> = [];
  private step = -1;
  private loading = false;
  private readySince = 0;
  private dead = false;
  private static skippedThisSession = new WeakSet<Phaser.Game>();
  /** Teclado mientras está abierto: Esc = «Saltar»; ninguna otra tecla (J, verbos, Tab…) llega al juego de debajo. */
  private readonly onKey = (e: KeyboardEvent): void => {
    if (!this.active()) return;
    e.stopImmediatePropagation();
    if (e.type === 'keydown' && (e.key === 'Escape' || e.key === 'Esc')) { e.preventDefault(); if (!e.repeat) this.skip(); }
  };

  constructor(private scene: Phaser.Scene, private deps: HudTutorialDeps) {
    const auto = !hudTutorialDone() && (!automated() || forcedByUrl());
    if (auto) {
      const ev = scene.time.addEvent({
        delay: 200, loop: true, callback: () => {
          if (this.active() || this.loading || hudTutorialDone() || HudTutorial.skippedThisSession.has(scene.game)) { this.readySince = 0; if (!this.active() && !this.loading) ev.remove(); return; }
          if (!deps.ready()) { this.readySince = 0; return; }
          if (!this.readySince) this.readySince = scene.time.now;
          if (scene.time.now - this.readySince >= READY_MS) { ev.remove(); this.start(); }
        },
      });
    }
    scene.events.on(HUD_TUTORIAL_REPLAY, this.onReplay, this);
    scene.scale.on('resize', this.layout, this);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy());
    (window as unknown as { __hudTutorial?: unknown }).__hudTutorial = {
      state: () => this.state(),
      start: () => this.start(),
      reset: () => { store()?.removeItem(HUD_TUTORIAL_KEY); HudTutorial.skippedThisSession.delete(scene.game); },
    };
  }

  private onReplay(): void { this.start(); }

  active(): boolean { return this.step >= 0; }

  /** Arranca (o vuelve a arrancar desde Ajustes) desde el primer icono. */
  start(): void {
    if (this.dead || this.active() || this.loading) return;
    this.loading = true;
    Guide.preload(this.scene);
    const go = () => {
      this.loading = false;
      if (this.dead) return;
      this.open();
    };
    if (this.scene.load.list.size > 0 || this.scene.load.inflight.size > 0) {
      this.scene.load.once(Phaser.Loader.Events.COMPLETE, go);
      if (!this.scene.load.isLoading()) this.scene.load.start();
    } else go();
  }

  private open(): void {
    const s = this.scene;
    hideHudTip(s);
    this.blocker = s.add.rectangle(0, 0, s.scale.width, s.scale.height, 0x000000, 0.35).setOrigin(0, 0)
      .setScrollFactor(0).setDepth(DEPTH).setInteractive();
    const g = this.guide = new Guide(s);
    for (const o of [g.dex, g.bubble, g.title, g.text]) o.setScrollFactor(0).setDepth(DEPTH + 2 + (o === g.title || o === g.text ? 1 : 0));
    g.highlight.objects.forEach((o, i) => (o as Phaser.GameObjects.Graphics).setScrollFactor(0).setDepth(DEPTH + 10 + i));
    this.step = 0;
    openIn.add(s.game);
    window.addEventListener('keydown', this.onKey, true);
    window.addEventListener('keyup', this.onKey, true);
    this.show();
  }

  /** «Saltar» (y Esc): fuera en esta sesión, sin apuntarlo. */
  private skip(): void {
    HudTutorial.skippedThisSession.add(this.scene.game);
    this.close(false);
  }

  private show(): void {
    if (!this.guide) return;
    const st = HUD_STEPS[this.step];
    this.buildButtons();
    this.layout();
    this.guide.say({ title: st.title(), text: st.body(), voice: hudVoice(this.step + 1) });
  }

  private buildButtons(): void {
    for (const b of this.buttons) b.c.destroy();
    this.buttons = [];
    const last = this.step === HUD_STEPS.length - 1;
    const defs: BtnDef[] = [
      { id: 'skip', text: localize('Skip', 'ui'), run: () => this.skip() },
      { id: 'never', text: localize('Don\'t show again', 'ui'), run: () => this.close(true) },
      { id: 'next', text: last ? localize('Got it', 'ui') : localize('Next', 'ui'), run: () => this.next() },
    ];
    const C = guideConfig().colors;
    for (const d of defs) {
      const primary = d.id === 'next';
      const c = this.scene.add.container(0, 0).setScrollFactor(0).setDepth(DEPTH + 5);
      const bg = this.scene.add.rectangle(0, 0, 10, 44, primary ? C.yellowN : C.panelN, 1).setOrigin(0, 0)
        .setStrokeStyle(2, primary ? C.bgN : C.borderN, 1);
      const t = label(this.scene, d.text, guideConfig().minText, primary ? '#08080f' : C.white);
      c.add([bg, t]);
      bg.setInteractive({ useHandCursor: true }).setData('hover', true);
      bg.on('pointerup', () => d.run());
      this.buttons.push({ id: d.id, c, r: { x: 0, y: 0, w: 10, h: 44 } });
    }
  }

  /** Dex y el bocadillo debajo de los iconos (la flecha apunta hacia arriba) y los botones debajo. */
  private layout(): void {
    if (!this.guide || this.step < 0) return;
    const s = this.scene;
    const W = s.scale.width;
    const H = s.scale.height;
    this.blocker?.setSize(W, H);
    if (this.blocker?.input?.hitArea) (this.blocker.input.hitArea as Phaser.Geom.Rectangle).setSize(W, H);
    const pad = 8;
    const wide = W >= 600;
    const btnH = 44;
    const top = 92;
    // Los botones no bajan del borde de arriba del panel de verbos (en 844x390 la fila de botones caía encima)
    const floor = Math.min(H, this.deps.floor?.() ?? H);
    const areaW = Math.min(W - pad * 2, 760);
    const ax = Math.round((W - areaW) / 2);
    const n = this.buttons.length;
    const colH = n * btnH + (n - 1) * 6;
    // Horizontal bajo: si bocadillo (≥ 120) + fila de botones no caben sobre el panel, columna de botones a la derecha
    const side = wide && top + 120 + pad + btnH > floor - pad;
    const rows = wide && !side ? 1 : n;
    const btnsH = rows * btnH + (rows - 1) * 6;
    let order: typeof this.buttons;
    let place: (i: number) => Rect;
    if (side) {
      const bw = Math.min(240, Math.floor(areaW * 0.3));
      const gw = areaW - bw - pad;
      const areaH = Math.max(colH, Math.min(220, floor - pad - top));
      this.guide.layout({ x: ax, y: top, w: gw, h: areaH });
      order = [...this.buttons].reverse(); // «Siguiente» arriba
      place = (i) => ({ x: ax + gw + pad, y: top + i * (btnH + 6), w: bw, h: btnH });
    } else {
      const areaH = Math.max(120, Math.min(220, floor - top - btnsH - pad * 3));
      this.guide.layout({ x: ax, y: top, w: areaW, h: areaH });
      const by = top + areaH + pad;
      order = wide ? this.buttons : [...this.buttons].reverse(); // en vertical «Siguiente» arriba
      const bw = wide ? Math.floor((areaW - 12) / 3) : areaW;
      place = (i) => (wide ? { x: ax + i * (bw + 6), y: by, w: bw, h: btnH } : { x: ax, y: by + i * (btnH + 6), w: bw, h: btnH });
    }
    order.forEach((b, i) => {
      const r = place(i);
      b.r = r;
      b.c.setPosition(r.x, r.y);
      const [bg, t] = b.c.list as [Phaser.GameObjects.Rectangle, Phaser.GameObjects.Text];
      bg.setSize(r.w, r.h);
      if (bg.input?.hitArea) (bg.input.hitArea as Phaser.Geom.Rectangle).setSize(r.w, r.h);
      t.setPosition(r.w / 2, r.h / 2);
      t.setFontSize(guideConfig().minText);
      if (t.width > r.w - 8) t.setScale((r.w - 8) / t.width);
      else t.setScale(1);
    });
    const target = this.deps.target(HUD_STEPS[this.step].id);
    this.guide.point(target);
  }

  private next(): void {
    if (this.step >= HUD_STEPS.length - 1) { this.close(true); return; }
    this.step++;
    this.show();
  }

  private close(persist: boolean): void {
    if (persist) store()?.setItem(HUD_TUTORIAL_KEY, '1');
    this.guide?.voice.stop?.();
    this.guide?.destroy();
    this.guide = null;
    for (const b of this.buttons) b.c.destroy();
    this.buttons = [];
    this.blocker?.destroy();
    this.blocker = null;
    if (this.step >= 0) openIn.delete(this.scene.game);
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('keyup', this.onKey, true);
    this.step = -1;
  }

  state() {
    const g = this.guide;
    const t = tips.get(this.scene);
    return {
      active: this.active(),
      step: this.step,
      id: this.step >= 0 ? HUD_STEPS[this.step].id : null,
      title: g?.title.text ?? null,
      text: g?.text.text ?? null,
      target: this.step >= 0 ? this.deps.target(HUD_STEPS[this.step].id) : null,
      arrow: g?.highlight.arrowPos ?? null,
      buttons: this.buttons.map((b) => ({ id: b.id, ...b.r })),
      bounds: g ? g.bounds() : [],
      voice: g ? { ...g.voice.state, talking: g.isTalking() } : null,
      done: hudTutorialDone(),
      tip: t && t.box.active && t.box.visible ? { ...t.st } : null,
    };
  }

  destroy(): void {
    if (this.dead) return;
    this.close(false);
    this.dead = true;
    this.scene.events.off(HUD_TUTORIAL_REPLAY, this.onReplay, this);
    this.scene.scale.off('resize', this.layout, this);
  }
}
