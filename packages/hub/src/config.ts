import fs from 'fs';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { logger } from './logger.js';
import { initializeConfig } from './storage/settings.js';
import { dataFile, writeFileAtomic } from './storage/data-paths.js';
import { hasForbiddenKey, isForbiddenKey, isPlainObject, validateProviderBaseUrl } from './support.js';
import type { ProviderConfig, ProviderId } from './adapter.js';
import type { LocalProviderInfo } from './providers/local-discovery.js';
import { getProviderApiKey, getProviderDefinition } from './providers/provider-catalog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Migrate config to user home and use that path
const ENV_PATH = initializeConfig();

dotenv.config({ path: ENV_PATH, quiet: true });

const MODELS_JSON_PATH = dataFile('models.json');

function readCompactionSettings(): {
  compactionEnabled: boolean;
  compactionThreshold: number;
  compactionModel: string;
  compactionTailTurns: number;
} {
  const defaults = { compactionEnabled: false, compactionThreshold: 0.8, compactionModel: '', compactionTailTurns: 2 };
  try {
    if (fs.existsSync(MODELS_JSON_PATH)) {
      const raw = fs.readFileSync(MODELS_JSON_PATH, 'utf-8');
      const file = JSON.parse(raw);
      return {
        compactionEnabled:
          typeof file._compaction_enabled === 'boolean' ? file._compaction_enabled : defaults.compactionEnabled,
        compactionThreshold:
          typeof file._compaction_threshold === 'number' ? file._compaction_threshold : defaults.compactionThreshold,
        compactionModel: typeof file._compaction_model === 'string' ? file._compaction_model : defaults.compactionModel,
        compactionTailTurns:
          typeof file._compaction_tail_turns === 'number' ? file._compaction_tail_turns : defaults.compactionTailTurns,
      };
    }
  } catch {
    /* use defaults */
  }
  return defaults;
}

const VALID_CONTEXT_STRIP_MODES = ['passthrough', 'strip', 'lite'];

function validateContextStripMode(value: string): 'strip' | 'passthrough' | 'lite' {
  if (VALID_CONTEXT_STRIP_MODES.includes(value)) {
    return value as 'strip' | 'passthrough' | 'lite';
  }
  logger.warn(`Invalid CONTEXT_STRIP_MODE '${value}', defaulting to 'passthrough'`);
  return 'passthrough';
}

export type Provider = ProviderId;

function parsePriority(): ProviderId[] {
  const raw = (process.env.PROVIDER_PRIORITY || 'openrouter,nvidia')
    .split(',')
    .map((s) => s.trim().toLowerCase() as ProviderId);
  return raw.length > 0 ? raw : ['openrouter', 'nvidia'];
}

export function buildProviders(priority: ProviderId[], localConfigs?: ProviderConfig[]): ProviderConfig[] {
  const fromPriority: ProviderConfig[] = priority.map((id, idx) => {
    const definition = getProviderDefinition(id);
    const envKey = id.toUpperCase().replace(/-/g, '_');
    const apiKey = definition ? getProviderApiKey(definition) : process.env[`${envKey}_API_KEY`];
    const baseUrlEnv = definition?.baseUrlEnv || `${envKey}_BASE_URL`;
    return {
      id,
      priority: idx,
      apiKey: apiKey || undefined,
      baseUrl: process.env[baseUrlEnv] || undefined,
      enabled: !!apiKey || ['ollama', 'vllm', 'lmstudio'].includes(id) || !!process.env[baseUrlEnv],
    };
  });
  if (!localConfigs || localConfigs.length === 0) return fromPriority;
  const localIds = new Set(localConfigs.map((c) => c.id));
  const merged = fromPriority.filter((c) => !localIds.has(c.id));
  const startPriority = merged.length;
  merged.push(...localConfigs.map((c, i) => ({ ...c, priority: startPriority + i })));
  return merged;
}

function parseEnvFile(): void {
  try {
    const raw = fs.readFileSync(ENV_PATH, 'utf-8');
    const parsed = dotenv.parse(raw);
    if (
      !parsed.DASHBOARD_USER ||
      (parsed.DASHBOARD_PASSWORD || '').length < 16 ||
      (parsed.AG_GATEWAY_TOKEN || '').length < 16
    )
      throw new Error('Refusing to reload invalid gateway credentials');
    Object.assign(process.env, parsed);
  } catch {
    /* ignore */
  }
}

const MAX_LOCAL_PROVIDERS = 50;
const MAX_LOCAL_MODELS = 500;
const LOCAL_PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ALLOWED_LOCAL_PROVIDER_KEYS = new Set(['id', 'label', 'baseUrl', 'online', 'models', 'capabilities', 'error']);
const ALLOWED_CAPABILITY_KEYS = new Set([
  'supportsTools',
  'supportsStreaming',
  'supportsReasoning',
  'supportsSystemMessages',
]);

