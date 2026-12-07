import type { CustomModel } from './server';
import type { ApiFormat } from '../catalog/providers';
import { isAntigravityCompactionRequest, type GeminiBody } from '@custgrav/kernel';
export { isAntigravityCompactionRequest, type GeminiBody };
type CompactionEffort = NonNullable<CustomModel['compactionReasoningEffort']>;
/**
 * Append a model's configured system prompt after Antigravity's own system
 * instruction. The IDE's instruction carries tool and agent rules, so it is kept
 * first and never replaced. Returns the same body when there is nothing to add.
 */
export declare function appendModelSystemPrompt(body: GeminiBody, systemPrompt: string | undefined): GeminiBody;
/** Deterministic token estimator over `systemInstruction`, `tools`, `contents`, and fixed image/PDF budgets. */
export declare function estimateRequestTokens(body: GeminiBody): number;
/** Approximate input budget. Drop whole oldest turns, never half a tool exchange. */
export declare function trimContext(body: GeminiBody, contextWindow?: number, maxOutputTokens?: number): GeminiBody;
export interface RequestOptionFlags {
    includeStreamUsage?: boolean;
    promptCacheKey?: string;
}
export declare function applyRequestOptions(payload: Record<string, unknown>, model: CustomModel, format: ApiFormat, stream: boolean, compactionEffort?: CompactionEffort, options?: RequestOptionFlags): Record<string, unknown>;
export declare function parseRetryAfter(value: string | string[] | undefined, now?: number): number;
//# sourceMappingURL=request-options.d.ts.map