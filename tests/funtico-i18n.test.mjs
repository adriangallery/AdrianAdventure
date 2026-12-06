// F5.1a (plan FUNTICO_ADVENTURE): idiomas del build Funtico. Diccionarios en/es/ja con las mismas claves y sin vacíos,
// detección por navigator.language, `?lang=`, persistencia, parámetros y el inglés idéntico a los textos de antes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as I from '../src/i18n/core.ts';
import { starRuleLines } from '../src/funtico/campaign/stars.ts';

const load = (l) => JSON.parse(readFileSync(new URL(`../src/funtico/i18n/locales/${l}.json`, import.meta.url), 'utf8'));
const D = { en: load('en'), es: load('es'), ja: load('ja') };
I.installDicts(D);

function mem() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, m };
}

// Cadenas de la UI de src/funtico/** antes de F5.1 (copiadas de las escenas): `t()` en inglés debe dar esto tal cual
// (los e2e leen los textos). Las únicas claves nuevas son las de la pantalla de idioma (lang.*).
const BEFORE_EN = {
  "mode.triage": "TRIAGE",
  "mode.triage.sub": "PRACTICE",
  "mode.campaign": "CAMPAIGN",
  "mode.campaign.sub": "CASE FILES",
  "lobby.howto": "? HOW TO PLAY",
  "lobby.play": "PLAY",
  "howto.title": "HOW TO PLAY",
  "howto.step": "{mode} - STEP {n} OF 3",
  "howto.done": "DONE",
  "howto.triage.1.title": "OBJECTIVE",
  "howto.triage.1.body": "Patients come in one by one. Treat each one before the shift clock runs out.",
  "howto.triage.2.title": "SAMPLE / SYMPTOM",
  "howto.triage.2.body": "Read the card, then tap the right spot in the room. Drag to look around.",
  "howto.triage.3.title": "RELAPSE",
  "howto.triage.3.body": "A patient is back! Pick the right cure from the options. Streaks score more.",
  "howto.campaign.1.title": "VERBS",
  "howto.campaign.1.body": "Tap something in the scene and choose a verb: look, use, talk, take.",
  "howto.campaign.2.title": "INVENTORY",
  "howto.campaign.2.body": "Slide up the drawer to see your items. Use them on the world.",
  "howto.campaign.3.title": "STARS",
  "howto.campaign.3.body": "Solve the case. Fewer hints and a fast time earn up to 3 stars.",
  "results.title": "MY RESULTS",
  "results.best": "TRIAGE  BEST",
  "results.score": "SCORE",
  "results.empty": "No runs yet.\nPick TRIAGE and PLAY!",
  "results.case": "CASE {n}",
  "results.doneTimes": "DONE x{n}  {time}",
  "results.notSolved": "NOT SOLVED",
  "hof.title": "HALL OF FAME",
  "hof.global": "GLOBAL",
  "hof.monthly": "MONTHLY",
  "hof.you": "YOU",
  "hof.top": "TOP",
  "hof.loading": "loading...",
  "hof.unavailable": "Hall of Fame unavailable",
  "hof.noRun": "No run yet: play TRIAGE!",
  "hof.count": "{n} of {total}",
  "settings.title": "SETTINGS",
  "settings.sound": "SOUND {pct}%",
  "settings.music": "MUSIC {pct}%",
  "settings.audioOn": "AUDIO: ON",
  "settings.audioOff": "AUDIO: OFF",
  "settings.language": "LANGUAGE",
  "settings.saved": "Changes are saved",
  "settings.close": "CLOSE",
  "start.opening": "OPENING YOUR SHIFT...",
  "start.retry": "RETRY",
  "start.refused": "THE CLINIC REFUSED THE SHIFT{code}.\nTRY AGAIN LATER.",
  "triage.prepping": "PREPPING THE WARD...",
  "triage.preppingPct": "PREPPING THE WARD... {pct}%",
  "triage.snd": "SND",
  "triage.off": "OFF",
  "triage.findSample": "FIND THIS SAMPLE",
  "triage.patientSays": "PATIENT SAYS:",
  "triage.chadSays": "CHAD SAYS:",
  "triage.quote": "\"{text}\"",
  "result.complete": "SHIFT COMPLETE",
  "result.timeUp": "TIME'S UP, DOCTOR",
  "result.hits": "HITS {hits}/{n}   MISSES {misses}",
  "result.bonus": "TIME BONUS +{n}",
  "result.streak": "BEST STREAK {n}",
  "result.kind.sample": "SAMPLE",
  "result.kind.symptom": "SYMPTOM",
  "result.kind.relapse": "RELAPSE",
  "result.cured": "CURED",
  "result.lost": "LOST",
  "result.sending": "sending...",
  "result.playAgain": "PLAY AGAIN",
  "result.retrySend": "RETRY SEND",
  "result.menu": "MENU",
  "result.you": "YOU: #{rank}",
  "result.err.network": "RESULT NOT SENT: NO CONNECTION.",
  "result.err.expired": "SHIFT EXPIRED: RESULT NOT COUNTED.",
  "result.err.closed": "SHIFT ALREADY CLOSED: NOT COUNTED.",
  "result.err.catalog": "OUTDATED VERSION: RELOAD THE PAGE.",
  "result.err.unconfigured": "RANKING OFFLINE: RESULT NOT COUNTED.",
  "result.err.rejected": "RUN NOT ACCEPTED ({code}).",
  "result.err.other": "RESULT NOT SENT. TRY ANOTHER SHIFT.",
  "map.title": "CASE FILES",
  "map.unlocks": "UNLOCKS",
  "map.case": "CASE {n}",
  "map.chapter": "CHAPTER {n}",
  "map.back": "BACK",
  "map.startOver": "START OVER",
  "map.keepPlaying": "KEEP PLAYING",
  "map.confirm": "START CASE {n} OVER?\n\nYOUR CURRENT PROGRESS IN THIS CASE WILL BE LOST.",
  "map.stars": "STARS {n}/{max}",
  "map.soon": "COMING SOON",
  "map.locked": "LOCKED: CASE {n} FIRST",
  "map.bestResume": "BEST {time}  RESUME",
  "map.resume": "RESUME",
  "map.bestPlay": "BEST {time}  PLAY",
  "map.play": "PLAY",
  "map.unlockLocked": "{label}\nLOCKED: {n} STARS",
  "map.unlockOn": "{label}\nON",
  "map.unlockOff": "{label}\nOFF",
  "unlock.ape_costume": "APE COSTUME",
  "unlock.phone_theme": "DEX PHONE THEME",
  "cres.closed": "CASE {n} CLOSED",
  "cres.case": "CASE {n}",
  "cres.time": "TIME     {time}",
  "cres.par": "  PAR {par}",
  "cres.hints": "HINTS    {n}  (MAX LEVEL {max})",
  "cres.fails": "FAILS    {n}",
  "cres.actions": "ACTIONS  {n}",
  "cres.extras": "EXTRAS   {n}",
  "cres.rules": "STAR RULES (LOCAL)",
  "cres.newBest": "NEW BEST STARS",
  "cres.caseUnlocked": "CASE {n} UNLOCKED",
  "cres.unlocked": "UNLOCKED: {label}",
  "cres.next": "NEXT CASE",
  "cres.map": "MAP",
  "cres.retry": "RETRY",
  "stars.finish": "FINISH THE CASE",
  "stars.direction": "HINTS: DIRECTION ONLY",
  "stars.underParOrExtras": "NO HINTS AND UNDER {par} OR ALL {total} EXTRAS",
  "stars.underPar": "NO HINTS AND UNDER {par}"
};

