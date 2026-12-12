// F1.6 (plan FUNTICO_ADVENTURE): ¿cabe la frase de SYMPTOM en la tarjeta de Triage? Para cada tamaño (844x390 y
// 390x844) y cada idioma (en, es, ja) abre una carrera simulada (?mock=1) con una semilla cuya primera estación es
// SYMPTOM y pinta en su tarjeta, una a una, TODAS las redacciones del catálogo (302 desde F8.1) con el gancho
// `__funtico.triage.previewPhrase` (solo pintado: el modelo no cambia). Falla (rc 1) si alguna se sale de la tarjeta
// ('card' en uiBounds) o baja de 14 px. Guarda la captura y los uiBounds del peor caso (el que más alto ocupa en
// proporción a la tarjeta) y de la frase más larga de cada tamaño e idioma en SHOTS.
// Uso: SHOTS=/var/tmp/funtico/f1-6 node scripts/funtico/card-fit.mjs   (sin BASE_URL sirve dist-funtico/)
//      BASE_URL=https://… para medir otro despliegue; ONLY=844x390 (tamaños), LANGS=en,es,ja.
import http from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const ROOT = path.resolve('dist-funtico');
const SHOTS = process.env.SHOTS || '/var/tmp/funtico/f1-6';
const SIZES = (process.env.ONLY || '844x390,390x844').split(',').filter(Boolean);
const LANGS = (process.env.LANGS || 'en,es,ja').split(',').filter(Boolean);
const MIN_PX = 14;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.txt': 'text/plain', '.svg': 'image/svg+xml' };

// Todas las redacciones de SYMPTOM del catálogo (clave inglesa; el juego las traduce al pintar)
const catalog = JSON.parse(readFileSync(path.resolve('src/funtico/triage/catalog.json'), 'utf8'));
const PHRASES = [];
for (const t of catalog.targets) {
  const alts = Array.isArray(t.phrases) && t.phrases.length ? t.phrases : [{ text: t.phrase }];
  alts.forEach((p, i) => PHRASES.push({ id: `${t.id}#${i}`, en: p.text }));
}

