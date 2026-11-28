// P1 (plan FUNTICO_ADVENTURE): el sonido de Campaign en móvil. La página de un expediente (campaign.html?chapter=1) entra
// sin MenuScene (que es donde el juego normal desbloquea el audio con «Enable Sound»): el primer toque tiene que
// desbloquearlo (src/funtico/audioUnlock.ts). En 390x844 con emulación táctil y SIN `--autoplay-policy=…` (la política
// de autoplay de serie: el AudioContext solo arranca dentro de un gesto):
//   1. sin nada guardado: antes del toque el gestor NO está desbloqueado (y el contexto no corre, si el navegador aplica
//      la política); tras UN toque real, AudioContext `running`, gestor desbloqueado y sin silencio;
//   2. con silencio guardado (`adrian_adventure_muted` = 'true'): tras el toque sigue en silencio (gestor y Phaser).
// Uso: BASE_URL=http://127.0.0.1:4175 node scripts/funtico/campaign-audio-e2e.mjs [--browser webkit]
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { engineFromArgs, launchBrowser } from '../lib/browser.mjs';

const { engine, viewport } = engineFromArgs([...process.argv.slice(2)]);
const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4175').replace(/\/+$/, '');
const OUT = process.env.OUT || 'campaign-audio-e2e';
mkdirSync(OUT, { recursive: true });
const problems = [];
const warnings = [];
const report = { base: BASE, engine, cases: {}, problems, warnings, ok: false };
const fail = (m) => { problems.push(m); console.log(`  FALLO ${m}`); };
const pass = (m) => console.log(`  ok ${m}`);
const want = (cond, m) => (cond ? pass(m) : fail(m));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const audioState = (page) => page.evaluate(() => {
  const g = window.__game;
  const mm = g?.registry.get('musicManager');
  const hook = window.__funtico?.campaign?.audio;
  return {
    context: g?.sound?.context?.state ?? null,
    unlocked: mm ? mm.isUnlockedThisSession() : null,
    muted: mm ? mm.isMuted() : null,
    phaserMute: g?.sound?.mute ?? null,
    hook: typeof hook === 'function' ? hook() : null,
    notice: !!document.getElementById('tap-enable-sound'),
  };
});

async function runCase(browser, name, stored) {
  console.log(`— ${name} —`);
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (err) => fail(`[${name}] error de página: ${err.message.split('\n')[0]}`));
  await page.setViewport({ width: viewport.width, height: viewport.height, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  // El almacenamiento del origen antes de abrir el expediente
  await page.goto(`${BASE}/version.txt`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.evaluate((s) => { localStorage.clear(); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, stored);
  await page.goto(`${BASE}/campaign.html?chapter=1`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.waitForFunction(() => {
    const g = window.__game;
    return !!g?.registry.get('musicManager') && g.scene.isActive('GameScene') && !g.scene.isActive('PreloadScene')
      && typeof window.__funtico?.campaign?.audio === 'function';
  }, { timeout: 120_000, polling: 250 });
  await sleep(1500);
  const before = await audioState(page);
  want(before.unlocked === false, `[${name}] antes del toque el gestor no está desbloqueado (unlockedThisSession ${before.unlocked})`);
  if (before.context === 'running') warnings.push(`[${name}] el navegador ya tenía el contexto en marcha antes del toque (no aplica la política de autoplay)`);
  else pass(`[${name}] antes del toque el AudioContext no corre (${before.context})`);
  // UN toque real en la escena (zona de arriba: anda Dex, nada más)
  await page.touchscreen.tap(Math.round(viewport.width / 2), Math.round(viewport.height * 0.3));
  await page.waitForFunction(() => window.__game.sound.context.state === 'running', { timeout: 5000, polling: 100 }).catch(() => {});
  await sleep(1800);
  const after = await audioState(page);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  want(after.context === 'running', `[${name}] tras un toque el AudioContext está running (${after.context})`);
  want(after.unlocked === true, `[${name}] tras un toque el gestor está desbloqueado`);
  want(after.hook?.gestures >= 1, `[${name}] el desbloqueo vio el gesto (${after.hook?.gestures})`);
  want(!after.notice, `[${name}] sin aviso «Tap to enable sound»`);
  report.cases[name] = { stored, before, after };
  await ctx.close();
  return after;
}

const browser = await launchBrowser({
  engine,
  viewport,
  // Nunca no-user-gesture-required: la política que exige gesto, explícita (Chrome headless sin el flag deja arrancar el
  // AudioContext sin gesto y el «antes» no probaría nada)
  puppeteerOpts: { headless: true, protocolTimeout: 300_000, args: ['--no-sandbox', '--disable-3d-apis', '--disable-webgl', '--autoplay-policy=user-gesture-required'] },
});
let exitCode = 1;
try {
  const a = await runCase(browser, 'sonido', {});
  want(a.muted === false && a.phaserMute === false, `[sonido] sin silencio guardado suena (gestor muted ${a.muted}, Phaser mute ${a.phaserMute})`);
  const b = await runCase(browser, 'silencio', { adrian_adventure_muted: 'true' });
  want(b.muted === true && b.phaserMute === true, `[silencio] con silencio guardado sigue en silencio (gestor muted ${b.muted}, Phaser mute ${b.phaserMute})`);
  report.ok = problems.length === 0;
  exitCode = report.ok ? 0 : 1;
} catch (err) {
  fail(`fallo del runner: ${String(err.message ?? err).split('\n')[0]}`);
} finally {
  writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
for (const w of warnings) console.log(`aviso: ${w}`);
console.log(exitCode === 0 ? 'OK' : `FALLO (${problems.length})`);
process.exit(exitCode);
