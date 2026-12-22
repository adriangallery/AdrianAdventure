// F12.8b (plan FUNTICO_ADVENTURE): en el build Funtico, $ZERO y los NFT (y su jerga) solo salen en los créditos. Pasa
// todo lo que se pinta (catálogo de la aventura, escenas, Triage y UI de Funtico) por src/funtico/i18n/clean.json, en los
// tres idiomas, y falla si queda una palabra prohibida fuera de la lista de excepciones.  npm run test:funtico
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { adventureKey, makeAdventureLocalizer } from '../src/i18n/adventureCore.ts';
import * as L from '../src/platform/Localize.ts';

const text = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const read = (f) => JSON.parse(text(f));
const LANGS = ['en', 'es', 'ja'];
const CLEAN = read('src/funtico/i18n/clean.json').strings;
const ADV = Object.fromEntries(LANGS.map((l) => [l, read(`src/i18n/adventure/${l}.json`).strings]));
const TRI = { es: read('src/funtico/i18n/triage/es.json').strings, ja: read('src/funtico/i18n/triage/ja.json').strings };
const SCENES = readdirSync(new URL('../assets/scenes', import.meta.url)).map((s) => [s, read(`assets/scenes/${s}/scene.json`)]);

/** Lo prohibido y sus traducciones («キーホルダー» es un llavero, no un holder). */
const BAD = /\$ZERO|AdrianZERO|NFT|holder|\bminted\b|on-?chain|mintead|minteé|(?<!キー)ホルダー|オンチェーン|ミント(?:した|され|完了)/i;

const CREDITS = 'créditos: el único sitio permitido';
const WALLET = 'avisos y paneles de cartera: con WEB3_ENABLED apagado no se crean';
const DESC = 'descripción o alias interno de logro: ninguna pantalla lo pinta';
const GATED = 'rama que exige cartera (web3Require / ifWalletConnected / ifSteam / gate): comprobado abajo que no hay otra';
/** Excepciones por texto inglés → motivo. Una que ya no haga falta también falla. */
const EXCEPT = {
  'The $ZERO Community': CREDITS,
  "and still can't tell you what $ZERO is worth.": CREDITS,
  'BE REAL | BE $ZERO': CREDITS,
  'Minted successfully!': WALLET,
  'Achievement minted on-chain!': WALLET,
  'holder console · read-only': WALLET,
  'SYSADMIN NOTE (holders only)': WALLET,
  'NETWORK SULKING. Showing what the rig cached. Your $ZERO is fine. The Wi-Fi is not.': WALLET,
  'Connect wallet to see NFTs': WALLET,
  'Used the holder-only shortcut to the basement': DESC,
  '1000+ $ZERO — the Mining Rig opened the real TraitLab dashboard (and its sysadmin note)': DESC,
  'AdrianZERO or AdrianPunks holder — saw the real lobby poster or the ZERO WAS HERE graffiti': DESC,
  'AdrianZERO holder reward — received the VIP floppy': DESC,
  'HOLDER REWARD: VIP Floppy Disc': DESC,
  'VIP ACCESS — Found the holder-only shortcut to the basement': DESC,
  "'TO THE MOON!' A rocket poster for AdrianZERO holders. Pixel-perfect exhaust. Somebody cared.": GATED,
  "'BE REAL. BE ADRIAN.' The AdrianPunks manifesto, in full. Holders see the whole poster. Lucky me.": GATED,
  "A torn poster. Most of it's gone. Holders see the real thing. I see a corner and a staple.": GATED,
  "I peel back the torn corner. There's art under there, holders only. Even posters have bouncers now.": GATED,
  'HOLDER: Wall Reader — the building recognised your wallet': GATED,
  'HOLDER: TraitLab Insider — the rig read your real wallet': GATED,
  'The rig recognizes my $ZERO balance! It shows me the secret TraitLab dashboard.': GATED,
};

const own = (en, l) => CLEAN[en]?.[l] ?? null;
const painted = (en, l) => own(en, l) ?? (l === 'en' ? en : ADV[l][adventureKey(en)] ?? en);

