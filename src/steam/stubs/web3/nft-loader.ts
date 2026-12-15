/** S1a (plan STEAM): stub de src/web3/nft-loader.ts. Sin cartera no hay NFT. */
import type { GameNFT } from '@/web3/nft-loader';

export type { GameNFT };

export async function loadNFTs(_ownerAddress: string): Promise<GameNFT[]> { return []; }
