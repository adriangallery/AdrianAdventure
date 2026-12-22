/**
 * F12.6b (plan FUNTICO_ADVENTURE): una sala. Fases: comprobar la plaza → confirmar (precio exacto y un solo intento) →
 * TriageScene con la semilla de la sala → entregar → tabla (esperando a los demás o final). También es la pantalla a la
 * que se vuelve al recargar: lo que se enseña sale SIEMPRE del estado de la plaza en el servidor (`getRoomState`).
 *
 * Nunca se cobra dos veces ni sin confirmar: solo cobra `joinRoom`, solo se llama desde el botón de confirmar (o su
 * RETRY, que repite la misma llamada, que no vuelve a cobrar), y si el precio cambió se vuelve a pedir confirmación.
 * Gancho de QA: `window.__funtico.screen` = { name: 'room', phase(), alert(), score(), table(), uiBounds }.
 */
import { ensureNameFont, t } from '../i18n';
import Phaser from 'phaser';
import type { FunticoBridge, FunticoError, RoomEntryConfirmation, RoomInfo, RoomState } from '../FunticoBridge';
import type { HallOfFamePlayerEntry, RoomLeaderboardViewModel } from '../sdk/FunticoPhaserSDK';
import { Button, C, MIN_TEXT, REG, textBound, txt, type UiBound } from '../ui';
import { LOBBY, Screen, ScrollList } from '../lobby/Screen';
import { HofRow } from '../lobby/HallOfFameScene';
import { IconButton, loadUser } from '../lobby/widgets';
import { catalogId, generateRun } from '../triage/triage.js';
import type { TriageCatalog } from '../triage/triage';
import type { TriageModel } from '../triage/TriageModel';
import catalog from '../triage/catalog.json';
import { gameEventsFor } from '../triage/verifierEvents';
import { entryText, joinErrorText, loadErrorText, markRoom, money, potText, roomMarks, sendErrorText, splitParts, unmarkRoom } from './flow';

const CATALOG = catalog as unknown as TriageCatalog;
/** Cada cuánto se vuelve a mirar la tabla mientras faltan jugadores. */
const POLL_MS = 15000;

type Phase = 'loading' | 'confirm' | 'seat' | 'error' | 'result';
interface Area { x: number; y: number; w: number; h: number }

export class RoomScene extends Screen {
  private roomId = '';
  private model: TriageModel | null = null;
  private phase: Phase = 'loading';
  private info: RoomInfo | null = null;
  private userId: number | null = null;
  private score: number | null = null;
  private board: RoomLeaderboardViewModel | null = null;
  private error: FunticoError | null = null;
  private main!: Button;
  private exit!: Button;
  private onMain: (() => void) | null = null;
  /** Bloques de texto de arriba abajo: datos, aviso en rojo y nota en amarillo. */
  private infoTxt!: Phaser.GameObjects.Text;
  private alertTxt!: Phaser.GameObjects.Text;
  private noteTxt!: Phaser.GameObjects.Text;
  private list!: ScrollList;
  private up!: IconButton;
  private down!: IconButton;
  private busy = false;
  private visit = 0;

  constructor() { super('RoomScene'); }

  /** Sin datos (vuelta desde Ajustes) sigue con la misma sala, y con la partida si aún no se había entregado. */
  init(data?: { from?: string; roomId?: string; model?: TriageModel }): void {
    this.from = 'RoomsScene';
    if (!data?.roomId) return;
    this.roomId = data.roomId;
    this.model = data.model ?? null;
    this.score = null;
    this.info = null;
  }

