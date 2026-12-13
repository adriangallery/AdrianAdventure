/**
 * F10.3 (plan FUNTICO_ADVENTURE): pregunta de idioma al empezar en el juego normal. Sale sobre la portada
 * (`MenuScene`) en el primer arranque sin idioma elegido (`langChosen()`): EN / ES / 日本語, cada uno escrito en su
 * lengua y con English preseleccionado (13-dic: por defecto inglés) (resaltado y con el foco: Intro lo elige). Al tocar uno se guarda
 * (`setLang`) y no vuelve a salir. Con `?lang=` en la URL no se pregunta (cuenta como elegido).
 *
 * Es DOM, como el aviso de sonido de la portada: botones de 44 px o más, paleta del juego (#06060c, amarillo, lilas)
 * y fuente del juego con DotGothic16 detrás para «日本語». El aviso de sonido («Enable Sound», A4.9) no cambia: sale
 * después, al tocar New Game o Continue.
 *
 * Con un navegador automatizado (`navigator.webdriver`: smoke, demos, walkthrough) no sale salvo con `?langprompt=1`,
 * para no meter un paso nuevo en todos los e2e que ya abren la portada. Funtico tiene la suya (`LanguageScene`).
 */
import { LANGS, detectedLang, langChosen, type Lang } from '@/i18n/core';
import { ensureLangFont } from '@/i18n/font';
import { LANG_NAME, LANG_PICKER_FONT, LANG_PROMPT_TITLE } from '@/i18n/names';
import { IS_FUNTICO } from '@/config/platform';

export const LANG_PROMPT_ID = 'lang-prompt-overlay';

/** ¿Hay que preguntar el idioma? (lógica pura: la prueban los e2e con `?langprompt=1`). */
export function shouldAskLang(opts: { chosen: boolean; platformPrompt: boolean; automated: boolean; force: boolean }): boolean {
  if (opts.chosen || opts.platformPrompt) return false;
  return !opts.automated || opts.force;
}

export function needsLanguagePrompt(): boolean {
  let force = false;
  try { force = new URLSearchParams(window.location.search).get('langprompt') === '1'; } catch { /* sin URL */ }
  const automated = typeof navigator !== 'undefined' && navigator.webdriver === true;
  return shouldAskLang({ chosen: langChosen(), platformPrompt: IS_FUNTICO, automated, force });
}

/** Pinta la pregunta; `onPick` recibe el idioma elegido (una vez) después de quitar el aviso. */
export function showLanguagePrompt(onPick: (l: Lang) => void): void {
  if (document.getElementById(LANG_PROMPT_ID)) return;
  void ensureLangFont('ja'); // «日本語» y «言語»
  const pre = detectedLang();

  const overlay = document.createElement('div');
  overlay.id = LANG_PROMPT_ID;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', LANG_PROMPT_TITLE);
  overlay.style.cssText = `
    position: fixed; inset: 0; z-index: 10001;
    background: rgba(6,6,12,0.82);
    display: flex; align-items: center; justify-content: center;
    font-family: ${LANG_PICKER_FONT};
    -webkit-tap-highlight-color: transparent;
  `;

  const modal = document.createElement('div');
  modal.style.cssText = `
    background: #06060c; border: 2px solid #f8e848; box-sizing: border-box;
    border-radius: 8px; padding: 18px 16px 10px; text-align: center;
    width: min(90vw, 340px); max-height: 94vh; overflow-y: auto;
    box-shadow: 0 0 0 4px #5b3a8c;
  `;

  const title = document.createElement('div');
  title.textContent = LANG_PROMPT_TITLE;
  title.style.cssText = 'color: #f8e848; font-size: 11px; line-height: 1.8; margin-bottom: 14px;';
  modal.appendChild(title);

  let done = false;
  const pick = (l: Lang) => {
    if (done) return;
    done = true;
    // Mismo truco que el aviso de sonido (A1.13): invisible al instante, fuera tras el clic emulado del toque
    overlay.style.opacity = '0';
    overlay.style.background = 'transparent';
    window.setTimeout(() => overlay.remove(), 450);
    onPick(l);
  };

  let preBtn: HTMLButtonElement | null = null;
  for (const l of LANGS) {
    const selected = l === pre;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = LANG_NAME[l];
    btn.lang = l;
    btn.dataset.lang = l;
    btn.setAttribute('aria-pressed', String(selected));
    btn.style.cssText = `
      display: block; width: 100%; min-height: 48px; padding: 12px 16px; margin-bottom: 10px; box-sizing: border-box;
      font-family: ${LANG_PICKER_FONT}; font-size: ${l === 'ja' ? 16 : 12}px; line-height: 1.4;
      border-radius: 6px; cursor: pointer;
      background: ${selected ? '#5b3a8c' : 'transparent'}; color: ${selected ? '#f8e848' : '#e8d5f5'};
      border: 2px solid ${selected ? '#f8e848' : '#5b3a8c'};
      -webkit-tap-highlight-color: transparent;
    `;
    // Como «Enable Sound»: touchend sin preventDefault + click, con guarda contra el doble disparo
    btn.addEventListener('touchend', () => pick(l));
    btn.addEventListener('click', () => pick(l));
    if (selected) preBtn = btn;
    modal.appendChild(btn);
  }

  overlay.appendChild(modal);
  document.body.appendChild(overlay);
  preBtn?.focus({ preventScroll: true });
}
