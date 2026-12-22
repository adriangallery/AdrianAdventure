// F5.1e (plan FUNTICO_ADVENTURE): subconjunto de la fuente japonesa (F10.2: común; movido de scripts/funtico/).
//
// DotGothic16-Regular.ttf (2 MB, OFL 1.1) es la FUENTE: se queda en el repo pero el build carga solo
// src/i18n/fonts/DotGothic16-subset.woff2, con los glifos que el build puede pintar en japonés:
//   - valores de src/i18n/adventure/ja.json (catálogo de la aventura);
//   - valores de src/funtico/i18n/locales/ja.json (UI del build funtico);
//   - valores de src/funtico/i18n/triage/ja.json (textos de la carrera de Triage, F5.1f);
//   - `ja` de src/funtico/i18n/clean.json (textos sin marca cripto, F12.8b);
//   - literales no ASCII de src/i18n/sentence.ts (plantillas de frase) y jaWrap.ts (kinsoku);
//   - un conjunto fijo (FIXED): ASCII imprimible, Latin-1 (¿¡, vocales acentuadas), puntuación general, flechas y
//     símbolos del juego, puntuación japonesa U+3000–303F, hiragana y katakana U+3040–30FF y ancho completo U+FF00–FFEF.
// Al lado escribe DotGothic16-subset.chars.txt: los caracteres que de verdad tiene el woff2 (leídos de su cmap),
// ordenados por punto de código, para comprobar sin fonttools.
//
// Preparar fonttools (una vez, FUERA del repo; no va en package.json):
//   python3 -m venv /var/tmp/funtico/venv-fonttools
//   /var/tmp/funtico/venv-fonttools/bin/pip install fonttools brotli
// Uso:
//   PYFTSUBSET=/var/tmp/funtico/venv-fonttools/bin/pyftsubset node scripts/i18n/font-subset.mjs
//   node scripts/i18n/font-subset.mjs --pyftsubset=/ruta/a/pyftsubset
//   node scripts/i18n/font-subset.mjs --check   (solo Node: rc 1 si el catálogo, la UI o las plantillas piden un
//                                                  carácter que no está en el .chars.txt; hay que regenerar)
// El python que lee el cmap es el del mismo bin/ que pyftsubset (o $PYTHON).
import { readFileSync, writeFileSync, statSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const I18N = path.join(ROOT, 'src/i18n');
// F10.2: los textos del lobby y de Triage siguen en src/funtico/i18n (solo los pinta el build Funtico)
const FUNTICO_I18N = path.join(ROOT, 'src/funtico/i18n');
export const SRC_TTF = path.join(I18N, 'fonts/DotGothic16-Regular.ttf');
export const OUT_WOFF2 = path.join(I18N, 'fonts/DotGothic16-subset.woff2');
export const OUT_CHARS = path.join(I18N, 'fonts/DotGothic16-subset.chars.txt');

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCodePoint(a + i)).join('');
/** Conjunto fijo: lo que puede salir aunque hoy no esté en ningún texto (nombres propios, números, símbolos). */
export const FIXED = [
  range(0x20, 0x7e), // ASCII imprimible
  range(0xa0, 0xff), // Latin-1: ¡ « » ¿ × ÷ y vocales acentuadas
  range(0x2010, 0x2027), // – — ‘ ’ “ ” • … ‥
  range(0x2030, 0x203b), // ‰ ′ ″ ‹ › ※
  '€™', range(0x2190, 0x2199), // flechas ← ↑ → ↓
  '■□▲△▶▷▼▽◀◁◆◇○◎●★☆♪♫✓✔✕✖',
  range(0x3000, 0x303f), // puntuación japonesa
  range(0x3040, 0x30ff), // hiragana y katakana
  range(0xff00, 0xffef), // formas de ancho completo y medio ancho
].join('');

const isPaintable = (c) => { const cp = c.codePointAt(0); return cp >= 0x20 && !(cp >= 0x7f && cp < 0xa0); };

function jsonValues(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => jsonValues(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!k.startsWith('_')) jsonValues(x, out);
  return out;
}

/** Literales no ASCII de un .ts (sin comentarios: los comentarios en castellano no se pintan). */
function tsNonAscii(file) {
  const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
  return [...code].filter((c) => c.codePointAt(0) > 0x7f).join('');
}

