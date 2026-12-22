// F12.10 (plan FUNTICO_ADVENTURE): archivos secretos en el build funtico en modo simulado
// (`?mock=1&qa=1&secrets=1&secretItems=N&floppies=N`). Cada situación, en su propio contexto del navegador y a la vez:
//   items     (es) mapa → tarjeta abierta → el caso entero, con recarga a mitad → mapa; estrellas y capítulos, intactos
//   idiomas   (en y ja) el mapa y el caso, medidos
//   sin       tarjeta cerrada que dice qué falta; tocarla o ir por URL no entra
//   mochila   la mochila falla: ni se abre ni se cuela por URL
//   apagado   sin `secrets`: el mapa de siempre, sin tarjeta y sin leer la mochila; por URL, al mapa
//   historia  con el interruptor encendido, el expediente 1 es el de siempre
// Capturas en 390×844, 844×390 y 568×320.
//   BASE_URL=http://127.0.0.1:4175 OUT=… node scripts/funtico/campaign-secrets-e2e.mjs   (ONLY=items,sin)
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '../lib/browser.mjs';
import { FUNTICO_HOST, IGNORE, callQa } from './lib/campaign-route.mjs';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const OUT = process.env.OUT || 'campaign-secrets-e2e';
const VIEWPORTS = [[390, 844], [844, 390], [568, 320]];
const PREFIX = 'adrian_adventure_funtico_campaign_';
/** Todo lo que hay en el mapa con los cinco casos: si la tarjeta se cuela apagada, sale aquí. */
const MAP_IDS = [...[1, 2, 3, 4, 5].flatMap((n) => ['', '-head', '-title', '-status'].map((s) => `case-${n}${s}`)), 'unlock-ape_costume', 'unlock-phone_theme', 'back', 'heading', 'total', 'unlocks'].sort();
mkdirSync(OUT, { recursive: true });

const problems = [];
const t0 = Date.now();
const secs = () => Math.round((Date.now() - t0) / 1000);
const wait = { timeout: 90_000, polling: 100 };

async function run(browser, name, fn) {
  const ctx = await browser.createBrowserContext();
  const lines = [];
  const want = (cond, m) => { lines.push(`  ${cond ? 'ok' : 'FALLO'} ${m}`); if (!cond) problems.push(`${name}: ${m}`); };
  try {
    const page = await ctx.newPage();
    await page.setViewport({ width: 390, height: 844 });
    page.on('pageerror', (e) => problems.push(`${name}: error de página: ${e.message.split('\n')[0]}`));
    page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((re) => re.test(m.text()))) problems.push(`${name}: console.error: ${m.text().slice(0, 200)}`); });
    page.on('request', (r) => { if (FUNTICO_HOST.test(r.url())) problems.push(`${name}: petición a Funtico: ${r.url()}`); });
    await fn(page, want);
  } catch (e) {
    problems.push(`${name}: ${String(e?.stack ?? e).split('\n').slice(0, 3).join(' | ')}`);
  }
  console.log(`${name} (acaba a los ${secs()} s)\n${lines.join('\n')}`);
  await ctx.close().catch(() => {});
}

