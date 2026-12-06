// F5.1 (plan FUNTICO_ADVENTURE): puerta visual de los idiomas del build Funtico (dist-funtico/) en Chrome headless
// (puppeteer, mismo patrón que lobby-e2e.mjs). Para cada idioma (es, ja y en de control) y cada tamaño móvil (390x844,
// 844x390), con el idioma del navegador forzado y modo simulado, recorre: How to play (3 pasos de TRIAGE y de CAMPAIGN),
// lobby, Hall of Fame, Mis resultados (dos pestañas), Ajustes (selector de idioma), pregunta de idioma al primer PLAY de
// CAMPAIGN y mapa CASE FILES; luego Triage con ?lang= (estación SAMPLE/SYMPTOM, una RELAPSE y el resultado) y el
// resultado de Campaign (campaign.html, sembrado con unas métricas) y el mapa con ese progreso. En cada pantalla:
//   - captura PNG en $SHOTS (<lang>-<tamaño>-<n>-<pantalla>.png);
//   - todos los textos visibles de las escenas Funtico (recorrido del displayList) dentro del viewport;
//   - el texto de cada botón de uiBounds() dentro de su botón y sin palabras partidas (salvo ja); uiBounds() dentro
//     del viewport; un texto solo falla si el borde lo corta (del todo fuera o en la tarjeta vecina del carrusel, no);
//   - en ja, DotGothic16 cargada (document.fonts.check) antes de capturar.
// F5.1e (chapterPlay, ja): con el subconjunto woff2 cargado, ningún carácter del catálogo/UI/plantillas ni de los
// textos en pantalla cae a otra fuente: se pinta en canvas con "DotGothic16", monospace y con "DotGothic16", serif; si
// el glifo está, los dos bitmaps son idénticos; si cae al respaldo, difieren (comparar con monospace a secas no vale:
// Chrome desplaza el respaldo según las métricas de la primera fuente). Un control con ✓ (ausente) y あ comprueba que
// el detector distingue; si monospace y serif del sistema fueran la misma fuente CJK, un kanji ausente no se vería. ◀ ▶ no están ni en el TTF completo: caen a Press Start 2P, aceptado.
// Además (en en): elegir ES en Ajustes repinta en caliente Ajustes y el lobby, sin recargar.
// F5.1b: textos de la aventura en campaign.html?chapter=1 (muestra es por el gancho localize; QA sigue en inglés).
// Uso: npm run build:funtico && node scripts/funtico/i18n-e2e.mjs   Variables: SHOTS, ONLY (tamaños), LANGS, BASE_URL, STEPS
// (pasos: menus,triage,campaignResult,adventureText,chapterPlay,chapterPseudo).
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { requiredBySource } from '../i18n/font-subset.mjs';

const ROOT = path.resolve('dist-funtico');
const SHOTS = process.env.SHOTS || '/var/tmp/funtico/f5-1/i18n';
const SIZES = (process.env.ONLY || '390x844,844x390').split(',');
const LANGS = (process.env.LANGS || 'es,ja,en').split(',');
const IGNORE = [/AudioContext/i, /autoplay/i, /favicon/i, /play\(\) request/i, /Failed to load resource/i];
const SKIP_SCENES = new Set(['GameScene', 'UIScene', 'BootScene', 'PreloadScene', 'CampaignEntryScene']);
const DICT = Object.fromEntries(['en', 'es', 'ja'].map((l) => [l, JSON.parse(readFileSync(path.resolve(`src/funtico/i18n/locales/${l}.json`), 'utf8'))]));

