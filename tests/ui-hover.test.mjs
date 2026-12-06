// F10.4 (plan FUNTICO_ADVENTURE): hover de escritorio común (src/ui/hover.ts: nunca en táctil; la regla de silencio se
// inyecta) y música de portada del juego normal (src/systems/titleMusicPick.ts).
// node --experimental-strip-types --test tests/ui-hover.test.mjs (en `npm run test:engine`)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const H = await import('../src/ui/hover.ts');
const P = await import('../src/systems/AudioPolicy.ts');
const T = await import('../src/systems/titleMusicPick.ts');
const map = JSON.parse(readFileSync(new URL('../assets/config/music-map.json', import.meta.url), 'utf-8'));
const store = (o) => ({ getItem: (k) => (k in o ? o[k] : null) });

test('hover común: táctil = nada (toque, pointerType touch/pen o dispositivo sin hover)', () => {
  assert.equal(H.hoverApplies({ wasTouch: false, pointerType: 'mouse' }, true), true);
  assert.equal(H.hoverApplies({ wasTouch: true, pointerType: 'mouse' }, true), false);
  assert.equal(H.hoverApplies({ wasTouch: false, pointerType: 'touch' }, true), false);
  assert.equal(H.hoverApplies({ wasTouch: false, pointerType: 'pen' }, true), false);
  assert.equal(H.hoverApplies({ wasTouch: false, pointerType: 'mouse' }, false), false);
  assert.equal(H.deviceCanHover(() => ({ matches: false })), false);
  assert.equal(H.deviceCanHover(undefined), false);
  assert.equal(H.deviceCanHover((q) => ({ matches: q === '(hover: hover)' })), true);
});

test('hover común: el juego normal solo resalta lo marcado (ni hotspots ni verbos con mano)', () => {
  const hand = { input: { cursor: 'pointer', enabled: true }, getData: () => undefined };
  const marked = { input: { cursor: 'pointer', enabled: true }, getData: (k) => (k === 'hover' ? true : undefined) };
  assert.equal(H.isHoverTarget(hand, false), true, 'Funtico: todo lo que lleva mano');
  assert.equal(H.isHoverTarget(hand, true), false, 'normal: la mano sola no basta');
  assert.equal(H.isHoverTarget(marked, true), true);
  assert.equal(H.isHoverTarget({ ...marked, input: { cursor: 'pointer', enabled: false } }, true), false, 'desactivado');
});

test('regla de silencio del clic: la del juego = AudioPolicy (adrian_adventure_muted)', () => {
  assert.equal(H.GAME_MUTE.key, P.MUTED_STORAGE_KEY);
  for (const v of [null, 'true', 'false', 'x']) assert.equal(H.GAME_MUTE.muted(v), P.mutedFromStored(v), `valor ${v}`);
  assert.equal(H.hoverSfxAllowed(H.GAME_MUTE, store({ adrian_adventure_muted: 'false' })), true);
  assert.equal(H.hoverSfxAllowed(H.GAME_MUTE, store({ adrian_adventure_muted: 'true' })), false);
  assert.equal(H.hoverSfxAllowed(H.GAME_MUTE, store({})), false, 'primera visita: silencio hasta elegir');
  assert.equal(H.hoverSfxAllowed(H.GAME_MUTE, null), false);
  const other = { key: 'otra_clave', muted: (v) => v === '1' };
  assert.equal(H.hoverSfxAllowed(other, store({ otra_clave: '1', adrian_adventure_muted: 'false' })), false, 'manda la clave inyectada');
  assert.equal(H.hoverSfxAllowed(other, store({ adrian_adventure_muted: 'true' })), true);
  const throwing = { getItem: () => { throw new Error('sin almacenamiento'); } };
  assert.equal(H.hoverSfxAllowed(other, throwing), true);
});

test('portada: tema de la escena de arranque en calma; solo el silencio elegido la calla', () => {
  const out = T.titleMusicFor(map.themes, null);
  const outTheme = Object.keys(map.themes).find((t) => map.themes[t].scenes.includes('outside'));
  assert.deepEqual(out, { theme: outTheme, level: 0, track: map.themes[outTheme].levels[0] });
  assert.ok(map.tracks[out.track], 'pista medida en music-map (cambio en compás)');
  assert.deepEqual(T.titleMusicFor(map.themes, 'outside'), out);
  const lobbyTheme = Object.keys(map.themes).find((t) => map.themes[t].scenes.includes('lobby'));
  assert.equal(T.titleMusicFor(map.themes, 'lobby').theme, lobbyTheme);
  assert.deepEqual(T.titleMusicFor(map.themes, 'escena-sin-tema'), out, 'sin tema: el de outside');
  assert.equal(T.titleMusicFor(undefined, null), null);
  assert.equal(T.titleMusicAllowed('true'), false);
  assert.equal(T.titleMusicAllowed('false'), true);
  assert.equal(T.titleMusicAllowed(null), false, 'primera visita: manda el aviso de sonido');
});
