// F1.3 (plan FUNTICO_ADVENTURE): capturas para la revisión visual del lobby y de Triage (simulado, ?mock=1).
// En 390x844 y 844x390 (deviceScaleFactor 2, táctil): How to play (3 pasos), lobby, Hall of Fame GLOBAL y MONTHLY,
// Mis resultados (TRIAGE y CAMPAIGN), Ajustes, inicio de la carrera, SAMPLE, SYMPTOM, RELAPSE, feedback de fallo y de
// acierto (captura justo tras el toque) y resultado. Además lobby y resultado en `?lang=es` y `?lang=ja` (vertical).
// Junto a cada captura, <nombre>.json con los uiBounds() de la pantalla (medidas en px CSS).
// Uso: BASE_URL=https://funtico-adventure.adrianzero.com SHOTS=/var/tmp/funtico/f1-3/antes node scripts/funtico/visual-review.mjs
//      (sin BASE_URL sirve dist-funtico/). Variables: ONLY=390x844 (tamaños), LANGS=es,ja ('' = ninguno).
import http from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const ROOT = path.resolve('dist-funtico');
const SHOTS = process.env.SHOTS || '/var/tmp/funtico/f1-3/shots';
const SIZES = (process.env.ONLY || '390x844,844x390').split(',').filter(Boolean);
const LANGS = (process.env.LANGS ?? 'es,ja').split(',').filter(Boolean);
const SEED = process.env.SEED || 'e2e-f1.2';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.txt': 'text/plain', '.svg': 'image/svg+xml' };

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
console.log(`Capturas contra ${BASE} en ${SHOTS}`);

const browser = await puppeteer.launch({ headless: true, timeout: 120000, protocolTimeout: 120000, args: ['--no-sandbox', '--lang=en-US', '--disable-3d-apis', '--disable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const parse = (s) => { const [w, h] = s.split('x').map(Number); return { width: w, height: h }; };
const vp = (s) => ({ ...parse(s), deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const screenB = () => window.__funtico?.screen?.uiBounds() ?? [];
const menuB = () => window.__funtico?.menu?.uiBounds() ?? [];
const triB = () => window.__funtico?.triage?.uiBounds() ?? [];
const resB = () => window.__funtico?.result?.uiBounds() ?? [];
const problems = [];

async function shot(p, name, getter) {
  const file = path.join(SHOTS, `${p.tag}-${name}`);
  await p.page.screenshot({ path: `${file}.png` });
  if (getter) {
    const b = await p.page.evaluate(getter).catch(() => []);
    await writeFile(`${file}.json`, JSON.stringify(b, null, 1));
    const { width, height } = parse(p.size);
    for (const x of b) {
      if (x.x < -1 || x.y < -1 || x.x + x.w > width + 1 || x.y + x.h > height + 1) problems.push(`${p.tag}-${name}: «${x.id}» fuera (${Math.round(x.x)},${Math.round(x.y)} ${Math.round(x.w)}x${Math.round(x.h)})`);
      if (x.kind === 'button' && (x.w < 44 || x.h < 44)) problems.push(`${p.tag}-${name}: botón «${x.id}» ${Math.round(x.w)}x${Math.round(x.h)}`);
      if (x.fontPx && x.fontPx < 12) problems.push(`${p.tag}-${name}: «${x.id}» texto ${x.fontPx} px`);
    }
  }
  console.log(`  ${p.tag}-${name}`);
}
async function tap(p, getter, id) {
  const b = (await p.page.evaluate(getter)).find((x) => x.id === id);
  if (!b) throw new Error(`[${p.tag}] no encuentro «${id}»`);
  await p.page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(200);
}
const onScreen = (p, n) => p.page.waitForFunction((k) => window.__funtico?.screen?.name === k && window.__funtico.screen.scene.sys.isActive(), { timeout: 15000, polling: 100 }, n);
const onLobby = (p) => p.page.waitForFunction(() => window.__funtico?.menu?.scene?.sys.isActive() && !window.__funtico?.screen && window.__funtico.menu.uiBounds().some((b) => b.id === 'bar-user'), { timeout: 15000, polling: 100 });

async function open(size, tag, query) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`${tag}: error de página ${e.message.slice(0, 200)}`));
  // Navegador en inglés (el idioma sale de navigator.languages si no hay ?lang= ni uno guardado)
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'language', { get: () => 'en-US' });
    Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
  });
  await page.setViewport(vp(size));
  await page.goto(`${BASE}/?mock=1${query}`, { waitUntil: 'load' });
  return { ctx, page, size, tag };
}

