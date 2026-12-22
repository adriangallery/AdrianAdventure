/**
 * F5.1a: entrada de los idiomas para las escenas del build Funtico (solo lo importa código de src/funtico/**: el juego
 * normal no lo ve). Instala los diccionarios del lobby, lee `?lang=` y conserva la clave de guardado de Funtico.
 *
 * F10.2: el núcleo (core), la fuente japonesa (font) y el traductor de la aventura viven en src/i18n/ (comunes a los
 * dos builds); aquí se reexportan y se inyecta lo que lleva «funtico» (la clave `adrian_adventure_funtico_lang`), que
 * no puede ir en el bundle normal (scripts/check-no-funtico.mjs).
 */
import en from './locales/en.json';
import es from './locales/es.json';
import ja from './locales/ja.json';
import { configureI18n, installDicts, langFromQuery } from '@/i18n/core';

export * from '@/i18n/core';
export { fontStack, ensureLangFont, ensureNameFont, CAPS_RANGE } from '@/i18n/font';
export { nameFontStack } from '@/i18n/nameFont';

/** Clave de guardado del idioma en el build Funtico (la de antes de F10.2: no se pierde la elección guardada). */
export const LANG_KEY = 'adrian_adventure_funtico_lang';

installDicts({ en, es, ja });
configureI18n({ storageKey: LANG_KEY });
if (typeof location !== 'undefined') configureI18n({ query: langFromQuery(location.search) });
