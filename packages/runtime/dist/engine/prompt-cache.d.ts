import type { GeminiBody } from './request-options';
export declare const PROMPT_CACHE_KEY_DOMAIN = "antigravity-add-model:openai-prompt-cache-key:v1";
export declare function nonEmptyTrimmedString(value: unknown): string | undefined;
export declare function nonBlankString(value: unknown): string | undefined;
export declare function getLabelCascadeId(body: GeminiBody): string | undefined;
export declare function deriveOpenAIPromptCacheKey(body: GeminiBody, apiUrl: string, externalModelName: string): string | undefined;
export declare function isPlainRecord(value: unknown): value is Record<string, unknown>;
export declare function hasAnthropicCacheControlTtl(payload: Record<string, unknown>): boolean;
export declare function stripAnthropicCacheControl(payload: Record<string, unknown>): Record<string, unknown>;
//# sourceMappingURL=prompt-cache.d.ts.map