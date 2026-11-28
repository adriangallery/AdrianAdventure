// F6.2 (plan FUNTICO_ADVENTURE): las capturas 1920x1080 de la galería de Funtico, del build funtico real (?mock=1).
// Script propio (tercera pasada): viewport 960x540 con deviceScaleFactor 2. El juego usa Scale.RESIZE sin resolución
// extra y el canvas va con `image-rendering: pixelated`, así que cada PNG sale a 1920x1080 con la UI al doble y los
// píxeles enteros (en 1920x1080 a 1:1 las tarjetas del lobby quedaban diminutas en el centro). Triage elige la textura
// @2048 por píxeles físicos (960 x 2 ≥ 1600).
//   01-lobby               lobby (?howto=0): tarjetas TRIAGE y CAMPAIGN, PLAY, Hall of Fame
//   02-triage-sample       primera estación SAMPLE de la carrera (semilla fija)
//   03-triage-relapse      primera estación RELAPSE (se aciertan las anteriores)
//   04-campaign-dialogo    expediente 2 en el lobby de la clínica: Penny habla (TALK con la API de QA); se congela el
//                          bucle de Phaser cuando la línea está escrita entera y se captura
//   05-campaign-mapa       mapa CASE FILES con los 5 expedientes y progreso sembrado en localStorage (3,3,2,2,1 ★)
//   06-campaign-resultado  expediente 1 jugado con la ruta crítica de QA sin llamadas a Anon; solo si da 3 ★
//   07-hall-of-fame        Hall of Fame (GLOBAL) desde la corona del lobby (F4.1)
//   c2..c5 (solo con SOLO) demo-chN-1..4: destellos de los capítulos 2..5 para el vídeo de demo (F4.1)
// Cada captura en su propio contexto; una que falla no para las demás (sale con 1 si falta alguna de 01-05).
// Requisitos: build funtico servido en BASE_URL (por defecto http://127.0.0.1:4175, como el job funtico-campaign):
//   npx vite build --mode funtico && cp -r assets dist-funtico/
//   npx vite preview --mode funtico --outDir dist-funtico --host 127.0.0.1 --port 4175 --strictPort &
//   node scripts/funtico/assets/capturas_pagina.mjs      (en el iMac, por turno-pesado; si no hay carril, el workflow
//   .github/workflows/funtico-capturas.yml hace lo mismo en el CI y sube los PNG como artefacto)
// Variables: BASE_URL, SHOTS (salida, por defecto /var/tmp/funtico/f6-2/shots), SEED (Triage), SOLO=01,04 (algunas).
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { chapterRoute, playRoute } from '../lib/campaign-route.mjs';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const SHOTS = process.env.SHOTS || '/var/tmp/funtico/f6-2/shots';
const SEED = process.env.SEED || 'e2e-f1.2';
const SOLO = process.env.SOLO ? process.env.SOLO.split(',') : null;
const VIEW = { width: 960, height: 540, deviceScaleFactor: 2 };
mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
const say = (m) => { console.log(m); log.push(m); };

const browser = await puppeteer.launch({
  headless: true,
  protocolTimeout: 900_000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});

async function newPage() {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => say(`  error de página: ${(e.message || '').split('\n')[0]}`));
  await page.setViewport(VIEW);
  return { ctx, page };
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
async function tapId(page, getter, id) {
  const b = (await page.evaluate(getter)).find((x) => x.id === id);
  if (!b) throw new Error(`no encuentro «${id}»`);
  await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
}
const menuB = () => window.__funtico?.menu?.uiBounds() ?? [];
const mapB = () => window.__funtico?.campaign?.map?.uiBounds() ?? [];
const MAP = `${BASE}/index.html?view=campaign&mock=1&qa=1&howto=0`;

