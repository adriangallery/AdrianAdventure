// F12.8 (plan FUNTICO_ADVENTURE): los disquetes de la mochila de Funtico en la Campaign, en el build funtico en modo
// simulado (`?mock=1&qa=1&floppies=N`; sin el parámetro, el interruptor está apagado). Expediente 3 (el sótano, con su CRT):
//   off   sin interruptor: ni lectura ni objeto                 0     encendido y sin disquetes: igual que off
//   1     el objeto y sus textos; el CRT apagado lo rechaza; con la caja abierta da SU secreto, sin tocar la historia; el
//         disquete de la historia se coge igual; guardar no lo escribe y recargar lo trae una vez
//   7     un solo objeto con «x7» (es, 390×844)                 0 otra vez: la partida sigue, sin él
//   fail / slow   la lectura falla o no contesta: se juega igual, con el aviso registrado
// Uso: ver campaign-rewards-e2e.mjs.  BASE_URL=http://127.0.0.1:4175 OUT=… node scripts/funtico/campaign-floppies-e2e.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '../lib/browser.mjs';
import { FUNTICO_HOST, IGNORE, callQa } from './lib/campaign-route.mjs';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const OUT = process.env.OUT || 'campaign-floppies-e2e';
const CASE = 3;
const BOX = 'floppy_box';
mkdirSync(OUT, { recursive: true });

