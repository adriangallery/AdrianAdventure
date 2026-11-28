#!/usr/bin/env node
// F3.4 (plan FUNTICO_ADVENTURE): copia SIMULADA de los niveles de Campaign.
//
// La fuente es `docs/funtico/campaign_levels.json` (el archivo que se importa en el portal de Funtico; el build no lo
// lee). El modo simulado (sin token) necesita los mismos niveles y reglas que el servidor para que mock y live den las
// mismas estrellas: este script los escribe en `src/funtico/campaign/levels.generated.js` (JS puro con su .d.ts, lo leen el
// navegador y los tests de Node). En live el build NO usa esta copia: lee los niveles con `GetCampaignLevels`.
//
//   node scripts/funtico/build-campaign-levels.mjs          escribe la copia
//   node scripts/funtico/build-campaign-levels.mjs --check  falla (rc 1) si la copia no coincide o un state_id no
//                                                            corresponde a states.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateId } from '../../src/funtico/campaign/canonical.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = path.join(root, 'docs/funtico/campaign_levels.json');
const STATES = path.join(root, 'src/funtico/campaign/states.json');
const OUT = path.join(root, 'src/funtico/campaign/levels.generated.js');

const file = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const states = JSON.parse(fs.readFileSync(STATES, 'utf8'));

const problems = [];
for (const lvl of file.Levels ?? []) {
  const n = lvl?.LevelData?.chapter;
  const want = stateId(n, states.chapters?.[String(n)]);
  if (lvl?.LevelData?.state_id !== want) problems.push(`${lvl?.Name}: state_id ${lvl?.LevelData?.state_id} != ${want} (states.json)`);
}

const body = `// GENERADO por scripts/funtico/build-campaign-levels.mjs desde docs/funtico/campaign_levels.json. No editar a mano.
// Solo lo usa el modo SIMULADO (y los tests): en live los niveles vienen del servidor de Funtico.
// Tipos en levels.generated.d.ts.

export const MOCK_CAMPAIGN_FILE = ${JSON.stringify(file, null, 2)};
`;

const check = process.argv.includes('--check');
if (check) {
  const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (now !== body) problems.push(`${path.relative(root, OUT)} no coincide con ${path.relative(root, SRC)}: node scripts/funtico/build-campaign-levels.mjs`);
} else if (!problems.length) {
  fs.writeFileSync(OUT, body);
  console.log(`escrito ${path.relative(root, OUT)} (${file.Levels.length} niveles)`);
}
if (problems.length) {
  for (const p of problems) console.error(`FALLO ${p}`);
  process.exit(1);
}
if (check) console.log('OK: la copia simulada coincide y los state_id corresponden a states.json');
