// F6.2 (plan FUNTICO_ADVENTURE): capturas 1920x1080 del build funtico real (?mock=1) para la galería de Funtico.
// Lobby, How to play, Triage en juego, mapa/escena de Campaign. Cada captura va en su try: si una falla, siguen las demás.
// Uso (Chrome es trabajo pesado): turno-pesado -n FUNTICO_ADVENTURE -- node scripts/funtico/assets/capturas_pagina.mjs
// Variables: BASE_URL (por defecto https://funtico-adventure.adrianzero.com), SHOTS (por defecto /var/tmp/funtico/f6-2/shots).
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer';

const BASE = process.env.BASE_URL || 'https://funtico-adventure.adrianzero.com';
const SHOTS = process.env.SHOTS || '/var/tmp/funtico/f6-2/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await mkdir(SHOTS, { recursive: true });

const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const menuB = () => window.__funtico?.menu?.uiBounds() ?? [];
const screenB = () => window.__funtico?.screen?.uiBounds() ?? [];

async function tap(page, getter, id) {
  const b = (await page.evaluate(getter)).find((x) => x.id === id);
  if (!b) throw new Error(`no encuentro «${id}»`);
  await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(300);
}
const onLobby = (page) => page.waitForFunction(() => window.__funtico?.menu?.scene?.sys.isActive() && !window.__funtico?.screen, { timeout: 30000, polling: 200 });
const shot = (page, n) => page.screenshot({ path: path.join(SHOTS, `${n}.png`) }).then(() => console.log('ok', n));

async function fresh(howtoSeen = true) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  if (howtoSeen) await page.evaluateOnNewDocument(() => { try { localStorage.setItem('adrian_adventure_funtico_howto_seen', '1'); } catch { /* */ } });
  await page.goto(`${BASE}/?mock=1`, { waitUntil: 'networkidle2', timeout: 60000 });
  return { ctx, page };
}

async function paso(nombre, fn) {
  try { await fn(); } catch (e) { console.log('FALLA', nombre, e.message); }
}

await paso('lobby', async () => {
  const { ctx, page } = await fresh();
  await onLobby(page); await sleep(1500); await shot(page, '01-lobby'); await ctx.close();
});
await paso('howto', async () => {
  const { ctx, page } = await fresh(false);
  await page.waitForFunction(() => window.__funtico?.screen?.name === 'howto', { timeout: 30000, polling: 200 });
  await sleep(1500); await shot(page, '02-howto'); await ctx.close();
});
await paso('triage', async () => {
  const { ctx, page } = await fresh();
  await onLobby(page);
  await tap(page, menuB, 'card-triage'); await tap(page, menuB, 'play');
  await page.waitForFunction(() => window.__funtico.game.scene.isActive('TriageScene'), { timeout: 30000, polling: 200 });
  await sleep(5000); await shot(page, '03-triage');
  await sleep(20000); await shot(page, '04-triage-b');
  await ctx.close();
});
await paso('campaign', async () => {
  const { ctx, page } = await fresh();
  await onLobby(page);
  await tap(page, menuB, 'card-campaign'); await sleep(500); await tap(page, menuB, 'play');
  await sleep(6000); await shot(page, '05-campaign');
  const ids = await page.evaluate(() => [...(window.__funtico?.menu?.uiBounds?.() ?? []), ...(window.__funtico?.screen?.uiBounds?.() ?? [])].map((b) => b.id));
  console.log('ids campaign:', ids.join(','));
  await ctx.close();
});
await paso('hof', async () => {
  const { ctx, page } = await fresh();
  await onLobby(page);
  await tap(page, menuB, 'bar-hof'); await sleep(2500); await shot(page, '06-hall-of-fame'); await ctx.close();
});
await browser.close();
void screenB;
