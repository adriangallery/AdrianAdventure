/**
 * F12.6b (plan FUNTICO_ADVENTURE): una sala. Fases: comprobar la plaza → confirmar (precio exacto y un solo intento) →
 * TriageScene con la semilla de la sala → entregar → tabla (esperando a los demás o final). También es la pantalla a la
 * que se vuelve al recargar: lo que se enseña sale SIEMPRE del estado de la plaza en el servidor (`getRoomState`).
 *
 * Una partida acabada y sin entregar se guarda por sala en memoria (flow.ts) hasta que el servidor la tiene, y una a
 * medias se busca en las sesiones guardadas: volver a la sala nunca empieza de cero un intento ya jugado. Tras cada
 * espera, lo que se apunta es de la sala que preguntó; la pantalla (y la sesión activa) solo se toca si sigue siendo ella.
 *
 * Nunca se cobra dos veces ni sin confirmar: solo cobra `joinRoom`, solo se llama desde el botón de confirmar (o su
 * RETRY, que repite la misma llamada, que no vuelve a cobrar), y si el precio cambió se vuelve a pedir confirmación.
 * «Comprobar mi entrada» usa la misma llamada con `ASK`, que no puede cobrar.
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
import { resumeSceneData } from '../triage/resume';
import {
  bareRoom, boardId, dropRun, entryText, feeLabel, feeText, heldFee, heldStep, isBare, isPaid, joinErrorText, joinRefused, joinUnclear, keepRun, loadErrorText, lowBalance, markPaid, markRoom, money, nextRoom, openStep, paidSettled, placePrize, potText, releaseStands, roomMarks, roomUnknown, savedRun, seeRooms, seenRoom,
  potBelowEntries, sendErrorText, sendStep, splitKnown, splitParts, splitTable, tierText, unclearText, unmarkRoom, unsentRun, waitAlert, waitTime,
} from './flow';

const CATALOG = catalog as unknown as TriageCatalog;
/** Cada cuánto se vuelve a mirar la tabla mientras faltan jugadores. */
const POLL_MS = 15000;
/** Tope de espera a la lista de salas en el resultado: sin ella se enseña igual, sin «Otra». */
const LIST_MS = 3000;
/** Recién pintada la confirmación, PAGAR (y RENUNCIAR) no atienden: el toque iba al botón de la pantalla anterior. */
const PAY_GUARD_MS = 400;
/**
 * Preguntar sin pagar: una entrada que ninguna sala tiene. El servidor da la plaza si ya estaba pagada (no mira el precio)
 * y, si no, responde `fee_changed` sin cobrar ni apuntar a nadie, tampoco en una gratis (con 0 sí entraría).
 */
const ASK: RoomEntryConfirmation = { confirmed: true, entryFee: Number.MIN_VALUE, currency: 0 };

/** Veces que la sesión guardada no se deja leer antes de ofrecer seguir sin ella: el SDK no distingue un corte de red. */
const BLIND_AFTER = 2;

type Phase = 'loading' | 'confirm' | 'seat' | 'error' | 'result';
/** Hasta cuándo no deja pagar el servidor y el aviso según lo que falte (ms). */
interface Wait { until: number; text: (ms: number) => string }
interface Area { x: number; y: number; w: number; h: number }
/** Alto útil por debajo del cual la pantalla es «baja» (568x320 deja 188; 844x390, 258). */
const LOW_H = 230;
/** Interlineado apretado: se salta el mínimo del japonés (10 px, ver `txt`), que con 16 px de letra no cabe en pantallas bajas. */
const tightLines = (o: Phaser.GameObjects.Text, px: number) => Phaser.GameObjects.Text.prototype.setLineSpacing.call(o, Math.max(3, Math.round(px * 0.3)));

export class RoomScene extends Screen {
  private roomId = '';
  private model: TriageModel | null = null;
  private phase: Phase = 'loading';
  private info: RoomInfo | null = null;
  private userId: number | null = null;
  /** Id de este jugador en la tabla (en live no es el UserId). */
  private rowId: number | null = null;
  private score: number | null = null;
  private board: RoomLeaderboardViewModel | null = null;
  private error: FunticoError | null = null;
  /** Otra sala del mismo nivel para «Otra · precio»; undefined = aún sin mirar. */
  private another: RoomInfo | null | undefined;
  private main!: Button;
  private alt!: Button;
  private exit!: Button;
  private onMain: (() => void) | null = null;
  /** Segundo botón: seguir sin los toques guardados, renunciar a una reserva u «Otras salas» en el resultado. */
  private onAlt: (() => void) | null = null;
  /** Bloques de texto de arriba abajo: datos, aviso en rojo y nota en amarillo. */
  private infoTxt!: Phaser.GameObjects.Text;
  /** Tabla de reparto (una columna por puesto) y la nota de la comisión; solo en la confirmación. */
  private cols: Phaser.GameObjects.Text[] = [];
  private feeTxt!: Phaser.GameObjects.Text;
  private alertTxt!: Phaser.GameObjects.Text;
  private noteTxt!: Phaser.GameObjects.Text;
  /** Precio nuevo cuando ha cambiado: normalmente va en la nota; en `strip`, aparte y en la fila de los datos. */
  private price = '';
  private priceTxt!: Phaser.GameObjects.Text;
  /** Textos que `strip` ha pasado a una línea, con el original para volver al girar. */
  private joined = new Map<Phaser.GameObjects.Text, string>();
  private list!: ScrollList;
  private up!: IconButton;
  private down!: IconButton;
  private busy = false;
  /** Cuándo se pintó la confirmación. */
  private confirmAt = 0;
  /** Cuenta atrás del aviso de la confirmación, si el servidor aún no deja pagar. */
  private wait: Wait | null = null;
  private visit = 0;
  /** Nº de la última entrada pedida por sala: el «no» tardío de una anterior no borra la nota de la última. */
  private tries = new Map<string, number>();
  /** Entradas sin aclarar en esta visita (`joinUnclear`): a la segunda ya no se ofrece repetirla. Confirmar otra vez no lo pone a 0. */
  private unclears = 0;
  /** Fallos seguidos leyendo la sesión guardada. */
  private unread = 0;
  /** La sesión activa del puente es la de esta carrera (se viene de jugarla). */
  private ownSession = false;

  constructor() { super('RoomScene'); }

  /** Sin datos (vuelta desde Ajustes) sigue con la misma sala. La partida sin entregar, si la hay, se recupera siempre. */
  init(data?: { from?: string; roomId?: string; model?: TriageModel }): void {
    this.from = 'RoomsScene';
    this.ownSession = !!data?.model;
    if (data?.roomId) {
      this.roomId = data.roomId;
      this.score = null;
      this.info = null;
      if (data.model) keepRun(data.roomId, data.model);
    }
    this.model = unsentRun(this.roomId);
  }

