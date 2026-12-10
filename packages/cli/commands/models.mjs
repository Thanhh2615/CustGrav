#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const API_KEY_FLAG_ERROR =
  'Security: the --api-key flag is not accepted because raw keys leak into shell history and logs. Use --api-key-env <ENV_VAR> instead.';
const DEFAULT_PROVIDER_URLS = {
  openai: 'https://api.openai.com/v1',
  'openai-responses': 'https://api.openai.com/v1',
  'openai-codex': 'https://chatgpt.com/backend-api/codex/responses',
  anthropic: 'https://api.anthropic.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta',
  openrouter: 'https://openrouter.ai/api/v1',
  deepseek: 'https://api.deepseek.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  mistral: 'https://api.mistral.ai/v1',
  fireworks: 'https://api.fireworks.ai/inference/v1',
  together: 'https://api.together.ai/v1',
  ollama: 'http://127.0.0.1:11434/v1',
  lmstudio: 'http://127.0.0.1:1234/v1',
  vllm: 'http://127.0.0.1:8000/v1',
  llamacpp: 'http://127.0.0.1:8080/v1',
  custom: 'http://127.0.0.1:8000/v1',
};
const COMMANDS = ['list', 'detect-local', 'add', 'test-tools', 'roles'];
const ROLES_ACTIONS = ['show', 'set', 'reset', 'model'];

export const MODELS_HELP_TEXT = [
  'custgrav models — List, detect, add, probe, or assign Orchestrator/Executor roles for custom models',
  '',
  'Usage:',
  `  custgrav models <${COMMANDS.join('|')}> [options]`,
  '  custgrav models roles <show|set|reset|model> [options]',
  '',
  'Common Options:',
  '  --data-dir <path>         CustGrav data/state directory',
  '  --json                    Print machine-readable JSON output',
  '  --provider <id>           Provider identifier (add, test-tools)',
  '  --model <id>              Upstream model identifier (add, test-tools)',
  '  --api-key-env <ENV_VAR>   Read API key from environment variable (--api-key is disallowed)',
  '  --name <model-name>       Saved model name (add, test-tools)',
  '  --native-roles <spec>     none, orchestrator, executor, or orchestrator,executor',
  '  -h, --help                Show this help message',
  '',
  'Roles Set Options (opt-in Swarm defaults):',
  '  --swarm-default-worker <name|none|off|default>  Default custom worker model for /swarm add (""/none/off/default clears)',
  '  --include-swarm-suggested <true|false>          Append enabled custom models to native-swarm-suggested-models',
  '  --swarm-models <names|all|none|off|default>     Select suggested models or disable suggestions',
].join('\n');

const FORBIDDEN_ROLES_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_ROLE_ID_LENGTH = 128;

function parseSwarmDefaultWorkerFlag(raw) {
  if (typeof raw !== 'string') {
    throw new Error('Missing value for --swarm-default-worker');
  }
  if (/[\x00-\x1f\x7f]/.test(raw)) {
    throw new Error('--swarm-default-worker must be a printable string.');
  }
  const trimmed = raw.trim();
  const lowered = trimmed.toLowerCase();
  if (!trimmed || lowered === 'none' || lowered === 'off' || lowered === 'default') {
    return null;
  }
  if (trimmed.length > MAX_ROLE_ID_LENGTH) {
    throw new Error(`--swarm-default-worker must be at most ${MAX_ROLE_ID_LENGTH} characters.`);
  }
  if (FORBIDDEN_ROLES_KEYS.has(trimmed)) {
    throw new Error('--swarm-default-worker contains a forbidden identifier.');
  }
  return trimmed;
}

function parseSwarmModelsFlag(raw) {
  if (typeof raw !== 'string' || /[\x00-\x1f\x7f]/.test(raw)) throw new Error('Invalid --swarm-models value.');
  const value = raw.trim();
  const keyword = value.toLowerCase();
  if (!value || ['none', 'off', 'default'].includes(keyword)) return null;
  if (keyword === 'all') return 'all';
  const names = value.split(',').map((name) => name.trim());
  if (
    names.length > 64 ||
    new Set(names).size !== names.length ||
    names.some(
      (name) =>
        !name ||
        name.length > MAX_ROLE_ID_LENGTH ||
        FORBIDDEN_ROLES_KEYS.has(name) ||
        ['all', 'none', 'off', 'default'].includes(name.toLowerCase()),
    )
  )
    throw new Error('Invalid --swarm-models value.');
  return names;
}

