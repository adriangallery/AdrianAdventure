// F12.3 (plan FUNTICO_ADVENTURE): recompensas de Funtico por estrellas (1★/2★/3★) en el mapa de Campaign y en el
// resultado, en el build funtico en modo simulado.
//   A. Con las recompensas DE PRUEBA del simulado (`?mock=1&qa=1&rewards=1`, solo QA): el mapa las enseña en cada
//      expediente (antes de jugar) y, tras la ruta crítica del capítulo 1, el resultado las lista con su marca (ganada
//      con las estrellas del servidor simulado, NEW la primera vez). Capturas 390×844 y 844×390 de mapa y resultado,
//      con bounds (dentro del viewport, botones ≥ 44 px, texto ≥ 14 px).
//   B. Sin el parámetro (como staging: `Rewards` vacío): ni en el mapa ni en el resultado sale nada (ni hueco).
//   C. F12.3 en es y ja (textos largos): mapa SIN recompensas a 844×390 y resultado CON ellas a 844×390, 667×375,
//      568×320 y 390×844: botones siempre en pantalla, ≥ 44 px y ≥ 14 px, sin textos encima. `ONLY=idiomas` pasa solo C.
//   Ninguna petición a dominios de Funtico ni errores de consola.
// Uso (por turno-pesado):
//   npx vite build --mode funtico && cp -r assets dist-funtico/
//   npx vite preview --mode funtico --outDir dist-funtico --host 127.0.0.1 --port 4175 --strictPort &
//   BASE_URL=http://127.0.0.1:4175 OUT=/var/tmp/funtico/f12-3 node scripts/funtico/campaign-rewards-e2e.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '../lib/browser.mjs';
import { FUNTICO_HOST, IGNORE, chapter1Route, playChapter1 } from './lib/campaign-route.mjs';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const OUT = process.env.OUT || 'campaign-rewards-e2e';
const VIEWPORTS = [[390, 844], [844, 390]];
mkdirSync(OUT, { recursive: true });

const problems = [];
const warnings = [];
const report = { base: BASE, with: {}, without: {}, bounds: {}, shots: [], problems, ok: false };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const want = (cond, m) => { if (cond) console.log(`  ok ${m}`); else { problems.push(m); console.log(`  FALLO ${m}`); } };

function checkBounds(tag, list, w, h) {
  const bad = [];
  for (const b of list) {
    const eps = 0.5;
    if (b.x < -eps || b.y < -eps || b.x + b.w > w + eps || b.y + b.h > h + eps) bad.push(`${b.id} fuera (${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}×${Math.round(b.h)})`);
    if (b.kind === 'button' && (b.h < 44 || b.w < 44)) bad.push(`${b.id} botón de ${Math.round(b.w)}×${Math.round(b.h)}`);
    if (typeof b.fontPx === 'number' && b.fontPx < 14) bad.push(`${b.id} texto de ${b.fontPx}px`);
  }
  report.bounds[tag] = { count: list.length, bad };
  for (const x of bad) problems.push(`${tag}: ${x}`);
}

/** Capturas en 390×844 y 844×390 con bounds; devuelve los ids de bounds de cada tamaño. */
async function shoot(page, tag, getBounds) {
  const ids = {};
  for (const [w, h] of VIEWPORTS) {
    await page.setViewport({ width: w, height: h }); // sin isMobile/hasTouch: cambiarlos recarga la página
    await sleep(700);
    const list = await page.evaluate(getBounds);
    if (!Array.isArray(list) || !list.length) problems.push(`${tag} ${w}x${h}: sin uiBounds`);
    else checkBounds(`${tag} ${w}x${h}`, list, w, h);
    ids[`${w}x${h}`] = (list ?? []).map((b) => b.id);
    const file = `${OUT}/${tag}-${w}x${h}.png`;
    await page.screenshot({ path: file });
    report.shots.push(file);
  }
  await page.setViewport({ width: 1280, height: 720 });
  await sleep(300);
  return ids;
}

async function tap(page, getBounds, id) {
  const list = await page.evaluate(getBounds);
  const b = list.find((x) => x.id === id);
  if (!b) throw new Error(`no encuentro «${id}» en pantalla`);
  await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
}

const mapBounds = () => window.__funtico?.campaign?.map?.uiBounds() ?? [];
const resultBounds = () => window.__funtico?.campaign?.result?.uiBounds() ?? [];
const menuBounds = () => window.__funtico?.menu?.uiBounds() ?? [];