  create(): void {
    this.visit++;
    this.busy = false;
    this.board = null;
    this.another = undefined;
    this.error = null;
    this.unclears = 0;
    this.unread = 0;
    this.infoTxt = txt(this, '', 16, C.white, 'center').setOrigin(0.5, 0);
    this.cols = [];
    this.feeTxt = txt(this, '', 16, C.lilac, 'center').setOrigin(0.5, 0);
    this.alertTxt = txt(this, '', 16, C.red, 'center').setOrigin(0.5, 0);
    this.noteTxt = txt(this, '', 16, C.yellow, 'center').setOrigin(0.5, 0);
    this.priceTxt = txt(this, '', 16, C.yellow, 'center').setOrigin(0.5, 0);
    this.price = '';
    this.joined.clear();
    this.main = new Button(this, 'room-main', '', () => { if (!this.tooSoon()) this.onMain?.(); }, { fill: 0x2a2450 });
    this.main.bg.setStrokeStyle(3, C.yellowN);
    this.alt = new Button(this, 'room-alt', '', () => { if (!this.tooSoon()) this.onAlt?.(); });
    this.exit = new Button(this, 'room-exit', t('rooms.lobby'), () => this.leave());
    this.list = new ScrollList(this, 52, 8);
    this.up = new IconButton(this, 'room-up', 'up', () => this.list.step(-1));
    this.down = new IconButton(this, 'room-down', 'down', () => this.list.step(1));
    this.setupScreen('room', t('rooms.title'));
    const hook = (window as unknown as { __funtico: Record<string, unknown> }).__funtico.screen as Record<string, unknown>;
    Object.assign(hook, {
      phase: () => this.phase, busy: () => this.busy, alert: () => this.alertTxt.text, info: () => this.infoTxt.text, split: () => this.cols.map((c) => c.text), fee: () => this.feeTxt.text, note: () => this.noteTxt.text,
      rows: () => (this.list.rows as HofRow[]).map((r) => r.shownName()),
      prizes: () => (this.list.rows as HofRow[]).map((r) => r.footText()), score: () => this.score, error: () => this.error, roomId: () => this.roomId, pending: () => this.board?.IsPending ?? null,
      table: () => (this.board?.LeaderboardItems ?? []).map((r) => ({ place: r.Place, name: r.PlayerName, score: r.Score, me: r.UserId === this.rowId })),
    });
    this.time.addEvent({ delay: POLL_MS, loop: true, callback: () => { if (this.phase === 'result' && (!this.board || this.board.IsPending)) void this.loadBoard(); } });
    this.time.addEvent({ delay: 1000, loop: true, callback: () => this.tick() });
    void this.open();
  }

  private get bridge(): FunticoBridge { return this.registry.get(REG.bridge) as FunticoBridge; }

  private async rooms(): ReturnType<FunticoBridge['listRooms']> {
    const r = await this.bridge.listRooms();
    if (r.ok) seeRooms(r.value);
    return r;
  }

  /** Tras una espera: ¿sigue esta misma visita a la pantalla? */
  private alive(visit: number): boolean { return visit === this.visit && this.sys.isActive(); }

  private tooSoon(): boolean { return this.phase === 'confirm' && Date.now() - this.confirmAt < PAY_GUARD_MS; }

  // ───────────────────────────── Fases ─────────────────────────────

  private show(phase: Phase, o: { info?: string[]; split?: RoomInfo; fee?: string; price?: string; alert?: string; note?: string; main?: string; onMain?: () => void; alt?: string; onAlt?: () => void; exit?: string; onExit?: () => void } = {}): void {
    this.unjoin();
    this.phase = phase;
    this.wait = null;
    this.price = o.price ?? '';
    if (phase !== 'error') this.error = null;
    this.heading.setText(tierText(this.info));
    this.infoTxt.setText((o.info ?? []).filter(Boolean).join('\n'));
    this.alertTxt.setText(o.alert ?? '');
    for (const c of this.cols) c.destroy();
    this.cols = (o.split ? splitTable(o.split) : []).map((x) => txt(this, `${t('rooms.rank', { place: x.place })}\n${x.prize}`, 16, x.prize === '—' ? C.lilacDim : C.yellow, 'center').setOrigin(0.5, 0));
    this.feeTxt.setText(o.fee ?? '');
    this.noteTxt.setText(o.note ?? '');
    this.main.setText(o.main ?? '').setVisible(!!o.main);
    this.onMain = o.onMain ?? null;
    this.alt.setText(o.onAlt ? o.alt ?? t('rooms.goBlind') : '').setVisible(!!o.onAlt);
    this.onAlt = o.onAlt ?? null;
    this.exit.setText(o.exit ?? t('rooms.lobby')).setVisible(phase !== 'loading');
    this.leave = o.onExit ?? (() => this.scene.start(LOBBY));
    this.doLayout();
  }
  private leave: () => void = () => this.scene.start(LOBBY);

  private loading(key: string): void { this.show('loading', { note: t(key) }); }

  private fail(e: FunticoError, text: string, retry: (() => void) | null, onAlt?: () => void): void {
    this.show('error', { info: [text], main: t(retry ? 'rooms.retry' : 'rooms.others'), onMain: retry ?? (() => this.scene.start('RoomsScene')), onAlt });
    this.error = e;
  }

