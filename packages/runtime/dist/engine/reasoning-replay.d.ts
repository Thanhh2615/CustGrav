import type { GeminiBody } from './request-options';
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
export type SignedThoughtReplayPart = {
    text: string;
    thought: true;
    thoughtSignature: string;
} | {
    thought: true;
    redactedThinking: string;
};
export interface SignedThoughtAccumulator {
    parts: SignedThoughtReplayPart[];
    pendingThinking: string;
    pendingSignature: string;
    pendingBytes: number;
    bytes: number;
    overflow: boolean;
}
export declare function createSignedThoughtAccumulator(): SignedThoughtAccumulator;
export declare function observeSignedThoughtPart(acc: SignedThoughtAccumulator, value: unknown): void;
export declare function finalizeSignedThoughtAccumulator(acc: SignedThoughtAccumulator): SignedThoughtReplayPart[] | null;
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
    private evictIfNeeded;
    private recordAnthropic;
    private recordPlainEncrypted;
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
//# sourceMappingURL=reasoning-replay.d.ts.map