/**
 * F12.6b (plan FUNTICO_ADVENTURE): lo común de las pantallas de salas: si están encendidas, las cifras tal y como las da
 * el puente, los textos de error y la nota local de «mis salas».
 *
 * La nota (localStorage) se escribe ANTES de cobrar: si se recarga con la entrada en vuelo, al volver se abre esa sala y
 * se pregunta al servidor qué pasa con la plaza. Solo sirve para saber qué sala mirar: si la plaza existe, si está pagada
 * y si ya se jugó lo dice siempre el puente.
 */
import { t } from '../i18n';
import type { FunticoBridge, FunticoError, FunticoResult, RoomInfo, RoomPrizePlace, RoomState, RoomTierId } from '../FunticoBridge';
import { parseTriage, type TriageSave } from '../triage/resume';
import type { TriageModel } from '../triage/TriageModel';

const KEY = 'adrian_adventure_funtico_room_marks'; // «…_rooms» es del puente simulado
const MAX_MARKS = 5;

/**
 * `done`: ya no queda nada por hacer en ella (entregada o cerrada); se guarda para poder volver a ver la tabla.
 * `released`: terminada porque el jugador renunció a la entrada. Aquella pudo cobrarse: no se abre sola, pero no se olvida.
 * `spent`: renunciada constando pagada y sin intentos; que la lista la siga dando por pagada no deshace la renuncia (`markPaid`).
 * `paid`: Funtico la da por pagada y aún no hay plaza. Va siempre sin terminar: ni se renuncia ni se borra hasta que haya un
 * resultado definitivo (`paidSettled`, plaza o partida entregada), aunque el estado del relay, que no lo sabe, salga vacío.
 */
export interface RoomMark { info: RoomInfo; at: number; done: boolean; released?: boolean; paid?: boolean; spent?: boolean }

/** ¿Se enseñan las salas? live: lo dice el servidor. Simulado: solo con `?rooms=1` (el build se ve como sin salas). */
export async function roomsEnabled(bridge: FunticoBridge | undefined): Promise<boolean> {
  if (!bridge) return false;
  if (bridge.mode === 'mock' && new URLSearchParams(location.search).get('rooms') !== '1') return false;
  const ready = await bridge.init();
  if (!ready.ok) return false;
  const on = await bridge.getRoomsEnabled();
  return on.ok && on.value;
}

type Marks = Record<string, RoomMark[]>;
function readAll(): Marks {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return o && typeof o === 'object' && !Array.isArray(o) ? o as Marks : {};
  } catch { return {}; }
}

/** Salas de este jugador en este navegador, la última primero. */
export function roomMarks(userId: number | null): RoomMark[] {
  if (userId === null) return [];
  const list = readAll()[String(userId)];
  return Array.isArray(list) ? list.filter((m) => typeof m?.info?.id === 'string') : [];
}

/**
 * Lo que se guarda: las sin terminar y las renunciadas, todas (pueden estar pagadas); las terminadas, hasta completar
 * MAX_MARKS. `settled`: salas en las que consta que no queda nada (`settledRooms`) y la fecha de la nota que se miró; de
 * esas se van las renunciadas, si la nota sigue siendo aquella.
 */
export function trimMarks(all: RoomMark[], settled: ReadonlyMap<string, number> = new Map()): RoomMark[] {
  const list = all.filter((m) => !(m.done && m.released && !m.paid && settled.get(m.info.id) === m.at));
  const keep = (m: RoomMark): boolean => !m.done || !!m.released;
  let room = MAX_MARKS - list.filter(keep).length;
  return list.filter((m) => keep(m) || room-- > 0);
}

/** Sin usuario no se apunta nada: esa nota no la encontraría nadie al recargar (y sin usuario no se deja pagar). */
function write(userId: number | null, list: RoomMark[], settled?: ReadonlyMap<string, number>): void {
  if (userId === null) return;
  try { localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [String(userId)]: trimMarks(list, settled) })); } catch { /* sin almacén */ }
}

