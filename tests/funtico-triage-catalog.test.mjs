// F1.1 (plan FUNTICO_ADVENTURE): el catálogo versionado de Triage (src/funtico/triage/catalog.json) coincide con lo que
// genera scripts/funtico/build-triage-catalog.mjs desde las escenas, y tiene lo que el generador necesita.
// Si falla «al día»: node scripts/funtico/build-triage-catalog.mjs y commit (y revisa el golden de funtico-triage).
// CI (Node 22): parte de `npm run test:funtico`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalog, serialize, catalogHash, CATALOG_FILE, CATALOG_SCHEMA, DEFAULT_SCENES, initialLookLines, visibleAtStart, TRIM, EXCLUDE, MAX_OVERLAP_EXTRA, loadExtraTargets, overlapFrac } from '../scripts/funtico/build-triage-catalog.mjs';
import { BUCKETS, HIT, catalogId, ensureMinBox, generateRun, inBounds } from '../src/funtico/triage/triage.js';
import { layoutView, chanceBound, PORTRAIT, LANDSCAPE, MIN_TOUCH_CSS } from '../scripts/funtico/triage-area-report.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fileText = fs.readFileSync(path.join(ROOT, CATALOG_FILE), 'utf8');
const catalog = JSON.parse(fileText);
const built = buildCatalog({ root: ROOT });

test('catálogo al día: el versionado es byte a byte lo que genera el script', () => {
  assert.equal(fileText, serialize(built.catalog), `${CATALOG_FILE} desactualizado: node scripts/funtico/build-triage-catalog.mjs`);
});

test('hash del catálogo = sha256 del JSON canónico sin el campo hash', () => {
  assert.match(catalog.hash, /^[0-9a-f]{64}$/);
  assert.equal(catalogHash(catalog), catalog.hash);
  // el prefijo es la versión del esquema del catálogo (2 desde F8.1), no un literal
  assert.equal(catalog.schema, CATALOG_SCHEMA);
  assert.equal(catalogId(catalog), `${CATALOG_SCHEMA}:${catalog.hash.slice(0, 12)}`);
  // cualquier cambio en un objetivo cambia el hash
  const tampered = structuredClone(catalog);
  tampered.targets[0].bounds.x += 1;
  assert.notEqual(catalogHash(tampered), catalog.hash);
});

