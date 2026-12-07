/** SSE and JSON upstream response consumers with decompression, telemetry, and backpressure drain. */
import type * as http from 'http';
import { type Readable } from 'stream';
import type { CustomModel } from './server';
import type { ApiFormat } from '../catalog/providers';
import type { GoogleAccountLease } from '../fleet/google-accounts';
import type { GoogleRateLimitDecision } from '../fleet/google-pool-policy';
import type { ToolSchemas } from './translators/utils';
import type { ArtifactContext } from './artifact-metadata';
import { type SubagentRoutingContext } from './subagent-routing';
import { type StreamResponseMetadata } from '@custgrav/kernel';
export type UpstreamErrorFactory = (message: string, status?: number, retryable?: boolean, retryAfter?: number, mayFallback?: boolean) => Error;
export type UpstreamFailureClassifier = (status: number, bodyOrObj: unknown, context: {
    cloudCode: boolean;
    opencode: boolean;
    decision?: GoogleRateLimitDecision;
    retryAfterMs: number;
    fromStreamOrInline?: boolean;
}) => Error;
export interface DecodedUpstream {
    stream: Readable;
    finish: () => Promise<void>;
}
export interface StreamPipelineParams {
    decoded: DecodedUpstream;
    res: http.ServerResponse;
    signal: AbortSignal;
    format: ApiFormat;
    model: CustomModel;
    effectiveModelName: string;
    externalName: string;
    stateKey: string;
    isStream: boolean;
    cloudCode: boolean;
    cloudEnvelope: boolean;
    opencode: boolean;
    kind: string;
    status: number;
    headerLatencyMs: number | undefined;
    upstreamStartedAt: number;
    toolSchemas: ToolSchemas;
    artifactContext: ArtifactContext;
    routingContext: SubagentRoutingContext;
    resolveSubagent: (selector: string) => string | undefined;
    accountLease: GoogleAccountLease | undefined;
    diagnostic: {
        observe: (payload: unknown, format: ApiFormat) => void;
    };
    envelope: (value: unknown, cloud: boolean) => unknown;
    writeCandidate: (candidate: unknown, outerMeta?: Record<string, unknown> | StreamResponseMetadata) => void;
    observeReplayCandidate: (candidate: unknown) => void;
    createUpstreamError: UpstreamErrorFactory;
    classifyUpstreamFailure: UpstreamFailureClassifier;
    onUpstreamOutput: () => void;
    onFirstToken: (ttftMs: number) => void;
    onReplayEncryptedItems: (items: Record<string, unknown>[]) => void;
}
export declare function collectEncryptedReasoningItems(output: unknown): Record<string, unknown>[] | undefined;
export declare function decompressBoundedBuffer(bytes: Buffer, encodingHeader: string | string[] | undefined): Buffer;
export declare function openDecodedStream(upstream: http.IncomingMessage, createUpstreamError: UpstreamErrorFactory): DecodedUpstream;
export declare function waitForDrain(res: http.ServerResponse, signal: AbortSignal): Promise<void>;
export declare class SseLineSplitter {
    private pending;
    private sawFirstChar;
    push(chunkText: string, final?: boolean): Generator<string>;
    pendingLength(): number;
}
export declare function consumeSseUpstream(params: StreamPipelineParams): Promise<void>;
export declare function consumeJsonUpstream(params: StreamPipelineParams): Promise<void>;
//# sourceMappingURL=stream-pipeline.d.ts.map