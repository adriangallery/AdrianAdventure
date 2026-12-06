/**
 * F10.2: arranque de los idiomas en el juego normal (src/main.ts lo importa con `import()` solo si el idioma no es el
 * inglés, así en inglés no se baja nada nuevo). Carga la fuente japonesa si toca y instala el
 * traductor de la aventura antes de crear el juego (como mucho ~3 s cada cosa: si tarda, el juego arranca igual y el
 * texto cambia en cuanto llega el catálogo). Las voces siguen en inglés: solo cambia el texto pintado.
 */
import { getLang } from './core';
import { ensureLangFont } from './font';
import { installAdventureLocalize } from './adventure';

export async function startLang(): Promise<void> {
  await Promise.race([ensureLangFont(getLang()), new Promise((r) => setTimeout(r, 3000))]);
  await installAdventureLocalize();
}