  create(): void {
    this.visit++;
    this.busy = false;
    this.board = null;
    this.error = null;
    this.infoTxt = txt(this, '', 16, C.white, 'center').setOrigin(0.5, 0);
    this.alertTxt = txt(this, '', 16, C.red, 'center').setOrigin(0.5, 0);
    this.noteTxt = txt(this, '', 16, C.yellow, 'center').setOrigin(0.5, 0);
    this.main = new Button(this, 'room-main', '', () => this.onMain?.(), { fill: 0x2a2450 });
    this.main.bg.setStrokeStyle(3, C.yellowN);
    this.exit = new Button(this, 'room-exit', t('rooms.lobby'), () => this.leave());
    this.list = new ScrollList(this, 52, 8);
    this.up = new IconButton(this, 'room-up', 'up', () => this.list.step(-1));
    this.down = new IconButton(this, 'room-down', 'down', () => this.list.step(1));
    this.setupScreen('room', t('rooms.title'));
    const hook = (window as unknown as { __funtico: Record<string, unknown> }).__funtico.screen as Record<string, unknown>;
    Object.assign(hook, {
      phase: () => this.phase, busy: () => this.busy, alert: () => this.alertTxt.text, info: () => this.infoTxt.text, note: () => this.noteTxt.text,
      rows: () => (this.list.rows as HofRow[]).map((r) => r.shownName()),
      score: () => this.score, error: () => this.error, roomId: () => this.roomId, pending: () => this.board?.IsPending ?? null,
      table: () => (this.board?.LeaderboardItems ?? []).map((r) => ({ place: r.Place, name: r.PlayerName, score: r.Score, me: r.UserId === this.userId })),
    });
    this.time.addEvent({ delay: POLL_MS, loop: true, callback: () => { if (this.phase === 'result' && (!this.board || this.board.IsPending)) void this.loadBoard(); } });
    void this.open();
  }

  private get bridge(): FunticoBridge { return this.registry.get(REG.bridge) as FunticoBridge; }

  /** Tras una espera: ¿sigue esta misma visita a la pantalla? */
  private alive(visit: number): boolean { return visit === this.visit && this.sys.isActive(); }

  // ───────────────────────────── Fases ─────────────────────────────

  private show(phase: Phase, o: { info?: string[]; alert?: string; note?: string; main?: string; onMain?: () => void; exit?: string; onExit?: () => void } = {}): void {
    this.phase = phase;
    if (phase !== 'error') this.error = null;
    this.heading.setText(this.info ? t(`rooms.tier${this.info.tier}`) : t('rooms.title'));
    this.infoTxt.setText((o.info ?? []).filter(Boolean).join('\n'));
    this.alertTxt.setText(o.alert ?? '');
    this.noteTxt.setText(o.note ?? '');
    this.main.setText(o.main ?? '').setVisible(!!o.main);
    this.onMain = o.onMain ?? null;
    this.exit.setText(o.exit ?? t('rooms.lobby')).setVisible(phase !== 'loading');
    this.leave = o.onExit ?? (() => this.scene.start(LOBBY));
    this.doLayout();
  }
  private leave: () => void = () => this.scene.start(LOBBY);

  private loading(key: string): void { this.show('loading', { note: t(key) }); }

  private fail(e: FunticoError, text: string, retry: (() => void) | null): void {
    this.show('error', { info: [text], main: t(retry ? 'rooms.retry' : 'rooms.others'), onMain: retry ?? (() => this.scene.start('RoomsScene')) });
    this.error = e;
  }

  /** Qué pasa con la plaza, según el servidor. */
  private async open(): Promise<void> {
    const v = this.visit;
    this.loading('rooms.opening');
    const ready = await this.bridge.init();
    if (!this.alive(v)) return;
    if (!ready.ok) return this.fail(ready.error, loadErrorText(ready.error), () => void this.open());
    this.userId = (await loadUser(this)).id;
    if (!this.alive(v)) return;
    const mark = roomMarks(this.userId).find((m) => m.info.id === this.roomId);
    this.info ??= mark?.info ?? null;
    if (this.model) return this.send(this.model);
    const [st, rooms] = await Promise.all([this.bridge.getRoomState(this.roomId), this.bridge.listRooms()]);
    if (!this.alive(v)) return;
    const listed = rooms.ok ? rooms.value.find((r) => r.id === this.roomId) : undefined;
    if (!st.ok && st.error.status !== 404) return this.fail(st.error, loadErrorText(st.error), () => void this.open());
    const s: RoomState | null = st.ok ? st.value : null;
    this.info = listed ?? this.info;
    if (s?.joined) {
      if (this.info && !mark) markRoom(this.userId, this.info, false);
      this.score = s.score;
      if (s.rejected) { this.finished(); return this.fail({ code: 'rejected', message: s.rejected, serverCode: s.rejected }, t('rooms.err.rejected', { code: ` (${s.rejected})` }), null); }
      if (s.submitted) return this.result();
      if (s.validated) return this.send(null);
      if (s.started && s.expiresAt !== null && s.serverTime > s.expiresAt) { this.finished(); return this.fail({ code: 'rejected', message: 'run_expired', serverCode: 'run_expired' }, t('rooms.err.expired'), null); }
      return this.show('seat', { info: this.facts(), note: t(s.started ? 'rooms.running' : 'rooms.seat'), main: t(s.started ? 'rooms.resume' : 'rooms.play'), onMain: () => void this.play() });
    }
    if (!rooms.ok) return this.fail(rooms.error, loadErrorText(rooms.error), () => void this.open());
    if (!listed) {
      if (mark) unmarkRoom(this.userId, this.roomId);
      return this.fail({ code: 'rejected', message: 'not listed' }, t('rooms.err.gone'), null);
    }
    // Pagada según Funtico y aún sin sesión aquí. Se confirma lo que se ha enseñado, que es «no pagarás»: con 0, el
    // servidor recupera la plaza si está pagada y, si no lo estuviera, responde `fee_changed` sin cobrar.
    if (listed.prePaid) {
      return this.show('seat', { info: this.facts(), note: t('rooms.seat'), main: t('rooms.play'), onMain: () => void this.enter({ confirmed: true, entryFee: 0, currency: 0 }) });
    }
    this.confirm(mark && !mark.done ? t('rooms.unsure') : '');
  }

