/**
 * F1.5 (plan FUNTICO_ADVENTURE): Hall of Fame a pantalla completa (pantalla «crown» del kit). Pestañas GLOBAL / MONTHLY
 * (el puente y el SDK distinguen el periodo: `GetHallOfFame(period)`; en simulado MONTHLY filtra por fecha), fila fija
 * «YOU» con la posición y lista TOP desplazable con avatar (inicial en cuadro píxel), puntos y fecha.
 * F9.3: pestaña WEEKLY (liga semanal del save-server, `GET /daily/weekly`) solo en live y solo si el servidor tiene la
 * diaria encendida (`GET /daily/status`; apagada → 404 → no aparece). Nombres como en el ranking diario (dailyNames).
 */
import { ensureNameFont, t } from '../i18n';
import Phaser from 'phaser';
import type { FunticoBridge } from '../FunticoBridge';
import type { HallOfFamePlayerEntry } from '../sdk/FunticoPhaserSDK';
import { fitLine, fitName } from '../fitName';
import { C, fitNameFont, MIN_TEXT, REG, textBound, txt, type UiBound } from '../ui';
import { shortDate } from '../history';
import { Screen, ScrollList, type Row } from './Screen';
import { Avatar, Tabs, loadUser } from './widgets';
import { dailyNameRows } from '../dailyNames';

type Period = 'global' | 'monthly' | 'weekly';
const BASE_PERIODS: Period[] = ['global', 'monthly'];
const PERIOD_LABEL: Record<Period, string> = { global: 'hof.global', monthly: 'hof.monthly', weekly: 'hof.weekly' };

/** Fila del Hall of Fame: posición, avatar, nombre, puntos y fecha. */
export class HofRow implements Row {
  private bg: Phaser.GameObjects.Rectangle;
  private rank: Phaser.GameObjects.Text;
  private av: Avatar;
  private name: Phaser.GameObjects.Text;
  private pts: Phaser.GameObjects.Text;
  private date: Phaser.GameObjects.Text;
  constructor(scene: Phaser.Scene, readonly id: string, private e: HallOfFamePlayerEntry, me: boolean, private centered = false, rank = String(e.rank), foot = '') {
    this.bg = scene.add.rectangle(0, 0, 10, 10, me ? 0x2a2450 : C.panelN).setOrigin(0, 0).setStrokeStyle(2, me ? C.yellowN : C.borderN);
    this.rank = txt(scene, rank, MIN_TEXT, C.yellow).setOrigin(0, 0.5);
    this.av = new Avatar(scene, e.displayName, me);
    this.name = txt(scene, e.displayName, MIN_TEXT, C.white).setOrigin(0, 0);
    fitNameFont(this.name, e.displayName);
    this.pts = txt(scene, String(e.totalPoints), MIN_TEXT, C.yellow, 'right').setOrigin(1, 0);
    this.date = txt(scene, foot || (e.playedAt ? shortDate(Date.parse(e.playedAt)).slice(0, 8) : ''), MIN_TEXT, C.lilacDim, 'right').setOrigin(1, 1);
  }
  place(x: number, y: number, w: number, h: number): void {
    this.bg.setPosition(x, y).setSize(w, h);
    const rw = 14 * Math.max(2, String(this.e.rank).length) + 8;
    this.rank.setPosition(x + 10, y + h / 2);
    this.av.place(x + 10 + rw, y + (h - 32) / 2, 32);
    const nx = x + 10 + rw + 42;
    // El nombre va en la línea de los puntos (la fecha, debajo a la derecha, no le quita ancho) y se queda con todo el
    // ancho hasta ellos (medido, no estimado); solo se corta con «..» si no cabe.
    const avail = x + w - 10 - this.pts.width - 10 - nx;
    const full = this.e.displayName;
    let chars = full.length;
    this.name.setText(full);
    if (this.centered) fitLine(this.name, avail); // tabla de una sala: antes de cortarlo, letra más pequeña
    while (chars > 3 && this.name.width > avail) this.name.setText(fitName(full, --chars));
    // F12.6b: la tabla de una sala no lleva fecha: nombre y puntos, centrados en la fila
    const two = !this.centered || this.date.text !== '';
    const ty = two ? y + 7 : Math.round(y + (h - this.name.height) / 2);
    this.name.setPosition(nx, ty);
    this.pts.setPosition(x + w - 10, ty);
    this.date.setPosition(x + w - 10, y + h - 6);
  }
  setVisible(v: boolean): void {
    for (const o of [this.bg, this.rank, this.name, this.pts, this.date]) o.setVisible(v);
    this.av.setVisible(v);
  }
  /** Para el e2e: nombre completo, lo que se pinta y si la fila está a la vista (ScrollList solo coloca las visibles). */
  footText(): string { return this.date.text; }
  shownName(): { full: string; shown: string; visible: boolean; font: string; initial: string; initialFont: string } {
    return { full: this.e.displayName, shown: this.name.text, visible: this.bg.visible, font: this.name.style.fontFamily, initial: this.av.letter.text, initialFont: this.av.letter.style.fontFamily };
  }
  bounds(): UiBound[] {
    return [{ id: this.id, kind: 'area', x: this.bg.x, y: this.bg.y, w: this.bg.width, h: this.bg.height },
      textBound(`${this.id}-name`, this.name), textBound(`${this.id}-pts`, this.pts), ...(this.date.text ? [textBound(`${this.id}-foot`, this.date)] : [])];
  }
  destroy(): void { for (const o of [this.bg, this.rank, this.name, this.pts, this.date]) o.destroy(); this.av.destroy(); }
}