/** Sin `paid`, la marca de pagada se conserva (y con ella la nota sigue pendiente), salvo que la sala quede jugada o cerrada. */
export function markRoom(userId: number | null, info: RoomInfo, done: boolean, released = false, paid?: boolean, spent = false): void {
  const keep = paid ?? ((!done || released) && isPaid(userId, info.id));
  const state = keep ? { done: false, paid: true } : { done, ...(released ? { released } : {}), ...(released && spent ? { spent } : {}) };
  write(userId, [{ info, at: Date.now(), ...state }, ...roomMarks(userId).filter((m) => m.info.id !== info.id)]);
}

/** ¿La da Funtico por pagada, sin plaza todavía? */
export const isPaid = (userId: number | null, roomId: string): boolean => roomMarks(userId).some((m) => m.info.id === roomId && !!m.paid);

/** Funtico dice que está pagada. Una ya jugada o cerrada no vuelve a pendiente: la lista de pagadas puede ir con retraso.
 * Ni una renunciada sin intentos (`spent`): esa lista no los cuenta, y la sala volvería a abrirse sola siempre. */
export function markPaid(userId: number | null, info: RoomInfo): void {
  const m = roomMarks(userId).find((x) => x.info.id === info.id);
  if (!m?.paid && !(m?.done && (!m.released || m.spent))) markRoom(userId, info, false, false, true);
}

/** Marca las notas de las salas que la lista da por pagadas y en las que no consta plaza. */
export function notePrePaid(userId: number | null, marks: RoomMark[], states: FunticoResult<RoomState>[], open: RoomInfo[]): void {
  marks.forEach((m, i) => {
    const o = open.find((x) => x.id === m.info.id);
    const s = states[i];
    if (o?.prePaid && !o.isFree && !(s?.ok && s.value.joined)) markPaid(userId, o);
  });
}

export function unmarkRoom(userId: number | null, roomId: string): void {
  write(userId, roomMarks(userId).filter((m) => m.info.id !== roomId));
}

/**
 * Salas que ya no se listan y en las que el servidor contesta que no hay plaza, reserva ni cobro en duda. Sin la lista
 * (`open` null) o sin respuesta clara del estado no consta nada, y la sala no sale aquí. → sala y fecha de su nota.
 */
export function settledRooms(marks: RoomMark[], states: FunticoResult<RoomState>[], open: RoomInfo[] | null): Map<string, number> {
  const none = (r?: FunticoResult<RoomState>): boolean => !!r && (r.ok ? !r.value.joined && !r.value.reserved && !r.value.doubt : roomUnknown(r.error));
  return new Map(open ? marks.filter((m, i) => none(states[i]) && !open.some((o) => o.id === m.info.id)).map((m): [string, number] => [m.info.id, m.at]) : []);
}

/** Olvida las renunciadas de `settled`. Vuelve a leer las notas: una que se haya vuelto a escribir mientras tanto se queda. */
export function forgetReleased(userId: number | null, settled: ReadonlyMap<string, number>): void {
  if (settled.size) write(userId, roomMarks(userId), settled);
}

/** Salas vistas en la lista desde que se abrió el juego: para apuntar una plaza hecha en otro dispositivo cuando ya no se lista. */
const seen = new Map<string, RoomInfo>();
export const seeRooms = (rooms: RoomInfo[]): void => { for (const r of rooms) seen.set(r.id, r); };
export const seenRoom = (roomId: string): RoomInfo | null => seen.get(roomId) ?? null;

/**
 * Lo poco que se sabe de una sala que ni se lista ni se ha visto aquí (plaza o reserva hecha en otro navegador), para poder
 * apuntarla. Lo que no se sabe no se pinta: nivel y entrada van a -1, y plazas y bote a 0.
 */
export function bareRoom(id: string, held?: RoomState['reserved']): RoomInfo {
  return { id, name: '', tier: -1 as RoomTierId, size: 0, entryFee: held?.entryFee ?? -1, currency: held?.currency ?? 1, isFree: held?.entryFee === 0, prizePool: 0, prizes: null, prePaid: false, canUseVoucher: false };
}
export const isBare = (r: RoomInfo): boolean => r.tier < 0;
/** Nivel de la sala, o el nombre de la pantalla si no se sabe. */
export const tierText = (r: RoomInfo | null): string => (r && !isBare(r) ? t(`rooms.tier${r.tier}`) : t('rooms.title'));

