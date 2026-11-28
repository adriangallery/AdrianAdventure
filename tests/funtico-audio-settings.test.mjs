// F1.5 + F1.4 (plan FUNTICO_ADVENTURE): los volúmenes de Ajustes mandan sobre el audio de Triage (audioSettings.ts).
// node --experimental-strip-types --test tests/funtico-audio-settings.test.mjs (en `npm run test:funtico`)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const S = await import('../src/funtico/settings.ts');
const A = await import('../src/funtico/audioSettings.ts');

function memStore() {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } };
}

function fakeAudio() {
  const st = { musicVolume: null, sfxVolume: null, calls: 0 };
  return { st, setMusicVolume: (v) => { st.musicVolume = v; st.calls++; }, setSfxVolume: (v) => { st.sfxVolume = v; st.calls++; } };
}

test('sin audio de Triage: solo el volumen de efectos (fallback); con él, música y efectos en cada cambio', () => {
  S.useSettingsStore(memStore());
  let sink = null;
  const fb = [];
  const b = A.bindAudioSettings({ get: S.getSettings, subscribe: S.onSettingsChange, sink: () => sink, fallback: (s) => fb.push(s.sfx) });
  assert.deepEqual(fb, [S.DEFAULTS.sfx], 'al enlazar se aplica lo guardado');
  S.setSfxVolume(0.3);
  assert.deepEqual(fb, [S.DEFAULTS.sfx, 0.3]);

  const audio = fakeAudio();
  sink = audio;
  b.apply();
  assert.equal(audio.st.musicVolume, S.DEFAULTS.music);
  assert.equal(audio.st.sfxVolume, 0.3);
  S.setMusicVolume(0.25);
  assert.equal(audio.st.musicVolume, 0.25, 'el deslizador de MÚSICA llega al audio');
  S.setSfxVolume(0.9);
  assert.equal(audio.st.sfxVolume, 0.9, 'el de SONIDO también');
  assert.equal(fb.length, 2, 'con audio ya no se usa el fallback');
  b.off();
  S.setMusicVolume(0.1);
  assert.equal(audio.st.musicVolume, 0.25, 'tras off() no se oye más');
});

test('lo guardado sobrevive a recargar y se aplica al audio nuevo', () => {
  const store = memStore();
  S.useSettingsStore(store);
  S.setMusicVolume(0.4);
  S.setSfxVolume(0.15);
  S.useSettingsStore(store); // «recarga»: caché fuera, mismo almacén
  const audio = fakeAudio();
  A.applyVolumes(audio, S.getSettings());
  assert.equal(audio.st.musicVolume, 0.4);
  assert.equal(audio.st.sfxVolume, 0.15);
});
