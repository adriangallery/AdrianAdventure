// F1.2 (plan FUNTICO_ADVENTURE): e2e de Triage en el build Funtico (dist-funtico/), en Chrome headless (puppeteer,
// como smoke y walkthrough) con toques reales sobre el canvas (touchscreen) y arrastre para desplazar en vertical.
//  - Juega carreras completas con ?mock=1&seed=e2e-f1.2 en 390x844 (girando a mitad: 390x844 → 844x390 → 390x844),
//    844x390, 1280x720 y 1920x1080; comprueba que el giro no pierde estación, toques, puntuación ni reloj.
//  - Al final: puntuación en pantalla = scoreRun(run, taps) y el Hall of Fame simulado la contiene.
//  - F1.5: el menú es el lobby (tarjeta TRIAGE + PLAY; `?howto=0`).
//  - En cada pantalla (menú, SAMPLE, SYMPTOM, RELAPSE, resultado): uiBounds() dentro del viewport; en los dos tamaños
//    móviles, interactivos ≥ 44 px CSS y textos ≥ 14 px CSS. Sin errores de consola y sin peticiones a dominios de Funtico.
//  - Píxeles: en SAMPLE y SYMPTOM, el panel de escena NO es negro/uniforme (desviación de luminancia y nº de colores) y
//    el recorte de SAMPLE tiene detalle (además, tasa de cambio entre píxeles vecinos: los bloques borrosos no pasan).
//  - fps medianos con CPU ×4 (CDP) en 390x844 (rAF en la página y la mediana del juego). Capturas en $SHOTS (por
//    defecto /var/tmp/funtico/f1-2/shots/<renderer>).
// Uso: npm run build:funtico && node scripts/funtico/triage-e2e.mjs   (o BASE_URL=http://… para no servir dist-funtico)
// Variables: SHOTS, SEED, ONLY=390x844,844x390 (tamaños a jugar), RENDERER=canvas|webgl (canvas: sin WebGL en Chrome;
// webgl: WebGL por software con ANGLE + SwiftShader; falla si Phaser no arranca con el renderer pedido),
// GIF_DIR (o --gif: /var/tmp/funtico/f1-2/gif/frames): una captura cada ~250 ms de la carrera vertical y de la
// horizontal, sin giro, en GIF_DIR/<tamaño>/f0001.png… (las monta scripts/funtico/triage-gif.sh).
// F1.4 (audio, en la carrera de 390x844): lee `__funtico.triage.audio` y comprueba las transiciones del iMUSE con la
// semilla fija: calma al empezar → activo tras el primer acierto → tema de recovery_pool (clinica) en RELAPSE → tensión
// en los últimos 30 s (el reloj se adelanta con `warp`, solo en simulado) → triunfo en el resultado; ducking bajo las
// voces; el giro no reinicia la música; con SND/OFF la salida (RMS de la cadena maestra) es silencio.
// VIDEO=/ruta/triage.webm: graba la carrera de 390x844 CON SONIDO (MediaRecorder: canvas + salida del WebAudio).
import http from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { scoreRun, validateTaps } from '../../src/funtico/triage/triage.js';

const ROOT = path.resolve('dist-funtico');
const RENDERER = (process.env.RENDERER || 'canvas').toLowerCase();
if (!['canvas', 'webgl'].includes(RENDERER)) { console.error(`RENDERER=${RENDERER}: usa canvas o webgl`); process.exit(2); }
const SHOTS = process.env.SHOTS || `/var/tmp/funtico/f1-2/shots/${RENDERER}`;
const SEED = process.env.SEED || 'e2e-f1.2';
const GIF_DIR = process.env.GIF_DIR || (process.argv.includes('--gif') ? '/var/tmp/funtico/f1-2/gif/frames' : '');
const GIF_EVERY_MS = 250;
const VIDEO = process.env.VIDEO || '';
const RACE_THEME = 'adrianlab';
const RELAPSE_THEME = 'clinica';
const MOBILE = new Set(['390x844', '844x390']);
const SIZES = (process.env.ONLY || (GIF_DIR ? '390x844,844x390' : VIDEO ? '390x844' : '390x844,844x390,1280x720,1920x1080')).split(',');
/** Umbrales de píxeles (medidos por px CSS). Panel negro: desv. 0 y 1 color; recorte borroso de antes: ~0,02 de cambio. */
const PIX = { sceneStd: 10, sceneColors: 64, cropStd: 8, cropColors: 48, cropChange: 0.08 };
const SHOT_SIZES = new Set(['390x844', '844x390', '1920x1080']);
const IGNORE = [/AudioContext/i, /autoplay/i, /favicon/i, /play\(\) request/i];

