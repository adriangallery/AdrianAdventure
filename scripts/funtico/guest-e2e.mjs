// F12.2 (plan FUNTICO_ADVENTURE): Campaign como INVITADO (sin token) y su progreso al entrar con token (simulado).
//   A) almacenamiento limpio, página SIN token ni mock (= invitado) → mapa (1 abierto, 2-5 cerrados) → expediente 1 →
//      ruta crítica del capítulo 1 (qa/walkthrough.json, como campaign-e2e.mjs) → resultado con estrellas en las claves
//      `…_guest_…` (sin «caso 2 abierto») → mapa de invitado (1 con estrellas, 2 sigue cerrado). Se deja además una
//      partida en curso del invitado (`…_guest_ch1_save`, marcador) para ver que pasa al jugador.
//      → la misma página CON token (`?token=…&mock=1`, puente simulado) → el mapa del jugador tiene las estrellas y el
//      tiempo del invitado, el caso 2 abierto, la partida en curso copiada y ninguna clave `…_guest_…`.
//   B) el jugador ya tiene un progreso MEJOR (3★ en el 1, 2★ en el 2, partida propia del 1) y hay un invitado peor
//      (1★ en el 1, partida propia) → al entrar con token no se pisa nada: 3★ y 2★ siguen, la partida es la del jugador,
//      el mejor tiempo es el menor de los dos y las claves del invitado se borran.
// Ninguna petición a dominios de Funtico.
//
// Uso (por turno-pesado):
//   npx vite build --mode funtico && cp -r assets dist-funtico/
//   npx vite preview --mode funtico --outDir dist-funtico --host 127.0.0.1 --port 4175 --strictPort &
//   BASE_URL=http://127.0.0.1:4175 node scripts/funtico/guest-e2e.mjs
// Informe y capturas en guest-e2e/ (GUEST_E2E_OUT).
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '../lib/browser.mjs';
import { chapter1Route, playChapter1, IGNORE, FUNTICO_HOST } from './lib/campaign-route.mjs';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const OUT = process.env.GUEST_E2E_OUT || 'guest-e2e';
mkdirSync(OUT, { recursive: true });

const GUEST_URL = `${BASE}/index.html?view=campaign&qa=1&howto=0`;
const PLAYER_URL = `${BASE}/index.html?view=campaign&token=e2e-mock-token&mock=1&qa=1&howto=0`;
const PFX = 'adrian_adventure_funtico_campaign_';
const GUEST_SAVE = '{"e2e":"guest-save"}';
const PLAYER_SAVE = '{"e2e":"player-save"}';

const problems = [];
const warnings = [];
const report = { base: BASE, steps: [], ok: false };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mapBounds = () => window.__funtico?.campaign?.map?.uiBounds() ?? [];
const resultBounds = () => window.__funtico?.campaign?.result?.uiBounds() ?? [];

async function tap(page, getBounds, id) {
  const list = await page.evaluate(getBounds);
  const b = list.find((x) => x.id === id);
  if (!b) throw new Error(`no encuentro «${id}» en pantalla`);
  await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
}

async function openMap(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready() === true, { timeout: 60_000, polling: 200 });
  await sleep(300);
  return page.evaluate(() => {
    const m = window.__funtico.campaign.map;
    return {
      guest: m.guest(), userId: m.userId(), migration: m.guestMigration(), cases: m.cases(),
      keys: Object.keys(localStorage).filter((k) => k.startsWith('adrian_adventure_funtico_campaign_')),
    };
  });
}

const byCh = (cases) => Object.fromEntries(cases.map((c) => [c.chapter, c]));