/** Progreso de Campaign (y el del puente mock) con estas estrellas por expediente: `{1: [3, 432], …}`. */
async function seedProgress(page, cases) {
  await page.goto(MAP, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.evaluate(() => localStorage.clear());
  await page.goto(MAP, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready() === true, { timeout: 60_000, polling: 200 });
  await page.evaluate((cases) => {
    const u = JSON.parse(localStorage.getItem('adrian_adventure_funtico_user') ?? 'null');
    if (!u || typeof u.UserId !== 'number') throw new Error('el puente mock no creó usuario');
    const prog = {};
    const mock = {};
    for (const [k, [stars, t]] of Object.entries(cases)) {
      prog[k] = { stars, bestTimeS: t, completions: 1 };
      mock[`chapter_${k}`] = { BestStars: stars, BestMetrics: null, CompletedAt: new Date().toISOString() };
    }
    localStorage.setItem(`adrian_adventure_funtico_campaign_${u.UserId}_progress`, JSON.stringify({ v: 1, cases: prog, active: {} }));
    localStorage.setItem('adrian_adventure_funtico_campaign', JSON.stringify(mock));
  }, cases);
  await page.goto(MAP, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready() === true, { timeout: 60_000, polling: 200 });
}
const gameStarted = (page) => page.waitForFunction(() => window.__game?.scene.isActive('GameScene') && window.__game.scene.isActive('UIScene') && !window.__game.scene.isActive('PreloadScene'), { timeout: 120_000, polling: 250 });

async function lobby() {
  const { ctx, page } = await newPage();
  await page.goto(`${BASE}/?mock=1&howto=0`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__funtico?.menu?.uiBounds().some((b) => b.id === 'bar-user'), { timeout: 30_000 });
  await sleep(800);
  await shot(page, '01-lobby');
  await ctx.close();
}

async function triage() {
  const { ctx, page } = await newPage();
  const state = () => page.evaluate(() => window.__funtico?.triage?.state() ?? null);
  await page.goto(`${BASE}/?mock=1&howto=0&seed=${encodeURIComponent(SEED)}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__funtico?.menu?.uiBounds().some((b) => b.id === 'bar-user'), { timeout: 30_000 });
  await tapId(page, menuB, 'card-triage');
  await page.waitForFunction(() => window.__funtico.menu.selected() === 'triage', { timeout: 5000 });
  await sleep(250);
  await tapId(page, menuB, 'play');
  await page.waitForFunction(() => window.__funtico?.triage?.state()?.ready, { timeout: 60_000, polling: 100 });
  const run = await page.evaluate(() => window.__funtico.triage.run);
  const done = new Set();
  const dragX = async (x0, x1, y) => {
    await page.mouse.move(x0, y); await page.mouse.down();
    for (let i = 1; i <= 8; i++) { await page.mouse.move(x0 + ((x1 - x0) * i) / 8, y); await sleep(16); }
    await page.mouse.up();
  };
  const into = async (xp, yp) => {
    let s;
    for (let k = 0; k < 8; k++) {
      s = await page.evaluate((x, y) => window.__funtico.triage.worldToScreen(x, y), xp, yp);
      const v = (await state()).view;
      if (s.visible && s.x > v.x + 24 && s.x < v.x + v.w - 24) return s;
      const want = Math.max(-v.w * 0.8, Math.min(v.w * 0.8, v.x + v.w / 2 - s.x));
      const x0 = want < 0 ? v.x + v.w * 0.9 : v.x + v.w * 0.1;
      await dragX(x0, x0 + want, v.y + v.h * 0.5);
      await sleep(450);
    }
    return s;
  };
  for (let i = 0; i < run.stations.length && !done.has('relapse'); i++) {
    await page.waitForFunction((n) => { const s = window.__funtico?.triage?.state(); return !s || s.finished || (s.ready && s.index === n); }, { timeout: 15_000, polling: 50 }, i);
    const st = run.stations[i];
    await sleep(st.kind === 'relapse' || (st.kind === 'sample' && !done.has('sample')) ? 900 : 380);
    if (st.kind === 'sample' && !done.has('sample')) { await shot(page, '02-triage-sample'); done.add('sample'); }
    if (st.kind === 'relapse') { await shot(page, '03-triage-relapse'); done.add('relapse'); break; }
    const t = await into(st.bounds.x + st.bounds.w / 2, st.bounds.y + st.bounds.h / 2);
    await page.mouse.click(t.x, t.y);
    await page.waitForFunction((n) => { const x = window.__funtico?.triage?.state(); return !x || x.finished || x.index > n; }, { timeout: 5000, polling: 50 }, i)
      .catch(() => say(`  aviso: la estación ${i} (${st.kind}) no se cerró`));
  }
  await ctx.close();
}

async function dialogo() {
  const { ctx, page } = await newPage();
  await seedProgress(page, { 1: [3, 432] });
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 90_000 }), tapId(page, mapB, 'case-2')]);
  await page.waitForFunction(() => !!window.__qa && !!window.__funtico?.metrics, { timeout: 90_000, polling: 250 });
  await gameStarted(page);
  await page.evaluate(() => window.__qa.dismissAll());
  await sleep(800);
  // TALK a Penny sin esperar: en la página se vigila cada fotograma y, con una línea de Penny escrita entera, se para el
  // bucle de Phaser (el canvas se queda con ese fotograma) para la captura
  const got = await page.evaluate(() => new Promise((res) => {
    const g = window.__game;
    const ui = g.scene.getScene('UIScene');
    window.__qa.talk('npc_receptionist', ['Whose coat', 'come back later']).catch(() => {});
    const t0 = performance.now();
    let full = null;
    const f = () => {
      const d = ui.dialogueBox;
      const sp = ui.getSpeech?.();
      const ready = sp && sp.speaker === 'Penny' && d && d.fullMessage && d.displayedChars >= d.fullMessage.length && d.text?.text === d.fullMessage;
      if (ready) {
        if (full === null) full = performance.now();
        if (performance.now() - full > 250) { g.loop.sleep(); res({ text: d.fullMessage }); return; }
      }
      if (performance.now() - t0 > 60_000) { res(null); return; }
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  }));
  if (!got) throw new Error('Penny no llegó a hablar en 60 s');
  say(`  línea: «${got.text}»`);
  await sleep(200);
  await shot(page, '04-campaign-dialogo');
  await ctx.close();
}

async function mapa() {
  const { ctx, page } = await newPage();
  await seedProgress(page, { 1: [3, 432], 2: [3, 951], 3: [2, 846], 4: [2, 1288], 5: [1, 1734] });
  await sleep(1200);
  const cases = await page.evaluate(() => window.__funtico.campaign.map.cases());
  say(`  mapa: ${cases.map((c) => `${c.chapter}:${c.state}/${c.stars}`).join(' ')}`);
  await shot(page, '05-campaign-mapa');
  await ctx.close();
}

async function resultado() {
  const { ctx, page } = await newPage();
  await seedProgress(page, {});
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 90_000 }), tapId(page, mapB, 'case-1')]);
  const route = chapterRoute(1);
  route.steps = route.steps.filter((s) => s.do !== 'callAnon');
  const problems = [];
  const seen = await playRoute(page, route, problems, []);
  if (problems.length) throw new Error(`ruta: ${problems.slice(0, 3).join(' | ')}`);
  await page.waitForFunction(() => window.__funtico?.campaign?.state === 'result' && !!window.__funtico.campaign.result, { timeout: 60_000, polling: 250 });
  await sleep(2500);
  const r = await page.evaluate(() => ({ stars: window.__funtico.campaign.result.stars, metrics: window.__funtico.campaign.result.metrics }));
  say(`  resultado: ${r.stars} estrellas, pistas QA ${seen.hints}, ${JSON.stringify(r.metrics)}`);
  if (r.stars === 3) await shot(page, '06-campaign-resultado');
  else { await shot(page, 'x-resultado-no-3'); say('  06 fuera: no dio 3 estrellas'); }
  await ctx.close();
}

async function hof() {
  const { ctx, page } = await newPage();
  await page.goto(`${BASE}/?mock=1&howto=0`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__funtico?.menu?.uiBounds().some((b) => b.id === 'bar-user'), { timeout: 30_000 });
  await sleep(300);
  await tapId(page, menuB, 'bar-hof');
  await page.waitForFunction(() => window.__funtico?.screen?.name === 'hof' && window.__funtico.screen.loaded(), { timeout: 15_000, polling: 100 });
  await sleep(800);
  await shot(page, '07-hall-of-fame');
  await ctx.close();
}

// F4.1: destellos de los capítulos 2..5 para el vídeo de demo (solo con SOLO=c2,c3,c4,c5): progreso sembrado con ★ en
// los anteriores → toque real en CASE N → el expediente arranca en su estado canónico (campaign.html?chapter=N) →
// 4 capturas seguidas (demo-chN-1..4), cada 600 ms, para que el vídeo no sea una foto fija.
function capitulo(n) {
  const f = async () => {
    const { ctx, page } = await newPage();
    const prev = {};
    for (let k = 1; k < n; k++) prev[k] = [3, 400 + k * 100];
    await seedProgress(page, prev);
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 90_000 }), tapId(page, mapB, `case-${n}`)]);
    await page.waitForFunction(() => !!window.__qa && !!window.__funtico?.metrics, { timeout: 90_000, polling: 250 });
    await gameStarted(page);
    await page.evaluate(() => window.__qa.dismissAll());
    await sleep(1500);
    say(`  ${page.url()}`);
    for (let i = 1; i <= 4; i++) { await shot(page, `demo-ch${n}-${i}`); await sleep(600); }
    await ctx.close();
  };
  Object.defineProperty(f, 'name', { value: `capitulo${n}` });
  return f;
}

const jobs = [['01', lobby], ['02', triage], ['04', dialogo], ['05', mapa], ['06', resultado], ['07', hof]];
if (SOLO) for (const n of [2, 3, 4, 5]) jobs.push([`c${n}`, capitulo(n)]);
let bad = 0;
for (const [id, fn] of jobs) {
  if (SOLO && !SOLO.includes(id)) continue;
  say(`== ${id} ${fn.name}`);
  try { await fn(); say(`  ok ${id}`); } catch (e) { if (id !== '06' && !id.startsWith('c')) bad++; say(`  FALLO ${id}: ${String(e.message ?? e).split('\n')[0]}`); }
}
await browser.close();
writeFileSync(path.join(SHOTS, 'capturas.log'), `${log.join('\n')}\n`);
process.exit(bad ? 1 : 0);