  private facts(): string[] {
    const r = this.info;
    return r ? [t('rooms.seats', { n: r.size }), entryText(r), potText(r), splitParts(r).join('  ')] : [];
  }

  private confirm(alert = ''): void {
    const r = this.info;
    if (!r) return;
    this.show('confirm', {
      info: this.facts(), alert, note: t('rooms.oneTry'),
      main: r.isFree ? t('rooms.enterFree') : t('rooms.pay', { fee: money(r.entryFee) }),
      onMain: () => void this.enter({ confirmed: true, entryFee: r.entryFee, currency: r.currency }),
      exit: t('rooms.cancel'), onExit: () => this.scene.start('RoomsScene'),
    });
  }

  /** Lo único que cobra. `c` son la entrada y la moneda que se le enseñaron al jugador. */
  private async enter(c: RoomEntryConfirmation): Promise<void> {
    const r = this.info;
    if (this.busy || !r) return;
    const v = this.visit;
    this.busy = true;
    markRoom(this.userId, r, false);
    this.loading('rooms.entering');
    const j = await this.bridge.joinRoom(this.roomId, c);
    if (this.visit === v) this.busy = false;
    if (j.ok) { if (this.alive(v)) await this.play(); return; }
    const e = j.error;
    // Sin respuesta clara la nota se queda: al volver se pregunta por la plaza. Con un no rotundo, no hay plaza.
    if (e.code !== 'network' && e.status !== 401 && e.serverCode !== 'room_already_played') unmarkRoom(this.userId, this.roomId);
    if (!this.alive(v)) return;
    if (e.serverCode === 'fee_changed') return this.feeChanged();
    if (e.serverCode === 'room_already_played') return this.open();
    this.fail(e, joinErrorText(e), e.code === 'network' ? () => void this.enter(c) : null);
  }

  private async feeChanged(): Promise<void> {
    const v = this.visit;
    const rooms = await this.bridge.listRooms();
    if (!this.alive(v)) return;
    if (!rooms.ok) return this.fail(rooms.error, loadErrorText(rooms.error), () => void this.feeChanged());
    const now = rooms.value.find((r) => r.id === this.roomId);
    if (!now) return this.fail({ code: 'rejected', message: 'not listed' }, t('rooms.err.gone'), null);
    this.info = now;
    this.confirm(t('rooms.changed'));
  }

  /** Con la plaza ya segura: semilla y reloj del servidor. Repetirla reanuda el mismo intento. */
  private async play(): Promise<void> {
    if (this.busy) return;
    const v = this.visit;
    this.busy = true;
    this.loading('rooms.entering');
    const r = await this.bridge.startRoom(this.roomId);
    if (!this.alive(v)) return;
    this.busy = false;
    if (!r.ok) {
      if (r.error.serverCode === 'room_already_played') return this.open();
      if (r.error.serverCode === 'run_expired') this.finished();
      return this.fail(r.error, loadErrorText(r.error), r.error.code === 'network' ? () => void this.play() : null);
    }
    const k = r.value;
    // en simulado el catálogo viene vacío: no hay otro servidor con el que comparar
    if (k.catalog && k.catalog !== catalogId(CATALOG)) {
      const e: FunticoError = { code: 'rejected', message: `catalog ${k.catalog}`, serverCode: 'catalog_mismatch' };
      return this.fail(e, loadErrorText(e), null);
    }
    const startedWallMs = k.resumed && k.startedAt !== undefined ? Date.now() - Math.max(0, k.serverTime - k.startedAt) : null;
    this.scene.start('TriageScene', { run: generateRun(k.seed, CATALOG), runId: k.runId, room: this.roomId, startedWallMs });
  }

