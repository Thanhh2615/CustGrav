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
exports.ModelStore = exports.ENCRYPTED_SECRET_PREFIX_RE = exports.writeCustomModelCatalog = void 0;
exports.syncCustomModelCatalogFromDisk = syncCustomModelCatalogFromDisk;
exports.statusError = statusError;
exports.parseUrlOrigin = parseUrlOrigin;
exports.normalizeModelConfig = normalizeModelConfig;
exports.readModelConfig = readModelConfig;
exports.writeJsonAtomic = writeJsonAtomic;
exports.hasEncryptedSecretPrefix = hasEncryptedSecretPrefix;
exports.isMaskedSecret = isMaskedSecret;
exports.decodeSecret = decodeSecret;
exports.redactModel = redactModel;
exports.validateCredentialTransition = validateCredentialTransition;
exports.getDefaultOrchestratorRolesConfig = getDefaultOrchestratorRolesConfig;
exports.loadOrchestratorRolesConfigState = loadOrchestratorRolesConfigState;
exports.loadOrchestratorRolesConfig = loadOrchestratorRolesConfig;
exports.computeOrchestratorRolesRevision = computeOrchestratorRolesRevision;
exports.saveOrchestratorRolesConfig = saveOrchestratorRolesConfig;
exports.saveOrchestratorRolesConfigAsync = saveOrchestratorRolesConfigAsync;
exports.resetOrchestratorRolesConfig = resetOrchestratorRolesConfig;
exports.resetOrchestratorRolesConfigAsync = resetOrchestratorRolesConfigAsync;
exports.updateOrchestratorRolesConfigAsync = updateOrchestratorRolesConfigAsync;
/** Backward-compatible model storage shared by the addon and proxy. */
const fs = __importStar(require("node:fs"));
const path = __importStar(require("node:path"));
const node_crypto_1 = require("node:crypto");
const schema_validator_1 = require("./schema-validator");
const codex_auth_1 = require("../fleet/codex-auth");
const providers_1 = require("../catalog/providers");
const model_identity_1 = require("../catalog/model-identity");
const file_lock_1 = require("./file-lock");
const catalog_manifest_1 = require("../catalog/catalog-manifest");
Object.defineProperty(exports, "writeCustomModelCatalog", { enumerable: true, get: function () { return catalog_manifest_1.writeCustomModelCatalog; } });
const http_helpers_1 = require("../engine/http-helpers");
/**
 * Startup sync helper: writes custom_model_catalog.json if custom_models.json exists,
 * using a read-only identity snapshot so custom_model_identities.json is never created prematurely.
 */