/** Textos de una escena que se pueden alcanzar sin cartera (los campos que no se pintan, fuera). */
const NOT_PAINTED = new Set(['flag', 'setFlag', 'id', 'key', 'contract', 'steam', 'steamText', '_doc', 'keepAfterPick', 'sprite', 'when', 'next']);
function* reachable(v, key = '') {
  if (typeof v === 'string') { yield v; return; }
  if (Array.isArray(v)) { for (const x of v) yield* reachable(x, key); return; }
  if (!v || typeof v !== 'object') return;
  if (key === 'sceneItems' && v.gate) return; // objeto de escena con cartera
  for (const [k, x] of Object.entries(v)) {
    if (NOT_PAINTED.has(k) || k.startsWith('_')) continue;
    if (k === 'then' && ['web3Require', 'ifWalletConnected', 'ifSteam'].includes(v.op)) continue;
    yield* reachable(x, k);
  }
}
const sceneTexts = new Set(SCENES.flatMap(([, s]) => [...reachable(s)]));

test('Campaign: ningún texto pintado lleva $ZERO, NFT ni su jerga, salvo las excepciones (en, es, ja)', () => {
  const configs = ['global', 'fail-responses'].flatMap((f) => [...reachable(read(`assets/config/${f}.json`))]);
  const panel = [...text('src/ui/BadgePanel.ts').matchAll(/label: '([^']+)'/g)].map((m) => m[1].replace('\\u2605', '★'));
  assert.ok(panel.length >= 3);
  const bad = [];
  const used = new Set();
  for (const en of new Set([...Object.values(ADV.en), ...sceneTexts, ...configs, ...panel])) {
    for (const l of LANGS) {
      const s = painted(en, l);
      if (!BAD.test(s)) continue;
      if (Object.hasOwn(EXCEPT, en)) used.add(en);
      else bad.push(`${l}: ${s}`);
    }
  }
  assert.deepEqual(bad, []);
  assert.deepEqual(Object.keys(EXCEPT).filter((k) => !used.has(k)), [], 'excepciones que ya no hacen falta');
});

test('las excepciones «con cartera» no se alcanzan por ninguna otra rama', () => {
  for (const [en, why] of Object.entries(EXCEPT)) if (why === GATED) assert.ok(!sceneTexts.has(en), en);
});

test('Triage y la UI de Funtico: igual, en los tres idiomas', () => {
  const bad = [];
  const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => (k === 'key' || k === 'file' ? [] : strings(x))) : []);
  for (const en of new Set(strings(read('src/funtico/triage/catalog.json')))) {
    for (const l of LANGS) {
      const s = own(en, l) ?? TRI[l]?.[en] ?? en;
      if (BAD.test(s)) bad.push(`${l}: ${s}`);
    }
  }
  for (const f of readdirSync(new URL('../src/funtico/i18n/locales', import.meta.url)).filter((x) => x.endsWith('.json'))) {
    for (const s of strings(read(`src/funtico/i18n/locales/${f}`))) if (BAD.test(s)) bad.push(`${f}: ${s}`);
  }
  assert.deepEqual(bad, []);
});

test('la tabla: cada clave existe en el juego, completa y no más larga que lo que sustituye', () => {
  const known = new Set([...Object.values(ADV.en), ...sceneTexts, '★ HOLDER EXCLUSIVE']);
  for (const [en, row] of Object.entries(CLEAN)) {
    assert.ok(known.has(en), `clave huérfana: ${en}`);
    for (const l of LANGS) assert.ok(row[l], `${l}: ${en}`);
    assert.ok(row.en.length <= en.length + 8, `más larga: ${row.en}`);
  }
});

test('gancho: apagado no cambia nada; encendido manda sobre el traductor; si falla, el texto del juego', () => {
  const en = 'Trust is earned, not minted.';
  assert.equal(L.localize(en, 'title'), en);
  assert.equal(L.overrideText(en), null);
  assert.equal(L.overrideAsset('a.png'), 'a.png');
  try {
    L.setLocalize(makeAdventureLocalizer(ADV.es));
    L.setContentOverride({ text: (s) => own(s, 'es'), asset: (p) => (p === 'a.png' ? 'b.png' : null) });
    assert.equal(L.localize(en, 'title'), CLEAN[en].es);
    assert.equal(L.localize('Got it', 'ui'), ADV.es[adventureKey('Got it')]);
    assert.equal(L.overrideAsset('a.png'), 'b.png');
    assert.equal(L.overrideAsset('c.png'), 'c.png');
    L.setContentOverride({ text: () => { throw new Error('x'); }, asset: () => { throw new Error('x'); } });
    assert.equal(L.overrideText(en), null);
    assert.equal(L.overrideAsset('a.png'), 'a.png');
  } finally {
    L.setContentOverride(null);
    L.setLocalize(null);
  }
});

