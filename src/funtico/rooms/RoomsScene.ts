/**
 * F12.6b (plan FUNTICO_ADVENTURE): lista de salas. Cada fila lleva nivel, plazas, entrada, bote y reparto con las cifras
 * del puente; lo que no llega no se pinta. Arriba van las salas donde este jugador ya tiene plaza (aunque Funtico ya no
 * las liste). El botón de la fila abre RoomScene, que es donde se confirma y se paga.
 */
import { t } from '../i18n';
import Phaser from 'phaser';
import type { FunticoBridge, RoomInfo } from '../FunticoBridge';
import { Button, C, MIN_TEXT, REG, textBound, txt, type UiBound } from '../ui';
import { Screen, ScrollList, type Row } from '../lobby/Screen';
import { IconButton, loadUser } from '../lobby/widgets';
import { entryText, loadErrorText, potText, roomMarks, splitParts } from './flow';

type Action = 'join' | 'play' | 'resume' | 'view';

/** Baja la fuente (hasta 10 px) hasta que el texto quepa en `w` en una línea. */
function fitLine(o: Phaser.GameObjects.Text, w: number, px = MIN_TEXT): void {
  for (let p = px; p >= 10; p--) { o.setFontSize(p); if (o.width <= w) return; }
}

class RoomRow implements Row {
  private bg: Phaser.GameObjects.Rectangle;
  private lines: Phaser.GameObjects.Text[];
  private btn: Button;
  private shown = true;
  constructor(scene: Phaser.Scene, readonly info: RoomInfo, readonly action: Action, open: () => void) {
    this.bg = scene.add.rectangle(0, 0, 10, 10, action === 'join' ? C.panelN : 0x2a2450).setOrigin(0, 0).setStrokeStyle(2, action === 'join' ? C.borderN : C.yellowN);
    const mk = (s: string, color: string) => txt(scene, s, MIN_TEXT, color).setOrigin(0, 0.5);
    this.lines = [mk(t(`rooms.tier${info.tier}`), C.yellow), mk(t('rooms.seats', { n: info.size }), C.lilac), mk(entryText(info), C.white), mk(potText(info), C.white), mk('', C.lilac)];
    this.btn = new Button(scene, `room-${info.tier}-${action}`, t(`rooms.${action}`), () => {
      // arrastrar la lista empezando en el botón no es pulsarlo
      if (scene.input.activePointer.getDistance() < 12) open();
    }, { fill: 0x2a2450 });
  }