let server = null;
let BASE = process.env.BASE_URL;
if (!BASE) {
  if (!existsSync(path.join(ROOT, 'index.html'))) { console.error('falta dist-funtico/index.html'); process.exit(2); }
  server = http.createServer(async (req, res) => {
    const u = decodeURIComponent((req.url || '/').split('?')[0]);
    const f = path.join(ROOT, u === '/' ? 'index.html' : u);
    if (!f.startsWith(ROOT)) { res.statusCode = 403; res.end(); return; }
    try {
      const body = await readFile(f).catch((e) => (u.startsWith('/assets/') ? readFile(path.join(path.resolve('.'), u)) : Promise.reject(e)));
      res.setHeader('Content-Type', TYPES[path.extname(f)] || 'application/octet-stream');
      res.end(body);
    } catch { res.statusCode = 404; res.end('not found'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
}
await mkdir(SHOTS, { recursive: true });
console.log(`Tarjeta de SYMPTOM contra ${BASE}: ${PHRASES.length} redacciones, capturas en ${SHOTS}`);

const browser = await puppeteer.launch({ headless: true, timeout: 120000, protocolTimeout: 120000, args: ['--no-sandbox', '--lang=en-US', '--disable-3d-apis', '--disable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const problems = [];
const menuB = () => window.__funtico?.menu?.uiBounds() ?? [];

async function tap(page, id) {
  const b = (await page.evaluate(menuB)).find((x) => x.id === id);
  if (!b) throw new Error(`no encuentro «${id}»`);
  await page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(250);
}

/** Abre una carrera en `size`/`lang` cuya estación mostrada sea SYMPTOM (prueba semillas hasta dar con una). */
async function openSymptom(size, lang) {
  const [width, height] = size.split('x').map(Number);
  for (let k = 0; k < 12; k++) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    page.on('pageerror', (e) => problems.push(`${size}-${lang}: error de página ${e.message.slice(0, 200)}`));
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'language', { get: () => 'en-US' });
      Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
    });
    await page.setViewport({ width, height, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.goto(`${BASE}/?mock=1&howto=0&lang=${lang}&seed=card-fit-${k}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__funtico?.menu?.scene?.sys.isActive() && !window.__funtico?.screen && window.__funtico.menu.uiBounds().some((b) => b.id === 'bar-user'), { timeout: 30000, polling: 100 });
    await sleep(400);
    await tap(page, 'card-triage');
    await tap(page, 'play');
    await page.waitForFunction(() => window.__funtico?.triage?.state()?.ready, { timeout: 60000, polling: 100 });
    if ((await page.evaluate(() => window.__funtico.triage.state().kind)) === 'symptom') return { ctx, page, width, height };
    await ctx.close();
  }
  throw new Error(`${size}-${lang}: ninguna semilla empieza en SYMPTOM`);
}

async function measure(size, lang) {
  const { ctx, page, width, height } = await openSymptom(size, lang);
  try {
    // Todas las frases, una a una, en la misma página (el pintado es síncrono: uiBounds() ya mide la nueva)
    const rows = await page.evaluate((phrases) => {
      const tri = window.__funtico.triage;
      return phrases.map((p) => {
        if (!tri.previewPhrase(p.en)) return { ...p, err: 'previewPhrase rechazada' };
        const b = tri.uiBounds();
        const card = b.find((x) => x.id === 'card');
        const txt = b.find((x) => x.id === 'card-text');
        if (!card || !txt) return { ...p, err: 'sin card/card-text' };
        return { ...p, chars: [...txt.text].length - 2, px: txt.fontPx, over: Math.max(txt.y + txt.h - (card.y + card.h), txt.x + txt.w - (card.x + card.w), card.y - txt.y, card.x - txt.x), fill: (txt.y + txt.h - card.y) / card.h, card, txt: { x: txt.x, y: txt.y, w: txt.w, h: txt.h } };
      });
    }, PHRASES);
    for (const r of rows) {
      if (r.err) { problems.push(`${size}-${lang} ${r.id}: ${r.err}`); continue; }
      if (r.over > 0.5) problems.push(`${size}-${lang} ${r.id}: se sale ${r.over.toFixed(1)} px (${r.chars} car., ${r.px} px)`);
      if (r.px < MIN_PX) problems.push(`${size}-${lang} ${r.id}: ${r.px} px < ${MIN_PX}`);
      if (r.card.x < 0 || r.card.y < 0 || r.card.x + r.card.w > width + 1 || r.card.y + r.card.h > height + 1) problems.push(`${size}-${lang} ${r.id}: tarjeta fuera de pantalla`);
    }
    const ok = rows.filter((r) => !r.err);
    const worst = ok.reduce((a, r) => (r.fill > a.fill ? r : a), ok[0]);
    const longest = ok.reduce((a, r) => (r.chars > a.chars ? r : a), ok[0]);
    const minPx = Math.min(...ok.map((r) => r.px));
    // Capturas del caso que más llena la tarjeta y de la frase más larga
    for (const [tag, r] of [['peor', worst], ['larga', longest]]) {
      await page.evaluate((en) => window.__funtico.triage.previewPhrase(en), r.en);
      await sleep(300);
      const file = path.join(SHOTS, `${size}-${lang}-symptom-${tag}`);
      await page.screenshot({ path: `${file}.png` });
      await writeFile(`${file}.json`, JSON.stringify({ phrase: r, bounds: await page.evaluate(() => window.__funtico.triage.uiBounds()) }, null, 1));
    }
    console.log(`  ${size} ${lang}: peor ${worst.id} (${worst.chars} car., ${worst.px} px, llena ${(worst.fill * 100).toFixed(0)} %) · más larga ${longest.id} (${longest.chars} car., ${longest.px} px) · mínimo ${minPx} px · ${ok.filter((r) => r.over > 0.5).length} fuera`);
  } finally {
    await ctx.close();
  }
}

try {
  for (const s of SIZES) for (const l of LANGS) {
    try { await measure(s, l); } catch (e) { problems.push(`${s}-${l}: excepción ${(e.stack || e.message).slice(0, 400)}`); }
  }
} finally {
  await browser.close();
  server?.close();
}
if (problems.length) {
  console.log(`\nFALLA (${problems.length}):\n${problems.slice(0, 40).join('\n')}`);
  process.exit(1);
}
console.log('\nOK: todas las frases de SYMPTOM caben en la tarjeta (≥ 14 px)');
