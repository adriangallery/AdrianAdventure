/**
 * F12.8b: en Funtico, $ZERO y los NFT solo salen en los créditos. Único punto de sustitución: los textos de
 * `i18n/clean.json` (clave = texto inglés del juego) y el arte de `CLEAN_ART`, por el gancho neutro
 * `src/platform/Localize.ts`. Lo instalan las dos páginas (main.ts y campaignMain.ts) antes de crear el juego.
 * Los ids, flags y textos originales no cambian: partidas guardadas, voces y walkthrough siguen igual.
 */
import { setContentOverride } from '@/platform/Localize';
import { getLang, type Lang } from '@/i18n/core';
import clean from './i18n/clean.json';
import floppyDisk from './art/floppy_disk.png';
import goldenToken from './art/golden_token.png';
import markedMap from './art/marked_map.png';
import printout from './art/printout.png';

const STRINGS: Readonly<Record<string, Readonly<Record<'en' | 'es' | 'ja', string>>>> = clean.strings;

/** Archivo del juego → el de Funtico (Vite lo empaqueta solo en este build). */
const CLEAN_ART: Readonly<Record<string, string>> = {
  'assets/sprites/items/floppy_disk.png': floppyDisk,
  'assets/sprites/items/golden_token.png': goldenToken,
  'assets/sprites/items/marked_map.png': markedMap,
  'assets/sprites/items/printout.png': printout,
};

const lookup = <T>(o: Readonly<Record<string, T>>, k: string): T | null => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);

/** Texto de Funtico para `en`, o null si el del juego vale. */
export function cleanText(en: string, l: Lang = getLang()): string | null {
  const hit = lookup(STRINGS, en);
  return hit ? hit[l] ?? hit.en : null;
}

/** `own` (F12.10): textos propios de la página, por si no están en la tabla. */
export function installCleanContent(own?: (en: string) => string | null): void {
  setContentOverride({ text: (en) => cleanText(en) ?? own?.(en) ?? null, asset: (path) => lookup(CLEAN_ART, path) });
}
