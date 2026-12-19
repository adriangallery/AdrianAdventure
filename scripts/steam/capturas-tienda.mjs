#!/usr/bin/env node
// S5b (plan STEAM): capturas de tienda de Steam, 1920x1080 reales del build steam (sin cartera ni textos web3).
// Sirve dist-steam en local, abre Chromium a 1920x1080 (deviceScaleFactor 1) y reutiliza la campana de
// qa/walkthrough.json (ruta-critica) con la API window.__qa para llegar a escenas avanzadas.
// Requiere el build de test:  VITE_STEAM_QA=1 npm run build:steam   (sin esa variable ?qa=1 no entra en Steam).
// La API de QA no pinta nada en pantalla; el idioma se fuerza con ?lang=en.
// Uso: node scripts/steam/capturas-tienda.mjs [--dir dist-steam] [--out docs/steam/tienda/capturas]
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const DIR = join(RAIZ, arg('dir', 'dist-steam'));
const OUT = join(RAIZ, arg('out', 'docs/steam/tienda/capturas'));
const RUTA = JSON.parse(readFileSync(join(RAIZ, 'qa/walkthrough.json'), 'utf8')).routes.find((r) => r.id === 'ruta-critica');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// despues del paso N de ruta-critica: dismissAll y captura. `pre` = accion de QA antes de la captura; `durante` = el paso N
// se lanza sin esperar y se captura a los `ms` (dialogo en curso).
const CAPTURAS = [
  { tras: 0, nombre: '01-outside-house' },
  { tras: 31, nombre: '02-lobby' },
  { durante: 36, ms: 2500, nombre: '03-dialogue-receptionist' },
  { tras: 49, pre: (q) => q.pick('USE', 'keycard'), nombre: '04-attic-inventory' },
  { tras: 59, nombre: '05-rooftop' },
  { tras: 77, nombre: '06-server-room' },
  { tras: 119, nombre: '07-recovery-pool' },
  { tras: 128, nombre: '08-memelab' },
];
// Descartadas tras mirarlas: la portada (la tagline dice «Web3 Adventure on Base»), el sotano (pantalla «NFT FLOOR PRICE»),
// clinic_exterior/interior (carteles HODL, «Mint-control», «not tokenized»), treatment_room (spoiler) y el epilogo (costuras de fondo).
const ULTIMO = Math.max(...CAPTURAS.map((c) => c.tras ?? c.durante));

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const srv = createServer((req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  let f = join(DIR, p);
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${srv.address().port}`;

const { default: puppeteer } = await import('puppeteer');
const browser = await puppeteer.launch({ headless: true, timeout: 180_000, protocolTimeout: 600_000, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
mkdirSync(OUT, { recursive: true });
try {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  await page.goto(`${BASE}/?qa=1&lang=en`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => !!window.__qa, { timeout: 90_000, polling: 250 });
  const foto = async (nombre) => {
    await sleep(1500);
    await page.screenshot({ path: join(OUT, `${nombre}.jpg`), type: 'jpeg', quality: 88 });
    console.log('captura', nombre);
  };
  const qa = (s) => page.evaluate(async (st) => {
    const q = window.__qa;
    switch (st.do) {
      case 'newGame': return q.newGame();
      case 'act': return q.act(st.verb, st.target, st.choices ?? [], st.holdTextMs ?? 0);
      case 'use': return q.use(st.item, st.target, st.choices ?? []);
      case 'give': return q.give(st.item, st.target, st.choices ?? []);
      case 'pick': return q.pick(st.verb, st.item);
      case 'combine': return q.combine(st.items[0], st.items[1]);
      case 'talk': return q.talk(st.npc, st.choices ?? []);
      case 'walk': return q.walk(st.x, st.y);
      case 'dismissAll': return q.dismissAll();
      case 'journal': return st.action === 'close' ? q.closeJournal() : q.openJournal(st.tab ?? 'goals');
      case 'callAnon': return q.callAnon();
      case 'state': return q.state();
      default: return q.state();
    }
  }, s);
  for (let i = 0; i <= ULTIMO; i++) {
    const s = RUTA.steps[i];
    if (s.do === 'resize' || s.do === 'wait') continue;
    const dur = CAPTURAS.find((c) => c.durante === i);
    if (dur) {
      const fin = qa(s).catch((e) => console.log('paso', i, e.message.split('\n')[0]));
      await sleep(dur.ms);
      await foto(dur.nombre);
      await fin;
    } else if (s.do === 'walk' && s.untilScene) {
      for (let k = 0; k < (s.tries ?? 3); k++) { const st = await qa(s); if (st.scene === s.untilScene) break; }
    } else {
      await qa(s).catch((e) => console.log('paso', i, s.do, e.message.split('\n')[0]));
    }
    for (const c of CAPTURAS.filter((x) => x.tras === i)) {
      await qa({ do: 'dismissAll' });
      if (c.pre) await page.evaluate(`(${c.pre.toString()})(window.__qa)`);
      await foto(c.nombre);
      if (c.pre) await qa({ do: 'dismissAll' });
    }
  }
} finally {
  await browser.close();
  srv.close();
}
