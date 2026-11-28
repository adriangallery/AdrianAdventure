// F3.2a / F3.5 (plan FUNTICO_ADVENTURE): genera src/funtico/campaign/states.json, los estados iniciales canónicos de
// los expedientes: el 1 empieza de cero; el N (2..5), con el estado que deja la ruta crítica (qa/walkthrough.json,
// `ruta-critica`) al cerrar el capítulo N-1 (flags, inventario, escena, posición…; sin reloj ni marcas de esta partida:
// ver src/funtico/campaign/canonical.js). Juega la ruta en el build funtico con la API de QA, de un tirón desde el 1
// (`campaign.html?chapter=1&qa=1&chain=1`: sin pantalla de resultado entre capítulos) y, tras cada paso que cierra un
// capítulo, espera a que el juego esté quieto (lo mismo que espera la pantalla de resultado) y toma el estado.
//
// Uso (por turno-pesado):
//   npx vite build --mode funtico && cp -r assets dist-funtico/
//   npx vite preview --mode funtico --outDir dist-funtico --host 127.0.0.1 --port 4175 --strictPort &
//   BASE_URL=http://127.0.0.1:4175 node scripts/funtico/build-campaign-states.mjs [--check]
// Sin --check escribe el JSON; con --check sale con 1 si el versionado no cuadra con lo generado. Siempre deja una
// copia en $CAMPAIGN_STATES_OUT/states.generated.json (por defecto campaign-states/; artefacto del CI). Los e2e por
// expediente (campaign-e2e.mjs para el 2, campaign-chapter-e2e.mjs para 3–5) comprueban además que jugar el expediente
// N-1 DESDE SU canónico deja el canónico del N.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '../lib/browser.mjs';
import { chapterCutIndex, criticalRoute, playRoute, snapshotForStates } from './lib/campaign-route.mjs';
import { canonFromSnapshot, diffChapterState, mergedStates, serialize, writeStates, STATES_PATH } from './lib/campaign-states.mjs';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const OUT = process.env.CAMPAIGN_STATES_OUT || 'campaign-states';
const CHECK = process.argv.includes('--check');
mkdirSync(OUT, { recursive: true });

const full = criticalRoute();
const cuts = new Map([1, 2, 3, 4].map((n) => [chapterCutIndex(full, n), n]));
const lastCut = Math.max(...cuts.keys());
const route = { ...full, steps: full.steps.slice(0, lastCut + 1) };

const browser = await launchBrowser({
  engine: 'chromium',
  puppeteerOpts: { headless: true, protocolTimeout: 900_000, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] },
});
let rc = 1;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch { /* nada */ } });
  await page.goto(`${BASE}/campaign.html?chapter=1&qa=1&mock=1&chain=1`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => window.__funtico?.campaign?.chain === true, { timeout: 90_000, polling: 250 });
  const problems = [];
  const byChapter = {};
  await playRoute(page, route, problems, [], async (s, i) => {
    console.log(`  ${s.step} → ${s.scene}`);
    const n = cuts.get(i);
    if (!n) return;
    // como la pantalla de resultado: el capítulo cerrado (onChapterComplete) y la escena quieta
    await page.waitForFunction((n) => window.__funtico.campaign.chapterEnds.includes(n), { timeout: 60_000, polling: 250 }, n);
    await page.evaluate(() => window.__funtico.campaign.waitIdle());
    byChapter[n + 1] = canonFromSnapshot(await snapshotForStates(page));
    console.log(`estado del expediente ${n + 1}: «${byChapter[n + 1].currentScene}»`);
  });
  if (problems.length) throw new Error(problems.join('\n'));
  const generated = mergedStates(byChapter);
  writeFileSync(`${OUT}/states.generated.json`, serialize(generated));
  if (CHECK) {
    const diffs = Object.entries(byChapter).map(([n, st]) => diffChapterState(Number(n), st)).filter(Boolean);
    for (const d of diffs) console.error(`FALLO: ${d}. Regenera con: node scripts/funtico/build-campaign-states.mjs (o copia ${OUT}/states.generated.json)`);
    if (!diffs.length) console.log(`OK: ${STATES_PATH} al día (expedientes ${Object.keys(byChapter).join(', ')})`);
    rc = diffs.length ? 1 : 0;
  } else {
    writeStates(generated);
    console.log(`escrito ${STATES_PATH} (expedientes ${Object.keys(byChapter).join(', ')})`);
    rc = 0;
  }
} catch (err) {
  console.error(`FALLO: ${err.message ?? err}`);
} finally {
  await browser.close();
}
process.exit(rc);
