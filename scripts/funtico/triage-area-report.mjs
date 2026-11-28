#!/usr/bin/env node
// Triage (28-nov): cómo de fácil es acertar cada objetivo tocando al azar. Node puro, determinista (rng del repo).
//
//   node scripts/funtico/triage-area-report.mjs                          tabla markdown del catálogo actual
//   node scripts/funtico/triage-area-report.mjs --catalog <json> --triage <triage.js>   (p. ej. la versión «antes»)
//
// Por objetivo: caja (w×h en % del mundo), % del área del mundo y probabilidad de acierto de un toque al azar en la
// ventana que se ve: alto completo del mundo × ancho visible del layout de TriageScene en 390×844 (vertical) y
// 844×390 (horizontal), con la ventana colocada al azar entre las posiciones que contienen el centro de la caja
// (1.000 toques por objetivo). SYMPTOM acierta en `bounds`; SAMPLE, en la caja alrededor del recorte
// (`sampleHitBox`, sobre SAMPLE_CROPS recortes por objetivo) si la versión de triage.js la tiene, si no en `bounds`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRng } from '../../src/funtico/triage/rng.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TAPS = 1000;
export const SAMPLE_CROPS = 40;
/** 44 px CSS (MIN_TOUCH de src/funtico/ui.ts). */
export const MIN_TOUCH_CSS = 44;
export const PORTRAIT = Object.freeze({ w: 390, h: 844 });
export const LANDSCAPE = Object.freeze({ w: 844, h: 390 });

/**
 * Copia de la geometría de TriageScene.layout/fitScene (sin insets): zoom = px CSS por px del mundo y ancho visible
 * en % del mundo. Vertical: HUD de MIN_TOUCH+14, escena de alto clamp(h·0,5, 160, h−HUD−150) a todo el ancho.
 * Horizontal: panel del 70 % del ancho y alto h−12; llena el alto salvo que entera a lo ancho ocupe ≥ 85 % de él.
 */
export function layoutView(vw, vh, world) {
  if (vh > vw) {
    const hud = MIN_TOUCH_CSS + 14;
    const sceneH = Math.round(Math.min(Math.max(vh * 0.5, 160), vh - hud - 150));
    const zoom = sceneH / world.height;
    const visW = Math.min(vw, world.width * zoom) / zoom;
    return { zoom, viewPct: (visW / world.width) * 100 };
  }
  const sw = Math.round(vw * 0.7);
  const ph = vh - 8 - 4;
  const whole = Math.min(sw / world.width, ph / world.height);
  if (world.height * whole < ph * 0.85) {
    const zoom = ph / world.height;
    return { zoom, viewPct: (Math.min(sw, world.width * zoom) / zoom / world.width) * 100 };
  }
  return { zoom: whole, viewPct: 100 };
}

/** Fracción de `taps` toques al azar en la ventana (ancho viewPct, alto 100) que caen en `box`. */
export function hitChance(box, viewPct, rng, taps = TAPS) {
  const c = box.x + box.w / 2;
  const lo = Math.max(0, c - viewPct);
  const hi = Math.max(lo, Math.min(100 - viewPct, c));
  let hits = 0;
  for (let k = 0; k < taps; k++) {
    const left = lo + rng.next() * (hi - lo);
    const x = left + rng.next() * viewPct;
    const y = rng.next() * 100;
    if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) hits++;
  }
  return hits / taps;
}

/**
 * Cota exacta (sin ruido) del acierto al azar en una ventana que contiene el centro de la caja: la parte de la caja
 * que cabe en la ventana entre el área de la ventana. Es lo que usan los tests; el muestreo da la media real.
 */
export function chanceBound(box, viewPct) {
  return (Math.min(box.w, viewPct) * Math.min(box.h, 100)) / (viewPct * 100);
}

/** Cajas de acierto de un objetivo: SYMPTOM = bounds; SAMPLE = las de SAMPLE_CROPS recortes (o bounds si no hay helper). */
export function targetBoxes(t, catalog, tri) {
  const world = catalog.scenes[t.scene].world;
  const sample = [];
  if (tri.sampleHitBox && tri.makeCrop) {
    const rng = createRng(`areas:${t.id}`);
    for (let k = 0; k < SAMPLE_CROPS; k++) {
      const crop = tri.makeCrop(rng, t.bounds, world, tri.RULES);
      sample.push({ crop, box: tri.sampleHitBox(crop, t.bounds, world) });
    }
  } else {
    sample.push({ crop: null, box: t.bounds });
  }
  return { world, symptom: t.bounds, sample };
}

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

