// El build de Steam lleva los textos es/ja de la aventura: el filtro quita frases sueltas, nunca la tabla entera.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfigFromFile } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { config } = await loadConfigFromFile({ command: 'build', mode: 'steam' }, path.join(root, 'vite.config.ts'), root, 'silent');
const plugins = (await Promise.all(config.plugins.flat(Infinity))).flat(Infinity).filter(Boolean);

for (const lang of ['es', 'ja']) {
  test(`steam conserva el catálogo ${lang} salvo las frases prohibidas`, () => {
    const file = path.join(root, `src/i18n/adventure/${lang}.json`);
    const code = readFileSync(file, 'utf8');
    const out = plugins.map((p) => (typeof p.transform === 'function' ? p.transform.call({}, code, file) : null)).find((r) => r?.code);
    assert.ok(out, 'ningún plugin filtró el catálogo');
    const before = Object.keys(JSON.parse(code).strings).length;
    const after = JSON.parse(out.code).strings ?? {};
    assert.ok(Object.keys(after).length >= before - 20, `quedan ${Object.keys(after).length} de ${before}`);
    assert.doesNotMatch(JSON.stringify(after), /\bviem\b|base chain/i);
  });
}
