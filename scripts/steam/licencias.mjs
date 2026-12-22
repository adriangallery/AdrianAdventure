#!/usr/bin/env node
// Avisos de licencia de terceros del ejecutable de Steam: escribe THIRD_PARTY_LICENSES.txt (electron-builder lo copia
// a la raíz del paquete con `extraFiles`). Uso, después de `npm run build:steam`: node scripts/steam/licencias.mjs
// Lleva las OFL de las fuentes y el LICENSE, leído de node_modules, de cada dependencia que va de verdad en el
// ejecutable: las que aparecen en los sourcemaps de dist-steam/, las que esas traen incrustadas en su propio dist
// (INCRUSTADAS) y las que `build.files` empaqueta tal cual. Electron y Chromium traen sus propios archivos (LICENSE.electron.txt, LICENSES.chromium.html).
// rc 0 = escrito; rc 1 = falta una licencia, una dependencia o el build de Steam.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SALIDA = 'dist-steam/THIRD_PARTY_LICENSES.txt';
export const FUENTES = [
  { nombre: 'Press Start 2P', licencia: 'assets/fonts/PressStart2P-OFL.txt' },
  { nombre: 'DotGothic16', licencia: 'src/i18n/fonts/DotGothic16-OFL.txt' },
];
// Código de otro paquete metido ya dentro del dist de una dependencia: el sourcemap no lo nombra.
const INCRUSTADAS = { phaser: ['eventemitter3'] };
const ES_LICENCIA = /^(licen[cs]e|copying|notice)([-.].*)?$/i;

/** Paquete de una ruta `…/node_modules/[@ámbito/]nombre/…` (el más interior si están anidados). */
function paqueteDe(ruta) {
  const m = [...ruta.matchAll(/node_modules\/((?:@[^/]+\/)?[^/]+)/g)].pop();
  return m ? { nombre: m[1], dir: ruta.slice(0, m.index + m[0].length) } : null;
}

/** Carpetas de los paquetes cuyo código entra en el bundle, según los sourcemaps. */
function delBundle(dist) {
  const assets = path.join(dist, 'assets');
  const mapas = existsSync(assets) ? readdirSync(assets).filter((f) => f.endsWith('.js.map')) : [];
  if (!mapas.length) throw new Error(`no hay sourcemaps en ${assets} (antes: npm run build:steam)`);
  const dirs = new Set();
  for (const mapa of mapas) {
    for (const fuente of JSON.parse(readFileSync(path.join(assets, mapa), 'utf8')).sources) {
      const p = paqueteDe(path.resolve(assets, fuente));
      if (p) dirs.add(p.dir);
    }
  }
  return dirs;
}

/** Carpeta de un paquete visto desde `desde`, subiendo como Node (node_modules puede ser un enlace). */
function resolver(desde, nombre) {
  for (let d = desde; d !== path.dirname(d); d = path.dirname(d)) {
    const dir = path.join(d, 'node_modules', nombre);
    if (existsSync(path.join(dir, 'package.json'))) return dir;
  }
  throw new Error(`falta la dependencia «${nombre}» en node_modules`);
}

function leerPaquete(dir) {
  const nombre = paqueteDe(dir).nombre;
  if (!existsSync(path.join(dir, 'package.json'))) throw new Error(`falta la dependencia «${nombre}» en node_modules`);
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const ficheros = readdirSync(dir).filter((f) => ES_LICENCIA.test(f)).sort();
  if (!ficheros.some((f) => !/^notice/i.test(f))) throw new Error(`falta la licencia de la dependencia «${nombre}»`);
  const texto = ficheros.map((f) => readFileSync(path.join(dir, f), 'utf8').trim()).join('\n\n');
  return { titulo: `${nombre} ${pkg.version} (${pkg.license ?? 'ver texto'})`, texto, incrustadas: INCRUSTADAS[nombre] ?? [] };
}

export function generar({ raiz = RAIZ, dist = path.join(raiz, 'dist-steam') } = {}) {
  const secciones = FUENTES.map(({ nombre, licencia }) => {
    const fichero = path.join(raiz, licencia);
    if (!existsSync(fichero)) throw new Error(`falta la licencia de la fuente ${nombre}: ${licencia}`);
    return { titulo: `${nombre} (fuente, SIL OFL 1.1)`, texto: readFileSync(fichero, 'utf8').trim() };
  });

  const paquetes = new Map();
  const cola = [...delBundle(dist)];
  while (cola.length) {
    const dir = cola.pop();
    if (paquetes.has(dir)) continue;
    const p = leerPaquete(dir);
    paquetes.set(dir, p);
    for (const dep of p.incrustadas) cola.push(resolver(dir, dep));
  }
  // Las que viajan como carpeta (steamworks.js): sus `dependencies` no se empaquetan.
  const { build } = JSON.parse(readFileSync(path.join(raiz, 'package.json'), 'utf8'));
  for (const patron of build.files) {
    const p = !patron.startsWith('!') && paqueteDe(patron);
    if (p) paquetes.set(path.join(raiz, p.dir), leerPaquete(path.join(raiz, p.dir)));
  }
  secciones.push(...[...paquetes.values()].sort((a, b) => a.titulo.localeCompare(b.titulo)));

  const raya = '='.repeat(78);
  return [
    'THIRD-PARTY LICENSES',
    'Electron and Chromium: see LICENSE.electron.txt and LICENSES.chromium.html.',
    ...secciones.map(({ titulo, texto }) => `\n${raya}\n${titulo}\n${raya}\n\n${texto}`),
  ].join('\n') + '\n';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const texto = generar();
    writeFileSync(path.join(RAIZ, SALIDA), texto);
    console.log(`licencias: ${SALIDA} escrito (${texto.length} caracteres)`);
  } catch (e) {
    console.error(`licencias: ${e.message}`);
    process.exit(1);
  }
}
