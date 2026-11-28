/**
 * F5.1b: traductor de la AVENTURA (escenas, diálogos, diario…) para el build Funtico. Instala `setLocalize()` (gancho
 * neutro de `src/platform/Localize.ts`) con una búsqueda por la clave del texto inglés (`adventureKey`) en el catálogo
 * del idioma activo; si falta, el inglés. Las voces no cambian: el motor pide la voz con el texto original y solo lo
 * pintado pasa por aquí.
 *
 * Los catálogos `es`/`ja` se cargan con `import()` SOLO si ese idioma está activo (en `en` no se baja nada).
 * `?i18n_pseudo=1` (QA) marca entre `[~ ~]` lo que pasa por el gancho sin traducción.
 */
import { setLocalize } from '@/platform/Localize';
import { getLang, onLangChange, type Lang } from './core';
import { makeAdventureLocalizer, type AdventureTable } from './adventureCore';

const LOADERS: Partial<Record<Lang, () => Promise<{ default: { strings?: AdventureTable } }>>> = {
  es: () => import('./adventure/es.json'),
  ja: () => import('./adventure/ja.json'),
};

function pseudoFromQuery(): boolean {
  try { return new URLSearchParams(window.location.search).get('i18n_pseudo') === '1'; } catch { return false; }
}

let loadSeq = 0;

async function apply(lang: Lang, pseudoMode: boolean): Promise<void> {
  const seq = ++loadSeq;
  const loader = LOADERS[lang];
  let table: AdventureTable | null = null;
  if (loader) {
    try { table = (await loader()).default.strings ?? null; } catch (err) { console.warn('[i18n] catálogo de la aventura no cargado', lang, err); }
  }
  if (seq !== loadSeq) return; // otro cambio de idioma llegó antes
  if (!table && !pseudoMode) { setLocalize(null); return; }
  const fn = makeAdventureLocalizer(table, { pseudoMode });
  setLocalize((text) => fn(text));
}

/** Instala el traductor del idioma activo y lo sigue en caliente. Espera a la carga como mucho `timeoutMs`. */
export function installAdventureLocalize(timeoutMs = 3000): Promise<void> {
  const pseudoMode = pseudoFromQuery();
  onLangChange((l) => { void apply(l, pseudoMode); });
  return Promise.race([apply(getLang(), pseudoMode), new Promise<void>((r) => setTimeout(r, timeoutMs))]);
}
