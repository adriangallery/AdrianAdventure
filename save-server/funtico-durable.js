// Escrituras que aguantan un corte de luz (plan FUNTICO_ADVENTURE), para lo que tiene que ver con cobros: funtico-cases.js y
// funtico-triage-rooms.js. Quien las usa pone el cambio de nombre (o el link), que es lo atómico, entre una y otra:
// writeSynced(temporal) → rename o link → syncDir(directorio).
import { closeSync, fsyncSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Crea `file` (lanza si ya está) con `text` ya en disco: tras un corte, quien lleve su nombre no puede salir vacío. */
export function writeSynced(file, text) {
  const fd = openSync(file, 'wx');
  try { writeFileSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
}

/** Lleva a disco los nombres de un directorio: lo creado o renombrado dentro no se pierde. Lanza si no se puede. */
export function syncDir(dir) {
  const fd = openSync(dir, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

/** mkdir recursivo. → los directorios que han ganado una entrada (los padres de cada uno recién creado), para `syncDir`. */
export function mkdirGrown(dir) {
  const full = resolve(dir);
  const first = mkdirSync(full, { recursive: true }); // el de más arriba que ha hecho falta crear
  const grown = [];
  if (first) for (let d = full; d.length >= first.length; d = dirname(d)) grown.push(dirname(d));
  return grown;
}
