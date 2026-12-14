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

function ensure(lang: Lang): Promise<void> {
  if (lang === 'en' || lists[lang]) return Promise.resolve();
  return (pending[lang] ??= LOADERS[lang]()
    .then((m) => { lists[lang] = new Set(m.default); })
    .catch((err) => { console.warn('[Voice] lista de voces no cargada', lang, err); delete pending[lang]; }));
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

/** Clave de caché y URL del clip de `key` en el idioma activo (inglés si ese idioma aún no tiene esa frase). */
export function voiceAsset(key: string, lang: Lang = getLang()): { cacheKey: string; url: string } {
  if (lang !== 'en' && lists[lang]?.has(key)) {
    return { cacheKey: `voice-${lang}:${key}`, url: `assets/audio/voice/${lang}/${key}.mp3${v}` };
  }
  return { cacheKey: key, url: voicePath(key) };
}

/** QA: cuántas frases tienen voz en cada idioma (0 si la lista aún no se ha bajado). */
export function voiceLangCount(lang: VoiceLang): number {
  return lists[lang]?.size ?? 0;
}
