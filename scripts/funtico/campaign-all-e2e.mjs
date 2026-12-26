// F12.14b (plan FUNTICO_ADVENTURE): los interruptores de Campaign A LA VEZ en el build funtico en modo simulado
// (`?mock=1&qa=1` con gates, secrets, rewards, community, hints y floppies). Cada función tiene su e2e; aquí solo se
// mira que conviven. En 390×844 y 844×390, cada situación en su contexto del navegador:
//   mapa     tarjeta secreta, candado, recompensas y contador de comunidad a la vez, sin pisarse ni salirse (cajas de
//            `uiBounds`, recorriendo el desplazamiento; en es, en y ja); cada uno responde a su toque y se vuelve
//   capitulo terminar el 1 y el 2: recompensa en el resultado y suma a la comunidad una sola vez cada uno
//   compra   (F12.10c) abrir el archivo secreto y el expediente 1 y comprar el candado del 3: ninguna cambia lo de las
//            otras, y al recargar sigue todo igual
// El cierre de capítulo se provoca con su flag (la ruta entera ya la juegan campaign-*-e2e.mjs).
// `OFF=community` (o gates, secrets, rewards) apaga uno: la prueba tiene que dar rojo.
//   BASE_URL=http://127.0.0.1:4175 OUT=… node scripts/funtico/campaign-all-e2e.mjs   (ONLY=mapa-390x844,…)
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '../lib/browser.mjs';
import { confirm, openPanel, panelAction } from '../lib/save-panel.mjs';
import { FUNTICO_HOST, IGNORE, callQa } from './lib/campaign-route.mjs';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const OUT = process.env.OUT || 'campaign-all-e2e';
const VIEWPORTS = [[390, 844], [844, 390]];
const PREFIX = 'adrian_adventure_funtico_campaign_';
const OFF = (process.env.OFF || '').split(',');
mkdirSync(OUT, { recursive: true });