/** Sala sin terminar de este jugador (para abrirla al recargar), o null. Sin nota no toca la red. */
export async function pendingRoom(bridge: FunticoBridge): Promise<string | null> {
  if (!Object.keys(readAll()).length) return null;
  const u = await bridge.getUser();
  return u.ok ? roomMarks(u.value.UserId).find((m) => !m.done)?.info.id ?? null : null;
}

// ───────────────────────────── Decisiones (puras) ─────────────────────────────

/**
 * Qué se enseña al abrir una sala. `state` null: el servidor no conoce la plaza. `check`: pudo cobrarse y no se sabe; la
 * sala ya no sale en la lista (o sale sin reparto), así que solo queda preguntar con la entrada de la nota.
 */
export type OpenStep = 'rejected' | 'result' | 'deliver' | 'expired' | 'resume' | 'play' | 'listDown' | 'check' | 'gone' | 'prePaid' | 'noSplit' | 'confirm';
export function openStep(state: RoomState | null, listOk: boolean, listed: RoomInfo | undefined, mark: RoomMark | undefined): OpenStep {
  if (state?.joined) {
    if (state.rejected) return 'rejected';
    if (state.submitted) return 'result';
    if (state.validated) return 'deliver';
    if (expired(state)) return 'expired';
    return state.started ? 'resume' : 'play';
  }
  if (!listOk) return 'listDown';
  // la reserva consta en el servidor aunque este navegador no tenga la nota (otro dispositivo) o se renunciara a ella
  const unsure = (!!mark && !mark.done) || !!state?.reserved || !!state?.doubt;
  if (!listed) return unsure ? 'check' : 'gone';
  if (listed.prePaid) return 'prePaid';
  if (!splitKnown(listed)) return unsure ? 'check' : 'noSplit';
  return 'confirm';
}
/**
 * Entrada anterior enviada y sin aclarar (`reserved`): el servidor solo sigue con SU precio, así que `info` es la sala con
 * ese precio. `same`: es el de ahora y se puede enseñar entera. `pay`: es otro; se puede confirmar o renunciar. `stuck`: con ella no se puede entrar
 * (la sala es gratis o no se sabe el reparto): ni se ofrece pagar ni volver a intentarlo, solo comprobar o renunciar.
 */
export type HeldStep = 'same' | 'pay' | 'stuck';
export function heldStep(now: RoomInfo, held: NonNullable<RoomState['reserved']>): { step: HeldStep; info: RoomInfo } {
  if (held.entryFee === now.entryFee && held.currency === now.currency) return { step: splitKnown(now) ? 'same' : 'stuck', info: now };
  const info = { ...now, entryFee: held.entryFee, currency: held.currency, isFree: held.entryFee === 0 };
  return { step: now.isFree || !splitKnown(info) ? 'stuck' : 'pay', info };
}
const expired = (s: RoomState): boolean => s.started && s.expiresAt !== null && s.serverTime > s.expiresAt;

/**
 * Filas de la lista: primero las salas con plaza y las que quedaron sin confirmar y ya no se listan (`check`, para poder
 * comprobar si se cobró), también si se renunció a ellas mientras la entrada siga sin aclararse; detrás, las abiertas.
 * `open` null: la lista no llegó.
 */
export type RoomAction = 'join' | 'play' | 'resume' | 'view' | 'check';
export function roomRows(marks: RoomMark[], states: FunticoResult<RoomState>[], open: RoomInfo[] | null): { info: RoomInfo; action: RoomAction }[] {
  const rows: { info: RoomInfo; action: RoomAction }[] = [];
  const mine = new Set<string>();
  marks.forEach((m, i) => {
    const r = states[i];
    const s = r?.ok && r.value.joined ? r.value : null;
    // renunciada: cuenta lo que diga el servidor y, si no contesta, no se da por perdida
    const maybe = !m.done || (r?.ok ? !!r.value.reserved || !!r.value.doubt : !!m.released && !!r && !roomUnknown(r.error));
    if (!s && (!maybe || open?.some((o) => o.id === m.info.id))) return; // sin plaza: si sigue abierta, sale con las demás
    mine.add(m.info.id);
    rows.push({ info: m.info, action: !s ? 'check' : s.validated || s.submitted || s.rejected || (m.done && !m.released) ? 'view' : s.started ? 'resume' : 'play' });
  });
  // las abiertas: las gratis primero (orden estable)
  for (const o of [...(open ?? [])].sort((a, b) => Number(b.isFree) - Number(a.isFree))) if (!mine.has(o.id)) rows.push({ info: o, action: o.prePaid ? 'play' : 'join' });
  return rows;
}

