import { voicePath } from '@/config/voice.config';
import { getLang, onLangChange, type Lang } from '@/i18n/core';

/**
 * F11: voces de la aventura en es/ja. Los mp3 van en `assets/audio/voice/<lang>/<clave>.mp3` con la MISMA clave que el
 * inglés, y `src/config/voice-lang/<lang>.json` (lo escribe scripts/voices/eleven-tts-lang.mjs) dice qué claves tienen
 * voz en ese idioma. El motor sigue pidiendo la voz con el texto inglés; aquí solo se decide qué fichero suena: el del
 * idioma activo si existe y, si no (frase aún sin generar), el inglés. En código común: sirve para los dos builds.
 *
 * La lista de un idioma se baja con `import()` solo cuando ese idioma está activo (en `en` no se baja nada).
 */

declare const __BUILD_HASH__: string;
const v = typeof __BUILD_HASH__ !== 'undefined' ? `?v=${__BUILD_HASH__}` : '';

type VoiceLang = Exclude<Lang, 'en'>;
const LOADERS: Record<VoiceLang, () => Promise<{ default: string[] }>> = {
  es: () => import('@/config/voice-lang/es.json'),
  ja: () => import('@/config/voice-lang/ja.json'),
};

const lists: Partial<Record<VoiceLang, ReadonlySet<string>>> = {};
const pending: Partial<Record<VoiceLang, Promise<void>>> = {};
/** F11-menores: idiomas cuya lista no se pudo bajar: se deja de esperar y suena el inglés. */
const listFailed = new Set<VoiceLang>();

function ensure(lang: Lang): Promise<void> {
  if (lang === 'en' || lists[lang]) return Promise.resolve();
  return (pending[lang] ??= LOADERS[lang]()
    .then((m) => { lists[lang] = new Set(m.default); listFailed.delete(lang); })
    .catch((err) => {
      console.warn('[Voice] lista de voces no cargada', lang, err);
      delete pending[lang];
      listFailed.add(lang); // F11-menores: sin lista, inglés directo (no esperar 1,5 s en cada frase)
    }));
}

let installed = false;
/** Baja la lista del idioma activo y la de cada idioma nuevo que se elija. Idempotente. */
export function installVoiceLang(): Promise<void> {
  if (!installed) {
    installed = true;
    onLangChange((l) => { void ensure(l); });
  }
  return ensure(getLang());
}

/** F11-menores: clips del idioma que no cargaron (404, red): la siguiente vez ya van en inglés. */
const failed = new Set<string>();
export function markVoiceFailed(cacheKey: string): void { failed.add(cacheKey); }

/** ¿Falta aún la lista de voces del idioma activo? (en inglés nunca falta) */
export function voiceListPending(lang: Lang = getLang()): boolean {
  return lang !== 'en' && !lists[lang] && !listFailed.has(lang);
}

/**
 * Espera a la lista del idioma activo con tope (`maxMs`, 1,5 s): así la primera frase no suena en inglés solo porque la
 * lista no había llegado. Si no llega a tiempo, resuelve igualmente y se usa el inglés.
 */
export function waitVoiceList(maxMs = 1500, lang: Lang = getLang()): Promise<void> {
  if (!voiceListPending(lang)) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const t = setTimeout(resolve, maxMs);
    void ensure(lang).then(() => { clearTimeout(t); resolve(); });
  });
}

/** El clip inglés de `key` (respaldo cuando falla el del idioma). */
export function englishAsset(key: string): { cacheKey: string; url: string } {
  return { cacheKey: key, url: voicePath(key) };
}

/** Clave de caché y URL del clip de `key` en el idioma activo (inglés si ese idioma aún no tiene esa frase). */
export function voiceAsset(key: string, lang: Lang = getLang()): { cacheKey: string; url: string } {
  if (lang !== 'en' && lists[lang]?.has(key) && !failed.has(`voice-${lang}:${key}`)) {
    return { cacheKey: `voice-${lang}:${key}`, url: `assets/audio/voice/${lang}/${key}.mp3${v}` };
  }
  return { cacheKey: key, url: voicePath(key) };
}

/** QA: cuántas frases tienen voz en cada idioma (0 si la lista aún no se ha bajado). */
export function voiceLangCount(lang: VoiceLang): number {
  return lists[lang]?.size ?? 0;
}