export function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function validateLocalProviders(raw: unknown): LocalProviderInfo[] {
  if (!Array.isArray(raw)) {
    throw new Error('providers must be an array');
  }
  if (raw.length > MAX_LOCAL_PROVIDERS) {
    throw new Error(`providers exceeds maximum limit (${MAX_LOCAL_PROVIDERS})`);
  }
  const validated: LocalProviderInfo[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isPlainObject(item) || hasForbiddenKey(item)) {
      throw new Error(`providers[${i}] must be a plain object without forbidden keys`);
    }
    for (const key of Object.keys(item)) {
      if (!ALLOWED_LOCAL_PROVIDER_KEYS.has(key)) {
        throw new Error(`Unsupported field "${key}" in providers[${i}]`);
      }
    }
    if (typeof item.id !== 'string' || !LOCAL_PROVIDER_ID_RE.test(item.id) || isForbiddenKey(item.id)) {
      throw new Error(`providers[${i}].id must be a valid lowercase provider identifier`);
    }
    if (item.label !== undefined && (typeof item.label !== 'string' || item.label.length > 128)) {
      throw new Error(`providers[${i}].label must be a string up to 128 characters`);
    }
    if (typeof item.online !== 'boolean') {
      throw new Error(`providers[${i}].online must be a boolean`);
    }
    if (typeof item.baseUrl !== 'string' || !item.baseUrl.trim() || item.baseUrl.length > 512) {
      throw new Error(`providers[${i}].baseUrl must be a non-empty URL string`);
    }
    const parsedUrl = validateProviderBaseUrl(item.baseUrl.trim(), `providers[${i}].baseUrl`);
    if (!Array.isArray(item.models) || item.models.length > MAX_LOCAL_MODELS) {
      throw new Error(`providers[${i}].models must be an array of at most ${MAX_LOCAL_MODELS} strings`);
    }
    const models: string[] = [];
    for (let j = 0; j < item.models.length; j++) {
      const m = item.models[j];
      if (
        typeof m !== 'string' ||
        !m.trim() ||
        m.length > 256 ||
        /[\x00-\x1f\x7f]/.test(m) ||
        isForbiddenKey(m.trim())
      ) {
        throw new Error(`providers[${i}].models[${j}] must be a valid model string`);
      }
      models.push(m.trim());
    }
    let capabilities = {
      supportsTools: false,
      supportsStreaming: true,
      supportsReasoning: false,
      supportsSystemMessages: true,
    };
    if (item.capabilities !== undefined) {
      if (!isPlainObject(item.capabilities) || hasForbiddenKey(item.capabilities)) {
        throw new Error(`providers[${i}].capabilities must be a plain object`);
      }
      for (const ck of Object.keys(item.capabilities)) {
        if (!ALLOWED_CAPABILITY_KEYS.has(ck) || typeof item.capabilities[ck] !== 'boolean') {
          throw new Error(`Invalid capability "${ck}" in providers[${i}]`);
        }
      }
      capabilities = {
        supportsTools: item.capabilities.supportsTools === true,
        supportsStreaming: item.capabilities.supportsStreaming !== false,
        supportsReasoning: item.capabilities.supportsReasoning === true,
        supportsSystemMessages: item.capabilities.supportsSystemMessages !== false,
      };
    }
    if (item.error !== undefined && (typeof item.error !== 'string' || item.error.length > 256)) {
      throw new Error(`providers[${i}].error must be a string up to 256 characters`);
    }
    validated.push({
      id: item.id,
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : item.id,
      baseUrl: parsedUrl.toString().replace(/\/$/, ''),
      online: item.online,
      models,
      capabilities,
      ...(typeof item.error === 'string' ? { error: item.error } : {}),
    });
  }
  return validated;
}