  /** Qué pasa con la plaza, según el servidor. */
  private async open(): Promise<void> {
    const v = this.visit;
    this.loading('rooms.opening');
    const ready = await this.bridge.init();
    if (!this.alive(v)) return;
    if (!ready.ok) return this.fail(ready.error, loadErrorText(ready.error), () => void this.open());
    const me = await loadUser(this);
    if (!this.alive(v)) return;
    this.userId = me.id;
    this.rowId = boardId(this.bridge.mode, me);
    // Sin saber quién es no se puede apuntar la entrada, así que no se ofrece pagar. Entregar sí: no depende de la nota
    if (me.id === null && !this.model) {
      const e: FunticoError = { code: 'network', message: 'no user' };
      return this.fail(e, loadErrorText(e), () => void this.open());
    }
    const mark = roomMarks(this.userId).find((m) => m.info.id === this.roomId);
    this.info ??= mark?.info ?? seenRoom(this.roomId);
    if (this.model) return this.send(this.model);
    const [st, rooms] = await Promise.all([this.bridge.getRoomState(this.roomId), this.rooms()]);
    if (!this.alive(v)) return;
    const listed = rooms.ok ? rooms.value.find((r) => r.id === this.roomId) : undefined;
    if (!st.ok && !roomUnknown(st.error)) return this.fail(st.error, loadErrorText(st.error), () => void this.open());
    const s = st.ok ? st.value : null;
    this.info = listed ?? this.info;
    // una reserva de otro dispositivo también se apunta aquí; la nota que ya hay (renunciada o no) no se toca
    const earlier = s?.reserved ?? s?.doubt;
    if (!s?.joined && earlier && listed && !mark) markRoom(this.userId, heldStep(listed, earlier).info, false);
    if (s?.joined) {
      // sin la lista ni haberla visto aquí se apunta con lo que hay; con la lista, se completa. Renunciada y al final con plaza: vuelve
      this.info ??= bareRoom(this.roomId);
      if (!mark || mark.released || mark.paid) markRoom(this.userId, this.info, false, false, false);
      else if (listed && isBare(mark.info)) markRoom(this.userId, listed, mark.done);
      this.score = s.score;
    } else if (listed?.prePaid && !listed.isFree) markPaid(this.userId, listed); // el estado del relay no lo sabe
    const again = () => void this.open();
    switch (openStep(s, rooms.ok, listed, mark)) {
      case 'rejected': return this.closed(s?.rejected ?? '');
      case 'expired': return this.closed('run_expired');
      case 'result': return this.result();
      case 'deliver': return void this.send(null);
      case 'resume': return this.show('seat', { info: this.facts(), note: t('rooms.running'), main: t('rooms.resume'), onMain: () => void this.play() });
      case 'play': return this.seat();
      case 'listDown': return rooms.ok ? undefined : this.fail(rooms.error, loadErrorText(rooms.error), again);
      case 'check': {
        // sin nota ni lista vale lo visto antes y, si tampoco, la reserva: sin nada, la plaza que se recupere no se podría apuntar
        const known = listed ?? this.info;
        return this.check(mark?.info ?? (earlier ? (known ? heldStep(known, earlier).info : bareRoom(this.roomId, earlier)) : known), earlier);
      }
      case 'gone':
        unmarkRoom(this.userId, this.roomId); // solo llega aquí una nota ya terminada, o ninguna
        return this.fail({ code: 'rejected', message: 'not listed' }, t('rooms.err.gone'), null);
      // Pagada según Funtico y aún sin sesión aquí. Se confirma lo que se ha enseñado, que es «no pagarás»: con 0, el
      // servidor recupera la plaza si está pagada y, si no lo estuviera, responde `fee_changed` sin cobrar.
      case 'prePaid': return this.show('seat', { info: this.facts(), note: t('rooms.seat'), main: t('rooms.play'), onMain: () => void this.enter({ confirmed: true, entryFee: 0, currency: 0 }) });
      case 'noSplit': return this.noSplit();
      case 'confirm':
        if (s?.reserved && listed) return this.held(listed, s.reserved, s.waitMs);
        if (s?.doubt && listed) return this.doubted(listed, s.doubt, s.waitMs);
        return this.confirm(mark && !mark.done ? { alert: t('rooms.unsure'), unsure: true } : {});
    }
  }

  /** El servidor ya no admite esta partida: se dice por qué y la sala queda como terminada. */
  private closed(code: string): void {
    this.finished();
    const e: FunticoError = { code: 'rejected', message: code, serverCode: code };
    this.fail(e, code === 'run_expired' ? t('rooms.err.expired') : t('rooms.err.rejected', { code: ` (${code})` }), null);
  }

  /** Plaza segura y sin empezar. */
  private seat(): void {
    this.show('seat', { info: this.facts(), note: t('rooms.seat'), main: t('rooms.play'), onMain: () => void this.play() });
  }

  /** Una entrada que pudo cobrarse, en una sala que ya no se puede enseñar entera: se pregunta, que nunca cobra, o se renuncia.
   * `r` null: solo consta la reserva (hecha en otro navegador) y la sala ya no se lista. */
  private check(r: RoomInfo | null, reserved?: RoomState['reserved']): void {
    this.info = r;
    const fee = reserved ? t('rooms.entry', { n: heldFee(reserved) }) : r ? entryText(r) : '';
    this.show('seat', {
      info: [fee], note: t('rooms.checkNote'), main: t('rooms.checkEntry'), onMain: () => void this.enter(ASK),
      alt: t('rooms.release'), onAlt: r && !this.released() ? this.giveUp() : undefined,
    });
  }

  /** Lo que hace RENUNCIAR. Si consta pagada no se ofrece: solo queda comprobar. */
  private giveUp(): (() => void) | undefined {
    return isPaid(this.userId, this.roomId) ? undefined : () => void this.enter(ASK, true);
  }

  /** Final de una entrada que no se aclara: no se repite; queda preguntar, que nunca cobra, y con `release`, renunciar. */
  private unclear(e: FunticoError, text: string, release = false): void {
    this.show('error', { info: [text], main: t('rooms.checkEntry'), onMain: () => void this.enter(ASK), alt: t('rooms.release'), onAlt: release ? this.giveUp() : undefined });
    this.error = e;
  }

  /** Hay una entrada anterior sin aclarar: se enseña con su precio, que es el único que se cobraría, y se puede renunciar.
   * `waitMs`: lo que falta para que el servidor la repita. `refused`: acaba de decir que aún no; sin `waitMs`, se avisa igual. */
  private held(now: RoomInfo, reserved: NonNullable<RoomState['reserved']>, waitMs?: number, refused = false): void {
    const { step, info } = heldStep(now, reserved);
    this.info = info;
    const ms = waitMs ?? (refused ? null : 0);
    const release = this.giveUp();
    if (step === 'same') return this.confirm({ ...this.waiting(ms, t('rooms.unsure')), unsure: true, release });
    const fees = { now: feeText(now), fee: feeText(info) };
    if (step === 'pay') return this.confirm({ ...this.waiting(ms, t('rooms.reserved', fees), fees), changed: true, unsure: true, release });
    this.stuck(reserved, waitMs, !now.isFree);
  }

