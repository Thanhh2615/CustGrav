/** Transport-independent addon actions shared by Electron IPC and the local IDE manager. */
import type { createModelManager } from './model-management';
export declare function createModelActions(manager: ReturnType<typeof createModelManager>, options?: {
    nativeModelCapacity?: number;
}): Record<string, (...args: unknown[]) => unknown>;
//# sourceMappingURL=model-actions.d.ts.map