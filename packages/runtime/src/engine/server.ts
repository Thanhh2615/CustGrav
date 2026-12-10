/**
 * Antigravity Local Proxy Server.
 * Routes requests to Google, OpenAI, Anthropic, Ollama, and custom provider endpoints.
 * Intercepts model lists to inject user-defined custom models.
 */

import * as http from 'http';
import * as https from 'https';
import * as fs from 'fs';
import * as path from 'path';
import log from 'electron-log';

// ─── Types ────────────────────────────────────────────────────────────────

type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
export type { ModelAuthMode } from '../fleet/codex-auth';
export type BackgroundGuardEffort = 'minimal' | 'low' | 'medium';

export interface BackgroundGuardOptions {
  enabled: boolean;
  effort?: BackgroundGuardEffort;
  maxApproxTokens?: number;
}

export interface CustomModel {
  name: string;
  displayName: string;
  description: string;
  provider: string;
  apiKey: string;
  apiUrl: string;
  externalModelName: string;
  allowUnauthorized?: boolean;
  encrypted?: boolean;
  _slug?: string;
  timeout?: number;
  maxRetries?: number;
  enabled?: boolean;
  nativeRoles?: import('./model-catalog').NativeModelRole[];
  apiFormat?: import('../catalog/providers').ApiFormat;
  authMode?: import('../fleet/codex-auth').ModelAuthMode;
  fallbackModels?: string[];
  reasoningEffort?: ReasoningEffort;
  defaultReasoningEffort?: ReasoningEffort;
  supportedReasoningEfforts?: ReasoningEffort[];
  compactionReasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  compactionThresholdPercent?: number;
  backgroundGuard?: BackgroundGuardOptions;
  thinkingBudget?: number;
  maxOutputTokens?: number;
  contextWindow?: number;
  idleTimeout?: number;
  retryBudgetMs?: number;
  circuitBreaker?: import('./circuit-breaker').CircuitBreakerOptions;
  customHeaders?: Record<string, string>;
  encryptedHeaders?: boolean;
  extraBody?: Record<string, unknown>;
  /** Extra instructions appended after Antigravity's own system instruction for this model. */
  systemPrompt?: string;
  rawUrl?: boolean;
  gateway?: boolean;
  supportsVision?: boolean;
  supportsThinking?: boolean;
  supportsPdf?: boolean;
  anthropicBetas?: string[];
  anthropicCacheTtl?: '5m' | '1h';
  googleProject?: string;
  googleAccounts?: import('../fleet/google-accounts').GoogleAccount[];
  googlePool?: import('../fleet/google-accounts').GooglePoolOptions;
  encryptedGoogleAccounts?: boolean;
  pricing?: import('../catalog/catalog-manifest').CustomModelPricing;
}

interface GeminiRequestBody {
  [key: string]: unknown;
  model?: string;
  modelId?: string;
  model_id?: string;
  sessionId?: string;
  conversationId?: string;
  labels?: Record<string, unknown>;
  request?: GeminiRequestBody;
  systemInstruction?: { parts: { text?: string }[] };
  contents?: {
    parts?: { text?: string; functionCall?: unknown; functionResponse?: unknown; thought?: boolean }[];
    role?: string;
  }[];
  tools?: unknown[];
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
  };
}

// ─── Imports ──────────────────────────────────────────────────────────────

let server: http.Server | null = null;
let proxyPort = 0;
let startingProxy: Promise<number> | null = null;
let stoppingProxy: Promise<void> | null = null;
let serviceDataDirectory: string | undefined;
const DEFAULT_SHUTDOWN_GRACE_MS = 1500;
let shutdownGraceMs = DEFAULT_SHUTDOWN_GRACE_MS;
let cloudCodeRouting: CloudCodeRouting | undefined;
let advertiseModelUrlEnabled = false;
const upstreamRequests = new Set<http.ClientRequest>();

function trackUpstream(request: http.ClientRequest): void {
  upstreamRequests.add(request);
  request.once('close', () => upstreamRequests.delete(request));
  if (stoppingProxy) request.destroy();
}

function stopUpstreams(): void {
  for (const request of upstreamRequests) request.destroy();
}