const q = (lang, floppies, need = 1) => `mock=1&qa=1&howto=0&lang=${lang}&secrets=1&secretItems=${need}&floppies=${floppies}`;
const goto = (page, path) => page.goto(`${BASE}/${path}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
const mapReady = (page) => page.waitForFunction(() => /index\.html/.test(location.pathname) && window.__funtico?.campaign?.map?.ready() === true, wait);
async function openMap(page, query, access = null) {
  await goto(page, `index.html?view=campaign&${query}`);
  await mapReady(page);
  if (access) await page.waitForFunction((a) => window.__funtico.campaign.secrets?.access === a, wait, access);
}
const bounds = (page) => page.evaluate(() => window.__funtico.campaign.map.uiBounds());
const textOf = async (page, id) => (await bounds(page)).find((b) => b.id === id)?.text ?? '';
async function tap(page, id) {
  const b = (await bounds(page)).find((x) => x.id === id);
  await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
}
const store = (page) => page.evaluate((p) => Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith(p))), PREFIX);
const seed = (page) => page.evaluate((p) => {
  // `?lang=` es solo de QA: no se guarda ni pasa de página. El idioma del jugador, como en Ajustes, sí
  localStorage.setItem('adrian_adventure_funtico_lang', 'es');
  const id = window.__funtico.campaign.map.userId();
  localStorage.setItem(`${p}${id}_progress`, JSON.stringify({ v: 1, cases: { 1: { stars: 2, bestTimeS: 100, completions: 1 } }, active: {} }));
}, PREFIX);

async function resize(page, w, h) {
  await page.setViewport({ width: w, height: h });
  await page.waitForFunction((w, h) => {
    const c = document.querySelector('canvas');
    return innerWidth === w && c && Math.abs(c.clientWidth - w) < 2 && Math.abs(c.clientHeight - h) < 2;
  }, wait, w, h);
  await new Promise((r) => setTimeout(r, 400));
}
const hit = (a, b) => a.x + 1 < b.x + b.w && b.x + 1 < a.x + a.w && a.y + 1 < b.y + b.h && b.y + 1 < a.y + a.h;

/** El mapa con la tarjeta: textos sin pisarse y dentro de su tarjeta, y todo alcanzable (con desplazamiento si no cabe). */
async function shootMap(page, want, tag) {
  for (const [w, h] of VIEWPORTS) {
    await resize(page, w, h);
    await page.screenshot({ path: `${OUT}/map-${tag}-${w}x${h}.png` });
    const bad = [];
    const back = (await bounds(page)).find((b) => b.id === 'back');
    if (back.y + back.h > h + 1) bad.push('BACK fuera');
    // hasta el final del desplazamiento, si lo hay
    await page.mouse.move(w * 0.7, h / 2);
    await page.mouse.wheel({ deltaY: 3000 });
    await new Promise((r) => setTimeout(r, 300));
    const all = await bounds(page);
    const card = all.find((b) => b.id === 'secret');
    const texts = all.filter((b) => b.kind === 'text');
    for (const a of texts) for (const b of texts) if (a.id < b.id && hit(a, b)) bad.push(`${a.id} pisa ${b.id}`);
    for (const b of all.filter((x) => x.id.startsWith('secret-'))) {
      if (b.x < card.x || b.x + b.w > card.x + card.w + 1 || b.y < card.y || b.y + b.h > card.y + card.h + 1) bad.push(`${b.id} fuera de su tarjeta`);
      if (b.fontPx < 14) bad.push(`${b.id} texto de ${b.fontPx}px`);
      if (/\{|secret\.|sf\./.test(b.text)) bad.push(`${b.id}: «${b.text}»`);
    }
    if (card.h < 44 || card.w < 44) bad.push('tarjeta de menos de 44 px');
    if (card.x < 0 || card.x + card.w > w || card.y < 0 || card.y + card.h > h + 1) bad.push(`tarjeta fuera (${Math.round(card.y)}+${Math.round(card.h)} de ${h})`);
    if (h > w && hit(card, back)) bad.push('BACK la tapa');
    want(!bad.length, `mapa ${tag} ${w}x${h}${bad.length ? `: ${bad.join('; ')}` : ''}`);
    await page.screenshot({ path: `${OUT}/map-${tag}-${w}x${h}-abajo.png` });
    await page.mouse.wheel({ deltaY: -3000 });
  }
  await resize(page, 390, 844);
}

const playing = (page) => page.waitForFunction(() => /campaign\.html/.test(location.pathname) && window.__funtico?.campaign?.state === 'playing' && !!window.__qa, wait);
const flags = (page) => page.evaluate(() => ({ ...window.__game.registry.get('gameState').flags }));
const act = (page, verb, target) => callQa(page, { do: 'act', verb, target });
async function shootGame(page, tag) {
  for (const [w, h] of VIEWPORTS) {
    await resize(page, w, h);
    await new Promise((r) => setTimeout(r, 700));
    await page.screenshot({ path: `${OUT}/caso-${tag}-${w}x${h}.png` });
  }
  await resize(page, 390, 844);
}

/** Juega hasta el detector (con la luz y sin los ventiladores) comprobando que el orden importa. */
async function untilFound(page, want) {
  await callQa(page, { do: 'newGame' });
  await act(page, 'OPEN', 'hs_boxes');
  want(!(await flags(page)).sf_found, 'con los ventiladores puestos no se oye de dónde sale');
  await act(page, 'USE', 'hs_computer');
  await act(page, 'USE', 'hs_desk_lamp');
  await act(page, 'OPEN', 'hs_boxes');
  want((await flags(page)).sf_found === true, 'sin ruido y con luz, aparece el detector');
}
async function finish(page) {
  await act(page, 'PICK', 'hs_sf_mouse');
  await callQa(page, { do: 'use', item: 'broken_mouse', target: 'hs_boxes' });
  await act(page, 'USE', 'hs_computer');
  await page.waitForFunction(() => window.__funtico.campaign.state === 'result', wait);
}

const SITUATIONS = {
  async items(page, want) {
    await openMap(page, q('es', 1));
    await seed(page);
    await openMap(page, q('es', 1), 'open');
    const before = await store(page);
    want(/JUGAR/.test(await textOf(page, 'secret-status')), `abierta: «${await textOf(page, 'secret-status')}»`);
    await shootMap(page, want, 'es');
    await tap(page, 'secret');
    await playing(page);
    await untilFound(page, want);
    await shootGame(page, 'es');
    const hs = await page.evaluate(() => window.__game.registry.get('sceneData').regions.hotspots.map((h) => h.id));
    want(hs.includes('hs_sf_mouse') && !hs.includes('hs_alphapack') && !hs.includes('hs_desk_drawer'), 'los hotspots son los del archivo');
    want(await page.evaluate(() => !window.__funtico.metrics && !window.__funtico.campaign.result && !window.__funtico.campaign.live), 'sin recolector de métricas ni intento');
    await page.waitForFunction((p) => Object.keys(localStorage).some((k) => k.startsWith(p) && k.endsWith('_secret_beep_save')), wait, PREFIX);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await playing(page);
    await callQa(page, { do: 'newGame' });
    want((await flags(page)).sf_found === true, 'recargar sigue por donde iba');
    await finish(page);
    await page.screenshot({ path: `${OUT}/final-es-390x844.png` });
    want(/ARCHIVO SECRETO CERRADO/.test(await page.evaluate(() => document.getElementById('funtico-notice')?.textContent ?? '')), 'cierre con su aviso');
    await page.click('[data-id="notice-map"]');
    await mapReady(page);
    await page.waitForFunction(() => window.__funtico.campaign.secrets?.access === 'open', wait);
    want(/REPETIR/.test(await textOf(page, 'secret-status')), `de vuelta: «${await textOf(page, 'secret-status')}»`);
    const after = await store(page);
    const own = Object.keys(after).filter((k) => !(k in before));
    want(own.length === 1 && own[0].endsWith('_secret_beep') && Object.keys(before).every((k) => after[k] === before[k]), `solo se añade su clave (${own.join(', ')}); el progreso, igual`);
    want((await page.evaluate(() => window.__funtico.campaign.map.progress().cases['1'].stars)) === 2, 'las estrellas no se mueven');
  },
  async idiomas(page, want) {
    for (const lang of ['en', 'ja']) {
      await openMap(page, q(lang, 1), 'open');
      await shootMap(page, want, lang);
      // Cada idioma, de cero: sin esto `ja` reanudaba la partida que dejó `en` (ya con el detector hallado)
      await page.evaluate((p) => Object.keys(localStorage).filter((k) => k.startsWith(p) && k.includes('_secret_')).forEach((k) => localStorage.removeItem(k)), PREFIX);
      await goto(page, `campaign.html?secret=beep&${q(lang, 1)}`);
      await playing(page);
      await untilFound(page, want);
      await shootGame(page, lang);
    }
    await callQa(page, { do: 'journal' });
    await page.screenshot({ path: `${OUT}/diario-ja-390x844.png` });
  },
  async sin(page, want) {
    await openMap(page, q('es', 1, 3), 'closed');
    const s = await textOf(page, 'secret-status');
    want(/3 ÍTEMS/.test(s) && /TIENES 1/.test(s), `dice qué falta: «${s}»`);
    await shootMap(page, want, 'cerrada-es');
    await tap(page, 'secret');
    await new Promise((r) => setTimeout(r, 1500));
    want(/index\.html/.test(page.url()), 'tocarla no entra');
    await openMap(page, q('ja', 0, 3), 'closed');
    await shootMap(page, want, 'cerrada-ja');
    await goto(page, `campaign.html?secret=beep&${q('es', 1, 3)}`);
    await mapReady(page);
    want(await page.evaluate(() => !window.__game?.scene.getScene('GameScene')), 'por URL vuelve al mapa sin arrancar el juego');
    want(!Object.keys(await store(page)).some((k) => /secret/.test(k)), 'no se apunta nada');
  },
  async mochila(page, want) {
    await openMap(page, q('es', 'fail'), 'unknown');
    want(/NO SE PUDO LEER/.test(await textOf(page, 'secret-status')), 'avisa de que no se pudo leer');
    await shootMap(page, want, 'mochila-es');
    await goto(page, `campaign.html?secret=beep&${q('es', 'fail')}`);
    await page.waitForSelector('[data-id="notice-retry"]', { timeout: 60_000 });
    want(await page.evaluate(() => !window.__game), 'por URL avisa y no arranca el juego');
  },
  async apagado(page, want) {
    await openMap(page, 'mock=1&qa=1&howto=0&lang=en&floppies=5');
    const ids = (await bounds(page)).map((b) => b.id).filter((id) => !/-(rewards|hint)$/.test(id)).sort();
    want(JSON.stringify(ids) === JSON.stringify(MAP_IDS), `el mapa de siempre (${ids.filter((i) => !MAP_IDS.includes(i)).join(',') || 'nada de más'})`);
    want(await page.evaluate(() => !window.__funtico.campaign.secrets), 'nada instalado');
    for (const [w, h] of VIEWPORTS) { await resize(page, w, h); await page.screenshot({ path: `${OUT}/map-apagado-${w}x${h}.png` }); }
    await goto(page, 'campaign.html?secret=beep&mock=1&qa=1&howto=0&lang=en&floppies=5');
    await mapReady(page);
    want(true, 'por URL, al mapa');
  },
  async historia(page, want) {
    await goto(page, `campaign.html?chapter=1&fresh=1&${q('en', 0)}`);
    await playing(page);
    await callQa(page, { do: 'newGame' });
    const s = await page.evaluate(() => ({ scene: window.__game.registry.get('gameState').currentScene, metrics: !!window.__funtico.metrics, secrets: !!window.__funtico.campaign.secrets }));
    want(s.scene === 'outside' && s.metrics && !s.secrets, `el expediente 1, como siempre (${JSON.stringify(s)})`);
    want(!Object.keys(await store(page)).some((k) => /secret/.test(k)), 'sin claves de archivos secretos');
  },
};

const only = process.env.ONLY?.split(',');
const browser = await launchBrowser({
  engine: 'chromium',
  puppeteerOpts: { headless: true, protocolTimeout: 180_000, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] },
});
await Promise.all(Object.entries(SITUATIONS).filter(([n]) => !only || only.includes(n)).map(([n, fn]) => run(browser, n, fn)));
await browser.close().catch(() => {});
writeFileSync(`${OUT}/report.json`, JSON.stringify({ base: BASE, seconds: secs(), problems, ok: !problems.length }, null, 2));
console.log(problems.length ? `FALLOS (${problems.length}, ${secs()} s):\n- ${problems.join('\n- ')}` : `OK (${secs()} s)`);
process.exit(problems.length ? 1 : 0);
