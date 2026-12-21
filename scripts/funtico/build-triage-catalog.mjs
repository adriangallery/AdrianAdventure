#!/usr/bin/env node
// F1.1 (plan FUNTICO_ADVENTURE): catálogo de objetivos de Triage, generado desde las escenas del juego y VERSIONADO
// en src/funtico/triage/catalog.json (lo leen el cliente y, en F2.2, el save-server). Node puro, sin dependencias.
//
//   node scripts/funtico/build-triage-catalog.mjs            reescribe src/funtico/triage/catalog.json
//   node scripts/funtico/build-triage-catalog.mjs --check    no escribe; rc 1 si el versionado no está al día
//   node scripts/funtico/build-triage-catalog.mjs --report   tabla de objetivos y descartes (no escribe)
//   opciones: --root <dir>  --scenes outside,lobby,rooftop
//
// Qué sale (detalle y criterio en docs/progreso/F1.1.md):
// - scenes.<id>: mundo en píxeles (render.world) y fondo; los `bounds` y los toques van en % del mundo (0–100 en x
//   sobre el ancho y en y sobre el alto), las mismas unidades que `regions.hotspots[].bounds` del scene.json.
// - targets[]: hotspots útiles con su frase LOOK en el estado inicial de la partida (sin flags, sin inventario, sin
//   cartera), la voz de esa frase (clave y mp3) y su cubo de dificultad (tamaño + parecido con sus vecinos).
// - relapse: rondas del duelo `chad_fud` (recovery_pool) con la réplica buena sacada del propio árbol.
// - hash: sha256 del JSON canónico del resto del catálogo (el servidor lo registra con cada carrera).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { normalise, loadVoices, speakerFor } from '../voices/extract.mjs';
import { ensureMinBox } from '../../src/funtico/triage/triage.js';
import { layoutView, chanceBound, PORTRAIT } from './triage-area-report.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(HERE, '..', '..');
export const CATALOG_FILE = 'src/funtico/triage/catalog.json';
export const CATALOG_SCHEMA = 2;
/**
 * F8.1 (anti-memorización): todas las escenas del juego con el mismo mundo (3712×1152) entran en el bote; cada carrera
 * saca 3 por la semilla (generateRun). epilogue_outside (otro mundo, final del juego) y recovery_pool (RELAPSE) no.
 */
export const DEFAULT_SCENES = ['outside', 'lobby', 'rooftop', 'basement', 'clinic_exterior', 'clinic_interior', 'memelab', 'mountain', 'server_room', 'treatment_room', 'upstairs'];
/** Rondas de RELAPSE escritas para Triage (en/es/ja), además de las 3 del árbol chad_fud. */
const RELAPSE_EXTRA = 'scripts/funtico/triage-relapse-extra.json';
/** Redacciones de SYMPTOM escritas para Triage (en/es/ja, sin voz), por id de objetivo. */
const PHRASES_EXTRA = 'scripts/funtico/triage-phrases-extra.json';
/**
 * F12.5: objetivos de cosas que se ven en el fondo y no son hotspot del juego normal (el scene.json no se toca):
 * { escena: [{ id, name, bounds, phrases }] }, con name y phrases en en/es/ja, sin voz. Los ids llevan `ex_`.
 */
export const TARGETS_EXTRA = 'scripts/funtico/triage-targets-extra.json';
/** Opciones por ronda de RELAPSE (como el duelo: 1 buena + 3 réplicas de otras rondas). */
export const RELAPSE_OPTIONS = 4;
/** Redacciones de SYMPTOM por objetivo (frases LOOK del estado inicial que no dicen el nombre). */
export const MAX_PHRASES = 3;
/** Tope de acierto al azar de SYMPTOM en vertical (el mismo del test de áreas): por encima, fuera del catálogo. */
export const SYMPTOM_CHANCE_MAX = 1 / 5;
const VOICE_CONFIG = 'src/config/voice.config.ts';
const VOICE_DIR = 'assets/audio/voice';