async function dragX(p, x0, x1, y) {
  await p.page.touchscreen.touchStart(x0, y);
  for (let i = 1; i <= 8; i++) { await p.page.touchscreen.touchMove(x0 + ((x1 - x0) * i) / 8, y); await sleep(16); }
  await p.page.touchscreen.touchEnd();
}
const tstate = (p) => p.page.evaluate(() => window.__funtico?.triage?.state() ?? null);
async function bringIntoView(p, xPct, yPct) {
  for (let k = 0; k < 8; k++) {
    const s = await p.page.evaluate((x, y) => window.__funtico.triage.worldToScreen(x, y), xPct, yPct);
    const v = (await tstate(p)).view;
    if (s.visible && s.x > v.x + 24 && s.x < v.x + v.w - 24) return s;
    const want = Math.max(-v.w * 0.8, Math.min(v.w * 0.8, v.x + v.w / 2 - s.x));
    const x0 = want < 0 ? v.x + v.w * 0.9 : v.x + v.w * 0.1;
    await dragX(p, x0, x0 + want, v.y + v.h * 0.5);
    await sleep(450);
  }
  return p.page.evaluate((x, y) => window.__funtico.triage.worldToScreen(x, y), xPct, yPct);
}

/** Del lobby (tarjeta TRIAGE + PLAY) a la pantalla de resultado, con capturas si `full`. */
async function race(p, full) {
  await tap(p, menuB, 'card-triage');
  await sleep(300);
  await tap(p, menuB, 'play');
  await p.page.waitForFunction(() => window.__funtico?.game?.scene.isActive('TriageScene') && window.__funtico?.triage, { timeout: 30000, polling: 50 });
  if (full) { await sleep(120); await shot(p, '07-inicio', triB); }
  await p.page.waitForFunction(() => window.__funtico.triage.state()?.ready, { timeout: 60000, polling: 100 });
  const run = await p.page.evaluate(() => window.__funtico.triage.run);
  const seen = new Set();
  let missDone = false, hitDone = false;
  for (let i = 0; i < run.stations.length; i++) {
    await p.page.waitForFunction((k) => { const s = window.__funtico?.triage?.state(); return !s || s.finished || (s.ready && s.index === k); }, { timeout: 15000, polling: 50 }, i);
    const s0 = await tstate(p);
    if (!s0 || s0.finished) break;
    await sleep(400);
    const st = run.stations[i];
    if (full && !seen.has(st.kind)) { seen.add(st.kind); await shot(p, `${{ sample: '08', symptom: '09', relapse: '10' }[st.kind]}-${st.kind}`, triB); }
    if (st.kind === 'relapse') {
      await tap(p, triB, `option-${st.correct}`);
    } else {
      const cx = st.bounds.x + st.bounds.w / 2, cy = st.bounds.y + st.bounds.h / 2;
      if (full && !missDone) {
        missDone = true;
        const mx = cx > 50 ? Math.max(0.5, st.bounds.x - 6) : Math.min(99.5, st.bounds.x + st.bounds.w + 6);
        const m = await bringIntoView(p, mx, cy);
        await p.page.touchscreen.tap(m.x, m.y);
        await sleep(90);
        await shot(p, '11-fallo', triB);
        await sleep(500);
      }
      const t = await bringIntoView(p, cx, cy);
      await p.page.touchscreen.tap(t.x, t.y);
      if (full && !hitDone) { hitDone = true; await sleep(90); await shot(p, '12-acierto', triB); }
    }
    await p.page.waitForFunction((k) => { const x = window.__funtico?.triage?.state(); return !x || x.finished || x.index > k; }, { timeout: 5000, polling: 50 }, i).catch(() => {});
  }
  await p.page.waitForFunction(() => window.__funtico?.result?.submitted, { timeout: 20000 });
  await sleep(1500);
}

