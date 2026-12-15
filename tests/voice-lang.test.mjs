// F11: voces de la aventura en es/ja (scripts/voices/eleven-tts-lang.mjs + src/systems/VoiceLang.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adventureKey, ttsLang } from '../scripts/voices/eleven-tts-lang.mjs';
import * as X from '../scripts/i18n/i18n-extract.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

test('adventureKey del generador = la del extractor (y la del juego)', () => {
  for (const s of ['We\'re closed.', '  Two   spaces ', 'Ünïcödé — ok?', 'You beat Chad? Nobody beats Chad.']) {
    assert.equal(adventureKey(s), X.adventureKey(s));
  }
});

test('ttsLang quita las acotaciones', () => {
  assert.equal(ttsLang('*examina el sobre* Vale.', 'es'), 'Vale.');
  assert.equal(ttsLang('＊咳払い＊ どうも。', 'ja'), 'どうも。');
});

for (const lang of ['es', 'ja']) {
  test(`voice-lang/${lang}.json: cada clave tiene su mp3 y es una clave del inglés`, () => {
    const keys = read(`src/config/voice-lang/${lang}.json`);
    assert.ok(Array.isArray(keys));
    const en = new Set(read('qa/voices-script.lock.json').lines.map((l) => l.key));
    for (const k of keys) {
      assert.ok(en.has(k), `${lang}/${k} no está en el lock inglés`);
      assert.ok(fs.existsSync(path.join(ROOT, 'assets/audio/voice', lang, `${k}.mp3`)), `falta assets/audio/voice/${lang}/${k}.mp3`);
    }
  });
}

// F11-menores: respaldo en inglés y espera de la lista (código TS, sin transpilar: se comprueba el contrato en el fuente)
test('VoiceSystem: si falla el mp3 de es/ja reintenta en inglés y espera a la lista de voces', () => {
  const sys = fs.readFileSync(path.join(ROOT, 'src/systems/VoiceSystem.ts'), 'utf8');
  const lang = fs.readFileSync(path.join(ROOT, 'src/systems/VoiceLang.ts'), 'utf8');
  assert.match(lang, /export function waitVoiceList\(maxMs = 1500/, 'tope de 1,5 s');
  assert.match(lang, /export function voiceListPending/);
  assert.match(lang, /!failed\.has\(/, 'un clip que falló no se vuelve a pedir en su idioma');
  assert.match(sys, /private startClip\(/);
  assert.equal((sys.match(/markVoiceFailed\(key\)/g) || []).length, 2, 'fallback en play y en playSequence');
  assert.equal((sys.match(/englishAsset\(voiceKey\)/g) || []).length, 2);
  assert.match(sys, /await waitVoiceList\(\)/);
  assert.match(sys, /void waitVoiceList\(\)\.then/);
});

// F11-menores: apagar el sonido a mitad de secuencia no marca como fallido un clip es/ja que nunca se pidió
test('VoiceSystem: solo un fallo real de carga marca el clip del idioma (no el omitido por sonido apagado)', () => {
  const sys = fs.readFileSync(path.join(ROOT, 'src/systems/VoiceSystem.ts'), 'utf8');
  const lang = fs.readFileSync(path.join(ROOT, 'src/systems/VoiceLang.ts'), 'utf8');
  assert.match(sys, /private lazyLoad\([^)]*\): Promise<'loaded' \| 'failed' \| 'skipped'>/);
  assert.match(sys, /if \(this\.soundOff\(\)\) \{ resolve\('skipped'\); return; \}/);
  assert.match(sys, /res === 'failed' && this\.sequenceGen === gen && key !== voiceKey/);
  assert.doesNotMatch(sys, /!this\.scene\.cache\.audio\.has\(key\) && key !== voiceKey/);
  assert.match(lang, /listFailed\.add\(lang\)/, 'si falla el import() de la lista, inglés sin esperar');
  assert.match(lang, /!listFailed\.has\(lang\)/);
});
