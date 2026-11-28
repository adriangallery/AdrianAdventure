// F3.2c: el tema del móvil de Dex (desbloqueo de 5 estrellas) se aplica con una clase en <html> y una hoja propia que
// gana por especificidad a la del diario; sin activar no toca nada.
// node --experimental-strip-types --test tests/funtico-phone-theme.test.mjs (va en `npm run test:funtico`)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PHONE_THEME, PHONE_THEME_CLASS, PHONE_THEME_CSS, applyPhoneTheme } from '../src/funtico/campaign/phoneTheme.ts';
import { UNLOCKS, emptyProgress, isActive } from '../src/funtico/campaign/progress.ts';

function fakeDoc() {
  const classes = new Set();
  const byId = new Map();
  const sheets = [];
  return {
    classes, sheets,
    documentElement: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) } },
    getElementById: (id) => byId.get(id) ?? null,
    createElement: () => ({ id: '', textContent: null }),
    head: { appendChild: (el) => { sheets.push(el); byId.set(el.id, el); return el; } },
  };
}

test('sin el desbloqueo activo no se aplica nada', () => {
  const d = fakeDoc();
  assert.equal(applyPhoneTheme(d, false), false);
  assert.equal(d.classes.size, 0);
  assert.equal(d.sheets.length, 0);
});

test('activo: clase en <html> y una sola hoja de estilo aunque se llame dos veces', () => {
  const d = fakeDoc();
  assert.equal(applyPhoneTheme(d, true), true);
  applyPhoneTheme(d, true);
  assert.ok(d.classes.has(PHONE_THEME_CLASS));
  assert.equal(d.sheets.length, 1);
  assert.equal(d.sheets[0].textContent, PHONE_THEME_CSS);
  applyPhoneTheme(d, false);
  assert.ok(!d.classes.has(PHONE_THEME_CLASS));
});

test('la hoja solo cuenta con la clase y cambia la carcasa del móvil del diario', () => {
  const rules = PHONE_THEME_CSS.trim().split('\n');
  assert.ok(rules.length > 5);
  for (const r of rules) assert.ok(r.startsWith(`html.${PHONE_THEME_CLASS} #journal-`), r);
  // Los selectores existen en el diario (si cambian allí, el tema dejaría de pintar)
  const journal = readFileSync(new URL('../src/ui/JournalPanel.ts', import.meta.url), 'utf-8');
  for (const sel of ['#journal-phone{', '#journal-phone .jr-tab[aria-selected=true]{', '#journal-call{', '#journal-close{']) assert.ok(journal.includes(sel), sel);
  assert.match(PHONE_THEME_CSS, new RegExp(`#journal-phone\\{[^}]*border-color:${PHONE_THEME.border}`));
  assert.ok(!journal.includes(PHONE_THEME.border.toLowerCase() + ';border-radius:22px'), 'el diario sigue con su carcasa de siempre');
});

test('el desbloqueo es el de 5 estrellas y solo vale activado', () => {
  assert.equal(UNLOCKS.find((u) => u.id === 'phone_theme')?.stars, 5);
  const p = emptyProgress();
  p.cases['1'] = { stars: 3, bestTimeS: 100, completions: 1 };
  p.cases['2'] = { stars: 2, bestTimeS: 300, completions: 1 };
  assert.equal(isActive(p, 'phone_theme'), false);
  p.active.phone_theme = true;
  assert.equal(isActive(p, 'phone_theme'), true);
});