const problems = [];
const t0 = Date.now();
const secs = () => Math.round((Date.now() - t0) / 1000);
const wait = { timeout: 90_000, polling: 100 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = (page, what, fn, ...args) => page.waitForFunction(fn, wait, ...args)
  .catch((e) => { throw new Error(`esperando ${what}: ${e.message}`); });

const query = (lang, { secretItems = 1 } = {}) => {
  const on = {
    gates: 'gates=1&gateItems=3&gatePrice=7&gateBalance=20',
    secrets: `secrets=1&secretItems=${secretItems}`,
    rewards: 'rewards=1',
    community: 'community=1',
    hints: 'hints=1&hintBalance=20',
  };
  return `mock=1&qa=1&howto=0&lang=${lang}&floppies=1&${Object.entries(on).filter(([k]) => !OFF.includes(k)).map(([, v]) => v).join('&')}`;
};

// ─── Mapa ───

const mapReady = (page) => until(page, 'que el mapa esté listo', () => /index\.html/.test(location.pathname) && window.__funtico?.campaign?.map?.ready() === true);
const bounds = (page, from = 'map') => page.evaluate((f) => window.__funtico.campaign[f].uiBounds(), from);
/** El mapa con todo ya pintado: la mochila y el objetivo de comunidad llegan después del mapa (si no llegan, lo dicen las comprobaciones). */
async function settled(page) {
  await mapReady(page);
  await page.waitForFunction(() => window.__funtico.campaign.secrets?.access !== 'checking' && window.__funtico.campaign.map.community() !== null, { timeout: 8000, polling: 100 }).catch(() => {});
  await sleep(300);
}
async function openMap(page, q) {
  await page.goto(`${BASE}/index.html?view=campaign&${q}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await settled(page);
}
const caseState = (page, n) => page.evaluate((n) => window.__funtico.campaign.map.cases()[n - 1].state, n);
const hit = (a, b) => a.x + 1 < b.x + b.w && b.x + 1 < a.x + a.w && a.y + 1 < b.y + b.h && b.y + 1 < a.y + a.h;
const within = (b, box) => b.x >= box.x - 1 && b.y >= box.y - 1 && b.x + b.w <= box.x + box.w + 1 && b.y + b.h <= box.y + box.h + 1;
const fitsX = (b, w) => b.x >= -0.5 && b.x + b.w <= w + 0.5;

async function scrollTop(page) {
  const { width, height } = page.viewport();
  await page.mouse.move(width * 0.7, height / 2);
  await page.mouse.wheel({ deltaY: -5000 });
  await sleep(300);
}

/** ¿Se ve entero? En vertical, con desplazamiento, por encima de BACK. */
function visible(b, list, w, h) {
  const back = list.find((x) => x.id === 'back');
  const bottom = h >= w && b.id !== 'back' && list.some((x) => x.y + x.h > h + 0.5) ? back.y : h;
  return fitsX(b, w) && b.y >= -0.5 && b.y + b.h <= bottom + 0.5;
}

/** Recorre el mapa entero: las cuatro cosas presentes, nada se pisa ni se sale y todo se llega a ver entero. */
async function checkMap(page, want, tag) {
  const { width: w, height: h } = page.viewport();
  await scrollTop(page);
  const bad = new Set();
  const seen = new Set();
  let all = [];
  let prev = '';
  for (let i = 0; i < 25; i++) {
    const list = await bounds(page);
    if (JSON.stringify(list) === prev) break;
    prev = JSON.stringify(list);
    all = list;
    await page.screenshot({ path: `${OUT}/${tag}-${w}x${h}-${i}.png` });
    for (const b of list) if (visible(b, list, w, h)) seen.add(b.id);
    const isCard = (b) => /^(case-\d+|secret)$/.test(b.id);
    const cards = list.filter(isCard);
    const leaves = list.filter((b) => !isCard(b));
    const scrolls = h >= w && (i > 0 || list.some((b) => b.y + b.h > h + 0.5));
    for (const b of leaves) {
      const owner = /^(?:case|restart)-(\d+)/.exec(b.id)?.[1];
      const card = cards.find((c) => c.id === (owner ? `case-${owner}` : b.id.startsWith('secret-') ? 'secret' : ''));
      if (card && !within(b, card)) bad.add(`${b.id} se sale de su tarjeta`);
      // lo de fuera de las tarjetas (comunidad, cabecera, botones) tampoco puede caer encima de una
      if (!card && !(scrolls && b.id === 'back')) for (const c of cards) if (hit(b, c)) bad.add(`${b.id} pisa ${c.id}`);
      if (b.kind === 'button' && (b.w < 43.5 || b.h < 43.5)) bad.add(`${b.id} botón de ${Math.round(b.w)}×${Math.round(b.h)}`);
      if (typeof b.fontPx === 'number' && b.fontPx < 14) bad.add(`${b.id} texto de ${b.fontPx}px`);
    }
    for (const list2 of [cards, leaves]) {
      for (const a of list2) for (const b of list2) {
        if (a.id >= b.id || (scrolls && (a.id === 'back' || b.id === 'back'))) continue; // pasa por debajo de su banda
        if (hit(a, b)) bad.add(`${a.id} pisa ${b.id}`);
      }
    }
    for (const b of list) if (!fitsX(b, w)) bad.add(`${b.id} se sale a lo ancho`);
    await page.mouse.wheel({ deltaY: 120 });
    await sleep(300);
  }
  for (const b of all) if (!seen.has(b.id)) bad.add(`${b.id} no se ve entero en ninguna posición`);
  const ids = new Set(all.map((b) => b.id));
  const missing = ['secret', 'community', ...[1, 2, 3, 4, 5].map((n) => `case-${n}-rewards`)].filter((id) => !ids.has(id));
  want(!missing.length, `${tag} ${w}x${h}: tarjeta secreta, comunidad y recompensas a la vez${missing.length ? ` (faltan ${missing.join(', ')})` : ''}`);
  const gate = all.find((b) => b.id === 'case-3-status')?.text ?? '';
  want(await caseState(page, 3) === 'gated' && /3/.test(gate) && /7/.test(gate), `${tag} ${w}x${h}: candado en el expediente 3 («${gate}»)`);
  want(!bad.size, `${tag} ${w}x${h}: nada solapado ni fuera${bad.size ? ` (${[...bad].join('; ')})` : ''}`);
  await scrollTop(page);
}

/** Toque de verdad en una pieza del mapa o del resultado, desplazando hasta verla entera. */
async function tap(page, id, from = 'map') {
  const { width: w, height: h } = page.viewport();
  if (from === 'map') await scrollTop(page);
  for (let i = 0; i < 25; i++) {
    const list = await bounds(page, from);
    const b = list.find((x) => x.id === id);
    if (!b) throw new Error(`no encuentro «${id}» en ${from}`);
    if (from !== 'map' || visible(b, list, w, h)) return page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
    await page.mouse.wheel({ deltaY: 120 });
    await sleep(300);
  }
  throw new Error(`«${id}» no llega a verse entero`);
}

// ─── Ventana del candado ───

/** La confirmación no se puede contestar los primeros 400 ms (gateDialog.ts): un toque antes se pierde. */
const CONFIRM_MS = 450;
/** La ventana responde al momento: si no llega en 20 s no va a llegar, y el fallo dice en qué estaba. */
const gateState = (page, state) => page.waitForFunction((s) => document.getElementById('funtico-gate')?.dataset.state === s, { timeout: 20_000, polling: 100 }, state)
  .catch(async (e) => {
    const now = await page.evaluate(() => {
      const w = document.getElementById('funtico-gate');
      return w ? `en «${w.dataset.state}» (${[...w.querySelectorAll('[data-id]')].map((x) => x.dataset.id).join(', ')})` : 'cerrada';
    }).catch(() => 'sin poder leerse');
    throw new Error(`esperando la ventana del candado en «${state}»: está ${now}; ${e.message}`);
  });
const gateTap = (page, id) => page.click(`#funtico-gate [data-id="${id}"]`);
const charges = (page) => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('adrian_adventure_funtico_mock_tokens') ?? 'null')?.done ?? {}).length);

