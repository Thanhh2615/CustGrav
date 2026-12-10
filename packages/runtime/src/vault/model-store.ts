/** Backward-compatible model storage shared by the addon and proxy. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  DEFAULT_ORCHESTRATOR_ROLES_CONFIG,
  validateCustomModel,
  validateOrchestratorRolesConfig,
  type OrchestratorRoleListPair,
  type OrchestratorRolesConfig,
} from './schema-validator';
export type { OrchestratorRoleListPair, OrchestratorRolesConfig };
import { isCodexLocalModel, type ModelAuthMode } from '../fleet/codex-auth';
import { isApiFormat, resolveApiFormat } from '../catalog/providers';
import { allocateModelIdentities, readModelIdentitiesSnapshot } from '../catalog/model-identity';
import {
  acquireFileLockAsync,
  acquireFileLockSync,
  releaseFileLock,
  renameWithRetrySync,
  unlinkWithRetrySync,
} from './file-lock';
import { writeCustomModelCatalog, type CatalogSourceModel } from '../catalog/catalog-manifest';
import { scrubSensitiveLogText } from '../engine/http-helpers';

export { writeCustomModelCatalog };

/**
 * Startup sync helper: writes custom_model_catalog.json if custom_models.json exists,
 * using a read-only identity snapshot so custom_model_identities.json is never created prematurely.
 */
export function syncCustomModelCatalogFromDisk(dataDirectory: string): boolean {
  const resolvedDir = path.resolve(dataDirectory);
  const modelsPath = path.join(resolvedDir, 'custom_models.json');
  if (!fs.existsSync(modelsPath)) return false;
  const models = readModelConfig(modelsPath);
  const identities = readModelIdentitiesSnapshot(resolvedDir, models);
  return writeCustomModelCatalog(resolvedDir, models as CatalogSourceModel[], identities);
}

export interface ReasoningEffortTarget {
  name: string;
  provider?: string;
  apiUrl?: string;
  externalModelName?: string;
  apiFormat?: string;
}

export interface GatewayReconcileOptions {
  gatewayOrigin: string;
  pruneRemoved?: boolean;
}

export interface GatewayReconcileResult {
  added: number;
  updated: number;
  removed: number;
  skippedCollisions: number;
  count: number;
  changed: boolean;
}

const GATEWAY_PRESERVED_LOCAL_FIELDS = [
  'enabled',
  'reasoningEffort',
  'compactionThresholdPercent',
  'compactionReasoningEffort',
  'nativeRoles',
  'fallbackModels',
  'maxRetries',
  'timeoutMs',
] as const;

/** Error carrying an HTTP-style status the IPC wrapper forwards to the renderer. */
export function statusError(status: number, message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

export function parseUrlOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => canonicalValue(item));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const child = (value as Record<string, unknown>)[key];
      if (child !== undefined) out[key] = canonicalValue(child);
    }
    return out;
  }
  return value;
}

function safeDecodeSecret(value: string | undefined, codec: SecretCodec): string | undefined {
  try {
    return decodeSecret(value, codec);
  } catch {
    return undefined;
  }
}

function gatewayEntriesEqual(prev: ModelEntry, next: ModelEntry, codec: SecretCodec): boolean {
  const prevSecret = safeDecodeSecret(prev.apiKey, codec);
  const nextSecret = safeDecodeSecret(next.apiKey, codec);
  if (prevSecret === undefined || nextSecret === undefined || prevSecret !== nextSecret) return false;
  const prevRest = { ...prev };
  delete prevRest.apiKey;
  delete prevRest.encrypted;
  const nextRest = { ...next };
  delete nextRest.apiKey;
  delete nextRest.encrypted;
  return JSON.stringify(canonicalValue(prevRest)) === JSON.stringify(canonicalValue(nextRest));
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
  authMode?: ModelAuthMode;
  nativeRoles?: ('orchestrator' | 'executor')[];
  encrypted?: boolean;
  [key: string]: unknown;
}

export interface SecretCodec {
  encryptString(value: string): string;
  decryptString(value: string): string;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object');
  return value as Record<string, unknown>;
}

