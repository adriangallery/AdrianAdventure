/** S1a (plan STEAM): stub de src/web3/tx-history.ts. Sin red: el expediente sale siempre «sin wallet». */
import type { PatientTransfer } from '@/web3/tx-history';

export type { PatientTransfer };

export async function loadPatientHistory(_address: string, _limit = 6): Promise<PatientTransfer[] | null> { return null; }
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}
export function buildPatientFileLines(_address: string | null, _ensName: string | null, _history: PatientTransfer[] | null): string[] {
  return [
    '> PATIENT FILE #0',
    '> NO WALLET CONNECTED.',
    '> RECORDS SEALED... BUT THE PATTERN IS FAMILIAR.',
    '> DIAGNOSIS: PATIENT ZERO',
  ];
}
export async function loadPatientFile(_address: string | null): Promise<string[]> {
  return buildPatientFileLines(null, null, null);
}
