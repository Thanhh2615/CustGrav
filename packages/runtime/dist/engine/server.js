"use strict";
/**
 * Antigravity Local Proxy Server.
 * Routes requests to Google, OpenAI, Anthropic, Ollama, and custom provider endpoints.
 * Intercepts model lists to inject user-defined custom models.
 */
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.catalogThinkingConfig = exports.resolveModelProviderForCatalog = exports.encodeProtoBuf = exports.parseProto = exports.encodeVarint = exports.readVarint = exports.toProtoInt32 = void 0;
exports.setLanguageServerPortResolver = setLanguageServerPortResolver;
exports.hasPersonalGeminiApiKey = hasPersonalGeminiApiKey;
exports.getUnreadableEncryptedModels = getUnreadableEncryptedModels;
exports.loadCustomModels = loadCustomModels;
exports.resolveFileData = resolveFileData;
exports.startProxy = startProxy;
exports.stopProxy = stopProxy;
exports.getProxyPort = getProxyPort;
const http = __importStar(require("http"));
const https = __importStar(require("https"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const electron_log_1 = __importDefault(require("electron-log"));
// ─── Imports ──────────────────────────────────────────────────────────────
let server = null;
let proxyPort = 0;
let startingProxy = null;
let stoppingProxy = null;
let serviceDataDirectory;
const DEFAULT_SHUTDOWN_GRACE_MS = 1500;
let shutdownGraceMs = DEFAULT_SHUTDOWN_GRACE_MS;
let cloudCodeRouting;
let advertiseModelUrlEnabled = false;
const upstreamRequests = new Set();
function trackUpstream(request) {
    upstreamRequests.add(request);
    request.once('close', () => upstreamRequests.delete(request));
    if (stoppingProxy)
        request.destroy();
}
function stopUpstreams() {
    for (const request of upstreamRequests)
        request.destroy();
}
function rejectDuringShutdown(res) {
    if (!stoppingProxy)
        return false;
    if (!res.destroyed && !res.writableEnded) {
        res.writeHead(503, { Connection: 'close', 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Proxy is shutting down' }));
    }
    return true;
}
// Shared cross-turn state
const shared_1 = require("./shared");
// Model configuration & capability detection
const model_cache_1 = require("./model-cache");
const cloud_code_routing_1 = require("./cloud-code-routing");
const model_catalog_1 = require("./model-catalog");
const model_identity_1 = require("../catalog/model-identity");
const protobuf_codec_1 = require("./protobuf-codec");
Object.defineProperty(exports, "encodeProtoBuf", { enumerable: true, get: function () { return protobuf_codec_1.encodeProtoBuf; } });
Object.defineProperty(exports, "encodeVarint", { enumerable: true, get: function () { return protobuf_codec_1.encodeVarint; } });
Object.defineProperty(exports, "parseProto", { enumerable: true, get: function () { return protobuf_codec_1.parseProto; } });
Object.defineProperty(exports, "readVarint", { enumerable: true, get: function () { return protobuf_codec_1.readVarint; } });
Object.defineProperty(exports, "toProtoInt32", { enumerable: true, get: function () { return protobuf_codec_1.toProtoInt32; } });
const catalog_injector_1 = require("./catalog-injector");
Object.defineProperty(exports, "catalogThinkingConfig", { enumerable: true, get: function () { return catalog_injector_1.catalogThinkingConfig; } });
Object.defineProperty(exports, "resolveModelProviderForCatalog", { enumerable: true, get: function () { return catalog_injector_1.resolveModelProviderForCatalog; } });
const google_forwarder_1 = require("./google-forwarder");
// Custom request transport and model storage
const request_executor_1 = require("./request-executor");
const model_store_1 = require("../vault/model-store");
const listen_1 = require("./listen");
const subagent_routing_1 = require("./subagent-routing");
const subagent_models_1 = require("./subagent-models");
const loopback_security_1 = require("./loopback-security");
let languageServerPortResolver;
let languageServerRoutingEnabled = false;
let aicodeMendelActive = false;
const DEFAULT_AICODE_ORIGIN = 'https://aicode.googleapis.com';
let aicodeOrigin = DEFAULT_AICODE_ORIGIN;
/** Registered by the desktop with its own live language-server port getter. */
function setLanguageServerPortResolver(resolve) {
    languageServerPortResolver = resolve;
}
function currentLanguageServerPort() {
    if (!languageServerRoutingEnabled)
        return undefined;
    try {
        return languageServerPortResolver?.();
    }
    catch {
        return undefined;
    }
}
const cryptoStore = __importStar(require("../vault/crypto-store"));
const http_helpers_1 = require("./http-helpers");
(0, http_helpers_1.installLogRedactionHook)(electron_log_1.default);
const file_resolver_1 = require("./file-resolver");
function decompressBuffer(buffer, encodingHeader, maxOutputLength = 64 * 1024 * 1024) {
    return (0, http_helpers_1.decompressBuffer)(buffer, encodingHeader, maxOutputLength, (e) => electron_log_1.default.error('[Proxy] Response decompression failed:', e));
}
function writeJsonError(res, status, message, rpcStatus) {
    (0, http_helpers_1.sendJsonErrorResponse)(res, status, message, rpcStatus, Boolean(stoppingProxy));
}
// ─── Model Helpers ────────────────────────────────────────────────────────
function getCustomModelsPath() {
    const geminiDir = serviceDataDirectory || path.join(require('electron').app.getPath('home'), '.gemini', 'antigravity');
    return path.join(geminiDir, 'custom_models.json');
}
function modelIdentities(models, upstream) {
    try {
        // Include disabled entries so toggling an effort variant cannot reassign another model's identity.
        const saved = (0, model_store_1.readModelConfig)(getCustomModelsPath()).filter((model) => typeof model.name === 'string' && model.name);
        const configured = [];
        const seen = new Set();
        for (const model of [...saved, ...models]) {
            if (!seen.has(model.name)) {
                seen.add(model.name);
                configured.push(model);
            }
        }
        const dataDir = path.dirname(getCustomModelsPath());
        const allocated = (0, model_identity_1.allocateModelIdentities)(dataDir, configured, upstream);
        try {
            (0, model_store_1.writeCustomModelCatalog)?.(dataDir, configured, allocated);
        }
        catch {
            // Best-effort catalog manifest sync.
        }
        return new Map(allocated.map((identity) => [identity.name, identity]));
    }
    catch (error) {
        electron_log_1.default.error('[Proxy] Native model identities unavailable; custom models remain accessible by their direct aliases:', error);
        return new Map(models.map((model) => [model.name, { name: model.name, catalogId: (0, model_catalog_1.catalogModelSlug)(model, models) }]));
    }
}
function matchCustomModel(models, ...selectors) {
    const identities = modelIdentities(models);
    // Named aliases remain available even when the finite native enum pool is exhausted.
    for (const selector of selectors) {
        if (typeof selector !== 'string')
            continue;
        const exact = models.find((model) => model.name === selector);
        if (exact)
            return exact;
        const named = models.find((model) => identities.get(model.name)?.catalogId === selector.replace(/^models\//, '') ||
            (0, model_catalog_1.localModelSlug)(model) === selector.replace(/^models\//, ''));
        if (named)
            return named;
    }
    return models.find((model) => {
        const identity = identities.get(model.name);
        return (identity?.placeholderId &&
            selectors.some((selector) => selector === identity.placeholderId ||
                selector === `models/${identity.placeholderId}` ||
                selector === identity.placeholderValue));
    });
}
function isReservedCustomSelector(dataDir, allConfiguredModels, ...selectors) {
    const matchedAny = matchCustomModel(allConfiguredModels, ...selectors);
    if (matchedAny && matchedAny.enabled === false)
        return true;
    for (const raw of selectors) {
        if (typeof raw !== 'string')
            continue;
        const stripped = raw.trim().replace(/^models\//, '');
        if (!stripped)
            continue;
        if (stripped.startsWith('custom-'))
            return true;
        if ((0, model_identity_1.isOwnedCustomPlaceholder)(dataDir, stripped))
            return true;
        if (allConfiguredModels.some((m) => m.enabled === false && m.name.replace(/^models\//, '') === stripped)) {
            return true;
        }
    }
    return false;
}
const SYNTHETIC_GEMINI_API_KEY = 'custgrav-zero-patch-local';
function hasPersonalGeminiApiKey(req, requestUrl) {
    const headerVal = req.headers['x-goog-api-key'];
    const headerKeys = Array.isArray(headerVal) ? headerVal : typeof headerVal === 'string' ? [headerVal] : [];
    for (const raw of headerKeys) {
        const trimmed = raw.trim();
        if (trimmed && trimmed !== SYNTHETIC_GEMINI_API_KEY)
            return true;
    }
    for (const raw of requestUrl.searchParams.getAll('key')) {
        const trimmed = raw.trim();
        if (trimmed && trimmed !== SYNTHETIC_GEMINI_API_KEY)
            return true;
    }
    return false;
}
function isExplicitCustomPlaceholder(selector) {
    const stripped = selector.trim().replace(/^models\//, '');
    return stripped.startsWith('custom-');
}
function sanitizeContentTypeHeader(value) {
    const raw = Array.isArray(value) ? value[0] : value;
    if (typeof raw !== 'string')
        return 'application/json';
    const trimmed = raw.trim();
    return trimmed && !/[\x00-\x1f\x7f]/.test(trimmed) ? trimmed : 'application/json';
}
function sanitizeContentEncodingHeader(value) {
    const raw = Array.isArray(value) ? value.join(', ') : value;
    if (!raw || /[\x00-\x1f\x7f]/.test(raw))
        return undefined;
    const parts = raw.split(',').map((part) => part.trim());
    if (parts.length === 0 || !parts.every((part) => /^[\w!#$%&'*+.^`|~-]+$/.test(part)))
        return undefined;
    return parts.join(', ');
}
function customCloudCodeCatalog(upstream = {}) {
    const models = loadCustomModels();
    const identities = modelIdentities(models, upstream);
    return (0, catalog_injector_1.buildCloudCodeCatalog)(models, identities, upstream, { advertiseModelUrl: advertiseModelUrlEnabled });
}
/** Configuration files whose leftover backup has already been looked at in this process. */
const checkedConfigBackups = new Set();
let activeUnreadableModels = [];
function safeDiagnosticModelName(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : 'unknown';
}
function getUnreadableEncryptedModels() {
    return activeUnreadableModels.map((entry) => ({ ...entry }));
}
function loadCustomModels(options = {}) {
    const filePath = getCustomModelsPath();
    const includeDisabled = options.includeDisabled === true;
    const encryptionAvailable = typeof cryptoStore.isEncryptionAvailable === 'function' ? cryptoStore.isEncryptionAvailable() : false;
    if (typeof model_cache_1.getCachedModelsWithMeta === 'function') {
        const loaded = (0, model_cache_1.getCachedModelsWithMeta)(filePath, includeDisabled, encryptionAvailable, () => loadCustomModelsUncached(filePath, options, encryptionAvailable));
        activeUnreadableModels = Array.isArray(loaded.meta) ? loaded.meta.map((entry) => ({ ...entry })) : [];
        return loaded.models;
    }
    if (typeof model_cache_1.getCachedModels === 'function') {
        return (0, model_cache_1.getCachedModels)(filePath, includeDisabled, encryptionAvailable, () => {
            const loaded = loadCustomModelsUncached(filePath, options, encryptionAvailable);
            activeUnreadableModels = loaded.meta;
            return loaded.models;
        });
    }
    const loaded = loadCustomModelsUncached(filePath, options, encryptionAvailable);
    activeUnreadableModels = loaded.meta;
    return loaded.models;
}
function loadCustomModelsUncached(filePath, options = {}, encryptionAvailable = false) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { validateCustomModel } = require('../vault/schema-validator');
    const captureFp = () => (typeof model_cache_1.captureFileFingerprint === 'function' ? (0, model_cache_1.captureFileFingerprint)(filePath) : undefined);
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
        let writtenFingerprint;
        try {
            defaultModels.models.forEach((m) => {
                m.encrypted = false;
            });
            const encrypted = cryptoStore.encryptModels(defaultModels.models);
            (0, model_store_1.writeJsonAtomic)(filePath, { models: encrypted });
            createdDefault = true;
            writtenFingerprint = captureFp();
        }
        catch (e) {
            electron_log_1.default.error('[Proxy] Failed to write default custom_models.json', e);
        }
        return {
            models: cryptoStore.decryptModels(defaultModels.models),
            meta: [],
            fileMutated: createdDefault,
            writtenFingerprint,
        };
    }
    let fileMutated = false;
    let writtenFingerprint;
    try {
        const models = (0, model_store_1.readModelConfig)(filePath);
        // Auto-migration check. The retired base64 form was saved with the encrypted flags set, so it is
        // looked for whatever those flags say.
        const unprotected = (value) => typeof value === 'string' && value && value !== 'none' && !/^(enc:|fallback:|local-gcm:)/.test(value);
        const retired = (value) => typeof value === 'string' && value.startsWith('fallback:');
        const encryptedPrefix = (value) => typeof value === 'string' && /^(enc:|fallback:|local-gcm:)/.test(value);
        const accountSecrets = (m) => (m.googleAccounts || []).flatMap((account) => [account.accessToken, account.refreshToken, account.clientSecret]);
        const needsMigration = models.some((m) => (!m.encrypted && unprotected(m.apiKey)) ||
            (!m.encryptedHeaders && Object.values(m.customHeaders || {}).some(unprotected)) ||
            (!m.encryptedHeaders && Object.values(m.customHeaders || {}).some(encryptedPrefix)) ||
            (!m.encryptedGoogleAccounts && accountSecrets(m).some(unprotected)) ||
            [m.apiKey, ...Object.values(m.customHeaders || {}), ...accountSecrets(m)].some(retired));
        if (needsMigration) {
            electron_log_1.default.info('[Proxy] Plaintext custom_models.json detected. Migrating to encrypted format...');
            const encryptedModels = cryptoStore.encryptModels(models);
            for (const model of encryptedModels) {
                if (model.apiKey && retired(model.apiKey))
                    model.apiKey = cryptoStore.protectStoredSecret(model.apiKey);
                if (model.customHeaders &&
                    (!model.encryptedHeaders || Object.values(model.customHeaders).some((v) => retired(v) || encryptedPrefix(v)))) {
                    model.customHeaders = Object.fromEntries(Object.entries(model.customHeaders).map(([name, value]) => {
                        if (unprotected(value) || retired(value))
                            return [name, cryptoStore.protectStoredSecret(value)];
                        if (!model.encryptedHeaders && encryptedPrefix(value)) {
                            const recovered = cryptoStore.decryptString(value);
                            if (recovered && !/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(recovered)) {
                                return [name, cryptoStore.protectStoredSecret(recovered)];
                            }
                        }
                        return [name, value];
                    }));
                    model.encryptedHeaders = true;
                }
                if (model.googleAccounts && (!model.encryptedGoogleAccounts || accountSecrets(model).some(retired))) {
                    model.googleAccounts = model.googleAccounts.map((account) => {
                        const encrypted = { ...account };
                        for (const field of ['accessToken', 'refreshToken', 'clientSecret']) {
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
                (0, model_store_1.writeJsonAtomic)(filePath, { models: encryptedModels });
                fileMutated = true;
                writtenFingerprint = captureFp();
                electron_log_1.default.info('[Proxy] Successfully migrated custom_models.json to encrypted format.');
                // Continue through validation and enabled filtering below.
            }
            catch (err) {
                electron_log_1.default.error('[Proxy] Failed to write encrypted custom_models.json during migration:', err);
            }
        }
        // Earlier releases left an unencrypted copy of this file beside it.
        if (!checkedConfigBackups.has(filePath)) {
            checkedConfigBackups.add(filePath);
            cryptoStore.removePlaintextBackup(filePath);
        }
        const decrypted = cryptoStore.decryptModels(models);
        const unreadableReasons = new Map();
        const recordUnreadable = (modelName, value) => {
            const key = safeDiagnosticModelName(modelName);
            const reason = value === 'DECRYPTION_FAILED_STORAGE_UNAVAILABLE' ||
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
                electron_log_1.default.warn('[Proxy] Skipping a model whose API key could not be decrypted');
                continue;
            }
            if (model.googleAccounts) {
                const hadAccounts = model.googleAccounts.length > 0;
                model.googleAccounts = model.googleAccounts.flatMap((account) => {
                    const decryptedAccount = { ...account };
                    for (const field of ['accessToken', 'refreshToken', 'clientSecret']) {
                        const value = decryptedAccount[field];
                        if (!value)
                            continue;
                        if (model.encryptedGoogleAccounts || encryptedPrefix(value)) {
                            decryptedAccount[field] = cryptoStore.decryptString(value);
                        }
                        if (/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(decryptedAccount[field] || '')) {
                            recordUnreadable(model.name, decryptedAccount[field]);
                            electron_log_1.default.warn('[Proxy] Skipping a Google account whose credentials could not be decrypted');
                            return [];
                        }
                    }
                    return [decryptedAccount];
                });
                if (hadAccounts && model.googleAccounts.length === 0) {
                    model.enabled = false;
                    electron_log_1.default.warn('[Proxy] Disabling a model because all Google accounts failed decryption');
                }
                model.encryptedGoogleAccounts = false;
            }
            if (model.customHeaders && (model.encryptedHeaders || Object.values(model.customHeaders).some(encryptedPrefix))) {
                model.customHeaders = Object.fromEntries(Object.entries(model.customHeaders).map(([key, value]) => {
                    const hasPrefix = encryptedPrefix(value);
                    const decryptedHeader = model.encryptedHeaders || hasPrefix ? cryptoStore.decryptString(value) : value;
                    if (/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(decryptedHeader || '')) {
                        model.enabled = false;
                        recordUnreadable(model.name, decryptedHeader);
                        electron_log_1.default.warn('[Proxy] Skipping a model whose custom header could not be decrypted');
                        return [key, ''];
                    }
                    return [key, decryptedHeader];
                }));
                model.encryptedHeaders = false;
            }
        }
        const unreadableList = [...unreadableReasons.entries()].map(([name, reason]) => ({
            name,
            reason,
        }));
        if (unreadableList.length > 0) {
            electron_log_1.default.warn(`[Proxy] Model credentials require Desktop safeStorage or portable migration | count=${unreadableList.length}`);
        }
        // Validate all models
        const validModels = [];
        const seenNames = new Set();
        for (let i = 0; i < decrypted.length; i++) {
            const validation = validateCustomModel(decrypted[i]);
            if (validation.valid) {
                if ((options.includeDisabled || decrypted[i].enabled !== false) && !seenNames.has(decrypted[i].name)) {
                    seenNames.add(decrypted[i].name);
                    if (!decrypted[i].displayName || !decrypted[i].displayName.trim()) {
                        decrypted[i].displayName = (0, model_catalog_1.fallbackModelDisplayName)(decrypted[i]);
                    }
                    validModels.push(decrypted[i]);
                }
            }
            else {
                electron_log_1.default.warn(`[Proxy] Skipping invalid model at index ${i}: ${validation.error}`);
            }
        }
        if (validModels.length < decrypted.length) {
            electron_log_1.default.info(`[Proxy] Loaded ${validModels.length}/${decrypted.length} valid models (${decrypted.length - validModels.length} skipped)`);
        }
        return { models: validModels, meta: unreadableList, fileMutated, writtenFingerprint };
    }
    catch (e) {
        electron_log_1.default.error('[Proxy] Failed to parse custom_models.json', e);
        return { models: [], meta: [] };
    }
}
// ─── Google Proxy ─────────────────────────────────────────────────────────
function hasSubagentTool(body, includeSwarm = false) {
    const matches = (name) => name === 'invoke_subagent' || (includeSwarm && name === 'swarm');
    return (body.tools?.some((group) => {
        const declarations = group?.functionDeclarations;
        return Array.isArray(declarations) && declarations.some((tool) => matches(tool?.name));
    }) ||
        body.contents?.some((content) => content.parts?.some((part) => matches(part.functionCall?.name))) ||
        false);
}
function attachSwarmRoutingConfig(context, allConfiguredModels, swarmDefaultWorkerModel) {
    let cachedIdentities;
    context.resolveSwarmIdentity = (targetModelName) => {
        const resolved = (0, subagent_models_1.resolveConfiguredSubagentModel)(allConfiguredModels, targetModelName);
        if (!resolved)
            return undefined;
        cachedIdentities ?? (cachedIdentities = modelIdentities(allConfiguredModels));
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
        log: electron_log_1.default,
    };
}
const NATIVE_CATALOG_MAX_CALLERS = 128;
const NATIVE_CATALOG_TTL_MS = 3600000;
const MAX_ROLE_LOG_SIGNATURES = 128;
const nativeCatalogByCaller = new Map();
const seedDriftByCaller = new Map();
const FALLBACK_ORCHESTRATOR_ROLES_CONFIG = {
    schemaVersion: 1,
    fallbackSynthesis: 'auto',
    mode: 'merge',
    customPlacement: 'append',
    filterByUpstreamCatalog: true,
    roleIdMode: 'exact',
};
function createInitialRoleTelemetry() {
    return {
        aicodeFetchConfigSeen: false,
        seedDrift: false,
        lastEvent: undefined,
        lastLoggedSignatures: new Set(),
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
function syncOrchestratorRolesDiagnostics() {
    if (typeof request_executor_1.setOrchestratorRolesDiagnostics !== 'function')
        return;
    (0, request_executor_1.setOrchestratorRolesDiagnostics)({
        aicodeMendelActive,
        aicodeFetchConfigSeen: roleTelemetry.aicodeFetchConfigSeen,
        seedDrift: roleTelemetry.seedDrift,
        lastEvent: roleTelemetry.lastEvent ?? null,
        counters: { ...roleTelemetry.counters },
    });
}
function resetOrchestratorRolesState() {
    nativeCatalogByCaller.clear();
    seedDriftByCaller.clear();
    aicodeMendelActive = false;
    roleTelemetry = createInitialRoleTelemetry();
    syncOrchestratorRolesDiagnostics();
}
function resolveCallerScopeKey(headers) {
    const digest = typeof cloud_code_routing_1.callerKey === 'function' ? (0, cloud_code_routing_1.callerKey)(headers) : undefined;
    return digest || 'default';
}
function pruneExpiredNativeCatalogs(now = Date.now()) {
    for (const [key, entry] of nativeCatalogByCaller) {
        if (entry.expiresAt <= now)
            nativeCatalogByCaller.delete(key);
    }
}
function recordObservedNativeCatalog(headers, upstream) {
    if (typeof model_catalog_1.extractNativeCatalogIds !== 'function')
        return;
    const ids = (0, model_catalog_1.extractNativeCatalogIds)(upstream);
    if (ids.size === 0)
        return;
    const now = Date.now();
    pruneExpiredNativeCatalogs(now);
    const key = resolveCallerScopeKey(headers);
    nativeCatalogByCaller.delete(key);
    nativeCatalogByCaller.set(key, { ids, expiresAt: now + NATIVE_CATALOG_TTL_MS });
    while (nativeCatalogByCaller.size > NATIVE_CATALOG_MAX_CALLERS) {
        const oldest = nativeCatalogByCaller.keys().next().value;
        if (oldest === undefined)
            break;
        nativeCatalogByCaller.delete(oldest);
    }
}
function getObservedNativeCatalog(headers) {
    const now = Date.now();
    pruneExpiredNativeCatalogs(now);
    const key = resolveCallerScopeKey(headers);
    const entry = nativeCatalogByCaller.get(key);
    if (!entry)
        return undefined;
    nativeCatalogByCaller.delete(key);
    nativeCatalogByCaller.set(key, entry);
    return entry.ids;
}
function readSafeRolesConfigState(dataDirectory) {
    if (dataDirectory && typeof model_store_1.loadOrchestratorRolesConfigState === 'function') {
        return (0, model_store_1.loadOrchestratorRolesConfigState)(dataDirectory, {
            onWarn: (message) => electron_log_1.default.warn(message),
        });
    }
    return { config: { ...FALLBACK_ORCHESTRATOR_ROLES_CONFIG }, source: 'default' };
}
function buildRolesPolicy(config, observedCatalogIds) {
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
function resolveSwarmSuggestedCatalogIds(config, models, getIdentities) {
    const enabledModels = models.filter((model) => model.enabled !== false);
    if (enabledModels.length === 0)
        return [];
    const isSelected = Array.isArray(config.swarmSuggestedModels) && config.swarmSuggestedModels.length > 0;
    const identityFor = (model) => getIdentities().get(model.name);
    if (typeof model_catalog_1.resolveEffectiveSwarmConfig === 'function') {
        let candidates = enabledModels;
        if (isSelected) {
            if (!enabledModels.some((model) => config.swarmSuggestedModels?.includes(model.name)))
                return [];
            const rawCounts = new Map();
            try {
                for (const saved of (0, model_store_1.readModelConfig)(getCustomModelsPath())) {
                    rawCounts.set(saved.name, (rawCounts.get(saved.name) ?? 0) + 1);
                }
            }
            catch {
                return [];
            }
            candidates = enabledModels.filter((model) => rawCounts.get(model.name) === 1);
        }
        return (0, model_catalog_1.resolveEffectiveSwarmConfig)(candidates, {
            includeCustomInSwarmSuggestedModels: config.includeCustomInSwarmSuggestedModels,
            swarmSuggestedModels: config.swarmSuggestedModels,
        }, identityFor).suggestedCatalogIds;
    }
    if (isSelected)
        return [];
    const suggested = [];
    const seen = new Set();
    for (const model of enabledModels) {
        const identity = identityFor(model);
        if (!identity?.placeholderId || !identity.catalogId || seen.has(identity.catalogId))
            continue;
        seen.add(identity.catalogId);
        suggested.push(identity.catalogId);
    }
    return suggested;
}
function resolveRolesInterception(headers, dataDirectory) {
    const { config } = readSafeRolesConfigState(dataDirectory);
    const models = loadCustomModels();
    const hasOptedInModel = models.some((model) => model.enabled !== false && Array.isArray(model.nativeRoles) && model.nativeRoles.length > 0);
    const observedIds = getObservedNativeCatalog(headers);
    const policy = buildRolesPolicy(config, observedIds);
    const policyActive = typeof model_catalog_1.hasActiveNativePolicy === 'function' ? (0, model_catalog_1.hasActiveNativePolicy)(policy) : false;
    const includeSwarmSuggested = config.includeCustomInSwarmSuggestedModels === true;
    if (!hasOptedInModel && !policyActive && !includeSwarmSuggested) {
        return { active: false, roleIds: { orchestrators: [], executors: [] }, policy };
    }
    let identities;
    const getIdentities = () => (identities ?? (identities = modelIdentities(models)));
    const roleIds = hasOptedInModel || policyActive
        ? (0, catalog_injector_1.collectOptedInOrchestratorRoleIds)(models, getIdentities, { roleIdMode: config.roleIdMode })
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
function logEdgeTriggered(signature, level, message, detail) {
    if (roleTelemetry.lastLoggedSignatures.has(signature))
        return;
    if (roleTelemetry.lastLoggedSignatures.size >= MAX_ROLE_LOG_SIGNATURES) {
        const oldest = roleTelemetry.lastLoggedSignatures.values().next().value;
        if (oldest !== undefined)
            roleTelemetry.lastLoggedSignatures.delete(oldest);
    }
    roleTelemetry.lastLoggedSignatures.add(signature);
    if (detail)
        electron_log_1.default[level](message, detail);
    else
        electron_log_1.default[level](message);
}
function updateCallerSeedDrift(scopeKey, hasDrift) {
    seedDriftByCaller.delete(scopeKey);
    if (hasDrift) {
        seedDriftByCaller.set(scopeKey, true);
        while (seedDriftByCaller.size > NATIVE_CATALOG_MAX_CALLERS) {
            const oldest = seedDriftByCaller.keys().next().value;
            if (oldest === undefined)
                break;
            seedDriftByCaller.delete(oldest);
        }
    }
    roleTelemetry.seedDrift = seedDriftByCaller.size > 0;
}
function handleRoleForwardOutcome(outcome, headers) {
    if (outcome.source === 'aicode') {
        roleTelemetry.aicodeFetchConfigSeen = true;
    }
    if (outcome.parseError) {
        roleTelemetry.counters.parseWarnings += 1;
        roleTelemetry.lastEvent = 'parse-error';
        logEdgeTriggered(`parse-error:${outcome.source}:${outcome.contentType || ''}:${outcome.contentEncoding || ''}`, 'warn', `[Proxy] Upstream ${outcome.source} role config HTTP ${outcome.statusCode} was unreadable JSON`, {
            contentType: outcome.contentType || 'unknown',
            contentEncoding: outcome.contentEncoding || 'identity',
        });
        syncOrchestratorRolesDiagnostics();
        return;
    }
    const scopeKey = headers ? resolveCallerScopeKey(headers) : 'default';
    if (outcome.seedDrift) {
        updateCallerSeedDrift(scopeKey, true);
        roleTelemetry.counters.seedDrift += 1;
        logEdgeTriggered(`seed-drift:${outcome.source}`, 'warn', '[Proxy] Default native orchestrator/executor seed models were not found in observed upstream catalog; using fallback seeds');
    }
    else if (outcome.synthesized || outcome.changed) {
        updateCallerSeedDrift(scopeKey, false);
    }
    if (outcome.synthesized) {
        roleTelemetry.counters.synthesized += 1;
        roleTelemetry.lastEvent = outcome.seedDrift ? 'synthesized-seed-drift' : 'synthesized';
        logEdgeTriggered(`synthesized:${outcome.source}`, 'info', `[Proxy] Synthesized orchestrator-model-roles flag on ${outcome.source} response`);
    }
    if (outcome.changed) {
        if (outcome.source === 'aicode')
            roleTelemetry.counters.aicodeMerged += 1;
        else
            roleTelemetry.counters.cloudCodeMerged += 1;
        if (!outcome.synthesized) {
            roleTelemetry.lastEvent = 'merged';
        }
    }
    else {
        roleTelemetry.counters.unchanged += 1;
        roleTelemetry.lastEvent =
            outcome.statusCode >= 200 && outcome.statusCode < 300 ? 'unchanged' : `http-${outcome.statusCode}`;
    }
    syncOrchestratorRolesDiagnostics();
}
function forwardCloudCodeCatalog(req, res, body, targetUrl) {
    (0, catalog_injector_1.forwardCloudCodeCatalog)(req, res, body, targetUrl, customCloudCodeCatalog, catalogForwardDeps(), (upstream) => recordObservedNativeCatalog(req.headers, upstream));
}
/** Inspect upstream `use-aicode-mendel` read-only so diagnostics can explain why Cloud Code experiments are bypassed. */
function inspectUpstreamExperimentsFlags(upstream) {
    const active = (0, catalog_injector_1.detectAicodeMendelFlag)(upstream);
    if (active === undefined)
        return;
    const wasActive = aicodeMendelActive;
    aicodeMendelActive = active;
    syncOrchestratorRolesDiagnostics();
    if (active && !wasActive) {
        electron_log_1.default.info('[Proxy] Upstream listExperiments enables use-aicode-mendel; Antigravity loads Orchestrator/Executor roles directly from AICode FetchConfig');
    }
}
function forwardAICodeFetchConfig(req, res, body, targetUrl, roleIds, policy) {
    (0, catalog_injector_1.forwardAICodeFetchConfig)(req, res, body, targetUrl, roleIds, inspectUpstreamExperimentsFlags, catalogForwardDeps(), policy, (outcome) => handleRoleForwardOutcome(outcome, req.headers));
}
function forwardCloudCodeExperiments(req, res, body, targetUrl, roleIds, policy) {
    (0, catalog_injector_1.forwardCloudCodeExperiments)(req, res, body, targetUrl, roleIds, inspectUpstreamExperimentsFlags, catalogForwardDeps(), policy, (outcome) => handleRoleForwardOutcome(outcome, req.headers));
}
function proxyToGoogle(req, res, reqBody, nativeSubagent) {
    (0, google_forwarder_1.proxyToGoogle)(req, res, reqBody, {
        httpsRequest: https.request,
        decompressBuffer,
        log: electron_log_1.default,
        trackUpstream,
        isStopping: () => Boolean(stoppingProxy),
        loadCustomModels,
        recordOfficialQuota: shared_1.recordOfficialQuota,
        inspectUpstreamExperimentsFlags,
        cloudCodeRouting,
        aicodeOrigin,
    }, nativeSubagent);
}
// ─── File Data Resolver ────────────────────────────────────────────────────
async function resolveFileData(body, reqHeaders, downstream) {
    const workspaceDirs = (0, file_resolver_1.extractActiveWorkspaceDirsFromSystemInstruction)(body);
    return (0, file_resolver_1.resolveRequestFileData)(body, reqHeaders, downstream, {
        fs,
        https,
        warn: (message, detail) => electron_log_1.default.warn(message, detail),
        isStopping: () => Boolean(stoppingProxy),
        trackUpstream,
        localFilePath: loopback_security_1.localFilePath,
        authenticatedGoogleFileUrl: loopback_security_1.authenticatedGoogleFileUrl,
        extraAllowedFileDirs: workspaceDirs,
    });
}
// ─── Custom Model Request Handler ─────────────────────────────────────────
function handleCustomModelRequest(res, model, body, isStream, cloudEnvelope = true, preparedSubagent, allModels = loadCustomModels({ includeDisabled: true })) {
    if (res.destroyed || res.writableEnded || rejectDuringShutdown(res))
        return;
    void (0, request_executor_1.runCustomModelRequest)(res, model, body, isStream, allModels, cloudEnvelope, 'request', preparedSubagent);
}
// ─── GetAvailableModels Proxy Handler ───────────────────────────────────────
function handleGetAvailableModelsProxy(req, res, reqBody, lsUrl) {
    const lsParsed = (0, loopback_security_1.languageServerModelsUrl)(lsUrl, currentLanguageServerPort());
    if (!lsParsed) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'URL must target the active local language server model-list endpoint' } }));
        return;
    }
    const client = lsParsed.protocol === 'https:' ? https : http;
    const sanitizedIncoming = (0, google_forwarder_1.forwardingHeaders)(req.headers);
    const outboundHeaders = {
        'content-type': 'application/grpc-web+proto',
        accept: 'application/grpc-web+proto',
        'content-length': String(reqBody.length),
    };
    for (const name of google_forwarder_1.LS_FORWARDED_HEADERS) {
        const value = sanitizedIncoming[name];
        if (typeof value === 'string' && value.length > 0) {
            outboundHeaders[name] = value;
        }
        else if (Array.isArray(value) && value.length > 0) {
            outboundHeaders[name] = value.join(', ');
        }
    }
    const options = {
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
    const failLsProxy = (status, message) => {
        if (settled)
            return;
        settled = true;
        if (stoppingProxy || res.destroyed || res.writableEnded || res.socket?.destroyed)
            return;
        if (res.headersSent) {
            res.destroy();
            return;
        }
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message } }));
    };
    const lsReq = client.request(options, (lsRes) => {
        const chunks = [];
        let totalBytes = 0;
        const handleLsResFailure = (reason) => {
            if (settled)
                return;
            electron_log_1.default.error(`[Proxy] LS ${reason} for GetAvailableModels`);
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
        lsRes.on('data', (chunk) => {
            if (settled)
                return;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.length;
            if (totalBytes > google_forwarder_1.MAX_BUFFERED_GOOGLE_RESPONSE_BYTES) {
                electron_log_1.default.warn(`[Proxy] GetAvailableModels response exceeded ${google_forwarder_1.MAX_BUFFERED_GOOGLE_RESPONSE_BYTES} byte buffer limit`);
                failLsProxy(502, 'Language server response exceeded buffer limit.');
                lsRes.destroy();
                lsReq.destroy();
                return;
            }
            chunks.push(buf);
        });
        lsRes.once('end', () => {
            if (settled || stoppingProxy || res.destroyed || res.writableEnded || res.socket?.destroyed)
                return;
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
                        const parsed = (0, protobuf_codec_1.parseProto)(msgBody, 0, msgBody.length);
                        const modelTag = (0, protobuf_codec_1.findModelEntryFieldTag)(parsed);
                        if (modelTag !== null) {
                            const sampleEntry = parsed.find((f) => f.tag === modelTag && Array.isArray(f.value));
                            if (sampleEntry && Array.isArray(sampleEntry.value)) {
                                const fieldMapping = (0, protobuf_codec_1.extractFieldMapping)(sampleEntry.value);
                                const newParts = [msgBody];
                                for (const m of customModels) {
                                    const placeholderId = identities.get(m.name)?.placeholderId;
                                    if (!placeholderId)
                                        continue;
                                    const label = (0, model_catalog_1.fallbackModelDisplayName)(m);
                                    const entry = (0, protobuf_codec_1.encodeModelEntryForGetModels)('models/' + placeholderId, label, fieldMapping);
                                    const tagBuf = (0, protobuf_codec_1.encodeVarint)(modelTag);
                                    const lenBuf = (0, protobuf_codec_1.encodeVarint)(entry.length);
                                    newParts.push(tagBuf, lenBuf, entry);
                                    electron_log_1.default.info(`[Proxy] Injected into GetAvailableModels: ${label} => ${placeholderId}`);
                                }
                                const newMsgBody = Buffer.concat(newParts);
                                const newHeader = Buffer.alloc(5);
                                newHeader[0] = flags;
                                newHeader.writeUInt32BE(newMsgBody.length, 1);
                                modifiedBuf = Buffer.concat([newHeader, newMsgBody, trailingFrames]);
                            }
                        }
                    }
                }
                catch (err) {
                    electron_log_1.default.error('[Proxy] Failed to inject models into GetAvailableModels:', err);
                }
            }
            res.writeHead(lsRes.statusCode || 200, {
                'Content-Type': 'application/grpc-web+proto',
                'Content-Length': String(modifiedBuf.length),
            });
            res.end(modifiedBuf);
        });
    });
    lsReq.setTimeout(30000);
    lsReq.once('timeout', () => {
        electron_log_1.default.error('[Proxy] GetAvailableModels forward timed out');
        failLsProxy(504, 'GetAvailableModels forward timed out.');
        lsReq.destroy();
    });
    lsReq.once('error', (err) => {
        electron_log_1.default.error('[Proxy] GetAvailableModels forward error:', err.message);
        failLsProxy(502, `GetAvailableModels forward error: ${err.message}`);
    });
    res.once('close', () => {
        if (!res.writableFinished)
            lsReq.destroy();
    });
    trackUpstream(lsReq);
    lsReq.write(reqBody);
    lsReq.end();
}
// ─── Main Request Handler ─────────────────────────────────────────────────
function handleRequest(req, res) {
    let requestUrl;
    try {
        req.url = (req.url || '/').replace(/^.*\/dummy_path_padding/, '');
        // Strip binary patch padding (from LS hostname replacement)
        req.url = req.url.replace(/\/v1internal\/x{7}/, '');
        // This listener routes fixed upstreams; authority-form targets must never replace them.
        if (!req.url.startsWith('/') || /^[\\/]{2}/.test(req.url))
            throw new Error('Invalid target');
        requestUrl = new URL(req.url, 'http://localhost');
    }
    catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Invalid request target' } }));
        return;
    }
    // Health check
    if (req.method === 'GET' && (req.url === '/health' || req.url === '/healthz')) {
        const memUsage = process.memoryUsage();
        pruneExpiredNativeCatalogs();
        let healthDataDir;
        try {
            healthDataDir = path.dirname(getCustomModelsPath());
        }
        catch {
            healthDataDir = undefined;
        }
        const rolesConfigState = readSafeRolesConfigState(healthDataDir);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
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
                activeStreamContexts: shared_1.activeStreamContexts?.size ?? 0,
                modelToolCallIds: shared_1.modelToolCallIds?.size ?? 0,
                translatedToolCalls: shared_1.translatedToolCalls?.size ?? 0,
            },
            timestamp: new Date().toISOString(),
        }));
        return;
    }
    if (req.method === 'GET' && requestUrl.pathname === '/metrics') {
        if (!(0, loopback_security_1.guardMetricsRequest)(req, res))
            return;
        let modelsFile;
        try {
            modelsFile = getCustomModelsPath();
        }
        catch {
            modelsFile = undefined;
        }
        if (modelsFile) {
            if (fs.existsSync(modelsFile)) {
                if (typeof model_cache_1.getCachedModelsWithMeta === 'function' || typeof model_cache_1.getCachedModels === 'function') {
                    loadCustomModels();
                }
            }
            else {
                if (typeof model_cache_1.invalidateCustomModelsCache === 'function') {
                    (0, model_cache_1.invalidateCustomModelsCache)(modelsFile);
                }
                activeUnreadableModels = [];
            }
        }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({
            ...(0, request_executor_1.getProxyMetrics)(),
            unreadableEncryptedModels: getUnreadableEncryptedModels(),
            orchestratorRoles: { ...roleTelemetry.counters },
        }));
        return;
    }
    // P0-4: Enforce maximum request body size to prevent memory exhaustion DoS while
    // allowing large multimodal payloads (high-resolution images, attachments).
    const MAX_BODY_SIZE = 100 * 1024 * 1024; // 100 MB
    let bodyLength = 0;
    let bodyRejected = false;
    const bodyChunks = [];
    req.on('data', (chunk) => {
        bodyLength += chunk.length;
        if (bodyLength > MAX_BODY_SIZE) {
            if (!bodyRejected) {
                bodyRejected = true;
                electron_log_1.default.warn(`[Proxy] Request body exceeds ${MAX_BODY_SIZE / 1024 / 1024}MB limit (${req.method} ${(0, http_helpers_1.sanitizeUrlForLog)(req.url)})`);
                if (!res.headersSent) {
                    res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' });
                    res.end(JSON.stringify({ error: { message: `Request body too large. Maximum: ${MAX_BODY_SIZE / 1024 / 1024}MB` } }));
                }
                req.destroy();
            }
            return;
        }
        bodyChunks.push(chunk);
    });
    req.on('end', () => {
        if (bodyRejected || rejectDuringShutdown(res))
            return;
        const fullBody = Buffer.concat(bodyChunks);
        const bodyStr = fullBody.toString('utf-8');
        electron_log_1.default.info(`[Proxy] Request: ${req.method} ${(0, http_helpers_1.sanitizeUrlForLog)(req.url)}`);
        // 0. Intercept GetAvailableModels (redirected from Electron webRequest)
        if (req.url.startsWith('/GetAvailableModels')) {
            const gavParsed = new URL(req.url, 'http://127.0.0.1');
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
            electron_log_1.default.info('[Proxy] Intercepting fetchAvailableModels request');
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
                if (!res.destroyed && !res.writableEnded)
                    forwardCloudCodeCatalog(req, res, fullBody, origin);
            });
            return;
        }
        // 1b. Intercept /v1internal:listExperiments when opted-in models or active role policy apply
        if (requestPathname === '/v1internal:listExperiments') {
            const rolesInterception = resolveRolesInterception(req.headers, dataDirectory);
            if (rolesInterception.active) {
                electron_log_1.default.info('[Proxy] Intercepting listExperiments request for opted-in Orchestrator/Executor roles');
                const routing = cloudCodeRouting;
                if (!routing) {
                    forwardCloudCodeExperiments(req, res, fullBody, 'https://daily-cloudcode-pa.googleapis.com', rolesInterception.roleIds, rolesInterception.policy);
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
                        forwardCloudCodeExperiments(req, res, fullBody, origin, rolesInterception.roleIds, rolesInterception.policy);
                    }
                });
                return;
            }
        }
        // 1c. Intercept AICode fetchConfig (GET or POST) when opted-in models or active role policy apply
        if ((0, google_forwarder_1.isAICodePath)(requestPathname, req.url)) {
            const isFetchConfig = (req.method === 'GET' || req.method === 'POST') && (0, google_forwarder_1.isAICodeFetchConfigPath)(requestPathname, req.url);
            if (isFetchConfig) {
                roleTelemetry.aicodeFetchConfigSeen = true;
                syncOrchestratorRolesDiagnostics();
                const rolesInterception = resolveRolesInterception(req.headers, dataDirectory);
                if (rolesInterception.active) {
                    electron_log_1.default.info('[Proxy] Intercepting AICode fetchConfig request for opted-in Orchestrator/Executor roles');
                    forwardAICodeFetchConfig(req, res, fullBody, aicodeOrigin, rolesInterception.roleIds, rolesInterception.policy);
                    return;
                }
            }
            proxyToGoogle(req, res, fullBody);
            return;
        }
        // 2. Intercept /v1beta/models or /v1/models list request
        if (req.method === 'GET' && /^\/(?:v1|v1beta)\/models\/?$/.test(requestPathname)) {
            electron_log_1.default.info('[Proxy] Intercepting models list request');
            const personalGeminiKey = hasPersonalGeminiApiKey(req, requestUrl);
            const targetUrl = 'https://generativelanguage.googleapis.com';
            const parsedUrl = new URL(req.url || requestPathname, targetUrl);
            const mdlHeaders = (0, google_forwarder_1.forwardingHeaders)(req.headers);
            mdlHeaders.host = 'generativelanguage.googleapis.com';
            delete mdlHeaders['accept-encoding'];
            delete mdlHeaders['if-none-match'];
            delete mdlHeaders['if-modified-since'];
            const mdlOptions = { method: 'GET', headers: mdlHeaders };
            let responded = false;
            const sendFallbackModels = (logPrefix, detail) => {
                if (responded ||
                    stoppingProxy ||
                    res.destroyed ||
                    res.writableEnded ||
                    res.headersSent ||
                    res.socket?.destroyed)
                    return;
                responded = true;
                if (detail !== undefined)
                    electron_log_1.default.error(logPrefix, detail);
                if (personalGeminiKey) {
                    writeJsonError(res, 502, 'Upstream Gemini models list request failed.');
                    return;
                }
                const customModels = loadCustomModels();
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    models: customModels.map((m) => (0, catalog_injector_1.mapListedCustomModel)(m)),
                }));
            };
            const googleReq = https.request(parsedUrl, mdlOptions, (googleRes) => {
                const chunks = [];
                let totalBytes = 0;
                const maxModelsBytes = 8 * 1024 * 1024;
                googleRes.on('error', (err) => {
                    sendFallbackModels('[Proxy] Google models list stream error:', err);
                });
                googleRes.on('data', (chunk) => {
                    if (responded)
                        return;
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
                    if (responded || stoppingProxy || res.destroyed || res.writableEnded || res.headersSent)
                        return;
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
                        const googleBody = (0, http_helpers_1.decodeMetadataBuffer)(rawBuf, googleRes.headers['content-encoding'], maxModelsBytes).toString('utf8');
                        const parsedJson = JSON.parse(googleBody);
                        const googleJson = parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)
                            ? parsedJson
                            : {};
                        const customModels = loadCustomModels();
                        const mappedCustom = customModels.map((m) => (0, catalog_injector_1.mapListedCustomModel)(m, true));
                        if (Array.isArray(googleJson.models)) {
                            googleJson.models = [...mappedCustom, ...googleJson.models];
                        }
                        else {
                            electron_log_1.default.warn(`[Proxy] Google model list returned no models (HTTP ${googleRes.statusCode || 'unknown'}); listing saved models only.`);
                            googleJson.models = mappedCustom;
                        }
                        res.writeHead(200, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify(googleJson));
                    }
                    catch (err) {
                        electron_log_1.default.error('[Proxy] Google list models failed, returning custom models list only:', err);
                        if (!res.headersSent && !res.destroyed && !res.writableEnded) {
                            const customModels = loadCustomModels();
                            res.writeHead(200, { 'Content-Type': 'application/json' });
                            res.end(JSON.stringify({ models: customModels.map((m) => (0, catalog_injector_1.mapListedCustomModel)(m)) }));
                        }
                    }
                });
            });
            googleReq.setTimeout(30000, () => {
                electron_log_1.default.error('[Proxy] Models list forward request timed out');
                googleReq.destroy();
                sendFallbackModels('[Proxy] Returning custom models only after timeout');
            });
            googleReq.on('error', (err) => {
                sendFallbackModels('[Proxy] Google models list request error:', err);
            });
            res.once?.('close', () => {
                if (!res.writableFinished)
                    googleReq.destroy();
            });
            trackUpstream(googleReq);
            googleReq.end();
            return;
        }
        // 2b. Intercept single custom model GET metadata lookup (/v1/models/<id> or /v1beta/models/<id>)
        const singleModelMatch = req.method === 'GET' ? requestPathname.match(/^\/(?:v1|v1beta)\/(models\/.+?)$/) : null;
        if (singleModelMatch && !/:(generateContent|streamGenerateContent|countTokens)$/.test(requestPathname)) {
            let decodedModelName;
            try {
                decodedModelName = decodeURIComponent(singleModelMatch[1]);
            }
            catch {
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
                res.end(JSON.stringify((0, catalog_injector_1.mapListedCustomModel)(matched, true)));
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
                const reqJson = JSON.parse(bodyStr);
                const modelName = reqJson.model;
                const modelId = reqJson.modelId ?? reqJson.model_id;
                const allConfiguredModels = loadCustomModels({ includeDisabled: true });
                const customModels = allConfiguredModels.filter((m) => m.enabled !== false);
                const matchedCustom = matchCustomModel(customModels, modelName, modelId);
                if (matchedCustom) {
                    const countBody = (reqJson.request && typeof reqJson.request === 'object' ? reqJson.request : reqJson);
                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ totalTokens: (0, http_helpers_1.estimateCustomModelTokens)(countBody) }));
                    return;
                }
                if (isReservedCustomSelector(dataDirectory, allConfiguredModels, modelName, modelId)) {
                    writeJsonError(res, 404, 'Requested custom model is disabled or unavailable.');
                    return;
                }
                proxyToGoogle(req, res, fullBody);
                return;
            }
            catch {
                writeJsonError(res, 400, 'Invalid Cloud Code countTokens request body');
                return;
            }
        }
        // 3b. Intercept Cloud Code generation stream or non-stream requests
        const isCloudCodeStream = requestPathname === '/v1internal:streamGenerateContent' || requestPathname === '/v1internal:generateContent';
        if (req.method === 'POST' && isCloudCodeStream) {
            try {
                const reqJson = JSON.parse(bodyStr);
                const modelName = reqJson.model;
                const modelId = reqJson.modelId ?? reqJson.model_id;
                electron_log_1.default.info(`[Proxy] Cloud Code generation request model: ${modelName}, modelId: ${modelId}, url: ${(0, http_helpers_1.sanitizeUrlForLog)(req.url)}, bodyKeys: ${Object.keys(reqJson).join(',')}`);
                {
                    const allConfiguredModels = loadCustomModels({ includeDisabled: true });
                    const customModels = allConfiguredModels.filter((m) => m.enabled !== false);
                    const actualGeminiBody = { ...(reqJson.request || reqJson) };
                    if (typeof reqJson.sessionId === 'string')
                        actualGeminiBody.sessionId = reqJson.sessionId;
                    if (typeof reqJson.conversationId === 'string')
                        actualGeminiBody.conversationId = reqJson.conversationId;
                    if (!actualGeminiBody.labels && reqJson.labels && typeof reqJson.labels === 'object')
                        actualGeminiBody.labels = reqJson.labels;
                    const requestedCustomModel = matchCustomModel(customModels, modelName, modelId);
                    const prepared = subagent_routing_1.subagentRouting.prepareRequest(actualGeminiBody, (selector) => (0, subagent_models_1.resolveConfiguredSubagentModel)(allConfiguredModels, selector)?.name, requestedCustomModel?.name);
                    const matchedCustomModel = prepared.modelName
                        ? (0, subagent_models_1.resolveConfiguredSubagentModel)(allConfiguredModels, prepared.modelName)
                        : requestedCustomModel;
                    if (prepared.modelName && !matchedCustomModel) {
                        writeJsonError(res, 503, `Subagent target model '${prepared.modelName}' is disabled or unavailable.`);
                        return;
                    }
                    const swarmDefaultWorkerModel = readSafeRolesConfigState(dataDirectory).config.swarmDefaultWorkerModel;
                    if (matchedCustomModel) {
                        attachSwarmRoutingConfig(prepared.context, allConfiguredModels, swarmDefaultWorkerModel);
                        electron_log_1.default.info(`[Proxy] Intercepting Cloud Code generation for custom model: ${modelName} => ${matchedCustomModel.displayName}`);
                        const isStream = requestPathname === '/v1internal:streamGenerateContent' || req.url.includes('alt=sse');
                        // Resolve fileData URIs then route to translator
                        resolveFileData(prepared.body, req.headers, res)
                            .then(() => {
                            handleCustomModelRequest(res, matchedCustomModel, prepared.body, isStream, true, prepared, allConfiguredModels);
                        })
                            .catch((err) => {
                            electron_log_1.default.warn('[Proxy] File resolution failed:', err?.message || String(err));
                            writeJsonError(res, 400, err?.message || 'Failed to resolve attached file data.');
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
                        ...(reqJson.request || reqJson),
                        contents: prepared.body.contents,
                        tools: prepared.body.tools,
                    };
                    const forwarded = reqJson.request ? { ...reqJson, request: nativeBody } : { ...reqJson, ...nativeBody };
                    const includeSwarmForNative = Boolean(swarmDefaultWorkerModel) ||
                        Boolean(prepared.context.modelName && prepared.context.modelName !== prepared.context.httpModelName);
                    const enableNativeSubagent = hasSubagentTool(actualGeminiBody, includeSwarmForNative);
                    if (enableNativeSubagent) {
                        attachSwarmRoutingConfig(prepared.context, allConfiguredModels, swarmDefaultWorkerModel);
                    }
                    proxyToGoogle(req, res, Buffer.from(JSON.stringify(forwarded)), enableNativeSubagent
                        ? {
                            context: prepared.context,
                            resolve: (selector) => (0, subagent_models_1.resolveConfiguredSubagentModel)(allConfiguredModels, selector)?.name,
                        }
                        : undefined);
                    return;
                }
            }
            catch (err) {
                if (err instanceof subagent_routing_1.SubagentRoutingError) {
                    writeJsonError(res, err.status, err.message);
                    return;
                }
                electron_log_1.default.error('[Proxy] Failed to parse Cloud Code stream body:', err);
                writeJsonError(res, 400, 'Invalid Cloud Code generation request body');
                return;
            }
        }
        // 4. Intercept standard generateContent / streamGenerateContent / countTokens request
        const standardMatch = requestPathname.match(/^\/(?:v1|v1beta)\/(models\/.+?):(generateContent|streamGenerateContent|countTokens)$/);
        const standardAction = standardMatch?.[2];
        const isStandardStream = standardAction === 'streamGenerateContent';
        if (req.method === 'POST' && standardMatch) {
            let matchedModelName;
            try {
                matchedModelName = decodeURIComponent(standardMatch[1]);
            }
            catch {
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
                    const parsedCountBody = JSON.parse(bodyStr);
                    const matchedCustom = matchCustomModel(customModels, matchedModelName);
                    if (matchedCustom) {
                        const countTarget = (parsedCountBody.generateContentRequest && typeof parsedCountBody.generateContentRequest === 'object'
                            ? parsedCountBody.generateContentRequest
                            : parsedCountBody);
                        res.writeHead(200, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ totalTokens: (0, http_helpers_1.estimateCustomModelTokens)(countTarget) }));
                        return;
                    }
                    if (isReservedCustomSelector(dataDirectory, allConfiguredModels, matchedModelName)) {
                        writeJsonError(res, 404, `Custom model '${matchedModelName}' is disabled or unavailable.`);
                        return;
                    }
                    proxyToGoogle(req, res, fullBody);
                    return;
                }
                catch {
                    writeJsonError(res, 400, 'Invalid JSON countTokens request body');
                    return;
                }
            }
            try {
                const geminiBody = JSON.parse(bodyStr);
                const requestedCustomModel = matchCustomModel(customModels, matchedModelName);
                const prepared = subagent_routing_1.subagentRouting.prepareRequest(geminiBody, (selector) => (0, subagent_models_1.resolveConfiguredSubagentModel)(allConfiguredModels, selector)?.name, requestedCustomModel?.name);
                const matchedCustomModel = prepared.modelName
                    ? (0, subagent_models_1.resolveConfiguredSubagentModel)(allConfiguredModels, prepared.modelName)
                    : requestedCustomModel;
                if (prepared.modelName && !matchedCustomModel) {
                    writeJsonError(res, 503, `Subagent target model '${prepared.modelName}' is disabled or unavailable.`);
                    return;
                }
                const swarmDefaultWorkerModel = readSafeRolesConfigState(dataDirectory).config.swarmDefaultWorkerModel;
                if (matchedCustomModel) {
                    attachSwarmRoutingConfig(prepared.context, allConfiguredModels, swarmDefaultWorkerModel);
                    resolveFileData(prepared.body, req.headers, res)
                        .then(() => {
                        handleCustomModelRequest(res, matchedCustomModel, prepared.body, isStandardStream, false, prepared, allConfiguredModels);
                    })
                        .catch((err) => {
                        electron_log_1.default.warn('[Proxy] File resolution failed:', err?.message || String(err));
                        writeJsonError(res, 400, err?.message || 'Failed to resolve attached file data.');
                    });
                    return;
                }
                if (isReservedCustomSelector(dataDirectory, allConfiguredModels, matchedModelName)) {
                    writeJsonError(res, 404, `Custom model '${matchedModelName}' is disabled or unavailable.`);
                    return;
                }
                const includeSwarmForNative = Boolean(swarmDefaultWorkerModel) ||
                    Boolean(prepared.context.modelName && prepared.context.modelName !== prepared.context.httpModelName);
                const enableNativeSubagent = hasSubagentTool(geminiBody, includeSwarmForNative);
                if (enableNativeSubagent) {
                    attachSwarmRoutingConfig(prepared.context, allConfiguredModels, swarmDefaultWorkerModel);
                }
                proxyToGoogle(req, res, Buffer.from(JSON.stringify({ ...geminiBody, contents: prepared.body.contents, tools: prepared.body.tools })), enableNativeSubagent
                    ? {
                        context: prepared.context,
                        resolve: (selector) => (0, subagent_models_1.resolveConfiguredSubagentModel)(allConfiguredModels, selector)?.name,
                    }
                    : undefined);
                return;
            }
            catch (e) {
                electron_log_1.default.error('[Proxy] JSON parse error in request body:', e);
                writeJsonError(res, e instanceof subagent_routing_1.SubagentRoutingError ? e.status : 400, e instanceof subagent_routing_1.SubagentRoutingError ? e.message : 'Invalid JSON request body');
                return;
            }
        }
        // 5. Fallback: transparent proxy to Google
        proxyToGoogle(req, res, fullBody);
    });
}
// ─── Server Start/Stop ────────────────────────────────────────────────────
async function startProxy(options = {}) {
    if (stoppingProxy)
        await stoppingProxy;
    if (server?.listening && proxyPort)
        return proxyPort;
    if (startingProxy)
        return startingProxy;
    if (options.port !== undefined && (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535)) {
        throw new Error('Proxy port must be an integer between 1 and 65535');
    }
    if (options.shutdownGraceMs !== undefined &&
        (!Number.isInteger(options.shutdownGraceMs) || options.shutdownGraceMs < 0 || options.shutdownGraceMs > 60000)) {
        throw new Error('Proxy shutdown grace must be an integer between 0 and 60000 milliseconds');
    }
    serviceDataDirectory = options.dataDirectory ? path.resolve(options.dataDirectory) : undefined;
    languageServerRoutingEnabled = options.allowLanguageServerRouting !== false;
    resetOrchestratorRolesState();
    shutdownGraceMs = options.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE_MS;
    cloudCodeRouting = options.ideCloudCodeRouting ? new cloud_code_routing_1.CloudCodeRouting() : undefined;
    advertiseModelUrlEnabled = options.advertiseModelUrl === true;
    aicodeOrigin = options.aicodeOrigin ? options.aicodeOrigin.replace(/\/+$/, '') : DEFAULT_AICODE_ORIGIN;
    const requiredPort = options.port ?? (0, listen_1.getRequiredProxyPort)(require('electron').app.getAppPath());
    const newServer = http.createServer((req, res) => {
        if (!(0, loopback_security_1.guardLoopbackRequest)(req, res, currentLanguageServerPort()))
            return;
        // Already-connected clients can pipeline another request while the listener drains.
        // Do not start new upstream work after cancellation has begun.
        if (rejectDuringShutdown(res))
            return;
        if (!options.handleManagement?.(req, res))
            handleRequest(req, res);
    });
    server = newServer;
    (0, shared_1.startCleanupInterval)();
    startingProxy = (0, listen_1.listenProxy)(newServer, requiredPort ?? 50999, requiredPort === undefined)
        .then((port) => {
        proxyPort = port;
        try {
            (0, model_store_1.syncCustomModelCatalogFromDisk)?.(path.dirname(getCustomModelsPath()));
        }
        catch {
            // Best-effort startup catalog manifest sync.
        }
        electron_log_1.default.info(`[Proxy] Server listening on http://127.0.0.1:${proxyPort}`);
        return proxyPort;
    })
        .catch((error) => {
        (0, shared_1.stopCleanupInterval)();
        resetOrchestratorRolesState();
        advertiseModelUrlEnabled = false;
        server = null;
        proxyPort = 0;
        electron_log_1.default.error('[Proxy] Startup failed:', error);
        throw error;
    })
        .finally(() => {
        startingProxy = null;
    });
    return startingProxy;
}
function stopProxy() {
    if (stoppingProxy)
        return stoppingProxy;
    stoppingProxy = (async () => {
        // A shutdown requested during startup must also close the listener once ready.
        if (startingProxy) {
            try {
                await startingProxy;
            }
            catch {
                // A failed start already cleared its server and cleanup interval.
            }
        }
        (0, shared_1.stopCleanupInterval)();
        (0, request_executor_1.stopCustomRequests)();
        cloudCodeRouting?.clear();
        if (server) {
            const closingServer = server;
            await new Promise((resolve) => {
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
            electron_log_1.default.info('[Proxy] Server stopped');
        }
        // A disconnected downstream or buffered catalogue response may leave an
        // upstream alive even after the inbound listener has finished closing.
        stopUpstreams();
        // Final native responses may create routing markers while shutdown drains.
        subagent_routing_1.subagentRouting.clear();
        if (typeof model_cache_1.invalidateCustomModelsCache === 'function') {
            (0, model_cache_1.invalidateCustomModelsCache)();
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
function getProxyPort() {
    return proxyPort;
}
//# sourceMappingURL=server.js.map