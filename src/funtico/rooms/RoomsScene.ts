/**
 * F12.6b (plan FUNTICO_ADVENTURE): lista de salas. Cada fila lleva nivel, bote y reparto con las cifras del puente (la
 * entrada va dentro del botón de entrar); lo que no llega no se pinta. «Cómo funcionan las salas» tapa la lista. Arriba van las salas donde este jugador ya tiene plaza (aunque Funtico ya no
 * las liste). El botón de la fila abre RoomScene, que es donde se confirma y se paga.
 */
import { t } from '../i18n';
import Phaser from 'phaser';
import type { FunticoBridge, RoomInfo } from '../FunticoBridge';
import { Button, C, MIN_TEXT, REG, textBound, txt, type UiBound } from '../ui';
import { Screen, ScrollList, type Row } from '../lobby/Screen';
import { fitLine } from '../fitName';
import { IconButton, loadUser } from '../lobby/widgets';
import { entryText, feeLabel, forgetReleased, howLines, loadErrorText, notePrePaid, potText, roomMarks, roomRows, seeRooms, settledRooms, splitParts, subText, tierText, type RoomAction } from './flow';

class RoomRow implements Row {
  private bg: Phaser.GameObjects.Rectangle;
  private lines: Phaser.GameObjects.Text[];
  private btn: Button;
  private shown = true;
  constructor(scene: Phaser.Scene, readonly info: RoomInfo, readonly action: RoomAction, open: () => void) {
    this.bg = scene.add.rectangle(0, 0, 10, 10, action === 'join' ? C.panelN : 0x2a2450).setOrigin(0, 0).setStrokeStyle(2, action === 'join' ? C.borderN : C.yellowN);
    const mk = (s: string, color: string) => txt(scene, s, MIN_TEXT, color).setOrigin(0, 0.5);
    // al entrar, el precio va en el botón; en las demás (con plaza) se recuerda encima
    this.lines = [mk(tierText(info), C.lilac), mk(potText(info), C.yellow), mk(action === 'join' ? '' : entryText(info), C.white), mk('', C.lilac)];
    this.btn = new Button(scene, `room-${info.tier}-${action}`, action === 'join' ? t('rooms.joinFee', { fee: feeLabel(info) }) : t(`rooms.${action}`), () => {
      // arrastrar la lista empezando en el botón no es pulsarlo
      if (scene.input.activePointer.getDistance() < 12) open();
    }, { fill: 0x2a2450 });
  }

  place(x: number, y: number, w: number, h: number): void {
    this.bg.setPosition(x, y).setSize(w, h);
    const [tier, pot, entry, split] = this.lines;
    const lx = x + 12;
    const tall = h >= 120;
    const bw = tall ? w - 20 : 150;
    const bh = tall ? 46 : 48;
    const lw = tall ? w - 24 : w - bw - 32;
    const th = tall ? h - bh - 14 : h - 8; // alto de la zona de textos
    const at = (o: Phaser.GameObjects.Text, ox: number, row: number, rows: number, maxW: number, px = 14) => { fitLine(o, maxW, px); o.setPosition(ox, Math.round(y + 4 + (th * (row + 0.5)) / rows)); };
    // Reparto: los puestos que quepan enteros en la línea (todos se ven al abrir la sala)
    const parts = splitParts(this.info);
    let n = parts.length;
    split.setFontSize(MIN_TEXT);
    do split.setText(parts.slice(0, n).join(' ') + (n < parts.length ? ' ..' : '')); while (split.width > lw && --n > 0);
    const rows = tall && entry.text ? 4 : 3;
    if (tall || !entry.text) at(tier, lx, 0, rows, lw);
    else { const half = Math.round(lw * 0.5); at(tier, lx, 0, rows, half - 8); at(entry, lx + half, 0, rows, lw - half); }
    at(pot, lx, 1, rows, lw, 18);
    if (tall && entry.text) at(entry, lx, 2, rows, lw);
    at(split, lx, rows - 1, rows, lw);
    this.btn.place(tall ? x + 10 : x + w - bw - 10, tall ? y + h - bh - 8 : y + (h - bh) / 2, bw, bh);
  }

  setVisible(v: boolean): void { this.shown = v; this.bg.setVisible(v); this.lines.forEach((o) => o.setVisible(v)); this.btn.setVisible(v); }
  bounds(): UiBound[] {
    if (!this.shown) return [];
    return [{ id: `row-${this.info.tier}`, kind: 'area', x: this.bg.x, y: this.bg.y, w: this.bg.width, h: this.bg.height },
      ...this.lines.filter((o) => o.text).map((o, i) => textBound(`row-${this.info.tier}-${i}`, o)), this.btn.bound()];
  }
  destroy(): void { this.bg.destroy(); this.lines.forEach((o) => o.destroy()); this.btn.bg.destroy(); this.btn.label.destroy(); }
}