/**
 * «No» del save-server que solo da cuando es seguro que esta entrada no se ha cobrado. Los demás (otro dispositivo
 * entrando, 404/408/429 de un proxy, un 4xx de Funtico sin motivo conocido…) no aclaran nada.
 */
const NOT_CHARGED: ReadonlySet<string> = new Set(['fee_changed', 'voucher_unavailable', 'room_unsupported', 'room_unknown', 'room_unavailable', 'room_catalog_changed']);
/** ¿Dice el save-server que no conoce la sala? Un 404 sin su código es de un proxy y no aclara nada. */
export const roomUnknown = (e: FunticoError): boolean => e.status === 404 && e.serverCode === 'room_unknown';
const NO_BALANCE = /balance|insufficient|not_enough|not enough/i;
const FULL = /full\b/i;
const why = (e: FunticoError): string => `${e.serverCode ?? ''} ${e.message}`;
/** ¿Rechazo definitivo de la entrada (no se ha cobrado y repetir no sirve)? Solo entonces se borra la nota, y si el estado no tiene otra entrada sin aclarar. */
export function joinRefused(e: FunticoError): boolean {
  if (e.code !== 'rejected' || e.status === 401 || e.status === 408 || e.status === 429) return false;
  return NOT_CHARGED.has(e.serverCode ?? '') || NO_BALANCE.test(why(e)) || FULL.test(why(e));
}
/**
 * ¿Fallo que deja la entrada sin aclarar? El segundo, sea el que sea, ya no ofrece repetirla sino comprobarla: contando
 * solo los iguales, dos que se alternan no llegarían nunca. La sesión caducada tiene su propio texto y no llega a cobrar.
 */
export const joinUnclear = (e: FunticoError): boolean => !joinRefused(e) && e.status !== 401 && e.code !== 'not_initialized';

/** Los «no» a una pregunta que dicen algo de la entrada: está pagada, jugada o hay que esperar. Con ellos no se renuncia. */
const ENTRY_KNOWN: ReadonlySet<string> = new Set(['room_paid_no_session', 'room_already_played', 'room_quote_rejected', 'room_entry_unsettled']);
/**
 * Los «no» que quitan la marca de pagada: el save-server solo los da cuando no queda una entrada de pago por jugar. O ha
 * preguntado a Funtico y no consta pagada (o lo está, sin intentos), o la entrada es gratis y no hay cobro que esperar.
 * Los demás de `NOT_CHARGED` pueden llegar sin esa pregunta; «llena» o «sin saldo» llegan tras hacerla, pero no se sabe si
 * es un texto del save-server o de Funtico: tampoco la quitan.
 */
const PAID_SETTLED: ReadonlySet<string> = new Set(['fee_changed', 'voucher_unavailable', 'room_catalog_changed', 'room_entry_used']);
export const paidSettled = (e: FunticoError): boolean => e.code === 'rejected' && PAID_SETTLED.has(e.serverCode ?? '');
/**
 * ¿Vale la renuncia aunque la pregunta de antes haya fallado? Con un «no» seguro, sí. Si no se aclara, solo cuando ya había
 * fallado otra y el servidor tiene apuntada una reserva o un cobro en duda (`held`): si join-room no vuelve a contestar bien
 * (sala llena o cerrada), no se saldría nunca de ella, y con eso apuntado la sala sigue en la lista. Con el estado vacío no
 * vale: pudo pagarse fuera del relay y la nota es lo único que lo recuerda. Una que consta pagada no llega aquí, salvo
 * `room_entry_used`: pagada y sin intentos, no queda plaza que perder.
 */