test('las tres lenguas tienen las mismas claves y ningún valor vacío', () => {
  const keys = Object.keys(D.en).sort();
  for (const l of ['es', 'ja']) {
    assert.deepEqual(Object.keys(D[l]).sort(), keys, `${l}.json no tiene las mismas claves que en.json`);
  }
  for (const l of I.LANGS) for (const [k, v] of Object.entries(D[l])) {
    assert.equal(typeof v, 'string', `${l}:${k}`);
    assert.ok(v.trim().length > 0, `${l}:${k} vacío`);
  }
});

test('los parámetros {x} son los mismos en las tres lenguas', () => {
  const ps = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const k of Object.keys(D.en)) for (const l of ['es', 'ja']) {
    assert.deepEqual(ps(D[l][k]), ps(D.en[k]), `${l}:${k}`);
  }
});

// F8.2 reescribió a propósito el cuerpo de 4 pasos del How to play en inglés: para estas claves (y solo estas) la
// referencia es el texto nuevo de F8.2; el resto de BEFORE_EN sigue comprobándose tal cual.
const F8_2_EN = {
  "howto.triage.1.body": "Patients come in one by one. Treat each one before the shift clock at the top runs out. Faster answers score more.",
  "howto.triage.2.body": "Read the card: it shows the SAMPLE or SYMPTOM to find. Drag to look around the room, then tap the right spot.",
  "howto.triage.3.body": "RELAPSE! A patient is back. Pick the right cure from the options. Streaks score more.",
  "howto.campaign.2.body": "Slide up the drawer to see your items. Drag one onto the scene to use it.",
};

