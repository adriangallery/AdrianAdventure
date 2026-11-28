/**
 * F5.1b: traductor de la AVENTURA (escenas, diálogos, diario…) para el build Funtico. Instala `setLocalize()` (gancho
 * neutro de `src/platform/Localize.ts`) con una búsqueda por la clave del texto inglés (`adventureKey`) en el catálogo
 * del idioma activo; si falta, el inglés. Las voces no cambian: el motor pide la voz con el texto original y solo lo
 * pintado pasa por aquí.
 *
 * Los catálogos `es`/`ja` se cargan con `import()` SOLO si ese idioma está activo (en `en` no se baja nada).
 * `?i18n_pseudo=1` (QA) marca entre `[~ ~]` lo que pasa por el gancho sin traducción.
 *
 * F5.1d: además, en `es` quita la tilde de las mayúsculas (`pixelCaps`: Press Start 2P las pinta como minúsculas), en
 * `ja` instala la plantilla de la frase (objeto + partícula + verbo), la fuente japonesa en los textos de Phaser
 * (`phaserText.ts`) y en el diario (DOM).
 */
import { setLocalize, setSentenceFormat } from '@/platform/Localize';
import { getLang, onLangChange, pixelCaps, type Lang } from './core';
import { makeAdventureLocalizer, type AdventureTable } from './adventureCore';
import { sentenceFormatFor } from './sentence';
import { installJaTextStyle } from './phaserText';
import { fontStack } from './index';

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
  applyDomFont(lang);
  const hasTable = !!table && Object.keys(table).length > 0;
  // ja sin traducir (catálogo vacío): la frase sigue en inglés y en orden inglés
  setSentenceFormat(hasTable ? sentenceFormatFor(lang) : null);
  if (!table && !pseudoMode) { setLocalize(null); return; }
  const fn = makeAdventureLocalizer(table, { pseudoMode });
  setLocalize((text) => pixelCaps(lang, fn(text)));
}

const DOM_STYLE_ID = 'funtico-ja-font';
/** Diario (móvil de Dex) y aviso de sonido: son DOM, con la familia del juego en su CSS. En ja, la japonesa. */
function applyDomFont(lang: Lang): void {
  if (typeof document === 'undefined') return;
  const prev = document.getElementById(DOM_STYLE_ID);
  if (lang !== 'ja') { prev?.remove(); return; }
  if (prev) return;
  const st = document.createElement('style');
  st.id = DOM_STYLE_ID;
  st.textContent = `#journal-overlay, #journal-overlay *, #journal-phone, #journal-phone * { font-family: ${fontStack('ja')} !important; }`;
  document.head.appendChild(st);
}

/** Instala el traductor del idioma activo y lo sigue en caliente. Espera a la carga como mucho `timeoutMs`. */
export function installAdventureLocalize(timeoutMs = 3000): Promise<void> {
  const pseudoMode = pseudoFromQuery();
  installJaTextStyle(() => getLang() === 'ja', fontStack('ja'));
  onLangChange((l) => { void apply(l, pseudoMode); });
  return Promise.race([apply(getLang(), pseudoMode), new Promise<void>((r) => setTimeout(r, timeoutMs))]);
}
