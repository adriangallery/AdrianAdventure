// F3.4 (plan FUNTICO_ADVENTURE): Campaign de extremo a extremo en el build DESPLEGADO, en Chrome headless (puppeteer) a
// 390x844, en modo LIVE con un token real de jugador de staging:
//   lobby (live, auth) → CAMPAIGN → mapa leído del servidor (GetCampaignLevels: 5 niveles) → expediente 1 →
//   GetCampaignLevelConfig + StartCampaignLevel (relay → Funtico) → ruta crítica del capítulo 1 con la API de QA
//   (como campaign-e2e.mjs), durando más que el MinDurationSeconds del nivel → CompleteCampaignLevel con las métricas →
//   resultado con las estrellas DEL SERVIDOR → MAP → nueva lectura de niveles: el expediente 2 desbloqueado.
// Si el jugador ya había cerrado el 1 antes (2 ya abierto), vale igual: se apunta el estado previo y se exige que
// Complete devuelva estrellas y que el estado final sea coherente (2 abierto, BestStars del 1 ≥ las de este intento).
// El token NUNCA se imprime: las URLs no salen en los mensajes, los cuerpos pasan por `scrub` + `redact` y headless no
// pinta barra de direcciones en las capturas.
//
// Uso (trabajo pesado: navegador; desde la raíz del repo, lee qa/walkthrough.json):
//   FUNTICO_PLAYER_TOKEN="$(ssh macmini 'grep ^FUNTICO_PLAYER_TOKEN= ~/.secrets/funtico-staging.env | cut -d= -f2-')" \
//     turno-pesado -n FUNTICO_ADVENTURE -- node scripts/funtico/staging-campaign-e2e.mjs
// Variables: BASE_URL (por defecto https://funtico-adventure.adrianzero.com), SHOTS (por defecto /var/tmp/funtico/f3-4).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { chapter1Route, playChapter1, IGNORE } from './lib/campaign-route.mjs';

const BASE = (process.env.BASE_URL || 'https://funtico-adventure.adrianzero.com').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '/var/tmp/funtico/f3-4';
const TOKEN = (process.env.FUNTICO_PLAYER_TOKEN || '').trim();
if (!TOKEN) { console.error('falta FUNTICO_PLAYER_TOKEN en el entorno'); process.exit(2); }
const SIZE = { width: 390, height: 844, deviceScaleFactor: 2 };
/** Margen sobre MinDurationSeconds (reloj de pared del servidor entre Start y Complete). */
const MIN_MARGIN_S = 10;

