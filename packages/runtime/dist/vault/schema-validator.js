"use strict";
/**
 * Schema Validator Module for Antigravity Proxy
 *
 * Validates API response schemas and data integrity for:
 * - Gemini GenerateContentResponse format
 * - Custom model configuration objects
 * - Streaming chunk structure
 *
 * This module provides runtime validation to catch malformed
 * responses before they reach the frontend, improving stability
 * and preventing cryptic UI errors.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_ORCHESTRATOR_ROLES_CONFIG = void 0;
exports.validateCandidate = validateCandidate;
exports.validateGenerateContentResponse = validateGenerateContentResponse;
exports.validateCloudCodeEnvelope = validateCloudCodeEnvelope;
exports.validateCustomModel = validateCustomModel;
exports.validateCustomModels = validateCustomModels;
exports.validateGenerateContentRequest = validateGenerateContentRequest;
exports.validateOpenAiChunk = validateOpenAiChunk;
exports.validateOrchestratorRolesConfig = validateOrchestratorRolesConfig;
exports.validateAnthropicEvent = validateAnthropicEvent;
const providers_1 = require("../catalog/providers");
const codex_auth_1 = require("../fleet/codex-auth");
const kernel_1 = require("../kernel/index.js");
const NORMAL_REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const COMPACTION_REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];
const ANTHROPIC_BETA_TOKEN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_ANTHROPIC_BETAS = 32;
/**
 * Validates a Gemini candidate object structure.
 */
function validateCandidate(candidate) {
    if (!candidate || typeof candidate !== 'object') {
        return { valid: false, error: 'Candidate is null or not an object' };
    }
    const c = candidate;
    if (!c.content || typeof c.content !== 'object') {
        return { valid: false, error: 'Candidate missing content object' };
    }
    const content = c.content;
    if (!Array.isArray(content.parts)) {
        return { valid: false, error: 'Candidate content.parts is not an array' };
    }
    if (content.role && content.role !== 'model') {
        return { valid: false, error: `Unexpected candidate role: ${content.role}` };
    }
    if (c.finishReason && typeof c.finishReason !== 'string') {
        return { valid: false, error: 'finishReason must be a string' };
    }
    return { valid: true };
}
/**
 * Validates a Gemini GenerateContentResponse structure (top-level).
 */
function validateGenerateContentResponse(response) {
    if (!response || typeof response !== 'object') {
        return { valid: false, error: 'Response is null or not an object' };
    }
    const r = response;
    if (!Array.isArray(r.candidates)) {
        return { valid: false, error: 'Response candidates is not an array' };
    }
    if (r.candidates.length === 0) {
        return { valid: false, error: 'Response has no candidates' };
    }
    for (let i = 0; i < r.candidates.length; i++) {
        const candidateResult = validateCandidate(r.candidates[i]);
        if (!candidateResult.valid) {
            return { valid: false, error: `Candidate[${i}]: ${candidateResult.error}` };
        }
    }
    return { valid: true };
}
/**
 * Validates a Cloud Code envelope (wrapper with response, traceId, metadata).
 */
function validateCloudCodeEnvelope(envelope) {
    if (!envelope || typeof envelope !== 'object') {
        return { valid: false, error: 'Envelope is null or not an object' };
    }
    const e = envelope;
    if (!e.response || typeof e.response !== 'object') {
        return { valid: false, error: 'Envelope missing response object' };
    }
    return validateGenerateContentResponse(e.response);
}
/**
 * Validates a custom model configuration object.
 */
