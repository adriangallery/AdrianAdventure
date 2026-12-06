/**
 * F5.1a / F10.2: fuente del idioma, común a los dos builds (antes en src/funtico/i18n/index.ts).
 *
 * Press Start 2P (la del juego) cubre el latín con ñ, tildes, ¿ y ¡ (F8.2: las mayúsculas acentuadas, que aplasta como
 * minúsculas, salen de PressStart2P-caps.woff2: ver `ensureCapsFont`), pero no tiene kana ni kanji. Para `ja` se carga
 * DotGothic16 (Fontworks, SIL Open Font License 1.1, i18n/fonts/DotGothic16-OFL.txt) con la API FontFace, solo si el
 * idioma es japonés (no se baja en EN/ES). F5.1e: se carga el subconjunto woff2 (~130 KB, solo los glifos que se pueden
 * pintar; lo genera scripts/i18n/font-subset.mjs desde el TTF completo de 2 MB, que se queda en el repo como fuente y no
 * sale en el build). Van importadas con `?url`: Vite las emite como asset solo si algún build llega a este módulo.
 */
import jaFontUrl from './fonts/DotGothic16-subset.woff2?url';
import capsFontUrl from './fonts/PressStart2P-caps.woff2?url';
import { getLang, type Lang } from './core';

const LATIN = '"Press Start 2P", monospace';
const JA_FAMILY = 'DotGothic16';

/** Familia de fuente para el texto del idioma actual. */
export function fontStack(l: Lang = getLang()): string {
  return l === 'ja' ? `"${JA_FAMILY}", ${LATIN}` : LATIN;
}

/** Las 6 mayúsculas acentuadas que Press Start 2P aplasta (ver scripts/funtico/caps-font.py). */
export const CAPS_RANGE = 'U+00C1,U+00C9,U+00CD,U+00D3,U+00DA,U+00DC';
let capsLoad: Promise<void> | null = null;
/**
 * F8.2: registra Á É Í Ó Ú Ü bien dibujadas (tilde encima de la mayúscula) como parte de la familia «Press Start 2P»
 * con unicode-range: el resto de letras sigue saliendo de la fuente del juego.
 */
function ensureCapsFont(): Promise<void> {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return Promise.resolve();
  if (!capsLoad) {
    const face = new FontFace('Press Start 2P', `url(${capsFontUrl}) format('woff2')`, { unicodeRange: CAPS_RANGE });
    capsLoad = face.load().then((f) => { document.fonts.add(f); }).catch(() => { capsLoad = null; });
  }
  return capsLoad;
}

let jaLoad: Promise<void> | null = null;
/** Carga la fuente del idioma (JA) y las mayúsculas acentuadas. Nunca falla: sin fuente, el navegador usa la suya. */
export function ensureLangFont(l: Lang = getLang()): Promise<void> {
  const caps = ensureCapsFont();
  if (l !== 'ja' || typeof document === 'undefined' || typeof FontFace === 'undefined') return caps;
  if (!jaLoad) {
    const face = new FontFace(JA_FAMILY, `url(${jaFontUrl}) format('woff2')`);
    jaLoad = face.load().then((f) => { document.fonts.add(f); }).catch(() => { jaLoad = null; });
  }
  return Promise.all([caps, jaLoad]).then(() => undefined);
}
