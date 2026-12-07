import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { acquireFileLockSync, releaseFileLock } from '../vault/file-lock';
import { catalogModelSlug } from '../engine/model-catalog';

/** Verified against the Antigravity IDE 2.5.5 Model enum: M0..M650 = 1000..1650. */
export const NATIVE_MODEL_CAPACITY = 651;
/** Verified against the Antigravity Standalone 2.38.0 Model enum (codeium_common.proto @ 0x4b3cc54): M0..M1650 = 1000..2650. */
export const EXTENDED_NATIVE_MODEL_CAPACITY = 1651;

export interface AllocateModelIdentitiesOptions {
  capacity?: number;
}
export interface IdentityModel {
  name: string;
  displayName?: string;
  externalModelName?: string;
}
export interface ModelIdentity {
  name: string;
  catalogId: string;
  placeholderId?: string;
  placeholderValue?: number;
}
interface IdentityState {
  version: 1;
  assignments: Record<string, number>;
  reserved: number[];
}

interface IdentityMemoEntry {
  fileStamp: string;
  modelsSignature: string;
  requestedCapacity: number | 'auto';
  identities: ModelIdentity[];
}

const IDENTITY_MEMO_MAX = 64;
const identityMemo = new Map<string, IdentityMemoEntry>();
const identityMemoStats = { hits: 0, misses: 0 };

export function getIdentityMemoStats(): { hits: number; misses: number } {
  return { ...identityMemoStats };
}

function buildModelsSignature(models: IdentityModel[]): string {
  return JSON.stringify(models.map((model) => [model.name, model.displayName ?? '', model.externalModelName ?? '']));
}

function readFileStamp(filename: string): string | undefined {
  try {
    const stat = fs.statSync(filename);
    return `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:${stat.ino}`;
  } catch {
    return undefined;
  }
}

function setIdentityMemo(dirKey: string, entry: IdentityMemoEntry): void {
  if (identityMemo.has(dirKey)) identityMemo.delete(dirKey);
  identityMemo.set(dirKey, entry);
  if (identityMemo.size > IDENTITY_MEMO_MAX) {
    const oldest = identityMemo.keys().next().value;
    if (oldest !== undefined) identityMemo.delete(oldest);
  }
}

/**
 * Read persisted native identities without acquiring locks or writing files.
 * Returns catalogId-only entries when custom_model_identities.json does not exist or cannot be read.
 */
export function readModelIdentitiesSnapshot(dataDirectory: string, models: IdentityModel[]): ModelIdentity[] {
  const filename = path.join(path.resolve(dataDirectory), 'custom_model_identities.json');
  let assignments: Record<string, number> = {};
  try {
    if (fs.existsSync(filename)) {
      assignments = loadState(filename).assignments;
    }
  } catch {
    assignments = {};
  }
  return models.map((model) => {
    const index = assignments[model.name];
    return {
      name: model.name,
      catalogId: catalogModelSlug(model, models),
      ...(index === undefined ? {} : { placeholderId: `MODEL_PLACEHOLDER_M${index}`, placeholderValue: index + 1000 }),
    };
  });
}