function rejectDuringShutdown(res: http.ServerResponse): boolean {
  if (!stoppingProxy) return false;
  if (!res.destroyed && !res.writableEnded) {
    res.writeHead(503, { Connection: 'close', 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Proxy is shutting down' }));
  }
  return true;
}

export interface ProxyStartOptions {
  /** Fixed loopback port for the IDE service; no automatic port fallback. */
  port?: number;
  dataDirectory?: string;
  /** Addon-owned HTTP management routes. Return true when handled. */
  handleManagement?: (req: http.IncomingMessage, res: http.ServerResponse) => boolean;
  /** IDE service has no owned desktop LS; never reuse desktop routing/origin exceptions. */
  allowLanguageServerRouting?: boolean;
  /** Bound draining of unfinished requests on shutdown (default 1500 ms). */
  shutdownGraceMs?: number;
  /** IDE account bootstrap uses PROD, then the account's declared Cloud Code tier. */
  ideCloudCodeRouting?: boolean;
  /** Override the AICode upstream origin for local fixtures; defaults to aicode.googleapis.com. */
  aicodeOrigin?: string;
  /** Opt-in zero-patch catalog advertisement adding `modelUrl: gemini-api://<slug>`; default false. */
  advertiseModelUrl?: boolean;
}

// Shared cross-turn state
import {
  modelToolCallIds,
  activeStreamContexts,
  translatedToolCalls,
  startCleanupInterval,
  stopCleanupInterval,
  recordOfficialQuota,
} from './shared';

// Model configuration & capability detection
import {
  captureFileFingerprint,
  getCachedModels,
  getCachedModelsWithMeta,
  invalidateCustomModelsCache,
  type FileFingerprint,
} from './model-cache';
import { CloudCodeRouting, callerKey } from './cloud-code-routing';
import {
  catalogModelSlug,
  extractNativeCatalogIds,
  fallbackModelDisplayName,
  hasActiveNativePolicy,
  localModelSlug,
  resolveEffectiveSwarmConfig,
  type OrchestratorRoleIds,
  type OrchestratorRolesPolicy,
} from './model-catalog';
import { allocateModelIdentities, isOwnedCustomPlaceholder, ModelIdentity } from '../catalog/model-identity';
import {
  encodeModelEntryForGetModels,
  encodeProtoBuf,
  encodeVarint,
  extractFieldMapping,
  findModelEntryFieldTag,
  parseProto,
  readVarint,
  toProtoInt32,
} from './protobuf-codec';
import {
  buildCloudCodeCatalog,
  catalogThinkingConfig,
  collectOptedInOrchestratorRoleIds,
  detectAicodeMendelFlag,
  forwardAICodeFetchConfig as forwardAICodeFetchConfigImpl,
  forwardCloudCodeCatalog as forwardCloudCodeCatalogImpl,
  forwardCloudCodeExperiments as forwardCloudCodeExperimentsImpl,
  mapListedCustomModel,
  resolveModelProviderForCatalog,
  type RoleForwardOutcome,
} from './catalog-injector';
import {
  LS_FORWARDED_HEADERS,
  MAX_BUFFERED_GOOGLE_RESPONSE_BYTES,
  forwardingHeaders,
  isAICodeFetchConfigPath,
  isAICodePath,
  proxyToGoogle as proxyToGoogleImpl,
} from './google-forwarder';

// Custom request transport and model storage
import {
  runCustomModelRequest,
  getProxyMetrics,
  stopCustomRequests,
  setOrchestratorRolesDiagnostics,
} from './request-executor';
import type { GeminiBody } from './request-options';
import {
  loadOrchestratorRolesConfigState,
  readModelConfig,
  syncCustomModelCatalogFromDisk,
  writeCustomModelCatalog,
  writeJsonAtomic,
} from '../vault/model-store';
import { getRequiredProxyPort, listenProxy } from './listen';
import { subagentRouting, SubagentRoutingError } from './subagent-routing';
import { resolveConfiguredSubagentModel } from './subagent-models';
import {
  authenticatedGoogleFileUrl,
  guardLoopbackRequest,
  guardMetricsRequest,
  languageServerModelsUrl,
  localFilePath,
} from './loopback-security';
import type { NativeSubagentRouting } from './native-subagent-response';

export {
  toProtoInt32,
  readVarint,
  encodeVarint,
  parseProto,
  encodeProtoBuf,
  resolveModelProviderForCatalog,
  catalogThinkingConfig,
};

let languageServerPortResolver: (() => number | undefined) | undefined;
let languageServerRoutingEnabled = false;
let aicodeMendelActive = false;
const DEFAULT_AICODE_ORIGIN = 'https://aicode.googleapis.com';
let aicodeOrigin = DEFAULT_AICODE_ORIGIN;

/** Registered by the desktop with its own live language-server port getter. */
export function setLanguageServerPortResolver(resolve: () => number | undefined): void {
  languageServerPortResolver = resolve;
}

function currentLanguageServerPort(): number | undefined {
  if (!languageServerRoutingEnabled) return undefined;
  try {
    return languageServerPortResolver?.();
  } catch {
    return undefined;
  }
}

import * as cryptoStore from '../vault/crypto-store';
import {
  decodeMetadataBuffer,
  decompressBuffer as decompressResponseBuffer,
  estimateCustomModelTokens,
  installLogRedactionHook,
  sanitizeUrlForLog,
  sendJsonErrorResponse,
} from './http-helpers';
installLogRedactionHook(log);
import { extractActiveWorkspaceDirsFromSystemInstruction, resolveRequestFileData } from './file-resolver';

function decompressBuffer(
  buffer: Buffer,
  encodingHeader: string | string[] | undefined,
  maxOutputLength = 64 * 1024 * 1024,
): Buffer {
  return decompressResponseBuffer(buffer, encodingHeader, maxOutputLength, (e) =>
    log.error('[Proxy] Response decompression failed:', e),
  );
}

function writeJsonError(res: http.ServerResponse, status: number, message: string, rpcStatus?: string): void {
  sendJsonErrorResponse(res, status, message, rpcStatus, Boolean(stoppingProxy));
}

// ─── Model Helpers ────────────────────────────────────────────────────────

function getCustomModelsPath(): string {
  const geminiDir =
    serviceDataDirectory || path.join(require('electron').app.getPath('home'), '.gemini', 'antigravity');
  return path.join(geminiDir, 'custom_models.json');
}

function modelIdentities(models: CustomModel[], upstream?: unknown): Map<string, ModelIdentity> {
  try {
    // Include disabled entries so toggling an effort variant cannot reassign another model's identity.
    const saved = readModelConfig(getCustomModelsPath()).filter(
      (model) => typeof model.name === 'string' && model.name,
    );
    const configured: CustomModel[] = [];
    const seen = new Set<string>();
    for (const model of [...saved, ...models] as CustomModel[]) {
      if (!seen.has(model.name)) {
        seen.add(model.name);
        configured.push(model);
      }
    }
    const dataDir = path.dirname(getCustomModelsPath());
    const allocated = allocateModelIdentities(dataDir, configured, upstream);
    try {
      writeCustomModelCatalog?.(dataDir, configured, allocated);
    } catch {
      // Best-effort catalog manifest sync.
    }
    return new Map(allocated.map((identity) => [identity.name, identity]));
  } catch (error) {
    log.error(
      '[Proxy] Native model identities unavailable; custom models remain accessible by their direct aliases:',
      error,
    );
    return new Map(
      models.map((model) => [model.name, { name: model.name, catalogId: catalogModelSlug(model, models) }]),
    );
  }
}

function matchCustomModel(models: CustomModel[], ...selectors: unknown[]): CustomModel | undefined {
  const identities = modelIdentities(models);
  // Named aliases remain available even when the finite native enum pool is exhausted.
  for (const selector of selectors) {
    if (typeof selector !== 'string') continue;
    const exact = models.find((model) => model.name === selector);
    if (exact) return exact;
    const named = models.find(
      (model) =>
        identities.get(model.name)?.catalogId === selector.replace(/^models\//, '') ||
        localModelSlug(model) === selector.replace(/^models\//, ''),
    );
    if (named) return named;
  }
  return models.find((model) => {
    const identity = identities.get(model.name);
    return (
      identity?.placeholderId &&
      selectors.some(
        (selector) =>
          selector === identity.placeholderId ||
          selector === `models/${identity.placeholderId}` ||
          selector === identity.placeholderValue,
      )
    );
  });
}

function isReservedCustomSelector(
  dataDir: string,
  allConfiguredModels: CustomModel[],
  ...selectors: unknown[]
): boolean {
  const matchedAny = matchCustomModel(allConfiguredModels, ...selectors);
  if (matchedAny && matchedAny.enabled === false) return true;
  for (const raw of selectors) {
    if (typeof raw !== 'string') continue;
    const stripped = raw.trim().replace(/^models\//, '');
    if (!stripped) continue;
    if (stripped.startsWith('custom-')) return true;
    if (isOwnedCustomPlaceholder(dataDir, stripped)) return true;
    if (allConfiguredModels.some((m) => m.enabled === false && m.name.replace(/^models\//, '') === stripped)) {
      return true;
    }
  }
  return false;
}

const SYNTHETIC_GEMINI_API_KEY = 'custgrav-zero-patch-local';

export function hasPersonalGeminiApiKey(req: http.IncomingMessage, requestUrl: URL): boolean {
  const headerVal = req.headers['x-goog-api-key'];
  const headerKeys = Array.isArray(headerVal) ? headerVal : typeof headerVal === 'string' ? [headerVal] : [];
  for (const raw of headerKeys) {
    const trimmed = raw.trim();
    if (trimmed && trimmed !== SYNTHETIC_GEMINI_API_KEY) return true;
  }
  for (const raw of requestUrl.searchParams.getAll('key')) {
    const trimmed = raw.trim();
    if (trimmed && trimmed !== SYNTHETIC_GEMINI_API_KEY) return true;
  }
  return false;
}

function isExplicitCustomPlaceholder(selector: string): boolean {
  const stripped = selector.trim().replace(/^models\//, '');
  return stripped.startsWith('custom-');
}

function sanitizeContentTypeHeader(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return 'application/json';
  const trimmed = raw.trim();
  return trimmed && !/[\x00-\x1f\x7f]/.test(trimmed) ? trimmed : 'application/json';
}

function sanitizeContentEncodingHeader(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value.join(', ') : value;
  if (!raw || /[\x00-\x1f\x7f]/.test(raw)) return undefined;
  const parts = raw.split(',').map((part) => part.trim());
  if (parts.length === 0 || !parts.every((part) => /^[\w!#$%&'*+.^`|~-]+$/.test(part))) return undefined;
  return parts.join(', ');
}

function customCloudCodeCatalog(upstream: unknown = {}): Record<string, unknown> {
  const models = loadCustomModels();
  const identities = modelIdentities(models, upstream);
  return buildCloudCodeCatalog(models, identities, upstream, { advertiseModelUrl: advertiseModelUrlEnabled });
}

/** Configuration files whose leftover backup has already been looked at in this process. */
const checkedConfigBackups = new Set<string>();

// ─── Model Loading ────────────────────────────────────────────────────────

export interface UnreadableEncryptedModel {
  name: string;
  reason: string;
}

let activeUnreadableModels: UnreadableEncryptedModel[] = [];

function safeDiagnosticModelName(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim() : 'unknown';
}

export function getUnreadableEncryptedModels(): UnreadableEncryptedModel[] {
  return activeUnreadableModels.map((entry) => ({ ...entry }));
}

export function loadCustomModels(options: { includeDisabled?: boolean } = {}): CustomModel[] {
  const filePath = getCustomModelsPath();
  const includeDisabled = options.includeDisabled === true;
  const encryptionAvailable =
    typeof cryptoStore.isEncryptionAvailable === 'function' ? cryptoStore.isEncryptionAvailable() : false;
  if (typeof getCachedModelsWithMeta === 'function') {
    const loaded = getCachedModelsWithMeta(filePath, includeDisabled, encryptionAvailable, () =>
      loadCustomModelsUncached(filePath, options, encryptionAvailable),
    );
    activeUnreadableModels = Array.isArray(loaded.meta) ? loaded.meta.map((entry) => ({ ...entry })) : [];
    return loaded.models;
  }
  if (typeof getCachedModels === 'function') {
    return getCachedModels(filePath, includeDisabled, encryptionAvailable, () => {
      const loaded = loadCustomModelsUncached(filePath, options, encryptionAvailable);
      activeUnreadableModels = loaded.meta;
      return loaded.models;
    });
  }
  const loaded = loadCustomModelsUncached(filePath, options, encryptionAvailable);
  activeUnreadableModels = loaded.meta;
  return loaded.models;
}

function loadCustomModelsUncached(
  filePath: string,
  options: { includeDisabled?: boolean } = {},
  encryptionAvailable = false,
): {
  models: CustomModel[];
  meta: UnreadableEncryptedModel[];
  fileMutated?: boolean;
  writtenFingerprint?: FileFingerprint;
} {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { validateCustomModel } = require('../vault/schema-validator');
  const captureFp = () => (typeof captureFileFingerprint === 'function' ? captureFileFingerprint(filePath) : undefined);

  if (!fs.existsSync(filePath)) {
    const defaultModels = {
      models: [
        {
          name: 'models/gpt-4o',
          displayName: 'GPT-4o (OpenAI via Proxy)',
          description: 'OpenAI GPT-4o model redirected through proxy',
          provider: 'openai',
          apiKey: process.env.OPENAI_API_KEY || 'YOUR_OPENAI_API_KEY',
          apiUrl: 'https://api.openai.com/v1/chat/completions',
          externalModelName: 'gpt-4o',
        },
        {
          name: 'models/claude-3-5-sonnet',
          displayName: 'Claude 3.5 Sonnet (Anthropic via Proxy)',
          description: 'Anthropic Claude 3.5 Sonnet model redirected through proxy',
          provider: 'anthropic',
          apiKey: process.env.ANTHROPIC_API_KEY || 'YOUR_ANTHROPIC_API_KEY',
          apiUrl: 'https://api.anthropic.com/v1/messages',
          externalModelName: 'claude-3-5-sonnet-latest',
        },
        {
          name: 'models/llama3',
          displayName: 'Llama 3 (Local Ollama)',
          description: 'Local Ollama Llama 3 model run on your machine',
          provider: 'ollama',
          apiUrl: 'http://localhost:11434/v1/chat/completions',
          externalModelName: 'llama3',
        },
      ],
    };
    let createdDefault = false;
    let writtenFingerprint: FileFingerprint | undefined;
    try {
      (defaultModels.models as CustomModel[]).forEach((m) => {
        (m as unknown as Record<string, unknown>).encrypted = false;
      });
      const encrypted = cryptoStore.encryptModels(defaultModels.models);
      writeJsonAtomic(filePath, { models: encrypted });
      createdDefault = true;
      writtenFingerprint = captureFp();
    } catch (e) {
      log.error('[Proxy] Failed to write default custom_models.json', e);
    }
    return {
      models: cryptoStore.decryptModels(
        defaultModels.models as unknown as Parameters<typeof cryptoStore.decryptModels>[0],
      ) as unknown as CustomModel[],
      meta: [],
      fileMutated: createdDefault,
      writtenFingerprint,
    };
  }

  let fileMutated = false;
  let writtenFingerprint: FileFingerprint | undefined;
  try {
    const models = readModelConfig(filePath) as CustomModel[];

    // Auto-migration check. The retired base64 form was saved with the encrypted flags set, so it is
    // looked for whatever those flags say.
    const unprotected = (value: unknown) =>
      typeof value === 'string' && value && value !== 'none' && !/^(enc:|fallback:|local-gcm:)/.test(value);
    const retired = (value: unknown) => typeof value === 'string' && value.startsWith('fallback:');
    const encryptedPrefix = (value: unknown) => typeof value === 'string' && /^(enc:|fallback:|local-gcm:)/.test(value);
    const accountSecrets = (m: CustomModel) =>
      (m.googleAccounts || []).flatMap((account) => [account.accessToken, account.refreshToken, account.clientSecret]);
    const needsMigration = models.some(
      (m) =>
        (!m.encrypted && unprotected(m.apiKey)) ||
        (!m.encryptedHeaders && Object.values(m.customHeaders || {}).some(unprotected)) ||
        (!m.encryptedHeaders && Object.values(m.customHeaders || {}).some(encryptedPrefix)) ||
        (!m.encryptedGoogleAccounts && accountSecrets(m).some(unprotected)) ||
        [m.apiKey, ...Object.values(m.customHeaders || {}), ...accountSecrets(m)].some(retired),
    );
    if (needsMigration) {
      log.info('[Proxy] Plaintext custom_models.json detected. Migrating to encrypted format...');
      const encryptedModels = cryptoStore.encryptModels(
        models as unknown as Parameters<typeof cryptoStore.encryptModels>[0],
      ) as unknown as CustomModel[];
      for (const model of encryptedModels) {
        if (model.apiKey && retired(model.apiKey)) model.apiKey = cryptoStore.protectStoredSecret(model.apiKey);
        if (
          model.customHeaders &&
          (!model.encryptedHeaders || Object.values(model.customHeaders).some((v) => retired(v) || encryptedPrefix(v)))
        ) {
          model.customHeaders = Object.fromEntries(
            Object.entries(model.customHeaders).map(([name, value]) => {
              if (unprotected(value) || retired(value)) return [name, cryptoStore.protectStoredSecret(value)];
              if (!model.encryptedHeaders && encryptedPrefix(value)) {
                const recovered = cryptoStore.decryptString(value);
                if (recovered && !/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(recovered)) {
                  return [name, cryptoStore.protectStoredSecret(recovered)];
                }
              }
              return [name, value];
            }),
          );
          model.encryptedHeaders = true;
        }
        if (model.googleAccounts && (!model.encryptedGoogleAccounts || accountSecrets(model).some(retired))) {
          model.googleAccounts = model.googleAccounts.map((account) => {
            const encrypted = { ...account } as typeof account & Record<string, string | undefined>;
            for (const field of ['accessToken', 'refreshToken', 'clientSecret'] as const) {
              const rawField = encrypted[field];
              if (rawField && (unprotected(rawField) || retired(rawField))) {
                encrypted[field] = cryptoStore.protectStoredSecret(rawField);
              }
            }
            return encrypted;
          });
          model.encryptedGoogleAccounts = true;
        }
      }
      try {
        writeJsonAtomic(filePath, { models: encryptedModels });
        fileMutated = true;
        writtenFingerprint = captureFp();
        log.info('[Proxy] Successfully migrated custom_models.json to encrypted format.');
        // Continue through validation and enabled filtering below.
      } catch (err) {
        log.error('[Proxy] Failed to write encrypted custom_models.json during migration:', err);
      }
    }
    // Earlier releases left an unencrypted copy of this file beside it.
    if (!checkedConfigBackups.has(filePath)) {
      checkedConfigBackups.add(filePath);
      cryptoStore.removePlaintextBackup(filePath);
    }

    const decrypted = cryptoStore.decryptModels(
      models as unknown as Parameters<typeof cryptoStore.decryptModels>[0],
    ) as unknown as CustomModel[];
    const unreadableReasons = new Map<string, string>();
    const recordUnreadable = (modelName: unknown, value: string | undefined) => {
      const key = safeDiagnosticModelName(modelName);
      const reason =
        value === 'DECRYPTION_FAILED_STORAGE_UNAVAILABLE' ||
        (!encryptionAvailable && typeof value === 'string' && value.startsWith('enc:'))
          ? 'SAFE_STORAGE_UNAVAILABLE'
          : 'DECRYPTION_FAILED';
      if (unreadableReasons.get(key) !== 'SAFE_STORAGE_UNAVAILABLE') {
        unreadableReasons.set(key, reason);
      }
    };
    for (const model of decrypted) {
      if (/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(model.apiKey || '')) {
        model.enabled = false;
        recordUnreadable(model.name, model.apiKey);
        log.warn('[Proxy] Skipping a model whose API key could not be decrypted');
        continue;
      }
      if (model.googleAccounts) {
        const hadAccounts = model.googleAccounts.length > 0;
        model.googleAccounts = model.googleAccounts.flatMap((account) => {
          const decryptedAccount = { ...account };
          for (const field of ['accessToken', 'refreshToken', 'clientSecret'] as const) {
            const value = decryptedAccount[field];
            if (!value) continue;
            if (model.encryptedGoogleAccounts || encryptedPrefix(value)) {
              decryptedAccount[field] = cryptoStore.decryptString(value);
            }
            if (/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(decryptedAccount[field] || '')) {
              recordUnreadable(model.name, decryptedAccount[field]);
              log.warn('[Proxy] Skipping a Google account whose credentials could not be decrypted');
              return [];
            }
          }
          return [decryptedAccount];
        });
        if (hadAccounts && model.googleAccounts.length === 0) {
          model.enabled = false;
          log.warn('[Proxy] Disabling a model because all Google accounts failed decryption');
        }
        model.encryptedGoogleAccounts = false;
      }
      if (model.customHeaders && (model.encryptedHeaders || Object.values(model.customHeaders).some(encryptedPrefix))) {
        model.customHeaders = Object.fromEntries(
          Object.entries(model.customHeaders).map(([key, value]) => {
            const hasPrefix = encryptedPrefix(value);
            const decryptedHeader = model.encryptedHeaders || hasPrefix ? cryptoStore.decryptString(value) : value;
            if (/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(decryptedHeader || '')) {
              model.enabled = false;
              recordUnreadable(model.name, decryptedHeader);
              log.warn('[Proxy] Skipping a model whose custom header could not be decrypted');
              return [key, ''];
            }
            return [key, decryptedHeader];
          }),
        );
        model.encryptedHeaders = false;
      }
    }
    const unreadableList: UnreadableEncryptedModel[] = [...unreadableReasons.entries()].map(([name, reason]) => ({
      name,
      reason,
    }));
    if (unreadableList.length > 0) {
      log.warn(
        `[Proxy] Model credentials require Desktop safeStorage or portable migration | count=${unreadableList.length}`,
      );
    }

    // Validate all models
    const validModels: CustomModel[] = [];
    const seenNames = new Set<string>();
    for (let i = 0; i < decrypted.length; i++) {
      const validation = validateCustomModel(decrypted[i]) as { valid: boolean; error?: string };
      if (validation.valid) {
        if ((options.includeDisabled || decrypted[i].enabled !== false) && !seenNames.has(decrypted[i].name)) {
          seenNames.add(decrypted[i].name);
          if (!decrypted[i].displayName || !decrypted[i].displayName.trim()) {
            decrypted[i].displayName = fallbackModelDisplayName(decrypted[i]);
          }
          validModels.push(decrypted[i]);
        }
      } else {
        log.warn(`[Proxy] Skipping invalid model at index ${i}: ${validation.error}`);
      }
    }
    if (validModels.length < decrypted.length) {
      log.info(
        `[Proxy] Loaded ${validModels.length}/${decrypted.length} valid models (${decrypted.length - validModels.length} skipped)`,
      );
    }

    return { models: validModels, meta: unreadableList, fileMutated, writtenFingerprint };
  } catch (e) {
    log.error('[Proxy] Failed to parse custom_models.json', e);
    return { models: [], meta: [] };
  }
}

// ─── Google Proxy ─────────────────────────────────────────────────────────

function hasSubagentTool(body: GeminiRequestBody, includeSwarm = false): boolean {
  const matches = (name: string | undefined) => name === 'invoke_subagent' || (includeSwarm && name === 'swarm');
  return (
    body.tools?.some((group) => {
      const declarations = (group as { functionDeclarations?: { name?: string }[] })?.functionDeclarations;
      return Array.isArray(declarations) && declarations.some((tool) => matches(tool?.name));
    }) ||
    body.contents?.some((content) =>
      content.parts?.some((part) => matches((part.functionCall as { name?: string })?.name)),
    ) ||
    false
  );
}

function attachSwarmRoutingConfig(
  context: import('./subagent-routing').SubagentRoutingContext,
  allConfiguredModels: CustomModel[],
  swarmDefaultWorkerModel?: string,
): void {
  let cachedIdentities: Map<string, ModelIdentity> | undefined;
  context.resolveSwarmIdentity = (targetModelName: string) => {
    const resolved = resolveConfiguredSubagentModel(allConfiguredModels, targetModelName);
    if (!resolved) return undefined;
    cachedIdentities ??= modelIdentities(allConfiguredModels);
    return cachedIdentities.get(resolved.name);
  };
  if (typeof swarmDefaultWorkerModel === 'string' && swarmDefaultWorkerModel.trim()) {
    context.swarmDefaultWorkerModel = swarmDefaultWorkerModel.trim();
  }
}

function catalogForwardDeps() {
  return {
    httpsRequest: https.request,
    trackUpstream,
    isStopping: () => Boolean(stoppingProxy),
    log,
  };
}

const NATIVE_CATALOG_MAX_CALLERS = 128;
const NATIVE_CATALOG_TTL_MS = 3_600_000;
const MAX_ROLE_LOG_SIGNATURES = 128;
const nativeCatalogByCaller = new Map<string, { ids: Set<string>; expiresAt: number }>();
const seedDriftByCaller = new Map<string, boolean>();

const FALLBACK_ORCHESTRATOR_ROLES_CONFIG: import('../vault/schema-validator').OrchestratorRolesConfig = {
  schemaVersion: 1,
  fallbackSynthesis: 'auto',
  mode: 'merge',
  customPlacement: 'append',
  filterByUpstreamCatalog: true,
  roleIdMode: 'exact',
};

interface RoleTelemetryState {
  aicodeFetchConfigSeen: boolean;
  seedDrift: boolean;
  lastEvent?: string;
  lastLoggedSignatures: Set<string>;
  counters: {
    cloudCodeMerged: number;
    aicodeMerged: number;
    synthesized: number;
    seedDrift: number;
    parseWarnings: number;
    unchanged: number;
  };
}

function createInitialRoleTelemetry(): RoleTelemetryState {
  return {
    aicodeFetchConfigSeen: false,
    seedDrift: false,
    lastEvent: undefined,
    lastLoggedSignatures: new Set<string>(),
    counters: {
      cloudCodeMerged: 0,
      aicodeMerged: 0,
      synthesized: 0,
      seedDrift: 0,
      parseWarnings: 0,
      unchanged: 0,
    },
  };
}

let roleTelemetry = createInitialRoleTelemetry();

function syncOrchestratorRolesDiagnostics(): void {
  if (typeof setOrchestratorRolesDiagnostics !== 'function') return;
  setOrchestratorRolesDiagnostics({
    aicodeMendelActive,
    aicodeFetchConfigSeen: roleTelemetry.aicodeFetchConfigSeen,
    seedDrift: roleTelemetry.seedDrift,
    lastEvent: roleTelemetry.lastEvent ?? null,
    counters: { ...roleTelemetry.counters },
  });
}

function resetOrchestratorRolesState(): void {
  nativeCatalogByCaller.clear();
  seedDriftByCaller.clear();
  aicodeMendelActive = false;
  roleTelemetry = createInitialRoleTelemetry();
  syncOrchestratorRolesDiagnostics();
}

function resolveCallerScopeKey(headers: http.IncomingHttpHeaders): string {
  const digest = typeof callerKey === 'function' ? callerKey(headers) : undefined;
  return digest || 'default';
}

function pruneExpiredNativeCatalogs(now = Date.now()): void {
  for (const [key, entry] of nativeCatalogByCaller) {
    if (entry.expiresAt <= now) nativeCatalogByCaller.delete(key);
  }
}

function recordObservedNativeCatalog(headers: http.IncomingHttpHeaders, upstream: unknown): void {
  if (typeof extractNativeCatalogIds !== 'function') return;
  const ids = extractNativeCatalogIds(upstream);
  if (ids.size === 0) return;
  const now = Date.now();
  pruneExpiredNativeCatalogs(now);
  const key = resolveCallerScopeKey(headers);
  nativeCatalogByCaller.delete(key);
  nativeCatalogByCaller.set(key, { ids, expiresAt: now + NATIVE_CATALOG_TTL_MS });
  while (nativeCatalogByCaller.size > NATIVE_CATALOG_MAX_CALLERS) {
    const oldest = nativeCatalogByCaller.keys().next().value;
    if (oldest === undefined) break;
    nativeCatalogByCaller.delete(oldest);
  }
}

function getObservedNativeCatalog(headers: http.IncomingHttpHeaders): Set<string> | undefined {
  const now = Date.now();
  pruneExpiredNativeCatalogs(now);
  const key = resolveCallerScopeKey(headers);
  const entry = nativeCatalogByCaller.get(key);
  if (!entry) return undefined;
  nativeCatalogByCaller.delete(key);
  nativeCatalogByCaller.set(key, entry);
  return entry.ids;
}

function readSafeRolesConfigState(dataDirectory?: string): {
  config: import('../vault/schema-validator').OrchestratorRolesConfig;
  source: 'default' | 'file' | 'corrupt-fallback';
} {
  if (dataDirectory && typeof loadOrchestratorRolesConfigState === 'function') {
    return loadOrchestratorRolesConfigState(dataDirectory, {
      onWarn: (message: string) => log.warn(message),
    });
  }
  return { config: { ...FALLBACK_ORCHESTRATOR_ROLES_CONFIG }, source: 'default' };
}

function buildRolesPolicy(
  config: import('../vault/schema-validator').OrchestratorRolesConfig,
  observedCatalogIds?: ReadonlySet<string>,
): OrchestratorRolesPolicy {
  return {
    synthesizeWhenMissing: config.fallbackSynthesis === 'auto',
    mode: config.mode,
    customPlacement: config.customPlacement,
    filterByUpstreamCatalog: config.filterByUpstreamCatalog,
    nativeCatalogIds: observedCatalogIds ?? null,
    ...(config.nativeSeeds ? { nativeSeeds: config.nativeSeeds } : {}),
    ...(config.pinned ? { pinned: config.pinned } : {}),
    ...(config.exclude ? { exclude: config.exclude } : {}),
  };
}

/**
 * Catalog IDs to merge into an existing `native-swarm-suggested-models` flag. `all` keeps the enabled-models
 * behavior; `selected` only admits saved names that are unique in the raw file and enabled at runtime, and
 * allocates identities lazily (never when nothing is eligible).
 */
function resolveSwarmSuggestedCatalogIds(
  config: import('../vault/schema-validator').OrchestratorRolesConfig,
  models: CustomModel[],
  getIdentities: () => Map<string, ModelIdentity>,
): string[] {
  const enabledModels = models.filter((model) => model.enabled !== false);
  if (enabledModels.length === 0) return [];
  const isSelected = Array.isArray(config.swarmSuggestedModels) && config.swarmSuggestedModels.length > 0;
  const identityFor = (model: { name: string }) => getIdentities().get(model.name);
  if (typeof resolveEffectiveSwarmConfig === 'function') {
    let candidates = enabledModels;
    if (isSelected) {
      if (!enabledModels.some((model) => config.swarmSuggestedModels?.includes(model.name))) return [];
      const rawCounts = new Map<string, number>();
      try {
        for (const saved of readModelConfig(getCustomModelsPath())) {
          rawCounts.set(saved.name, (rawCounts.get(saved.name) ?? 0) + 1);
        }
      } catch {
        return [];
      }
      candidates = enabledModels.filter((model) => rawCounts.get(model.name) === 1);
    }
    return resolveEffectiveSwarmConfig(
      candidates,
      {
        includeCustomInSwarmSuggestedModels: config.includeCustomInSwarmSuggestedModels,
        swarmSuggestedModels: config.swarmSuggestedModels,
      },
      identityFor,
    ).suggestedCatalogIds;
  }
  if (isSelected) return [];
  const suggested: string[] = [];
  const seen = new Set<string>();
  for (const model of enabledModels) {
    const identity = identityFor(model);
    if (!identity?.placeholderId || !identity.catalogId || seen.has(identity.catalogId)) continue;
    seen.add(identity.catalogId);
    suggested.push(identity.catalogId);
  }
  return suggested;
}

function resolveRolesInterception(
  headers: http.IncomingHttpHeaders,
  dataDirectory: string,
): {
  active: boolean;
  roleIds: OrchestratorRoleIds;
  policy: OrchestratorRolesPolicy;
} {
  const { config } = readSafeRolesConfigState(dataDirectory);
  const models = loadCustomModels();
  const hasOptedInModel = models.some(
    (model) => model.enabled !== false && Array.isArray(model.nativeRoles) && model.nativeRoles.length > 0,
  );
  const observedIds = getObservedNativeCatalog(headers);
  const policy = buildRolesPolicy(config, observedIds);
  const policyActive = typeof hasActiveNativePolicy === 'function' ? hasActiveNativePolicy(policy) : false;
  const includeSwarmSuggested = config.includeCustomInSwarmSuggestedModels === true;
  if (!hasOptedInModel && !policyActive && !includeSwarmSuggested) {
    return { active: false, roleIds: { orchestrators: [], executors: [] }, policy };
  }
  let identities: Map<string, ModelIdentity> | undefined;
  const getIdentities = () => (identities ??= modelIdentities(models));
  const roleIds =
    hasOptedInModel || policyActive
      ? collectOptedInOrchestratorRoleIds(models, getIdentities, { roleIdMode: config.roleIdMode })
      : { orchestrators: [], executors: [] };
  if (includeSwarmSuggested) {
    const suggested = resolveSwarmSuggestedCatalogIds(config, models, getIdentities);
    if (suggested.length > 0) {
      policy.includeCustomInSwarmSuggestedModels = true;
      policy.swarmSuggestedCatalogIds = suggested;
    }
  }
  if (!hasOptedInModel && !policyActive && !policy.includeCustomInSwarmSuggestedModels) {
    return { active: false, roleIds: { orchestrators: [], executors: [] }, policy };
  }
  return { active: true, roleIds, policy };
}

function logEdgeTriggered(
  signature: string,
  level: 'info' | 'warn',
  message: string,
  detail?: Record<string, unknown>,
): void {
  if (roleTelemetry.lastLoggedSignatures.has(signature)) return;
  if (roleTelemetry.lastLoggedSignatures.size >= MAX_ROLE_LOG_SIGNATURES) {
    const oldest = roleTelemetry.lastLoggedSignatures.values().next().value;
    if (oldest !== undefined) roleTelemetry.lastLoggedSignatures.delete(oldest);
  }
  roleTelemetry.lastLoggedSignatures.add(signature);
  if (detail) log[level](message, detail);
  else log[level](message);
}

function updateCallerSeedDrift(scopeKey: string, hasDrift: boolean): void {
  seedDriftByCaller.delete(scopeKey);
  if (hasDrift) {
    seedDriftByCaller.set(scopeKey, true);
    while (seedDriftByCaller.size > NATIVE_CATALOG_MAX_CALLERS) {
      const oldest = seedDriftByCaller.keys().next().value;
      if (oldest === undefined) break;
      seedDriftByCaller.delete(oldest);
    }
  }
  roleTelemetry.seedDrift = seedDriftByCaller.size > 0;
}

function handleRoleForwardOutcome(outcome: RoleForwardOutcome, headers?: http.IncomingHttpHeaders): void {
  if (outcome.source === 'aicode') {
    roleTelemetry.aicodeFetchConfigSeen = true;
  }
  if (outcome.parseError) {
    roleTelemetry.counters.parseWarnings += 1;
    roleTelemetry.lastEvent = 'parse-error';
    logEdgeTriggered(
      `parse-error:${outcome.source}:${outcome.contentType || ''}:${outcome.contentEncoding || ''}`,
      'warn',
      `[Proxy] Upstream ${outcome.source} role config HTTP ${outcome.statusCode} was unreadable JSON`,
      {
        contentType: outcome.contentType || 'unknown',
        contentEncoding: outcome.contentEncoding || 'identity',
      },
    );
    syncOrchestratorRolesDiagnostics();
    return;
  }
  const scopeKey = headers ? resolveCallerScopeKey(headers) : 'default';
  if (outcome.seedDrift) {
    updateCallerSeedDrift(scopeKey, true);
    roleTelemetry.counters.seedDrift += 1;
    logEdgeTriggered(
      `seed-drift:${outcome.source}`,
      'warn',
      '[Proxy] Default native orchestrator/executor seed models were not found in observed upstream catalog; using fallback seeds',
    );
  } else if (outcome.synthesized || outcome.changed) {
    updateCallerSeedDrift(scopeKey, false);
  }
  if (outcome.synthesized) {
    roleTelemetry.counters.synthesized += 1;
    roleTelemetry.lastEvent = outcome.seedDrift ? 'synthesized-seed-drift' : 'synthesized';
    logEdgeTriggered(
      `synthesized:${outcome.source}`,
      'info',
      `[Proxy] Synthesized orchestrator-model-roles flag on ${outcome.source} response`,
    );
  }
  if (outcome.changed) {
    if (outcome.source === 'aicode') roleTelemetry.counters.aicodeMerged += 1;
    else roleTelemetry.counters.cloudCodeMerged += 1;
    if (!outcome.synthesized) {
      roleTelemetry.lastEvent = 'merged';
    }
  } else {
    roleTelemetry.counters.unchanged += 1;
    roleTelemetry.lastEvent =
      outcome.statusCode >= 200 && outcome.statusCode < 300 ? 'unchanged' : `http-${outcome.statusCode}`;
  }
  syncOrchestratorRolesDiagnostics();
}

function forwardCloudCodeCatalog(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Buffer,
  targetUrl: string,
): void {
  forwardCloudCodeCatalogImpl(req, res, body, targetUrl, customCloudCodeCatalog, catalogForwardDeps(), (upstream) =>
    recordObservedNativeCatalog(req.headers, upstream),
  );
}

/** Inspect upstream `use-aicode-mendel` read-only so diagnostics can explain why Cloud Code experiments are bypassed. */
function inspectUpstreamExperimentsFlags(upstream: unknown): void {
  const active = detectAicodeMendelFlag(upstream);
  if (active === undefined) return;
  const wasActive = aicodeMendelActive;
  aicodeMendelActive = active;
  syncOrchestratorRolesDiagnostics();
  if (active && !wasActive) {
    log.info(
      '[Proxy] Upstream listExperiments enables use-aicode-mendel; Antigravity loads Orchestrator/Executor roles directly from AICode FetchConfig',
    );
  }
}

function forwardAICodeFetchConfig(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Buffer,
  targetUrl: string,
  roleIds: OrchestratorRoleIds,
  policy: OrchestratorRolesPolicy,
): void {
  forwardAICodeFetchConfigImpl(
    req,
    res,
    body,
    targetUrl,
    roleIds,
    inspectUpstreamExperimentsFlags,
    catalogForwardDeps(),
    policy,
    (outcome) => handleRoleForwardOutcome(outcome, req.headers),
  );
}

function forwardCloudCodeExperiments(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Buffer,
  targetUrl: string,
  roleIds: OrchestratorRoleIds,
  policy: OrchestratorRolesPolicy,
): void {
  forwardCloudCodeExperimentsImpl(
    req,
    res,
    body,
    targetUrl,
    roleIds,
    inspectUpstreamExperimentsFlags,
    catalogForwardDeps(),
    policy,
    (outcome) => handleRoleForwardOutcome(outcome, req.headers),
  );
}

function proxyToGoogle(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  reqBody: Buffer,
  nativeSubagent?: NativeSubagentRouting,
): void {
  proxyToGoogleImpl(
    req,
    res,
    reqBody,
    {
      httpsRequest: https.request,
      decompressBuffer,
      log,
      trackUpstream,
      isStopping: () => Boolean(stoppingProxy),
      loadCustomModels,
      recordOfficialQuota,
      inspectUpstreamExperimentsFlags,
      cloudCodeRouting,
      aicodeOrigin,
    },
    nativeSubagent,
  );
}

// ─── File Data Resolver ────────────────────────────────────────────────────

export async function resolveFileData(
  body: GeminiRequestBody,
  reqHeaders: Record<string, string | string[] | undefined>,
  downstream: http.ServerResponse,
): Promise<void> {
  const workspaceDirs = extractActiveWorkspaceDirsFromSystemInstruction(body);
  return resolveRequestFileData(body, reqHeaders, downstream, {
    fs,
    https,
    warn: (message, detail) => log.warn(message, detail),
    isStopping: () => Boolean(stoppingProxy),
    trackUpstream,
    localFilePath,
    authenticatedGoogleFileUrl,
    extraAllowedFileDirs: workspaceDirs,
  });
}

// ─── Custom Model Request Handler ─────────────────────────────────────────

function handleCustomModelRequest(
  res: http.ServerResponse,
  model: CustomModel,
  body: GeminiRequestBody,
  isStream: boolean,
  cloudEnvelope = true,
  preparedSubagent?: Parameters<typeof runCustomModelRequest>[7],
  allModels: CustomModel[] = loadCustomModels({ includeDisabled: true }),
): void {
  if (res.destroyed || res.writableEnded || rejectDuringShutdown(res)) return;
  void runCustomModelRequest(
    res,
    model,
    body as import('./request-options').GeminiBody,
    isStream,
    allModels,
    cloudEnvelope,
    'request',
    preparedSubagent,
  );
}

// ─── GetAvailableModels Proxy Handler ───────────────────────────────────────

function handleGetAvailableModelsProxy(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  reqBody: Buffer,
  lsUrl: string,
): void {
  const lsParsed = languageServerModelsUrl(lsUrl, currentLanguageServerPort());
  if (!lsParsed) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({ error: { message: 'URL must target the active local language server model-list endpoint' } }),
    );
    return;
  }
  const client = lsParsed.protocol === 'https:' ? https : http;

  const sanitizedIncoming = forwardingHeaders(req.headers);
  const outboundHeaders: Record<string, string> = {
    'content-type': 'application/grpc-web+proto',
    accept: 'application/grpc-web+proto',
    'content-length': String(reqBody.length),
  };
  for (const name of LS_FORWARDED_HEADERS) {
    const value = sanitizedIncoming[name];
    if (typeof value === 'string' && value.length > 0) {
      outboundHeaders[name] = value;
    } else if (Array.isArray(value) && value.length > 0) {
      outboundHeaders[name] = value.join(', ');
    }
  }

  const options: https.RequestOptions = {
    method: 'POST',
    hostname: lsParsed.hostname,
    port: lsParsed.port || (lsParsed.protocol === 'https:' ? '443' : '80'),
    path: lsParsed.pathname + lsParsed.search,
    headers: outboundHeaders,
    // The app's own loopback language server uses a self-signed certificate.
    // This exception is reachable only after matching its trusted port and RPC path.
    rejectUnauthorized: false,
  };

  let settled = false;
  const failLsProxy = (status: number, message: string) => {
    if (settled) return;
    settled = true;
    if (stoppingProxy || res.destroyed || res.writableEnded || res.socket?.destroyed) return;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message } }));
  };

  const lsReq = client.request(options, (lsRes) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    const handleLsResFailure = (reason: string) => {
      if (settled) return;
      log.error(`[Proxy] LS ${reason} for GetAvailableModels`);
      failLsProxy(502, `Language server response ${reason}.`);
      lsRes.destroy();
    };
    lsRes.once('error', (err) => handleLsResFailure(`error: ${err.message}`));
    lsRes.once('aborted', () => handleLsResFailure('aborted'));
    lsRes.once('close', () => {
      if (!settled && !lsRes.complete) {
        handleLsResFailure('closed prematurely');
      }
    });

    lsRes.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > MAX_BUFFERED_GOOGLE_RESPONSE_BYTES) {
        log.warn(
          `[Proxy] GetAvailableModels response exceeded ${MAX_BUFFERED_GOOGLE_RESPONSE_BYTES} byte buffer limit`,
        );
        failLsProxy(502, 'Language server response exceeded buffer limit.');
        lsRes.destroy();
        lsReq.destroy();
        return;
      }
      chunks.push(buf);
    });

    lsRes.once('end', () => {
      if (settled || stoppingProxy || res.destroyed || res.writableEnded || res.socket?.destroyed) return;
      settled = true;
      const responseBuf = Buffer.concat(chunks);
      const customModels = loadCustomModels();
      const identities = modelIdentities(customModels);
      let modifiedBuf = responseBuf;

      if (customModels.length > 0 && responseBuf.length > 5) {
        try {
          const flags = responseBuf[0];
          const msgLen = responseBuf.readUInt32BE(1);
          const isCompressed = (flags & 0x01) !== 0;
          const isTrailerFrame = (flags & 0x80) !== 0;
          if (!isCompressed && !isTrailerFrame && 5 + msgLen <= responseBuf.length) {
            const msgBody = responseBuf.subarray(5, 5 + msgLen);
            const trailingFrames = responseBuf.subarray(5 + msgLen);
            const parsed = parseProto(msgBody, 0, msgBody.length);
            const modelTag = findModelEntryFieldTag(parsed);

            if (modelTag !== null) {
              const sampleEntry = parsed.find((f) => f.tag === modelTag && Array.isArray(f.value));
              if (sampleEntry && Array.isArray(sampleEntry.value)) {
                const fieldMapping = extractFieldMapping(sampleEntry.value);
                const newParts: Buffer[] = [msgBody];

                for (const m of customModels) {
                  const placeholderId = identities.get(m.name)?.placeholderId;
                  if (!placeholderId) continue;
                  const label = fallbackModelDisplayName(m);
                  const entry = encodeModelEntryForGetModels('models/' + placeholderId, label, fieldMapping);
                  const tagBuf = encodeVarint(modelTag);
                  const lenBuf = encodeVarint(entry.length);
                  newParts.push(tagBuf, lenBuf, entry);
                  log.info(`[Proxy] Injected into GetAvailableModels: ${label} => ${placeholderId}`);
                }

                const newMsgBody = Buffer.concat(newParts);
                const newHeader = Buffer.alloc(5);
                newHeader[0] = flags;
                newHeader.writeUInt32BE(newMsgBody.length, 1);
                modifiedBuf = Buffer.concat([newHeader, newMsgBody, trailingFrames]);
              }
            }
          }
        } catch (err) {
          log.error('[Proxy] Failed to inject models into GetAvailableModels:', err);
        }
      }

      res.writeHead(lsRes.statusCode || 200, {
        'Content-Type': 'application/grpc-web+proto',
        'Content-Length': String(modifiedBuf.length),
      });
      res.end(modifiedBuf);
    });
  });

  lsReq.setTimeout(30_000);
  lsReq.once('timeout', () => {
    log.error('[Proxy] GetAvailableModels forward timed out');
    failLsProxy(504, 'GetAvailableModels forward timed out.');
    lsReq.destroy();
  });

  lsReq.once('error', (err) => {
    log.error('[Proxy] GetAvailableModels forward error:', err.message);
    failLsProxy(502, `GetAvailableModels forward error: ${err.message}`);
  });

  res.once('close', () => {
    if (!res.writableFinished) lsReq.destroy();
  });

  trackUpstream(lsReq);
  lsReq.write(reqBody);
  lsReq.end();
}

// ─── Main Request Handler ─────────────────────────────────────────────────

function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  let requestUrl: URL;
  try {
    req.url = (req.url || '/').replace(/^.*\/dummy_path_padding/, '');
    // Strip binary patch padding (from LS hostname replacement)
    req.url = req.url.replace(/\/v1internal\/x{7}/, '');
    // This listener routes fixed upstreams; authority-form targets must never replace them.
    if (!req.url.startsWith('/') || /^[\\/]{2}/.test(req.url)) throw new Error('Invalid target');
    requestUrl = new URL(req.url, 'http://localhost');
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Invalid request target' } }));
    return;
  }

  // Health check
  if (req.method === 'GET' && (req.url === '/health' || req.url === '/healthz')) {
    const memUsage = process.memoryUsage();
    pruneExpiredNativeCatalogs();
    let healthDataDir: string | undefined;
    try {
      healthDataDir = path.dirname(getCustomModelsPath());
    } catch {
      healthDataDir = undefined;
    }
    const rolesConfigState = readSafeRolesConfigState(healthDataDir);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: 'ok',
        uptime: process.uptime(),
        port: proxyPort,
        aicodeMendelActive,
        orchestratorRoles: {
          configSource: rolesConfigState.source,
          fallbackSynthesis: rolesConfigState.config.fallbackSynthesis,
          mode: rolesConfigState.config.mode,
          roleIdMode: rolesConfigState.config.roleIdMode,
          aicodeFetchConfigSeen: roleTelemetry.aicodeFetchConfigSeen,
          seedDrift: roleTelemetry.seedDrift,
          observedCallers: nativeCatalogByCaller.size,
          lastEvent: roleTelemetry.lastEvent ?? null,
        },
        memory: {
          rssMB: Math.round(memUsage.rss / 1024 / 1024),
          heapUsedMB: Math.round(memUsage.heapUsed / 1024 / 1024),
          heapTotalMB: Math.round(memUsage.heapTotal / 1024 / 1024),
        },
        state: {
          activeStreamContexts: activeStreamContexts?.size ?? 0,
          modelToolCallIds: modelToolCallIds?.size ?? 0,
          translatedToolCalls: translatedToolCalls?.size ?? 0,
        },
        timestamp: new Date().toISOString(),
      }),
    );
    return;
  }

  if (req.method === 'GET' && requestUrl.pathname === '/metrics') {
    if (!guardMetricsRequest(req, res)) return;
    let modelsFile: string | undefined;
    try {
      modelsFile = getCustomModelsPath();
    } catch {
      modelsFile = undefined;
    }
    if (modelsFile) {
      if (fs.existsSync(modelsFile)) {
        if (typeof getCachedModelsWithMeta === 'function' || typeof getCachedModels === 'function') {
          loadCustomModels();
        }
      } else {
        if (typeof invalidateCustomModelsCache === 'function') {
          invalidateCustomModelsCache(modelsFile);
        }
        activeUnreadableModels = [];
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(
      JSON.stringify({
        ...getProxyMetrics(),
        unreadableEncryptedModels: getUnreadableEncryptedModels(),
        orchestratorRoles: { ...roleTelemetry.counters },
      }),
    );
    return;
  }

  // P0-4: Enforce maximum request body size to prevent memory exhaustion DoS while
  // allowing large multimodal payloads (high-resolution images, attachments).
  const MAX_BODY_SIZE = 100 * 1024 * 1024; // 100 MB
  let bodyLength = 0;
  let bodyRejected = false;

  const bodyChunks: Buffer[] = [];
  req.on('data', (chunk) => {
    bodyLength += chunk.length;
    if (bodyLength > MAX_BODY_SIZE) {
      if (!bodyRejected) {
        bodyRejected = true;
        log.warn(
          `[Proxy] Request body exceeds ${MAX_BODY_SIZE / 1024 / 1024}MB limit (${req.method} ${sanitizeUrlForLog(req.url)})`,
        );
        if (!res.headersSent) {
          res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' });
          res.end(
            JSON.stringify({ error: { message: `Request body too large. Maximum: ${MAX_BODY_SIZE / 1024 / 1024}MB` } }),
          );
        }
        req.destroy();
      }
      return;
    }
    bodyChunks.push(chunk);
  });
  req.on('end', () => {
    if (bodyRejected || rejectDuringShutdown(res)) return;

    const fullBody = Buffer.concat(bodyChunks);
    const bodyStr = fullBody.toString('utf-8');

    log.info(`[Proxy] Request: ${req.method} ${sanitizeUrlForLog(req.url)}`);

    // 0. Intercept GetAvailableModels (redirected from Electron webRequest)
    if (req.url!.startsWith('/GetAvailableModels')) {
      const gavParsed = new URL(req.url!, 'http://127.0.0.1');
      const lsUrl = gavParsed.searchParams.get('ls');
      if (lsUrl) {
        handleGetAvailableModelsProxy(req, res, fullBody, lsUrl);
        return;
      }
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing ls parameter' }));
      return;
    }

    const requestPathname = requestUrl.pathname;
    const dataDirectory = path.dirname(getCustomModelsPath());

    // 1. Intercept /v1internal:fetchAvailableModels
    if (requestPathname === '/v1internal:fetchAvailableModels') {
      log.info('[Proxy] Intercepting fetchAvailableModels request');
      const routing = cloudCodeRouting;
      if (!routing) {
        forwardCloudCodeCatalog(req, res, fullBody, 'https://daily-cloudcode-pa.googleapis.com');
        return;
      }
      // Ask Google for the catalog on the same account endpoint as generation. Without a
      // known route (for example after a proxy restart) a daily-tier account would be sent
      // to production and could lose its native models. A failed lookup keeps the old default.
      const controller = new AbortController();
      const cancel = () => controller.abort();
      res.once('close', cancel);
      void routing
        .resolveForGeneration(req.headers, fullBody, controller.signal)
        .catch(() => routing.resolve(req.headers))
        .then((origin) => {
          res.off('close', cancel);
          if (!res.destroyed && !res.writableEnded) forwardCloudCodeCatalog(req, res, fullBody, origin);
        });
      return;
    }

    // 1b. Intercept /v1internal:listExperiments when opted-in models or active role policy apply
    if (requestPathname === '/v1internal:listExperiments') {
      const rolesInterception = resolveRolesInterception(req.headers, dataDirectory);
      if (rolesInterception.active) {
        log.info('[Proxy] Intercepting listExperiments request for opted-in Orchestrator/Executor roles');
        const routing = cloudCodeRouting;
        if (!routing) {
          forwardCloudCodeExperiments(
            req,
            res,
            fullBody,
            'https://daily-cloudcode-pa.googleapis.com',
            rolesInterception.roleIds,
            rolesInterception.policy,
          );
          return;
        }
        const controller = new AbortController();
        const cancel = () => controller.abort();
        res.once('close', cancel);
        void routing
          .resolveForGeneration(req.headers, fullBody, controller.signal)
          .catch(() => routing.resolve(req.headers))
          .then((origin) => {
            res.off('close', cancel);
            if (!res.destroyed && !res.writableEnded) {
              forwardCloudCodeExperiments(
                req,
                res,
                fullBody,
                origin,
                rolesInterception.roleIds,
                rolesInterception.policy,
              );
            }
          });
        return;
      }
    }

    // 1c. Intercept AICode fetchConfig (GET or POST) when opted-in models or active role policy apply
    if (isAICodePath(requestPathname, req.url!)) {
      const isFetchConfig =
        (req.method === 'GET' || req.method === 'POST') && isAICodeFetchConfigPath(requestPathname, req.url!);
      if (isFetchConfig) {
        roleTelemetry.aicodeFetchConfigSeen = true;
        syncOrchestratorRolesDiagnostics();
        const rolesInterception = resolveRolesInterception(req.headers, dataDirectory);
        if (rolesInterception.active) {
          log.info('[Proxy] Intercepting AICode fetchConfig request for opted-in Orchestrator/Executor roles');
          forwardAICodeFetchConfig(
            req,
            res,
            fullBody,
            aicodeOrigin,
            rolesInterception.roleIds,
            rolesInterception.policy,
          );
          return;
        }
      }
      proxyToGoogle(req, res, fullBody);
      return;
    }

    // 2. Intercept /v1beta/models or /v1/models list request
    if (req.method === 'GET' && /^\/(?:v1|v1beta)\/models\/?$/.test(requestPathname)) {
      log.info('[Proxy] Intercepting models list request');

      const personalGeminiKey = hasPersonalGeminiApiKey(req, requestUrl);
      const targetUrl = 'https://generativelanguage.googleapis.com';
      const parsedUrl = new URL(req.url || requestPathname, targetUrl);
      const mdlHeaders = forwardingHeaders(req.headers);
      mdlHeaders.host = 'generativelanguage.googleapis.com';
      delete mdlHeaders['accept-encoding'];
      delete mdlHeaders['if-none-match'];
      delete mdlHeaders['if-modified-since'];

      const mdlOptions: https.RequestOptions = { method: 'GET', headers: mdlHeaders };
      let responded = false;
      const sendFallbackModels = (logPrefix: string, detail?: unknown) => {
        if (
          responded ||
          stoppingProxy ||
          res.destroyed ||
          res.writableEnded ||
          res.headersSent ||
          res.socket?.destroyed
        )
          return;
        responded = true;
        if (detail !== undefined) log.error(logPrefix, detail);
        if (personalGeminiKey) {
          writeJsonError(res, 502, 'Upstream Gemini models list request failed.');
          return;
        }
        const customModels = loadCustomModels();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            models: customModels.map((m) => mapListedCustomModel(m)),
          }),
        );
      };

      const googleReq = https.request(parsedUrl, mdlOptions, (googleRes) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const maxModelsBytes = 8 * 1024 * 1024;
        googleRes.on('error', (err) => {
          sendFallbackModels('[Proxy] Google models list stream error:', err);
        });
        googleRes.on('data', (chunk: Buffer | string) => {
          if (responded) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.length;
          if (totalBytes > maxModelsBytes) {
            googleReq.destroy();
            sendFallbackModels('[Proxy] Google models list response exceeded 8 MB cap; returning custom models only');
            return;
          }
          chunks.push(buf);
        });
        googleRes.on('end', () => {
          if (responded || stoppingProxy || res.destroyed || res.writableEnded || res.headersSent) return;
          responded = true;
          const rawBuf = Buffer.concat(chunks);
          const upstreamStatus = googleRes.statusCode ?? 502;
          if (personalGeminiKey || upstreamStatus < 200 || upstreamStatus >= 300) {
            const contentEncoding = sanitizeContentEncodingHeader(googleRes.headers['content-encoding']);
            res.writeHead(upstreamStatus, {
              'Content-Type': sanitizeContentTypeHeader(googleRes.headers['content-type']),
              ...(contentEncoding ? { 'Content-Encoding': contentEncoding } : {}),
            });
            res.end(rawBuf);
            return;
          }
          try {
            const googleBody = decodeMetadataBuffer(
              rawBuf,
              googleRes.headers['content-encoding'],
              maxModelsBytes,
            ).toString('utf8');
            const parsedJson = JSON.parse(googleBody) as unknown;
            const googleJson =
              parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)
                ? (parsedJson as { models?: unknown })
                : ({} as { models?: unknown });
            const customModels = loadCustomModels();
            const mappedCustom = customModels.map((m) => mapListedCustomModel(m, true));

            if (Array.isArray(googleJson.models)) {
              googleJson.models = [...mappedCustom, ...googleJson.models];
            } else {
              log.warn(
                `[Proxy] Google model list returned no models (HTTP ${googleRes.statusCode || 'unknown'}); listing saved models only.`,
              );
              googleJson.models = mappedCustom;
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(googleJson));
          } catch (err) {
            log.error('[Proxy] Google list models failed, returning custom models list only:', err);
            if (!res.headersSent && !res.destroyed && !res.writableEnded) {
              const customModels = loadCustomModels();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ models: customModels.map((m) => mapListedCustomModel(m)) }));
            }
          }
        });
      });

      googleReq.setTimeout(30_000, () => {
        log.error('[Proxy] Models list forward request timed out');
        googleReq.destroy();
        sendFallbackModels('[Proxy] Returning custom models only after timeout');
      });
      googleReq.on('error', (err) => {
        sendFallbackModels('[Proxy] Google models list request error:', err);
      });
      res.once?.('close', () => {
        if (!res.writableFinished) googleReq.destroy();
      });
      trackUpstream(googleReq);
      googleReq.end();
      return;
    }

    // 2b. Intercept single custom model GET metadata lookup (/v1/models/<id> or /v1beta/models/<id>)
    const singleModelMatch = req.method === 'GET' ? requestPathname.match(/^\/(?:v1|v1beta)\/(models\/.+?)$/) : null;
    if (singleModelMatch && !/:(generateContent|streamGenerateContent|countTokens)$/.test(requestPathname)) {
      let decodedModelName: string;
      try {
        decodedModelName = decodeURIComponent(singleModelMatch[1]);
      } catch {
        writeJsonError(res, 400, 'Invalid model URL encoding');
        return;
      }
      if (hasPersonalGeminiApiKey(req, requestUrl) && !isExplicitCustomPlaceholder(decodedModelName)) {
        proxyToGoogle(req, res, fullBody);
        return;
      }
      const allConfiguredModels = loadCustomModels({ includeDisabled: true });
      const customModels = allConfiguredModels.filter((m) => m.enabled !== false);
      const matched = matchCustomModel(customModels, decodedModelName);
      if (matched) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(mapListedCustomModel(matched, true)));
        return;
      }
      if (isReservedCustomSelector(dataDirectory, allConfiguredModels, decodedModelName)) {
        writeJsonError(res, 404, `Custom model '${decodedModelName}' is disabled or unavailable.`);
        return;
      }
      proxyToGoogle(req, res, fullBody);
      return;
    }

    // 3a. Intercept Cloud Code countTokens requests
    if (req.method === 'POST' && requestPathname === '/v1internal:countTokens') {
      try {
        const reqJson = JSON.parse(bodyStr) as Record<string, unknown>;
        const modelName = reqJson.model;
        const modelId = reqJson.modelId ?? reqJson.model_id;
        const allConfiguredModels = loadCustomModels({ includeDisabled: true });
        const customModels = allConfiguredModels.filter((m) => m.enabled !== false);
        const matchedCustom = matchCustomModel(customModels, modelName, modelId);
        if (matchedCustom) {
          const countBody = (
            reqJson.request && typeof reqJson.request === 'object' ? reqJson.request : reqJson
          ) as GeminiBody;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ totalTokens: estimateCustomModelTokens(countBody) }));
          return;
        }
        if (isReservedCustomSelector(dataDirectory, allConfiguredModels, modelName, modelId)) {
          writeJsonError(res, 404, 'Requested custom model is disabled or unavailable.');
          return;
        }
        proxyToGoogle(req, res, fullBody);
        return;
      } catch {
        writeJsonError(res, 400, 'Invalid Cloud Code countTokens request body');
        return;
      }
    }

    // 3b. Intercept Cloud Code generation stream or non-stream requests
    const isCloudCodeStream =
      requestPathname === '/v1internal:streamGenerateContent' || requestPathname === '/v1internal:generateContent';
    if (req.method === 'POST' && isCloudCodeStream) {
      try {
        const reqJson = JSON.parse(bodyStr) as Record<string, unknown>;
        const modelName = reqJson.model;
        const modelId = reqJson.modelId ?? reqJson.model_id;
        log.info(
          `[Proxy] Cloud Code generation request model: ${modelName}, modelId: ${modelId}, url: ${sanitizeUrlForLog(req.url)}, bodyKeys: ${Object.keys(reqJson).join(',')}`,
        );
        {
          const allConfiguredModels = loadCustomModels({ includeDisabled: true });
          const customModels = allConfiguredModels.filter((m) => m.enabled !== false);
          const actualGeminiBody = { ...((reqJson.request || reqJson) as GeminiRequestBody) };
          if (typeof reqJson.sessionId === 'string') actualGeminiBody.sessionId = reqJson.sessionId;
          if (typeof reqJson.conversationId === 'string') actualGeminiBody.conversationId = reqJson.conversationId;
          if (!actualGeminiBody.labels && reqJson.labels && typeof reqJson.labels === 'object')
            actualGeminiBody.labels = reqJson.labels as Record<string, unknown>;
          const requestedCustomModel = matchCustomModel(customModels, modelName, modelId);
          const prepared = subagentRouting.prepareRequest(
            actualGeminiBody,
            (selector) => resolveConfiguredSubagentModel(allConfiguredModels, selector)?.name,
            requestedCustomModel?.name,
          );
          const matchedCustomModel = prepared.modelName
            ? resolveConfiguredSubagentModel(allConfiguredModels, prepared.modelName)
            : requestedCustomModel;
          if (prepared.modelName && !matchedCustomModel) {
            writeJsonError(res, 503, `Subagent target model '${prepared.modelName}' is disabled or unavailable.`);
            return;
          }
          const swarmDefaultWorkerModel = readSafeRolesConfigState(dataDirectory).config.swarmDefaultWorkerModel;
          if (matchedCustomModel) {
            attachSwarmRoutingConfig(prepared.context, allConfiguredModels, swarmDefaultWorkerModel);
            log.info(
              `[Proxy] Intercepting Cloud Code generation for custom model: ${modelName} => ${matchedCustomModel.displayName}`,
            );
            const isStream = requestPathname === '/v1internal:streamGenerateContent' || req.url!.includes('alt=sse');
            // Resolve fileData URIs then route to translator
            resolveFileData(
              prepared.body as GeminiRequestBody,
              req.headers as Record<string, string | string[] | undefined>,
              res,
            )
              .then(() => {
                handleCustomModelRequest(
                  res,
                  matchedCustomModel,
                  prepared.body as GeminiRequestBody,
                  isStream,
                  true,
                  prepared as Parameters<typeof runCustomModelRequest>[7],
                  allConfiguredModels,
                );
              })
              .catch((err) => {
                log.warn('[Proxy] File resolution failed:', (err as Error)?.message || String(err));
                writeJsonError(res, 400, (err as Error)?.message || 'Failed to resolve attached file data.');
              });
            return;
          }
          if (isReservedCustomSelector(dataDirectory, allConfiguredModels, modelName, modelId)) {
            writeJsonError(res, 404, 'Requested custom model is disabled or unavailable.');
            return;
          }
          // Restore history and expose custom subagent selectors to native parents,
          // preserving the original placement of Cloud Code envelope metadata.
          const nativeBody = {
            ...((reqJson.request || reqJson) as Record<string, unknown>),
            contents: prepared.body.contents,
            tools: prepared.body.tools,
          };
          const forwarded = reqJson.request ? { ...reqJson, request: nativeBody } : { ...reqJson, ...nativeBody };
          const includeSwarmForNative =
            Boolean(swarmDefaultWorkerModel) ||
            Boolean(prepared.context.modelName && prepared.context.modelName !== prepared.context.httpModelName);
          const enableNativeSubagent = hasSubagentTool(actualGeminiBody, includeSwarmForNative);
          if (enableNativeSubagent) {
            attachSwarmRoutingConfig(prepared.context, allConfiguredModels, swarmDefaultWorkerModel);
          }
          proxyToGoogle(
            req,
            res,
            Buffer.from(JSON.stringify(forwarded)),
            enableNativeSubagent
              ? {
                  context: prepared.context,
                  resolve: (selector) => resolveConfiguredSubagentModel(allConfiguredModels, selector)?.name,
                }
              : undefined,
          );
          return;
        }
      } catch (err) {
        if (err instanceof SubagentRoutingError) {
          writeJsonError(res, err.status, err.message);
          return;
        }
        log.error('[Proxy] Failed to parse Cloud Code stream body:', err);
        writeJsonError(res, 400, 'Invalid Cloud Code generation request body');
        return;
      }
    }

    // 4. Intercept standard generateContent / streamGenerateContent / countTokens request
    const standardMatch = requestPathname.match(
      /^\/(?:v1|v1beta)\/(models\/.+?):(generateContent|streamGenerateContent|countTokens)$/,
    );
    const standardAction = standardMatch?.[2];
    const isStandardStream = standardAction === 'streamGenerateContent';

    if (req.method === 'POST' && standardMatch) {
      let matchedModelName: string;
      try {
        matchedModelName = decodeURIComponent(standardMatch[1]);
      } catch {
        writeJsonError(res, 400, 'Invalid model URL encoding');
        return;
      }
      if (hasPersonalGeminiApiKey(req, requestUrl) && !isExplicitCustomPlaceholder(matchedModelName)) {
        proxyToGoogle(req, res, fullBody);
        return;
      }
      const allConfiguredModels = loadCustomModels({ includeDisabled: true });
      const customModels = allConfiguredModels.filter((m) => m.enabled !== false);
      if (standardAction === 'countTokens') {
        try {
          const parsedCountBody = JSON.parse(bodyStr) as Record<string, unknown>;
          const matchedCustom = matchCustomModel(customModels, matchedModelName);
          if (matchedCustom) {
            const countTarget = (
              parsedCountBody.generateContentRequest && typeof parsedCountBody.generateContentRequest === 'object'
                ? parsedCountBody.generateContentRequest
                : parsedCountBody
            ) as GeminiBody;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ totalTokens: estimateCustomModelTokens(countTarget) }));
            return;
          }
          if (isReservedCustomSelector(dataDirectory, allConfiguredModels, matchedModelName)) {
            writeJsonError(res, 404, `Custom model '${matchedModelName}' is disabled or unavailable.`);
            return;
          }
          proxyToGoogle(req, res, fullBody);
          return;
        } catch {
          writeJsonError(res, 400, 'Invalid JSON countTokens request body');
          return;
        }
      }
      try {
        const geminiBody = JSON.parse(bodyStr) as GeminiRequestBody;
        const requestedCustomModel = matchCustomModel(customModels, matchedModelName);
        const prepared = subagentRouting.prepareRequest(
          geminiBody,
          (selector) => resolveConfiguredSubagentModel(allConfiguredModels, selector)?.name,
          requestedCustomModel?.name,
        );
        const matchedCustomModel = prepared.modelName
          ? resolveConfiguredSubagentModel(allConfiguredModels, prepared.modelName)
          : requestedCustomModel;
        if (prepared.modelName && !matchedCustomModel) {
          writeJsonError(res, 503, `Subagent target model '${prepared.modelName}' is disabled or unavailable.`);
          return;
        }
        const swarmDefaultWorkerModel = readSafeRolesConfigState(dataDirectory).config.swarmDefaultWorkerModel;
        if (matchedCustomModel) {
          attachSwarmRoutingConfig(prepared.context, allConfiguredModels, swarmDefaultWorkerModel);
          resolveFileData(
            prepared.body as GeminiRequestBody,
            req.headers as Record<string, string | string[] | undefined>,
            res,
          )
            .then(() => {
              handleCustomModelRequest(
                res,
                matchedCustomModel,
                prepared.body as GeminiRequestBody,
                isStandardStream,
                false,
                prepared as Parameters<typeof runCustomModelRequest>[7],
                allConfiguredModels,
              );
            })
            .catch((err) => {
              log.warn('[Proxy] File resolution failed:', (err as Error)?.message || String(err));
              writeJsonError(res, 400, (err as Error)?.message || 'Failed to resolve attached file data.');
            });
          return;
        }
        if (isReservedCustomSelector(dataDirectory, allConfiguredModels, matchedModelName)) {
          writeJsonError(res, 404, `Custom model '${matchedModelName}' is disabled or unavailable.`);
          return;
        }
        const includeSwarmForNative =
          Boolean(swarmDefaultWorkerModel) ||
          Boolean(prepared.context.modelName && prepared.context.modelName !== prepared.context.httpModelName);
        const enableNativeSubagent = hasSubagentTool(geminiBody, includeSwarmForNative);
        if (enableNativeSubagent) {
          attachSwarmRoutingConfig(prepared.context, allConfiguredModels, swarmDefaultWorkerModel);
        }
        proxyToGoogle(
          req,
          res,
          Buffer.from(JSON.stringify({ ...geminiBody, contents: prepared.body.contents, tools: prepared.body.tools })),
          enableNativeSubagent
            ? {
                context: prepared.context,
                resolve: (selector) => resolveConfiguredSubagentModel(allConfiguredModels, selector)?.name,
              }
            : undefined,
        );
        return;
      } catch (e) {
        log.error('[Proxy] JSON parse error in request body:', e);
        writeJsonError(
          res,
          e instanceof SubagentRoutingError ? e.status : 400,
          e instanceof SubagentRoutingError ? e.message : 'Invalid JSON request body',
        );
        return;
      }
    }

    // 5. Fallback: transparent proxy to Google
    proxyToGoogle(req, res, fullBody);
  });
}

