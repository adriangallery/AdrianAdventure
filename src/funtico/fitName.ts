// F1.2 (plan FUNTICO_ADVENTURE): corte del nombre del jugador en las listas (Hall of Fame). Puro (tests de Node).
// F12.6b: un «carácter» es el punto de código con sus marcas (dakuten) y uniones de emoji; `slice` los partía.
const CHAR = /\P{M}\p{M}*(?:\p{Join_Control}\P{M}\p{M}*)*|\p{M}+/gu;
const chop = (s: string): string[] => s.match(CHAR) ?? [];

/** Inicial del nombre (para el avatar); vacía si no hay nombre. */
export function firstChar(name: string): string {
  return chop(name.trim())[0] ?? '';
}

/** Baja la fuente de un texto de Phaser (hasta 10 px) hasta que quepa en `w`. */
export function fitLine(o: { width: number; setFontSize(px: number): unknown }, w: number, px = 14): void {
  for (let p = px; p >= 10; p--) { o.setFontSize(p); if (o.width <= w) return; }
}

/** Nombre en `chars` caracteres como mucho: si no cabe, se corta (sin espacios ni puntuación colgando) y lleva «..». */
export function fitName(name: string, chars: number): string {
  const all = chop(name);
  if (all.length <= chars) return name;
  let cut = all.slice(0, Math.max(1, chars - 2)).join('');
  const sp = cut.lastIndexOf(' ');
  if (sp >= chars / 2) cut = cut.slice(0, sp); // «Test Pilot #9950» → «Test Pilot..», no «Test Pilot #9..»
  return cut.replace(/[\s#.,:;_-]+$/, '') + '..';
}
