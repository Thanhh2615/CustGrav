import type * as http from 'http';
import type { GoogleRateLimitDecision } from '../fleet/google-pool-policy';
export declare function resolveUpstreamRetryAfterMs(status: number, retryAfterHeader: string | string[] | undefined, errorBody: string, decision?: GoogleRateLimitDecision): number;
export declare function defaultRpcStatus(httpStatus: number): string;
export declare class UpstreamError extends Error {
    readonly status: number;
    readonly retryable: boolean;
    readonly retryAfter: number;
    readonly mayFallback: boolean;
    readonly googleRateLimit?: GoogleRateLimitDecision;
    readonly errorReason?: string;
    readonly rpcStatus: string;
    constructor(message: string, status?: number, retryable?: boolean, retryAfter?: number, mayFallback?: boolean, googleRateLimit?: GoogleRateLimitDecision, rpcStatus?: string, errorReason?: string);
}
export declare function rpcErrorDetails(error: UpstreamError): Record<string, unknown>[];
export declare function rpcErrorPayload(error: UpstreamError): {
    error: {
        code: number;
        status: string;
        message: string;
        details?: Record<string, unknown>[];
    };
};
export declare function shouldTripCircuit(error: UpstreamError): boolean;
export declare function asUpstreamError(error: unknown): UpstreamError;
/** Read only a bounded error body for classification; never expose or persist its contents. */
export declare function boundedErrorBody(upstream: http.IncomingMessage): Promise<string>;
export declare const CONTEXT_OVERFLOW_MESSAGE = "Request exceeds the model context window: the input token count exceeds the maximum number of tokens allowed.";
export declare function extractErrorFields(bodyOrObj: unknown): {
    rawText: string;
    texts: string[];
    safeIdentifiers: string[];
    codeNum?: number;
    errType?: string;
};
export declare function isContextOverflowText(combinedText: string, identifiers: string[]): boolean;
/** Classify schema errors without returning provider text, credentials or echoed prompts. */
export declare function toolSchemaErrorHint(body: string): string;
export declare function classifyUpstreamFailure(rawStatus: number, bodyOrObj: unknown, options: {
    cloudCode: boolean;
    opencode: boolean;
    decision?: GoogleRateLimitDecision;
    retryAfterMs: number;
    fromStreamOrInline?: boolean;
}): UpstreamError;
//# sourceMappingURL=upstream-errors.d.ts.map