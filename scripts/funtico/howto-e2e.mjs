#!/usr/bin/env node
// F8.2 (plan FUNTICO_ADVENTURE): e2e del HOW TO PLAY guiado (contra dist-funtico; `npm run build:funtico` antes).
// En 390×844, 844×390 y 1280×720 y en en/es/ja: se abre sola la primera vez, los 6 pasos (Triage y Campaign) animan
// (dos capturas del panel de la demo separadas ~1 s difieren), Dex habla (subtítulo = texto del paso, pista de voz
// servida), botones ≥ 44 px y nada fuera de pantalla; SKIP vuelve al lobby y «no volver a mostrar» se respeta al
// recargar. Capturas en $SHOTS (por defecto /var/tmp/funtico/f8-2/shots); con GIF=1 graba además los fotogramas de
// un paso para el GIF (`$SHOTS/gif/`).
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import puppeteer from 'puppeteer';

const ROOT = path.resolve('dist-funtico');
const SHOTS = process.env.SHOTS || '/var/tmp/funtico/f8-2/shots';
const MOBILE = new Set(['390x844', '844x390']);
const SIZES = (process.env.ONLY || '390x844,844x390,1280x720').split(',');
const LANGS = (process.env.LANGS || 'en,es,ja').split(',');
const IGNORE = [/AudioContext/i, /autoplay/i, /favicon/i, /play\(\) request/i];
const HOWTO_SEEN_KEY = 'adrian_adventure_funtico_howto_seen';
// Momento clave de cada demo (src/funtico/guide/demos.ts KEY_PHASE): la captura espera a que la demo llegue ahí
const KEY_PHASE = { 'campaign.1': 'picked', 'triage.2': 'hit', 'triage.3': 'picked' };
const PHASE_TIMEOUT = 8000;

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
console.log(`How to play e2e contra ${BASE}; capturas en ${SHOTS}`);

