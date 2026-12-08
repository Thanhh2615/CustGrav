import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
export declare const CODEX_PINNED_API_URL = "https://chatgpt.com/backend-api/codex/responses";
export declare const CODEX_AUTH_MAX_BYTES: number;
export declare function parseReasoningEffortList(raw: unknown): string[] | undefined;
export interface DiscoveredReasoningMetadata {
    supportedReasoningEfforts?: string[];
    defaultReasoningEffort?: string;
}
export declare function parseDiscoveredReasoningMetadata(raw: unknown): DiscoveredReasoningMetadata;
export type ModelAuthMode = 'api-key' | 'codex-local';
export declare class CodexAuthError extends Error {
    constructor(message: string);
}
export interface CodexLocalAuth {
    accessToken: string;
    accountId?: string;
    expiresAtMs?: number;
    sourcePath: string;
    credentialKey: string;
}
export interface CodexDiscoveredModel {
    id: string;
    displayName: string;
    contextWindow?: number;
    maxOutputTokens?: number;
    supportsVision?: boolean;
    supportsThinking?: boolean;
    supportedReasoningEfforts?: string[];
    defaultReasoningEffort?: string;
}
export interface CodexDiscoveryResult {
    models: CodexDiscoveredModel[];
    account?: {
        authenticated: boolean;
        email?: string;
        planType?: string;
    };
}
export declare function isCodexLocalModel(model: {
    provider?: unknown;
    authMode?: unknown;
}): boolean;
export declare function isPinnedCodexApiUrl(rawUrl: string): boolean;
export declare function resolveCodexAuthFile(env?: NodeJS.ProcessEnv, homeDir?: string): string;
export declare function assertNoSymlinkSegments(filePath: string, homeDir?: string, lstatFn?: typeof fs.lstatSync): fs.Stats;
export declare function getJwtExpiryMs(token: string): number | undefined;
export declare function isExpiredJwt(token: string, nowMs?: number, skewMs?: number): boolean;
export declare function getCodexAuth(options?: {
    forceReload?: boolean;
    env?: NodeJS.ProcessEnv;
    homeDir?: string;
    now?: () => number;
    skewMs?: number;
    lstatFn?: typeof fs.lstatSync;
}): CodexLocalAuth;
export declare function buildCodexRequestHeaders(auth: CodexLocalAuth): Record<string, string>;
export declare function resetCodexAuthCache(): void;
export declare function resolveCodexExecutable(options?: {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    executablePath?: string;
}): string;
export declare function discoverCodexCliModels(options?: {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    executablePath?: string;
    timeoutMs?: number;
    eofKillMs?: number;
    maxPages?: number;
    maxStdoutBytes?: number;
    maxLineBytes?: number;
    spawnFn?: typeof spawn;
}): Promise<CodexDiscoveryResult>;
//# sourceMappingURL=codex-auth.d.ts.map