const failures = [];
const notes = [];
const fail = (m) => { failures.push(m); console.log(`  FAIL ${m}`); };
const ok = (m) => console.log(`  ok   ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Servidor estático de dist-funtico (sin proxys: nada sale a la red) ──
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.txt': 'text/plain', '.svg': 'image/svg+xml', '.map': 'application/json' };
let server = null;
let BASE = process.env.BASE_URL;
if (!BASE) {
  if (!existsSync(path.join(ROOT, 'index.html'))) { console.error('falta dist-funtico/index.html: npm run build:funtico'); process.exit(2); }
  server = http.createServer(async (req, res) => {
    const u = decodeURIComponent((req.url || '/').split('?')[0]);
    const f = path.join(ROOT, u === '/' ? 'index.html' : u);
    if (!f.startsWith(ROOT)) { res.statusCode = 403; res.end(); return; }
    try {
      // Sin `cp -r assets dist-funtico/` (vite build --mode funtico a secas), los assets del juego salen del repo
      const body = await readFile(f).catch((e) => (u.startsWith('/assets/') ? readFile(path.join(path.resolve('.'), u)) : Promise.reject(e)));
      res.setHeader('Content-Type', TYPES[path.extname(f)] || 'application/octet-stream');
      res.end(body);
    } catch { res.statusCode = 404; res.end('not found'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
}
await mkdir(SHOTS, { recursive: true });
console.log(`Triage e2e contra ${BASE} (semilla ${SEED}, renderer ${RENDERER}); capturas en ${SHOTS}`);

// canvas: Chrome sin APIs 3D (Phaser.AUTO cae a CANVAS, como en un móvil sin WebGL); webgl: WebGL por software
const GL_ARGS = RENDERER === 'webgl'
  ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-webgl', '--ignore-gpu-blocklist']
  : ['--disable-3d-apis', '--disable-webgl'];
const browser = await puppeteer.launch({
  headless: true,
  args: ['--no-sandbox', ...GL_ARGS, '--autoplay-policy=no-user-gesture-required'],
});

const parse = (s) => { const [w, h] = s.split('x').map(Number); return { width: w, height: h }; };
const vp = (s, mobile) => ({ ...parse(s), deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });

async function newPage(size) {
  const mobile = MOBILE.has(size);
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const label = { v: size };
  page.on('pageerror', (e) => fail(`[${label.v}] error de página: ${(e.stack || e.message).slice(0, 900)}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (IGNORE.some((re) => re.test(t))) return;
    fail(`[${label.v}] console.error: ${t.slice(0, 200)}`);
  });
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (/funtico/i.test(u.hostname)) fail(`[${label.v}] petición a dominio de Funtico: ${r.url()}`);
    // F2.2: el simulado no habla con el relay (ni run/start ni nada de /save-api/funtico)
    else if (u.pathname.startsWith('/save-api')) fail(`[${label.v}] petición al relay en modo simulado: ${u.pathname}`);
    else if (!r.url().startsWith(BASE) && !u.protocol.startsWith('data') && !u.protocol.startsWith('blob')) notes.push(`[${label.v}] petición externa: ${r.url()}`);
  });
  page.on('response', (r) => { if (r.url().startsWith(BASE) && r.status() >= 400) fail(`[${label.v}] ${r.status()} ${r.url().replace(BASE, '')}`); });
  await page.setViewport(vp(size, mobile));
  return { page, ctx, mobile, label };
}

const hook = (page, expr) => page.evaluate(expr);
const state = (page) => page.evaluate(() => window.__funtico?.triage?.state() ?? null);

/** Pulsa (toque si es móvil, clic si no) en coordenadas CSS de la página. */
async function press(p, x, y) {
  if (p.mobile) await p.page.touchscreen.tap(x, y);
  else await p.page.mouse.click(x, y);
}

/** Arrastre horizontal (toque o ratón) de x0 a x1 a la altura y. */
async function dragX(p, x0, x1, y) {
  const steps = 8;
  if (p.mobile) {
    await p.page.touchscreen.touchStart(x0, y);
    for (let i = 1; i <= steps; i++) { await p.page.touchscreen.touchMove(x0 + ((x1 - x0) * i) / steps, y); await sleep(16); }
    await p.page.touchscreen.touchEnd();
  } else {
    await p.page.mouse.move(x0, y);
    await p.page.mouse.down();
    for (let i = 1; i <= steps; i++) { await p.page.mouse.move(x0 + ((x1 - x0) * i) / steps, y); await sleep(16); }
    await p.page.mouse.up();
  }
}

