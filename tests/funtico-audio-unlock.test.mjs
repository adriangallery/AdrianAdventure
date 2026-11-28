// P1: desbloqueo del audio del build funtico en el primer gesto, respetando el silencio elegido.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAME_MUTED_KEY, TRIAGE_MUTED_KEY, installAudioUnlock, playerChoseSilence } from '../src/funtico/audioUnlock.ts';
import { MUTED_STORAGE_KEY } from '../src/systems/AudioPolicy.ts';

test('la clave del silencio es la del juego', () => {
  assert.equal(GAME_MUTED_KEY, MUTED_STORAGE_KEY);
  assert.equal(TRIAGE_MUTED_KEY, 'adrian_adventure_funtico_muted');
});

test('silencio elegido: manda el ajuste del juego; sin él, el de Triage; sin nada, sonido', () => {
  assert.equal(playerChoseSilence(null, null), false);
  assert.equal(playerChoseSilence('true', null), true);
  assert.equal(playerChoseSilence('false', '1'), false);
  assert.equal(playerChoseSilence(null, '1'), true);
  assert.equal(playerChoseSilence(null, '0'), false);
});

/** document y juego falsos: escuchadores en captura y un gestor que aparece más tarde. */
function fakes(stored = {}) {
  const listeners = new Map();
  globalThis.document = {
    addEventListener: (t, f, o) => { assert.equal(o.capture, true); listeners.set(t, f); },
    removeEventListener: (t) => listeners.delete(t),
  };
  const ctx = { state: 'suspended', resumes: 0, resume() { this.resumes++; this.state = 'running'; return Promise.resolve(); } };
  const reg = new Map();
  const game = { sound: { context: ctx }, registry: { get: (k) => reg.get(k) } };
  const storage = { getItem: (k) => stored[k] ?? null };
  const music = {
    muted: true, unlocked: false, toggles: 0,
    unlockFromGesture() { this.unlocked = true; ctx.resume(); },
    isMuted() { return this.muted; },
    toggleMute() { this.toggles++; this.muted = !this.muted; return this.muted; },
    isUnlockedThisSession() { return this.unlocked; },
  };
  const tap = () => listeners.get('touchend')?.({ type: 'touchend' });
  return { listeners, ctx, reg, game, storage, music, tap };
}

test('sin gestor en el primer toque: reanuda el contexto y sigue escuchando; en el siguiente desbloquea y quita el silencio por defecto', () => {
  const f = fakes();
  const state = installAudioUnlock(f.game, f.storage);
  f.tap();
  assert.equal(f.ctx.resumes, 1);
  assert.equal(state().done, false);
  assert.ok(f.listeners.size > 0);
  f.reg.set('musicManager', f.music);
  f.tap();
  assert.equal(f.music.unlocked, true);
  assert.equal(f.music.muted, false);
  assert.equal(state().done, true);
  assert.equal(f.listeners.size, 0);
});

test('con silencio guardado: desbloquea pero no desilencia', () => {
  const f = fakes({ [GAME_MUTED_KEY]: 'true' });
  f.reg.set('musicManager', f.music);
  const state = installAudioUnlock(f.game, f.storage);
  f.tap();
  assert.equal(f.music.unlocked, true);
  assert.equal(f.music.muted, true);
  assert.equal(f.music.toggles, 0);
  assert.equal(state().muted, true);
});

test('menú/Triage (adjustMute false): desbloquea sin tocar el silencio', () => {
  const f = fakes();
  f.reg.set('musicManager', f.music);
  installAudioUnlock(f.game, f.storage, false);
  f.tap();
  assert.equal(f.music.unlocked, true);
  assert.equal(f.music.toggles, 0);
});