async function full(size) {
  console.log(`\n== ${size} ==`);
  const p = await open(size, size, '');
  await onScreen(p, 'howto');
  await sleep(400);
  await shot(p, '01-howto-1', screenB);
  await tap(p, screenB, 'next'); await sleep(400); await shot(p, '01-howto-2', screenB);
  await tap(p, screenB, 'next'); await sleep(400); await shot(p, '01-howto-3', screenB);
  await tap(p, screenB, 'done');
  await onLobby(p); await sleep(500);
  await shot(p, '02-lobby', menuB);
  await tap(p, menuB, 'card-campaign'); await sleep(400);
  await shot(p, '02-lobby-campaign', menuB);
  await tap(p, menuB, 'card-triage'); await sleep(300);
  await tap(p, menuB, 'bar-hof');
  await onScreen(p, 'hof');
  await p.page.waitForFunction(() => window.__funtico.screen.loaded(), { timeout: 10000 }); await sleep(300);
  await shot(p, '03-hof-global', screenB);
  await tap(p, screenB, 'tab-monthly');
  await p.page.waitForFunction(() => window.__funtico.screen.loaded() && window.__funtico.screen.period() === 'monthly', { timeout: 10000 }); await sleep(300);
  await shot(p, '04-hof-monthly', screenB);
  await tap(p, screenB, 'bar-back'); await onLobby(p);
  await tap(p, menuB, 'bar-results'); await onScreen(p, 'results'); await sleep(300);
  await shot(p, '05-results-triage', screenB);
  await tap(p, screenB, 'tab-campaign'); await sleep(300);
  await shot(p, '05-results-campaign', screenB);
  await tap(p, screenB, 'bar-back'); await onLobby(p);
  await tap(p, menuB, 'bar-settings'); await onScreen(p, 'settings'); await sleep(300);
  await shot(p, '06-settings', screenB);
  await tap(p, screenB, 'close'); await onLobby(p); await sleep(300);
  await race(p, true);
  await shot(p, '13-result', resB);
  // Resultado con la marca ya en el historial: Mis resultados con una fila
  await p.ctx.close();
}

// F5.1f: LANG_SIZES=390x844,844x390 (por defecto solo vertical) y LANG_RACE=1 para capturar también inicio, SAMPLE,
// SYMPTOM, RELAPSE, fallo y acierto en el idioma (frases del catálogo traducidas).
const LANG_SIZES = (process.env.LANG_SIZES || '390x844').split(',').filter(Boolean);
async function lang(l, size = '390x844') {
  console.log(`\n== ${size} lang=${l} ==`);
  const p = await open(size, `${size}-${l}`, `&howto=0&lang=${l}&seed=${SEED}`);
  await onLobby(p); await sleep(600);
  await shot(p, '02-lobby', menuB);
  await race(p, process.env.LANG_RACE === '1');
  await shot(p, '13-result', resB);
  await p.ctx.close();
}

try {
  for (const s of SIZES) { try { await full(s); } catch (e) { problems.push(`${s}: excepción ${(e.stack || e.message).slice(0, 400)}`); } }
  for (const l of LANGS) for (const sz of LANG_SIZES) { try { await lang(l, sz); } catch (e) { problems.push(`${l}: excepción ${(e.stack || e.message).slice(0, 400)}`); } }
} finally {
  await browser.close();
  server?.close();
}
console.log(problems.length ? `\nAvisos (${problems.length}):\n${problems.join('\n')}` : '\nSin avisos de medidas');
