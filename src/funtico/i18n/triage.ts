/**
 * F5.1f: textos del catálogo de Triage (frase del síntoma, FUD de Chad, réplicas de RELAPSE, nombres) en el idioma
 * actual. Clave = texto inglés de `triage/catalog.json`; si falta, el inglés tal cual. Solo cambia lo PINTADO: el modelo,
 * la puntuación, la gracia por carácter y el servidor siguen con el texto inglés y los ids (el catálogo y su hash no se
 * tocan). Los ficheros los siembra `scripts/funtico/triage-i18n.mjs` desde el catálogo de la aventura;
 * `tests/funtico-triage-i18n.test.mjs` falla si a alguna cadena visible le falta traducción.
 */
import es from './triage/es.json';
import ja from './triage/ja.json';
import { getLang, type Lang } from '@/i18n/core';
import { cleanText } from '../cleanContent';

const TABLES: Partial<Record<Lang, Readonly<Record<string, string>>>> = { es: es.strings, ja: ja.strings };

export function triageText(en: string, l: Lang = getLang()): string {
  const own = cleanText(en, l); // F12.8b: sin marca cripto
  if (own !== null) return own;
  const hit = TABLES[l]?.[en];
  return typeof hit === 'string' && hit !== '' ? hit : en;
}
