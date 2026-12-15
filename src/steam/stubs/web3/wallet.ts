/**
 * S1a (plan STEAM): stub de src/web3/wallet.ts para `vite build --mode steam` (alias en vite.config.ts). Misma API,
 * sin red ni cartera: siempre «sin wallet». Los tipos vienen del módulo real con `import type` (no entra en el bundle).
 */
import type { WalletState, WalletProviderType } from '@/web3/wallet';

export type { WalletState, WalletProviderType };

const EMPTY: WalletState = { connected: false, address: null, walletClient: null, providerType: null };

export function getSessionAuth(): { signature: string; timestamp: number } | null { return null; }
export async function authorizeSession(): Promise<boolean> { return false; }
/** No hay cliente público en Steam: cualquier uso es un error de programación. */
export const publicClient = null as unknown as never;
export function getWalletState(): WalletState { return EMPTY; }
export function onWalletChange(_cb: (s: WalletState) => void): () => void { return () => {}; }
export function hasInjectedWallet(): boolean { return false; }
export function hasWalletConnectConfig(): boolean { return false; }
export async function connectWallet(..._args: unknown[]): Promise<WalletState> { return EMPTY; }
export function disconnectWallet(): void {}
export function truncateAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}
export function qaFakeWallet(_address: string | null, _signed: boolean): void {}
