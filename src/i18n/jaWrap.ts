/**
 * F5.1d: ajuste de línea para japonés. Phaser parte por espacios y el japonés no los usa: aquí se parte por caracteres
 * (prefiriendo un espacio si lo hay en la línea), con kinsoku sencillo: ninguna línea empieza por 。、」』）！？ー… ni
 * acaba en 「『（. Lógica pura: `measure` da el ancho en px de un trozo.
 */
const NO_START = new Set([...'。、，．・：；？！」』）］｝〉》】ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ…‥,.!?:;)]}'] );
const NO_END = new Set([...'「『（［｛〈《【([{']);

export function wrapJa(text: string, width: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const chars = [...para];
    if (!chars.length || !(width > 0)) { out.push(para); continue; }
    let start = 0;
    while (start < chars.length) {
      let end = start + 1;
      // el trozo más largo que cabe (al menos un carácter)
      while (end < chars.length && measure(chars.slice(start, end + 1).join('')) <= width) end++;
      if (end < chars.length) {
        // texto latino dentro de la línea: cortar en el último espacio si lo hay
        const sp = chars.lastIndexOf(' ', end - 1);
        if (sp > start) end = sp + 1;
        else {
          // kinsoku: no empezar la línea siguiente con puntuación de cierre ni acabar esta con una de apertura
          while (end - start > 1 && NO_START.has(chars[end])) end--;
          while (end - start > 1 && NO_END.has(chars[end - 1])) end--;
        }
      }
      out.push(chars.slice(start, end).join('').replace(/ +$/, ''));
      start = end;
      while (start < chars.length && chars[start] === ' ') start++;
    }
  }
  return out;
}