function hash(value: string): number {
  let result = 5381;
  for (let i = 0; i < value.length; i++) result = ((result << 5) + result + value.charCodeAt(i)) | 0;
  return Math.abs(result);
}
export function legacyPlaceholderId(model: IdentityModel): string {
  return `MODEL_PLACEHOLDER_M${400 + (hash((model.displayName || model.name || 'custom-model').toLowerCase()) % 200)}`;
}
export function placeholderIndex(
  value: unknown,
  maxCapacity: number = EXTENDED_NATIVE_MODEL_CAPACITY,
): number | undefined {
  const limit = Number(maxCapacity);
  if (!Number.isInteger(limit) || limit < 1) return undefined;
  const index =
    typeof value === 'number'
      ? value - 1000
      : typeof value === 'string' && /^MODEL_PLACEHOLDER_M\d+$/.test(value)
        ? Number(value.slice('MODEL_PLACEHOLDER_M'.length))
        : undefined;
  return typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < limit ? index : undefined;
}
function normalizeRequestedCapacity(options?: AllocateModelIdentitiesOptions): number | 'auto' {
  if (options?.capacity === undefined) return 'auto';
  const parsed = Number(options.capacity);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > EXTENDED_NATIVE_MODEL_CAPACITY) {
    throw new Error(`Invalid native model capacity: ${String(options.capacity)}`);
  }
  return parsed;
}
function resolveActiveCapacity(
  state: IdentityState,
  upstreamIndices: readonly number[],
  requestedCapacity: number | 'auto',
): number {
  if (requestedCapacity !== 'auto') return requestedCapacity;
  if (upstreamIndices.some((index) => index >= NATIVE_MODEL_CAPACITY)) {
    return EXTENDED_NATIVE_MODEL_CAPACITY;
  }
  const hasExtendedState =
    state.reserved.some((index) => index >= NATIVE_MODEL_CAPACITY) ||
    Object.values(state.assignments).some((index) => index >= NATIVE_MODEL_CAPACITY);
  return hasExtendedState ? EXTENDED_NATIVE_MODEL_CAPACITY : NATIVE_MODEL_CAPACITY;
}
/** Resolve the active native enum capacity for the identity registry without acquiring a write lock. */
export function resolveNativeModelCapacity(
  dataDirectory: string,
  upstream?: unknown,
  options?: AllocateModelIdentitiesOptions,
): number {
  const requested = normalizeRequestedCapacity(options);
  if (requested !== 'auto') return requested;
  const upstreamIndices = upstreamPlaceholders(upstream);
  if (upstreamIndices.some((index) => index >= NATIVE_MODEL_CAPACITY)) {
    return EXTENDED_NATIVE_MODEL_CAPACITY;
  }
  try {
    const state = loadState(path.join(path.resolve(dataDirectory), 'custom_model_identities.json'));
    return resolveActiveCapacity(state, upstreamIndices, requested);
  } catch {
    return NATIVE_MODEL_CAPACITY;
  }
}
function upstreamPlaceholders(upstream: unknown): number[] {
  if (!upstream || typeof upstream !== 'object') return [];
  const result = new Set<number>();
  for (const key of ['models', 'availableModels', 'available_models']) {
    const collection = (upstream as Record<string, unknown>)[key];
    if (!collection || typeof collection !== 'object') continue;
    for (const entry of Object.values(collection)) {
      if (!entry || typeof entry !== 'object') continue;
      const index = placeholderIndex(entry.model);
      if (index !== undefined) result.add(index);
    }
  }
  return [...result];
}
function loadState(filename: string): IdentityState {
  try {
    const raw = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (
      raw?.version !== 1 ||
      !raw.assignments ||
      typeof raw.assignments !== 'object' ||
      Array.isArray(raw.assignments) ||
      !Array.isArray(raw.reserved)
    )
      throw new Error('Invalid native model identity metadata');
    const entries = Object.entries(raw.assignments);
    const valid = (value: unknown) =>
      Number.isInteger(value) && Number(value) >= 0 && Number(value) < EXTENDED_NATIVE_MODEL_CAPACITY;
    if (entries.some(([name, value]) => !name || !valid(value)) || raw.reserved.some((value: unknown) => !valid(value)))
      throw new Error('Invalid native model identity allocation');
    if (new Set(entries.map(([, value]) => value)).size !== entries.length)
      throw new Error('Duplicate native model identity allocation');
    return {
      version: 1,
      assignments: Object.fromEntries(entries),
      reserved: [...new Set(raw.reserved)],
    } as IdentityState;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, assignments: {}, reserved: [] };
    throw error;
  }
}

/** Check whether a raw placeholder selector was allocated to a custom model (even if disabled/removed). */
export function isOwnedCustomPlaceholder(dataDirectory: string, selector: unknown): boolean {
  const normalized =
    typeof selector === 'string' && selector.startsWith('models/') ? selector.slice('models/'.length) : selector;
  const index = placeholderIndex(normalized);
  if (index === undefined) {
    return typeof normalized === 'string' && /^MODEL_PLACEHOLDER_M\d+$/.test(normalized);
  }
  try {
    const state = loadState(path.join(dataDirectory, 'custom_model_identities.json'));
    const reserved = new Set(state.reserved);
    if (reserved.has(index)) return false;
    return Object.values(state.assignments).includes(index);
  } catch {
    // Fail closed when custom identity metadata exists but is corrupt/unreadable.
    return true;
  }
}

/**
 * Persist enum ownership independently of model ordering, display labels and secrets.
 * Removed models retain their assignment so cached IDE selections never select a different model.
 * Native enum reservations survive offline catalog fallback; a newly observed native owner wins.
 */