const problems = [];
const report = { base: BASE, runs: {}, problems, ok: false };
const want = (cond, m) => { if (cond) console.log(`  ok ${m}`); else { problems.push(m); console.log(`  FALLO ${m}`); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const t0 = Date.now();
const browser = await launchBrowser({
  engine: 'chromium',
  puppeteerOpts: { headless: true, protocolTimeout: 180_000, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] },
});
let exitCode = 1;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  let warns = [];
  page.on('pageerror', (err) => problems.push(`error de página: ${err.message.split('\n')[0]}`));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' && !IGNORE.some((re) => re.test(text))) problems.push(`console.error: ${text.slice(0, 200)}`);
    if (/\[funtico\] mochila/.test(text)) warns.push(text);
  });
  page.on('request', (req) => { if (FUNTICO_HOST.test(req.url())) problems.push(`petición a Funtico: ${req.url()}`); });

  const read = () => page.evaluate((BOX) => {
    const st = window.__game.registry.get('gameState');
    const c = window.__funtico.campaign;
    return {
      scene: st.currentScene, flags: Object.keys(st.flags).filter((k) => st.flags[k]).sort(), resumed: c.resumed,
      inv: st.inventory.map((i) => i.id), box: st.inventory.filter((i) => i.id === BOX).map((i) => i.name),
      floppies: c.floppies ? c.floppies() : 'off', saved: localStorage.getItem(c.saveKey),
    };
  }, BOX);
  const settled = (n) => page.waitForFunction((n, BOX) => {
    const f = window.__funtico.campaign.floppies;
    const has = window.__game.registry.get('gameState').inventory.some((i) => i.id === BOX);
    return f ? f() === n && has === n > 0 : n === 'off';
  }, { timeout: 15_000, polling: 100 }, n, BOX);

  /** Abre el expediente y espera a que la apertura termine y la mochila esté resuelta. */
  async function open(name, query, n, fresh = true) {
    console.log(`${name}  (${Math.round((Date.now() - t0) / 1000)} s)`);
    warns = [];
    const q = `chapter=${CASE}&mock=1&qa=1${fresh ? '&fresh=1' : ''}${query}`;
    await page.goto(`${BASE}/campaign.html?${q}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await page.waitForFunction(() => !!window.__qa && !!window.__funtico?.metrics, { timeout: 90_000, polling: 100 });
    await callQa(page, { do: 'newGame' });
    await settled(n);
    return (report.runs[name] = await read());
  }
  /** Una acción de QA y lo que se dijo mientras corría (texto original, antes de traducir). */
  async function said(step) {
    await page.evaluate(() => {
      window.__said = [];
      const ui = window.__game.scene.getScene('UIScene');
      if (ui.__spy) return;
      ui.__spy = true;
      const emit = ui.events.emit;
      ui.events.emit = function (ev, ...a) { if (ev === 'say') window.__said.push(typeof a[0] === 'string' ? a[0] : JSON.stringify(a[0])); return emit.call(this, ev, ...a); };
    });
    await callQa(page, step);
    return page.evaluate(() => window.__said.join('\n'));
  }
  const setFlags = (f) => page.evaluate((f) => { Object.assign(window.__game.registry.get('gameState').flags, f); }, f);

  const floppyArt = new Set(); // F12.8b: qué archivo se carga para el disquete de la historia
  page.on('request', (r) => { const m = /[^/]*floppy_disk[^/?]*\.png/.exec(r.url()); if (m) floppyArt.add(`${/sprites\/items/.test(r.url()) ? 'juego' : 'propio'}:${m[0]}`); });

  // Progreso sembrado: expedientes 1 y 2 hechos (como campaign-chapter-e2e.mjs)
  await page.goto(`${BASE}/index.html?view=campaign&mock=1&qa=1&howto=0`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(() => window.__funtico?.campaign?.map?.ready() === true, { timeout: 60_000, polling: 100 });
  await page.evaluate((N) => {
    const u = JSON.parse(localStorage.getItem('adrian_adventure_funtico_user'));
    const cases = {};
    for (let k = 1; k < N; k++) cases[k] = { stars: 1, bestTimeS: 100, completions: 1 };
    localStorage.setItem(`adrian_adventure_funtico_campaign_${u.UserId}_progress`, JSON.stringify({ v: 1, cases, active: {} }));
  }, CASE);

  const off = await open('off', '', 'off');
  want(off.scene === 'basement' && off.box.length === 0, `apagado: sótano sin disquetes de mochila (${off.inv})`);

  const zero = await open('0', '&floppies=0', 0);
  want(same(zero.inv, off.inv) && same(zero.flags, off.flags), '0 disquetes: inventario y flags iguales que apagado');

  const one = await open('1', '&floppies=1', 1);
  want(same(one.inv, [...off.inv, BOX]) && same(one.flags, off.flags), `1 disquete: lo de siempre y uno más al final (${one.inv})`);
  want(same(one.box, ['Lab Floppy']), `1 disquete: se llama «${one.box}»`);
  const look = await said({ do: 'pick', verb: 'LOOK', item: BOX });
  want(/Funtico backpack/.test(look) && !/token|HOLDER|\$ZERO|NFT/.test(look), `LOOK: ${look}`);
  const dead = await said({ do: 'use', item: BOX, target: 'hs_main_computer' });
  want(/CRT is dead/.test(dead), `CRT sin corriente: ${dead}`);
  want(same((await read()).flags, off.flags), 'el rechazo no cambia ninguna flag');
  await callQa(page, { do: 'act', verb: 'PICK', target: 'hs_left_desk' });
  const both = await read();
  want(both.inv.includes('floppy_disk') && both.box.length === 1, `el disquete de la historia se coge igual (${both.inv})`);
  want(floppyArt.size > 0 && [...floppyArt].every((x) => x.startsWith('propio:')), `F12.8b: el disquete lleva el arte sin marca (${[...floppyArt]})`);
  // F12.8b: captura del inventario con el disquete y su texto pintado (el original dice «NFT»)
  await callQa(page, { do: 'pick', verb: 'LOOK', item: 'floppy_disk' });
  const painted = await page.evaluate(() => { const L = []; const walk = (o) => { if (o.text && o.visible) L.push(String(o.text)); (o.list ?? []).forEach(walk); }; window.__game.scene.getScene('UIScene').children.list.forEach(walk); return L.join('\n'); });
  want(!/\$ZERO|NFT|holder/i.test(painted), 'F12.8b: nada pintado con $ZERO, NFT ni holder');
  await page.screenshot({ path: `${OUT}/inventory-floppy-1280x720.png` });
  await setFlags({ crt_powered: true, computer_unlocked: true }); // la caja abierta, sin repetir sus puzles
  const before = await read();
  const secret = await said({ do: 'use', item: BOX, target: 'hs_main_computer' });
  want(/slide a floppy from the box/.test(secret), 'con la caja abierta: corre el secreto que el juego ya tenía');
  const after = await read();
  const added = after.flags.filter((f) => !before.flags.includes(f));
  want(same(added, ['adrian_message_found', 'floppy_basement_unlocked']), `el secreto solo pone sus flags (${added})`);
  want(same(after.inv, before.inv), 'no se gasta ni da objetos');
  await page.screenshot({ path: `${OUT}/one-1280x720.png` });
  const savedOk = await page.evaluate(() => {
    const gs = window.__game.scene.getScene('GameScene');
    return gs.saveSystem.saveToSlot(0, { ...window.__game.registry.get('gameState'), savedAt: Date.now() }, 'Basement').ok;
  });
  const saved = await read();
  want(savedOk && saved.saved.includes('floppy_disk') && !saved.saved.includes(`"${BOX}"`), 'guardado bien, con el de la historia y sin escribir el de la mochila');

  const again = await open('reanudar-1', '&floppies=1', 1, false);
  want(again.resumed === true && again.box.length === 1 && same([...again.inv].sort(), [...after.inv].sort()), `reanudar: ni se pierde ni se duplica (${again.inv})`);
  want(after.flags.every((f) => again.flags.includes(f)), 'reanudar: las flags siguen');

  await page.setViewport({ width: 390, height: 844 });
  const many = await open('reanudar-7', '&floppies=7&lang=es', 7, false);
  want(same(many.box, ['Disquetes del laboratorio x7']), `7 disquetes: un solo objeto «${many.box}»`);
  const lookN = await said({ do: 'pick', verb: 'LOOK', item: BOX });
  want(/^7 disquetes de mi mochila/.test(lookN), `LOOK (es): ${lookN}`);
  await page.screenshot({ path: `${OUT}/seven-es-390x844.png` });
  await page.setViewport({ width: 1280, height: 720 });

  const gone = await open('reanudar-0', '&floppies=0', 0, false);
  want(gone.resumed === true && gone.box.length === 0 && gone.inv.includes('floppy_disk'), `ya sin disquetes: la partida sigue con lo suyo (${gone.inv})`);

  for (const kind of ['fail', 'slow']) {
    const r = await open(kind, `&floppies=${kind}`, 0);
    want(same(r.inv, off.inv) && same(r.flags, off.flags), `${kind}: igual que sin disquetes`);
    want(warns.length === 1, `${kind}: registrado una vez (${warns})`);
  }
  report.ok = problems.length === 0;
  exitCode = report.ok ? 0 : 1;
} catch (err) {
  problems.push(String(err?.stack ?? err).split('\n').slice(0, 3).join(' | '));
} finally {
  report.seconds = Math.round((Date.now() - t0) / 1000);
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close().catch(() => {});
}
console.log(exitCode === 0 ? `OK (${report.seconds} s)` : `FALLOS (${problems.length}, ${report.seconds} s):\n- ${problems.join('\n- ')}`);
process.exit(exitCode);
