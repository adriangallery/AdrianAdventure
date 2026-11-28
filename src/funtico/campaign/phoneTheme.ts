/**
 * F3.2c (plan FUNTICO_ADVENTURE): el desbloqueo de 5 estrellas «DEX PHONE THEME» pinta el móvil de Dex (el diario,
 * `src/ui/JournalPanel.ts`, un panel HTML) con los colores de la interfaz funtico (`src/funtico/ui.ts`: amarillo,
 * verde, lilas sobre #06060c) en lugar de los lilas de siempre.
 *
 * Sin tocar código compartido: una hoja de estilo propia con `html.funtico-phone-theme #journal-…`, que gana por
 * especificidad a la del diario (`#journal-…`). Sin la clase en <html> no aplica nada (juego normal y jugadores sin el
 * desbloqueo: el móvil de siempre). Lógica pura con el documento inyectado (tests/funtico-phone-theme.test.mjs).
 */

export const PHONE_THEME_CLASS = 'funtico-phone-theme';
const STYLE_ID = 'funtico-phone-theme-style';

/** Colores del tema (los de `C` en src/funtico/ui.ts; copiados aquí para que el módulo no importe Phaser). */
export const PHONE_THEME = {
  bg: '#06060c',
  panel: '#12111f',
  panel2: '#1c1a30',
  border: '#f8e848', // amarillo: la carcasa
  accent: '#58e078', // verde: título, pestaña elegida, tics
  text: '#e8e4f8',
  dim: '#b8a8f0',
  line: '#4a4280',
} as const;

const T = PHONE_THEME;
const P = `html.${PHONE_THEME_CLASS}`;

export const PHONE_THEME_CSS = `
${P} #journal-phone{background:${T.bg};border-color:${T.border};border-radius:4px;color:${T.text};box-shadow:0 0 0 3px ${T.bg},0 0 0 5px ${T.line},0 10px 40px rgba(0,0,0,.6)}
${P} #journal-phone .jr-head{border-bottom:2px solid ${T.line};background:${T.panel}}
${P} #journal-phone .jr-title{color:${T.accent}}
${P} #journal-phone .jr-sub{color:${T.dim}}
${P} #journal-close{border-color:${T.border};color:${T.border};border-radius:0}
${P} #journal-phone .jr-tab{background:${T.panel};border-color:${T.line};color:${T.dim};border-radius:0}
${P} #journal-phone .jr-tab[aria-selected=true]{color:${T.bg};background:${T.accent};border-color:${T.accent}}
${P} #journal-phone .jr-new{background:${T.border}}
${P} #journal-phone .jr-goal{border-bottom-color:${T.panel2}}
${P} #journal-phone .jr-box{border-color:${T.line};border-radius:0}
${P} #journal-phone .jr-goal.done .jr-box{background:${T.accent};border-color:${T.accent}}
${P} #journal-phone .jr-note{background:${T.panel};border-color:${T.line};border-radius:0}
${P} #journal-call{background:${T.border};color:${T.bg};border-radius:0}
`;

/** Lo mínimo del DOM que hace falta (inyectable en Node). */
export interface ThemeDoc {
  documentElement: { classList: { add(c: string): void; remove(c: string): void } };
  getElementById(id: string): unknown;
  createElement(tag: 'style'): { id: string; textContent: string | null };
  head: { appendChild(el: unknown): unknown };
}

/** Enciende (o apaga) el tema del móvil. Devuelve si quedó activo. */
export function applyPhoneTheme(doc: ThemeDoc, on: boolean): boolean {
  if (!on) {
    doc.documentElement.classList.remove(PHONE_THEME_CLASS);
    return false;
  }
  if (!doc.getElementById(STYLE_ID)) {
    const st = doc.createElement('style');
    st.id = STYLE_ID;
    st.textContent = PHONE_THEME_CSS;
    doc.head.appendChild(st);
  }
  doc.documentElement.classList.add(PHONE_THEME_CLASS);
  return true;
}