export function allocateModelIdentities(
  dataDirectory: string,
  models: IdentityModel[],
  upstream?: unknown,
  options?: AllocateModelIdentitiesOptions,
): ModelIdentity[] {
  const requestedCapacity = normalizeRequestedCapacity(options);
  const resolvedDir = path.resolve(dataDirectory);
  const lockfile = path.join(resolvedDir, 'custom_model_identities.lock');
  const filename = path.join(resolvedDir, 'custom_model_identities.json');
  const modelsSignature = buildModelsSignature(models);
  if (upstream === undefined && !fs.existsSync(lockfile)) {
    const stamp = readFileStamp(filename);
    const cached = stamp ? identityMemo.get(resolvedDir) : undefined;
    if (
      cached &&
      cached.fileStamp === stamp &&
      cached.modelsSignature === modelsSignature &&
      cached.requestedCapacity === requestedCapacity
    ) {
      identityMemoStats.hits += 1;
      return cached.identities.map((entry) => ({ ...entry }));
    }
  }
  identityMemoStats.misses += 1;
  const token = randomUUID();
  acquireFileLockSync(lockfile, token, {
    timeoutMs: 250,
    initialDelayMs: 15,
    maxDelayMs: 75,
    label: 'model identity',
  });
  try {
    const result = allocateLocked(resolvedDir, models, upstream, requestedCapacity);
    const postStamp = readFileStamp(filename);
    if (postStamp) {
      setIdentityMemo(resolvedDir, {
        fileStamp: postStamp,
        modelsSignature,
        requestedCapacity,
        identities: result.map((entry) => ({ ...entry })),
      });
    } else {
      identityMemo.delete(resolvedDir);
    }
    return result;
  } finally {
    releaseFileLock(lockfile, token);
  }
}

function findFreeSlot(
  modelName: string,
  baseIndex: number,
  span: number,
  used: ReadonlySet<number>,
): number | undefined {
  if (span < 1) return undefined;
  const start = hash(modelName) % span;
  for (let offset = 0; offset < span; offset++) {
    const index = baseIndex + ((start + offset) % span);
    if (!used.has(index)) return index;
  }
  return undefined;
}

function allocateLocked(
  dataDirectory: string,
  models: IdentityModel[],
  upstream: unknown,
  requestedCapacity: number | 'auto',
): ModelIdentity[] {
  const filename = path.join(dataDirectory, 'custom_model_identities.json');
  const state = loadState(filename);
  const before = JSON.stringify(state);
  const upstreamIndices = upstreamPlaceholders(upstream);
  const activeCapacity = resolveActiveCapacity(state, upstreamIndices, requestedCapacity);
  const primaryCap = Math.min(activeCapacity, NATIVE_MODEL_CAPACITY);
  const extendedSpan = Math.max(0, activeCapacity - NATIVE_MODEL_CAPACITY);
  const reserved = new Set([...state.reserved, ...upstreamIndices]);
  const assignments = new Map(Object.entries(state.assignments));
  // A Google catalog can start using an enum that was free at installation time.
  // Retire our old ownership instead of ever routing that native selection to a custom provider.
  for (const [name, index] of assignments) if (reserved.has(index)) assignments.delete(name);
  const used = new Set([...reserved, ...assignments.values()]);
  const unique = new Map(models.map((model) => [model.name, model]));
  if (unique.size !== models.length)
    throw new Error('Duplicate saved model names cannot have distinct native identities');
  const ordered = [...unique.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const legacyCounts = new Map<number, number>();
  for (const model of ordered) {
    const index = placeholderIndex(legacyPlaceholderId(model), primaryCap);
    if (index !== undefined) legacyCounts.set(index, (legacyCounts.get(index) || 0) + 1);
  }
  // Preserve unambiguous legacy IDs during migration, before allocating collision replacements.
  for (const model of ordered) {
    if (assignments.has(model.name)) continue;
    const legacy = placeholderIndex(legacyPlaceholderId(model), primaryCap);
    if (legacy !== undefined && legacyCounts.get(legacy) === 1 && !used.has(legacy)) {
      assignments.set(model.name, legacy);
      used.add(legacy);
    }
  }
  const activeNames = new Set(ordered.map((model) => model.name));
  const tombstones = [...assignments.entries()].filter(
    ([name, index]) => !activeNames.has(name) && index < activeCapacity,
  );
  for (const model of ordered) {
    if (assignments.has(model.name)) continue;
    const primarySlot = findFreeSlot(model.name, 0, primaryCap, used);
    const extendedSlot =
      primarySlot === undefined ? findFreeSlot(model.name, NATIVE_MODEL_CAPACITY, extendedSpan, used) : undefined;
    const chosen = primarySlot ?? extendedSlot;
    if (chosen !== undefined) {
      assignments.set(model.name, chosen);
      used.add(chosen);
      continue;
    }
    const nextTombstone = tombstones.shift();
    if (nextTombstone) {
      const [tombstoneName, reclaimedIndex] = nextTombstone;
      assignments.delete(tombstoneName);
      assignments.set(model.name, reclaimedIndex);
    }
  }
  state.assignments = Object.fromEntries(assignments);
  state.reserved = [...reserved].sort((a, b) => a - b);
  if (JSON.stringify(state) !== before) {
    fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    const temporary = `${filename}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, filename);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }
  return models.map((model) => {
    const index = assignments.get(model.name);
    return {
      name: model.name,
      catalogId: catalogModelSlug(model, models),
      ...(index === undefined ? {} : { placeholderId: `MODEL_PLACEHOLDER_M${index}`, placeholderValue: index + 1000 }),
    };
  });
}
