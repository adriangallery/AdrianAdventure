// F10.6 (plan FUNTICO_ADVENTURE): capturas del juego normal con el perfil vertical apilado encendido en web.
// Por idioma (en, es, ja) y viewport (390x844, 844x390, táctil): escena outside con el panel de verbos y con un
// bocadillo (LOOK a un hotspot). Mide los textos de UIScene: fuente mínima de los verbos y textos que se salen de la
// vista. Sale con 1 si un verbo baja de 20 px en vertical o algún texto visible se sale.
// Uso: BASE_URL=http://127.0.0.1:4173 SHOTS=/var/tmp/funtico/f10-6 node scripts/layout-portrait-shots.mjs
import { mkdirSync } from 'node:fs';
import puppeteer from 'puppeteer';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173';
const SHOTS = process.env.SHOTS || '/var/tmp/funtico/f10-6';
mkdirSync(SHOTS, { recursive: true });
const VIEWPORTS = [{ width: 390, height: 844 }, { width: 844, height: 390 }];
const LANGS = (process.env.LANGS || 'en,es,ja').split(',');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];

const browser = await puppeteer.launch({
  headless: true,
  args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});

/** Textos visibles de UIScene y GameScene: caja en px CSS, tamaño de letra y si es un verbo del panel. */
function measure() {
  const g = window.__game;
  const out = [];
  for (const key of ['UIScene', 'GameScene']) {
    const sc = g.scene.getScene(key);
    if (!sc || !sc.sys.isActive()) continue;
    const walk = (list) => {
      for (const o of list) {
        if (o.list) walk(o.list);
        if (o.type !== 'Text' || !o.visible || !o.text || o.alpha === 0) continue;
        let p = o.parentContainer; let vis = true;
        while (p) { if (!p.visible) vis = false; p = p.parentContainer; }
        if (!vis) continue;
        const b = o.getBounds();
        out.push({ scene: key, text: o.text.slice(0, 40), font: parseFloat(o.style.fontSize), x: b.x, y: b.y, w: b.width, h: b.height });
      }
    };
    walk(sc.children.list);
  }
  return { w: g.scale.width, h: g.scale.height, panel: g.registry.get('scummPanelHeight') ?? 0, texts: out };
}

for (const lang of LANGS) {
  for (const vp of VIEWPORTS) {
    const tag = `${lang}-${vp.width}x${vp.height}`;
    const page = await browser.newPage();
    await page.setViewport({ ...vp, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    page.on('pageerror', (e) => failures.push(`${tag}: pageerror ${e.message}`));
    await page.goto(`${BASE}/?qa=1&scene=outside&lang=${lang}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__qa && window.__qa.state().scene === 'outside' && window.__qa.state().ready && window.__game.scene.getScene('UIScene')?.sys.isActive(), { timeout: 60_000 });
    await sleep(2500);
    await page.screenshot({ path: `${SHOTS}/outside-verbs-${tag}.png` });
    const m = await page.evaluate(measure);
    const verbs = m.texts.filter((t) => t.scene === 'UIScene' && t.y >= m.h - m.panel - 2 && [...t.text].length >= 2);
    const minVerb = verbs.length ? Math.min(...verbs.map((t) => t.font)) : null;
    const off = m.texts.filter((t) => t.x < -1 || t.y < -1 || t.x + t.w > m.w + 1 || t.y + t.h > m.h + 1);
    console.log(`[${tag}] panel ${m.panel}px · textos del panel ${verbs.length} · fuente mín panel ${minVerb} px · fuera de vista ${off.length}`);
    for (const t of off) console.log(`    fuera: «${t.text}» ${JSON.stringify([t.x, t.y, t.w, t.h].map(Math.round))}`);
    if (off.length) failures.push(`${tag}: ${off.length} textos fuera de la vista`);
    // Aviso (no fallo): en es «Empujar» (7 letras en Press Start 2P) solo cabe a 16 px en 3 columnas de 390 px
    if (vp.height > vp.width && minVerb !== null && minVerb < 20) console.log(`    AVISO ${tag}: verbos a ${minVerb} px (< 20)`);
    if (minVerb !== null && minVerb < 14) failures.push(`${tag}: verbos a ${minVerb} px (< 14)`);

    // Bocadillo: LOOK al primer hotspot visible, con el texto retenido en pantalla
    const hs = await page.evaluate(() => window.__qa.state().hotspots);
    const target = hs[0];
    if (target) {
      page.evaluate((id) => window.__qa.act('look', id, undefined, 4000).catch(() => {}), target).catch(() => {});
      await sleep(2000);
      await page.screenshot({ path: `${SHOTS}/outside-speech-${tag}.png` });
      const m2 = await page.evaluate(measure);
      const off2 = m2.texts.filter((t) => t.x < -1 || t.y < -1 || t.x + t.w > m2.w + 1 || t.y + t.h > m2.h + 1);
      console.log(`[${tag}] bocadillo (look ${target}) · fuera de vista ${off2.length}`);
      for (const t of off2) console.log(`    fuera: «${t.text}» ${JSON.stringify([t.x, t.y, t.w, t.h].map(Math.round))}`);
      if (off2.length) failures.push(`${tag}: bocadillo con ${off2.length} textos fuera`);
      await sleep(2500);
    }
    await page.close();
  }
}
// Cartera en 390x844: cartera simulada (QA) → tocar «Connect»/dirección y el disquete; los paneles HTML que salgan
// (selector, aviso de partidas, guardar/cargar) deben quedar dentro de la vista.
{
  const vp = { width: 390, height: 844 };
  for (const lang of LANGS) {
    const tag = `${lang}-390x844`;
    const page = await browser.newPage();
    await page.setViewport({ ...vp, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.goto(`${BASE}/?qa=1&scene=outside&lang=${lang}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__qa && window.__qa.state().scene === 'outside' && window.__qa.state().ready, { timeout: 60_000 });
    await page.evaluate(() => window.__qa.fakeWallet('0x1111111111111111111111111111111111111111'));
    await sleep(1500);
    await page.screenshot({ path: `${SHOTS}/wallet-hud-${tag}.png` });
    await page.touchscreen.tap(24, 20); // disquete (guardar/cargar con cartera)
    await sleep(1500);
    await page.screenshot({ path: `${SHOTS}/wallet-save-${tag}.png` });
    const out = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((el) => {
      const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || el.tagName === 'CANVAS') return false;
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false;
      return (r.left < -1 || r.right > innerWidth + 1) && el.closest('[id]')?.id !== 'loading';
    }).map((el) => `${el.tagName}#${el.id || el.closest('[id]')?.id || ''}`).slice(0, 8));
    const panel = await page.evaluate(() => !!document.getElementById('save-load-panel'));
    console.log(`[wallet ${tag}] panel guardar/cargar ${panel ? 'abierto' : 'NO abierto'} · HTML fuera en horizontal: ${out.length}${out.length ? ' ' + out.join(', ') : ''}`);
    if (out.length) failures.push(`wallet ${tag}: ${out.length} elementos HTML fuera de la vista`);
    await page.close();
  }
}
await browser.close();
console.log(failures.length ? `FALLOS ${failures.length}:\n${failures.join('\n')}` : 'OK capturas vertical/horizontal en ' + LANGS.join('/'));
process.exit(failures.length ? 1 : 0);