function createConfig() {
  let localProviders: ProviderConfig[] = [];
  try {
    const loaded: unknown = JSON.parse(fs.readFileSync(dataFile('local-providers.json'), 'utf8'));
    if (Array.isArray(loaded)) localProviders = loaded as ProviderConfig[];
  } catch {
    /* no applied discovery yet */
  }

  return {
    legacyProvider: (process.env.PROVIDER || parsePriority()[0] || 'openrouter') as Provider,
    nvidiaApiKey: process.env.NVIDIA_API_KEY || '',
    nvidiaBaseUrl: process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1',
    openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
    openrouterBaseUrl: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
    proxyPort: parseBoundedInt(process.env.PROXY_PORT, 51000, 0, 65535),
    apiPort: parseBoundedInt(process.env.API_PORT, 51001, 0, 65535),
    logLevel: process.env.LOG_LEVEL || 'info',
    retries: parseBoundedInt(process.env.PROXY_RETRIES, 2, 0, 50),
    backoffMs: parseBoundedInt(process.env.PROXY_BACKOFF_MS, 1000, 0, 300_000),
    requestTimeoutMs: parseBoundedInt(process.env.REQUEST_TIMEOUT_MS, 300000, 1000, 3_600_000),
    rateLimitGlobal: parseBoundedInt(process.env.RATE_LIMIT_GLOBAL, 0, 0, 1_000_000),
    rateLimitProvider: parseBoundedInt(process.env.RATE_LIMIT_PROVIDER, 0, 0, 1_000_000),
    rateLimitWindow: parseBoundedInt(process.env.RATE_LIMIT_WINDOW_MS, 60000, 1000, 86_400_000),
    dashboardUser: process.env.DASHBOARD_USER || '',
    dashboardPassword: process.env.DASHBOARD_PASSWORD || '',
    failoverWebhookUrl: process.env.FAILOVER_WEBHOOK_URL || '',
    contextStripMode: validateContextStripMode(process.env.CONTEXT_STRIP_MODE || 'passthrough'),
    ...readCompactionSettings(),
    providerPriority: parsePriority(),
    providers: buildProviders(parsePriority(), localProviders),
    get localProviders(): ProviderConfig[] {
      return localProviders;
    },
    setLocalProviders(discovered: unknown): void {
      const safe = validateLocalProviders(discovered);
      const nextLocal = safe
        .filter((p) => p.online)
        .map((p) => {
          const modelsMap: Record<string, string> = {};
          for (const m of p.models) modelsMap[m] = m;
          return {
            id: p.id,
            priority: 999,
            apiKey: '',
            baseUrl: p.baseUrl,
            enabled: true,
            models: modelsMap,
          } as ProviderConfig;
        });
      writeFileAtomic(dataFile('local-providers.json'), JSON.stringify(nextLocal, null, 2), 0o600);
      localProviders = nextLocal;
      this.providers = buildProviders(this.providerPriority, localProviders);
    },
    get isConfigured(): boolean {
      return this.providers.some((p: ProviderConfig) => {
        if (!p.apiKey)
          return ['ollama', 'vllm', 'lmstudio'].includes(p.id) || (!!p.baseUrl && /^(http|https):/.test(p.baseUrl));
        const key = p.apiKey.trim();
        if (key.length < 10) return false;
        // Filter out placeholder values from .env.example
        if (/\.\.\.$/.test(key)) return false;
        return true;
      });
    },
    get provider(): string {
      return this.legacyProvider;
    },
    get baseUrl(): string {
      const current = this.providers.find((p) => p.id === this.legacyProvider);
      return current?.baseUrl || getProviderDefinition(this.legacyProvider)?.baseUrl || '';
    },
    get apiKey(): string {
      return this.providers.find((p) => p.id === this.legacyProvider)?.apiKey || '';
    },
    reload(): void {
      parseEnvFile();
      this.legacyProvider = (process.env.PROVIDER || parsePriority()[0] || 'openrouter') as Provider;
      this.nvidiaApiKey = process.env.NVIDIA_API_KEY || '';
      this.nvidiaBaseUrl = process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1';
      this.openrouterApiKey = process.env.OPENROUTER_API_KEY || '';
      this.openrouterBaseUrl = process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1';
      this.proxyPort = parseBoundedInt(process.env.PROXY_PORT, 51000, 0, 65535);
      this.apiPort = parseBoundedInt(process.env.API_PORT, 51001, 0, 65535);
      this.logLevel = process.env.LOG_LEVEL || 'info';
      this.retries = parseBoundedInt(process.env.PROXY_RETRIES, 2, 0, 50);
      this.backoffMs = parseBoundedInt(process.env.PROXY_BACKOFF_MS, 1000, 0, 300_000);
      this.requestTimeoutMs = parseBoundedInt(process.env.REQUEST_TIMEOUT_MS, 300000, 1000, 3_600_000);
      this.rateLimitGlobal = parseBoundedInt(process.env.RATE_LIMIT_GLOBAL, 0, 0, 1_000_000);
      this.rateLimitProvider = parseBoundedInt(process.env.RATE_LIMIT_PROVIDER, 0, 0, 1_000_000);
      this.rateLimitWindow = parseBoundedInt(process.env.RATE_LIMIT_WINDOW_MS, 60000, 1000, 86_400_000);
      this.dashboardUser = process.env.DASHBOARD_USER || '';
      this.dashboardPassword = process.env.DASHBOARD_PASSWORD || '';
      this.failoverWebhookUrl = process.env.FAILOVER_WEBHOOK_URL || '';
      this.contextStripMode = validateContextStripMode(process.env.CONTEXT_STRIP_MODE || 'passthrough');
      Object.assign(this, readCompactionSettings());
      this.providerPriority = parsePriority();
      this.providers = buildProviders(this.providerPriority, localProviders);
    },
  };
}

export const config = createConfig();