export class HallOfFameScene extends Screen {
  private tabs!: Tabs;
  private youLbl!: Phaser.GameObjects.Text;
  private topLbl!: Phaser.GameObjects.Text;
  private status!: Phaser.GameObjects.Text;
  private foot!: Phaser.GameObjects.Text;
  private you: HofRow | null = null;
  private list!: ScrollList;
  private period = 0;
  private periods: Period[] = [...BASE_PERIODS];
  private loaded = false;
  private req = 0;

  constructor() { super('HallOfFameScene'); }

  create(): void {
    this.loaded = false;
    this.you = null;
    this.periods = [...BASE_PERIODS];
    if (this.period >= this.periods.length) this.period = 0;
    this.makeTabs();
    this.youLbl = txt(this, t('hof.you'), 16, C.lilac);
    this.topLbl = txt(this, t('hof.top'), 16, C.lilac);
    this.status = txt(this, t('hof.loading'), MIN_TEXT, C.lilacDim);
    this.foot = txt(this, '', MIN_TEXT, C.lilacDim, 'center').setOrigin(0.5, 1);
    this.list = new ScrollList(this, 52, 8);
    this.setupScreen('hof', t('hof.title'));
    const hook = (window as unknown as { __funtico: Record<string, unknown> }).__funtico.screen as Record<string, unknown>;
    Object.assign(hook, { loaded: () => this.loaded, period: () => this.periods[this.period], periods: () => [...this.periods],
      rows: () => this.list.rows.length, names: () => (this.list.rows as HofRow[]).map((r) => r.shownName()) });
    void this.fetchHof();
    void this.checkWeekly();
  }

  private makeTabs(): void {
    this.tabs = new Tabs(this, 'tab', this.periods.map((p) => t(PERIOD_LABEL[p])), (i) => { this.period = i; void this.fetchHof(); }, this.period, [...this.periods]);
  }

  /** F9.3: WEEKLY solo en live y con la diaria encendida en el servidor; si no, la pantalla queda igual que antes. */
  private async checkWeekly(): Promise<void> {
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    if (!bridge || bridge.mode !== 'live') return;
    const ready = await bridge.init();
    if (!ready.ok || !this.sys.isActive()) return;
    const st = await bridge.getDailyStatus();
    if (!this.sys.isActive() || !st.ok || !st.value || this.periods.includes('weekly')) return;
    this.tabs.destroy();
    this.periods = [...BASE_PERIODS, 'weekly'];
    this.makeTabs();
    this.doLayout();
  }

  /** F9.3: liga semanal → filas del Hall of Fame (nombres de getUser y del Hall of Fame global de Funtico). */
  private async fetchWeekly(bridge: FunticoBridge, n: number): Promise<void> {
    const me = await loadUser(this);
    const [w, h] = await Promise.all([bridge.getWeeklyRanking(), bridge.getHallOfFame({ period: 'global', limit: 100, gameMode: 'practice' })]);
    const known = h.ok ? [...h.value.leaderboard, ...(h.value.currentPlayer ? [h.value.currentPlayer] : [])] : [];
    await ensureNameFont([me.name, ...known.map((e) => e.displayName)]);
    if (!this.sys.isActive() || n !== this.req) return;
    this.you?.destroy();
    this.you = null;
    for (const r of this.list.rows as HofRow[]) r.destroy();
    if (!w.ok) {
      this.list.setRows([]);
      this.status.setText(t('hof.unavailable'));
      this.foot.setText('');
    } else {
      const labels = { you: t('daily.you'), fallback: (id: string) => t('daily.player', { id }) };
      const entry = (r: { userId: number; rank: number | null; score: number; days: number }): HallOfFamePlayerEntry => {
        const [nm] = dailyNameRows([{ rank: r.rank ?? 0, userId: r.userId, score: r.score, hits: 0, misses: 0, endMs: 0 }], me, known, labels);
        return { userId: r.userId, funticoId: 0, displayName: nm.name, avatarUrl: nm.avatarUrl, rank: r.rank ?? 0, totalPoints: r.score, gamesPlayed: r.days, playedAt: null };
      };
      const mine = w.value.me;
      if (mine?.qualified) this.you = new HofRow(this, 'you', entry(mine), true);
      this.list.setRows(w.value.top.map((e, i) => new HofRow(this, `top-${i + 1}`, entry(e), e.userId === me.id)));
      this.status.setText(mine?.qualified
        ? t('hof.weeklyRule', { best: w.value.bestOf })
        : t('hof.weeklyNeed', { min: w.value.minDays, n: mine?.days ?? 0 }));
      this.foot.setText(t('hof.count', { n: w.value.top.length, total: w.value.players }));
    }
    this.loaded = true;
    this.doLayout();
  }

