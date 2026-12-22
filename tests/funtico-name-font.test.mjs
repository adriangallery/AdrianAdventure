// F12.6b: nombres de jugador que la fuente del juego no cubre (japonés, kanji) y corte sin partir caracteres.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameFontCovers, nameFontStack } from '../src/i18n/nameFont.ts';
import { firstChar, fitName } from '../src/funtico/fitName.ts';

const BASE = '"Press Start 2P", monospace';
const WIDE = '"DotGothic16", "Press Start 2P", sans-serif';

test('latino: se queda con la fuente del idioma', () => {
  for (const n of ['Room Pilot A', 'Test Pilot #9950', 'José Muñoz', 'ÁNGELA', 'Zoë_99', 'Ωmega', 'Юрий', '']) {
    assert.equal(gameFontCovers(n), true, n);
    assert.equal(nameFontStack(n, BASE), BASE, n);
  }
});

test('japonés, mezcla y kanji fuera del subconjunto: DotGothic16 con sans-serif detrás', () => {
  // 鸞 y 𠮷 no están en DotGothic16-subset.chars.txt
  for (const n of ['レオ', 'たろう', 'Leo レオ', 'x山', '鸞', '𠮷野', 'Ａｎａ']) {
    assert.equal(gameFontCovers(n), false, n);
    assert.equal(nameFontStack(n, BASE), WIDE, n);
  }
});

test('el corte y la inicial no parten un carácter', () => {
  assert.equal(fitName('𠮷𠮷𠮷𠮷𠮷𠮷', 5), '𠮷𠮷𠮷..');
  assert.equal(fitName('𠮷𠮷𠮷', 3), '𠮷𠮷𠮷'); // 3 caracteres (6 unidades UTF-16): cabe entero
  assert.equal(fitName('か\u3099か\u3099か\u3099か\u3099', 3), 'か\u3099..'); // dakuten suelto
  assert.equal(firstChar('  𠮷野'), '𠮷');
  assert.equal(firstChar('か\u3099き'), 'か\u3099');
  assert.equal(firstChar('   '), '');
});