test('en: idéntico a los textos de antes de F5.1, carácter a carácter', () => {
  I.configureI18n({ store: mem(), nav: () => ['en-US'], query: null });
  for (const k of Object.keys(F8_2_EN)) assert.ok(k in BEFORE_EN, `F8_2_EN: ${k} no está en BEFORE_EN`);
  for (const [k, v] of Object.entries({ ...BEFORE_EN, ...F8_2_EN })) assert.equal(D.en[k], v, k);
  assert.equal(I.t('start.refused', { code: '' }), 'THE CLINIC REFUSED THE SHIFT.\nTRY AGAIN LATER.');
  assert.equal(I.t('start.refused', { code: ' (busy)' }), 'THE CLINIC REFUSED THE SHIFT (busy).\nTRY AGAIN LATER.');
  assert.equal(I.t('triage.quote', { text: 'gm' }), '"gm"');
  assert.equal(I.t('howto.step', { mode: I.t('mode.triage'), n: 2 }), 'TRIAGE - STEP 2 OF 3');
  assert.equal(I.t('cres.time', { time: '03:10' }) + I.t('cres.par', { par: '04:00' }), 'TIME     03:10  PAR 04:00');
  assert.equal(I.t('map.unlockLocked', { label: I.t('unlock.ape_costume'), n: 3 }), 'APE COSTUME\nLOCKED: 3 STARS');
  // Las reglas de estrellas traducidas dan en inglés lo mismo que sin traductor
  for (const ch of [1, 2, 3, 4, 5]) assert.deepEqual(starRuleLines(ch, I.t), starRuleLines(ch), `capítulo ${ch}`);
});

test('detección por navigator.language', () => {
  assert.equal(I.detectLang('es-ES'), 'es');
  assert.equal(I.detectLang('es-419'), 'es');
  assert.equal(I.detectLang('ES'), 'es');
  assert.equal(I.detectLang('ja-JP'), 'ja');
  assert.equal(I.detectLang('ja'), 'ja');
  assert.equal(I.detectLang('en-GB'), 'en');
  assert.equal(I.detectLang('fr-FR'), 'en');
  assert.equal(I.detectLang(''), 'en');
  assert.equal(I.detectLang(null), 'en');
  assert.equal(I.detectLang(['fr-FR', 'ja-JP', 'en']), 'ja', 'la primera de es/ja/en de la lista manda');
  assert.equal(I.detectLang(['de', 'en-US', 'es']), 'en');
});

