/** Transport-independent addon actions shared by Electron IPC and the local IDE manager. */
import type { ApplyUpstreamUpdateContext, ApplyUpstreamUpdateOutcome, createModelManager } from './model-management';
import {
  getDiagnostics,
  clearDiagnostics,
  getOrchestratorRolesDiagnostics,
  getRecentModelNames,
} from '../engine/diagnostics';
import { getProxyMetrics, getProxyUptimeSec, resetCircuitBreakers } from '../engine/request-executor';
import { resolveApiFormat } from './providers';
import * as path from 'node:path';
import {
  allocateModelIdentities,
  NATIVE_MODEL_CAPACITY,
  readModelIdentitiesSnapshot,
  resolveNativeModelCapacity,
} from './model-identity';
import { writeCustomModelCatalog, type CatalogSourceModel } from './catalog-manifest';
import { nativeCatalogCapabilities, nativeModelExperiments, type CustomModelConfig } from '@custgrav/kernel';
import { getContextInformation } from '../engine/chat-context';
import { deriveEffectiveReasoningEfforts } from '../engine/request-options';
import type { CustomModel } from '../engine/server';
import { collectOptedInOrchestratorRoleIds } from '../engine/catalog-injector';
import { previewEffectiveOrchestratorRoles, type OrchestratorRolesPolicy } from '../engine/model-catalog';
import {
  getDefaultOrchestratorRolesConfig,
  loadOrchestratorRolesConfigState,
  resetOrchestratorRolesConfigAsync,
  saveOrchestratorRolesConfigAsync,
  type OrchestratorRolesConfig,
} from '../vault/model-store';

interface OverviewSourceModel {
  name?: unknown;
  displayName?: unknown;
  provider?: unknown;
  apiFormat?: unknown;
  externalModelName?: unknown;
  enabled?: unknown;
  reasoningEffort?: unknown;
  fallbackModels?: unknown;
  nativeRoles?: unknown;
}

const stringValue = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value : undefined;
const stringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

/** Secret-free route metadata with fallback health warnings for the overview. */
function toOverviewModels(models: OverviewSourceModel[]) {
  const normalized = models.map((model) => {
    const name = stringValue(model.name) ?? '';
    const provider = stringValue(model.provider) ?? '';
    const explicitFormat = stringValue(model.apiFormat);
    const apiFormat =
      explicitFormat === 'openai' ||
      explicitFormat === 'openai-responses' ||
      explicitFormat === 'anthropic' ||
      explicitFormat === 'google'
        ? explicitFormat
        : resolveApiFormat(provider);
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
      routingWarnings: [] as string[],
    };
  });
  const byName = new Map(normalized.map((model) => [model.name, model]));
  for (const model of normalized) {
    for (const fallback of model.fallbackModels) {
      if (fallback === model.name) model.routingWarnings.push(`Self-referencing fallback: ${fallback}`);
      else if (!byName.has(fallback)) model.routingWarnings.push(`Missing fallback target: ${fallback}`);
      else if (!byName.get(fallback)?.enabled) model.routingWarnings.push(`Disabled fallback target: ${fallback}`);
    }
  }
  return normalized;
}

function buildOrchestratorRolesPayload(
  manager: ReturnType<typeof createModelManager>,
  dataDir: string,
  config: OrchestratorRolesConfig,
  configSource: 'default' | 'file' | 'corrupt-fallback',
  nativeModelCapacity?: number,
) {
  const models = manager.store.list();
  const identityOptions = nativeModelCapacity !== undefined ? { capacity: nativeModelCapacity } : undefined;
  const resolveIdentities = (targetModels: typeof models) => {
    try {
      const allocated = allocateModelIdentities(dataDir, targetModels, undefined, identityOptions);
      return new Map(allocated.map((entry) => [entry.name, entry]));
    } catch {
      const snapshot = readModelIdentitiesSnapshot(dataDir, targetModels);
      return new Map(snapshot.map((entry) => [entry.name, entry]));
    }
  };
  const roleIds = collectOptedInOrchestratorRoleIds(
    models as unknown as Parameters<typeof collectOptedInOrchestratorRoleIds>[0],
    resolveIdentities as unknown as Parameters<typeof collectOptedInOrchestratorRoleIds>[1],
    { roleIdMode: config.roleIdMode },
  );
  const policy: OrchestratorRolesPolicy = {
    synthesizeWhenMissing: config.fallbackSynthesis === 'auto',
    mode: config.mode,
    customPlacement: config.customPlacement,
    filterByUpstreamCatalog: config.filterByUpstreamCatalog,
    nativeCatalogIds: null,
    ...(config.nativeSeeds ? { nativeSeeds: config.nativeSeeds } : {}),
    ...(config.pinned ? { pinned: config.pinned } : {}),
    ...(config.exclude ? { exclude: config.exclude } : {}),
  };
  return {
    config,
    defaults: getDefaultOrchestratorRolesConfig(),
    effectiveRoles: previewEffectiveOrchestratorRoles(roleIds, policy),
    configSource,
  };
}

