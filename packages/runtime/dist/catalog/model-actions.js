"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.createModelActions = createModelActions;
const diagnostics_1 = require("../engine/diagnostics");
const request_executor_1 = require("../engine/request-executor");
const providers_1 = require("./providers");
const path = __importStar(require("node:path"));
const model_identity_1 = require("./model-identity");
const catalog_manifest_1 = require("./catalog-manifest");
const kernel_1 = require("../kernel/index.js");
const chat_context_1 = require("../engine/chat-context");
const request_options_1 = require("../engine/request-options");
const catalog_injector_1 = require("../engine/catalog-injector");
const model_catalog_1 = require("../engine/model-catalog");
const subagent_models_1 = require("../engine/subagent-models");
const model_store_1 = require("../vault/model-store");
const stringValue = (value) => typeof value === 'string' && value.trim().length > 0 ? value : undefined;
const stringList = (value) => Array.isArray(value)
    ? value.filter((item) => typeof item === 'string' && item.trim().length > 0)
    : [];
/** Secret-free route metadata with fallback health warnings for the overview. */
function toOverviewModels(models) {
    const normalized = models.map((model) => {
        const name = stringValue(model.name) ?? '';
        const provider = stringValue(model.provider) ?? '';
        const explicitFormat = stringValue(model.apiFormat);
        const apiFormat = explicitFormat === 'openai' ||
            explicitFormat === 'openai-responses' ||
            explicitFormat === 'anthropic' ||
            explicitFormat === 'google'
            ? explicitFormat
            : (0, providers_1.resolveApiFormat)(provider);
        return {
            name,
            ...(stringValue(model.displayName) !== undefined ? { displayName: stringValue(model.displayName) } : {}),
            provider,
            apiFormat,
            externalModelName: stringValue(model.externalModelName) ?? name,
            enabled: model.enabled !== false,
            ...(stringValue(model.reasoningEffort) !== undefined
                ? { reasoningEffort: stringValue(model.reasoningEffort) }
                : {}),
            fallbackModels: stringList(model.fallbackModels),
            nativeRoles: stringList(model.nativeRoles),
            routingWarnings: [],
        };
    });
    const byName = new Map(normalized.map((model) => [model.name, model]));
    for (const model of normalized) {
        for (const fallback of model.fallbackModels) {
            if (fallback === model.name)
                model.routingWarnings.push(`Self-referencing fallback: ${fallback}`);
            else if (!byName.has(fallback))
                model.routingWarnings.push(`Missing fallback target: ${fallback}`);
            else if (!byName.get(fallback)?.enabled)
                model.routingWarnings.push(`Disabled fallback target: ${fallback}`);
        }
    }
    return normalized;
}
function buildOrchestratorRolesPayload(manager, dataDir, config, configSource, nativeModelCapacity, options) {
    const models = manager.store.list();
    const identityOptions = nativeModelCapacity !== undefined ? { capacity: nativeModelCapacity } : undefined;
    // Allocate once per payload and only on first use; duplicate saved names keep their first occurrence.
    let identityMap;
    const getIdentityMap = () => {
        if (identityMap)
            return identityMap;
        const unique = [];
        const seen = new Set();
        for (const model of models) {
            if (typeof model.name === 'string' && model.name && !seen.has(model.name)) {
                seen.add(model.name);
                unique.push(model);
            }
        }
        try {
            identityMap = new Map((0, model_identity_1.allocateModelIdentities)(dataDir, unique, undefined, identityOptions).map((e) => [e.name, e]));
        }
        catch {
            try {
                identityMap = new Map((0, model_identity_1.readModelIdentitiesSnapshot)(dataDir, unique).map((e) => [e.name, e]));
            }
            catch {
                identityMap = new Map();
            }
        }
        return identityMap;
    };
    const roleIds = (0, catalog_injector_1.collectOptedInOrchestratorRoleIds)(models, getIdentityMap, { roleIdMode: config.roleIdMode });
    const policy = {
        synthesizeWhenMissing: config.fallbackSynthesis === 'auto',
        mode: config.mode,
        customPlacement: config.customPlacement,
        filterByUpstreamCatalog: config.filterByUpstreamCatalog,
        nativeCatalogIds: null,
        ...(config.nativeSeeds ? { nativeSeeds: config.nativeSeeds } : {}),
        ...(config.pinned ? { pinned: config.pinned } : {}),
        ...(config.exclude ? { exclude: config.exclude } : {}),
    };
    const effectiveSwarm = options?.includeSwarm === false
        ? undefined
        : (0, model_catalog_1.resolveEffectiveSwarmConfig)(models, config, (model) => getIdentityMap().get(model.name), subagent_models_1.lookupConfiguredSubagentModel);
    return {
        config,
        defaults: (0, model_store_1.getDefaultOrchestratorRolesConfig)(),
        effectiveRoles: (0, model_catalog_1.previewEffectiveOrchestratorRoles)(roleIds, policy),
        ...(effectiveSwarm ? { effectiveSwarm } : {}),
        configSource,
        revision: (0, model_store_1.computeOrchestratorRolesRevision)(configSource, config),
    };
}
const isPlainRecord = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
};
const SET_NATIVE_ROLES_KEYS = ['action', 'expectedNativeRoles', 'name', 'nativeRoles'];
/** Returns the guarded role request only for own `action: 'set-native-roles'` payloads; throws on malformed ones. */
function parseSetNativeRolesRequest(payload) {
    if (!payload || typeof payload !== 'object')
        return undefined;
    const actionDescriptor = Object.getOwnPropertyDescriptor(payload, 'action');
    if (!actionDescriptor)
        return undefined;
    if (!('value' in actionDescriptor))
        throw (0, model_store_1.statusError)(400, 'Invalid set-native-roles request');
    if (actionDescriptor.value !== 'set-native-roles')
        return undefined;
    if (!isPlainRecord(payload))
        throw (0, model_store_1.statusError)(400, 'Invalid set-native-roles request');
    const keys = Object.getOwnPropertyNames(payload).sort();
    if (Object.getOwnPropertySymbols(payload).length > 0 ||
        keys.length !== SET_NATIVE_ROLES_KEYS.length ||
        keys.some((key, index) => key !== SET_NATIVE_ROLES_KEYS[index])) {
        throw (0, model_store_1.statusError)(400, 'Invalid set-native-roles request');
    }
    const values = Object.fromEntries(keys.map((key) => [key, Object.getOwnPropertyDescriptor(payload, key)?.value]));
    if (typeof values.name !== 'string' ||
        !Array.isArray(values.nativeRoles) ||
        !Array.isArray(values.expectedNativeRoles)) {
        throw (0, model_store_1.statusError)(400, 'Invalid set-native-roles request');
    }
    return {
        name: values.name,
        nativeRoles: values.nativeRoles,
        expectedNativeRoles: values.expectedNativeRoles,
    };
}
function createModelActions(manager, options) {
    return {
        'storage:get-custom-models': () => {
            const models = manager.store.list();
            const uniqueModels = [];
            const seenNames = new Set();
            for (const model of models) {
                if (typeof model.name === 'string' && model.name && !seenNames.has(model.name)) {
                    seenNames.add(model.name);
                    uniqueModels.push(model);
                }
            }
            // The proxy and both management transports share the same persistent
            // native identity registry. Do not regenerate enum IDs in the renderer.
            const identityDir = path.dirname(manager.store.filename);
            const identityOptions = options?.nativeModelCapacity !== undefined ? { capacity: options.nativeModelCapacity } : undefined;
            let identities = [];
            let identityError;
            let activeCapacity = model_identity_1.NATIVE_MODEL_CAPACITY;
            try {
                identities = (0, model_identity_1.allocateModelIdentities)(identityDir, uniqueModels, undefined, identityOptions);
                activeCapacity = (0, model_identity_1.resolveNativeModelCapacity)(identityDir, undefined, identityOptions);
                try {
                    (0, catalog_manifest_1.writeCustomModelCatalog)(identityDir, uniqueModels, identities);
                }
                catch {
                    // Best-effort catalog manifest sync.
                }
            }
            catch (error) {
                // Listing/editing saved providers remains possible when the identity
                // registry is unavailable; native injection must fail closed.
                identityError =
                    (error instanceof Error ? error.message.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 512) : '') ||
                        'Native model identity metadata is unavailable. Retry after resolving the local metadata error.';
            }
            const byName = new Map(identities.map((identity) => [identity.name, identity]));
            const recent = (0, diagnostics_1.getRecentModelNames)();
            const rank = (name) => {
                const index = recent.indexOf(name);
                return index < 0 ? recent.length : index;
            };
            const assignedNames = new Set();
            return models
                .map((model) => {
                const isFirstOccurrence = typeof model.name === 'string' && model.name.length > 0 && !assignedNames.has(model.name);
                if (isFirstOccurrence)
                    assignedNames.add(model.name);
                const identity = isFirstOccurrence ? byName.get(model.name) : undefined;
                const capabilities = (0, kernel_1.nativeCatalogCapabilities)(model);
                return {
                    ...model,
                    nativeCatalogId: identity?.catalogId,
                    nativeModelId: identity?.placeholderId,
                    nativePickerAvailable: !!identity?.placeholderId,
                    nativeContextWindow: capabilities.maxTokens,
                    nativeMaxOutputTokens: capabilities.maxOutputTokens,
                    nativeModelExperiments: (0, kernel_1.nativeModelExperiments)(model),
                    effectiveReasoningEfforts: (0, request_options_1.deriveEffectiveReasoningEfforts)(model),
                    nativePickerError: identity?.placeholderId
                        ? undefined
                        : !isFirstOccurrence
                            ? 'Duplicate model name in configuration; only the first entry is active in the native picker.'
                            : identityError ||
                                `Native model picker capacity reached; direct API alias remains available. ${activeCapacity} supported slots include native reservations and retained deleted models.`,
                };
            })
                .sort((a, b) => rank(a.name) - rank(b.name));
        },
        'storage:save-custom-model': (model) => {
            const guarded = parseSetNativeRolesRequest(model);
            if (guarded) {
                if (typeof manager.store.setModelNativeRolesAsync !== 'function') {
                    throw (0, model_store_1.statusError)(501, 'Guarded native role updates are not available');
                }
                return manager.store
                    .setModelNativeRolesAsync(guarded.name, guarded.nativeRoles, guarded.expectedNativeRoles)
                    .then(() => ({ success: true }));
            }
            return typeof manager.saveModelAsync === 'function'
                ? manager.saveModelAsync(model)
                : manager.saveModel(model);
        },
        'storage:set-model-reasoning-effort': (target, effort) => {
            if (!target || typeof target !== 'object' || Array.isArray(target)) {
                throw new Error('Invalid model target');
            }
            if (effort !== undefined && effort !== null && typeof effort !== 'string') {
                throw new Error('Invalid reasoningEffort');
            }
            const normalizedEffort = typeof effort === 'string' ? effort : undefined;
            const typedTarget = target;
            if (typeof manager.setReasoningEffortAsync === 'function') {
                return manager.setReasoningEffortAsync(typedTarget, normalizedEffort);
            }
            manager.store.setReasoningEffort(typedTarget, normalizedEffort);
            return { success: true };
        },
        'storage:check-upstream-update': manager.checkUpstreamUpdate,
        'storage:apply-upstream-update': () => manager.applyUpstreamUpdate(options?.onApplyUpstreamUpdate),
        'storage:open-upstream-url': (url) => {
            if (typeof url !== 'string' || !url.trim())
                throw new Error('Invalid upstream URL');
            return manager.openUpstreamUrl(url);
        },
        'storage:delete-custom-model': (name) => {
            if (typeof manager.deleteModelAsync === 'function') {
                return manager.deleteModelAsync(name);
            }
            manager.store.delete(name);
            return { success: true };
        },
        'storage:test-model-connection': manager.testModel,
        'storage:test-model-generation': manager.testGeneration,
        'storage:test-model-tools': manager.testTools,
        'storage:create-effort-variants': (name) => typeof manager.createEffortVariantsAsync === 'function'
            ? manager.createEffortVariantsAsync(name)
            : manager.createEffortVariants(name),
        'storage:get-provider-presets': manager.presets,
        'storage:discover-models': manager.discoverModels,
        'storage:discover-local': manager.discoverLocal,
        'storage:export-custom-models': () => manager.store.export(),
        'storage:import-custom-models': (payload) => {
            if (typeof manager.importModelsAsync === 'function') {
                return manager.importModelsAsync(payload);
            }
            return { success: true, count: manager.store.import(payload) };
        },
        'storage:get-gateway': manager.getGateway,
        'storage:save-gateway': manager.saveGateway,
        'storage:test-gateway': manager.testGateway,
        'storage:import-gateway-models': manager.importGatewayModels,
        'storage:sync-gateway-models': (options) => {
            if (options !== undefined && (typeof options !== 'object' || options === null || Array.isArray(options))) {
                throw new Error('Invalid gateway sync options');
            }
            const raw = (options ?? {});
            return manager.syncGatewayModels({
                ...(typeof raw.force === 'boolean' ? { force: raw.force } : {}),
                ...(typeof raw.bypassEtag === 'boolean' ? { bypassEtag: raw.bypassEtag } : {}),
                ...(typeof raw.minIntervalMs === 'number' && Number.isFinite(raw.minIntervalMs)
                    ? { minIntervalMs: Math.min(300000, Math.max(0, raw.minIntervalMs)) }
                    : {}),
            });
        },
        'storage:open-gateway-dashboard': manager.openDashboard,
        'storage:google-login': manager.googleLogin,
        'storage:google-login-cancel': manager.googleLoginCancel,
        'storage:google-test-account': manager.googleTestAccount,
        'storage:google-account-prepare': manager.googlePrepareAccount,
        'storage:google-pool-status': manager.googlePoolStatus,
        'storage:google-link-account': manager.googleLinkAccount,
        'storage:google-select-account': manager.googleSelectAccount,
        'storage:google-remove-account': manager.googleRemoveAccount,
        'storage:get-diagnostics': () => {
            const diag = (0, diagnostics_1.getDiagnostics)();
            const runtimeRoles = (0, diagnostics_1.getOrchestratorRolesDiagnostics)();
            const dataDir = path.dirname(manager.store.filename);
            const rolesConfigState = (0, model_store_1.loadOrchestratorRolesConfigState)(dataDir);
            const rolesPayload = buildOrchestratorRolesPayload(manager, dataDir, rolesConfigState.config, rolesConfigState.source, options?.nativeModelCapacity, { includeSwarm: false });
            return {
                ...diag,
                orchestratorRoles: {
                    ...runtimeRoles,
                    configSource: rolesPayload.configSource,
                    fallbackSynthesis: rolesPayload.config.fallbackSynthesis,
                    mode: rolesPayload.config.mode,
                    roleIdMode: rolesPayload.config.roleIdMode,
                    orchestratorCount: rolesPayload.effectiveRoles.orchestrators.length,
                    executorCount: rolesPayload.effectiveRoles.executors.length,
                },
            };
        },
        'storage:clear-diagnostics': diagnostics_1.clearDiagnostics,
        'storage:get-overview': () => {
            const credentialDiagnostics = typeof manager.getCredentialDiagnostics === 'function'
                ? manager.getCredentialDiagnostics()
                : { mode: 'auto', unreadableEncryptedModels: [] };
            return {
                success: true,
                uptimeSec: (0, request_executor_1.getProxyUptimeSec)(),
                metrics: (0, request_executor_1.getProxyMetrics)(),
                diagnostics: (0, diagnostics_1.getDiagnostics)(),
                models: toOverviewModels(manager.store.list()),
                googlePool: manager.googlePoolStatus(),
                credentialMode: credentialDiagnostics.mode,
                unreadableEncryptedModels: credentialDiagnostics.unreadableEncryptedModels,
            };
        },
        'storage:reset-circuits': () => ({ success: true, ...(0, request_executor_1.resetCircuitBreakers)() }),
        'storage:get-chat-context-usage': (payload) => (0, chat_context_1.getContextInformation)(payload, path.dirname(manager.store.filename), manager.store.list()),
        'storage:get-orchestrator-roles-config': () => {
            const dataDir = path.dirname(manager.store.filename);
            const { config, source } = (0, model_store_1.loadOrchestratorRolesConfigState)(dataDir);
            return buildOrchestratorRolesPayload(manager, dataDir, config, source, options?.nativeModelCapacity);
        },
        'storage:save-orchestrator-roles-config': async (payload, expectedRevision) => {
            const dataDir = path.dirname(manager.store.filename);
            const config = await (expectedRevision === undefined
                ? (0, model_store_1.saveOrchestratorRolesConfigAsync)(dataDir, payload)
                : (0, model_store_1.saveOrchestratorRolesConfigAsync)(dataDir, payload, { expectedRevision }));
            return {
                success: true,
                ...buildOrchestratorRolesPayload(manager, dataDir, config, 'file', options?.nativeModelCapacity),
            };
        },
        'storage:reset-orchestrator-roles-config': async (expectedRevision) => {
            const dataDir = path.dirname(manager.store.filename);
            const config = await (expectedRevision === undefined
                ? (0, model_store_1.resetOrchestratorRolesConfigAsync)(dataDir)
                : (0, model_store_1.resetOrchestratorRolesConfigAsync)(dataDir, { expectedRevision }));
            return {
                success: true,
                ...buildOrchestratorRolesPayload(manager, dataDir, config, 'default', options?.nativeModelCapacity),
            };
        },
        'storage:refresh-model-metadata': (name, externalModelName) => {
            if (typeof name !== 'string' || !name.trim()) {
                throw new Error('Invalid model name');
            }
            const overrideId = typeof externalModelName === 'string' && externalModelName.trim() ? externalModelName : undefined;
            return manager.refreshModelMetadata(name, overrideId);
        },
        'storage:restart-runtime': async () => {
            if (manager.isUpdateInProgress?.()) {
                return {
                    success: false,
                    error: 'An update is currently running. Wait for it to finish before restarting.',
                };
            }
            const circuits = (0, request_executor_1.resetCircuitBreakers)();
            manager.syncCatalog?.();
            const outcome = (await options?.onRestartRuntime?.()) ?? {
                mode: 'proxy-reload',
                message: 'Reloaded custom model catalog and reset circuit breakers.',
            };
            return {
                success: true,
                mode: outcome.mode,
                resetCircuits: circuits.reset,
                message: outcome.message ||
                    (outcome.mode === 'app-relaunch'
                        ? 'Restarting Antigravity…'
                        : 'Reloaded custom model catalog and reset circuit breakers.'),
            };
        },
    };
}
//# sourceMappingURL=model-actions.js.map