/** Comprueba uiBounds() de una pantalla: dentro del viewport y, en móvil, ≥ 44 px y ≥ 14 px. */
async function checkBounds(p, where, getter) {
  const size = p.label.v;
  const { width, height } = parse(size);
  const list = await p.page.evaluate(getter);
  if (!Array.isArray(list) || !list.length) { fail(`[${size}] ${where}: uiBounds vacío`); return null; }
  let minTouch = Infinity;
  let minFont = Infinity;
  for (const b of list) {
    if (b.x < -1 || b.y < -1 || b.x + b.w > width + 1 || b.y + b.h > height + 1) fail(`[${size}] ${where}: «${b.id}» fuera del viewport (${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}x${Math.round(b.h)})`);
    if (b.kind === 'button') minTouch = Math.min(minTouch, b.w, b.h);
    if (b.fontPx) minFont = Math.min(minFont, b.fontPx);
    if (MOBILE.has(size)) {
      if (b.kind === 'button' && (b.w < 44 || b.h < 44)) fail(`[${size}] ${where}: botón «${b.id}» de ${b.w}x${b.h} (< 44 px)`);
      if (b.fontPx && b.fontPx < 14) fail(`[${size}] ${where}: «${b.id}» con texto de ${b.fontPx} px (< 14)`);
    }
  }
  return { minTouch, minFont, n: list.length };
}

const minima = {};
function noteMin(size, r) {
  if (!r) return;
  const m = (minima[size] ??= { minTouch: Infinity, minFont: Infinity });
  m.minTouch = Math.min(m.minTouch, r.minTouch);
  m.minFont = Math.min(m.minFont, r.minFont);
}

/**
 * Estadísticas de píxeles de una región (px CSS) de la pantalla, muestreando 1 px por px CSS: desviación típica de la
 * luminancia, nº de colores distintos y fracción de vecinos horizontales que cambian (detalle frente a bloques).
 */
async function regionStats(p, r, inset = 6) {
  const { width, height } = parse(p.label.v);
  const x = Math.max(0, Math.round(r.x + inset));
  const y = Math.max(0, Math.round(r.y + inset));
  const clip = { x, y, width: Math.max(8, Math.min(width - x, Math.round(r.w - inset * 2))), height: Math.max(8, Math.min(height - y, Math.round(r.h - inset * 2))) };
  const b64 = await p.page.screenshot({ clip, encoding: 'base64' });
  const dpr = p.mobile ? 2 : 1;
  return p.page.evaluate(async (data, step) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0, sum = 0, sum2 = 0, pairs = 0, changes = 0;
    const colors = new Set();
    for (let yy = 0; yy < c.height; yy += step) {
      let prev = -1;
      for (let xx = 0; xx < c.width; xx += step) {
        const i = (yy * c.width + xx) * 4;
        const L = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        n++; sum += L; sum2 += L * L;
        colors.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
        if (prev >= 0) { pairs++; if (Math.abs(L - prev) > 4) changes++; }
        prev = L;
      }
    }
    const mean = sum / n;
    return { std: Math.round(Math.sqrt(Math.max(0, sum2 / n - mean * mean)) * 10) / 10, colors: colors.size, change: Math.round((changes / Math.max(1, pairs)) * 1000) / 1000, w: c.width, h: c.height };
  }, b64, dpr);
}

const pixels = [];
/** El panel de escena no es negro/uniforme y, en SAMPLE, el recorte tiene detalle. */
async function checkPixels(p, where) {
  const size = p.label.v;
  const list = await p.page.evaluate(() => window.__funtico.triage.uiBounds());
  const scene = list.find((b) => b.id === 'scene');
  const crop = list.find((b) => b.id === 'crop');
  if (scene) {
    const s = await regionStats(p, scene);
    pixels.push({ size, where, region: 'scene', ...s });
    (s.std >= PIX.sceneStd && s.colors >= PIX.sceneColors ? ok : fail)(`[${size}] ${where}: panel de escena con imagen (desv. ${s.std} ≥ ${PIX.sceneStd}, ${s.colors} colores ≥ ${PIX.sceneColors})`);
  } else fail(`[${size}] ${where}: sin «scene» en uiBounds`);
  if (where.startsWith('sample')) {
    if (!crop) { fail(`[${size}] ${where}: sin «crop» en uiBounds`); return; }
    const c = await regionStats(p, crop, 4);
    pixels.push({ size, where, region: 'crop', ...c });
    (c.std >= PIX.cropStd && c.colors >= PIX.cropColors && c.change >= PIX.cropChange ? ok : fail)(`[${size}] ${where}: recorte con detalle (desv. ${c.std} ≥ ${PIX.cropStd}, ${c.colors} colores ≥ ${PIX.cropColors}, cambio ${c.change} ≥ ${PIX.cropChange})`);
  }
}