/** Accept flat legacy files and provider-group exports without losing model overrides. */
export function normalizeModelConfig(payload: unknown): ModelEntry[] {
  let value = payload;
  if (typeof value === 'string') {
    const text = value.trim();
    if (text.length > 4 * 1024 * 1024) throw new Error('Model import exceeds 4 MB');
    try {
      value = JSON.parse(text);
    } catch {
      value = JSON.parse(Buffer.from(text, 'base64').toString('utf8'));
    }
  }
  let entries: unknown[];
  if (Array.isArray(value)) entries = value;
  else {
    const root = object(value);
    if (Array.isArray(root.models)) entries = root.models;
    else if (Array.isArray(root.providers)) {
      entries = root.providers.flatMap((entry) => {
        const provider = object(entry);
        if (!Array.isArray(provider.models)) throw new Error('Provider models must be an array');
        return provider.models.map((item) => {
          const model = typeof item === 'string' ? { id: item } : object(item);
          const external = String(model.externalModelName || model.id || model.name || '');
          const { models: _models, id: _id, name: _name, ...defaults } = provider;
          return {
            ...defaults,
            ...model,
            name: model.name || `models/${String(provider.id || provider.provider || 'custom')}-${external}`,
            provider: model.provider || provider.provider || 'custom',
            externalModelName: external,
            enabled: provider.enabled !== false && model.enabled !== false,
          };
        });
      });
    } else throw new Error('Configuration must contain a models or providers array');
  }
  if (entries.length > 5000) throw new Error('Too many models (maximum 5000)');
  return entries.map((entry) => {
    const model = { ...object(entry) };
    if (model.extraHeaders && !model.customHeaders) model.customHeaders = model.extraHeaders;
    if (model.useRawBaseUrl !== undefined && model.rawUrl === undefined) model.rawUrl = model.useRawBaseUrl;
    if (model.supportsImages !== undefined && model.supportsVision === undefined)
      model.supportsVision = model.supportsImages;
    if (typeof model.fallbackModel === 'string') {
      const fallback = model.fallbackModel.trim();
      if (fallback && !model.fallbackModels) model.fallbackModels = [fallback];
    }
    delete model.fallbackModel;
    delete model.extraHeaders;
    delete model.useRawBaseUrl;
    delete model.supportsImages;
    model.externalModelName ||= typeof model.name === 'string' ? model.name.replace(/^models\//, '') : '';
    return model as unknown as ModelEntry;
  });
}

export function readModelConfig(filename: string): ModelEntry[] {
  try {
    return normalizeModelConfig(JSON.parse(fs.readFileSync(filename, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export function writeJsonAtomic(filename: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8' });
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    renameWithRetrySync(temporary, filename);
  } finally {
    if (fs.existsSync(temporary)) unlinkWithRetrySync(temporary);
  }
}

export const ENCRYPTED_SECRET_PREFIX_RE = /^(?:enc:|local-gcm:|fallback:|DECRYPTION_FAILED)/;

export function hasEncryptedSecretPrefix(value: unknown): value is string {
  return typeof value === 'string' && ENCRYPTED_SECRET_PREFIX_RE.test(value);
}

export function isMaskedSecret(value: unknown): boolean {
  return typeof value === 'string' && (value === '********' || /^\*{3,}$/.test(value));
}

function nonEmptyEmail(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export function decodeSecret(value: string | undefined, codec: SecretCodec): string {
  if (!value || value === 'none') return '';
  const decoded = codec.decryptString(value);
  if (!decoded || decoded.startsWith('DECRYPTION_FAILED'))
    throw new Error('Saved key cannot be decrypted on this machine. Enter it again.');
  return decoded;
}

export function redactModel(model: ModelEntry): ModelEntry {
  const result = { ...model };
  result.apiKey = model.apiKey && model.apiKey !== 'none' ? '********' : '';
  if (model.customHeaders && typeof model.customHeaders === 'object') {
    result.customHeaders = Object.fromEntries(Object.keys(model.customHeaders).map((key) => [key, '********']));
  }
  if (Array.isArray(model.googleAccounts)) {
    result.googleAccounts = model.googleAccounts.map((account) => {
      const masked = { ...account };
      for (const field of ['accessToken', 'refreshToken', 'clientSecret'])
        if (masked[field]) masked[field] = '********';
      return masked;
    });
  }
  return result;
}

export interface CredentialTransitionInput {
  next: {
    provider: string;
    apiUrl: string;
    apiKey?: string;
    authMode?: ModelAuthMode;
    customHeaders?: Record<string, unknown>;
    googleAccounts?: unknown[];
  };
  existing?: {
    provider: string;
    apiUrl: string;
    apiKey?: string;
    authMode?: unknown;
    googleAccounts?: unknown[];
  };
  originChanged: boolean;
  suppliedApiKey: string | undefined;
  suppliedCustomHeaders?: Record<string, string>;
  suppliedGoogleAccounts?: unknown[];
  treatExistingKeyEchoAsMasked?: boolean;
}

const GOOGLE_ACCOUNT_SECRET_FIELDS = ['accessToken', 'refreshToken', 'clientSecret'] as const;

function hasReusedGoogleAccountSecret(
  nextAccounts: unknown[] | undefined,
  existingAccounts: unknown[] | undefined,
  suppliedGoogleAccounts: unknown[] | undefined,
  treatExistingKeyEchoAsMasked: boolean,
): boolean {
  if (!Array.isArray(existingAccounts) || existingAccounts.length === 0) return false;
  if (!Array.isArray(nextAccounts) || nextAccounts.length === 0) return false;
  const storedById = new Map<string, Record<string, unknown>>();
  for (const entry of existingAccounts) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.id === 'string' && record.id) storedById.set(record.id, record);
  }
  if (storedById.size === 0) return false;
  const hasAnyStoredSecret = [...storedById.values()].some((stored) =>
    GOOGLE_ACCOUNT_SECRET_FIELDS.some((field) => typeof stored[field] === 'string' && Boolean(stored[field])),
  );
  if (treatExistingKeyEchoAsMasked && suppliedGoogleAccounts === undefined && hasAnyStoredSecret) {
    return true;
  }
  for (const entry of nextAccounts) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const candidate = entry as Record<string, unknown>;
    const id = typeof candidate.id === 'string' ? candidate.id : '';
    const stored = id ? storedById.get(id) : undefined;
    if (!stored) continue;
    for (const field of GOOGLE_ACCOUNT_SECRET_FIELDS) {
      const savedSecret = stored[field];
      if (typeof savedSecret !== 'string' || !savedSecret) continue;
      const supplied = candidate[field];
      const echoed = treatExistingKeyEchoAsMasked && supplied !== undefined && supplied === savedSecret;
      if (supplied === undefined || isMaskedSecret(supplied) || echoed) {
        return true;
      }
    }
  }
  return false;
}

export function validateCredentialTransition({
  next,
  existing,
  originChanged,
  suppliedApiKey,
  suppliedCustomHeaders,
  suppliedGoogleAccounts,
  treatExistingKeyEchoAsMasked = false,
}: CredentialTransitionInput): {
  authModeChanged: boolean;
  prevAuthMode: ModelAuthMode | undefined;
  nextAuthMode: ModelAuthMode;
} {
  const prevAuthMode: ModelAuthMode | undefined = existing
    ? isCodexLocalModel(existing)
      ? 'codex-local'
      : 'api-key'
    : undefined;
  const nextAuthMode: ModelAuthMode = isCodexLocalModel(next) ? 'codex-local' : 'api-key';
  const authModeChanged = Boolean(existing && prevAuthMode !== nextAuthMode);
  if (existing && (next.provider !== existing.provider || originChanged || authModeChanged)) {
    const keyIsUnchanged =
      treatExistingKeyEchoAsMasked && suppliedApiKey !== undefined && suppliedApiKey === existing.apiKey;
    const keyBlocked =
      Boolean(existing.apiKey && existing.apiKey !== 'none') &&
      ((!authModeChanged && (!suppliedApiKey || isMaskedSecret(suppliedApiKey) || keyIsUnchanged)) ||
        (authModeChanged &&
          (isMaskedSecret(suppliedApiKey) || keyIsUnchanged || (nextAuthMode === 'api-key' && !suppliedApiKey))));
    const headersBlocked =
      Object.values(next.customHeaders || {}).some(isMaskedSecret) ||
      Boolean(
        treatExistingKeyEchoAsMasked &&
        suppliedCustomHeaders === undefined &&
        Object.keys(next.customHeaders || {}).length,
      );
    const googleAccountsBlocked = hasReusedGoogleAccountSecret(
      next.googleAccounts,
      existing.googleAccounts,
      suppliedGoogleAccounts,
      treatExistingKeyEchoAsMasked,
    );
    if (keyBlocked || headersBlocked || googleAccountsBlocked) {
      throw new Error(
        authModeChanged
          ? 'Enter fresh credentials when changing the authentication mode'
          : 'Enter fresh credentials when changing the provider or server address',
      );
    }
  }
  return { authModeChanged, prevAuthMode, nextAuthMode };
}

const MODEL_ROLES_CHANGED_MESSAGE = 'Saved model or its native roles changed. Reload and try again.';
const GUARDED_MODEL_NAME_FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_GUARDED_MODEL_NAME_LENGTH = 128;

function assertNativeRoleList(value: unknown, label: string): ('orchestrator' | 'executor')[] {
  if (!Array.isArray(value) || value.length > 2 || Object.getOwnPropertySymbols(value).length > 0) {
    throw statusError(400, `${label} must be an array of native roles`);
  }
  const seen = new Set<'orchestrator' | 'executor'>();
  const roles: ('orchestrator' | 'executor')[] = [];
  for (let i = 0; i < value.length; i++) {
    const desc = Object.getOwnPropertyDescriptor(value, i);
    if (!desc || 'get' in desc || 'set' in desc || !('value' in desc)) {
      throw statusError(400, `${label} must contain distinct orchestrator or executor roles`);
    }
    const role = desc.value;
    if ((role !== 'orchestrator' && role !== 'executor') || seen.has(role)) {
      throw statusError(400, `${label} must contain distinct orchestrator or executor roles`);
    }
    seen.add(role);
    roles.push(role);
  }
  return roles;
}

function assertGuardedNativeRolesInput(
  name: unknown,
  nativeRoles: unknown,
  expectedNativeRoles: unknown,
): {
  nextSnapshot: ('orchestrator' | 'executor')[];
  expectedSnapshot: ('orchestrator' | 'executor')[];
} {
  if (
    typeof name !== 'string' ||
    !name ||
    name !== name.trim() ||
    name.length > MAX_GUARDED_MODEL_NAME_LENGTH ||
    /[\x00-\x1f\x7f]/.test(name) ||
    GUARDED_MODEL_NAME_FORBIDDEN.has(name)
  ) {
    throw statusError(400, 'Invalid saved model name');
  }
  return {
    nextSnapshot: assertNativeRoleList(nativeRoles, 'nativeRoles'),
    expectedSnapshot: assertNativeRoleList(expectedNativeRoles, 'expectedNativeRoles'),
  };
}

/** All writes are atomic read/modify/write operations serialized per store path. */
export class ModelStore {
  private static readonly activeWrites = new Set<string>();
  private static readonly writeQueues = new Map<string, Promise<void>>();

  constructor(
    readonly filename: string,
    readonly codec: SecretCodec,
    readonly pendingAccount?: (id: string) => Record<string, unknown> | undefined,
  ) {}

  private lockKey(): string {
    return path.resolve(this.filename);
  }

  private withWriteLock<T>(operation: () => T): T {
    const key = this.lockKey();
    if (ModelStore.activeWrites.has(key)) {
      throw new Error('Concurrent model store write is already in progress');
    }
    ModelStore.activeWrites.add(key);
    const lockPath = `${this.filename}.lock`;
    const token = randomUUID();
    let acquired = false;
    try {
      acquireFileLockSync(lockPath, token, { label: 'model store' });
      acquired = true;
      return operation();
    } finally {
      if (acquired) releaseFileLock(lockPath, token);
      ModelStore.activeWrites.delete(key);
    }
  }

  private async withWriteLockAsync<T>(operation: () => T | Promise<T>): Promise<T> {
    return this.runSerialized(async () => {
      const key = this.lockKey();
      if (ModelStore.activeWrites.has(key)) {
        throw new Error('Concurrent model store write is already in progress');
      }
      ModelStore.activeWrites.add(key);
      const lockPath = `${this.filename}.lock`;
      const token = randomUUID();
      let acquired = false;
      try {
        await acquireFileLockAsync(lockPath, token, { label: 'model store' });
        acquired = true;
        return await operation();
      } finally {
        if (acquired) releaseFileLock(lockPath, token);
        ModelStore.activeWrites.delete(key);
      }
    });
  }

  runSerialized<T>(task: () => Promise<T> | T): Promise<T> {
    const key = this.lockKey();
    const previous = ModelStore.writeQueues.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => task());
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    ModelStore.writeQueues.set(key, tail);
    void tail.finally(() => {
      if (ModelStore.writeQueues.get(key) === tail) {
        ModelStore.writeQueues.delete(key);
      }
    });
    return run;
  }

  read(): ModelEntry[] {
    return readModelConfig(this.filename);
  }
  list(): ModelEntry[] {
    return this.read().map(redactModel);
  }

  private prepare(input: ModelEntry, existing?: ModelEntry): ModelEntry {
    const model = { ...input };
    delete model.originalName;
    delete model.copyFrom;
    // Management response metadata is allocated locally, never imported or
    // accepted from an editor payload as an authoritative native identity.
    delete model.nativeCatalogId;
    delete model.nativeModelId;
    delete model.nativePickerAvailable;
    delete model.nativePickerError;
    delete model.nativeContextWindow;
    delete model.nativeMaxOutputTokens;
    delete model.nativeModelExperiments;
    delete model.effectiveReasoningEfforts;
    if (!model.name?.startsWith('models/')) model.name = `models/${model.name || ''}`;
    if (model.name === 'models/') throw new Error('Model name is required');
    const valid = validateCustomModel(model);
    if (!valid.valid) throw new Error(valid.error);
    if (Array.isArray(model.nativeRoles) && model.nativeRoles.length === 0) delete model.nativeRoles;
    let originChanged = false;
    if (existing) {
      try {
        originChanged = new URL(model.apiUrl).origin !== new URL(existing.apiUrl).origin;
      } catch {
        originChanged = true;
      }
    }
    const { authModeChanged, nextAuthMode } = validateCredentialTransition({
      next: {
        ...model,
        googleAccounts: Array.isArray(model.googleAccounts) ? model.googleAccounts : undefined,
      },
      existing: existing
        ? {
            ...existing,
            googleAccounts: Array.isArray(existing.googleAccounts) ? existing.googleAccounts : undefined,
          }
        : undefined,
      originChanged,
      suppliedApiKey: model.apiKey,
      suppliedGoogleAccounts: Array.isArray(input.googleAccounts) ? input.googleAccounts : undefined,
    });
    if (authModeChanged && nextAuthMode === 'codex-local' && (model.apiKey === undefined || model.apiKey === 'none')) {
      model.apiKey = '';
      model.encrypted = false;
    } else if (isMaskedSecret(model.apiKey) || model.apiKey === undefined) {
      if (isMaskedSecret(model.apiKey) && !existing?.apiKey) throw new Error('Enter a key for this new model');
      model.apiKey = existing?.apiKey || '';
      model.encrypted = existing?.encrypted || false;
      if (model.apiKey && !model.encrypted) {
        model.apiKey = this.codec.encryptString(decodeSecret(model.apiKey, this.codec));
        model.encrypted = true;
      }
    } else {
      if (hasEncryptedSecretPrefix(model.apiKey))
        throw new Error('Machine-encrypted keys cannot be imported. Enter a fresh key.');
      const plain = decodeSecret(model.apiKey, this.codec);
      model.apiKey = plain ? this.codec.encryptString(plain) : '';
      model.encrypted = !!plain;
    }
    if (model.customHeaders && typeof model.customHeaders === 'object') {
      const old = (existing?.customHeaders || {}) as Record<string, string>;
      model.customHeaders = Object.fromEntries(
        Object.entries(model.customHeaders).map(([key, value]) => {
          if (isMaskedSecret(value)) {
            if (!old[key]) throw new Error(`Enter a value for header ${key}`);
            return [key, existing?.encryptedHeaders ? old[key] : this.codec.encryptString(old[key])];
          }
          const supplied = String(value);
          if (hasEncryptedSecretPrefix(supplied))
            throw new Error(`Header ${key} contains a machine-encrypted value. Enter a fresh value.`);
          return [key, this.codec.encryptString(supplied)];
        }),
      );
      model.encryptedHeaders = true;
    }
    if (Array.isArray(model.googleAccounts)) {
      const previous = Array.isArray(existing?.googleAccounts) ? existing.googleAccounts : [];
      const ids = new Set<string>();
      model.googleAccounts = model.googleAccounts.map((input) => {
        const account = { ...object(input) };
        if (typeof account.id !== 'string' || !account.id) throw new Error('Google account id is required');
        if (ids.has(account.id)) throw new Error('Duplicate Google account id');
        ids.add(account.id);
        const stored = previous.find((item) => item.id === account.id);
        const pending = this.pendingAccount?.(account.id);
        const source = stored || pending;
        if (!nonEmptyEmail(account.email)) {
          const fallbackEmail = nonEmptyEmail(stored?.email) ?? nonEmptyEmail(pending?.email);
          if (fallbackEmail) account.email = fallbackEmail;
        }
        for (const field of ['accessToken', 'refreshToken', 'clientSecret']) {
          const value = account[field];
          if (isMaskedSecret(value) || value === undefined) {
            if (isMaskedSecret(value) && !source?.[field])
              throw new Error('Account credentials expired or unavailable; sign in or import them again');
            if (source?.[field])
              account[field] =
                stored && existing?.encryptedGoogleAccounts
                  ? source[field]
                  : this.codec.encryptString(String(source[field]));
            else delete account[field];
          } else if (value) {
            if (typeof value !== 'string' || hasEncryptedSecretPrefix(value))
              throw new Error('Enter fresh account credentials instead of a machine-encrypted token');
            account[field] = this.codec.encryptString(value);
          }
        }
        return account;
      });
      model.encryptedGoogleAccounts = true;
    }
    return model;
  }

  private syncCatalog(models: ModelEntry[]): void {
    const dir = path.dirname(this.filename);
    const unique: ModelEntry[] = [];
    const seen = new Set<string>();
    for (const model of models) {
      if (typeof model?.name === 'string' && model.name && !seen.has(model.name)) {
        seen.add(model.name);
        unique.push(model);
      }
    }
    try {
      let identities;
      try {
        identities = allocateModelIdentities(dir, unique);
      } catch {
        identities = readModelIdentitiesSnapshot(dir, unique);
      }
      writeCustomModelCatalog(dir, unique as CatalogSourceModel[], identities);
    } catch {
      // Manifest sync is best-effort and must never fail model persistence.
    }
  }

  private applySave(input: ModelEntry & { originalName?: string; copyFrom?: string }): void {
    const models = this.read();
    const target = input.name?.startsWith('models/') ? input.name : `models/${input.name}`;
    const sourceName = input.originalName || input.copyFrom || target;
    const existing = models.find((model) => model.name === sourceName);
    if ((input.originalName || input.copyFrom) && !existing) throw new Error('Original model no longer exists');
    if ((input.originalName || input.copyFrom) && sourceName !== target && models.some((m) => m.name === target)) {
      throw new Error('A model with that name already exists');
    }
    const prepared = this.prepare({ ...input, name: target }, existing);
    const replaceName = input.copyFrom ? target : sourceName;
    const index = models.findIndex((model) => model.name === replaceName);
    if (index < 0) models.push(prepared);
    else models[index] = prepared;
    if (input.originalName && sourceName !== target) {
      for (const model of models) {
        if (Array.isArray(model.fallbackModels))
          model.fallbackModels = model.fallbackModels.map((name) => (name === sourceName ? target : name));
      }
    }
    writeJsonAtomic(this.filename, { models });
    this.syncCatalog(models);
  }

  save(input: ModelEntry & { originalName?: string; copyFrom?: string }): void {
    this.withWriteLock(() => this.applySave(input));
  }

  saveAsync(input: ModelEntry & { originalName?: string; copyFrom?: string }): Promise<void> {
    return this.withWriteLockAsync(() => this.applySave(input));
  }

  private applyDelete(name: string): void {
    const models = this.read().filter((model) => model.name !== name);
    for (const model of models) {
      if (Array.isArray(model.fallbackModels))
        model.fallbackModels = model.fallbackModels.filter((item) => item !== name);
    }
    writeJsonAtomic(this.filename, { models });
    this.syncCatalog(models);
  }

  delete(name: string): void {
    this.withWriteLock(() => this.applyDelete(name));
  }

  deleteAsync(name: string): Promise<void> {
    return this.withWriteLockAsync(() => this.applyDelete(name));
  }

  private assertReasoningTarget(target: ReasoningEffortTarget): void {
    if (!target || typeof target.name !== 'string') throw new Error('Invalid model target');
  }

  private applySetReasoningEffort(target: ReasoningEffortTarget, effort: string | undefined): void {
    const models = this.read();
    const index = models.findIndex((model) => model.name === target.name);
    const model = models[index];
    const format = model
      ? resolveApiFormat(model.provider, isApiFormat(model.apiFormat) ? model.apiFormat : undefined)
      : undefined;
    const supportedFormat = isApiFormat(format);
    if (
      !model ||
      model.enabled === false ||
      model.supportsThinking === false ||
      model.provider !== target.provider ||
      model.apiUrl !== target.apiUrl ||
      model.externalModelName !== target.externalModelName ||
      (model.apiFormat ?? undefined) !== (target.apiFormat ?? undefined) ||
      !supportedFormat
    ) {
      throw new Error('The selected model changed or is unavailable');
    }
    const updated: ModelEntry = { ...model };
    if (effort === undefined) delete updated.reasoningEffort;
    else updated.reasoningEffort = effort;
    if (format === 'openai-responses') delete updated.thinkingBudget;
    const result = validateCustomModel(updated);
    if (!result.valid) throw new Error(result.error);
    models[index] = updated;
    writeJsonAtomic(this.filename, { models });
    this.syncCatalog(models);
  }

  setReasoningEffort(target: ReasoningEffortTarget, effort: string | undefined): void {
    this.assertReasoningTarget(target);
    this.withWriteLock(() => this.applySetReasoningEffort(target, effort));
  }

  async setReasoningEffortAsync(target: ReasoningEffortTarget, effort: string | undefined): Promise<void> {
    this.assertReasoningTarget(target);
    return this.withWriteLockAsync(() => this.applySetReasoningEffort(target, effort));
  }

  private applyGuardedSetNativeRoles(
    name: string,
    nativeRoles: ('orchestrator' | 'executor')[],
    expectedNativeRoles: ('orchestrator' | 'executor')[],
  ): ModelEntry {
    const models = this.read();
    const matches = models.filter((model) => model.name === name);
    if (matches.length !== 1) throw statusError(409, MODEL_ROLES_CHANGED_MESSAGE);
    const index = models.indexOf(matches[0]);
    const current = new Set(Array.isArray(matches[0].nativeRoles) ? matches[0].nativeRoles : []);
    const expected = new Set(expectedNativeRoles);
    if (current.size !== expected.size || [...expected].some((role) => !current.has(role))) {
      throw statusError(409, MODEL_ROLES_CHANGED_MESSAGE);
    }
    const updated: ModelEntry = { ...matches[0] };
    if (nativeRoles.length > 0) updated.nativeRoles = [...nativeRoles];
    else delete updated.nativeRoles;
    const result = validateCustomModel(updated);
    if (!result.valid) throw new Error(result.error);
    models[index] = updated;
    writeJsonAtomic(this.filename, { models });
    this.syncCatalog(models);
    return redactModel(updated);
  }

  private applySetNativeRoles(name: string, nativeRoles: ('orchestrator' | 'executor')[]): ModelEntry {
    const rawName = typeof name === 'string' ? name.trim() : '';
    if (!rawName) throw new Error(`Saved model not found: ${name}`);
    const normalizedName = rawName.startsWith('models/') ? rawName : `models/${rawName}`;
    const models = this.read();
    const index = models.findIndex((model) => model.name === rawName || model.name === normalizedName);
    if (index < 0) throw new Error(`Saved model not found: ${name}`);
    const updated: ModelEntry = { ...models[index] };
    if (nativeRoles.length > 0) updated.nativeRoles = [...nativeRoles];
    else delete updated.nativeRoles;
    const result = validateCustomModel(updated);
    if (!result.valid) throw new Error(result.error);
    models[index] = updated;
    writeJsonAtomic(this.filename, { models });
    this.syncCatalog(models);
    return redactModel(updated);
  }

  setModelNativeRoles(name: string, nativeRoles: ('orchestrator' | 'executor')[]): ModelEntry {
    return this.withWriteLock(() => this.applySetNativeRoles(name, nativeRoles));
  }

  /**
   * With `expectedNativeRoles` the write matches one exact saved name and compares the on-disk roles as an
   * order-independent set (HTTP 409 on mismatch); without it the legacy alias-tolerant behavior applies.
   */
  setModelNativeRolesAsync(
    name: string,
    nativeRoles: ('orchestrator' | 'executor')[],
    expectedNativeRoles?: ('orchestrator' | 'executor')[],
  ): Promise<ModelEntry> {
    if (expectedNativeRoles === undefined) {
      return this.withWriteLockAsync(() => this.applySetNativeRoles(name, nativeRoles));
    }
    let nextSnapshot: ('orchestrator' | 'executor')[];
    let expectedSnapshot: ('orchestrator' | 'executor')[];
    try {
      ({ nextSnapshot, expectedSnapshot } = assertGuardedNativeRolesInput(name, nativeRoles, expectedNativeRoles));
    } catch (error) {
      return Promise.reject(error);
    }
    return this.withWriteLockAsync(() => this.applyGuardedSetNativeRoles(name, nextSnapshot, expectedSnapshot));
  }

  private applyImport(payload: unknown): number {
    const incoming = normalizeModelConfig(payload);
    const models = this.read();
    const seen = new Set<string>();
    for (const item of incoming) {
      const name = item.name?.startsWith('models/') ? item.name : `models/${item.name || ''}`;
      if (seen.has(name)) throw new Error(`Duplicate model in import: ${name}`);
      seen.add(name);
      const index = models.findIndex((m) => m.name === name);
      const imported = isCodexLocalModel(item) ? { ...item, name, enabled: false } : { ...item, name };
      const prepared = this.prepare(imported, models[index]);
      if (index < 0) models.push(prepared);
      else models[index] = prepared;
    }
    writeJsonAtomic(this.filename, { models });
    this.syncCatalog(models);
    return incoming.length;
  }

  import(payload: unknown): number {
    return this.withWriteLock(() => this.applyImport(payload));
  }

  importAsync(payload: unknown): Promise<number> {
    return this.withWriteLockAsync(() => this.applyImport(payload));
  }

  private applyReconcileGatewayModels(
    incoming: ModelEntry[],
    options: GatewayReconcileOptions,
  ): GatewayReconcileResult {
    const targetOrigin = parseUrlOrigin(options.gatewayOrigin);
    if (!targetOrigin) throw new Error('Invalid gateway origin');
    const pruneRemoved = options.pruneRemoved !== false;
    const models = this.read();
    const seen = new Set<string>();
    const incomingGatewayNames = new Set<string>();
    let added = 0;
    let updated = 0;
    let removed = 0;
    let skippedCollisions = 0;

    for (const item of incoming) {
      const normalizedName = item.name?.startsWith('models/') ? item.name : `models/${item.name || ''}`;
      if (seen.has(normalizedName)) throw new Error(`Duplicate model in gateway sync: ${normalizedName}`);
      seen.add(normalizedName);

      const index = models.findIndex((m) => m.name === normalizedName);
      const existing = index >= 0 ? models[index] : undefined;
      if (existing && existing.gateway !== true) {
        skippedCollisions += 1;
        continue;
      }

      incomingGatewayNames.add(normalizedName);
      const candidate: ModelEntry = { ...item, name: normalizedName, gateway: true };
      if (existing) {
        for (const field of GATEWAY_PRESERVED_LOCAL_FIELDS) {
          if (existing[field] !== undefined) {
            (candidate as Record<string, unknown>)[field] = existing[field];
          }
        }
        const existingDisplay = typeof existing.displayName === 'string' ? existing.displayName.trim() : '';
        const slug = normalizedName.replace(/^models\/gateway-/, '');
        const defaultExtLabel = `${typeof existing.externalModelName === 'string' ? existing.externalModelName : ''} (Gateway)`;
        const defaultSlugLabel = `${slug} (Gateway)`;
        if (existingDisplay && existingDisplay !== defaultExtLabel && existingDisplay !== defaultSlugLabel) {
          candidate.displayName = existing.displayName;
        }
      }

      const prepared = this.prepare(candidate, existing);
      if (existing?.customHeaders !== undefined) {
        prepared.customHeaders = existing.customHeaders;
        if (existing.encryptedHeaders !== undefined) {
          prepared.encryptedHeaders = existing.encryptedHeaders;
        }
      }

      if (!existing) {
        models.push(prepared);
        added += 1;
      } else if (!gatewayEntriesEqual(existing, prepared, this.codec)) {
        models[index] = prepared;
        updated += 1;
      }
    }

    let nextModels = models;
    if (pruneRemoved) {
      const removedNames = new Set<string>();
      nextModels = models.filter((entry) => {
        if (
          entry.gateway === true &&
          parseUrlOrigin(entry.apiUrl) === targetOrigin &&
          !incomingGatewayNames.has(entry.name)
        ) {
          removedNames.add(entry.name);
          removed += 1;
          return false;
        }
        return true;
      });
      if (removedNames.size > 0) {
        nextModels = nextModels.map((entry) =>
          Array.isArray(entry.fallbackModels)
            ? { ...entry, fallbackModels: entry.fallbackModels.filter((fb) => !removedNames.has(fb)) }
            : entry,
        );
      }
    }

    const changed = added > 0 || updated > 0 || removed > 0;
    if (changed) {
      writeJsonAtomic(this.filename, { models: nextModels });
      this.syncCatalog(nextModels);
    }
    return {
      added,
      updated,
      removed,
      skippedCollisions,
      count: incomingGatewayNames.size,
      changed,
    };
  }

  reconcileGatewayModels(incoming: ModelEntry[], options: GatewayReconcileOptions): GatewayReconcileResult {
    return this.withWriteLock(() => this.applyReconcileGatewayModels(incoming, options));
  }

  reconcileGatewayModelsAsync(
    incoming: ModelEntry[],
    options: GatewayReconcileOptions,
  ): Promise<GatewayReconcileResult> {
    return this.withWriteLockAsync(() => this.applyReconcileGatewayModels(incoming, options));
  }

  export(): { version: number; models: ModelEntry[] } {
    return {
      version: 1,
      models: this.read().map((entry) => {
        const model = { ...entry };
        delete model.apiKey;
        delete model.encrypted;
        // Headers may contain arbitrary credentials; require re-entry after export.
        delete model.customHeaders;
        delete model.extraHeaders;
        delete model.encryptedHeaders;
        delete model.encryptedGoogleAccounts;
        if (Array.isArray(model.googleAccounts))
          model.googleAccounts = model.googleAccounts.map((account) => {
            const redacted = { ...account };
            for (const field of ['accessToken', 'refreshToken', 'clientSecret']) delete redacted[field];
            return redacted;
          });
        return model;
      }),
    };
  }
}

export type OrchestratorRolesConfigSource = 'default' | 'file' | 'corrupt-fallback';

interface RolesConfigFingerprint {
  mtimeMs: number;
  ctimeMs: number;
  size: number;
  ino: number;
}

interface RolesConfigCacheEntry {
  fingerprint: RolesConfigFingerprint;
  config: OrchestratorRolesConfig;
  source: 'file' | 'corrupt-fallback';
}

const rolesConfigCache = new Map<string, RolesConfigCacheEntry>();
const rolesConfigWriteQueues = new Map<string, Promise<void>>();

function cloneRoleListPair(pair?: OrchestratorRoleListPair): OrchestratorRoleListPair | undefined {
  if (!pair) return undefined;
  return {
    ...(pair.orchestrators !== undefined ? { orchestrators: [...pair.orchestrators] } : {}),
    ...(pair.executors !== undefined ? { executors: [...pair.executors] } : {}),
  };
}

function cloneOrchestratorRolesConfig(config: OrchestratorRolesConfig): OrchestratorRolesConfig {
  const nativeSeeds = cloneRoleListPair(config.nativeSeeds);
  const pinned = cloneRoleListPair(config.pinned);
  const exclude = cloneRoleListPair(config.exclude);
  return {
    schemaVersion: 1,
    fallbackSynthesis: config.fallbackSynthesis,
    mode: config.mode,
    customPlacement: config.customPlacement,
    filterByUpstreamCatalog: config.filterByUpstreamCatalog,
    roleIdMode: config.roleIdMode,
    ...(nativeSeeds ? { nativeSeeds } : {}),
    ...(pinned ? { pinned } : {}),
    ...(exclude ? { exclude } : {}),
    ...(config.swarmDefaultWorkerModel ? { swarmDefaultWorkerModel: config.swarmDefaultWorkerModel } : {}),
    ...(config.includeCustomInSwarmSuggestedModels === true ? { includeCustomInSwarmSuggestedModels: true } : {}),
    ...(config.swarmSuggestedModels && config.swarmSuggestedModels.length > 0
      ? { swarmSuggestedModels: [...config.swarmSuggestedModels] }
      : {}),
  };
}

export function getDefaultOrchestratorRolesConfig(): OrchestratorRolesConfig {
  return cloneOrchestratorRolesConfig(DEFAULT_ORCHESTRATOR_ROLES_CONFIG);
}

function orchestratorRolesConfigPath(dataDirectory: string): string {
  return path.join(path.resolve(dataDirectory), 'orchestrator_roles_config.json');
}

function safeStatRolesConfig(filename: string): RolesConfigFingerprint | undefined {
  try {
    const stat = fs.statSync(filename);
    return { mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, ino: stat.ino };
  } catch {
    return undefined;
  }
}

function sameRolesConfigFingerprint(a: RolesConfigFingerprint, b: RolesConfigFingerprint): boolean {
  return a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.size === b.size && a.ino === b.ino;
}

/**
 * Load `orchestrator_roles_config.json` with stat-fingerprint caching.
 * Returns defaults without creating a file when absent, and fails open with a warning if corrupt.
 */
export function loadOrchestratorRolesConfigState(
  dataDirectory: string,
  options?: { onWarn?: (message: string) => void },
): { config: OrchestratorRolesConfig; source: OrchestratorRolesConfigSource } {
  const filename = orchestratorRolesConfigPath(dataDirectory);
  const beforeFp = safeStatRolesConfig(filename);
  if (!beforeFp) {
    rolesConfigCache.delete(filename);
    return { config: getDefaultOrchestratorRolesConfig(), source: 'default' };
  }

  const cached = rolesConfigCache.get(filename);
  if (cached && sameRolesConfigFingerprint(cached.fingerprint, beforeFp)) {
    return { config: cloneOrchestratorRolesConfig(cached.config), source: cached.source };
  }

  let parsedConfig: OrchestratorRolesConfig | undefined;
  let warnReason: string | undefined;
  try {
    const rawText = fs.readFileSync(filename, 'utf8');
    const parsedJson: unknown = JSON.parse(rawText);
    const validated = validateOrchestratorRolesConfig(parsedJson);
    if (validated.valid && validated.value) {
      parsedConfig = validated.value;
    } else {
      warnReason = validated.error || 'schema validation failed';
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      rolesConfigCache.delete(filename);
      return { config: getDefaultOrchestratorRolesConfig(), source: 'default' };
    }
    warnReason = error instanceof Error ? error.message : String(error);
  }

  const afterFp = safeStatRolesConfig(filename);
  if (parsedConfig) {
    if (afterFp && sameRolesConfigFingerprint(beforeFp, afterFp)) {
      rolesConfigCache.set(filename, { fingerprint: afterFp, config: parsedConfig, source: 'file' });
    } else {
      rolesConfigCache.delete(filename);
    }
    return { config: cloneOrchestratorRolesConfig(parsedConfig), source: 'file' };
  }

  const warnFn = options?.onWarn ?? ((message: string) => console.warn(message));
  warnFn(
    scrubSensitiveLogText(
      `[Vault] Invalid orchestrator_roles_config.json; falling back to defaults (${warnReason || 'invalid'})`,
    ),
  );
  const fallback = getDefaultOrchestratorRolesConfig();
  if (afterFp && sameRolesConfigFingerprint(beforeFp, afterFp)) {
    rolesConfigCache.set(filename, { fingerprint: afterFp, config: fallback, source: 'corrupt-fallback' });
  } else {
    rolesConfigCache.delete(filename);
  }
  return { config: cloneOrchestratorRolesConfig(fallback), source: 'corrupt-fallback' };
}

export function loadOrchestratorRolesConfig(
  dataDirectory: string,
  options?: { onWarn?: (message: string) => void },
): OrchestratorRolesConfig {
  return loadOrchestratorRolesConfigState(dataDirectory, options).config;
}

function runSerializedRolesWrite<T>(filename: string, task: () => Promise<T> | T): Promise<T> {
  const previous = rolesConfigWriteQueues.get(filename) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(() => task());
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  rolesConfigWriteQueues.set(filename, tail);
  void tail.finally(() => {
    if (rolesConfigWriteQueues.get(filename) === tail) rolesConfigWriteQueues.delete(filename);
  });
  return run;
}

function applySaveRolesConfig(filename: string, validated: OrchestratorRolesConfig): OrchestratorRolesConfig {
  writeJsonAtomic(filename, validated);
  const fp = safeStatRolesConfig(filename);
  if (fp) {
    rolesConfigCache.set(filename, { fingerprint: fp, config: validated, source: 'file' });
  } else {
    rolesConfigCache.delete(filename);
  }
  return cloneOrchestratorRolesConfig(validated);
}

function applyResetRolesConfig(filename: string): OrchestratorRolesConfig {
  unlinkWithRetrySync(filename);
  rolesConfigCache.delete(filename);
  return getDefaultOrchestratorRolesConfig();
}

function withRolesLockSync<T>(filename: string, operation: () => T): T {
  const lockPath = `${filename}.lock`;
  const token = randomUUID();
  let acquired = false;
  try {
    acquireFileLockSync(lockPath, token, { label: 'orchestrator roles config' });
    acquired = true;
    return operation();
  } finally {
    if (acquired) releaseFileLock(lockPath, token);
  }
}

async function withRolesLockAsync<T>(filename: string, operation: () => Promise<T> | T): Promise<T> {
  return runSerializedRolesWrite(filename, async () => {
    const lockPath = `${filename}.lock`;
    const token = randomUUID();
    let acquired = false;
    try {
      await acquireFileLockAsync(lockPath, token, { label: 'orchestrator roles config' });
      acquired = true;
      return await operation();
    } finally {
      if (acquired) releaseFileLock(lockPath, token);
    }
  });
}

const REVISION_PATTERN = /^[0-9a-f]{64}$/;
const ROLES_CHANGED_MESSAGE = 'Roles & Swarm configuration changed. Reload and try again.';
const ROLES_CORRUPT_MESSAGE =
  'Roles & Swarm configuration file is invalid and using fallback defaults. Reset configuration before saving.';

/** Deterministic SHA-256 over the canonical `[source, config]` JSON (sorted keys, array order preserved). */
export function computeOrchestratorRolesRevision(
  source: OrchestratorRolesConfigSource,
  config: OrchestratorRolesConfig,
): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalValue([source, config])), 'utf8')
    .digest('hex');
}