/** Lado mínimo de un objetivo, en píxeles del mundo (por debajo no se puede tocar con el pulgar en vertical). */
export const MIN_SIDE_PX = 48;
/** Solape máximo con otro hotspot visible (fracción del área del menor): por encima, el objetivo es ambiguo. */
export const MAX_OVERLAP = 0.5;
/** El mismo solape para un objetivo extra, más estricto: contra otro objetivo del catálogo de su escena. */
export const MAX_OVERLAP_EXTRA = 0.25;
/**
 * Cubos: «tamaño» = raíz del área en píxeles del mundo dividida por el alto del mundo (1 = un cuadrado del alto de la
 * escena); con un vecino parecido se multiplica por SIMILAR_PENALTY («tamaño efectivo»). Difícil si el efectivo es
 * < HARD_SIZE, fácil si es ≥ EASY_SIZE, medio entre los dos. Umbrales elegidos para que cada escena del MVP tenga al
 * menos 2 objetivos en cada cubo (tabla en docs/progreso/F1.1.md).
 */
export const HARD_SIZE = 0.17;
export const EASY_SIZE = 0.3;
/**
 * Vecino parecido: comparte una palabra significativa del nombre («Main Window» / «Side Window»), o tiene área Y
 * proporción parecidas (dentro de ×SIMILAR_RATIO) con el centro a menos de NEAR_FACTOR veces el lado mayor.
 */
export const NEAR_FACTOR = 2;
export const SIMILAR_RATIO = 1.5;
/** Un vecino parecido cuenta como encoger el objetivo a este factor de su tamaño (más difícil de distinguir). */
export const SIMILAR_PENALTY = 0.6;

/**
 * Cajas de acierto (28-nov, docs/progreso/TRIAGE_AREAS.md): en vertical se ve ~29 % del ancho del mundo y los
 * hotspots de media pantalla se acertaban tocando casi en cualquier sitio. Tope de SYMPTOM: un toque al azar en la
 * ventana vertical acierta como mucho 1/5 (scripts/funtico/triage-area-report.mjs y tests/funtico-triage-catalog).
 *
 * TRIM: objetivos que pasan del tope → su parte reconocible (en % del mundo, mismas unidades que el scene.json). El
 * cubo de dificultad se sigue calculando con el hotspot original (no cambia la mezcla de las carreras).
 */
export const TRIM = Object.freeze({
  // el mostrador entero con los 6 monitores (33×42) → el grupo de monitores del centro
  'lobby:hs_monitor_desk': { x: 10, y: 19, w: 18, h: 30 },
  // la escalera de subida → el tramo de arriba con la barandilla, sin la pared de alrededor
  'lobby:hs_stairs_up': { x: 66, y: 3, w: 14, h: 30 },
  // la antena con su mástil hasta el suelo (9,7×59,5) → la cabeza de la antena y el arranque del mástil
  'rooftop:hs_antenna_array': { x: 17.8, y: 19.5, w: 9.7, h: 35 },
  // la parabólica con el pie y el cielo de alrededor (16×62) → el plato
  'rooftop:hs_satellite_dish': { x: 28.5, y: 1, w: 14, h: 40 },
  // la veleta con su mástil hasta el pretil (13×55,5) → la ₿, la flecha y la rosa de los vientos
  'rooftop:hs_weather_vane': { x: 66, y: 6, w: 12, h: 36 },
  // F12.5: cajas que no cubrían lo que se ve (el scene.json no se toca)
  // la caja quedaba debajo de los tubos → los tres tubos del techo
  'clinic_interior:hs_fluorescent_lights': { x: 22.8, y: 11.5, w: 55, h: 12.5 },
  // cortaba los carteles → los tres enteros
  'clinic_interior:hs_posters': { x: 44.5, y: 33.8, w: 21.6, h: 25.4 },
  // dejaba fuera «CLINIC» y los bordes → el letrero entero
  'clinic_exterior:hs_clinic_sign': { x: 42, y: 16.5, w: 17, h: 24.6 },
  // solo el centro → el banco entero
  'clinic_exterior:hs_bench': { x: 56.7, y: 69.4, w: 14.2, h: 21.4 },
});

