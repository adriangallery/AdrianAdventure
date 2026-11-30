// F5.1f: textos de la carrera de Triage en es/ja (src/funtico/i18n/triage/<lang>.json, clave = texto inglés).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { pixelCaps } from '../src/funtico/i18n/core.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(readFileSync(path.join(ROOT, p), 'utf8'));
const CATALOG = read('src/funtico/triage/catalog.json');
const TABLES = { es: read('src/funtico/i18n/triage/es.json').strings, ja: read('src/funtico/i18n/triage/ja.json').strings };

/** Todo lo que la carrera puede pintar del catálogo: síntomas, nombres, FUD de Chad y réplicas de RELAPSE. */
function visible() {
  const out = new Map();
  for (const tg of CATALOG.targets) {
    out.set(tg.phrase, `síntoma ${tg.id}`);
    for (const ph of tg.phrases ?? []) out.set(ph.text, `síntoma ${tg.id} (redacción)`);
    out.set(tg.name, `nombre ${tg.id}`);
  }
  for (const r of CATALOG.relapse.rounds) {
    out.set(r.fud, `FUD ${r.id}`);
    r.options.forEach((o, k) => out.set(o.text, `réplica ${r.id}#${k}`));
  }
  return out;
}

test('cada cadena visible del catálogo de Triage tiene traducción en es y ja', () => {
  const strs = visible();
  assert.ok(strs.size >= 70, `pocas cadenas: ${strs.size}`);
  for (const l of ['es', 'ja']) {
    const miss = [...strs].filter(([s]) => typeof TABLES[l][s] !== 'string' || !TABLES[l][s].trim()).map(([s, w]) => `${w}: ${s}`);
    assert.deepEqual(miss, [], `[${l}] sin traducción`);
  }
});

test('sin entradas huérfanas ni traducciones que sean el inglés', () => {
  const strs = visible();
  for (const l of ['es', 'ja']) {
    for (const [k, v] of Object.entries(TABLES[l])) {
      assert.ok(strs.has(k), `[${l}] huérfana (ya no está en el catálogo): ${k}`);
      // nombres propios cortos pueden coincidir; frases no
      if (k.length > 20) assert.notEqual(v, k, `[${l}] sin traducir: ${k}`);
    }
  }
});

test('ja: forma llana, sin です/ます al final de frase', () => {
  for (const v of Object.values(TABLES.ja)) assert.doesNotMatch(v, /(です|ます)[。！？]?$/, v);
});

test('las réplicas de RELAPSE caben en un botón (no más de un 40 % más largas que el inglés en es)', () => {
  for (const r of CATALOG.relapse.rounds) for (const o of r.options) {
    const es = TABLES.es[o.text];
    assert.ok(es.length <= Math.ceil(o.text.length * 1.4), `es demasiado larga: ${es}`);
  }
});

test('la traducción pasa por pixelCaps en es (sin tildes en mayúsculas) y en ja no cambia', () => {
  assert.equal(pixelCaps('es', 'ÁRBOLES'), 'ARBOLES');
  const ja = TABLES.ja[CATALOG.targets[0].phrase];
  assert.equal(pixelCaps('ja', ja), ja);
});