function normalizeExpectedRevision(value: unknown): string {
  const revision = typeof value === 'string' ? value.toLowerCase() : '';
  if (!REVISION_PATTERN.test(revision)) throw statusError(400, 'expectedRevision must be a 64-character hex digest');
  return revision;
}

function loadLockedRolesState(dataDirectory: string) {
  return loadOrchestratorRolesConfigState(dataDirectory, { onWarn: () => undefined });
}

export function saveOrchestratorRolesConfig(dataDirectory: string, input: unknown): OrchestratorRolesConfig {
  const validated = validateOrchestratorRolesConfig(input);
  if (!validated.valid || !validated.value) {
    throw new Error(validated.error || 'Invalid orchestrator roles configuration');
  }
  const filename = orchestratorRolesConfigPath(dataDirectory);
  return withRolesLockSync(filename, () => applySaveRolesConfig(filename, validated.value!));
}

export async function saveOrchestratorRolesConfigAsync(
  dataDirectory: string,
  input: unknown,
  options?: { expectedRevision?: unknown },
): Promise<OrchestratorRolesConfig> {
  const expectedRevision =
    options?.expectedRevision === undefined ? undefined : normalizeExpectedRevision(options.expectedRevision);
  const validated = validateOrchestratorRolesConfig(input);
  if (!validated.valid || !validated.value) {
    throw new Error(validated.error || 'Invalid orchestrator roles configuration');
  }
  const filename = orchestratorRolesConfigPath(dataDirectory);
  return withRolesLockAsync(filename, () => {
    if (expectedRevision !== undefined) {
      const { config, source } = loadLockedRolesState(dataDirectory);
      if (source === 'corrupt-fallback') throw statusError(409, ROLES_CORRUPT_MESSAGE);
      if (computeOrchestratorRolesRevision(source, config) !== expectedRevision) {
        throw statusError(409, ROLES_CHANGED_MESSAGE);
      }
    }
    return applySaveRolesConfig(filename, validated.value!);
  });
}

