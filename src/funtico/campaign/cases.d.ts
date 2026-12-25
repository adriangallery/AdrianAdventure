export interface CasesView {
  /** Abiertos para siempre. */
  open: number[];
  /** Con candado y sin abrir. */
  needs: number[];
}
/** F12.6b13: turno para cobrar. `turn` + `seconds` = concedido y cuánto dura; `busy` = lo tiene otro dispositivo, segundos que faltan. */
export interface CaseTurn extends CasesView { turn?: string; seconds?: number; busy?: number }
export function parseTurn(body: unknown, chapter: number): CaseTurn | null;
export type CaseVia = 'items' | 'purchase';
export function casesOn(o: { flag: unknown; live: boolean; player: string | number | null }): boolean;
export function parseCases(body: unknown): CasesView | null;
