// F3.2b: el perfil de maquetación por defecto no cambia nada (el juego normal sigue igual) y el apilado reparte bien.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CLASSIC_LAYOUT, STACKED_PORTRAIT_LAYOUT, getLayoutProfile, setLayoutProfile, isStackedPortrait, stackedPanelHeight, mobileMinFontPx, wideSpeechMargin,
} from '../src/platform/LayoutProfile.ts';

test('por defecto: perfil clásico, sin vertical apilado ni letra mínima en ningún tamaño', () => {
  assert.equal(getLayoutProfile(), CLASSIC_LAYOUT);
  for (const [w, h] of [[390, 844], [844, 390], [1280, 720], [1920, 1080], [375, 667]]) {
    assert.equal(isStackedPortrait(w, h), false);
    assert.equal(stackedPanelHeight(w, h), null);
    assert.equal(mobileMinFontPx(w, h), null);
  }
});

test('apilado: escena arriba con el 56 % del alto en vertical; en horizontal, lo clásico', () => {
  setLayoutProfile(STACKED_PORTRAIT_LAYOUT);
  try {
    assert.equal(isStackedPortrait(390, 844), true);
    assert.equal(stackedPanelHeight(390, 844), 844 - 472); // floor(844 × 0,56) = 472
    assert.ok((844 - stackedPanelHeight(390, 844)) / 844 >= 0.38);
    assert.equal(stackedPanelHeight(844, 390), null);
    assert.equal(stackedPanelHeight(1280, 720), null);
    assert.equal(mobileMinFontPx(390, 844), 14);
    assert.equal(mobileMinFontPx(844, 390), 14);
    assert.equal(mobileMinFontPx(1920, 1080), null);
  } finally {
    setLayoutProfile(null);
  }
  assert.equal(getLayoutProfile(), CLASSIC_LAYOUT);
});

test('P1: verbos grandes y tira de inventario solo con el perfil apilado (el clásico, null = panel de siempre)', () => {
  assert.equal(CLASSIC_LAYOUT.portraitBigVerbs, null);
  assert.ok(STACKED_PORTRAIT_LAYOUT.portraitBigVerbs.minFontPx >= 20);
  setLayoutProfile({ portraitSceneRatio: 0.5 });
  try {
    assert.equal(getLayoutProfile().portraitBigVerbs, null); // lo que falta, del clásico
  } finally {
    setLayoutProfile(null);
  }
});

test('LayoutProfile.ts no nombra ninguna plataforma (entra en el bundle normal)', () => {
  const src = readFileSync(new URL('../src/platform/LayoutProfile.ts', import.meta.url), 'utf-8');
  assert.doesNotMatch(src, /funtico/i);
});

test('F3.2c: bocadillo ancho solo con el perfil apilado y en vertical (el clásico, null = colocación de siempre)', () => {
  assert.equal(CLASSIC_LAYOUT.portraitSpeechMarginPx, null);
  for (const [w, h] of [[390, 844], [844, 390], [1280, 720], [375, 667]]) assert.equal(wideSpeechMargin(w, h, CLASSIC_LAYOUT), null);
  assert.equal(wideSpeechMargin(390, 844, STACKED_PORTRAIT_LAYOUT), 12);
  assert.equal(wideSpeechMargin(844, 390, STACKED_PORTRAIT_LAYOUT), null);
  setLayoutProfile({ portraitSceneRatio: 0.5 });
  assert.equal(wideSpeechMargin(390, 844), null, 'un perfil sin el campo rellena con el clásico');
  setLayoutProfile(null);
  assert.equal(wideSpeechMargin(390, 844), null);
});
