#!/usr/bin/env node
// F12.1 (plan FUNTICO_ADVENTURE): e2e de «Guardar y volver al menú» desde Ajustes (panel del disquete), común a los dos builds.
//
//   npm run build && node scripts/exit-to-menu-e2e.mjs                           (juego normal, dist/)
//   npm run build:funtico && TARGET=funtico node scripts/exit-to-menu-e2e.mjs   (Campaign, dist-funtico/)
//
// Por cada tamaño (390x844, 844x390): entra en el capítulo 1, juega la ruta crítica hasta coger el primer objeto (progreso
// de verdad), abre Ajustes y pulsa «Save & exit»: el botón y el «sí» de la confirmación miden ≥ 44 px y caben en la
// pantalla; «Cancel» no sale; confirmar guarda el slot 0 con ese progreso y sale en mitad del caso: a la portada
// (MenuScene) en el juego normal y al mapa de capítulos en la Campaign. Vuelve a entrar (Continue / abrir el caso 1 en el
// mapa, que lo marca RESUME) y la partida sigue igual: escena, inventario y flags. Además, el texto del botón y de la
// confirmación en es y ja.
// Variables: TARGET (normal|funtico), BASE_URL (build ya servido), SHOTS (capturas), ONLY (tamaños), LANGS.
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { chapter1Route, callQa } from './funtico/lib/campaign-route.mjs';
import { openPanel, panelAction, confirm, tapMenuButton } from './lib/save-panel.mjs';

const TARGET = process.env.TARGET || 'normal';
const FUNTICO = TARGET === 'funtico';
const ROOT = path.resolve(FUNTICO ? 'dist-funtico' : 'dist');
const SHOTS = process.env.SHOTS || `/var/tmp/funtico/f12-1/${TARGET}`;
const SIZES = (process.env.ONLY || '390x844,844x390').split(',');
const LANGS = (process.env.LANGS || 'es,ja').split(',').filter(Boolean);
const EXPECT = {
  en: FUNTICO ? ['Save & exit to map', 'Back to the case map?'] : ['Save & exit to menu', 'Back to the main menu?'],
  es: FUNTICO ? ['Guardar y volver al mapa', '¿Volver al mapa de casos?'] : ['Guardar y salir al menú', '¿Volver al menú principal?'],
  ja: FUNTICO ? ['セーブしてマップへ', '事件マップに戻りますか？'] : ['セーブしてメニューへ', 'メニューに戻りますか？'],
};
const IGNORE = [/AudioContext/i, /autoplay/i, /favicon/i, /play\(\) request/i, /Failed to load resource/i, /net::ERR/i];

const failures = [];
const fail = (m) => { failures.push(m); console.log(`  FAIL ${m}`); };
const ok = (m) => console.log(`  ok   ${m}`);
const check = (cond, m) => (cond ? ok(m) : fail(m));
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
console.log(`Guardar y volver al menú (${TARGET}) contra ${BASE}; capturas en ${SHOTS}`);

const gameUrl = (lang) => (FUNTICO
  ? `${BASE}/campaign.html?chapter=1&qa=1&mock=1&lang=${lang}`
  : `${BASE}/?qa=1&scene=outside&lang=${lang}`);

const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-3d-apis', '--disable-webgl', '--autoplay-policy=no-user-gesture-required'] });

