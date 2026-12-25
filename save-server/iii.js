// Perfil de ZEROadventure III (https://adventure.adrianzero.com/iii/): una ficha por wallet, aparte de las partidas del II.
// Vive en un subdirectorio (`<SAVE_DIR>/iii`), así que /leaderboard y /save no la ven. Sin framework: index.js la monta.
// A diferencia de /save, aquí la firma de sesión se exige también para LEER. Tests: tests/save-server-iii.test.mjs
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { checkSessionAuth, normalizeAddress } from './validate.js';

export const MAX_BODY_BYTES = 128 * 1024;
/** Partes de la ficha que manda el juego; cualquier otra se descarta. */
export const PARTS = Object.freeze(['story', 'meta', 'arc', 'ret', 'hat', 'gifts']);

const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Valida el cuerpo del guardado: { rev, data }. Devuelve { ok, rev, data } o { ok: false, error }. */
export function parseProfile(bodyText) {
  let body;
  try { body = JSON.parse(bodyText); } catch { return { ok: false, error: 'Invalid JSON' }; }
  if (!plain(body) || !plain(body.data)) return { ok: false, error: 'Invalid body' };
  if (!Number.isInteger(body.rev) || body.rev < 0) return { ok: false, error: 'Invalid rev' };
  const data = {};
  for (const k of PARTS) {
    const v = body.data[k];
    if (v === undefined || v === null) continue;
    if (k === 'hat' ? typeof v !== 'string' || v.length > 32 : !plain(v)) return { ok: false, error: `Invalid ${k}` };
    data[k] = v;
  }
  return { ok: true, rev: body.rev, data };
}

/**
 * Devuelve `handle({ method, address, signature, timestamp, bodyText, ip })` → { status, body }.
 * Cada ficha lleva `rev`: quien guarda dice sobre qué versión lo hace y, si otro dispositivo ha guardado entre
 * medias, recibe 409 con la ficha actual en vez de pisarla.
 */
export function createIiiSaves({ dir, verify, limit = () => true, now = () => Date.now() }) {
  const file = (address) => join(dir, `${address}.json`);
  const read = (address) => (existsSync(file(address)) ? JSON.parse(readFileSync(file(address), 'utf-8')) : null);
  const pub = (p) => (p ? { rev: p.rev, savedAt: p.savedAt, data: p.data } : { rev: 0, savedAt: null, data: null });

  return async function handle({ method, address: raw, signature, timestamp, bodyText = '', ip }) {
    const address = normalizeAddress(raw);
    if (!address) return { status: 400, body: { error: 'Invalid address' } };
    if (!limit(ip)) return { status: 429, body: { error: 'Too many' } };
    if (method === 'POST' && Buffer.byteLength(bodyText) > MAX_BODY_BYTES) return { status: 413, body: { error: 'Save too large' } };
    const auth = await checkSessionAuth({ address, authSignature: signature, authTimestamp: timestamp, now: now(), verify });
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };

    if (method === 'GET') return { status: 200, body: pub(read(address)) };
    if (method === 'DELETE') {
      if (existsSync(file(address))) unlinkSync(file(address));
      return { status: 200, body: { ok: true } };
    }
    if (method !== 'POST') return { status: 405, body: { error: 'Method not allowed' } };

    const p = parseProfile(bodyText);
    if (!p.ok) return { status: 400, body: { error: p.error } };
    const cur = read(address);
    if (p.rev !== (cur ? cur.rev : 0)) return { status: 409, body: { error: 'Newer save', ...pub(cur) } };
    const next = { address, rev: p.rev + 1, savedAt: now(), data: p.data };
    // Escritura atómica: un corte a medias no deja la ficha rota
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const tmp = `${file(address)}.tmp`;
    writeFileSync(tmp, JSON.stringify(next));
    renameSync(tmp, file(address));
    return { status: 200, body: { ok: true, rev: next.rev, savedAt: next.savedAt } };
  };
}