  private async fetchHof(): Promise<void> {
    const n = ++this.req;
    this.loaded = false;
    this.status.setText(t('hof.loading')).setVisible(true);
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    if (!bridge) return;
    const period = this.periods[this.period];
    if (period === 'weekly') return this.fetchWeekly(bridge, n);
    const me = await loadUser(this);
    const h = await bridge.getHallOfFame({ period, limit: 50, gameMode: 'practice' });
    if (h.ok) await ensureNameFont([...h.value.leaderboard, ...(h.value.currentPlayer ? [h.value.currentPlayer] : [])].map((e) => e.displayName));
    if (!this.sys.isActive() || n !== this.req) return;
    this.you?.destroy();
    this.you = null;
    for (const r of this.list.rows as HofRow[]) r.destroy();
    if (!h.ok) {
      this.list.setRows([]);
      this.status.setText(t('hof.unavailable'));
    } else {
      const cur = h.value.currentPlayer ?? null;
      if (cur) this.you = new HofRow(this, 'you', cur, true);
      this.list.setRows(h.value.leaderboard.map((e, i) => new HofRow(this, `top-${i + 1}`, e, e.userId === me.id)));
      this.status.setText(cur ? '' : t('hof.noRun'));
      this.foot.setText(t('hof.count', { n: h.value.leaderboard.length, total: h.value.totalPlayers }));
    }
    this.loaded = true;
    this.doLayout();
  }

  protected layoutBody(a: { x: number; y: number; w: number; h: number }, portrait: boolean): void {
    let y = a.y;
    if (!portrait && a.h < 300) {
      // Horizontal bajo: YOU a la izquierda (estrecha), TOP a la derecha con el resto del ancho y su contador «N of M»
      // en la línea de TOP. El aviso sin partida se parte en líneas dentro de su columna, sin llegar a TOP.
      const lw = Math.min(a.w, 900);
      const lx = a.x + (a.w - lw) / 2;
      y += this.tabs.place(lx, y, lw) + 10;
      const lcol = Math.floor((lw - 16) * 0.42);
      const rx = lx + lcol + 16;
      const rcol = lx + lw - rx;
      this.youLbl.setPosition(lx, y);
      this.you?.place(lx, y + 24, lcol, 52);
      this.status.setWordWrapWidth(lcol, true).setPosition(lx, y + 24 + (this.you ? 60 : 0));
      this.topLbl.setPosition(rx, y);
      this.foot.setOrigin(1, 0).setPosition(rx + rcol, y + 2);
      this.list.place(rx, y + 24, rcol, a.y + a.h - y - 24);
      return;
    }
    const lw = Math.min(a.w, 640);
    const lx = a.x + (a.w - lw) / 2;
    y += this.tabs.place(lx, y, lw) + 10;
    this.youLbl.setPosition(lx, y); y += 24;
    if (this.you) { this.you.place(lx, y, lw, 52); y += 60; }
    this.status.setWordWrapWidth(lw, true).setPosition(lx, y);
    if (this.status.text) y += this.status.height + 8;
    this.topLbl.setPosition(lx, y); y += 24;
    this.foot.setOrigin(0.5, 1).setPosition(lx + lw / 2, a.y + a.h);
    this.list.place(lx, y, lw, a.y + a.h - 24 - y);
  }

  protected bodyBounds(): UiBound[] {
    const out = [...this.tabs.bounds(), textBound('you-label', this.youLbl), textBound('top-label', this.topLbl), ...(this.you?.bounds() ?? []), ...this.list.bounds()];
    if (this.status.text) out.push(textBound('status', this.status));
    if (this.foot.text) out.push(textBound('foot', this.foot));
    return out;
  }
}