// ─── Server Start/Stop ────────────────────────────────────────────────────

export async function startProxy(options: ProxyStartOptions = {}): Promise<number> {
  if (stoppingProxy) await stoppingProxy;
  if (server?.listening && proxyPort) return proxyPort;
  if (startingProxy) return startingProxy;

  if (options.port !== undefined && (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535)) {
    throw new Error('Proxy port must be an integer between 1 and 65535');
  }
  if (
    options.shutdownGraceMs !== undefined &&
    (!Number.isInteger(options.shutdownGraceMs) || options.shutdownGraceMs < 0 || options.shutdownGraceMs > 60000)
  ) {
    throw new Error('Proxy shutdown grace must be an integer between 0 and 60000 milliseconds');
  }
  serviceDataDirectory = options.dataDirectory ? path.resolve(options.dataDirectory) : undefined;
  languageServerRoutingEnabled = options.allowLanguageServerRouting !== false;
  resetOrchestratorRolesState();
  shutdownGraceMs = options.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE_MS;
  cloudCodeRouting = options.ideCloudCodeRouting ? new CloudCodeRouting() : undefined;
  advertiseModelUrlEnabled = options.advertiseModelUrl === true;
  aicodeOrigin = options.aicodeOrigin ? options.aicodeOrigin.replace(/\/+$/, '') : DEFAULT_AICODE_ORIGIN;
  const requiredPort = options.port ?? getRequiredProxyPort(require('electron').app.getAppPath());
  const newServer = http.createServer((req, res) => {
    if (!guardLoopbackRequest(req, res, currentLanguageServerPort())) return;
    // Already-connected clients can pipeline another request while the listener drains.
    // Do not start new upstream work after cancellation has begun.
    if (rejectDuringShutdown(res)) return;
    if (!options.handleManagement?.(req, res)) handleRequest(req, res);
  });
  server = newServer;
  startCleanupInterval();
  startingProxy = listenProxy(newServer, requiredPort ?? 50999, requiredPort === undefined)
    .then((port) => {
      proxyPort = port;
      try {
        syncCustomModelCatalogFromDisk?.(path.dirname(getCustomModelsPath()));
      } catch {
        // Best-effort startup catalog manifest sync.
      }
      log.info(`[Proxy] Server listening on http://127.0.0.1:${proxyPort}`);
      return proxyPort;
    })
    .catch((error) => {
      stopCleanupInterval();
      resetOrchestratorRolesState();
      advertiseModelUrlEnabled = false;
      server = null;
      proxyPort = 0;
      log.error('[Proxy] Startup failed:', error);
      throw error;
    })
    .finally(() => {
      startingProxy = null;
    });
  return startingProxy;
}