  place(x: number, y: number, w: number, h: number): void {
    this.bg.setPosition(x, y).setSize(w, h);
    const bw = 112;
    const bh = 48;
    const [tier, seats, entry, pot, split] = this.lines;
    const lx = x + 12;
    const lw = w - bw - 32;
    const tall = h >= 120;
    const at = (o: Phaser.GameObjects.Text, ox: number, row: number, rows: number, maxW: number) => { fitLine(o, maxW); o.setPosition(ox, Math.round(y + 6 + ((h - 12) * (row + 0.5)) / rows)); };
    const fullW = tall ? w - 24 : lw;
    // Reparto: los puestos que quepan enteros en la línea (todos se ven al abrir la sala)
    const parts = splitParts(this.info);
    let n = parts.length;
    split.setFontSize(MIN_TEXT);
    do split.setText(parts.slice(0, n).join(' ') + (n < parts.length ? ' ..' : '')); while (split.width > fullW && --n > 0);
    if (tall) {
      [tier, seats, entry, pot].forEach((o, i) => at(o, lx, i, 5, lw));
      at(split, lx, 4, 5, fullW);
      this.btn.place(x + w - bw - 10, y + (h * 0.8 - bh) / 2 + 4, bw, bh);
    } else {
      const half = Math.round(lw * 0.54);
      at(tier, lx, 0, 3, half - 8); at(seats, lx + half, 0, 3, lw - half);
      at(entry, lx, 1, 3, half - 8); at(pot, lx + half, 1, 3, lw - half);
      at(split, lx, 2, 3, fullW);
      this.btn.place(x + w - bw - 10, y + (h - bh) / 2, bw, bh);
    }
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

  constructor() { super('RoomsScene'); }

  create(): void {
    this.sub = txt(this, t('rooms.sub'), MIN_TEXT, C.lilacDim, 'center').setOrigin(0.5, 0);
    this.status = txt(this, '', MIN_TEXT, C.white, 'center').setOrigin(0.5, 0.5);
    this.retry = new Button(this, 'rooms-retry', t('rooms.retry'), () => void this.loadRooms(), { fill: 0x2a2450 });
    this.list = new ScrollList(this, 132, 8);
    this.up = new IconButton(this, 'rooms-up', 'up', () => { this.list.step(-1); this.arrows(); });
    this.down = new IconButton(this, 'rooms-down', 'down', () => { this.list.step(1); this.arrows(); });
    this.setupScreen('rooms', t('rooms.title'));
    const hook = (window as unknown as { __funtico: Record<string, unknown> }).__funtico.screen as Record<string, unknown>;
    Object.assign(hook, {
      loaded: () => this.loaded, failed: () => this.failed,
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
    if (!this.sys.isActive()) return;
    for (const r of this.list.rows as RoomRow[]) r.destroy();
    const rows: RoomRow[] = [];
    const add = (info: RoomInfo, action: Action) => rows.push(new RoomRow(this, info, action, () => this.scene.start('RoomScene', { roomId: info.id })));
    const mine = new Set<string>();
    marks.forEach((m, i) => {
      const s = states[i];
      if (!s.ok || !s.value.joined) return; // sin plaza (o sin saberlo): si sigue abierta, sale con las demás
      mine.add(m.info.id);
      add(m.info, s.value.validated || s.value.submitted || s.value.rejected || m.done ? 'view' : s.value.started ? 'resume' : 'play');
    });
    if (open.ok) for (const r of open.value) if (!mine.has(r.id)) add(r, r.prePaid ? 'play' : 'join');
    this.list.setRows(rows);
    this.failed = !open.ok;
    this.status.setText(rows.length ? '' : open.ok ? t('rooms.none') : loadErrorText(open.error)).setColor(C.white);
    this.loaded = true;
    this.doLayout();
  }

  update(): void { this.arrows(); }

  /** Flechas solo si hay filas fuera de la vista. */
  private arrows(): void {
    const o = this.list.overflow();
    const any = this.list.rows.length > 0 && (o.up || o.down);
    this.up.setVisible(any); this.down.setVisible(any);
    this.up.icon.setAlpha(o.up ? 1 : 0.3); this.down.icon.setAlpha(o.down ? 1 : 0.3);
  }

  protected layoutBody(a: { x: number; y: number; w: number; h: number }, portrait: boolean): void {
    const lw = Math.min(a.w, 760);
    const lx = a.x + (a.w - lw) / 2;
    const cx = a.x + a.w / 2;
    // En horizontal bajo no sobra alto: el subtítulo se queda para la pantalla de la sala
    const roomy = portrait || a.h > 300;
    this.sub.setVisible(roomy).setWordWrapWidth(lw, true).setPosition(cx, a.y);
    const y = a.y + (roomy ? this.sub.height + 12 : 0);
    const h = a.y + a.h - y;
    this.status.setWordWrapWidth(lw - 16, true).setPosition(cx, y + h / 2 - 34);
    const again = !this.list.rows.length && this.loaded;
    this.retry.setVisible(again);
    if (again) this.retry.place(cx - 110, this.status.y + this.status.height / 2 + 16, 220, 48);
    this.list.rowH = portrait && lw < 600 ? 132 : 80;
    const total = this.list.rows.length * (this.list.rowH + 8) - 8;
    const over = total > h;
    this.list.place(lx, y, over ? lw - 56 : lw, h);
    this.up.place(lx + lw - 48, y);
    this.down.place(lx + lw - 48, y + h - 48);
    this.arrows();
  }

  protected bodyBounds(): UiBound[] {
    const out = this.list.bounds();
    if (this.sub.visible) out.push(textBound('sub', this.sub));
    if (this.status.text) out.push(textBound('status', this.status));
    for (const b of [this.up, this.down]) if (b.bg.visible) out.push(b.bound());
    if (this.retry.bg.visible) out.push(this.retry.bound());
    return out;
  }
}
