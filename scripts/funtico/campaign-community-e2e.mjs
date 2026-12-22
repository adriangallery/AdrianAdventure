// F12.11 (plan FUNTICO_ADVENTURE): objetivo de comunidad en la Campaign, build funtico en modo simulado
// (`?mock=1&qa=1&community=1|closed|fail`; sin el parámetro, el interruptor está apagado).
//   off / closed / fail  el mapa es el de siempre
//   1                    línea del progreso en el mapa; se juega el expediente 1 y sale «tu aportación» en el resultado
//                        (sin salirse ni pisar nada; en pantalla apaisada baja, si no cabe entera, no se pinta y
//                        lo dice `communityHidden`); el mapa la suma. En es y ja, el resultado se abre sin jugar,
//                        con y sin recompensas de prueba
//   fail                 se juega igual: resultado completo, sin nada de comunidad
// Uso: BASE_URL=http://127.0.0.1:4175 OUT=… node scripts/funtico/campaign-community-e2e.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '../lib/browser.mjs';
import { FUNTICO_HOST, IGNORE, chapter1Route, playChapter1 } from './lib/campaign-route.mjs';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const OUT = process.env.OUT || 'campaign-community-e2e';
const VIEWPORTS = [[390, 844], [844, 390], [568, 320]];
mkdirSync(OUT, { recursive: true });