  /** Con esa entrada no se puede entrar (sala gratis, sin reparto o fuera de la lista): solo comprobar o renunciar.
   * `noSplit`: la sala sigue siendo de pago y lo único que falta es su reparto; no se dice que haya cambiado.
   * `waitMs`: hasta entonces el servidor no deja renunciar, y se dice cuánto falta. */
  private stuck(reserved: NonNullable<RoomState['reserved']>, waitMs = 0, noSplit = false): void {
    const release = this.giveUp();
    const text = (left: number) => (left > 0 ? t('rooms.err.heldWait', { time: waitTime(left) }) : '');
    this.show('error', { info: [t(noSplit ? 'rooms.err.heldNoSplit' : 'rooms.err.held', { fee: heldFee(reserved) })], alert: release && text(waitMs), main: t('rooms.checkEntry'), onMain: () => void this.enter(ASK), alt: t('rooms.release'), onAlt: release });
    if (release && waitMs > 0) this.wait = { until: Date.now() + waitMs, text };
    this.error = { code: 'rejected', message: 'held entry, room changed' };
  }

  /** Hubo una entrada que pudo cobrarse y ya no hay reserva que seguir: ni «no se ha cobrado» ni «no pagarás otra vez».
   * Se puede pagar la de ahora o renunciar, que pregunta por aquella y deja de abrir la sala sola. Si el precio
   * es otro (el de aquella, o `changed`: el último que se confirmó), se dice por cuánto fue la que está en duda, que es lo que pudo
   * cobrarse; no con `rooms.changed`, que afirma que no se ha cobrado. */
  private doubted(now: RoomInfo, doubt: NonNullable<RoomState['doubt']>, waitMs: number | undefined, changed = doubt.entryFee !== now.entryFee): void {
    const lead = changed ? `${t('rooms.doubtWas', { fee: heldFee(doubt) })} ` : '';
    this.confirm({ ...(now.isFree ? { alert: lead + t('rooms.unsure') } : this.waiting(waitMs ?? null, t('rooms.doubtReady'), undefined, lead)), changed, unsure: true, release: this.giveUp() });
  }

  /** Aviso con su cuenta atrás (ver `waitAlert`), para `confirm`. `lead`: lo que va siempre delante. */
  private waiting(ms: number | null, after: string, held?: { now: string; fee: string }, lead = ''): { alert: string; wait?: Wait } {
    const text = (left: number | null) => lead + waitAlert(left, after, held);
    return { alert: text(ms), ...(ms ? { wait: { until: Date.now() + ms, text } } : {}) };
  }

  /** Cada segundo: la espera que queda. Al acabar, el aviso cambia y PAGAR vuelve a guardarse del toque que ya iba de camino. */
  private tick(): void {
    if (!this.wait || (this.phase !== 'confirm' && this.phase !== 'error')) return;
    const { until, text } = this.wait;
    const left = until - Date.now();
    if (left <= 0) { this.wait = null; this.confirmAt = Date.now(); }
    this.unjoin();
    this.alertTxt.setText(text(left));
    this.doLayout();
  }

  /** No dice si se ha cobrado: al abrir la sala no se sabe qué hace otro dispositivo de la misma cuenta. */
  private noSplit(): void {
    this.fail({ code: 'rejected', message: 'no prize split' }, t('rooms.err.noSplit'), () => void this.open());
  }

  private facts(): string[] {
    const r = this.info;
    return r ? [r.size ? t('rooms.seats', { n: r.size }) : '', entryText(r), potText(r), splitParts(r).join('  ')] : [];
  }

  /** `changed`: el precio es otro que el que se confirmó; sale en amarillo, junto al aviso, y no entre los datos.
   * `unsure`: puede que ya se cobrara, así que no se avisa del saldo. `release`: renunciar a la entrada anterior. `wait`: cuenta atrás del aviso. */
  private confirm({ alert = '', changed = false, unsure = false, release, wait }: { alert?: string; changed?: boolean; unsure?: boolean; release?: () => void; wait?: Wait } = {}): void {
    const r = this.info;
    if (!r) return;
    if (!splitKnown(r)) return this.noSplit();
    const split = splitParts(r).length ? r : undefined; // una gratis sin premios no lleva tabla
    this.show('confirm', {
      info: [changed ? '' : entryText(r), potText(r), split ? t('rooms.split') : ''], split,
      fee: potBelowEntries(r) ? t('rooms.fee') : '', alert,
      price: changed ? entryText(r) : '', note: `${changed ? `${entryText(r)}\n` : ''}${t('rooms.oneTry')}`,
      main: r.isFree ? t('rooms.enterFree') : t('rooms.pay', { fee: money(r.entryFee) }),
      onMain: () => void this.enter({ confirmed: true, entryFee: r.entryFee, currency: r.currency }),
      alt: t('rooms.release'), onAlt: release,
      exit: t('rooms.cancel'), onExit: () => this.scene.start('RoomsScene'),
    });
    this.confirmAt = Date.now();
    this.wait = wait ?? null;
    if (!unsure) void this.warnBalance(r);
  }

  /** Aviso antes de pagar; no bloquea el botón (el dato es el del arranque y puede estar viejo). */
  private async warnBalance(r: RoomInfo): Promise<void> {
    const v = this.visit;
    if (!(await lowBalance(this.bridge, r)) || !this.alive(v) || this.phase !== 'confirm' || this.info !== r) return;
    this.unjoin();
    this.alertTxt.setText([this.alertTxt.text, t('rooms.lowBalance')].filter(Boolean).join('\n'));
    this.doLayout();
  }

