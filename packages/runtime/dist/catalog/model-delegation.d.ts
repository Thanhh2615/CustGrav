/** Explicit, text-only model delegation for MCP clients, including Antigravity IDE. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CustomModel } from '../engine/server';
/** Call only after the owned service's origin and bearer checks have passed. */
export declare function createModelDelegation(loadModels: () => CustomModel[], options?: {
    bodyTimeoutMs?: number;
}): (req: IncomingMessage, res: ServerResponse) => boolean;
//# sourceMappingURL=model-delegation.d.ts.map