const failures = [];
const fail = (m) => { failures.push(m); console.log(`  FAIL ${m}`); };
const ok = (m) => console.log(`  ok   ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.txt': 'text/plain', '.svg': 'image/svg+xml', '.map': 'application/json' };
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
await mkdir(SHOTS, { recursive: true });
console.log(`i18n e2e contra ${BASE}; capturas en ${SHOTS}`);

const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-3d-apis', '--disable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const parse = (s) => { const [w, h] = s.split('x').map(Number); return { width: w, height: h }; };
const vp = (s) => ({ ...parse(s), deviceScaleFactor: 1, isMobile: true, hasTouch: true });

const screenB = () => window.__funtico?.screen?.uiBounds() ?? [];
const menuB = () => window.__funtico?.menu?.uiBounds() ?? [];
const mapB = () => window.__funtico?.campaign?.map?.uiBounds() ?? [];
const triB = () => window.__funtico?.triage?.uiBounds() ?? [];
const resB = () => window.__funtico?.result?.uiBounds() ?? [];
const cresB = () => window.__funtico?.campaign?.result?.uiBounds() ?? [];

/** Textos visibles de las escenas activas (salvo las del motor del juego), en px CSS. */
function visibleTexts(skip) {
  const g = window.__funtico?.game || window.__game;
  if (!g) return [];
  const out = [];
  const walk = (key, list, parentVisible) => {
    for (const o of list) {
      if (!o.visible || o.alpha === 0 || !parentVisible) continue;
      if (o.type === 'Container') { walk(key, o.list, true); continue; }
      if (o.type === 'Text' && String(o.text).trim()) {
        const b = o.getBounds();
        const lines = typeof o.getWrappedText === 'function' ? o.getWrappedText().map(String) : [String(o.text)];
        if (b.width > 0 && b.height > 0) out.push({ scene: key, text: String(o.text).replace(/\n/g, '⏎').slice(0, 60), raw: String(o.text), lines, x: b.x, y: b.y, w: b.width, h: b.height, masked: !!o.mask || !!o.parentContainer?.mask });
      }
    }
  };
  for (const s of g.scene.getScenes(true)) {
    const key = s.sys.settings.key;
    if (skip.includes(key)) continue;
    walk(key, s.children.list, true);
  }
  return out;
}

const r0 = (n) => Math.round(n);

/** Comprobación de una pantalla: uiBounds en el viewport, textos dentro y textos de botones dentro de su botón. */
async function check(p, where, getter) {
  const { width, height } = parse(p.size);
  const tag = `[${p.lang} ${p.size}] ${where}`;
  const list = await p.page.evaluate(getter).catch(() => []);
  const texts = await p.page.evaluate(visibleTexts, [...SKIP_SCENES]);
  let bad = 0;
  if (!Array.isArray(list) || !list.length) { bad++; fail(`${tag}: uiBounds vacío`); }
  for (const b of list || []) {
    if (b.kind === 'area') continue;
    if (b.x < -1 || b.y < -1 || b.x + b.w > width + 1 || b.y + b.h > height + 1) { bad++; fail(`${tag}: «${b.id}» fuera del viewport (${r0(b.x)},${r0(b.y)} ${r0(b.w)}x${r0(b.h)})`); }
  }
  // Tarjetas vecinas del carrusel vertical del lobby: pueden asomar cortadas a propósito
  const neighbours = await p.page.evaluate(() => window.__funtico?.menu?.scene?.sys.isActive() ? (window.__funtico.menu.neighbourCards?.() ?? []) : []).catch(() => []);
  const inRect = (t, r) => { const cx = t.x + t.w / 2, cy = t.y + t.h / 2; return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h; };
  for (const t of texts) {
    if (t.masked) continue; // listas con máscara (filas a medias al desplazar)
    // Solo falla lo que el borde corta: un texto del todo fuera no se ve (p. ej. la tarjeta no elegida del carrusel)
    const outside = t.x + t.w <= 0 || t.y + t.h <= 0 || t.x >= width || t.y >= height;
    if (outside || neighbours.some((r) => inRect(t, r))) continue;
    if (t.x < -1 || t.y < -1 || t.x + t.w > width + 1 || t.y + t.h > height + 1) { bad++; fail(`${tag}: texto «${t.text}» (${t.scene}) cortado por el borde del viewport (${r0(t.x)},${r0(t.y)} ${r0(t.w)}x${r0(t.h)})`); }
  }
  for (const b of (list || []).filter((x) => x.kind === 'button')) {
    for (const t of texts) {
      const cx = t.x + t.w / 2, cy = t.y + t.h / 2;
      if (cx < b.x || cx > b.x + b.w || cy < b.y || cy > b.y + b.h) continue;
      if (t.w * t.h > b.w * b.h) continue; // un texto mayor que el botón no es su etiqueta (fondo, panel)
      if (t.x < b.x - 1 || t.x + t.w > b.x + b.w + 1 || t.y < b.y - 1 || t.y + t.h > b.y + b.h + 1) { bad++; fail(`${tag}: texto «${t.text}» se sale del botón «${b.id}» (${r0(t.w)}x${r0(t.h)} en ${r0(b.w)}x${r0(b.h)})`); }
      // Ninguna palabra partida por el ajuste de línea (en japonés no hay espacios: cortar entre caracteres es normal)
      if (p.lang !== 'ja' && t.lines.length > 1) {
        const words = new Set(t.raw.split(/\s+/).filter(Boolean));
        const broken = t.lines.flatMap((l) => l.split(/\s+/).filter(Boolean)).filter((w) => !words.has(w));
        if (broken.length) { bad++; fail(`${tag}: el botón «${b.id}» parte una palabra («${t.lines.map((l) => l.trim()).join('/')}»)`); }
      }
    }
  }
  if (p.lang === 'ja') {
    const font = await p.page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px "DotGothic16"', 'あ漢'); });
    if (!font) { bad++; fail(`${tag}: DotGothic16 sin cargar`); }
  }
  if (!bad) ok(`${tag}: ${(list || []).length} elementos y ${texts.length} textos dentro${p.lang === 'ja' ? ', DotGothic16 cargada' : ''}`);
  return texts;
}

let n = 0;
const shot = async (p, name) => { await sleep(250); await p.page.screenshot({ path: path.join(SHOTS, `${p.lang}-${p.size}-${String(++n).padStart(2, '0')}-${name}.png`) }); };
async function look(p, name, getter) { const t = await check(p, name, getter); await shot(p, name); return t; }

async function tap(p, getter, id) {
  const b = (await p.page.evaluate(getter)).find((x) => x.id === id);
  if (!b) throw new Error(`[${p.lang} ${p.size}] no encuentro «${id}»`);
  await p.page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(200);
}
const onScreen = (p, name) => p.page.waitForFunction((nm) => window.__funtico?.screen?.name === nm && window.__funtico.screen.scene.sys.isActive(), { timeout: 15000, polling: 100 }, name);
const onLobby = (p) => p.page.waitForFunction(() => window.__funtico?.menu?.scene?.sys.isActive() && !window.__funtico?.screen, { timeout: 15000, polling: 100 });
const lobbyReady = async (p) => { await onLobby(p); await p.page.waitForFunction(() => window.__funtico.menu.uiBounds().some((b) => b.id === 'bar-user'), { timeout: 10000 }); await sleep(300); };

async function newPage(lang, size) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => fail(`[${lang} ${size}] error de página: ${(e.stack || e.message).slice(0, 400)}`));
  page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((re) => re.test(m.text()))) fail(`[${lang} ${size}] console.error: ${m.text().slice(0, 200)}`); });
  // Idioma del navegador = el probado (así la pregunta de idioma sale con él preseleccionado)
  const tagFor = { en: 'en-US', es: 'es-ES', ja: 'ja-JP' }[lang];
  await page.evaluateOnNewDocument((t) => {
    Object.defineProperty(navigator, 'language', { get: () => t });
    Object.defineProperty(navigator, 'languages', { get: () => [t] });
  }, tagFor);
  await page.setViewport(vp(size));
  return { ctx, page };
}

async function menus(lang, size) {
  const { ctx, page } = await newPage(lang, size);
  const p = { page, size, lang };
  await page.goto(`${BASE}/?mock=1`, { waitUntil: 'load' });
  // How to play (TRIAGE, automático la primera vez)
  await onScreen(p, 'howto');
  await look(p, 'howto-triage-1', screenB);
  await tap(p, screenB, 'next');
  await look(p, 'howto-triage-2', screenB);
  await tap(p, screenB, 'next');
  await look(p, 'howto-triage-3', screenB);
  await tap(p, screenB, 'done');
  await lobbyReady(p);
  const lobbyTexts = await look(p, 'lobby', menuB);
  const want = DICT[lang]['lobby.play'];
  (lobbyTexts.some((t) => t.text === want) ? ok : fail)(`[${lang} ${size}] el lobby está en ${lang} (PLAY = «${want}»)`);
  // How to play de CAMPAIGN (botón del lobby con la tarjeta CAMPAIGN elegida)
  await tap(p, menuB, 'card-campaign');
  await sleep(300);
  await look(p, 'lobby-campaign', menuB);
  await tap(p, menuB, 'howto');
  await onScreen(p, 'howto');
  await look(p, 'howto-campaign-1', screenB);
  await tap(p, screenB, 'next');
  await look(p, 'howto-campaign-2', screenB);
  await tap(p, screenB, 'next');
  await look(p, 'howto-campaign-3', screenB);
  await tap(p, screenB, 'done');
  await lobbyReady(p);
  // Hall of Fame
  await tap(p, menuB, 'bar-hof');
  await onScreen(p, 'hof');
  await page.waitForFunction(() => window.__funtico.screen.loaded(), { timeout: 10000 });
  await look(p, 'hof', screenB);
  await tap(p, screenB, 'bar-back');
  await lobbyReady(p);
  // Mis resultados
  await tap(p, menuB, 'bar-results');
  await onScreen(p, 'results');
  await look(p, 'results-triage', screenB);
  await tap(p, screenB, 'tab-campaign');
  await look(p, 'results-campaign', screenB);
  await tap(p, screenB, 'bar-back');
  await lobbyReady(p);
  // Ajustes con el selector de idioma
  await tap(p, menuB, 'bar-settings');
  await onScreen(p, 'settings');
  const ids = (await page.evaluate(screenB)).map((b) => b.id);
  (['lang-en', 'lang-es', 'lang-ja'].every((i) => ids.includes(i)) ? ok : fail)(`[${lang} ${size}] Ajustes con EN/ES/日本語`);
  await look(p, 'settings', screenB);
  if (lang === 'en') {
    // Cambio en caliente: ES en Ajustes → Ajustes y lobby en castellano sin recargar
    const nav0 = await page.evaluate(() => performance.getEntriesByType('navigation').length + ':' + performance.timeOrigin);
    await tap(p, screenB, 'lang-es');
    await sleep(500);
    await onScreen(p, 'settings');
    const st = await page.evaluate(visibleTexts, [...SKIP_SCENES]);
    (st.some((t) => t.text === DICT.es['settings.close']) ? ok : fail)(`[${lang} ${size}] tras tocar ES, Ajustes se repinta («${DICT.es['settings.close']}»)`);
    await shot(p, 'settings-hot-es');
    await tap(p, screenB, 'close');
    await lobbyReady(p);
    const lt = await page.evaluate(visibleTexts, [...SKIP_SCENES]);
    const nav1 = await page.evaluate(() => performance.getEntriesByType('navigation').length + ':' + performance.timeOrigin);
    (lt.some((t) => t.text === DICT.es['lobby.play']) && lt.some((t) => t.text === DICT.es['mode.triage']) && nav0 === nav1 ? ok : fail)(`[${lang} ${size}] el lobby sale en castellano sin recargar («${DICT.es['lobby.play']}», «${DICT.es['mode.triage']}»)`);
    await shot(p, 'lobby-hot-es');
    // y se deja como estaba
    await tap(p, menuB, 'bar-settings');
    await onScreen(p, 'settings');
    await tap(p, screenB, 'lang-en');
    await sleep(400);
    await page.evaluate(() => localStorage.removeItem('adrian_adventure_funtico_lang'));
  }
  await tap(p, screenB, 'close');
  await lobbyReady(p);
  // Pregunta de idioma al primer PLAY de CAMPAIGN
  await tap(p, menuB, 'card-campaign');
  await sleep(300);
  await tap(p, menuB, 'play');
  try {
    await onScreen(p, 'language');
    const sel = await page.evaluate(() => window.__funtico.screen.selected());
    (sel === lang ? ok : fail)(`[${lang} ${size}] la pregunta de idioma preselecciona ${sel} (navegador ${lang})`);
    await look(p, 'language', screenB);
    await page.evaluate((l) => window.__funtico.screen.pick(l), lang);
    await sleep(300);
    await page.evaluate(() => window.__funtico.screen.go());
  } catch (e) { fail(`[${lang} ${size}] sin pregunta de idioma: ${String(e.message).split('\n')[0]}`); }
  await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready(), { timeout: 30000 });
  await sleep(400);
  await look(p, 'map', mapB);
  await ctx.close();
}

async function triage(lang, size) {
  const { ctx, page } = await newPage(lang, size);
  const p = { page, size, lang };
  await page.goto(`${BASE}/?mock=1&howto=0&lang=${lang}&seed=i18n-e2e`, { waitUntil: 'load' });
  await lobbyReady(p);
  await tap(p, menuB, 'card-triage');
  await sleep(300);
  await tap(p, menuB, 'play');
  // Inicio de Triage (la escena recién abierta, antes de la primera estación)
  await page.waitForFunction(() => window.__funtico?.triage?.scene?.sys.isActive?.() ?? !!window.__funtico?.triage, { timeout: 60000, polling: 50 });
  await sleep(150);
  await look(p, 'triage-start', triB);
  await page.waitForFunction(() => window.__funtico?.triage?.state()?.ready, { timeout: 60000, polling: 100 });
  const run = await page.evaluate(() => window.__funtico.triage.run);
  const seen = new Set();
  for (let i = 0; i < run.stations.length; i++) {
    const ready = await page.waitForFunction((k) => { const s = window.__funtico?.triage?.state(); return s && (s.finished || s.index >= k); }, { timeout: 8000, polling: 50 }, i).then(() => true, () => false);
    if (!ready) { fail(`[${lang} ${size}] la estación ${i} no llega`); break; }
    if ((await page.evaluate(() => window.__funtico.triage.state())).finished) break;
    await sleep(400);
    const st = run.stations[i];
    if (!seen.has(st.kind)) { seen.add(st.kind); await look(p, `triage-${st.kind}`, triB); }
    if (st.kind === 'relapse') await page.evaluate((c) => window.__funtico.triage.pickOption(c), st.correct);
    else await page.evaluate((b) => window.__funtico.triage.tapWorld(b.x + b.w / 2, b.y + b.h / 2), st.bounds);
    if (seen.has('relapse') && seen.size >= 2) break;
  }
  if (!seen.has('relapse')) fail(`[${lang} ${size}] Triage sin RELAPSE en la semilla`);
  // Se acaba el turno: resultado
  await sleep(400);
  await page.evaluate(() => window.__funtico.triage.warp(10 * 60 * 1000));
  await page.waitForFunction(() => window.__funtico?.result?.submitted, { timeout: 20000 }).catch(() => fail(`[${lang} ${size}] sin resultado de Triage`));
  await sleep(600);
  await look(p, 'triage-result', resB);
  await ctx.close();
}

async function campaignResult(lang, size) {
  const { ctx, page } = await newPage(lang, size);
  const p = { page, size, lang };
  await page.goto(`${BASE}/campaign.html?chapter=1&mock=1&lang=${lang}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => window.__game && window.__funtico?.campaign?.ctx !== undefined && window.__game.scene.getScene('CampaignResultScene'), { timeout: 90_000, polling: 250 });
  await page.waitForFunction(() => window.__game.scene.isActive('GameScene'), { timeout: 90_000, polling: 250 }).catch(() => undefined);
  await page.evaluate(() => {
    const g = window.__game;
    const h = window.__funtico.campaign;
    for (const k of ['GameScene', 'UIScene']) if (g.scene.isActive(k)) g.scene.pause(k);
    h.state = 'result';
    g.scene.start('CampaignResultScene', { chapter: 1, userId: h.userId, metrics: { completed: 1, time_s: 420, hints: 1, hint_max_level: 1, fails: 2, duel_losses: 0, optional: 1, actions: 80 } });
    g.scene.bringToTop('CampaignResultScene');
  });
  await page.waitForFunction(() => window.__funtico?.campaign?.result, { timeout: 15000 });
  await sleep(800);
  await look(p, 'campaign-result', cresB);
  // El mapa con el caso 1 cerrado (misma sesión simulada)
  await page.goto(`${BASE}/?mock=1&view=campaign&lang=${lang}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready(), { timeout: 30000 });
  await sleep(400);
  await look(p, 'map-progress', mapB);
  await ctx.close();
}

// F5.1b: textos de la AVENTURA por el gancho `localize`: en es, una frase de la muestra (es.json) sale traducida en el
// bocadillo mientras getSpeech() (QA) sigue en inglés; una frase sin traducir sale en inglés; los verbos del panel salen
// en español. En en/ja (sin muestra) todo sigue en inglés.
const ADV_EN = "A rusty mailbox. Something's still wedged at the bottom, under the bills.";
const ADV_ES = 'Un buzón oxidado. Aún queda algo encajado en el fondo, debajo de las facturas.';
const ADV_MISS = 'Zzz. This line is not in the catalogue (e2e 4711).';
async function adventureText(lang, size) {
  if (size !== SIZES[0]) return; // una vez por idioma basta
  const { ctx, page } = await newPage(lang, size);
  await page.goto(`${BASE}/campaign.html?chapter=1&mock=1&lang=${lang}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => window.__game?.scene.isActive('UIScene') && window.__game.scene.getScene('UIScene').dialogueBox, { timeout: 90_000, polling: 250 });
  const said = async (text) => page.evaluate((t) => {
    const ui = window.__game.scene.getScene('UIScene');
    // directo al DialogueBox y leído en el mismo tic: la cinemática de entrada no puede pisarlo entre medias
    const box = ui.dialogueBox;
    void box.say(t);
    return { shown: box.fullMessage, qa: box.sourceMessage };
  }, text);
  const want = lang === 'es' ? ADV_ES : expectedOf(lang, ADV_EN); // es: literal fijo; ja: lo que diga el catálogo
  const a = await said(ADV_EN);
  if (a.shown === want && a.qa === ADV_EN) ok(`[${lang}] aventura: bocadillo «${a.shown.slice(0, 40)}…», QA en inglés`);
  else fail(`[${lang}] aventura: bocadillo ${JSON.stringify(a)} (esperaba «${want}»)`);
  const b = await said(ADV_MISS);
  if (b.shown === ADV_MISS) ok(`[${lang}] aventura: sin traducción cae al inglés`);
  else fail(`[${lang}] aventura: sin traducción ${JSON.stringify(b)}`);
  const verbs = await page.evaluate(() => {
    const out = [];
    const walk = (list) => { for (const o of list) { if (o.type === 'Text' && o.visible) out.push(o.text); if (o.list) walk(o.list); } };
    walk(window.__game.scene.getScene('UIScene').children.list);
    return out;
  });
  const wantVerb = lang === 'es' ? 'Mirar' : expectedOf(lang, 'Look');
  if (verbs.some((t) => t === wantVerb || t === `${wantVerb} at` || t === expectedOf(lang, 'Look at'))) ok(`[${lang}] aventura: verbo «${wantVerb}» en el panel`);
  else fail(`[${lang}] aventura: no encuentro el verbo «${wantVerb}» (${verbs.slice(0, 12).join(' | ')})`);
  await ctx.close();
}