  /**
   * Lo único que cobra. `c` son la entrada y la moneda que se le enseñaron al jugador (o `ASK`: preguntar sin cobrar).
   * `release` (con `ASK`): renuncia a la entrada reservada. Se pregunta antes: si se cobró, da la plaza; con un «no» seguro,
   * o si no se aclara, no es el primer fallo y el servidor tiene algo apuntado (`releaseStands`), la nota queda como renunciada y la sala deja de abrirse sola (sigue en la lista mientras no conste qué pasó, `roomRows`). El servidor conserva la reserva y no deja pagar otra encima.
   */
  private async enter(c: RoomEntryConfirmation, release = false): Promise<void> {
    const r = this.info;
    const { roomId, userId } = this;
    if (this.busy || (!r && c !== ASK) || userId === null) return; // sin datos de la sala solo se puede preguntar
    const v = this.visit;
    this.busy = true;
    const insisted = this.unclears > 0;
    const n = (this.tries.get(roomId) ?? 0) + 1;
    this.tries.set(roomId, n);
    // solo preguntar no deshace una renuncia: la nota vuelve a pendiente si resulta que está pagada
    const asked = c === ASK && this.released();
    if (r && !asked) markRoom(userId, r, false);
    this.loading(c === ASK ? 'rooms.opening' : 'rooms.entering');
    const j = await this.bridge.joinRoom(roomId, c);
    if (r) {
      const latest = this.tries.get(roomId) === n;
      if (j.ok) { if (isPaid(userId, roomId) || (asked && this.released(roomId, userId))) markRoom(userId, r, false, false, false); }
      else if (j.error.serverCode === 'room_paid_no_session') markPaid(userId, r);
      else if (latest && paidSettled(j.error) && isPaid(userId, roomId)) markRoom(userId, r, false, false, false);
    }
    const paid = isPaid(userId, roomId); // y sigue sin aclararse: ni se renuncia ni se borra la nota
    // La nota es de la sala que preguntó, se siga aquí o no. Solo la borra un «no» que asegura que no se cobró, y después
    // de leer que tampoco queda otra entrada sin aclarar (`readState`; si se sigue aquí, en `feeChanged` o `refusal`)
    const refused = !j.ok && !paid && joinRefused(j.error);
    const st = release && !j.ok && !paid && !refused && insisted ? await this.bridge.getRoomState(roomId) : null;
    const held = !!st?.ok && !st.value.joined && !!(st.value.reserved || st.value.doubt);
    const quit = release && !j.ok && !paid && releaseStands(j.error, held);
    if (quit && r && this.tries.get(roomId) === n) markRoom(userId, r, true, true, undefined, j.error.serverCode === 'room_entry_used');
    if (!this.alive(v)) { if (refused && !release) void this.readState(roomId, userId, n); return; }
    this.busy = false;
    if (quit) { this.scene.start('RoomsScene'); return; }
    if (j.ok) return c === ASK ? this.seat() : this.play();
    if (st?.ok && st.value.joined) return this.open();
    const e = j.error;
    // con `room_quote_rejected` el puente ya ha vuelto a preguntar y no consta el cobro: se enseña el precio otra vez
    // `room_entry_unsettled`: hay otra entrada que pudo cobrarse y el servidor no envía esta; la pantalla pide esperar
    if (['fee_changed', 'room_quote_rejected', 'room_entry_unsettled'].includes(e.serverCode ?? '')) return this.feeChanged(e);
    if (e.serverCode === 'room_paid_no_session') return this.unclear(e, t('rooms.err.paidNoSeat'));
    if (e.serverCode === 'room_entry_used') return this.unclear(e, joinErrorText(e), !!r); // nada que reintentar: RENUNCIAR, a la primera
    if (e.serverCode === 'room_already_played') return this.open();
    if (refused) return this.refusal(e);
    if (joinRefused(e)) return this.unclear(e, t('rooms.err.paidNoSeat')); // consta pagada: ese «no» no lo desmiente
    if (joinUnclear(e) && ++this.unclears > 1) return this.unclear(e, unclearText(e), !!r);
    this.fail(e, joinErrorText(e, release && !paid), () => void this.enter(c, release && !paid));
  }

  /** ¿Renunció el jugador a la entrada de esta sala? */
  private released(roomId = this.roomId, userId = this.userId): boolean {
    return !!roomMarks(userId).find((m) => m.info.id === roomId)?.released;
  }

  /** Apunta la sala con una entrada sin aclarar: pendiente, o renunciada si ya lo estaba (no consta plaza). */
  private keepMark(info: RoomInfo): void {
    const released = this.released();
    markRoom(this.userId, info, released, released);
  }

  /** Estado de la sala tras un «no» seguro a su entrada nº `n`: si no consta plaza ni otra entrada sin aclarar, se borra la nota. */
  private async readState(roomId: string, userId: number | null, n: number | undefined): ReturnType<FunticoBridge['getRoomState']> {
    const st = await this.bridge.getRoomState(roomId);
    const none = st.ok ? !st.value.joined && !st.value.reserved && !st.value.doubt : roomUnknown(st.error);
    if (none && this.tries.get(roomId) === n && !isPaid(userId, roomId)) unmarkRoom(userId, roomId);
    return st;
  }

  /** «No» definitivo a esta entrada. Su texto dice que no se ha cobrado: antes se mira que no conste otra de la cuenta. */
  private async refusal(e: FunticoError): Promise<void> {
    const v = this.visit;
    const st = await this.readState(this.roomId, this.userId, this.tries.get(this.roomId));
    if (!this.alive(v)) return;
    if (st.ok && st.value.joined) return this.open();
    // si consta esa entrada, comprobar puede dar siempre el mismo «no» (catálogo cambiado, sala llena): se puede renunciar
    if (st.ok ? st.value.reserved || st.value.doubt : !roomUnknown(st.error)) return this.unclear(e, unclearText(e), st.ok);
    this.fail(e, joinErrorText(e), null);
  }

  /**
   * El servidor no ha cobrado lo que se le pidió: confirmación normal, con el precio de ahora (y el de antes, si era otro).
   * Que no se haya cobrado NADA solo se dice si consta: sin entrada anterior sin aclarar, sin que la lista la dé por pagada
   * y con el estado leído lo último, que la lista tarda y otro dispositivo puede pagar mientras.
   */
  private async feeChanged(e: FunticoError): Promise<void> {
    const v = this.visit;
    const { info: was, roomId, userId } = this;
    const n = this.tries.get(roomId);
    const rooms = await this.rooms();
    const st = await (joinRefused(e) ? this.readState(roomId, userId, n) : this.bridge.getRoomState(roomId));
    if (!this.alive(v)) return;
    if (st.ok && st.value.joined) return this.open(); // la entrada ya consta: la plaza, no otro PAGAR
    const bad = !rooms.ok ? rooms.error : !st.ok && !roomUnknown(st.error) ? st.error : null;
    if (!rooms.ok || bad) return this.fail(bad as FunticoError, loadErrorText(bad as FunticoError), () => void this.feeChanged(e));
    const now = rooms.value.find((r) => r.id === this.roomId);
    const reserved = st.ok ? st.value.reserved : null;
    const doubt = st.ok ? st.value.doubt : null;
    const waitMs = st.ok ? st.value.waitMs : undefined;
    const earlier = reserved ?? doubt;
    if (!now && earlier) {
      if (was) this.keepMark(this.info = heldStep(was, earlier).info);
      return this.stuck(earlier, waitMs);
    }
    if (!now) return this.fail({ code: 'rejected', message: 'not listed' }, t('rooms.err.gone'), null); // sin la lista no se sabe si está pagada
    this.info = now;
    if (now.prePaid && !now.isFree) { // la lista dice que sí está pagada: no se invita a pagar
      markPaid(this.userId, now);
      return this.unclear({ code: 'rejected', message: 'prepaid without a seat', serverCode: 'room_paid_no_session' }, t('rooms.err.paidNoSeat'));
    }
    // Con una entrada anterior sin aclarar, el servidor solo sigue con el precio de aquella: es el que se enseña y se
    // confirma. Si Funtico ya no la quiere, la retira sin cobrar y aquí se vuelve con el precio de la sala
    if (reserved) {
      this.keepMark(heldStep(now, reserved).info);
      return this.held(now, reserved, waitMs, e.serverCode === 'room_entry_unsettled');
    }
    const changed = !!was && was.entryFee >= 0 && was.entryFee !== now.entryFee;
    if (doubt) { // pudo cobrarse: la sala no se pierde de vista
      this.keepMark(now);
      if (!splitKnown(now)) return this.stuck(doubt, waitMs, true); // no se puede ofrecer pagar: comprobar o renunciar
      return this.doubted(now, doubt, waitMs, changed || undefined);
    }
    this.confirm({ alert: now.prePaid || isPaid(userId, roomId) ? t('rooms.unsure') : changed ? t('rooms.changed', { fee: feeText(was) }) : t('rooms.notCharged'), changed });
  }

