import type * as http from 'http';
import type { GeminiBody } from './request-options';
export declare const MAX_DECOMPRESS_LAYERS = 4;
export declare class DecompressedResponseLimitError extends Error {
    readonly code = "ERR_DECOMPRESSED_RESPONSE_LIMIT";
    constructor(limitBytes: number);
}
export declare function decodeMetadataBuffer(buffer: Buffer, encodingHeader: string | string[] | undefined, maxOutputLength?: number): Buffer;
export declare function decompressBuffer(buffer: Buffer, encodingHeader: string | string[] | undefined, maxOutputLength?: number, onError?: (error: unknown) => void): Buffer;
export declare function fallbackEstimateTokens(body: GeminiBody): number;
export declare function estimateCustomModelTokens(body: GeminiBody): number;
export declare const RPC_STATUS_BY_HTTP: Record<number, string>;
export declare function sendJsonErrorResponse(res: http.ServerResponse, status: number, message: string, rpcStatus?: string, isStopping?: boolean): void;
/** Strip/redact query parameter values so secrets (?key=, ?access_token=, ?token=, etc.) are never logged. */
export declare function sanitizeUrlForLog(rawUrl: string | undefined): string;
/** Scrub bearer tokens, API keys, and query secrets from emitted log strings. */
export declare function scrubSensitiveLogText(text: string): string;
/** Scrub secrets from arbitrary values passed to console.* or non-electron-log error paths. */
export declare function scrubConsoleValue(value: unknown): unknown;
/** Attach a single idempotent redaction hook to an electron-log instance. */
export declare function installLogRedactionHook(logger: unknown): boolean;
//# sourceMappingURL=http-helpers.d.ts.map