const secrets = [TOKEN, encodeURIComponent(TOKEN)];
const scrub = (s) => secrets.reduce((t, k) => (k ? t.split(k).join('[redacted]') : t), String(s)).replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[jwt]');
const SENSITIVE = /token|jwt|signature|secret|password|email|wallet|address|userid|username|nickname/i;
/** Copia del cuerpo sin campos sensibles y con los LevelConfigJson recortados. */
function redact(v, depth = 0) {
  if (Array.isArray(v)) return v.map((x) => redact(x, depth + 1));
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (SENSITIVE.test(k)) o[k] = '[redacted]';
      else if (k === 'LevelConfigJson' && typeof x === 'string') o[k] = `${x.slice(0, 60)}… (${x.length} chars)`;
      else o[k] = redact(x, depth + 1);
    }
    return o;
  }
  return v;
}
const failures = [];
const fail = (m) => { failures.push(scrub(m)); console.log(`  FAIL ${scrub(m)}`); };
const ok = (m) => console.log(`  ok   ${scrub(m)}`);
const info = (m) => console.log(`  ..   ${scrub(m)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await mkdir(SHOTS, { recursive: true });
console.log(`Campaign LIVE en ${BASE} (390x844); capturas y log en ${SHOTS}`);
const browser = await puppeteer.launch({ headless: true, protocolTimeout: 600_000, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.createBrowserContext();
const page = await ctx.newPage();
const relay = [];
const t0 = Date.now();
page.on('pageerror', (e) => fail(`error de página: ${(e.stack || e.message).slice(0, 600)}`));
page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((re) => re.test(m.text())) && !/AudioContext|autoplay|favicon|play\(\) request/i.test(m.text())) fail(`console.error: ${m.text().slice(0, 300)}`); });
page.on('request', (r) => {
  const u = new URL(r.url());
  if (/funtico\.com$|azurewebsites\.net$/i.test(u.hostname)) fail(`petición directa a Funtico (debería ir por el relay): ${u.hostname}${u.pathname}`);
});
page.on('response', async (r) => {
  const u = new URL(r.url());
  if (!u.pathname.startsWith('/save-api/funtico/')) return;
  const p = u.pathname.replace('/save-api/funtico', '');
  const entry = { path: p, method: r.request().method(), status: r.status(), at: Date.now(), body: null };
  relay.push(entry);
  console.log(`  relay ${entry.method.padEnd(4)} ${p.padEnd(28)} ${entry.status}  (t+${((entry.at - t0) / 1000).toFixed(1)} s)`);
  if (/^\/Campaign\//.test(p)) {
    try { entry.body = JSON.parse(await r.text()); } catch { entry.body = null; }
  }
});
await page.setViewport(SIZE);

const menuB = () => window.__funtico?.menu?.uiBounds() ?? [];
const mapB = () => window.__funtico?.campaign?.map?.uiBounds() ?? [];
const resB = () => window.__funtico?.campaign?.result?.uiBounds() ?? [];
async function tapId(getter, id) {
  const b = (await page.evaluate(getter)).find((x) => x.id === id);
  if (!b) throw new Error(`no encuentro «${id}»`);
  await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(200);
}
const shot = (name) => page.screenshot({ path: path.join(SHOTS, name) });
/** Las respuestas del relay a `p` (las más recientes al final), con su cuerpo leído. */
async function calls(p) { await sleep(300); return relay.filter((r) => r.path === p); }
/** Levels del cuerpo de GetCampaignLevels (con o sin envoltorio del relay). */
const levelsOf = (b) => b?.Levels ?? b?.data?.Levels ?? b?.Data?.Levels ?? b?.value?.Levels ?? null;
const unwrap = (b) => (b && (b.data ?? b.Data ?? b.value)) || b;
const summary = (levels) => (levels ?? []).slice().sort((a, b) => a.Order - b.Order).map((l) => ({ order: l.Order, name: l.Name, status: l.Status, bestStars: l.BestStars, minDuration: l.MinDurationSeconds, configVersion: l.ConfigVersion }));

const out = { at: new Date().toISOString(), base: BASE, failures };
try {
  // 1. Lobby en live (auth = Initialize + nombre del jugador en la barra)
  await page.goto(`${BASE}/?token=${encodeURIComponent(TOKEN)}&game_id=361&howto=0&qa=1`, { waitUntil: 'load', timeout: 90_000 });
  await page.waitForFunction(() => window.__funtico?.menu, { timeout: 60_000 });
  const mode = await page.evaluate(() => window.__funtico.bridgeMode);
  out.bridgeMode = mode;
  (mode === 'live' ? ok : fail)(`puente en modo ${mode}`);
  await page.waitForFunction(() => window.__funtico.menu.uiBounds().some((b) => b.id === 'bar-user' && b.text), { timeout: 20_000 })
    .catch(() => fail('la barra no enseña el nombre del jugador en 20 s (auth)'));
  const name = (await page.evaluate(menuB)).find((b) => b.id === 'bar-user')?.text ?? '';
  (name && !/^(you|guest|player)$/i.test(name) ? ok : fail)(`auth OK: hay jugador en la barra (${name.length} caracteres)`);

  // 2. CAMPAIGN → mapa del servidor
  await tapId(menuB, 'card-campaign');
  await page.waitForFunction(() => window.__funtico.menu.selected() === 'campaign', { timeout: 5000 });
  await sleep(300);
  await tapId(menuB, 'play');
  await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready() === true, { timeout: 30_000, polling: 200 });
  const lv0 = (await calls('/Campaign/levels')).at(-1);
  const levels0 = levelsOf(lv0?.body);
  out.levelsBefore = summary(levels0);
  ((lv0?.status === 200 && levels0?.length === 5) ? ok : fail)(`GetCampaignLevels ${lv0?.status ?? 'sin llamada'}: ${levels0?.length ?? '?'} niveles`);
  for (const l of out.levelsBefore) info(`  nivel ${l.order} «${l.name}» Status ${l.status} BestStars ${l.bestStars} MinDuration ${l.minDuration}s v${l.configVersion}`);
  const cases0 = await page.evaluate(() => window.__funtico.campaign.map.cases());
  const srv0 = await page.evaluate(() => window.__funtico.campaign.map.server());
  out.mapBefore = cases0.map((c) => ({ chapter: c.chapter, state: c.state, stars: c.stars }));
  out.serverMapBefore = srv0 && { available: srv0.available, totalStars: srv0.totalStars, maxStars: srv0.maxStars, cases: srv0.cases.map((c) => ({ chapter: c.chapter, state: c.state, bestStars: c.bestStars, completed: c.completed })) };
  info(`mapa antes: ${out.mapBefore.map((c) => `${c.chapter}:${c.state}`).join(' ')} · servidor ${srv0?.totalStars}/${srv0?.maxStars}★`);
  (srv0?.available && srv0.cases.every((c) => c.levelId) ? ok : fail)('el mapa pinta los 5 expedientes del servidor (cada uno con su nivel)');
  (cases0.find((c) => c.chapter === 1)?.state === 'open' ? ok : fail)('expediente 1 abierto en el mapa');
  const c2before = cases0.find((c) => c.chapter === 2)?.state;
  out.previouslyCompleted = c2before === 'open';
  info(c2before === 'open' ? 'estado previo: el expediente 2 YA estaba abierto (el jugador cerró el 1 antes)' : `estado previo: expediente 2 «${c2before}»`);
  const minDur = Number(out.levelsBefore.find((l) => l.order === Math.min(...out.levelsBefore.map((x) => x.order)))?.minDuration ?? 45) || 45;
  await sleep(600);
  await shot('1-map-before.png');

  // 3. Expediente 1 → LevelConfig + StartCampaignLevel
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 90_000 }), tapId(mapB, 'case-1')]);
  await page.waitForFunction(() => { const l = window.__funtico?.campaign?.live; return !!l; }, { timeout: 60_000, polling: 200 });
  const live = await page.evaluate(() => window.__funtico.campaign.live);
  const st = (await calls('/Campaign/start-level')).at(-1);
  const tStart = st?.at ?? Date.now();
  out.start = { status: st?.status ?? null, body: redact(unwrap(st?.body)), prepared: live.ok ? { ok: true, configVersion: live.configVersion, chapter: live.data?.chapter, stateId: live.data?.state_id } : { ok: false, kind: live.kind, detail: live.detail } };
  ((st?.status === 200 && live.ok) ? ok : fail)(`StartCampaignLevel ${st?.status ?? 'sin llamada'}; prepareLevel ${live.ok ? `ok (v${live.configVersion}, state_id ${live.data?.state_id})` : `${live.kind}: ${live.detail}`}`);
  if (!live.ok) throw new Error('sin intento abierto: no se juega');

  // 4. Ruta crítica del capítulo 1; antes del último paso, esperar a pasar MinDurationSeconds (+ margen)
  const route = chapter1Route();
  const problems = [];
  const warnings = [];
  const lastIdx = route.steps.length - 1;
  await playChapter1(page, route, problems, warnings, async (_s, i) => {
    if (i === lastIdx - 1) {
      const el = (Date.now() - tStart) / 1000;
      if (el < minDur + MIN_MARGIN_S) { info(`ruta casi hecha a los ${el.toFixed(1)} s: espero a ${minDur + MIN_MARGIN_S} s`); await sleep((minDur + MIN_MARGIN_S - el) * 1000); }
    }
  });
  for (const p of problems) fail(`ruta: ${p}`);
  info(`ruta del capítulo 1: ${route.steps.length} pasos, ${warnings.length} avisos`);
  if (problems.length) throw new Error('la ruta no cerró el capítulo 1');

  // 5. Resultado: CompleteCampaignLevel y estrellas del servidor
  await page.waitForFunction(() => { const r = window.__funtico?.campaign?.result; return r?.live && r.live.state !== 'sending'; }, { timeout: 90_000, polling: 250 });
  const res = await page.evaluate(() => { const r = window.__funtico.campaign.result; return { stars: r.stars, metrics: r.metrics, bridge: r.bridge, live: r.live }; });
  const cp = (await calls('/Campaign/complete-level')).at(-1);
  const wall = ((cp?.at ?? Date.now()) - tStart) / 1000;
  const body = unwrap(cp?.body);
  out.complete = { status: cp?.status ?? null, wallSeconds: Number(wall.toFixed(1)), body: redact(body), shownStars: res.stars, bridge: res.bridge, metrics: res.metrics };
  info(`métricas: ${JSON.stringify(res.metrics)}; reloj de pared Start→Complete ${wall.toFixed(1)} s (MinDuration ${minDur} s)`);
  ((cp?.status === 200 && res.bridge?.ok) ? ok : fail)(`CompleteCampaignLevel ${cp?.status ?? 'sin llamada'}: ${JSON.stringify(redact(body))}`);
  const srvStars = res.bridge?.ok ? res.bridge.stars : null;
  (typeof srvStars === 'number' && srvStars >= 1 && res.bridge.isWin ? ok : fail)(`estrellas devueltas por el servidor: ${srvStars} (IsWin ${res.bridge?.isWin}, IsNewBest ${res.bridge?.isNewBest}, UnlockedLevelId ${res.bridge?.unlockedLevelId ? 'sí' : 'no'})`);
  (res.stars === srvStars ? ok : fail)(`la pantalla de resultado enseña ${res.stars}★ = las del servidor`);
  await sleep(800);
  await shot('2-result.png');

  // 6. MAP → nueva lectura del servidor: el 2 desbloqueado
  const nLevels = relay.filter((r) => r.path === '/Campaign/levels').length;
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 90_000 }), tapId(resB, 'map')]);
  await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready() === true, { timeout: 30_000, polling: 200 });
  const lv1 = (await calls('/Campaign/levels')).at(-1);
  const levels1 = levelsOf(lv1?.body);
  out.levelsAfter = summary(levels1);
  ((relay.filter((r) => r.path === '/Campaign/levels').length > nLevels && lv1?.status === 200) ? ok : fail)(`nueva lectura GetCampaignLevels ${lv1?.status}`);
  for (const l of out.levelsAfter) info(`  nivel ${l.order} «${l.name}» Status ${l.status} BestStars ${l.bestStars}`);
  const sorted = (levels1 ?? []).slice().sort((a, b) => a.Order - b.Order);
  const l1 = sorted[0];
  const l2 = sorted[1];
  (l2 && l2.Status !== 0 ? ok : fail)(`servidor: nivel 2 Status ${l2?.Status} (${l2?.Status === 0 ? 'bloqueado' : 'desbloqueado'})`);
  (l1 && l1.Status === 2 && l1.BestStars >= (srvStars ?? 0) ? ok : fail)(`servidor: nivel 1 Status ${l1?.Status} BestStars ${l1?.BestStars} (≥ ${srvStars})`);
  const cases1 = await page.evaluate(() => window.__funtico.campaign.map.cases());
  const srv1 = await page.evaluate(() => window.__funtico.campaign.map.server());
  out.mapAfter = cases1.map((c) => ({ chapter: c.chapter, state: c.state, stars: c.stars }));
  info(`mapa después: ${out.mapAfter.map((c) => `${c.chapter}:${c.state}`).join(' ')} · servidor ${srv1?.totalStars}/${srv1?.maxStars}★`);
  (cases1.find((c) => c.chapter === 2)?.state === 'open' ? ok : fail)('el mapa pinta el expediente 2 desbloqueado');
  (cases1.find((c) => c.chapter === 1)?.stars === l1?.BestStars ? ok : fail)(`el mapa pinta ${cases1.find((c) => c.chapter === 1)?.stars}★ en el 1 (BestStars del servidor ${l1?.BestStars})`);
  await sleep(600);
  await shot('3-map-after.png');
} catch (e) {
  fail(`excepción: ${(e.stack || e.message).slice(0, 800)}`);
} finally {
  await browser.close();
}
out.relay = relay.map(({ path: p, method, status, at }) => ({ path: p, method, status, t: Number(((at - t0) / 1000).toFixed(1)) }));
await writeFile(path.join(SHOTS, 'staging-campaign-e2e.json'), scrub(JSON.stringify(out, null, 2)));
console.log(failures.length ? `\n${failures.length} fallo(s)` : '\nCampaign LIVE: todo en verde');
process.exit(failures.length ? 1 : 0);
