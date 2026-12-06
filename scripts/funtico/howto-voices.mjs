#!/usr/bin/env node
// F8.2 (plan FUNTICO_ADVENTURE): voz de Dex para el HOW TO PLAY (en/es/ja), con ElevenLabs.
//
//   node scripts/funtico/howto-voices.mjs --dry-run
//   node scripts/funtico/howto-voices.mjs --limite-creditos 2000
//
// Texto: el subtítulo de cada paso (`howto.<modo>.<n>.body` de src/funtico/i18n/locales/<lang>.json), el mismo que
// enseña el bocadillo. Voz y ajustes: los del papel `player` (Dex) de scripts/voices/elevenlabs-cast.json; la llamada a
// la API y el posproceso (mono 24 kHz, volumen a -26 LUFS) son los de scripts/voices/eleven-tts.mjs, reutilizados tal cual.
// Salida: assets/audio/funtico/howto/<lang>/<modo>_<n>.mp3 (la carga en diferido src/funtico/guide/voice.ts).
// Caché: scripts/funtico/howto-voices.done.json guarda la firma (texto + voz + ajustes) por pista; lo que no cambia no
// se vuelve a pedir. Gasto: una línea por llamada en ~/srv/orquestador/planes/FUNTICO_ADVENTURE/elevenlabs-gasto.tsv.
// La clave sale de $ELEVENLABS_API_KEY o ~/.secrets/elevenlabs.key y no se imprime nunca.
//
// F10.5b: `--set hud` genera la voz de Dex del tutorial de los iconos del HUD (común a los dos builds): los `body` de
// HUD_STEPS en src/ui/HudTutorial.ts (inglés, en orden) traducidos con el catálogo común src/i18n/adventure/<lang>.json;
// salida assets/audio/hud/<lang>/hud_<n>.mp3 (misma voz, modelo, posproceso, caché y apunte de gasto).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { apiKey, postprocess, roleConfig, tts } from '../voices/eleven-tts.mjs';
import { adventureKey } from '../i18n/i18n-extract.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LANGS = ['en', 'es', 'ja'];
const MODES = ['triage', 'campaign'];
const si = process.argv.indexOf('--set');
const SET = si >= 0 ? process.argv[si + 1] : 'howto';
if (!['howto', 'hud'].includes(SET)) { console.error('--set howto|hud'); process.exit(2); }
const OUT = SET === 'hud' ? 'assets/audio/hud' : 'assets/audio/funtico/howto';
const DONE = 'scripts/funtico/howto-voices.done.json';
const TSV = path.join(os.homedir(), 'srv/orquestador/planes/FUNTICO_ADVENTURE/elevenlabs-gasto.tsv');

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const li = args.indexOf('--limite-creditos');
const limit = li >= 0 ? Number(args[li + 1]) : NaN;
if (!dry && !Number.isFinite(limit)) { console.error('falta --limite-creditos <n> (o --dry-run)'); process.exit(2); }

const cast = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/voices/elevenlabs-cast.json'), 'utf8'));
const cfg = roleConfig(cast, 'player');
if (!cfg) throw new Error('el papel player (Dex) no está en ElevenLabs');
const doneFile = path.join(ROOT, DONE);
const done = fs.existsSync(doneFile) ? JSON.parse(fs.readFileSync(doneFile, 'utf8')) : {};

const todo = [];
function queue(id, text) {
  const sig = crypto.createHash('sha256').update(JSON.stringify([text, cfg.voice_id, cfg.model, cfg.voice_settings, cfg.loudness_lufs])).digest('hex').slice(0, 16);
  const out = path.join(ROOT, OUT, `${id.replace(/^hud\//, '')}.mp3`);
  if (done[id] === sig && fs.existsSync(out)) return;
  todo.push({ id, sig, out, est: Math.ceil(text.length * cfg.credits_per_char), line: { tts: text }, cfg });
}
if (SET === 'hud') {
  const src = fs.readFileSync(path.join(ROOT, 'src/ui/HudTutorial.ts'), 'utf8');
  const bodies = [...src.matchAll(/body: \(\) => localize\('((?:[^'\\]|\\.)+)', 'ui'\)/g)].map((m) => m[1].replace(/\\(.)/g, '$1'));
  if (bodies.length !== 3) throw new Error(`HUD_STEPS: esperaba 3 body, hay ${bodies.length}`);
  for (const lang of LANGS) {
    const cat = JSON.parse(fs.readFileSync(path.join(ROOT, `src/i18n/adventure/${lang}.json`), 'utf8'));
    const dict = cat.strings ?? cat;
    bodies.forEach((en, i) => {
      const text = lang === 'en' ? en : dict[adventureKey(en)];
      if (!text) throw new Error(`falta la traducción ${lang} de «${en}»`);
      queue(`hud/${lang}/hud_${i + 1}`, text);
    });
  }
}
for (const lang of SET === 'hud' ? [] : LANGS) {
  const dict = JSON.parse(fs.readFileSync(path.join(ROOT, `src/funtico/i18n/locales/${lang}.json`), 'utf8'));
  for (const mode of MODES) for (const n of [1, 2, 3]) {
    const text = dict[`howto.${mode}.${n}.body`];
    if (!text) throw new Error(`falta howto.${mode}.${n}.body en ${lang}`);
    const id = `${lang}/${mode}_${n}`;
    const sig = crypto.createHash('sha256').update(JSON.stringify([text, cfg.voice_id, cfg.model, cfg.voice_settings, cfg.loudness_lufs])).digest('hex').slice(0, 16);
    const out = path.join(ROOT, OUT, `${id}.mp3`);
    if (done[id] === sig && fs.existsSync(out)) continue;
    todo.push({ id, sig, out, est: Math.ceil(text.length * cfg.credits_per_char), line: { tts: text }, cfg });
  }
}
const est = todo.reduce((s, x) => s + x.est, 0);
console.log(`pendientes ${todo.length} pistas, ~${est} créditos estimados (voz ${cfg.name}, ${cfg.model})`);
if (dry || !todo.length) process.exit(0);

const key = apiKey();
let spent = 0;
let fails = 0;
const tmp = fs.mkdtempSync(path.join('/var/tmp', 'howto-voices-'));
for (const x of todo) {
  if (spent + x.est > limit) { console.log(`límite de créditos: paro antes de ${x.id}`); break; }
  try {
    const { buf, cost } = await tts(key, x);
    spent += cost;
    const raw = path.join(tmp, 'raw.mp3');
    fs.writeFileSync(raw, buf);
    fs.mkdirSync(path.dirname(x.out), { recursive: true });
    postprocess(raw, x.out, cfg);
    done[x.id] = x.sig;
    fs.writeFileSync(doneFile, JSON.stringify(done, null, 1) + '\n');
    const stamp = new Date(Date.now() + 3600e3).toISOString().slice(0, 16);
    try { fs.appendFileSync(TSV, `${stamp}\t${SET === 'hud' ? 'F10.5b voz de Dex tutorial HUD' : 'F8.2 voz de Dex how-to'} ${x.id} (${cfg.model})\t${cost}\t0\n`); } catch { /* sin tsv */ }
    console.log(`ok ${x.id} ${cost} créditos ${fs.statSync(x.out).size} B`);
  } catch (e) {
    fails++;
    console.log(`FALLO ${x.id}: ${String(e.message).slice(0, 200)}`);
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`créditos gastados ${spent}, fallos ${fails}`);
process.exit(fails ? 1 : 0);
