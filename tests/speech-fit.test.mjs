// F3.2b: con el perfil apilado, el texto largo abierto (buzón, ≈201×384 px a 14 px) cabe entero en la zona visible de
// la escena tras girar (844x390 ↔ 390x844): se ensancha el wrap y se mete dentro por los cuatro bordes.
// node --experimental-strip-types --test tests/speech-fit.test.mjs (va en `npm run test:funtico`)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const L = await import(process.env.SPEECH_LAYOUT_PATH ?? '../src/ui/speechLayout.ts');

// Bloque del e2e: 201 px de ancho y 384 de alto con letra 14 y lineSpacing 8 (22 px por línea)
const LINE = 22;
const INK = 201 * (384 / LINE); // «largo» del texto en px si fuera una sola línea
const measure = (wrap) => {
  const lines = Math.ceil(INK / (wrap * 0.92)); // las palabras no llenan la línea entera
  return { w: Math.min(wrap, INK), h: lines * LINE };
};

/** Lo que hace DialogueBox.layout() con el perfil apilado: colocar, y si no cabe, ensanchar el wrap y volver a colocar. */
function layout(vp, head, panelH, narrow) {
  const topInset = L.TOP_UI_INSET;
  let wrap = narrow ?? L.speechWrapWidth(vp, 'head');
  let m = measure(wrap);
  const place = () => L.placeSpeech({ head, vp, textW: m.w, textH: m.h, bottomInset: panelH, topInset });
  let p = place();
  if (p.wantWrap && p.wantWrap < wrap) { wrap = p.wantWrap; m = measure(wrap); p = place(); }
  const area = L.speechArea(vp, { bottomInset: panelH, topInset });
  let fit = L.fitSpeechBlock({ x: p.x, y: p.y, textW: m.w, textH: m.h, area });
  const full = L.fullSpeechWrap(vp);
  if (!fit.fits && wrap < full) {
    wrap = full; m = measure(wrap); p = place();
    fit = L.fitSpeechBlock({ x: p.x, y: p.y, textW: m.w, textH: m.h, area });
  }
  return { left: fit.x - m.w / 2, top: fit.y, w: m.w, h: m.h, area, fits: fit.fits };
}

const inside = (b) => b.left >= b.area.left - 0.5 && b.left + b.w <= b.area.right + 0.5 && b.top >= b.area.top - 0.5 && b.top + b.h <= b.area.bottom + 0.5;

test('844x390 (horizontal) con el wrap estrecho que venía de vertical: cabe entero en la escena', () => {
  const vp = { width: 844, height: 390 };
  const b = layout(vp, { x: 300, headY: 150, footY: 260 }, 110, 201);
  assert.ok(b.fits, JSON.stringify(b));
  assert.ok(inside(b), JSON.stringify(b));
  assert.ok(b.top + b.h <= vp.height, 'no se sale por abajo');
});

test('390x844 (vertical, escena arriba) con Dex a la izquierda: no empieza fuera por la izquierda', () => {
  const vp = { width: 390, height: 844 };
  for (const panelH of [422, 371]) {
    for (const x of [30, 120, 200, 360]) {
      const b = layout(vp, { x, headY: 140, footY: 300 }, panelH);
      assert.ok(b.fits, JSON.stringify({ x, panelH, b }));
      assert.ok(inside(b), JSON.stringify({ x, panelH, b }));
      assert.ok(b.left >= 0, 'dentro por la izquierda');
    }
  }
});

test('fitSpeechBlock: pega a los cuatro bordes y dice si cabe', () => {
  const area = { left: 8, top: 40, right: 382, bottom: 414 };
  assert.deepEqual(L.fitSpeechBlock({ x: 0, y: 500, textW: 100, textH: 50, area }), { x: 58, y: 364, fits: true });
  assert.deepEqual(L.fitSpeechBlock({ x: 400, y: 0, textW: 100, textH: 50, area }), { x: 332, y: 40, fits: true });
  const big = L.fitSpeechBlock({ x: 10, y: 10, textW: 500, textH: 500, area });
  assert.equal(big.fits, false);
  assert.equal(big.x, 195);
  assert.equal(big.y, 40);
});