  /** Entrega. `m` null: el servidor ya tiene la partida validada y solo falta que llegue a Funtico. */
  private async send(m: TriageModel | null): Promise<void> {
    if (this.busy) return;
    const v = this.visit;
    this.busy = true;
    this.score = m ? m.result().score : this.score;
    this.loading('rooms.sending');
    const r = await this.bridge.submitRoom(this.roomId, this.score ?? 0, m ? gameEventsFor(catalogId(CATALOG), m.taps) : []);
    if (r.ok || (r.error.code !== 'network' && r.error.status !== 401 && r.error.code !== 'not_initialized')) {
      // entregada, o rechazada sin vuelta atrás: la partida guardada ya no hace falta
      this.finished();
      this.model = null;
      this.bridge.closeSession();
    }
    if (!this.alive(v)) return;
    this.busy = false;
    if (!r.ok) return this.fail(r.error, sendErrorText(r.error), r.error.code === 'network' ? () => void this.send(m) : null);
    this.score = r.value.score;
    this.result();
  }

  private finished(): void { if (this.info) markRoom(this.userId, this.info, true); }

  // ───────────────────────────── Resultado ─────────────────────────────

  private result(): void {
    this.finished();
    this.loading('rooms.opening');
    void this.loadBoard();
  }

  private async loadBoard(): Promise<void> {
    const v = this.visit;
    const b = await this.bridge.getRoomLeaderboard(this.roomId);
    if (!this.alive(v)) return;
    if (b.ok) {
      await ensureNameFont(b.value.LeaderboardItems.map((e) => e.PlayerName));
      if (!this.alive(v)) return;
      this.board = b.value;
      for (const r of this.list.rows as HofRow[]) r.destroy();
      this.list.setRows(b.value.LeaderboardItems.map((e, i) => new HofRow(this, `place-${i + 1}`, this.entry(e), e.UserId === this.userId, true)));
    }
    this.show('result', {
      info: [this.score === null ? '' : t('rooms.score', { n: this.score })],
      note: this.board ? this.boardText(this.board) : t('rooms.noTable'),
      main: t('rooms.others'), onMain: () => this.scene.start('RoomsScene'),
    });
  }

  private entry(e: RoomLeaderboardViewModel['LeaderboardItems'][number]): HallOfFamePlayerEntry {
    return { userId: e.UserId, funticoId: 0, displayName: e.PlayerName, avatarUrl: e.AvatarUrl ?? null, rank: e.Place, totalPoints: e.Score, gamesPlayed: 1, playedAt: null };
  }

  private boardText(b: RoomLeaderboardViewModel): string {
    if (b.ClosedUnsuccessfully) return t('rooms.failed');
    const size = this.info?.size ?? 0;
    const n = b.LeaderboardItems.length;
    if (b.IsPending) return size > n ? t('rooms.waiting', { n, size }) : t('rooms.settling');
    const place = parseInt(b.UserPlace, 10);
    return [place > 0 ? t('rooms.final', { place }) : t('rooms.finalNoPlace'), b.YourTicoEarnings > 0 ? t('rooms.won', { n: money(b.YourTicoEarnings) }) : ''].filter(Boolean).join('\n');
  }

  // ───────────────────────────── Layout ─────────────────────────────

  update(): void { this.arrows(); }

  private arrows(): void {
    const o = this.list.overflow();
    const any = this.phase === 'result' && this.list.rows.length > 0 && (o.up || o.down);
    this.up.setVisible(any); this.down.setVisible(any);
    this.up.icon.setAlpha(o.up ? 1 : 0.3); this.down.icon.setAlpha(o.down ? 1 : 0.3);
  }

  private blocks(): Phaser.GameObjects.Text[] { return [this.infoTxt, this.alertTxt, this.noteTxt].filter((o) => o.text); }