// ── F5.1d: primeros pasos del capítulo 1 en es/ja (LOOK, diálogo con opciones, diario) y pseudo-idioma ──────────
const { adventureKey } = await import('../i18n/i18n-extract.mjs');
const ADV = Object.fromEntries(['es', 'ja'].map((l) => [l, JSON.parse(readFileSync(path.resolve(`src/i18n/adventure/${l}.json`), 'utf8')).strings ?? {}]));
const CAPS = { Á: 'A', É: 'E', Í: 'I', Ó: 'O', Ú: 'U', Ü: 'U' };
/** Lo que debe pintar el juego para un texto inglés en `lang` (misma regla que el traductor: catálogo, si no inglés). */
const expectedOf = (lang, en) => {
  const hit = ADV[lang]?.[adventureKey(en)];
  if (!hit) return en;
  return lang === 'es' ? hit.replace(/[ÁÉÍÓÚÜ]/g, (c) => CAPS[c]) : hit;
};

/** Textos Phaser visibles del motor (UIScene y GameScene), en px CSS. */
function gameTexts() {
  const g = window.__game;
  const out = [];
  const canvas = g.canvas.getBoundingClientRect();
  const sx = canvas.width / g.scale.width, sy = canvas.height / g.scale.height;
  const walk = (key, list) => {
    for (const o of list) {
      if (!o.visible || o.alpha === 0) continue;
      if (o.type === 'Container') { walk(key, o.list); continue; }
      if (o.type === 'Text' && String(o.text).trim()) {
        const b = o.getBounds();
        const cam = o.scene.cameras.main;
        const sf = o.scrollFactorX ?? 1;
        const x = (b.x - cam.scrollX * sf) * (sf ? cam.zoom : 1), y = (b.y - cam.scrollY * sf) * (sf ? cam.zoom : 1);
        out.push({ scene: key, text: String(o.text), font: o.style.fontFamily, x: canvas.x + x * sx, y: canvas.y + y * sy, w: b.width * sx * (sf ? cam.zoom : 1), h: b.height * sy * (sf ? cam.zoom : 1), masked: !!o.mask || !!o.parentContainer?.mask });
      }
    }
  };
  for (const key of ['GameScene', 'UIScene']) { const sc = g.scene.getScene(key); if (sc?.sys.isActive()) walk(key, sc.children.list); }
  return out;
}