// ─── Juego ───

const playing = (page) => until(page, 'estar jugando', () => /campaign\.html/.test(location.pathname) && window.__funtico?.campaign?.state === 'playing' && !!window.__qa
  && !!window.__game?.scene.isActive('GameScene') && window.__game.scene.isActive('UIScene') && !window.__game.scene.isActive('PreloadScene'));
/** Ajustes → «Save & exit to map» → sí. */
async function exitToMap(page) {
  await callQa(page, { do: 'newGame' });
  await openPanel(page);
  await panelAction(page, 'exit-menu');
  await confirm(page);
  await settled(page);
}

/** Expediente 1 hecho, el 2 a medias (botón «empezar de cero») y el 3 con el candado puesto. */
async function seed(page) {
  await openMap(page, 'mock=1&qa=1&howto=0&lang=en');
  await page.evaluate((prefix) => {
    const id = window.__funtico.campaign.map.userId();
    localStorage.setItem(`${prefix}${id}_progress`, JSON.stringify({ v: 1, cases: { 1: { stars: 2, bestTimeS: 700, completions: 1 }, 2: { stars: 1, bestTimeS: 800, completions: 1 } }, active: {} }));
    localStorage.setItem(`${prefix}${id}_gate_ch3`, JSON.stringify({ v: 1, needs: true, open: false, pending: null }));
    const state = { currentScene: 'outside', flags: {}, inventory: [], visited: ['outside'], firedTriggers: [], dialogueProgress: {}, achievements: [] };
    localStorage.setItem(`${prefix}${id}_ch1_save`, JSON.stringify({ 0: { state, sceneName: 'outside', timestamp: Date.now() } }));
  }, PREFIX);
}