  /**
   * Con la plaza ya segura: semilla y reloj del servidor. Repetirla reanuda el mismo intento, con los toques de su sesión
   * guardada. `blind`: el jugador acepta perderlos si esa sesión no se deja leer. Con un fallo de red, o con la carrera ya
   * acabada (se entregaría un 0), eso no se ofrece ni se hace: solo reintentar.
   */
  private async play(blind = false): Promise<void> {
    if (this.busy) return;
    const v = this.visit;
    this.busy = true;
    this.loading('rooms.entering');
    const r = await this.bridge.startRoom(this.roomId);
    if (!this.alive(v)) return;
    const saved = r.ok && r.value.resumed ? await savedRun(this.bridge, this.roomId, r.value.runId, () => this.alive(v)) : null;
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
    if (saved?.ok && saved.value) {
      this.scene.start('TriageScene', resumeSceneData(saved.value, generateRun(k.seed, CATALOG)));
      return;
    }
    const run = generateRun(k.seed, CATALOG);
    const startedWallMs = k.resumed && k.startedAt !== undefined ? Date.now() - Math.max(0, k.serverTime - k.startedAt) : null;
    if (saved && !saved.ok) {
      const canLose = saved.error.code !== 'network' && startedWallMs !== null && Date.now() - startedWallMs < run.durationMs;
      if (!canLose) return this.fail(saved.error, loadErrorText(saved.error), () => void this.play());
      if (!blind && ++this.unread < BLIND_AFTER) return this.fail(saved.error, loadErrorText(saved.error), () => void this.play());
      if (!blind) return this.fail(saved.error, t('rooms.err.unread'), () => void this.play(), () => void this.play(true));
    }
    this.scene.start('TriageScene', { run, runId: k.runId, room: this.roomId, startedWallMs });
  }

  /** Entrega. `m` null: el servidor ya tiene la partida validada y solo falta que llegue a Funtico. */
  private async send(m: TriageModel | null): Promise<void> {
    if (this.busy) return;
    const v = this.visit;
    const { roomId, userId, info, ownSession } = this;
    this.busy = true;
    this.score = m ? m.result().score : this.score;
    this.loading('rooms.sending');
    const r = await this.bridge.submitRoom(roomId, this.score ?? 0, m ? gameEventsFor(catalogId(CATALOG), m.taps) : []);
    // Un fallo que no es de red no dice si el servidor la tiene: se le pregunta antes de dar nada por cerrado
    const st = r.ok || r.error.code === 'network' ? null : await this.bridge.getRoomState(roomId);
    const step = r.ok ? 'sent' : sendStep(r.error, st?.ok ? st.value : null);
    if (step !== 'keep') {
      dropRun(roomId);
      if (info && step !== 'restart') markRoom(userId, info, true);
    }
    if (!this.alive(v)) return;
    if (step !== 'keep') {
      this.model = null;
      // La sesión activa puede ser ya de otra carrera: si no se viene de jugar esta, se busca la suya
      const mine = ownSession ? null : await savedRun(this.bridge, roomId, null, () => this.alive(v));
      if (!this.alive(v)) return;
      if (ownSession || (mine?.ok && mine.value)) this.bridge.closeSession();
      this.ownSession = false;
    }
    this.busy = false;
    if (r.ok) { this.score = r.value.score; return this.result(); }
    if (step === 'keep') return this.fail(r.error, sendErrorText(r.error), () => void this.send(m));
    if (step === 'restart') return this.fail(r.error, loadErrorText(r.error), null);
    if (step === 'sent') { this.score = st?.ok ? st.value.score : null; return this.result(); } // sin la del servidor, ninguna: la de aquí no cuenta
    this.closed(step === 'expired' ? 'run_expired' : (st?.ok && st.value.rejected) || '');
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
    const [b, open] = await Promise.all([this.bridge.getRoomLeaderboard(this.roomId), this.another === undefined ? Promise.race([this.rooms(), new Promise<null>((done) => { setTimeout(() => done(null), LIST_MS); })]) : null]);
    if (!this.alive(v)) return;
    if (open?.ok && this.info) this.another = nextRoom(open.value, this.info, roomMarks(this.userId)) ?? null;
    if (b.ok) {
      await ensureNameFont(b.value.LeaderboardItems.map((e) => e.PlayerName));
      if (!this.alive(v)) return;
      this.board = b.value;
      for (const r of this.list.rows as HofRow[]) r.destroy();
      this.list.setRows(b.value.LeaderboardItems.map((e, i) => new HofRow(this, `place-${i + 1}`, this.entry(e), e.UserId === this.rowId, true, b.value.IsPending ? '-' : undefined, b.value.ClosedUnsuccessfully ? '' : placePrize(this.info, e.Place))));
    }
    const next = this.another;
    const others = () => this.scene.start('RoomsScene');
    const provisional = !!this.board?.IsPending && (this.list.rows as HofRow[]).some((r) => r.footText() !== '');
    this.show('result', {
      info: [this.score === null ? '' : t('rooms.score', { n: this.score }), this.info ? entryText(this.info) : ''],
      note: this.board ? [this.boardText(this.board), provisional ? t('rooms.provisional') : ''].filter(Boolean).join('\n') : t('rooms.noTable'),
      // «Otra» abre la sala en su confirmación: aquí no se cobra nada
      ...(next
        ? { main: t('rooms.another', { fee: feeLabel(next) }), onMain: () => this.scene.start('RoomScene', { roomId: next.id }), alt: t('rooms.others'), onAlt: others }
        : { main: t('rooms.others'), onMain: others }),
    });
  }

