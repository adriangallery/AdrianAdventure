#!/usr/bin/env node
// F12.5 (plan FUNTICO_ADVENTURE): ¿cuánto de una sala se sabe ya quien juega mucho? Simula N jugadores que juegan
// `rooms` salas seguidas (5 por sala, todos con la misma semilla; en cada ronda se vuelven a repartir) y mide qué parte
// de los objetivos de la sala siguiente ya le había salido a cada uno. Usa la generateRun REAL y la semilla con la misma
// forma que la del servidor (HMAC-SHA256 en hex, como seedFor de save-server/funtico-triage-runs.js).
//
//   node scripts/funtico/triage-room-variety.mjs                      1.000 jugadores, 20 salas; rc 1 si pasa del tope
//   opciones: --players 1000 --rooms 20 --seed f12-5 --catalog <fichero> --curve
//
// «Visto» = el mismo objetivo (id) en CUALQUIER sala anterior: con otra redacción, otro recorte o como SYMPTOM en vez
// de SAMPLE, sigue siendo el mismo. En RELAPSE, la misma ronda aunque cambie el orden de las respuestas. Se cuenta todo
// lo que trae la sala (supone que el jugador llega al final: el caso peor).
// Las dos familias se miden por separado y las DOS tienen que cumplir el tope: la media escondería una mala.
import fs from 'node:fs';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { generateRun, BUCKETS } from '../../src/funtico/triage/triage.js';
import { createRng } from '../../src/funtico/triage/rng.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Parte máxima de la sala 21 ya vista tras 20 salas (F12.5). */
export const ROOM_SEEN_MAX = 0.5;
export const ROOM_SIZE = 5;

/** → { targets, relapse, all, buckets, curve } (0–1). `curve[r]` = lo mismo medido en la sala r+1 (r salas jugadas). */
export function measureRoomVariety(catalog, { players = 1000, rooms = 20, seed = 'f12-5' } = {}) {
  const rng = createRng(`room-variety:${seed}`);
  const seen = Array.from({ length: players }, () => new Set());
  const ids = Array.from({ length: players }, (_, i) => i);
  const curve = [];
  let last = null;
  for (let r = 0; r <= rooms; r++) {
    const order = rng.shuffle(ids);
    const tally = {};
    const count = (k, hit) => { const c = (tally[k] ??= [0, 0]); c[0] += hit; c[1]++; };
    for (let i = 0; i < players; i += ROOM_SIZE) {
      const { stations } = generateRun(createHmac('sha256', seed).update(`${r}:${i / ROOM_SIZE}`).digest('hex'), catalog);
      for (const p of order.slice(i, i + ROOM_SIZE)) {
        // primero se mide contra lo de antes y luego se apunta
        for (const st of stations) {
          const hit = seen[p].has(st.obj) ? 1 : 0;
          count('all', hit);
          count(st.kind === 'relapse' ? 'relapse' : 'targets', hit);
          if (st.kind !== 'relapse') count(st.bucket, hit);
        }
        for (const st of stations) seen[p].add(st.obj);
      }
    }
    const f = (k) => (tally[k] ? tally[k][0] / tally[k][1] : 0);
    last = { targets: f('targets'), relapse: f('relapse'), all: f('all'), buckets: Object.fromEntries(BUCKETS.map((b) => [b, f(b)])) };
    curve.push({ targets: last.targets, relapse: last.relapse, all: last.all });
  }
  return { ...last, curve };
}

/** Bote mínimo para que, sacando `perRun` por sala al azar y por igual, lo visto tras `rooms` salas sea ≤ max. */
export function neededPool(perRun, rooms = 20, max = ROOM_SEEN_MAX) {
  let n = perRun;
  while (1 - (1 - perRun / n) ** rooms > max) n++;
  return n;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
  const players = Number(opt('--players', 1000));
  const rooms = Number(opt('--rooms', 20));
  const catalog = JSON.parse(fs.readFileSync(path.resolve(ROOT, opt('--catalog', 'src/funtico/triage/catalog.json')), 'utf8'));
  const m = measureRoomVariety(catalog, { players, rooms, seed: opt('--seed', 'f12-5') });
  const pct = (v) => `${(v * 100).toFixed(1)} %`;
  console.log(`catálogo ${String(catalog.hash).slice(0, 12)} · ${players} jugadores, ${rooms} salas de ${ROOM_SIZE} · ya visto en la sala ${rooms + 1} (tope ${pct(ROOM_SEEN_MAX)}):`);
  console.log(`  SAMPLE/SYMPTOM ${pct(m.targets)} (${BUCKETS.map((b) => `${b} ${pct(m.buckets[b])}`).join(' · ')})`);
  console.log(`  RELAPSE        ${pct(m.relapse)}`);
  console.log(`  toda la sala   ${pct(m.all)}`);
  if (args.includes('--curve')) for (const r of [1, 5, 10, 15, 20, 30, 40].filter((x) => x <= rooms)) console.log(`  tras ${r} salas: objetivos ${pct(m.curve[r].targets)} · RELAPSE ${pct(m.curve[r].relapse)}`);
  // 2 objetivos de cada cubo y 3 rondas por sala; mínimos teóricos con reparto perfecto
  const have = (b) => catalog.targets.filter((t) => t.bucket === b).length;
  console.log(`  bote: ${BUCKETS.map((b) => `${b} ${have(b)}/${neededPool(2, rooms)}`).join(' · ')} · RELAPSE ${catalog.relapse.rounds.length}/${neededPool(3, rooms)} (hay/mínimo teórico)`);
  if (m.targets > ROOM_SEEN_MAX || m.relapse > ROOM_SEEN_MAX) process.exit(1);
}
