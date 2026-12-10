"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_NATIVE_ORCHESTRATOR_ROLES = exports.sanitizeOutgoingGoogleRequestBody = exports.isSyntheticThoughtSignature = exports.SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES = exports.PLACEHOLDER_THOUGHT_SIGNATURE = void 0;
exports.legacyModelSlug = legacyModelSlug;
exports.localModelSlug = localModelSlug;
exports.catalogModelSlug = catalogModelSlug;
exports.matchesModelSlug = matchesModelSlug;
exports.fallbackModelDisplayName = fallbackModelDisplayName;
exports.catalogDisplayNames = catalogDisplayNames;
exports.resolveEffectiveSwarmConfig = resolveEffectiveSwarmConfig;
exports.extractEffortSlugGroup = extractEffortSlugGroup;
exports.hasActiveNativePolicy = hasActiveNativePolicy;
exports.previewEffectiveOrchestratorRoles = previewEffectiveOrchestratorRoles;
exports.extractNativeCatalogIds = extractNativeCatalogIds;
exports.resolveFallbackNativeRoles = resolveFallbackNativeRoles;
exports.mergeOrchestratorModelRoles = mergeOrchestratorModelRoles;
exports.mergeAICodeOrchestratorRoles = mergeAICodeOrchestratorRoles;
exports.mergeCloudCodeCatalog = mergeCloudCodeCatalog;
const node_crypto_1 = require("node:crypto");
var kernel_1 = require("../kernel/index.js");
Object.defineProperty(exports, "PLACEHOLDER_THOUGHT_SIGNATURE", { enumerable: true, get: function () { return kernel_1.PLACEHOLDER_THOUGHT_SIGNATURE; } });
Object.defineProperty(exports, "SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES", { enumerable: true, get: function () { return kernel_1.SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES; } });
Object.defineProperty(exports, "isSyntheticThoughtSignature", { enumerable: true, get: function () { return kernel_1.isSyntheticThoughtSignature; } });
Object.defineProperty(exports, "sanitizeOutgoingGoogleRequestBody", { enumerable: true, get: function () { return kernel_1.sanitizeOutgoingGoogleRequestBody; } });
const slugPart = (value) => value
    .replace(/^models\//, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
function legacyModelSlug(model) {
    return 'custom-' + slugPart(model.externalModelName || model.name);
}
/** An always-available routing alias tied to the saved model, including its effort settings. */
function localModelSlug(model) {
    return `custom-${slugPart(model.name)}-${(0, node_crypto_1.createHash)('sha256').update(model.name).digest('hex').slice(0, 12)}`;
}
function catalogModelSlug(model, models) {
    const legacy = legacyModelSlug(model);
    return models.filter((item) => legacyModelSlug(item) === legacy).length === 1 &&
        !models.some((item) => item.name !== model.name && localModelSlug(item) === legacy)
        ? legacy
        : localModelSlug(model);
}
function matchesModelSlug(model, value, models) {
    const id = value.replace(/^models\//, '');
    return id === localModelSlug(model) || id === catalogModelSlug(model, models);
}
function fallbackModelDisplayName(model) {
    const display = typeof model.displayName === 'string' ? model.displayName.trim() : '';
    if (display)
        return display;
    const external = typeof model.externalModelName === 'string' ? model.externalModelName.trim() : '';
    if (external)
        return external;
    return (String(model.name || '')
        .replace(/^models\//, '')
        .trim() || String(model.name || ''));
}
/** The native IDE resolves sorted options by label, so display labels must also be unique. */
function catalogDisplayNames(models, upstream = {}) {
    const used = new Set();
    if (upstream && typeof upstream === 'object') {
        for (const key of ['models', 'availableModels', 'available_models']) {
            const collection = upstream[key];
            if (!collection || typeof collection !== 'object')
                continue;
            for (const entry of Object.values(collection)) {
                if (typeof entry?.displayName === 'string')
                    used.add(entry.displayName);
            }
        }
    }
    const counts = new Map();
    for (const model of models) {
        const label = fallbackModelDisplayName(model);
        counts.set(label, (counts.get(label) || 0) + 1);
    }
    const labels = new Map();
    for (const model of [...models].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        const base = fallbackModelDisplayName(model);
        let label = base;
        if (counts.get(base) > 1 || used.has(label))
            label = `${base} (${model.name.replace(/^models\//, '')})`;
        let suffix = 2;
        while (used.has(label))
            label = `${base} (${model.name.replace(/^models\//, '')} #${suffix++})`;
        used.add(label);
        labels.set(model.name, label);
    }
    return labels;
}
/**
 * Verified native orchestrator/executor seed model families (verified 2026-12-07 against
 * Antigravity native experiment defaults, ref `antigravity-suite@a46f176`; review across
 * Google model generation rollouts).
 */
exports.DEFAULT_NATIVE_ORCHESTRATOR_ROLES = {
    orchestrators: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'claude-opus-5-5'],
    executors: ['gemini-4-hydrogen', 'claude-sonnet-5-5'],
};
function hasValidSwarmIdentity(identity) {
    return (typeof identity?.catalogId === 'string' &&
        identity.catalogId.trim().length > 0 &&
        typeof identity?.placeholderId === 'string' &&
        identity.placeholderId.trim().length > 0);
}
function exactUniqueSwarmLookup(models, selector) {
    const matches = models.filter((model) => model.name === selector);
    if (matches.length === 0)
        return { status: 'missing' };
    if (matches.length > 1)
        return { status: 'ambiguous' };
    const matched = matches[0];
    return { status: matched.enabled !== false ? 'active' : 'disabled', model: matched };
}
/** Resolve effective Swarm suggested models & default worker status strictly lazily without importing subagent-models. */
function resolveEffectiveSwarmConfig(models, config, resolveIdentity, resolveDefaultSelector) {
    const hasSelected = Array.isArray(config?.swarmSuggestedModels) && config.swarmSuggestedModels.length > 0;
    const mode = config?.includeCustomInSwarmSuggestedModels === true
        ? hasSelected
            ? 'selected'
            : config.swarmSuggestedModels === undefined
                ? 'all'
                : 'off'
        : 'off';
    const identityCache = new Map();
    const getIdentity = (model) => {
        if (!identityCache.has(model)) {
            identityCache.set(model, resolveIdentity(model));
        }
        return identityCache.get(model);
    };
    const defaultWorkerModel = typeof config?.swarmDefaultWorkerModel === 'string'
        ? config.swarmDefaultWorkerModel.trim() || undefined
        : undefined;
    let defaultWorkerStatus = 'inherit';
    let defaultWorkerResolvedName;
    if (defaultWorkerModel) {
        const lookup = resolveDefaultSelector
            ? resolveDefaultSelector(models, defaultWorkerModel)
            : exactUniqueSwarmLookup(models, defaultWorkerModel);
        if (lookup.status === 'active' && lookup.model) {
            defaultWorkerResolvedName = lookup.model.name;
            defaultWorkerStatus = hasValidSwarmIdentity(getIdentity(lookup.model)) ? 'active' : 'unavailable';
        }
        else if (lookup.status === 'disabled') {
            defaultWorkerStatus = 'disabled';
        }
        else {
            defaultWorkerStatus = 'missing';
        }
    }
    const suggestedModels = [];
    const suggestedCatalogIds = [];
    const unavailableModels = [];
    const seenCatalogIds = new Set();
    const recordEligibleModel = (savedName, model) => {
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
        const modelsByName = new Map();
        for (const model of models) {
            if (typeof model.name !== 'string' || !model.name)
                continue;
            const bucket = modelsByName.get(model.name);
            if (bucket)
                bucket.push(model);
            else
                modelsByName.set(model.name, [model]);
        }
        const seenSavedNames = new Set();
        for (const rawName of config.swarmSuggestedModels ?? []) {
            const savedName = typeof rawName === 'string' ? rawName.trim() : '';
            if (!savedName || seenSavedNames.has(savedName))
                continue;
            seenSavedNames.add(savedName);
            const matches = modelsByName.get(savedName);
            if (!matches || matches.length !== 1 || matches[0].enabled === false) {
                unavailableModels.push(savedName);
                continue;
            }
            recordEligibleModel(savedName, matches[0]);
        }
    }
    else if (mode === 'all') {
        const seenAllNames = new Set();
        for (const model of models) {
            if (model.enabled === false || typeof model.name !== 'string' || !model.name.trim())
                continue;
            if (seenAllNames.has(model.name))
                continue;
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
const EFFORT_SUFFIX_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const EFFORT_SUFFIX_PATTERN = EFFORT_SUFFIX_ORDER.join('|');
const EFFORT_SLUG_REGEX = new RegExp(`^(.+)-(${EFFORT_SUFFIX_PATTERN})$`);
const EFFORT_LABEL_REGEX = new RegExp(`\\s*\\((${EFFORT_SUFFIX_PATTERN})(?:\\s+thinking)?\\)\\s*$`, 'i');
const THINKING_DISPLAY_NAME = {
    minimal: 'Minimal',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'Extra',
    max: 'Max',
    ultra: 'Ultra',
};
/** Extract `{ groupKey, suffix }` when a catalog slug carries an effort variant suffix. */
function extractEffortSlugGroup(slug) {
    const match = slug.match(EFFORT_SLUG_REGEX);
    if (!match)
        return undefined;
    return { groupKey: match[1], suffix: match[2] };
}
function isJsonObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function normalizeUniqueIds(values) {
    if (!Array.isArray(values))
        return [];
    const seen = new Set();
    const normalized = [];
    for (const value of values) {
        if (typeof value !== 'string')
            continue;
        const trimmed = value.trim();
        if (!trimmed || seen.has(trimmed))
            continue;
        seen.add(trimmed);
        normalized.push(trimmed);
    }
    return normalized;
}
function hasActiveNativePolicy(policy) {
    if (!policy)
        return false;
    if (policy.mode === 'replace')
        return true;
    return (normalizeUniqueIds(policy.pinned?.orchestrators).length > 0 ||
        normalizeUniqueIds(policy.pinned?.executors).length > 0 ||
        normalizeUniqueIds(policy.exclude?.orchestrators).length > 0 ||
        normalizeUniqueIds(policy.exclude?.executors).length > 0);
}
function buildPolicyRoleObject(roles, policy) {
    const { roles: fallbackNative, seedDrift } = resolveFallbackNativeRoles(policy);
    const nextOrch = applyRoleListPolicy(fallbackNative.orchestrators, roles.orchestrators, 'orchestrators', policy);
    const nextExec = applyRoleListPolicy(fallbackNative.executors, roles.executors, 'executors', policy);
    return {
        roleObject: { orchestrators: nextOrch.next, executors: nextExec.next },
        seedDrift,
    };
}
/** Preview effective orchestrator/executor role lists without mutating an upstream payload. */
function previewEffectiveOrchestratorRoles(roles, policy) {
    const normalizedRoles = {
        orchestrators: normalizeUniqueIds(roles?.orchestrators),
        executors: normalizeUniqueIds(roles?.executors),
    };
    const { roleObject } = buildPolicyRoleObject(normalizedRoles, policy);
    return {
        orchestrators: roleObject.orchestrators,
        executors: roleObject.executors,
    };
}
function stripModelsPrefix(raw) {
    return raw
        .trim()
        .replace(/^models\//i, '')
        .trim();
}
function isExcludedCatalogId(id, deprecated) {
    return !id || /^custom-/i.test(id) || /^MODEL_PLACEHOLDER_M\d+$/i.test(id) || deprecated.has(id);
}
/** Extract native model IDs (and stripped base family names) from an upstream catalog response. */
function extractNativeCatalogIds(upstream) {
    const result = new Set();
    if (!isJsonObject(upstream))
        return result;
    const deprecated = new Set();
    if (Array.isArray(upstream.deprecatedModelIds)) {
        for (const item of upstream.deprecatedModelIds) {
            if (typeof item !== 'string')
                continue;
            const normalized = stripModelsPrefix(item);
            if (normalized)
                deprecated.add(normalized);
        }
    }
    const addCandidate = (rawId) => {
        const normalized = stripModelsPrefix(rawId);
        if (isExcludedCatalogId(normalized, deprecated))
            return;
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
                if (withoutTrailingThinking &&
                    withoutTrailingThinking !== strippedEffort &&
                    !isExcludedCatalogId(withoutTrailingThinking, deprecated)) {
                    result.add(withoutTrailingThinking);
                }
            }
        }
    };
    for (const key of ['models', 'availableModels', 'available_models']) {
        const collection = upstream[key];
        if (Array.isArray(collection)) {
            for (const item of collection) {
                if (!isJsonObject(item))
                    continue;
                const candidate = typeof item.name === 'string'
                    ? item.name
                    : typeof item.model === 'string'
                        ? item.model
                        : typeof item.id === 'string'
                            ? item.id
                            : '';
                if (candidate)
                    addCandidate(candidate);
            }
        }
        else if (isJsonObject(collection)) {
            for (const id of Object.keys(collection))
                addCandidate(id);
        }
    }
    if (isJsonObject(upstream.groupedModels)) {
        for (const id of Object.keys(upstream.groupedModels))
            addCandidate(id);
    }
    return result;
}
/** Resolve fallback native orchestrator/executor seeds, optionally filtered by the observed upstream catalog. */
function resolveFallbackNativeRoles(policy) {
    if (policy?.mode === 'replace') {
        return { roles: { orchestrators: [], executors: [] }, seedDrift: false };
    }
    const orchestratorSeed = Array.isArray(policy?.nativeSeeds?.orchestrators)
        ? normalizeUniqueIds(policy.nativeSeeds.orchestrators)
        : [...exports.DEFAULT_NATIVE_ORCHESTRATOR_ROLES.orchestrators];
    const executorSeed = Array.isArray(policy?.nativeSeeds?.executors)
        ? normalizeUniqueIds(policy.nativeSeeds.executors)
        : [...exports.DEFAULT_NATIVE_ORCHESTRATOR_ROLES.executors];
    const catalogIds = policy?.nativeCatalogIds;
    const shouldFilter = policy?.filterByUpstreamCatalog !== false && Boolean(catalogIds && catalogIds.size > 0);
    if (!shouldFilter || !catalogIds) {
        return {
            roles: { orchestrators: orchestratorSeed, executors: executorSeed },
            seedDrift: false,
        };
    }
    let seedDrift = false;
    const filterRole = (seed) => {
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
function isSoftErrorPayload(root) {
    return (root.error !== undefined ||
        Array.isArray(root.errors) ||
        (typeof root.code === 'number' && typeof root.message === 'string'));
}
const SNAKE_CASE_FLAG_KEYS = new Set(['string_value', 'bool_value', 'int_value', 'float_value', 'flag_id']);
const SNAKE_CASE_ROOT_KEYS = new Set(['experiment_ids', 'experiment_config', 'experiment_flags']);
function prefersSnakeCaseFlags(root, flags) {
    for (const key of SNAKE_CASE_ROOT_KEYS) {
        if (Object.prototype.hasOwnProperty.call(root, key))
            return true;
    }
    if (Array.isArray(flags)) {
        for (const entry of flags) {
            if (!isJsonObject(entry))
                continue;
            for (const key of SNAKE_CASE_FLAG_KEYS) {
                if (Object.prototype.hasOwnProperty.call(entry, key))
                    return true;
            }
        }
    }
    return false;
}
function appendUniqueStrings(existing, additions) {
    const seen = new Set(existing);
    const next = [...existing];
    let added = false;
    for (const item of additions) {
        if (item === undefined || item === null || item === '' || seen.has(item))
            continue;
        seen.add(item);
        next.push(item);
        added = true;
    }
    return { next, added };
}
function applyRoleListPolicy(existingOrSeed, customIds, roleKey, policy) {
    const excludeSet = new Set(normalizeUniqueIds(policy?.exclude?.[roleKey]));
    const pinnedIds = normalizeUniqueIds(policy?.pinned?.[roleKey]);
    const base = policy?.mode === 'replace'
        ? []
        : existingOrSeed.filter((item) => !(typeof item === 'string' && excludeSet.has(item)));
    let next;
    if (policy?.customPlacement === 'prepend') {
        const prefix = appendUniqueStrings([], [...pinnedIds, ...customIds]).next;
        const prefixSet = new Set(prefix);
        next = [...prefix, ...base.filter((item) => !prefixSet.has(item))];
    }
    else {
        next = appendUniqueStrings(base, [...pinnedIds, ...customIds]).next;
    }
    const changed = next.length !== existingOrSeed.length || next.some((item, index) => item !== existingOrSeed[index]);
    return { next, changed };
}
function isValidRoleMap(value) {
    return isJsonObject(value) && Array.isArray(value.orchestrators) && Array.isArray(value.executors);
}
function mergeRoleMap(roleMap, roles, policy) {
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
function mergeJsonRoleString(raw, roles, policy) {
    let decoded;
    try {
        decoded = JSON.parse(raw);
    }
    catch {
        return { value: raw, changed: false, valid: false };
    }
    const merged = mergeRoleMap(decoded, roles, policy);
    if (!merged.valid)
        return { value: raw, changed: false, valid: false };
    if (!merged.changed)
        return { value: raw, changed: false, valid: true };
    return { value: JSON.stringify(merged.value), changed: true, valid: true };
}
function mergeFlagObjectEntry(flag, roles, policy) {
    const stringField = flag.stringValue !== undefined ? 'stringValue' : flag.string_value !== undefined ? 'string_value' : null;
    if (stringField) {
        const raw = flag[stringField];
        if (typeof raw !== 'string')
            return { valid: false, changed: false, flag };
        const merged = mergeJsonRoleString(raw, roles, policy);
        if (!merged.valid)
            return { valid: false, changed: false, flag };
        if (!merged.changed)
            return { valid: true, changed: false, flag };
        return { valid: true, changed: true, flag: { ...flag, [stringField]: merged.value } };
    }
    if (flag.value !== undefined) {
        if (typeof flag.value === 'string') {
            const merged = mergeJsonRoleString(flag.value, roles, policy);
            if (!merged.valid)
                return { valid: false, changed: false, flag };
            if (!merged.changed)
                return { valid: true, changed: false, flag };
            return { valid: true, changed: true, flag: { ...flag, value: merged.value } };
        }
        if (isJsonObject(flag.value)) {
            const merged = mergeRoleMap(flag.value, roles, policy);
            if (!merged.valid)
                return { valid: false, changed: false, flag };
            if (!merged.changed)
                return { valid: true, changed: false, flag };
            return { valid: true, changed: true, flag: { ...flag, value: merged.value } };
        }
        return { valid: false, changed: false, flag };
    }
    return { valid: false, changed: false, flag };
}
const SWARM_SUGGESTED_FLAG_NAME = 'native-swarm-suggested-models';
function activeSwarmSuggestedIds(policy) {
    if (policy?.includeCustomInSwarmSuggestedModels !== true)
        return [];
    return normalizeUniqueIds(policy.swarmSuggestedCatalogIds);
}
function mergeSwarmSuggestedObject(decoded, customIds) {
    if (!isJsonObject(decoded) || !Array.isArray(decoded.models)) {
        return { valid: false, changed: false, value: decoded };
    }
    const existingModels = decoded.models;
    const usesStringEntries = existingModels.length > 0 && existingModels.every((item) => typeof item === 'string');
    const existingNames = new Set();
    for (const item of existingModels) {
        if (typeof item === 'string') {
            existingNames.add(item);
        }
        else if (isJsonObject(item) && typeof item.name === 'string') {
            existingNames.add(item.name);
        }
        else {
            return { valid: false, changed: false, value: decoded };
        }
    }
    const additions = [];
    for (const id of customIds) {
        if (existingNames.has(id))
            continue;
        existingNames.add(id);
        additions.push(usesStringEntries ? id : { name: id });
    }
    if (additions.length === 0)
        return { valid: true, changed: false, value: decoded };
    return {
        valid: true,
        changed: true,
        value: {
            ...decoded,
            models: [...existingModels, ...additions],
        },
    };
}
function mergeSwarmSuggestedJsonString(raw, customIds) {
    let decoded;
    try {
        decoded = JSON.parse(raw);
    }
    catch {
        return { valid: false, changed: false, value: raw };
    }
    const merged = mergeSwarmSuggestedObject(decoded, customIds);
    if (!merged.valid)
        return { valid: false, changed: false, value: raw };
    if (!merged.changed)
        return { valid: true, changed: false, value: raw };
    return { valid: true, changed: true, value: JSON.stringify(merged.value) };
}
function mergeSwarmSuggestedValue(node, customIds, isFlagObject) {
    if (!isFlagObject && typeof node === 'string') {
        return mergeSwarmSuggestedJsonString(node, customIds);
    }
    if (!isJsonObject(node))
        return { valid: false, changed: false, value: node };
    const stringField = node.stringValue !== undefined ? 'stringValue' : node.string_value !== undefined ? 'string_value' : null;
    if (stringField) {
        const raw = node[stringField];
        if (typeof raw !== 'string')
            return { valid: false, changed: false, value: node };
        const merged = mergeSwarmSuggestedJsonString(raw, customIds);
        if (!merged.valid)
            return { valid: false, changed: false, value: node };
        if (!merged.changed)
            return { valid: true, changed: false, value: node };
        return { valid: true, changed: true, value: { ...node, [stringField]: merged.value } };
    }
    if (node.value !== undefined) {
        if (typeof node.value === 'string') {
            const merged = mergeSwarmSuggestedJsonString(node.value, customIds);
            if (!merged.valid)
                return { valid: false, changed: false, value: node };
            if (!merged.changed)
                return { valid: true, changed: false, value: node };
            return { valid: true, changed: true, value: { ...node, value: merged.value } };
        }
        if (isJsonObject(node.value)) {
            const merged = mergeSwarmSuggestedObject(node.value, customIds);
            if (!merged.valid)
                return { valid: false, changed: false, value: node };
            if (!merged.changed)
                return { valid: true, changed: false, value: node };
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
function mergeOrchestratorModelRoles(upstream, roles, policy) {
    const normalizedRoles = {
        orchestrators: normalizeUniqueIds(roles?.orchestrators),
        executors: normalizeUniqueIds(roles?.executors),
    };
    const rolesWorkActive = normalizedRoles.orchestrators.length > 0 || normalizedRoles.executors.length > 0 || hasActiveNativePolicy(policy);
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
    const nextFlags = [];
    for (const entry of existingFlags) {
        if (rolesWorkActive && isJsonObject(entry) && entry.name === 'orchestrator-model-roles') {
            foundAny = true;
            const merged = mergeFlagObjectEntry(entry, normalizedRoles, policy);
            if (!merged.valid) {
                return { changed: false, payload: upstream };
            }
            if (merged.changed)
                anyChanged = true;
            nextFlags.push(merged.flag);
        }
        else if (swarmSuggestedIds.length > 0 && isJsonObject(entry) && entry.name === SWARM_SUGGESTED_FLAG_NAME) {
            const merged = mergeSwarmSuggestedValue(entry, swarmSuggestedIds, true);
            if (!merged.valid) {
                nextFlags.push(entry);
            }
            else {
                if (merged.changed)
                    anyChanged = true;
                nextFlags.push(merged.value);
            }
        }
        else {
            nextFlags.push(entry);
        }
    }
    if (foundAny || !rolesWorkActive || !policy?.synthesizeWhenMissing || isSoftErrorPayload(upstream)) {
        if (!anyChanged)
            return { changed: false, payload: upstream };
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
function isContainerLike(value) {
    return Array.isArray(value) || isJsonObject(value);
}
function containerLength(value) {
    return Array.isArray(value) ? value.length : Object.keys(value).length;
}
function mergeRolesValue(value, roles, policy, isFlagObject) {
    if (isFlagObject) {
        if (!isJsonObject(value))
            return { value, changed: false, valid: false };
        if (value.stringValue !== undefined || value.string_value !== undefined || value.value !== undefined) {
            const merged = mergeFlagObjectEntry(value, roles, policy);
            return { value: merged.flag, changed: merged.changed, valid: merged.valid };
        }
        if (value.boolValue === undefined &&
            value.bool_value === undefined &&
            value.intValue === undefined &&
            value.int_value === undefined &&
            value.floatValue === undefined &&
            value.float_value === undefined &&
            isValidRoleMap(value)) {
            const merged = mergeRoleMap(value, roles, policy);
            return { value: merged.value, changed: merged.changed, valid: merged.valid };
        }
        return { value, changed: false, valid: false };
    }
    if (typeof value === 'string') {
        return mergeJsonRoleString(value, roles, policy);
    }
    if (!isJsonObject(value))
        return { value, changed: false, valid: false };
    if (value.stringValue !== undefined || value.string_value !== undefined || value.value !== undefined) {
        const merged = mergeFlagObjectEntry(value, roles, policy);
        return { value: merged.flag, changed: merged.changed, valid: merged.valid };
    }
    const merged = mergeRoleMap(value, roles, policy);
    return { value: merged.value, changed: merged.changed, valid: merged.valid };
}
function mergeAICodeRolesNode(node, roles, policy, keyHint, depth = 0) {
    if (depth > MAX_AICODE_DEPTH) {
        return { node, changed: false, found: false, malformed: false, truncated: true };
    }
    if (keyHint === 'orchestrator-model-roles') {
        const rolesWorkActive = roles.orchestrators.length > 0 || roles.executors.length > 0 || hasActiveNativePolicy(policy);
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
            if (result.found)
                found = true;
            if (result.malformed)
                malformed = true;
            if (result.truncated)
                truncated = true;
            if (result.changed)
                changed = true;
            return result.node;
        });
        if (malformed || truncated)
            return { node, changed: false, found, malformed, truncated };
        return { node: changed ? next : node, changed, found, malformed, truncated };
    }
    if (!isJsonObject(node))
        return { node, changed: false, found: false, malformed: false, truncated: false };
    if (node.name === 'orchestrator-model-roles' || node.key === 'orchestrator-model-roles') {
        const rolesWorkActive = roles.orchestrators.length > 0 || roles.executors.length > 0 || hasActiveNativePolicy(policy);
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
    if (swarmSuggestedIds.length > 0 &&
        (node.name === SWARM_SUGGESTED_FLAG_NAME || node.key === SWARM_SUGGESTED_FLAG_NAME)) {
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
    let next = null;
    for (const [childKey, childValue] of Object.entries(node)) {
        const result = mergeAICodeRolesNode(childValue, roles, policy, childKey, depth + 1);
        if (result.found)
            found = true;
        if (result.malformed)
            malformed = true;
        if (result.truncated)
            truncated = true;
        if (!result.changed)
            continue;
        if (!next)
            next = { ...node };
        next[childKey] = result.node;
        changed = true;
    }
    if (malformed || truncated)
        return { node, changed: false, found, malformed, truncated };
    return { node: changed && next ? next : node, changed, found, malformed, truncated };
}
function hasValidAICodeContainers(root) {
    for (const cfgKey of ['experimentConfig', 'experiment_config']) {
        const cfg = root[cfgKey];
        if (cfg === undefined)
            continue;
        if (!isJsonObject(cfg))
            return false;
        for (const flagsKey of ['experimentFlags', 'experiment_flags', 'flags']) {
            if (cfg[flagsKey] !== undefined && !isContainerLike(cfg[flagsKey]))
                return false;
        }
    }
    for (const flagsKey of ['experimentFlags', 'experiment_flags', 'flags']) {
        if (root[flagsKey] !== undefined && !isContainerLike(root[flagsKey]))
            return false;
    }
    if (root.configs !== undefined && !Array.isArray(root.configs))
        return false;
    return true;
}
function synthesizeIntoContainer(container, root, roleObject, serializedRoleObject) {
    if (Array.isArray(container)) {
        const useSnake = prefersSnakeCaseFlags(root, container);
        const useKeyAttr = container.some((item) => isJsonObject(item) && typeof item.key === 'string' && item.name === undefined);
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
function synthesizeInConfigSection(node, roleObject, serializedRoleObject, preferPopulatedOnly) {
    for (const [cfgKey, flagsOrder] of [
        ['experimentConfig', ['experimentFlags', 'experiment_flags', 'flags']],
        ['experiment_config', ['experiment_flags', 'experimentFlags', 'flags']],
    ]) {
        const cfg = node[cfgKey];
        if (!isJsonObject(cfg))
            continue;
        for (const flagsKey of flagsOrder) {
            const container = cfg[flagsKey];
            if (!isContainerLike(container))
                continue;
            if (preferPopulatedOnly && containerLength(container) === 0)
                continue;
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
function synthesizeInRootFlags(node, roleObject, serializedRoleObject, preferPopulatedOnly) {
    const rootFlagsOrder = prefersSnakeCaseFlags(node)
        ? ['experiment_flags', 'experimentFlags', 'flags']
        : ['experimentFlags', 'experiment_flags', 'flags'];
    for (const flagsKey of rootFlagsOrder) {
        const container = node[flagsKey];
        if (!isContainerLike(container))
            continue;
        if (preferPopulatedOnly && containerLength(container) === 0)
            continue;
        return {
            ...node,
            [flagsKey]: synthesizeIntoContainer(container, node, roleObject, serializedRoleObject),
        };
    }
    return undefined;
}
function synthesizeInConfigStub(node, roleObject, serializedRoleObject) {
    for (const cfgKey of ['experimentConfig', 'experiment_config']) {
        const cfg = node[cfgKey];
        if (!isJsonObject(cfg))
            continue;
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
function synthesizeInObjectNode(node, roleObject, serializedRoleObject, preferPopulatedOnly) {
    const inCfg = synthesizeInConfigSection(node, roleObject, serializedRoleObject, preferPopulatedOnly);
    if (inCfg)
        return inCfg;
    const inFlags = synthesizeInRootFlags(node, roleObject, serializedRoleObject, preferPopulatedOnly);
    if (inFlags)
        return inFlags;
    return preferPopulatedOnly ? undefined : synthesizeInConfigStub(node, roleObject, serializedRoleObject);
}
function attachDefaultExperimentConfig(target, fallbackRoot, roleObject, serializedRoleObject) {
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
function synthesizedResult(payload, seedDrift) {
    return { changed: true, synthesized: true, ...(seedDrift ? { seedDrift: true } : {}), payload };
}
function synthesizeAICodePayload(upstream, roles, policy) {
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
    if (popCfg)
        return synthesizedResult(popCfg, seedDrift);
    // 2. Populated root experimentFlags / experiment_flags / flags
    const popRootFlags = synthesizeInRootFlags(upstream, roleObject, serializedRoleObject, true);
    if (popRootFlags)
        return synthesizedResult(popRootFlags, seedDrift);
    // 3. Empty experimentConfig.* container, empty root flags, or experimentConfig stub (before configs[])
    const emptyCfgOrFlags = synthesizeInObjectNode(upstream, roleObject, serializedRoleObject, false);
    if (emptyCfgOrFlags)
        return synthesizedResult(emptyCfgOrFlags, seedDrift);
    // 4. configs[]
    if (configs) {
        if (configs.length > 0) {
            for (const preferPopulated of [true, false]) {
                for (let i = 0; i < configs.length; i++) {
                    const updated = synthesizeInObjectNode(configs[i], roleObject, serializedRoleObject, preferPopulated);
                    if (updated) {
                        return synthesizedResult({ ...upstream, configs: configs.map((item, idx) => (idx === i ? updated : item)) }, seedDrift);
                    }
                }
            }
            const isFlagList = configs.some((item) => isJsonObject(item) && (typeof item.name === 'string' || typeof item.key === 'string'));
            if (isFlagList) {
                return synthesizedResult({ ...upstream, configs: synthesizeIntoContainer(configs, upstream, roleObject, serializedRoleObject) }, seedDrift);
            }
            const firstUpdated = attachDefaultExperimentConfig(configs[0], upstream, roleObject, serializedRoleObject);
            return synthesizedResult({ ...upstream, configs: configs.map((item, idx) => (idx === 0 ? firstUpdated : item)) }, seedDrift);
        }
        return synthesizedResult({ ...upstream, configs: [attachDefaultExperimentConfig({}, upstream, roleObject, serializedRoleObject)] }, seedDrift);
    }
    // 5. Plain root object fallback.
    return synthesizedResult(attachDefaultExperimentConfig(upstream, upstream, roleObject, serializedRoleObject), seedDrift);
}
/**
 * Append opted-in catalog IDs to `orchestrator-model-roles` inside an AICode
 * `FetchConfig` response, covering `flags`, `configs`, `experimentFlags`, and
 * name/key map shapes without touching unrelated flags or native ordering.
 */
function mergeAICodeOrchestratorRoles(upstream, roles, policy) {
    const normalizedRoles = {
        orchestrators: normalizeUniqueIds(roles?.orchestrators),
        executors: normalizeUniqueIds(roles?.executors),
    };
    const rolesWorkActive = normalizedRoles.orchestrators.length > 0 || normalizedRoles.executors.length > 0 || hasActiveNativePolicy(policy);
    const swarmSuggestedIds = activeSwarmSuggestedIds(policy);
    if (!rolesWorkActive && swarmSuggestedIds.length === 0) {
        return { changed: false, payload: upstream };
    }
    if (!isJsonObject(upstream))
        return { changed: false, payload: upstream };
    const result = mergeAICodeRolesNode(upstream, normalizedRoles, policy);
    if (result.truncated || result.malformed)
        return { changed: false, payload: upstream };
    if (result.found || !rolesWorkActive || !policy?.synthesizeWhenMissing) {
        if (!result.changed)
            return { changed: false, payload: upstream };
        return { changed: true, payload: result.node };
    }
    return synthesizeAICodePayload(result.node, normalizedRoles, policy);
}
function buildCustomGroupedModels(entries, existingGrouped) {
    const buckets = new Map();
    for (const entry of entries) {
        const parsed = extractEffortSlugGroup(entry.slug);
        if (!parsed)
            continue;
        const { groupKey, suffix } = parsed;
        if (Object.prototype.hasOwnProperty.call(existingGrouped, groupKey))
            continue;
        let map = buckets.get(groupKey);
        if (!map) {
            map = new Map();
            buckets.set(groupKey, map);
        }
        if (!map.has(suffix))
            map.set(suffix, entry);
    }
    const customGrouped = {};
    for (const [groupKey, bySuffix] of buckets) {
        const orderedSuffixes = EFFORT_SUFFIX_ORDER.filter((s) => bySuffix.has(s));
        if (orderedSuffixes.length < 2)
            continue;
        const firstEntry = bySuffix.get(orderedSuffixes[0]);
        const rawLabel = typeof firstEntry.mapEntry.displayName === 'string' && firstEntry.mapEntry.displayName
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
function mergeCloudCodeCatalog(upstream, entries) {
    const result = upstream && typeof upstream === 'object' && !Array.isArray(upstream)
        ? { ...upstream }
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
        }
        else if (value && typeof value === 'object') {
            result[key] = {
                ...value,
                ...Object.fromEntries(entries.map((entry) => [entry.slug, { ...entry.mapEntry }])),
            };
            merged = true;
        }
    }
    if (!merged)
        result.models = Object.fromEntries(entries.map((entry) => [entry.slug, { ...entry.mapEntry }]));
    if (!entries.length)
        return result;
    const existingGrouped = result.groupedModels && typeof result.groupedModels === 'object' && !Array.isArray(result.groupedModels)
        ? result.groupedModels
        : {};
    const customGrouped = buildCustomGroupedModels(entries, existingGrouped);
    if (Object.keys(customGrouped).length > 0) {
        result.groupedModels = { ...existingGrouped, ...customGrouped };
    }
    const ids = [...new Set(entries.map((entry) => entry.slug))];
    const sorts = Array.isArray(result.agentModelSorts) ? result.agentModelSorts : [];
    let attached = false;
    result.agentModelSorts = sorts.map((sort) => {
        if (attached || !sort || typeof sort !== 'object' || !Array.isArray(sort.groups))
            return sort;
        return {
            ...sort,
            groups: sort.groups.map((group) => {
                if (attached || !group || typeof group !== 'object')
                    return group;
                const original = group;
                if (!Array.isArray(original.modelIds))
                    return group;
                attached = true;
                return { ...original, modelIds: [...new Set([...original.modelIds, ...ids])] };
            }),
        };
    });
    if (!attached)
        result.agentModelSorts.push({ displayName: 'Custom models', groups: [{ modelIds: ids }] });
    return result;
}
//# sourceMappingURL=model-catalog.js.map