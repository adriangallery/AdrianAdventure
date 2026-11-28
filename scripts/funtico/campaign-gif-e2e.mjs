// F3.2c (plan FUNTICO_ADVENTURE): fotogramas para el GIF de la Campaign en vertical (390x844) y en horizontal (844x390).
// Un tramo corto del capítulo 1 (~25 s): mapa de campaña → toque real en CASE 1 → apertura → LOOK al buzón (bocadillo)
// → LOOK/USE/PICK a la luz del porche (coge la mitad A de la nota: entra en el inventario) → en vertical, giro a
// horizontal y vuelta → el panel con el inventario.
// Como triage-e2e --gif: los fotogramas se sacan DENTRO de la página con `renderer.snapshot` cada FRAME_MS (ni
// page.screenshot concurrente, que pisa los toques, ni screencast de CDP, que pierde el principio). Cada fotograma se
// dibuja en un lienzo del tamaño inicial (1x, con bandas si se ha girado) para que todos midan lo mismo. Al cambiar de
// página (mapa → expediente) se vuelcan los de la primera y se sigue numerando. Nota: el móvil de Dex es HTML y no sale
// en `renderer.snapshot` (por eso no se abre aquí).
// Uso: GIF_DIR=/var/tmp/funtico/f3-2c/gif/frames BASE_URL=http://127.0.0.1:4175 node scripts/funtico/campaign-gif-e2e.mjs
// (lo monta scripts/funtico/campaign-gif.sh). No es puerta de CI: sale con 1 si algo falla, el paso es continue-on-error.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchBrowser } from '../lib/browser.mjs';
import { callQa, chapter1Route } from './lib/campaign-route.mjs';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const GIF_DIR = process.env.GIF_DIR || '/var/tmp/funtico/f3-2c/gif/frames';
const FRAME_MS = 250;
const SIZES = (process.env.ONLY || '390x844,844x390').split(',');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
const route = chapter1Route();

const parse = (s) => { const [width, height] = s.split('x').map(Number); return { width, height }; };
const vp = (s) => ({ ...parse(s), deviceScaleFactor: 2, isMobile: true, hasTouch: true });

/** Empieza a guardar fotogramas en la página (la Phaser.Game del expediente o la del mapa) a W×H fijos. */
async function startFrames(page, W, H) {
  await page.evaluate((every, W, H) => {
    const g = window.__game ?? window.__funtico.game;
    const store = (window.__gifFrames = []);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const c2 = cv.getContext('2d');
    window.__gifTimer = setInterval(() => {
      if (store.length >= 400) return;
      g.renderer.snapshot((img) => {
        if (!img || !img.width) return;
        c2.fillStyle = '#06060c';
        c2.fillRect(0, 0, W, H);
        const k = Math.min(W / img.width, H / img.height);
        const w = img.width * k; const h = img.height * k;
        c2.imageSmoothingEnabled = true;
        c2.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
        store.push(cv.toDataURL('image/png'));
      });
    }, every);
  }, FRAME_MS, W, H);
}

/** Para y vuelca los fotogramas a `dir` a partir del número `from`; devuelve el siguiente número. */
async function flushFrames(page, dir, from) {
  const total = await page.evaluate(() => { clearInterval(window.__gifTimer); return window.__gifFrames?.length ?? 0; });
  for (let n = 0; n < total; n++) {
    const url = await page.evaluate((k) => window.__gifFrames[k], n);
    await writeFile(path.join(dir, `f${String(from + n).padStart(4, '0')}.png`), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  }
  await page.evaluate(() => { window.__gifFrames = []; });
  return from + total;
}

const mapBounds = () => window.__funtico?.campaign?.map?.uiBounds() ?? [];

/** Acción con el texto abierto `hold` ms (se ve el bocadillo en el GIF). */
const act = (page, verb, target, hold = 2200) => callQa(page, { do: 'act', verb, target, holdTextMs: hold });

async function run(browser, size) {
  const dir = path.join(GIF_DIR, size);
  await mkdir(dir, { recursive: true });
  const { width: W, height: H } = parse(size);
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (err) => problems.push(`[${size}] error de página: ${err.message.split('\n')[0]}`));
  await page.setViewport(vp(size));
  // 1. Mapa de campaña (almacenamiento limpio: CASE 1 abierto)
  await page.goto(`${BASE}/index.html?view=campaign&mock=1&qa=1&howto=0`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${BASE}/index.html?view=campaign&mock=1&qa=1&howto=0`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready() === true, { timeout: 60_000, polling: 200 });
  await sleep(300);
  await startFrames(page, W, H);
  await sleep(2500);
  let next = await flushFrames(page, dir, 1);
  const b = (await page.evaluate(mapBounds)).find((x) => x.id === 'case-1');
  if (!b) throw new Error('sin CASE 1 en el mapa');
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 120_000 }),
    page.touchscreen.tap(Math.round(b.x + b.w / 2), Math.round(b.y + b.h / 2)),
  ]);
  // 2. Expediente: se graba desde que hay juego (la carga, la apertura y el tramo)
  await page.waitForFunction(() => !!window.__game?.renderer, { timeout: 120_000, polling: 100 });
  await startFrames(page, W, H);
  await page.waitForFunction(() => !!window.__qa && !!window.__funtico?.metrics, { timeout: 120_000, polling: 250 });
  await callQa(page, route.steps[0]); // espera la primera escena y deja correr la apertura
  await sleep(600);
  await act(page, 'LOOK', 'hs_mailbox', 2600);
  await act(page, 'LOOK', 'hs_porch_light', 1800);
  await act(page, 'USE', 'hs_porch_light', 1500);
  await act(page, 'PICK', 'hs_porch_light', 1800);
  const inv = await page.evaluate(() => window.__qa.state().inventory);
  if (!inv.includes('note_half_a')) problems.push(`[${size}] tras PICK no está note_half_a en el inventario (${inv.join(',')})`);
  await page.evaluate(() => window.__qa.dismissAll());
  await sleep(1200); // el panel con la nota en el inventario
  if (size === '390x844') {
    await page.setViewport(vp('844x390'));
    await sleep(2200);
    await page.setViewport(vp('390x844'));
    await sleep(1800);
  }
  next = await flushFrames(page, dir, next);
  await ctx.close();
  console.log(`[${size}] ${next - 1} fotogramas en ${dir}`);
}

const browser = await launchBrowser({
  engine: 'chromium',
  puppeteerOpts: { headless: true, protocolTimeout: 600_000, args: ['--no-sandbox', '--disable-3d-apis', '--disable-webgl', '--autoplay-policy=no-user-gesture-required'] },
});
try {
  for (const size of SIZES) {
    try { await run(browser, size); } catch (err) { problems.push(`[${size}] ${String(err.message ?? err).split('\n')[0]}`); }
  }
} finally {
  await browser.close();
}
for (const p of problems) console.log(`FALLO ${p}`);
process.exit(problems.length ? 1 : 0);