function syncCustomModelCatalogFromDisk(dataDirectory) {
    const resolvedDir = path.resolve(dataDirectory);
    const modelsPath = path.join(resolvedDir, 'custom_models.json');
    if (!fs.existsSync(modelsPath))
        return false;
    const models = readModelConfig(modelsPath);
    const identities = (0, model_identity_1.readModelIdentitiesSnapshot)(resolvedDir, models);
    return (0, catalog_manifest_1.writeCustomModelCatalog)(resolvedDir, models, identities);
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
];
/** Error carrying an HTTP-style status the IPC wrapper forwards to the renderer. */
function statusError(status, message) {
    return Object.assign(new Error(message), { status });
}
function parseUrlOrigin(value) {
    if (typeof value !== 'string' || !value.trim())
        return undefined;
    try {
        return new URL(value).origin;
    }
    catch {
        return undefined;
    }
}
function canonicalValue(value) {
    if (Array.isArray(value))
        return value.map((item) => canonicalValue(item));
    if (value && typeof value === 'object') {
        const out = {};
        for (const key of Object.keys(value).sort()) {
            const child = value[key];
            if (child !== undefined)
                out[key] = canonicalValue(child);
        }
        return out;
    }
    return value;
}
function safeDecodeSecret(value, codec) {
    try {
        return decodeSecret(value, codec);
    }
    catch {
        return undefined;
    }
}
function gatewayEntriesEqual(prev, next, codec) {
    const prevSecret = safeDecodeSecret(prev.apiKey, codec);
    const nextSecret = safeDecodeSecret(next.apiKey, codec);
    if (prevSecret === undefined || nextSecret === undefined || prevSecret !== nextSecret)
        return false;
    const prevRest = { ...prev };
    delete prevRest.apiKey;
    delete prevRest.encrypted;
    const nextRest = { ...next };
    delete nextRest.apiKey;
    delete nextRest.encrypted;
    return JSON.stringify(canonicalValue(prevRest)) === JSON.stringify(canonicalValue(nextRest));
}
function object(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Expected an object');
    return value;
}
/** Accept flat legacy files and provider-group exports without losing model overrides. */
function normalizeModelConfig(payload) {
    let value = payload;
    if (typeof value === 'string') {
        const text = value.trim();
        if (text.length > 4 * 1024 * 1024)
            throw new Error('Model import exceeds 4 MB');
        try {
            value = JSON.parse(text);
        }
        catch {
            value = JSON.parse(Buffer.from(text, 'base64').toString('utf8'));
        }
    }
    let entries;
    if (Array.isArray(value))
        entries = value;
    else {
        const root = object(value);
        if (Array.isArray(root.models))
            entries = root.models;
        else if (Array.isArray(root.providers)) {
            entries = root.providers.flatMap((entry) => {
                const provider = object(entry);
                if (!Array.isArray(provider.models))
                    throw new Error('Provider models must be an array');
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
        }
        else
            throw new Error('Configuration must contain a models or providers array');
    }
    if (entries.length > 5000)
        throw new Error('Too many models (maximum 5000)');
    return entries.map((entry) => {
        const model = { ...object(entry) };
        if (model.extraHeaders && !model.customHeaders)
            model.customHeaders = model.extraHeaders;
        if (model.useRawBaseUrl !== undefined && model.rawUrl === undefined)
            model.rawUrl = model.useRawBaseUrl;
        if (model.supportsImages !== undefined && model.supportsVision === undefined)
            model.supportsVision = model.supportsImages;
        if (typeof model.fallbackModel === 'string') {
            const fallback = model.fallbackModel.trim();
            if (fallback && !model.fallbackModels)
                model.fallbackModels = [fallback];
        }
        delete model.fallbackModel;
        delete model.extraHeaders;
        delete model.useRawBaseUrl;
        delete model.supportsImages;
        model.externalModelName || (model.externalModelName = typeof model.name === 'string' ? model.name.replace(/^models\//, '') : '');
        return model;
    });
}
function readModelConfig(filename) {
    try {
        return normalizeModelConfig(JSON.parse(fs.readFileSync(filename, 'utf8')));
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return [];
        throw error;
    }
}
function writeJsonAtomic(filename, value) {
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    const temporary = `${filename}.${(0, node_crypto_1.randomUUID)()}.tmp`;
    try {
        const fd = fs.openSync(temporary, 'wx', 0o600);
        try {
            fs.writeFileSync(fd, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8' });
            fs.fsyncSync(fd);
        }
        finally {
            fs.closeSync(fd);
        }
        (0, file_lock_1.renameWithRetrySync)(temporary, filename);
    }
    finally {
        if (fs.existsSync(temporary))
            (0, file_lock_1.unlinkWithRetrySync)(temporary);
    }
}
exports.ENCRYPTED_SECRET_PREFIX_RE = /^(?:enc:|local-gcm:|fallback:|DECRYPTION_FAILED)/;
function hasEncryptedSecretPrefix(value) {
    return typeof value === 'string' && exports.ENCRYPTED_SECRET_PREFIX_RE.test(value);
}
function isMaskedSecret(value) {
    return typeof value === 'string' && (value === '********' || /^\*{3,}$/.test(value));
}
function nonEmptyEmail(value) {
    return typeof value === 'string' && value.trim() ? value : undefined;
}
function decodeSecret(value, codec) {
    if (!value || value === 'none')
        return '';
    const decoded = codec.decryptString(value);
    if (!decoded || decoded.startsWith('DECRYPTION_FAILED'))
        throw new Error('Saved key cannot be decrypted on this machine. Enter it again.');
    return decoded;
}
function redactModel(model) {
    const result = { ...model };
    result.apiKey = model.apiKey && model.apiKey !== 'none' ? '********' : '';
    if (model.customHeaders && typeof model.customHeaders === 'object') {
        result.customHeaders = Object.fromEntries(Object.keys(model.customHeaders).map((key) => [key, '********']));
    }
    if (Array.isArray(model.googleAccounts)) {
        result.googleAccounts = model.googleAccounts.map((account) => {
            const masked = { ...account };
            for (const field of ['accessToken', 'refreshToken', 'clientSecret'])
                if (masked[field])
                    masked[field] = '********';
            return masked;
        });
    }
    return result;
}
const GOOGLE_ACCOUNT_SECRET_FIELDS = ['accessToken', 'refreshToken', 'clientSecret'];
function hasReusedGoogleAccountSecret(nextAccounts, existingAccounts, suppliedGoogleAccounts, treatExistingKeyEchoAsMasked) {
    if (!Array.isArray(existingAccounts) || existingAccounts.length === 0)
        return false;
    if (!Array.isArray(nextAccounts) || nextAccounts.length === 0)
        return false;
    const storedById = new Map();
    for (const entry of existingAccounts) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry))
            continue;
        const record = entry;
        if (typeof record.id === 'string' && record.id)
            storedById.set(record.id, record);
    }
    if (storedById.size === 0)
        return false;
    const hasAnyStoredSecret = [...storedById.values()].some((stored) => GOOGLE_ACCOUNT_SECRET_FIELDS.some((field) => typeof stored[field] === 'string' && Boolean(stored[field])));
    if (treatExistingKeyEchoAsMasked && suppliedGoogleAccounts === undefined && hasAnyStoredSecret) {
        return true;
    }
    for (const entry of nextAccounts) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry))
            continue;
        const candidate = entry;
        const id = typeof candidate.id === 'string' ? candidate.id : '';
        const stored = id ? storedById.get(id) : undefined;
        if (!stored)
            continue;
        for (const field of GOOGLE_ACCOUNT_SECRET_FIELDS) {
            const savedSecret = stored[field];
            if (typeof savedSecret !== 'string' || !savedSecret)
                continue;
            const supplied = candidate[field];
            const echoed = treatExistingKeyEchoAsMasked && supplied !== undefined && supplied === savedSecret;
            if (supplied === undefined || isMaskedSecret(supplied) || echoed) {
                return true;
            }
        }
    }
    return false;
}
function validateCredentialTransition({ next, existing, originChanged, suppliedApiKey, suppliedCustomHeaders, suppliedGoogleAccounts, treatExistingKeyEchoAsMasked = false, }) {
    const prevAuthMode = existing
        ? (0, codex_auth_1.isCodexLocalModel)(existing)
            ? 'codex-local'
            : 'api-key'
        : undefined;
    const nextAuthMode = (0, codex_auth_1.isCodexLocalModel)(next) ? 'codex-local' : 'api-key';
    const authModeChanged = Boolean(existing && prevAuthMode !== nextAuthMode);
    if (existing && (next.provider !== existing.provider || originChanged || authModeChanged)) {
        const keyIsUnchanged = treatExistingKeyEchoAsMasked && suppliedApiKey !== undefined && suppliedApiKey === existing.apiKey;
        const keyBlocked = Boolean(existing.apiKey && existing.apiKey !== 'none') &&
            ((!authModeChanged && (!suppliedApiKey || isMaskedSecret(suppliedApiKey) || keyIsUnchanged)) ||
                (authModeChanged &&
                    (isMaskedSecret(suppliedApiKey) || keyIsUnchanged || (nextAuthMode === 'api-key' && !suppliedApiKey))));
        const headersBlocked = Object.values(next.customHeaders || {}).some(isMaskedSecret) ||
            Boolean(treatExistingKeyEchoAsMasked &&
                suppliedCustomHeaders === undefined &&
                Object.keys(next.customHeaders || {}).length);
        const googleAccountsBlocked = hasReusedGoogleAccountSecret(next.googleAccounts, existing.googleAccounts, suppliedGoogleAccounts, treatExistingKeyEchoAsMasked);
        if (keyBlocked || headersBlocked || googleAccountsBlocked) {
            throw new Error(authModeChanged
                ? 'Enter fresh credentials when changing the authentication mode'
                : 'Enter fresh credentials when changing the provider or server address');
        }
    }
    return { authModeChanged, prevAuthMode, nextAuthMode };
}
const MODEL_ROLES_CHANGED_MESSAGE = 'Saved model or its native roles changed. Reload and try again.';
const GUARDED_MODEL_NAME_FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_GUARDED_MODEL_NAME_LENGTH = 128;
function assertNativeRoleList(value, label) {
    if (!Array.isArray(value) || value.length > 2 || Object.getOwnPropertySymbols(value).length > 0) {
        throw statusError(400, `${label} must be an array of native roles`);
    }
    const seen = new Set();
    const roles = [];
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
function assertGuardedNativeRolesInput(name, nativeRoles, expectedNativeRoles) {
    if (typeof name !== 'string' ||
        !name ||
        name !== name.trim() ||
        name.length > MAX_GUARDED_MODEL_NAME_LENGTH ||
        /[\x00-\x1f\x7f]/.test(name) ||
        GUARDED_MODEL_NAME_FORBIDDEN.has(name)) {
        throw statusError(400, 'Invalid saved model name');
    }
    return {
        nextSnapshot: assertNativeRoleList(nativeRoles, 'nativeRoles'),
        expectedSnapshot: assertNativeRoleList(expectedNativeRoles, 'expectedNativeRoles'),
    };
}
/** All writes are atomic read/modify/write operations serialized per store path. */
class ModelStore {
    constructor(filename, codec, pendingAccount) {
        this.filename = filename;
        this.codec = codec;
        this.pendingAccount = pendingAccount;
    }
    lockKey() {
        return path.resolve(this.filename);
    }
    withWriteLock(operation) {
        const key = this.lockKey();
        if (ModelStore.activeWrites.has(key)) {
            throw new Error('Concurrent model store write is already in progress');
        }
        ModelStore.activeWrites.add(key);
        const lockPath = `${this.filename}.lock`;
        const token = (0, node_crypto_1.randomUUID)();
        let acquired = false;
        try {
            (0, file_lock_1.acquireFileLockSync)(lockPath, token, { label: 'model store' });
            acquired = true;
            return operation();
        }
        finally {
            if (acquired)
                (0, file_lock_1.releaseFileLock)(lockPath, token);
            ModelStore.activeWrites.delete(key);
        }
    }
    async withWriteLockAsync(operation) {
        return this.runSerialized(async () => {
            const key = this.lockKey();
            if (ModelStore.activeWrites.has(key)) {
                throw new Error('Concurrent model store write is already in progress');
            }
            ModelStore.activeWrites.add(key);
            const lockPath = `${this.filename}.lock`;
            const token = (0, node_crypto_1.randomUUID)();
            let acquired = false;
            try {
                await (0, file_lock_1.acquireFileLockAsync)(lockPath, token, { label: 'model store' });
                acquired = true;
                return await operation();
            }
            finally {
                if (acquired)
                    (0, file_lock_1.releaseFileLock)(lockPath, token);
                ModelStore.activeWrites.delete(key);
            }
        });
    }
    runSerialized(task) {
        const key = this.lockKey();
        const previous = ModelStore.writeQueues.get(key) ?? Promise.resolve();
        const run = previous.catch(() => undefined).then(() => task());
        const tail = run.then(() => undefined, () => undefined);
        ModelStore.writeQueues.set(key, tail);
        void tail.finally(() => {
            if (ModelStore.writeQueues.get(key) === tail) {
                ModelStore.writeQueues.delete(key);
            }
        });
        return run;
    }
    read() {
        return readModelConfig(this.filename);
    }
    list() {
        return this.read().map(redactModel);
    }
    prepare(input, existing) {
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
        if (!model.name?.startsWith('models/'))
            model.name = `models/${model.name || ''}`;
        if (model.name === 'models/')
            throw new Error('Model name is required');
        const valid = (0, schema_validator_1.validateCustomModel)(model);
        if (!valid.valid)
            throw new Error(valid.error);
        if (Array.isArray(model.nativeRoles) && model.nativeRoles.length === 0)
            delete model.nativeRoles;
        let originChanged = false;
        if (existing) {
            try {
                originChanged = new URL(model.apiUrl).origin !== new URL(existing.apiUrl).origin;
            }
            catch {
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
        }
        else if (isMaskedSecret(model.apiKey) || model.apiKey === undefined) {
            if (isMaskedSecret(model.apiKey) && !existing?.apiKey)
                throw new Error('Enter a key for this new model');
            model.apiKey = existing?.apiKey || '';
            model.encrypted = existing?.encrypted || false;
            if (model.apiKey && !model.encrypted) {
                model.apiKey = this.codec.encryptString(decodeSecret(model.apiKey, this.codec));
                model.encrypted = true;
            }
        }
        else {
            if (hasEncryptedSecretPrefix(model.apiKey))
                throw new Error('Machine-encrypted keys cannot be imported. Enter a fresh key.');
            const plain = decodeSecret(model.apiKey, this.codec);
            model.apiKey = plain ? this.codec.encryptString(plain) : '';
            model.encrypted = !!plain;
        }
        if (model.customHeaders && typeof model.customHeaders === 'object') {
            const old = (existing?.customHeaders || {});
            model.customHeaders = Object.fromEntries(Object.entries(model.customHeaders).map(([key, value]) => {
                if (isMaskedSecret(value)) {
                    if (!old[key])
                        throw new Error(`Enter a value for header ${key}`);
                    return [key, existing?.encryptedHeaders ? old[key] : this.codec.encryptString(old[key])];
                }
                const supplied = String(value);
                if (hasEncryptedSecretPrefix(supplied))
                    throw new Error(`Header ${key} contains a machine-encrypted value. Enter a fresh value.`);
                return [key, this.codec.encryptString(supplied)];
            }));
            model.encryptedHeaders = true;
        }
        if (Array.isArray(model.googleAccounts)) {
            const previous = Array.isArray(existing?.googleAccounts) ? existing.googleAccounts : [];
            const ids = new Set();
            model.googleAccounts = model.googleAccounts.map((input) => {
                const account = { ...object(input) };
                if (typeof account.id !== 'string' || !account.id)
                    throw new Error('Google account id is required');
                if (ids.has(account.id))
                    throw new Error('Duplicate Google account id');
                ids.add(account.id);
                const stored = previous.find((item) => item.id === account.id);
                const pending = this.pendingAccount?.(account.id);
                const source = stored || pending;
                if (!nonEmptyEmail(account.email)) {
                    const fallbackEmail = nonEmptyEmail(stored?.email) ?? nonEmptyEmail(pending?.email);
                    if (fallbackEmail)
                        account.email = fallbackEmail;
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
                        else
                            delete account[field];
                    }
                    else if (value) {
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
    syncCatalog(models) {
        const dir = path.dirname(this.filename);
        const unique = [];
        const seen = new Set();
        for (const model of models) {
            if (typeof model?.name === 'string' && model.name && !seen.has(model.name)) {
                seen.add(model.name);
                unique.push(model);
            }
        }
        try {
            let identities;
            try {
                identities = (0, model_identity_1.allocateModelIdentities)(dir, unique);
            }
            catch {
                identities = (0, model_identity_1.readModelIdentitiesSnapshot)(dir, unique);
            }
            (0, catalog_manifest_1.writeCustomModelCatalog)(dir, unique, identities);
        }
        catch {
            // Manifest sync is best-effort and must never fail model persistence.
        }
    }
    applySave(input) {
        const models = this.read();
        const target = input.name?.startsWith('models/') ? input.name : `models/${input.name}`;
        const sourceName = input.originalName || input.copyFrom || target;
        const existing = models.find((model) => model.name === sourceName);
        if ((input.originalName || input.copyFrom) && !existing)
            throw new Error('Original model no longer exists');
        if ((input.originalName || input.copyFrom) && sourceName !== target && models.some((m) => m.name === target)) {
            throw new Error('A model with that name already exists');
        }
        const prepared = this.prepare({ ...input, name: target }, existing);
        const replaceName = input.copyFrom ? target : sourceName;
        const index = models.findIndex((model) => model.name === replaceName);
        if (index < 0)
            models.push(prepared);
        else
            models[index] = prepared;
        if (input.originalName && sourceName !== target) {
            for (const model of models) {
                if (Array.isArray(model.fallbackModels))
                    model.fallbackModels = model.fallbackModels.map((name) => (name === sourceName ? target : name));
            }
        }
        writeJsonAtomic(this.filename, { models });
        this.syncCatalog(models);
    }
    save(input) {
        this.withWriteLock(() => this.applySave(input));
    }
    saveAsync(input) {
        return this.withWriteLockAsync(() => this.applySave(input));
    }
    applyDelete(name) {
        const models = this.read().filter((model) => model.name !== name);
        for (const model of models) {
            if (Array.isArray(model.fallbackModels))
                model.fallbackModels = model.fallbackModels.filter((item) => item !== name);
        }
        writeJsonAtomic(this.filename, { models });
        this.syncCatalog(models);
    }
    delete(name) {
        this.withWriteLock(() => this.applyDelete(name));
    }
    deleteAsync(name) {
        return this.withWriteLockAsync(() => this.applyDelete(name));
    }
    assertReasoningTarget(target) {
        if (!target || typeof target.name !== 'string')
            throw new Error('Invalid model target');
    }
    applySetReasoningEffort(target, effort) {
        const models = this.read();
        const index = models.findIndex((model) => model.name === target.name);
        const model = models[index];
        const format = model
            ? (0, providers_1.resolveApiFormat)(model.provider, (0, providers_1.isApiFormat)(model.apiFormat) ? model.apiFormat : undefined)
            : undefined;
        const supportedFormat = (0, providers_1.isApiFormat)(format);
        if (!model ||
            model.enabled === false ||
            model.supportsThinking === false ||
            model.provider !== target.provider ||
            model.apiUrl !== target.apiUrl ||
            model.externalModelName !== target.externalModelName ||
            (model.apiFormat ?? undefined) !== (target.apiFormat ?? undefined) ||
            !supportedFormat) {
            throw new Error('The selected model changed or is unavailable');
        }
        const updated = { ...model };
        if (effort === undefined)
            delete updated.reasoningEffort;
        else
            updated.reasoningEffort = effort;
        if (format === 'openai-responses')
            delete updated.thinkingBudget;
        const result = (0, schema_validator_1.validateCustomModel)(updated);
        if (!result.valid)
            throw new Error(result.error);
        models[index] = updated;
        writeJsonAtomic(this.filename, { models });
        this.syncCatalog(models);
    }
    setReasoningEffort(target, effort) {
        this.assertReasoningTarget(target);
        this.withWriteLock(() => this.applySetReasoningEffort(target, effort));
    }
    async setReasoningEffortAsync(target, effort) {
        this.assertReasoningTarget(target);
        return this.withWriteLockAsync(() => this.applySetReasoningEffort(target, effort));
    }
    applyGuardedSetNativeRoles(name, nativeRoles, expectedNativeRoles) {
        const models = this.read();
        const matches = models.filter((model) => model.name === name);
        if (matches.length !== 1)
            throw statusError(409, MODEL_ROLES_CHANGED_MESSAGE);
        const index = models.indexOf(matches[0]);
        const current = new Set(Array.isArray(matches[0].nativeRoles) ? matches[0].nativeRoles : []);
        const expected = new Set(expectedNativeRoles);
        if (current.size !== expected.size || [...expected].some((role) => !current.has(role))) {
            throw statusError(409, MODEL_ROLES_CHANGED_MESSAGE);
        }
        const updated = { ...matches[0] };
        if (nativeRoles.length > 0)
            updated.nativeRoles = [...nativeRoles];
        else
            delete updated.nativeRoles;
        const result = (0, schema_validator_1.validateCustomModel)(updated);
        if (!result.valid)
            throw new Error(result.error);
        models[index] = updated;
        writeJsonAtomic(this.filename, { models });
        this.syncCatalog(models);
        return redactModel(updated);
    }
    applySetNativeRoles(name, nativeRoles) {
        const rawName = typeof name === 'string' ? name.trim() : '';
        if (!rawName)
            throw new Error(`Saved model not found: ${name}`);
        const normalizedName = rawName.startsWith('models/') ? rawName : `models/${rawName}`;
        const models = this.read();
        const index = models.findIndex((model) => model.name === rawName || model.name === normalizedName);
        if (index < 0)
            throw new Error(`Saved model not found: ${name}`);
        const updated = { ...models[index] };
        if (nativeRoles.length > 0)
            updated.nativeRoles = [...nativeRoles];
        else
            delete updated.nativeRoles;
        const result = (0, schema_validator_1.validateCustomModel)(updated);
        if (!result.valid)
            throw new Error(result.error);
        models[index] = updated;
        writeJsonAtomic(this.filename, { models });
        this.syncCatalog(models);
        return redactModel(updated);
    }
    setModelNativeRoles(name, nativeRoles) {
        return this.withWriteLock(() => this.applySetNativeRoles(name, nativeRoles));
    }
    /**
     * With `expectedNativeRoles` the write matches one exact saved name and compares the on-disk roles as an
     * order-independent set (HTTP 409 on mismatch); without it the legacy alias-tolerant behavior applies.
     */
    setModelNativeRolesAsync(name, nativeRoles, expectedNativeRoles) {
        if (expectedNativeRoles === undefined) {
            return this.withWriteLockAsync(() => this.applySetNativeRoles(name, nativeRoles));
        }
        let nextSnapshot;
        let expectedSnapshot;
        try {
            ({ nextSnapshot, expectedSnapshot } = assertGuardedNativeRolesInput(name, nativeRoles, expectedNativeRoles));
        }
        catch (error) {
            return Promise.reject(error);
        }
        return this.withWriteLockAsync(() => this.applyGuardedSetNativeRoles(name, nextSnapshot, expectedSnapshot));
    }
    applyImport(payload) {
        const incoming = normalizeModelConfig(payload);
        const models = this.read();
        const seen = new Set();
        for (const item of incoming) {
            const name = item.name?.startsWith('models/') ? item.name : `models/${item.name || ''}`;
            if (seen.has(name))
                throw new Error(`Duplicate model in import: ${name}`);
            seen.add(name);
            const index = models.findIndex((m) => m.name === name);
            const imported = (0, codex_auth_1.isCodexLocalModel)(item) ? { ...item, name, enabled: false } : { ...item, name };
            const prepared = this.prepare(imported, models[index]);
            if (index < 0)
                models.push(prepared);
            else
                models[index] = prepared;
        }
        writeJsonAtomic(this.filename, { models });
        this.syncCatalog(models);
        return incoming.length;
    }
    import(payload) {
        return this.withWriteLock(() => this.applyImport(payload));
    }
    importAsync(payload) {
        return this.withWriteLockAsync(() => this.applyImport(payload));
    }
    applyReconcileGatewayModels(incoming, options) {
        const targetOrigin = parseUrlOrigin(options.gatewayOrigin);
        if (!targetOrigin)
            throw new Error('Invalid gateway origin');
        const pruneRemoved = options.pruneRemoved !== false;
        const models = this.read();
        const seen = new Set();
        const incomingGatewayNames = new Set();
        let added = 0;
        let updated = 0;
        let removed = 0;
        let skippedCollisions = 0;
        for (const item of incoming) {
            const normalizedName = item.name?.startsWith('models/') ? item.name : `models/${item.name || ''}`;
            if (seen.has(normalizedName))
                throw new Error(`Duplicate model in gateway sync: ${normalizedName}`);
            seen.add(normalizedName);
            const index = models.findIndex((m) => m.name === normalizedName);
            const existing = index >= 0 ? models[index] : undefined;
            if (existing && existing.gateway !== true) {
                skippedCollisions += 1;
                continue;
            }
            incomingGatewayNames.add(normalizedName);
            const candidate = { ...item, name: normalizedName, gateway: true };
            if (existing) {
                for (const field of GATEWAY_PRESERVED_LOCAL_FIELDS) {
                    if (existing[field] !== undefined) {
                        candidate[field] = existing[field];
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
            }
            else if (!gatewayEntriesEqual(existing, prepared, this.codec)) {
                models[index] = prepared;
                updated += 1;
            }
        }
        let nextModels = models;
        if (pruneRemoved) {
            const removedNames = new Set();
            nextModels = models.filter((entry) => {
                if (entry.gateway === true &&
                    parseUrlOrigin(entry.apiUrl) === targetOrigin &&
                    !incomingGatewayNames.has(entry.name)) {
                    removedNames.add(entry.name);
                    removed += 1;
                    return false;
                }
                return true;
            });
            if (removedNames.size > 0) {
                nextModels = nextModels.map((entry) => Array.isArray(entry.fallbackModels)
                    ? { ...entry, fallbackModels: entry.fallbackModels.filter((fb) => !removedNames.has(fb)) }
                    : entry);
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
    reconcileGatewayModels(incoming, options) {
        return this.withWriteLock(() => this.applyReconcileGatewayModels(incoming, options));
    }
    reconcileGatewayModelsAsync(incoming, options) {
        return this.withWriteLockAsync(() => this.applyReconcileGatewayModels(incoming, options));
    }
    export() {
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
                        for (const field of ['accessToken', 'refreshToken', 'clientSecret'])
                            delete redacted[field];
                        return redacted;
                    });
                return model;
            }),
        };
    }
}
exports.ModelStore = ModelStore;
ModelStore.activeWrites = new Set();
ModelStore.writeQueues = new Map();
const rolesConfigCache = new Map();
const rolesConfigWriteQueues = new Map();
function cloneRoleListPair(pair) {
    if (!pair)
        return undefined;
    return {
        ...(pair.orchestrators !== undefined ? { orchestrators: [...pair.orchestrators] } : {}),
        ...(pair.executors !== undefined ? { executors: [...pair.executors] } : {}),
    };
}
function cloneOrchestratorRolesConfig(config) {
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
function getDefaultOrchestratorRolesConfig() {
    return cloneOrchestratorRolesConfig(schema_validator_1.DEFAULT_ORCHESTRATOR_ROLES_CONFIG);
}
function orchestratorRolesConfigPath(dataDirectory) {
    return path.join(path.resolve(dataDirectory), 'orchestrator_roles_config.json');
}
function safeStatRolesConfig(filename) {
    try {
        const stat = fs.statSync(filename);
        return { mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, ino: stat.ino };
    }
    catch {
        return undefined;
    }
}
function sameRolesConfigFingerprint(a, b) {
    return a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.size === b.size && a.ino === b.ino;
}
/**
 * Load `orchestrator_roles_config.json` with stat-fingerprint caching.
 * Returns defaults without creating a file when absent, and fails open with a warning if corrupt.
 */
function loadOrchestratorRolesConfigState(dataDirectory, options) {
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
    let parsedConfig;
    let warnReason;
    try {
        const rawText = fs.readFileSync(filename, 'utf8');
        const parsedJson = JSON.parse(rawText);
        const validated = (0, schema_validator_1.validateOrchestratorRolesConfig)(parsedJson);
        if (validated.valid && validated.value) {
            parsedConfig = validated.value;
        }
        else {
            warnReason = validated.error || 'schema validation failed';
        }
    }
    catch (error) {
        if (error?.code === 'ENOENT') {
            rolesConfigCache.delete(filename);
            return { config: getDefaultOrchestratorRolesConfig(), source: 'default' };
        }
        warnReason = error instanceof Error ? error.message : String(error);
    }
    const afterFp = safeStatRolesConfig(filename);
    if (parsedConfig) {
        if (afterFp && sameRolesConfigFingerprint(beforeFp, afterFp)) {
            rolesConfigCache.set(filename, { fingerprint: afterFp, config: parsedConfig, source: 'file' });
        }
        else {
            rolesConfigCache.delete(filename);
        }
        return { config: cloneOrchestratorRolesConfig(parsedConfig), source: 'file' };
    }
    const warnFn = options?.onWarn ?? ((message) => console.warn(message));
    warnFn((0, http_helpers_1.scrubSensitiveLogText)(`[Vault] Invalid orchestrator_roles_config.json; falling back to defaults (${warnReason || 'invalid'})`));
    const fallback = getDefaultOrchestratorRolesConfig();
    if (afterFp && sameRolesConfigFingerprint(beforeFp, afterFp)) {
        rolesConfigCache.set(filename, { fingerprint: afterFp, config: fallback, source: 'corrupt-fallback' });
    }
    else {
        rolesConfigCache.delete(filename);
    }
    return { config: cloneOrchestratorRolesConfig(fallback), source: 'corrupt-fallback' };
}
function loadOrchestratorRolesConfig(dataDirectory, options) {
    return loadOrchestratorRolesConfigState(dataDirectory, options).config;
}
function runSerializedRolesWrite(filename, task) {
    const previous = rolesConfigWriteQueues.get(filename) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => task());
    const tail = run.then(() => undefined, () => undefined);
    rolesConfigWriteQueues.set(filename, tail);
    void tail.finally(() => {
        if (rolesConfigWriteQueues.get(filename) === tail)
            rolesConfigWriteQueues.delete(filename);
    });
    return run;
}
function applySaveRolesConfig(filename, validated) {
    writeJsonAtomic(filename, validated);
    const fp = safeStatRolesConfig(filename);
    if (fp) {
        rolesConfigCache.set(filename, { fingerprint: fp, config: validated, source: 'file' });
    }
    else {
        rolesConfigCache.delete(filename);
    }
    return cloneOrchestratorRolesConfig(validated);
}
function applyResetRolesConfig(filename) {
    (0, file_lock_1.unlinkWithRetrySync)(filename);
    rolesConfigCache.delete(filename);
    return getDefaultOrchestratorRolesConfig();
}
function withRolesLockSync(filename, operation) {
    const lockPath = `${filename}.lock`;
    const token = (0, node_crypto_1.randomUUID)();
    let acquired = false;
    try {
        (0, file_lock_1.acquireFileLockSync)(lockPath, token, { label: 'orchestrator roles config' });
        acquired = true;
        return operation();
    }
    finally {
        if (acquired)
            (0, file_lock_1.releaseFileLock)(lockPath, token);
    }
}
async function withRolesLockAsync(filename, operation) {
    return runSerializedRolesWrite(filename, async () => {
        const lockPath = `${filename}.lock`;
        const token = (0, node_crypto_1.randomUUID)();
        let acquired = false;
        try {
            await (0, file_lock_1.acquireFileLockAsync)(lockPath, token, { label: 'orchestrator roles config' });
            acquired = true;
            return await operation();
        }
        finally {
            if (acquired)
                (0, file_lock_1.releaseFileLock)(lockPath, token);
        }
    });
}
const REVISION_PATTERN = /^[0-9a-f]{64}$/;
const ROLES_CHANGED_MESSAGE = 'Roles & Swarm configuration changed. Reload and try again.';
const ROLES_CORRUPT_MESSAGE = 'Roles & Swarm configuration file is invalid and using fallback defaults. Reset configuration before saving.';
/** Deterministic SHA-256 over the canonical `[source, config]` JSON (sorted keys, array order preserved). */
function computeOrchestratorRolesRevision(source, config) {
    return (0, node_crypto_1.createHash)('sha256')
        .update(JSON.stringify(canonicalValue([source, config])), 'utf8')
        .digest('hex');
}
function normalizeExpectedRevision(value) {
    const revision = typeof value === 'string' ? value.toLowerCase() : '';
    if (!REVISION_PATTERN.test(revision))
        throw statusError(400, 'expectedRevision must be a 64-character hex digest');
    return revision;
}
function loadLockedRolesState(dataDirectory) {
    return loadOrchestratorRolesConfigState(dataDirectory, { onWarn: () => undefined });
}
function saveOrchestratorRolesConfig(dataDirectory, input) {
    const validated = (0, schema_validator_1.validateOrchestratorRolesConfig)(input);
    if (!validated.valid || !validated.value) {
        throw new Error(validated.error || 'Invalid orchestrator roles configuration');
    }
    const filename = orchestratorRolesConfigPath(dataDirectory);
    return withRolesLockSync(filename, () => applySaveRolesConfig(filename, validated.value));
}
async function saveOrchestratorRolesConfigAsync(dataDirectory, input, options) {
    const expectedRevision = options?.expectedRevision === undefined ? undefined : normalizeExpectedRevision(options.expectedRevision);
    const validated = (0, schema_validator_1.validateOrchestratorRolesConfig)(input);
    if (!validated.valid || !validated.value) {
        throw new Error(validated.error || 'Invalid orchestrator roles configuration');
    }
    const filename = orchestratorRolesConfigPath(dataDirectory);
    return withRolesLockAsync(filename, () => {
        if (expectedRevision !== undefined) {
            const { config, source } = loadLockedRolesState(dataDirectory);
            if (source === 'corrupt-fallback')
                throw statusError(409, ROLES_CORRUPT_MESSAGE);
            if (computeOrchestratorRolesRevision(source, config) !== expectedRevision) {
                throw statusError(409, ROLES_CHANGED_MESSAGE);
            }
        }
        return applySaveRolesConfig(filename, validated.value);
    });
}
function resetOrchestratorRolesConfig(dataDirectory) {
    const filename = orchestratorRolesConfigPath(dataDirectory);
    return withRolesLockSync(filename, () => applyResetRolesConfig(filename));
}
async function resetOrchestratorRolesConfigAsync(dataDirectory, options) {
    const expectedRevision = options?.expectedRevision === undefined ? undefined : normalizeExpectedRevision(options.expectedRevision);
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
async function updateOrchestratorRolesConfigAsync(dataDirectory, mutator) {
    const filename = orchestratorRolesConfigPath(dataDirectory);
    return withRolesLockAsync(filename, async () => {
        const { config } = loadOrchestratorRolesConfigState(dataDirectory);
        const candidate = await mutator(cloneOrchestratorRolesConfig(config));
        const validated = (0, schema_validator_1.validateOrchestratorRolesConfig)(candidate);
        if (!validated.valid || !validated.value) {
            throw new Error(validated.error || 'Invalid orchestrator roles configuration');
        }
        return applySaveRolesConfig(filename, validated.value);
    });
}
//# sourceMappingURL=model-store.js.map