  private entry(e: RoomLeaderboardViewModel['LeaderboardItems'][number]): HallOfFamePlayerEntry {
    return { userId: e.UserId, funticoId: 0, displayName: e.PlayerName, avatarUrl: e.AvatarUrl ?? null, rank: e.Place, totalPoints: e.Score, gamesPlayed: 1, playedAt: null };
  }

  private boardText(b: RoomLeaderboardViewModel): string {
    if (b.ClosedUnsuccessfully) return t('rooms.failed');
    const size = this.info?.size ?? 0;
    const n = b.LeaderboardItems.length;
    if (b.IsPending && !size) return t('rooms.pending'); // sin los datos de la sala no se sabe si faltan jugadores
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

  /** Filas de arriba abajo; la de la tabla lleva una columna por puesto. */
  private blocks(): Phaser.GameObjects.Text[][] {
    return [[this.infoTxt], this.cols, [this.feeTxt], [this.alertTxt], [this.noteTxt]].filter((row) => row.length && row.some((o) => o.text));
  }

  /**
   * Cada columna, con sus filas centradas en su hueco y la misma fuente en todas: la más grande con la que caben.
   * `px` es esa fuente (0 si ni con 10 caben) y `end`, la y donde acaba la primera columna.
   */
  private placeTexts(columns: { area: Area; rows: Phaser.GameObjects.Text[][] }[], center: boolean, tight = false): { px: number; end: number } {
    this.unjoin();
    let gap = 16;
    const rowH = (row: Phaser.GameObjects.Text[]) => Math.max(...row.map((o) => o.height));
    const height = (rows: Phaser.GameObjects.Text[][]) => rows.reduce((s, row) => s + rowH(row), 0) + gap * Math.max(0, rows.length - 1);
    let px = 18;
    let fits = false;
    for (; ; px--) {
      gap = px > MIN_TEXT ? 16 : px > 10 ? 10 : 6;
      for (const c of columns) for (const row of c.rows) for (const o of row) {
        o.setFontSize(px).setLineSpacing(Math.round(px * 0.45)).setWordWrapWidth(c.area.w / row.length - (row.length > 1 ? 4 : 0), true);
        if (tight) tightLines(o, px);
      }
      // un puesto del reparto son dos líneas (puesto y premio): más es que se ha partido una palabra
      fits = columns.every((c) => height(c.rows) <= c.area.h && c.rows.every((row) => row.length === 1 || row.every((o) => o.getWrappedText().length <= 2)));
      if (fits || px === 10) break;
    }
    let end = 0;
    columns.forEach(({ area: a, rows }, n) => {
      let y = a.y + (center ? Math.max(0, (a.h - height(rows)) / 2) : 0);
      for (const row of rows) {
        row.forEach((o, i) => o.setPosition(Math.round(a.x + (a.w * (i + 0.5)) / row.length), Math.round(y)));
        y += rowH(row) + gap;
      }
      if (n === 0) end = y - gap;
    });
    return { px: fits ? px : 0, end };
  }

  /**
   * Repartos posibles de la pantalla, por orden de preferencia: se queda el primero que entra sin bajar del texto
   * normal y, si ninguno (pantallas bajas), el que deje la fuente más grande. `rescue`: si no entra ninguno ni con 10.
   */
  private best(tries: (() => number)[], rescue: () => void): void {
    let pick = 0;
    let top = 0;
    for (let i = 0; i < tries.length; i++) {
      const px = tries[i]();
      if (px >= MIN_TEXT) return;
      if (px > top) { top = px; pick = i; }
    }
    if (top) tries[pick](); else rescue();
  }

  private join(o: Phaser.GameObjects.Text, s: string): void {
    this.joined.set(o, o.text);
    o.setText(s);
  }

  private unjoin(): void {
    for (const [o, s] of this.joined) o.setText(s);
    this.joined.clear();
  }

  /**
   * Pantalla baja: renglones a todo el ancho y los botones en una fila debajo. Los datos (precio, bote, reparto) van uno
   * al lado del otro en vez de apilados, y los avisos seguidos, sin cortes de línea. Está todo lo de las otras.
   */
  private strip(a: Area, buttons: Button[]): void {
    this.unjoin();
    this.join(this.infoTxt, this.infoTxt.text.replace(/\n/g, '   '));
    // tras un signo japonés no va espacio: con él, Phaser baja entera a otro renglón la frase que sigue
    for (const o of [...this.cols, this.alertTxt]) this.join(o, o.text.replace(/\n/g, ' ').replace(/(\p{scx=Hira}) /gu, '$1'));
    this.join(this.priceTxt, this.price);
    this.join(this.noteTxt, (this.price ? this.noteTxt.text.slice(this.price.length + 1) : this.noteTxt.text).replace(/\n/g, ' '));
    const top = this.row(buttons, a.x, a.y + a.h, a.w, 44, buttons.length === 2 ? 0.62 : this.phase === 'confirm' ? 0.5 : undefined);
    const h = top - 8 - a.y;
    const rows = [[this.priceTxt, this.infoTxt], this.cols, [this.feeTxt], [this.alertTxt], [this.noteTxt]]
      .map((row) => row.filter((o) => o.text)).filter((row) => row.length);
    const wide = (row: Phaser.GameObjects.Text[]) => row.reduce((s, o) => s + o.width, 0);
    const rowH = (row: Phaser.GameObjects.Text[]) => Math.max(...row.map((o) => o.height));
    // Al confirmar, los datos van en una sola línea y sin ajustar: el ajuste junta los espacios que los separan
    const oneLine = (row: Phaser.GameObjects.Text[]) => row.length > 1 || (this.phase === 'confirm' && row[0] === this.infoTxt);
    let used = 0;
    for (let px = MIN_TEXT; px >= 10; px--) {
      for (const row of rows) for (const o of row) tightLines(o.setFontSize(px).setWordWrapWidth(oneLine(row) ? null : a.w, true), px);
      used = rows.reduce((s, row) => s + rowH(row), 0);
      if (used + 4 * (rows.length - 1) <= h && rows.every((row) => wide(row) + 12 * (row.length - 1) <= a.w)) break;
    }
    if (this.phase === 'confirm' && this.infoTxt.width > a.w) { // ni con la letra mínima: partida, pero con los datos separados
      this.infoTxt.setText(this.infoTxt.text.replace(/ {3}/g, ' · ')).setWordWrapWidth(a.w, true);
      used = rows.reduce((s, row) => s + rowH(row), 0);
    }
    const gap = Phaser.Math.Clamp((h - used) / Math.max(1, rows.length - 1), 4, 12);
    let y = a.y + Math.max(0, (h - used - gap * (rows.length - 1)) / 2);
    for (const row of rows) {
      const sep = row.length > 1 ? Math.min(30, (a.w - wide(row)) / (row.length - 1)) : 0;
      let x = a.x + (a.w - wide(row) - sep * (row.length - 1)) / 2;
      for (const o of row) {
        o.setPosition(Math.round(x + o.width / 2), Math.round(y));
        x += o.width + sep;
      }
      y += rowH(row) + gap;
    }
  }

  protected layoutBody(a: Area, portrait: boolean): void {
    const table = this.phase === 'result' && this.list.rows.length > 0;
    for (const r of this.list.rows) if (!table) r.setVisible(false);
    const buttons = this.phase === 'loading' ? [] : [...(this.onMain ? [this.main] : []), ...(this.onAlt ? [this.alt] : []), this.exit];
    const rows = this.blocks();
    if (portrait) {
      const w = Math.min(a.w, 560);
      const x = a.x + (a.w - w) / 2;
      const top = this.stack(buttons, x, a.y + a.h, w, 56);
      const area = { x, y: a.y + 6, w, h: top - 16 - a.y - 6 };
      if (!table) { this.placeTexts([{ area, rows }], true); return; }
      const need = this.list.rows.length * 60 - 8;
      const y = this.placeTexts([{ area: { ...area, h: Math.max(90, area.h - need - 20) }, rows }], false).end + 20;
      this.placeTable(x, y, w, top - 16 - y, 52);
      return;
    }
    const w = Math.min(a.w, 960);
    const x = a.x + (a.w - w) / 2;
    if (table) {
      const lw = Math.round((w - 16) * 0.48);
      const rx = x + lw + 16;
      const rw = w - lw - 16;
      // Con «Otra», los dos de salir van en una línea para no comer alto. Muy bajo (568x320): solo «Otra» y MENÚ (a las
      // salas se vuelve con la flecha de la barra); sin «Otra», solo MENÚ
      const few = a.h < LOW_H;
      const other = !!this.another;
      this.main.setVisible(!few || other);
      this.alt.setVisible(!few && !!this.onAlt);
      const under = () => {
        let top = a.y + a.h;
        if (other) {
          const [l, r] = [few ? this.main : this.alt, this.exit];
          const bw = (lw - 8) / 2;
          const hh = Math.max(l.place(x, 0, bw, 44), r.place(x, 0, bw, 44));
          top -= hh;
          l.place(x, top, bw, hh);
          r.place(x + bw + 8, top, bw, hh);
          if (!few) top = this.stack([this.main], x, top - 8, lw, 44);
        } else top = this.stack(few ? [this.exit] : buttons, x, a.y + a.h, lw, 44);
        this.placeTable(rx, a.y, rw, a.h, 44);
        return this.placeTexts([{ area: { x, y: a.y, w: lw, h: top - 8 - a.y }, rows }], true).px;
      };
      // Si los textos no entran sobre los botones, estos pasan bajo la tabla (que se desplaza) y aquellos usan todo el alto
      const beside = (tight = false) => {
        const bs = few ? (other ? [this.main, this.exit] : [this.exit]) : buttons;
        const top = this.row(bs, rx, a.y + a.h, rw, 44);
        this.placeTable(rx, a.y, rw, top - 8 - a.y, 44);
        return this.placeTexts([{ area: { x, y: a.y, w: lw, h: a.h }, rows }], true, tight).px;
      };
      this.best([under, beside], () => beside(true));
      return;
    }
    if (!buttons.length) { this.placeTexts([{ area: { x, y: a.y, w, h: a.h }, rows }], true); return; }
    const strip = () => this.strip({ x, y: a.y, w, h: a.h }, buttons);
    // Al confirmar, siempre la misma: el aviso de saldo llega tarde y no puede mover el botón de pagar bajo el dedo
    if (this.phase === 'confirm' && a.h < LOW_H) { strip(); return; }
    const side = () => {
      const lw = Math.round((w - 20) * 0.62);
      const bx = x + lw + 20;
      const top = this.stack(buttons, bx, a.y + a.h, w - lw - 20, 52);
      this.stack(buttons, bx, a.y + a.h - (top - a.y) / 2, w - lw - 20, 52);
      return this.placeTexts([{ area: { x, y: a.y, w: lw, h: a.h }, rows }], true).px;
    };
    // Pantalla baja: a la izquierda lo que cuesta y lo que se gana; a la derecha los avisos
    const isNotice = (row: Phaser.GameObjects.Text[]) => row[0] === this.alertTxt || row[0] === this.noteTxt;
    const facts = rows.filter((row) => !isNotice(row));
    const notices = rows.filter(isNotice);
    const half = (w - 16) / 2;
    const two = (leftH: number, rightH: number) => this.placeTexts([
      { area: { x, y: a.y, w: half, h: leftH }, rows: facts },
      { area: { x: x + half + 16, y: a.y, w: half, h: rightH }, rows: notices },
    ], true).px;
    const stacked = () => {
      const top = this.stack(buttons, x + half + 16, a.y + a.h, half, 44);
      return two(a.h, top - 10 - a.y);
    };
    const bottom = () => {
      const top = this.row(buttons, x, a.y + a.h, w, 44);
      return two(top - 8 - a.y, top - 8 - a.y);
    };
    this.best(facts.length && notices.length ? [side, stacked, bottom] : [side], strip);
  }

  /** Botones en una línea que acaba en `bottom`; devuelve su y. `first`: parte del ancho para el primero (o iguales). */
  private row(bs: Button[], x: number, bottom: number, w: number, h: number, first = 1 / bs.length): number {
    const free = w - 8 * (bs.length - 1);
    const bw = (i: number) => (i === 0 ? free * first : (free * (1 - first)) / (bs.length - 1));
    const hh = Math.max(...bs.map((b, i) => b.place(x, 0, bw(i), h)));
    let bx = x;
    bs.forEach((b, i) => { b.place(bx, bottom - hh, bw(i), hh); bx += bw(i) + 8; });
    return bottom - hh;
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
    for (const [id, o] of [['price', this.priceTxt], ['info', this.infoTxt], ['alert', this.alertTxt], ['note', this.noteTxt]] as const) if (o.text) out.push(textBound(id, o));
    this.cols.forEach((o, i) => out.push(textBound(`split-${i + 1}`, o)));
    if (this.feeTxt.text) out.push(textBound('fee', this.feeTxt));
    for (const b of [this.main, this.alt, this.exit, this.up, this.down]) if (b.bg.visible) out.push(b.bound());
    if (this.phase === 'result') out.push(...this.list.bounds());
    return out;
  }
}