export function measure(catalog, tri) {
  return catalog.targets.map((t) => {
    const { world, symptom, sample } = targetBoxes(t, catalog, tri);
    const pv = layoutView(PORTRAIT.w, PORTRAIT.h, world);
    const lv = layoutView(LANDSCAPE.w, LANDSCAPE.h, world);
    const rng = createRng(`areas-taps:${t.id}`);
    const sym = { v: hitChance(symptom, pv.viewPct, rng), vMax: chanceBound(symptom, pv.viewPct), h: hitChance(symptom, lv.viewPct, rng) };
    const sv = sample.map((s) => hitChance(s.box, pv.viewPct, rng));
    const sh = sample.map((s) => hitChance(s.box, lv.viewPct, rng));
    const minCss = (b) => Math.min((b.w / 100) * world.width, (b.h / 100) * world.height) * Math.min(pv.zoom, lv.zoom);
    return {
      id: t.id,
      bucket: t.bucket,
      box: symptom,
      hotspot: t.hotspotBounds ?? t.bounds,
      worldPct: (symptom.w * symptom.h) / 100,
      symptom: sym,
      sample: { v: mean(sv), vMax: Math.max(...sample.map((s) => chanceBound(s.box, pv.viewPct))), h: mean(sh), boxPct: mean(sample.map((s) => (s.box.w * s.box.h) / 100)) },
      minCss: Math.min(minCss(symptom), ...sample.map((s) => minCss(s.box))),
    };
  });
}

const pct = (n) => `${(n * 100).toFixed(1)}`;
const f1 = (n) => n.toFixed(1).replace(/\.0$/, '');

export function markdown(rows, title) {
  const out = [`### ${title}`, '', '| objetivo | cubo | caja SYMPTOM w×h (%) | % mundo | SYMPTOM azar V / H (%) | caja SAMPLE % mundo (media) | SAMPLE azar V media / cota peor recorte / H media (%) | lado mín. px CSS |', '|---|---|---|---|---|---|---|---|'];
  for (const r of rows) {
    out.push(`| ${r.id} | ${r.bucket} | ${f1(r.box.w)}×${f1(r.box.h)} | ${r.worldPct.toFixed(1)} | ${pct(r.symptom.v)} / ${pct(r.symptom.h)} | ${r.sample.boxPct.toFixed(1)} | ${pct(r.sample.v)} / ${pct(r.sample.vMax)} / ${pct(r.sample.h)} | ${Math.round(r.minCss)} |`);
  }
  const n7 = rows.filter((r) => r.sample.vMax > 1 / 7).length;
  const n7mean = rows.filter((r) => r.sample.v > 1 / 7).length;
  const n5 = rows.filter((r) => r.symptom.v > 1 / 5).length;
  const s7 = rows.filter((r) => r.symptom.v > 1 / 7).length;
  const n10 = rows.filter((r) => r.worldPct > 10).length;
  const small = rows.filter((r) => r.minCss < MIN_TOUCH_CSS - 0.5).length;
  out.push('', `- ${rows.length} objetivos; caja > 10 % del mundo: ${n10}`,
    `- SAMPLE > 1/7 de acierto al azar en vertical: media por objetivo ${n7mean}, cota del peor recorte ${n7}; media global ${pct(mean(rows.map((r) => r.sample.v)))} %, peor objetivo (media) ${pct(Math.max(...rows.map((r) => r.sample.v)))} %, cota del peor recorte ${pct(Math.max(...rows.map((r) => r.sample.vMax)))} %`,
    `- SYMPTOM > 1/7 al azar (vertical): ${s7}; > 1/5: ${n5}; media ${pct(mean(rows.map((r) => r.symptom.v)))} %, máximo ${pct(Math.max(...rows.map((r) => r.symptom.v)))} % (cota ${pct(Math.max(...rows.map((r) => r.symptom.vMax)))} %)`,
    `- cajas con algún lado < ${MIN_TOUCH_CSS} px CSS (en el layout más pequeño de los dos): ${small}`);
  return out.join('\n');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
  const catFile = path.resolve(opt('--catalog', path.join(ROOT, 'src/funtico/triage/catalog.json')));
  const triFile = path.resolve(opt('--triage', path.join(ROOT, 'src/funtico/triage/triage.js')));
  const catalog = JSON.parse(fs.readFileSync(catFile, 'utf8'));
  const tri = await import(pathToFileURL(triFile).href);
  const pv = layoutView(PORTRAIT.w, PORTRAIT.h, Object.values(catalog.scenes)[0].world);
  const lv = layoutView(LANDSCAPE.w, LANDSCAPE.h, Object.values(catalog.scenes)[0].world);
  console.log(`Ventana: vertical ${PORTRAIT.w}×${PORTRAIT.h} → ${pv.viewPct.toFixed(1)} % del ancho del mundo (${pv.zoom.toFixed(3)} px CSS/px mundo); horizontal ${LANDSCAPE.w}×${LANDSCAPE.h} → ${lv.viewPct.toFixed(1)} % (${lv.zoom.toFixed(3)}).\n`);
  console.log(markdown(measure(catalog, tri), opt('--title', `catálogo ${String(catalog.hash).slice(0, 12)}`)));
}
