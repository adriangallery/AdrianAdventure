// F12.9 (plan FUNTICO_ADVENTURE): el candado de los expedientes 3-5 en el build funtico en modo simulado
// (`?mock=1&qa=1&gates=1&gateItems=3&gatePrice=7&gateBalance=N&floppies=N`). Cada situación, en su propio contexto del
// navegador (almacén aparte) y todas a la vez:
//   tokens   terminar el 2 → NEXT → ventana → confirmar → entra en el 3 con UN cobro (doble toque incluido)
//   items    (ja) mapa → ventana → abrir con 3 ítems, sin cobrar; sin ítems después sigue abierto
//   nada     (es) 1 ítem y sin saldo: no abre; por URL directa pregunta y cancelar vuelve al mapa
//   perdida  respuesta perdida → recarga → la misma compra, cobrada una vez
//   mochila  la mochila falla: aviso y reintentar, sin abrir ni cobrar
//   antes    ya estaba abierto al encenderlo: no se cierra       apagado  sin `gates`: como siempre
// Capturas y medidas en 390×844, 844×390 y 568×320 (es y ja). SHOTS=0 las quita.
// Uso: ver campaign-rewards-e2e.mjs.  BASE_URL=http://127.0.0.1:4175 OUT=… node scripts/funtico/campaign-gates-e2e.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '../lib/browser.mjs';
import { FUNTICO_HOST, IGNORE, callQa } from './lib/campaign-route.mjs';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const OUT = process.env.OUT || 'campaign-gates-e2e';
const SHOTS = process.env.SHOTS !== '0';
const VIEWPORTS = [[390, 844], [844, 390], [568, 320]];
const ON = 'gates=1&gateItems=3&gatePrice=7';
const PREFIX = 'adrian_adventure_funtico_campaign_';
mkdirSync(OUT, { recursive: true });

const problems = [];
const t0 = Date.now();
const secs = () => Math.round((Date.now() - t0) / 1000);
/** La confirmación no se puede contestar los primeros 400 ms (gateDialog.ts). */
const CONFIRM_MS = 450;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const wait = { timeout: 60_000, polling: 100 };

/** waitForFunction que, si se agota, dice qué se esperaba. */
const until = (page, what, fn, ...args) => page.waitForFunction(fn, wait, ...args)
  .catch((e) => { throw new Error(`esperando ${what}: ${e.message}`); });

/** Una situación: su página, su almacén y sus comprobaciones. */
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