/** Textos DOM visibles del diario (hojas de texto con su caja). */
function journalTexts() {
  const root = document.getElementById('journal-phone');
  if (!root) return [];
  const out = [];
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    const t = n.textContent.trim();
    if (!t) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    const b = r.getBoundingClientRect();
    const el = n.parentElement;
    if (!b.width || getComputedStyle(el).visibility === 'hidden') continue;
    out.push({ text: t, x: b.x, y: b.y, w: b.width, h: b.height, font: getComputedStyle(el).fontFamily });
  }
  const pr = root.getBoundingClientRect();
  return { phone: { x: pr.x, y: pr.y, w: pr.width, h: pr.height }, texts: out };
}

function edgeCut(tag, list, width, height, box) {
  let bad = 0;
  for (const t of list) {
    if (t.masked) continue;
    const outside = t.x + t.w <= 0 || t.y + t.h <= 0 || t.x >= width || t.y >= height;
    if (outside) continue;
    const r = box ?? { x: 0, y: 0, w: width, h: height };
    if (t.x < r.x - 1 || t.y < r.y - 1 || t.x + t.w > r.x + r.w + 1 || t.y + t.h > r.y + r.h + 1) { bad++; fail(`${tag}: «${t.text.slice(0, 50)}» cortado (${r0(t.x)},${r0(t.y)} ${r0(t.w)}x${r0(t.h)})`); }
  }
  return bad;
}

