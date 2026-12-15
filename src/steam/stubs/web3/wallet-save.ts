/**
 * S1a (plan STEAM): stub de src/web3/wallet-save.ts. Sin cartera no hay guardado por wallet ni en la nube; importar un
 * JSON de partida sí funciona (es local), con la misma migración que el módulo real.
 */
import type { GameState } from '@/types/game.types';
import type { WalletSave } from '@/web3/wallet-save';
import type { CloudResult } from '@/systems/SaveSlots';
import { migrateSave } from '@/systems/SaveMigration';

export type { WalletSave };

export function saveForWallet(_address: string, _state: GameState, _sceneName: string): void {}
export async function saveForWalletRemote(_address: string, _state: GameState, _sceneName: string, _slot = 1): Promise<CloudResult> {
  return { ok: false, error: 'no-session' };
}
export async function loadRemoteSlots(_address: string): Promise<Record<number, WalletSave> | null> { return null; }
export async function loadForWallet(_address: string): Promise<WalletSave | null> { return null; }
export const CLOUD_AUTOSAVE_SLOT = 0;
export function cloudAutosave(_address: string, _state: GameState, _sceneName: string): void {}
export function hasWalletSave(_address: string): boolean { return false; }
export function deleteWalletSave(_address: string): void {}
export async function exportSignedWalletSave(_state: GameState, _sceneName: string): Promise<string | null> { return null; }
export function importWalletSave(json: string): WalletSave | null {
  try {
    const save = JSON.parse(json) as WalletSave;
    if (!save.state || !save.address) return null;
    return migrateSave(save);
  } catch {
    return null;
  }
}
