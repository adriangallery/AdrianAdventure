// F6.2 (plan FUNTICO_ADVENTURE): las 5 capturas 1920x1080 de la galería de Funtico, del build funtico real (?mock=1).
// No navega por su cuenta: lanza los e2e que ya juegan cada pantalla (y que el CI mantiene verdes) solo en 1920x1080 y
// copia sus capturas con el nombre de la entrega:
//   01-lobby                 lobby-e2e.mjs            (ONLY=1920x1080)         → 1920x1080-2-lobby.png
//   02-triage-sample         triage-e2e.mjs           (ONLY=1920x1080, webgl)  → 1920x1080-2-sample.png
//   03-triage-relapse        triage-e2e.mjs                                    → 1920x1080-4-relapse.png
//   04-campaign-dialogo      campaign-layout-e2e.mjs  (ONLY=desktop)           → 1920x1080-dialogo.png
//   05-campaign-resultado    campaign-e2e.mjs                                  → result-1920x1080.png
// Un e2e que falla en sus comprobaciones no para la recogida: si dejó la captura, vale.
// Requisitos: build funtico servido en BASE_URL (por defecto http://127.0.0.1:4175, como el job funtico-campaign):
//   npx vite build --mode funtico && cp -r assets dist-funtico/
//   npx vite preview --mode funtico --outDir dist-funtico --host 127.0.0.1 --port 4175 --strictPort &
//   node scripts/funtico/assets/capturas_pagina.mjs      (en el iMac, por turno-pesado; si no hay carril, el workflow
//   .github/workflows/funtico-capturas.yml hace lo mismo en el CI y sube los PNG como artefacto)
// Variables: BASE_URL, SHOTS (salida, por defecto /var/tmp/funtico/f6-2/shots), WORK (temporales).
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4175';
const SHOTS = process.env.SHOTS || '/var/tmp/funtico/f6-2/shots';
const WORK = process.env.WORK || '/var/tmp/funtico/f6-2/work';
mkdirSync(SHOTS, { recursive: true });
mkdirSync(WORK, { recursive: true });

const runs = [
  { script: 'lobby-e2e.mjs', env: { ONLY: '1920x1080', SHOTS: `${WORK}/lobby` } },
  { script: 'triage-e2e.mjs', env: { ONLY: '1920x1080', RENDERER: 'webgl', SHOTS: `${WORK}/triage` } },
  { script: 'campaign-layout-e2e.mjs', env: { ONLY: 'desktop', OUT: `${WORK}/layout` } },
  { script: 'campaign-e2e.mjs', env: { CAMPAIGN_E2E_OUT: `${WORK}/flow` } },
];
const want = {
  '01-lobby.png': `${WORK}/lobby/1920x1080-2-lobby.png`,
  '02-triage-sample.png': `${WORK}/triage/1920x1080-2-sample.png`,
  '03-triage-relapse.png': `${WORK}/triage/1920x1080-4-relapse.png`,
  '04-campaign-dialogo.png': `${WORK}/layout/1920x1080-dialogo.png`,
  '05-campaign-resultado.png': `${WORK}/flow/result-1920x1080.png`,
};

for (const r of runs) {
  console.log(`\n== ${r.script}`);
  const res = spawnSync(process.execPath, [path.join('scripts/funtico', r.script)], {
    stdio: 'inherit', env: { ...process.env, BASE_URL: BASE, ...r.env }, timeout: 15 * 60_000,
  });
  if (res.status !== 0) console.log(`  aviso: ${r.script} salió con ${res.status ?? res.signal} (se recoge lo que haya)`);
}

let faltan = 0;
for (const [name, src] of Object.entries(want)) {
  if (existsSync(src)) { copyFileSync(src, path.join(SHOTS, name)); console.log('ok   ', name); }
  else { faltan++; console.log('FALTA', name, `(${src})`); }
}
process.exit(faltan ? 1 : 0);
