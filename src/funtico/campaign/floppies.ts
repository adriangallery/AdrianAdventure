/**
 * F12.8 (plan FUNTICO_ADVENTURE): los disquetes de la mochila (Inventory) de Funtico en la Campaign. Puro (sin Phaser ni
 * DOM): tests/funtico-floppies.test.mjs. Lo monta installFloppies.ts.
 *
 * - Interruptor `VITE_FUNTICO_ITEMS` (compilación), APAGADO por defecto. En simulado, solo pruebas:
 *   `?mock=1&qa=1&floppies=N` (o `floppies=fail` / `floppies=slow`).
 * - El SDK solo LEE la mochila (`GetInventory`): no hay forma de gastar ni de entregar desde el juego. Aquí no se consume
 *   nada: tener 1 o más da el objeto `floppy_box` del juego, con los efectos que YA tiene en los ordenadores (secretos sin
 *   efecto en los puzles); el número solo se enseña.
 * - `floppy_disk` (el respaldo del capítulo 3, de la historia) es OTRO objeto: ni se da ni se toca.
 * - La mochila manda: `floppy_box` no se escribe en la partida. Al guardar se quita y al leer se pone si se tiene; así no
 *   se pierde, no se duplica y no se queda en una partida de quien ya no lo tiene.
 */
import type { GateSay } from '@/platform/ItemText';
import type { KV } from './progress';
import { FLOPPY_GAME_ITEM_ID, qaFloppies } from './floppyItem.js';

export { FLOPPY_GAME_ITEM_ID, qaFloppies };

/** El objeto del juego que ya tiene los efectos en los ordenadores. */
export const FLOPPY_ITEM = 'floppy_box';
/** Tope de la lectura: pasado esto, se juega sin disquetes. */
export const FLOPPY_TIMEOUT_MS = 8000;

export interface OwnedItem { gameItemId: string | null; count: number }
export type ReadInventory = () => Promise<{ ok: true; value: OwnedItem[] } | { ok: false; error: { code: string; message: string } }>;

const ON = /^(1|true|on)$/i;

export function itemsEnabled(flag: unknown): boolean {
  return typeof flag === 'string' && ON.test(flag.trim());
}

/** Cuántos hay de un ítem en la mochila (suma si viniera partido). Lo que no sea un entero positivo no cuenta. */
export function countItem(items: readonly OwnedItem[], id: string): number {
  let n = 0;
  for (const it of items) if (it?.gameItemId === id && Number.isSafeInteger(it.count) && it.count > 0) n += it.count;
  return n;
}

export const countFloppies = (items: readonly OwnedItem[]): number => countItem(items, FLOPPY_GAME_ITEM_ID);

/** Lee la mochila y cuenta un ítem. Lanza si falla, si no se entiende o si pasa de `timeoutMs`: «no se sabe» no es 0. */
export async function readItemCount(read: ReadInventory, id: string, timeoutMs = FLOPPY_TIMEOUT_MS): Promise<number> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`timeout (${timeoutMs} ms)`)), timeoutMs); });
    const r = await Promise.race([read(), timeout]);
    if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
    return countItem(r.value, id);
  } finally {
    clearTimeout(timer);
  }
}

/** Los disquetes de la mochila. Nunca lanza: si falla o tarda, 0 disquetes y el error registrado. */
export async function readFloppies(read: ReadInventory, log: (m: string) => void, timeoutMs = FLOPPY_TIMEOUT_MS): Promise<number> {
  try {
    return await readItemCount(read, FLOPPY_GAME_ITEM_ID, timeoutMs);
  } catch (e) {
    log(`[funtico] mochila no leída, se juega sin disquetes: ${e instanceof Error ? e.message : String(e)}`);
    return 0;
  }
}

/**
 * Dónde el disquete espera a la historia. El juego solo lo daba fuera de ella y sus secretos no miran si la pantalla
 * está encendida: aquí el CRT del sótano y el monitor de la sala siguen la misma regla que el respaldo (`floppy_disk`),
 * con las frases que el juego YA dice en ese caso. El resto de ordenadores está encendido desde el principio.
 */
export function floppyGate(hotspotId: string, flag: (f: string) => boolean): GateSay[] | null {
  if (hotspotId === 'hs_main_computer' && !flag('computer_unlocked')) {
    return flag('crt_powered')
      ? [{ op: 'say', screen: 'crt', text: "'ACCESS DENIED. LEDGER REQUIRED.' The vault first, then the backup." }]
      : [{ op: 'say', text: "The CRT is dead. A floppy won't fix that. Nothing from the nineties ever fixed anything." }];
  }
  if (hotspotId === 'hs_monitor') {
    if (flag('pzbot_off')) return [{ op: 'say', text: 'Off. For good. Healthiest screen in the building.' }];
    if (!flag('monitor_revealed')) return [{ op: 'say', text: 'It wants a disk and my backside. Bossy screen.' }];
  }
  return null;
}

interface Item { id: string; name: string; icon: string | null; fromNFT: boolean }

/** El JSON de los slots con el disquete quitado (`name` null) o puesto una sola vez al final, en todos los slots. */
export function mapSlots(raw: string, name: string | null): string {
  let slots: Record<string, { state?: { inventory?: unknown } } | null>;
  try { slots = JSON.parse(raw); } catch { return raw; }
  if (!slots || typeof slots !== 'object') return raw;
  for (const slot of Object.values(slots)) {
    const st = slot?.state;
    if (!st || !Array.isArray(st.inventory)) continue;
    const rest = (st.inventory as Item[]).filter((i) => i?.id !== FLOPPY_ITEM);
    st.inventory = name === null ? rest : [...rest, { id: FLOPPY_ITEM, name, icon: null, fromNFT: false }];
  }
  return JSON.stringify(slots);
}

/** El almacén de partidas sin el disquete escrito. `name()` = el nombre del disquete si ya está en juego; null si no. */
export function floppySaveStore(store: KV, name: () => string | null): KV {
  return {
    getItem: (k) => {
      const raw = store.getItem(k);
      return raw === null ? null : mapSlots(raw, name());
    },
    setItem: (k, v) => store.setItem(k, mapSlots(v, null)),
    removeItem: (k) => store.removeItem(k),
  };
}