test('cada escena del MVP tiene al menos 2 objetivos en cada cubo, ids únicos', () => {
  assert.deepEqual(Object.keys(catalog.scenes), DEFAULT_SCENES);
  for (const scene of ['outside', 'lobby', 'rooftop']) {
    for (const bucket of BUCKETS) {
      const n = catalog.targets.filter((t) => t.scene === scene && t.bucket === bucket).length;
      assert.ok(n >= 2, `${scene}/${bucket}: ${n}`);
    }
  }
  const ids = catalog.targets.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('objetivos: hotspotBounds del scene.json, bounds = ajuste (TRIM) con mínimo táctil, frase LOOK del estado inicial y voz que existe en disco', () => {
  const voices = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/voices/voices.json'), 'utf8'));
  for (const t of catalog.targets.filter((x) => x.source !== 'triage')) {
    const scene = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/scenes', t.scene, 'scene.json'), 'utf8'));
    const hs = scene.regions.hotspots.find((h) => h.id === t.hotspot);
    assert.ok(hs, t.id);
    assert.ok(visibleAtStart(hs), `${t.id} no es visible al empezar`);
    assert.deepEqual(t.hotspotBounds, { x: hs.bounds.x, y: hs.bounds.y, w: hs.bounds.w, h: hs.bounds.h });
    assert.deepEqual(t.bounds, ensureMinBox({ ...(TRIM[t.id] ?? hs.bounds) }, catalog.scenes[t.scene].world));
    assert.deepEqual(t.look, initialLookLines(hs.scripts.LOOK, voices));
    assert.ok(t.look.includes(t.phrase), t.id);
    assert.ok(t.voice, `${t.id} sin voz`);
    assert.ok(fs.existsSync(path.join(ROOT, t.voice.file)), t.voice.file);
  }
  // el condicional se resuelve por la rama «else» (estado inicial): la veleta todavía está oxidada
  const vane = catalog.targets.find((t) => t.id === 'rooftop:hs_weather_vane');
  assert.equal(vane.phrase, 'Rusted solid. It needs grease. A lot of grease.');
  // el Lambo solo aparece al final del juego (showWhenFlag): fuera
  assert.ok(!catalog.targets.some((t) => t.id === 'outside:hs_lambo'));
  assert.ok(built.excluded.some((e) => e.id === 'outside:hs_lambo'));
});

test('objetivos extra (F12.5): salen de triage-targets-extra.json, no chocan con el scene.json ni entre sí y van sin voz', () => {
  const extra = loadExtraTargets(ROOT);
  const ids = Object.entries(extra).flatMap(([scene, list]) => list.map((e) => `${scene}:${e.id}`));
  // solo lo que está en el fichero se libra de tener hotspot y voz
  assert.deepEqual(catalog.targets.filter((t) => t.source !== undefined).map((t) => t.id).sort(), [...ids].sort());
  const phrases = new Map();
  for (const t of catalog.targets) for (const p of t.phrases) phrases.set(p.text, [...(phrases.get(p.text) ?? []), t.id]);
  for (const t of catalog.targets.filter((x) => x.source === 'triage')) {
    const e = extra[t.scene].find((x) => x.id === t.hotspot);
    const scene = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/scenes', t.scene, 'scene.json'), 'utf8'));
    assert.ok(!scene.regions.hotspots.some((h) => h.id === t.hotspot), t.id);
    assert.deepEqual(t.bounds, ensureMinBox({ ...e.bounds }, catalog.scenes[t.scene].world));
    assert.equal(t.voice, null);
    assert.ok(e.phrases.length >= 2 && e.phrases.length <= 3, t.id);
    for (const s of [e.name, ...e.phrases]) for (const l of ['en', 'es', 'ja']) assert.ok(s[l]?.trim(), `${t.id}: falta ${l}`);
    for (const p of t.phrases) assert.deepEqual(phrases.get(p.text), [t.id], `frase repetida: ${p.text}`);
    for (const o of catalog.targets) {
      if (o === t || o.scene !== t.scene) continue;
      assert.ok(overlapFrac(t.bounds, o.bounds) <= MAX_OVERLAP_EXTRA, `${t.id} solapa con ${o.id}`);
      assert.notEqual(t.name, o.name);
    }
  }
});

test('RELAPSE: rondas de chad_fud con la réplica buena sacada del árbol', () => {
  const tree = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/scenes/recovery_pool/scene.json'), 'utf8')).dialogues.chad_fud;
  // F8.1: las del árbol van primero; detrás, las escritas para Triage (tests/funtico-triage-overlap.test.mjs)
  const rounds = catalog.relapse.rounds.filter((r) => r.source === 'chad_fud');
  assert.deepEqual(rounds.map((r) => r.id), ['i3', 'i1', 'i5']);
  for (const r of rounds) {
    const node = tree.nodes[r.id];
    assert.equal(r.fud, node.text);
    assert.equal(r.options.length, 4);
    const good = node.choices.find((c) => c.text === r.options[r.correct].text && /^fud_r\d$/.test(c.when));
    assert.ok(good && good.next !== 'lose', `${r.id}: la buena no avanza`);
    for (const [k, o] of r.options.entries()) {
      if (k === r.correct) continue;
      assert.equal(node.choices.find((c) => c.text === o.text).next, 'lose');
    }
    assert.ok(r.fudVoice && fs.existsSync(path.join(ROOT, r.fudVoice.file)));
  }
  // la buena de cada ronda (diseño, DESIGN_BIBLE §4.8)
  assert.equal(rounds[0].options[rounds[0].correct].text, 'And you sold the bottom so often, they gave you a loyalty card.');
});

test('el script admite más escenas (--scenes)', () => {
  const more = buildCatalog({ root: ROOT, scenes: ['outside', 'basement'] });
  assert.deepEqual(Object.keys(more.catalog.scenes), ['outside', 'basement']);
  assert.ok(more.catalog.targets.some((t) => t.scene === 'basement'));
});

// ── Áreas de acierto (28-nov, docs/progreso/TRIAGE_AREAS.md) ─────────────────────────────────────────────────────
// Ventana = alto del mundo × ancho visible en 390×844 vertical (layout de TriageScene). «Acierto al azar» = cota
// exacta: parte de la caja que cabe en la ventana / área de la ventana (scripts/funtico/triage-area-report.mjs).

const views = (world) => [layoutView(PORTRAIT.w, PORTRAIT.h, world), layoutView(LANDSCAPE.w, LANDSCAPE.h, world)];
const minSideCss = (box, world) => Math.min(...views(world).map((v) => Math.min((box.w / 100) * world.width, (box.h / 100) * world.height) * v.zoom));

test('áreas: el mínimo táctil del código (HIT.minPx) da ≥ 44 px CSS en vertical y en horizontal', () => {
  for (const { world } of Object.values(catalog.scenes)) {
    for (const v of views(world)) assert.ok(HIT.minPx * v.zoom >= MIN_TOUCH_CSS, `${HIT.minPx} px del mundo × ${v.zoom}`);
  }
});

test('áreas: SYMPTOM ≤ 1/5 al azar en vertical y ningún lado < 44 px CSS; excluidos fuera', () => {
  for (const t of catalog.targets) {
    const world = catalog.scenes[t.scene].world;
    const pv = layoutView(PORTRAIT.w, PORTRAIT.h, world);
    assert.ok(chanceBound(t.bounds, pv.viewPct) <= 1 / 5, `${t.id}: ${chanceBound(t.bounds, pv.viewPct).toFixed(3)}`);
    assert.ok(minSideCss(t.bounds, world) >= MIN_TOUCH_CSS - 0.01, `${t.id}: lado ${minSideCss(t.bounds, world).toFixed(1)} px CSS`);
    assert.ok(t.bounds.x >= 0 && t.bounds.y >= 0 && t.bounds.x + t.bounds.w <= 100.001 && t.bounds.y + t.bounds.h <= 100.001, t.id);
  }
  for (const id of Object.keys(EXCLUDE)) {
    assert.ok(!catalog.targets.some((t) => t.id === id), `${id} debería estar excluido`);
    assert.ok(built.excluded.some((e) => e.id === id));
  }
  assert.ok(catalog.targets.length >= 30, `${catalog.targets.length} objetivos`);
});

test('áreas: 200 semillas → cada SAMPLE ≤ 1/7 al azar en vertical, caja alrededor del recorte, ≥ 44 px CSS', () => {
  let worst = 0;
  for (let n = 0; n < 200; n++) {
    const run = generateRun(`areas-${n}`, catalog);
    for (const st of run.stations) {
      if (st.kind === 'relapse') continue;
      const world = catalog.scenes[st.scene].world;
      const pv = layoutView(PORTRAIT.w, PORTRAIT.h, world);
      const p = chanceBound(st.bounds, pv.viewPct);
      assert.ok(minSideCss(st.bounds, world) >= MIN_TOUCH_CSS - 0.01, `${st.obj}: caja ${JSON.stringify(st.bounds)}`);
      const target = catalog.targets.find((t) => t.id === st.obj);
      if (st.kind === 'symptom') {
        assert.deepEqual(st.bounds, target.bounds);
        continue;
      }
      worst = Math.max(worst, p);
      assert.ok(p <= 1 / 7, `semilla ${n} ${st.obj}: ${p.toFixed(3)} > 1/7`);
      const c = st.crop;
      assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 100.001 && c.y + c.h <= 100.001, `recorte fuera del mundo ${JSON.stringify(c)}`);
      assert.ok(inBounds(c.x + c.w / 2, c.y + c.h / 2, st.bounds), `${st.obj}: la caja no contiene el centro del recorte`);
      // la caja contiene el recorte entero y no es el objetivo entero cuando éste es mucho mayor que el recorte
      assert.ok(st.bounds.x <= c.x && st.bounds.y <= c.y && st.bounds.x + st.bounds.w >= c.x + c.w - 0.001 && st.bounds.y + st.bounds.h >= c.y + c.h - 0.001, `${st.obj}: el recorte se sale de la caja`);
      assert.ok(st.bounds.w * st.bounds.h <= target.bounds.w * target.bounds.h + 1e-9 || minSideCss(target.bounds, world) < 60 || st.bounds.w * st.bounds.h <= (c.w * c.h) * HIT.sampleScale ** 2 + 1, `${st.obj}: caja mayor que el objetivo`);
    }
  }
  assert.ok(worst > 0.05, 'las cajas de SAMPLE no se han quedado diminutas');
});

test('el build Funtico no habla de NFT ni de $ZERO: ni el catálogo ni sus traducciones es/ja', () => {
  for (const file of [CATALOG_FILE, 'src/funtico/i18n/triage/es.json', 'src/funtico/i18n/triage/ja.json']) {
    const hits = fs.readFileSync(path.join(ROOT, file), 'utf8').match(/[^"\n]*(?:NFT|\$ZERO)[^"\n]*/gi) ?? [];
    assert.deepEqual(hits, [], file);
  }
});