function validateSwarmFlags(options) {
  const models = options.swarmModels;
  if (models !== undefined && models !== null && models !== 'all' && !Array.isArray(models)) {
    throw new Error('Invalid --swarm-models value.');
  }
  const enabled = models === 'all' || (Array.isArray(models) && models.length > 0);
  const disabled = models === null || (Array.isArray(models) && models.length === 0);
  if (
    (options.includeCustomInSwarmSuggestedModels === false && enabled) ||
    (options.includeCustomInSwarmSuggestedModels === true && disabled)
  ) {
    throw new Error('--swarm-models conflicts with --include-swarm-suggested.');
  }
}

export function parseNativeRolesFlag(raw) {
  if (typeof raw !== 'string') {
    throw new Error('--native-roles must be "none" or comma-separated unique values from orchestrator, executor.');
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === 'none') return [];
  const parts = trimmed.split(',').map((item) => item.trim());
  if (parts.some((item) => item !== 'orchestrator' && item !== 'executor') || new Set(parts).size !== parts.length) {
    throw new Error('--native-roles must be "none" or comma-separated unique values from orchestrator, executor.');
  }
  return parts;
}

function parseCsvIdsFlag(raw, flagName) {
  if (typeof raw !== 'string') {
    throw new Error(`Missing value for ${flagName}`);
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'none') return [];
  const parts = trimmed.split(',').map((item) => item.trim());
  if (parts.some((item) => !item || /[\x00-\x1f\x7f]/.test(item)) || new Set(parts).size !== parts.length) {
    throw new Error(`${flagName} must contain unique non-empty model IDs.`);
  }
  return parts;
}

function defaultApiUrl(provider) {
  return DEFAULT_PROVIDER_URLS[provider] || '';
}

function redactHeaders(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).map((key) => [key, '********']));
}

export function sanitizeSecrets(value, key = '') {
  if (Array.isArray(value)) return value.map((item) => sanitizeSecrets(item));
  if (value && typeof value === 'object') {
    const result = {};
    for (const [name, item] of Object.entries(value)) {
      if (/headers$/i.test(name)) result[name] = redactHeaders(item);
      else if (/^(apiKey|authorization|accessToken|refreshToken|clientSecret|token)$/i.test(name))
        result[name] = item ? '********' : item;
      else result[name] = sanitizeSecrets(item, name);
    }
    return result;
  }
  return value;
}

