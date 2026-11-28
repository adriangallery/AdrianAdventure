// F3.3 (plan FUNTICO_ADVENTURE): e2e de reanudación con recarga, en modo simulado, contra dist-funtico/.
//  (a) Triage 390x844 (?mock=1&seed=e2e-f3.3): juega 3 estaciones, page.reload(), y comprueba la MISMA carrera (semilla,
//      id de sesión), estación, toques, puntuación y reloj coherente (sigue según el tiempo real, no reiniciado ni con
//      tiempo extra); termina y la puntuación final = scoreRun(run, taps). Recargar en el resultado no reanuda nada.
//  (b) Campaign cap. 1 (campaign.html?chapter=1&qa=1&mock=1): ruta crítica hasta coger el primer objeto, espera al
//      autoguardado, recarga, y comprueba escena + inventario + flags y métricas ≥ las de antes; el mapa lo marca RESUME;
//      termina el capítulo (resultado con ≥ 1 estrella) y el intento se borra.
//  (c) Mapa con un intento a medias (el guardado de (b) repuesto): «START OVER» visible en la tarjeta, ≥ 44 px y dentro
//      de la pantalla en vertical (390x844) y horizontal (844x390); pide confirmación; «KEEP PLAYING» no toca nada y
//      confirmar abre el capítulo de cero (sin reanudar, sin inventario, sin `fresh` en la URL). Sin intento no sale.
// Uso: npm run build:funtico && node scripts/funtico/resume-e2e.mjs   (o BASE_URL=http://…). Variables: ONLY=triage|campaign
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { scoreRun } from '../../src/funtico/triage/triage.js';
import { chapter1Route, callQa, IGNORE, FUNTICO_HOST } from './lib/campaign-route.mjs';

const ROOT = path.resolve('dist-funtico');
const ONLY = process.env.ONLY || 'triage,campaign';
const failures = [];
const fail = (m) => { failures.push(m); console.log(`  FAIL ${m}`); };
const ok = (m) => console.log(`  ok   ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.txt': 'text/plain', '.svg': 'image/svg+xml', '.map': 'application/json' };
let server = null;
let BASE = process.env.BASE_URL;
if (!BASE) {
  if (!existsSync(path.join(ROOT, 'index.html'))) { console.error('falta dist-funtico/index.html: npm run build:funtico'); process.exit(2); }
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

const browser = await puppeteer.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-3d-apis', '--disable-webgl', '--autoplay-policy=no-user-gesture-required'],
});

function watch(page, tag) {
  page.on('pageerror', (e) => fail(`[${tag}] pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((r) => r.test(m.text()))) fail(`[${tag}] consola: ${m.text()}`); });
  page.on('request', (r) => { if (FUNTICO_HOST.test(r.url())) fail(`[${tag}] petición a Funtico: ${r.url()}`); });
}

