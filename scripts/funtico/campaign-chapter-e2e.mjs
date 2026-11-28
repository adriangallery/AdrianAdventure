// F3.5 (plan FUNTICO_ADVENTURE): un expediente de Campaign de punta a punta en el build funtico, modo simulado.
//   CHAPTER=N (2..5; el 1 lo hace campaign-e2e.mjs). Progreso sembrado como si el jugador tuviera ★ en 1..N-1 (el del
//   juego y el del puente mock, que también bloquea niveles) → mapa: N abierto y N+1 bloqueado → toque real en CASE N →
//   el expediente arranca en su estado canónico (states.json) → tramo de la ruta crítica del capítulo N
//   (qa/walkthrough.json: del cierre del N-1 al del N; el 5 hasta el final: epílogo, firma, créditos enteros, «THE END»
//   y vuelta a la portada) → resultado: `completed` 1, estrellas ≥ 1, pistas/nivel/fallos = lo que vio QA, `time_s`
//   = tiempo jugado en la marca del capítulo (± 1 s; en el 5, ≥ la marca: el epílogo cuenta), abre el N+1, puente ok,
//   claves propias → el estado al cerrar = canónico del N+1 (states.json) → MAP: N con estrellas y tiempo, N+1 abierto
//   → CASE N+1 arranca en su canónico. Mapa y resultado con bounds (dentro, botones ≥ 44 px, texto ≥ 14 px) y captura.
//   VIEWPORT=WxH (por defecto: 2 → 1280x720, 3 → 390x844, 4 → 844x390, 5 → 390x844: las dos orientaciones).
//
// Uso (por turno-pesado):
//   npx vite build --mode funtico && cp -r assets dist-funtico/
//   npx vite preview --mode funtico --outDir dist-funtico --host 127.0.0.1 --port 4175 --strictPort &
//   CHAPTER=3 BASE_URL=http://127.0.0.1:4175 node scripts/funtico/campaign-chapter-e2e.mjs
// Informe y capturas en campaign-chapter-e2e/chN/ (CAMPAIGN_E2E_OUT).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '../lib/browser.mjs';
import { chapterRoute, playRoute, snapshotForStates, IGNORE, FUNTICO_HOST } from './lib/campaign-route.mjs';
import { canonFromSnapshot, diffChapterState, serialize, STATES_PATH } from './lib/campaign-states.mjs';

const N = Number(process.env.CHAPTER ?? '3');
if (!Number.isInteger(N) || N < 2 || N > 5) { console.error(`CHAPTER=${process.env.CHAPTER}: vale 2..5`); process.exit(2); }
const DEFAULT_VP = { 2: '1280x720', 3: '390x844', 4: '844x390', 5: '390x844' };
const [VW, VH] = String(process.env.VIEWPORT || DEFAULT_VP[N]).split('x').map(Number);
const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const OUT = process.env.CAMPAIGN_E2E_OUT || `campaign-chapter-e2e/ch${N}`;
const LAST = N === 5;
mkdirSync(OUT, { recursive: true });

const problems = [];
const lateProblems = [];
const warnings = [];
const report = { base: BASE, chapter: N, viewport: `${VW}x${VH}`, steps: [], bounds: {}, ok: false };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const want = (cond, msg) => { if (!cond) problems.push(msg); };

function checkBounds(tag, list) {
  const bad = [];
  if (!Array.isArray(list) || !list.length) bad.push('sin uiBounds');
  for (const b of list ?? []) {
    const eps = 0.5;
    if (b.x < -eps || b.y < -eps || b.x + b.w > VW + eps || b.y + b.h > VH + eps) bad.push(`${b.id} fuera (${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}×${Math.round(b.h)})`);
    if (b.kind === 'button' && (b.h < 44 || b.w < 44)) bad.push(`${b.id} botón de ${Math.round(b.w)}×${Math.round(b.h)}`);
    if (typeof b.fontPx === 'number' && b.fontPx < 14) bad.push(`${b.id} texto de ${b.fontPx}px`);
  }
  report.bounds[tag] = { count: list?.length ?? 0, bad };
  for (const x of bad) problems.push(`${tag} ${VW}x${VH}: ${x}`);
}

