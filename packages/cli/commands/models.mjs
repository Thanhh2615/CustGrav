#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const API_KEY_FLAG_ERROR =
  'Security: the --api-key flag is not accepted because raw keys leak into shell history and logs. Use --api-key-env <ENV_VAR> instead.';
const DEFAULT_PROVIDER_URLS = {
  openai: 'https://api.openai.com/v1',
  'openai-responses': 'https://api.openai.com/v1',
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
const COMMANDS = ['list', 'detect-local', 'add', 'test-tools'];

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
    apiUrl: undefined,
    apiKeyEnv: undefined,
    name: undefined,
    displayName: undefined,
    reasoningEffort: undefined,
  };
  let commandSet = false;
  const valueFlags = {
    '--data-dir': 'dataDir',
    '--provider': 'provider',
    '--model': 'model',
    '--api-format': 'apiFormat',
    '--api-url': 'apiUrl',
    '--api-key-env': 'apiKeyEnv',
    '--name': 'name',
    '--display-name': 'displayName',
    '--reasoning-effort': 'reasoningEffort',
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--api-key' || arg.startsWith('--api-key=')) throw new Error(API_KEY_FLAG_ERROR);
    if (arg === '--json') options.json = true;
    else if (arg === '--add') options.add = true;
    else if (arg === '--stream') options.stream = true;
    else if (arg === '--no-round-trip') options.roundTrip = false;
    else if (valueFlags[arg]) {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Missing value for ${arg}`);
      const value = args[++i];
      options[valueFlags[arg]] = arg === '--data-dir' ? path.resolve(value) : value;
    } else if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`);
    else if (!commandSet) {
      options.command = arg;
      commandSet = true;
    } else throw new Error(`Unexpected argument: ${arg}`);
  }
  if (!options.command) throw new Error(`Usage: models-cli ${COMMANDS.join('|')} [options]`);
  if (!COMMANDS.includes(options.command))
    throw new Error(`Unknown command: ${options.command}. Use ${COMMANDS.join(', ')}.`);
  return options;
}

function loadDefaultDeps() {
  const require = createRequire(import.meta.url);
  const dist = path.join(repoRoot, 'packages', 'runtime', 'dist');
  try {
    return {
      createModelManager: require(path.join(dist, 'catalog/model-management.js')).createModelManager,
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
  if (value === undefined)
    throw new Error(`Environment variable ${options.apiKeyEnv} is not set.`);
  return value;
}

function addModel(manager, options) {
  if (!options.provider) throw new Error('--provider is required for add.');
  if (!options.model) throw new Error('--model is required for add.');
  const apiUrl = options.apiUrl || defaultApiUrl(options.provider);
  if (!apiUrl) throw new Error(`--api-url is required for provider ${options.provider}.`);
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
  if (options.apiFormat) model.apiFormat = options.apiFormat;
  if (options.displayName) model.displayName = options.displayName;
  if (options.reasoningEffort) model.reasoningEffort = options.reasoningEffort;
  const result = manager.saveModel(model);
  return {
    success: result?.success !== false,
    name: model.name,
    provider: model.provider,
    externalModelName: model.externalModelName,
    apiFormat: model.apiFormat || null,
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
    const apiUrl = options.apiUrl || defaultApiUrl(options.provider);
    if (!apiUrl) throw new Error(`--api-url is required for provider ${options.provider}.`);
    probe = {
      provider: options.provider,
      apiUrl,
      externalModelName: options.model,
      apiKey: resolveApiKey(options),
    };
    if (options.apiFormat) probe.apiFormat = options.apiFormat;
  }
  if (options.stream) probe.stream = true;
  probe.roundTrip = options.roundTrip !== false;
  const result = await manager.testTools(probe);
  return sanitizeSecrets(result);
}

export async function runModelsCli(options, deps) {
  if (options?.apiKey !== undefined) throw new Error(API_KEY_FLAG_ERROR);
  const parsed = options?.command ? options : parseModelsCliArgs(options?.args || []);
  const resolved = resolveDeps(deps);
  const dataDir = path.resolve(
    parsed.dataDir ||
      process.env.AGY_MODEL_STUDIO_DATA_DIR ||
      path.join(os.homedir(), '.gemini', 'antigravity'),
  );
  resolved.codec.configureCredentialDirectory?.(dataDir);
  const manager = resolved.createModelManager(dataDir, resolved.codec, async () => {});
  if (parsed.command === 'list') {
    return { success: true, models: sanitizeSecrets(manager.store.list()) };
  }
  if (parsed.command === 'detect-local') return detectLocal(manager, parsed);
  if (parsed.command === 'add') return addModel(manager, parsed);
  return testTools(manager, parsed);
}

function humanOutput(command, result) {
  if (command === 'list') {
    const models = result.models || [];
    return models.length
      ? models
          .map(
            (model) =>
              `${model.name} (${model.provider}${model.enabled === false ? ', disabled' : ''})`,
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
  return result?.success === false
    ? `Tool probe failed: ${result.error || 'unknown error'}`
    : `Tool probe succeeded${result?.toolName ? ` (${result.toolName})` : ''}.`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseModelsCliArgs(process.argv.slice(2));
    const result = await runModelsCli(options);
    console.log(
      options.json ? JSON.stringify(result, null, 2) : humanOutput(options.command, result),
    );
    process.exitCode = result?.success === false ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