export function createModelActions(
  manager: ReturnType<typeof createModelManager>,
  options?: {
    nativeModelCapacity?: number;
    onRestartRuntime?: () =>
      | Promise<{ mode: 'app-relaunch' | 'proxy-reload'; message?: string }>
      | { mode: 'app-relaunch' | 'proxy-reload'; message?: string };
    onApplyUpstreamUpdate?: (
      context: ApplyUpstreamUpdateContext,
    ) => Promise<ApplyUpstreamUpdateOutcome> | ApplyUpstreamUpdateOutcome;
  },
): Record<string, (...args: unknown[]) => unknown> {
  return {
    'storage:get-custom-models': () => {
      const models = manager.store.list();
      const uniqueModels: typeof models = [];
      const seenNames = new Set<string>();
      for (const model of models) {
        if (typeof model.name === 'string' && model.name && !seenNames.has(model.name)) {
          seenNames.add(model.name);
          uniqueModels.push(model);
        }
      }
      // The proxy and both management transports share the same persistent
      // native identity registry. Do not regenerate enum IDs in the renderer.
      const identityDir = path.dirname(manager.store.filename);
      const identityOptions =
        options?.nativeModelCapacity !== undefined ? { capacity: options.nativeModelCapacity } : undefined;
      let identities: ReturnType<typeof allocateModelIdentities> = [];
      let identityError: string | undefined;
      let activeCapacity = NATIVE_MODEL_CAPACITY;
      try {
        identities = allocateModelIdentities(identityDir, uniqueModels, undefined, identityOptions);
        activeCapacity = resolveNativeModelCapacity(identityDir, undefined, identityOptions);
        try {
          writeCustomModelCatalog(identityDir, uniqueModels as CatalogSourceModel[], identities);
        } catch {
          // Best-effort catalog manifest sync.
        }
      } catch (error) {
        // Listing/editing saved providers remains possible when the identity
        // registry is unavailable; native injection must fail closed.
        identityError =
          (error instanceof Error ? error.message.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 512) : '') ||
          'Native model identity metadata is unavailable. Retry after resolving the local metadata error.';
      }
      const byName = new Map(identities.map((identity) => [identity.name, identity]));
      const recent = getRecentModelNames();
      const rank = (name: string) => {
        const index = recent.indexOf(name);
        return index < 0 ? recent.length : index;
      };
      const assignedNames = new Set<string>();
      return models
        .map((model) => {
          const isFirstOccurrence =
            typeof model.name === 'string' && model.name.length > 0 && !assignedNames.has(model.name);
          if (isFirstOccurrence) assignedNames.add(model.name);
          const identity = isFirstOccurrence ? byName.get(model.name) : undefined;
          const capabilities = nativeCatalogCapabilities(model as CustomModelConfig);
          return {
            ...model,
            nativeCatalogId: identity?.catalogId,
            nativeModelId: identity?.placeholderId,
            nativePickerAvailable: !!identity?.placeholderId,
            nativeContextWindow: capabilities.maxTokens,
            nativeMaxOutputTokens: capabilities.maxOutputTokens,
            nativeModelExperiments: nativeModelExperiments(model as CustomModelConfig),
            effectiveReasoningEfforts: deriveEffectiveReasoningEfforts(model as CustomModel),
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
    'storage:save-custom-model': (model: unknown) =>
      typeof manager.saveModelAsync === 'function'
        ? manager.saveModelAsync(model as Parameters<typeof manager.saveModel>[0])
        : manager.saveModel(model as Parameters<typeof manager.saveModel>[0]),
    'storage:set-model-reasoning-effort': (target: unknown, effort: unknown) => {
      if (!target || typeof target !== 'object' || Array.isArray(target)) {
        throw new Error('Invalid model target');
      }
      if (effort !== undefined && effort !== null && typeof effort !== 'string') {
        throw new Error('Invalid reasoningEffort');
      }
      const normalizedEffort = typeof effort === 'string' ? effort : undefined;
      const typedTarget = target as Parameters<typeof manager.store.setReasoningEffort>[0];
      if (typeof manager.setReasoningEffortAsync === 'function') {
        return manager.setReasoningEffortAsync(typedTarget, normalizedEffort);
      }
      manager.store.setReasoningEffort(typedTarget, normalizedEffort);
      return { success: true };
    },
    'storage:check-upstream-update': manager.checkUpstreamUpdate,
    'storage:apply-upstream-update': () => manager.applyUpstreamUpdate(options?.onApplyUpstreamUpdate),
    'storage:open-upstream-url': (url: unknown) => {
      if (typeof url !== 'string' || !url.trim()) throw new Error('Invalid upstream URL');
      return manager.openUpstreamUrl(url);
    },
    'storage:delete-custom-model': (name: unknown) => {
      if (typeof manager.deleteModelAsync === 'function') {
        return manager.deleteModelAsync(name as string);
      }
      manager.store.delete(name as string);
      return { success: true };
    },
    'storage:test-model-connection': manager.testModel,
    'storage:test-model-generation': manager.testGeneration,
    'storage:test-model-tools': manager.testTools,
    'storage:create-effort-variants': (name: unknown) =>
      typeof manager.createEffortVariantsAsync === 'function'
        ? manager.createEffortVariantsAsync(name as string)
        : manager.createEffortVariants(name as string),
    'storage:get-provider-presets': manager.presets,
    'storage:discover-models': manager.discoverModels,
    'storage:discover-local': manager.discoverLocal,
    'storage:export-custom-models': () => manager.store.export(),
    'storage:import-custom-models': (payload: unknown) => {
      if (typeof manager.importModelsAsync === 'function') {
        return manager.importModelsAsync(payload);
      }
      return { success: true, count: manager.store.import(payload) };
    },
    'storage:get-gateway': manager.getGateway,
    'storage:save-gateway': manager.saveGateway,
    'storage:test-gateway': manager.testGateway,
    'storage:import-gateway-models': manager.importGatewayModels,
    'storage:sync-gateway-models': (options?: unknown) => {
      if (options !== undefined && (typeof options !== 'object' || options === null || Array.isArray(options))) {
        throw new Error('Invalid gateway sync options');
      }
      const raw = (options ?? {}) as Record<string, unknown>;
      return manager.syncGatewayModels({
        ...(typeof raw.force === 'boolean' ? { force: raw.force } : {}),
        ...(typeof raw.bypassEtag === 'boolean' ? { bypassEtag: raw.bypassEtag } : {}),
        ...(typeof raw.minIntervalMs === 'number' && Number.isFinite(raw.minIntervalMs)
          ? { minIntervalMs: Math.min(300_000, Math.max(0, raw.minIntervalMs)) }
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
      const diag = getDiagnostics();
      const runtimeRoles = getOrchestratorRolesDiagnostics();
      const dataDir = path.dirname(manager.store.filename);
      const rolesConfigState = loadOrchestratorRolesConfigState(dataDir);
      const rolesPayload = buildOrchestratorRolesPayload(
        manager,
        dataDir,
        rolesConfigState.config,
        rolesConfigState.source,
        options?.nativeModelCapacity,
      );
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
    'storage:clear-diagnostics': clearDiagnostics,
    'storage:get-overview': () => {
      const credentialDiagnostics =
        typeof manager.getCredentialDiagnostics === 'function'
          ? manager.getCredentialDiagnostics()
          : { mode: 'auto' as const, unreadableEncryptedModels: [] };
      return {
        success: true,
        uptimeSec: getProxyUptimeSec(),
        metrics: getProxyMetrics(),
        diagnostics: getDiagnostics(),
        models: toOverviewModels(manager.store.list()),
        googlePool: manager.googlePoolStatus(),
        credentialMode: credentialDiagnostics.mode,
        unreadableEncryptedModels: credentialDiagnostics.unreadableEncryptedModels,
      };
    },
    'storage:reset-circuits': () => ({ success: true, ...resetCircuitBreakers() }),
    'storage:get-chat-context-usage': (payload?: unknown) =>
      getContextInformation(payload, path.dirname(manager.store.filename), manager.store.list()),
    'storage:get-orchestrator-roles-config': () => {
      const dataDir = path.dirname(manager.store.filename);
      const { config, source } = loadOrchestratorRolesConfigState(dataDir);
      return buildOrchestratorRolesPayload(manager, dataDir, config, source, options?.nativeModelCapacity);
    },
    'storage:save-orchestrator-roles-config': async (payload: unknown) => {
      const dataDir = path.dirname(manager.store.filename);
      const config = await saveOrchestratorRolesConfigAsync(dataDir, payload);
      return {
        success: true,
        ...buildOrchestratorRolesPayload(manager, dataDir, config, 'file', options?.nativeModelCapacity),
      };
    },
    'storage:reset-orchestrator-roles-config': async () => {
      const dataDir = path.dirname(manager.store.filename);
      const config = await resetOrchestratorRolesConfigAsync(dataDir);
      return {
        success: true,
        ...buildOrchestratorRolesPayload(manager, dataDir, config, 'default', options?.nativeModelCapacity),
      };
    },
    'storage:refresh-model-metadata': (name: unknown, externalModelName?: unknown) => {
      if (typeof name !== 'string' || !name.trim()) {
        throw new Error('Invalid model name');
      }
      const overrideId =
        typeof externalModelName === 'string' && externalModelName.trim() ? externalModelName : undefined;
      return manager.refreshModelMetadata(name, overrideId);
    },
    'storage:restart-runtime': async () => {
      if (manager.isUpdateInProgress?.()) {
        return {
          success: false,
          error: 'An update is currently running. Wait for it to finish before restarting.',
        };
      }
      const circuits = resetCircuitBreakers();
      manager.syncCatalog?.();
      const outcome = (await options?.onRestartRuntime?.()) ?? {
        mode: 'proxy-reload' as const,
        message: 'Reloaded custom model catalog and reset circuit breakers.',
      };
      return {
        success: true,
        mode: outcome.mode,
        resetCircuits: circuits.reset,
        message:
          outcome.message ||
          (outcome.mode === 'app-relaunch'
            ? 'Restarting Antigravity…'
            : 'Reloaded custom model catalog and reset circuit breakers.'),
      };
    },
  };
}
