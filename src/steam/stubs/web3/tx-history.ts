/**
 * S1a/S1b (plan STEAM): stub de src/web3/tx-history.ts. Sin red ni cartera: el monitor enseña el historial INVENTADO
 * de Dex (compra en máximos, vende en mínimos), local y fijo.
 */
import type { PatientTransfer } from '@/web3/tx-history';

export type { PatientTransfer };

export async function loadPatientHistory(_address: string, _limit = 6): Promise<PatientTransfer[] | null> { return null; }
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}
export function buildPatientFileLines(_address: string | null, _ensName: string | null, _history: PatientTransfer[] | null): string[] {
  return [
    '> PATIENT FILE #0 — DEX',
    '> TRADING HISTORY (RECOVERED):',
    '>  BUY   ALL-TIME HIGH    "this is the bottom"',
    '>  BUY   ALL-TIME HIGH    "averaging up"',
    '>  SELL  ALL-TIME LOW     "taking profits"',
    '>  BUY   RUMOUR           "trust me bro"',
    '>  SELL  2 MIN BEFORE +400%',
    '> PATTERN: BUYS THE TOP. SELLS THE BOTTOM.',
    '> DIAGNOSIS: PATIENT ZERO',
  ];
}
export async function loadPatientFile(_address: string | null): Promise<string[]> {
  return buildPatientFileLines(null, null, null);
}