async function openChapter(lang, size, extra = '') {
  const { ctx, page } = await newPage(lang, size);
  await page.goto(`${BASE}/campaign.html?chapter=1&mock=1&fresh=1&qa=1&lang=${lang}${extra}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => window.__qa && window.__game?.scene.isActive('UIScene') && window.__game.scene.getScene('UIScene').dialogueBox, { timeout: 90_000, polling: 250 });
  await page.evaluate(() => window.__qa.dismissAll()).catch(() => {});
  return { ctx, page, p: { page, size, lang } };
}

const JA_FALLBACK_OK = new Set([...'◀▶']);
/** En el navegador: caracteres de `chars` que DotGothic16 no pinta (con respaldo monospace o serif salen distintos). */
function fallbackChars(chars) {
  const cv = document.createElement('canvas'); cv.width = 40; cv.height = 40;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const draw = (font, c) => { g.clearRect(0, 0, 40, 40); g.font = font; g.fillStyle = '#000'; g.textBaseline = 'alphabetic'; g.fillText(c, 4, 30); return g.getImageData(0, 0, 40, 40).data; };
  const same = (a, b) => { for (let i = 3; i < a.length; i += 4) if (a[i] !== b[i]) return false; return true; };
  return [...chars].filter((c) => c.trim() && !same(draw('24px "DotGothic16", monospace', c), draw('24px "DotGothic16", serif', c)));
}

const LOOK_EN = "A rusty mailbox. Something's still wedged at the bottom, under the bills.";

async function chapterPlay(lang, size) {
  if (lang === 'en') return;
  const { width, height } = parse(size);
  const { ctx, page, p } = await openChapter(lang, size);
  const tag = `[${lang} ${size}] capítulo`;
  // (1) LOOK con el texto en pantalla
  void page.evaluate(() => window.__qa.act('LOOK', 'hs_mailbox', [], 5000).catch(() => {}));
  await page.waitForFunction(() => { const b = window.__game.scene.getScene('UIScene').dialogueBox; return b.sourceMessage && b.sourceMessage.includes('mailbox'); }, { timeout: 30_000, polling: 100 }).catch(() => {});
  await sleep(1500);
  const look = await page.evaluate(() => { const b = window.__game.scene.getScene('UIScene').dialogueBox; return { shown: b.fullMessage, qa: b.getSpeech?.()?.text ?? b.sourceMessage, src: b.sourceMessage }; });
  const want = expectedOf(lang, look.src || LOOK_EN);
  if (look.src && look.shown === want && look.qa === look.src) ok(`${tag}: LOOK pinta «${want.slice(0, 40)}…» y la QA lee el inglés`);
  else fail(`${tag}: LOOK ${JSON.stringify(look)} (esperaba «${want}»)`);
  let texts = await page.evaluate(gameTexts);
  let bad = edgeCut(`${tag} LOOK`, texts, width, height);
  if (lang === 'ja') {
    const pixel = texts.filter((t) => /Press Start 2P/.test(t.font) && !/DotGothic16/.test(t.font));
    if (pixel.length) { bad++; fail(`${tag}: textos del motor sin DotGothic16: ${pixel.slice(0, 5).map((t) => t.text.slice(0, 20)).join(' | ')}`); }
    const f = await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px DotGothic16'); });
    if (!f) { bad++; fail(`${tag}: document.fonts.check('16px DotGothic16') = false`); }
    const want = [...new Set([...Object.values(requiredBySource()).join(''), ...texts.map((t) => t.text).join('')])].filter((c) => !JA_FALLBACK_OK.has(c));
    const fb = await page.evaluate(fallbackChars, want.join(''));
    const ctl = await page.evaluate(fallbackChars, '✓あ'); // control: ✓ no está en DotGothic16, あ sí
    if (ctl.join('') !== '✓') { bad++; fail(`${tag}: el detector de glifos no distingue (control ✓あ → ${JSON.stringify(ctl)})`); }
    if (fb.length) { bad++; fail(`${tag}: ${fb.length} caracteres sin glifo en el subconjunto DotGothic16: ${fb.slice(0, 40).join('')}`); }
    else ok(`${tag}: ${want.length} caracteres (catálogo, UI, plantillas y pantalla) con glifo en el subconjunto`);
  }
  if (!bad) ok(`${tag} LOOK: ${texts.length} textos dentro${lang === 'ja' ? ', todos con DotGothic16' : ''}`);
  await shot(p, 'cap1-look');
  await page.waitForFunction(() => !window.__game.scene.getScene('UIScene').dialogueBox.sourceMessage?.includes('mailbox'), { timeout: 20_000, polling: 200 }).catch(() => {});
  await page.evaluate(() => window.__qa.dismissAll()).catch(() => {});
  // (2) diario
  await page.evaluate(() => window.__qa.openJournal('goals')).catch((e) => fail(`${tag}: diario ${String(e).slice(0, 120)}`));
  await sleep(600);
  const j = await page.evaluate(journalTexts);
  if (!j.texts?.length) fail(`${tag}: diario sin textos`);
  else {
    const tab = j.texts.find((t) => t.text === expectedOf(lang, 'GOALS'));
    if (!tab) fail(`${tag}: pestaña GOALS no pintada como «${expectedOf(lang, 'GOALS')}» (${j.texts.slice(0, 6).map((t) => t.text).join(' | ')})`);
    else ok(`${tag}: diario con pestaña «${tab.text}»`);
    if (!edgeCut(`${tag} diario`, j.texts, width, height, j.phone)) ok(`${tag} diario: ${j.texts.length} textos dentro del móvil`);
    if (lang === 'ja' && j.texts.some((t) => !/DotGothic16/.test(t.font))) fail(`${tag}: diario sin DotGothic16`);
  }
  await shot(p, 'cap1-journal');
  await page.evaluate(() => window.__qa.closeJournal()).catch(() => {});
  await sleep(400);
  // (3) diálogo con opciones (DOORIS en la puerta): `act` sin respuestas se para en la primera elección
  await page.evaluate(() => window.__qa.act('USE', 'hs_front_door').catch((e) => String(e))).catch(() => {});
  const ch = await page.evaluate(() => {
    const cp = window.__game.scene.getScene('UIScene').getChoicePanel();
    const opts = cp.getOptions();
    const rows = [];
    const walk = (list) => { for (const o of list) { if (o.type === 'Text' && o.visible) rows.push(String(o.text)); if (o.list) walk(o.list); } };
    walk(cp.container?.list ?? []);
    return { opts: opts.map((o) => o.text), rows };
  });
  if (!ch.opts.length) fail(`${tag}: el diálogo no llegó a las opciones`);
  else {
    const joined = ch.rows.join('\n').replace(/\s+/g, '');
    const missing = ch.opts.filter((o) => !joined.includes(expectedOf(lang, o).replace(/\s+/g, '')));
    if (missing.length) fail(`${tag}: opciones sin pintar traducidas: ${missing.join(' | ')} (filas: ${ch.rows.join(' | ').slice(0, 200)})`);
    else ok(`${tag}: ${ch.opts.length} opciones pintadas en ${lang} (getOptions sigue en inglés: «${ch.opts[0]}»)`);
    texts = await page.evaluate(gameTexts);
    if (!edgeCut(`${tag} opciones`, texts, width, height)) ok(`${tag} opciones: ${texts.length} textos dentro`);
    await shot(p, 'cap1-choices');
  }
  await ctx.close();
}

/** (c) `?i18n_pseudo=1` en inglés: todo lo que pasa por el gancho sale «[~…~]»; lo que no lleve la marca no está enganchado. */
const PSEUDO_OK = /^[\s\dX?:.\/*%+\-–—·…()[\]◀▶▲▼]*$/; // números, «X» de cerrar, «?», flechas…
async function chapterPseudo(lang, size) {
  if (lang !== 'en') return;
  const { ctx, page, p } = await openChapter('en', size, '&i18n_pseudo=1');
  const tag = `[pseudo ${size}] capítulo`;
  const seen = new Map();
  const grab = async (where) => {
    for (const t of await page.evaluate(gameTexts)) seen.set(t.text, where);
    const j = await page.evaluate(journalTexts);
    for (const t of j.texts ?? []) seen.set(t.text, where);
  };
  void page.evaluate(() => window.__qa.act('LOOK', 'hs_mailbox', [], 4000).catch(() => {}));
  await sleep(2500);
  await grab('look');
  await page.evaluate(() => window.__qa.dismissAll()).catch(() => {});
  for (const tab of ['goals', 'notes', 'anon']) { await page.evaluate((t) => window.__qa.openJournal(t), tab).catch(() => {}); await sleep(400); await grab(`diario ${tab}`); }
  await shot(p, 'pseudo-journal');
  await page.evaluate(() => window.__qa.closeJournal()).catch(() => {});
  await sleep(400);
  await page.evaluate(() => window.__qa.act('USE', 'hs_front_door').catch(() => {})).catch(() => {});
  await grab('choices');
  await shot(p, 'pseudo-choices');
  const unhooked = [...seen].filter(([t]) => !t.includes('[~') && !t.includes('~]') && !PSEUDO_OK.test(t));
  if (unhooked.length) fail(`${tag}: ${unhooked.length} textos sin pasar por el gancho: ${unhooked.slice(0, 15).map(([t, w]) => `«${t.slice(0, 30)}» (${w})`).join(', ')}`);
  else ok(`${tag}: ${seen.size} textos vistos, todos por el gancho`);
  await ctx.close();
}

try {
  for (const lang of LANGS) {
    for (const size of SIZES) {
      console.log(`\n== ${lang} ${size} ==`);
      for (const f of [menus, triage, campaignResult, adventureText, chapterPlay, chapterPseudo].filter((x) => !process.env.STEPS || process.env.STEPS.split(',').includes(x.name))) {
        try { await f(lang, size); } catch (e) { fail(`[${lang} ${size}] ${f.name}: excepción ${(e.stack || e.message).slice(0, 400)}`); }
      }
    }
  }
} finally {
  await browser.close();
  server?.close();
}
console.log(failures.length ? `\ni18n e2e: ${failures.length} fallos` : '\ni18n e2e: todo bien');
process.exit(failures.length ? 1 : 0);
