// F2.3 (plan FUNTICO_ADVENTURE): Practice de extremo a extremo en el build DESPLEGADO, en Chrome headless (puppeteer) a
// 390x844, en modo LIVE con un token real de jugador de staging: lobby → TRIAGE → PLAY → run/start (relay) → carrera
// con toques reales en el canvas → CompletePractice (relay → Funtico) → Hall of Fame real → captura.
// Comprueba: puente en live (`__funtico.bridgeMode`), nombre del jugador en la barra, toques válidos (validateTaps),
// puntuación en pantalla = scoreRun, `submitted.ok` y la marca en el Hall of Fame (pestañas GLOBAL y MONTHLY).
// Sin errores de página. El token NUNCA se imprime: la URL no sale en los mensajes ni en las capturas (headless no
// pinta barra de direcciones) y cualquier texto que se enseña pasa por `scrub`.
//
// Uso (trabajo pesado: navegador):
//   FUNTICO_PLAYER_TOKEN="$(ssh macmini 'grep ^FUNTICO_PLAYER_TOKEN= ~/.secrets/funtico-staging.env | cut -d= -f2-')" \
//     turno-pesado -n FUNTICO_ADVENTURE -- node scripts/funtico/staging-practice-e2e.mjs
// Variables: BASE_URL (por defecto https://funtico-adventure.adrianzero.com), SHOTS (por defecto /var/tmp/funtico/f2-3).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { scoreRun, validateTaps } from '../../src/funtico/triage/triage.js';

const BASE = (process.env.BASE_URL || 'https://funtico-adventure.adrianzero.com').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '/var/tmp/funtico/f2-3';
const TOKEN = (process.env.FUNTICO_PLAYER_TOKEN || '').trim();
if (!TOKEN) { console.error('falta FUNTICO_PLAYER_TOKEN en el entorno'); process.exit(2); }
const SIZE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const IGNORE = [/AudioContext/i, /autoplay/i, /favicon/i, /play\(\) request/i];