export function resetOrchestratorRolesConfig(dataDirectory: string): OrchestratorRolesConfig {
  const filename = orchestratorRolesConfigPath(dataDirectory);
  return withRolesLockSync(filename, () => applyResetRolesConfig(filename));
}

export async function resetOrchestratorRolesConfigAsync(
  dataDirectory: string,
  options?: { expectedRevision?: unknown },
): Promise<OrchestratorRolesConfig> {
  const expectedRevision =
    options?.expectedRevision === undefined ? undefined : normalizeExpectedRevision(options.expectedRevision);
  const filename = orchestratorRolesConfigPath(dataDirectory);
  return withRolesLockAsync(filename, () => {
    if (expectedRevision !== undefined) {
      const { config, source } = loadLockedRolesState(dataDirectory);
      if (computeOrchestratorRolesRevision(source, config) !== expectedRevision) {
        throw statusError(409, ROLES_CHANGED_MESSAGE);
      }
    }
    return applyResetRolesConfig(filename);
  });
}

export async function updateOrchestratorRolesConfigAsync(
  dataDirectory: string,
  mutator: (current: OrchestratorRolesConfig) => unknown | Promise<unknown>,
): Promise<OrchestratorRolesConfig> {
  const filename = orchestratorRolesConfigPath(dataDirectory);
  return withRolesLockAsync(filename, async () => {
    const { config } = loadOrchestratorRolesConfigState(dataDirectory);
    const candidate = await mutator(cloneOrchestratorRolesConfig(config));
    const validated = validateOrchestratorRolesConfig(candidate);
    if (!validated.valid || !validated.value) {
      throw new Error(validated.error || 'Invalid orchestrator roles configuration');
    }
    return applySaveRolesConfig(filename, validated.value);
  });
}
