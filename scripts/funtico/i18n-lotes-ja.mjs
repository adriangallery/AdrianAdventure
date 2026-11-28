#!/usr/bin/env node
// F5.1c-ja: parte en.json en lotes (por escena, con contexto) y fusiona las salidas en ja.json validando.
// Uso: node scripts/funtico/i18n-lotes-ja.mjs split [dir]   |   node scripts/funtico/i18n-lotes-ja.mjs merge [dir]
import fs from 'node:fs';
import path from 'node:path';
import { markersOf } from './i18n-extract.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const A = path.join(ROOT, 'src/funtico/i18n/adventure');
const EN = JSON.parse(fs.readFileSync(path.join(A, 'en.json'), 'utf8')).strings;
const CTX = JSON.parse(fs.readFileSync(path.join(A, 'context.json'), 'utf8'));
const [cmd = 'split', dir = '/var/tmp/funtico-i18n-ja'] = process.argv.slice(2);
const ORDER = ['outside', 'lobby', 'upstairs', 'basement', 'rooftop', 'server_room', 'memelab', 'mountain', 'clinic_exterior',
  'clinic_interior', 'recovery_pool', 'treatment_room', 'epilogue_outside', 'journal:chapter-1', 'journal:chapter-2',
  'journal:chapter-3', 'journal:chapter-4', 'journal:chapter-5', '-'];
const SIZE = 125;

if (cmd === 'split') {
  fs.mkdirSync(dir, { recursive: true });
  const keys = Object.keys(EN).sort((a, b) => {
    const sa = ORDER.indexOf((CTX[a].scenes || [])[0] || '-'), sb = ORDER.indexOf((CTX[b].scenes || [])[0] || '-');
    if (sa !== sb) return sa - sb;
    const wa = (CTX[a].where || [''])[0], wb = (CTX[b].where || [''])[0];
    return wa.localeCompare(wb, 'en', { numeric: true });
  });
  let n = 0;
  for (let i = 0; i < keys.length; i += SIZE) {
    const lote = keys.slice(i, i + SIZE).map((k) => ({ k, en: EN[k], kind: CTX[k].kinds.join(','), sp: (CTX[k].speakers || []).join(','), sc: (CTX[k].scenes || []).join(',') }));
    fs.writeFileSync(path.join(dir, `in-${String(++n).padStart(2, '0')}.json`), JSON.stringify(lote, null, 0).replace(/\},\{/g, '},\n{') + '\n');
  }
  console.log(`${keys.length} cadenas en ${n} lotes en ${dir}`);
} else if (cmd === 'merge') {
  const out = {};
  const errs = [];
  for (const f of fs.readdirSync(dir).filter((f) => /^out-\d+\.json$/.test(f)).sort()) {
    let o;
    try { o = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { errs.push(`${f}: JSON roto: ${e.message}`); continue; }
    for (const [k, v] of Object.entries(o)) {
      if (!(k in EN)) { errs.push(`${f}: clave desconocida ${k}`); continue; }
      if (typeof v !== 'string' || !v.trim()) { errs.push(`${f}: vacío ${k}`); continue; }
      const me = markersOf(EN[k]).join('|'), mj = markersOf(v).join('|');
      if (me !== mj) { errs.push(`${f}: marcadores ${k}: en=[${me}] ja=[${mj}]`); continue; }
      out[k] = v;
    }
  }
  const sorted = Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]));
  const total = Object.keys(EN).length, have = Object.keys(sorted).length;
  const doc = { _doc: 'F5.1c: traducción japonesa del catálogo de la aventura. Clave = adventureKey(texto inglés de en.json). Glosario: GLOSARIO.ja.md.' };
  if (have < total) doc.sample = true;
  doc.strings = sorted;
  fs.writeFileSync(path.join(A, 'ja.json'), JSON.stringify(doc, null, 1) + '\n');
  const chars = [...new Set([...Object.values(sorted).join('')])].filter((c) => c.codePointAt(0) > 0x7e).sort();
  fs.writeFileSync(path.join(A, 'ja-chars.txt'), chars.join('') + '\n');
  for (const e of errs) console.log('ERROR', e);
  console.log(`ja.json: ${have}/${total}${have < total ? ' (sample)' : ' completo'}; ${errs.length} errores; ${chars.length} caracteres no ASCII`);
  process.exit(errs.length ? 1 : 0);
}
