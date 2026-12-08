/** Transport-independent addon actions shared by Electron IPC and the local IDE manager. */
import type { ApplyUpstreamUpdateContext, ApplyUpstreamUpdateOutcome, createModelManager } from './model-management';
export declare function createModelActions(manager: ReturnType<typeof createModelManager>, options?: {
    nativeModelCapacity?: number;
    onRestartRuntime?: () => Promise<{
        mode: 'app-relaunch' | 'proxy-reload';
        message?: string;
    }> | {
        mode: 'app-relaunch' | 'proxy-reload';
        message?: string;
    };
    onApplyUpstreamUpdate?: (context: ApplyUpstreamUpdateContext) => Promise<ApplyUpstreamUpdateOutcome> | ApplyUpstreamUpdateOutcome;
}): Record<string, (...args: unknown[]) => unknown>;
//# sourceMappingURL=model-actions.d.ts.map