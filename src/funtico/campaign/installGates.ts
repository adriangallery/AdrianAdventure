/**
 * F12.9: monta el candado de los expedientes 3-5 (reglas en gates.ts). null = apagado (lo normal): no cambia nada.
 * En live el libro es SIEMPRE el de `player` (el jugador del token), aunque la URL diga `guest=1` y el progreso sea el del
 * invitado; si no se sabe quién es, 'no-user': quien llama avisa y no deja entrar. En simulado, el de `userId`.
 */
import type { FunticoBridge, FunticoResult } from '../FunticoBridge';
import { campaignHook } from './context';
import { GateDialog } from './gateDialog';
import { casesOn } from './cases.js';
import { CaseGates, gatesConfig, qaGatesConfig, type CaseRemote } from './gates';
import { campaignShop, newPurchaseId } from './installHints';

/** F12.9b: el libro del save-server por el puente, con la sesión del jugador. */
function caseRemote(bridge: FunticoBridge): CaseRemote {
  const orThrow = async <T>(call: Promise<FunticoResult<T>>): Promise<T> => {
    const r = await call;
    // `serverCode`: gates.ts solo cobra con un `purchase_not_found` del servidor
    if (!r.ok) throw Object.assign(new Error(`${r.error.code}: ${r.error.message}`), { serverCode: r.error.serverCode });
    return r.value;
  };
  return {
    read: async () => {
      const r = await bridge.getCases();
      // 404 sin código = `/cases` apagado en el save-server (como en getDailyStatus): no es un fallo, pero tampoco se cobra
      return !r.ok && r.error.status === 404 && !r.error.serverCode ? null : orThrow(Promise.resolve(r));
    },
    needs: (chapter) => orThrow(bridge.markCaseGated(chapter)),
    open: (chapter, by) => orThrow(bridge.openCase(chapter, by)),
    reserve: (chapter, id) => orThrow(bridge.reserveCase(chapter, id)),
    release: (chapter, turn) => orThrow(bridge.releaseCase(chapter, turn)),
  };
}

export function installGates(bridge: FunticoBridge, o: { guest: boolean; userId: number | string | null; player: number | string | null; search: string }): CaseGates | 'no-user' | null {
  const live = bridge.mode === 'live';
  const qa = live ? null : qaGatesConfig(o.search);
  // Cada variable por su nombre: Vite las sustituye al compilar
  const env = {
    VITE_FUNTICO_GATES: import.meta.env.VITE_FUNTICO_GATES,
    VITE_FUNTICO_GATES_PRICE: import.meta.env.VITE_FUNTICO_GATES_PRICE,
    VITE_FUNTICO_GATES_PRODUCT: import.meta.env.VITE_FUNTICO_GATES_PRODUCT,
    VITE_FUNTICO_GATES_ITEM: import.meta.env.VITE_FUNTICO_GATES_ITEM,
    VITE_FUNTICO_GATES_ITEM_COUNT: import.meta.env.VITE_FUNTICO_GATES_ITEM_COUNT,
  };
  const config = qa ?? gatesConfig(env, (m) => console.warn(m));
  if (!config) return null;
  const owner = live ? o.player : o.userId;
  if (live && (owner ?? '') === '') return 'no-user';
  const shop = campaignShop({ live, guest: o.guest, search: o.search }, qa?.balance ?? 0);
  const gates = new CaseGates({
    config, store: localStorage, userId: owner, shop, ui: new GateDialog(), newId: newPurchaseId,
    read: () => bridge.getInventory(),
    bagMs: qa ? 1500 : undefined,
    remote: casesOn({ flag: import.meta.env.VITE_FUNTICO_CASES, live, player: o.player }) ? caseRemote(bridge) : null,
    log: (m, e) => console.warn(m, e ?? ''),
  });
  campaignHook().gates = { gates, shop };
  return gates;
}