  /** Textos centrados en el hueco, con la fuente más grande con la que caben. Devuelve la y del final. */
  private placeTexts(a: Area, center: boolean): number {
    const bs = this.blocks();
    let gap = 16;
    const height = () => bs.reduce((s, o) => s + o.height, 0) + gap * Math.max(0, bs.length - 1);
    for (let px = 18; px >= 10; px--) {
      gap = px > MIN_TEXT ? 16 : 10;
      for (const o of bs) o.setFontSize(px).setLineSpacing(Math.round(px * 0.45)).setWordWrapWidth(a.w, true);
      if (height() <= a.h) break;
    }
    let y = a.y + (center ? Math.max(0, (a.h - height()) / 2) : 0);
    for (const o of bs) { o.setPosition(Math.round(a.x + a.w / 2), Math.round(y)); y += o.height + gap; }
    return y - gap;
  }

  protected layoutBody(a: Area, portrait: boolean): void {
    const table = this.phase === 'result' && this.list.rows.length > 0;
    for (const r of this.list.rows) if (!table) r.setVisible(false);
    const buttons = this.phase === 'loading' ? [] : [...(this.onMain ? [this.main] : []), this.exit];
    if (portrait) {
      const w = Math.min(a.w, 560);
      const x = a.x + (a.w - w) / 2;
      const top = this.stack(buttons, x, a.y + a.h, w, 56);
      const area = { x, y: a.y + 6, w, h: top - 16 - a.y - 6 };
      if (!table) { this.placeTexts(area, true); return; }
      const need = this.list.rows.length * 60 - 8;
      const y = this.placeTexts({ ...area, h: Math.max(90, area.h - need - 20) }, false) + 20;
      this.placeTable(x, y, w, top - 16 - y, 52);
      return;
    }
    const w = Math.min(a.w, 960);
    const x = a.x + (a.w - w) / 2;
    if (table) {
      const lw = Math.round((w - 16) * 0.48);
      // Muy bajo (568x320): solo LOBBY; a las salas se vuelve con la flecha de la barra
      const few = a.h < 230;
      this.main.setVisible(!few);
      const top = this.stack(few ? [this.exit] : buttons, x, a.y + a.h, lw, 44);
      this.placeTexts({ x, y: a.y, w: lw, h: top - 8 - a.y }, true);
      this.placeTable(x + lw + 16, a.y, w - lw - 16, a.h, 44);
      return;
    }
    if (!buttons.length) { this.placeTexts({ x, y: a.y, w, h: a.h }, true); return; }
    const lw = Math.round((w - 20) * 0.62);
    const bx = x + lw + 20;
    this.placeTexts({ x, y: a.y, w: lw, h: a.h }, true);
    const top = this.stack(buttons, bx, a.y + a.h, w - lw - 20, 52);
    this.stack(buttons, bx, a.y + a.h - (top - a.y) / 2, w - lw - 20, 52);
  }

  /** Botones apilados con el último acabando en `bottom`; devuelve la y del primero. */
  private stack(bs: Button[], x: number, bottom: number, w: number, h: number): number {
    let y = bottom;
    for (const b of [...bs].reverse()) {
      const hh = b.place(x, 0, w, h);
      y -= hh;
      b.place(x, y, w, h);
      y -= 8;
    }
    return bs.length ? y + 8 : bottom;
  }

  private placeTable(x: number, y: number, w: number, h: number, rowH: number): void {
    this.list.rowH = rowH;
    this.list.gap = rowH > 44 ? 8 : 6;
    const over = this.list.rows.length * (rowH + this.list.gap) - this.list.gap > h;
    this.list.place(x, y, over ? w - 56 : w, h);
    this.up.place(x + w - 48, y);
    this.down.place(x + w - 48, y + h - 48);
    this.arrows();
  }

  protected bodyBounds(): UiBound[] {
    const out: UiBound[] = [];
    for (const [id, o] of [['info', this.infoTxt], ['alert', this.alertTxt], ['note', this.noteTxt]] as const) if (o.text) out.push(textBound(id, o));
    for (const b of [this.main, this.exit, this.up, this.down]) if (b.bg.visible) out.push(b.bound());
    if (this.phase === 'result') out.push(...this.list.bounds());
    return out;
  }
}
