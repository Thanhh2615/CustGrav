import type { ApiFormat } from '../providers';
export interface GeminiUsageMetadata {
    promptTokenCount: number;
    candidatesTokenCount: number;
    totalTokenCount: number;
    cachedContentTokenCount?: number;
    thoughtsTokenCount?: number;
}
export interface StreamResponseMetadata {
    usageMetadata?: GeminiUsageMetadata | Record<string, unknown>;
    modelVersion?: string;
}
export declare function normalizeModelVersion(value: unknown, fallback?: string): string | undefined;
/**
 * Detects synthetic OpenAI SSE keepalive frames (empty choices and no valid usage)
 * so streaming translators and telemetry ignore them without overwriting modelVersion.
 */
export declare function isOpenAIKeepaliveChunk(chunk: unknown): boolean;
/**
 * Map OpenAI/Ollama usage to Gemini usageMetadata.
 * OpenAI `completion_tokens` includes `reasoning_tokens`, while Antigravity LS computes
 * `outputTokens = thoughtsTokenCount + candidatesTokenCount`, so subtract reasoning tokens
 * from `candidatesTokenCount` to avoid double-counting.
 */
export declare function extractOpenAIUsageMetadata(usage: unknown): GeminiUsageMetadata | undefined;
/**
 * Map OpenAI Responses API usage to Gemini usageMetadata.
 * Responses reports `input_tokens`/`output_tokens`; `output_tokens` includes
 * `reasoning_tokens`, so subtract them from `candidatesTokenCount` exactly like
 * Chat Completions.
 */
export declare function extractOpenAIResponsesUsageMetadata(usage: unknown): GeminiUsageMetadata | undefined;
/**
 * Map Anthropic usage to Gemini usageMetadata.
 * Anthropic separates uncached `input_tokens` from `cache_read_input_tokens` and
 * `cache_creation_input_tokens`, whereas Gemini `promptTokenCount` is the total prompt size.
 */
export declare function extractAnthropicUsageMetadata(usage: unknown): GeminiUsageMetadata | undefined;
export declare function createStreamTelemetry(format: ApiFormat, fallbackModelVersion?: string): {
    observe(chunk: Record<string, unknown>): void;
    hasUsage(): boolean;
    snapshot(): StreamResponseMetadata;
};
//# sourceMappingURL=usageMetadata.d.ts.map