/**
 * EXCLUDE: objetivos sin parte reconocible (degradado o textura que llena la pantalla): como SAMPLE el recorte es
 * igual en cualquier punto y como SYMPTOM se acierta tocando a ciegas. También los que la imagen contradice.
 */
export const EXCLUDE = Object.freeze({
  'outside:hs_sunset_sky': 'cielo: degradado sin parte reconocible',
  'lobby:hs_floor_tiles': 'suelo: baldosas iguales a lo ancho de toda la escena',
  'rooftop:hs_night_sky': 'cielo: degradado sin parte reconocible',
  // F8.1 (revisión visual de las escenas nuevas): franja del 70 % del ancho que cae sobre la viga, no sobre las tuberías
  'basement:hs_ceiling_pipes': 'tuberías: la caja del hotspot cubre la viga del techo, no las tuberías',
  // F12.5: texto o caja que contradice la imagen (injustos en Triage; en el juego normal siguen igual)
  'lobby:hs_poster': 'la caja cae sobre pared vacía',
  'outside:hs_upper_windows': 'la caja cae sobre el tejadillo del porche',
  'outside:hs_main_window': 'el texto dice que hay luz y se ve a oscuras',
  'outside:hs_left_window': 'el texto dice que hay luz y se ve a oscuras',
  'basement:hs_main_computer': 'el texto dice pantalla apagada y está encendida',
  'basement:hs_armchair': 'el texto dice cuero y es una silla de madera',
  'basement:hs_equipment': 'el texto habla de altavoces y es un rack',
  'basement:hs_wall_notes': 'la caja cae sobre cables',
  'basement:hs_floor': 'el texto dice baldosas blancas y negras y son naranjas',
  'clinic_interior:hs_lightbulb_poster': 'la caja cae sobre la alarma roja, no sobre el póster',
  'clinic_interior:hs_clinic_photo': 'la caja cae sobre una silla',
  'clinic_interior:hs_dr_coat': 'la caja cae sobre una silla',
  'clinic_exterior:hs_posters': 'cita textos que no están en los carteles',
  'memelab:hs_chemicals': 'la caja cae sobre la torre de equipos, no sobre los matraces',
  'memelab:hs_do_not_push': 'el texto dice botón redondo ilegible y es una palanca con «DO NOT PULL»',
  'memelab:hs_pepememe': 'el texto dice una rana y es una máquina de escribir',
  'memelab:hs_exit_door': 'el texto habla de la piscina de los monos, que no se ve',
  'memelab:hs_meme_virus_screen': 'el texto dice 99 % ilegible y pone «98 %» bien claro',
  'mountain:hs_mountain_range': 'la caja cae sobre pinos y cielo, no sobre los picos',
  'mountain:hs_spring': 'la caja cae sobre una montaña y no se ve agua',
  'mountain:hs_wildflowers': 'el texto dice flores y son matas marrones',
  'mountain:hs_building': 'el texto dice humo, que no se ve, y la caja corta la cabaña',
  'mountain:hs_warning_signs': 'cita textos que no están y la caja cubre una sola señal',
  'mountain:hs_trees': 'la caja cubre sobre todo cielo',
  'mountain:hs_boulders': 'el texto dice musgosas y son moradas y lisas',
  'server_room:hs_wall_schematics': 'cita el título de otro póster',
  'server_room:hs_emergency_switch': 'cita una pegatina que no se ve',
  'server_room:hs_cable_conduit': 'cita un cable azul que no se ve',
  'upstairs:hs_energy_drink': 'la caja cae sobre bolígrafos, no sobre las latas',
  'upstairs:hs_alphapack': 'el texto dice mochila y es una caja',
  'upstairs:hs_boxes': 'cita rótulos que no son los de las cajas',
  'upstairs:hs_armchair': 'el texto dice de masaje mirando a los monitores y es un sillón de frente',
});