const inGame = (page, timeout = 90000) => page.waitForFunction(
  () => !!window.__qa && window.__game?.scene?.isActive('GameScene') && window.__game.scene.isActive('UIScene') && !window.__game.scene.isActive('PreloadScene'),
  { timeout, polling: 250 },
);
const snap = (page) => page.evaluate(() => {
  const gs = window.__game.registry.get('gameState');
  return gs ? { scene: gs.currentScene, inv: (gs.inventory ?? []).map((i) => i.id).sort(), flags: Object.keys(gs.flags ?? {}).filter((k) => gs.flags[k]).sort() } : null;
});
/** Slot 0 (autoguardado) tal y como está guardado: en la Campaign, la clave del capítulo. */
const slot0 = (page) => page.evaluate((funtico) => {
  const key = funtico ? window.__funtico?.campaign?.saveKey : 'adrian_adventure_save';
  try {
    const st = JSON.parse(localStorage.getItem(key) || '{}')['0']?.state;
    return st ? { scene: st.currentScene, inv: (st.inventory ?? []).map((i) => i.id).sort(), flags: Object.keys(st.flags ?? {}).filter((k) => st.flags[k]).sort() } : null;
  } catch { return null; }
}, FUNTICO);
/** Medidas del botón (tras llevarlo a la vista dentro del panel). */
const rectOf = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return null;
  el.scrollIntoView({ block: 'nearest' });
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height, text: el.textContent ?? '', vw: innerWidth, vh: innerHeight };
}, sel);
const fits = (r) => r && r.w >= 44 && r.h >= 44 && r.x >= -1 && r.y >= -1 && r.x + r.w <= r.vw + 1 && r.y + r.h <= r.vh + 1;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function watch(page, tag) {
  page.on('pageerror', (e) => fail(`[${tag}] pageerror: ${String(e?.message || e).split('\n')[0]}`));
  page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((r) => r.test(m.text()))) fail(`[${tag}] console: ${m.text().slice(0, 200)}`); });
}

