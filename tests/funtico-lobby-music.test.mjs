// F8.3 (plan FUNTICO_ADVENTURE): tabla pantalla → tema/nivel de la música del menú (lobby/lobbyMusicMap.ts) y
// ayudante de hover de escritorio (ui/hover.ts: nunca en táctil).
// node --experimental-strip-types --test tests/funtico-lobby-music.test.mjs (en `npm run test:funtico`)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const M = await import('../src/funtico/lobby/lobbyMusicMap.ts');
// F10.4: el hover vive en src/ui/hover.ts (src/funtico/hover.ts lo reexporta e instala con la clave de Funtico)
const H = await import('../src/ui/hover.ts');
const T = await import('../src/funtico/triage/triageMusic.js');
const map = JSON.parse(readFileSync(new URL('../assets/config/music-map.json', import.meta.url), 'utf-8'));

test('menú: un solo tema (el de la carrera) y CALMA en el lobby, la misma pista con que arranca Triage', () => {
  const lobby = M.lobbyMusicFor('FunticoMenuScene');
  assert.deepEqual(lobby, { theme: T.RACE_THEME, level: T.CALMA });
  assert.deepEqual(T.musicFor({ phase: 'race', remainingMs: 120000, streak: 0, hits: 0 }), lobby, 'sin corte al empezar la carrera');
  for (const k of Object.keys(M.LOBBY_MUSIC)) assert.equal(M.LOBBY_MUSIC[k].theme, T.RACE_THEME, `${k}: mismo tema (sin corte)`);
});

test('tabla pantalla → nivel', () => {
  const lvl = (k) => M.lobbyMusicFor(k)?.level;
  assert.equal(lvl('HowToPlayScene'), T.CALMA);
  assert.equal(lvl('SettingsScene'), T.CALMA);
  assert.equal(lvl('LanguageScene'), T.CALMA);
  assert.equal(lvl('TriageStartScene'), T.CALMA);
  assert.equal(lvl('MyResultsScene'), T.ACTIVO);
  assert.equal(lvl('HallOfFameScene'), T.TRIUNFO);
  assert.notEqual(lvl('HallOfFameScene'), lvl('FunticoMenuScene'), 'lobby → Hall of Fame cambia de nivel');
  // Triage y su resultado llevan su música (triageMusic.js); el mapa de Campaign no toca nada
  for (const k of ['TriageScene', 'TriageResultScene', 'CampaignMapScene', 'Nada']) assert.equal(M.lobbyMusicFor(k), undefined, k);
});

test('cada tema/nivel de la tabla existe en music-map.json y su mp3 está en assets/audio/music', () => {
  for (const [k, m] of Object.entries(M.LOBBY_MUSIC)) {
    const track = map.themes[m.theme]?.levels[m.level];
    assert.ok(track, `${k}: ${m.theme}/${m.level}`);
    readFileSync(new URL(`../assets/audio/music/${track}.mp3`, import.meta.url));
  }
});

test('lobbyMusicFor devuelve una copia (nadie cambia la tabla)', () => {
  const a = M.lobbyMusicFor('FunticoMenuScene');
  a.level = 3;
  assert.equal(M.lobbyMusicFor('FunticoMenuScene').level, T.CALMA);
});

test('hover: solo ratón en dispositivo con hover; nunca táctil ni lápiz', () => {
  assert.equal(H.hoverApplies({ wasTouch: false, pointerType: 'mouse' }, true), true);
  assert.equal(H.hoverApplies({ wasTouch: false }, true), true);
  assert.equal(H.hoverApplies({ wasTouch: true, pointerType: 'mouse' }, true), false, 'toque');
  assert.equal(H.hoverApplies({ wasTouch: false, pointerType: 'touch' }, true), false, 'pointerType touch');
  assert.equal(H.hoverApplies({ wasTouch: false, pointerType: 'pen' }, true), false, 'lápiz');
  assert.equal(H.hoverApplies({ wasTouch: false, pointerType: 'mouse' }, false), false, 'dispositivo sin hover');
  assert.equal(H.hoverApplies(null, true), false);
});

test('hover: deviceCanHover lee (hover: hover) y falla a «no»', () => {
  assert.equal(H.deviceCanHover((q) => ({ matches: q === '(hover: hover)' })), true);
  assert.equal(H.deviceCanHover(() => ({ matches: false })), false);
  assert.equal(H.deviceCanHover(undefined), false);
  assert.equal(H.deviceCanHover(() => { throw new Error('x'); }), false);
});

test('hover: qué es pulsable y de qué color va el marco (paleta)', () => {
  assert.equal(H.isHoverTarget({ input: { cursor: 'pointer', enabled: true } }), true);
  assert.equal(H.isHoverTarget({ input: { cursor: 'pointer', enabled: false } }), false);
  assert.equal(H.isHoverTarget({ input: { enabled: true } }), false, 'un velo sin mano no es botón');
  assert.equal(H.isHoverTarget({ input: { enabled: true }, getData: (k) => k === 'hover' }), true);
  assert.equal(H.isHoverTarget({ input: null }), false);
  assert.equal(H.hoverColor(0x4a4280, true), H.HOVER_YELLOW);
  assert.equal(H.hoverColor(H.HOVER_YELLOW, true), H.HOVER_LILAC, 'si ya va en amarillo, lila');
  assert.equal(H.hoverColor(undefined, false), H.HOVER_YELLOW);
  readFileSync(new URL(`../${H.HOVER_SFX_URL}`, import.meta.url));
});
