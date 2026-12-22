// F12.7 (plan FUNTICO_ADVENTURE): pistas de pago en Campaign, build funtico en modo simulado (expediente 1).
//   A. en, con saldo: la primera gratis; cancelar no da pista ni cobra; doble toque en comprar = un cobro; respuesta
//      perdida → recarga → se termina la misma compra sin cobrar otra vez.
//   B. es, tope de 1 pista de pago.   C. ja, sin saldo.   D. es, invitado.
//   E. apagado (sin `hints=1`): dos pistas seguidas sin ventana ni clave propia.
// Bounds de la ventana en 390×844, 844×390 y 568×320 (dentro del viewport, botones ≥ 44 px, texto ≥ 14 px).
// SHOTS=0 quita las capturas. Uso (por turno-pesado), con la vista previa del build funtico levantada como en
// campaign-rewards-e2e.mjs:
//   BASE_URL=http://127.0.0.1:4175 OUT=/var/tmp/funtico/f12-7 node scripts/funtico/hints-e2e.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '../lib/browser.mjs';
import { FUNTICO_HOST, IGNORE, callQa } from './lib/campaign-route.mjs';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const OUT = process.env.OUT || 'hints-e2e';
const SHOTS = process.env.SHOTS !== '0';
const VIEWPORTS = [[390, 844], [844, 390], [568, 320]];
mkdirSync(OUT, { recursive: true });

const problems = [];
const report = { base: BASE, bounds: {}, shots: [], problems, ok: false };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const want = (cond, m) => { if (cond) console.log(`  ok ${m}`); else { problems.push(m); console.log(`  FALLO ${m}`); } };

const dialog = (page) => page.evaluate(() => {
  const w = document.getElementById('funtico-hint');
  if (!w) return null;
  return {
    state: w.dataset.state,
    items: [...w.querySelectorAll('[data-id]')].map((e) => {
      const r = e.getBoundingClientRect();
      return { id: e.dataset.id, text: e.textContent, button: e.tagName === 'BUTTON', x: r.x, y: r.y, w: r.width, h: r.height, over: e.scrollWidth - e.clientWidth, font: parseFloat(getComputedStyle(e).fontSize) };
    }),
  };
});

const state = (page) => page.evaluate(() => {
  const mock = JSON.parse(localStorage.getItem('adrian_adventure_funtico_mock_tokens') ?? 'null');
  return {
    hints: window.__funtico.metrics.metrics(1).hints,
    level: window.__game.registry.get('journalLastCall')?.level ?? 0,
    balance: mock?.balance ?? null,
    purchases: mock ? Object.keys(mock.done).length : 0,
    ledgers: Object.keys(localStorage).filter((k) => k.endsWith('_hints')).length,
    installed: !!window.__funtico.campaign?.hints,
  };
});

async function open(page, query, clear = true) {
  const url = `${BASE}/campaign.html?chapter=1&qa=1&${query}`;
  if (clear) {
    await page.goto(`${BASE}/version.txt`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await page.evaluate(() => localStorage.clear());
  }
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => !!window.__qa && !!window.__game, { timeout: 90_000, polling: 200 });
  await callQa(page, { do: 'newGame' });
}

/** Pide una pista desde el móvil de Dex. Devuelve la ventana si sale, o null si la pista llega sin preguntar. */
async function ask(page) {
  await page.evaluate(async () => {
    await window.__qa.openJournal('anon');
    document.getElementById('journal-call').click();
  });
  await sleep(200);
  await page.waitForFunction(() => {
    const d = document.getElementById('funtico-hint');
    return d ? d.dataset.state !== 'busy' : document.getElementById('journal-call')?.disabled === false;
  }, { timeout: 20_000, polling: 100 });
  return dialog(page);
}

async function press(page, id, clicks = 1) {
  const b = (await dialog(page))?.items.find((x) => x.id === id);
  if (!b) throw new Error(`no encuentro «${id}» en la ventana`);
  await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2, { count: clicks });
}
const closed = (page) => page.waitForFunction(() => !document.getElementById('funtico-hint') && document.getElementById('journal-call')?.disabled === false, { timeout: 20_000, polling: 100 });

