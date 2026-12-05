import type { GeminiBody } from './requestOptions';
export interface ReasoningReplayModel {
    name: string;
    provider: string;
    apiUrl: string;
    externalModelName?: string;
    apiFormat?: string;
    apiKey?: string;
    customHeaders?: Record<string, string>;
    rawUrl?: boolean;
}
type EncryptedReasoningItem = Record<string, unknown>;
/** Volatile, bounded recovery for clients that omit thought parts from tool history. */
export declare class ReasoningReplayCache {
    private readonly now;
    private readonly entries;
    private characters;
    constructor(now?: () => number);
    private remove;
    /** Move a live entry to the newest slot without extending its TTL. */
    private refresh;
    private prune;
    clear(): void;
    /** Call only after successful completion, with all mapped thought/tool-call parts. */
    record(body: GeminiBody, model: ReasoningReplayModel, parts: readonly unknown[], encryptedItems?: EncryptedReasoningItem[]): void;
    /** Recover before context budgeting; return a copy only when a history item changes. */
    restore<T extends GeminiBody>(body: T, model: ReasoningReplayModel): T;
    /** Recover encrypted reasoning items for the most recent matching model turn. */
    restoreEncryptedItems(body: GeminiBody, model: ReasoningReplayModel): EncryptedReasoningItem[] | undefined;
    /** Attach encrypted reasoning items directly to each matching model turn so multi-turn order survives trimming. */
    restoreEncryptedTurns<T extends GeminiBody>(body: T, model: ReasoningReplayModel): T;
}
export declare const reasoningReplayCache: ReasoningReplayCache;
export {};
//# sourceMappingURL=reasoningReplay.d.ts.map