const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-3d-apis', '--disable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const parse = (s) => { const [w, h] = s.split('x').map(Number); return { width: w, height: h }; };
const vp = (s, mobile) => ({ ...parse(s), deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
const screenB = () => window.__funtico?.screen?.uiBounds() ?? [];
const menuB = () => window.__funtico?.menu?.uiBounds() ?? [];
// Phaser no atiende un botón hasta el fotograma siguiente a crearlo (_pendingInsertion): un clic justo tras recargar se perdía
const onScreen = (p, name) => p.page.waitForFunction((n) => window.__funtico?.screen?.name === n && window.__funtico.screen.scene.sys.isActive() && !window.__funtico.screen.scene.input._pendingInsertion.length, { timeout: 20000, polling: 100 }, name);
const onLobby = (p) => p.page.waitForFunction(() => window.__funtico?.menu?.scene?.sys.isActive() && !window.__funtico?.screen, { timeout: 15000, polling: 100 });

async function check(p, where) {
  const { width, height } = parse(p.size);
  const list = await p.page.evaluate(screenB);
  let bad = 0;
  for (const b of list) {
    if (b.x < -1 || b.y < -1 || b.x + b.w > width + 1 || b.y + b.h > height + 1) { bad++; fail(`[${p.tag}] ${where}: «${b.id}» fuera del viewport (${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}x${Math.round(b.h)})`); }
    if (b.kind === 'button' && (b.w < 44 || b.h < 44)) { bad++; fail(`[${p.tag}] ${where}: botón «${b.id}» de ${Math.round(b.w)}x${Math.round(b.h)} (< 44 px)`); }
    if (MOBILE.has(p.size) && b.fontPx && b.fontPx < 14) { bad++; fail(`[${p.tag}] ${where}: «${b.id}» con texto de ${b.fontPx} px (< 14)`); }
  }
  // El bocadillo no se sale de su sitio ni pisa la demo ni los botones
  const by = Object.fromEntries(list.map((b) => [b.id, b]));
  const over = (a, b) => a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const id of ['guide-text', 'guide-title']) for (const o of ['demo', 'skip', 'done', 'noshow', 'prev', 'next']) {
    if (over(by[id], by[o])) { bad++; fail(`[${p.tag}] ${where}: «${id}» pisa «${o}»`); }
  }
  if (!bad) ok(`[${p.tag}] ${where}: ${list.length} elementos dentro, botones ≥44`);
}

async function tap(p, getter, id) {
  const b = (await p.page.evaluate(getter)).find((x) => x.id === id);
  if (!b) throw new Error(`[${p.tag}] no encuentro «${id}»`);
  const x = b.x + b.w / 2;
  const y = b.y + b.h / 2;
  if (p.mobile) await p.page.touchscreen.tap(x, y);
  else await p.page.mouse.click(x, y);
  await sleep(200);
}

/**
 * Tildes en mayúsculas (F8.2): el título pintado es el texto del idioma tal cual (en es «CÓMO SE JUEGA», con la Ó) y la
 * Ó sale de PressStart2P-caps: cara cargada con unicode-range U+00D3 y, en el canvas, la tinta de «Ó» sube por encima
 * de la de «O» (la Ó de Press Start 2P cabe en la celda: misma altura que la O).
 */
async function accents(p) {
  const r = await p.page.evaluate(() => {
    const head = (window.__funtico.screen.uiBounds() ?? []).find((b) => b.id === 'heading');
    const want = window.__funtico.screen.text?.('howto.title') ?? null;
    const face = [...document.fonts].find((f) => f.family.replace(/["']/g, '') === 'Press Start 2P' && /D3/i.test(f.unicodeRange) && f.status === 'loaded');
    const hs = window.__funtico.screen.scene.heading?.style;
    const ascent = hs?.metrics?.ascent ?? 0;
    const px = parseFloat(String(hs?.fontSize)) || 0;
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = '18px "Press Start 2P"';
    const asc = (s) => Math.round(ctx.measureText(s).actualBoundingBoxAscent);
    return { text: head?.text ?? null, want, face: !!face, check: document.fonts.check('18px "Press Start 2P"', 'ÁÉÍÓÚÜ'), O: asc('O'), Oacute: asc('Ó'), ascent: Math.round(ascent), px };
  });
  (r.text && r.text === r.want ? ok : fail)(`[${p.tag}] título pintado «${r.text}» = texto del idioma «${r.want}»`);
  if (p.lang === 'es') (r.text?.includes('Ó') ? ok : fail)(`[${p.tag}] el título conserva la «Ó»`);
  // La línea del título deja sitio a la tilde (sin ella, Phaser recorta la Ó y se ve «COMO»): ascent ≥ 1,3 × tamaño
  // (solo es: en inglés el título no lleva tilde y mide como cualquier otro texto)
  if (p.lang === 'es') (r.ascent >= r.px * 1.3 ? ok : fail)(`[${p.tag}] el título deja sitio a la tilde: ascent ${r.ascent} px con fuente de ${r.px} px`);
  (r.face && r.check && r.Oacute >= r.O + 3 ? ok : fail)(`[${p.tag}] mayúsculas acentuadas: cara caps ${r.face ? 'cargada' : 'NO cargada'}, fonts.check ${r.check}, tinta Ó ${r.Oacute} px vs O ${r.O} px`);
}

/** Recorre los 3 pasos del modo abierto: animación viva, subtítulo y voz servida. */
async function steps(p, mode) {
  for (let s = 0; s < 3; s++) {
    await sleep(450);
    const st = await p.page.evaluate(() => ({ step: window.__funtico.screen.step(), mode: window.__funtico.screen.mode(), demo: window.__funtico.screen.demo(), voice: window.__funtico.screen.voice() }));
    if (st.step !== s || st.mode !== mode) fail(`[${p.tag}] esperaba ${mode} paso ${s + 1}, está en ${st.mode} ${st.step + 1}`);
    if (!st.demo || st.demo.id !== `${mode}.${s + 1}`) fail(`[${p.tag}] ${mode}.${s + 1}: demo ${st.demo?.id ?? 'ninguna'}`);
    const key = KEY_PHASE[`${mode}.${s + 1}`];
    if (key && st.demo) {
      const t0 = Date.now();
      const got = await p.page.waitForFunction((k) => window.__funtico.screen.demo()?.phase === k, { timeout: PHASE_TIMEOUT, polling: 50 }, key).then(() => true, () => false);
      (got ? ok : fail)(`[${p.tag}] ${mode}.${s + 1}: la demo llega a «${key}» ${got ? `en ${Date.now() - t0} ms` : `(no llega en ${PHASE_TIMEOUT / 1000} s; fase ${(await p.page.evaluate(() => window.__funtico.screen.demo()?.phase))})`}`);
      if (got) await sleep(150);
    }
    if (st.demo?.rect) {
      const r = st.demo.rect;
      const clip = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) };
      const a = await p.page.screenshot({ clip });
      await p.page.screenshot({ path: path.join(SHOTS, `${p.lang}-${p.size}-${mode}-${s + 1}.png`) });
      await sleep(1000);
      const b = await p.page.screenshot({ clip });
      (Buffer.compare(a, b) !== 0 ? ok : fail)(`[${p.tag}] ${mode}.${s + 1}: la demo se mueve (dos capturas a 1 s difieren)`);
    } else {
      fail(`[${p.tag}] ${mode}.${s + 1}: sin demo (o sin rect), no se puede comprobar que se mueva`);
      await p.page.screenshot({ path: path.join(SHOTS, `${p.lang}-${p.size}-${mode}-${s + 1}.png`) });
    }
    await check(p, `${mode}.${s + 1}`);
    const sub = (await p.page.evaluate(screenB)).find((x) => x.id === 'guide-text');
    const want = await p.page.evaluate((k) => window.__funtico.screen.text?.(k) ?? null, `howto.${mode}.${s + 1}.body`);
    if (!sub?.text) fail(`[${p.tag}] ${mode}.${s + 1}: sin subtítulo`);
    else if (want && sub.text.replace(/\s+/g, '') !== want.replace(/\s+/g, '')) fail(`[${p.tag}] ${mode}.${s + 1}: subtítulo distinto del texto del paso`);
    const url = `assets/audio/funtico/howto/${p.lang}/${mode}_${s + 1}.mp3`;
    const code = await p.page.evaluate(async (u) => (await fetch(u, { method: 'HEAD' })).status, url);
    (code === 200 ? ok : fail)(`[${p.tag}] ${mode}.${s + 1}: pista de voz ${url} → ${code}; voz ${st.voice.playing ? 'sonando' : st.voice.reason ?? (st.voice.talking ? 'boca sin voz' : 'parada')}`);
    if (s < 2) await tap(p, screenB, 'next');
  }
}

async function run(size, lang) {
  const tag = `${lang} ${size}`;
  console.log(`\n== How to play ${tag} ==`);
  const mobile = MOBILE.has(size);
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const p = { page, size, mobile, lang, tag };
  page.on('pageerror', (e) => fail(`[${tag}] error de página: ${(e.stack || e.message).slice(0, 400)}`));
  page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((re) => re.test(m.text()))) fail(`[${tag}] console.error: ${m.text().slice(0, 200)}`); });
  await page.setViewport(vp(size, mobile));
  await page.goto(`${BASE}/?mock=1&lang=${lang}`, { waitUntil: 'load' });

  // 1. Se abre sola la primera vez, con «no volver a mostrar» marcada
  await onScreen(p, 'howto');
  ok(`[${tag}] how to play se abre solo la primera vez`);
  await accents(p);
  ((await page.evaluate(() => window.__funtico.screen.noShow())) ? ok : fail)(`[${tag}] «no volver a mostrar» marcada al abrirse sola`);
  await steps(p, 'triage');
  await tap(p, screenB, 'done');
  await onLobby(p);

  // 2. Campaign desde el botón HOW TO PLAY, y SKIP en el paso 1
  await sleep(300);
  await tap(p, menuB, 'card-campaign');
  await sleep(300);
  await tap(p, menuB, 'howto');
  await onScreen(p, 'howto');
  await steps(p, 'campaign');
  await tap(p, screenB, 'prev');
  await tap(p, screenB, 'prev');
  await tap(p, screenB, 'skip');
  await onLobby(p);
  ok(`[${tag}] SKIP vuelve al lobby`);

  // 3. Desmarcar «no volver a mostrar» → al recargar vuelve a salir; marcada → no sale
  await tap(p, menuB, 'howto');
  await onScreen(p, 'howto');
  await tap(p, screenB, 'noshow');
  const off = await page.evaluate((k) => ({ ui: window.__funtico.screen.noShow(), stored: localStorage.getItem(k) }), HOWTO_SEEN_KEY);
  (!off.ui && off.stored === null ? ok : fail)(`[${tag}] desmarcar «no volver a mostrar» borra la marca (${JSON.stringify(off)})`);
  await tap(p, screenB, 'skip');
  await onLobby(p);
  await page.reload({ waitUntil: 'load' });
  await onScreen(p, 'howto');
  ok(`[${tag}] desmarcada: vuelve a abrirse sola al recargar`);
  await tap(p, screenB, 'skip');
  await onLobby(p);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__funtico?.menu?.scene?.sys.isActive(), { timeout: 15000, polling: 100 });
  await sleep(800);
  const shown = await page.evaluate(() => window.__funtico?.screen?.name ?? null);
  (shown !== 'howto' ? ok : fail)(`[${tag}] marcada: no vuelve a salir al recargar`);

  if (process.env.GIF === '1' && size === '1280x720' && lang === 'en') {
    await tap(p, menuB, 'card-triage');
    await tap(p, menuB, 'howto');
    await onScreen(p, 'howto');
    await tap(p, screenB, 'next');
    await mkdir(path.join(SHOTS, 'gif'), { recursive: true });
    const t0 = Date.now();
    for (let i = 0; i < 60; i++) {
      await page.screenshot({ path: path.join(SHOTS, 'gif', `f${String(i).padStart(3, '0')}.png`) });
      const wait = t0 + (i + 1) * 100 - Date.now();
      if (wait > 0) await sleep(wait);
    }
    ok(`[${tag}] fotogramas del GIF en ${path.join(SHOTS, 'gif')}`);
  }
  await ctx.close();
}

try {
  for (const lang of LANGS) for (const size of SIZES) {
    try { await run(size, lang); } catch (e) { fail(`[${lang} ${size}] ${e.message}`); }
  }
} finally {
  await browser.close();
  server?.close();
}
if (process.env.GIF === '1') {
  const gifDir = path.join(SHOTS, 'gif');
  const out = path.join(path.dirname(SHOTS), 'howto.gif');
  if (!existsSync(path.join(gifDir, 'f000.png'))) fail(`GIF: no hay fotogramas en ${gifDir}`);
  else {
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '10', '-i', path.join(gifDir, 'f%03d.png'), '-vf', 'scale=640:-1:flags=lanczos', out], { stdio: 'inherit' });
    if (r.error) console.log(`  aviso GIF: sin ffmpeg (${r.error.code}); fotogramas en ${gifDir}`);
    else (r.status === 0 ? ok : fail)(`GIF montado en ${out} (ffmpeg rc ${r.status})`);
  }
}
console.log(`\n${failures.length ? `FALLOS: ${failures.length}` : 'TODO OK'}`);
process.exit(failures.length ? 1 : 0);