// ───────────────────────────── (a) Triage ─────────────────────────────
async function triage() {
  console.log('(a) Triage 390x844: recarga a mitad de carrera');
  const page = await browser.newPage();
  watch(page, 'triage');
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await page.goto(`${BASE}/?mock=1&howto=0&seed=e2e-f3.3`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__funtico?.menu?.uiBounds().some((b) => b.id === 'bar-user'), { timeout: 30000 });
  const tap = async (id) => {
    const b = (await page.evaluate(() => window.__funtico.menu.uiBounds())).find((x) => x.id === id);
    await page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2);
  };
  await tap('card-triage');
  await sleep(300);
  await tap('play');
  const ready = () => page.waitForFunction(() => window.__funtico?.triage?.state()?.ready, { timeout: 60000, polling: 100 });
  await ready();
  const playStation = async () => {
    const i = await page.evaluate(() => {
      const t = window.__funtico.triage;
      const s = t.state();
      const st = t.run.stations[s.index];
      if (st.kind === 'relapse') t.pickOption(st.correct);
      else t.tapWorld(st.bounds.x + st.bounds.w / 2, st.bounds.y + st.bounds.h / 2);
      return s.index;
    });
    await page.waitForFunction((n) => { const x = window.__funtico?.triage?.state(); return !x || x.finished || (x.index > n && x.ready); }, { timeout: 8000, polling: 50 }, i);
  };
  for (let k = 0; k < 3; k++) { await sleep(700); await playStation(); }
  await sleep(300); // el registro se guarda tras entregar los eventos (setTimeout 0)
  const snap = () => page.evaluate(() => {
    const t = window.__funtico.triage;
    const s = t.state();
    return { seed: t.run.seed, sessionId: t.sessionId, resumed: t.resumed, index: s.index, taps: t.taps, score: s.score, streak: s.streak, elapsedMs: s.elapsedMs, events: t.eventLog.length };
  });
  const a = await snap();
  const wallA = Date.now();
  await page.reload({ waitUntil: 'load' });
  await ready();
  const b = await snap();
  const wallGap = Date.now() - wallA;
  (b.resumed ? ok : fail)(`tras recargar la carrera se reanuda (resumed=${b.resumed})`);
  (a.seed === b.seed && a.sessionId === b.sessionId ? ok : fail)(`misma carrera: semilla ${a.seed}→${b.seed}, sesión ${a.sessionId}→${b.sessionId}`);
  (a.index === b.index && a.index === 3 ? ok : fail)(`misma estación ${a.index}→${b.index}`);
  (JSON.stringify(a.taps) === JSON.stringify(b.taps) ? ok : fail)(`mismos toques (${a.taps.length}→${b.taps.length}) con sus tiempos`);
  (a.score === b.score && a.streak === b.streak ? ok : fail)(`misma puntuación ${a.score}→${b.score} y racha ${a.streak}→${b.streak}`);
  (b.events >= a.events && b.events >= 4 ? ok : fail)(`registro del Verifier dentro del estado: ${a.events}→${b.events} líneas`);
  const clockOk = b.elapsedMs >= a.elapsedMs && b.elapsedMs <= a.elapsedMs + wallGap + 1500;
  (clockOk ? ok : fail)(`reloj coherente: ${a.elapsedMs} ms → ${b.elapsedMs} ms tras ${wallGap} ms de pared (no se reinicia ni da tiempo extra)`);
  // Terminar
  for (let guard = 0; guard < 40; guard++) {
    const done = await page.evaluate(() => !window.__funtico.triage || window.__funtico.triage.state().finished);
    if (done) break;
    await sleep(700);
    await playStation().catch(() => undefined);
  }
  await page.waitForFunction(() => window.__funtico?.result?.submitted, { timeout: 20000 });
  const res = await page.evaluate(() => ({ score: window.__funtico.result.score, taps: window.__funtico.result.taps, run: window.__funtico.result.run }));
  const exp = scoreRun(res.run, res.taps);
  (res.score === exp.score ? ok : fail)(`puntuación final ${res.score} = scoreRun ${exp.score} (${res.taps.length} toques)`);
  (res.taps.slice(0, a.taps.length).every((t, k) => JSON.stringify(t) === JSON.stringify(a.taps[k])) ? ok : fail)('los toques de antes de recargar siguen en el registro final');
  // Recargar en el resultado no reanuda (carrera de un solo uso)
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__funtico?.menu, { timeout: 30000 });
  await sleep(2500);
  const again = await page.evaluate(() => !!window.__funtico.triage);
  (!again ? ok : fail)('recargar tras el resultado vuelve al lobby (la carrera cerrada no se reanuda)');
  await page.close();
}