test('idioma: ?lang= > guardado > navegador; setLang guarda y avisa', () => {
  const s = mem();
  // F10.2: la clave por defecto es la del juego normal; el build Funtico inyecta la suya (src/funtico/i18n/index.ts)
  assert.equal(I.langKey(), I.DEFAULT_LANG_KEY);
  assert.equal(I.DEFAULT_LANG_KEY, 'adrian_adventure_lang');
  assert.doesNotMatch(readFileSync(new URL('../src/i18n/core.ts', import.meta.url), 'utf8'), /funtico_lang/);
  const idx = readFileSync(new URL('../src/funtico/i18n/index.ts', import.meta.url), 'utf8');
  assert.match(idx, /LANG_KEY = 'adrian_adventure_funtico_lang'/);
  assert.match(idx, /configureI18n\(\{ storageKey: LANG_KEY \}\)/);
  const LANG_KEY = 'adrian_adventure_funtico_lang';
  I.configureI18n({ store: s, storageKey: LANG_KEY, nav: () => ['ja-JP'], query: null });
  assert.equal(I.langKey(), LANG_KEY);
  assert.equal(I.getLang(), 'ja');
  assert.equal(I.langChosen(), false);
  const seen = [];
  const off = I.onLangChange((l) => seen.push(l));
  I.setLang('es');
  assert.equal(I.getLang(), 'es');
  assert.equal(s.m.get(LANG_KEY), 'es');
  assert.equal(I.langChosen(), true);
  assert.deepEqual(seen, ['es']);
  I.setLang('es');
  assert.deepEqual(seen, ['es'], 'sin cambio no se avisa');
  off();
  I.configureI18n({ store: s, query: 'en' });
  assert.equal(I.getLang(), 'en', '?lang= manda sobre lo guardado');
  I.configureI18n({ store: s, query: 'xx' });
  assert.equal(I.getLang(), 'es', '?lang= inválido se ignora');
  s.setItem(LANG_KEY, 'klingon');
  I.configureI18n({ store: s, nav: () => ['fr'], query: null });
  assert.equal(I.getLang(), 'en', 'basura guardada → navegador');
  assert.equal(I.langChosen(), false);
  assert.equal(I.langFromQuery('?mock=1&lang=ja'), 'ja');
  assert.equal(I.langFromQuery('?lang=de'), null);
  // Sin almacén (modo privado raro): no rompe
  I.configureI18n({ store: null, nav: () => ['es'], query: null });
  assert.equal(I.getLang(), 'es');
  assert.equal(I.setLang('ja'), 'ja');
});

test('t(): parámetros, caída al inglés y a la clave', () => {
  I.configureI18n({ store: mem(), nav: () => ['es-ES'], query: null });
  assert.equal(I.t('map.case', { n: 3 }), 'CASO 3');
  assert.equal(I.t('settings.sound', { pct: 80 }), 'SONIDO 80%');
  assert.equal(I.t('hof.count', { n: 5, total: 40 }), '5 de 40');
  assert.equal(I.t('no.such.key'), 'no.such.key');
  assert.equal(I.format('{a} y {b}', { a: 1 }), '1 y {b}', 'los que faltan se ven');
  I.installDicts({ en: { only: 'EN {x}' }, es: {} });
  assert.equal(I.t('only', { x: 1 }), 'EN 1', 'si falta en es, inglés');
  I.installDicts(D);
  assert.equal(I.tIn('ja', 'triage.quote', { text: 'gm' }), '「gm」');
  I.configureI18n({ store: mem(), nav: () => ['ja'], query: null });
  assert.equal(I.t('map.chapter', { n: 2 }), '第2章');
  assert.deepEqual(starRuleLines(1, I.t).length, 3);
});

test('toda clave literal usada en src/funtico (t(\'…\') / tIn(l, \'…\')) existe en en.json', async () => {
  const { readdirSync } = await import('node:fs');
  const root = new URL('../src/funtico/', import.meta.url);
  const files = [];
  const walk = (u) => {
    for (const e of readdirSync(u, { withFileTypes: true })) {
      if (e.isDirectory()) { if (e.name !== 'sdk') walk(new URL(`${e.name}/`, u)); }
      else if (e.name.endsWith('.ts')) files.push(new URL(e.name, u));
    }
  };
  walk(root);
  const missing = [];
  let used = 0;
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\b(?:t|tIn\([^,()]+,)\s*\(?\s*'([a-z][\w.]*)'/g)) {
      used++;
      if (!(m[1] in D.en)) missing.push(`${f.pathname.split('/src/funtico/')[1]}: ${m[1]}`);
    }
  }
  assert.ok(used > 80, `se esperaban más de 80 usos de t('…'), hay ${used}`);
  assert.deepEqual(missing, []);
});

test('F8.2: en castellano las mayúsculas conservan la tilde (las dibuja PressStart2P-caps); Ñ y ¿ intactas', () => {
  I.installDicts(D);
  I.configureI18n({ store: mem(), nav: () => ['es-ES'], query: null });
  assert.equal(I.t('lobby.howto'), '¿CÓMO SE JUEGA?');
  assert.equal(I.t('howto.title'), 'CÓMO SE JUEGA');
  assert.equal(I.tIn('es', 'mode.campaign'), 'CAMPAÑA');
});