async function map(page, want) {
  await seed(page);
  for (const lang of ['es', 'ja', 'en']) {
    await openMap(page, query(lang));
    await checkMap(page, want, `map-${lang}`);
  }
  const q = query('en');

  // candado: abre su compra; cancelar vuelve al mapa sin cobrar
  await tap(page, 'case-3');
  await gateState(page, 'offer');
  await gateTap(page, 'gate-buy');
  await gateState(page, 'confirm');
  await sleep(CONFIRM_MS);
  await gateTap(page, 'gate-cancel'); // en la confirmación, cancelar vuelve a la oferta
  await gateState(page, 'offer');
  await gateTap(page, 'gate-cancel');
  await until(page, 'que se cierre la ventana', () => !document.getElementById('funtico-gate'));
  want(await caseState(page, 3) === 'gated' && await charges(page) === 0, 'candado: ofrece la compra; cancelar vuelve al mapa sin cobrar');

  // «empezar de cero»: pide confirmación encima de todo y se puede seguir
  await tap(page, 'restart-1');
  await until(page, 'la confirmación', () => window.__funtico.campaign.map.confirming() === 1);
  await sleep(300);
  await tap(page, 'confirm-cancel');
  await until(page, 'que se cierre la confirmación', () => window.__funtico.campaign.map.confirming() === null);
  want(true, 'empezar de cero: pregunta y se vuelve al mapa');

  // expediente abierto con recompensas: entra y se vuelve
  await tap(page, 'case-1');
  await playing(page);
  want(/chapter=1/.test(page.url()), 'expediente 1: entra');
  await exitToMap(page);
  want((await bounds(page)).some((b) => b.id === 'community'), 'de vuelta al mapa desde el expediente, con la comunidad');

  // tarjeta secreta abierta: entra y se vuelve
  await tap(page, 'secret');
  await playing(page);
  want(await page.evaluate(() => window.__funtico.campaign.secret === 'beep'), 'tarjeta secreta abierta: entra en el archivo');
  await exitToMap(page);
  want((await bounds(page)).some((b) => b.id === 'secret'), 'de vuelta al mapa desde el archivo secreto');

  // cerrada: explica qué falta y no entra
  await openMap(page, query('en', { secretItems: 3 }));
  await checkMap(page, want, 'map-cerrada');
  const said = async () => (await bounds(page)).find((b) => b.id === 'secret-status')?.text ?? '';
  const before = await said();
  await tap(page, 'secret');
  await sleep(1500);
  want(/index\.html/.test(page.url()) && /3/.test(before) && /1/.test(await said()), `tarjeta secreta cerrada: no entra y dice qué falta («${before}»)`);

  await openMap(page, q);
  await tap(page, 'back');
  await until(page, 'el menú', () => !!window.__funtico?.menu && !window.__funtico.campaign?.map);
  want(true, 'BACK vuelve al menú');
}

// ─── Capítulo terminado ───

const goal = async (page) => Number(/(\d+)\/5000/.exec(await page.evaluate(() => window.__funtico.campaign.map.community() ?? ''))?.[1] ?? NaN);

/** Cierra el capítulo que se está jugando y comprueba el resultado. Devuelve la vista de comunidad. */
async function finish(page, want, n) {
  await playing(page);
  await callQa(page, { do: 'newGame' });
  await page.evaluate((n) => { window.__game.registry.get('gameState').flags[`chapter_${n}_complete`] = true; }, n);
  await until(page, `el resultado del ${n}`, () => !!window.__funtico.campaign.result?.bridge);
  await page.waitForFunction(() => !!window.__funtico.campaign.result.community && !!window.__funtico.campaign.result.rewards, { timeout: 8000, polling: 100 }).catch(() => {});
  await sleep(800);
  const { width: w, height: h } = page.viewport();
  const r = await page.evaluate(() => {
    const r = window.__funtico.campaign.result;
    return { rewards: r.rewards ?? null, community: r.community ?? null, hidden: r.communityHidden === true, list: r.uiBounds() };
  });
  await page.screenshot({ path: `${OUT}/result-${n}-${w}x${h}.png` });
  want(!!r.rewards?.some((t) => t.earned && t.isNew) && r.list.some((b) => b.id === 'rewards'), `resultado ${n} ${w}x${h}: recompensa ganada a la vista`);
  // en apaisado, si no cabe entera con las recompensas, la línea de comunidad no se pinta (F12.11)
  const line = r.list.some((b) => b.id === 'community');
  want(line || (h < w && r.hidden), `resultado ${n} ${w}x${h}: línea de comunidad${line ? '' : r.hidden ? ' (no cabe: oculta)' : ' ausente'}`);
  const scrolls = r.list.some((b) => /^more-/.test(b.id));
  const bad = [];
  const solid = r.list.filter((b) => b.kind === 'text' || b.kind === 'button');
  for (const a of solid) {
    if (!fitsX(a, w) || ((a.kind === 'button' || !scrolls) && (a.y < -0.5 || a.y + a.h > h + 0.5))) bad.push(`${a.id} fuera`);
    for (const b of solid) if (a.id < b.id && hit(a, b)) bad.push(`${a.id} pisa ${b.id}`);
  }
  want(!bad.length, `resultado ${n} ${w}x${h}: nada solapado ni fuera${bad.length ? ` (${bad.join('; ')})` : ''}`);
  return r.community;
}

