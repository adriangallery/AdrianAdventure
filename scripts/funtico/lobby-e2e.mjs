// F1.5 (plan FUNTICO_ADVENTURE): e2e del lobby del build Funtico (dist-funtico/) en Chrome headless (puppeteer).
// En 390x844, 844x390, 1280x720 y 1920x1080 (contexto limpio en cada tamaño):
//   How to play automático la primera vez (3 pasos, DONE) → lobby → Hall of Fame (GLOBAL/MONTHLY) → Mis resultados
//   (TRIAGE/CAMPAIGN) → Ajustes (cambia el volumen de sonido y persiste tras recargar) → tarjeta TRIAGE + PLAY llega a
//   Triage (TriageStartScene en live, TriageScene en simulado). En 390x844, además, un giro en caliente (→ 844x390 →
//   390x844) en el Hall of Fame sin perder la pantalla. En cada pantalla: uiBounds() dentro del viewport; en los dos
//   tamaños móviles, interactivos ≥ 44 px CSS y textos ≥ 14 px CSS. Capturas en $SHOTS (artefacto funtico-lobby-shots).
// Uso: npm run build:funtico && node scripts/funtico/lobby-e2e.mjs   (o BASE_URL=http://…). Variables: SHOTS, ONLY.
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const ROOT = path.resolve('dist-funtico');
const SHOTS = process.env.SHOTS || '/var/tmp/funtico/f1-5/shots';
const MOBILE = new Set(['390x844', '844x390']);
const SIZES = (process.env.ONLY || '390x844,844x390,1280x720,1920x1080').split(',');
const IGNORE = [/AudioContext/i, /autoplay/i, /favicon/i, /play\(\) request/i];
const SETTINGS_KEY = 'adrian_adventure_funtico_settings';
const MUTE_KEY = 'adrian_adventure_funtico_muted';
const SFX_GAIN = 2;

