#!/usr/bin/env node
// S9 (Steam): el juego se maneja solo con el mando. Sirve dist-steam en local, abre Chromium a 1280x800 (Steam Deck)
// con un `navigator.getGamepads` simulado y juega moviendo sticks y pulsando botones: portada → partida → hotspot con
// verbo → inventario → ajustes → PIN de DOORIS. `window.__qa` y `__game` solo se leen (dónde está cada cosa y qué ha
// pasado); la única preparación es dar la nota del PIN, que jugando cuesta todo el capítulo 1.
// Requiere el build de test:  VITE_STEAM_QA=1 npm run build:steam
// Uso: node scripts/steam/gamepad-e2e.mjs [--dir dist-steam] [--out /var/tmp/steam-s9-cap]   rc 0 = todo bien, 1 = fallo
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const DIR = resolve(RAIZ, arg('dir', 'dist-steam'));
const OUT = resolve(RAIZ, arg('out', '/var/tmp/steam-s9-cap'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, VIEW: 8, START: 9 };

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.woff2': 'font/woff2' };
const srv = createServer((req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  let f = join(DIR, p);
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));

const { default: puppeteer } = await import('puppeteer');
const browser = await puppeteer.launch({ headless: true, timeout: 120_000, protocolTimeout: 120_000, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
let page;
let rc = 0;
const ok = (msg) => console.log(`ok    ${((Date.now() - t0) / 1000).toFixed(1)}s ${msg}`);
const check = (cond, msg) => { if (!cond) throw new Error(msg); ok(msg); };

try {
  page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => { console.log('pageerror', e.message.split('\n')[0]); rc = 1; });
  await page.evaluateOnNewDocument(() => {
    const pad = { id: 'e2e', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
    window.__pad = pad;
    window.__padPolls = 0;
    window.__padOn = false;
    Navigator.prototype.getGamepads = () => { window.__padPolls++; return window.__padOn ? [pad] : []; };
    window.__frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    window.__btn = async (i, ms = 0) => {
      pad.buttons[i] = { pressed: true, touched: true, value: 1 };
      await __frame(); await __frame();
      if (ms) await new Promise((r) => setTimeout(r, ms));
      pad.buttons[i] = { pressed: false, touched: false, value: 0 };
      await __frame(); await __frame();
    };
    window.__cur = () => { const m = /translate\((-?\d+)px, ?(-?\d+)px\)/.exec(document.getElementById('gamepad-cursor')?.style.transform ?? ''); return m ? { x: +m[1], y: +m[2] } : null; };
    // Lleva el cursor a (x, y) como lo haría una persona: stick de lejos, cruceta al final
    window.__steer = async (x, y) => {
      const end = performance.now() + 12000;
      const dp = (i, on) => { pad.buttons[i] = { pressed: on, touched: on, value: on ? 1 : 0 }; };
      let hit = false;
      while (performance.now() < end) {
        const c = __cur() ?? { x: 640, y: 400 };
        const dx = x - c.x; const dy = y - c.y; const d = Math.hypot(dx, dy);
        const far = d > 45;
        hit = Math.abs(dx) <= 5 && Math.abs(dy) <= 5;
        const m = far ? Math.min(1, 0.45 + d / 500) : 0;
        pad.axes[0] = far ? (dx / d) * m : 0; pad.axes[1] = far ? (dy / d) * m : 0;
        dp(15, !far && dx > 5); dp(14, !far && dx < -5); dp(13, !far && dy > 5); dp(12, !far && dy < -5);
        await __frame();
        if (hit) break;
      }
      await __frame();
      return hit;
    };
  });
  await page.goto(`http://127.0.0.1:${srv.address().port}/?qa=1&lang=en`, { waitUntil: 'domcontentloaded', timeout: 60_000 });

  const wait = async (fn, what, ms = 20_000, ...a) => { await page.waitForFunction(fn, { timeout: ms, polling: 100 }, ...a).catch(() => { throw new Error(`no llega: ${what}`); }); };
  const btn = (i, ms) => page.evaluate((b, m) => __btn(b, m), i, ms ?? 0);
  const state = () => page.evaluate(() => { const s = window.__qa.state(); return { scene: s.scene, busy: s.busy, verb: s.verb, player: s.player, walk: s.walkTarget, sentence: s.sentence, hi: s.highlightedHotspots, log: s.logTotal, last: s.log.slice(-3), flags: s.flags, journal: !!s.journal?.open, choices: s.choices?.map((c) => c.text) ?? null }; });
  const steer = async (p, what) => { if (!p) throw new Error(`no encuentro ${what}`); if (!await page.evaluate((x, y) => __steer(x, y), p.x, p.y)) throw new Error(`el cursor no llega a ${what}`); };
  const clickAt = async (p, what) => { await steer(p, what); await btn(B.A); };
  const dom = (sel) => page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; }, sel);
  /** Centro en pantalla del primer texto de la escena que cumple (nombre o trozo de texto). */
  const label = (scene, q) => page.evaluate((sc, needle) => {
    const g = window.__game; const c = g.canvas.getBoundingClientRect();
    const all = []; const walk = (l) => { for (const o of l) { all.push(o); if (o.list) walk(o.list); } };
    walk(g.scene.getScene(sc).children.list);
    const flat = (t) => String(t ?? '').replace(/\s+/g, ' ');
    const o = all.find((x) => x.name === needle) ?? all.find((x) => x.visible && typeof x.text === 'string' && flat(x.text).includes(needle));
    if (!o) return null;
    const b = o.getBounds();
    return { x: c.left + (b.centerX * c.width) / g.scale.width, y: c.top + (b.centerY * c.height) / g.scale.height };
  }, scene, q);
  const hotspot = (id) => page.evaluate((h) => {
    const g = window.__game; const s = g.scene.getScene('GameScene'); const c = g.canvas.getBoundingClientRect();
    const p = s.clickablePoint(g.registry.get('sceneData').regions.hotspots.find((x) => x.id === h));
    if (!p) return null;
    const q = s.qaPoint(p.x, p.y);
    return { x: c.left + ((q.wx - s.cameras.main.scrollX) * c.width) / g.scale.width, y: c.top + (q.sy * c.height) / g.scale.height };
  }, id);
  /** B (Escape) hasta que no quede nada en marcha. */
  const settle = async (what, ms = 45_000) => {
    const end = Date.now() + ms;
    let quiet = 0;
    while (Date.now() < end) {
      const s = await state();
      if (s.scene && !s.busy.length) { if (++quiet >= 3) return s; await sleep(150); continue; }
      quiet = 0;
      if (s.busy.some((b) => ['cinematic', 'script', 'dialogue', 'text'].includes(b)) && !s.choices) await btn(B.B);
      await sleep(250);
    }
    throw new Error(`no se queda libre: ${what} (${(await state()).busy})`);
  };
  const toVerb = async (v) => { for (let i = 0; i < 10; i++) { if ((await state()).verb === v) return; await btn(B.RB); } throw new Error(`RB no llega a ${v}`); };

  await wait(() => !!window.__qa, 'la API de QA (¿compilado con VITE_STEAM_QA=1?)', 60_000);
  await wait(() => document.getElementById('studio-intro-gate') || window.__game.scene.isActive('MenuScene'), 'la portada', 60_000);
  await sleep(500);
  check(await page.evaluate(() => window.__padPolls) === 0, 'sin mando no se sondea getGamepads');
  await page.evaluate(() => { window.__padOn = true; window.dispatchEvent(new Event('gamepadconnected')); });
  await page.evaluate(() => __steer(660, 420));
  check(await page.evaluate(() => getComputedStyle(document.getElementById('gamepad-cursor')).display) === 'block', 'el cursor aparece al mover el stick');

  if (await dom('#studio-intro-gate [data-action="intro-sound"]')) await clickAt(await dom('#studio-intro-gate [data-action="intro-sound"]'), 'el botón de la intro');
  for (let i = 0; i < 40 && !await page.evaluate(() => window.__game.scene.isActive('MenuScene')); i++) { await sleep(400); await btn(B.A); }
  await wait(() => window.__game.scene.isActive('MenuScene'), 'el menú');
  await sleep(1200);
  await clickAt(await label('MenuScene', 'menu-btn-new-game'), 'New Game');
  await sleep(600);
  if (await dom('#audio-prompt-overlay button')) await clickAt(await dom('#audio-prompt-overlay button'), 'el aviso de sonido');
  await wait(() => window.__qa.state().scene === 'outside', 'la primera escena', 40_000);
  ok('portada → partida con el mando');
  const enMarcha = ['cinematic', 'script', 'dialogue', 'text'];
  await wait((m) => window.__qa.state().busy.some((b) => m.includes(b)), 'la apertura en marcha', 10_000, enMarcha);
  check((await state()).busy.some((b) => enMarcha.includes(b)), 'la apertura sigue en marcha al pulsar B');
  await btn(B.B);
  await settle('la apertura');
  ok('B salta la apertura');

  await btn(B.B); // tutorial del HUD, si ha salido
  await page.evaluate(() => { window.__pad.buttons[6] = { pressed: true, touched: true, value: 1 }; });
  await sleep(250);
  const hi = (await state()).hi.length;
  await page.evaluate(() => { window.__pad.buttons[6] = { pressed: false, touched: false, value: 0 }; });
  await sleep(250);
  check(hi > 3 && (await state()).hi.length === 0, `LT mantenido resalta ${hi} hotspots y al soltar se quitan`);

  await toVerb('LOOK');
  await btn(B.LB);
  check((await state()).verb === 'CLOSE', 'RB y LB cambian de verbo');
  await toVerb('LOOK');
  let log = (await state()).log;
  await steer(await hotspot('hs_front_door'), 'la puerta');
  await page.screenshot({ path: join(OUT, 'cursor-hotspot.png') });
  await btn(B.A);
  await wait((n) => window.__qa.state().logTotal > n, 'la respuesta de LOOK', 15_000, log);
  check(true, `verbo LOOK sobre la puerta: ${JSON.stringify((await state()).last.at(-1)).slice(0, 90)}`);
  await settle('LOOK');
  // Con TALK elegido, un clic izquierdo hablaría al felpudo; el derecho usa el verbo del propio hotspot
  await toVerb('TALK');
  await steer(await hotspot('hs_doormat'), 'el felpudo');
  await btn(B.X);
  await wait(() => window.__qa.state().walkTarget?.target === 'hs_doormat', 'la respuesta del clic derecho', 15_000);
  const verboX = (await state()).walk.verb;
  check(verboX !== 'TALK', `X = clic derecho, verbo por defecto (${verboX}) y no el elegido (TALK)`);
  await settle('clic derecho');

  // Preparación (no es el mando): la nota del PIN
  await page.evaluate(() => window.__game.registry.get('inventorySystem').addItem('code_note', 'Code Note'));
  await sleep(300);
  const top = await page.evaluate(() => innerHeight - window.__game.scene.getScene('UIScene').scummUI.getPanelHeight());
  const before = await page.evaluate(() => __cur());
  await btn(B.Y);
  check((await page.evaluate(() => __cur())).y >= top, 'Y lleva el cursor al inventario');
  await toVerb('USE');
  await btn(B.A);
  await sleep(200);
  check((await state()).sentence?.item === 'code_note', 'A elige el objeto del inventario');
  await page.screenshot({ path: join(OUT, 'inventario.png') });
  await btn(B.Y);
  const after = await page.evaluate(() => __cur());
  check(Math.hypot(after.x - before.x, after.y - before.y) < 3, 'Y otra vez vuelve a la escena');
  await btn(B.B);
  await sleep(200);
  check(!(await state()).sentence?.item, 'B suelta el objeto');

  await btn(B.START);
  await wait(() => !!document.querySelector('#save-load-overlay [data-action="close"]'), 'el panel de Start', 5000);
  await page.screenshot({ path: join(OUT, 'ajustes.png') });
  await btn(B.B);
  check(!await dom('#save-load-overlay'), 'Start abre guardar/ajustes y B lo cierra');
  await btn(B.START);
  await wait(() => !!document.querySelector('#save-load-overlay [data-action="close"]'), 'el panel de Start otra vez', 5000);
  await btn(B.START);
  check(!await dom('#save-load-overlay'), 'Start también lo cierra');

  const openSound = async () => {
    await clickAt(await page.evaluate(() => { const b = window.__game.scene.getScene('UIScene').audioButton.iconBounds(); return b && { x: b.x + b.w / 2, y: b.y + b.h / 2 }; }), 'el botón de sonido');
    await wait(() => !!document.querySelector('#audio-panel input[type=range]'), 'el panel de sonido', 5000);
  };
  await openSound();
  const s0 = await page.evaluate(() => { const i = document.querySelector('#audio-panel input[type=range]'); const r = i.getBoundingClientRect(); return { v: i.value, x: r.x + r.width * 0.3, y: r.y + r.height / 2 }; });
  await clickAt(s0, 'el deslizador');
  const v1 = await page.evaluate(() => Number(document.querySelector('#audio-panel input[type=range]').value));
  check(v1 >= 25 && v1 <= 35, `el deslizador de sonido se mueve con A (${s0.v} → ${v1})`);
  await btn(B.B);
  check(!await dom('#audio-panel'), 'B cierra el panel de sonido');

  // Cerrarlo pulsando fuera, sobre el suelo: esa pulsación no llega al juego; la siguiente, ya sin panel, sí
  await settle('antes del clic fuera');
  await btn(B.B); // sin verbo: un clic en el suelo anda
  await openSound();
  const from = (await state()).player;
  const floor = await page.evaluate((p) => {
    const g = window.__game; const s = g.scene.getScene('GameScene'); const c = g.canvas.getBoundingClientRect();
    const q = s.qaPoint(p.x > 50 ? p.x - 25 : p.x + 25, p.y);
    return { x: c.left + ((q.wx - s.cameras.main.scrollX) * c.width) / g.scale.width, y: c.top + (q.sy * c.height) / g.scale.height };
  }, from);
  const moved = async () => { const p = (await state()).player; return Math.hypot(p.x - from.x, p.y - from.y); };
  await clickAt(floor, 'el suelo, fuera del panel');
  await sleep(1200);
  check(!await dom('#audio-panel') && await moved() < 0.5, 'A fuera del panel de sonido lo cierra y el personaje no se mueve');
  await btn(B.A);
  await sleep(1200);
  check(await moved() > 2, 'sin panel, A en el mismo punto sí lo lleva allí (Phaser recibe el clic)');
  await settle('el paseo');

  await btn(B.VIEW);
  await sleep(500);
  check((await state()).journal, 'View abre el diario');
  await btn(B.B);
  await sleep(500);
  check(!(await state()).journal, 'B lo cierra');

  await toVerb('TALK');
  await clickAt(await hotspot('hs_keypad'), 'el teclado de DOORIS');
  const end = Date.now() + 40_000;
  let elegida = false;
  while (Date.now() < end && !(await state()).flags.dooris_pin_ok) {
    const s = await state();
    if (s.choices?.length) {
      const pin = s.choices.find((c) => /PIN on the note/.test(c));
      if (!pin) throw new Error(`DOORIS no ofrece el PIN: ${s.choices.join(' | ')}`);
      if (!elegida) await page.screenshot({ path: join(OUT, 'dooris-pin.png') });
      await clickAt(await label('UIScene', pin.replace(/\s+/g, ' ').slice(0, 14)), 'la opción del PIN');
      elegida = true;
    } else if (s.busy.some((b) => ['dialogue', 'text', 'script'].includes(b))) await btn(B.B);
    await sleep(300);
  }
  check(elegida && (await state()).flags.dooris_pin_ok, 'PIN de DOORIS dado eligiendo la opción con el cursor (sin teclado)');

  // Stick derecho: los paneles del juego caben a 1280x800, así que se prueba con una caja con scroll puesta aquí
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'e2e-scroll'; d.style.cssText = 'position:fixed;inset:0;z-index:99999;overflow-y:auto'; d.innerHTML = '<div style="height:4000px"></div>'; document.body.append(d); });
  await page.evaluate(async () => { window.__pad.axes[3] = 1; await new Promise((r) => setTimeout(r, 300)); window.__pad.axes[3] = 0; });
  check(await page.evaluate(() => { const d = document.getElementById('e2e-scroll'); const y = d.scrollTop; d.remove(); return y; }) > 20, 'el stick derecho hace scroll');

  await page.mouse.move(300, 300);
  await page.mouse.move(340, 320);
  check(await page.evaluate(() => getComputedStyle(document.getElementById('gamepad-cursor')).display) === 'none', 'el ratón de verdad oculta el cursor del mando');
} catch (e) {
  rc = 1;
  console.log(`FALLO ${((Date.now() - t0) / 1000).toFixed(1)}s ${e.message.split('\n')[0]}`);
  await page?.screenshot({ path: join(OUT, 'fallo.png') }).catch(() => {});
} finally {
  await browser.close();
  srv.close();
}
console.log(`gamepad-e2e: ${rc ? 'FALLO' : 'todo bien'} en ${((Date.now() - t0) / 1000).toFixed(0)} s, capturas en ${OUT}`);
process.exit(rc);