const STOP = new Set(['the', 'and', 'of', 'to', 'a', 'an', 'in', 'on', 'below', 'upper', 'floor', 'main', 'side', 'lobby', 'roof']);

const r2 = (n) => Math.round(n * 100) / 100;
const r4 = (n) => Math.round(n * 10000) / 10000;

// ── voces: el mismo mapa texto→clave que registra UIScene (VOICE_TEXT_MAP de voice.config.ts) ─────────────────────

function decodeQuoted(raw) {
  return raw.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c === 'r' ? '\r' : c));
}

/** normalise(texto) → clave de voz, igual que VoiceSystem.registerAll (la última gana, como Map.set). */
export function loadVoiceMap(root = DEFAULT_ROOT) {
  const src = fs.readFileSync(path.join(root, VOICE_CONFIG), 'utf8');
  const start = src.indexOf('export const VOICE_TEXT_MAP');
  if (start < 0) throw new Error(`${VOICE_CONFIG}: no está VOICE_TEXT_MAP`);
  const end = src.indexOf('\n];', start);
  const body = src.slice(start, end);
  const re = /\{ text: '((?:[^'\\]|\\.)*)', key: '((?:[^'\\]|\\.)*)' \}/g;
  const map = new Map();
  for (const m of body.matchAll(re)) map.set(normalise(decodeQuoted(m[1])), decodeQuoted(m[2]));
  return map;
}

function voiceOf(text, voiceMap, root) {
  const key = voiceMap.get(normalise(text));
  if (!key) return null;
  const file = `${VOICE_DIR}/${key}.mp3`;
  return fs.existsSync(path.join(root, file)) ? { key, file } : null;
}

// ── LOOK en el estado inicial ────────────────────────────────────────────────────────────────────────────────────

const CONDITIONALS = new Set(['ifFlag', 'ifHasItem', 'ifVisited', 'ifWalletConnected', 'web3Require']);

/**
 * Frases que dice Dex al mirar, en el estado inicial (flags a false, sin inventario, sin cartera: el build Funtico no
 * tiene web3). Recorre el script como ScriptEngine: en cada condicional toma `else`. Solo cuenta `say`/`sayBrief` de
 * Dex (sin speaker y sin pantalla).
 */
export function initialLookLines(ops, voices) {
  const lines = [];
  const walk = (list) => {
    for (const op of list ?? []) {
      if (!op || typeof op !== 'object') continue;
      if (op.op === 'say' || op.op === 'sayBrief') {
        if (typeof op.text === 'string' && normalise(op.text) && !op.screen && speakerFor(op.speaker, voices) === 'player') lines.push(op.text);
      } else if (CONDITIONALS.has(op.op)) {
        walk(op.else);
      }
    }
  };
  walk(ops);
  return lines;
}

/** Visible al empezar la partida (HotspotVisibility con todo a false). */
export function visibleAtStart(hs) {
  if (hs.showWhenFlag) return false;
  const conds = hs.hideWhen === undefined ? [] : Array.isArray(hs.hideWhen) ? hs.hideWhen : [hs.hideWhen];
  // `!x` se cumple con todo a false; `x` no. Oculto si TODAS se cumplen.
  if (conds.length && conds.every((c) => String(c).trim().startsWith('!'))) return false;
  return true;
}

const nameWords = (name) => String(name).toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^a-z]+/)
  .filter((w) => w.length >= 3 && !STOP.has(w)).map((w) => w.replace(/s$/, ''));

