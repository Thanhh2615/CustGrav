import * as http from 'http';
import type { CustomModel } from '../proxy';
import { CircuitBreaker } from './circuitBreaker';
import { GeminiBody } from './requestOptions';
import { type SubagentRoutingContext } from './subagentRouting';
export interface PreparedSubagentRequestInput {
    body: GeminiBody;
    context: SubagentRoutingContext;
    modelName?: string;
}
export declare function deriveOpenAIPromptCacheKey(body: GeminiBody, apiUrl: string, externalModelName: string): string | undefined;
export declare function parseBodyRetryAfterMs(errorBody: string): number;
export declare function getProxyMetrics(): {
    circuits: {
        tracked: number;
        open: number;
        probing: number;
    };
    uptimeSec: number;
    circuitDetails: {
        key: string;
        failures: number;
        open: boolean;
        probing: boolean;
        openedAt?: number;
    }[];
    requests: number;
    active: number;
    succeeded: number;
    failed: number;
    cancelled: number;
    upstreamAttempts: number;
    retries: number;
    fallbacks: number;
    circuitSkips: number;
    accountSwitches: number;
};
export declare function getProxyUptimeSec(): number;
export declare function getCircuitDetails(): ReturnType<CircuitBreaker['details']>;
export declare function resetCircuitBreakers(): {
    reset: number;
    circuits: {
        tracked: number;
        open: number;
        probing: number;
    };
};
export declare function stopCustomRequests(): void;
export declare function buildFallbackChain(primary: CustomModel, allModels: CustomModel[]): CustomModel[];
export declare function resolveAttemptTimeoutMs(model: CustomModel, isThinking: boolean): number;
export declare function isThinkingRequestModel(model: CustomModel, capabilities?: import("@custgrav/kernel/dist/esm/capabilities").ModelCapabilities): boolean;
export declare function runCustomModelRequest(res: http.ServerResponse, primary: CustomModel, originalBody: GeminiBody, isStream: boolean, allModels: CustomModel[], cloudEnvelope?: boolean, kind?: 'request' | 'generation-test' | 'tool-test', preparedSubagent?: PreparedSubagentRequestInput): Promise<void>;
//# sourceMappingURL=customRequest.d.ts.map