/** Menú con almacenamiento limpio → CAMPAIGN → mapa listo. */
async function toMap(page, query) {
  await page.goto(`${BASE}/index.html?${query}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${BASE}/index.html?${query}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => !!window.__funtico?.menu, { timeout: 60_000, polling: 200 });
  await sleep(500);
  await tap(page, menuBounds, 'card-campaign');
  await page.waitForFunction(() => window.__funtico.menu.selected() === 'campaign', { timeout: 5000 });
  await sleep(300);
  await tap(page, menuBounds, 'play');
  await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready() === true, { timeout: 30_000, polling: 200 });
  await sleep(400);
  return page.evaluate(() => window.__funtico.campaign.map.rewards());
}

/** Mapa → expediente 1 → ruta crítica del capítulo 1 → resultado (con la respuesta del puente simulado). */
async function playToResult(page) {
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 90_000 }), tap(page, mapBounds, 'case-1')]);
  await playChapter1(page, chapter1Route(), problems, warnings);
  if (problems.length) return null;
  await page.waitForFunction(() => window.__funtico?.campaign?.state === 'result' && !!window.__funtico.campaign.result?.bridge, { timeout: 60_000, polling: 250 });
  await sleep(600);
  return page.evaluate(() => {
    const r = window.__funtico.campaign.result;
    return { stars: r.stars, bridge: r.bridge, rewards: r.rewards ?? null, url: location.search };
  });
}

const RESULT_VIEWPORTS = [[844, 390], [667, 375], [568, 320], [390, 844]];

async function checkAt(page, tag, getBounds, w, h) {
  await page.setViewport({ width: w, height: h });
  await sleep(600);
  const list = await page.evaluate(getBounds);
  if (!list.length) problems.push(`${tag} ${w}x${h}: sin uiBounds`);
  checkBounds(`${tag} ${w}x${h}`, list, w, h);
  // ningún texto debajo de un botón
  for (const b of list.filter((x) => x.kind === 'button' && !x.id.startsWith('case-'))) {
    for (const t of list.filter((x) => x.kind === 'text')) {
      if (b.x + b.w > t.x + 0.5 && t.x + t.w > b.x + 0.5 && b.y + b.h > t.y + 0.5 && t.y + t.h > b.y + 0.5) problems.push(`${tag} ${w}x${h}: ${b.id} pisa ${t.id}`);
    }
  }
  const file = `${OUT}/${tag}-${w}x${h}.png`;
  await page.screenshot({ path: file });
  report.shots.push(file);
}

/** C: mapa sin recompensas y resultado con ellas, en un idioma de textos largos. */
async function otherLanguage(page, lang) {
  const before = problems.length;
  const q = `mock=1&qa=1&howto=0&lang=${lang}`;
  await page.setViewport({ width: 1280, height: 720 });
  await toMap(page, q);
  const uid = await page.evaluate(() => window.__funtico.campaign.map.userId());
  await checkAt(page, `${lang}-map-none`, mapBounds, 844, 390);
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto(`${BASE}/campaign.html?chapter=1&${q}&rewards=1`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => window.__game?.scene?.scenes?.length > 2, { timeout: 60_000, polling: 200 });
  await sleep(4000); // el capítulo termina de arrancar
  await page.evaluate((userId) => window.__game.scene.start('CampaignResultScene', {
    chapter: 1, userId, metrics: { completed: true, time_s: 700, hints: 0, hint_max_level: 0, fails: 1, duel_losses: 0, optional: 2, actions: 50 },
  }), uid);
  await page.waitForFunction(() => !!window.__funtico?.campaign?.result?.rewards, { timeout: 20_000, polling: 200 });
  await sleep(400);
  for (const [w, h] of RESULT_VIEWPORTS) await checkAt(page, `${lang}-result`, resultBounds, w, h);
  await page.setViewport({ width: 1280, height: 720 });
  console.log(`  ${problems.length === before ? 'ok' : 'FALLO'} ${lang}: mapa y resultado en pantalla`);
}

const browser = await launchBrowser({
  engine: 'chromium',
  puppeteerOpts: { headless: true, protocolTimeout: 600_000, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] },
});
let exitCode = 1;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  page.on('pageerror', (err) => problems.push(`error de página: ${err.message.split('\n')[0]}`));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' && !IGNORE.some((re) => re.test(text))) problems.push(`console.error: ${text.slice(0, 200)}`);
  });
  page.on('request', (req) => { if (FUNTICO_HOST.test(req.url())) problems.push(`petición a Funtico: ${req.url()}`); });

  // C. Otros idiomas
  console.log('C. es y ja');
  for (const lang of ['es', 'ja']) await otherLanguage(page, lang);
  if (process.env.ONLY !== 'idiomas') {
    // A. Con recompensas de prueba
    console.log('A. con recompensas de prueba (?qa=1&rewards=1)');
    const mapA = await toMap(page, 'mock=1&qa=1&howto=0&lang=en&rewards=1');
    report.with.map = mapA;
    for (const n of [1, 2, 3, 4, 5]) {
      const c = mapA.find((x) => x.chapter === n);
      want(c && c.text.includes(`1★ ${10 * n} PLAYR`) && c.text.includes('2★ QA Gift Box') && c.text.includes(`3★ ${25 * n} PLAYR`), `mapa: expediente ${n} enseña 1★/2★/3★ (${c?.text ?? 'nada'})`);
    }
    const mapIds = await shoot(page, 'map-rewards', mapBounds);
    for (const [vp, ids] of Object.entries(mapIds)) want(ids.includes('case-1-rewards'), `mapa ${vp}: recompensas del expediente 1 en pantalla`);
    const resA = await playToResult(page);
    report.with.result = resA;
    if (resA) {
      want(/rewards=1/.test(resA.url), 'el parámetro de QA sigue en la página del expediente');
      want(Array.isArray(resA.rewards) && resA.rewards.length === 3, `resultado: 3 escalones (${JSON.stringify(resA.rewards)})`);
      const best = Math.max(0, Math.min(3, resA.stars));
      for (const tier of resA.rewards ?? []) {
        want(tier.earned === tier.stars <= best && tier.isNew === tier.stars <= best, `resultado: ${tier.stars}★ ganada=${tier.earned} nueva=${tier.isNew} con ${best} estrellas`);
      }
      const resIds = await shoot(page, 'result-rewards', resultBounds);
      for (const [vp, ids] of Object.entries(resIds)) want(ids.includes('rewards'), `resultado ${vp}: bloque de recompensas en pantalla`);
    }

    // B. Sin recompensas (como staging)
    console.log('B. sin recompensas');
    const mapB = await toMap(page, 'mock=1&qa=1&howto=0&lang=en');
    report.without.map = mapB;
    want(mapB.every((c) => c.text === '' && c.tiers.length === 0), `mapa: ningún expediente enseña recompensas (${JSON.stringify(mapB.map((c) => c.text))})`);
    const idsB = await page.evaluate(mapBounds);
    want(!idsB.some((b) => /rewards/.test(b.id)), 'mapa: sin bounds de recompensas');
    await page.setViewport({ width: 390, height: 844 }); // sin isMobile/hasTouch: cambiarlos recarga la página
    await sleep(600);
    await page.screenshot({ path: `${OUT}/map-none-390x844.png` });
    await page.setViewport({ width: 1280, height: 720 });
    await sleep(300);
    const resB = await playToResult(page);
    report.without.result = resB;
    if (resB) {
      want(resB.rewards === null, `resultado: sin recompensas (${JSON.stringify(resB.rewards)})`);
      const idsR = await page.evaluate(resultBounds);
      want(!idsR.some((b) => b.id === 'rewards'), 'resultado: sin bloque de recompensas');
      await page.setViewport({ width: 390, height: 844 }); // sin isMobile/hasTouch: cambiarlos recarga la página
      await sleep(600);
      await page.screenshot({ path: `${OUT}/result-none-390x844.png` });
    }
  }
  exitCode = problems.length ? 1 : 0;
} catch (e) {
  problems.push(`excepción: ${e?.stack?.split('\n').slice(0, 3).join(' | ') ?? e}`);
} finally {
  await browser.close();
}
report.ok = exitCode === 0 && !problems.length;
report.warnings = warnings;
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
console.log(report.ok ? `OK recompensas F12.3 (capturas en ${OUT})` : `FALLO (${problems.length}):\n- ${problems.join('\n- ')}`);
process.exit(report.ok ? 0 : 1);