export function stopProxy(): Promise<void> {
  if (stoppingProxy) return stoppingProxy;
  stoppingProxy = (async () => {
    // A shutdown requested during startup must also close the listener once ready.
    if (startingProxy) {
      try {
        await startingProxy;
      } catch {
        // A failed start already cleared its server and cleanup interval.
      }
    }
    stopCleanupInterval();
    stopCustomRequests();
    cloudCodeRouting?.clear();
    if (server) {
      const closingServer = server;
      await new Promise<void>((resolve) => {
        // Native upstream streams and incomplete HTTP bodies are not necessarily
        // canceled by stopCustomRequests. Never let them hold application quit open.
        const timer = setTimeout(() => {
          closingServer.closeAllConnections();
          stopUpstreams();
        }, shutdownGraceMs);
        timer.unref();
        closingServer.close(() => {
          clearTimeout(timer);
          resolve();
        });
      });
      log.info('[Proxy] Server stopped');
    }
    // A disconnected downstream or buffered catalogue response may leave an
    // upstream alive even after the inbound listener has finished closing.
    stopUpstreams();
    // Final native responses may create routing markers while shutdown drains.
    subagentRouting.clear();
    if (typeof invalidateCustomModelsCache === 'function') {
      invalidateCustomModelsCache();
    }
    activeUnreadableModels = [];
    resetOrchestratorRolesState();
    advertiseModelUrlEnabled = false;
    aicodeOrigin = DEFAULT_AICODE_ORIGIN;
    server = null;
    proxyPort = 0;
  })().finally(() => {
    stoppingProxy = null;
  });
  return stoppingProxy;
}

export function getProxyPort(): number {
  return proxyPort;
}
