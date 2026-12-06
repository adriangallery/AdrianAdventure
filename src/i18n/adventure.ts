/**
 * F5.1b: traductor de la AVENTURA (escenas, diálogos, diario…); F10.2: común a los dos builds. Instala `setLocalize()` (gancho
 * neutro de `src/platform/Localize.ts`) con una búsqueda por la clave del texto inglés (`adventureKey`) en el catálogo
 * del idioma activo; si falta, el inglés. Las voces no cambian: el motor pide la voz con el texto original y solo lo
 * pintado pasa por aquí.
 *
 * Los catálogos `es`/`ja` se cargan con `import()` SOLO si ese idioma está activo (en `en` no se baja nada).
 * `?i18n_pseudo=1` (QA) marca entre `[~ ~]` lo que pasa por el gancho sin traducción.
 *
 * F5.1d: además, en `ja` instala la plantilla de la frase (objeto + partícula + verbo), la fuente japonesa en los textos de Phaser
 * (`phaserText.ts`) y en el diario (DOM).
 */
import { setLocalize, setSentenceFormat } from '@/platform/Localize';
import { getLang, onLangChange, type Lang } from './core';
import { makeAdventureLocalizer, type AdventureTable } from './adventureCore';
import { sentenceFormatFor } from './sentence';
import { installJaTextStyle } from './phaserText';
import { fontStack } from './font';
import { LANG_PICKER_FONT } from './names';

const LOADERS: Partial<Record<Lang, () => Promise<{ default: { strings?: AdventureTable } }>>> = {
  es: () => import('./adventure/es.json'),
  ja: () => import('./adventure/ja.json'),
};

function pseudoFromQuery(): boolean {
  try { return new URLSearchParams(window.location.search).get('i18n_pseudo') === '1'; } catch { return false; }
}

let loadSeq = 0;
let lastApply: Promise<void> = Promise.resolve();

/** F10.3: termina cuando el último cambio de idioma ya instaló su catálogo (la portada se repinta después). */
export function adventureReady(): Promise<void> { return lastApply; }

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
  setLocalize(fn);
}

const DOM_STYLE_ID = 'adventure-ja-font';
/** Diario (móvil de Dex) y aviso de sonido: son DOM, con la familia del juego en su CSS. En ja, la japonesa. */
function applyDomFont(lang: Lang): void {
  if (typeof document === 'undefined') return;
  const prev = document.getElementById(DOM_STYLE_ID);
  if (lang !== 'ja') { prev?.remove(); return; }
  if (prev) return;
  const st = document.createElement('style');
  st.id = DOM_STYLE_ID;
  // F10.3: paneles DOM de la portada, el disquete y la cartera: la fuente del juego primero (lo que siga en inglés, como
  // nombres de escena o de cartera, no cambia de letra) y DotGothic16 para kana y kanji.
  const mixed = ['#save-load-overlay', '#leaderboard-overlay', '#audio-prompt-overlay', '#wallet-save-prompt', '#wallet-picker-overlay', '#wc-qr-modal']
    .map((id) => `${id}, ${id} *`).join(', ');
  st.textContent = `#journal-overlay, #journal-overlay *, #journal-phone, #journal-phone * { font-family: ${fontStack('ja')} !important; }\n`
    + `${mixed} { font-family: ${LANG_PICKER_FONT} !important; }`;
  document.head.appendChild(st);
}

/** Instala el traductor del idioma activo y lo sigue en caliente. Espera a la carga como mucho `timeoutMs`. */
export function installAdventureLocalize(timeoutMs = 3000): Promise<void> {
  const pseudoMode = pseudoFromQuery();
  installJaTextStyle(() => getLang() === 'ja', fontStack('ja'));
  onLangChange((l) => { lastApply = apply(l, pseudoMode); });
  lastApply = apply(getLang(), pseudoMode);
  return Promise.race([lastApply, new Promise<void>((r) => setTimeout(r, timeoutMs))]);
}
