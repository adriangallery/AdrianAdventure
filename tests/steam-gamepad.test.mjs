// S9 (Steam): lógica pura del mando (src/steam/gamepadCore.ts): zona muerta, aceleración, flancos y mapa de botones.
// CI (Node 22): node --experimental-strip-types --test tests/steam-gamepad.test.mjs (va en `npm run test:engine`)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VERB_KEYS, keyAction } from '../src/systems/DesktopControls.ts';
import {
  BUTTON_MAP, DEADZONE, DPAD_SPEED, STICK_SPEED, RAMP_MS, deadzone, cursorVelocity, moveCursor, scrollVelocity,
  readPressed, edges, isActive, nextVerbKey, rangeValue, releaseEvents, tabEdge, highlightHeld, usablePads,
} from '../src/steam/gamepadCore.ts';

const pad = (down = [], axes = [0, 0, 0, 0], mapping = 'standard') => ({
  mapping, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })),
});
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('zona muerta radial: la deriva del stick da 0 y fuera se reescala de 0 a 1', () => {
  assert.deepEqual(deadzone(0.1, -0.1), { x: 0, y: 0 });
  assert.deepEqual(deadzone(NaN, undefined), { x: 0, y: 0 });
  near(deadzone(1, 0).x, 1);
  assert.ok(deadzone(DEADZONE + 0.01, 0).x < 0.02, 'sin salto al salir de la zona muerta');
  const d = deadzone(1, 1);
  near(Math.hypot(d.x, d.y), 1);
});

test('velocidad: curva suave cerca del centro, rampa con el tiempo y escala con el alto de la ventana', () => {
  const full = cursorVelocity({ x: 1, y: 0 }, { x: 0, y: 0 }, RAMP_MS, 800);
  near(full.x, STICK_SPEED);
  const half = cursorVelocity({ x: 0.5, y: 0 }, { x: 0, y: 0 }, RAMP_MS, 800);
  assert.ok(half.x < full.x / 2, 'medio stick va a menos de la mitad');
  assert.ok(cursorVelocity({ x: 1, y: 0 }, { x: 0, y: 0 }, 0, 800).x < full.x, 'empieza más lento');
  near(cursorVelocity({ x: 1, y: 0 }, { x: 0, y: 0 }, RAMP_MS, 1600).x, STICK_SPEED * 2);
});

test('la cruceta mueve más lento que el stick y en diagonal no corre más', () => {
  const v = cursorVelocity({ x: 0, y: 0 }, { x: 1, y: 0 }, RAMP_MS, 800);
  near(v.x, DPAD_SPEED);
  assert.ok(DPAD_SPEED < STICK_SPEED);
  const d = cursorVelocity({ x: 0, y: 0 }, { x: 1, y: -1 }, RAMP_MS, 800);
  near(Math.hypot(d.x, d.y), DPAD_SPEED);
});

test('el cursor no sale de la ventana y un fotograma largo no lo teletransporta', () => {
  assert.deepEqual(moveCursor({ x: 5, y: 5 }, { x: -9000, y: -9000 }, 16, 1280, 800), { x: 0, y: 0 });
  assert.deepEqual(moveCursor({ x: 1270, y: 790 }, { x: 9000, y: 9000 }, 16, 1280, 800), { x: 1279, y: 799 });
  assert.deepEqual(moveCursor({ x: 100, y: 100 }, { x: 100, y: 0 }, 5000, 1280, 800),
    moveCursor({ x: 100, y: 100 }, { x: 100, y: 0 }, 50, 1280, 800));
});

test('scroll: solo con el stick derecho fuera de la zona muerta', () => {
  assert.equal(scrollVelocity(0.1), 0);
  assert.ok(scrollVelocity(1) > 0 && scrollVelocity(-1) < 0);
});

test('flancos: pulsar y soltar salen una vez; mantener no repite', () => {
  const a = readPressed(pad([0]));
  const e1 = edges(new Set(), a);
  assert.deepEqual([[...e1.down], [...e1.up]], [[0], []]);
  const e2 = edges(a, readPressed(pad([0])));
  assert.deepEqual([[...e2.down], [...e2.up]], [[], []]);
  const e3 = edges(a, readPressed(pad([])));
  assert.deepEqual([[...e3.down], [...e3.up]], [[], [0]]);
});

