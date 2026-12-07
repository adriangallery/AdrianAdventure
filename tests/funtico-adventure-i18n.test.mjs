// F5.1b: extractor de cadenas de la aventura, gancho neutro `localize` y traductor del build Funtico.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as X from '../scripts/i18n/i18n-extract.mjs';
import * as C from '../src/i18n/adventureCore.ts';
import * as L from '../src/platform/Localize.ts';
import { sentenceText, sentenceParts } from '../src/systems/Sentence.ts';
import { jaSentence, esSentence, sentenceFormatFor } from '../src/i18n/sentence.ts';
import { wrapJa } from '../src/i18n/jaWrap.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(readFileSync(path.join(ROOT, p), 'utf8'));
const EN = read('src/i18n/adventure/en.json').strings;

test('extractor: determinista y el catálogo versionado está al día', () => {
  const a = X.render(X.extract());
  const b = X.render(X.extract());
  assert.equal(a.en, b.en);
  assert.equal(a.ctx, b.ctx);
  assert.equal(a.en, readFileSync(path.join(ROOT, 'src/i18n/adventure/en.json'), 'utf8'));
  assert.equal(a.ctx, readFileSync(path.join(ROOT, 'src/i18n/adventure/context.json'), 'utf8'));
});

test('extractor --check: rc 0 con el catálogo al día', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/i18n/i18n-extract.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /al día/);
});

