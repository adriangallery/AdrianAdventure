// F10.3 (plan FUNTICO_ADVENTURE): pregunta de idioma al empezar en el juego normal (src/ui/LanguagePrompt.ts), en
// Chrome headless con viewport de móvil 390x844 y 844x390. Por viewport:
//   1. primer arranque con navegador es-ES (almacén vacío) → sale la pregunta con EN preseleccionado (13-dic: inglés por defecto);
//   2. tocar «Español» → se guarda (`adrian_adventure_lang`) y la portada sale en español (botón «Nueva partida»);
//      «Nueva partida» abre el aviso de sonido traducido con su botón «Enable Sound» (A4.9) de siempre;
//   3. recarga → no pregunta;
//   4. `?lang=ja` en un almacén vacío → no pregunta y la portada sale en japonés;
//   5. primer arranque con navegador ja-JP → EN preseleccionado igualmente; elegir 日本語 → portada en japonés.
// Puppeteer marca `navigator.webdriver`, con el que la pregunta no sale (para no tocar los demás e2e): aquí se fuerza
// con `?langprompt=1`. Capturas en $SHOTS (por defecto /var/tmp/funtico/f10-3).
// Uso: BASE_URL=http://127.0.0.1:4173 node scripts/lang-prompt-e2e.mjs
import { mkdirSync } from 'node:fs';
import puppeteer from 'puppeteer';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173';
const SHOTS = process.env.SHOTS || '/var/tmp/funtico/f10-3';
mkdirSync(SHOTS, { recursive: true });
const VIEWPORTS = [{ width: 390, height: 844 }, { width: 844, height: 390 }];
const failures = [];
const fail = (m) => { failures.push(m); console.log(`  ✖ ${m}`); };
const ok = (m) => console.log(`  ✓ ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  headless: true,
  args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});

/** Página nueva en un contexto limpio con los idiomas del navegador `langs`. */
async function freshPage(vp, langs) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ ...vp, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await page.evaluateOnNewDocument((l) => {
    Object.defineProperty(navigator, 'language', { get: () => l[0] });
    Object.defineProperty(navigator, 'languages', { get: () => l });
  }, langs);
  page.on('pageerror', (e) => console.log(`  (pageerror) ${e.message}`));
  return { ctx, page };
}

/** Espera la portada montada y devuelve el texto del botón «New Game». */
async function menuText(page) {
  await page.waitForFunction(() => {
    const s = window.__game?.scene?.getScene?.('MenuScene');
    return !!s?.children?.list?.find((o) => o.name === 'menu-btn-new-game');
  }, { timeout: 60000, polling: 250 });
  return page.evaluate(() => window.__game.scene.getScene('MenuScene').children.list.find((o) => o.name === 'menu-btn-new-game').text);
}

const promptShown = (page) => page.evaluate(() => {
  const o = document.getElementById('lang-prompt-overlay');
  return !!o && o.style.opacity !== '0';
});

for (const vp of VIEWPORTS) {
  const tag = `${vp.width}x${vp.height}`;
  console.log(`\n== ${tag} ==`);

  // 1-3: navegador en español
  {
    const { ctx, page } = await freshPage(vp, ['es-ES', 'es']);
    await page.goto(`${BASE}/?langprompt=1`, { waitUntil: 'domcontentloaded' });
    try {
      await page.waitForSelector('#lang-prompt-overlay button[data-lang]', { timeout: 60000 });
      const btns = await page.$$eval('#lang-prompt-overlay button[data-lang]', (bs) => bs.map((b) => {
        const r = b.getBoundingClientRect();
        return { lang: b.dataset.lang, pressed: b.getAttribute('aria-pressed'), text: b.textContent, w: r.width, h: r.height, x: r.x, y: r.y, b: r.bottom, rt: r.right };
      }));
      const es = btns.find((b) => b.lang === 'es');
      if (btns.map((b) => b.lang).join() !== 'en,es,ja') fail(`opciones ${btns.map((b) => b.lang).join()}`);
      else ok('pregunta con EN / ES / 日本語');
      const en = btns.find((b) => b.lang === 'en');
      if (en?.pressed === 'true' && es?.pressed === 'false' && btns.filter((b) => b.pressed === 'true').length === 1) ok('EN preseleccionado con navegador es');
      else fail(`preseleccionado: ${JSON.stringify(btns.map((b) => [b.lang, b.pressed]))}`);
      const small = btns.filter((b) => b.h < 44);
      if (small.length) fail(`botones de menos de 44 px: ${small.map((b) => `${b.lang} ${b.h}`).join(', ')}`); else ok('botones >= 44 px');
      const out = btns.filter((b) => b.x < 0 || b.y < 0 || b.rt > vp.width || b.b > vp.height);
      if (out.length) fail(`botones fuera de pantalla: ${out.map((b) => b.lang).join()}`); else ok('cabe en pantalla');
      await sleep(600); // fuente japonesa
      await page.screenshot({ path: `${SHOTS}/prompt-es-${tag}.png` });

      await page.tap('#lang-prompt-overlay button[data-lang="es"]');
      await page.waitForFunction(() => !document.getElementById('lang-prompt-overlay'), { timeout: 5000 });
      const stored = await page.evaluate(() => localStorage.getItem('adrian_adventure_lang'));
      if (stored === 'es') ok('idioma guardado: es'); else fail(`guardado: ${stored}`);
      await page.waitForFunction(() => window.__game.scene.getScene('MenuScene').children.list.find((o) => o.name === 'menu-btn-new-game')?.text === '[ Nueva partida ]', { timeout: 10000 }).catch(() => {});
      const t = await menuText(page);
      if (t === '[ Nueva partida ]') ok(`portada en español: ${t}`); else fail(`portada tras elegir ES: ${t}`);
      await sleep(400);
      await page.screenshot({ path: `${SHOTS}/menu-es-${tag}.png` });

      // «Nueva partida» → aviso de sonido traducido; «Enable Sound» sigue siendo el gesto que desbloquea el audio
      await page.evaluate(() => window.__game.scene.getScene('MenuScene').children.list.find((o) => o.name === 'menu-btn-new-game').emit('pointerdown'));
      await page.waitForSelector('#audio-prompt-overlay button[data-action="enable-sound"]', { timeout: 5000 });
      const snd = await page.$eval('#audio-prompt-overlay button[data-action="enable-sound"]', (b) => b.textContent.trim());
      if (snd === 'Activar sonido') ok(`aviso de sonido en español: ${snd}`); else fail(`aviso de sonido: ${snd}`);
      await page.screenshot({ path: `${SHOTS}/sound-es-${tag}.png` });
      await page.tap('#audio-prompt-overlay button[data-action="enable-sound"]');
      await page.waitForFunction(() => window.__game.scene.isActive('PreloadScene') || window.__game.scene.isActive('GameScene'), { timeout: 15000 })
        .then(() => ok('Enable Sound arranca la partida'), () => fail('Enable Sound no arrancó la partida'));

      await page.goto(`${BASE}/?langprompt=1`, { waitUntil: 'domcontentloaded' });
      const t2 = await menuText(page);
      await sleep(1500);
      if (await promptShown(page)) fail('tras recargar vuelve a preguntar'); else ok(`recarga: no pregunta (${t2})`);
    } catch (e) {
      fail(`flujo es: ${e.message}`);
    }
    await ctx.close();
  }

  // 4: ?lang=ja con almacén vacío → no pregunta
  {
    const { ctx, page } = await freshPage(vp, ['es-ES']);
    await page.goto(`${BASE}/?lang=ja&langprompt=1`, { waitUntil: 'domcontentloaded' });
    try {
      const t = await menuText(page);
      await sleep(1500);
      if (await promptShown(page)) fail('?lang=ja pregunta'); else ok('?lang=ja: no pregunta');
      if (t === '[ はじめから ]') ok(`portada en japonés: ${t}`); else fail(`portada con ?lang=ja: ${t}`);
    } catch (e) { fail(`flujo ?lang=ja: ${e.message}`); }
    await ctx.close();
  }

  // 5: navegador japonés → EN preseleccionado igualmente; elegir 日本語
  {
    const { ctx, page } = await freshPage(vp, ['ja-JP']);
    await page.goto(`${BASE}/?langprompt=1`, { waitUntil: 'domcontentloaded' });
    try {
      await page.waitForSelector('#lang-prompt-overlay button[data-lang="en"][aria-pressed="true"]', { timeout: 60000 });
      ok('ja-JP: English preseleccionado (inglés por defecto)');
      await sleep(600);
      await page.screenshot({ path: `${SHOTS}/prompt-ja-${tag}.png` });
      await page.tap('#lang-prompt-overlay button[data-lang="ja"]');
      await page.waitForFunction(() => !document.getElementById('lang-prompt-overlay'), { timeout: 5000 });
      await page.waitForFunction(() => window.__game.scene.getScene('MenuScene').children.list.find((o) => o.name === 'menu-btn-new-game')?.text === '[ はじめから ]', { timeout: 10000 }).catch(() => {});
      const t = await menuText(page);
      if (t === '[ はじめから ]') ok(`portada en japonés: ${t}`); else fail(`portada tras elegir ja: ${t}`);
      await sleep(400);
      await page.screenshot({ path: `${SHOTS}/menu-ja-${tag}.png` });
    } catch (e) { fail(`flujo ja: ${e.message}`); }
    await ctx.close();
  }
}

await browser.close();
console.log(failures.length ? `\nlang-prompt-e2e: ${failures.length} fallos` : '\nlang-prompt-e2e: todo bien');
process.exit(failures.length ? 1 : 0);
