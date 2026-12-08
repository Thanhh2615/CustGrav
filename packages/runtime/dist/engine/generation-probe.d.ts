import type { CustomModel } from './server';
/**
 * Output budget for "Test generation". Reasoning models (for example Qwen3 or
 * DeepSeek-R1 behind llama.cpp) spend tokens on reasoning before the answer, so a
 * tiny budget fails them even though they work in chat (issue #42). Other models
 * still stop after replying "OK", so the larger limit does not raise their cost.
 */
export declare const GENERATION_PROBE_OUTPUT_TOKENS = 1024;
export interface ToolProbeOptions {
    stream?: boolean;
    roundTrip?: boolean;
}
export interface ToolProbeResult {
    success: boolean;
    status: number;
    toolCalled: boolean;
    toolName?: string;
    roundTripVerified?: boolean;
    latencyMs: number;
    message?: string;
    error?: string;
}
/** Explicitly invoked only. One short generation; no retries, tools, user prompt or fallback models. */
export declare function runGenerationProbe(input: CustomModel): Promise<{
    success: boolean;
    status: number;
    error: string;
    message?: undefined;
} | {
    success: boolean;
    status: number;
    message: string;
    error?: undefined;
}>;
/** Strictly opt-in tool-calling probe. Synthetic, side-effect-free, bounded and never retried. */
export declare function runToolCallingProbe(input: CustomModel, options?: ToolProbeOptions): Promise<ToolProbeResult>;
//# sourceMappingURL=generation-probe.d.ts.map