export class RoomsScene extends Screen {
  private sub!: Phaser.GameObjects.Text;
  private status!: Phaser.GameObjects.Text;
  private retry!: Button;
  private list!: ScrollList;
  private up!: IconButton;
  private down!: IconButton;
  private loaded = false;
  private failed = false;
  private link!: Button;
  private howTxt!: Phaser.GameObjects.Text;
  private howBack!: Button;
  private howOpen = false;
  private how: string[] = [];

  constructor() { super('RoomsScene'); }

  create(): void {
    this.sub = txt(this, '', MIN_TEXT, C.lilacDim, 'center').setOrigin(0.5, 0);
    this.howOpen = false;
    this.link = new Button(this, 'rooms-how', t('rooms.how'), () => this.toggleHow(true));
    this.link.setVisible(false);
    this.howTxt = txt(this, '', 16, C.white, 'center').setOrigin(0.5, 0.5);
    this.howBack = new Button(this, 'rooms-how-back', t('rooms.how.back'), () => this.toggleHow(false), { fill: 0x2a2450 });
    this.howBack.setVisible(false);
    this.status = txt(this, '', MIN_TEXT, C.white, 'center').setOrigin(0.5, 0.5);
    this.retry = new Button(this, 'rooms-retry', t('rooms.retry'), () => void this.loadRooms(), { fill: 0x2a2450 });
    this.list = new ScrollList(this, 132, 8);
    this.up = new IconButton(this, 'rooms-up', 'up', () => { this.list.step(-1); this.arrows(); });
    this.down = new IconButton(this, 'rooms-down', 'down', () => { this.list.step(1); this.arrows(); });
    this.setupScreen('rooms', t('rooms.title'));
    const hook = (window as unknown as { __funtico: Record<string, unknown> }).__funtico.screen as Record<string, unknown>;
    Object.assign(hook, {
      loaded: () => this.loaded, failed: () => this.failed, how: () => (this.howOpen ? this.howTxt.text : ''),
      rooms: () => (this.list.rows as RoomRow[]).map((r) => ({ id: r.info.id, tier: r.info.tier, action: r.action })),
    });
    void this.loadRooms();
  }

  private async loadRooms(): Promise<void> {
    this.loaded = false;
    this.failed = false;
    this.status.setText(t('rooms.loading')).setColor(C.yellow);
    this.doLayout();
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    if (!bridge) return;
    const me = await loadUser(this);
    const marks = roomMarks(me.id);
    const [open, states] = await Promise.all([bridge.listRooms(), Promise.all(marks.map((m) => bridge.getRoomState(m.info.id)))]);
    if (open.ok) { seeRooms(open.value); notePrePaid(me.id, marks, states, open.value); }
    forgetReleased(me.id, settledRooms(marks, states, open.ok ? open.value : null));
    if (!this.sys.isActive()) return;
    for (const r of this.list.rows as RoomRow[]) r.destroy();
    const rows = roomRows(marks, states, open.ok ? open.value : null)
      .map(({ info, action }) => new RoomRow(this, info, action, () => this.scene.start('RoomScene', { roomId: info.id })));
    this.list.setRows(rows);
    const listed = open.ok ? open.value : [];
    this.sub.setText(subText(listed));
    this.how = howLines(listed);
    this.link.setVisible(listed.length > 0);
    this.failed = !open.ok;
    this.status.setText(rows.length ? '' : open.ok ? t('rooms.none') : loadErrorText(open.error)).setColor(C.white);
    this.loaded = true;
    this.doLayout();
  }

  update(): void { this.arrows(); }

  private toggleHow(open: boolean): void {
    this.howOpen = open;
    this.doLayout();
  }

  override goBack(): void {
    if (this.howOpen) this.toggleHow(false);
    else super.goBack();
  }

  /** Flechas solo si hay filas fuera de la vista. */
  private arrows(): void {
    const o = this.list.overflow();
    const any = !this.howOpen && this.list.rows.length > 0 && (o.up || o.down);
    this.up.setVisible(any); this.down.setVisible(any);
    this.up.icon.setAlpha(o.up ? 1 : 0.3); this.down.icon.setAlpha(o.down ? 1 : 0.3);
  }