const mapReady = (page) => until(page, 'que el mapa esté listo', () => window.__funtico?.campaign?.map?.ready() === true);
async function openMap(page, query) {
  await page.goto(`${BASE}/index.html?view=campaign&mock=1&qa=1&howto=0&${query}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await mapReady(page);
}
/** Expedientes hechos y, si se pide, el 3 con el candado puesto (el 2 terminado con él encendido). */
async function seed(page, cases, needs) {
  await openMap(page, 'lang=en');
  await page.evaluate((prefix, cases, needs) => {
    const id = window.__funtico.campaign.map.userId();
    const rec = Object.fromEntries(cases.map((n) => [n, { stars: 1, bestTimeS: 100, completions: 1 }]));
    localStorage.setItem(`${prefix}${id}_progress`, JSON.stringify({ v: 1, cases: rec, active: {} }));
    if (needs) localStorage.setItem(`${prefix}${id}_gate_ch3`, JSON.stringify({ v: 1, needs: true, open: false, pending: null }));
  }, PREFIX, cases, needs);
}
const case3 = (page) => page.evaluate(() => window.__funtico.campaign.map.cases()[2].state);
const purse = (page) => page.evaluate(() => {
  const m = JSON.parse(localStorage.getItem('adrian_adventure_funtico_mock_tokens') ?? 'null');
  return { charges: m ? Object.keys(m.done).length : 0, balance: m?.balance ?? null };
});
const dialog = (page) => page.evaluate(() => {
  const w = document.getElementById('funtico-gate');
  return w && {
    state: w.dataset.state,
    items: [...w.querySelectorAll('[data-id]')].map((e) => {
      const r = e.getBoundingClientRect();
      return { id: e.dataset.id, text: e.textContent, button: e.tagName === 'BUTTON', x: r.x, y: r.y, w: r.width, h: r.height, over: e.scrollWidth - e.clientWidth, font: parseFloat(getComputedStyle(e).fontSize) };
    }),
  };
});
async function asked(page, kind) {
  await until(page, `la ventana del candado en «${kind}»`, (k) => document.getElementById('funtico-gate')?.dataset.state === k, kind);
  return dialog(page);
}
const textOf = (d, id) => d.items.find((x) => x.id === id)?.text ?? '';
async function press(page, id, count = 1) {
  const b = (await dialog(page))?.items.find((x) => x.id === id);
  if (!b) throw new Error(`no encuentro «${id}» en la ventana`);
  await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2, { count });
}
const gone = (page) => until(page, 'que se cierre la ventana del candado', () => !document.getElementById('funtico-gate'));
/** Toca de verdad una pieza pintada por Phaser (tarjeta del mapa, botón del resultado). */
async function tap(page, from, id) {
  const b = await page.evaluate((from, id) => window.__funtico.campaign[from].uiBounds().find((x) => x.id === id), from, id);
  await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
}
const inCase3 = (page) => until(page, 'estar jugando el caso 3', () => /campaign\.html/.test(location.pathname) && new URLSearchParams(location.search).get('chapter') === '3' && window.__funtico?.campaign?.state === 'playing');

/** Cambia el tamaño y espera a que el juego se haya recolocado: hasta entonces `uiBounds` da la disposición anterior. */
async function resize(page, w, h) {
  await page.setViewport({ width: w, height: h });
  await until(page, `que el lienzo mida ${w}x${h}`, (w, h) => {
    const c = document.querySelector('canvas');
    return innerWidth === w && (!c || (Math.abs(c.clientWidth - w) < 2 && Math.abs(c.clientHeight - h) < 2));
  }, w, h);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/** Los tres tamaños: todo dentro, nada desborda, botones ≥ 44 y texto ≥ 14. */
async function shoot(page, want, tag, from = null) {
  for (const [w, h] of VIEWPORTS) {
    await resize(page, w, h);
    const bad = [];
    const inside = (b, W, H, x = 0, y = 0) => b.x >= x - 1 && b.y >= y - 1 && b.x + b.w <= x + W + 1 && b.y + b.h <= y + H + 1;
    if (from) {
      const all = await page.evaluate((from) => window.__funtico.campaign[from].uiBounds(), from);
      const card = all.find((b) => b.id === 'case-3');
      for (const b of all.filter((b) => /^(case-3|back$)/.test(b.id))) {
        if (!inside(b, w, h)) bad.push(`${b.id} fuera de la pantalla`);
        if (b.id.startsWith('case-3-') && !inside(b, card.w, card.h, card.x, card.y)) bad.push(`${b.id} fuera de su tarjeta`);
      }
      const [title, status] = ['title', 'status'].map((k) => all.find((b) => b.id === `case-3-${k}`));
      const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      if (hit(title, status)) bad.push('el título y lo que pide se pisan');
      for (const n of [1, 2, 3, 4, 5]) {
        const [head, name, state] = ['head', 'title', 'status'].map((k) => all.find((b) => b.id === `case-${n}-${k}`));
        if (hit(head, state) || hit(head, name)) bad.push(`case-${n}: textos pisados`);
      }
    } else {
      const d = await dialog(page);
      if (!d) bad.push('sin ventana');
      for (const b of d?.items ?? []) {
        if (!inside(b, w, h)) bad.push(`${b.id} fuera`);
        if (b.over > 1) bad.push(`${b.id} desborda ${b.over}px`);
        if (b.button && (b.w < 44 || b.h < 44)) bad.push(`${b.id} botón de ${Math.round(b.w)}×${Math.round(b.h)}`);
        if (b.font < 14) bad.push(`${b.id} texto de ${b.font}px`);
        if (/\{|gate\.|hint\.|\$ZERO|NFT/.test(b.text)) bad.push(`${b.id}: «${b.text}»`);
      }
    }
    want(!bad.length, `${tag} ${w}x${h}: cabe${bad.length ? ` (${bad.join('; ')})` : ''}`);
    if (SHOTS) await page.screenshot({ path: `${OUT}/${tag}-${w}x${h}.png` });
  }
  // la vuelta también se espera: quien llama toca justo después
  await resize(page, 390, 844);
}

const SITUATIONS = {
  async tokens(page, want) {
    await seed(page, [1], false);
    await page.goto(`${BASE}/campaign.html?chapter=2&mock=1&qa=1&fresh=1&lang=es&${ON}&gateBalance=20&floppies=0`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await until(page, 'el QA y las métricas del capítulo 2', () => !!window.__qa && !!window.__funtico?.metrics);
    await callQa(page, { do: 'newGame' });
    // El cierre del capítulo tal como lo ve el juego (la ruta entera ya la prueba campaign-chapter-e2e.mjs)
    await page.evaluate(() => { window.__game.registry.get('gameState').flags.chapter_2_complete = true; });
    await until(page, 'la pantalla de resultado', () => !!window.__funtico.campaign.result);
    const news = await page.evaluate(() => window.__funtico.campaign.result.uiBounds().map((b) => b.text ?? '').join('\n'));
    // (el disfraz también sale como «DESBLOQUEADO: …», y con razón: se mira lo que dice del caso 3)
    want(/EL CASO 3 SE ABRE CON/.test(news) && !/CASO 3 DESBLOQUEADO/.test(news), 'el resultado no dice que el 3 ya esté abierto');
    await page.screenshot({ path: `${OUT}/result-es-390x844.png` });
    await tap(page, 'result', 'next');
    const d = await asked(page, 'offer');
    want(/3 ÍTEMS O 7 TOKENS/.test(textOf(d, 'gate-ask')) && /0 DE 3/.test(textOf(d, 'gate-have')), `pide «${textOf(d, 'gate-ask')}» · «${textOf(d, 'gate-have')}»`);
    await press(page, 'gate-buy', 2);
    await asked(page, 'confirm');
    await pause(CONFIRM_MS);
    want((await dialog(page))?.state === 'confirm' && (await purse(page)).charges === 0, 'doble toque en PAGAR: no confirma ni cobra sin leer');
    await shoot(page, want, 'confirm-es');
    await press(page, 'gate-buy', 2);
    await inCase3(page);
    const p = await purse(page);
    want(p.charges === 1 && p.balance === 13, `dentro del 3 con un cobro (${JSON.stringify(p)})`);
  },
  async items(page, want) {
    await seed(page, [1, 2], true);
    await openMap(page, `lang=ja&${ON}&floppies=3`);
    want(await case3(page) === 'gated', 'el 3 sale cerrado');
    await shoot(page, want, 'map-ja', 'map');
    await tap(page, 'map', 'case-3');
    const d = await asked(page, 'ready');
    want(!d.items.some((x) => x.id === 'gate-buy'), 'con los ítems no se ofrece pagar');
    await shoot(page, want, 'ready-ja');
    await press(page, 'gate-open');
    await inCase3(page);
    want((await purse(page)).charges === 0, 'dentro del 3 sin cobrar');
    await openMap(page, `lang=ja&${ON}&floppies=0`);
    want(await case3(page) === 'open', 'ya sin los ítems, sigue abierto');
  },
  async nada(page, want) {
    await seed(page, [1, 2], true);
    await openMap(page, `lang=es&${ON}&gateBalance=2&floppies=1`);
    await shoot(page, want, 'map-es', 'map');
    await tap(page, 'map', 'case-3');
    const d = await asked(page, 'offer');
    want(/1 DE 3/.test(textOf(d, 'gate-have')) && !d.items.some((x) => x.id === 'gate-open'), `«${textOf(d, 'gate-have')}», sin botón de abrir`);
    await shoot(page, want, 'offer-es');
    await press(page, 'gate-buy');
    await asked(page, 'poor');
    await shoot(page, want, 'poor-es');
    await press(page, 'gate-cancel');
    await gone(page);
    want(await case3(page) === 'gated' && (await purse(page)).charges === 0, 'sin saldo: ni abre ni cobra');
    await openMap(page, `lang=en&${ON}&gateBalance=2&floppies=1`);
    await shoot(page, want, 'map-en', 'map');
    await page.goto(`${BASE}/campaign.html?chapter=3&mock=1&qa=1&lang=es&${ON}&gateBalance=2&floppies=1`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await asked(page, 'offer');
    want(await page.evaluate(() => !window.__game), 'URL directa: pregunta antes de arrancar el juego');
    await press(page, 'gate-cancel');
    await until(page, 'volver a index.html al cancelar', () => /index\.html/.test(location.pathname));
    await mapReady(page);
    want(await case3(page) === 'gated', 'cancelar vuelve al mapa, con el 3 cerrado');
  },
  async perdida(page, want) {
    await seed(page, [1, 2], true);
    const q = `lang=ja&${ON}&gateBalance=20&floppies=0`;
    await openMap(page, q);
    await tap(page, 'map', 'case-3');
    await asked(page, 'offer');
    await shoot(page, want, 'offer-ja');
    await page.evaluate(() => { window.__funtico.campaign.gates.shop.lose = true; });
    await press(page, 'gate-buy');
    await asked(page, 'confirm');
    await pause(CONFIRM_MS);
    await press(page, 'gate-buy');
    await asked(page, 'retry');
    await shoot(page, want, 'retry-ja');
    await openMap(page, q);
    want(await case3(page) === 'gated', 'tras recargar sigue cerrado');
    await tap(page, 'map', 'case-3');
    await asked(page, 'retry');
    await press(page, 'gate-buy');
    await inCase3(page);
    const p = await purse(page);
    want(p.charges === 1 && p.balance === 13, `la misma compra, cobrada una vez (${JSON.stringify(p)})`);
  },
  async mochila(page, want) {
    await seed(page, [1, 2], true);
    await openMap(page, `lang=es&${ON}&gateBalance=20&floppies=fail`);
    await tap(page, 'map', 'case-3');
    const d = await asked(page, 'bag');
    want(!d.items.some((x) => /buy|open/.test(x.id)), 'sin botón de abrir ni de pagar');
    await shoot(page, want, 'bag-es');
    await press(page, 'gate-again');
    await asked(page, 'bag');
    await press(page, 'gate-cancel');
    await gone(page);
    want(await case3(page) === 'gated' && (await purse(page)).charges === 0, 'ni abre ni cobra');
  },
  async antes(page, want) {
    await seed(page, [1, 2], false);
    await openMap(page, `lang=en&${ON}&floppies=0`);
    want(await case3(page) === 'open', 'el 3 ya estaba abierto: no se cierra');
  },
  async apagado(page, want) {
    await seed(page, [1, 2], true);
    await openMap(page, 'lang=en');
    want(await case3(page) === 'open' && await page.evaluate(() => !window.__funtico.campaign.gates), 'sin interruptor, el 3 abierto y nada instalado');
    await tap(page, 'map', 'case-3');
    await inCase3(page);
    want(await page.evaluate(() => !document.getElementById('funtico-gate')), 'entra sin preguntar');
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
