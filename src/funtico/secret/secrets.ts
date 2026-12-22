/**
 * F12.10 (plan FUNTICO_ADVENTURE): archivos secretos, casos extra para quien tenga ítems en la mochila de Funtico. Fuera
 * de la historia y APAGADOS por defecto: sin configuración completa no hay tarjeta en el mapa ni se entra por URL.
 *
 * Lógica pura (sin DOM ni red: la lectura se inyecta), probada en Node (tests/funtico-secrets.test.mjs).
 *
 * - Se abre si los ítems están en la mochila AHORA. Solo se consulta: ni se gastan ni se apunta que estuvieron.
 * - «No se sabe» (la mochila falla o tarda) no es 0 y tampoco abre.
 * - Claves propias, `…_secret_<id>` (terminado) y `…_secret_<id>_save` (partida): nunca las de los capítulos ni las estrellas.
 */
import { ON, positiveInt, text } from '../campaign/hints';
import { FLOPPY_TIMEOUT_MS, readItemCount, type ReadInventory } from '../campaign/floppies';
import { FLOPPY_GAME_ITEM_ID } from '../campaign/floppyItem.js';
import { campaignKey, type KV } from '../campaign/progress';
import { savedState } from '../campaign/resume';

/** Los que hay (cada uno, un JSON en esta carpeta que solo carga su página). */
export const SECRET_IDS: readonly string[] = ['beep'];

export interface SecretsConfig {
  /** `GameItemId` del ítem en el portal de Funtico. */
  itemId: string;
  /** Cuántos hay que tener. */
  itemCount: number;
}

/** Configuración de compilación (`VITE_FUNTICO_SECRETS*`) → null = apagado. A medias también es apagado, con aviso. */
export function secretsConfig(env: Record<string, unknown>, warn: (m: string) => void = () => {}): SecretsConfig | null {
  if (!ON.test(text(env.VITE_FUNTICO_SECRETS))) return null;
  const itemId = text(env.VITE_FUNTICO_SECRETS_ITEM);
  const itemCount = positiveInt(env.VITE_FUNTICO_SECRETS_ITEM_COUNT);
  if (itemCount === null || !itemId) {
    warn('[funtico] VITE_FUNTICO_SECRETS encendido sin ITEM o ITEM_COUNT válidos: archivos secretos apagados');
    return null;
  }
  return { itemId, itemCount };
}

/** Solo pruebas, en simulado (`?mock=1&qa=1&secrets=1`, mochila con `floppies=N`). Quien llama comprueba el modo. */
export function qaSecretsConfig(search: string): SecretsConfig | null {
  const p = new URLSearchParams(search);
  if (p.get('mock') !== '1' || p.get('qa') !== '1' || p.get('secrets') !== '1') return null;
  return { itemId: FLOPPY_GAME_ITEM_ID, itemCount: positiveInt(p.get('secretItems')) ?? 1 };
}

/** El archivo de `?secret=<id>`: null si la página no es de un archivo secreto; '' si el id no existe. */
export function secretParam(search: string): string | null {
  const id = new URLSearchParams(search).get('secret');
  return id === null ? null : SECRET_IDS.includes(id) ? id : '';
}

export type SecretAccess = 'checking' | 'open' | 'closed' | 'unknown';

export interface SecretFilesDeps {
  config: SecretsConfig;
  store: KV;
  userId: string | number | null;
  /** Un invitado no tiene mochila: ni se pregunta. */
  guest: boolean;
  read: ReadInventory;
  timeoutMs?: number;
  log?: (m: string, e?: unknown) => void;
}

export class SecretFiles {
  readonly config: SecretsConfig;
  readonly guest: boolean;
  access: SecretAccess = 'checking';
  /** Cuántos tiene (null = no se sabe). */
  have: number | null = null;
  private readonly d: SecretFilesDeps;
  private reading: Promise<SecretAccess> | null = null;

  constructor(deps: SecretFilesDeps) {
    this.d = deps;
    this.config = deps.config;
    this.guest = deps.guest;
  }

  /** Lee la mochila (una lectura a la vez) y dice si se abre. Nunca lanza. */
  check(): Promise<SecretAccess> {
    this.access = 'checking';
    this.reading ??= this.readBag().finally(() => { this.reading = null; });
    return this.reading;
  }

  private async readBag(): Promise<SecretAccess> {
    try {
      this.have = this.guest ? 0 : await readItemCount(this.d.read, this.config.itemId, this.d.timeoutMs ?? FLOPPY_TIMEOUT_MS);
      this.access = this.have >= this.config.itemCount ? 'open' : 'closed';
    } catch (e) {
      this.d.log?.('[funtico] mochila no leída: los archivos secretos siguen cerrados', e);
      this.have = null;
      this.access = 'unknown';
    }
    return this.access;
  }

  /** Almacén de partidas del archivo: una clave propia para cada una del juego. */
  saveStore(id: string): KV {
    const map = (k: string): string => campaignKey(this.d.userId, `secret_${id}_${k.replace(/^adrian_adventure_/, '')}`);
    const s = this.d.store;
    return { getItem: (k) => s.getItem(map(k)), setItem: (k, v) => s.setItem(map(k), v), removeItem: (k) => s.removeItem(map(k)) };
  }

  saved(id: string): Record<string, unknown> | null {
    try { return savedState(this.saveStore(id).getItem('adrian_adventure_save')); } catch { return null; }
  }

  done(id: string): boolean {
    try { return (JSON.parse(this.d.store.getItem(this.doneKey(id)) ?? 'null') as { done?: unknown } | null)?.done === true; } catch { return false; }
  }

  /** Terminado: se apunta y se borra la partida (la próxima vez, de cero). */
  finish(id: string): void {
    try {
      this.d.store.setItem(this.doneKey(id), JSON.stringify({ v: 1, done: true }));
      this.saveStore(id).removeItem('adrian_adventure_save');
    } catch (e) { this.d.log?.('[funtico] no se pudo apuntar el archivo secreto', e); }
  }

  private doneKey(id: string): string {
    return campaignKey(this.d.userId, `secret_${id}`);
  }
}