export function parseModelsCliArgs(args) {
  if (args.includes('--help') || args.includes('-h')) {
    return { help: true };
  }
  const options = {
    command: undefined,
    json: false,
    dataDir: undefined,
    add: false,
    stream: false,
    roundTrip: true,
    provider: undefined,
    model: undefined,
    apiFormat: undefined,
    authMode: undefined,
    apiUrl: undefined,
    apiKeyEnv: undefined,
    name: undefined,
    displayName: undefined,
    reasoningEffort: undefined,
    nativeRoles: undefined,
    rolesAction: undefined,
    rolesModelName: undefined,
    rolesModelValue: undefined,
    fallbackSynthesis: undefined,
    mode: undefined,
    customPlacement: undefined,
    filterByUpstreamCatalog: undefined,
    roleIdMode: undefined,
    nativeOrchestrators: undefined,
    nativeExecutors: undefined,
    pinnedOrchestrators: undefined,
    pinnedExecutors: undefined,
    excludeOrchestrators: undefined,
    excludeExecutors: undefined,
    swarmDefaultWorkerModel: undefined,
    swarmModels: undefined,
    includeCustomInSwarmSuggestedModels: undefined,
  };
  let commandSet = false;
  const valueFlags = {
    '--data-dir': 'dataDir',
    '--provider': 'provider',
    '--model': 'model',
    '--api-format': 'apiFormat',
    '--auth-mode': 'authMode',
    '--api-url': 'apiUrl',
    '--api-key-env': 'apiKeyEnv',
    '--name': 'name',
    '--display-name': 'displayName',
    '--reasoning-effort': 'reasoningEffort',
    '--native-roles': 'nativeRoles',
    '--fallback': 'fallbackSynthesis',
    '--mode': 'mode',
    '--placement': 'customPlacement',
    '--filter-catalog': 'filterByUpstreamCatalog',
    '--role-id-mode': 'roleIdMode',
    '--native-orchestrators': 'nativeOrchestrators',
    '--native-executors': 'nativeExecutors',
    '--pinned-orchestrators': 'pinnedOrchestrators',
    '--pinned-executors': 'pinnedExecutors',
    '--exclude-orchestrators': 'excludeOrchestrators',
    '--exclude-executors': 'excludeExecutors',
    '--swarm-default-worker': 'swarmDefaultWorkerModel',
    '--swarm-models': 'swarmModels',
    '--include-swarm-suggested': 'includeCustomInSwarmSuggestedModels',
  };
  const csvFlags = new Set([
    '--native-orchestrators',
    '--native-executors',
    '--pinned-orchestrators',
    '--pinned-executors',
    '--exclude-orchestrators',
    '--exclude-executors',
  ]);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--api-key' || arg.startsWith('--api-key=')) throw new Error(API_KEY_FLAG_ERROR);
    if (arg === '--json') options.json = true;
    else if (arg === '--add') options.add = true;
    else if (arg === '--stream') options.stream = true;
    else if (arg === '--no-round-trip') options.roundTrip = false;
    else if (valueFlags[arg]) {
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) throw new Error(`Missing value for ${arg}`);
      const value = args[++i];
      if (arg === '--data-dir') options.dataDir = path.resolve(value);
      else if (arg === '--native-roles') options.nativeRoles = parseNativeRolesFlag(value);
      else if (arg === '--filter-catalog') {
        if (value !== 'true' && value !== 'false') throw new Error('--filter-catalog must be "true" or "false".');
        options.filterByUpstreamCatalog = value === 'true';
      } else if (arg === '--include-swarm-suggested') {
        if (value !== 'true' && value !== 'false') {
          throw new Error('--include-swarm-suggested must be "true" or "false".');
        }
        options.includeCustomInSwarmSuggestedModels = value === 'true';
      } else if (arg === '--swarm-models') {
        options.swarmModels = parseSwarmModelsFlag(value);
      } else if (arg === '--swarm-default-worker') {
        options.swarmDefaultWorkerModel = parseSwarmDefaultWorkerFlag(value);
      } else if (csvFlags.has(arg)) {
        options[valueFlags[arg]] =
          (arg === '--native-orchestrators' || arg === '--native-executors') && value.trim().toLowerCase() === 'default'
            ? null
            : parseCsvIdsFlag(value, arg);
      } else {
        options[valueFlags[arg]] = value;
      }
    } else if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`);
    else if (!commandSet) {
      options.command = arg;
      commandSet = true;
    } else if (options.command === 'roles') {
      if (!options.rolesAction) {
        options.rolesAction = arg;
      } else if (options.rolesAction === 'model' && !options.rolesModelName) {
        options.rolesModelName = arg;
      } else if (options.rolesAction === 'model' && options.rolesModelValue === undefined) {
        options.rolesModelValue = parseNativeRolesFlag(arg);
      } else {
        throw new Error(`Unexpected argument: ${arg}`);
      }
    } else throw new Error(`Unexpected argument: ${arg}`);
  }
  if (!options.command) throw new Error(`Usage: custgrav models ${COMMANDS.join('|')} [options]`);
  if (!COMMANDS.includes(options.command))
    throw new Error(`Unknown command: ${options.command}. Use ${COMMANDS.join(', ')}.`);
  if (options.authMode !== undefined && !['api-key', 'codex-local'].includes(options.authMode))
    throw new Error('--auth-mode must be "api-key" or "codex-local".');
  if (options.command === 'roles') {
    options.rolesAction = options.rolesAction || 'show';
    if (!ROLES_ACTIONS.includes(options.rolesAction)) {
      throw new Error(`Unknown roles subcommand: ${options.rolesAction}. Use ${ROLES_ACTIONS.join(', ')}.`);
    }
    if (options.rolesAction === 'model' && (!options.rolesModelName || options.rolesModelValue === undefined)) {
      throw new Error(
        'Usage: custgrav models roles model <model-name> <none|orchestrator|executor|orchestrator,executor>',
      );
    }
    if (options.fallbackSynthesis !== undefined && !['auto', 'never'].includes(options.fallbackSynthesis)) {
      throw new Error('--fallback must be "auto" or "never".');
    }
    if (options.mode !== undefined && !['merge', 'replace'].includes(options.mode)) {
      throw new Error('--mode must be "merge" or "replace".');
    }
    if (options.customPlacement !== undefined && !['append', 'prepend'].includes(options.customPlacement)) {
      throw new Error('--placement must be "append" or "prepend".');
    }
    if (options.roleIdMode !== undefined && !['exact', 'group', 'both'].includes(options.roleIdMode)) {
      throw new Error('--role-id-mode must be "exact", "group", or "both".');
    }
  }
  const hasRolesSetFlags = [
    options.fallbackSynthesis,
    options.mode,
    options.customPlacement,
    options.filterByUpstreamCatalog,
    options.roleIdMode,
    options.nativeOrchestrators,
    options.nativeExecutors,
    options.pinnedOrchestrators,
    options.pinnedExecutors,
    options.excludeOrchestrators,
    options.excludeExecutors,
    options.swarmDefaultWorkerModel,
    options.swarmModels,
    options.includeCustomInSwarmSuggestedModels,
  ].some((value) => value !== undefined);
  if (hasRolesSetFlags && (options.command !== 'roles' || options.rolesAction !== 'set')) {
    throw new Error('Roles configuration flags are only valid with `custgrav models roles set`.');
  }
  validateSwarmFlags(options);
  return options;
}

function loadDefaultDeps() {
  const require = createRequire(import.meta.url);
  const dist = path.join(repoRoot, 'packages', 'runtime', 'dist');
  try {
    return {
      createModelManager: require(path.join(dist, 'catalog/model-management.js')).createModelManager,
      createModelActions: require(path.join(dist, 'catalog/model-actions.js')).createModelActions,
      updateOrchestratorRolesConfigAsync: require(path.join(dist, 'vault/model-store.js'))
        .updateOrchestratorRolesConfigAsync,
      codec: require(path.join(dist, 'vault/crypto-store.js')),
    };
  } catch (error) {
    throw new Error(
      `The compiled runtime is unavailable (${error.message}). Run \`npm run build\` in the repository first.`,
    );
  }
}