test('catálogo: claves = adventureKey(texto), ordenadas, con contexto, sin ids ni colores', () => {
  const ctx = read('src/i18n/adventure/context.json');
  const keys = Object.keys(EN);
  assert.ok(keys.length > 2000, `solo ${keys.length} cadenas`);
  assert.deepEqual(keys, [...keys].sort());
  assert.deepEqual(Object.keys(ctx), keys);
  for (const k of keys) {
    assert.equal(X.adventureKey(EN[k]), k);
    assert.ok(ctx[k].kinds.length && ctx[k].where.length, k);
    assert.doesNotMatch(EN[k], /^#[0-9a-f]{6}$/i);
    if (!['with', 'to', 'password123'].includes(EN[k])) assert.doesNotMatch(EN[k], /^[a-z0-9_]+$/, `parece un id: ${EN[k]}`);
  }
  // muestras conocidas de cada fuente
  const has = (t) => Object.hasOwn(EN, X.adventureKey(t));
  assert.ok(has('Look at'), 'verbo');
  assert.ok(has('with'), 'preposición de la frase');
  assert.ok(has('A rusty mailbox. Something\'s still wedged at the bottom, under the bills.'), 'LOOK de escena');
  assert.ok(has('I look at it. It looks back. Neither of us learns anything.'), 'fail-responses');
});

test('clave: la copia TS y la del extractor coinciden; normaliza espacios y distingue mayúsculas', () => {
  for (const t of Object.values(EN).slice(0, 400)) assert.equal(C.adventureKey(t), X.adventureKey(t));
  assert.equal(C.adventureKey('  Hello   world\n'), C.adventureKey('Hello world'));
  assert.notEqual(C.adventureKey('Hello world'), C.adventureKey('hello world'));
  assert.notEqual(C.adventureKey('Hello world.'), C.adventureKey('Hello world'));
  assert.match(C.adventureKey('x'), /^[0-9a-f]{14}$/);
});

test('markersOf: variables y saltos de línea que hay que conservar', () => {
  assert.deepEqual(X.markersOf('Hola {name}, tienes ${n}\nmás'), ['${n}', '\\n', '{name}']);
  assert.deepEqual(X.markersOf('Nada'), []);
});

test('Localize: por defecto identidad; un traductor roto no rompe; null vuelve a la identidad', () => {
  L.setLocalize(null);
  for (const t of ['Look at', '', 'Ow.', 'PATIENT ROSTER\nTerminal FOMO']) assert.equal(L.localize(t, 'say'), t);
  L.setLocalize((t) => `<${t}>`);
  assert.equal(L.localize('a', 'name'), '<a>');
  assert.equal(L.localize('', 'name'), '');
  L.setLocalize(() => { throw new Error('x'); });
  assert.equal(L.localize('a', 'say'), 'a');
  L.setLocalize(() => 42);
  assert.equal(L.localize('a', 'say'), 'a');
  L.setLocalize(null);
  assert.equal(L.localize('a', 'say'), 'a');
});

test('Localize.ts y Sentence.ts no mencionan funtico ni importan nada', () => {
  for (const f of ['src/platform/Localize.ts', 'src/systems/Sentence.ts']) {
    const src = readFileSync(path.join(ROOT, f), 'utf8');
    assert.doesNotMatch(src, /funtico/i, f);
  }
  assert.doesNotMatch(readFileSync(path.join(ROOT, 'src/platform/Localize.ts'), 'utf8'), /^import /m);
});

test('sentenceText: sin `word` es idéntico; con `word` traduce las palabras fijas', () => {
  const s = { verb: 'USE', item: 'duck' };
  assert.equal(sentenceText(s, 'Use', 'Duck', 'Door'), 'Use Duck with Door');
  assert.equal(sentenceText(s, 'Use', 'Duck', null), 'Use Duck with...');
  assert.equal(sentenceText({ verb: 'WALK', item: null }, 'Walk to', null, 'Door'), 'Walk to Door');
  const w = (x) => ({ with: 'con', to: 'a', 'Walk to': 'Ir a' })[x] ?? x;
  assert.equal(sentenceText(s, 'Usar', 'Pato', 'Puerta', w), 'Usar Pato con Puerta');
  assert.equal(sentenceText({ verb: 'GIVE', item: 'duck' }, 'Dar', 'Pato', 'Penny', w), 'Dar Pato a Penny');
  assert.equal(sentenceText({ verb: 'WALK', item: null }, 'Walk to', null, 'Puerta', w), 'Ir a Puerta');
});

test('traductor funtico: encuentra, cae al inglés, conserva variables, pseudo-idioma', () => {
  const k = C.adventureKey('Hello {name}.');
  const tr = C.makeAdventureLocalizer({ [k]: 'Hola {name}.' });
  assert.equal(tr('Hello {name}.'), 'Hola {name}.');
  assert.equal(tr('  Hello   {name}. '), 'Hola {name}.'); // misma clave con espacios distintos
  assert.equal(tr('Missing line.'), 'Missing line.');
  assert.equal(tr(''), '');
  assert.equal(C.makeAdventureLocalizer(null)('Ow.'), 'Ow.');
  const ps = C.makeAdventureLocalizer({ [k]: 'Hola {name}.' }, { pseudoMode: true });
  assert.equal(ps('Hello {name}.'), 'Hola {name}.');
  assert.equal(ps('Ow.'), '[~Ow.~]');
  // con el catálogo de muestra real
  const es = read('src/i18n/adventure/es.json').strings;
  const trEs = C.makeAdventureLocalizer(es);
  assert.equal(trEs('Look at'), 'Mirar');
  assert.equal(trEs('A rusty mailbox. Something\'s still wedged at the bottom, under the bills.'), 'Un buzón oxidado. Aún queda algo encajado en el fondo, debajo de las facturas.');
  assert.notEqual(trEs('I look at it. It looks back. Neither of us learns anything.'), '');
  assert.equal(trEs('Line that is not in the catalogue.'), 'Line that is not in the catalogue.');
});

test('catálogos es/ja: sin claves huérfanas, sin vacíos, mismos marcadores que el inglés', () => {
  for (const lang of ['es', 'ja']) {
    const tr = read(`src/i18n/adventure/${lang}.json`).strings;
    for (const [k, v] of Object.entries(tr)) {
      assert.ok(Object.hasOwn(EN, k), `${lang}: clave ${k} ya no está en en.json (el inglés cambió: retraducir)`);
      assert.ok(typeof v === 'string' && v.trim() !== '', `${lang}: ${k} vacía`);
      assert.deepEqual(X.markersOf(v), X.markersOf(EN[k]), `${lang}: marcadores de ${k}`);
    }
  }
  assert.ok(Object.keys(read('src/i18n/adventure/es.json').strings).length >= 20, 'muestra es');
});

// F5.1c: puerta por idioma. Todo `<lang>.json` de la aventura que no sea muestra (`"sample": true`) ni esté vacío
// tiene que estar COMPLETO: las mismas claves que en.json, ningún valor vacío y los mismos marcadores que el inglés.
test('catálogos completos: mismas claves que en.json, sin vacíos, mismos marcadores', () => {
  const dir = path.join(ROOT, 'src/i18n/adventure');
  const langs = readdirSync(dir).filter((f) => /^[a-z]{2}(-[A-Za-z]+)?\.json$/.test(f) && f !== 'en.json').map((f) => f.slice(0, -5));
  assert.ok(langs.includes('es') && langs.includes('ja'), `idiomas: ${langs}`);
  const enKeys = Object.keys(EN).sort();
  let checked = 0;
  for (const lang of langs) {
    const raw = readFileSync(path.join(dir, `${lang}.json`), 'utf8').trim();
    if (!raw) continue;
    const cat = JSON.parse(raw);
    const tr = cat.strings ?? {};
    if (cat.sample === true || Object.keys(tr).length === 0) continue;
    checked++;
    const keys = Object.keys(tr).sort();
    const missing = enKeys.filter((k) => !Object.hasOwn(tr, k));
    const extra = keys.filter((k) => !Object.hasOwn(EN, k));
    assert.deepEqual(missing, [], `${lang}: faltan ${missing.length} claves`);
    assert.deepEqual(extra, [], `${lang}: sobran ${extra.length} claves`);
    for (const k of enKeys) {
      assert.ok(typeof tr[k] === 'string' && tr[k].trim() !== '', `${lang}: ${k} vacía`);
      assert.deepEqual(X.markersOf(tr[k]), X.markersOf(EN[k]), `${lang}: marcadores de ${k}`);
    }
  }
  assert.ok(checked >= 1, 'al menos es.json tiene que estar completo');
});

// F5.1d
test('formatSentence: sin plantilla devuelve la frase del motor tal cual; plantilla rota → la del motor', () => {
  const parts = sentenceParts({ verb: 'LOOK', item: null }, 'Look at', null, 'Lamp');
  assert.deepEqual(parts, { verb: 'LOOK', label: 'Look at', object: 'Lamp', target: null, twoObject: false });
  assert.equal(L.formatSentence(parts, 'Look at Lamp'), 'Look at Lamp');
  L.setSentenceFormat(() => { throw new Error('x'); });
  assert.equal(L.formatSentence(parts, 'Look at Lamp'), 'Look at Lamp');
  L.setSentenceFormat(() => '');
  assert.equal(L.formatSentence(parts, 'Look at Lamp'), 'Look at Lamp');
  L.setSentenceFormat(null);
  assert.equal(L.formatSentence(parts, 'Look at Lamp'), 'Look at Lamp');
  // sentenceParts sigue a sentenceText: el propio objeto bajo el ratón no es destino
  assert.deepEqual(sentenceParts({ verb: 'USE', item: 'duck' }, 'Use', 'Duck', 'Duck'), { verb: 'USE', label: 'Use', object: 'Duck', target: null, twoObject: true });
  assert.equal(sentenceParts({ verb: 'GIVE', item: 'duck' }, 'Give', null, 'Penny').object, 'duck');
});

test('frase por idioma: es = orden del motor; ja = objeto + partícula + verbo', () => {
  assert.equal(sentenceFormatFor('en'), null);
  assert.equal(sentenceFormatFor('es'), esSentence);
  // 7-dic: botón «Hablar»/«Tirar»; la frase con objeto lleva «con»/«de»; sin objeto o con otro verbo, la del motor
  const es = (s, label, item, hov) => esSentence(sentenceParts(s, label, item, hov));
  assert.equal(es({ verb: 'TALK', item: null }, 'Hablar', null, 'Penny'), 'Hablar con Penny');
  assert.equal(es({ verb: 'PULL', item: null }, 'Tirar', null, 'Palanca'), 'Tirar de Palanca');
  assert.equal(es({ verb: 'TALK', item: null }, 'Hablar', null, null), null);
  assert.equal(es({ verb: 'LOOK', item: null }, 'Mirar', null, 'lámpara'), null);
  const w = (x) => ({ with: 'con', to: 'a', 'Walk to': 'Ir a' }[x] ?? x);
  assert.equal(sentenceText({ verb: 'LOOK', item: null }, 'Mirar', null, 'lámpara', w), 'Mirar lámpara');
  assert.equal(sentenceText({ verb: 'USE', item: 'a' }, 'Usar', 'X', 'Y', w), 'Usar X con Y');
  assert.equal(sentenceText({ verb: 'GIVE', item: 'a' }, 'Dar', 'X', 'Y', w), 'Dar X a Y');
  const ja = (s, label, item, hov) => jaSentence(sentenceParts(s, label, item, hov));
  assert.equal(ja({ verb: 'LOOK', item: null }, '見る', null, 'ランプ'), 'ランプを見る');
  assert.equal(ja({ verb: 'USE', item: 'a' }, '使う', 'X', 'Y'), 'XをYに使う');
  assert.equal(ja({ verb: 'USE', item: 'a' }, '使う', 'X', null), 'Xを…に使う');
  assert.equal(ja({ verb: 'GIVE', item: 'a' }, '渡す', 'X', 'Y'), 'XをYに渡す');
  assert.equal(ja({ verb: 'TALK', item: null }, '話す', null, 'ペニー'), 'ペニーと話す');
  assert.equal(ja({ verb: 'LOOK', item: null }, '見る', null, null), null); // sin objeto: la etiqueta del motor
  assert.equal(ja({ verb: 'WALK', item: null }, '行く', null, null), null);
});

test('wrapJa: parte por caracteres, respeta el ancho y no empieza línea con 。、」', () => {
  const m = (s) => [...s].length * 10;
  assert.deepEqual(wrapJa('あいうえおかきくけこ', 50, m), ['あいうえお', 'かきくけこ']);
  // «。» no abre línea: se lleva un carácter más a la siguiente
  assert.deepEqual(wrapJa('あいうえ。かき', 40, m), ['あいう', 'え。かき']);
  // «「» no cierra línea
  assert.deepEqual(wrapJa('あいう「えお」', 40, m), ['あいう', '「えお」']);
  // latín dentro: corta en el espacio
  assert.deepEqual(wrapJa('Dex は CRT を見る', 80, m), ['Dex は', 'CRT を見る']);
  assert.deepEqual(wrapJa('あ\nい', 50, m), ['あ', 'い']);
  for (const line of wrapJa('ドアは閉まっている。鍵が必要だ。どこかにあるはずだ。', 70, m)) assert.ok(m(line) <= 70, line);
});

test('ganchos F5.1d en el motor: textos fijos catalogados y sin traducir en ja todavía no rompen', () => {
  const ctx = read('src/i18n/adventure/context.json');
  const byText = Object.fromEntries(Object.entries(EN).map(([k, v]) => [v, k]));
  for (const t of ['CLOSED CASES', 'CALL ANON', 'GOALS', 'NOTES', 'ACHIEVEMENT UNLOCKED', '[ click to continue ]', 'Tap to enable sound', 'Breaking & Entering']) {
    assert.ok(byText[t], `falta en en.json: ${t}`);
    assert.ok(ctx[byText[t]].kinds.length, t);
  }
  const es = read('src/i18n/adventure/es.json').strings;
  assert.equal(es[byText['CLOSED CASES']], 'CASOS CERRADOS');
});

test('F5.1e subconjunto de DotGothic16: --check al día (solo Node) y el build carga el woff2, no el TTF', async () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/i18n/font-subset.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /al día/);
  const S = await import('../scripts/i18n/font-subset.mjs');
  const chars = S.readSubsetChars();
  assert.deepEqual(S.missing(chars), []);
  // un carácter nuevo en el catálogo que no esté en el subconjunto se detecta
  const sinMadre = new Set([...chars].filter((c) => c !== '見'));
  assert.ok(S.missing(sinMadre).some((m) => m.char === '見'));
  // ◀ ▶ no están ni en el TTF completo: caen a Press Start 2P (fontStack), que sí los tiene
  for (const c of 'あア。「」▲▼★☆…—«»¿¡áéíóúñ0aZ') assert.ok(chars.has(c), `falta ${c} en el subconjunto`);
  const kb = statSync(S.OUT_WOFF2).size / 1024;
  assert.ok(kb < 400, `woff2 de ${kb.toFixed(0)} KB`);
  const idx = readFileSync(path.join(ROOT, 'src/i18n/font.ts'), 'utf8');
  assert.match(idx, /DotGothic16-subset\.woff2\?url/);
  assert.doesNotMatch(idx, /DotGothic16-Regular\.ttf\?url/);
  assert.ok(readFileSync(path.join(ROOT, 'src/i18n/fonts/DotGothic16-OFL.txt'), 'utf8').includes('SIL OPEN FONT LICENSE'));
});