// ───────────────────────────── (b) Campaign ─────────────────────────────
async function campaign() {
  console.log('(b) Campaign cap. 1: recarga a mitad de capítulo');
  const page = await browser.newPage();
  watch(page, 'campaign');
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const url = `${BASE}/campaign.html?chapter=1&qa=1&mock=1`;
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__qa && !!window.__funtico?.metrics, { timeout: 90_000, polling: 250 });
  const route = chapter1Route();
  const gameState = () => page.evaluate(() => {
    const st = window.__game.registry.get('gameState');
    return st ? { scene: st.currentScene, inventory: [...(st.inventory ?? [])], flags: { ...(st.flags ?? {}) } } : null;
  });
  let k = 0;
  for (; k < route.steps.length; k++) {
    await callQa(page, route.steps[k]);
    const st = await gameState();
    if (st && st.inventory.length > 0) break;
  }
  if (k >= route.steps.length) { fail('la ruta no cogió ningún objeto'); await page.close(); return; }
  ok(`paso ${k + 1}: primer objeto cogido`);
  // Autoguardado (el juego guarda al quedarse quieto) y métricas copiadas
  await page.waitForFunction(() => {
    const h = window.__funtico.campaign;
    try {
      const s = JSON.parse(localStorage.getItem(h.saveKey) || 'null');
      return (s?.['0']?.state?.inventory?.length ?? 0) > 0;
    } catch { return false; }
  }, { timeout: 30000, polling: 250 }).catch(() => fail('no se autoguardó el objeto'));
  const before = await page.evaluate(() => {
    const h = window.__funtico.campaign;
    h.saveMetrics();
    const s = JSON.parse(localStorage.getItem(h.saveKey))['0'].state;
    return { scene: s.currentScene, inventory: s.inventory, flags: s.flags, metrics: window.__funtico.metrics.metrics(1), raw: { [h.saveKey]: localStorage.getItem(h.saveKey), [h.metricsKey]: localStorage.getItem(h.metricsKey) } };
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__game?.scene.isActive('GameScene') && !window.__game.scene.isActive('PreloadScene') && !!window.__funtico?.metrics, { timeout: 90_000, polling: 250 });
  await sleep(1500);
  const after = await page.evaluate(() => ({ resumed: window.__funtico.campaign.resumed, metrics: window.__funtico.metrics.metrics(1) }));
  const st = await gameState();
  (after.resumed ? ok : fail)(`se reanuda el intento (resumed=${after.resumed})`);
  (st.scene === before.scene ? ok : fail)(`misma escena ${before.scene}→${st.scene}`);
  // los objetos del inventario son { id, name, icon, fromNFT }: se comparan por id (no por referencia)
  const ids = (inv) => inv.map((x) => (typeof x === 'string' ? x : x?.id));
  const invA = ids(before.inventory);
  const invB = ids(st.inventory);
  (invA.length > 0 && invA.every((x) => invB.includes(x)) ? ok : fail)(`inventario conservado [${invA}] → [${invB}]`);
  (Object.entries(before.flags).every(([f, v]) => st.flags[f] === v) ? ok : fail)(`flags conservadas (${Object.keys(before.flags).length})`);
  const mOk = ['time_s', 'actions', 'hints', 'fails'].every((m) => (after.metrics[m] ?? 0) >= (before.metrics[m] ?? 0));
  (mOk ? ok : fail)(`métricas ≥ las de antes: ${JSON.stringify(before.metrics)} → ${JSON.stringify(after.metrics)}`);
  // Mapa: el expediente indica RESUME (otra pestaña, misma sesión simulada)
  const map = await browser.newPage();
  await map.setViewport({ width: 390, height: 844 });
  await map.goto(`${BASE}/?mock=1&view=campaign`, { waitUntil: 'load' });
  await map.waitForFunction(() => window.__funtico?.campaign?.map?.ready(), { timeout: 30000 }).catch(() => undefined);
  const c1 = await map.evaluate(() => window.__funtico?.campaign?.map?.cases().find((c) => c.chapter === 1));
  (c1?.resume ? ok : fail)(`el mapa marca el caso 1 con RESUME (${JSON.stringify(c1)})`);
  await map.close();
  // Terminar el capítulo
  for (k = k + 1; k < route.steps.length; k++) {
    try { await callQa(page, route.steps[k]); } catch (e) { fail(`paso ${k + 1} tras recargar: ${String(e.message).split('\n')[0]}`); break; }
  }
  await page.waitForFunction(() => window.__funtico?.campaign?.state === 'result' && window.__funtico.campaign.result, { timeout: 60000, polling: 250 })
    .catch(() => fail('no sale el resultado del capítulo'));
  await sleep(1500);
  const end = await page.evaluate(() => {
    const h = window.__funtico.campaign;
    return { stars: h.result?.stars, save: localStorage.getItem(h.saveKey), metrics: localStorage.getItem(h.metricsKey), time: h.result?.metrics?.time_s };
  });
  ((end.stars ?? 0) >= 1 ? ok : fail)(`capítulo terminado: ${end.stars} estrella(s), time_s ${end.time}`);
  (!end.save && !end.metrics ? ok : fail)('al completar, el intento (guardado + métricas) se borra');
  await page.close();
  await startOver(before.raw);
}