function resolveDeps(deps = {}) {
  if (deps.createModelManager && deps.codec) return deps;
  return { ...loadDefaultDeps(), ...deps };
}

function safeModelName(provider, modelId) {
  const cleaned = String(modelId)
    .trim()
    .replace(/[^a-zA-Z0-9._/-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `models/${provider}-${cleaned || 'model'}`;
}

function resolveApiKey(options) {
  if (!options.apiKeyEnv) return '';
  const value = process.env[options.apiKeyEnv];
  if (value === undefined) throw new Error(`Environment variable ${options.apiKeyEnv} is not set.`);
  return value;
}

function resolveProviderTarget(options) {
  const authMode = options.authMode || (options.provider === 'openai-codex' ? 'codex-local' : undefined);
  const apiUrl =
    options.apiUrl ||
    (authMode === 'codex-local' ? DEFAULT_PROVIDER_URLS['openai-codex'] : defaultApiUrl(options.provider));
  if (!apiUrl) throw new Error(`--api-url is required for provider ${options.provider}.`);
  const apiFormat = options.apiFormat || (authMode === 'codex-local' ? 'openai-responses' : undefined);
  return { authMode, apiUrl, apiFormat };
}

function addModel(manager, options) {
  if (!options.provider) throw new Error('--provider is required for add.');
  if (!options.model) throw new Error('--model is required for add.');
  const { authMode, apiUrl, apiFormat } = resolveProviderTarget(options);
  const model = {
    name: options.name
      ? options.name.startsWith('models/')
        ? options.name
        : `models/${options.name}`
      : safeModelName(options.provider, options.model),
    provider: options.provider,
    apiUrl,
    externalModelName: options.model,
    apiKey: resolveApiKey(options),
    enabled: true,
  };
  if (apiFormat) model.apiFormat = apiFormat;
  if (authMode) model.authMode = authMode;
  if (options.displayName) model.displayName = options.displayName;
  if (options.reasoningEffort) model.reasoningEffort = options.reasoningEffort;
  if (Array.isArray(options.nativeRoles) && options.nativeRoles.length > 0) {
    model.nativeRoles = [...options.nativeRoles];
  }
  const result = manager.saveModel(model);
  return {
    success: result?.success !== false,
    name: model.name,
    provider: model.provider,
    externalModelName: model.externalModelName,
    apiFormat: model.apiFormat || null,
    ...(model.authMode ? { authMode: model.authMode } : {}),
    ...(model.nativeRoles ? { nativeRoles: model.nativeRoles } : {}),
  };
}

async function detectLocal(manager, options) {
  const discovered = await manager.discoverLocal();
  const servers = Array.isArray(discovered?.servers) ? discovered.servers : [];
  const added = [];
  if (options.add) {
    const existing = new Set((manager.store.list() || []).map((model) => model.name));
    for (const server of servers) {
      for (const model of Array.isArray(server?.models) ? server.models : []) {
        if (!model?.id) continue;
        const name = safeModelName(server.provider || 'custom', model.id);
        if (existing.has(name)) continue;
        manager.saveModel({
          name,
          provider: server.provider || 'custom',
          apiUrl: server.apiUrl,
          apiFormat: 'openai',
          apiKey: '',
          externalModelName: model.id,
          displayName: model.displayName || model.id,
          enabled: true,
          ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}),
          ...(model.maxOutputTokens ? { maxOutputTokens: model.maxOutputTokens } : {}),
          ...(model.supportsVision !== undefined ? { supportsVision: model.supportsVision } : {}),
          ...(model.supportsThinking !== undefined ? { supportsThinking: model.supportsThinking } : {}),
        });
        existing.add(name);
        added.push(name);
      }
    }
  }
  return { success: true, servers: sanitizeSecrets(servers), added };
}