for (const size of SIZES) {
  const [width, height] = size.split('x').map(Number);
  const tag = `${TARGET} ${size}`;
  console.log(`[${tag}]`);
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  watch(page, tag);
  await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${size}-${n}.png`) }).catch(() => undefined);
  try {
    await page.goto(gameUrl('en'), { waitUntil: 'domcontentloaded' });
    await inGame(page);

    // 1) progreso de verdad: la ruta crítica del capítulo 1 hasta coger el primer objeto
    const route = chapter1Route();
    let k = 0;
    for (; k < route.steps.length; k++) {
      await callQa(page, route.steps[k]);
      if ((await snap(page))?.inv.length) break;
    }
    const before = await snap(page);
    if (!before?.inv.length) throw new Error('la ruta no cogió ningún objeto');
    ok(`paso ${k + 1}: progreso en ${before.scene} [${before.inv}] (${before.flags.length} flags)`);
    await page.evaluate(() => window.__qa.dismissAll?.());

    // 2) Ajustes → botón (≥ 44 px, en pantalla) → confirmación; «Cancel» no sale
    await openPanel(page);
    const btn = await rectOf(page, '#save-load-panel button[data-action="exit-menu"]');
    if (!btn) throw new Error('no está el botón de volver al menú en Ajustes');
    check(btn.text === EXPECT.en[0], `texto del botón «${btn.text}»`);
    check(fits(btn), `botón ≥ 44 px y en pantalla (${Math.round(btn.w)}x${Math.round(btn.h)} en ${Math.round(btn.x)},${Math.round(btn.y)})`);
    await panelAction(page, 'exit-menu');
    await page.waitForSelector('#save-load-panel .save-confirm', { timeout: 5000 });
    const ctext = await page.evaluate(() => document.querySelector('#save-load-panel .save-confirm')?.textContent ?? '');
    check(ctext.includes(EXPECT.en[1]), `pide confirmación «${ctext.slice(0, 60)}»`);
    const yes = await rectOf(page, '#save-load-panel .save-confirm button[data-confirm="yes"]');
    check(fits(yes), `«sí» ≥ 44 px y en pantalla (${Math.round(yes?.w)}x${Math.round(yes?.h)})`);
    await shot('1-confirm');
    await confirm(page, false);
    await sleep(300);
    check(await page.evaluate(() => window.__game.scene.isActive('GameScene') && !!document.getElementById('save-load-overlay')), '«Cancel» sigue en la partida');

    // 3) confirmar: guarda y sale en mitad del caso
    await panelAction(page, 'exit-menu');
    await confirm(page, true);
    let after = null;
    if (FUNTICO) {
      // al mapa de capítulos (otra página): el caso 1 marca RESUME
      await page.waitForFunction(() => location.pathname.endsWith('/index.html') && window.__funtico?.campaign?.map?.ready(), { timeout: 60000, polling: 250 });
      ok(`vuelve al mapa (${new URL(page.url()).pathname}${new URL(page.url()).search})`);
      await shot('2-map');
      const c1 = await page.evaluate(() => window.__funtico.campaign.map.cases().find((c) => c.chapter === 1));
      check(c1?.resume === true, `el mapa marca el caso 1 con RESUME (${JSON.stringify(c1)})`);
      // 4) volver a entrar como el mapa (abrir el caso reanuda el intento)
      await page.evaluate(() => window.__funtico.campaign.map.open(1));
      await page.waitForFunction(() => location.pathname.endsWith('/campaign.html'), { timeout: 30000, polling: 250 });
      await inGame(page);
      await sleep(1500);
      check(await page.evaluate(() => window.__funtico?.campaign?.resumed === true), 'el caso se reanuda (resumed)');
      after = await snap(page);
    } else {
      await page.waitForFunction(() => window.__game.scene.isActive('MenuScene') && !window.__game.scene.isActive('GameScene')
        && !!window.__game.scene.getScene('MenuScene').children.getByName('menu-btn-continue'), { timeout: 30000, polling: 250 });
      ok('vuelve a la portada (MenuScene) con «Continue»');
      const saved = await slot0(page);
      check(same(saved, before), `slot 0 guardado con el progreso (${JSON.stringify(saved)})`);
      await shot('2-menu');
      // 4) volver a entrar con «Continue» (toque de verdad)
      await tapMenuButton(page, 'Continue');
      await inGame(page);
      await sleep(1500);
      after = await snap(page);
    }
    check(after?.scene === before.scene, `misma escena ${before.scene} → ${after?.scene}`);
    check(same(after?.inv, before.inv), `inventario conservado [${before.inv}] → [${after?.inv}]`);
    check(before.flags.every((f) => after?.flags.includes(f)), `flags conservadas (${before.flags.length} → ${after?.flags.length})`);
    await shot('3-back');
  } catch (e) {
    fail(`[${tag}] ${String(e?.message || e).split('\n')[0]}`);
    await shot('error');
  }
  await ctx.close();
}

// 5) textos en es y ja (botón y confirmación), en vertical
for (const lang of LANGS) {
  const tag = `${TARGET} ${lang}`;
  console.log(`[${tag}]`);
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  watch(page, tag);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  try {
    await page.goto(gameUrl(lang), { waitUntil: 'domcontentloaded' });
    await inGame(page);
    await page.evaluate(() => window.__qa.dismissAll?.());
    // con una partida en marcha (el botón solo sale si hay partida)
    await openPanel(page);
    const btn = await rectOf(page, '#save-load-panel button[data-action="exit-menu"]');
    check(btn?.text === EXPECT[lang]?.[0], `botón en ${lang}: «${btn?.text}»`);
    check(fits(btn), `botón ≥ 44 px en ${lang}`);
    await panelAction(page, 'exit-menu');
    await page.waitForSelector('#save-load-panel .save-confirm', { timeout: 5000 });
    const ctext = await page.evaluate(() => document.querySelector('#save-load-panel .save-confirm')?.textContent ?? '');
    check(ctext.includes(EXPECT[lang]?.[1]), `confirmación en ${lang}: «${ctext.slice(0, 50)}»`);
    await page.screenshot({ path: path.join(SHOTS, `390x844-${lang}-confirm.png`) });
  } catch (e) {
    fail(`[${tag}] ${String(e?.message || e).split('\n')[0]}`);
  }
  await ctx.close();
}

await browser.close();
server?.close();
console.log(failures.length ? `\n${failures.length} fallo(s)` : '\nTodo bien');
process.exit(failures.length ? 1 : 0);
