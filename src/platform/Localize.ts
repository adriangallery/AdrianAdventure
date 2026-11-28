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
  | 'hint'; // pista de Anon

export type Localizer = (text: string, kind: LocalizeKind) => string;

const identity: Localizer = (text) => text;

let current: Localizer = identity;

/** Instala el traductor. null = vuelve a la identidad. */
export function setLocalize(fn: Localizer | null | undefined): void {
  current = typeof fn === 'function' ? fn : identity;
}

/** Texto a pintar. Con el gancho por defecto devuelve `text` tal cual. */
export function localize(text: string, kind: LocalizeKind): string {
  if (current === identity || typeof text !== 'string' || text === '') return text;
  try {
    const out = current(text, kind);
    return typeof out === 'string' ? out : text;
  } catch {
    return text;
  }
}