async function testTools(manager, options) {
  let probe;
  if (options.name) {
    probe = { name: options.name.startsWith('models/') ? options.name : `models/${options.name}` };
  } else {
    if (!options.provider) throw new Error('Provide --name or --provider/--model for test-tools.');
    if (!options.model) throw new Error('--model is required with --provider for test-tools.');
    const { authMode, apiUrl, apiFormat } = resolveProviderTarget(options);
    probe = {
      provider: options.provider,
      apiUrl,
      externalModelName: options.model,
      apiKey: resolveApiKey(options),
    };
    if (apiFormat) probe.apiFormat = apiFormat;
    if (authMode) probe.authMode = authMode;
  }
  if (options.stream) probe.stream = true;
  probe.roundTrip = options.roundTrip !== false;
  const result = await manager.testTools(probe);
  return sanitizeSecrets(result);
}

function applyRolePairPatch(currentPair, orchestratorsPatch, executorsPatch, dropEmpty) {
  const next = {
    ...(currentPair?.orchestrators !== undefined ? { orchestrators: [...currentPair.orchestrators] } : {}),
    ...(currentPair?.executors !== undefined ? { executors: [...currentPair.executors] } : {}),
  };
  if (orchestratorsPatch === null) delete next.orchestrators;
  else if (orchestratorsPatch !== undefined) next.orchestrators = [...orchestratorsPatch];
  if (executorsPatch === null) delete next.executors;
  else if (executorsPatch !== undefined) next.executors = [...executorsPatch];
  if (dropEmpty) {
    if (Array.isArray(next.orchestrators) && next.orchestrators.length === 0) delete next.orchestrators;
    if (Array.isArray(next.executors) && next.executors.length === 0) delete next.executors;
  }
  return next.orchestrators !== undefined || next.executors !== undefined ? next : undefined;
}

const inMemoryRolesQueues = new Map();

function runSerializedInMemoryRolesSet(key, task) {
  const previous = inMemoryRolesQueues.get(key) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(() => task());
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  inMemoryRolesQueues.set(key, tail);
  void tail.finally(() => {
    if (inMemoryRolesQueues.get(key) === tail) inMemoryRolesQueues.delete(key);
  });
  return run;
}

