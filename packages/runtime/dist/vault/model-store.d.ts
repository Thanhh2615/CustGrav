import { type OrchestratorRoleListPair, type OrchestratorRolesConfig } from './schema-validator';
export type { OrchestratorRoleListPair, OrchestratorRolesConfig };
import { type ModelAuthMode } from '../fleet/codex-auth';
import { writeCustomModelCatalog } from '../catalog/catalog-manifest';
export { writeCustomModelCatalog };
/**
 * Startup sync helper: writes custom_model_catalog.json if custom_models.json exists,
 * using a read-only identity snapshot so custom_model_identities.json is never created prematurely.
 */
export declare function syncCustomModelCatalogFromDisk(dataDirectory: string): boolean;
export interface ReasoningEffortTarget {
    name: string;
    provider?: string;
    apiUrl?: string;
    externalModelName?: string;
    apiFormat?: string;
}
export interface GatewayReconcileOptions {
    gatewayOrigin: string;
    pruneRemoved?: boolean;
}
export interface GatewayReconcileResult {
    added: number;
    updated: number;
    removed: number;
    skippedCollisions: number;
    count: number;
    changed: boolean;
}
/** Error carrying an HTTP-style status the IPC wrapper forwards to the renderer. */
export declare function statusError(status: number, message: string): Error & {
    status: number;
};
export declare function parseUrlOrigin(value: unknown): string | undefined;
export interface ModelEntry {
    name: string;
    provider: string;
    apiUrl: string;
    apiKey?: string;
    externalModelName: string;
    displayName?: string;
    description?: string;
    enabled?: boolean;
    authMode?: ModelAuthMode;
    nativeRoles?: ('orchestrator' | 'executor')[];
    encrypted?: boolean;
    [key: string]: unknown;
}
export interface SecretCodec {
    encryptString(value: string): string;
    decryptString(value: string): string;
}
/** Accept flat legacy files and provider-group exports without losing model overrides. */
export declare function normalizeModelConfig(payload: unknown): ModelEntry[];
export declare function readModelConfig(filename: string): ModelEntry[];
export declare function writeJsonAtomic(filename: string, value: unknown): void;
export declare const ENCRYPTED_SECRET_PREFIX_RE: RegExp;
export declare function hasEncryptedSecretPrefix(value: unknown): value is string;
export declare function isMaskedSecret(value: unknown): boolean;
export declare function decodeSecret(value: string | undefined, codec: SecretCodec): string;
export declare function redactModel(model: ModelEntry): ModelEntry;
export interface CredentialTransitionInput {
    next: {
        provider: string;
        apiUrl: string;
        apiKey?: string;
        authMode?: ModelAuthMode;
        customHeaders?: Record<string, unknown>;
        googleAccounts?: unknown[];
    };
    existing?: {
        provider: string;
        apiUrl: string;
        apiKey?: string;
        authMode?: unknown;
        googleAccounts?: unknown[];
    };
    originChanged: boolean;
    suppliedApiKey: string | undefined;
    suppliedCustomHeaders?: Record<string, string>;
    suppliedGoogleAccounts?: unknown[];
    treatExistingKeyEchoAsMasked?: boolean;
}
export declare function validateCredentialTransition({ next, existing, originChanged, suppliedApiKey, suppliedCustomHeaders, suppliedGoogleAccounts, treatExistingKeyEchoAsMasked, }: CredentialTransitionInput): {
    authModeChanged: boolean;
    prevAuthMode: ModelAuthMode | undefined;
    nextAuthMode: ModelAuthMode;
};
/** All writes are atomic read/modify/write operations serialized per store path. */
export declare class ModelStore {
    readonly filename: string;
    readonly codec: SecretCodec;
    readonly pendingAccount?: (id: string) => Record<string, unknown> | undefined;
    private static readonly activeWrites;
    private static readonly writeQueues;
    constructor(filename: string, codec: SecretCodec, pendingAccount?: (id: string) => Record<string, unknown> | undefined);
    private lockKey;
    private withWriteLock;
    private withWriteLockAsync;
    runSerialized<T>(task: () => Promise<T> | T): Promise<T>;
    read(): ModelEntry[];
    list(): ModelEntry[];
    private prepare;
    private syncCatalog;
    private applySave;
    save(input: ModelEntry & {
        originalName?: string;
        copyFrom?: string;
    }): void;
    saveAsync(input: ModelEntry & {
        originalName?: string;
        copyFrom?: string;
    }): Promise<void>;
    private applyDelete;
    delete(name: string): void;
    deleteAsync(name: string): Promise<void>;
    private assertReasoningTarget;
    private applySetReasoningEffort;
    setReasoningEffort(target: ReasoningEffortTarget, effort: string | undefined): void;
    setReasoningEffortAsync(target: ReasoningEffortTarget, effort: string | undefined): Promise<void>;
    private applyGuardedSetNativeRoles;
    private applySetNativeRoles;
    setModelNativeRoles(name: string, nativeRoles: ('orchestrator' | 'executor')[]): ModelEntry;
    /**
     * With `expectedNativeRoles` the write matches one exact saved name and compares the on-disk roles as an
     * order-independent set (HTTP 409 on mismatch); without it the legacy alias-tolerant behavior applies.
     */
    setModelNativeRolesAsync(name: string, nativeRoles: ('orchestrator' | 'executor')[], expectedNativeRoles?: ('orchestrator' | 'executor')[]): Promise<ModelEntry>;
    private applyImport;
    import(payload: unknown): number;
    importAsync(payload: unknown): Promise<number>;
    private applyReconcileGatewayModels;
    reconcileGatewayModels(incoming: ModelEntry[], options: GatewayReconcileOptions): GatewayReconcileResult;
    reconcileGatewayModelsAsync(incoming: ModelEntry[], options: GatewayReconcileOptions): Promise<GatewayReconcileResult>;
    export(): {
        version: number;
        models: ModelEntry[];
    };
}
export type OrchestratorRolesConfigSource = 'default' | 'file' | 'corrupt-fallback';
export declare function getDefaultOrchestratorRolesConfig(): OrchestratorRolesConfig;
/**
 * Load `orchestrator_roles_config.json` with stat-fingerprint caching.
 * Returns defaults without creating a file when absent, and fails open with a warning if corrupt.
 */
