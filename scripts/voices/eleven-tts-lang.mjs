#!/usr/bin/env node
// F11 (plan FUNTICO): voces de la aventura en es/ja con ElevenLabs, las MISMAS voces por papel que en inglés.
//
//   node scripts/voices/eleven-tts-lang.mjs --lang es --dry-run
//   node scripts/voices/eleven-tts-lang.mjs --lang es --limite-creditos 45000 [--max-lineas N] [--keys k1,k2] [--orden historia]
//   node scripts/voices/eleven-tts-lang.mjs --manifiesto          (solo reescribe src/config/voice-lang/*.json)
//
// Fuente: qa/voices-script.lock.json (clave, papel, texto inglés) + el catálogo de la aventura (src/i18n/adventure/<lang>.json,
// clave = adventureKey del texto inglés). Una línea del lock sin traducción no se genera: es una frase vieja que el juego ya
// no dice (así se quitan los duplicados de voice.config.ts sin tocarlo). Salida: assets/audio/voice/<lang>/<clave>.mp3, con el
// mismo procesado que el inglés (mono 24 kHz, volumen a loudness_lufs). Caché/reanudación en
// scripts/voices/elevenlabs-done.<lang>.json (firma = texto traducido + voz + modelo + ajustes). Al acabar reescribe
// src/config/voice-lang/<lang>.json (claves con mp3), que el motor usa para pedir la voz del idioma y, si falta, la inglesa.
// Gasto: una línea por lote en --tsv (por defecto el elevenlabs-gasto.tsv del plan FUNTICO_ADVENTURE).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { roleConfig, tts, postprocess, apiKey } from './eleven-tts.mjs';
import { ttsText } from './script-lock.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const LANGS = ['es', 'ja'];
const DEFAULT_TSV = path.join(os.homedir(), 'srv/orquestador/planes/FUNTICO_ADVENTURE/elevenlabs-gasto.tsv');

/** Copia de adventureKey (src/i18n/adventureCore.ts). */
export function adventureKey(text) {
  const s = String(text).replace(/\s+/g, ' ').trim();
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/** Texto para el TTS en el idioma: sin acotaciones (*…* y, en ja, （…） de una sola palabra o gesto). */
export function ttsLang(text, lang) {
  let t = ttsText(text);
  if (lang === 'ja') t = t.replace(/[＊*][^＊*\n]{1,40}[＊*]/g, ' ').replace(/\s+/g, ' ').trim();
  return t;
}

// Orden «historia»: Dex y la gente de la historia primero (diálogo y escena), luego respuestas de objetos y de fallo.
const CAT_ORDER = { dialogo: 0, escena: 1, objetos: 2, fallo: 3 };

function parseArgs(argv) {
  const o = { lang: null, dryRun: false, limit: Infinity, max: Infinity, keys: null, tsv: DEFAULT_TSV, root: ROOT, lote: 25, manifest: false, languageCode: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--lang') o.lang = next();
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--limite-creditos') o.limit = Number(next());
    else if (a === '--max-lineas') o.max = Number(next());
    else if (a === '--keys') o.keys = new Set(next().split(',').map((s) => s.trim()).filter(Boolean));
    else if (a === '--tsv') o.tsv = next();
    else if (a === '--root') o.root = path.resolve(next());
    else if (a === '--lote') o.lote = Math.max(1, Number(next()));
    else if (a === '--manifiesto') o.manifest = true;
    else if (a === '--sin-language-code') o.languageCode = false;
    else throw new Error(`argumento desconocido: ${a}`);
  }
  if (!o.manifest && !LANGS.includes(o.lang)) throw new Error('falta --lang es|ja');
  if (!o.manifest && !o.dryRun && !Number.isFinite(o.limit)) throw new Error('falta --limite-creditos <n> (o --dry-run)');
  return o;
}

const readJson = (f, fb) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fb);
function writeJson(file, obj) {
  fs.writeFileSync(file + '.tmp', JSON.stringify(obj, null, 1) + '\n');
  fs.renameSync(file + '.tmp', file);
}