function buildRolesConfigFromPatch(base, options) {
  validateSwarmFlags(options);
  const next = {
    schemaVersion: 1,
    fallbackSynthesis: options.fallbackSynthesis ?? base.fallbackSynthesis,
    mode: options.mode ?? base.mode,
    customPlacement: options.customPlacement ?? base.customPlacement,
    filterByUpstreamCatalog:
      options.filterByUpstreamCatalog !== undefined ? options.filterByUpstreamCatalog : base.filterByUpstreamCatalog,
    roleIdMode: options.roleIdMode ?? base.roleIdMode,
  };
  const nativeSeeds = applyRolePairPatch(base.nativeSeeds, options.nativeOrchestrators, options.nativeExecutors, false);
  const pinned = applyRolePairPatch(base.pinned, options.pinnedOrchestrators, options.pinnedExecutors, true);
  const exclude = applyRolePairPatch(base.exclude, options.excludeOrchestrators, options.excludeExecutors, true);
  if (nativeSeeds) next.nativeSeeds = nativeSeeds;
  if (pinned) next.pinned = pinned;
  if (exclude) next.exclude = exclude;
  const swarmDefaultWorkerModel =
    options.swarmDefaultWorkerModel === null
      ? undefined
      : options.swarmDefaultWorkerModel !== undefined
        ? options.swarmDefaultWorkerModel
        : base.swarmDefaultWorkerModel;
  const clearSwarm =
    options.includeCustomInSwarmSuggestedModels === false ||
    options.swarmModels === null ||
    (Array.isArray(options.swarmModels) && options.swarmModels.length === 0);
  const includeSwarm =
    !clearSwarm &&
    (options.swarmModels !== undefined ||
      options.includeCustomInSwarmSuggestedModels === true ||
      base.includeCustomInSwarmSuggestedModels === true);
  const selected =
    options.swarmModels === 'all'
      ? undefined
      : Array.isArray(options.swarmModels)
        ? options.swarmModels
        : base.swarmSuggestedModels;
  if (swarmDefaultWorkerModel) next.swarmDefaultWorkerModel = swarmDefaultWorkerModel;
  if (includeSwarm) {
    next.includeCustomInSwarmSuggestedModels = true;
    if (Array.isArray(selected) && selected.length) next.swarmSuggestedModels = [...selected];
  }
  return next;
}

async function runRolesCommand(manager, options, resolvedDeps, dataDir) {
  const defaultDeps = resolvedDeps.createModelActions ? null : loadDefaultDeps();
  const createActions = resolvedDeps.createModelActions || defaultDeps.createModelActions;
  const actions = createActions(manager);
  const action = options.rolesAction || 'show';

  if (action === 'show') {
    const payload = await actions['storage:get-orchestrator-roles-config']();
    return { success: true, action: 'show', ...payload };
  }
  if (action === 'reset') {
    const payload = await actions['storage:reset-orchestrator-roles-config']();
    return { success: true, action: 'reset', ...payload };
  }
  if (action === 'set') {
    const updateLocked =
      resolvedDeps.updateOrchestratorRolesConfigAsync ||
      (!resolvedDeps.createModelActions ? defaultDeps?.updateOrchestratorRolesConfigAsync : undefined);
    if (typeof updateLocked === 'function') {
      const savedConfig = await updateLocked(dataDir, (current) => buildRolesConfigFromPatch(current || {}, options));
      const payload = await actions['storage:get-orchestrator-roles-config']();
      if (isDeepStrictEqual(payload.config, savedConfig))
        return { success: true, action: 'set', ...payload, config: savedConfig };
      return { success: true, action: 'set', config: savedConfig };
    }
    return runSerializedInMemoryRolesSet(dataDir, async () => {
      const current = await actions['storage:get-orchestrator-roles-config']();
      const next = buildRolesConfigFromPatch(current.config || {}, options);
      const saved = await actions['storage:save-orchestrator-roles-config'](next);
      return { success: true, action: 'set', ...saved };
    });
  }
  if (action === 'model') {
    const rawName = options.rolesModelName;
    const rolesValue = Array.isArray(options.rolesModelValue) ? [...options.rolesModelValue] : [];
    let updatedModel;
    if (typeof manager.store?.setModelNativeRolesAsync === 'function') {
      updatedModel = await manager.store.setModelNativeRolesAsync(rawName, rolesValue);
    } else if (typeof manager.store?.setModelNativeRoles === 'function') {
      updatedModel = manager.store.setModelNativeRoles(rawName, rolesValue);
    } else {
      const normalizedName = rawName.startsWith('models/') ? rawName : `models/${rawName}`;
      const existing = (manager.store.list() || []).find(
        (model) => model.name === rawName || model.name === normalizedName,
      );
      if (!existing) throw new Error(`Saved model not found: ${rawName}`);
      const updated = { ...existing, nativeRoles: rolesValue };
      if (typeof manager.saveModelAsync === 'function') await manager.saveModelAsync(updated);
      else manager.saveModel(updated);
      updatedModel = existing;
    }
    const payload = await actions['storage:get-orchestrator-roles-config']();
    return {
      success: true,
      action: 'model',
      name: updatedModel.name,
      nativeRoles: rolesValue,
      ...payload,
    };
  }
  throw new Error(`Unknown roles subcommand: ${action}`);
}

