/**
 * F12.6b (plan FUNTICO_ADVENTURE): lo común de las pantallas de salas: si están encendidas, las cifras tal y como las da
 * el puente, los textos de error y la nota local de «mis salas».
 *
 * La nota (localStorage) se escribe ANTES de cobrar: si se recarga con la entrada en vuelo, al volver se abre esa sala y
 * se pregunta al servidor qué pasa con la plaza. Solo sirve para saber qué sala mirar: si la plaza existe, si está pagada
 * y si ya se jugó lo dice siempre el puente.
 */
import { t } from '../i18n';
import type { FunticoBridge, FunticoError, RoomInfo } from '../FunticoBridge';

const KEY = 'adrian_adventure_funtico_room_marks'; // «…_rooms» es del puente simulado
const MAX_MARKS = 5;

/** `done`: ya no queda nada por hacer en ella (entregada o cerrada); se guarda para poder volver a ver la tabla. */
export interface RoomMark { info: RoomInfo; at: number; done: boolean }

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
  const list = readAll()[String(userId)];
  return Array.isArray(list) ? list.filter((m) => typeof m?.info?.id === 'string') : [];
}

function write(userId: number | null, list: RoomMark[]): void {
  try { localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [String(userId)]: list.slice(0, MAX_MARKS) })); } catch { /* sin almacén */ }
}

export function markRoom(userId: number | null, info: RoomInfo, done: boolean): void {
  write(userId, [{ info, at: Date.now(), done }, ...roomMarks(userId).filter((m) => m.info.id !== info.id)]);
}

export function unmarkRoom(userId: number | null, roomId: string): void {
  write(userId, roomMarks(userId).filter((m) => m.info.id !== roomId));
}

/** Sala sin terminar de este jugador (para abrirla al recargar), o null. Sin nota no toca la red. */
export async function pendingRoom(bridge: FunticoBridge): Promise<string | null> {
  if (!Object.keys(readAll()).length) return null;
  const u = await bridge.getUser();
  return u.ok ? roomMarks(u.value.UserId).find((m) => !m.done)?.info.id ?? null : null;
}

/** Entrada, bote y premios en la moneda de la sala. */
export const money = (n: number): string => `${n} TICO`;
export const entryText = (r: RoomInfo): string => t('rooms.entry', { n: r.isFree ? t('rooms.free') : money(r.entryFee) });
/** Bote; vacío si no hay (las gratis no lo llevan). */
export const potText = (r: RoomInfo): string => (r.prizePool > 0 ? t('rooms.pot', { n: money(r.prizePool) }) : '');

/** Reparto por puesto con lo que haya llegado: cantidad y, si la hay, el nombre del premio. Un puesto sin nada no sale. */
export function splitParts(r: RoomInfo): string[] {
  return (r.prizes ?? []).flatMap((p) => {
    const names = p.prizes.map((x) => {
      const o = x as { Name?: unknown; Item?: { name?: unknown } };
      return typeof o.Name === 'string' ? o.Name : typeof o.Item?.name === 'string' ? o.Item.name : '';
    });
    const prize = [...(p.amount === null ? [] : [String(p.amount)]), ...names].filter(Boolean).join('+');
    return prize ? [t('rooms.place', { place: p.place, prize })] : [];
  });
}

const code = (e: FunticoError): string => (e.serverCode ? ` (${e.serverCode})` : '');

/** Texto común a todos los pasos, o null si el error es propio del paso. */
function commonError(e: FunticoError): string | null {
  if (e.status === 401 || e.code === 'not_initialized') return t('rooms.err.session');
  switch (e.serverCode) {
    case 'run_expired': return t('rooms.err.expired');
    case 'room_already_played': return t('rooms.err.played');
    case 'room_unknown': case 'room_unsupported': return t('rooms.err.gone');
    case 'catalog_mismatch': return t('rooms.err.version');
    default: return null;
  }
}

/** Entrar en la sala. Funtico no da siempre un motivo legible: si no lo da, se dicen los dos posibles. */
export function joinErrorText(e: FunticoError): string {
  const c = commonError(e);
  if (c) return c;
  if (e.code === 'network') return t('rooms.err.joinDown');
  const why = `${e.serverCode ?? ''} ${e.message}`;
  if (/balance|insufficient|not_enough|not enough/i.test(why)) return t('rooms.err.balance');
  if (/full\b/i.test(why)) return t('rooms.err.full');
  return t('rooms.err.refused', { code: code(e) });
}

/** Leer la sala o abrir la partida. */
export const loadErrorText = (e: FunticoError): string => commonError(e) ?? t('rooms.err.down');

/** Entregar el resultado. */
export function sendErrorText(e: FunticoError): string {
  return commonError(e) ?? (e.code === 'network' ? t('rooms.err.sendDown') : t('rooms.err.rejected', { code: code(e) }));
}