export const releaseStands = (e: FunticoError, held: boolean): boolean => joinRefused(e) || e.serverCode === 'room_entry_used' || (held && joinUnclear(e) && !ENTRY_KNOWN.has(e.serverCode ?? ''));

/**
 * Qué hacer con la partida cuando la entrega falla sin ser la red. Manda el servidor (`state`; null = no contestó): solo
 * se cierra si ya la tiene Funtico, si el replay la rechazó o si venció sin validar. `restart`: el servidor cambió de
 * catálogo a media carrera y esa partida ya no vale, pero la plaza sí.
 */
export type SendStep = 'sent' | 'rejected' | 'expired' | 'restart' | 'keep';
export function sendStep(e: FunticoError, state: RoomState | null): SendStep {
  if (e.code === 'network' || !state?.joined) return 'keep';
  if (state.submitted) return 'sent';
  if (state.rejected) return 'rejected';
  if (state.validated) return 'keep';
  if (expired(state)) return 'expired';
  return e.serverCode === 'room_restart_required' ? 'restart' : 'keep';
}

// ───────────────────────────── La partida sin entregar ─────────────────────────────

/** Partidas acabadas y aún sin entregar, por sala: sobreviven a salir de la pantalla (no a recargar; para eso está la sesión). */
const unsent = new Map<string, TriageModel>();
export const keepRun = (roomId: string, m: TriageModel): void => { unsent.set(roomId, m); };
export const unsentRun = (roomId: string): TriageModel | null => unsent.get(roomId) ?? null;
export const dropRun = (roomId: string): void => { unsent.delete(roomId); };

/**
 * Sesión guardada de la carrera de ESTA sala, entre todas las del jugador (la última puede ser de otra sala o de
 * Practice), dejándola como la activa del puente. `runId`: solo si es de ese intento. value null: no hay. Error: la hay
 * o puede haberla y no se pudo leer. Deja de mirar en cuanto `alive` es false.
 */
export async function savedRun(bridge: FunticoBridge, roomId: string, runId: string | null, alive: () => boolean): Promise<FunticoResult<TriageSave | null>> {
  const list = await bridge.getUnfinishedSessions();
  if (!list.ok) return list;
  const mine = (s: { SessionId: string }) => String(s.SessionId).toLowerCase() === roomId.toLowerCase();
  const all = list.value?.SavedSessions ?? [];
  let bad: FunticoError | null = null;
  for (const s of [...all.filter(mine), ...all.filter((x) => !mine(x))]) {
    if (!alive()) break;
    const r = await bridge.reconnectSession(s.Id);
    if (!r.ok) { if (r.error.code === 'network') bad = r.error; else if (mine(s)) bad ??= r.error; continue; }
    const save = parseTriage(r.value);
    if (save?.room === roomId && (runId === null || save.runId === runId)) return { ok: true, value: save };
  }
  return bad ? { ok: false, error: bad } : { ok: true, value: null };
}

/** Id con el que sale este jugador en la tabla de una sala: en live, Funtico pone el de plataforma, no el UserId. */
export const boardId = (mode: FunticoBridge['mode'], me: { id: number | null; platformId: number | null }): number | null => (mode === 'live' ? me.platformId : me.id);

/** Entrada, bote y premios en la moneda de la sala. */
export const money = (n: number): string => `${n}\u00a0TICO`; // espacio duro: la cifra no se separa de la moneda
export const feeText = (r: RoomInfo): string => (r.isFree ? t('rooms.free') : money(r.entryFee));
/** Precio de una entrada reservada, sin necesitar los datos de la sala. */
export const heldFee = (h: NonNullable<RoomState['reserved']>): string => (h.entryFee === 0 ? t('rooms.free') : money(h.entryFee));
export const entryText = (r: RoomInfo): string => (r.entryFee < 0 ? '' : t('rooms.entry', { n: feeText(r) }));
/** Bote. Sin él, una gratis lo dice; una de pago, o una de la que no se sabe más que la reserva (`bareRoom`), lo deja vacío. */
export const potText = (r: RoomInfo): string => (r.prizePool > 0 ? t('rooms.pot', { n: money(r.prizePool) }) : r.isFree && !isBare(r) ? t('rooms.noPot') : '');

