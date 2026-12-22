/** F12.7: monta las pistas de pago en la página de un expediente. null = apagado (lo normal): no se instala nada. */
import { HintDialog } from './hintDialog';
import { HintGate, MockHintShop, closedShop, hintsConfig, qaHintsConfig, resetLedger, type HintShop } from './hints';

export interface CampaignHints {
  gate: HintGate;
  shop: HintShop;
  /** Partida terminada: la siguiente vuelve a tener su pista gratis. */
  reset(): void;
}

/**
 * Quién cobra en Campaign (pistas y, F12.9, expedientes). Sin token no hay a quién cobrar; en vivo el SDK no tiene
 * compras; solo el simulado a propósito (?mock=1) cobra (de mentira).
 */
export function campaignShop(o: { live: boolean; guest: boolean; search: string }, balance: number): HintShop {
  const mock = !o.live && !o.guest && !['', '0'].includes(new URLSearchParams(o.search).get('mock') ?? '');
  return o.live ? closedShop('unavailable') : mock ? new MockHintShop(localStorage, balance) : closedShop('guest');
}

export const newPurchaseId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

export function installHints(o: { live: boolean; guest: boolean; fresh: boolean; key: string; search: string }): CampaignHints | null {
  const qa = o.live ? null : qaHintsConfig(o.search);
  // Cada variable por su nombre: Vite las sustituye al compilar
  const env = {
    VITE_FUNTICO_HINTS: import.meta.env.VITE_FUNTICO_HINTS,
    VITE_FUNTICO_HINTS_PRICE: import.meta.env.VITE_FUNTICO_HINTS_PRICE,
    VITE_FUNTICO_HINTS_MAX: import.meta.env.VITE_FUNTICO_HINTS_MAX,
    VITE_FUNTICO_HINTS_PRODUCT: import.meta.env.VITE_FUNTICO_HINTS_PRODUCT,
    VITE_FUNTICO_HINTS_ADS: import.meta.env.VITE_FUNTICO_HINTS_ADS,
  };
  const config = qa ?? hintsConfig(env, (m) => console.warn(m));
  if (!config) return null;
  const shop = campaignShop(o, qa?.balance ?? 0);
  if (o.fresh) resetLedger(localStorage, o.key);
  const gate = new HintGate({
    config, store: localStorage, key: o.key, shop, ui: new HintDialog(),
    newId: newPurchaseId,
    log: (m, e) => console.warn(m, e ?? ''),
  });
  return { gate, shop, reset: () => gate.reset() };
}
