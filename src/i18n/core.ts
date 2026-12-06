/**
 * F5.1a (plan FUNTICO_ADVENTURE): idiomas (EN, ES, JA). Lógica pura, sin Phaser ni JSON importado
 * (los diccionarios se instalan con `installDicts`, así se prueba en Node: tests/funtico-i18n.test.mjs).
 * F10.2: común a los dos builds. La clave de guardado se inyecta (`configureI18n({ storageKey })`): por defecto
 * `adrian_adventure_lang` (juego normal); el build Funtico pasa la suya desde src/funtico/i18n/index.ts.
 *
 * Idioma actual = `?lang=en|es|ja` (QA; no se guarda) > el elegido y guardado (`langKey()`) >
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
/** Clave de guardado por defecto (juego normal). */
export const DEFAULT_LANG_KEY = 'adrian_adventure_lang';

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
let storageKey = DEFAULT_LANG_KEY;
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
    const v = kv()?.getItem(storageKey) ?? null;
    return isLang(v) ? v : null;
  } catch { return null; }
}

export function installDicts(d: Partial<Record<Lang, Dict>>): void { dicts = d; }

/** Clave de guardado del idioma en uso. */
export function langKey(): string { return storageKey; }

/** Almacén, clave de guardado, idiomas del navegador y `?lang=` (null = ninguno). Olvida el idioma calculado. */
export function configureI18n(o: { store?: KVLike | null; storageKey?: string; nav?: () => readonly string[]; query?: string | null }): void {
  if ('store' in o) store = o.store;
  if (o.storageKey) storageKey = o.storageKey;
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
  try { kv()?.setItem(storageKey, next); } catch { /* sin almacén: solo en memoria */ }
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

export function t(key: string, params?: Params): string {
  const l = getLang();
  const s = dicts[l]?.[key] ?? dicts.en?.[key] ?? key;
  // F8.2: las mayúsculas acentuadas se conservan (antes se quitaban); las dibuja PressStart2P-caps (i18n/index.ts)
  return format(s, params);
}

/** Texto en un idioma concreto (la pantalla de elegir idioma pinta cada opción en el suyo). */
export function tIn(l: Lang, key: string, params?: Params): string {
  return format(dicts[l]?.[key] ?? dicts.en?.[key] ?? key, params);
}