/** Lo que falta, en m:ss. */
export function waitTime(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
/**
 * Aviso de una entrada anterior que pudo cobrarse. `ms`: lo que falta para poder pagar, según el servidor; null = hay que
 * esperar y no se sabe cuánto; sin nada que esperar, `after`. `held`: aquella es de otro precio, y eso no se deja de decir.
 */
export function waitAlert(ms: number | null, after: string, held?: { now: string; fee: string }): string {
  if (ms === null) return [held ? t('rooms.reserved', held) : '', t('rooms.doubt')].filter(Boolean).join('\n');
  if (ms <= 0) return after;
  const time = waitTime(ms);
  return held ? t('rooms.heldWait', { ...held, time }) : t('rooms.doubtWait', { time });
}

/** Subtítulo de la lista. Con alguna de pago, avisa de que el botón de la fila no cobra: antes se confirma. */
export function subText(rooms: RoomInfo[]): string {
  if (!rooms.length) return '';
  return [t('rooms.sub', { n: rooms[0].size }), ...(rooms.some((r) => !r.isFree) ? [t('rooms.confirmFirst')] : [])].join(' ');
}

/** Entrada como va dentro de un botón: la cifra sola, o «gratis». */
export const feeLabel = (r: RoomInfo): string => (r.isFree ? t('rooms.free') : String(r.entryFee));

/** Puestos que cobran, si es el mismo número en todas las salas con premios; null si difiere o no ha llegado. */
export function paidPlaces(rooms: RoomInfo[]): number | null {
  const n = new Set(rooms.map((r) => splitParts(r).length).filter((x) => x > 0));
  return n.size === 1 ? [...n][0] : null;
}

/** «Cómo funcionan las salas», con las cifras de las salas de la lista. */
export function howLines(rooms: RoomInfo[]): string[] {
  const n = rooms[0]?.size;
  const paid = paidPlaces(rooms);
  return [
    t('rooms.how.try'),
    ...(n ? [t('rooms.how.same', { n }), t('rooms.how.close', { n })] : []),
    paid ? t('rooms.how.paid', { n: paid }) : t('rooms.how.paidAny'),
    t('rooms.how.confirm'),
  ];
}

/** Lo que se gana en un puesto: cantidad y, si lo hay, el nombre del premio. `amount`: cómo se escribe la cantidad. */
function prizeText(p: RoomPrizePlace, amount: (n: number) => string = String): string {
  const names = p.prizes.map((x) => {
    const o = x as { Name?: unknown; Item?: { name?: unknown } };
    return typeof o.Name === 'string' ? o.Name : typeof o.Item?.name === 'string' ? o.Item.name : '';
  });
  return [...(p.amount === null ? [] : [amount(p.amount)]), ...names].filter(Boolean).join('+');
}

/** Reparto por puesto con lo que haya llegado. Un puesto sin nada no sale. */
export function splitParts(r: RoomInfo): string[] {
  return (r.prizes ?? []).flatMap((p) => { const prize = prizeText(p); return prize ? [t('rooms.place', { place: p.place, prize })] : []; });
}

/** ¿Se puede enseñar el reparto? Una sala de pago sin él (o con un puesto fuera de la sala o cuyo premio no se sabe leer) no se ofrece pagar. */
export function splitKnown(r: RoomInfo): boolean {
  return r.isFree || (splitParts(r).length > 0 && (r.prizes ?? []).every((p) => Number.isInteger(p.place) && p.place >= 1 && p.place <= r.size && (!p.prizes.length || prizeText(p) !== '')));
}

/** Tabla de la confirmación: un puesto por plaza de la sala; el que no cobra, «—». */
export function splitTable(r: RoomInfo): { place: number; prize: string }[] {
  return Array.from({ length: r.size }, (_, i) => {
    const p = r.prizes?.find((x) => x.place === i + 1);
    return { place: i + 1, prize: (p && prizeText(p)) || '—' };
  });
}

/** ¿El bote es menor que la suma de las entradas? (la comisión de Funtico; sin porcentaje: no está confirmado) */
export const potBelowEntries = (r: RoomInfo): boolean => !r.isFree && r.prizePool > 0 && r.prizePool < r.entryFee * r.size;

/** Premio del puesto en la tabla de la sala, o '' si ese puesto no cobra o no se sabe. */
export function placePrize(r: RoomInfo | null, place: number): string {
  const p = r?.prizes?.find((x) => x.place === place);
  if (!r || !p) return '';
  return prizeText(p, money); // el SDK mete en `prizes` el propio premio en TICO, sin nombre: la moneda va siempre con la cifra
}

/** Otra sala abierta del mismo nivel en la que este jugador no tiene ni ha tenido plaza (la de «Otra»), o undefined. */
export function nextRoom(open: RoomInfo[], played: RoomInfo, mine: RoomMark[]): RoomInfo | undefined {
  return open.find((o) => o.tier === played.tier && o.id !== played.id && !o.prePaid && splitKnown(o) && !mine.some((m) => m.info.id === o.id));
}

/** ¿Avisar de saldo insuficiente? Solo con un «no» claro: sin dato (null) o si falla la consulta, nada. */
export async function lowBalance(bridge: FunticoBridge, r: RoomInfo): Promise<boolean> {
  if (r.isFree) return false;
  const can = await bridge.canAffordRoom(r.entryFee);
  return can.ok && can.value === false;
}

const code = (e: FunticoError): string => (e.serverCode ? ` (${e.serverCode})` : '');

/** Texto común a todos los pasos, o null si el error es propio del paso. */
function commonError(e: FunticoError): string | null {
  if (e.status === 401 || e.serverCode === 'Unauthorized' || e.code === 'not_initialized') return t('rooms.err.session');
  switch (e.serverCode) {
    case 'run_expired': return t('rooms.err.expired');
    case 'room_already_played': return t('rooms.err.played');
    case 'room_unknown': case 'room_unsupported': return t('rooms.err.gone');
    case 'room_result_corrupt': return t('rooms.err.resultLost');
    case 'catalog_mismatch': case 'room_restart_required': return t('rooms.err.version');
    default: return null;
  }
}

/** Entrar en la sala. Funtico no da siempre un motivo legible: si no lo da, se dicen los dos posibles. `release`: se estaba
 * renunciando, y REINTENTAR vuelve a renunciar. */
export function joinErrorText(e: FunticoError, release = false): string {
  if (e.serverCode === 'room_entry_used') return t('rooms.err.used');
  if (release && joinUnclear(e)) return t('rooms.err.releaseDown', { code: e.code === 'network' ? '' : code(e) });
  if (joinRefused(e)) return t(NO_BALANCE.test(why(e)) ? 'rooms.err.balance' : FULL.test(why(e)) ? 'rooms.err.full' : 'rooms.err.joinGone');
  const c = commonError(e);
  if (c) return c;
  // sin un «no» de Funtico (red, proxy, otro dispositivo entrando): sin confirmar
  if (e.code === 'network' || e.serverCode === 'room_join_in_progress' || e.status === 404 || e.status === 408 || e.status === 429) return t('rooms.err.joinDown');
  return t('rooms.err.refused', { code: code(e) });
}

/** Entrada que sigue sin aclararse al repetirla; con el motivo, si el «no» lo traía. */
export const unclearText = (e: FunticoError): string => t('rooms.err.unclear', { code: e.code === 'network' ? '' : code(e) });

/** Leer la sala o abrir la partida. */
export const loadErrorText = (e: FunticoError): string => commonError(e) ?? t('rooms.err.down');

/** Entrega fallida con la partida guardada: se puede reintentar. */
export function sendErrorText(e: FunticoError): string {
  if (e.serverCode === 'room_result_corrupt') return t('rooms.err.resultLost'); // repetirla no la entrega hasta que se arregle
  // el SDK no da el estado HTTP: `funtico_rejected` es también el token caducado (se arregla abriendo el juego otra vez)
  if (e.serverCode === 'funtico_rejected' || e.serverCode === 'Unauthorized' || e.status === 401) return t('rooms.err.sendKept', { code: code(e) });
  return e.code === 'not_initialized' ? t('rooms.err.session') : t('rooms.err.sendDown');
}
