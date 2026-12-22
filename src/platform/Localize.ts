/**
 * Gancho de traducción del texto PINTADO (F5.1b). El motor pasa por `localize()` justo antes de poner un texto en
 * pantalla (bocadillo, opción de diálogo, línea de frase, verbo, diario, pista, aviso). Por defecto es la IDENTIDAD:
 * devuelve el mismo texto, así que el juego se comporta exactamente igual que sin este archivo.
 *
 * Solo la salida a pantalla: la voz, la QA, las comparaciones de texto y los guardados siguen con el texto original.
 * Otro build instala su traductor con `setLocalize()` antes de arrancar el juego (mismo patrón que `PlatformHooks.ts`).
 * Si el traductor lanza o devuelve algo que no es texto, se usa el original.
 *
 * Lógica pura, sin imports: se prueba en Node con `--experimental-strip-types`.
 */

/** Qué se está pintando (para quien traduce: límites de longitud, glosario…). */
export type LocalizeKind =
  | 'say' // bocadillo / subtítulo (LOOK, USE, diálogo, combos, fallos)
  | 'speaker' // nombre de quien habla sobre el bocadillo
  | 'choice' // opción de un árbol de diálogo
  | 'name' // nombre de hotspot u objeto (línea de frase, inventario)
  | 'verb' // etiqueta de verbo del panel
  | 'sentence' // preposición / plantilla de la línea de frase
  | 'journal' // diario (objetivos, notas, puzles)
  | 'hint' // pista de Anon
  | 'screen' // texto dentro de una pantalla de la escena (CRT, `display`)
  | 'title' // rótulo de capítulo / título de escena
  | 'achievement' // aviso de logro
  | 'ui'; // texto fijo del motor (diario, avisos, «click to continue»)

export type Localizer = (text: string, kind: LocalizeKind) => string;

const identity: Localizer = (text) => text;

let current: Localizer = identity;

/** Instala el traductor. null = vuelve a la identidad. */
export function setLocalize(fn: Localizer | null | undefined): void {
  current = typeof fn === 'function' ? fn : identity;
}

/**
 * F12.8b: contenido propio de un build. Por defecto no hay ninguno y nada cambia (null = el texto del juego; la misma
 * ruta). Un build puede instalar el suyo ANTES de arrancar:
 *   - `text`: lo que se pinta en lugar del original inglés, ya en el idioma activo (manda sobre el traductor). Una frase
 *     sustituida no tiene voz (el clip dice la original): VoiceSystem la deja en subtítulo.
 *   - `asset`: archivo que se carga en lugar de `path`.
 */
export interface ContentOverride {
  text?: (original: string) => string | null;
  asset?: (path: string) => string | null;
}

let content: ContentOverride | null = null;

export function setContentOverride(o: ContentOverride | null): void {
  content = o;
}

/** Texto que sustituye a `original`, o null si no hay (o falla): entonces manda el del juego. */
export function overrideText(original: string): string | null {
  if (!content?.text) return null;
  try {
    const s = content.text(original);
    return typeof s === 'string' && s !== '' ? s : null;
  } catch {
    return null;
  }
}

/** Archivo a cargar: el del build o, por defecto, `path` tal cual. */
export function overrideAsset(path: string): string {
  if (!content?.asset) return path;
  try { return content.asset(path) || path; } catch { return path; }
}

/** Texto a pintar. Con el gancho por defecto devuelve `text` tal cual. */
export function localize(text: string, kind: LocalizeKind): string {
  const own = overrideText(text);
  if (own !== null) return own;
  if (current === identity || typeof text !== 'string' || text === '') return text;
  try {
    const out = current(text, kind);
    return typeof out === 'string' ? out : text;
  } catch {
    return text;
  }
}

/**
 * F5.1d: orden de la línea de frase por idioma. El motor compone «Look at lamp» / «Use X with …» en orden inglés; otro
 * build puede instalar una plantilla que reciba las piezas YA pasadas por `localize` y devuelva la frase entera. Por
 * defecto no hay plantilla y `formatSentence` devuelve `fallback` (la frase de siempre, carácter a carácter).
 */
export interface SentenceParts {
  /** Verbo del panel en su id original ('LOOK', 'USE', 'GIVE', 'WALK'…) */
  verb: string;
  /** Etiqueta del verbo ya traducida */
  label: string;
  /** Primer objeto (frase de dos objetos) o lo que hay debajo (frase simple); null = nada */
  object: string | null;
  /** Destino de «Use X with Y» / «Give X to Y»; null = aún sin destino */
  target: string | null;
  /** ¿Frase de dos objetos a medias o resuelta? */
  twoObject: boolean;
}

export type SentenceFormatter = (p: SentenceParts) => string | null | undefined;

let sentenceFormatter: SentenceFormatter | null = null;

/** Instala la plantilla de la frase. null = la de siempre. */
export function setSentenceFormat(fn: SentenceFormatter | null | undefined): void {
  sentenceFormatter = typeof fn === 'function' ? fn : null;
}

/** Frase a pintar. Sin plantilla (defecto) devuelve `fallback` tal cual. */
export function formatSentence(parts: SentenceParts, fallback: string): string {
  if (!sentenceFormatter) return fallback;
  try {
    const out = sentenceFormatter(parts);
    return typeof out === 'string' && out !== '' ? out : fallback;
  } catch {
    return fallback;
  }
}