export function writeManifest(root, lang) {
  const dir = path.join(root, 'assets/audio/voice', lang);
  const keys = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.mp3')).map((f) => f.slice(0, -4)).sort() : [];
  const out = path.join(root, 'src/config/voice-lang', `${lang}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(keys) + '\n');
  return keys.length;
}

function pendingFor(o, lock, cast, table, done) {
  const out = [];
  const seen = new Set();
  for (const line of lock.lines) {
    if (o.keys && !o.keys.has(line.key)) continue;
    if (seen.has(line.key)) continue;
    const tr = table[adventureKey(line.text)];
    if (!tr) continue; // frase que el juego ya no dice (o sin traducir)
    const cfg = roleConfig(cast, line.role);
    if (!cfg) continue;
    seen.add(line.key);
    const text = ttsLang(tr, o.lang);
    if (!text) continue;
    const sig = crypto.createHash('sha256').update(JSON.stringify([o.lang, text, cfg.voice_id, cfg.model, cfg.voice_settings, cfg.ffmpeg_filter, cfg.loudness_lufs])).digest('hex').slice(0, 16);
    if (done[line.key]?.sig === sig) continue;
    out.push({ line: { ...line, tts: text, chars: text.length }, cfg, sig, est: Math.ceil(text.length * cfg.credits_per_char) });
  }
  out.sort((a, b) => (CAT_ORDER[a.line.category] ?? 9) - (CAT_ORDER[b.line.category] ?? 9) || (a.line.key < b.line.key ? -1 : 1));
  return out.slice(0, o.max);
}

const nowCET = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 16);

async function main(argv) {
  const o = parseArgs(argv);
  if (o.manifest) { for (const l of LANGS) console.log(`${l}: ${writeManifest(o.root, l)} claves`); return 0; }
  const lock = readJson(path.join(o.root, 'qa/voices-script.lock.json'), null);
  const cast = readJson(path.join(o.root, 'scripts/voices/elevenlabs-cast.json'), null);
  const table = readJson(path.join(o.root, `src/i18n/adventure/${o.lang}.json`), {}).strings ?? {};
  const doneFile = path.join(o.root, `scripts/voices/elevenlabs-done.${o.lang}.json`);
  const done = readJson(doneFile, {});
  const todo = pendingFor(o, lock, cast, table, done);

  const by = {};
  for (const t of todo) { const r = (by[t.line.role] ??= { lines: 0, chars: 0, est: 0 }); r.lines++; r.chars += t.line.chars; r.est += t.est; }
  const tot = todo.reduce((a, t) => ({ lines: a.lines + 1, chars: a.chars + t.line.chars, est: a.est + t.est }), { lines: 0, chars: 0, est: 0 });
  console.log(`[${o.lang}] pendiente por papel:`, JSON.stringify(by));
  console.log(`[${o.lang}] TOTAL ${tot.lines} líneas, ${tot.chars} caracteres, ≈${tot.est} créditos (tarifa medida)`);
  if (o.dryRun || !todo.length) { if (!todo.length) writeManifest(o.root, o.lang); return 0; }

  const key = apiKey();
  const tmp = fs.mkdtempSync(path.join('/var/tmp', `eleven-${o.lang}-`));
  const outDir = path.join(o.root, 'assets/audio/voice', o.lang);
  fs.mkdirSync(outDir, { recursive: true });
  let spent = 0, ok = 0;
  const failed = [];
  try {
    outer: for (let i = 0; i < todo.length; i += o.lote) {
      const batch = [];
      let est = 0;
      for (const t of todo.slice(i, i + o.lote)) { if (spent + est + t.est > o.limit) break; batch.push(t); est += t.est; }
      if (!batch.length) { console.log(`límite de ${o.limit} créditos: paro (gastados ${spent})`); break; }
      fs.appendFileSync(o.tsv, `${nowCET()}\tF11 voces ${o.lang} ${[...new Set(batch.map((t) => t.line.role))].join(',')}: ${batch.length} clips (${batch[0].cfg.model}, ${batch.reduce((n, t) => n + t.line.chars, 0)} car.)\t${est}\t0\n`);
      for (const t of batch) {
        try {
          const call = o.languageCode ? { ...t, cfg: { ...t.cfg }, languageCode: o.lang } : t;
          const { buf, cost } = await tts(key, call);
          spent += cost;
          const raw = path.join(tmp, `${t.line.key}.api.mp3`);
          fs.writeFileSync(raw, buf);
          const pp = postprocess(raw, path.join(outDir, `${t.line.key}.mp3`), t.cfg);
          fs.unlinkSync(raw);
          done[t.line.key] = { sig: t.sig, role: t.line.role, voice: t.cfg.name, model: t.cfg.model, cost, lufs_in: Number.isFinite(pp.lufs_in) ? pp.lufs_in : null };
          writeJson(doneFile, Object.fromEntries(Object.keys(done).sort().map((k) => [k, done[k]])));
          ok++;
          if (ok % 50 === 0 || ok === 1) console.log(`[${o.lang} ${ok}/${todo.length}] OK ${t.line.key} (${cost} cr., total ${spent})`);
        } catch (e) {
          failed.push(t.line.key);
          console.error(`FALLO ${t.line.key}: ${e.message}`);
          if (/quota|401|402/.test(e.message) || (failed.length >= 10 && failed.length > ok)) { console.error('paro'); break outer; }
        }
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(`manifiesto ${o.lang}: ${writeManifest(o.root, o.lang)} claves`);
  }
  console.log(`[${o.lang}] hechos ${ok}, fallos ${failed.length}, créditos (character-cost) ${spent}`);
  return failed.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 2; });
}