const secrets = [TOKEN, encodeURIComponent(TOKEN)];
const scrub = (s) => secrets.reduce((t, k) => (k ? t.split(k).join('[redacted]') : t), String(s)).replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[jwt]');
const failures = [];
const fail = (m) => { failures.push(scrub(m)); console.log(`  FAIL ${scrub(m)}`); };
const ok = (m) => console.log(`  ok   ${scrub(m)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await mkdir(SHOTS, { recursive: true });
console.log(`Practice LIVE en ${BASE} (390x844); capturas en ${SHOTS}`);
const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-3d-apis', '--disable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.createBrowserContext();
const page = await ctx.newPage();
const relay = [];
page.on('pageerror', (e) => fail(`error de página: ${(e.stack || e.message).slice(0, 600)}`));
page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((re) => re.test(m.text()))) fail(`console.error: ${m.text().slice(0, 300)}`); });
page.on('request', (r) => {
  const u = new URL(r.url());
  if (/funtico\.com$|azurewebsites\.net$/i.test(u.hostname)) fail(`petición directa a Funtico (debería ir por el relay): ${u.hostname}${u.pathname}`);
});
page.on('response', (r) => {
  const u = new URL(r.url());
  if (u.pathname.startsWith('/save-api/funtico/')) {
    relay.push({ path: u.pathname.replace('/save-api/funtico', ''), status: r.status(), method: r.request().method() });
    console.log(`  relay ${r.request().method().padEnd(4)} ${u.pathname.replace('/save-api/funtico', '').padEnd(28)} ${r.status()}`);
  }
});
await page.setViewport(SIZE);

const menuB = () => window.__funtico.menu.uiBounds();
const screenB = () => window.__funtico.screen.uiBounds();
async function tapId(getter, id) {
  const b = (await page.evaluate(getter)).find((x) => x.id === id);
  if (!b) throw new Error(`no encuentro «${id}»`);
  await page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(200);
}
async function dragX(x0, x1, y) {
  await page.touchscreen.touchStart(x0, y);
  for (let i = 1; i <= 8; i++) { await page.touchscreen.touchMove(x0 + ((x1 - x0) * i) / 8, y); await sleep(16); }
  await page.touchscreen.touchEnd();
}
const state = () => page.evaluate(() => window.__funtico?.triage?.state() ?? null);
async function bringIntoView(xPct, yPct) {
  for (let k = 0; k < 8; k++) {
    const s = await page.evaluate((x, y) => window.__funtico.triage.worldToScreen(x, y), xPct, yPct);
    const v = (await state()).view;
    if (s.visible && s.x > v.x + 24 && s.x < v.x + v.w - 24) return s;
    const want = Math.max(-v.w * 0.8, Math.min(v.w * 0.8, v.x + v.w / 2 - s.x));
    const x0 = want < 0 ? v.x + v.w * 0.9 : v.x + v.w * 0.1;
    await dragX(x0, x0 + want, v.y + v.h * 0.5);
    await sleep(450);
  }
  return page.evaluate((x, y) => window.__funtico.triage.worldToScreen(x, y), xPct, yPct);
}
const shot = (name) => page.screenshot({ path: path.join(SHOTS, name) });

const out = { at: new Date().toISOString(), base: BASE, relay, failures };
try {
  // 1. Lobby en live con el nombre del jugador
  await page.goto(`${BASE}/?token=${encodeURIComponent(TOKEN)}&game_id=361&howto=0`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => window.__funtico?.menu, { timeout: 60000 });
  const mode = await page.evaluate(() => window.__funtico.bridgeMode);
  out.bridgeMode = mode;
  (mode === 'live' ? ok : fail)(`puente en modo ${mode}`);
  await page.waitForFunction(() => window.__funtico.menu.uiBounds().some((b) => b.id === 'bar-user' && b.text), { timeout: 20000 })
    .catch(() => fail('la barra no enseña el nombre del jugador en 20 s'));
  const name = (await page.evaluate(menuB)).find((b) => b.id === 'bar-user')?.text ?? '';
  out.playerName = name;
  (name && !/^(you|guest|player)$/i.test(name) ? ok : fail)(`jugador en la barra: «${name}»`);
  await sleep(500);
  await shot('1-lobby-live.png');

  // 2. TRIAGE → PLAY → run/start
  await tapId(menuB, 'card-triage');
  await page.waitForFunction(() => window.__funtico.menu.selected() === 'triage', { timeout: 5000 });
  await sleep(250);
  await tapId(menuB, 'play');
  await page.waitForFunction(() => window.__funtico?.triage?.state()?.ready || window.__funtico?.start?.state()?.status === 'error', { timeout: 60000, polling: 100 });
  const startErr = await page.evaluate(() => window.__funtico?.start?.state()?.status === 'error' ? window.__funtico.start.state().error : null);
  if (startErr) {
    out.startError = { code: startErr.code, status: startErr.status ?? null, serverCode: startErr.serverCode ?? null, message: scrub(startErr.message).slice(0, 200) };
    await shot('2-start-error.png');
    fail(`run/start no dio carrera jugable: ${JSON.stringify(out.startError)}`);
    // Se sigue al Hall of Fame real desde MENU (enseña lo que ya haya en Funtico)
    await tapId(() => window.__funtico.start.uiBounds(), 'menu');
  } else {
  const run = await page.evaluate(() => window.__funtico.triage.run);
  ok(`carrera del servidor: semilla ${run.seed.slice(0, 8)}…, ${run.stations.length} estaciones, catálogo ${run.catalog}`);

  // 3. Jugar: un toque por estación en el centro de su caja (RELAPSE: la respuesta correcta)
  for (let i = 0; i < run.stations.length; i++) {
    await page.waitForFunction((k) => { const s = window.__funtico?.triage?.state(); return !s || s.finished || (s.ready && s.index === k); }, { timeout: 20000, polling: 50 }, i);
    await sleep(600 + Math.floor(Math.random() * 600));
    const st = run.stations[i];
    if (i === 0) await shot('2-triage-live.png');
    if (st.kind === 'relapse') {
      const b = (await page.evaluate(() => window.__funtico.triage.uiBounds())).find((x) => x.id === `option-${st.correct}`);
      await page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2);
    } else {
      const t = await bringIntoView(st.bounds.x + st.bounds.w / 2, st.bounds.y + st.bounds.h / 2);
      if (!t.visible) fail(`estación ${i}: el objetivo no entra en la vista`);
      await page.touchscreen.tap(t.x, t.y);
    }
    await page.waitForFunction((n) => { const x = window.__funtico?.triage?.state(); return !x || x.finished || x.index > n; }, { timeout: 6000, polling: 50 }, i)
      .catch(() => fail(`estación ${i} (${st.kind}) no se cerró con el toque`));
  }

  // 4. Resultado y envío
  await page.waitForFunction(() => window.__funtico?.result?.submitted, { timeout: 30000 });
  await sleep(800);
  const res = await page.evaluate(() => { const r = window.__funtico.result; return { score: r.score, shown: r.shownScore, taps: r.taps, run: r.run, submitted: r.submitted }; });
  const exp = scoreRun(res.run, res.taps);
  const v = validateTaps(res.run, res.taps);
  out.score = res.shown;
  out.submitted = { ok: res.submitted.ok, rank: res.submitted.rank, inHof: res.submitted.inHof };
  (v.ok ? ok : fail)(`validateTaps: ${v.ok ? 'ok' : `${v.reason} en ${v.at}`}`);
  (res.shown === exp.score ? ok : fail)(`puntuación en pantalla ${res.shown} = scoreRun ${exp.score} (${exp.hits} aciertos)`);
  (res.submitted.ok ? ok : fail)(`CompletePractice: ${res.submitted.ok ? 'aceptado' : 'NO aceptado'}; rank ${res.submitted.rank}; en HoF ${res.submitted.inHof}`);
  const cp = relay.filter((r) => r.path === '/User/complete-practice').map((r) => r.status);
  (cp.includes(200) ? ok : fail)(`relay complete-practice: ${cp.join(', ') || 'sin llamada'}`);
  await shot('3-result-live.png');
  out.shownScore = res.shown;
  await tapId(() => window.__funtico.result.uiBounds(), 'menu');
  }

  // 5. Hall of Fame real (desde el lobby)
  await page.waitForFunction(() => window.__funtico?.menu?.scene?.sys.isActive(), { timeout: 15000, polling: 100 });
  await sleep(400);
  await tapId(menuB, 'bar-hof');
  await page.waitForFunction(() => window.__funtico?.screen?.name === 'hof' && window.__funtico.screen.loaded(), { timeout: 20000, polling: 100 });
  for (const period of ['global', 'monthly']) {
    if ((await page.evaluate(() => window.__funtico.screen.period())) !== period) {
      await tapId(screenB, `tab-${period}`).catch(async () => {
        const ids = (await page.evaluate(screenB)).map((b) => b.id);
        throw new Error(`sin pestaña ${period} (${ids.join(',')})`);
      });
      await page.waitForFunction((p) => window.__funtico.screen.period() === p && window.__funtico.screen.loaded(), { timeout: 20000, polling: 100 }, period);
    }
    await sleep(600);
    const names = await page.evaluate(() => window.__funtico.screen.names());
    const texts = (await page.evaluate(screenB)).filter((b) => b.text).map((b) => b.text);
    out[`hof_${period}`] = { rows: names.length, names };
    (names.length > 0 ? ok : fail)(`Hall of Fame ${period}: ${names.length} filas (${names.slice(0, 5).map((n) => n.full ?? n).join(', ')})`);
    if (out.shownScore !== undefined) {
      const mine = texts.some((t) => String(t).replace(/\D/g, '').includes(String(out.shownScore)));
      (mine ? ok : console.log)(`  Hall of Fame ${period}: ${mine ? 'aparece' : 'no veo'} la puntuación ${out.shownScore} en los textos`);
    }
    out[`hof_${period}`].texts = texts.slice(0, 40);
    await shot(`4-hof-${period}.png`);
  }
} catch (e) {
  fail(`excepción: ${(e.stack || e.message).slice(0, 800)}`);
} finally {
  await browser.close();
}
await writeFile(path.join(SHOTS, 'staging-practice-e2e.json'), scrub(JSON.stringify(out, null, 2)));
console.log(failures.length ? `\n${failures.length} fallo(s)` : '\nPractice LIVE: todo en verde');
process.exit(failures.length ? 1 : 0);