function validateCustomModel(model) {
    if (!model || typeof model !== 'object') {
        return { valid: false, error: 'Model is null or not an object' };
    }
    const m = model;
    const required = ['name', 'provider', 'apiUrl'];
    for (const field of required) {
        if (!m[field] || typeof m[field] !== 'string') {
            return { valid: false, error: `Missing or invalid required field: ${field}` };
        }
    }
    const name = m.name;
    // Validate model name format: should start with "models/" or be a valid path with a non-empty suffix
    if (!name.startsWith('models/') && !name.includes('/')) {
        return { valid: false, error: 'Model name must start with "models/"' };
    }
    const suffix = name.slice(name.lastIndexOf('/') + 1).trim();
    if (name.startsWith('/') ||
        name.endsWith('/') ||
        !suffix ||
        (name.startsWith('models/') && !name.slice('models/'.length).trim())) {
        return { valid: false, error: 'Model name must include a non-empty identifier after "/"' };
    }
    const provider = m.provider;
    // Validate provider is one of the supported types
    const validProviders = providers_1.PROVIDERS.map((provider) => provider.id);
    if (!validProviders.includes(provider)) {
        return { valid: false, error: `Unsupported provider: ${provider}. Must be one of: ${validProviders.join(', ')}` };
    }
    const apiUrl = m.apiUrl;
    // Validate API URL format
    try {
        const url = new URL(apiUrl);
        if (!['http:', 'https:'].includes(url.protocol)) {
            return { valid: false, error: 'API URL must use http or https protocol' };
        }
        if (url.username || url.password) {
            return {
                valid: false,
                error: 'Use the API key or custom headers field instead of embedding credentials in the API URL',
            };
        }
        if ((0, providers_1.workersAiAccountPath)(apiUrl, provider) && m.apiFormat !== undefined && m.apiFormat !== 'openai') {
            return { valid: false, error: 'Cloudflare Workers AI requires the OpenAI compatible API format' };
        }
    }
    catch (e) {
        return { valid: false, error: `Invalid API URL: ${e.message}` };
    }
    // Validate optional string fields (reject falsy non-strings such as false, 0, or null)
    for (const field of ['externalModelName', 'displayName', 'apiKey', 'description']) {
        if (m[field] !== undefined && typeof m[field] !== 'string') {
            return { valid: false, error: `${field} must be a string` };
        }
    }
    if (m.allowUnauthorized !== undefined && typeof m.allowUnauthorized !== 'boolean') {
        return { valid: false, error: 'allowUnauthorized must be a boolean' };
    }
    if (m.apiFormat !== undefined &&
        !['openai', 'openai-responses', 'anthropic', 'google'].includes(m.apiFormat)) {
        return { valid: false, error: 'apiFormat must be openai, openai-responses, anthropic or google' };
    }
    if (m.provider === 'google-cloudcode' && m.apiFormat !== undefined && m.apiFormat !== 'google')
        return { valid: false, error: 'Google Cloud Code requires the google API format' };
    for (const field of [
        'enabled',
        'rawUrl',
        'gateway',
        'supportsVision',
        'supportsThinking',
        'supportsPdf',
        'encryptedHeaders',
        'encryptedGoogleAccounts',
    ]) {
        if (m[field] !== undefined && typeof m[field] !== 'boolean')
            return { valid: false, error: `${field} must be a boolean` };
    }
    for (const field of ['reasoningEffort', 'compactionReasoningEffort']) {
        const allowed = field === 'reasoningEffort' ? NORMAL_REASONING_EFFORTS : COMPACTION_REASONING_EFFORTS;
        if (m[field] !== undefined && !allowed.includes(m[field])) {
            return { valid: false, error: `Invalid ${field}` };
        }
    }
    const supportedEfforts = m.supportedReasoningEfforts;
    if (supportedEfforts !== undefined) {
        if (!Array.isArray(supportedEfforts) ||
            supportedEfforts.length < 1 ||
            supportedEfforts.length > NORMAL_REASONING_EFFORTS.length ||
            supportedEfforts.some((effort) => typeof effort !== 'string' || !NORMAL_REASONING_EFFORTS.includes(effort)) ||
            new Set(supportedEfforts).size !== supportedEfforts.length) {
            return { valid: false, error: 'supportedReasoningEfforts must contain 1 to 8 unique reasoning efforts' };
        }
    }
    if (m.defaultReasoningEffort !== undefined) {
        if (typeof m.defaultReasoningEffort !== 'string' ||
            !NORMAL_REASONING_EFFORTS.includes(m.defaultReasoningEffort)) {
            return { valid: false, error: 'Invalid defaultReasoningEffort' };
        }
        if (Array.isArray(supportedEfforts) && !supportedEfforts.includes(m.defaultReasoningEffort)) {
            return { valid: false, error: 'defaultReasoningEffort must be included in supportedReasoningEfforts' };
        }
    }
    if (m.reasoningEffort !== undefined &&
        Array.isArray(supportedEfforts) &&
        !supportedEfforts.includes(m.reasoningEffort)) {
        return { valid: false, error: 'reasoningEffort must be included in supportedReasoningEfforts' };
    }
    for (const field of [
        'contextWindow',
        'maxOutputTokens',
        'thinkingBudget',
        'timeout',
        'idleTimeout',
        'retryBudgetMs',
        'maxRetries',
    ]) {
        const value = m[field];
        const minimum = field === 'thinkingBudget' || field === 'maxRetries' ? 0 : 1;
        const maximum = field === 'maxRetries'
            ? 5
            : ['timeout', 'idleTimeout', 'retryBudgetMs'].includes(field)
                ? 3600000
                : 1000000000;
        if (value !== undefined && (!Number.isSafeInteger(value) || Number(value) < minimum || Number(value) > maximum)) {
            return { valid: false, error: `${field} must be an integer from ${minimum} to ${maximum}` };
        }
    }
    if (m.contextWindow !== undefined &&
        m.maxOutputTokens !== undefined &&
        Number(m.maxOutputTokens) >= Number(m.contextWindow)) {
        return { valid: false, error: 'maxOutputTokens must be smaller than contextWindow' };
    }
    const format = (0, providers_1.resolveApiFormat)(provider, m.apiFormat);
    if (m.authMode !== undefined && m.authMode !== 'api-key' && m.authMode !== 'codex-local') {
        return { valid: false, error: 'authMode must be "api-key" or "codex-local"' };
    }
    if (provider === 'openai-codex' && m.authMode === 'api-key') {
        return { valid: false, error: 'provider "openai-codex" requires authMode "codex-local"' };
    }
    if ((0, codex_auth_1.isCodexLocalModel)({ provider, authMode: m.authMode })) {
        if (format !== 'openai-responses') {
            return { valid: false, error: 'authMode "codex-local" requires apiFormat "openai-responses"' };
        }
        if (!(0, codex_auth_1.isPinnedCodexApiUrl)(apiUrl)) {
            return { valid: false, error: `authMode "codex-local" requires apiUrl to be ${codex_auth_1.CODEX_PINNED_API_URL}` };
        }
        if (m.allowUnauthorized === true) {
            return { valid: false, error: 'allowUnauthorized cannot be enabled with authMode "codex-local"' };
        }
        if (m.customHeaders &&
            typeof m.customHeaders === 'object' &&
            !Array.isArray(m.customHeaders) &&
            Object.keys(m.customHeaders).some((key) => /^(authorization|chatgpt-account-id)$/i.test(key))) {
            return {
                valid: false,
                error: 'customHeaders cannot override Authorization or ChatGPT-Account-ID when authMode is "codex-local"',
            };
        }
    }
    if (format === 'anthropic' && m.thinkingBudget !== undefined) {
        const budget = Number(m.thinkingBudget);
        if (budget > 0 && budget < 1024) {
            return { valid: false, error: 'Anthropic thinkingBudget must be at least 1024 (or 0 to disable)' };
        }
        if (budget > 0 && m.maxOutputTokens !== undefined && budget >= Number(m.maxOutputTokens)) {
            return { valid: false, error: 'Anthropic thinkingBudget must be smaller than maxOutputTokens' };
        }
    }
    if (m.compactionThresholdPercent !== undefined) {
        if (!Number.isSafeInteger(m.compactionThresholdPercent) ||
            Number(m.compactionThresholdPercent) < 10 ||
            Number(m.compactionThresholdPercent) > 90) {
            return { valid: false, error: 'compactionThresholdPercent must be an integer from 10 to 90' };
        }
        if (m.contextWindow === undefined) {
            return { valid: false, error: 'Set the actual contextWindow before configuring compactionThresholdPercent' };
        }
        const cap = (0, kernel_1.detectModelCapabilities)(m);
        if (cap.maxTokens - cap.maxOutputTokens - kernel_1.COMPACTION_TOKEN_RESERVE < kernel_1.NATIVE_DEFAULT_CHECKPOINT_THRESHOLD) {
            return {
                valid: false,
                error: 'IDE 2.5.5 requires at least 50000 input tokens after reserving the real model output limit and 1024 extra tokens before it can apply a custom compaction threshold; use the actual provider limits or leave the threshold unset',
            };
        }
        const threshold = Math.min(Math.floor((cap.maxTokens * Number(m.compactionThresholdPercent)) / 100), cap.maxTokens - cap.maxOutputTokens - kernel_1.COMPACTION_TOKEN_RESERVE);
        if (threshold < 1024) {
            return {
                valid: false,
                error: 'Compaction needs at least 1024 input tokens after reserving the model output limit and 1024 extra tokens; increase contextWindow or lower maxOutputTokens to the actual provider limit',
            };
        }
    }
    if (m.backgroundGuard !== undefined) {
        if (!m.backgroundGuard || typeof m.backgroundGuard !== 'object' || Array.isArray(m.backgroundGuard)) {
            return { valid: false, error: 'Invalid backgroundGuard' };
        }
        const guard = m.backgroundGuard;
        const allowedGuardKeys = new Set(['enabled', 'effort', 'maxApproxTokens']);
        if (Object.keys(guard).some((key) => !allowedGuardKeys.has(key))) {
            return { valid: false, error: 'Invalid backgroundGuard field' };
        }
        if (typeof guard.enabled !== 'boolean') {
            return { valid: false, error: 'backgroundGuard.enabled must be a boolean' };
        }
        if (guard.enabled && format !== 'openai-responses') {
            return { valid: false, error: 'backgroundGuard is currently supported only for openai-responses models' };
        }
        if (guard.effort !== undefined && !['minimal', 'low', 'medium'].includes(guard.effort)) {
            return { valid: false, error: 'Invalid backgroundGuard.effort' };
        }
        if (guard.maxApproxTokens !== undefined &&
            (!Number.isSafeInteger(guard.maxApproxTokens) ||
                Number(guard.maxApproxTokens) < 64 ||
                Number(guard.maxApproxTokens) > 64000)) {
            return { valid: false, error: 'backgroundGuard.maxApproxTokens must be an integer between 64 and 64000' };
        }
    }
    if (m.fallbackModels !== undefined &&
        (!Array.isArray(m.fallbackModels) ||
            m.fallbackModels.length > 20 ||
            m.fallbackModels.some((value) => typeof value !== 'string' || !value.trim()))) {
        return { valid: false, error: 'fallbackModels must contain up to 20 saved model names' };
    }
    if (m.nativeRoles !== undefined) {
        if (!Array.isArray(m.nativeRoles) ||
            m.nativeRoles.length > 2 ||
            m.nativeRoles.some((value) => value !== 'orchestrator' && value !== 'executor') ||
            new Set(m.nativeRoles).size !== m.nativeRoles.length) {
            return { valid: false, error: 'nativeRoles must contain unique values from orchestrator and executor' };
        }
    }
    if (m.circuitBreaker !== undefined) {
        if (!m.circuitBreaker || typeof m.circuitBreaker !== 'object' || Array.isArray(m.circuitBreaker))
            return { valid: false, error: 'circuitBreaker must be an object' };
        const options = m.circuitBreaker;
        if (options.enabled !== undefined && typeof options.enabled !== 'boolean')
            return { valid: false, error: 'circuitBreaker.enabled must be boolean' };
        for (const field of ['failureThreshold', 'cooldownMs']) {
            if (options[field] !== undefined &&
                (!Number.isSafeInteger(options[field]) || Number(options[field]) < 1 || Number(options[field]) > 3600000)) {
                return { valid: false, error: `circuitBreaker.${field} must be a positive integer up to 3600000` };
            }
        }
    }
    if (m.customHeaders !== undefined) {
        if (!m.customHeaders || typeof m.customHeaders !== 'object' || Array.isArray(m.customHeaders))
            return { valid: false, error: 'customHeaders must be an object' };
        for (const [key, value] of Object.entries(m.customHeaders)) {
            if (provider === 'google-cloudcode' && /^authorization$/i.test(key)) {
                return { valid: false, error: 'customHeaders cannot override Authorization for Google Cloud Code' };
            }
            if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) ||
                /^(host|content-length|connection|transfer-encoding)$/i.test(key) ||
                typeof value !== 'string' ||
                /[\x00-\x08\x0a-\x1f\x7f]/.test(value)) {
                return { valid: false, error: 'customHeaders contains a reserved or invalid header' };
            }
        }
    }
    if (m.anthropicBetas !== undefined) {
        if (!Array.isArray(m.anthropicBetas) ||
            m.anthropicBetas.length > MAX_ANTHROPIC_BETAS ||
            m.anthropicBetas.some((token) => typeof token !== 'string' || !ANTHROPIC_BETA_TOKEN_PATTERN.test(token))) {
            return {
                valid: false,
                error: `anthropicBetas must be an array of up to ${MAX_ANTHROPIC_BETAS} valid header tokens`,
            };
        }
    }
    if (m.anthropicCacheTtl !== undefined && m.anthropicCacheTtl !== '5m' && m.anthropicCacheTtl !== '1h') {
        return { valid: false, error: 'anthropicCacheTtl must be 5m or 1h' };
    }
    if (m.extraBody !== undefined) {
        if (!m.extraBody || typeof m.extraBody !== 'object' || Array.isArray(m.extraBody))
            return { valid: false, error: 'extraBody must be an object' };
        const reserved = ['model', 'messages', 'contents', 'system', 'systemInstruction', 'tools', 'stream'];
        if (format === 'openai-responses')
            reserved.push('input', 'instructions');
        const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
        const findForbiddenKey = (node, seen = new Set(), depth = 0) => {
            if (!node || typeof node !== 'object' || depth > 32 || seen.has(node))
                return undefined;
            seen.add(node);
            if (Array.isArray(node)) {
                for (const item of node) {
                    const hit = findForbiddenKey(item, seen, depth + 1);
                    if (hit)
                        return hit;
                }
                return undefined;
            }
            for (const prop of Object.getOwnPropertyNames(node)) {
                if (forbidden.has(prop))
                    return prop;
                const hit = findForbiddenKey(node[prop], seen, depth + 1);
                if (hit)
                    return hit;
            }
            return undefined;
        };
        const forbiddenHit = findForbiddenKey(m.extraBody);
        if (forbiddenHit)
            return { valid: false, error: `extraBody cannot contain forbidden key ${forbiddenHit}` };
        for (const key of Object.keys(m.extraBody)) {
            if (reserved.includes(key))
                return { valid: false, error: `extraBody cannot override ${key}` };
        }
    }
    if (m.systemPrompt !== undefined && (typeof m.systemPrompt !== 'string' || m.systemPrompt.length > 20000)) {
        return { valid: false, error: 'systemPrompt must be text of at most 20000 characters' };
    }
    if (m.googleProject !== undefined && typeof m.googleProject !== 'string')
        return { valid: false, error: 'googleProject must be a string' };
    if (m.googleAccounts !== undefined) {
        if (!Array.isArray(m.googleAccounts) || m.googleAccounts.length > 50)
            return { valid: false, error: 'googleAccounts must be an array with at most 50 accounts' };
        const ids = new Set();
        for (const entry of m.googleAccounts) {
            if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || !entry.id.trim() || ids.has(entry.id))
                return { valid: false, error: 'Each Google account needs a unique id' };
            ids.add(entry.id);
            for (const field of ['label', 'email', 'refreshToken', 'accessToken', 'clientId', 'clientSecret', 'project']) {
                if (entry[field] !== undefined && typeof entry[field] !== 'string')
                    return { valid: false, error: `Google account ${field} must be a string` };
            }
            if (entry.authMode !== undefined && !['custom', 'antigravity'].includes(entry.authMode))
                return { valid: false, error: 'Google account authMode must be custom or antigravity' };
            if (entry.cloudCodeEndpoint !== undefined &&
                !['https://cloudcode-pa.googleapis.com', 'https://daily-cloudcode-pa.googleapis.com'].includes(entry.cloudCodeEndpoint))
                return { valid: false, error: 'Google account cloudCodeEndpoint must be an official Cloud Code origin' };
            if (entry.expiresAt !== undefined && (!Number.isSafeInteger(entry.expiresAt) || entry.expiresAt < 0))
                return { valid: false, error: 'Google account expiresAt must be a timestamp in milliseconds' };
            if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean')
                return { valid: false, error: 'Google account enabled must be a boolean' };
        }
    }
    if (m.pricing !== undefined) {
        if (!m.pricing || typeof m.pricing !== 'object' || Array.isArray(m.pricing)) {
            return { valid: false, error: 'pricing must be an object' };
        }
        const pricing = m.pricing;
        for (const field of ['input', 'output', 'cacheRead', 'cacheWrite']) {
            const value = pricing[field];
            if (value !== undefined &&
                (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1000000)) {
                return { valid: false, error: `pricing.${field} must be a non-negative finite number up to 1000000` };
            }
        }
        if (pricing.currency !== undefined &&
            (typeof pricing.currency !== 'string' || !/^[A-Za-z]{3,10}$/.test(pricing.currency.trim()))) {
            return { valid: false, error: 'pricing.currency must be a 3 to 10 letter currency code' };
        }
    }
    if (m.googlePool !== undefined) {
        if (!m.googlePool || typeof m.googlePool !== 'object' || Array.isArray(m.googlePool))
            return { valid: false, error: 'googlePool must be an object' };
        const options = m.googlePool;
        if (options.nativeFailoverEnabled !== undefined && typeof options.nativeFailoverEnabled !== 'boolean')
            return { valid: false, error: 'googlePool.nativeFailoverEnabled must be a boolean' };
        if (options.preferredAccountId !== undefined &&
            (typeof options.preferredAccountId !== 'string' ||
                !options.preferredAccountId.trim() ||
                !Array.isArray(m.googleAccounts) ||
                !m.googleAccounts.some((account) => account.id === options.preferredAccountId)))
            return { valid: false, error: 'googlePool.preferredAccountId must identify an account in this model' };
        if (options.strategy !== undefined &&
            !['round-robin', 'least-loaded', 'quota', 'adaptive'].includes(options.strategy))
            return { valid: false, error: 'Invalid Google pool strategy' };
        for (const field of ['maxConcurrency', 'cooldownMs', 'stickyLimit']) {
            const maximum = field === 'maxConcurrency' ? 100 : field === 'stickyLimit' ? 50 : 3600000;
            if (options[field] !== undefined &&
                (!Number.isSafeInteger(options[field]) || Number(options[field]) < 1 || Number(options[field]) > maximum))
                return { valid: false, error: `googlePool.${field} must be a positive integer up to ${maximum}` };
        }
    }
    return { valid: true };
}
/**
 * Validates an array of custom model configurations.
 */