const problems = [];
const report = { base: BASE, maps: {}, results: {}, problems, ok: false };
const want = (cond, m) => { if (cond) console.log(`  ok ${m}`); else { problems.push(m); console.log(`  FALLO ${m}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const t0 = Date.now();
const browser = await launchBrowser({
  engine: 'chromium',
  puppeteerOpts: { headless: true, protocolTimeout: 600_000, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] },
});
let exitCode = 1;
let page = null;
try {
  page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  page.on('pageerror', (err) => problems.push(`error de página: ${err.message.split('\n')[0]}`));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' && !IGNORE.some((re) => re.test(text))) problems.push(`console.error: ${text.slice(0, 200)}`);
  });
  page.on('request', (req) => {
    if (FUNTICO_HOST.test(req.url())) problems.push(`petición a Funtico: ${req.url()}`);
    if (/\/community\//.test(req.url())) problems.push(`petición al relay en simulado: ${req.url()}`);
  });

  /** `map`/`result`: los uiBounds de la escena; lo de comunidad no puede salirse ni pisar otro texto o botón. */
  async function shoot(scene, tag, lang, rewards = false) {
    for (const [w, h] of VIEWPORTS) {
      await page.setViewport({ width: w, height: h });
      await sleep(700);
      const list = await page.evaluate((s) => window.__funtico.campaign[s].uiBounds(), scene);
      const c = list.find((b) => b.id === 'community');
      // en el resultado puede faltar solo si no cabe entera: a 568×320, o a 844×390 con el bloque de recompensas
      const mayHide = scene === 'result' && (h <= 320 || (rewards && h <= 390));
      if (scene === 'result') {
        const flag = await page.evaluate(() => window.__funtico.campaign.result.communityHidden);
        want(flag === !c, `${tag} ${lang} ${w}x${h}: communityHidden=${flag} y ${c ? 'se ve' : 'no se ve'}`);
        want(list.some((b) => b.id === 'rewards') === rewards, `${tag} ${lang} ${w}x${h}: ${rewards ? 'con' : 'sin'} recompensas`);
      }
      want(!!c || mayHide, `${tag} ${lang} ${w}x${h}: ${c ? 'se ve' : 'sin línea de comunidad'}`);
      if (c) {
        // el mapa puede desplazarse (tarjetas bajo el borde); el resultado entero tiene que caber
        want(c.x >= -0.5 && c.y >= -0.5 && c.x + c.w <= w + 0.5 && c.y + c.h <= h + 0.5 && c.fontPx >= 14, `${tag} ${w}x${h}: dentro y legible (${JSON.stringify([c.x, c.y, c.w, c.h, c.fontPx].map(Math.round))})`);
        const hit = list.filter((b) => b !== c && b.kind !== 'area' && c.x < b.x + b.w - 1 && b.x < c.x + c.w - 1 && c.y < b.y + b.h - 1 && b.y < c.y + c.h - 1);
        want(hit.length === 0, `${tag} ${w}x${h}: sin pisar nada (${hit.map((b) => b.id)})`);
      }
      // BACK (mapa) y los botones del resultado siguen dentro (las tarjetas del mapa sí pueden desplazarse)
      const out = list.filter((b) => (scene === 'result' ? b.kind === 'button' : b.id === 'back') && (b.x < -0.5 || b.y < -0.5 || b.x + b.w > w + 0.5 || b.y + b.h > h + 0.5));
      want(out.length === 0, `${tag} ${w}x${h}: botones dentro (${out.map((b) => b.id)})`);
      for (const b of list) if (b.kind === 'button' && (b.w < 43.5 || b.h < 43.5)) problems.push(`${tag} ${w}x${h}: ${b.id} de ${Math.round(b.w)}×${Math.round(b.h)}`);
      await page.screenshot({ path: `${OUT}/${tag}-${lang}-${w}x${h}.png` });
    }
    await page.setViewport({ width: 1280, height: 720 });
    await sleep(400);
  }

  async function openMap(name, query) {
    console.log(`mapa ${name}  (${Math.round((Date.now() - t0) / 1000)} s)`);
    await page.goto(`${BASE}/index.html?view=campaign&mock=1&qa=1&howto=0${query}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready() === true, { timeout: 60_000, polling: 200 });
    await sleep(800); // el objetivo se pide después de pintar el mapa
    return (report.maps[name] = await page.evaluate(() => ({ text: window.__funtico.campaign.map.community(), bounds: window.__funtico.campaign.map.uiBounds() })));
  }

  await page.goto(`${BASE}/index.html?mock=1&qa=1&howto=0`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.evaluate(() => localStorage.clear());
  await page.setViewport({ width: 390, height: 844 });
  const off = await openMap('off', '');
  want(off.text === null, 'apagado: el mapa no tiene objetivo');
  for (const k of ['closed', 'fail']) {
    const m = await openMap(k, `&community=${k}`);
    want(m.text === null && JSON.stringify(m.bounds) === JSON.stringify(off.bounds), `${k}: el mapa es el de siempre`);
  }
  await page.setViewport({ width: 1280, height: 720 });

  const open = await openMap('1', '&community=1');
  want(open.text === 'COMMUNITY GOAL 1234/5000', `mapa: «${open.text}»`);
  await shoot('map', 'map', 'en');
  await openMap('es', '&community=1&lang=es');
  await shoot('map', 'map', 'es');
  await openMap('ja', '&community=1&lang=ja');
  await shoot('map', 'map', 'ja');

  /** Juega el expediente 1 entero y devuelve el resultado. */
  async function play(name, query) {
    console.log(`expediente 1 ${name}  (${Math.round((Date.now() - t0) / 1000)} s)`);
    await page.goto(`${BASE}/campaign.html?chapter=1&mock=1&qa=1&fresh=1${query}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    // lista propia: playChapter1 corta al primer paso si la lista ya trae un fallo, y esperaríamos un resultado imposible
    const route = [];
    await playChapter1(page, chapter1Route(), route, [], () => {});
    if (route.length) { problems.push(...route); throw new Error(`expediente 1 ${name}: la ruta no termina`); }
    await page.waitForFunction(() => window.__funtico?.campaign?.state === 'result' && !!window.__funtico.campaign.result, { timeout: 60_000, polling: 250 });
    await sleep(1500);
    return (report.results[name] = await page.evaluate(() => {
      const r = window.__funtico.campaign.result;
      return { stars: r.stars, bridge: r.bridge, community: r.community, ids: r.uiBounds().map((b) => b.id) };
    }));
  }

  const won = await play('1', '&community=1');
  const v = won.community;
  want(won.stars >= 1 && v?.added >= 2 && v.added <= 10 && v.mine === v.added && v.current === 1234 + v.added, `resultado: 1 historia + pistas (${JSON.stringify(v)})`);
  want(won.ids.includes('community'), 'resultado: línea de comunidad');
  await shoot('result', 'result', 'en');
  const after = await openMap('tras-jugar', '&community=1');
  want(after.text === `COMMUNITY GOAL ${1234 + (v?.added ?? 0)}/5000`, `mapa tras jugar: «${after.text}»`);
  const uid = await page.evaluate(() => window.__funtico.campaign.map.userId());

  /** Abre el resultado del expediente 1 sin jugarlo (como campaign-rewards-e2e): es la misma escena, con otras métricas. */
  async function openResult(name, query) {
    console.log(`resultado ${name}  (${Math.round((Date.now() - t0) / 1000)} s)`);
    await page.goto(`${BASE}/campaign.html?chapter=1&mock=1&qa=1&howto=0&community=1${query}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await page.waitForFunction(() => window.__game?.scene?.scenes?.length > 2, { timeout: 60_000, polling: 200 });
    await sleep(4000); // el capítulo termina de arrancar
    await page.evaluate((userId) => window.__game.scene.start('CampaignResultScene', {
      chapter: 1, userId, metrics: { completed: true, time_s: 700, hints: 0, hint_max_level: 0, fails: 1, duel_losses: 0, optional: 2, actions: 50 },
      community: { clues: 2 }, // sin esto la escena no pregunta por el objetivo (campaignMain lo pasa al jugar)
    }), uid);
    await page.waitForFunction(() => !!window.__funtico?.campaign?.result?.community, { timeout: 20_000, polling: 200 });
    await sleep(400);
  }
  for (const lang of ['es', 'ja']) {
    for (const rewards of [false, true]) {
      await openResult(`${lang}${rewards ? ' con recompensas' : ''}`, `&lang=${lang}${rewards ? '&rewards=1' : ''}`);
      await shoot('result', rewards ? 'result-rewards' : 'result', lang, rewards);
    }
  }

  const failed = await play('fail', '&community=fail');
  want(failed.stars >= 1 && failed.bridge?.ok === true && !failed.community && !failed.ids.includes('community') && failed.ids.includes('next'), 'con fallo: resultado completo y sin comunidad');
  await page.screenshot({ path: `${OUT}/result-fail-1280x720.png` });

  report.ok = problems.length === 0;
  exitCode = report.ok ? 0 : 1;
} catch (err) {
  problems.push(String(err?.stack ?? err).split('\n').slice(0, 3).join(' | '));
  // dónde se quedó: captura y estado de QA junto al informe
  if (page) {
    await page.screenshot({ path: `${OUT}/error.png` }).catch(() => {});
    report.errorState = await page.evaluate(() => ({
      url: location.href, campaign: window.__funtico?.campaign?.state ?? null, qa: window.__qa?.state() ?? null,
    })).catch((e) => ({ error: String(e?.message ?? e) }));
    console.log(`estado al fallar: ${JSON.stringify(report.errorState).slice(0, 1500)}`);
  }
} finally {
  report.seconds = Math.round((Date.now() - t0) / 1000);
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close().catch(() => {});
}
console.log(exitCode === 0 ? `OK (${report.seconds} s)` : `FALLOS (${problems.length}, ${report.seconds} s):\n- ${problems.join('\n- ')}`);
process.exit(exitCode);
