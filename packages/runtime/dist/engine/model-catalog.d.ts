export { PLACEHOLDER_THOUGHT_SIGNATURE, SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES, isSyntheticThoughtSignature, sanitizeOutgoingGoogleRequestBody, } from '@custgrav/kernel';
export interface CatalogIdentity {
    name: string;
    externalModelName?: string;
    displayName?: string;
}
export declare function legacyModelSlug(model: CatalogIdentity): string;
/** An always-available routing alias tied to the saved model, including its effort settings. */
export declare function localModelSlug(model: CatalogIdentity): string;
export declare function catalogModelSlug(model: CatalogIdentity, models: readonly CatalogIdentity[]): string;
export declare function matchesModelSlug(model: CatalogIdentity, value: string, models: readonly CatalogIdentity[]): boolean;
export declare function fallbackModelDisplayName(model: CatalogIdentity): string;
/** The native IDE resolves sorted options by label, so display labels must also be unique. */
export declare function catalogDisplayNames(models: CatalogIdentity[], upstream?: unknown): Map<string, string>;
export interface CatalogEntry {
    slug: string;
    mapEntry: Record<string, unknown>;
    listEntry: Record<string, unknown>;
}
export type NativeModelRole = 'orchestrator' | 'executor';
export interface OrchestratorRoleIds {
    orchestrators: string[];
    executors: string[];
}
/**
 * Verified native orchestrator/executor seed model families (verified 2026-12-07 against
 * Antigravity native experiment defaults, ref `antigravity-suite@a46f176`; review across
 * Google model generation rollouts).
 */
export declare const DEFAULT_NATIVE_ORCHESTRATOR_ROLES: {
    readonly orchestrators: readonly ["gemini-4-neon", "gemini-4-carbon", "gemini-4-argon", "claude-opus-5-5"];
    readonly executors: readonly ["gemini-4-hydrogen", "claude-sonnet-5-5"];
};
export interface OrchestratorRolesPolicy {
    synthesizeWhenMissing?: boolean;
    mode?: 'merge' | 'replace';
    customPlacement?: 'append' | 'prepend';
    filterByUpstreamCatalog?: boolean;
    nativeCatalogIds?: ReadonlySet<string> | null;
    nativeSeeds?: {
        orchestrators?: readonly string[];
        executors?: readonly string[];
    };
    pinned?: {
        orchestrators?: readonly string[];
        executors?: readonly string[];
    };
    exclude?: {
        orchestrators?: readonly string[];
        executors?: readonly string[];
    };
    /** Opt-in (default false): append enabled custom catalog IDs into upstream `native-swarm-suggested-models`. */
    includeCustomInSwarmSuggestedModels?: boolean;
    /** Deduplicated enabled custom catalog IDs (with placeholderId) used when `includeCustomInSwarmSuggestedModels` is true. */
    swarmSuggestedCatalogIds?: readonly string[];
}
export interface MergeOrchestratorRolesResult {
    changed: boolean;
    payload: unknown;
    synthesized?: boolean;
    seedDrift?: boolean;
}
export type SwarmSuggestedMode = 'off' | 'selected' | 'all';
export type DefaultWorkerStatus = 'inherit' | 'active' | 'disabled' | 'unavailable' | 'missing';
export interface SwarmModelCandidate {
    name: string;
    enabled?: boolean;
    displayName?: string;
    externalModelName?: string;
}
export interface EffectiveSwarmSummary {
    mode: SwarmSuggestedMode;
    defaultWorkerModel?: string;
    defaultWorkerResolvedName?: string;
    defaultWorkerStatus: DefaultWorkerStatus;
    suggestedModels: string[];
    suggestedCatalogIds: string[];
    unavailableModels: string[];
}
/** Resolve effective Swarm suggested models & default worker status strictly lazily without importing subagent-models. */
export declare function resolveEffectiveSwarmConfig<T extends SwarmModelCandidate>(models: readonly T[], config: {
    swarmDefaultWorkerModel?: string;
    includeCustomInSwarmSuggestedModels?: boolean;
    swarmSuggestedModels?: readonly string[];
}, resolveIdentity: (model: T) => {
    catalogId?: string;
    placeholderId?: string;
} | undefined, resolveDefaultSelector?: (models: readonly T[], selector: string) => {
    status: 'active' | 'disabled' | 'ambiguous' | 'missing';
    model?: T;
}): EffectiveSwarmSummary;
declare const EFFORT_SUFFIX_ORDER: readonly ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
type EffortSuffix = (typeof EFFORT_SUFFIX_ORDER)[number];
/** Extract `{ groupKey, suffix }` when a catalog slug carries an effort variant suffix. */
export declare function extractEffortSlugGroup(slug: string): {
    groupKey: string;
    suffix: EffortSuffix;
} | undefined;
export declare function hasActiveNativePolicy(policy?: OrchestratorRolesPolicy): boolean;
/** Preview effective orchestrator/executor role lists without mutating an upstream payload. */
export declare function previewEffectiveOrchestratorRoles(roles: OrchestratorRoleIds, policy?: OrchestratorRolesPolicy): OrchestratorRoleIds;
/** Extract native model IDs (and stripped base family names) from an upstream catalog response. */
export declare function extractNativeCatalogIds(upstream: unknown): Set<string>;
/** Resolve fallback native orchestrator/executor seeds, optionally filtered by the observed upstream catalog. */
export declare function resolveFallbackNativeRoles(policy?: OrchestratorRolesPolicy): {
    roles: OrchestratorRoleIds;
    seedDrift: boolean;
};
/**
 * Append opted-in custom catalog IDs to the `orchestrator-model-roles` flag in a
 * Cloud Code `ListExperimentsResponse` without touching any other flag or order
 * (and, only when `policy.includeCustomInSwarmSuggestedModels` is explicitly true,
 * append deduplicated enabled custom IDs into an existing `native-swarm-suggested-models` flag).
 */
export declare function mergeOrchestratorModelRoles(upstream: unknown, roles: OrchestratorRoleIds, policy?: OrchestratorRolesPolicy): MergeOrchestratorRolesResult;
/**
 * Append opted-in catalog IDs to `orchestrator-model-roles` inside an AICode
 * `FetchConfig` response, covering `flags`, `configs`, `experimentFlags`, and
 * name/key map shapes without touching unrelated flags or native ordering.
 */
export declare function mergeAICodeOrchestratorRoles(upstream: unknown, roles: OrchestratorRoleIds, policy?: OrchestratorRolesPolicy): MergeOrchestratorRolesResult;
/** Preserve native metadata while advertising only configured custom models in every response shape. */
export declare function mergeCloudCodeCatalog(upstream: unknown, entries: CatalogEntry[]): Record<string, unknown>;
//# sourceMappingURL=model-catalog.d.ts.map