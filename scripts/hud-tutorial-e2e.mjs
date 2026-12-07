#!/usr/bin/env node
// F10.5b (plan FUNTICO_ADVENTURE): e2e del tutorial de los iconos del HUD con Dex (común a los dos builds).
//
//   npm run build && node scripts/hud-tutorial-e2e.mjs                  (juego normal, dist/)
//   npm run build:funtico && TARGET=funtico node scripts/hud-tutorial-e2e.mjs   (Campaign, dist-funtico/)
//
// Por cada tamaño (390x844, 844x390) e idioma (en, es, ja): la primera vez sale el tutorial solo, recorre los tres
// iconos (la flecha apunta al icono del paso), el texto sale en su idioma, «No volver a mostrar» lo apunta y al recargar
// no vuelve a salir; Ajustes del disquete lo repite; la insignia del diario está mientras haya nota nueva y se va al
// abrirlo; pulsación larga en el icono enseña el tooltip. Con `?hudtutorial=1` (con navegador automatizado no sale solo).
// Variables: TARGET (normal|funtico), BASE_URL (build ya servido), SHOTS (capturas), ONLY, LANGS.
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const TARGET = process.env.TARGET || 'normal';
const ROOT = path.resolve(TARGET === 'funtico' ? 'dist-funtico' : 'dist');
const SHOTS = process.env.SHOTS || `/var/tmp/funtico/f10-5b/${TARGET}`;
const SIZES = (process.env.ONLY || '390x844,844x390').split(',');
const LANGS = (process.env.LANGS || 'en,es,ja').split(',');
const KEY = 'adrian_adventure_hud_tutorial_done';
const EXPECT = { en: ['SAVE', 'floppy'], es: ['GUARDAR', 'disquete'], ja: ['セーブ', 'フロッピー'] };
const NOTES_WORD = { en: 'NOTES', es: 'NOTAS', ja: 'メモ' };
const IGNORE = [/AudioContext/i, /autoplay/i, /favicon/i, /play\(\) request/i, /Failed to load resource/i, /net::ERR/i];

