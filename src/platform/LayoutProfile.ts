/**
 * Perfil de maquetación (F3.2b). Decide cómo se reparte la ventana entre la escena y el panel de verbos.
 *
 * Por defecto (`CLASSIC_LAYOUT`) NO cambia nada: todo el código que lo consulta sigue por la rama de siempre y el juego
 * se comporta exactamente igual que antes de existir este archivo. Otro build lo cambia con `setLayoutProfile()` ANTES
 * de arrancar el juego (mismo patrón que `PlatformHooks.ts`).
 *
 * Lógica pura, sin imports: se prueba en Node con `--experimental-strip-types`.
 */

export interface LayoutProfile {
  /**
   * Vertical apilado: fracción del alto de la ventana para la escena (arriba, a todo el ancho; la cámara sigue a Dex
   * en horizontal). Debajo, el panel de verbos e inventario a tamaño de pulgar. `null` = layout clásico.
   */
  portraitSceneRatio: number | null;
  /** Vertical apilado: tamaño mínimo de letra de la interfaz (px CSS). */
  portraitMinFontPx: number;
  /** Vertical apilado: lado mínimo de una zona táctil (px CSS). */
  portraitMinTouchPx: number;
  /**
   * P1 — vertical apilado: verbos con etiqueta corta (Take, Look, Talk) y letra grande, con el inventario en una sola
   * fila desplazable DEBAJO de los verbos. `null` = el panel apilado de F3.2b (verbos de 14 px, inventario de dos filas).
   * La frase de acción sigue diciendo el verbo completo («Look at lamp»). Solo cuenta en vertical apilado.
   */
  portraitBigVerbs: { minFontPx: number; maxFontPx: number } | null;
  /**
   * F3.2c — vertical apilado: el bocadillo sobre la cabeza usa todo el ancho visible de la escena menos este margen (px
   * CSS por lado), encima de la cabeza o, si no cabe, debajo de los pies; nunca a un lado ni con el wrap estrecho de
   * A7.2. `null` = la colocación de siempre. Solo cuenta en vertical apilado.
   */
  portraitSpeechMarginPx: number | null;
}

export const CLASSIC_LAYOUT: Readonly<LayoutProfile> = Object.freeze({
  portraitSceneRatio: null,
  portraitMinFontPx: 11,
  portraitMinTouchPx: 44,
  portraitBigVerbs: null,
  portraitSpeechMarginPx: null,
});

/** Perfil para móviles que se juegan en vertical y en horizontal, con giro en caliente. */
export const STACKED_PORTRAIT_LAYOUT: Readonly<LayoutProfile> = Object.freeze({
  // 0,56: en 390x844 la escena gana 50 px y el panel (372 px) se llena entero con verbos e inventario, sin hueco negro
  portraitSceneRatio: 0.56,
  portraitMinFontPx: 14,
  portraitMinTouchPx: 44,
  // P1: verbos de 20–24 px a todo el ancho y el inventario en su propia fila (tira con flechas ◀ ▶)
  portraitBigVerbs: { minFontPx: 20, maxFontPx: 24 },
  // F3.2c: el bocadillo a casi todo el ancho (antes salía en columnas de 1–3 palabras a un lado de Dex)
  portraitSpeechMarginPx: 12,
});

let current: Readonly<LayoutProfile> = CLASSIC_LAYOUT;

/** Instala un perfil (los campos que falten, los del clásico). null = vuelve al clásico. */
export function setLayoutProfile(profile: Partial<LayoutProfile> | null | undefined): void {
  current = profile ? Object.freeze({ ...CLASSIC_LAYOUT, ...profile }) : CLASSIC_LAYOUT;
}

export function getLayoutProfile(): Readonly<LayoutProfile> {
  return current;
}

/**
 * F3.2c: margen del bocadillo ancho en vertical apilado, o null si no aplica (clásico, horizontal o perfil sin el campo:
 * entonces manda la colocación de siempre).
 */
export function wideSpeechMargin(width: number, height: number, profile: Readonly<LayoutProfile> = current): number | null {
  return profile.portraitSpeechMarginPx !== null && isStackedPortrait(width, height, profile) ? profile.portraitSpeechMarginPx : null;
}

/** ¿Va el layout vertical apilado con esta ventana? Solo con un perfil que lo pida y la ventana más alta que ancha. */
export function isStackedPortrait(width: number, height: number, profile: Readonly<LayoutProfile> = current): boolean {
  return profile.portraitSceneRatio !== null && height > width;
}

/**
 * Alto del panel en vertical apilado (ventana − escena), o null si no aplica (y entonces manda el cálculo clásico).
 */
export function stackedPanelHeight(width: number, height: number, profile: Readonly<LayoutProfile> = current): number | null {
  if (!isStackedPortrait(width, height, profile)) return null;
  const sceneH = Math.floor(height * (profile.portraitSceneRatio as number));
  return Math.max(0, height - sceneH);
}

/**
 * Letra mínima de diálogos y opciones en un móvil (vertical, o lado menor < 600 px) con un perfil que lo pida; null con
 * el clásico (y entonces manda el tamaño de siempre).
 */
export function mobileMinFontPx(width: number, height: number, profile: Readonly<LayoutProfile> = current): number | null {
  if (profile.portraitSceneRatio === null) return null;
  return height > width || Math.min(width, height) < 600 ? profile.portraitMinFontPx : null;
}
