/** Pre-emit tool-call argument validation across OpenAI Chat, OpenAI Responses, and Anthropic streams. */
import type { ApiFormat } from '../catalog/providers';
export interface OpenAIDeltaTool {
    index?: unknown;
    id?: unknown;
    function?: {
        name?: unknown;
        arguments?: unknown;
    };
}
export interface PendingToolCall {
    id: string;
    name: string;
    arguments: string;
}
export interface StreamingToolValidationParams {
    format: ApiFormat;
    stateKey: string;
    chunk: Record<string, unknown>;
    pendingTools: Record<string, PendingToolCall>;
}
export declare class ToolArgumentValidationError extends Error {
    readonly status = 502;
    readonly retryable = false;
    readonly retryAfter = 0;
    readonly mayFallback = false;
    constructor(message: string);
}
export declare function clearDeltaToolIndex(stateKey: string): void;
export declare function validateToolArguments(value: unknown): void;
/**
 * Mirror openai.ts `resolveDeltaToolIndex` so final argument validation keys
 * fragments exactly like the translator, including deltas without an index.
 */
export declare function resolveOpenAIDeltaToolIndex(stateKey: string, pending: Record<string, PendingToolCall>, tool: OpenAIDeltaTool, batchSize: number): number;
/**
 * Validate streaming tool-call arguments BEFORE the translator appends its
 * fragments and consumes pending state. Never mutates live translator state.
 */
export declare function validateStreamingToolEvent(params: StreamingToolValidationParams): void;
/** Validate non-streaming tool calls in a parsed JSON response; returns true when any tool calls exist. */
export declare function validateNonStreamingToolCalls(format: ApiFormat, parsed: Record<string, unknown>, onToolCallsSeen?: () => void): boolean;
//# sourceMappingURL=tool-validation.d.ts.map