test('gatillos analógicos: cuentan a partir de medio recorrido', () => {
  const p = pad();
  p.buttons[6] = { pressed: false, value: 0.6 };
  assert.ok(readPressed(p).has(6));
  p.buttons[6] = { pressed: true, value: 0.05 };
  assert.ok(!readPressed(p).has(6));
});

test('isActive: ni la deriva ni un mando quieto encienden el cursor', () => {
  assert.equal(isActive(pad([], [0.1, 0, 0, 0.1])), false);
  assert.equal(isActive(pad([12])), true);
  assert.equal(isActive(pad([], [0, 0.9, 0, 0])), true);
});

test('mapa de botones (W3C standard) y teclas que el juego ya entiende', () => {
  assert.deepEqual(BUTTON_MAP, {
    0: 'click', 1: 'back', 2: 'rightClick', 3: 'inventory', 4: 'verbPrev', 5: 'verbNext', 6: 'highlight', 7: 'highlight',
    8: 'journal', 9: 'menu',
  });
  assert.equal(keyAction({ key: 'Tab' }, 'game').kind, 'highlight');
  assert.equal(keyAction({ key: 'i' }, 'game').kind, 'inventory');
  assert.equal(keyAction({ key: 'j' }, 'game').kind, 'journal');
  assert.equal(keyAction({ key: 'Escape' }, 'game').kind, 'skip');
});

test('LB/RB recorren los nueve verbos en orden y dan la vuelta; sin verbo, empiezan por un extremo', () => {
  const verbs = Object.keys(VERB_KEYS);
  let v = 'WALK';
  const seen = [];
  for (let i = 0; i < verbs.length; i++) {
    const k = nextVerbKey(VERB_KEYS, v, 1);
    v = keyAction({ key: k }, 'game').verb;
    seen.push(v);
  }
  assert.deepEqual(seen, verbs);
  assert.equal(nextVerbKey(VERB_KEYS, v, 1), VERB_KEYS[verbs[0]]);
  assert.equal(nextVerbKey(VERB_KEYS, 'WALK', -1), VERB_KEYS[verbs.at(-1)]);
  assert.equal(nextVerbKey(VERB_KEYS, undefined, 1), VERB_KEYS[verbs[0]]);
});

test('deslizador: la x del cursor da el valor, con su paso y sus topes', () => {
  assert.equal(rangeValue(150, 100, 100, 0, 100, 5), 50);
  assert.equal(rangeValue(151.9, 100, 100, 0, 100, 5), 50);
  assert.equal(rangeValue(0, 100, 100, 0, 100, 5), 0);
  assert.equal(rangeValue(900, 100, 100, 0, 100, 5), 100);
});

test('soltar: con el pointerdown cancelado (preventDefault) no hay mouseup, pero sí click', () => {
  assert.deepEqual(releaseEvents(0, false, false), ['pointerup', 'mouseup', 'click']);
  assert.deepEqual(releaseEvents(0, true, false), ['pointerup', 'click']);
  assert.deepEqual(releaseEvents(2, false, false), ['pointerup', 'mouseup', 'contextmenu']);
  assert.deepEqual(releaseEvents(2, true, false), ['pointerup', 'contextmenu']);
});

test('soltar por pérdida de foco o desconexión: se anula, sin click ni menú contextual', () => {
  for (const b of [0, 2]) {
    assert.deepEqual(releaseEvents(b, false, true), ['pointercancel', 'mouseup']);
    assert.deepEqual(releaseEvents(b, true, true), ['pointercancel']);
  }
});

test('LT y RT comparten Tab: se pulsa con el primero y se suelta con el último', () => {
  const s = (...i) => new Set(i);
  assert.equal(tabEdge(s(), s(6)), 'keydown');
  assert.equal(tabEdge(s(6), s(6, 7)), null);
  assert.equal(tabEdge(s(6, 7), s(7)), null);
  assert.equal(tabEdge(s(6), s(7)), null);
  assert.equal(tabEdge(s(7), s()), 'keyup');
  assert.equal(highlightHeld(s(0, 7)), true);
  assert.equal(highlightHeld(s(0)), false);
});

test('solo cuentan los mandos conectados con mapa «standard»', () => {
  const p = (mapping, connected = true) => ({ mapping, connected });
  const ok = p('standard');
  assert.deepEqual(usablePads([null, p(''), p('xr-standard'), p('standard', false), ok]), [ok]);
});
