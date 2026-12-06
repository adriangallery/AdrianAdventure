import type { Lang } from './core';

/**
 * F10.3: nombre de cada idioma en su propia lengua (selector de Ajustes del juego normal). «日本語» no está en
 * Press Start 2P: el botón lleva DotGothic16 detrás en la pila de fuentes (`LANG_PICKER_FONT`) y se carga con
 * `ensureLangFont('ja')` al abrir los ajustes.
 */
export const LANG_NAME: Record<Lang, string> = { en: 'English', es: 'Español', ja: '日本語' };

/** Latín con la fuente del juego; kana y kanji con DotGothic16. */
export const LANG_PICKER_FONT = '"Press Start 2P", "DotGothic16", monospace';

/** F10.3: título de la pregunta de idioma al empezar (en los tres idiomas: aún no se sabe cuál lee el jugador). */
export const LANG_PROMPT_TITLE = 'Language / Idioma / 言語';