async function tap(page, getBounds, id) {
  const list = await page.evaluate(getBounds);
  const b = list.find((x) => x.id === id);
  if (!b) throw new Error(`no encuentro «${id}» en pantalla`);
  await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
}
const mapBounds = () => window.__funtico?.campaign?.map?.uiBounds() ?? [];
const resultBounds = () => window.__funtico?.campaign?.result?.uiBounds() ?? [];
const mapReady = (page) => page.waitForFunction(() => window.__funtico?.campaign?.map?.ready() === true, { timeout: 60_000, polling: 200 });
const caseStates = (page) => page.evaluate(() => Object.fromEntries(window.__funtico.campaign.map.cases().map((c) => [c.chapter, c])));
const gameStarted = (page) => page.waitForFunction(() => window.__game?.scene.isActive('GameScene') && window.__game.scene.isActive('UIScene') && !window.__game.scene.isActive('PreloadScene'), { timeout: 120_000, polling: 250 });

const canon = JSON.parse(readFileSync(STATES_PATH, 'utf-8')).chapters;

const browser = await launchBrowser({
  engine: 'chromium',
  puppeteerOpts: { headless: true, protocolTimeout: 900_000, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] },
});
let exitCode = 1;
try {
  if (!canon[String(N)]) throw new Error(`${STATES_PATH} no tiene el estado del expediente ${N}: genera con scripts/funtico/build-campaign-states.mjs`);
  const page = await browser.newPage();
  await page.setViewport({ width: VW, height: VH });
  page.on('pageerror', (err) => problems.push(`error de página: ${err.message.split('\n')[0]}`));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' && !IGNORE.some((re) => re.test(text))) problems.push(`console.error: ${text.slice(0, 200)}`);
    if (msg.type() === 'warn' && /\[platform\]/.test(text)) problems.push(`gancho roto: ${text.slice(0, 200)}`);
  });
  page.on('request', (req) => { if (FUNTICO_HOST.test(req.url())) problems.push(`petición a Funtico: ${req.url()}`); });

  // 1. Mapa con el progreso sembrado: ★ en 1..N-1 (cosméticos apagados: el disfraz cambiaría flags de la ruta)
  const MAP = `${BASE}/index.html?view=campaign&mock=1&qa=1&howto=0`;
  await page.goto(MAP, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.evaluate(() => localStorage.clear());
  await page.goto(MAP, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await mapReady(page);
  await page.evaluate((N) => {
    const u = JSON.parse(localStorage.getItem('adrian_adventure_funtico_user') ?? 'null');
    if (!u || typeof u.UserId !== 'number') throw new Error('el puente mock no creó usuario');
    const cases = {};
    const mock = {};
    for (let k = 1; k < N; k++) {
      cases[String(k)] = { stars: 1, bestTimeS: 100 * k, completions: 1 };
      mock[`chapter_${k}`] = { BestStars: 1, BestMetrics: null, CompletedAt: new Date().toISOString() };
    }
    localStorage.setItem(`adrian_adventure_funtico_campaign_${u.UserId}_progress`, JSON.stringify({ v: 1, cases, active: {} }));
    localStorage.setItem('adrian_adventure_funtico_campaign', JSON.stringify(mock));
  }, N);
  await page.goto(MAP, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await mapReady(page);
  await sleep(500);
  const m0 = await caseStates(page);
  report.mapBefore = m0;
  want(m0[N]?.state === 'open', `mapa: el expediente ${N} está «${m0[N]?.state}» con ★ en el ${N - 1}`);
  if (!LAST) want(m0[N + 1]?.state === 'locked', `mapa: el ${N + 1} está «${m0[N + 1]?.state}» (se esperaba locked)`);
  for (let k = 1; k <= 5; k++) want(m0[k]?.state !== 'soon', `mapa: el expediente ${k} sigue «COMING SOON»`);
  checkBounds('map-before', await page.evaluate(mapBounds));
  await page.screenshot({ path: `${OUT}/map-before-${VW}x${VH}.png` });

  // 2. CASE N → arranca en su canónico
  if (!problems.length) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 90_000 }), tap(page, mapBounds, `case-${N}`)]);
    want(new RegExp(`campaign\\.html\\?.*chapter=${N}`).test(page.url()), `el expediente ${N} abrió ${page.url()}`);
    await page.waitForFunction(() => !!window.__qa && !!window.__funtico?.metrics, { timeout: 90_000, polling: 250 });
    await gameStarted(page);
    const s0 = await page.evaluate(() => {
      const st = window.__game.registry.get('gameState');
      return { scene: st?.currentScene, flags: st?.flags ?? {}, metricsChapter: window.__funtico.metrics.chapter, resumed: window.__funtico.campaign.resumed };
    });
    report.start = { scene: s0.scene, metricsChapter: s0.metricsChapter, resumed: s0.resumed };
    want(s0.scene === canon[String(N)].currentScene, `el expediente ${N} arranca en «${s0.scene}», canónico «${canon[String(N)].currentScene}»`);
    want(s0.flags[`chapter_${N - 1}_complete`] === true, `el expediente ${N} arranca sin chapter_${N - 1}_complete`);
    want(s0.metricsChapter === N, `el recolector mide el capítulo ${s0.metricsChapter}`);
    want(s0.resumed === false, 'el expediente se reanudó en vez de empezar en el canónico');
  }

  // 3. El tramo de la ruta crítica
  let seen = { hints: 0, hintMax: 0, fails: 0 };
  const route = chapterRoute(N);
  report.route = route.title;
  if (!problems.length) {
    const t0 = Date.now();
    seen = await playRoute(page, route, problems, warnings, (s) => { report.steps.push(s); });
    report.playMs = Date.now() - t0;
  }

  // 4. Resultado
  if (!problems.length) {
    await page.waitForFunction(() => window.__funtico?.campaign?.state === 'result' && !!window.__funtico.campaign.result, { timeout: LAST ? 180_000 : 60_000, polling: 250 });
    await sleep(800); // el puente (mock) contesta
    const r = await page.evaluate((N) => {
      const c = window.__funtico.campaign;
      const st = window.__game.registry.get('gameState');
      return {
        stars: c.result.stars, metrics: c.result.metrics, outcome: c.result.outcome, bridge: c.result.bridge, userId: c.userId,
        keys: Object.keys(localStorage), marks: st?.chapterTimes?.marks ?? null, playTimeMs: st?.playTimeMs ?? null,
        flags: st?.flags ?? {}, gameComplete: c.gameComplete ?? null, ending: window.__game.registry.get('endingQa') ?? null,
        collectorChapter: window.__funtico.metrics.chapter, next: N,
      };
    }, N);
    report.result = r;
    const m = r.metrics ?? {};
    want(m.completed === 1, `completed = ${m.completed}`);
    want(r.stars >= 1, `resultado con ${r.stars} estrellas`);
    want(m.hints === seen.hints, `hints = ${m.hints}, QA vio ${seen.hints}`);
    want(m.hint_max_level === seen.hintMax, `hint_max_level = ${m.hint_max_level}, QA vio ${seen.hintMax}`);
    want(m.fails === seen.fails, `fails = ${m.fails}, QA vio ${seen.fails} respuestas de fallo (sin LOOK)`);
    want(m.actions > 0, 'actions = 0');
    want(m.time_s > 0, 'time_s = 0');
    const mark = r.marks?.[N];
    if (typeof mark !== 'number') problems.push(`sin marca de tiempo del capítulo ${N} (${JSON.stringify(r.marks)})`);
    else if (!LAST) want(Math.abs(m.time_s - Math.floor(mark / 1000)) <= 1, `time_s = ${m.time_s}, tiempo jugado en la marca del ${N} = ${Math.floor(mark / 1000)} s`);
    else want(m.time_s >= Math.floor(mark / 1000) - 1, `time_s = ${m.time_s} < marca del 5 (${Math.floor(mark / 1000)} s): el epílogo no cuenta en el expediente 5`);
    if (LAST) {
      want(r.flags.game_complete === true && r.gameComplete === true, `el expediente 5 se cerró sin game_complete (${r.flags.game_complete}, ${r.gameComplete})`);
      want(r.ending?.returnedToMenu === true, `el resultado del 5 salió antes de los créditos y «THE END» (${JSON.stringify(r.ending?.phase)})`);
      want(r.ending?.credits?.skipped !== true, 'los créditos se saltaron');
      want(r.outcome?.unlockedCase === null, `el 5 «abre» ${r.outcome?.unlockedCase}`);
    } else {
      want(r.outcome?.unlockedCase === N + 1, `el resultado no abre el caso ${N + 1} (${JSON.stringify(r.outcome?.unlockedCase)})`);
    }
    want(r.bridge?.ok === true, `puente: completeCampaignLevel ${JSON.stringify(r.bridge)}`);
    want(!r.keys.includes('adrian_adventure_save'), 'la campaña escribió adrian_adventure_save');
    const pref = `adrian_adventure_funtico_campaign_${r.userId}_`;
    want(r.keys.includes(`${pref}progress`), `no está ${pref}progress`);
    if (r.keys.some((k) => k.startsWith(`${pref}ch${N}_`))) warnings.push(`quedan claves del intento del cap. ${N} tras el resultado`);
    if (!LAST) {
      const gen = canonFromSnapshot(await snapshotForStates(page));
      writeFileSync(`${OUT}/state.ch${N + 1}.generated.json`, serialize(gen));
      const d = diffChapterState(N + 1, gen);
      if (d) lateProblems.push(`${d}: jugar el ${N} desde su canónico no deja el canónico del ${N + 1}`);
    }
    checkBounds('result', await page.evaluate(resultBounds));
    await page.screenshot({ path: `${OUT}/result-${VW}x${VH}.png` });
  }

  // 5. MAP → N con estrellas y tiempo; N+1 abierto
  if (!problems.length) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 90_000 }), tap(page, resultBounds, 'map')]);
    await mapReady(page);
    await sleep(500);
    const m1 = await caseStates(page);
    report.mapAfter = m1;
    want(m1[N]?.stars >= 1 && m1[N]?.bestTimeS >= 0, `el caso ${N} no pinta estrellas/tiempo: ${JSON.stringify(m1[N])}`);
    if (!LAST) want(m1[N + 1]?.state === 'open', `tras el cap. ${N} el caso ${N + 1} está «${m1[N + 1]?.state}»`);
    checkBounds('map-after', await page.evaluate(mapBounds));
    await page.screenshot({ path: `${OUT}/map-after-${VW}x${VH}.png` });
  }

  // 6. CASE N+1 arranca en su canónico
  if (!problems.length && !LAST) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 90_000 }), tap(page, mapBounds, `case-${N + 1}`)]);
    await gameStarted(page);
    await sleep(1500);
    const s1 = await page.evaluate(() => {
      const st = window.__game.registry.get('gameState');
      return { scene: st?.currentScene, flags: st?.flags ?? {}, metricsChapter: window.__funtico?.metrics?.chapter };
    });
    report.next = { scene: s1.scene, metricsChapter: s1.metricsChapter };
    const want1 = canon[String(N + 1)];
    want(!!want1 && s1.scene === want1.currentScene, `el expediente ${N + 1} arranca en «${s1.scene}» (canónico «${want1?.currentScene}»)`);
    want(s1.flags[`chapter_${N}_complete`] === true, `el expediente ${N + 1} arranca sin chapter_${N}_complete`);
    want(s1.metricsChapter === N + 1, `el recolector del ${N + 1} mide el capítulo ${s1.metricsChapter}`);
    await page.screenshot({ path: `${OUT}/chapter${N + 1}-start-${VW}x${VH}.png` });
  }
  problems.push(...lateProblems);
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
console.log(`expediente ${N} (${VW}x${VH}, ${report.route ?? ''})`);
if (report.result) console.log(`resultado cap. ${N}: ${report.result.stars} estrellas, ${JSON.stringify(report.result.metrics)}`);
console.log(exitCode === 0 ? 'OK' : 'FALLO');
process.exit(exitCode);
