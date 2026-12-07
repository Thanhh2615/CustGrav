import type * as http from 'http';
import type { GeminiBody } from './request-options';
export declare class DecompressedResponseLimitError extends Error {
    readonly code = "ERR_DECOMPRESSED_RESPONSE_LIMIT";
    constructor(limitBytes: number);
}
export declare function decompressBuffer(buffer: Buffer, encodingHeader: string | string[] | undefined, maxOutputLength?: number, onError?: (error: unknown) => void): Buffer;
export declare function fallbackEstimateTokens(body: GeminiBody): number;
export declare function estimateCustomModelTokens(body: GeminiBody): number;
export declare const RPC_STATUS_BY_HTTP: Record<number, string>;
export declare function sendJsonErrorResponse(res: http.ServerResponse, status: number, message: string, rpcStatus?: string, isStopping?: boolean): void;
//# sourceMappingURL=http-helpers.d.ts.map