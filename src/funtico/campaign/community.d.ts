export interface CommunityView {
  current: number;
  target: number;
  /** Lo aportado por este jugador al objetivo (según Funtico). */
  mine: number;
  /** Lo que ha sumado ESTE envío (ausente al solo mirar o si el capítulo ya había contado). */
  added?: number;
}
export function qaCommunity(search: string): 'open' | 'closed' | 'fail' | null;
export function communityOn(o: { flag: unknown; mode: 'mock' | 'live'; guest: boolean; search: string }): boolean;
export function parseCommunity(body: unknown): CommunityView | null;
export function cluesFound(chapterNoteIds: readonly string[], noted: readonly string[]): number;
