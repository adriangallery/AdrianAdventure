// F5.1b: extractor de cadenas de la aventura, gancho neutro `localize` y traductor del build Funtico.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as X from '../scripts/funtico/i18n-extract.mjs';
import * as C from '../src/funtico/i18n/adventureCore.ts';
import * as L from '../src/platform/Localize.ts';
import { sentenceText } from '../src/systems/Sentence.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(readFileSync(path.join(ROOT, p), 'utf8'));
const EN = read('src/funtico/i18n/adventure/en.json').strings;

test('extractor: determinista y el catálogo versionado está al día', () => {
  const a = X.render(X.extract());
  const b = X.render(X.extract());
  assert.equal(a.en, b.en);
  assert.equal(a.ctx, b.ctx);
  assert.equal(a.en, readFileSync(path.join(ROOT, 'src/funtico/i18n/adventure/en.json'), 'utf8'));
  assert.equal(a.ctx, readFileSync(path.join(ROOT, 'src/funtico/i18n/adventure/context.json'), 'utf8'));
});

test('extractor --check: rc 0 con el catálogo al día', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/funtico/i18n-extract.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /al día/);
});

test('catálogo: claves = adventureKey(texto), ordenadas, con contexto, sin ids ni colores', () => {
  const ctx = read('src/funtico/i18n/adventure/context.json');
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
  const es = read('src/funtico/i18n/adventure/es.json').strings;
  const trEs = C.makeAdventureLocalizer(es);
  assert.equal(trEs('Look at'), 'Mirar');
  assert.equal(trEs('A rusty mailbox. Something\'s still wedged at the bottom, under the bills.'), 'Un buzón oxidado. Aún queda algo encajado en el fondo, debajo de las facturas.');
  assert.notEqual(trEs('I look at it. It looks back. Neither of us learns anything.'), '');
  assert.equal(trEs('Line that is not in the catalogue.'), 'Line that is not in the catalogue.');
});

test('catálogos es/ja: sin claves huérfanas, sin vacíos, mismos marcadores que el inglés', () => {
  for (const lang of ['es', 'ja']) {
    const tr = read(`src/funtico/i18n/adventure/${lang}.json`).strings;
    for (const [k, v] of Object.entries(tr)) {
      assert.ok(Object.hasOwn(EN, k), `${lang}: clave ${k} ya no está en en.json (el inglés cambió: retraducir)`);
      assert.ok(typeof v === 'string' && v.trim() !== '', `${lang}: ${k} vacía`);
      assert.deepEqual(X.markersOf(v), X.markersOf(EN[k]), `${lang}: marcadores de ${k}`);
    }
  }
  assert.ok(Object.keys(read('src/funtico/i18n/adventure/es.json').strings).length >= 20, 'muestra es');
});

// F5.1c: puerta por idioma. Todo `<lang>.json` de la aventura que no sea muestra (`"sample": true`) ni esté vacío
// tiene que estar COMPLETO: las mismas claves que en.json, ningún valor vacío y los mismos marcadores que el inglés.
test('catálogos completos: mismas claves que en.json, sin vacíos, mismos marcadores', () => {
  const dir = path.join(ROOT, 'src/funtico/i18n/adventure');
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
