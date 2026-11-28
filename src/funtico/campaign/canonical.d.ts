export declare const CANON_KEYS: string[];
export declare const CANON_CHAPTERS: number[];
export declare function canonicalChapterState(state: Record<string, unknown>, pos?: { x: number; y: number } | null): Record<string, unknown>;
export declare function statesFile(byChapter: Record<string, unknown>): Record<string, unknown>;
export declare function stableStringify(v: unknown): string;
export declare function stateHash(entry: unknown): string;
export declare function stateId(chapter: number, entry: unknown): string;
