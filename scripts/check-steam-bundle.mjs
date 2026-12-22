#!/usr/bin/env node
// S1a (plan STEAM), condición dura: el build de Steam (dist-steam/) no lleva nada de web3 ni de Funtico. Recorre el
// directorio y mira todos los archivos de texto (.js, .html, .css, .json, .txt, .webmanifest, .svg, .xml, .csv, .md,
// .vtt, .srt); se saltan los *.map (llevan el código fuente original) y los binarios.
// Uso: node scripts/check-steam-bundle.mjs [dir=dist-steam]   (npm run check:steam). rc 0 = limpio, 1 = hay
// coincidencias (lista archivo:línea y la cadena) o faltan los textos es/ja, 2 = el directorio no existe o no tiene ningún archivo que mirar.
// Si una coincidencia es legítima (un texto de escena, p. ej.), se quita del bundle de Steam; no se excluye de aquí.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * Cadenas prohibidas. `ci`: sin distinguir mayúsculas. `not`: lo que, justo detrás, hace que no cuente.
 * Única excepción documentada: «walletconnect» no cuenta si sigue «ed» (`ifWalletConnected`, el opcode del motor de
 * escenas que pregunta si hay cartera; en Steam siempre da «no»). El SDK (`@walletconnect/…`, `WalletConnectProvider`,
 * walletconnect.com) sí salta. Las ramas holder de las escenas van por su rama `steam` (S1b).
 */
export const NEEDLES = [
  { s: 'viem', ci: true },
  { s: 'walletconnect', ci: true, not: 'ed' },
  { s: '@reown', ci: true },
  { s: 'eth_requestAccounts', ci: false },
  { s: 'signMessage', ci: false },
  { s: '0x542b2B96', ci: true },
  { s: 'funtico', ci: true },
  { s: 'opensea', ci: true },
  // S1b: sin save-server (nube, leaderboard, telemetría) ni webs cripto
  { s: 'save-api', ci: true },
  { s: 'zerothetoken', ci: true },
  { s: 'adrianzero.com', ci: true },
  { s: 'sendBeacon', ci: false },
  // fix(steam): la portada y los créditos no dicen Web3 ni Base
  { s: 'Web3 Adventure', ci: true },
  { s: 'on Base', ci: false },
  { s: 'Base Chain', ci: false },
];
/** S1b: la API de QA (?qa=1) solo entra en el build de test (VITE_STEAM_QA=1), nunca en el que se publica. */
const FORBIDDEN_FILES = /QaApi/;
/** Los textos de la aventura en es/ja tienen que viajar: mínimo de letras propias del idioma en sus chunks. */
const CATALOGS = [
  { lang: 'es', file: /^es-.*\.js$/, letters: /[áéíóúñ¿¡]/gi, min: 1000 },
  { lang: 'ja', file: /^ja-.*\.js$/, letters: /[\u3040-\u30ff]/g, min: 1000 },
];
const EXTS = new Set(['.js', '.mjs', '.cjs', '.html', '.htm', '.css', '.json', '.txt', '.webmanifest', '.svg', '.xml',
  '.csv', '.md', '.vtt', '.srt']);
const CONTEXT = 50;

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile()) yield p;
  }
}

const dir = path.resolve(process.argv[2] ?? 'dist-steam');
let isDir = false;
try { isDir = statSync(dir).isDirectory(); } catch { /* no existe */ }
if (!isDir) {
  console.error(`check-steam-bundle: no existe el directorio ${dir}`);
  process.exit(2);
}

let scanned = 0;
const hits = [];
const letters = Object.fromEntries(CATALOGS.map((c) => [c.lang, 0]));
for (const file of walk(dir)) {
  if (FORBIDDEN_FILES.test(path.basename(file))) hits.push(`${path.relative(dir, file)}: archivo prohibido (API de QA en el build de Steam)`);
  if (file.endsWith('.map') || !EXTS.has(path.extname(file).toLowerCase())) continue;
  scanned++;
  const text = readFileSync(file, 'utf8');
  const lower = text.toLowerCase();
  for (const c of CATALOGS) if (c.file.test(path.basename(file))) letters[c.lang] += (text.match(c.letters) ?? []).length;
  for (const { s, ci, not } of NEEDLES) {
    const hay = ci ? lower : text;
    const needle = ci ? s.toLowerCase() : s;
    let at = hay.indexOf(needle);
    while (at >= 0) {
      if (not && lower.startsWith(not, at + needle.length)) { at = hay.indexOf(needle, at + needle.length); continue; }
      const ctx = text.slice(Math.max(0, at - CONTEXT), at + needle.length + CONTEXT).replace(/\s+/g, ' ');
      const line = text.slice(0, at).split('\n').length;
      hits.push(`${path.relative(dir, file)}:${line}: «${s}» …${ctx}…`);
      at = hay.indexOf(needle, at + needle.length);
    }
  }
}

if (scanned === 0) {
  console.error(`check-steam-bundle: ${dir} no tiene archivos de texto que mirar (¿falta el build?)`);
  process.exit(2);
}
for (const c of CATALOGS) {
  if (letters[c.lang] < c.min) hits.push(`catálogo ${c.lang}: faltan los textos de la aventura (${letters[c.lang]} letras propias, mínimo ${c.min})`);
}
if (hits.length) {
  const files = new Set(hits.map((h) => h.split(':')[0]));
  console.error(`check-steam-bundle: ${hits.length} coincidencia(s) en ${files.size} archivo(s) de ${dir}:`);
  for (const h of hits) console.error(`  ${h}`);
  process.exit(1);
}
console.log(`check-steam-bundle: limpio (${scanned} archivos mirados en ${dir})`);
