/**
 * F10.2: arranque de los idiomas en el juego normal (src/main.ts lo importa con `import()` solo si hay `?lang=es|ja`,
 * así sin `?lang` no se baja nada nuevo). Fija el idioma de la URL, carga la fuente japonesa si toca y instala el
 * traductor de la aventura antes de crear el juego (como mucho ~3 s cada cosa: si tarda, el juego arranca igual y el
 * texto cambia en cuanto llega el catálogo). Las voces siguen en inglés: solo cambia el texto pintado.
 */
import { configureI18n, type Lang } from './core';
import { ensureLangFont } from './font';
import { installAdventureLocalize } from './adventure';

export async function startLang(lang: Lang): Promise<void> {
  configureI18n({ query: lang });
  await Promise.race([ensureLangFont(lang), new Promise((r) => setTimeout(r, 3000))]);
  await installAdventureLocalize();
}
