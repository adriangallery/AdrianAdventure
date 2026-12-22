// F12.11 (plan FUNTICO_ADVENTURE): objetivo de comunidad en la Campaign, build funtico en modo simulado
// (`?mock=1&qa=1&community=1|closed|fail`; sin el parámetro, el interruptor está apagado).
//   off / closed / fail  el mapa es el de siempre
//   1                    línea del progreso en el mapa; se juega el expediente 1 y sale «tu aportación» en el resultado
//                        (en, es y ja; 390×844 y 844×390 sin salirse ni pisar nada; a 568×320 no hay hueco y el
//                        resultado no la pinta); el mapa la suma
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
  async function shoot(scene, tag, lang) {
    for (const [w, h] of VIEWPORTS) {
      await page.setViewport({ width: w, height: h });
      await sleep(700);
      const list = await page.evaluate((s) => window.__funtico.campaign[s].uiBounds(), scene);
      const c = list.find((b) => b.id === 'community');
      // en el resultado a 568×320 no hay hueco: no se pinta (el mapa la enseña); en el resto se ve
      const hidden = scene === 'result' && h <= 320;
      if (scene === 'result') {
        const flag = await page.evaluate(() => window.__funtico.campaign.result.communityHidden);
        want(flag === hidden, `${tag} ${lang} ${w}x${h}: communityHidden=${flag}`);
        want(list.some((b) => b.id === 'rewards'), `${tag} ${lang} ${w}x${h}: con recompensas`);
      }
      want(!!c === !hidden, `${tag} ${lang} ${w}x${h}: ${hidden ? 'sin línea de comunidad (pantalla baja)' : 'se ve'}`);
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

  for (const lang of ['es', 'ja']) {
    const r = await play(lang, `&community=1&lang=${lang}`);
    want(!!r.community, `resultado ${lang}: llega la comunidad`);
    await shoot('result', 'result', lang);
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