export declare function loadOrchestratorRolesConfigState(dataDirectory: string, options?: {
    onWarn?: (message: string) => void;
}): {
    config: OrchestratorRolesConfig;
    source: OrchestratorRolesConfigSource;
};
export declare function loadOrchestratorRolesConfig(dataDirectory: string, options?: {
    onWarn?: (message: string) => void;
}): OrchestratorRolesConfig;
/** Deterministic SHA-256 over the canonical `[source, config]` JSON (sorted keys, array order preserved). */
export declare function computeOrchestratorRolesRevision(source: OrchestratorRolesConfigSource, config: OrchestratorRolesConfig): string;
export declare function saveOrchestratorRolesConfig(dataDirectory: string, input: unknown): OrchestratorRolesConfig;
export declare function saveOrchestratorRolesConfigAsync(dataDirectory: string, input: unknown, options?: {
    expectedRevision?: unknown;
}): Promise<OrchestratorRolesConfig>;
export declare function resetOrchestratorRolesConfig(dataDirectory: string): OrchestratorRolesConfig;
export declare function resetOrchestratorRolesConfigAsync(dataDirectory: string, options?: {
    expectedRevision?: unknown;
}): Promise<OrchestratorRolesConfig>;
export declare function updateOrchestratorRolesConfigAsync(dataDirectory: string, mutator: (current: OrchestratorRolesConfig) => unknown | Promise<unknown>): Promise<OrchestratorRolesConfig>;
//# sourceMappingURL=model-store.d.ts.map