/** Frase de SYMPTOM: la primera que no dice el nombre del objetivo; si todas lo dicen, la primera. */
function pickPhrase(lines, name, extra = []) {
  const words = nameWords(name);
  const leaks = (t) => { const n = ` ${normalise(t)} `; return words.some((w) => n.includes(` ${w} `) || n.includes(` ${w}s `)); };
  const clean = lines.findIndex((t) => !leaks(t));
  const i = clean >= 0 ? clean : 0;
  // F8.1: redacciones alternativas = las demás frases que tampoco dicen el nombre (distintas), hasta MAX_PHRASES
  const alts = [];
  const seen = new Set();
  for (const t of [lines[i], ...lines.filter((t) => !leaks(t)), ...extra.filter((t) => !leaks(t))]) {
    const n = normalise(t);
    if (!seen.has(n) && alts.length < MAX_PHRASES) { seen.add(n); alts.push(t); }
  }
  return { index: i, nameLeak: leaks(lines[i]), alts };
}

export function overlapFrac(a, b) {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (ix * iy) / Math.min(a.w * a.h, b.w * b.h);
}

function pxBox(b, world) {
  return { x: (b.x / 100) * world.width, y: (b.y / 100) * world.height, w: (b.w / 100) * world.width, h: (b.h / 100) * world.height };
}

function similar(a, b, world) {
  const wa = nameWords(a.name);
  if (nameWords(b.name).some((w) => wa.includes(w))) return true;
  const pa = pxBox(a.bounds, world);
  const pb = pxBox(b.bounds, world);
  const within = (r) => r >= 1 / SIMILAR_RATIO && r <= SIMILAR_RATIO;
  if (!within((pa.w * pa.h) / (pb.w * pb.h)) || !within((pa.w / pa.h) / (pb.w / pb.h))) return false;
  const dx = Math.abs(pa.x + pa.w / 2 - (pb.x + pb.w / 2));
  const dy = Math.abs(pa.y + pa.h / 2 - (pb.y + pb.h / 2));
  const side = Math.max(pa.w, pa.h, pb.w, pb.h);
  return Math.hypot(dx, dy) < NEAR_FACTOR * side;
}

// ── chad_fud ─────────────────────────────────────────────────────────────────────────────────────────────────────

const LEARNED = /^fud_r\d+$/;

/**
 * Rondas del duelo: nodos con elecciones cuya condición es una réplica aprendida (`fud_rN`). Buena = la que no lleva
 * al nodo `lose`. Se descartan la salida de «no la sé» (`!fud_rN`) y las que piden otra cosa (el Rare Pepe de i7):
 * una ronda solo entra si queda exactamente una buena entre sus réplicas.
 */
export function relapseRounds(tree, voiceMap, root) {
  const rounds = [];
  const order = [];
  // orden del árbol: desde start, siguiendo la réplica buena
  const seen = new Set();
  const visit = (id) => {
    if (!id || seen.has(id) || !tree.nodes[id]) return;
    seen.add(id);
    order.push(id);
    const node = tree.nodes[id];
    if (node.next) visit(node.next);
    for (const c of node.choices ?? []) visit(c.next);
  };
  visit(tree.start);
  for (const id of order) {
    const node = tree.nodes[id];
    const opts = (node.choices ?? []).filter((c) => typeof c.when === 'string' && LEARNED.test(c.when));
    if (opts.length < 2) continue;
    const good = opts.filter((c) => c.next !== 'lose');
    if (good.length !== 1) continue;
    rounds.push({
      id,
      fud: node.text,
      fudVoice: voiceOf(node.text, voiceMap, root),
      options: opts.map((c) => ({ text: c.text, learn: c.when, voice: voiceOf(c.text, voiceMap, root) })),
      correct: opts.indexOf(good[0]),
    });
  }
  return rounds;
}

const h8 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/**
 * F8.1: rondas escritas para Triage (scripts/funtico/triage-relapse-extra.json, textos es/ja en i18n/triage). Como en
 * el duelo, las réplicas malas son las buenas de OTRAS rondas: 3 elegidas por hash (determinista, sin azar) entre todas
 * las del bote; el orden de las opciones también por hash (generateRun lo vuelve a barajar con la semilla).
 */