async function chapter(page, want) {
  const q = query('en');
  await openMap(page, q);
  const start = await goal(page);
  want(start === 1234, `comunidad antes de jugar: ${start}`);
  await tap(page, 'case-1');
  const one = await finish(page, want, 1);
  want(one?.added > 0 && one.current === start + one.added, `capítulo 1: suma a la comunidad (${JSON.stringify(one)})`);
  await tap(page, 'next', 'result');
  const two = await finish(page, want, 2);
  want(two?.added > 0 && two.current === one?.current + two.added, `capítulo 2: suma lo suyo (${JSON.stringify(two)})`);
  await tap(page, 'next', 'result'); // el 3 tiene candado
  await gateState(page, 'offer');
  await gateTap(page, 'gate-cancel');
  want(await charges(page) === 0, 'siguiente: el candado del 3 ofrece la compra sin cobrar');
  await openMap(page, q);
  want(await goal(page) === two?.current, `mapa tras terminar: ${await goal(page)} (esperado ${two?.current})`);
  want(await caseState(page, 3) === 'gated', 'el 3 sale con candado');
  // repetir el 1: ni otra suma ni otra línea «+n»
  await tap(page, 'case-1');
  await playing(page);
  await callQa(page, { do: 'newGame' });
  await page.evaluate(() => { window.__game.registry.get('gameState').flags.chapter_1_complete = true; });
  await until(page, 'la comunidad del repetido', () => !!window.__funtico.campaign.result?.bridge);
  await page.waitForFunction(() => !!window.__funtico.campaign.result.community, { timeout: 8000, polling: 100 }).catch(() => {});
  const again = await page.evaluate(() => window.__funtico.campaign.result.community ?? null);
  want(again && !again.added && again.current === two?.current, `repetir el 1 no suma otra vez (${JSON.stringify(again)})`);
  await openMap(page, q);
  want(await goal(page) === two?.current, `y el mapa sigue en ${await goal(page)}`);
}

// ─── Abrir y comprar, en la misma sesión ───

/** Lo que el mapa dice de cada pieza, más lo cobrado. */
const snapshot = async (page) => ({
  ...await page.evaluate(() => {
    const m = window.__funtico.campaign.map;
    const list = m.uiBounds();
    const text = (id) => list.find((b) => b.id === id)?.text ?? null;
    return {
      secret: list.filter((b) => /^secret/.test(b.id)).map((b) => `${b.id}: ${b.text ?? ''}`),
      rewards: m.rewards(),
      community: m.community(),
      gates: m.cases().slice(2).map((c) => ({ chapter: c.chapter, state: c.state, status: text(`case-${c.chapter}-status`) })),
    };
  }),
  purse: await page.evaluate(() => {
    const m = JSON.parse(localStorage.getItem('adrian_adventure_funtico_mock_tokens') ?? 'null');
    return { charges: m ? Object.keys(m.done).length : 0, balance: m?.balance ?? null };
  }),
});
function same(want, a, b, keys, m) {
  const diff = keys.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  want(!diff.length, `${m}${diff.map((k) => ` · ${k}: ${JSON.stringify(a[k])} → ${JSON.stringify(b[k])}`).join('')}`);
}
const ALL = ['secret', 'rewards', 'community', 'gates', 'purse'];
const others = (k) => ALL.filter((x) => x !== k);

