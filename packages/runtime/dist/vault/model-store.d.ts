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
export interface ModelEntry {
    name: string;
    provider: string;
    apiUrl: string;
    apiKey?: string;
    externalModelName: string;
    displayName?: string;
    description?: string;
    enabled?: boolean;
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
export declare function isMaskedSecret(value: unknown): boolean;
export declare function decodeSecret(value: string | undefined, codec: SecretCodec): string;
export declare function redactModel(model: ModelEntry): ModelEntry;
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
    private applyImport;
    import(payload: unknown): number;
    importAsync(payload: unknown): Promise<number>;
    export(): {
        version: number;
        models: ModelEntry[];
    };
}
//# sourceMappingURL=model-store.d.ts.map