// F12.6b (plan FUNTICO_ADVENTURE): e2e de las salas en modo simulado (`?mock=1&rooms=1&mockUser=a|b`), contra dist-funtico/.
//  (a) Apagadas (sin `rooms=1`): el lobby no tiene entrada a las salas.
//  (b) El jugador a (en) entra en CONTENDER: cancelar en la confirmación no cobra; si el precio cambia se enseña el nuevo
//      y se vuelve a pedir confirmación; recarga con la plaza pagada y sin jugar, y a mitad de carrera: misma plaza,
//      misma carrera y un solo cobro. Al acabar, tabla y «esperando a los demás».
//  (c) El jugador b (ja), con el mismo almacén, entra en la misma sala: mismos objetivos en el mismo orden, y la tabla
//      lleva a los dos. Con cinco jugadas, resultado final.
//  (d) Errores (llena, sin saldo, Funtico caído, resultado sin entregar): texto claro y salida al lobby.
//  (f) Entrega con 429 o sin red, salir y volver: se entrega la misma partida. Entrada cobrada sin respuesta en una sala que
//      ya no se lista: se puede comprobar (solo comprueba) y luego se juega. Toques guardados ilegibles: aviso y dos botones.
//  (e) Ningún botón ni texto fuera de la pantalla, ni botón < 44 px, en 390x844, 844x390, 568x320 y 1280x720 en en/es/ja,
//      en cada pantalla y tras girar en caliente. Capturas en SHOTS.
// Uso: npm run build:funtico && npm run test:funtico:rooms-e2e   (o BASE_URL=http://…)
import http from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { IGNORE, FUNTICO_HOST } from './lib/campaign-route.mjs';

