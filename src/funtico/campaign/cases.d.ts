export interface CasesView {
  /** Abiertos para siempre. */
  open: number[];
  /** Con candado y sin abrir. */
  needs: number[];
}
export type CaseVia = 'items' | 'purchase';
export function casesOn(o: { flag: unknown; live: boolean; player: string | number | null }): boolean;
export function parseCases(body: unknown): CasesView | null;