/** Caracteres que hoy pide el build en japonés (sin el conjunto fijo), por origen. */
export function requiredBySource() {
  const j = (dir, p) => JSON.parse(readFileSync(path.join(dir, p), 'utf8'));
  return {
    'adventure/ja.json': jsonValues(j(I18N, 'adventure/ja.json')).join(''),
    'locales/ja.json': jsonValues(j(FUNTICO_I18N, 'locales/ja.json')).join(''),
    'triage/ja.json': jsonValues(j(FUNTICO_I18N, 'triage/ja.json')).join(''),
    'clean.json': Object.values(j(FUNTICO_I18N, 'clean.json').strings).map((s) => s.ja).join(''),
    'sentence.ts': tsNonAscii(path.join(I18N, 'sentence.ts')),
    'jaWrap.ts': tsNonAscii(path.join(I18N, 'jaWrap.ts')),
  };
}

const sortChars = (s) => [...new Set([...s].filter(isPaintable))].sort((a, b) => a.codePointAt(0) - b.codePointAt(0));

export function readSubsetChars(file = OUT_CHARS) {
  return new Set([...readFileSync(file, 'utf8').replace(/\n$/, '')]);
}

/** Caracteres pedidos que faltan en el .chars.txt: { char, cp, from }[]. */
export function missing(chars = readSubsetChars()) {
  const out = [];
  for (const [from, s] of Object.entries(requiredBySource())) {
    for (const c of sortChars(s)) if (c !== ' ' && !chars.has(c) && !out.some((m) => m.char === c)) out.push({ char: c, cp: `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`, from });
  }
  return out;
}

function arg(name) {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : undefined;
}

function build() {
  const pyft = arg('pyftsubset') || process.env.PYFTSUBSET;
  if (!pyft || !existsSync(pyft)) {
    console.error('falta pyftsubset: PYFTSUBSET=/var/tmp/funtico/venv-fonttools/bin/pyftsubset (ver cabecera del script)');
    process.exit(2);
  }
  const python = process.env.PYTHON || path.join(path.dirname(pyft), 'python');
  const want = sortChars(FIXED + Object.values(requiredBySource()).join(''));
  const tmp = mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'font-subset-'));
  try {
    const textFile = path.join(tmp, 'text.txt');
    writeFileSync(textFile, want.join(''));
    const r = spawnSync(pyft, [SRC_TTF, `--text-file=${textFile}`, '--flavor=woff2', `--output-file=${OUT_WOFF2}`,
      '--layout-features=*', '--no-hinting', '--desubroutinize', '--name-IDs=*', '--name-legacy', '--name-languages=*',
      '--notdef-outline'], { encoding: 'utf8' });
    if (r.status !== 0) { console.error(r.stderr || r.stdout); process.exit(1); }
    // cmap del resultado: lo que de verdad hay (DotGothic16 no tiene todo el conjunto fijo)
    const py = 'import sys\nfrom fontTools.ttLib import TTFont\nprint(" ".join(str(c) for c in sorted(TTFont(sys.argv[1]).getBestCmap())))';
    const c = spawnSync(python, ['-I', '-c', py, OUT_WOFF2], { encoding: 'utf8' });
    if (c.status !== 0) { console.error(c.stderr); process.exit(1); }
    const have = c.stdout.trim().split(/\s+/).map(Number).filter((cp) => isPaintable(String.fromCodePoint(cp)));
    writeFileSync(OUT_CHARS, have.map((cp) => String.fromCodePoint(cp)).join('') + '\n');
    const haveSet = new Set(have);
    const absent = want.filter((ch) => !haveSet.has(ch.codePointAt(0)));
    const kb = (statSync(OUT_WOFF2).size / 1024).toFixed(1);
    console.log(`${path.relative(ROOT, OUT_WOFF2)}: ${kb} KB, ${have.length} caracteres (pedidos ${want.length}; sin glifo en DotGothic16: ${absent.length})`);
    const m = missing();
    if (m.length) { console.error(`AVISO: el texto pide ${m.length} caracteres que DotGothic16 no tiene: ${m.map((x) => `${x.char} ${x.cp} (${x.from})`).join(', ')}`); }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

function check() {
  if (!existsSync(OUT_CHARS)) { console.error(`falta ${path.relative(ROOT, OUT_CHARS)}: regenera el subconjunto`); process.exit(1); }
  const m = missing();
  if (m.length) {
    console.error(`subconjunto desfasado: ${m.length} caracteres pedidos sin glifo en DotGothic16-subset.woff2:`);
    for (const x of m.slice(0, 40)) console.error(`  ${x.char} ${x.cp} (${x.from})`);
    console.error('regenera: PYFTSUBSET=/var/tmp/funtico/venv-fonttools/bin/pyftsubset node scripts/i18n/font-subset.mjs');
    process.exit(1);
  }
  console.log(`subconjunto al día: ${readSubsetChars().size} caracteres, todo lo pedido está`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) check();
  else build();
}
