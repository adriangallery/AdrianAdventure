/**
 * F12.13a: abrir la página de un archivo secreto sin quedarse colgada: si el módulo no baja, tarda demasiado o el
 * arranque lanza, se avisa (con salida al mapa). Pura, probada en Node (tests/funtico-secrets.test.mjs).
 */

/** Tope para bajar el módulo del archivo y, aparte, su escena. */
export const SECRET_LOAD_MS = 20_000;

/** La respuesta de `p`; rechaza si pasan `ms`. */
export function withTimeout<T>(p: Promise<T>, ms: number = SECRET_LOAD_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`sin respuesta en ${ms} ms`)), ms);
    p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

/** Baja el módulo y lo arranca. Si llega después del tope ya se ha avisado: no arranca. Nunca lanza. */
export async function openSecret<M>(o: {
  load: () => Promise<M>;
  start: (m: M) => Promise<void>;
  fail: (e: unknown) => void;
  timeoutMs?: number;
}): Promise<void> {
  try {
    await o.start(await withTimeout(o.load(), o.timeoutMs));
  } catch (e) {
    o.fail(e);
  }
}