const ROOT = path.resolve('dist-funtico');
const SHOTS = process.env.SHOTS || '';
if (SHOTS) await mkdir(SHOTS, { recursive: true });
const CONTENDER = '00000000-0000-4000-8000-0000000000a0';
let passed = 0;
const failures = [];
const check = (cond, m) => { if (cond) { passed++; console.log(`  ok   ${m}`); } else { failures.push(m); console.log(`  FAIL ${m}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.txt': 'text/plain', '.svg': 'image/svg+xml' };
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

const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-3d-apis', '--disable-webgl', '--autoplay-policy=no-user-gesture-required'] });
// isMobile fijo: si cambia entre tamaños, puppeteer recarga la página y el «giro en caliente» acaba midiendo el lobby
const vp = (s) => { const [width, height] = s.split('x').map(Number); return { width, height, deviceScaleFactor: 1, isMobile: true, hasTouch: true }; };

async function open(ctx, { user = 'a', lang = 'en', size = '390x844', rooms = true, wait = 'menu' } = {}) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(false, `pageerror: ${e.message}`));
  page.__jaFont = 0;
  page.on('request', (r) => { if (/DotGothic16/.test(r.url())) page.__jaFont++; });
  page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((r) => r.test(m.text()))) check(false, `consola: ${m.text()}`); });
  page.on('request', (r) => { if (FUNTICO_HOST.test(r.url())) check(false, `petición a Funtico: ${r.url()}`); });
  await page.setViewport(vp(size));
  await page.goto(`${BASE}/?mock=1&howto=0&lang=${lang}&mockUser=${user}${rooms ? '&rooms=1' : ''}`, { waitUntil: 'load' });
  await waitFor(page, wait);
  return page;
}
const WAITS = {
  menu: () => !!window.__funtico?.menu?.uiBounds().some((b) => b.id === 'bar-user'),
  entry: () => !!window.__funtico?.menu?.rooms(),
  list: () => window.__funtico?.screen?.name === 'rooms' && window.__funtico.screen.loaded(),
  confirm: () => window.__funtico?.screen?.phase?.() === 'confirm',
  seat: () => window.__funtico?.screen?.phase?.() === 'seat',
  error: () => window.__funtico?.screen?.phase?.() === 'error',
  result: () => window.__funtico?.screen?.phase?.() === 'result',
  race: () => !!window.__funtico?.triage?.state()?.ready,
};
const waitFor = (page, k) => page.waitForFunction(WAITS[k], { timeout: 60000, polling: 100 }).catch(() => { throw new Error(`no llega «${k}» (${page.url()})`); });
const bounds = (page) => page.evaluate(() => (window.__funtico.screen ?? window.__funtico.menu).uiBounds());
async function tap(page, id) {
  await sleep(id === 'room-main' ? 500 : 120); // recién pintada la confirmación, PAGAR no atiende (400 ms)
  const b = (await bounds(page)).find((x) => x.id === id);
  if (!b) throw new Error(`no está el botón ${id}`);
  await page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2);
}
const scr = (page, m) => page.evaluate((k) => window.__funtico.screen[k](), m);
/** Del lobby a la lista: tercera tarjeta y PLAY. */
async function openRooms(page) {
  await page.evaluate(() => window.__funtico.menu.select(2));
  await sleep(300);
  check(await page.evaluate(() => window.__funtico.menu.selected() === 'rooms'), 'la tercera tarjeta es ROOMS');
  await tap(page, 'play');
}
/** Apunta cada llamada a joinRoom (lo único que cobra). */
const spy = (page) => page.evaluate(() => {
  const b = window.__funtico.game.registry.get('funtico.bridge');
  window.__joins = [];
  const real = b.joinRoom;
  b.joinRoom = (id, c) => { window.__joins.push(c); return real(id, c); };
});
const joins = (page) => page.evaluate(() => window.__joins);
const patch = (page, method, result) => page.evaluate((m, r) => {
  const b = window.__funtico.game.registry.get('funtico.bridge');
  window.__real ??= {};
  window.__real[m] ??= b[m];
  b[m] = r === null ? window.__real[m] : async () => r;
}, method, result);
const targets = (page) => page.evaluate(() => window.__funtico.triage.run.stations.map((s) => [s.kind, s.scene, s.bounds ?? null, s.correct ?? null]));

async function station(page) {
  const i = await page.evaluate(() => {
    const t = window.__funtico.triage; const s = t.state(); const st = t.run.stations[s.index];
    if (st.kind === 'relapse') t.pickOption(st.correct); else t.tapWorld(st.bounds.x + st.bounds.w / 2, st.bounds.y + st.bounds.h / 2);
    return s.index;
  });
  await page.waitForFunction((n) => { const x = window.__funtico?.triage?.state(); return !x || x.finished || (x.index > n && x.ready); }, { timeout: 8000, polling: 50 }, i);
}
async function finishRace(page) {
  for (let g = 0; g < 40; g++) {
    if (await page.evaluate(() => !window.__funtico.triage || window.__funtico.triage.state().finished)) break;
    await sleep(500);
    await station(page).catch(() => undefined);
  }
}

/** Botones ≥ 44 px, botones y textos dentro de la pantalla, sin pisarse, y cada texto dentro de su botón. */
async function fits(page, tag) {
  await sleep(150);
  const r = await page.evaluate(() => {
    const list = (window.__funtico.screen ?? window.__funtico.menu).uiBounds();
    const labels = [];
    for (const s of window.__funtico.game.scene.getScenes(true)) {
      for (const o of s.children.list) if (o.type === 'Text' && o.visible && String(o.text).trim()) { const b = o.getBounds(); labels.push({ text: o.text, x: b.x, y: b.y, w: b.width, h: b.height }); }
    }
    const under = !!window.__funtico.screen && !!window.__funtico.menu?.scene?.sys.isActive();
    return { list, labels, under, alert: window.__funtico.screen?.alert?.(), w: innerWidth, h: innerHeight };
  });
  const bad = r.under ? ['el lobby sigue vivo debajo de la pantalla'] : [];
  const out = (b) => b.x < -1 || b.y < -1 || b.x + b.w > r.w + 1 || b.y + b.h > r.h + 1;
  for (const b of r.list) if (out(b) && !b.id.startsWith('card-')) bad.push(`«${b.id}» fuera`);
  for (const b of r.labels) if (out(b) && b.y > 120 && !r.list.some((x) => x.id.startsWith('card-'))) bad.push(`texto «${b.text.slice(0, 20)}» fuera`);
  const btn = r.list.filter((b) => b.kind === 'button' && !b.id.startsWith('card-'));
  for (const b of btn) {
    if (b.w < 44 || b.h < 44) bad.push(`«${b.id}» ${Math.round(b.w)}x${Math.round(b.h)}`);
    const l = b.text && r.labels.find((x) => x.text === b.text && x.x + x.w / 2 > b.x && x.x + x.w / 2 < b.x + b.w && x.y + x.h / 2 > b.y && x.y + x.h / 2 < b.y + b.h);
    if (b.text && (!l || l.w > b.w || l.h > b.h)) bad.push(`el texto de «${b.id}» no cabe en su botón`);
  }
  // tarjetas del lobby: título y subtítulo dentro de la suya y sin pisarse
  for (const s of r.list.filter((b) => /^card-.+-sub$/.test(b.id))) {
    const id = s.id.slice(0, -4);
    const [card, title] = [r.list.find((b) => b.id === id), r.list.find((b) => b.id === `${id}-title`)];
    for (const b of [title, s]) if (!card || !b || b.x < card.x || b.y < card.y || b.x + b.w > card.x + card.w || b.y + b.h > card.y + card.h) bad.push(`«${b?.id ?? id}» fuera de su tarjeta`);
    if (title && title.y + title.h > s.y && s.y + s.h > title.y) bad.push(`«${title.id}» pisa «${s.id}»`);
  }
  if (tag.endsWith('lobby-salas') && !r.list.some((b) => b.id === 'card-rooms-sub')) bad.push('la tarjeta de salas no enseña su subtítulo');
  const solid = r.list.filter((b) => b.kind !== 'area');
  for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
    const [p, q] = [solid[i], solid[j]];
    if (p.id.startsWith('card-') || q.id.startsWith('card-')) continue;
    if (Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) > 2 && Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y) > 2) bad.push(`«${p.id}» pisa «${q.id}»`);
  }
  // el aviso de la entrada reservada es el texto más largo de la confirmación: tampoco puede pisar textos ni botones
  if (tag.endsWith('entrada-reservada')) {
    const hit = (p, q) => Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) > 2 && Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y) > 2;
    const alert = r.labels.find((x) => x.text === r.alert);
    if (!alert || out(alert)) bad.push('el aviso no se ve entero');
    else {
      for (const b of r.labels) if (b !== alert && hit(alert, b)) bad.push(`el aviso pisa el texto «${b.text.slice(0, 20)}»`);
      for (const b of btn) if (hit(alert, b)) bad.push(`el aviso pisa «${b.id}»`);
    }
  }
  check(!bad.length, `${tag}: todo dentro y sin pisarse${bad.length ? ` → ${bad.slice(0, 5).join(' · ')}` : ` (${btn.length} botones)`}`);
}
const SHOT_OF = { en: '390x844', es: '844x390', ja: '844x390' };
// SIZES=568x320,844x390 acota la maquetación mientras se itera; sin ella, los cuatro
const SIZES = process.env.SIZES?.split(',') ?? ['390x844', '844x390', '568x320', '1280x720'];
/** La pantalla actual en los cuatro tamaños (giro en caliente: no se recarga) y su captura. */
async function sizes(page, lang, name, back = '390x844') {
  await page.evaluate(() => { window.__sinRecarga = true; });
  for (const s of SIZES) {
    await page.setViewport(vp(s));
    await page.waitForFunction((w) => window.__funtico.game.scale.width === w, { timeout: 5000 }, vp(s).width);
    await fits(page, `[${lang} ${s}] ${name}`);
    if (SHOTS && [SHOT_OF[lang], '568x320', '844x390'].includes(s)) await page.screenshot({ path: path.join(SHOTS, `${name}-${s}-${lang}.png`) });
  }
  await page.setViewport(vp(back));
  await page.waitForFunction((w) => window.__funtico.game.scale.width === w, { timeout: 5000 }, vp(back).width);
  await sleep(200);
  check(await page.evaluate(() => window.__sinRecarga === true), `[${lang}] ${name}: los cuatro tamaños sin recargar la página`);
}

async function main() {
  console.log('(a) salas apagadas');
  let ctx = await browser.createBrowserContext();
  let page = await open(ctx, { rooms: false });
  await sleep(500);
  check(!(await page.evaluate(() => window.__funtico.menu.rooms())) && !(await bounds(page)).some((b) => b.id === 'rooms' || b.id === 'card-rooms'), 'apagadas: el lobby no tiene entrada a ROOMS');
  await page.close();

  console.log('(b) jugador a, en inglés');
  page = await open(ctx, { wait: 'entry' });
  await spy(page);
  await openRooms(page);
  await waitFor(page, 'list');
  const list = await scr(page, 'rooms');
  check(list.length === 4 && list.every((r) => r.action === 'join'), `lista: ${list.length} salas, todas para entrar`);
  const real = await page.evaluate(() => window.__funtico.game.registry.get('funtico.bridge').listRooms());
  const texts = (await bounds(page)).map((b) => b.text).filter(Boolean).join('|').replace(/\u00a0/g, ' ');
  check(real.value.every((r) => (r.isFree ? texts.includes('JOIN · FREE') && texts.includes('NO POT') : texts.includes(`JOIN · ${r.entryFee}`) && texts.includes(`POT ${r.prizePool} TICO`) && texts.includes(`#1:${r.prizes[0].amount} `))), 'lista: precio en el botón, bote y reparto son los del puente');
  check(list[0].tier === 3 && !texts.includes('SEATS'), 'lista: la gratis primero y sin «5 SEATS» por fila');
  await tap(page, 'rooms-how');
  const how = await scr(page, 'how');
  check(how.includes('ONE ATTEMPT') && how.includes('TOP 3 GET PAID') && how.includes('PLAYER 5') && how.includes('CONFIRM'), 'cómo funcionan las salas: un intento, cierre al 5.º, cobran 3 y confirmación');
  await tap(page, 'rooms-how-back');
  await tap(page, 'room-0-join');
  await waitFor(page, 'confirm');
  const conf = await bounds(page);
  check(conf.find((b) => b.id === 'room-main').text.replace(/\s+/g, ' ') === 'PAY 250 TICO AND PLAY' && (await scr(page, 'note')).includes('ONLY ONE ATTEMPT'), 'confirmación: precio exacto y un solo intento');
  const split = (await scr(page, 'split')).map((c) => c.replace('\n', ' '));
  check(JSON.stringify(split) === JSON.stringify(['#1 500', '#2 300', '#3 200', '#4 —', '#5 —']) && (await scr(page, 'fee')).includes('COMMISSION'), `confirmación: reparto 1.º–5.º y comisión → ${split.join(' | ')}`);
  await tap(page, 'room-exit');
  await waitFor(page, 'list');
  const after = await scr(page, 'rooms');
  check((await joins(page)).length === 0 && after.every((r) => r.action === 'join'), 'cancelar no cobra ni coge plaza');

  // El precio cambia entre la lista y el cobro: la lista decía 200 y el servidor cobra 250
  await patch(page, 'listRooms', { ok: true, value: real.value.map((r) => (r.id === CONTENDER ? { ...r, entryFee: 200 } : r)) });
  await tap(page, 'room-0-join');
  await waitFor(page, 'confirm');
  await patch(page, 'listRooms', null);
  await tap(page, 'room-main');
  await page.waitForFunction(() => window.__funtico.screen.phase() === 'confirm' && window.__funtico.screen.alert(), { timeout: 10000 });
  const again = (await bounds(page)).find((b) => b.id === 'room-main').text;
  const st0 = await page.evaluate((id) => window.__funtico.game.registry.get('funtico.bridge').getRoomState(id), CONTENDER);
  check(/250/.test(again) && !st0.value.joined, `precio cambiado: enseña el nuevo («${again.replace(/\s+/g, ' ')}») y no ha cobrado`);

  // Entra, pero el arranque falla: plaza pagada sin jugar; se recarga
  await patch(page, 'startRoom', { ok: false, error: { code: 'network', message: 'down' } });
  await tap(page, 'room-main');
  await waitFor(page, 'error');
  const j1 = await joins(page);
  check(j1.length === 2 && j1[1].entryFee === 250 && j1[1].confirmed === true, 'segunda confirmación: se cobra lo que se enseñó (250)');
  const sess = (await page.evaluate((id) => window.__funtico.game.registry.get('funtico.bridge').getRoomState(id), CONTENDER)).value.sessionId;
  await page.reload({ waitUntil: 'load' });
  await waitFor(page, 'seat');
  await spy(page);
  check((await scr(page, 'note')).includes('NOT PAY AGAIN'), 'recarga tras entrar: abre la sala y dice que la plaza está guardada');
  await tap(page, 'room-main');
  await waitFor(page, 'race');
  check((await joins(page)).length === 0, 'jugar con la plaza guardada no vuelve a cobrar');

  // A mitad de carrera
  const tA = await targets(page);
  for (let k = 0; k < 3; k++) { await sleep(600); await station(page); }
  await sleep(300);
  const mid = () => page.evaluate(() => { const x = window.__funtico.triage; const s = x.state(); return { seed: x.run.seed, taps: x.taps, index: s.index, score: s.score, ms: s.elapsedMs }; });
  const m1 = await mid();
  await page.reload({ waitUntil: 'load' });
  await waitFor(page, 'race');
  await spy(page);
  const m2 = await mid();
  check(m1.seed === m2.seed && m1.index === 3 && m2.index === 3 && JSON.stringify(m1.taps) === JSON.stringify(m2.taps) && m2.score === m1.score && m2.ms >= m1.ms, `recarga a mitad: misma carrera, estación ${m2.index}, ${m2.taps.length} toques y el reloj sigue (${m1.ms} → ${m2.ms} ms)`);
  // Sin la sesión guardada (como si Funtico no la hubiera conservado): el mismo intento, sin reloj nuevo ni otro cobro
  await page.evaluate(() => Object.keys(localStorage).filter((k) => /session/i.test(k)).forEach((k) => localStorage.removeItem(k)));
  await page.reload({ waitUntil: 'load' });
  await waitFor(page, 'seat');
  await spy(page);
  check((await scr(page, 'note')).includes('CLOCK HAS NOT STOPPED'), 'recarga sin sesión guardada: avisa de que el intento sigue en marcha');
  await tap(page, 'room-main');
  await waitFor(page, 'race');
  const m3 = await mid();
  check(m3.seed === m1.seed && m3.ms >= m2.ms, `sin sesión guardada: misma semilla y el reloj no se reinicia (${m2.ms} → ${m3.ms} ms)`);
  await finishRace(page);
  await waitFor(page, 'result');
  const sA = await page.evaluate((id) => window.__funtico.game.registry.get('funtico.bridge').getRoomState(id), CONTENDER);
  check((await joins(page)).length === 0 && sA.value.sessionId === sess && sA.value.submitted, 'un solo cobro en todo el recorrido: misma sesión de sala, entregada');
  const tabA = await scr(page, 'table');
  check(tabA.length === 1 && tabA[0].me && tabA[0].score === (await scr(page, 'score')) && /WAITING FOR THE OTHERS: 1 OF 5/.test(await scr(page, 'note')), `resultado de a: ${JSON.stringify(tabA)} y esperando a los demás`);
  check((await scr(page, 'prizes'))[0] === '500\u00a0TICO' && (await scr(page, 'info')).includes('ENTRY 250'), 'resultado: premio en la fila y entrada pagada');
  await page.reload({ waitUntil: 'load' });
  await waitFor(page, 'entry');
  await sleep(400);
  check(await page.evaluate(() => !!window.__funtico.menu && !window.__funtico.triage), 'recargar con todo entregado: lobby, sin repetir la partida');
  await openRooms(page);
  await waitFor(page, 'list');
  check((await scr(page, 'rooms')).find((r) => r.id === CONTENDER).action === 'view', 'la sala jugada queda en la lista para ver la tabla');
  await page.close();

  console.log('(c) jugador b, en japonés, misma sala');
  page = await open(ctx, { user: 'b', lang: 'ja', size: '844x390', wait: 'entry' });
  await openRooms(page);
  await waitFor(page, 'list');
  await tap(page, 'room-0-join');
  await waitFor(page, 'confirm');
  await tap(page, 'room-main');
  await waitFor(page, 'race');
  const tB = await targets(page);
  check(tB.length > 0 && JSON.stringify(tA) === JSON.stringify(tB), `mismos ${tB.length} objetivos en el mismo orden para a y b`);
  await finishRace(page);
  await waitFor(page, 'result');
  const tabB = await scr(page, 'table');
  check(tabB.length === 2 && tabB.filter((r) => r.me).length === 1 && ['Room Pilot A', 'Room Pilot B'].every((n) => tabB.some((r) => r.name === n)), `tabla con los dos: ${tabB.map((r) => `${r.place} ${r.name} ${r.score}`).join(' · ')}`);
  await page.close();

  console.log('(f) entrega y entrada dudosas (en japonés, el texto que menos cabe)');
  const no = (error) => ({ ok: false, error });
  const c3 = await browser.createBrowserContext();
  page = await open(c3, { lang: 'ja', wait: 'entry' });
  const jaT = JSON.parse(await readFile('src/funtico/i18n/locales/ja.json', 'utf8'));
  const mainText = async () => (await bounds(page)).find((b) => b.id === 'room-main')?.text;
  await openRooms(page);
  await waitFor(page, 'list');
  await tap(page, 'room-0-join');
  await waitFor(page, 'confirm');
  await tap(page, 'room-main');
  await waitFor(page, 'race');
  await patch(page, 'submitRoom', no({ code: 'rejected', message: 'room 429', status: 429 }));
  await finishRace(page);
  await waitFor(page, 'error');
  const played = await scr(page, 'score');
  check(played > 0 && (await mainText()) === jaT['rooms.retry'], `429 al entregar: la partida (${played}) sigue y se puede reintentar`);
  await patch(page, 'submitRoom', no({ code: 'network', message: 'down' }));
  await tap(page, 'room-main');
  await page.waitForFunction(() => window.__funtico.screen.phase() === 'error' && window.__funtico.screen.error()?.code === 'network', { timeout: 10000 });
  await tap(page, 'room-exit');
  await waitFor(page, 'entry');
  await patch(page, 'submitRoom', null);
  await openRooms(page);
  await waitFor(page, 'list');
  await tap(page, 'room-0-resume');
  await waitFor(page, 'result');
  check((await scr(page, 'score')) === played && (await scr(page, 'table'))[0]?.score === played, `sin entregar → menú → volver a la sala: se entrega la misma partida (${await scr(page, 'score')})`);
  // Cobrada, sin respuesta, y la sala deja de listarse
  await tap(page, 'room-main');
  await waitFor(page, 'list');
  await tap(page, 'room-1-join');
  await waitFor(page, 'confirm');
  await page.evaluate(() => {
    const b = window.__funtico.game.registry.get('funtico.bridge');
    const real = b.joinRoom;
    b.joinRoom = async (id, c) => { await real(id, c); b.joinRoom = real; return { ok: false, error: { code: 'network', message: 'lost', status: 504 } }; };
  });
  await tap(page, 'room-main');
  await waitFor(page, 'error');
  await patch(page, 'listRooms', { ok: true, value: [] });
  await patch(page, 'getRoomState', { ok: true, value: { joined: false } });
  await tap(page, 'room-exit');
  await waitFor(page, 'entry');
  await openRooms(page);
  await waitFor(page, 'list');
  check((await scr(page, 'rooms')).some((r) => r.tier === 1 && r.action === 'check'), 'entrada sin confirmar en una sala que ya no se lista: la fila sigue');
  await tap(page, 'room-1-check');
  await waitFor(page, 'seat');
  check((await mainText()) === jaT['rooms.checkEntry'], 'la sala ofrece comprobar la entrada');
  await sizes(page, 'ja', 'comprobar-entrada');
  await patch(page, 'getRoomState', null);
  await tap(page, 'room-main');
  await page.waitForFunction((s) => window.__funtico.screen?.phase?.() === 'seat' && window.__funtico.screen.uiBounds().find((b) => b.id === 'room-main')?.text === s, { timeout: 10000 }, jaT['rooms.play']);
  check((await scr(page, 'note')) === jaT['rooms.seat'], 'comprobar la entrada solo comprueba: dice que la plaza está pagada');
  await tap(page, 'room-main');
  await waitFor(page, 'race');
  check(true, 'la plaza recuperada se juega');
  await c3.close();

  console.log('(d) y (e) pantallas y errores en los tres idiomas y cuatro tamaños');
  for (const lang of ['en', 'es', 'ja']) {
    const c2 = await browser.createBrowserContext();
    page = await open(c2, { lang, wait: 'entry' });
    await sizes(page, lang, 'lobby');
    await page.evaluate(() => window.__funtico.menu.select(2));
    await sleep(300);
    await sizes(page, lang, 'lobby-salas');
    await openRooms(page);
    await waitFor(page, 'list');
    await sizes(page, lang, 'lista');
    await tap(page, 'rooms-how');
    await sizes(page, lang, 'como-funcionan');
    await tap(page, 'rooms-how-back');
    await tap(page, 'room-0-join');
    await waitFor(page, 'confirm');
    await sizes(page, lang, 'confirmacion');
    const J = JSON.parse(await readFile(`src/funtico/i18n/locales/${lang}.json`, 'utf8'));
    await tap(page, 'room-exit');
    await waitFor(page, 'list');
    await patch(page, 'canAffordRoom', { ok: true, value: false });
    await tap(page, 'room-0-join');
    await page.waitForFunction(() => window.__funtico.screen?.phase?.() === 'confirm' && window.__funtico.screen.alert(), { timeout: 10000 });
    check((await scr(page, 'alert')) === J['rooms.lowBalance'], `[${lang}] sin saldo: se avisa antes de pagar`);
    await sizes(page, lang, 'sin-saldo');
    await patch(page, 'canAffordRoom', null);
    // Comprobar una entrada que no se cobró: confirmación normal. Precio cambiado: el caso con más texto
    await patch(page, 'joinRoom', no({ code: 'rejected', message: 'fee', status: 409, serverCode: 'fee_changed' }));
    await tap(page, 'room-main');
    await page.waitForFunction(() => window.__funtico.screen.phase() === 'confirm' && window.__funtico.screen.alert(), { timeout: 10000 });
    check((await scr(page, 'alert')) === J['rooms.notCharged'], `[${lang}] sin cobrar y con el mismo precio: lo dice`);
    await sizes(page, lang, 'sin-pagar');
    await page.evaluate((id) => {
      const b = window.__funtico.game.registry.get('funtico.bridge');
      const real = b.listRooms;
      b.listRooms = async () => { b.listRooms = real; const r = await real(); return { ok: true, value: r.value.map((x) => (x.id === id ? { ...x, entryFee: 300 } : x)) }; };
    }, CONTENDER);
    await tap(page, 'room-main');
    await page.waitForFunction(() => /300/.test(window.__funtico.screen.note()), { timeout: 10000 });
    check((await scr(page, 'alert')).includes('250'), `[${lang}] precio cambiado: dice el de antes`);
    await page.waitForFunction(() => window.__funtico.screen.phase() === 'confirm' && window.__funtico.screen.alert(), { timeout: 10000 });
    await sizes(page, lang, 'precio-cambiado');
    // Entrada anterior sin aclarar: se sigue con su precio y el aviso lleva los dos (importes largos)
    const listed = await page.evaluate(() => window.__funtico.game.registry.get('funtico.bridge').listRooms());
    await patch(page, 'listRooms', { ok: true, value: listed.value.map((r) => (r.id === CONTENDER ? { ...r, entryFee: 1000 } : r)) });
    await patch(page, 'getRoomState', { ok: true, value: { joined: false, reserved: { entryFee: 1500, currency: listed.value.find((r) => r.id === CONTENDER).currency } } });
    await tap(page, 'room-main');
    await page.waitForFunction(() => window.__funtico.screen.phase() === 'confirm' && /1\D?500/.test(window.__funtico.screen.note()), { timeout: 10000 });
    await patch(page, 'listRooms', null);
    await patch(page, 'getRoomState', null);
    const held = await scr(page, 'alert');
    check(/1\D?000/.test(held) && /1\D?500/.test(held), `[${lang}] entrada reservada: el aviso lleva el precio de ahora y el que se cobra → ${JSON.stringify(held)}`);
    check((await bounds(page)).find((b) => b.id === 'room-alt')?.text === J['rooms.release'], `[${lang}] entrada reservada: se puede renunciar`);
    await sizes(page, lang, 'entrada-reservada');
    // F12.6b9: lo mismo con la espera del servidor en marcha (el aviso más largo), y sin reserva que seguir. La cuenta baja sola
    const currency = listed.value.find((r) => r.id === CONTENDER).currency;
    for (const [name, fee, reserved] of [['espera-entrada-reservada', 1000, { entryFee: 1500, currency }], ['espera-sin-entrada-reservada', 1000, null]]) {
      await patch(page, 'listRooms', { ok: true, value: listed.value.map((r) => (r.id === CONTENDER ? { ...r, entryFee: fee } : r)) });
      await patch(page, 'getRoomState', { ok: true, value: { joined: false, reserved, doubt: { entryFee: 1500, currency }, waitMs: 110000 } });
      await tap(page, 'room-main');
      await page.waitForFunction(() => window.__funtico.screen.phase() === 'confirm' && /1:[0-5]\d/.test(window.__funtico.screen.alert()), { timeout: 10000 });
      await patch(page, 'listRooms', null);
      await patch(page, 'getRoomState', null);
      const first = await scr(page, 'alert');
      check(/1\D?500/.test(first) && /1\D?000/.test(first) === !!reserved, `[${lang}] ${name}: el aviso lleva la espera y ${reserved ? 'los dos precios' : 'el precio de antes'} → ${JSON.stringify(first)}`);
      check((await bounds(page)).find((b) => b.id === 'room-alt')?.text === J['rooms.release'], `[${lang}] ${name}: se puede renunciar`);
      await sizes(page, lang, name);
      const fell = await page.waitForFunction((f) => window.__funtico.screen.alert() !== f, { timeout: 5000 }, first).then(() => true, () => false);
      check(fell, `[${lang}] ${name}: la cuenta atrás baja`);
    }
    // La misma entrada y la sala pasa a gratis: con ella no se entra; comprobar o renunciar, que vuelve a la lista
    await patch(page, 'listRooms', { ok: true, value: listed.value.map((r) => (r.id === CONTENDER ? { ...r, entryFee: 0, currency: 0, isFree: true, prizePool: 0, prizes: [] } : r)) });
    await patch(page, 'getRoomState', { ok: true, value: { joined: false, reserved: { entryFee: 1500, currency: listed.value.find((r) => r.id === CONTENDER).currency }, waitMs: 110000 } });
    await tap(page, 'room-main');
    await waitFor(page, 'error');
    await patch(page, 'listRooms', null);
    await patch(page, 'getRoomState', null);
    check(/1\D?500/.test(await scr(page, 'info')) && (await mainText()) === J['rooms.checkEntry'], `[${lang}] reserva y sala gratis: pantalla con salida, sin pagar`);
    await sizes(page, lang, 'reserva-sin-salida');
    await tap(page, 'room-alt');
    await waitFor(page, 'list');
    await tap(page, 'room-0-join');
    await waitFor(page, 'confirm');
    for (const [name, error, key] of [
      ['error-llena', { code: 'rejected', message: 'Rooms/join-room 409', status: 409, serverCode: 'room_full' }, 'rooms.err.full'],
      ['error-saldo', { code: 'rejected', message: 'Rooms/join-room 400', status: 400, serverCode: 'insufficient_balance' }, 'rooms.err.balance'],
      ['error-caido', { code: 'network', message: 'Rooms/join-room 502', status: 502, serverCode: 'funtico_unavailable' }, 'rooms.err.joinDown'],
      ['error-sin-intentos', { code: 'rejected', message: 'Rooms/join-room 409', status: 409, serverCode: 'room_entry_used' }, 'rooms.err.used'],
    ]) {
      const unsure = error.code === 'network' || error.serverCode === 'room_entry_used';
      await patch(page, 'joinRoom', no(error));
      await tap(page, 'room-main');
      await waitFor(page, 'error');
      check((await scr(page, 'info')) === J[key], `[${lang}] ${name}: ${JSON.stringify(J[key].slice(0, 40))}`);
      await sizes(page, lang, name);
      await tap(page, 'room-exit');
      await waitFor(page, 'entry');
      // sin respuesta clara queda pendiente: la confirmación avisa de que no se paga dos veces
      await openRooms(page);
      await waitFor(page, 'list');
      await tap(page, 'room-0-join');
      await waitFor(page, 'confirm');
      check((await scr(page, 'alert')) === (unsure ? J['rooms.unsure'] : ''), `[${lang}] ${name}: sale al lobby y al volver ${unsure ? 'avisa de la entrada sin confirmar' : 'no hay aviso'}`);
    }
    await patch(page, 'joinRoom', null);
    await patch(page, 'startRoom', no({ code: 'network', message: 'down' }));
    await tap(page, 'room-main');
    await waitFor(page, 'error');
    await patch(page, 'startRoom', null);
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, 'seat');
    await sizes(page, lang, 'plaza-guardada');
    // Toques guardados que no se dejan leer, sin ser la red
    await tap(page, 'room-main');
    await waitFor(page, 'race');
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/session/i.test(k)) localStorage.removeItem(k); });
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, 'seat');
    await patch(page, 'getUnfinishedSessions', no({ code: 'rejected', message: 'Failed to check unfinished sessions' }));
    await tap(page, 'room-main');
    await waitFor(page, 'error');
    // F12.13b: con un solo fallo se reintenta; perder los toques solo se ofrece desde el segundo
    check((await scr(page, 'info')) !== J['rooms.err.unread'] && !(await bounds(page)).some((b) => b.id === 'room-alt'), `[${lang}] toques ilegibles: el primer fallo solo deja reintentar`);
    await tap(page, 'room-main');
    await page.waitForFunction((t) => window.__funtico.screen.phase() === 'error' && window.__funtico.screen.info() === t, { timeout: 60000, polling: 100 }, J['rooms.err.unread']).catch(() => {}); // si no llega, lo dice el check
    check((await scr(page, 'info')) === J['rooms.err.unread'] && (await bounds(page)).some((b) => b.id === 'room-alt'), `[${lang}] toques ilegibles: avisa de que se pierden, en otro botón`);
    await sizes(page, lang, 'toques-ilegibles');
    await patch(page, 'getUnfinishedSessions', null);
    // Resultado sin entregar y luego entregado
    await patch(page, 'submitRoom', no({ code: 'network', message: 'down' }));
    await tap(page, 'room-main');
    await waitFor(page, 'race');
    await finishRace(page);
    await waitFor(page, 'error');
    check((await scr(page, 'info')) === J['rooms.err.sendDown'], `[${lang}] resultado sin entregar: lo dice y deja reintentar`);
    await sizes(page, lang, 'error-envio');
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, 'result');
    check((await scr(page, 'table')).length === 1 && (await scr(page, 'score')) > 0, `[${lang}] recargar con el resultado sin entregar: se entrega solo (${await scr(page, 'score')} puntos)`);
    await sizes(page, lang, 'espera');
    if (lang !== 'ja') check(page.__jaFont === 0, `[${lang}] sin nombres japoneses no se baja DotGothic16 (${page.__jaFont})`);
    // Las otras cuatro plazas: sala terminada
    await page.evaluate((id) => {
      const k = Object.keys(localStorage).find((x) => { try { return !!JSON.parse(localStorage.getItem(x))[id]; } catch { return false; } });
      const all = JSON.parse(localStorage.getItem(k));
      [['Ana', 9000], ['Long Name Player 03', 3000], ['レオ', 1200], ['Kim', 10]].forEach(([name, score], i) => { all[id][9001 + i] = { name, sessionId: `x${i}`, startedAt: Date.now(), score, sentAt: Date.now() + i }; });
      localStorage.setItem(k, JSON.stringify(all));
    }, CONTENDER);
    await tap(page, 'room-main');
    await waitFor(page, 'list');
    await tap(page, 'room-0-view');
    await waitFor(page, 'result');
    check((await scr(page, 'table')).length === 5 && (await scr(page, 'pending')) === false && !/5 OF 5/.test(await scr(page, 'note')), `[${lang}] con cinco jugadas: final «${(await scr(page, 'note')).replace(/\n/g, ' ')}»`);
    // F12.6b: el nombre japonés y su inicial salen con DotGothic16 (cargada) y sans-serif detrás, en cualquier idioma
    const rows = await scr(page, 'rows');
    const jp = rows.find((r) => r.full === 'レオ');
    const wide = (f) => /^"?DotGothic16.*sans-serif$/.test(f ?? '');
    const loaded = await page.evaluate(() => [...document.fonts].some((f) => f.family.includes('DotGothic16') && f.status === 'loaded'));
    check(!!jp && jp.shown === 'レオ' && jp.initial === 'レ' && wide(jp.font) && wide(jp.initialFont) && loaded, `[${lang}] fila japonesa con DotGothic16: ${JSON.stringify(jp)} cargada=${loaded}`);
    if (lang !== 'ja') check(rows.filter((r) => r.full !== 'レオ').every((r) => !r.font.includes('DotGothic16')), `[${lang}] las filas latinas siguen con la fuente del juego`);
    await sizes(page, lang, 'resultado');
    // «Otra»: el simulado tiene una sala por nivel, así que se le enseña otra del mismo; al volver a abrir el resultado
    await tap(page, 'room-exit');
    await waitFor(page, 'entry');
    await openRooms(page);
    await waitFor(page, 'list');
    await page.evaluate((id) => {
      const b = window.__funtico.game.registry.get('funtico.bridge');
      const real = b.listRooms;
      b.listRooms = async () => { const r = await real(); const c = r.value.find((x) => x.id === id); return { ok: true, value: [...r.value, { ...c, id: '00000000-0000-4000-8000-0000000000b0', prePaid: false }] }; };
    }, CONTENDER);
    await tap(page, 'room-0-view');
    await waitFor(page, 'result');
    check((await bounds(page)).find((b) => b.id === 'room-main')?.text.includes('250'), `[${lang}] resultado: «otra» con su precio`);
    await sizes(page, lang, 'resultado-otra');
    await tap(page, 'room-exit');
    await waitFor(page, 'entry');
    await c2.close();
  }
  await ctx.close();
}

try { await main(); } catch (e) { check(false, `excepción: ${e.stack || e.message}`); }
await browser.close();
server?.close();
console.log(failures.length ? `\n${passed} ok, ${failures.length} FAIL:\n${failures.map((f) => `  - ${f}`).join('\n')}` : `\n${passed} ok, 0 FAIL`);
process.exit(failures.length ? 1 : 0);