/** Mediana de fps por requestAnimationFrame durante `ms` (en la página). */
const rafMedian = (page, ms) => page.evaluate((dur) => new Promise((res) => {
  const t = [];
  let last = performance.now();
  const end = last + dur;
  const f = (now) => {
    t.push(now - last);
    last = now;
    if (now < end) requestAnimationFrame(f);
    else { t.sort((a, b) => a - b); res({ median: Math.round((10000 / t[Math.floor(t.length / 2)])) / 10, frames: t.length }); }
  };
  requestAnimationFrame(f);
}), ms);

/**
 * Fotogramas para el GIF (modo --gif), sacados DENTRO de la página con `renderer.snapshot` de Phaser cada
 * GIF_EVERY_MS: no se cruzan con los toques (las capturas periódicas con page.screenshot los dejaban sin efecto) y
 * salen a ritmo fijo (el screencast de CDP perdía los primeros segundos de cada carrera).
 */
async function startFrames(page, dir) {
  await mkdir(dir, { recursive: true });
  await page.evaluate((every) => {
    const g = window.__funtico.game;
    const store = (window.__gifFrames = []);
    window.__gifTimer = setInterval(() => {
      if (store.length < 1200) g.renderer.snapshot((img) => { if (img && img.src) store.push(img.src); });
    }, every);
  }, GIF_EVERY_MS);
  return async () => {
    const total = await page.evaluate(() => { clearInterval(window.__gifTimer); return window.__gifFrames.length; });
    for (let n = 0; n < total; n++) {
      const url = await page.evaluate((k) => window.__gifFrames[k], n);
      await writeFile(path.join(dir, `f${String(n + 1).padStart(4, '0')}.png`), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    }
    return total;
  };
}

const audioState = (page) => page.evaluate(() => window.__funtico?.triage?.audio ?? window.__funtico?.result?.audio ?? null);

/** Espera (polling en Node: no se cruza con los toques) a que el audio cumpla `pred`; devuelve el último estado. */
async function waitAudio(page, pred, ms = 8000) {
  const end = Date.now() + ms;
  let a = null;
  while (Date.now() < end) {
    a = await audioState(page);
    if (a && pred(a)) return { ok: true, a };
    await sleep(100);
  }
  return { ok: false, a };
}

const lv = (a) => (a ? `${a.theme}/${a.levelName}` : 'null');

/** Grabación con sonido en la página: vídeo del canvas + la salida de la cadena maestra del WebAudio. */
async function startVideo(page) {
  return page.evaluate(() => {
    const canvas = window.__funtico.game.canvas;
    const v = canvas.captureStream(30);
    const a = window.__funtico.triage.audioStream();
    const stream = new MediaStream([...v.getVideoTracks(), ...a.getAudioTracks()]);
    const type = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 128_000 });
    window.__vid = { rec, chunks: [], type };
    rec.ondataavailable = (e) => { if (e.data.size) window.__vid.chunks.push(e.data); };
    rec.start(1000);
    return { type, audioTracks: a.getAudioTracks().length };
  });
}

async function stopVideo(page, file) {
  const size = await page.evaluate(() => new Promise((res) => {
    const v = window.__vid;
    v.rec.onstop = async () => {
      const blob = new Blob(v.chunks, { type: v.type });
      v.buf = new Uint8Array(await blob.arrayBuffer());
      res(v.buf.length);
    };
    v.rec.stop();
  }));
  const parts = [];
  const STEP = 1 << 20;
  for (let o = 0; o < size; o += STEP) {
    const b64 = await page.evaluate((from, n) => {
      const sub = window.__vid.buf.subarray(from, from + n);
      let bin = '';
      for (let i = 0; i < sub.length; i += 0x8000) bin += String.fromCharCode(...sub.subarray(i, i + 0x8000));
      return btoa(bin);
    }, o, STEP);
    parts.push(Buffer.from(b64, 'base64'));
  }
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, Buffer.concat(parts));
  return size;
}

async function shot(p, name) {
  if (!SHOT_SIZES.has(p.label.v)) return;
  await p.page.screenshot({ path: path.join(SHOTS, `${p.label.v}-${name}.png`) });
}

/** Espera a que la vista enseñe la estación `idx` lista para tocar (o a que acabe). */
async function waitStation(page, idx) {
  await page.waitForFunction((i) => {
    const s = window.__funtico?.triage?.state();
    return !s || s.finished || (s.ready && s.index === i);
  }, { timeout: 15000, polling: 50 }, idx);
  return state(page);
}