const browser = await launchBrowser({
  engine: 'chromium',
  puppeteerOpts: { headless: true, protocolTimeout: 600_000, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] },
});
let exitCode = 1;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 });
  page.on('pageerror', (err) => problems.push(`error de página: ${err.message.split('\n')[0]}`));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' && !IGNORE.some((re) => re.test(text))) problems.push(`console.error: ${text.slice(0, 200)}`);
  });
  page.on('request', (req) => { if (FUNTICO_HOST.test(req.url())) problems.push(`petición a Funtico: ${req.url()}`); });

  // ---------- A) invitado completa el caso 1 → entra con token ----------
  await page.goto(GUEST_URL, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.evaluate(() => localStorage.clear());
  const g0 = await openMap(page, GUEST_URL);
  report.steps.push({ step: 'A mapa invitado inicial', ...g0 });
  const s0 = Object.fromEntries(g0.cases.map((c) => [c.chapter, c.state]));
  if (g0.guest !== true || g0.userId !== 'guest') problems.push(`la página sin token no es de invitado: ${JSON.stringify({ guest: g0.guest, userId: g0.userId })}`);
  if (s0[1] !== 'open' || [2, 3, 4, 5].some((n) => s0[n] !== 'locked')) problems.push(`mapa invitado inicial: ${JSON.stringify(s0)}`);
  await page.screenshot({ path: `${OUT}/A-guest-map-initial.png` });

  if (!problems.length) {
    await page.setViewport({ width: 1280, height: 720 });
    await sleep(400);
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 90_000 }), tap(page, mapBounds, 'case-1')]);
    const u = page.url();
    if (!/campaign\.html\?.*chapter=1/.test(u) || /token=|mock=/.test(u)) problems.push(`el expediente 1 del invitado abrió ${u}`);
    if (!problems.length) await playChapter1(page, chapter1Route(), problems, warnings, (s) => report.steps.push(s));
  }
  let guestStars = 0;
  let guestTime = null;
  if (!problems.length) {
    await page.waitForFunction(() => window.__funtico?.campaign?.state === 'result' && !!window.__funtico.campaign.result, { timeout: 60_000, polling: 250 });
    await sleep(800);
    const r = await page.evaluate(() => {
      const c = window.__funtico.campaign;
      return { guest: c.guest, userId: c.userId, stars: c.result.stars, outcome: c.result.outcome, keys: Object.keys(localStorage) };
    });
    report.steps.push({ step: 'A resultado invitado', ...r });
    guestStars = r.stars;
    guestTime = r.outcome?.progress?.cases?.['1']?.bestTimeS ?? null;
    if (r.guest !== true || r.userId !== 'guest') problems.push(`el expediente no se jugó como invitado: ${JSON.stringify({ guest: r.guest, userId: r.userId })}`);
    if (!(r.stars >= 1)) problems.push(`resultado del invitado con ${r.stars} estrellas`);
    if (r.outcome?.unlockedCase !== null) problems.push(`al invitado se le anuncia el caso ${r.outcome?.unlockedCase}`);
    if (!r.keys.includes(`${PFX}guest_progress`)) problems.push('no está el progreso del invitado (…_guest_progress)');
    if (r.keys.includes('adrian_adventure_save')) problems.push('la campaña escribió adrian_adventure_save');
    await page.setViewport({ width: 390, height: 844 });
    await sleep(600);
    await page.screenshot({ path: `${OUT}/A-guest-result.png` });
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 90_000 }), tap(page, resultBounds, 'map')]);
    await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready() === true, { timeout: 60_000, polling: 200 });
    await sleep(300);
    const g1 = await page.evaluate(() => ({ guest: window.__funtico.campaign.map.guest(), cases: window.__funtico.campaign.map.cases() }));
    report.steps.push({ step: 'A mapa invitado tras el 1', ...g1 });
    const c = byCh(g1.cases);
    if (g1.guest !== true) problems.push('el mapa tras el resultado ya no es de invitado');
    if (c[1]?.stars !== guestStars) problems.push(`mapa invitado: caso 1 con ${c[1]?.stars}★ (resultado ${guestStars}★)`);
    if (c[2]?.state !== 'locked') problems.push(`mapa invitado: el caso 2 está «${c[2]?.state}» (solo el 1 para invitados)`);
    await page.screenshot({ path: `${OUT}/A-guest-map-after.png` });
  }
  if (!problems.length) {
    // partida en curso del invitado (marcador): tiene que pasar al jugador, que no tiene una propia
    await page.evaluate((k, v) => localStorage.setItem(k, v), `${PFX}guest_ch1_save`, GUEST_SAVE);
    const p1 = await openMap(page, PLAYER_URL);
    report.steps.push({ step: 'A mapa del jugador (token)', ...p1 });
    const c = byCh(p1.cases);
    const saved = await page.evaluate((k) => localStorage.getItem(k), `${PFX}${p1.userId}_ch1_save`);
    if (p1.guest !== false || typeof p1.userId !== 'number') problems.push(`con token no hay jugador: ${JSON.stringify({ guest: p1.guest, userId: p1.userId })}`);
    if (p1.migration?.migrated !== true) problems.push(`no se pasó el progreso del invitado: ${JSON.stringify(p1.migration)}`);
    if (c[1]?.stars !== guestStars || c[1]?.bestTimeS !== guestTime) problems.push(`el jugador no ve las estrellas/tiempo del invitado: ${JSON.stringify(c[1])} (invitado ${guestStars}★ ${guestTime}s)`);
    if (c[2]?.state !== 'open') problems.push(`el jugador tiene el caso 2 «${c[2]?.state}» (debería abrirse con ★ en el 1)`);
    if (saved !== GUEST_SAVE) problems.push(`la partida en curso del invitado no pasó al jugador (${saved})`);
    if (p1.keys.some((k) => k.startsWith(`${PFX}guest_`))) problems.push(`quedan claves del invitado: ${p1.keys.filter((k) => k.startsWith(`${PFX}guest_`)).join(', ')}`);
    if (!p1.keys.includes(`${PFX}${p1.userId}_progress`)) problems.push('no está el progreso del jugador');
    await page.screenshot({ path: `${OUT}/A-player-map.png` });
  }

  // ---------- B) el jugador ya tiene algo mejor: no se pisa ----------
  if (!problems.length) {
    await page.evaluate(() => localStorage.clear());
    const p0 = await openMap(page, PLAYER_URL);
    const uid = p0.userId;
    const mine = { v: 1, cases: { 1: { stars: 3, bestTimeS: 400, completions: 2 }, 2: { stars: 2, bestTimeS: 700, completions: 1 } }, active: { ape_costume: true } };
    const theirs = { v: 1, cases: { 1: { stars: 1, bestTimeS: 350, completions: 1 } }, active: {} };
    await page.evaluate((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, {
      [`${PFX}${uid}_progress`]: JSON.stringify(mine),
      [`${PFX}${uid}_ch1_save`]: PLAYER_SAVE,
      [`${PFX}guest_progress`]: JSON.stringify(theirs),
      [`${PFX}guest_ch1_save`]: GUEST_SAVE,
      [`${PFX}guest_ch1_metrics`]: '{"e2e":"guest-metrics"}',
    });
    const p1 = await openMap(page, PLAYER_URL);
    report.steps.push({ step: 'B mapa del jugador con progreso mejor', ...p1 });
    const c = byCh(p1.cases);
    const st = await page.evaluate((k1, k2) => ({ save: localStorage.getItem(k1), metrics: localStorage.getItem(k2) }), `${PFX}${uid}_ch1_save`, `${PFX}${uid}_ch1_metrics`);
    if (p1.userId !== uid) problems.push(`B: cambió el jugador (${uid} → ${p1.userId})`);
    if (p1.migration?.migrated !== true) problems.push(`B: no se procesó el invitado: ${JSON.stringify(p1.migration)}`);
    if (c[1]?.stars !== 3 || c[2]?.stars !== 2) problems.push(`B: se pisaron las estrellas del jugador: 1=${c[1]?.stars}★ 2=${c[2]?.stars}★`);
    if (c[1]?.bestTimeS !== 350 || c[1]?.completions !== 2) problems.push(`B: caso 1 ${JSON.stringify(c[1])} (se esperaba el mejor tiempo 350 y 2 terminaciones)`);
    if (c[3]?.state !== 'open') problems.push(`B: el caso 3 está «${c[3]?.state}»`);
    if (st.save !== PLAYER_SAVE || st.metrics !== null) problems.push(`B: se pisó la partida en curso del jugador: ${JSON.stringify(st)}`);
    if (p1.keys.some((k) => k.startsWith(`${PFX}guest_`))) problems.push(`B: quedan claves del invitado: ${p1.keys.filter((k) => k.startsWith(`${PFX}guest_`)).join(', ')}`);
    const prog = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), `${PFX}${uid}_progress`);
    if (prog?.active?.ape_costume !== true) problems.push('B: se perdió el cosmético activo del jugador');
    await page.screenshot({ path: `${OUT}/B-player-map.png` });
  }

  // ---------- C) el juego normal y la página con mock=1 sin token no son invitado (e2e de siempre) ----------
  if (!problems.length) {
    const m = await openMap(page, `${BASE}/index.html?view=campaign&mock=1&qa=1&howto=0`);
    if (m.guest !== false || typeof m.userId !== 'number') problems.push(`?mock=1 sin token pasó a invitado: ${JSON.stringify({ guest: m.guest, userId: m.userId })}`);
  }
  report.ok = problems.length === 0;
  exitCode = report.ok ? 0 : 1;
} catch (err) {
  problems.push(`fallo del runner: ${err.message ?? err}`);
} finally {
  report.problems = problems;
  report.warnings = warnings;
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
for (const w of warnings.slice(0, 40)) console.log(`aviso: ${w}`);
for (const p of problems) console.log(`FALLO: ${p}`);
console.log(exitCode === 0 ? 'OK' : 'FALLO');
process.exit(exitCode);
