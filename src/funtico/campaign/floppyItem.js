/* global URLSearchParams */
// F12.8: lo que comparten el puente y la Campaign sobre los disquetes de la mochila. En .js (como rules.js) para que
// tsc, vite y los tests de Node lo importen igual. Tipos en floppyItem.d.ts; reglas en floppies.ts.

/** Clave del ítem en el portal de Funtico (`GameItemId`). La misma que en la ficha. */
export const FLOPPY_GAME_ITEM_ID = 'lab_floppy';

/** Solo pruebas en simulado: cuántos disquetes finge la mochila, o que falle / no conteste. null = no se pide. */
export function qaFloppies(search) {
  const p = new URLSearchParams(search);
  if (p.get('mock') !== '1' || p.get('qa') !== '1') return null;
  const v = p.get('floppies');
  if (v === 'fail' || v === 'slow') return v;
  return v !== null && /^\d{1,6}$/.test(v) ? Number(v) : null;
}