/** Lleva el objetivo (en % del mundo) a la vista arrastrando, y devuelve su posición en pantalla. */
async function bringIntoView(p, xPct, yPct) {
  for (let k = 0; k < 8; k++) {
    const s = await p.page.evaluate((x, y) => window.__funtico.triage.worldToScreen(x, y), xPct, yPct);
    const st = await state(p.page);
    const v = st.view;
    const margin = 24;
    if (s.visible && s.x > v.x + margin && s.x < v.x + v.w - margin) return s;
    const cx = v.x + v.w / 2;
    const want = Math.max(-v.w * 0.8, Math.min(v.w * 0.8, cx - s.x));
    const y = v.y + v.h * 0.5;
    const x0 = want < 0 ? v.x + v.w * 0.9 : v.x + v.w * 0.1;
    await dragX(p, x0, x0 + want, y);
    await sleep(450);
  }
  return p.page.evaluate((x, y) => window.__funtico.triage.worldToScreen(x, y), xPct, yPct);
}

async function playRun(size, { rotate = false, missOnce = false, fps = false, frames = '', audio = false, video = '' } = {}) {
  console.log(`\n== Carrera en ${size}${rotate ? ' (con giro)' : ''} ==`);
  const p = await newPage(size);
  const { page } = p;
  // F1.5: lobby (`howto=0`: sin el How to play automático de la primera vez); se elige la tarjeta TRIAGE y PLAY
  await page.goto(`${BASE}/?mock=1&howto=0&seed=${encodeURIComponent(SEED)}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__funtico?.menu, { timeout: 30000 });
  await page.waitForFunction(() => window.__funtico.menu.uiBounds().some((b) => b.id === 'bar-user'), { timeout: 10000 });
  noteMin(size, await checkBounds(p, 'menú', () => window.__funtico.menu.uiBounds()));
  await shot(p, '1-menu');
  const card = (await page.evaluate(() => window.__funtico.menu.uiBounds())).find((b) => b.id === 'card-triage');
  await press(p, card.x + card.w / 2, card.y + card.h / 2);
  await page.waitForFunction(() => window.__funtico.menu.selected() === 'triage', { timeout: 5000 });
  await sleep(250);
  const tri = (await page.evaluate(() => window.__funtico.menu.uiBounds())).find((b) => b.id === 'play');
  await press(p, tri.x + tri.w / 2, tri.y + tri.h / 2);
  await page.waitForFunction(() => window.__funtico?.triage?.state()?.ready, { timeout: 60000, polling: 100 })
    .catch(async (e) => { notes.push(`renderer ${await page.evaluate(() => window.__funtico.game.renderer.type)}`); throw e; });
  // El GIF empieza con la carrera ya lista: capturar durante la carga del menú y el arranque dejaba el toque de TRIAGE sin efecto
  const stopFrames = frames ? await startFrames(page, frames) : null;
  const run = await page.evaluate(() => window.__funtico.triage.run);
  const got = await page.evaluate(() => (window.__funtico.game.renderer.type === 2 ? 'WEBGL' : 'CANVAS'));
  notes.push(`[${size}] renderer ${got}`);
  (got === RENDERER.toUpperCase() ? ok : fail)(`[${size}] renderer ${got} (pedido ${RENDERER})`);
  if (run.seed !== SEED) fail(`[${size}] semilla ${run.seed} ≠ ${SEED}`);
  const shotted = new Set();
  let rotated = false;
  const vid = video ? await startVideo(page) : null;
  if (vid) notes.push(`[${size}] vídeo: ${vid.type}, ${vid.audioTracks} pista(s) de audio`);
  // F1.4: estación en la que se adelanta el reloj a los últimos 25 s (la última que no es RELAPSE)
  let warpAt = -1;
  for (let k = run.stations.length - 1; k >= 0; k--) if (run.stations[k].kind !== 'relapse') { warpAt = k; break; }
  const seen = { relapse: false, tension: false, rotateKeep: null, muteChecked: false };
  if (audio) {
    const w = await waitAudio(page, (a) => a.theme === RACE_THEME && a.levelName === 'calma');
    (w.ok ? ok : fail)(`[${size}] audio al empezar: ${lv(w.a)} (pedido ${RACE_THEME}/calma)`);
    const pl = await waitAudio(page, (a) => a.playing === `${RACE_THEME}-n0`, 15000);
    (pl.ok ? ok : fail)(`[${size}] MusicManager toca ${pl.a?.playing ?? 'nada'} (esperado ${RACE_THEME}-n0)`);
  }

  for (let i = 0; i < run.stations.length; i++) {
    let s = await waitStation(page, i);
    if (!s || s.finished) break;
    await sleep(650); // ritmo humano: > minReactionMs y por encima de los umbrales antibot (rechazo < 250 ms, marca < 450 ms; F8.1)
    const st = run.stations[i];
    if (!shotted.has(st.kind)) {
      shotted.add(st.kind);
      noteMin(size, await checkBounds(p, st.kind, () => window.__funtico.triage.uiBounds()));
      await shot(p, `${{ sample: 2, symptom: 3, relapse: 4 }[st.kind]}-${st.kind}`);
    }
    if (st.kind !== 'relapse' && !shotted.has(`px-${st.kind}`)) {
      shotted.add(`px-${st.kind}`);
      await checkPixels(p, st.kind);
    }
    if (fps && i === 1) {
      const cdp = await page.createCDPSession();
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      const v = s.view;
      const rafP = rafMedian(page, 4500);
      if (s.scrollable) { await dragX(p, v.x + v.w * 0.8, v.x + v.w * 0.3, v.y + v.h / 2); await sleep(300); await dragX(p, v.x + v.w * 0.3, v.x + v.w * 0.8, v.y + v.h / 2); }
      const raf = await rafP;
      const f = await page.evaluate(() => window.__funtico.triage.fps());
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      minima.fps = { renderer: RENDERER, size, cpuThrottle: 4, medianRaf: raf.median, rafFrames: raf.frames, medianGame: f, gate: 50 };
      (raf.median >= 50 ? ok : (m) => { notes.push(m); console.log(`  NOTE ${m}`); })(`fps medianos con CPU x4 en ${size} (${RENDERER}): rAF ${raf.median} (${raf.frames} fotogramas en 4,5 s), juego ${f}; puerta ≥ 50`);
      // La vista vuelve a la estación con la escena centrada para tocar
      s = await state(page);
    }
    if (audio && st.kind === 'relapse' && !seen.relapse) {
      const w = await waitAudio(page, (a) => a.theme === RELAPSE_THEME && a.levelName === 'tension');
      seen.relapse = w.ok;
      (w.ok ? ok : fail)(`[${size}] RELAPSE: ${lv(w.a)} (esperado ${RELAPSE_THEME}/tension, el tema de recovery_pool)`);
      const sw = await waitAudio(page, (a) => a.playing === `${RELAPSE_THEME}-n2` || a.scheduled === `${RELAPSE_THEME}-n2`, 6000);
      (sw.ok ? ok : (m) => { notes.push(m); console.log(`  NOTE ${m}`); })(`[${size}] RELAPSE: cambio en compás programado/sonando (${sw.a?.scheduled ?? sw.a?.playing})`);
    }
    if (audio && i === 2 && st.kind !== 'relapse' && !seen.muteChecked && !video) {
      // SND/OFF: la salida de la cadena maestra calla (RMS ≈ 0) y se vuelve a activar
      seen.muteChecked = true;
      const before = await page.evaluate(() => window.__funtico.triage.audioRms());
      const mb = (await page.evaluate(() => window.__funtico.triage.uiBounds())).find((b) => b.id === 'mute');
      await press(p, mb.x + mb.w / 2, mb.y + mb.h / 2);
      const m = await waitAudio(page, (a) => a.muted, 3000);
      (m.ok ? ok : fail)(`[${size}] SND/OFF: audio.muted = ${m.a?.muted}`);
      await sleep(700);
      let peak = 0;
      for (let k = 0; k < 6; k++) { peak = Math.max(peak, await page.evaluate(() => window.__funtico.triage.audioRms())); await sleep(80); }
      (peak < 1e-4 ? ok : fail)(`[${size}] con SND/OFF no suena: RMS ${peak.toExponential(2)} (antes ${before.toExponential(2)})`);
      const stored = await page.evaluate(() => localStorage.getItem('adrian_adventure_funtico_muted'));
      (stored === '1' ? ok : fail)(`[${size}] silencio guardado en adrian_adventure_funtico_muted (${stored})`);
      await press(p, mb.x + mb.w / 2, mb.y + mb.h / 2);
      const u = await waitAudio(page, (a) => !a.muted, 3000);
      (u.ok ? ok : fail)(`[${size}] SND de nuevo: audio.muted = ${u.a?.muted}`);
      s = await state(page);
    }
    if (audio && i === warpAt && !seen.tension) {
      const cur = await state(page);
      const by = Math.max(0, cur.remainingMs - 25000);
      const did = await page.evaluate((ms) => window.__funtico.triage.warp(ms), by);
      (did ? ok : fail)(`[${size}] reloj adelantado ${by} ms (simulado) para llegar a los últimos 30 s`);
      const w = await waitAudio(page, (a) => a.theme === RACE_THEME && a.levelName === 'tension');
      seen.tension = w.ok;
      (w.ok ? ok : fail)(`[${size}] últimos 30 s: ${lv(w.a)} (esperado ${RACE_THEME}/tension)`);
      s = await state(page);
    }
    if (rotate && !rotated && i === 3) {
      rotated = true;
      const a = await state(page);
      if (audio) seen.rotateKeep = await audioState(page);
      const tA = Date.now();
      await page.setViewport(vp('844x390', true));
      p.label.v = '844x390';
      await sleep(600);
      const b = await state(page);
      const wall = Date.now() - tA;
      const same = a.index === b.index && a.taps === b.taps && a.score === b.score;
      (same ? ok : fail)(`giro a 844x390: estación ${a.index}→${b.index}, toques ${a.taps}→${b.taps}, puntos ${a.score}→${b.score}`);
      const dClock = a.remainingMs - b.remainingMs;
      (b.orientation === 'landscape' ? ok : fail)(`orientación tras girar: ${b.orientation}`);
      (dClock >= 0 && dClock <= wall + 400 ? ok : fail)(`reloj sigue tras el giro: −${dClock} ms en ${wall} ms de reloj de pared`);
      if (audio) {
        const x = seen.rotateKeep;
        const y = await audioState(page);
        const keep = x && y && y.history.length >= x.history.length && y.history[0].t === x.history[0].t && (y.playing === x.playing || y.playing === x.scheduled || !!y.scheduled);
        (keep ? ok : fail)(`giro: la música sigue (${x?.playing} → ${y?.playing}, historial ${x?.history.length} → ${y?.history.length})`);
      }
      noteMin('844x390', await checkBounds(p, `${st.kind} (girado)`, () => window.__funtico.triage.uiBounds()));
      await shot(p, `rot-${st.kind}`);
      if (st.kind !== 'relapse') await checkPixels(p, `${st.kind} (girado)`);
      // Se juega esta estación en horizontal y se vuelve a vertical en la siguiente
      s = b;
    }
    if (rotate && rotated && i === 4 && p.label.v === '844x390') {
      const a = await state(page);
      await page.setViewport(vp('390x844', true));
      p.label.v = '390x844';
      await sleep(600);
      const b = await state(page);
      const same = a.index === b.index && a.taps === b.taps && a.score === b.score && b.remainingMs <= a.remainingMs && b.orientation === 'portrait';
      (same ? ok : fail)(`vuelta a 390x844: estación ${a.index}→${b.index}, toques ${a.taps}→${b.taps}, puntos ${a.score}→${b.score}, reloj ${a.remainingMs}→${b.remainingMs}`);
      s = b;
    }

    if (st.kind === 'relapse') {
      const btn = (await page.evaluate(() => window.__funtico.triage.uiBounds())).find((b) => b.id === `option-${st.correct}`);
      await press(p, btn.x + btn.w / 2, btn.y + btn.h / 2);
    } else {
      // F8.1: desviado del centro como un dedo (el servidor rechaza toques repetidos en el centro exacto)
      const cx = st.bounds.x + st.bounds.w * (0.3 + 0.4 * ((i * 37) % 10) / 10);
      const cy = st.bounds.y + st.bounds.h * (0.35 + 0.3 * ((i * 53) % 10) / 10);
      if (missOnce && i === 0) {
        // Un fallo a propósito: a la izquierda o derecha, fuera de la caja de acierto de la estación (st.bounds)
        const mx = cx > 50 ? Math.max(0.5, st.bounds.x - 6) : Math.min(99.5, st.bounds.x + st.bounds.w + 6);
        const m = await bringIntoView(p, mx, cy);
        const before = (await state(page)).taps;
        await press(p, m.x, m.y);
        await page.waitForFunction((n) => window.__funtico.triage.state().taps > n, { timeout: 3000 }, before).catch(() => fail(`[${size}] el fallo a propósito no se registró`));
        await sleep(400);
      }
      const t = await bringIntoView(p, cx, cy);
      if (!t.visible) fail(`[${p.label.v}] estación ${i}: el objetivo no entra en la vista`);
      await press(p, t.x, t.y);
    }
    await page.waitForFunction((n) => { const x = window.__funtico?.triage?.state(); return !x || x.finished || x.index > n; }, { timeout: 5000, polling: 50 }, i)
      .catch(async () => fail(`[${p.label.v}] estación ${i} (${st.kind}) no se cerró con el toque: ${JSON.stringify(await state(page))}`));
    if (audio && i === 0) {
      const w = await waitAudio(page, (a) => a.theme === RACE_THEME && (a.levelName === 'activo' || a.levelName === 'tension') || a.theme === RELAPSE_THEME);
      (w.ok ? ok : fail)(`[${size}] tras el primer acierto: ${lv(w.a)} (esperado ${RACE_THEME}/activo)`);
    }
  }

  await page.waitForFunction(() => window.__funtico?.result?.submitted, { timeout: 15000 });
  const res = await page.evaluate(() => {
    const r = window.__funtico.result;
    return { score: r.score, shown: r.shownScore, taps: r.taps, run: r.run, submitted: r.submitted };
  });
  const expected = scoreRun(res.run, res.taps);
  (res.shown === expected.score && res.score === expected.score ? ok : fail)(`[${size}] puntuación en pantalla ${res.shown} = scoreRun ${expected.score} (aciertos ${expected.hits}, fallos ${expected.misses}, sobrante +${expected.leftoverBonus})`);
  const v = validateTaps(res.run, res.taps);
  (v.ok ? ok : fail)(`[${size}] validateTaps: ${v.ok ? 'ok' : `${v.reason} en ${v.at}`}`);
  const mine = res.submitted.hof.find((e) => e.me);
  (mine && mine.points === expected.score ? ok : fail)(`[${size}] Hall of Fame simulado con la marca: ${mine ? `#${mine.rank} ${mine.points}` : 'no está'}`);
  noteMin(p.label.v, await checkBounds(p, 'resultado', () => window.__funtico.result.uiBounds()));
  await shot(p, '5-result');
  if (audio) {
    const good = await page.evaluate(() => window.__funtico.result.good);
    const want = good ? 'triunfo' : 'calma';
    // El triunfo dura 16 s y luego vuelve a la calma: se mira lo pedido al entrar en el resultado (historial)
    const w = await waitAudio(page, (a) => a.history.some((h) => h.theme === RACE_THEME && h.name === want && h.t >= (a.history.find((x) => x.theme === RELAPSE_THEME)?.t ?? 0)));
    const ent = w.a?.history.filter((h) => h.theme === RACE_THEME && h.name === want).pop();
    (w.ok ? ok : fail)(`[${size}] resultado (${good ? 'buena' : 'mala'} puntuación): pide ${ent ? `${ent.theme}/${ent.name}` : lv(w.a)} (esperado ${RACE_THEME}/${want})`);
    if (good) {
      const tri = (w.a?.history ?? []).filter((h) => h.name === 'triunfo');
      const after = (w.a?.history ?? []).find((h) => tri[0] && h.t > tri[0].t);
      (!after || after.t - tri[0].t >= 15000 ? ok : fail)(`[${size}] el triunfo dura ≥ 15 s antes de la calma (${after ? after.t - tri[0].t : 'sigue'} ms)`);
    }
    const a = w.a ?? (await audioState(page));
    const seq = (a?.history ?? []).map((h) => `${h.theme}/${h.name}`);
    const order = [`${RACE_THEME}/calma`, `${RACE_THEME}/activo`, `${RACE_THEME}/tension`, `${RACE_THEME}/${want}`];
    let k = 0;
    for (const x of seq) if (x === order[k]) k++;
    const hasRelapse = !run.stations.some((x) => x.kind === 'relapse') || seq.includes(`${RELAPSE_THEME}/tension`);
    (k === order.length && hasRelapse ? ok : fail)(`[${size}] transiciones del iMUSE en orden: ${seq.join(' → ')}`);
    (a && a.duckCount >= 1 && a.voices.length >= 1 ? ok : fail)(`[${size}] ducking bajo las voces: ${a?.duckCount} veces (${a?.voices.map((v) => v.key.slice(0, 24)).join(', ')})`);
    notes.push(`[${size}] audio: ${seq.join(' → ')}; stingers ${a?.stingers.length}; voces ${a?.voices.length}; suena ${a?.playing}`);
    if (video) await sleep(7000);
  }
  if (video) {
    const bytes = await stopVideo(page, video);
    (bytes > 50_000 ? ok : fail)(`[${size}] vídeo con sonido: ${video} (${Math.round(bytes / 1024)} KB)`);
  }
  if (stopFrames) notes.push(`[${size}] GIF: ${await stopFrames()} fotogramas en ${frames}`);
  await p.ctx.close();
  return expected;
}

try {
  for (const size of SIZES) {
    const portrait = size === '390x844';
    await playRun(size, {
      rotate: portrait && !GIF_DIR && !VIDEO,
      missOnce: true,
      fps: portrait && !GIF_DIR && !VIDEO,
      frames: GIF_DIR && MOBILE.has(size) ? path.join(GIF_DIR, size) : '',
      audio: portrait && !GIF_DIR,
      video: portrait ? VIDEO : '',
    });
  }
} catch (e) {
  fail(`excepción: ${e.stack || e.message}`);
} finally {
  await browser.close();
  server?.close();
}

const summary = { renderer: RENDERER, failures, notes: [...new Set(notes)], minima, fps: minima.fps ?? null, pixels, thresholds: PIX, sizes: SIZES, seed: SEED };
await writeFile(path.join(SHOTS, 'triage-e2e.json'), JSON.stringify(summary, null, 2));
console.log('\nMínimos medidos (px CSS):', JSON.stringify(minima));
if (summary.notes.length) console.log('Notas:\n  ' + summary.notes.join('\n  '));
console.log(failures.length ? `\n${failures.length} fallo(s)` : '\nTriage e2e: todo en verde');
process.exit(failures.length ? 1 : 0);
