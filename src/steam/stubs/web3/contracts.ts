/** S1a (plan STEAM): stub de src/web3/contracts.ts. Sin acuñar ni leer contratos; nadie es holder. */
import type { MintResult, MintParams } from '@/web3/contracts';

export type { MintResult, MintParams };

const OFF: MintResult = { status: 'not-configured', error: 'Not available in this version' };

export function isMintConfigured(): boolean { return false; }
export function isAchievementMintConfigured(): boolean { return false; }
export async function mintItem(_params: MintParams): Promise<MintResult> { return OFF; }
export const ACHIEVEMENT_MINT_ENABLED: boolean = false;
export const ACHIEVEMENT_MINT_SOON_TEXT = 'Not available in this version.';
export async function mintAchievement(_achievementId: number): Promise<MintResult> { return OFF; }
export async function hasLabToken(_address: string, _tokenId: number): Promise<boolean> { return false; }
export async function getZeroBalance(_address: string): Promise<string> { return '0'; }
export async function hasFloppyBoxTokens(_address: string): Promise<boolean> { return false; }