// ───────────────────────────── (c) START OVER en el mapa ─────────────────────────────
async function startOver(raw) {
  console.log('(c) Mapa: START OVER de un capítulo a medias (vertical y horizontal, con confirmación)');
  const page = await browser.newPage();
  watch(page, 'map');
  const portrait = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
  const landscape = { width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
  await page.setViewport(portrait);
  const openMap = async () => {
    await page.goto(`${BASE}/?mock=1&view=campaign`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready(), { timeout: 30000 });
    await sleep(400);
  };
  const bounds = () => page.evaluate(() => window.__funtico.campaign.map.uiBounds());
  const find = async (id) => (await bounds()).find((b) => b.id === id);
  const tap = async (id) => {
    const b = await find(id);
    if (!b) throw new Error(`no está ${id}`);
    await page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2);
    await sleep(250);
  };
  const okBtn = (b, vp) => !!b && b.w >= 44 && b.h >= 44 && b.x >= 0 && b.y >= 0 && b.x + b.w <= vp.width + 0.5 && b.y + b.h <= vp.height + 0.5;
  const fmt = (b) => (b ? `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}×${Math.round(b.h)}` : 'no está');

  // Sin intento a medias no hay START OVER
  await openMap();
  (!(await find('restart-1')) ? ok : fail)('sin intento a medias el caso 1 no ofrece START OVER');
  // Se repone el intento de (b) (guardado + métricas de antes de recargar)
  await page.evaluate((r) => { for (const [k, v] of Object.entries(r)) if (v !== null) localStorage.setItem(k, v); }, raw);
  await openMap();
  for (const [name, vp] of [['vertical', portrait], ['horizontal', landscape]]) {
    await page.setViewport(vp);
    await sleep(700);
    const r = await find('restart-1');
    const card = await find('case-1');
    const inside = r && card && r.x >= card.x && r.y >= card.y && r.x + r.w <= card.x + card.w + 0.5 && r.y + r.h <= card.y + card.h + 0.5;
    (okBtn(r, vp) && inside && r.text === 'START OVER' ? ok : fail)(`${name}: START OVER en la tarjeta del caso 1 (${fmt(r)}, tarjeta ${fmt(card)})`);
    const out = (await bounds()).filter((x) => x.kind !== 'area' && (x.x < -0.5 || x.y < -0.5 || x.x + x.w > vp.width + 0.5 || x.y + x.h > vp.height + 0.5 || (x.kind === 'button' && (x.w < 44 || x.h < 44))));
    (!out.length ? ok : fail)(`${name}: todo el mapa dentro de la pantalla y botones ≥ 44 px${out.length ? ` (${out.map((x) => `${x.id} ${fmt(x)}`).join('; ')})` : ''}`);
    await tap('restart-1');
    const conf = await page.evaluate(() => window.__funtico.campaign.map.confirming());
    const yes = await find('confirm-restart');
    const no = await find('confirm-cancel');
    (conf === 1 && okBtn(yes, vp) && okBtn(no, vp) ? ok : fail)(`${name}: pide confirmación (caso ${conf}; START OVER ${fmt(yes)}, KEEP PLAYING ${fmt(no)})`);
    await tap('confirm-cancel');
    const after = await page.evaluate(() => ({ conf: window.__funtico.campaign.map.confirming(), c1: window.__funtico.campaign.map.cases().find((c) => c.chapter === 1), href: location.href }));
    (after.conf === null && after.c1?.resume && !after.href.includes('campaign.html') ? ok : fail)(`${name}: KEEP PLAYING cierra la confirmación sin tocar el intento (resume=${after.c1?.resume})`);
  }
  // Confirmar (en horizontal) abre el capítulo de cero
  await tap('restart-1');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load', timeout: 90_000 }), tap('confirm-restart')]);
  await page.waitForFunction(() => window.__game?.scene.isActive('GameScene') && !window.__game.scene.isActive('PreloadScene') && !!window.__funtico?.metrics, { timeout: 90_000, polling: 250 });
  await sleep(1000);
  const fresh = await page.evaluate(() => {
    const h = window.__funtico.campaign;
    const st = window.__game.registry.get('gameState');
    let saved = 0;
    try { saved = JSON.parse(localStorage.getItem(h.saveKey) || 'null')?.['0']?.state?.inventory?.length ?? 0; } catch { saved = -1; }
    return { resumed: h.resumed, chapter: h.chapter, inv: (st?.inventory ?? []).length, saved, href: location.href, metrics: window.__funtico.metrics.metrics(1) };
  });
  (fresh.chapter === 1 && !fresh.resumed && fresh.inv === 0 && fresh.saved === 0 ? ok : fail)(`confirmar empieza el caso 1 de cero (resumed=${fresh.resumed}, inventario ${fresh.inv}, guardado ${fresh.saved})`);
  ((fresh.metrics.actions ?? 0) === 0 && (fresh.metrics.hints ?? 0) === 0 ? ok : fail)(`métricas a cero: ${JSON.stringify(fresh.metrics)}`);
  (!/[?&]fresh=1/.test(fresh.href) ? ok : fail)(`la URL ya no lleva fresh=1 (${fresh.href.replace(BASE, '')})`);
  await page.close();
}

try {
  if (ONLY.includes('triage')) await triage();
  if (ONLY.includes('campaign')) await campaign();
} catch (e) {
  fail(`excepción: ${e.stack || e.message}`);
} finally {
  await browser.close();
  server?.close();
}
console.log(failures.length ? `\nF3.3 resume e2e: ${failures.length} fallo(s)` : '\nF3.3 resume e2e: OK');
process.exit(failures.length ? 1 : 0);
