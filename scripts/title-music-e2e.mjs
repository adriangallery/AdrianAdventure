// F10.4 (plan FUNTICO_ADVENTURE): e2e de la portada del juego normal (build `npm run build`, servido en BASE_URL) en
// Chrome headless CON la política de autoplay de serie (sin --autoplay-policy: el gesto hace falta de verdad).
//   1280x720 (ratón simulado: `(hover: hover)` y puntero fino), jugador que ya eligió sonido
//   (`adrian_adventure_muted` = 'false'):
//     - hover en «New Game»: resalte y mano; y antes del primer gesto, sin audio (AudioContext no `running`, ninguna
//       pista ni descarga de música);
//     - primer gesto (clic en el arte, fuera de los botones): AudioContext `running` y suena la pista de portada;
//     - New Game → partida sin aviso (elección guardada y audio ya desbloqueado): una sola pista (la de la escena, sin
//       otra fundiéndose ni pendiente) y la elección de sonido sigue guardada.
//   Primera visita (nada guardado): el gesto no pide música; New Game → «Enable Sound» (lo primero que da música, como
//   en iOS) → partida con una sola pista y la elección guardada.
//   Con `adrian_adventure_muted` = 'true' (eligió silencio): el gesto no pide música.
//   390x844 táctil: hover apagado.
// Uso: BASE_URL=http://127.0.0.1:4173 node scripts/title-music-e2e.mjs   (rc 0 = verde). SHOTS = carpeta de capturas.
import { mkdirSync } from 'node:fs';
import puppeteer from 'puppeteer';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173';
const SHOTS = process.env.SHOTS || 'smoke-shots';
mkdirSync(SHOTS, { recursive: true });
const IGNORE = [/AudioContext/i, /autoplay/i, /WalletConnect/i, /ethereum/i, /favicon/i, /Failed to load resource/i];
const failures = [];
const fail = (m) => { failures.push(m); console.log(`  ✖ ${m}`); };
const ok = (m) => console.log(`  ✓ ${m}`);
const check = (cond, m) => (cond ? ok : fail)(m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  headless: true,
  args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});

async function openMenu({ size, mobile = false, muted = null }) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const music = [];
  page.on('request', (r) => { if (/\/assets\/audio\/music\//.test(r.url())) music.push(r.url().replace(BASE, '')); });
  page.on('pageerror', (e) => fail(`[${size}] error de página: ${e.message.slice(0, 200)}`));
  page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((re) => re.test(m.text()))) fail(`[${size}] console.error: ${m.text().slice(0, 200)}`); });
  const [w, h] = size.split('x').map(Number);
  await page.setViewport({ width: w, height: h, isMobile: mobile, hasTouch: mobile });
  await page.evaluateOnNewDocument((desk, mutedValue) => {
    if (mutedValue !== null) localStorage.setItem('adrian_adventure_muted', mutedValue);
    if (!desk) return;
    // Chrome headless da `(hover: none)` también en escritorio: se simula el ratón solo en estas consultas
    const real = window.matchMedia.bind(window);
    const q = { '(hover: hover)': true, '(any-hover: hover)': true, '(pointer: fine)': true, '(any-pointer: fine)': true };
    window.matchMedia = (s) => {
      const m = real(s);
      const k = String(s).trim().toLowerCase();
      return k in q && !m.matches ? { matches: true, media: m.media, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false } : m;
    };
  }, !mobile, muted);
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__game?.scene?.isActive('MenuScene') && window.__game.scene.getScene('MenuScene').children?.getByName?.('menu-btn-new-game') && window.__titleMusic, { timeout: 120000, polling: 300 });
  await sleep(800);
  return { ctx, page, music };
}