export function extraRelapseRounds(root, treeRounds) {
  const file = path.join(root, RELAPSE_EXTRA);
  if (!fs.existsSync(file)) return [];
  const extra = JSON.parse(fs.readFileSync(file, 'utf8')).rounds;
  const good = [
    ...treeRounds.map((r) => ({ id: r.id, text: r.options[r.correct].text })),
    ...extra.map((r) => ({ id: r.id, text: r.comeback.en })),
  ];
  return extra.map((r) => {
    const wrong = good.filter((g) => g.id !== r.id).sort((a, b) => h8(`${r.id}:${a.id}`).localeCompare(h8(`${r.id}:${b.id}`)))
      .slice(0, RELAPSE_OPTIONS - 1).map((g) => g.text);
    const texts = [r.comeback.en, ...wrong].sort((a, b) => h8(`${r.id}|${a}`).localeCompare(h8(`${r.id}|${b}`)));
    return {
      id: r.id,
      fud: r.fud.en,
      fudVoice: null,
      options: texts.map((text) => ({ text, learn: null, voice: null })),
      correct: texts.indexOf(r.comeback.en),
      source: 'triage',
    };
  });
}

// ── catálogo ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Lee los objetivos extra → { escena: [...] }. */
export function loadExtraTargets(root = DEFAULT_ROOT) {
  const file = path.join(root, TARGETS_EXTRA);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

/**
 * Objetivos extra de una escena, con la misma forma que los demás más `source: 'triage'`. El cubo sale de la misma
 * regla (tamaño y vecinos parecidos, contando hotspots y extras); el de los objetivos de siempre no cambia. Un extra
 * mal puesto es un error del fichero, no un descarte: revienta con el motivo.
 */
function extraTargets(sceneId, world, list, existing) {
  const all = [...existing.map((t) => ({ id: t.id, name: t.name, bounds: t.bounds })),
    ...list.map((e) => ({ id: `${sceneId}:${e.id}`, name: e.name.en, bounds: ensureMinBox({ ...e.bounds }, world) }))];
  return list.map((e) => {
    const id = `${sceneId}:${e.id}`;
    const fail = (why) => { throw new Error(`${TARGETS_EXTRA}: ${id}: ${why}`); };
    if (!/^ex_[a-z0-9_]+$/.test(e.id)) fail('el id tiene que empezar por ex_');
    const self = all.find((o) => o.id === id);
    const { bounds } = self;
    const clash = all.find((o) => o !== self && overlapFrac(bounds, o.bounds) > MAX_OVERLAP_EXTRA);
    if (clash) fail(`solapa ${Math.round(overlapFrac(bounds, clash.bounds) * 100)} % con ${clash.id}`);
    const chance = chanceBound(bounds, layoutView(PORTRAIT.w, PORTRAIT.h, world).viewPct);
    if (chance > SYMPTOM_CHANCE_MAX) fail(`área: un toque al azar acierta ${chance.toFixed(3)} > 1/5`);
    const lines = e.phrases.map((p) => p.en);
    const pick = pickPhrase(lines, e.name.en);
    if (pick.alts.length !== lines.length || pick.nameLeak) fail('una frase dice el nombre, está repetida o pasa de MAX_PHRASES');
    const px = pxBox(bounds, world);
    const size = Math.sqrt(px.w * px.h) / world.height;
    const neighbours = all.filter((o) => o !== self && similar(self, o, world)).map((o) => o.id);
    const effective = neighbours.length ? size * SIMILAR_PENALTY : size;
    return {
      id,
      scene: sceneId,
      hotspot: e.id,
      name: e.name.en,
      bounds,
      hotspotBounds: { ...e.bounds },
      look: lines,
      phrase: lines[0],
      voice: null,
      phrases: lines.map((text) => ({ text, voice: null })),
      nameLeak: false,
      size: r4(size),
      effective: r4(effective),
      similar: neighbours,
      bucket: effective < HARD_SIZE ? 'hard' : effective >= EASY_SIZE ? 'easy' : 'medium',
      source: 'triage',
    };
  });
}

function readScene(root, id) {
  return JSON.parse(fs.readFileSync(path.join(root, 'assets/scenes', id, 'scene.json'), 'utf8'));
}

/** Construye el catálogo (objeto JSON) y la lista de descartes con su motivo. */
export function buildCatalog({ root = DEFAULT_ROOT, scenes = DEFAULT_SCENES } = {}) {
  const voices = loadVoices(root);
  const voiceMap = loadVoiceMap(root);
  const out = { schema: CATALOG_SCHEMA, units: 'percent-of-world', scenes: {}, targets: [], relapse: null };
  const excluded = [];
  const extraFile = path.join(root, PHRASES_EXTRA);
  const phrasesExtra = fs.existsSync(extraFile) ? JSON.parse(fs.readFileSync(extraFile, 'utf8')) : {};
  const targetsExtra = loadExtraTargets(root);
  for (const sceneId of scenes) {
    const data = readScene(root, sceneId);
    const world = data.render?.world;
    if (!world?.width || !world?.height) throw new Error(`${sceneId}: falta render.world`);
    out.scenes[sceneId] = { world: { width: world.width, height: world.height }, background: `assets/scenes/${sceneId}/${data.assets?.background ?? 'background.png'}` };
    const all = (data.regions?.hotspots ?? []).filter((h) => h && h.bounds);
    const visible = all.filter(visibleAtStart);
    const cands = [];
    for (const hs of all) {
      const why = (reason) => excluded.push({ id: `${sceneId}:${hs.id}`, reason });
      if (EXCLUDE[`${sceneId}:${hs.id}`]) { why(`excluido a mano: ${EXCLUDE[`${sceneId}:${hs.id}`]}`); continue; }
      if (!visibleAtStart(hs)) { why('no visible al empezar (showWhenFlag/hideWhen)'); continue; }
      const lines = initialLookLines(hs.scripts?.LOOK, voices);
      if (!lines.length) { why('sin frase LOOK de Dex en el estado inicial'); continue; }
      const px = pxBox(hs.bounds, world);
      if (Math.min(px.w, px.h) < MIN_SIDE_PX) { why(`lado menor ${Math.round(Math.min(px.w, px.h))} px < ${MIN_SIDE_PX}`); continue; }
      const clash = visible.find((o) => o !== hs && overlapFrac(hs.bounds, o.bounds) > MAX_OVERLAP);
      if (clash) { why(`solapa > ${MAX_OVERLAP * 100} % con ${clash.id}`); continue; }
      cands.push({ hs, lines, px });
    }
    // frases repetidas dentro del catálogo: SYMPTOM sería ambiguo → fuera las dos
    const firstNorm = (c) => normalise(c.lines[pickPhrase(c.lines, c.hs.name).index]);
    const dup = new Set();
    const seen = new Map();
    for (const c of cands) { const n = firstNorm(c); if (seen.has(n)) { dup.add(n); } else seen.set(n, c); }
    for (const c of cands) {
      const id = `${sceneId}:${c.hs.id}`;
      if (dup.has(firstNorm(c))) { excluded.push({ id, reason: 'frase LOOK repetida en otro objetivo' }); continue; }
      const size = Math.sqrt(c.px.w * c.px.h) / world.height;
      const neighbours = cands.filter((o) => o !== c && similar(c.hs, o.hs, world)).map((o) => `${sceneId}:${o.hs.id}`);
      const effective = neighbours.length ? size * SIMILAR_PENALTY : size;
      const bucket = effective < HARD_SIZE ? 'hard' : effective >= EASY_SIZE ? 'easy' : 'medium';
      const pick = pickPhrase(c.lines, c.hs.name, (phrasesExtra[id] ?? []).map((p) => p.en));
      const phrase = c.lines[pick.index];
      const bounds = ensureMinBox({ ...(TRIM[id] ?? c.hs.bounds) }, world);
      const chance = chanceBound(bounds, layoutView(PORTRAIT.w, PORTRAIT.h, world).viewPct);
      if (chance > SYMPTOM_CHANCE_MAX) { excluded.push({ id, reason: `área: un toque al azar acierta ${chance.toFixed(2)} > 1/5 (sin TRIM)` }); continue; }
      out.targets.push({
        id,
        scene: sceneId,
        hotspot: c.hs.id,
        name: c.hs.name,
        bounds,
        hotspotBounds: { x: c.hs.bounds.x, y: c.hs.bounds.y, w: c.hs.bounds.w, h: c.hs.bounds.h },
        look: c.lines,
        phrase,
        voice: voiceOf(phrase, voiceMap, root),
        phrases: pick.alts.map((text) => ({ text, voice: voiceOf(text, voiceMap, root) })),
        nameLeak: pick.nameLeak,
        size: r4(size),
        effective: r4(effective),
        similar: neighbours,
        bucket,
      });
    }
    out.targets.push(...extraTargets(sceneId, world, targetsExtra[sceneId] ?? [], out.targets.filter((t) => t.scene === sceneId)));
  }
  const pool = readScene(root, 'recovery_pool');
  const tree = pool.dialogues?.chad_fud;
  if (!tree) throw new Error('recovery_pool: no está el árbol chad_fud');
  const treeRounds = relapseRounds(tree, voiceMap, root).map((r) => ({ ...r, source: 'chad_fud' }));
  out.relapse = { scene: 'recovery_pool', tree: 'chad_fud', rounds: [...treeRounds, ...extraRelapseRounds(root, treeRounds)] };
  out.hash = catalogHash(out);
  return { catalog: out, excluded };
}

/** JSON con claves ordenadas: lo que se hashea. */
export function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

/** sha256 (hex) del catálogo sin su campo hash. */
export function catalogHash(catalog) {
  const { hash: _hash, ...rest } = catalog;
  return crypto.createHash('sha256').update(canonicalJson(rest), 'utf8').digest('hex');
}

export function serialize(catalog) {
  return `${JSON.stringify(catalog, null, 2)}\n`;
}

function report({ catalog, excluded }) {
  const rows = [];
  for (const t of catalog.targets) rows.push(`${t.bucket.padEnd(6)} ${t.size.toFixed(3)} ${t.effective.toFixed(3)} ${t.id.padEnd(34)} ${t.voice ? 'voz' : '---'} ${t.nameLeak ? 'NOMBRE' : '      '} ${t.similar.join(',')}`);
  rows.push('', 'Descartes:', ...excluded.map((e) => `  ${e.id}: ${e.reason}`), '', 'RELAPSE:');
  for (const r of catalog.relapse.rounds) rows.push(`  ${r.id}: ${r.options.length} opciones, buena ${r.correct}, voz FUD ${r.fudVoice ? 'sí' : 'no'}`);
  const count = {};
  for (const t of catalog.targets) count[`${t.scene}/${t.bucket}`] = (count[`${t.scene}/${t.bucket}`] ?? 0) + 1;
  rows.push('', JSON.stringify(count), `hash ${catalog.hash}`);
  return rows.join('\n');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const root = path.resolve(opt('--root') ?? DEFAULT_ROOT);
  const scenes = opt('--scenes')?.split(',').map((s) => s.trim()).filter(Boolean) ?? DEFAULT_SCENES;
  const built = buildCatalog({ root, scenes });
  const text = serialize(built.catalog);
  const file = path.join(root, CATALOG_FILE);
  if (args.includes('--report')) {
    console.log(report(built));
  } else if (args.includes('--check')) {
    const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (cur !== text) {
      console.error(`build-triage-catalog: ${CATALOG_FILE} no está al día (node scripts/funtico/build-triage-catalog.mjs y commit)`);
      process.exit(1);
    }
    console.log(`build-triage-catalog: al día (${built.catalog.targets.length} objetivos, hash ${built.catalog.hash.slice(0, 12)})`);
  } else {
    fs.writeFileSync(file, text);
    console.log(`build-triage-catalog: ${CATALOG_FILE} (${built.catalog.targets.length} objetivos, ${built.excluded.length} descartes, hash ${built.catalog.hash.slice(0, 12)})`);
  }
}
