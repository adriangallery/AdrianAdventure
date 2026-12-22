/* global URLSearchParams */
/**
 * F12.11 (plan FUNTICO_ADVENTURE): objetivo de comunidad de Funtico en Campaign. APAGADO por defecto
 * (`VITE_FUNTICO_COMMUNITY`): apagado no hay llamadas ni textos. Lógica pura (tests/funtico-community.test.mjs).
 * La cifra que cuenta la pone el servidor (save-server/funtico-community.js); de aquí solo sale el capítulo y cuántas
 * notas del diario hay apuntadas. Sin respuesta válida u objetivo cerrado (null) no se enseña nada.
 */
const ON = /^(1|true|on|yes)$/i;

/** Solo pruebas, en simulado (`?mock=1&qa=1&community=1|closed|fail`): objetivo de mentira. */
export function qaCommunity(search) {
  const p = new URLSearchParams(search);
  if (p.get('mock') !== '1' || p.get('qa') !== '1') return null;
  const v = p.get('community');
  return v === '1' ? 'open' : v === 'closed' || v === 'fail' ? v : null;
}

/** ¿Se enseña y se llama? Nunca a un invitado; en simulado solo con el `?qa` de arriba (nada de cifras inventadas). */
export function communityOn(o) {
  if (o.guest) return false;
  if (o.mode === 'mock') return qaCommunity(o.search) !== null;
  return typeof o.flag === 'string' && ON.test(o.flag.trim());
}

const int = (v) => Number.isSafeInteger(v) && v >= 0;

/** Respuesta del servidor → vista, o null (cerrado o forma rara). */
export function parseCommunity(body) {
  const b = body;
  if (!b || b.open !== true || !int(b.current) || !int(b.target) || b.target < 1 || !int(b.mine)) return null;
  const view = { current: b.current, target: b.target, mine: b.mine };
  if (b.repeated !== true && int(b.added) && b.added > 0) view.added = b.added;
  return view;
}

/** Pistas del caso: notas del diario de ese capítulo que están apuntadas. */
export function cluesFound(chapterNoteIds, noted) {
  const have = new Set(noted);
  return chapterNoteIds.filter((id) => have.has(id)).length;
}