const audio = (page) => page.evaluate(() => {
  const g = window.__game;
  const q = g.registry.get('musicManager')?.qaState?.() ?? null;
  return { ctx: g.sound.context?.state ?? null, key: q?.music?.key ?? null, pending: q?.music?.pending ?? null, fading: q?.music?.fading?.key ?? null, muted: q?.muted ?? null, title: window.__titleMusic.state() };
});
const btnPos = (page, name) => page.evaluate((n) => {
  const g = window.__game;
  const t = g.scene.getScene('MenuScene').children.getByName(n);
  const r = g.canvas.getBoundingClientRect();
  const b = t.getBounds();
  return { x: r.left + b.centerX * (r.width / g.scale.width), y: r.top + b.centerY * (r.height / g.scale.height) };
}, name);

console.log(`Portada (música + hover) contra ${BASE}`);

// 1. Escritorio
{
  const size = '1280x720';
  const { ctx, page, music } = await openMenu({ size, muted: 'false' });
  // Antes de pasar el ratón: con sonido elegido el clic suave del hover pide `sound.play`, y Chrome headless deja
  // que eso reanude el AudioContext sin gesto; la portada, en cambio, espera al gesto (se comprueba tras el hover).
  const pre = await audio(page);
  check(pre.ctx !== 'running' && pre.key === null && !pre.title.started && music.length === 0,
    `[${size}] antes del gesto: AudioContext «${pre.ctx}», pista ${pre.key}, ${music.length} descargas de música`);
  const ng = await btnPos(page, 'menu-btn-new-game');
  await page.mouse.move(ng.x, ng.y);
  await sleep(300);
  const h = await page.evaluate(() => window.__hover?.state() ?? null);
  check(h?.enabled && h.active === 'menu-btn-new-game' && h.cursor === 'pointer', `[${size}] hover en New Game: activo «${h?.active}», cursor «${h?.cursor}» (enabled ${h?.enabled})`);
  await page.mouse.move(1275, 360); // zona vacía: arriba a la izquierda está el altavoz
  await sleep(200);
  const h2 = await page.evaluate(() => window.__hover.state());
  check(h2.active === null, `[${size}] hover fuera: sin resalte`);

  const pre2 = await audio(page);
  check(pre2.key === null && !pre2.title.started && music.length === 0,
    `[${size}] hover sin gesto: pista ${pre2.key}, ${music.length} descargas de música`);

  // primer gesto: clic en el arte del título (no es un botón)
  await page.mouse.click(Math.round(1280 / 2), 40);
  try {
    await page.waitForFunction(() => {
      const g = window.__game;
      const q = g.registry.get('musicManager').qaState();
      return g.sound.context.state === 'running' && q.music.key && q.music.key === window.__titleMusic.state().track;
    }, { timeout: 30000, polling: 300 });
  } catch { /* lo dice el check */ }
  const post = await audio(page);
  check(post.ctx === 'running' && post.key && post.key === post.title.track && !post.fading,
    `[${size}] tras el gesto: AudioContext «${post.ctx}», pista de portada «${post.key}» (esperada «${post.title.track}»)`);
  check(await page.evaluate(() => window.__game.scene.isActive('MenuScene')), `[${size}] el gesto no arrancó la partida`);
  await page.screenshot({ path: `${SHOTS}/title-music-1-portada.png` });

  // a la partida: New Game → sin aviso (ya eligió sonido y el gesto desbloqueó el audio)
  await page.mouse.click(ng.x, ng.y);
  const notice = await page.waitForFunction(() => window.__game.scene.isActive('GameScene') ? 'game' : [...document.querySelectorAll('button')].find((b) => /Enable Sound/.test(b.textContent || '')) ? 'notice' : false, { timeout: 120000, polling: 200 }).then((h) => h.jsonValue()).catch(() => null);
  check(notice === 'game', `[${size}] con sonido elegido y la portada sonando: sin aviso de sonido (${notice})`);
  if (notice === 'notice') await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Enable Sound/.test(b.textContent || ''))?.click());
  await page.waitForFunction(() => window.__game.scene.isActive('GameScene') && window.__game.registry.get('sceneData'), { timeout: 120000, polling: 500 }).catch(() => fail(`[${size}] no se llegó a GameScene`));
  let game = null;
  for (let i = 0; i < 40; i++) {
    game = await audio(page);
    if (game.key && !game.fading && !game.pending) break;
    await sleep(500);
  }
  check(game.ctx === 'running' && game.key && !game.fading && !game.pending,
    `[${size}] en la partida: una sola pista «${game.key}» (fundiéndose: ${game.fading}, pendiente: ${game.pending}; portada «${post.key}»)`);
  const saved = await page.evaluate(() => localStorage.getItem('adrian_adventure_muted'));
  check(saved === 'false' && game.muted === false, `[${size}] elección guardada: adrian_adventure_muted = ${saved}`);
  await page.screenshot({ path: `${SHOTS}/title-music-2-partida.png` });
  await ctx.close();
}

