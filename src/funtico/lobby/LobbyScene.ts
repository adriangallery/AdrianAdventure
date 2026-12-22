/**
 * F1.5 (plan FUNTICO_ADVENTURE): lobby del build Funtico con el layout del UI kit (pantallas «home» vertical y
 * horizontal), con nuestro estilo. Barra superior (Hall of Fame, Mis resultados, usuario, Ajustes), HOW TO PLAY,
 * dos tarjetas de modo con arte de las escenas (TRIAGE = práctica, CAMPAIGN = expedientes) y PLAY grande.
 * En vertical las tarjetas van en carrusel (arrastre + toque, la elegida resaltada); en horizontal, en fila.
 * Sustituye a FunticoMenuScene y usa su misma clave de escena (MENU del resultado y BACK del mapa vuelven aquí).
 * Gancho de QA: `window.__funtico.menu` = { uiBounds, selected, select(i), ready }.
 * F9.2: botón DAILY (semilla diaria común) junto a HOW TO PLAY, SOLO si el save-server dice que está encendida
 * (`GET /daily/status`); apagada (404) o en simulado no aparece nada.
 */
import { t } from '../i18n';
import { shouldAskLang } from './LanguageScene';
import Phaser from 'phaser';
import type { FunticoBridge } from '../FunticoBridge';
import { Button, C, MIN_TEXT, REG, safeInsets, textBound, txt, type UiBound } from '../ui';
import { funticoHook } from '../TriageScene';
import { startTriage } from '../FunticoMenuScene';
import { HOWTO_SEEN_KEY } from './HowToPlayScene';
import { LOBBY } from './Screen';
import { hoverable } from '../hover';
import { roomsEnabled } from '../rooms/flow';
import { ART, TopBar, coverImage, preloadArt, type ArtId } from './widgets';

interface Card { id: string; art: ArtId; title: string; sub: string; frame: Phaser.GameObjects.Rectangle; img: Phaser.GameObjects.Image; band: Phaser.GameObjects.Rectangle; t1: Phaser.GameObjects.Text; t2: Phaser.GameObjects.Text; x: number; y: number; w: number; h: number }

const MODES = [
  { id: 'triage', art: 'triage' as ArtId, title: 'mode.triage', sub: 'mode.triage.sub' },
  { id: 'campaign', art: 'campaign' as ArtId, title: 'mode.campaign', sub: 'mode.campaign.sub' },
];

/** F12.12a: tercera tarjeta, solo con las salas encendidas (PLAY abre la lista). El arte se pide solo entonces. */
const ROOMS_MODE = { id: 'rooms', art: 'campaign2' as ArtId, title: 'rooms.title', sub: '' };

let lastSelected = 0;
/** F8.2: el How to play se abre solo como mucho una vez por carga de página (desmarcar «no volver a mostrar» no lo
 * reabre al volver al lobby; sí al recargar). */
let howtoAutoTried = false;

export class LobbyScene extends Phaser.Scene {
  private bar!: TopBar;
  private howto!: Button;
  /** F9.2: entrada a la semilla diaria; oculta salvo que el servidor la tenga encendida. */
  private daily!: Button;
  private dailyOn = false;
  /** F12.6b: ¿están encendidas las salas? (entonces hay tercera tarjeta) */
  private roomsOn = false;
  private modes: typeof MODES = [...MODES];
  private play!: Button;
  private cards: Card[] = [];
  private dots: Phaser.GameObjects.Rectangle[] = [];
  private selected = 0;
  /** Posición del carrusel en «tarjetas» (0 = la primera centrada). */
  private pos = 0;
  private drag: { x: number; pos: number; moved: boolean } | null = null;
  private portrait = true;
  private band = { y: 0, h: 0 };
  private cardW = 0;
  private gap = 16;

  constructor() { super(LOBBY); }

  preload(): void {
    preloadArt(this, MODES.map((m) => m.art));
  }

