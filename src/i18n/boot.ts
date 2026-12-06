/**
 * F10.2: arranque de los idiomas en el juego normal (src/main.ts lo importa con `import()` solo si el idioma no es el
 * inglés, así en inglés no se baja nada nuevo). Carga la fuente japonesa si toca y instala el
 * traductor de la aventura antes de crear el juego (como mucho ~3 s cada cosa: si tarda, el juego arranca igual y el
 * texto cambia en cuanto llega el catálogo). Las voces siguen en inglés: solo cambia el texto pintado.
 */
import { getLang, setLang, type Lang } from './core';
import { ensureLangFont } from './font';
import { installAdventureLocalize, adventureReady } from './adventure';

let started: Promise<void> | null = null;

/** Una vez por carga (F10.3: también la llama la pregunta de idioma de la portada si el arranque fue en inglés). */
export function startLang(): Promise<void> {
  if (!started) {
    started = (async () => {
      await Promise.race([ensureLangFont(getLang()), new Promise((r) => setTimeout(r, 3000))]);
      await installAdventureLocalize();
    })();
  }
  return started;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * F10.3: cambio de idioma sin recargar (pregunta de la portada): guarda el idioma, instala el traductor si el arranque
 * fue en inglés, y espera (como mucho ~3 s) al catálogo y a la fuente japonesa antes de que la portada se repinte.
 */
export async function switchLang(l: Lang): Promise<void> {
  setLang(l);
  if (!started && l === 'en') return; // arranque en inglés y sigue en inglés: no hace falta nada
  await startLang();
  await Promise.race([Promise.all([adventureReady(), ensureLangFont(l)]), wait(3000)]);
}