// F3.2c: en vertical apilado (perfil con `portraitSpeechMarginPx`), una frase larga sobre la cabeza ya no sale en una
// columna de 1–3 palabras a un lado de Dex: usa casi todo el ancho visible de la escena (margen 12 px) y no se sale.
test('390x844 apilado: bocadillo ancho (≥ 60 % del ancho visible) y dentro de la escena, con Dex en cualquier sitio', () => {
  const vp = { width: 390, height: 844 };
  const panelH = 372; // escena 472 px (portraitSceneRatio 0,56)
  const M = 12;
  const sentence = 'I sift through the junk mail... a coupon for teeth whitening, a flyer for a pyramid scheme, and a letter that just says HELP.';
  const CH = 8.4; // px por carácter con la letra de 14 px (aprox.)
  const measureText = (wrap) => {
    const words = sentence.split(' ');
    let lines = 1; let cur = 0; let maxW = 0;
    for (const w of words) {
      const add = (cur ? 1 : 0) * CH + w.length * CH;
      if (cur + add > wrap && cur > 0) { maxW = Math.max(maxW, cur); lines += 1; cur = w.length * CH; } else cur += add;
    }
    return { w: Math.max(maxW, cur), h: lines * LINE };
  };
  // Antes (colocación A7.2): con la cabeza alta se pone a un lado y pide un wrap estrecho
  const headHigh = { x: 200, headY: 120, footY: 300 };
  const before = L.placeSpeech({ head: headHigh, vp, ...(() => { const m = measureText(L.speechWrapWidth(vp, 'head')); return { textW: m.w, textH: m.h }; })(), bottomInset: panelH, topInset: L.TOP_UI_INSET });
  assert.ok(before.side && before.wantWrap && before.wantWrap < 0.6 * (vp.width - 2 * M), `el caso de antes: a un lado y estrecho ${JSON.stringify(before)}`);
  const wrap = L.fullSpeechWrap(vp, M);
  assert.equal(wrap, vp.width - 2 * M);
  const area = L.speechArea(vp, { bottomInset: panelH, topInset: L.TOP_UI_INSET, margin: M });
  const m = measureText(wrap);
  for (const head of [headHigh, { x: 30, headY: 200, footY: 380 }, { x: 200, headY: 260, footY: 440 }, { x: 370, headY: 60, footY: 250 }]) {
    const p = L.placeWideSpeech({ head, area, textW: m.w, textH: m.h });
    const left = p.x - m.w / 2;
    assert.ok(m.w >= 0.6 * (vp.width - 2 * M), `ancho ${m.w}`);
    assert.ok(left >= area.left - 0.5 && left + m.w <= area.right + 0.5, `dentro a lo ancho ${JSON.stringify({ head, p, w: m.w })}`);
    assert.ok(p.y >= area.top - 0.5 && p.y + m.h <= area.bottom + 0.5, `dentro de alto ${JSON.stringify({ head, p, h: m.h })}`);
    if (p.where === 'above') assert.ok(p.y + m.h <= head.headY, 'encima no tapa la cabeza');
    if (p.where === 'below') assert.ok(p.y >= head.footY, 'debajo no tapa los pies');
  }
});

test('placeWideSpeech: encima si cabe, si no debajo, si no arriba', () => {
  const area = { left: 12, top: 40, right: 378, bottom: 460 };
  assert.deepEqual(L.placeWideSpeech({ head: { x: 195, headY: 300, footY: 440 }, area, textW: 300, textH: 60 }), { x: 195, y: 230, where: 'above' });
  assert.deepEqual(L.placeWideSpeech({ head: { x: 20, headY: 80, footY: 200 }, area, textW: 300, textH: 60 }), { x: 162, y: 210, where: 'below' });
  assert.deepEqual(L.placeWideSpeech({ head: { x: 380, headY: 80, footY: 420 }, area, textW: 400, textH: 60 }), { x: 195, y: 40, where: 'top' });
});
