/**
 * F5.1a (plan FUNTICO_ADVENTURE): idiomas del build Funtico (EN, ES, JA). Lógica pura, sin Phaser ni JSON importado
 * (los diccionarios se instalan con `installDicts`, así se prueba en Node: tests/funtico-i18n.test.mjs).
 *
 * Idioma actual = `?lang=en|es|ja` (QA; no se guarda) > el elegido y guardado (`adrian_adventure_funtico_lang`) >
 * `navigator.language` (`es*` → es, `ja*` → ja, resto en). `langChosen()` dice si el jugador ya eligió (la pregunta
 * de idioma al empezar la historia sale solo si no). `setLang` guarda y avisa a los oyentes (`onLangChange`) para que
 * las escenas se repinten en caliente.
 *
 * `t(key, params)`: busca en el idioma actual, si falta cae al inglés y si tampoco está devuelve la clave. Los
 * parámetros van entre llaves: `t('map.case', { n: 2 })` con «CASE {n}» → «CASE 2». En inglés las cadenas son las de
 * antes de F5.1, carácter a carácter (los e2e las leen).
 */

export type Lang = 'en' | 'es' | 'ja';
export const LANGS: readonly Lang[] = ['en', 'es', 'ja'];
export const LANG_KEY = 'adrian_adventure_funtico_lang';

export type Dict = Record<string, string>;
export type Params = Record<string, string | number>;
export interface KVLike { getItem(k: string): string | null; setItem(k: string, v: string): void }

export function isLang(x: unknown): x is Lang {
  return typeof x === 'string' && (LANGS as readonly string[]).includes(x);
}

/** Idioma de una o varias etiquetas BCP 47 del navegador (la primera que sea es/ja/en manda; si ninguna, en). */
export function detectLang(nav?: string | readonly string[] | null): Lang {
  const list = typeof nav === 'string' ? [nav] : (nav ?? []);
  for (const tag of list) {
    const base = String(tag).trim().toLowerCase().split(/[-_]/)[0];
    if (base === 'es') return 'es';
    if (base === 'ja') return 'ja';
    if (base === 'en') return 'en';
  }
  return 'en';
}

/** Sustituye `{nombre}` por `params.nombre` (los que no vienen se dejan tal cual, para que se vean en QA). */
export function format(tpl: string, params?: Params): string {
  if (!params) return tpl;
  return tpl.replace(/\{(\w+)\}/g, (all, k: string) => (Object.prototype.hasOwnProperty.call(params, k) ? String(params[k]) : all));
}

let dicts: Partial<Record<Lang, Dict>> = {};
let store: KVLike | null | undefined;
let override: Lang | null = null;
let navLangs: () => readonly string[] = () => {
  if (typeof navigator === 'undefined') return [];
  const n = navigator as Navigator & { languages?: readonly string[] };
  return n.languages?.length ? n.languages : (n.language ? [n.language] : []);
};
let current: Lang | null = null;
type Listener = (l: Lang) => void;
const listeners = new Set<Listener>();

function kv(): KVLike | null {
  if (store !== undefined) return store;
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

function readStored(): Lang | null {
  try {
    const v = kv()?.getItem(LANG_KEY) ?? null;
    return isLang(v) ? v : null;
  } catch { return null; }
}

export function installDicts(d: Partial<Record<Lang, Dict>>): void { dicts = d; }

/** Pruebas: almacén, idiomas del navegador y `?lang=` (null = ninguno). Olvida el idioma calculado. */
export function configureI18n(o: { store?: KVLike | null; nav?: () => readonly string[]; query?: string | null }): void {
  if ('store' in o) store = o.store;
  if (o.nav) navLangs = o.nav;
  if ('query' in o) override = isLang(o.query) ? o.query : null;
  current = null;
}

/** Lee `?lang=` de una cadena de búsqueda de URL (solo valores válidos). */
export function langFromQuery(search: string): Lang | null {
  try {
    const v = new URLSearchParams(search).get('lang');
    return isLang(v) ? v : null;
  } catch { return null; }
}

export function detectedLang(): Lang { return detectLang(navLangs()); }

export function getLang(): Lang {
  if (!current) current = override ?? readStored() ?? detectedLang();
  return current;
}

/** El jugador ya eligió idioma (o QA lo fija con `?lang=`). */
export function langChosen(): boolean { return override !== null || readStored() !== null; }

/** Guarda el idioma y avisa (aunque sea el mismo: así «elegir» cuenta como elegido). Quita el `?lang=` de QA. */
export function setLang(l: Lang): Lang {
  const next = isLang(l) ? l : 'en';
  try { kv()?.setItem(LANG_KEY, next); } catch { /* sin almacén: solo en memoria */ }
  override = null;
  const changed = next !== current;
  current = next;
  if (changed) for (const fn of listeners) fn(next);
  return next;
}

export function onLangChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/**
 * Press Start 2P dibuja las mayúsculas acentuadas dentro de la celda de 8×8 (Ó, Á… se ven como minúsculas: «CóMO»).
 * En castellano se quitan las tildes de las vocales MAYÚSCULAS (como en los rótulos de los juegos de 8 bits); la Ñ, ¿ y
 * ¡ se conservan, y las minúsculas acentuadas (que sí se ven bien) no se tocan. Solo `es`: el inglés no cambia.
 */
const CAP_PLAIN: Record<string, string> = { Á: 'A', É: 'E', Í: 'I', Ó: 'O', Ú: 'U', Ü: 'U' };
export function pixelCaps(l: Lang, s: string): string {
  return l === 'es' ? s.replace(/[ÁÉÍÓÚÜ]/g, (c) => CAP_PLAIN[c] ?? c) : s;
}

export function t(key: string, params?: Params): string {
  const l = getLang();
  const s = dicts[l]?.[key] ?? dicts.en?.[key] ?? key;
  return pixelCaps(l, format(s, params));
}

/** Texto en un idioma concreto (la pantalla de elegir idioma pinta cada opción en el suyo). */
export function tIn(l: Lang, key: string, params?: Params): string {
  return pixelCaps(l, format(dicts[l]?.[key] ?? dicts.en?.[key] ?? key, params));
}
