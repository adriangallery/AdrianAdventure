#!/usr/bin/env node
/**
 * F5.1f: textos de la carrera de Triage en es/ja (`src/funtico/i18n/triage/<lang>.json`, clave = texto inglés del
 * catálogo). Las cadenas visibles del catálogo de Triage (frase de cada síntoma, nombre de cada objetivo, FUD de Chad y
 * réplicas de RELAPSE) son las MISMAS frases de la aventura, así que la traducción se siembra desde el catálogo de la
 * aventura (`i18n/adventure/<lang>.json`, mismo glosario y tono). Las entradas que ya existen se respetan (por si una se
 * acorta a mano para que quepa en un botón) y las que dejan de estar en el catálogo se quitan.
 *
 *   node scripts/funtico/triage-i18n.mjs          # regenera los dos ficheros
 *   node scripts/funtico/triage-i18n.mjs --check  # rc 1 si a alguna cadena visible le falta traducción
 *
 * `catalog.json` (y su hash) no se toca: el servidor valida por ids y coordenadas, no por texto.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CATALOG = path.join(ROOT, 'src/funtico/triage/catalog.json');
const OUT_DIR = path.join(ROOT, 'src/funtico/i18n/triage');
const LANGS = ['es', 'ja'];
const EXTRA = path.join(ROOT, 'scripts/funtico/triage-relapse-extra.json');
const TARGETS = path.join(ROOT, 'scripts/funtico/triage-targets-extra.json');
const PHRASES = path.join(ROOT, 'scripts/funtico/triage-phrases-extra.json');

/** Copia de `adventureKey` (src/i18n/adventureCore.ts). */
function adventureKey(text) {
  const s = text.replace(/\s+/g, ' ').trim();
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/** Cadenas visibles del catálogo de Triage, sin repetir, en orden de aparición. */
export function triageStrings(catalog) {
  const out = [];
  const add = (s) => { if (typeof s === 'string' && s && !out.includes(s)) out.push(s); };
  for (const tg of catalog.targets) { add(tg.phrase); for (const ph of tg.phrases ?? []) add(ph.text); add(tg.name); }
  for (const r of catalog.relapse.rounds) { add(r.fud); for (const o of r.options) add(o.text); }
  return out;
}

function main() {
  const check = process.argv.includes('--check');
  const catalog = JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
  const strs = triageStrings(catalog);
  let bad = 0;
  for (const l of LANGS) {
    const file = path.join(OUT_DIR, `${l}.json`);
    const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).strings ?? {} : {};
    const adv = JSON.parse(fs.readFileSync(path.join(ROOT, `src/i18n/adventure/${l}.json`), 'utf8')).strings ?? {};
    // F8.1: las rondas de RELAPSE escritas para Triage traen su traducción en su propio fichero
    const extra = {};
    if (fs.existsSync(EXTRA)) {
      for (const r of JSON.parse(fs.readFileSync(EXTRA, 'utf8')).rounds) { extra[r.fud.en] = r.fud[l]; extra[r.comeback.en] = r.comeback[l]; }
    }
    if (fs.existsSync(PHRASES)) {
      for (const list of Object.values(JSON.parse(fs.readFileSync(PHRASES, 'utf8')))) for (const p of list) extra[p.en] = p[l];
    }
    // F12.5: nombre y frases de los objetivos extra
    if (fs.existsSync(TARGETS)) {
      for (const list of Object.values(JSON.parse(fs.readFileSync(TARGETS, 'utf8')))) for (const t of list) for (const p of [t.name, ...t.phrases]) extra[p.en] = p[l];
    }
    if (check) {
      const miss = strs.filter((s) => !prev[s]);
      for (const s of miss) console.error(`[${l}] sin traducción: ${s}`);
      bad += miss.length;
      console.log(`${l}: ${strs.length - miss.length}/${strs.length}`);
      continue;
    }
    const strings = {};
    for (const s of strs) {
      const v = prev[s] || adv[adventureKey(s)] || extra[s];
      if (v) strings[s] = v; else { console.error(`[${l}] sin traducción en la aventura: ${s}`); bad++; }
    }
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const doc = `F5.1f: textos visibles de la carrera de Triage en ${l} (clave = texto inglés de triage/catalog.json). Sembrado desde i18n/adventure/${l}.json por scripts/funtico/triage-i18n.mjs.`;
    fs.writeFileSync(file, JSON.stringify({ _doc: doc, strings }, null, 1) + '\n');
    console.log(`${l}: ${Object.keys(strings).length} cadenas -> ${path.relative(ROOT, file)}`);
  }
  process.exit(bad ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
