import * as http from 'http';
import type { CustomModel } from './server';
import { setOrchestratorRolesDiagnostics } from './diagnostics';
export { setOrchestratorRolesDiagnostics };
import { CircuitBreaker } from './circuit-breaker';
import { GeminiBody } from './request-options';
import { type SubagentRoutingContext } from './subagent-routing';
import { parseBodyRetryAfterMs } from '@custgrav/kernel';
export { parseBodyRetryAfterMs };
import { deriveOpenAIPromptCacheKey } from './prompt-cache';
export { deriveOpenAIPromptCacheKey };
export interface PreparedSubagentRequestInput {
    body: GeminiBody;
    context: SubagentRoutingContext;
    modelName?: string;
}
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
export declare function isThinkingRequestModel(model: CustomModel, capabilities?: import("@custgrav/kernel").ModelCapabilities): boolean;
export declare function runCustomModelRequest(res: http.ServerResponse, primary: CustomModel, originalBody: GeminiBody, isStream: boolean, allModels: CustomModel[], cloudEnvelope?: boolean, kind?: 'request' | 'generation-test' | 'tool-test', preparedSubagent?: PreparedSubagentRequestInput): Promise<void>;
//# sourceMappingURL=request-executor.d.ts.map