  create(): void {
    // F8.3a: la música del menú la pone LobbyMusic.ts (centralizado); aquí nada
    this.modes = [...MODES];
    this.selected = Math.min(lastSelected, this.modes.length - 1);
    this.pos = this.selected;
    this.bar = new TopBar(this, { here: LOBBY });
    this.howto = new Button(this, 'howto', t('lobby.howto'), () => this.scene.start('HowToPlayScene', { from: LOBBY, mode: this.modes[this.selected].id === 'campaign' ? 'campaign' : 'triage' }));
    this.dailyOn = false;
    this.daily = new Button(this, 'daily', t('lobby.daily'), () => this.scene.start('TriageStartScene', { daily: true }), { fill: 0x2a2450 });
    this.daily.setVisible(false);
    this.roomsOn = false;
    this.cards = this.modes.map((m) => this.makeCard(m, t(m.sub)));
    this.dots = this.modes.map(() => this.add.rectangle(0, 0, 10, 10, C.yellowN).setOrigin(0, 0));
    this.play = new Button(this, 'play', t('lobby.play'), () => this.startMode(), { fill: 0x2a2450 });
    this.play.bg.setStrokeStyle(3, C.yellowN);
    this.setupInput();
    this.layout();
    this.scale.on(Phaser.Scale.Events.RESIZE, this.layout, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.layout, this);
      delete funticoHook().menu;
    });
    void this.checkDaily();
    void this.checkRooms();
    funticoHook().menu = {
      scene: this,
      daily: () => this.dailyOn,
      rooms: () => this.roomsOn,
      uiBounds: () => this.uiBounds(),
      selected: () => this.modes[this.selected].id,
      select: (i: number) => this.select(i),
      /** F5.1 (QA): rectángulos sin recortar de las tarjetas no elegidas del carrusel vertical (asoman a propósito). */
      neighbourCards: () => (this.portrait ? this.cards.filter((_, i) => i !== this.selected).map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h })) : []),
    };
    // How to play automático la primera vez (`?howto=0` lo apaga para las pruebas)
    let seen = true;
    try { seen = !!localStorage.getItem(HOWTO_SEEN_KEY); } catch { /* sin almacén */ }
    if (!seen && !howtoAutoTried && new URLSearchParams(location.search).get('howto') !== '0') {
      howtoAutoTried = true;
      this.time.delayedCall(50, () => this.scene.start('HowToPlayScene', { from: LOBBY, mode: 'triage', auto: true }));
    }
  }

  /** F9.2: solo en live y solo si el servidor responde que la diaria está encendida. */
  private async checkDaily(): Promise<void> {
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    if (!bridge || bridge.mode !== 'live') return;
    const ready = await bridge.init();
    if (!ready.ok || !this.sys.isActive()) return;
    const st = await bridge.getDailyStatus();
    if (!this.sys.isActive() || !st.ok || !st.value) return;
    this.dailyOn = true;
    this.daily.setVisible(true);
    this.layout();
  }

  private makeCard(m: (typeof MODES)[number], sub: string): Card {
    return {
      ...m,
      title: t(m.title),
      sub,
      frame: hoverable(this.add.rectangle(0, 0, 10, 10, C.panelN).setOrigin(0, 0).setName(`card-${m.id}`)),
      img: this.add.image(0, 0, ART[m.art].key),
      band: this.add.rectangle(0, 0, 10, 10, C.panel2N).setOrigin(0, 0),
      t1: txt(this, t(m.title), 18, C.white, 'center').setOrigin(0.5, 0.5),
      t2: txt(this, sub, MIN_TEXT, C.lilacDim, 'center').setOrigin(0.5, 0.5),
      x: 0, y: 0, w: 0, h: 0,
    };
  }

  /** F12.6b: solo si las salas están encendidas; si no, el lobby queda como siempre. */
  private async checkRooms(): Promise<void> {
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    if (!(await roomsEnabled(bridge)) || !this.sys.isActive()) return;
    preloadArt(this, [ROOMS_MODE.art]);
    if (!this.textures.exists(ART[ROOMS_MODE.art].key)) {
      this.load.once(Phaser.Loader.Events.COMPLETE, () => void this.addRoomsCard(bridge));
      this.load.start();
    } else void this.addRoomsCard(bridge);
  }

  /** La tarjeta sale ya; plazas y si hay gratis se rellenan cuando llega la lista (si no llega, va sin subtítulo). */
  private async addRoomsCard(bridge: FunticoBridge | undefined): Promise<void> {
    if (!this.sys.isActive() || this.roomsOn) return;
    this.roomsOn = true;
    this.modes.push(ROOMS_MODE);
    const card = this.makeCard(ROOMS_MODE, '');
    this.cards.push(card);
    this.dots.push(this.add.rectangle(0, 0, 10, 10, C.yellowN).setOrigin(0, 0));
    if (lastSelected === this.modes.length - 1) this.selected = lastSelected;
    this.layout();
    const list = await bridge?.listRooms();
    if (!this.sys.isActive() || !this.cards.includes(card) || !list?.ok || !list.value.length) return;
    card.t2.setText([t('mode.rooms.sub', { n: list.value[0].size }), ...(list.value.some((r) => r.isFree) ? [t('mode.rooms.free')] : [])].join(' · '));
    this.layout();
  }

  private startMode(): void {
    const mode = this.modes[this.selected].id;
    if (mode === 'rooms') this.scene.start('RoomsScene', { from: LOBBY });
    else if (mode === 'triage') startTriage(this);
    // F5.1a: la primera vez que se entra a la historia se pregunta el idioma (salvo `?lang=` o `?howto=0` de QA)
    else if (shouldAskLang()) this.scene.start('LanguageScene', { next: 'CampaignMapScene' });
    else this.scene.start('CampaignMapScene');
  }

  select(i: number): void {
    this.selected = Phaser.Math.Clamp(i, 0, this.modes.length - 1);
    lastSelected = this.selected;
    if (this.portrait) {
      this.tweens.killTweensOf(this);
      this.tweens.add({ targets: this, pos: this.selected, duration: 180, ease: 'Quad.easeOut', onUpdate: () => this.placeCards() });
    }
    this.placeCards();
  }

  private setupInput(): void {
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (p.y < this.band.y || p.y > this.band.y + this.band.h) return;
      this.drag = { x: p.x, pos: this.pos, moved: false };
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!this.drag || !p.isDown) return;
      const dx = p.x - this.drag.x;
      if (Math.abs(dx) > 10) this.drag.moved = true;
      if (this.portrait && this.drag.moved) {
        this.pos = Phaser.Math.Clamp(this.drag.pos - dx / (this.cardW + this.gap), -0.3, this.modes.length - 0.7);
        this.placeCards();
      }
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      const d = this.drag;
      this.drag = null;
      if (!d) return;
      if (d.moved && this.portrait) {
        this.select(Math.round(this.pos));
        return;
      }
      const hit = this.cards.findIndex((c) => p.x >= c.x && p.x <= c.x + c.w && p.y >= c.y && p.y <= c.y + c.h);
      if (hit >= 0) this.select(hit);
    });
  }

  layout(): void {
    const width = this.scale.width;
    const height = this.scale.height;
    this.cameras.main.setSize(width, height);
    const ins = safeInsets();
    const ax = ins.left + 12;
    const aw = width - ins.left - ins.right - 24;
    const bottom = height - ins.bottom - 12;
    this.portrait = height > width;
    let y = this.bar.layout(width) + 4;
    if (this.portrait) {
      const hw = this.dailyOn ? Math.min(260, Math.round((aw - 8) * 0.6)) : Math.min(260, aw);
      const hh = this.howto.place(ax, y, hw, 48);
      if (this.dailyOn) this.daily.place(ax + hw + 8, y, Math.min(200, aw - hw - 8), 48);
      y += hh + 16;
      const playH = 68;
      const playY = bottom - playH;
      this.play.place(ax, playY, aw, playH, 24);
      const dotsY = playY - 30;
      const cardH = Math.max(160, dotsY - 14 - y);
      this.cardW = Math.min(Math.round(aw * 0.7), Math.round(cardH * 0.68), 340);
      this.band = { y, h: cardH };
      this.cards.forEach((c) => { c.y = y; c.h = cardH; c.w = this.cardW; });
      this.dots.forEach((d, i) => d.setPosition(Math.round(width / 2 - (this.dots.length * 20 - 12) / 2 + i * 20), dotsY).setSize(10, 10).setVisible(true));
      this.pos = this.selected;
    } else {
      const n = this.cards.length;
      const rowW = Math.min(aw, n * 300 + (n - 1) * this.gap);
      const rx = ax + (aw - rowW) / 2;
      const hw = Math.min(260, rowW);
      const hh = this.howto.place(rx, y, hw, 44);
      if (this.dailyOn) this.daily.place(rx + hw + 10, y, Math.min(200, rowW - hw - 10), 44);
      y += hh + 10;
      const playH = 52;
      const playY = bottom - playH;
      this.play.place(width / 2 - 140, playY, 280, playH, 20);
      const cardH = Math.max(120, playY - 10 - y);
      this.cardW = (rowW - (n - 1) * this.gap) / n;
      this.band = { y, h: cardH };
      this.cards.forEach((c, i) => { c.x = rx + i * (this.cardW + this.gap); c.y = y; c.w = this.cardW; c.h = cardH; });
      this.dots.forEach((d) => d.setVisible(false));
    }
    this.placeCards();
  }

  private titlePx(c: Card): number { return Math.min(20, Math.max(16, Math.floor((c.w - 24) / 9))); }

  /** Con salas: parte los subtítulos al ancho de su tarjeta y da el alto de rótulo (el mismo en todas) en el que caben. */
  private measureCards(): number {
    return Math.ceil(Math.max(...this.cards.map((c) => {
      c.t1.setFontSize(this.titlePx(c));
      c.t2.setWordWrapWidth(null);
      if (c.id === ROOMS_MODE.id) c.t2.setText(c.t2.text.replace('\n', ' · '));
      // si no cabe en una línea, cada dato en la suya
      if (c.id === ROOMS_MODE.id && c.t2.width > c.w - 12) c.t2.setText(c.t2.text.replace(' · ', '\n'));
      c.t2.setWordWrapWidth(c.w - 12, true);
      return c.t1.height + 2 + c.t2.height + 8;
    })));
  }

  private placeCards(): void {
    const width = this.scale.width;
    const textsH = this.roomsOn ? this.measureCards() : 0;
    this.cards.forEach((c, i) => {
      if (this.portrait) c.x = Math.round(width / 2 - this.cardW / 2 + (i - this.pos) * (this.cardW + this.gap));
      const sel = i === this.selected;
      const labelH = Math.max(textsH, Math.min(72, Math.max(56, Math.round(c.h * 0.2))));
      c.frame.setPosition(c.x, c.y).setSize(c.w, c.h).setStrokeStyle(sel ? 4 : 2, sel ? C.yellowN : C.borderN);
      coverImage(c.img, c.x + 4, c.y + 4, c.w - 8, c.h - labelH - 4);
      c.img.setAlpha(sel ? 1 : 0.55);
      c.band.setPosition(c.x + 4, c.y + c.h - labelH).setSize(c.w - 8, labelH - 4).setFillStyle(sel ? 0x2a2450 : C.panel2N);
      let [r1, r2] = [0.33, 0.72];
      // F12.12a: con el subtítulo en varias líneas, los dos se colocan por su alto medido, uno debajo del otro
      if (this.roomsOn && c.t2.height > 20) {
        const top = (labelH - 4 - c.t1.height - 2 - c.t2.height) / 2;
        r1 = (top + c.t1.height / 2) / (labelH - 4);
        r2 = (top + c.t1.height + 2 + c.t2.height / 2) / (labelH - 4);
      }
      c.t1.setFontSize(this.titlePx(c)).setColor(sel ? C.yellow : C.white).setPosition(Math.round(c.x + c.w / 2), Math.round(c.y + c.h - labelH + (labelH - 4) * r1));
      c.t2.setColor(sel ? C.lilac : C.lilacDim).setPosition(Math.round(c.x + c.w / 2), Math.round(c.y + c.h - labelH + (labelH - 4) * r2));
    });
    this.dots.forEach((d, i) => d.setFillStyle(i === this.selected ? C.yellowN : 0x5c587a));
  }

  uiBounds(): UiBound[] {
    const w = this.scale.width;
    const out: UiBound[] = [...this.bar.bounds(), this.howto.bound(), this.play.bound(), ...(this.dailyOn ? [this.daily.bound()] : [])];
    this.cards.forEach((c) => {
      // Recortada al viewport (en el carrusel la otra tarjeta asoma por el borde)
      const x0 = Math.max(0, c.x);
      const x1 = Math.min(w, c.x + c.w);
      if (x1 - x0 < 1) return;
      out.push({ id: `card-${c.id}`, kind: 'button', x: x0, y: c.y, w: x1 - x0, h: c.h, text: c.title });
      if (c.t1.x > 0 && c.t1.x < w) {
        const b = c.t1.getBounds();
        if (b.x >= 0 && b.right <= w) out.push(textBound(`card-${c.id}-title`, c.t1));
        const s = c.t2.getBounds();
        if (this.roomsOn && c.t2.text && s.x >= 0 && s.right <= w) out.push(textBound(`card-${c.id}-sub`, c.t2));
      }
    });
    return out;
  }
}