const failures = [];
const fail = (m) => { failures.push(m); console.log(`  FAIL ${m}`); };
const ok = (m) => console.log(`  ok   ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.txt': 'text/plain', '.svg': 'image/svg+xml', '.map': 'application/json' };
let server = null;
let BASE = process.env.BASE_URL;
if (!BASE) {
  if (!existsSync(path.join(ROOT, 'index.html'))) { console.error(`falta ${ROOT}/index.html (build)`); process.exit(2); }
  server = http.createServer(async (req, res) => {
    const u = decodeURIComponent((req.url || '/').split('?')[0]);
    const f = path.join(ROOT, u.endsWith('/') ? `${u}index.html` : u);
    if (!f.startsWith(ROOT)) { res.statusCode = 403; res.end(); return; }
    try {
      const body = await readFile(f);
      res.setHeader('Content-Type', TYPES[path.extname(f)] || 'application/octet-stream');
      res.end(body);
    } catch { res.statusCode = 404; res.end('not found'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
}
await mkdir(SHOTS, { recursive: true });
console.log(`Tutorial del HUD (${TARGET}) contra ${BASE}; capturas en ${SHOTS}`);

const url = (lang) => (TARGET === 'funtico'
  ? `${BASE}/campaign.html?chapter=1&hudtutorial=1&lang=${lang}`
  : `${BASE}/?qa=1&scene=outside&hudtutorial=1&lang=${lang}`);

const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-3d-apis', '--disable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const st = (page) => page.evaluate(() => window.__hudTutorial?.state() ?? null);
const ui = (page) => page.evaluate(() => {
  const s = window.__game?.scene?.getScene('UIScene');
  const j = s?.getJournal?.();
  return j ? { dot: j.dotVisible(), open: j.isOpen(), unseen: j.qaState().unseen } : null;
});
/** Coordenadas del juego → página (Scale.RESIZE: el canvas ocupa la ventana, pero se mide por si acaso). */
async function toPage(page, x, y) {
  return page.evaluate((x, y) => {
    const c = window.__game.canvas.getBoundingClientRect();
    return { x: c.left + (x * c.width) / window.__game.scale.width, y: c.top + (y * c.height) / window.__game.scale.height };
  }, x, y);
}
async function tapRect(page, r) {
  const p = await toPage(page, r.x + r.w / 2, r.y + r.h / 2);
  await page.touchscreen.tap(p.x, p.y);
}
async function waitFor(page, fn, ms, arg) {
  try { await page.waitForFunction(fn, { timeout: ms, polling: 150 }, arg); return true; } catch { return false; }
}

for (const size of SIZES) {
  const [width, height] = size.split('x').map(Number);
  for (const lang of LANGS) {
    const tag = `${TARGET} ${size} ${lang}`;
    console.log(`[${tag}]`);
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e?.message || e)));
    page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((r) => r.test(m.text()))) errors.push(m.text()); });
    await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.goto(url(lang), { waitUntil: 'domcontentloaded' });
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${size}-${lang}-${n}.png`) });

    // 1) sale solo la primera vez y recorre los 3 iconos
    if (!(await waitFor(page, () => window.__hudTutorial?.state().active, 90000))) {
      fail(`[${tag}] el tutorial no salió solo`);
      await shot('no-sale');
      await ctx.close();
      continue;
    }
    await sleep(500);
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const s = await st(page);
      ids.push(s.id);
      if (!s.target) fail(`[${tag}] paso ${i + 1}: sin rectángulo del icono`);
      else {
        const cx = s.target.x + s.target.w / 2;
        if (!s.arrow || Math.abs(s.arrow.x - cx) > 2 || s.arrow.y < s.target.y + s.target.h) fail(`[${tag}] paso ${i + 1}: la flecha (${JSON.stringify(s.arrow)}) no apunta al icono ${s.id} (${JSON.stringify(s.target)})`);
      }
      for (const b of [...s.bounds, ...s.buttons]) {
        if (b.x < -1 || b.y < -1 || b.x + b.w > width + 1 || b.y + b.h > height + 1) fail(`[${tag}] paso ${i + 1}: «${b.id}» fuera de la pantalla`);
        if (b.h !== undefined && s.buttons.includes(b) && (b.w < 44 || b.h < 44)) fail(`[${tag}] botón «${b.id}» < 44 px`);
      }
      if (i === 0) {
        const [title, word] = EXPECT[lang];
        if (s.title !== title || !s.text.includes(word)) fail(`[${tag}] texto sin traducir: «${s.title}» «${s.text}»`);
        else ok(`texto en ${lang}: «${s.text}»`);
      }
      if (i === 2 && !s.title.includes(NOTES_WORD[lang])) fail(`[${tag}] el paso de las notas no dice ${NOTES_WORD[lang]}`);
      await shot(`paso${i + 1}-${s.id}`);
      if (i < 2) {
        await tapRect(page, s.buttons.find((b) => b.id === 'next'));
        await waitFor(page, (n) => window.__hudTutorial.state().step === n, 3000, i + 1);
      }
    }
    if (ids.join(',') === 'save,badges,notes') ok('recorre disquete, trofeo y móvil'); else fail(`[${tag}] pasos ${ids.join(',')}`);

    // 2) «No volver a mostrar» lo apunta; al recargar no sale
    const s3 = await st(page);
    await tapRect(page, s3.buttons.find((b) => b.id === 'never'));
    await waitFor(page, () => !window.__hudTutorial.state().active, 3000);
    const stored = await page.evaluate((k) => localStorage.getItem(k), KEY);
    if (stored !== '1') fail(`[${tag}] «no volver a mostrar» no se guardó (${stored})`); else ok('«no volver a mostrar» guardado');

    // 3) insignia de nota nueva: está mientras hay algo sin ver y se va al abrir el diario
    let u = await ui(page);
    if (u && !u.dot) {
      // nota nueva sin ver (QA): apunta una en la partida viva; el refresco del diario (400 ms) enciende la insignia
      await page.evaluate(() => {
        const reg = window.__game.registry;
        const gs = reg.get('gameState');
        const j = gs.journal && typeof gs.journal === 'object' ? gs.journal : { notes: [], seen: [], hints: {}, calls: 0 };
        gs.journal = { ...j, notes: [...(j.notes || []), 'e2e_hud_note'] };
        reg.set('gameState', gs);
      });
      await sleep(900);
      u = await ui(page);
    }
    if (u?.dot) {
      ok(`insignia de nota nueva visible (${u.unseen} sin ver)`);
      await shot('insignia');
      await page.evaluate(() => window.__game.scene.getScene('UIScene').getJournal().open());
      await sleep(500);
      const v = await ui(page);
      if (v.dot) fail(`[${tag}] la insignia sigue al abrir el diario`); else ok('insignia se va al abrir el diario');
      await page.evaluate(() => window.__game.scene.getScene('UIScene').getJournal().close());
      await sleep(900);
      const w = await ui(page);
      if (w.dot) fail(`[${tag}] la insignia vuelve tras cerrar el diario`);
    } else fail(`[${tag}] no se vio la insignia de nota nueva (${JSON.stringify(u)})`);

    // 4) pulsación larga en el icono del móvil: tooltip sin abrir el diario
    const notesRect = await page.evaluate(() => window.__game.scene.getScene('UIScene').getJournal().iconBounds());
    if (notesRect) {
      const p = await toPage(page, notesRect.x + notesRect.w / 2, notesRect.y + notesRect.h / 2);
      const cdp = await page.createCDPSession();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
      await sleep(700);
      const tip = (await st(page)).tip;
      await shot('tooltip');
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(300);
      const opened = (await ui(page)).open;
      if (!tip || tip.id !== 'notes') fail(`[${tag}] la pulsación larga no enseñó el tooltip (${JSON.stringify(tip)})`); else ok(`tooltip «${tip.text}»`);
      if (opened) fail(`[${tag}] la pulsación larga abrió el diario`);
    }

    // 5) al recargar no vuelve a salir; desde Ajustes del disquete se repite
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitFor(page, () => window.__hudTutorial && window.__game?.scene?.isActive('UIScene'), 90000);
    await sleep(4000);
    if ((await st(page))?.active) fail(`[${tag}] volvió a salir tras «no volver a mostrar»`); else ok('no vuelve a salir al recargar');
    await waitFor(page, () => !!window.__game.scene.getScene('UIScene').saveButton?.iconBounds(), 20000);
    const saveRect = await page.evaluate(() => window.__game.scene.getScene('UIScene').saveButton.iconBounds());
    if (!saveRect) { fail(`[${tag}] sin icono del disquete tras recargar`); await ctx.close(); continue; }
    await tapRect(page, saveRect);
    if (await waitFor(page, () => !!document.querySelector('#save-load-overlay [data-setting="hud-tutorial"]'), 5000)) {
      await shot('ajustes');
      await page.click('#save-load-overlay [data-setting="hud-tutorial"]');
      if (await waitFor(page, () => window.__hudTutorial.state().active, 5000)) ok('se repite desde Ajustes del disquete');
      else fail(`[${tag}] no se repite desde Ajustes`);
    } else fail(`[${tag}] no está el botón de repetir en Ajustes del disquete`);

    const errs = errors.filter((e) => !IGNORE.some((r) => r.test(e)));
    if (errs.length) fail(`[${tag}] errores en consola: ${errs.slice(0, 3).join(' | ')}`);
    await ctx.close();
  }
}

await browser.close();
server?.close();
console.log(failures.length ? `HUD tutorial e2e: ${failures.length} fallos` : 'HUD tutorial e2e: todo verde');
process.exit(failures.length ? 1 : 0);