export async function runModelsCli(options, deps) {
  if (options?.apiKey !== undefined) throw new Error(API_KEY_FLAG_ERROR);
  const parsed = options?.command ? options : parseModelsCliArgs(options?.args || []);
  if (parsed.swarmModels !== undefined && (parsed.command !== 'roles' || parsed.rolesAction !== 'set')) {
    throw new Error('Roles configuration flags are only valid with `custgrav models roles set`.');
  }
  const resolved = resolveDeps(deps);
  const dataDir = path.resolve(
    parsed.dataDir || process.env.AGY_MODEL_STUDIO_DATA_DIR || path.join(os.homedir(), '.gemini', 'antigravity'),
  );
  resolved.codec.configureCredentialDirectory?.(dataDir);
  const manager = resolved.createModelManager(dataDir, resolved.codec, async () => {});
  if (parsed.command === 'list') {
    return { success: true, models: sanitizeSecrets(manager.store.list()) };
  }
  if (parsed.command === 'detect-local') return detectLocal(manager, parsed);
  if (parsed.command === 'add') return addModel(manager, parsed);
  if (parsed.command === 'roles') return runRolesCommand(manager, parsed, resolved, dataDir);
  return testTools(manager, parsed);
}

function formatRoleBadge(nativeRoles) {
  if (!Array.isArray(nativeRoles) || nativeRoles.length === 0) return '';
  const labels = nativeRoles.map((role) =>
    role === 'orchestrator' ? 'Orchestrator' : role === 'executor' ? 'Executor' : role,
  );
  return ` [${labels.join(', ')}]`;
}

export function humanOutput(command, result) {
  if (command === 'list') {
    const models = result.models || [];
    return models.length
      ? models
          .map(
            (model) =>
              `${model.name} (${model.provider}${model.enabled === false ? ', disabled' : ''})${formatRoleBadge(model.nativeRoles)}`,
          )
          .join('\n')
      : 'No saved models.';
  }
  if (command === 'detect-local') {
    const lines = (result.servers || []).map(
      (server) => `${server.provider}: ${server.apiUrl} (${(server.models || []).length} models)`,
    );
    if (result.added?.length) lines.push(`Added: ${result.added.join(', ')}`);
    return lines.length ? lines.join('\n') : 'No local model servers detected.';
  }
  if (command === 'add') return `Saved ${result.name}.`;
  if (command === 'roles') {
    const cfg = result.config || {};
    const eff = result.effectiveRoles || { orchestrators: [], executors: [] };
    const lines = [];
    if (result.action === 'model') {
      lines.push(
        `Updated ${result.name} nativeRoles: ${result.nativeRoles?.length ? result.nativeRoles.join(', ') : 'none'}`,
      );
    }
    lines.push(
      `Orchestrator roles (${result.configSource || 'default'}): fallback=${cfg.fallbackSynthesis}, mode=${cfg.mode}, placement=${cfg.customPlacement}, filterCatalog=${cfg.filterByUpstreamCatalog}, roleIdMode=${cfg.roleIdMode}`,
    );
    lines.push(`Effective orchestrators: ${(eff.orchestrators || []).join(', ') || '(none)'}`);
    lines.push(`Effective executors: ${(eff.executors || []).join(', ') || '(none)'}`);
    lines.push(
      `Swarm defaults (opt-in): defaultWorker=${cfg.swarmDefaultWorkerModel || '(inherit)'}, includeSuggested=${cfg.includeCustomInSwarmSuggestedModels === true}, mode=${cfg.includeCustomInSwarmSuggestedModels !== true ? 'off' : cfg.swarmSuggestedModels?.length ? 'selected' : 'all'}${cfg.swarmSuggestedModels?.length ? `, models=${cfg.swarmSuggestedModels.join(', ')}` : ''}`,
    );
    return lines.join('\n');
  }
  return result?.success === false
    ? `Tool probe failed: ${result.error || 'unknown error'}`
    : `Tool probe succeeded${result?.toolName ? ` (${result.toolName})` : ''}.`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseModelsCliArgs(process.argv.slice(2));
    if (options.help) {
      console.log(MODELS_HELP_TEXT);
    } else {
      const result = await runModelsCli(options);
      console.log(options.json ? JSON.stringify(result, null, 2) : humanOutput(options.command, result));
      process.exitCode = result?.success === false ? 1 : 0;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
