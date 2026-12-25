/**
 * F12.9b (plan FUNTICO_ADVENTURE): los expedientes con candado, también en el save-server (save-server/funtico-cases.js).
 * APAGADO por defecto (`VITE_FUNTICO_CASES`): apagado no hay llamadas. Puro (tests/funtico-cases.test.mjs); quien
 * fusiona con el libro local es CaseGates (gates.ts).
 */
const ON = /^(1|true|on|yes)$/i;

/** ¿Se habla con el servidor? Solo en live y con jugador: sin sesión, el libro es solo local. */
export function casesOn(o) {
  return o.live && (o.player ?? '') !== '' && typeof o.flag === 'string' && ON.test(o.flag.trim());
}

/** Respuesta del servidor → expedientes abiertos y con candado, o null si no se entiende. */
export function parseCases(body) {
  const list = (v) => Array.isArray(v) && v.every((n) => Number.isInteger(n) && n > 0);
  return body && list(body.open) && list(body.needs) ? { open: [...body.open], needs: [...body.needs] } : null;
}