test('enganche: las dos páginas lo instalan, la voz de lo sustituido calla y las opciones de cartera no salen', () => {
  for (const f of ['main', 'campaignMain']) assert.match(text(`src/funtico/${f}.ts`), /^ {2}installCleanContent\(\);/m, f);
  assert.match(text('src/systems/VoiceSystem.ts'), /startLine\([^)]*\): void \{\s*if \(overrideText\(text\) !== null\) return;/);
  assert.match(text('src/funtico/TriageScene.ts'), /cleanText\(st\.phrase \?\? ''\) === null \? st\.voice/);
  assert.match(text('src/scenes/UIScene.ts'), /hideIfLocked: \(IS_FUNTICO && !!c\.gate\) \|\| c\.hideIfLocked/);
  assert.match(text('src/ui/BadgePanel.ts'), /OPENSEA_BASE = IS_STEAM_BUILD \|\| IS_FUNTICO \? ''/);
});

test('los ítems con «$ZERO» o «$Z» en el arte tienen sustituto en la tabla, del mismo tamaño', () => {
  const src = text('src/funtico/cleanContent.ts');
  const size = (f) => { const b = readFileSync(new URL(`../${f}`, import.meta.url)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  for (const n of ['floppy_disk', 'golden_token', 'marked_map', 'printout']) {
    const v = src.match(new RegExp(`'assets/sprites/items/${n}\\.png': (\\w+),`))?.[1];
    assert.ok(v, `sin sustituto: ${n}`);
    assert.ok(src.includes(`import ${v} from './art/${n}.png';`), `import: ${n}`);
    assert.deepEqual(size(`src/funtico/art/${n}.png`), size(`assets/sprites/items/${n}.png`), n);
  }
});

test('showDashboard: en Funtico ninguna rama abre el panel (cifras de $ZERO y lectura de Base) y el script sigue', async () => {
  // mismo `define` que pone vite con --mode funtico; el motor lo lee al cargarse
  globalThis.__IS_FUNTICO__ = true;
  const { ScriptEngine } = await import('../src/systems/ScriptEngine.ts');
  const branches = [];
  const find = (v) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v) && v.some((x) => x?.op === 'showDashboard')) branches.push(v);
    Object.values(v).forEach(find);
  };
  SCENES.forEach(([, s]) => find(s));
  assert.equal(branches.length, 4, 'rig: cartera y Steam; Founder Mode: primera vez y repetida');
  for (const ops of branches) {
    for (const seen of [false, true]) {
      let opened = 0;
      const said = [];
      let state = { flags: { rig_dashboard_seen: seen }, inventory: [], visited: [], achievements: [] };
      const ctx = {
        getState: () => state,
        setState: (f) => { state = f(state); },
        say: async (t) => { said.push(t); },
        sayOnScreen: async (r) => { said.push(r.text); },
        removeItem: () => {},
        showAchievement: () => {},
        showToast: () => {},
        playSound: () => {},
        showDashboard: async () => { opened++; },
      };
      await new ScriptEngine(ctx).execute(ops.map((o) => (o.op === 'wait' ? { ...o, ms: 0 } : o)));
      assert.equal(opened, 0, JSON.stringify(ops[0]));
      assert.ok(said.length >= 1, `silencio: ${JSON.stringify(ops[0])}`);
    }
  }
  // el motor es la única puerta: el panel y sus lecturas solo se usan dentro del gancho `showDashboard`
  const scene = text('src/scenes/GameScene.ts');
  const hook = scene.slice(scene.indexOf('showDashboard: async'), scene.indexOf('sayOnScreen: (req)'));
  for (const use of ['new DashboardPanel(', 'loadDashboard()', 'loadFounderStats()']) {
    assert.equal(scene.split(use).length, 2, use);
    assert.ok(hook.includes(use), use);
  }
});
