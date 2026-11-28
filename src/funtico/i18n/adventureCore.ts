/**
 * F5.1b: clave estable de una cadena de la aventura = hash corto (cyrb53, 14 hex) del texto inglés normalizado
 * (espacios seguidos → uno, sin espacios en los bordes; mayúsculas y puntuación SÍ cuentan). La misma frase repetida en
 * varias escenas comparte clave (se traduce una vez) y cualquier cambio del original da otra clave (su traducción vieja
 * queda huérfana y el test lo avisa).
 *
 * Copia exacta de `adventureKey` en `scripts/funtico/i18n-extract.mjs`; `tests/funtico-adventure-i18n.test.mjs`
 * comprueba que las dos dan lo mismo. Lógica pura, sin imports.
 */

export function normalizeAdventureText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function adventureKey(text: string): string {
  const s = normalizeAdventureText(text);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return n.toString(16).padStart(14, '0');
}

/** Catálogo traducido de un idioma: clave → texto. */
export type AdventureTable = Readonly<Record<string, string>>;

/**
 * Pseudo-idioma de QA (`?i18n_pseudo=1`): cada texto pintado sale marcado entre corchetes con «~» para ver de un
 * vistazo qué pasa por el gancho y qué no (lo que siga sin marca no está enganchado). Conserva el texto y sus marcadores.
 */
export function pseudo(text: string): string {
  return `[~${text}~]`;
}

/**
 * Traductor de la aventura: busca la clave del texto inglés en `table`; si no está (o la tabla es null), devuelve el
 * inglés tal cual. Con `pseudoMode` marca lo que no tiene traducción.
 */
export function makeAdventureLocalizer(table: AdventureTable | null, opts: { pseudoMode?: boolean } = {}): (text: string) => string {
  return (text: string): string => {
    if (typeof text !== 'string' || text === '') return text;
    const hit = table ? table[adventureKey(text)] : undefined;
    if (typeof hit === 'string' && hit !== '') return hit;
    return opts.pseudoMode ? pseudo(text) : text;
  };
}