  /** «Cómo funcionan»: si no entra con aire sobre VOLVER, sin líneas en blanco; si tampoco, con VOLVER al lado. */
  private placeHow(a: { x: number; y: number; w: number; h: number }, lx: number, lw: number): void {
    const bh = 48;
    const tries = [{ sep: '\n\n', side: false, min: MIN_TEXT }, { sep: '\n', side: false, min: MIN_TEXT }, { sep: '\n', side: true, min: 10 }];
    for (const { sep, side, min } of tries) {
      const tw = side ? lw - 140 : lw - 8;
      const th = side ? a.h : a.h - bh - 10;
      this.howTxt.setText(this.how.join(sep));
      let px = 18;
      for (; ; px--) {
        this.howTxt.setFontSize(px).setLineSpacing(Math.round(px * 0.3)).setWordWrapWidth(tw, true);
        if (this.howTxt.height <= th || px === min) break;
      }
      this.howTxt.setPosition(side ? lx + tw / 2 : lx + lw / 2, Math.round(a.y + th / 2));
      if (side) this.howBack.place(lx + lw - 128, a.y + a.h - bh, 128, bh);
      else this.howBack.place(lx + lw / 2 - 110, a.y + a.h - bh, 220, bh);
      if (this.howTxt.height <= th) return;
    }
  }

  protected layoutBody(a: { x: number; y: number; w: number; h: number }, portrait: boolean): void {
    const lw = Math.min(a.w, 760);
    const lx = a.x + (a.w - lw) / 2;
    const cx = a.x + a.w / 2;
    // En horizontal bajo no sobra alto: el subtítulo va en una línea y las filas son algo más bajas
    const roomy = portrait || a.h > 300;
    const linked = this.sub.text !== '';
    this.howTxt.setVisible(this.howOpen);
    this.howBack.setVisible(this.howOpen);
    this.sub.setVisible(!this.howOpen);
    this.link.setVisible(linked && !this.howOpen);
    if (this.howOpen) {
      this.placeHow(a, lx, lw);
      this.list.place(lx, a.y, lw, 0);
      this.status.setVisible(false);
      this.retry.setVisible(false);
      this.arrows();
      return;
    }
    this.status.setVisible(true);
    this.sub.setFontSize(MIN_TEXT).setWordWrapWidth(roomy ? lw : null, true).setPosition(cx, a.y);
    let y: number;
    if (!linked || roomy) fitLine(this.sub, a.w);
    if (!linked) y = a.y + this.sub.height + (roomy ? 12 : 6);
    else if (roomy) {
      const hh = this.link.place(cx - Math.min(lw, 420) / 2, a.y + this.sub.height + 8, Math.min(lw, 420), 44);
      y = a.y + this.sub.height + 8 + hh + 10;
    } else {
      // bajo: el subtítulo, en las líneas que necesite, al lado del enlace
      const bw = 200;
      const sw = lw - bw - 10;
      this.sub.setWordWrapWidth(sw, true);
      const hh = this.link.place(lx + lw - bw, a.y, bw, 44);
      const rowH = Math.max(hh, this.sub.height);
      this.link.place(lx + lw - bw, a.y + (rowH - hh) / 2, bw, 44);
      this.sub.setPosition(lx + sw / 2, Math.round(a.y + (rowH - this.sub.height) / 2));
      y = a.y + rowH + 6;
    }
    const h = a.y + a.h - y;
    this.status.setWordWrapWidth(lw - 16, true).setPosition(cx, y + h / 2 - 34);
    const again = !this.list.rows.length && this.loaded;
    this.retry.setVisible(again);
    if (again) this.retry.place(cx - 110, this.status.y + this.status.height / 2 + 16, 220, 48);
    this.list.rowH = portrait && lw < 600 ? 136 : roomy ? 80 : 72;
    const total = this.list.rows.length * (this.list.rowH + 8) - 8;
    const over = total > h;
    this.list.place(lx, y, over ? lw - 56 : lw, h);
    this.up.place(lx + lw - 48, y);
    this.down.place(lx + lw - 48, y + h - 48);
    this.arrows();
  }

  protected bodyBounds(): UiBound[] {
    if (this.howOpen) return [textBound('how', this.howTxt), this.howBack.bound()];
    const out = this.list.bounds();
    if (this.sub.text) out.push(textBound('sub', this.sub), this.link.bound());
    if (this.status.text) out.push(textBound('status', this.status));
    for (const b of [this.up, this.down]) if (b.bg.visible) out.push(b.bound());
    if (this.retry.bg.visible) out.push(this.retry.bound());
    return out;
  }
}
