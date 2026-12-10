import { createHash } from 'node:crypto';

export {
  PLACEHOLDER_THOUGHT_SIGNATURE,
  SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES,
  isSyntheticThoughtSignature,
  sanitizeOutgoingGoogleRequestBody,
} from '@custgrav/kernel';

export interface CatalogIdentity {
  name: string;
  externalModelName?: string;
  displayName?: string;
}
const slugPart = (value: string) =>
  value
    .replace(/^models\//, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
export function legacyModelSlug(model: CatalogIdentity): string {
  return 'custom-' + slugPart(model.externalModelName || model.name);
}
/** An always-available routing alias tied to the saved model, including its effort settings. */
export function localModelSlug(model: CatalogIdentity): string {
  return `custom-${slugPart(model.name)}-${createHash('sha256').update(model.name).digest('hex').slice(0, 12)}`;
}
export function catalogModelSlug(model: CatalogIdentity, models: readonly CatalogIdentity[]): string {
  const legacy = legacyModelSlug(model);
  return models.filter((item) => legacyModelSlug(item) === legacy).length === 1 &&
    !models.some((item) => item.name !== model.name && localModelSlug(item) === legacy)
    ? legacy
    : localModelSlug(model);
}
export function matchesModelSlug(model: CatalogIdentity, value: string, models: readonly CatalogIdentity[]): boolean {
  const id = value.replace(/^models\//, '');
  return id === localModelSlug(model) || id === catalogModelSlug(model, models);
}

export function fallbackModelDisplayName(model: CatalogIdentity): string {
  const display = typeof model.displayName === 'string' ? model.displayName.trim() : '';
  if (display) return display;
  const external = typeof model.externalModelName === 'string' ? model.externalModelName.trim() : '';
  if (external) return external;
  return (
    String(model.name || '')
      .replace(/^models\//, '')
      .trim() || String(model.name || '')
  );
}

/** The native IDE resolves sorted options by label, so display labels must also be unique. */
export function catalogDisplayNames(models: CatalogIdentity[], upstream: unknown = {}): Map<string, string> {
  const used = new Set<string>();
  if (upstream && typeof upstream === 'object') {
    for (const key of ['models', 'availableModels', 'available_models']) {
      const collection = (upstream as Record<string, unknown>)[key];
      if (!collection || typeof collection !== 'object') continue;
      for (const entry of Object.values(collection)) {
        if (typeof entry?.displayName === 'string') used.add(entry.displayName);
      }
    }
  }
  const counts = new Map<string, number>();
  for (const model of models) {
    const label = fallbackModelDisplayName(model);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const labels = new Map<string, string>();
  for (const model of [...models].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const base = fallbackModelDisplayName(model);
    let label = base;
    if (counts.get(base)! > 1 || used.has(label)) label = `${base} (${model.name.replace(/^models\//, '')})`;
    let suffix = 2;
    while (used.has(label)) label = `${base} (${model.name.replace(/^models\//, '')} #${suffix++})`;
    used.add(label);
    labels.set(model.name, label);
  }
  return labels;
}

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
export const DEFAULT_NATIVE_ORCHESTRATOR_ROLES = {
  orchestrators: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'claude-opus-5-5'],
  executors: ['gemini-4-hydrogen', 'claude-sonnet-5-5'],
} as const;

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

function hasValidSwarmIdentity(identity?: { catalogId?: string; placeholderId?: string }): identity is {
  catalogId: string;
  placeholderId: string;
} {
  return (
    typeof identity?.catalogId === 'string' &&
    identity.catalogId.trim().length > 0 &&
    typeof identity?.placeholderId === 'string' &&
    identity.placeholderId.trim().length > 0
  );
}

function exactUniqueSwarmLookup<T extends SwarmModelCandidate>(
  models: readonly T[],
  selector: string,
): { status: 'active' | 'disabled' | 'ambiguous' | 'missing'; model?: T } {
  const matches = models.filter((model) => model.name === selector);
  if (matches.length === 0) return { status: 'missing' };
  if (matches.length > 1) return { status: 'ambiguous' };
  const matched = matches[0];
  return { status: matched.enabled !== false ? 'active' : 'disabled', model: matched };
}

/** Resolve effective Swarm suggested models & default worker status strictly lazily without importing subagent-models. */
export function resolveEffectiveSwarmConfig<T extends SwarmModelCandidate>(
  models: readonly T[],
  config: {
    swarmDefaultWorkerModel?: string;
    includeCustomInSwarmSuggestedModels?: boolean;
    swarmSuggestedModels?: readonly string[];
  },
  resolveIdentity: (model: T) => { catalogId?: string; placeholderId?: string } | undefined,
  resolveDefaultSelector?: (
    models: readonly T[],
    selector: string,
  ) => { status: 'active' | 'disabled' | 'ambiguous' | 'missing'; model?: T },
): EffectiveSwarmSummary {
  const hasSelected = Array.isArray(config?.swarmSuggestedModels) && config.swarmSuggestedModels.length > 0;
  const mode: SwarmSuggestedMode =
    config?.includeCustomInSwarmSuggestedModels === true
      ? hasSelected
        ? 'selected'
        : config.swarmSuggestedModels === undefined
          ? 'all'
          : 'off'
      : 'off';

  const identityCache = new Map<T, { catalogId?: string; placeholderId?: string } | undefined>();
  const getIdentity = (model: T) => {
    if (!identityCache.has(model)) {
      identityCache.set(model, resolveIdentity(model));
    }
    return identityCache.get(model);
  };

  const defaultWorkerModel =
    typeof config?.swarmDefaultWorkerModel === 'string'
      ? config.swarmDefaultWorkerModel.trim() || undefined
      : undefined;
  let defaultWorkerStatus: DefaultWorkerStatus = 'inherit';
  let defaultWorkerResolvedName: string | undefined;

  if (defaultWorkerModel) {
    const lookup = resolveDefaultSelector
      ? resolveDefaultSelector(models, defaultWorkerModel)
      : exactUniqueSwarmLookup(models, defaultWorkerModel);
    if (lookup.status === 'active' && lookup.model) {
      defaultWorkerResolvedName = lookup.model.name;
      defaultWorkerStatus = hasValidSwarmIdentity(getIdentity(lookup.model)) ? 'active' : 'unavailable';
    } else if (lookup.status === 'disabled') {
      defaultWorkerStatus = 'disabled';
    } else {
      defaultWorkerStatus = 'missing';
    }
  }

  const suggestedModels: string[] = [];
  const suggestedCatalogIds: string[] = [];
  const unavailableModels: string[] = [];
  const seenCatalogIds = new Set<string>();

  const recordEligibleModel = (savedName: string, model: T) => {
    const identity = getIdentity(model);
    if (!hasValidSwarmIdentity(identity)) {
      unavailableModels.push(savedName);
      return;
    }
    suggestedModels.push(savedName);
    const catalogId = identity.catalogId.trim();
    if (!seenCatalogIds.has(catalogId)) {
      seenCatalogIds.add(catalogId);
      suggestedCatalogIds.push(catalogId);
    }
  };

  if (mode === 'selected') {
    const modelsByName = new Map<string, T[]>();
    for (const model of models) {
      if (typeof model.name !== 'string' || !model.name) continue;
      const bucket = modelsByName.get(model.name);
      if (bucket) bucket.push(model);
      else modelsByName.set(model.name, [model]);
    }
    const seenSavedNames = new Set<string>();
    for (const rawName of config.swarmSuggestedModels ?? []) {
      const savedName = typeof rawName === 'string' ? rawName.trim() : '';
      if (!savedName || seenSavedNames.has(savedName)) continue;
      seenSavedNames.add(savedName);
      const matches = modelsByName.get(savedName);
      if (!matches || matches.length !== 1 || matches[0].enabled === false) {
        unavailableModels.push(savedName);
        continue;
      }
      recordEligibleModel(savedName, matches[0]);
    }
  } else if (mode === 'all') {
    const seenAllNames = new Set<string>();
    for (const model of models) {
      if (model.enabled === false || typeof model.name !== 'string' || !model.name.trim()) continue;
      if (seenAllNames.has(model.name)) continue;
      seenAllNames.add(model.name);
      recordEligibleModel(model.name, model);
    }
  }

  return {
    mode,
    ...(defaultWorkerModel !== undefined ? { defaultWorkerModel } : {}),
    ...(defaultWorkerResolvedName !== undefined ? { defaultWorkerResolvedName } : {}),
    defaultWorkerStatus,
    suggestedModels,
    suggestedCatalogIds,
    unavailableModels,
  };
}

const EFFORT_SUFFIX_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
type EffortSuffix = (typeof EFFORT_SUFFIX_ORDER)[number];
const EFFORT_SUFFIX_PATTERN = EFFORT_SUFFIX_ORDER.join('|');
const EFFORT_SLUG_REGEX = new RegExp(`^(.+)-(${EFFORT_SUFFIX_PATTERN})$`);
const EFFORT_LABEL_REGEX = new RegExp(`\\s*\\((${EFFORT_SUFFIX_PATTERN})(?:\\s+thinking)?\\)\\s*$`, 'i');

const THINKING_DISPLAY_NAME: Record<EffortSuffix, string> = {
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra',
  max: 'Max',
  ultra: 'Ultra',
};

/** Extract `{ groupKey, suffix }` when a catalog slug carries an effort variant suffix. */
export function extractEffortSlugGroup(slug: string): { groupKey: string; suffix: EffortSuffix } | undefined {
  const match = slug.match(EFFORT_SLUG_REGEX);
  if (!match) return undefined;
  return { groupKey: match[1], suffix: match[2] as EffortSuffix };
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeUniqueIds(values?: readonly unknown[]): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized;
}

export function hasActiveNativePolicy(policy?: OrchestratorRolesPolicy): boolean {
  if (!policy) return false;
  if (policy.mode === 'replace') return true;
  return (
    normalizeUniqueIds(policy.pinned?.orchestrators).length > 0 ||
    normalizeUniqueIds(policy.pinned?.executors).length > 0 ||
    normalizeUniqueIds(policy.exclude?.orchestrators).length > 0 ||
    normalizeUniqueIds(policy.exclude?.executors).length > 0
  );
}

function buildPolicyRoleObject(
  roles: OrchestratorRoleIds,
  policy?: OrchestratorRolesPolicy,
): { roleObject: { orchestrators: unknown[]; executors: unknown[] }; seedDrift: boolean } {
  const { roles: fallbackNative, seedDrift } = resolveFallbackNativeRoles(policy);
  const nextOrch = applyRoleListPolicy(fallbackNative.orchestrators, roles.orchestrators, 'orchestrators', policy);
  const nextExec = applyRoleListPolicy(fallbackNative.executors, roles.executors, 'executors', policy);
  return {
    roleObject: { orchestrators: nextOrch.next, executors: nextExec.next },
    seedDrift,
  };
}

/** Preview effective orchestrator/executor role lists without mutating an upstream payload. */
export function previewEffectiveOrchestratorRoles(
  roles: OrchestratorRoleIds,
  policy?: OrchestratorRolesPolicy,
): OrchestratorRoleIds {
  const normalizedRoles: OrchestratorRoleIds = {
    orchestrators: normalizeUniqueIds(roles?.orchestrators),
    executors: normalizeUniqueIds(roles?.executors),
  };
  const { roleObject } = buildPolicyRoleObject(normalizedRoles, policy);
  return {
    orchestrators: roleObject.orchestrators as string[],
    executors: roleObject.executors as string[],
  };
}

function stripModelsPrefix(raw: string): string {
  return raw
    .trim()
    .replace(/^models\//i, '')
    .trim();
}

function isExcludedCatalogId(id: string, deprecated: ReadonlySet<string>): boolean {
  return !id || /^custom-/i.test(id) || /^MODEL_PLACEHOLDER_M\d+$/i.test(id) || deprecated.has(id);
}

/** Extract native model IDs (and stripped base family names) from an upstream catalog response. */
export function extractNativeCatalogIds(upstream: unknown): Set<string> {
  const result = new Set<string>();
  if (!isJsonObject(upstream)) return result;

  const deprecated = new Set<string>();
  if (Array.isArray(upstream.deprecatedModelIds)) {
    for (const item of upstream.deprecatedModelIds) {
      if (typeof item !== 'string') continue;
      const normalized = stripModelsPrefix(item);
      if (normalized) deprecated.add(normalized);
    }
  }

  const addCandidate = (rawId: string) => {
    const normalized = stripModelsPrefix(rawId);
    if (isExcludedCatalogId(normalized, deprecated)) return;
    result.add(normalized);

    const withoutThinking = normalized.replace(/-thinking$/i, '').trim();
    if (withoutThinking && withoutThinking !== normalized && !isExcludedCatalogId(withoutThinking, deprecated)) {
      result.add(withoutThinking);
    }

    for (const baseSource of withoutThinking && withoutThinking !== normalized
      ? [normalized, withoutThinking]
      : [normalized]) {
      const effortMatch = baseSource.match(EFFORT_SLUG_REGEX);
      const strippedEffort = effortMatch?.[1]?.trim();
      if (strippedEffort && !isExcludedCatalogId(strippedEffort, deprecated)) {
        result.add(strippedEffort);
        const withoutTrailingThinking = strippedEffort.replace(/-thinking$/i, '').trim();
        if (
          withoutTrailingThinking &&
          withoutTrailingThinking !== strippedEffort &&
          !isExcludedCatalogId(withoutTrailingThinking, deprecated)
        ) {
          result.add(withoutTrailingThinking);
        }
      }
    }
  };

  for (const key of ['models', 'availableModels', 'available_models'] as const) {
    const collection = upstream[key];
    if (Array.isArray(collection)) {
      for (const item of collection) {
        if (!isJsonObject(item)) continue;
        const candidate =
          typeof item.name === 'string'
            ? item.name
            : typeof item.model === 'string'
              ? item.model
              : typeof item.id === 'string'
                ? item.id
                : '';
        if (candidate) addCandidate(candidate);
      }
    } else if (isJsonObject(collection)) {
      for (const id of Object.keys(collection)) addCandidate(id);
    }
  }

  if (isJsonObject(upstream.groupedModels)) {
    for (const id of Object.keys(upstream.groupedModels)) addCandidate(id);
  }

  return result;
}

/** Resolve fallback native orchestrator/executor seeds, optionally filtered by the observed upstream catalog. */
export function resolveFallbackNativeRoles(policy?: OrchestratorRolesPolicy): {
  roles: OrchestratorRoleIds;
  seedDrift: boolean;
} {
  if (policy?.mode === 'replace') {
    return { roles: { orchestrators: [], executors: [] }, seedDrift: false };
  }
  const orchestratorSeed = Array.isArray(policy?.nativeSeeds?.orchestrators)
    ? normalizeUniqueIds(policy.nativeSeeds.orchestrators)
    : [...DEFAULT_NATIVE_ORCHESTRATOR_ROLES.orchestrators];
  const executorSeed = Array.isArray(policy?.nativeSeeds?.executors)
    ? normalizeUniqueIds(policy.nativeSeeds.executors)
    : [...DEFAULT_NATIVE_ORCHESTRATOR_ROLES.executors];

  const catalogIds = policy?.nativeCatalogIds;
  const shouldFilter = policy?.filterByUpstreamCatalog !== false && Boolean(catalogIds && catalogIds.size > 0);
  if (!shouldFilter || !catalogIds) {
    return {
      roles: { orchestrators: orchestratorSeed, executors: executorSeed },
      seedDrift: false,
    };
  }

  let seedDrift = false;
  const filterRole = (seed: string[]): string[] => {
    const matched = seed.filter((id) => catalogIds.has(id));
    if (seed.length > 0 && matched.length === 0) {
      seedDrift = true;
      return [...seed];
    }
    return matched;
  };

  return {
    roles: {
      orchestrators: filterRole(orchestratorSeed),
      executors: filterRole(executorSeed),
    },
    seedDrift,
  };
}

function isSoftErrorPayload(root: Record<string, unknown>): boolean {
  return (
    root.error !== undefined ||
    Array.isArray(root.errors) ||
    (typeof root.code === 'number' && typeof root.message === 'string')
  );
}

const SNAKE_CASE_FLAG_KEYS = new Set(['string_value', 'bool_value', 'int_value', 'float_value', 'flag_id']);
const SNAKE_CASE_ROOT_KEYS = new Set(['experiment_ids', 'experiment_config', 'experiment_flags']);

function prefersSnakeCaseFlags(root: Record<string, unknown>, flags?: unknown[]): boolean {
  for (const key of SNAKE_CASE_ROOT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(root, key)) return true;
  }
  if (Array.isArray(flags)) {
    for (const entry of flags) {
      if (!isJsonObject(entry)) continue;
      for (const key of SNAKE_CASE_FLAG_KEYS) {
        if (Object.prototype.hasOwnProperty.call(entry, key)) return true;
      }
    }
  }
  return false;
}

function appendUniqueStrings(existing: unknown[], additions: unknown[]): { next: unknown[]; added: boolean } {
  const seen = new Set(existing);
  const next = [...existing];
  let added = false;
  for (const item of additions) {
    if (item === undefined || item === null || item === '' || seen.has(item)) continue;
    seen.add(item);
    next.push(item);
    added = true;
  }
  return { next, added };
}

function applyRoleListPolicy(
  existingOrSeed: unknown[],
  customIds: string[],
  roleKey: 'orchestrators' | 'executors',
  policy?: OrchestratorRolesPolicy,
): { next: unknown[]; changed: boolean } {
  const excludeSet = new Set(normalizeUniqueIds(policy?.exclude?.[roleKey]));
  const pinnedIds = normalizeUniqueIds(policy?.pinned?.[roleKey]);
  const base =
    policy?.mode === 'replace'
      ? []
      : existingOrSeed.filter((item) => !(typeof item === 'string' && excludeSet.has(item)));
  let next: unknown[];
  if (policy?.customPlacement === 'prepend') {
    const prefix = appendUniqueStrings([], [...pinnedIds, ...customIds]).next;
    const prefixSet = new Set(prefix);
    next = [...prefix, ...base.filter((item) => !prefixSet.has(item))];
  } else {
    next = appendUniqueStrings(base, [...pinnedIds, ...customIds]).next;
  }
  const changed = next.length !== existingOrSeed.length || next.some((item, index) => item !== existingOrSeed[index]);
  return { next, changed };
}

function isValidRoleMap(
  value: unknown,
): value is Record<string, unknown> & { orchestrators: unknown[]; executors: unknown[] } {
  return isJsonObject(value) && Array.isArray(value.orchestrators) && Array.isArray(value.executors);
}

function mergeRoleMap(
  roleMap: Record<string, unknown>,
  roles: OrchestratorRoleIds,
  policy?: OrchestratorRolesPolicy,
): { value: Record<string, unknown>; changed: boolean; valid: boolean } {
  if (!isValidRoleMap(roleMap)) {
    return { value: roleMap, changed: false, valid: false };
  }
  const orchestrators = applyRoleListPolicy(roleMap.orchestrators, roles.orchestrators, 'orchestrators', policy);
  const executors = applyRoleListPolicy(roleMap.executors, roles.executors, 'executors', policy);
  if (!orchestrators.changed && !executors.changed) {
    return { value: roleMap, changed: false, valid: true };
  }
  return {
    value: { ...roleMap, orchestrators: orchestrators.next, executors: executors.next },
    changed: true,
    valid: true,
  };
}

function mergeJsonRoleString(
  raw: string,
  roles: OrchestratorRoleIds,
  policy?: OrchestratorRolesPolicy,
): { value: string; changed: boolean; valid: boolean } {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return { value: raw, changed: false, valid: false };
  }
  const merged = mergeRoleMap(decoded as Record<string, unknown>, roles, policy);
  if (!merged.valid) return { value: raw, changed: false, valid: false };
  if (!merged.changed) return { value: raw, changed: false, valid: true };
  return { value: JSON.stringify(merged.value), changed: true, valid: true };
}

function mergeFlagObjectEntry(
  flag: Record<string, unknown>,
  roles: OrchestratorRoleIds,
  policy?: OrchestratorRolesPolicy,
): { valid: boolean; changed: boolean; flag: Record<string, unknown> } {
  const stringField =
    flag.stringValue !== undefined ? 'stringValue' : flag.string_value !== undefined ? 'string_value' : null;
  if (stringField) {
    const raw = flag[stringField];
    if (typeof raw !== 'string') return { valid: false, changed: false, flag };
    const merged = mergeJsonRoleString(raw, roles, policy);
    if (!merged.valid) return { valid: false, changed: false, flag };
    if (!merged.changed) return { valid: true, changed: false, flag };
    return { valid: true, changed: true, flag: { ...flag, [stringField]: merged.value } };
  }

  if (flag.value !== undefined) {
    if (typeof flag.value === 'string') {
      const merged = mergeJsonRoleString(flag.value, roles, policy);
      if (!merged.valid) return { valid: false, changed: false, flag };
      if (!merged.changed) return { valid: true, changed: false, flag };
      return { valid: true, changed: true, flag: { ...flag, value: merged.value } };
    }
    if (isJsonObject(flag.value)) {
      const merged = mergeRoleMap(flag.value, roles, policy);
      if (!merged.valid) return { valid: false, changed: false, flag };
      if (!merged.changed) return { valid: true, changed: false, flag };
      return { valid: true, changed: true, flag: { ...flag, value: merged.value } };
    }
    return { valid: false, changed: false, flag };
  }

  return { valid: false, changed: false, flag };
}

const SWARM_SUGGESTED_FLAG_NAME = 'native-swarm-suggested-models';

function activeSwarmSuggestedIds(policy?: OrchestratorRolesPolicy): string[] {
  if (policy?.includeCustomInSwarmSuggestedModels !== true) return [];
  return normalizeUniqueIds(policy.swarmSuggestedCatalogIds);
}

function mergeSwarmSuggestedObject(
  decoded: unknown,
  customIds: readonly string[],
): { valid: boolean; changed: boolean; value: unknown } {
  if (!isJsonObject(decoded) || !Array.isArray(decoded.models)) {
    return { valid: false, changed: false, value: decoded };
  }
  const existingModels = decoded.models;
  const usesStringEntries = existingModels.length > 0 && existingModels.every((item) => typeof item === 'string');
  const existingNames = new Set<string>();
  for (const item of existingModels) {
    if (typeof item === 'string') {
      existingNames.add(item);
    } else if (isJsonObject(item) && typeof item.name === 'string') {
      existingNames.add(item.name);
    } else {
      return { valid: false, changed: false, value: decoded };
    }
  }
  const additions: unknown[] = [];
  for (const id of customIds) {
    if (existingNames.has(id)) continue;
    existingNames.add(id);
    additions.push(usesStringEntries ? id : { name: id });
  }
  if (additions.length === 0) return { valid: true, changed: false, value: decoded };
  return {
    valid: true,
    changed: true,
    value: {
      ...decoded,
      models: [...existingModels, ...additions],
    },
  };
}

function mergeSwarmSuggestedJsonString(
  raw: string,
  customIds: readonly string[],
): { valid: boolean; changed: boolean; value: string } {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return { valid: false, changed: false, value: raw };
  }
  const merged = mergeSwarmSuggestedObject(decoded, customIds);
  if (!merged.valid) return { valid: false, changed: false, value: raw };
  if (!merged.changed) return { valid: true, changed: false, value: raw };
  return { valid: true, changed: true, value: JSON.stringify(merged.value) };
}

function mergeSwarmSuggestedValue(
  node: unknown,
  customIds: readonly string[],
  isFlagObject: boolean,
): { valid: boolean; changed: boolean; value: unknown } {
  if (!isFlagObject && typeof node === 'string') {
    return mergeSwarmSuggestedJsonString(node, customIds);
  }
  if (!isJsonObject(node)) return { valid: false, changed: false, value: node };
  const stringField =
    node.stringValue !== undefined ? 'stringValue' : node.string_value !== undefined ? 'string_value' : null;
  if (stringField) {
    const raw = node[stringField];
    if (typeof raw !== 'string') return { valid: false, changed: false, value: node };
    const merged = mergeSwarmSuggestedJsonString(raw, customIds);
    if (!merged.valid) return { valid: false, changed: false, value: node };
    if (!merged.changed) return { valid: true, changed: false, value: node };
    return { valid: true, changed: true, value: { ...node, [stringField]: merged.value } };
  }
  if (node.value !== undefined) {
    if (typeof node.value === 'string') {
      const merged = mergeSwarmSuggestedJsonString(node.value, customIds);
      if (!merged.valid) return { valid: false, changed: false, value: node };
      if (!merged.changed) return { valid: true, changed: false, value: node };
      return { valid: true, changed: true, value: { ...node, value: merged.value } };
    }
    if (isJsonObject(node.value)) {
      const merged = mergeSwarmSuggestedObject(node.value, customIds);
      if (!merged.valid) return { valid: false, changed: false, value: node };
      if (!merged.changed) return { valid: true, changed: false, value: node };
      return { valid: true, changed: true, value: { ...node, value: merged.value } };
    }
    return { valid: false, changed: false, value: node };
  }
  if (!isFlagObject && Array.isArray(node.models)) {
    return mergeSwarmSuggestedObject(node, customIds);
  }
  return { valid: false, changed: false, value: node };
}

/**
 * Append opted-in custom catalog IDs to the `orchestrator-model-roles` flag in a
 * Cloud Code `ListExperimentsResponse` without touching any other flag or order
 * (and, only when `policy.includeCustomInSwarmSuggestedModels` is explicitly true,
 * append deduplicated enabled custom IDs into an existing `native-swarm-suggested-models` flag).
 */
export function mergeOrchestratorModelRoles(
  upstream: unknown,
  roles: OrchestratorRoleIds,
  policy?: OrchestratorRolesPolicy,
): MergeOrchestratorRolesResult {
  const normalizedRoles: OrchestratorRoleIds = {
    orchestrators: normalizeUniqueIds(roles?.orchestrators),
    executors: normalizeUniqueIds(roles?.executors),
  };
  const rolesWorkActive =
    normalizedRoles.orchestrators.length > 0 || normalizedRoles.executors.length > 0 || hasActiveNativePolicy(policy);
  const swarmSuggestedIds = activeSwarmSuggestedIds(policy);
  if (!rolesWorkActive && swarmSuggestedIds.length === 0) {
    return { changed: false, payload: upstream };
  }
  if (!isJsonObject(upstream)) {
    return { changed: false, payload: upstream };
  }
  if (upstream.flags !== undefined && !Array.isArray(upstream.flags)) {
    return { changed: false, payload: upstream };
  }

  const existingFlags = Array.isArray(upstream.flags) ? upstream.flags : [];
  let foundAny = false;
  let anyChanged = false;
  const nextFlags: unknown[] = [];

  for (const entry of existingFlags) {
    if (rolesWorkActive && isJsonObject(entry) && entry.name === 'orchestrator-model-roles') {
      foundAny = true;
      const merged = mergeFlagObjectEntry(entry, normalizedRoles, policy);
      if (!merged.valid) {
        return { changed: false, payload: upstream };
      }
      if (merged.changed) anyChanged = true;
      nextFlags.push(merged.flag);
    } else if (swarmSuggestedIds.length > 0 && isJsonObject(entry) && entry.name === SWARM_SUGGESTED_FLAG_NAME) {
      const merged = mergeSwarmSuggestedValue(entry, swarmSuggestedIds, true);
      if (!merged.valid) {
        nextFlags.push(entry);
      } else {
        if (merged.changed) anyChanged = true;
        nextFlags.push(merged.value);
      }
    } else {
      nextFlags.push(entry);
    }
  }

  if (foundAny || !rolesWorkActive || !policy?.synthesizeWhenMissing || isSoftErrorPayload(upstream)) {
    if (!anyChanged) return { changed: false, payload: upstream };
    return {
      changed: true,
      payload: {
        ...upstream,
        flags: nextFlags,
      },
    };
  }

  const { roleObject, seedDrift } = buildPolicyRoleObject(normalizedRoles, policy);
  const valueKey = prefersSnakeCaseFlags(upstream, existingFlags) ? 'string_value' : 'stringValue';
  const synthesizedFlag = {
    name: 'orchestrator-model-roles',
    [valueKey]: JSON.stringify(roleObject),
  };

  return {
    changed: true,
    synthesized: true,
    ...(seedDrift ? { seedDrift: true } : {}),
    payload: {
      ...upstream,
      flags: [...nextFlags, synthesizedFlag],
    },
  };
}

const MAX_AICODE_DEPTH = 32;

function isContainerLike(value: unknown): value is unknown[] | Record<string, unknown> {
  return Array.isArray(value) || isJsonObject(value);
}

function containerLength(value: unknown[] | Record<string, unknown>): number {
  return Array.isArray(value) ? value.length : Object.keys(value).length;
}

function mergeRolesValue(
  value: unknown,
  roles: OrchestratorRoleIds,
  policy: OrchestratorRolesPolicy | undefined,
  isFlagObject: boolean,
): { value: unknown; changed: boolean; valid: boolean } {
  if (isFlagObject) {
    if (!isJsonObject(value)) return { value, changed: false, valid: false };
    if (value.stringValue !== undefined || value.string_value !== undefined || value.value !== undefined) {
      const merged = mergeFlagObjectEntry(value, roles, policy);
      return { value: merged.flag, changed: merged.changed, valid: merged.valid };
    }
    if (
      value.boolValue === undefined &&
      value.bool_value === undefined &&
      value.intValue === undefined &&
      value.int_value === undefined &&
      value.floatValue === undefined &&
      value.float_value === undefined &&
      isValidRoleMap(value)
    ) {
      const merged = mergeRoleMap(value, roles, policy);
      return { value: merged.value, changed: merged.changed, valid: merged.valid };
    }
    return { value, changed: false, valid: false };
  }

  if (typeof value === 'string') {
    return mergeJsonRoleString(value, roles, policy);
  }

  if (!isJsonObject(value)) return { value, changed: false, valid: false };
  if (value.stringValue !== undefined || value.string_value !== undefined || value.value !== undefined) {
    const merged = mergeFlagObjectEntry(value, roles, policy);
    return { value: merged.flag, changed: merged.changed, valid: merged.valid };
  }
  const merged = mergeRoleMap(value, roles, policy);
  return { value: merged.value, changed: merged.changed, valid: merged.valid };
}

function mergeAICodeRolesNode(
  node: unknown,
  roles: OrchestratorRoleIds,
  policy?: OrchestratorRolesPolicy,
  keyHint?: string,
  depth = 0,
): { node: unknown; changed: boolean; found: boolean; malformed: boolean; truncated: boolean } {
  if (depth > MAX_AICODE_DEPTH) {
    return { node, changed: false, found: false, malformed: false, truncated: true };
  }
  if (keyHint === 'orchestrator-model-roles') {
    const rolesWorkActive =
      roles.orchestrators.length > 0 || roles.executors.length > 0 || hasActiveNativePolicy(policy);
    if (!rolesWorkActive) {
      return { node, changed: false, found: false, malformed: false, truncated: false };
    }
    const merged = mergeRolesValue(node, roles, policy, false);
    return {
      node: merged.changed ? merged.value : node,
      changed: merged.changed,
      found: true,
      malformed: !merged.valid,
      truncated: false,
    };
  }
  const swarmSuggestedIds = activeSwarmSuggestedIds(policy);
  if (swarmSuggestedIds.length > 0 && keyHint === SWARM_SUGGESTED_FLAG_NAME) {
    const merged = mergeSwarmSuggestedValue(node, swarmSuggestedIds, false);
    return {
      node: merged.valid && merged.changed ? merged.value : node,
      changed: merged.valid && merged.changed,
      found: false,
      malformed: false,
      truncated: false,
    };
  }
  if (Array.isArray(node)) {
    let changed = false;
    let found = false;
    let malformed = false;
    let truncated = false;
    const next = node.map((item) => {
      const result = mergeAICodeRolesNode(item, roles, policy, undefined, depth + 1);
      if (result.found) found = true;
      if (result.malformed) malformed = true;
      if (result.truncated) truncated = true;
      if (result.changed) changed = true;
      return result.node;
    });
    if (malformed || truncated) return { node, changed: false, found, malformed, truncated };
    return { node: changed ? next : node, changed, found, malformed, truncated };
  }
  if (!isJsonObject(node)) return { node, changed: false, found: false, malformed: false, truncated: false };
  if (node.name === 'orchestrator-model-roles' || node.key === 'orchestrator-model-roles') {
    const rolesWorkActive =
      roles.orchestrators.length > 0 || roles.executors.length > 0 || hasActiveNativePolicy(policy);
    if (!rolesWorkActive) {
      return { node, changed: false, found: false, malformed: false, truncated: false };
    }
    const merged = mergeRolesValue(node, roles, policy, true);
    return {
      node: merged.changed ? merged.value : node,
      changed: merged.changed,
      found: true,
      malformed: !merged.valid,
      truncated: false,
    };
  }
  if (
    swarmSuggestedIds.length > 0 &&
    (node.name === SWARM_SUGGESTED_FLAG_NAME || node.key === SWARM_SUGGESTED_FLAG_NAME)
  ) {
    const merged = mergeSwarmSuggestedValue(node, swarmSuggestedIds, true);
    return {
      node: merged.valid && merged.changed ? merged.value : node,
      changed: merged.valid && merged.changed,
      found: false,
      malformed: false,
      truncated: false,
    };
  }

  let changed = false;
  let found = false;
  let malformed = false;
  let truncated = false;
  let next: Record<string, unknown> | null = null;
  for (const [childKey, childValue] of Object.entries(node)) {
    const result = mergeAICodeRolesNode(childValue, roles, policy, childKey, depth + 1);
    if (result.found) found = true;
    if (result.malformed) malformed = true;
    if (result.truncated) truncated = true;
    if (!result.changed) continue;
    if (!next) next = { ...node };
    next[childKey] = result.node;
    changed = true;
  }
  if (malformed || truncated) return { node, changed: false, found, malformed, truncated };
  return { node: changed && next ? next : node, changed, found, malformed, truncated };
}

function hasValidAICodeContainers(root: Record<string, unknown>): boolean {
  for (const cfgKey of ['experimentConfig', 'experiment_config'] as const) {
    const cfg = root[cfgKey];
    if (cfg === undefined) continue;
    if (!isJsonObject(cfg)) return false;
    for (const flagsKey of ['experimentFlags', 'experiment_flags', 'flags'] as const) {
      if (cfg[flagsKey] !== undefined && !isContainerLike(cfg[flagsKey])) return false;
    }
  }
  for (const flagsKey of ['experimentFlags', 'experiment_flags', 'flags'] as const) {
    if (root[flagsKey] !== undefined && !isContainerLike(root[flagsKey])) return false;
  }
  if (root.configs !== undefined && !Array.isArray(root.configs)) return false;
  return true;
}

function synthesizeIntoContainer(
  container: unknown[] | Record<string, unknown>,
  root: Record<string, unknown>,
  roleObject: { orchestrators: unknown[]; executors: unknown[] },
  serializedRoleObject: string,
): unknown[] | Record<string, unknown> {
  if (Array.isArray(container)) {
    const useSnake = prefersSnakeCaseFlags(root, container);
    const useKeyAttr = container.some(
      (item) => isJsonObject(item) && typeof item.key === 'string' && item.name === undefined,
    );
    const nameKey = useKeyAttr ? 'key' : 'name';
    const valueKey = useSnake ? 'string_value' : 'stringValue';
    return [...container, { [nameKey]: 'orchestrator-model-roles', [valueKey]: serializedRoleObject }];
  }
  const values = Object.values(container);
  const usePlainObject = values.length > 0 && values.every((item) => isJsonObject(item));
  return {
    ...container,
    'orchestrator-model-roles': usePlainObject ? roleObject : serializedRoleObject,
  };
}

function synthesizeInConfigSection(
  node: Record<string, unknown>,
  roleObject: { orchestrators: unknown[]; executors: unknown[] },
  serializedRoleObject: string,
  preferPopulatedOnly: boolean,
): Record<string, unknown> | undefined {
  for (const [cfgKey, flagsOrder] of [
    ['experimentConfig', ['experimentFlags', 'experiment_flags', 'flags']],
    ['experiment_config', ['experiment_flags', 'experimentFlags', 'flags']],
  ] as const) {
    const cfg = node[cfgKey];
    if (!isJsonObject(cfg)) continue;
    for (const flagsKey of flagsOrder) {
      const container = cfg[flagsKey];
      if (!isContainerLike(container)) continue;
      if (preferPopulatedOnly && containerLength(container) === 0) continue;
      return {
        ...node,
        [cfgKey]: {
          ...cfg,
          [flagsKey]: synthesizeIntoContainer(container, node, roleObject, serializedRoleObject),
        },
      };
    }
  }
  return undefined;
}

function synthesizeInRootFlags(
  node: Record<string, unknown>,
  roleObject: { orchestrators: unknown[]; executors: unknown[] },
  serializedRoleObject: string,
  preferPopulatedOnly: boolean,
): Record<string, unknown> | undefined {
  const rootFlagsOrder = prefersSnakeCaseFlags(node)
    ? (['experiment_flags', 'experimentFlags', 'flags'] as const)
    : (['experimentFlags', 'experiment_flags', 'flags'] as const);
  for (const flagsKey of rootFlagsOrder) {
    const container = node[flagsKey];
    if (!isContainerLike(container)) continue;
    if (preferPopulatedOnly && containerLength(container) === 0) continue;
    return {
      ...node,
      [flagsKey]: synthesizeIntoContainer(container, node, roleObject, serializedRoleObject),
    };
  }
  return undefined;
}

function synthesizeInConfigStub(
  node: Record<string, unknown>,
  roleObject: { orchestrators: unknown[]; executors: unknown[] },
  serializedRoleObject: string,
): Record<string, unknown> | undefined {
  for (const cfgKey of ['experimentConfig', 'experiment_config'] as const) {
    const cfg = node[cfgKey];
    if (!isJsonObject(cfg)) continue;
    const useSnake = cfgKey === 'experiment_config' || prefersSnakeCaseFlags(node);
    const flagsKey = useSnake ? 'experiment_flags' : 'experimentFlags';
    return {
      ...node,
      [cfgKey]: {
        ...cfg,
        [flagsKey]: synthesizeIntoContainer([], node, roleObject, serializedRoleObject),
      },
    };
  }
  return undefined;
}

function synthesizeInObjectNode(
  node: Record<string, unknown>,
  roleObject: { orchestrators: unknown[]; executors: unknown[] },
  serializedRoleObject: string,
  preferPopulatedOnly: boolean,
): Record<string, unknown> | undefined {
  const inCfg = synthesizeInConfigSection(node, roleObject, serializedRoleObject, preferPopulatedOnly);
  if (inCfg) return inCfg;
  const inFlags = synthesizeInRootFlags(node, roleObject, serializedRoleObject, preferPopulatedOnly);
  if (inFlags) return inFlags;
  return preferPopulatedOnly ? undefined : synthesizeInConfigStub(node, roleObject, serializedRoleObject);
}

function attachDefaultExperimentConfig(
  target: Record<string, unknown>,
  fallbackRoot: Record<string, unknown>,
  roleObject: { orchestrators: unknown[]; executors: unknown[] },
  serializedRoleObject: string,
): Record<string, unknown> {
  const useSnake = prefersSnakeCaseFlags(target) || prefersSnakeCaseFlags(fallbackRoot);
  const cfgKey = useSnake ? 'experiment_config' : 'experimentConfig';
  const flagsKey = useSnake ? 'experiment_flags' : 'experimentFlags';
  return {
    ...target,
    [cfgKey]: {
      [flagsKey]: synthesizeIntoContainer([], target, roleObject, serializedRoleObject),
    },
  };
}

function synthesizedResult(payload: unknown, seedDrift: boolean): MergeOrchestratorRolesResult {
  return { changed: true, synthesized: true, ...(seedDrift ? { seedDrift: true } : {}), payload };
}

function synthesizeAICodePayload(
  upstream: Record<string, unknown>,
  roles: OrchestratorRoleIds,
  policy: OrchestratorRolesPolicy,
): MergeOrchestratorRolesResult {
  if (!hasValidAICodeContainers(upstream) || isSoftErrorPayload(upstream)) {
    return { changed: false, payload: upstream };
  }
  const configs = Array.isArray(upstream.configs) ? upstream.configs : undefined;
  if (configs && configs.some((item) => !isJsonObject(item) || !hasValidAICodeContainers(item))) {
    return { changed: false, payload: upstream };
  }

  const { roleObject, seedDrift } = buildPolicyRoleObject(roles, policy);
  const serializedRoleObject = JSON.stringify(roleObject);

  // 1. Populated experimentConfig.{experimentFlags|experiment_flags|flags}
  const popCfg = synthesizeInConfigSection(upstream, roleObject, serializedRoleObject, true);
  if (popCfg) return synthesizedResult(popCfg, seedDrift);

  // 2. Populated root experimentFlags / experiment_flags / flags
  const popRootFlags = synthesizeInRootFlags(upstream, roleObject, serializedRoleObject, true);
  if (popRootFlags) return synthesizedResult(popRootFlags, seedDrift);

  // 3. Empty experimentConfig.* container, empty root flags, or experimentConfig stub (before configs[])
  const emptyCfgOrFlags = synthesizeInObjectNode(upstream, roleObject, serializedRoleObject, false);
  if (emptyCfgOrFlags) return synthesizedResult(emptyCfgOrFlags, seedDrift);

  // 4. configs[]
  if (configs) {
    if (configs.length > 0) {
      for (const preferPopulated of [true, false]) {
        for (let i = 0; i < configs.length; i++) {
          const updated = synthesizeInObjectNode(
            configs[i] as Record<string, unknown>,
            roleObject,
            serializedRoleObject,
            preferPopulated,
          );
          if (updated) {
            return synthesizedResult(
              { ...upstream, configs: configs.map((item, idx) => (idx === i ? updated : item)) },
              seedDrift,
            );
          }
        }
      }
      const isFlagList = configs.some(
        (item) => isJsonObject(item) && (typeof item.name === 'string' || typeof item.key === 'string'),
      );
      if (isFlagList) {
        return synthesizedResult(
          { ...upstream, configs: synthesizeIntoContainer(configs, upstream, roleObject, serializedRoleObject) },
          seedDrift,
        );
      }
      const firstUpdated = attachDefaultExperimentConfig(
        configs[0] as Record<string, unknown>,
        upstream,
        roleObject,
        serializedRoleObject,
      );
      return synthesizedResult(
        { ...upstream, configs: configs.map((item, idx) => (idx === 0 ? firstUpdated : item)) },
        seedDrift,
      );
    }
    return synthesizedResult(
      { ...upstream, configs: [attachDefaultExperimentConfig({}, upstream, roleObject, serializedRoleObject)] },
      seedDrift,
    );
  }

  // 5. Plain root object fallback.
  return synthesizedResult(
    attachDefaultExperimentConfig(upstream, upstream, roleObject, serializedRoleObject),
    seedDrift,
  );
}

/**
 * Append opted-in catalog IDs to `orchestrator-model-roles` inside an AICode
 * `FetchConfig` response, covering `flags`, `configs`, `experimentFlags`, and
 * name/key map shapes without touching unrelated flags or native ordering.
 */
export function mergeAICodeOrchestratorRoles(
  upstream: unknown,
  roles: OrchestratorRoleIds,
  policy?: OrchestratorRolesPolicy,
): MergeOrchestratorRolesResult {
  const normalizedRoles: OrchestratorRoleIds = {
    orchestrators: normalizeUniqueIds(roles?.orchestrators),
    executors: normalizeUniqueIds(roles?.executors),
  };
  const rolesWorkActive =
    normalizedRoles.orchestrators.length > 0 || normalizedRoles.executors.length > 0 || hasActiveNativePolicy(policy);
  const swarmSuggestedIds = activeSwarmSuggestedIds(policy);
  if (!rolesWorkActive && swarmSuggestedIds.length === 0) {
    return { changed: false, payload: upstream };
  }
  if (!isJsonObject(upstream)) return { changed: false, payload: upstream };
  const result = mergeAICodeRolesNode(upstream, normalizedRoles, policy);
  if (result.truncated || result.malformed) return { changed: false, payload: upstream };
  if (result.found || !rolesWorkActive || !policy?.synthesizeWhenMissing) {
    if (!result.changed) return { changed: false, payload: upstream };
    return { changed: true, payload: result.node };
  }
  return synthesizeAICodePayload(result.node as Record<string, unknown>, normalizedRoles, policy);
}

function buildCustomGroupedModels(
  entries: CatalogEntry[],
  existingGrouped: Record<string, unknown>,
): Record<string, unknown> {
  const buckets = new Map<string, Map<EffortSuffix, CatalogEntry>>();
  for (const entry of entries) {
    const parsed = extractEffortSlugGroup(entry.slug);
    if (!parsed) continue;
    const { groupKey, suffix } = parsed;
    if (Object.prototype.hasOwnProperty.call(existingGrouped, groupKey)) continue;
    let map = buckets.get(groupKey);
    if (!map) {
      map = new Map<EffortSuffix, CatalogEntry>();
      buckets.set(groupKey, map);
    }
    if (!map.has(suffix)) map.set(suffix, entry);
  }

  const customGrouped: Record<string, unknown> = {};
  for (const [groupKey, bySuffix] of buckets) {
    const orderedSuffixes = EFFORT_SUFFIX_ORDER.filter((s) => bySuffix.has(s));
    if (orderedSuffixes.length < 2) continue;
    const firstEntry = bySuffix.get(orderedSuffixes[0])!;
    const rawLabel =
      typeof firstEntry.mapEntry.displayName === 'string' && firstEntry.mapEntry.displayName
        ? firstEntry.mapEntry.displayName
        : groupKey;
    const stripped = rawLabel.replace(EFFORT_LABEL_REGEX, '').trim();
    const defaultThinkingSuffix = orderedSuffixes.includes('medium')
      ? 'medium'
      : orderedSuffixes.includes('high')
        ? 'high'
        : orderedSuffixes[0];
    customGrouped[groupKey] = {
      displayName: stripped || groupKey,
      supportedThinkingLevels: orderedSuffixes.map((thinkingSuffix) => ({
        thinkingSuffix,
        thinkingDisplayName: THINKING_DISPLAY_NAME[thinkingSuffix],
      })),
      defaultThinkingSuffix,
    };
  }
  return customGrouped;
}

/** Preserve native metadata while advertising only configured custom models in every response shape. */
export function mergeCloudCodeCatalog(upstream: unknown, entries: CatalogEntry[]): Record<string, unknown> {
  const result: Record<string, unknown> =
    upstream && typeof upstream === 'object' && !Array.isArray(upstream)
      ? { ...(upstream as Record<string, unknown>) }
      : {};
  let merged = false;
  for (const key of ['models', 'availableModels', 'available_models']) {
    const value = result[key];
    if (Array.isArray(value)) {
      const customNames = new Set(entries.map((entry) => entry.listEntry.name));
      result[key] = [
        ...entries.map((entry) => ({ ...entry.listEntry })),
        ...value.filter((item) => !customNames.has(item?.name)),
      ];
      merged = true;
    } else if (value && typeof value === 'object') {
      result[key] = {
        ...(value as Record<string, unknown>),
        ...Object.fromEntries(entries.map((entry) => [entry.slug, { ...entry.mapEntry }])),
      };
      merged = true;
    }
  }
  if (!merged) result.models = Object.fromEntries(entries.map((entry) => [entry.slug, { ...entry.mapEntry }]));
  if (!entries.length) return result;

  const existingGrouped =
    result.groupedModels && typeof result.groupedModels === 'object' && !Array.isArray(result.groupedModels)
      ? (result.groupedModels as Record<string, unknown>)
      : {};
  const customGrouped = buildCustomGroupedModels(entries, existingGrouped);
  if (Object.keys(customGrouped).length > 0) {
    result.groupedModels = { ...existingGrouped, ...customGrouped };
  }

  const ids = [...new Set(entries.map((entry) => entry.slug))];
  const sorts = Array.isArray(result.agentModelSorts) ? result.agentModelSorts : [];
  let attached = false;
  result.agentModelSorts = sorts.map((sort) => {
    if (attached || !sort || typeof sort !== 'object' || !Array.isArray(sort.groups)) return sort;
    return {
      ...sort,
      groups: sort.groups.map((group: unknown) => {
        if (attached || !group || typeof group !== 'object') return group;
        const original = group as Record<string, unknown>;
        if (!Array.isArray(original.modelIds)) return group;
        attached = true;
        return { ...original, modelIds: [...new Set([...original.modelIds, ...ids])] };
      }),
    };
  });
  if (!attached)
    (result.agentModelSorts as unknown[]).push({ displayName: 'Custom models', groups: [{ modelIds: ids }] });
  return result;
}