const failures = [];
const fail = (m) => { failures.push(m); console.log(`  FAIL ${m}`); };
const ok = (m) => console.log(`  ok   ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
      const body = await readFile(f).catch((e) => (u.startsWith('/assets/') ? readFile(path.join(path.resolve('.'), u)) : Promise.reject(e)));
      res.setHeader('Content-Type', TYPES[path.extname(f)] || 'application/octet-stream');
      res.end(body);
    } catch { res.statusCode = 404; res.end('not found'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
}
await mkdir(SHOTS, { recursive: true });
console.log(`Lobby e2e contra ${BASE}; capturas en ${SHOTS}`);

const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-3d-apis', '--disable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const parse = (s) => { const [w, h] = s.split('x').map(Number); return { width: w, height: h }; };
const vp = (s, mobile) => ({ ...parse(s), deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });

const screenB = () => window.__funtico?.screen?.uiBounds() ?? [];
const menuB = () => window.__funtico?.menu?.uiBounds() ?? [];

/**
 * Volumen maestro de Phaser de verdad: lo último escrito (window.__funtico.masterVolume, evento GLOBAL_VOLUME) y la
 * ganancia real del nodo maestro. El getter `sound.volume` lee `masterVolumeNode.gain.value`, que Chrome solo refresca
 * mientras el nodo se procesa: sin nada sonando se queda en el valor anterior (era el AVISO intermitente). Por eso se le
 * mete una fuente constante inaudible (1e-4) directa al nodo maestro hasta que su valor refleje lo programado (o 3 s),
 * con el contexto en marcha (si no corre ni tras resume(), solo se compara lo escrito y se dice).
 */
async function masterVolume(page, want) {
  return page.evaluate(async (w) => {
    const snd = window.__funtico.game.sound;
    const applied = window.__funtico.masterVolume?.() ?? null;
    const ctx = snd.context, node = snd.masterVolumeNode;
    if (!ctx || !node) return { applied, gain: null, state: 'sin-webaudio' };
    if (ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 1000))]);
    if (ctx.state !== 'running') return { applied, gain: null, state: ctx.state };
    const src = ctx.createConstantSource();
    src.offset.value = 1e-4;
    src.connect(node);
    src.start();
    const t0 = performance.now();
    while (Math.abs(node.gain.value - w) >= 0.001 && performance.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 20));
    const gain = node.gain.value;
    src.stop();
    src.disconnect();
    return { applied, gain, state: ctx.state };
  }, want);
}
function checkMaster(size, what, m, want) {
  const okApplied = m.applied !== null && Math.abs(m.applied - want) < 0.001;
  const okGain = m.gain === null || Math.abs(m.gain - want) < 0.001;
  (okApplied && okGain ? ok : fail)(`[${size}] ${what}: maestro de Phaser escrito ${m.applied}, ganancia real ${m.gain ?? `sin medir (contexto ${m.state})`} (= ${want})`);
}

/** Comprueba uiBounds(): dentro del viewport y, en móvil, ≥ 44 px y ≥ 14 px. */
async function check(p, where, getter) {
  const { width, height } = parse(p.size);
  const list = await p.page.evaluate(getter);
  if (!Array.isArray(list) || !list.length) { fail(`[${p.size}] ${where}: uiBounds vacío`); return; }
  let bad = 0;
  for (const b of list) {
    if (b.x < -1 || b.y < -1 || b.x + b.w > width + 1 || b.y + b.h > height + 1) { bad++; fail(`[${p.size}] ${where}: «${b.id}» fuera del viewport (${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}x${Math.round(b.h)})`); }
    if (MOBILE.has(p.size)) {
      if (b.kind === 'button' && (b.w < 44 || b.h < 44)) { bad++; fail(`[${p.size}] ${where}: botón «${b.id}» de ${Math.round(b.w)}x${Math.round(b.h)} (< 44 px)`); }
      if (b.fontPx && b.fontPx < 14) { bad++; fail(`[${p.size}] ${where}: «${b.id}» con texto de ${b.fontPx} px (< 14)`); }
    }
  }
  if (!bad) ok(`[${p.size}] ${where}: ${list.length} elementos dentro, ≥44/≥14`);
}

async function tap(p, getter, id) {
  const b = (await p.page.evaluate(getter)).find((x) => x.id === id);
  if (!b) throw new Error(`[${p.size}] no encuentro «${id}»`);
  const x = b.x + b.w / 2;
  const y = b.y + b.h / 2;
  if (p.mobile) await p.page.touchscreen.tap(x, y);
  else await p.page.mouse.click(x, y);
  await sleep(150);
}

const onScreen = (p, name) => p.page.waitForFunction((n) => window.__funtico?.screen?.name === n && window.__funtico.screen.scene.sys.isActive(), { timeout: 15000, polling: 100 }, name);
const onLobby = (p) => p.page.waitForFunction(() => window.__funtico?.menu?.scene?.sys.isActive() && !window.__funtico?.screen, { timeout: 15000, polling: 100 });
const shot = (p, name) => p.page.screenshot({ path: path.join(SHOTS, `${p.size}-${name}.png`) });

async function run(size) {
  console.log(`\n== Lobby en ${size} ==`);
  const mobile = MOBILE.has(size);
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const p = { page, size, mobile };
  page.on('pageerror', (e) => fail(`[${size}] error de página: ${(e.stack || e.message).slice(0, 600)}`));
  page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((re) => re.test(m.text()))) fail(`[${size}] console.error: ${m.text().slice(0, 200)}`); });
  page.on('request', (r) => { if (/funtico\.com/i.test(r.url())) fail(`[${size}] petición a Funtico en simulado: ${r.url()}`); });
  await page.setViewport(vp(size, mobile));
  // F8.3b: Chrome headless no tiene dispositivo apuntador y da `(hover: none)` y `(pointer: none)` también en escritorio.
  // En los tamaños de escritorio se simula el de un ordenador con ratón (hover + puntero fino) SOLO en esas dos consultas;
  // en los táctiles no se toca nada (ahí el juego tiene que apagar el hover por sí mismo).
  if (!mobile) {
    await page.evaluateOnNewDocument(() => {
      const real = window.matchMedia.bind(window);
      const desk = { '(hover: hover)': true, '(any-hover: hover)': true, '(pointer: fine)': true, '(any-pointer: fine)': true };
      window.matchMedia = (q) => {
        const m = real(q);
        const k = String(q).trim().toLowerCase();
        return k in desk && !m.matches ? { matches: true, media: m.media, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false } : m;
      };
    });
  }
  await page.goto(`${BASE}/?mock=1`, { waitUntil: 'load' });

  // 1. How to play automático (primera vez): 3 pasos y DONE
  await onScreen(p, 'howto');
  ok(`[${size}] how to play se abre solo la primera vez`);
  await check(p, 'how to play 1', screenB);
  await shot(p, '1-howto');
  // F8.3a: sin sonido hasta el primer gesto (ni audio de Triage creado ni música pedida a MusicManager)
  const lmPre = await page.evaluate(() => ({ gestured: window.__funtico.lobbyMusic.gestured(), audio: window.__funtico.lobbyMusic.audio(), want: window.__funtico.lobbyMusic.want() }));
  (!lmPre.gestured && lmPre.audio === null && lmPre.want?.level === 0 ? ok : fail)(`[${size}] antes del primer gesto: sin audio (gesto ${lmPre.gestured}, audio ${JSON.stringify(lmPre.audio?.theme ?? null)}, pedido ${JSON.stringify(lmPre.want)})`);
  await tap(p, screenB, 'next');
  {
    const g = await page.evaluate(() => ({ gestured: window.__funtico.lobbyMusic.gestured(), ctx: window.__funtico.game.sound.context?.state ?? null, audio: window.__funtico.lobbyMusic.audio() }));
    (g.gestured && g.ctx === 'running' && g.audio?.level === 0 ? ok : fail)(`[${size}] tras el primer gesto: AudioContext «${g.ctx}», música ${g.audio?.theme}/${g.audio?.levelName}`);
  }
  await tap(p, screenB, 'next');
  const step = await page.evaluate(() => window.__funtico.screen.step());
  (step === 2 ? ok : fail)(`[${size}] how to play en el paso ${step + 1} de 3`);
  await check(p, 'how to play 3', screenB);
  await tap(p, screenB, 'done');
  await onLobby(p);

  // 2. Lobby
  await page.waitForFunction(() => window.__funtico.menu.uiBounds().some((b) => b.id === 'bar-user'), { timeout: 10000 });
  await sleep(300);
  await check(p, 'lobby', menuB);
  await shot(p, '2-lobby');
  const ids = (await page.evaluate(menuB)).map((b) => b.id);
  for (const id of ['bar-hof', 'bar-results', 'bar-settings', 'howto', 'card-triage', 'card-campaign', 'play']) if (!ids.includes(id)) fail(`[${size}] lobby sin «${id}»`);
  await tap(p, menuB, 'card-campaign');
  await sleep(300);
  (await page.evaluate(() => window.__funtico.menu.selected()) === 'campaign' ? ok : fail)(`[${size}] tocar CAMPAIGN la elige`);
  await check(p, 'lobby (campaign)', menuB);
  await tap(p, menuB, 'card-triage');
  await sleep(300);

  // F8.3b: hover de escritorio (resalte + mano) en lo pulsable; en táctil, nada
  if (!mobile) {
    const pb = (await page.evaluate(menuB)).find((b) => b.id === 'play');
    const clip = { x: Math.max(0, pb.x - 8), y: Math.max(0, pb.y - 8), width: pb.w + 16, height: pb.h + 16 };
    const mq = await page.evaluate(() => ({ hover: matchMedia('(hover: hover)').matches, fine: matchMedia('(pointer: fine)').matches }));
    const before = await page.screenshot({ clip });
    await page.mouse.move(pb.x + pb.w / 2, pb.y + pb.h / 2);
    await sleep(150);
    const h1 = await page.evaluate(() => window.__funtico.hover.state());
    (h1.enabled && h1.active === 'play' && h1.cursor === 'pointer' && h1.count > 0 ? ok : fail)(`[${size}] hover con ratón en PLAY: activo «${h1.active}», cursor «${h1.cursor}», ${h1.count} hovers (hover: ${mq.hover}, puntero fino: ${mq.fine})`);
    const during = await page.screenshot({ clip });
    const differs = !before.equals(during);
    (differs ? ok : fail)(`[${size}] hover en PLAY: captura con el ratón encima ${differs ? 'distinta de' : 'IGUAL a'} la de sin él (resalte ${differs ? 'visible' : 'invisible'})`);
    await shot(p, '2b-hover-play');
    await page.mouse.move(2, Math.round(parse(size).height / 2));
    await sleep(150);
    const h2 = await page.evaluate(() => window.__funtico.hover.state());
    (h2.active === null && h2.cursor !== 'pointer' ? ok : fail)(`[${size}] hover fuera: sin resalte, cursor «${h2.cursor}»`);
  } else {
    // Ya se han tocado tarjetas y botones: ni un resalte, ni mano
    const h = await page.evaluate(() => window.__funtico.hover.state());
    (!h.enabled && h.count === 0 && h.active === null ? ok : fail)(`[${size}] táctil: hover apagado (enabled ${h.enabled}, ${h.count} hovers, activo «${h.active}»)`);
  }

  // F8.3a: música del menú (iMUSE): tras el primer gesto suena el tema de la carrera en CALMA en el lobby
  const lm0 = await page.evaluate(() => ({ want: window.__funtico.lobbyMusic.want(), gestured: window.__funtico.lobbyMusic.gestured(), audio: window.__funtico.lobbyMusic.audio() }));
  (lm0.gestured && lm0.want?.level === 0 && lm0.audio?.theme === lm0.want.theme && lm0.audio?.level === 0 ? ok : fail)(`[${size}] música del lobby: ${lm0.audio?.theme}/${lm0.audio?.levelName} (pedido ${JSON.stringify(lm0.want)})`);

  // 3. Hall of Fame (GLOBAL / MONTHLY) + giro en caliente en vertical
  await tap(p, menuB, 'bar-hof');
  await onScreen(p, 'hof');
  const lm1 = await page.evaluate(() => ({ want: window.__funtico.lobbyMusic.want(), audio: window.__funtico.lobbyMusic.audio() }));
  (lm1.want?.theme === lm0.want?.theme && lm1.want?.level === 3 && lm1.audio?.level === 3 ? ok : fail)(`[${size}] lobby → Hall of Fame: nivel ${lm0.audio?.levelName} → ${lm1.audio?.levelName} del mismo tema (sin corte)`);
  await onScreen(p, 'hof');
  await page.waitForFunction(() => window.__funtico.screen.loaded(), { timeout: 10000 });
  await check(p, 'hall of fame global', screenB);
  await shot(p, '3-hof');
  {
    // Nombres del TOP a la vista (las filas fuera de la lista no se colocan): uno de ≤ 12 caracteres se pinta entero
    // (en todos los tamaños)
    const names = (await page.evaluate(() => window.__funtico.screen.names())).filter((n) => n.visible);
    const cut = names.filter((n) => n.full.length <= 12 && n.shown !== n.full);
    (names.length && !cut.length ? ok : fail)(`[${size}] hall of fame: nombres de ≤ 12 caracteres enteros${cut.length ? ` (cortados: ${cut.map((n) => `${n.full}→${n.shown}`).join(', ')})` : ''}`);
    if (size === '844x390') {
      // Horizontal: el aviso de YOU no pisa la columna TOP y el contador «N of M» va en la columna TOP
      const b = await page.evaluate(screenB);
      const by = (id) => b.find((x) => x.id === id);
      const st = by('status'), top = by('top-1'), foot = by('foot');
      if (!top) fail(`[${size}] hall of fame sin fila top-1`);
      else {
        if (st) (st.x + st.w <= top.x ? ok : fail)(`[${size}] aviso de YOU (hasta x=${Math.round(st.x + st.w)}) no llega a TOP (x=${Math.round(top.x)})`);
        if (foot) (foot.x >= top.x - 1 && foot.y + foot.h <= top.y ? ok : fail)(`[${size}] contador «N of M» junto a la lista TOP (${Math.round(foot.x)},${Math.round(foot.y)})`);
      }
    }
  }
  await tap(p, screenB, 'tab-monthly');
  await page.waitForFunction(() => window.__funtico.screen.loaded() && window.__funtico.screen.period() === 'monthly', { timeout: 10000 });
  const rows = await page.evaluate(() => window.__funtico.screen.rows());
  (rows > 0 ? ok : fail)(`[${size}] hall of fame mensual con ${rows} filas`);
  await check(p, 'hall of fame mensual', screenB);
  if (size === '390x844') {
    for (const s of ['844x390', '390x844']) {
      await page.setViewport(vp(s, true));
      await sleep(500);
      const still = await page.evaluate(() => window.__funtico.screen?.name);
      (still === 'hof' ? ok : fail)(`[${size}] giro a ${s}: sigue en el Hall of Fame (${still})`);
      await check({ ...p, size: s }, `hall of fame (girado a ${s})`, screenB);
      if (s === '844x390') await page.screenshot({ path: path.join(SHOTS, `${size}-3b-hof-girado.png`) });
    }
  }
  await tap(p, screenB, 'bar-back');
  await onLobby(p);

  // 4. Mis resultados
  await tap(p, menuB, 'bar-results');
  await onScreen(p, 'results');
  await sleep(300);
  {
    const lm2 = await page.evaluate(() => ({ want: window.__funtico.lobbyMusic.want(), audio: window.__funtico.lobbyMusic.audio() }));
    (lm2.audio?.theme === lm0.want?.theme && lm2.want?.level === 1 && lm2.audio?.level === 1 ? ok : fail)(`[${size}] Hall of Fame → lobby → Mis resultados: música ${lm2.audio?.theme}/${lm2.audio?.levelName} (mismo tema, ACTIVO)`);
  }
  await check(p, 'mis resultados triage', screenB);
  await tap(p, screenB, 'tab-campaign');
  await sleep(200);
  (await page.evaluate(() => window.__funtico.screen.tab()) === 'campaign' ? ok : fail)(`[${size}] mis resultados: pestaña CAMPAIGN`);
  await check(p, 'mis resultados campaign', screenB);
  await shot(p, '4-results');
  await tap(p, screenB, 'bar-back');
  await onLobby(p);

  // 5. Ajustes: el volumen cambia y persiste
  await tap(p, menuB, 'bar-settings');
  await onScreen(p, 'settings');
  await check(p, 'ajustes', screenB);
  const sl = (await page.evaluate(screenB)).find((b) => b.id === 'sound');
  const tx = sl.x + 12 + (sl.w - 24) * 0.25;
  if (mobile) await page.touchscreen.tap(tx, sl.y + sl.h / 2); else await page.mouse.click(tx, sl.y + sl.h / 2);
  await sleep(200);
  const v1 = await page.evaluate(() => window.__funtico.screen.values().sfx);
  (Math.abs(v1 - 0.25) <= 0.06 ? ok : fail)(`[${size}] volumen de sonido tras tocar al 25 %: ${v1}`);
  // El maestro de efectos de Phaser, con la ganancia de efectos del juego (SFX_GAIN = 2); desde F8.3 el audio de Triage
  // ya existe aquí (música del menú tras el primer gesto) y fija lo mismo
  checkMaster(size, `sonido al ${v1} en el lobby (${SFX_GAIN} × ${v1})`, await masterVolume(page, SFX_GAIN * v1), SFX_GAIN * v1);
  await shot(p, '5-settings');
  await page.reload({ waitUntil: 'load' });
  await onLobby(p);
  // Tras recargar, la barra llega con los datos del puente: sin esperarla, el toque en el engranaje se pierde a veces
  await page.waitForFunction(() => window.__funtico.menu.uiBounds().some((b) => b.id === 'bar-user'), { timeout: 10000 });
  await sleep(300);
  const kept = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}').sfx, SETTINGS_KEY);
  (kept === v1 ? ok : fail)(`[${size}] el volumen persiste tras recargar (${kept}); sin how to play la segunda vez`);
  await tap(p, menuB, 'bar-settings');
  await onScreen(p, 'settings');
  (await page.evaluate(() => window.__funtico.screen.values().sfx) === v1 ? ok : fail)(`[${size}] ajustes releídos`);
  await tap(p, screenB, 'close');
  await onLobby(p);

  // 6. Tarjeta TRIAGE + PLAY
  await tap(p, menuB, 'card-triage');
  await sleep(300);
  await tap(p, menuB, 'play');
  await page.waitForFunction(() => {
    const m = window.__funtico.game.scene;
    return m.isActive('TriageStartScene') || m.isActive('TriageScene');
  }, { timeout: 20000, polling: 100 }).then(() => ok(`[${size}] PLAY con TRIAGE arranca Triage`), () => fail(`[${size}] PLAY no arranca Triage`));
  {
    // F8.3a: al entrar en Triage la música del menú no se dobla con la de la carrera: sigue el mismo tema (la carrera
    // arranca en él) en la única MusicManager del juego (la del registro es la de TriageAudio), con a lo sumo una pista
    // de ese tema saliendo en el fundido de nivel
    const a = await page.evaluate(() => {
      const mm = window.__funtico.game.registry.get('musicManager');
      const q = mm?.qaState?.();
      return { audio: window.__funtico.lobbyMusic.audio(), fading: q?.music?.fading?.key ?? null, key: q?.music?.key ?? null, pending: q?.music?.pending ?? null };
    });
    const th = lm0.want?.theme ?? '?';
    const same = (k) => k === null || k.startsWith(`${th}-`);
    (a.audio?.theme === th && same(a.key) && same(a.fading) && same(a.pending) ? ok : fail)(`[${size}] lobby → Triage sin doblar música: ${a.audio?.theme}/${a.audio?.levelName}, sonando «${a.key}», saliendo «${a.fading}», pendiente «${a.pending}»`);
  }

  // 7. Ajustes → audio de Triage (F1.4). En simulado, TriageScene crea el audio con los volúmenes guardados; luego se
  // abre Ajustes (atajo del e2e: scene.start, la carrera no tiene botón a Ajustes) y los deslizadores y el silencio
  // tienen que verse en el estado de QA del audio.
  if (await page.evaluate(() => window.__funtico.game.scene.isActive('TriageScene'))) {
    await page.waitForFunction(() => window.__funtico?.triage?.audio, { timeout: 20000, polling: 100 });
    const a0 = await page.evaluate(() => window.__funtico.triage.audio);
    const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), SETTINGS_KEY);
    (Math.abs(a0.sfxVolume - v1) < 0.001 && Math.abs(a0.musicVolume - (saved.music ?? 0.6)) < 0.001 ? ok : fail)(`[${size}] el audio de Triage nace con lo guardado: música ${a0.musicVolume}, sonido ${a0.sfxVolume}`);
    // MusicManager pone el maestro a SFX_GAIN al nacer: TriageAudio tiene que dejarlo después en lo guardado
    checkMaster(size, `el audio de Triage nace con el sonido al ${v1}`, await masterVolume(page, SFX_GAIN * v1), SFX_GAIN * v1);
    await page.evaluate(() => window.__funtico.game.scene.getScene('TriageScene').scene.start('SettingsScene', { from: 'FunticoMenuScene' }));
    await onScreen(p, 'settings');
    const ms = (await page.evaluate(screenB)).find((b) => b.id === 'music');
    const mx = ms.x + 12 + (ms.w - 24) * 0.75;
    if (mobile) await page.touchscreen.tap(mx, ms.y + ms.h / 2); else await page.mouse.click(mx, ms.y + ms.h / 2);
    await sleep(200);
    const a1 = await page.evaluate(() => window.__funtico.screen.audio());
    const m1 = await page.evaluate(() => window.__funtico.screen.values().music);
    (a1 && Math.abs(m1 - 0.75) <= 0.06 && Math.abs(a1.musicVolume - m1) < 0.001 ? ok : fail)(`[${size}] MÚSICA al 75 % en Ajustes → audio.musicVolume ${a1?.musicVolume} (= ${m1})`);
    const ss = (await page.evaluate(screenB)).find((b) => b.id === 'sound');
    const sx = ss.x + 12 + (ss.w - 24) * 0.5;
    if (mobile) await page.touchscreen.tap(sx, ss.y + ss.h / 2); else await page.mouse.click(sx, ss.y + ss.h / 2);
    await sleep(200);
    const a2 = await page.evaluate(() => window.__funtico.screen.audio());
    (a2 && Math.abs(a2.sfxVolume - 0.5) <= 0.06 ? ok : fail)(`[${size}] SONIDO al 50 % → audio.sfxVolume ${a2?.sfxVolume}`);
    checkMaster(size, `SONIDO al ${a2?.sfxVolume} con el audio de Triage`, await masterVolume(page, SFX_GAIN * (a2?.sfxVolume ?? -1)), SFX_GAIN * (a2?.sfxVolume ?? -1));
    const before = a2?.muted;
    await tap(p, screenB, 'mute');
    await sleep(200);
    const a3 = await page.evaluate(() => window.__funtico.screen.audio());
    const stored = await page.evaluate((k) => localStorage.getItem(k), MUTE_KEY);
    (a3 && a3.muted === !before && stored === (a3.muted ? '1' : '0') ? ok : fail)(`[${size}] silencio en Ajustes → audio.muted ${before}→${a3?.muted}, guardado «${stored}»`);
    await tap(p, screenB, 'mute');
    await sleep(200);
    const a4 = await page.evaluate(() => window.__funtico.screen.audio());
    (a4 && a4.muted === before ? ok : fail)(`[${size}] y vuelta: audio.muted ${a4?.muted}`);
    if (size === '390x844') await shot(p, '6-settings-audio');
  }
  await ctx.close();
}

try {
  for (const s of SIZES) {
    try { await run(s); } catch (e) { fail(`[${s}] excepción: ${(e.stack || e.message).slice(0, 600)}`); }
  }
} finally {
  await browser.close();
  server?.close();
}
console.log(failures.length ? `\nLobby e2e: ${failures.length} fallos` : '\nLobby e2e: todo bien');
process.exit(failures.length ? 1 : 0);
