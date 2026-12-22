// Avisos de licencia de terceros del ejecutable de Steam (scripts/steam/licencias.mjs).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { generar } from '../scripts/steam/licencias.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (f) => readFileSync(path.join(RAIZ, f), 'utf8');

/** Carpeta temporal con un sourcemap que dice que el bundle lleva esos paquetes. */
function conDist(t, paquetes, base) {
  const tmp = mkdtempSync(path.join(tmpdir(), 'lic-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const assets = path.join(tmp, 'dist-steam/assets');
  mkdirSync(assets, { recursive: true });
  const sources = paquetes.map((p) => path.relative(assets, path.join(base ?? tmp, 'node_modules', p, 'x.js')));
  writeFileSync(path.join(assets, 'main.js.map'), JSON.stringify({ sources }));
  return tmp;
}

/** Nombre 0 (copyright) de la tabla `name` de un TTF, registro de Windows (UTF-16BE). */
function copyrightTtf(buf) {
  for (let i = 0; i < buf.readUInt16BE(4); i++) {
    if (buf.toString('latin1', 12 + 16 * i, 16 + 16 * i) !== 'name') continue;
    const o = buf.readUInt32BE(20 + 16 * i);
    for (let j = 0; j < buf.readUInt16BE(o + 2); j++) {
      const r = o + 6 + 12 * j;
      if (buf.readUInt16BE(r) !== 3 || buf.readUInt16BE(r + 6) !== 0) continue;
      const ini = o + buf.readUInt16BE(o + 4) + buf.readUInt16BE(r + 10);
      return Buffer.from(buf.subarray(ini, ini + buf.readUInt16BE(r + 8))).swap16().toString('utf16le');
    }
  }
  return null;
}

test('el OFL de Press Start 2P lleva el copyright del propio TTF', () => {
  const copyright = copyrightTtf(readFileSync(path.join(RAIZ, 'assets/fonts/PressStart2P-Regular.ttf')));
  assert.match(copyright, /Press Start 2P/);
  assert.ok(leer('assets/fonts/PressStart2P-OFL.txt').startsWith(copyright + '\n'));
});

test('el texto lleva las dos fuentes y las dependencias del build de Steam, y no las de web3', (t) => {
  const tmp = conDist(t, ['phaser'], RAIZ);
  const texto = generar({ raiz: RAIZ, dist: path.join(tmp, 'dist-steam') });
  for (const f of ['assets/fonts/PressStart2P-OFL.txt', 'src/i18n/fonts/DotGothic16-OFL.txt',
    'node_modules/phaser/LICENSE.md', 'node_modules/eventemitter3/LICENSE', 'node_modules/steamworks.js/LICENSE']) {
    assert.ok(texto.includes(leer(f).trim()), f);
  }
  assert.doesNotMatch(texto, /^(viem|@walletconnect|@reown)/m);
});

test('sin la licencia de una dependencia falla', (t) => {
  const tmp = conDist(t, ['sin-licencia']);
  writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ build: { files: [] } }));
  for (const f of ['assets/fonts/PressStart2P-OFL.txt', 'src/i18n/fonts/DotGothic16-OFL.txt']) {
    mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
    writeFileSync(path.join(tmp, f), 'OFL');
  }
  const dir = path.join(tmp, 'node_modules/sin-licencia');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'package.json'), '{"version":"1.0.0","license":"MIT"}');
  assert.throws(() => generar({ raiz: tmp }), /falta la licencia de la dependencia «sin-licencia»/);
});

test('package.json genera el archivo en win y linux y lo mete en la raíz del paquete', () => {
  const { scripts, build } = JSON.parse(leer('package.json'));
  for (const s of ['build:steam:win', 'build:steam:linux', 'package:steam']) {
    assert.match(scripts[s], /build:steam && node scripts\/steam\/licencias\.mjs && electron-builder/, s);
  }
  assert.deepEqual(build.extraFiles, [{ from: 'dist-steam/THIRD_PARTY_LICENSES.txt', to: 'THIRD_PARTY_LICENSES.txt' }]);
  for (const s of ['build', 'build:funtico']) assert.doesNotMatch(scripts[s], /licencias/);
});