// 1b. Primera visita: el gesto no pide música; el aviso «Enable Sound» es lo primero que la da
{
  const size = '1280x720 primera visita';
  const { ctx, page, music } = await openMenu({ size: '1280x720' });
  await page.mouse.click(640, 40);
  await sleep(2500);
  const a = await audio(page);
  check(a.key === null && !a.title.started && music.length === 0,
    `[${size}] sin elección guardada: el gesto no da música (pista ${a.key}, ${music.length} descargas)`);
  const ng = await btnPos(page, 'menu-btn-new-game');
  await page.mouse.click(ng.x, ng.y);
  const yes = await page.waitForFunction(() => [...document.querySelectorAll('button')].find((b) => /Enable Sound/.test(b.textContent || '')), { timeout: 15000 }).catch(() => null);
  check(!!yes && music.length === 0, `[${size}] sale el aviso de sonido antes de ninguna música (${music.length} descargas)`);
  if (yes) await yes.asElement().click();
  await page.waitForFunction(() => window.__game.scene.isActive('GameScene') && window.__game.registry.get('sceneData'), { timeout: 120000, polling: 500 }).catch(() => fail(`[${size}] no se llegó a GameScene`));
  let game = null;
  for (let i = 0; i < 40; i++) {
    game = await audio(page);
    if (game.key && !game.fading && !game.pending) break;
    await sleep(500);
  }
  check(game.ctx === 'running' && game.key && !game.fading && !game.pending,
    `[${size}] en la partida: una sola pista «${game.key}» (fundiéndose: ${game.fading}, pendiente: ${game.pending})`);
  const saved = await page.evaluate(() => localStorage.getItem('adrian_adventure_muted'));
  check(saved === 'false' && game.muted === false, `[${size}] elección guardada: adrian_adventure_muted = ${saved}`);
  await ctx.close();
}

// 2. Silencio elegido: el gesto no pide música
{
  const size = '1280x720 silencio';
  const { ctx, page, music } = await openMenu({ size: '1280x720', muted: 'true' });
  await page.mouse.click(640, 40);
  await sleep(2500);
  const a = await audio(page);
  check(a.key === null && !a.title.started && a.title.silenced && music.length === 0,
    `[${size}] con adrian_adventure_muted=true: sin música (pista ${a.key}, ${music.length} descargas)`);
  await ctx.close();
}

// 3. Táctil: hover apagado
{
  const size = '390x844';
  const { ctx, page } = await openMenu({ size, mobile: true });
  await page.touchscreen.tap(385, 5); // zona vacía
  await sleep(200);
  const h = await page.evaluate(() => window.__hover?.state() ?? null);
  check(h && !h.enabled && h.count === 0 && h.active === null, `[${size}] táctil: hover apagado (enabled ${h?.enabled}, ${h?.count} hovers)`);
  await ctx.close();
}

await browser.close();
console.log(failures.length ? `\n${failures.length} fallo(s)` : '\nportada: todo verde');
process.exit(failures.length ? 1 : 0);