async function purchase(page, want) {
  await seed(page);
  const q = query('en');
  await openMap(page, q);
  const start = await snapshot(page);
  want(start.secret.length > 0 && start.rewards.some((r) => r.tiers.length) && start.community !== null && start.gates[0].state === 'gated' && !start.purse.charges,
    `las cuatro puestas antes de tocar nada (${JSON.stringify(start)})`);

  await tap(page, 'secret');
  await playing(page);
  await exitToMap(page);
  const secret = await snapshot(page);
  same(want, start, secret, others('secret'), 'abrir el archivo secreto no cambia candado, recompensas, comunidad ni saldo');

  await tap(page, 'case-1');
  await playing(page);
  await exitToMap(page);
  const one = await snapshot(page);
  same(want, secret, one, ALL, 'abrir el expediente 1 no cambia ninguna pieza');

  await tap(page, 'case-3');
  await gateState(page, 'offer');
  await gateTap(page, 'gate-buy');
  await gateState(page, 'confirm');
  await sleep(CONFIRM_MS);
  await gateTap(page, 'gate-buy');
  await playing(page);
  want(/chapter=3/.test(page.url()), 'candado comprado: entra en el 3');
  await exitToMap(page);
  const bought = await snapshot(page);
  want(bought.gates[0].state !== 'gated' && bought.purse.charges === 1 && bought.purse.balance === 13, `el 3 queda abierto con un cobro (${JSON.stringify(bought.purse)})`);
  same(want, one, bought, others('gates').filter((k) => k !== 'purse'), 'comprar el candado no cambia archivo secreto, recompensas ni comunidad');
  same(want, { rest: one.gates.slice(1) }, { rest: bought.gates.slice(1) }, ['rest'], 'ni los expedientes 4 y 5');

  await openMap(page, q);
  same(want, bought, await snapshot(page), ALL, 'tras recargar sigue todo igual');
}

// ─── Arranque ───

async function run(browser, name, [w, h], fn) {
  const ctx = await browser.createBrowserContext();
  const lines = [];
  const want = (cond, m) => { lines.push(`  ${cond ? 'ok' : 'FALLO'} ${m}`); if (!cond) problems.push(`${name}: ${m}`); };
  let page = null;
  try {
    page = await ctx.newPage();
    // `?lang=` no pasa de página: sin esto, al cambiar de página manda el idioma del sistema (es en el iMac, en en el CI)
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'language', { get: () => 'en-US' });
      Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
    });
    await page.setViewport({ width: w, height: h });
    page.on('pageerror', (e) => problems.push(`${name}: error de página: ${e.message.split('\n')[0]}`));
    page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((re) => re.test(m.text()))) problems.push(`${name}: console.error: ${m.text().slice(0, 200)}`); });
    page.on('request', (r) => { if (FUNTICO_HOST.test(r.url())) problems.push(`${name}: petición a Funtico: ${r.url()}`); });
    await fn(page, want);
  } catch (e) {
    problems.push(`${name}: ${String(e?.stack ?? e).split('\n').slice(0, 3).join(' | ')}`);
    await page?.screenshot({ path: `${OUT}/error-${name}.png` }).catch(() => {});
  }
  console.log(`${name} (acaba a los ${secs()} s)\n${lines.join('\n')}`);
  await ctx.close().catch(() => {});
}

const SITUATIONS = VIEWPORTS.flatMap((v) => [[`mapa-${v.join('x')}`, v, map], [`capitulo-${v.join('x')}`, v, chapter], [`compra-${v.join('x')}`, v, purchase]]);
const only = process.env.ONLY?.split(',');
const browser = await launchBrowser({
  engine: 'chromium',
  puppeteerOpts: { headless: true, protocolTimeout: 180_000, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] },
});
await Promise.all(SITUATIONS.filter(([n]) => !only || only.includes(n)).map(([n, v, fn]) => run(browser, n, v, fn)));
await browser.close().catch(() => {});
writeFileSync(`${OUT}/report.json`, JSON.stringify({ base: BASE, seconds: secs(), problems, ok: !problems.length }, null, 2));
console.log(problems.length ? `FALLOS (${problems.length}, ${secs()} s):\n- ${problems.join('\n- ')}` : `OK (${secs()} s)`);
process.exit(problems.length ? 1 : 0);