function validateCustomModels(models) {
    if (!Array.isArray(models)) {
        return { valid: false, error: 'Models must be an array' };
    }
    for (let i = 0; i < models.length; i++) {
        const result = validateCustomModel(models[i]);
        if (!result.valid) {
            return { valid: false, error: `Model[${i}]: ${result.error}` };
        }
    }
    return { valid: true };
}
/**
 * Validates a Gemini request body (contents, generationConfig, tools, etc.)
 */
function validateGenerateContentRequest(body) {
    if (!body || typeof body !== 'object') {
        return { valid: false, error: 'Body is null or not an object' };
    }
    const b = body;
    if (!Array.isArray(b.contents) || b.contents.length === 0) {
        return { valid: false, error: 'Request must have non-empty contents array' };
    }
    if (b.systemInstruction && typeof b.systemInstruction !== 'object') {
        return { valid: false, error: 'systemInstruction must be an object' };
    }
    if (b.generationConfig && typeof b.generationConfig !== 'object') {
        return { valid: false, error: 'generationConfig must be an object' };
    }
    if (b.tools && !Array.isArray(b.tools)) {
        return { valid: false, error: 'tools must be an array' };
    }
    return { valid: true };
}
/**
 * Validates an OpenAI-style streaming chunk.
 */
function validateOpenAiChunk(chunk) {
    if (!chunk || typeof chunk !== 'object') {
        return { valid: false, error: 'Chunk is null or not an object' };
    }
    const c = chunk;
    if (!Array.isArray(c.choices)) {
        return { valid: false, error: 'Chunk choices is not an array' };
    }
    return { valid: true };
}
exports.DEFAULT_ORCHESTRATOR_ROLES_CONFIG = {
    schemaVersion: 1,
    fallbackSynthesis: 'auto',
    mode: 'merge',
    customPlacement: 'append',
    filterByUpstreamCatalog: true,
    roleIdMode: 'exact',
};
const ORCHESTRATOR_ROLES_CONFIG_KEYS = new Set([
    'schemaVersion',
    'fallbackSynthesis',
    'mode',
    'customPlacement',
    'filterByUpstreamCatalog',
    'roleIdMode',
    'nativeSeeds',
    'pinned',
    'exclude',
    'swarmDefaultWorkerModel',
    'includeCustomInSwarmSuggestedModels',
    'swarmSuggestedModels',
]);
const FORBIDDEN_ROLES_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ORCHESTRATOR_ROLE_PAIR_KEYS = new Set(['orchestrators', 'executors']);
const MAX_ROLE_IDS_PER_LIST = 64;
const MAX_ROLE_ID_LENGTH = 128;
function isPlainRecordObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}
function readPlainRecordFields(raw, allowedKeys, label, unknownPrefix) {
    if (!isPlainRecordObject(raw)) {
        return { valid: false, error: `${label} must be a plain object` };
    }
    if (Object.getOwnPropertySymbols(raw).length > 0) {
        return { valid: false, error: `${label} must not contain symbol properties` };
    }
    const fields = new Map();
    for (const key of Object.getOwnPropertyNames(raw)) {
        if (FORBIDDEN_ROLES_KEYS.has(key) || !allowedKeys.has(key)) {
            return { valid: false, error: `${unknownPrefix}: ${key}` };
        }
        const desc = Object.getOwnPropertyDescriptor(raw, key);
        if (!desc || 'get' in desc || 'set' in desc || !('value' in desc)) {
            return { valid: false, error: `${label}.${key} must be a data property` };
        }
        fields.set(key, desc.value);
    }
    return { valid: true, fields };
}
function validateRoleIdList(raw, fieldPath) {
    if (!Array.isArray(raw)) {
        return { valid: false, error: `${fieldPath} must be an array of model IDs` };
    }
    if (Object.getOwnPropertySymbols(raw).length > 0) {
        return { valid: false, error: `${fieldPath} must not contain symbol properties` };
    }
    if (raw.length > MAX_ROLE_IDS_PER_LIST) {
        return { valid: false, error: `${fieldPath} must contain at most ${MAX_ROLE_IDS_PER_LIST} IDs` };
    }
    const seen = new Set();
    const normalized = [];
    for (let i = 0; i < raw.length; i++) {
        const desc = Object.getOwnPropertyDescriptor(raw, i);
        if (!desc || 'get' in desc || 'set' in desc || !('value' in desc)) {
            return { valid: false, error: `${fieldPath}[${i}] must be a concrete array element` };
        }
        const item = desc.value;
        if (typeof item !== 'string' || /[\x00-\x1f\x7f]/.test(item)) {
            return { valid: false, error: `${fieldPath}[${i}] must be a printable string` };
        }
        const trimmed = item.trim();
        if (!trimmed || trimmed.length > MAX_ROLE_ID_LENGTH) {
            return {
                valid: false,
                error: `${fieldPath}[${i}] must be 1 to ${MAX_ROLE_ID_LENGTH} non-whitespace characters`,
            };
        }
        if (FORBIDDEN_ROLES_KEYS.has(trimmed)) {
            return { valid: false, error: `${fieldPath}[${i}] contains a forbidden identifier` };
        }
        if (seen.has(trimmed)) {
            return { valid: false, error: `${fieldPath} contains duplicate model ID: ${trimmed}` };
        }
        seen.add(trimmed);
        normalized.push(trimmed);
    }
    return { valid: true, value: normalized };
}
function validateRoleListPair(raw, fieldName, keepEmptyLists) {
    const read = readPlainRecordFields(raw, ORCHESTRATOR_ROLE_PAIR_KEYS, fieldName, `Unknown ${fieldName} field`);
    if (!read.valid || !read.fields)
        return { valid: false, error: read.error };
    const result = {};
    for (const roleKey of ['orchestrators', 'executors']) {
        const rawList = read.fields.get(roleKey);
        if (rawList === undefined)
            continue;
        const checked = validateRoleIdList(rawList, `${fieldName}.${roleKey}`);
        if (!checked.valid)
            return { valid: false, error: checked.error };
        if (keepEmptyLists || (checked.value && checked.value.length > 0)) {
            result[roleKey] = checked.value;
        }
    }
    if (result.orchestrators === undefined && result.executors === undefined) {
        return { valid: true, value: undefined };
    }
    return { valid: true, value: result };
}
/** Validate and normalize an `orchestrator_roles_config.json` payload. */
function validateOrchestratorRolesConfig(raw) {
    const read = readPlainRecordFields(raw, ORCHESTRATOR_ROLES_CONFIG_KEYS, 'Orchestrator roles configuration', 'Unknown orchestrator roles field');
    if (!read.valid || !read.fields)
        return { valid: false, error: read.error };
    const { fields } = read;
    const schemaVersion = fields.get('schemaVersion');
    if (schemaVersion !== undefined && schemaVersion !== 1) {
        return { valid: false, error: 'schemaVersion must be 1' };
    }
    const rawFallbackSynthesis = fields.get('fallbackSynthesis');
    if (rawFallbackSynthesis !== undefined && rawFallbackSynthesis !== 'auto' && rawFallbackSynthesis !== 'never') {
        return { valid: false, error: 'fallbackSynthesis must be "auto" or "never"' };
    }
    const fallbackSynthesis = rawFallbackSynthesis === 'never' ? 'never' : 'auto';
    const rawMode = fields.get('mode');
    if (rawMode !== undefined && rawMode !== 'merge' && rawMode !== 'replace') {
        return { valid: false, error: 'mode must be "merge" or "replace"' };
    }
    const mode = rawMode === 'replace' ? 'replace' : 'merge';
    const rawCustomPlacement = fields.get('customPlacement');
    if (rawCustomPlacement !== undefined && rawCustomPlacement !== 'append' && rawCustomPlacement !== 'prepend') {
        return { valid: false, error: 'customPlacement must be "append" or "prepend"' };
    }
    const customPlacement = rawCustomPlacement === 'prepend' ? 'prepend' : 'append';
    const rawFilterByUpstreamCatalog = fields.get('filterByUpstreamCatalog');
    if (rawFilterByUpstreamCatalog !== undefined && typeof rawFilterByUpstreamCatalog !== 'boolean') {
        return { valid: false, error: 'filterByUpstreamCatalog must be a boolean' };
    }
    const filterByUpstreamCatalog = typeof rawFilterByUpstreamCatalog === 'boolean' ? rawFilterByUpstreamCatalog : true;
    const rawRoleIdMode = fields.get('roleIdMode');
    if (rawRoleIdMode !== undefined &&
        rawRoleIdMode !== 'exact' &&
        rawRoleIdMode !== 'group' &&
        rawRoleIdMode !== 'both') {
        return { valid: false, error: 'roleIdMode must be "exact", "group", or "both"' };
    }
    const roleIdMode = rawRoleIdMode === 'group' || rawRoleIdMode === 'both' ? rawRoleIdMode : 'exact';
    const includeCustom = fields.get('includeCustomInSwarmSuggestedModels');
    if (includeCustom !== undefined && typeof includeCustom !== 'boolean') {
        return { valid: false, error: 'includeCustomInSwarmSuggestedModels must be a boolean' };
    }
    const rawSwarmSuggested = fields.get('swarmSuggestedModels');
    let validatedSwarmSuggestedModels;
    if (rawSwarmSuggested !== undefined) {
        const checked = validateRoleIdList(rawSwarmSuggested, 'swarmSuggestedModels');
        if (!checked.valid)
            return { valid: false, error: checked.error };
        validatedSwarmSuggestedModels = checked.value;
    }
    const rawDefaultWorker = fields.get('swarmDefaultWorkerModel');
    let swarmDefaultWorkerModel;
    if (rawDefaultWorker !== undefined) {
        if (typeof rawDefaultWorker !== 'string' || /[\x00-\x1f\x7f]/.test(rawDefaultWorker)) {
            return { valid: false, error: 'swarmDefaultWorkerModel must be a printable string' };
        }
        const trimmed = rawDefaultWorker.trim();
        if (trimmed.length > MAX_ROLE_ID_LENGTH) {
            return {
                valid: false,
                error: `swarmDefaultWorkerModel must be at most ${MAX_ROLE_ID_LENGTH} characters`,
            };
        }
        if (FORBIDDEN_ROLES_KEYS.has(trimmed)) {
            return { valid: false, error: 'swarmDefaultWorkerModel contains a forbidden identifier' };
        }
        if (trimmed)
            swarmDefaultWorkerModel = trimmed;
    }
    let swarmSuggestionFields = {};
    if (includeCustom === false) {
        swarmSuggestionFields = {};
    }
    else if (validatedSwarmSuggestedModels !== undefined) {
        if (validatedSwarmSuggestedModels.length > 0) {
            swarmSuggestionFields = {
                includeCustomInSwarmSuggestedModels: true,
                swarmSuggestedModels: validatedSwarmSuggestedModels,
            };
        }
    }
    else if (includeCustom === true) {
        swarmSuggestionFields = { includeCustomInSwarmSuggestedModels: true };
    }
    const normalized = {
        schemaVersion: 1,
        fallbackSynthesis,
        mode,
        customPlacement,
        filterByUpstreamCatalog,
        roleIdMode,
        ...(swarmDefaultWorkerModel ? { swarmDefaultWorkerModel } : {}),
        ...swarmSuggestionFields,
    };
    for (const [fieldName, keepEmpty] of [
        ['nativeSeeds', true],
        ['pinned', false],
        ['exclude', false],
    ]) {
        const rawPair = fields.get(fieldName);
        if (rawPair === undefined)
            continue;
        const checked = validateRoleListPair(rawPair, fieldName, keepEmpty);
        if (!checked.valid)
            return { valid: false, error: checked.error };
        if (checked.value)
            normalized[fieldName] = checked.value;
    }
    return { valid: true, value: normalized };
}
/**
 * Validates an Anthropic streaming event.
 */
function validateAnthropicEvent(event) {
    if (!event || typeof event !== 'object') {
        return { valid: false, error: 'Event is null or not an object' };
    }
    const e = event;
    if (!e.type || typeof e.type !== 'string') {
        return { valid: false, error: 'Event missing type field' };
    }
    const validTypes = [
        'message_start',
        'content_block_start',
        'content_block_delta',
        'content_block_stop',
        'message_delta',
        'message_stop',
        'ping',
        'error',
    ];
    if (!validTypes.includes(e.type)) {
        return { valid: false, error: `Unknown event type: ${e.type}` };
    }
    return { valid: true };
}
//# sourceMappingURL=schema-validator.js.map