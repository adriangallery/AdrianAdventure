/** S1a (plan STEAM): stub de src/web3/save-chain.ts. Sin cartera no se firma nada. */
import type { GameState } from '@/types/game.types';
import type { SignedSave } from '@/web3/save-chain';

export type { SignedSave };

export async function signSaveState(_state: GameState): Promise<SignedSave | null> { return null; }
export function exportSignedSave(save: SignedSave): string { return JSON.stringify(save, null, 2); }
export function importSignedSave(_json: string): SignedSave | null { return null; }
