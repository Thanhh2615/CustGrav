export type DiagnosticOutcome = 'succeeded' | 'failed' | 'cancelled';
export interface DiagnosticRequest {
    id: string;
    timestamp: number;
    model: string;
    provider: string;
    stream: boolean;
    kind: 'request' | 'generation-test' | 'tool-test';
    outcome: DiagnosticOutcome;
    status?: number;
    latencyMs: number;
    headerLatencyMs?: number;
    ttftMs?: number;
    conversationId?: string;
    inputTokens?: number;
    outputTokens?: number;
    cachedTokens?: number;
    cacheCreateTokens?: number;
    cacheUnknown?: boolean;
    thoughtTokens?: number;
    routeReason?: string;
    fallbackUsed?: boolean;
}
export type DiagnosticsEntry = DiagnosticRequest;
export declare function recordRequest(input: Omit<DiagnosticRequest, 'id' | 'timestamp'> & {
    id?: string;
    timestamp?: number;
}): DiagnosticRequest;
export declare function beginDiagnosticRequest(input: {
    model: string;
    provider: string;
    stream: boolean;
    kind?: 'request' | 'generation-test' | 'tool-test';
    conversationId?: string;
}): {
    /** Usage belongs to the final attempted provider/model, not a sum of retry billing. */
    resetUsage(): void;
    observe(value: unknown, format: "openai" | "openai-responses" | "anthropic" | "google"): void;
    isCacheUnknown(): boolean;
    finish(result: {
        outcome: DiagnosticOutcome;
        status?: number;
        model?: string;
        provider?: string;
        headerLatencyMs?: number;
        ttftMs?: number;
        conversationId?: string;
        cacheUnknown?: boolean;
        routeReason?: string;
        fallbackUsed?: boolean;
    }): void;
};
export declare function latestMeasuredUsageForConversation(conversationId: string): {
    inputTokens: number;
    outputTokens?: number;
    cachedTokens?: number;
    thoughtTokens?: number;
    model: string;
    timestamp: number;
} | undefined;
export declare function getDiagnostics(): {
    success: boolean;
    startedAt: number;
    active: number;
    capacity: number;
    summary: {
        perModel: {
            avgTtftMs?: number;
            model: string;
            provider: string;
            requests: number;
            succeeded: number;
            failed: number;
            inputTokens: number;
            outputTokens: number;
            cachedTokens: number;
            cacheCreateTokens: number;
            avgLatencyMs: number;
        }[];
        cacheHitRatePct?: number;
        avgTtftMs?: number;
        avgLatencyMs?: number;
        requests: number;
        succeeded: number;
        failed: number;
        cancelled: number;
        measuredRequests: number;
        measuredInputRequests: number;
        measuredOutputRequests: number;
        measuredCachedRequests: number;
        measuredCacheCreateRequests: number;
        cacheUnknownRequests: number;
        measuredThoughtRequests: number;
        inputTokens: number;
        outputTokens: number;
        cachedTokens: number;
        cacheCreateTokens: number;
        thoughtTokens: number;
    };
    recentModels: string[];
    requests: {
        id: string;
        timestamp: number;
        model: string;
        provider: string;
        stream: boolean;
        kind: "request" | "generation-test" | "tool-test";
        outcome: DiagnosticOutcome;
        status?: number;
        latencyMs: number;
        headerLatencyMs?: number;
        ttftMs?: number;
        conversationId?: string;
        inputTokens?: number;
        outputTokens?: number;
        cachedTokens?: number;
        cacheCreateTokens?: number;
        cacheUnknown?: boolean;
        thoughtTokens?: number;
        routeReason?: string;
        fallbackUsed?: boolean;
    }[];
};
export declare function getRecentModelNames(): string[];
export declare function clearDiagnostics(): {
    success: boolean;
};
export interface OrchestratorRolesDiagnosticsSnapshot {
    aicodeMendelActive: boolean;
    aicodeFetchConfigSeen: boolean;
    seedDrift: boolean;
    lastEvent?: string | null;
    counters?: {
        cloudCodeMerged: number;
        aicodeMerged: number;
        synthesized: number;
        seedDrift: number;
        parseWarnings: number;
        unchanged: number;
    };
}
export declare function setOrchestratorRolesDiagnostics(snapshot: OrchestratorRolesDiagnosticsSnapshot): void;
export declare function getOrchestratorRolesDiagnostics(): OrchestratorRolesDiagnosticsSnapshot;
//# sourceMappingURL=diagnostics.d.ts.map