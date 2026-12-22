/**
 * F12.6b (plan FUNTICO_ADVENTURE): fuente de un NOMBRE de jugador. El nombre no es del idioma de la interfaz: un japonés
 * sale en la tabla de quien juega en inglés, y Press Start 2P no tiene kana ni kanji. Puro (tests de Node).
 */

/** Puntos de código de assets/fonts/PressStart2P-Regular.ttf (su cmap), en rangos. */
const GAME_FONT = '20-7f a0-148 14a-161 164-17f 192 21a-21b 2bc 2c6-2c7 2c9-2cb 2d7-2dd 300-301 326 335 37a 37e 384-38a 38c 38e-3a1 3a3-3ce 400-45f 462-463 46a-46b 472-475 490-49d 4a0-4a5 4aa-4b1 4b6-4bb 4c0-4c2 4cb-4cc 4cf-4d9 4dc-4df 4e2-4e9 4ee-4f9 51a-51d 524-525 2013-2015 2018-201a 201c-201e 2020-2022 2026 2030 2039-203a 2044 2074 20ac 20ae-20af 20b4 20b8 20bd 2116 2122 2190-2193 2202 2206 220f 2211 2215 221a 221e 222b 2248 2260 2264-2265 25b2 25b6 25bc 25c0 25ca 2605-2606 2660 2663 2665-2666 266a f100-f101 f8ff fb01-fb02'
  .split(' ').map((r) => { const [a, b] = r.split('-'); return [parseInt(a, 16), parseInt(b ?? a, 16)]; });

/** ¿Press Start 2P tiene todos los caracteres de `s`? */
export function gameFontCovers(s: string): boolean {
  return Array.from(s).every((ch) => { const c = ch.codePointAt(0) as number; return GAME_FONT.some(([a, b]) => c >= a && c <= b); });
}

/**
 * Pila de fuentes para pintar `name`: la del idioma (`base`) si la del juego lo cubre; si no, DotGothic16 (subconjunto:
 * no tiene todos los kanji) y detrás la del sistema, para que nunca salga un cuadro.
 */
export function nameFontStack(name: string, base: string): string {
  return gameFontCovers(name) ? base : '"DotGothic16", "Press Start 2P", sans-serif';
}