async function shoot(page, tag) {
  for (const [w, h] of VIEWPORTS) {
    await page.setViewport({ width: w, height: h }); // sin isMobile/hasTouch: cambiarlos recarga la página
    await sleep(500);
    const d = await dialog(page);
    const bad = d ? [] : ['sin ventana'];
    for (const b of d?.items ?? []) {
      if (b.x < 0 || b.y < 0 || b.x + b.w > w + 0.5 || b.y + b.h > h + 0.5) bad.push(`${b.id} fuera (${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}×${Math.round(b.h)})`);
      if (b.over > 1) bad.push(`${b.id} desborda ${b.over}px`);
      if (b.button && (b.w < 44 || b.h < 44)) bad.push(`${b.id} botón de ${Math.round(b.w)}×${Math.round(b.h)}`);
      if (b.font < 14) bad.push(`${b.id} texto de ${b.font}px`);
      if (/\{|hint\./.test(b.text)) bad.push(`${b.id} sin traducir: ${b.text}`);
    }
    report.bounds[`${tag} ${w}x${h}`] = bad;
    want(!bad.length, `${tag} ${w}x${h}: ventana en su sitio${bad.length ? ` (${bad.join('; ')})` : ''}`);
    if (SHOTS) {
      const file = `${OUT}/${tag}-${w}x${h}.png`;
      await page.screenshot({ path: file });
      report.shots.push(file);
    }
  }
  await page.setViewport({ width: 1280, height: 720 });
  await sleep(300);
}

const browser = await launchBrowser({
  engine: 'chromium',
  puppeteerOpts: { headless: true, protocolTimeout: 600_000, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] },
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  page.on('pageerror', (err) => problems.push(`error de página: ${err.message.split('\n')[0]}`));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' && !IGNORE.some((re) => re.test(text))) problems.push(`console.error: ${text.slice(0, 200)}`);
  });
  page.on('request', (req) => { if (FUNTICO_HOST.test(req.url())) problems.push(`petición a Funtico: ${req.url()}`); });

  console.log('A. en, con saldo (precio 7, saldo 20)');
  const A = 'mock=1&hints=1&hintPrice=7&hintMax=2&hintBalance=20&lang=en';
  await open(page, A);
  want(await ask(page) === null, 'la primera pista sale sin ventana');
  let s = await state(page);
  want(s.hints === 1 && s.level === 1 && s.purchases === 0, `primera gratis (${JSON.stringify(s)})`);
  let d = await ask(page);
  want(d?.state === 'offer' && /7/.test(d.items.find((x) => x.id === 'hint-price')?.text) && /20/.test(d.items.find((x) => x.id === 'hint-balance')?.text), 'la segunda enseña precio y saldo');
  await shoot(page, 'offer-en');
  await press(page, 'hint-cancel');
  await closed(page);
  s = await state(page);
  want(s.hints === 1 && s.level === 1 && s.purchases === 0, `cancelar: ni pista ni cobro (${JSON.stringify(s)})`);
  await ask(page);
  await press(page, 'hint-buy', 2);
  await closed(page);
  s = await state(page);
  want(s.hints === 2 && s.level === 2 && s.purchases === 1 && s.balance === 13, `doble toque: una pista y un cobro (${JSON.stringify(s)})`);
  await ask(page);
  await page.evaluate(() => { window.__funtico.campaign.hints.shop.lose = true; });
  await press(page, 'hint-buy');
  await page.waitForFunction(() => document.getElementById('funtico-hint')?.dataset.state === 'retry', { timeout: 20_000, polling: 100 });
  s = await state(page);
  want(s.hints === 2 && s.level === 2, `respuesta perdida: sin pista (${JSON.stringify(s)})`);
  await shoot(page, 'retry-en');
  await open(page, A, false);
  // Sin autoguardado la escalera vuelve a empezar: las pistas ya dadas salen gratis hasta llegar a la pendiente
  d = null;
  for (let i = 0; i < 3 && !d; i++) d = await ask(page);
  want(d?.state === 'retry', `tras recargar, la primera ventana es la compra pendiente (${d?.state})`);
  await press(page, 'hint-buy');
  await closed(page);
  s = await state(page);
  want(s.level === 3 && s.purchases === 2 && s.balance === 6, `misma compra, cobrada una vez (${JSON.stringify(s)})`);

  console.log('B. es, tope de 1');
  await open(page, 'mock=1&hints=1&hintPrice=7&hintMax=1&hintBalance=20&lang=es');
  await ask(page);
  d = await ask(page);
  want(d?.state === 'offer', 'ventana de compra');
  await shoot(page, 'offer-es');
  await press(page, 'hint-buy');
  await closed(page);
  d = await ask(page);
  want(d?.state === 'cap' && !d.items.some((x) => x.id === 'hint-buy'), `tope: sin botón de comprar (${d?.state})`);
  await shoot(page, 'cap-es');
  await press(page, 'hint-cancel');
  await closed(page);
  s = await state(page);
  want(s.hints === 2 && s.purchases === 1 && s.balance === 13, `tope: ni pista ni cobro (${JSON.stringify(s)})`);

  console.log('C. ja, sin saldo');
  await open(page, 'mock=1&hints=1&hintPrice=7&hintBalance=3&lang=ja');
  await ask(page);
  d = await ask(page);
  want(d?.state === 'poor' && !d.items.some((x) => x.id === 'hint-buy'), `sin saldo: aviso sin comprar (${d?.state})`);
  await shoot(page, 'poor-ja');
  await press(page, 'hint-cancel');
  await closed(page);
  s = await state(page);
  want(s.hints === 1 && s.level === 1 && s.purchases === 0, `sin saldo: ni pista ni cobro (${JSON.stringify(s)})`);

  console.log('D. es, invitado');
  await open(page, 'mock=1&guest=1&hints=1&lang=es');
  want(await ask(page) === null, 'invitado: la primera, gratis');
  d = await ask(page);
  want(d?.state === 'guest' && !d.items.some((x) => x.id === 'hint-buy'), `invitado: no puede comprar (${d?.state})`);
  await shoot(page, 'guest-es');

  console.log('E. apagado');
  await open(page, 'mock=1&lang=en');
  want(await ask(page) === null && await ask(page) === null, 'dos pistas sin ventana');
  s = await state(page);
  want(!s.installed && s.ledgers === 0 && s.hints === 2 && s.level === 2, `apagado: como siempre (${JSON.stringify(s)})`);
} catch (e) {
  problems.push(`excepción: ${e?.stack?.split('\n').slice(0, 3).join(' | ') ?? e}`);
} finally {
  await browser.close();
}
report.ok = !problems.length;
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
console.log(report.ok ? `OK pistas F12.7 (salida en ${OUT})` : `FALLO (${problems.length}):\n- ${problems.join('\n- ')}`);
process.exit(report.ok ? 0 : 1);
