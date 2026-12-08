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
exports.deriveOpenAIPromptCacheKey = exports.parseBodyRetryAfterMs = exports.setOrchestratorRolesDiagnostics = void 0;
exports.getProxyMetrics = getProxyMetrics;
exports.getProxyUptimeSec = getProxyUptimeSec;
exports.getCircuitDetails = getCircuitDetails;
exports.resetCircuitBreakers = resetCircuitBreakers;
exports.stopCustomRequests = stopCustomRequests;
exports.buildFallbackChain = buildFallbackChain;
exports.resolveAttemptTimeoutMs = resolveAttemptTimeoutMs;
exports.isThinkingRequestModel = isThinkingRequestModel;
exports.runCustomModelRequest = runCustomModelRequest;
const http = __importStar(require("http"));
const https = __importStar(require("https"));
const crypto_1 = require("crypto");
const providers_1 = require("../catalog/providers");
const google_accounts_1 = require("../fleet/google-accounts");
const google_pool_policy_1 = require("../fleet/google-pool-policy");
const codex_auth_1 = require("../fleet/codex-auth");
const diagnostics_1 = require("./diagnostics");
Object.defineProperty(exports, "setOrchestratorRolesDiagnostics", { enumerable: true, get: function () { return diagnostics_1.setOrchestratorRolesDiagnostics; } });
const registry = __importStar(require("./registry"));
const circuit_breaker_1 = require("./circuit-breaker");
const request_options_1 = require("./request-options");
const shared_1 = require("./shared");
const kernel_1 = require("../kernel/index.js");
const utils_1 = require("./translators/utils");
const artifact_metadata_1 = require("./artifact-metadata");
const images_1 = require("./translators/images");
const kernel_2 = require("../kernel/index.js");
const subagent_routing_1 = require("./subagent-routing");
const subagent_models_1 = require("./subagent-models");
const google_pool_failover_1 = require("./google-pool-failover");
const reasoning_replay_1 = require("./reasoning-replay");
const kernel_3 = require("../kernel/index.js");
Object.defineProperty(exports, "parseBodyRetryAfterMs", { enumerable: true, get: function () { return kernel_3.parseBodyRetryAfterMs; } });
const tool_validation_1 = require("./tool-validation");
const stream_pipeline_1 = require("./stream-pipeline");
const prompt_cache_1 = require("./prompt-cache");
Object.defineProperty(exports, "deriveOpenAIPromptCacheKey", { enumerable: true, get: function () { return prompt_cache_1.deriveOpenAIPromptCacheKey; } });
const upstream_errors_1 = require("./upstream-errors");
const circuits = new circuit_breaker_1.CircuitBreaker();
const proxyStartedAt = Date.now();
const controllers = new Set();
const streamUsageOptOut = new kernel_3.CompatOptOutCache();
const promptCacheKeyOptOut = new kernel_3.CompatOptOutCache();
const reasoningSummaryOptOut = new kernel_3.CompatOptOutCache();
const anthropicBetaOptOut = new kernel_3.CompatOptOutCache();
const anthropicCacheTtlOptOut = new kernel_3.CompatOptOutCache();
const stopSequencesOptOut = new kernel_3.CompatOptOutCache();
function isReasoningSummaryUnsupportedError(errorBody) {
    return (/\breasoning\.summary\b|reasoning summar(?:y|ies)|(?:organization|org)\s+must\s+be\s+verified[^.\n]*summar|verify\s+your\s+organization[^.\n]*summar/i.test(errorBody) ||
        ((0, kernel_3.isUnknownParameterErrorBody)(errorBody) && /\breasoning\.summary\b|['"`]summary['"`]/i.test(errorBody)));
}
function isUnnamedUnknownParameterOrMentions(errorBody, targetPattern) {
    if (!(0, kernel_3.isUnknownParameterErrorBody)(errorBody))
        return false;
    if (targetPattern.test(errorBody))
        return true;
    const namedParam = errorBody.match(/(?:unknown|unsupported|unexpected|unrecognized)\s+(?:parameter|property|field)\s*[:=\s'"]+([a-z0-9_.-]+)/i);
    return namedParam === null;
}
function computeCredentialTag(model, accountLease, codexAuth) {
    if (accountLease)
        return `google:${accountLease.account.id}`;
    if (codexAuth)
        return `codex:${codexAuth.credentialKey}`;
    if ((0, codex_auth_1.isCodexLocalModel)(model))
        return 'codex:none';
    const customHeaders = model.customHeaders || {};
    let authHeader = '';
    let xApiKey = '';
    let xGoogKey = '';
    for (const [k, v] of Object.entries(customHeaders)) {
        const lower = k.toLowerCase();
        if (lower === 'authorization')
            authHeader = v;
        else if (lower === 'x-api-key')
            xApiKey = v;
        else if (lower === 'x-goog-api-key')
            xGoogKey = v;
    }
    return (0, crypto_1.createHash)('sha256')
        .update(JSON.stringify([model.apiKey || '', authHeader, xApiKey, xGoogKey]))
        .digest('hex')
        .slice(0, 16);
}
const counts = {
    requests: 0,
    active: 0,
    succeeded: 0,
    failed: 0,
    cancelled: 0,
    upstreamAttempts: 0,
    retries: 0,
    fallbacks: 0,
    circuitSkips: 0,
    accountSwitches: 0,
};
function getProxyMetrics() {
    return {
        ...counts,
        circuits: circuits.snapshot(),
        uptimeSec: getProxyUptimeSec(),
        circuitDetails: circuits.details(),
    };
}
function getProxyUptimeSec() {
    return Math.max(0, Math.floor((Date.now() - proxyStartedAt) / 1000));
}
function getCircuitDetails() {
    return circuits.details();
}
function resetCircuitBreakers() {
    const reset = circuits.reset();
    return { reset, circuits: circuits.snapshot() };
}
function stopCustomRequests() {
    for (const controller of controllers)
        controller.abort();
    reasoning_replay_1.reasoningReplayCache.clear();
    (0, codex_auth_1.resetCodexAuthCache)();
    streamUsageOptOut.clear();
    promptCacheKeyOptOut.clear();
    reasoningSummaryOptOut.clear();
    anthropicBetaOptOut.clear();
    anthropicCacheTtlOptOut.clear();
    stopSequencesOptOut.clear();
}
function clearRequestState(key) {
    shared_1.activeStreamContexts.delete(key);
    shared_1.modelToolCallIds.delete(key);
    for (const timestamps of Object.values(shared_1.stateTimestamps))
        timestamps.delete(key);
    (0, tool_validation_1.clearDeltaToolIndex)(key);
}
function envelope(value, cloud) {
    return cloud ? { response: value, traceId: '', metadata: {} } : value;
}
function delay(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(new Error('Cancelled'));
            return;
        }
        const abort = () => {
            clearTimeout(timer);
            reject(new Error('Cancelled'));
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', abort);
            resolve();
        }, ms);
        signal.addEventListener('abort', abort, { once: true });
    });
}
function buildFallbackChain(primary, allModels) {
    const names = new Set([primary.name]);
    const chain = [primary];
    for (const name of primary.fallbackModels || []) {
        const model = allModels.find((candidate) => candidate.name === name && candidate.enabled !== false);
        if (model && !names.has(name)) {
            names.add(name);
            chain.push(model);
        }
    }
    return chain;
}
function resolveAttemptTimeoutMs(model, isThinking) {
    return model.timeout ?? (isThinking ? 300000 : 120000);
}
function isThinkingRequestModel(model, capabilities = (0, kernel_2.detectModelCapabilities)(model)) {
    return (capabilities.isThinking ||
        (typeof model.thinkingBudget === 'number' && model.thinkingBudget > 0) ||
        (0, kernel_2.hasActiveReasoningEffort)(model.reasoningEffort));
}
async function runCustomModelRequest(res, primary, originalBody, isStream, allModels, cloudEnvelope = true, kind = 'request', preparedSubagent) {
    const resolveSubagent = (selector) => (0, subagent_models_1.resolveConfiguredSubagentModel)(allModels, selector)?.name;
    let prepared;
    try {
        prepared = preparedSubagent ?? subagent_routing_1.subagentRouting.prepareRequest(originalBody, resolveSubagent, primary.name);
        originalBody = prepared.body;
        if (prepared.modelName) {
            const resolvedPrimary = (0, subagent_models_1.resolveConfiguredSubagentModel)(allModels, prepared.modelName);
            if (!resolvedPrimary) {
                throw new subagent_routing_1.SubagentRoutingError('The requested subagent model is not an enabled configured custom model.', 400);
            }
            primary = resolvedPrimary;
        }
    }
    catch (error) {
        const routingErr = error instanceof subagent_routing_1.SubagentRoutingError
            ? new upstream_errors_1.UpstreamError(error.message, error.status, false, 0, false)
            : new upstream_errors_1.UpstreamError('Invalid subagent routing request.', 400, false, 0, false);
        res.writeHead(routingErr.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify((0, upstream_errors_1.rpcErrorPayload)(routingErr)));
        return;
    }
    // Resolve once before trimming/translating; retries and fallback providers
    // must preserve the primary model's choice for this compaction operation.
    const isCompaction = (0, request_options_1.isAntigravityCompactionRequest)(originalBody);
    const compactionEffort = isCompaction ? primary.compactionReasoningEffort : undefined;
    const toolSchemas = (0, utils_1.collectToolSchemas)(originalBody);
    const artifactContext = (0, artifact_metadata_1.collectArtifactContext)(originalBody, toolSchemas);
    const controller = new AbortController();
    const { signal } = controller;
    const requestId = (0, crypto_1.randomUUID)();
    controllers.add(controller);
    counts.requests += 1;
    counts.active += 1;
    const onClose = () => {
        if (!res.writableEnded)
            controller.abort();
    };
    res.once('close', onClose);
    let completed = false;
    let upstreamOutput = false;
    const chain = buildFallbackChain(primary, allModels);
    const isProbe = kind !== 'request';
    const primaryRetries = isProbe ? 0 : Math.min(5, Math.max(0, primary.maxRetries ?? 3));
    const primaryAccounts = primary.provider === 'google-cloudcode' && !isProbe
        ? (primary.googleAccounts || []).filter((account) => account.enabled !== false).length
        : 0;
    const hasRetryOrFallback = primaryRetries > 0 || chain.length > 1 || primaryAccounts > 1;
    const baseAttemptTimeout = resolveAttemptTimeoutMs(primary, isThinkingRequestModel(primary));
    const defaultBudgetMs = hasRetryOrFallback
        ? Math.max(baseAttemptTimeout * 2, 240000)
        : Math.max(baseAttemptTimeout, 120000);
    const deadline = Date.now() + (primary.retryBudgetMs ?? defaultBudgetMs);
    let failure = new upstream_errors_1.UpstreamError('No configured model is currently available.', 503);
    let effectiveModel = primary;
    let currentFormat = (0, providers_1.resolveApiFormat)(primary.provider, primary.apiFormat);
    const rawConversationId = (0, prompt_cache_1.getLabelCascadeId)(originalBody) ??
        (0, prompt_cache_1.nonEmptyTrimmedString)(originalBody.conversationId) ??
        (0, prompt_cache_1.nonEmptyTrimmedString)(originalBody.sessionId);
    const diagnostic = (0, diagnostics_1.beginDiagnosticRequest)({
        model: primary.name,
        provider: primary.provider,
        stream: isStream,
        kind,
        conversationId: rawConversationId,
    });
    let lastHeaderLatencyMs;
    let lastTtftMs;
    let fallbackUsed = false;
    const subagentRouted = Boolean(prepared.modelName);
    const MAX_REPLAY_TEXT_BOUND = 256 * 1024;
    const supportsReasoningReplay = (fmt) => fmt === 'openai' || fmt === 'openai-responses' || fmt === 'anthropic';
    const extractReplayParts = (candidate) => {
        if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate))
            return [];
        const content = Reflect.get(candidate, 'content');
        if (!content || typeof content !== 'object' || Array.isArray(content))
            return [];
        const parts = Reflect.get(content, 'parts');
        return Array.isArray(parts) ? parts : [];
    };
    const observeReplayCandidate = (candidate, state, fmt) => {
        for (const rawPart of extractReplayParts(candidate)) {
            if (state.overflow)
                break;
            const part = rawPart && typeof rawPart === 'object' && !Array.isArray(rawPart) ? rawPart : undefined;
            if (fmt === 'anthropic') {
                (0, reasoning_replay_1.observeSignedThoughtPart)(state.anthropic, rawPart);
                if (part && Reflect.get(part, 'functionCall'))
                    state.calls.push(part);
                if (state.anthropic.overflow || state.calls.length > 128) {
                    state.overflow = true;
                    state.anthropic = (0, reasoning_replay_1.createSignedThoughtAccumulator)();
                    state.calls.length = 0;
                }
                continue;
            }
            if (!part)
                continue;
            const text = Reflect.get(part, 'text');
            const isThought = Reflect.get(part, 'thought') === true;
            if (isThought && typeof text === 'string') {
                state.reasoning += text;
            }
            else if (fmt === 'openai-responses' &&
                !state.outputTextOverflow &&
                typeof text === 'string' &&
                text.length > 0) {
                const chunkBytes = Buffer.byteLength(text, 'utf8');
                if (state.outputText.length + text.length > MAX_REPLAY_TEXT_BOUND ||
                    state.outputTextBytes + chunkBytes > MAX_REPLAY_TEXT_BOUND) {
                    state.outputTextOverflow = true;
                    state.outputText = '';
                    state.outputTextBytes = 0;
                }
                else {
                    state.outputText += text;
                    state.outputTextBytes += chunkBytes;
                }
            }
            if (Reflect.get(part, 'functionCall'))
                state.calls.push(part);
            if (state.reasoning.length > MAX_REPLAY_TEXT_BOUND || state.calls.length > 128) {
                state.overflow = true;
                state.reasoning = '';
                state.outputText = '';
                state.outputTextBytes = 0;
                state.calls.length = 0;
            }
        }
    };
    try {
        modelLoop: for (let modelIndex = 0; modelIndex < chain.length; modelIndex++) {
            const model = chain[modelIndex];
            if (signal.aborted)
                break;
            if (Date.now() >= deadline) {
                failure = new upstream_errors_1.UpstreamError('Request retry budget exhausted.', 504, false);
                break;
            }
            // Include transport configuration so editing a broken endpoint does not retain its open circuit.
            const circuitKey = JSON.stringify([model.name, model.apiUrl, model.apiFormat || model.provider]);
            const permit = circuits.acquirePermit(circuitKey, model.circuitBreaker);
            if (!permit.acquired) {
                counts.circuitSkips += 1;
                continue;
            }
            let circuitResolved = false;
            try {
                if (modelIndex > 0) {
                    counts.fallbacks += 1;
                    fallbackUsed = true;
                }
                let modelFailed = false;
                const retries = isProbe ? 0 : Math.min(5, Math.max(0, model.maxRetries ?? 3));
                const cloudCode = model.provider === 'google-cloudcode';
                const codexLocal = !cloudCode && (0, codex_auth_1.isCodexLocalModel)(model);
                const opencode = !cloudCode && !codexLocal && (0, providers_1.isOpencodeEndpoint)(model.apiUrl, model.provider);
                const accountCount = cloudCode && !isProbe
                    ? (model.googleAccounts || []).filter((account) => account.enabled !== false).length
                    : 0;
                let accountSwitches = 0;
                let retryCount = 0;
                const maxIterations = retries + Math.max(0, accountCount - 1) + 1;
                let retriedCodexAuth = false;
                let retriedWithoutStreamOptions = false;
                let retriedWithoutPromptCacheKey = false;
                let retriedWithoutReasoningSummary = false;
                let retriedWithoutAnthropicCacheControl = false;
                let retriedWithoutAnthropicBeta = false;
                let retriedWithoutCacheTtl = false;
                let retriedWithoutStopSequences = false;
                for (let iter = 0; iter < maxIterations; iter++) {
                    const stateKey = (0, crypto_1.randomUUID)();
                    const replayState = {
                        reasoning: '',
                        outputText: '',
                        outputTextBytes: 0,
                        outputTextOverflow: false,
                        anthropic: (0, reasoning_replay_1.createSignedThoughtAccumulator)(),
                        calls: [],
                        overflow: false,
                    };
                    let replayEncryptedItems;
                    const writeCandidate = (candidate, outerMeta) => {
                        if (signal.aborted || res.destroyed)
                            throw new Error('Cancelled');
                        prepared.context.modelName = effectiveModel.name;
                        const routed = subagent_routing_1.subagentRouting.rewriteCandidate(candidate, prepared.context, resolveSubagent);
                        if (supportsReasoningReplay(currentFormat)) {
                            observeReplayCandidate(routed, replayState, currentFormat);
                        }
                        const candidateObj = routed && typeof routed === 'object' && !Array.isArray(routed)
                            ? { ...routed }
                            : {};
                        const metaObj = outerMeta;
                        const outer = {};
                        for (const key of ['usageMetadata', 'promptFeedback', 'modelVersion']) {
                            const lifted = metaObj?.[key] !== undefined ? metaObj[key] : candidateObj[key];
                            if (lifted !== undefined)
                                outer[key] = lifted;
                            delete candidateObj[key];
                        }
                        if (candidateObj.content === undefined && candidateObj.finishReason === undefined) {
                            candidateObj.content = { parts: [], role: 'model' };
                            if (candidateObj.index === undefined)
                                candidateObj.index = 0;
                        }
                        if (!res.headersSent)
                            res.writeHead(200, {
                                'Content-Type': 'text/event-stream',
                                'Cache-Control': 'no-cache',
                                'X-Accel-Buffering': 'no',
                            });
                        const payloadObj = { candidates: [candidateObj], ...outer };
                        res.write(`data: ${JSON.stringify(envelope(payloadObj, cloudEnvelope))}\n\n`);
                    };
                    let request;
                    let upstreamRef;
                    let accountLease;
                    let codexAuth;
                    let totalTimer;
                    let headerLatencyMs;
                    let timeoutFailure;
                    const abort = () => request?.destroy(new Error('Cancelled'));
                    try {
                        if (signal.aborted)
                            break;
                        const remaining = deadline - Date.now();
                        if (remaining <= 0)
                            throw new upstream_errors_1.UpstreamError('Request retry budget exhausted.', 504, false);
                        effectiveModel = model;
                        lastHeaderLatencyMs = undefined;
                        lastTtftMs = undefined;
                        diagnostic.resetUsage();
                        const format = (0, providers_1.resolveApiFormat)(model.provider, model.apiFormat);
                        currentFormat = format;
                        const externalName = model.externalModelName || model.name.replace(/^models\//, '');
                        if (cloudCode) {
                            const identity = (0, prompt_cache_1.nonBlankString)(originalBody.sessionId) ??
                                (0, prompt_cache_1.nonBlankString)(originalBody.conversationId) ??
                                (0, prompt_cache_1.getLabelCascadeId)(originalBody);
                            accountLease = await (0, google_accounts_1.acquireGoogleAccount)(model.name, model.googleAccounts || [], model.googlePool, identity, externalName.replace(/^models\//, ''), model.apiUrl);
                            if (signal.aborted)
                                break;
                        }
                        else if (codexLocal) {
                            if (format !== 'openai-responses') {
                                throw new upstream_errors_1.UpstreamError('Invalid model configuration: authMode "codex-local" requires apiFormat "openai-responses".', 400, false, 0, false);
                            }
                            if (!(0, codex_auth_1.isPinnedCodexApiUrl)(model.apiUrl)) {
                                throw new upstream_errors_1.UpstreamError(`Invalid model configuration: authMode "codex-local" must use ${codex_auth_1.CODEX_PINNED_API_URL}.`, 400, false, 0, false);
                            }
                            try {
                                codexAuth = (0, codex_auth_1.getCodexAuth)({ forceReload: retriedCodexAuth });
                            }
                            catch (error) {
                                throw new upstream_errors_1.UpstreamError(error.message, 401, false, 0, false);
                            }
                        }
                        const effectiveApiUrl = codexLocal ? codex_auth_1.CODEX_PINNED_API_URL : model.apiUrl;
                        const optOutKey = `${format}|${(0, kernel_3.compatOptOutKey)(effectiveApiUrl, externalName)}|${computeCredentialTag(model, accountLease, codexAuth)}`;
                        const userSetStreamOptions = model.extraBody !== undefined && Object.prototype.hasOwnProperty.call(model.extraBody, 'stream_options');
                        const userSetPromptCacheKey = model.extraBody !== undefined &&
                            Object.prototype.hasOwnProperty.call(model.extraBody, 'prompt_cache_key');
                        const shouldInjectStreamUsage = format === 'openai' &&
                            isStream &&
                            !userSetStreamOptions &&
                            !retriedWithoutStreamOptions &&
                            !streamUsageOptOut.has(optOutKey);
                        const derivedPromptCacheKey = (format === 'openai' || format === 'openai-responses') &&
                            !isProbe &&
                            !userSetPromptCacheKey &&
                            !retriedWithoutPromptCacheKey &&
                            !promptCacheKeyOptOut.has(optOutKey)
                            ? (0, prompt_cache_1.deriveOpenAIPromptCacheKey)(originalBody, effectiveApiUrl, externalName)
                            : undefined;
                        const shouldInjectPromptCacheKey = derivedPromptCacheKey !== undefined;
                        const userSetReasoningSummary = (0, prompt_cache_1.isPlainRecord)(model.extraBody?.reasoning) &&
                            Object.prototype.hasOwnProperty.call(model.extraBody.reasoning, 'summary');
                        const hasConfiguredBetaList = format === 'anthropic' &&
                            Array.isArray(model.anthropicBetas) &&
                            model.anthropicBetas.some((token) => typeof token === 'string' && token.trim().length > 0);
                        const modelRequestsAnthropicBeta = format === 'anthropic' && (hasConfiguredBetaList || model.anthropicCacheTtl === '1h');
                        const skipAnthropicBeta = modelRequestsAnthropicBeta && (retriedWithoutAnthropicBeta || anthropicBetaOptOut.has(optOutKey));
                        const skipAnthropicCacheTtl = format === 'anthropic' &&
                            model.anthropicCacheTtl === '1h' &&
                            (retriedWithoutCacheTtl || anthropicCacheTtlOptOut.has(optOutKey));
                        const suppressAutoCacheTtlBeta = skipAnthropicCacheTtl || retriedWithoutAnthropicCacheControl;
                        const effectiveCacheTtl = format === 'anthropic' && model.anthropicCacheTtl === '1h' && !skipAnthropicCacheTtl && !skipAnthropicBeta
                            ? '1h'
                            : undefined;
                        const hasAutoOrConfiguredAnthropicBeta = format === 'anthropic' &&
                            !skipAnthropicBeta &&
                            (hasConfiguredBetaList || (model.anthropicCacheTtl === '1h' && !suppressAutoCacheTtlBeta));
                        let sentConfiguredAnthropicBeta = false;
                        let sentAnthropicCacheTtl = false;
                        let sentStopSequences = false;
                        let sentAutoReasoningSummary = false;
                        let payload;
                        let url;
                        let headers;
                        const capabilities = (0, kernel_2.detectModelCapabilities)(model);
                        try {
                            const rawCallerMax = originalBody.generationConfig?.maxOutputTokens;
                            let callerMaxOutput;
                            if (rawCallerMax !== undefined && rawCallerMax !== null) {
                                const numericCallerMax = typeof rawCallerMax === 'number'
                                    ? rawCallerMax
                                    : typeof rawCallerMax === 'string' && rawCallerMax.trim()
                                        ? Number(rawCallerMax)
                                        : Number.NaN;
                                if (!Number.isFinite(numericCallerMax) || numericCallerMax <= 0) {
                                    throw new Error('Invalid generationConfig.maxOutputTokens');
                                }
                                callerMaxOutput = Math.floor(numericCallerMax);
                            }
                            const defaultContextOutput = model.contextWindow
                                ? Math.min(Math.max(capabilities.maxOutputTokens, model.thinkingBudget ? model.thinkingBudget + 4096 : 0), Math.max(1, Math.floor(model.contextWindow / 4)))
                                : 0;
                            const configuredOrDefaultMax = model.maxOutputTokens ?? defaultContextOutput;
                            const outputBudget = callerMaxOutput !== undefined && configuredOrDefaultMax > 0
                                ? Math.min(configuredOrDefaultMax, callerMaxOutput)
                                : (callerMaxOutput ?? configuredOrDefaultMax);
                            // The IDE can omit thought parts when replaying completed tool calls.
                            // Recover only this conversation/provider's matching turn before budgeting.
                            let history = supportsReasoningReplay(format)
                                ? reasoning_replay_1.reasoningReplayCache.restore(originalBody, model)
                                : originalBody;
                            if (format === 'openai-responses') {
                                history = reasoning_replay_1.reasoningReplayCache.restoreEncryptedTurns(history, model);
                            }
                            // Each attempt uses its own model's prompt, so a fallback never inherits the
                            // primary's. Added before trimming so the context budget counts it.
                            const prompted = (0, request_options_1.appendModelSystemPrompt)(history, model.systemPrompt);
                            const backgroundGuardEffort = (0, request_options_1.resolveBackgroundGuardEffort)(prompted, model, format, {
                                isProbe,
                                isCompaction,
                            });
                            const allowAutoReasoningSummary = format === 'openai-responses' &&
                                !isProbe &&
                                compactionEffort === undefined &&
                                backgroundGuardEffort === undefined &&
                                !userSetReasoningSummary &&
                                !retriedWithoutReasoningSummary &&
                                !reasoningSummaryOptOut.has(optOutKey);
                            // A text-only provider fails the whole request when it receives an image,
                            // so strip tool-result media the model cannot use before trimming and
                            // translating. Google's native format already carried nested tool media,
                            // so it keeps its bytes to stay identical to the pre-fix behaviour.
                            const guardedBody = format === 'google' ? prompted : (0, images_1.omitUnsupportedToolImages)(prompted, capabilities.supportsImages);
                            const body = (0, request_options_1.trimContext)(guardedBody, model.contextWindow, outputBudget);
                            const effectiveBudgetModel = outputBudget ? { ...model, maxOutputTokens: outputBudget } : model;
                            const translateOptions = format === 'anthropic' && (retriedWithoutAnthropicCacheControl || effectiveCacheTtl)
                                ? {
                                    ...(retriedWithoutAnthropicCacheControl ? { skipCacheControl: true } : {}),
                                    ...(effectiveCacheTtl ? { cacheTtl: effectiveCacheTtl } : {}),
                                }
                                : format === 'openai-responses' && codexLocal
                                    ? { codexBackend: true }
                                    : undefined;
                            payload = (0, request_options_1.applyRequestOptions)(registry.translateRequest(model.provider, body, externalName, format, stateKey, translateOptions), effectiveBudgetModel, format, isStream, compactionEffort, {
                                includeStreamUsage: shouldInjectStreamUsage,
                                promptCacheKey: derivedPromptCacheKey,
                                includeReasoningSummary: allowAutoReasoningSummary,
                                backgroundGuardEffort,
                                codexBackend: codexLocal,
                            });
                            sentAutoReasoningSummary =
                                allowAutoReasoningSummary && (0, prompt_cache_1.isPlainRecord)(payload.reasoning) && payload.reasoning.summary === 'auto';
                            if (format === 'anthropic' && retriedWithoutAnthropicCacheControl) {
                                payload = (0, prompt_cache_1.stripAnthropicCacheControl)(payload);
                            }
                            sentAnthropicCacheTtl =
                                format === 'anthropic' && effectiveCacheTtl === '1h' && (0, prompt_cache_1.hasAnthropicCacheControlTtl)(payload);
                            if (format === 'anthropic' || format === 'openai') {
                                const stopField = format === 'anthropic' ? 'stop_sequences' : 'stop';
                                if (payload[stopField] !== undefined) {
                                    if (retriedWithoutStopSequences || stopSequencesOptOut.has(optOutKey)) {
                                        const withoutStop = { ...payload };
                                        delete withoutStop[stopField];
                                        payload = withoutStop;
                                    }
                                    else {
                                        sentStopSequences = true;
                                    }
                                }
                            }
                            if (format === 'google') {
                                payload = (0, kernel_1.sanitizeGoogleRequestObject)(payload).value;
                            }
                            const target = codexLocal
                                ? codex_auth_1.CODEX_PINNED_API_URL
                                : cloudCode || model.rawUrl
                                    ? model.apiUrl
                                    : registry.getProviderUrl(model.apiUrl, externalName, isStream, registry.getTranslator(model.provider, format));
                            url = new URL(target);
                            if (!['http:', 'https:'].includes(url.protocol))
                                throw new Error('Unsupported endpoint protocol');
                            const customHeaders = model.customHeaders || {};
                            for (const [key, value] of Object.entries(customHeaders)) {
                                if (/^(host|content-length|connection|transfer-encoding)$/i.test(key))
                                    throw new Error('Reserved HTTP header');
                                if (cloudCode && /^authorization$/i.test(key))
                                    throw new Error('Google pool authorization comes from the selected account');
                                if (codexLocal && /^(authorization|chatgpt-account-id)$/i.test(key))
                                    throw new Error('Codex local OAuth authorization headers are managed from ~/.codex/auth.json');
                                http.validateHeaderName(key);
                                http.validateHeaderValue(key, value);
                            }
                            headers = registry.getProviderHeaders(model.provider, cloudCode || codexLocal ? '' : model.apiKey, format, model.apiUrl, modelRequestsAnthropicBeta
                                ? {
                                    anthropicBetas: model.anthropicBetas,
                                    anthropicCacheTtl: model.anthropicCacheTtl,
                                    skipAnthropicBeta,
                                    skipAnthropicCacheTtl: suppressAutoCacheTtlBeta,
                                    existingHeaders: customHeaders,
                                }
                                : undefined);
                            if (headers['anthropic-beta'] !== undefined) {
                                http.validateHeaderValue('anthropic-beta', headers['anthropic-beta']);
                            }
                            sentConfiguredAnthropicBeta =
                                hasAutoOrConfiguredAnthropicBeta &&
                                    typeof headers['anthropic-beta'] === 'string' &&
                                    headers['anthropic-beta'].length > 0;
                            if (accountLease) {
                                url = new URL((0, google_accounts_1.googleAccountEndpoint)(accountLease.account, model.apiUrl));
                                if (accountLease.account.authMode === 'antigravity' && !accountLease.account.project)
                                    throw new Error('Prepare this Antigravity account in the model manager before generating a response');
                                url.pathname = `/v1internal:${isStream ? 'streamGenerateContent' : 'generateContent'}`;
                                url.search = isStream ? '?alt=sse' : '';
                                headers.Authorization = `Bearer ${accountLease.account.accessToken}`;
                                headers['User-Agent'] = google_accounts_1.GOOGLE_CLOUD_CODE_USER_AGENT;
                                const project = accountLease.account.project || model.googleProject;
                                payload = { model: externalName, ...(project ? { project } : {}), request: payload };
                            }
                            else if (codexAuth) {
                                Object.assign(headers, (0, codex_auth_1.buildCodexRequestHeaders)(codexAuth));
                            }
                            if (opencode) {
                                const identity = (0, prompt_cache_1.nonBlankString)(originalBody.sessionId) ??
                                    (0, prompt_cache_1.nonBlankString)(originalBody.conversationId) ??
                                    (0, prompt_cache_1.getLabelCascadeId)(originalBody);
                                // Preserve conversation affinity without putting arbitrary Unicode or control characters in a header.
                                headers['x-opencode-session'] = identity
                                    ? (0, crypto_1.createHash)('sha256').update(identity).digest('hex')
                                    : requestId;
                            }
                            if (model.gateway) {
                                const identity = (0, prompt_cache_1.nonBlankString)(originalBody.conversationId) ??
                                    (0, prompt_cache_1.nonBlankString)(originalBody.sessionId) ??
                                    (0, prompt_cache_1.getLabelCascadeId)(originalBody);
                                if (identity) {
                                    // Stable across turns and safe as a header, even when callers use Unicode/control characters.
                                    headers['x-antigravity-conversation-id'] = (0, crypto_1.createHash)('sha256').update(identity).digest('hex');
                                }
                            }
                            for (const [key, value] of Object.entries(customHeaders)) {
                                const lowerKey = key.toLowerCase();
                                if (lowerKey === 'anthropic-beta' &&
                                    (sentConfiguredAnthropicBeta ||
                                        skipAnthropicBeta ||
                                        (modelRequestsAnthropicBeta && suppressAutoCacheTtlBeta))) {
                                    continue;
                                }
                                for (const existingKey of Object.keys(headers)) {
                                    if (existingKey.toLowerCase() === lowerKey)
                                        delete headers[existingKey];
                                }
                                headers[key] = value;
                            }
                            if (codexAuth) {
                                for (const existingKey of Object.keys(headers)) {
                                    if (existingKey.toLowerCase() === 'accept')
                                        delete headers[existingKey];
                                }
                                headers.Accept = 'text/event-stream';
                            }
                        }
                        catch (error) {
                            const msg = error.message || '';
                            if ((0, upstream_errors_1.isContextOverflowText)(msg, [])) {
                                throw new upstream_errors_1.UpstreamError(upstream_errors_1.CONTEXT_OVERFLOW_MESSAGE, 400, false, 0, false, undefined, 'INVALID_ARGUMENT', 'CONTEXT_LENGTH_EXCEEDED');
                            }
                            throw new upstream_errors_1.UpstreamError(`Invalid model configuration: ${msg}`, 400, false, 0, false);
                        }
                        counts.upstreamAttempts += 1;
                        const upstreamStartedAt = Date.now();
                        const isThinkingModel = isThinkingRequestModel(model, capabilities);
                        const defaultIdleTimeout = isThinkingModel ? 90000 : 30000;
                        const effectiveIdleTimeout = model.idleTimeout ?? defaultIdleTimeout;
                        const attemptTimeoutMs = resolveAttemptTimeoutMs(model, isThinkingModel);
                        const upstream = await new Promise((resolve, reject) => {
                            request = (url.protocol === 'https:' ? https : http).request(url, { method: 'POST', headers, rejectUnauthorized: codexLocal ? true : !model.allowUnauthorized }, resolve);
                            request.once('error', reject);
                            request.setTimeout(effectiveIdleTimeout, () => {
                                timeoutFailure = new upstream_errors_1.UpstreamError('Upstream idle timeout.', 504);
                                request?.destroy(timeoutFailure);
                                upstreamRef?.destroy(timeoutFailure);
                            });
                            totalTimer = setTimeout(() => {
                                timeoutFailure = new upstream_errors_1.UpstreamError('Upstream request timeout.', 504);
                                request?.destroy(timeoutFailure);
                                upstreamRef?.destroy(timeoutFailure);
                            }, Math.min(attemptTimeoutMs, remaining));
                            signal.addEventListener('abort', abort, { once: true });
                            request.end(JSON.stringify(payload));
                        });
                        upstreamRef = upstream;
                        headerLatencyMs = Date.now() - upstreamStartedAt;
                        lastHeaderLatencyMs = headerLatencyMs;
                        const status = upstream.statusCode || 502;
                        if (status < 200 || status >= 300) {
                            const shouldReadBody = [400, 401, 403, 404, 413, 422, 429, 529].includes(status) || status >= 500;
                            const errorBody = shouldReadBody ? await (0, upstream_errors_1.boundedErrorBody)(upstream) : '';
                            const errorFields = errorBody ? (0, upstream_errors_1.extractErrorFields)(errorBody) : undefined;
                            const isOverflowError = errorFields !== undefined &&
                                (0, upstream_errors_1.isContextOverflowText)([...errorFields.texts, errorFields.rawText].join(' '), errorFields.safeIdentifiers);
                            if (codexLocal && status === 401 && !retriedCodexAuth && !res.headersSent && !upstreamOutput) {
                                retriedCodexAuth = true;
                                upstream.destroy();
                                iter -= 1;
                                continue;
                            }
                            if (codexLocal && status === 401) {
                                upstream.destroy();
                                throw new upstream_errors_1.UpstreamError('Codex local OAuth token was rejected (HTTP 401). Run `codex login` to refresh ~/.codex/auth.json; CustGrav reads it in read-only mode.', 401, false, 0, false);
                            }
                            if (format === 'anthropic' && status === 400 && !res.headersSent && !upstreamOutput && !isOverflowError) {
                                const mentionsExtendedCacheTtlBeta = errorBody
                                    .toLowerCase()
                                    .includes(registry.ANTHROPIC_EXTENDED_CACHE_TTL_BETA.toLowerCase());
                                const mentionsCacheControlTtl = /\bcache_control(?:\.[a-z0-9_]+)*\.ttl\b/i.test(errorBody);
                                if (sentAnthropicCacheTtl &&
                                    !retriedWithoutCacheTtl &&
                                    (mentionsExtendedCacheTtlBeta || mentionsCacheControlTtl)) {
                                    retriedWithoutCacheTtl = true;
                                    upstream.destroy();
                                    iter -= 1;
                                    continue;
                                }
                                if (sentConfiguredAnthropicBeta &&
                                    !retriedWithoutAnthropicBeta &&
                                    /\banthropic-beta\b/i.test(errorBody)) {
                                    retriedWithoutAnthropicBeta = true;
                                    upstream.destroy();
                                    iter -= 1;
                                    continue;
                                }
                                if (sentAnthropicCacheTtl && !retriedWithoutCacheTtl && /\bttl\b/i.test(errorBody)) {
                                    retriedWithoutCacheTtl = true;
                                    upstream.destroy();
                                    iter -= 1;
                                    continue;
                                }
                                if (!retriedWithoutAnthropicCacheControl && /\bcache_control\b/i.test(errorBody)) {
                                    retriedWithoutAnthropicCacheControl = true;
                                    upstream.destroy();
                                    iter -= 1;
                                    continue;
                                }
                            }
                            if ((status === 400 || status === 422) &&
                                sentStopSequences &&
                                !retriedWithoutStopSequences &&
                                !res.headersSent &&
                                !upstreamOutput &&
                                !isOverflowError &&
                                (0, kernel_3.isStopParameterUnsupportedError)(errorBody)) {
                                retriedWithoutStopSequences = true;
                                upstream.destroy();
                                iter -= 1;
                                continue;
                            }
                            if ((status === 400 || status === 403 || status === 422) &&
                                sentAutoReasoningSummary &&
                                !retriedWithoutReasoningSummary &&
                                !res.headersSent &&
                                !upstreamOutput &&
                                !isOverflowError &&
                                isReasoningSummaryUnsupportedError(errorBody)) {
                                retriedWithoutReasoningSummary = true;
                                upstream.destroy();
                                iter -= 1;
                                continue;
                            }
                            if ((status === 400 || status === 422) &&
                                (shouldInjectStreamUsage || shouldInjectPromptCacheKey) &&
                                !res.headersSent &&
                                !upstreamOutput &&
                                !isOverflowError) {
                                const mentionsStreamOptions = /\bstream_options\b|include_usage/i.test(errorBody);
                                const mentionsPromptCacheKey = /\bprompt_cache_key\b/i.test(errorBody);
                                const repeatedStopRejection = retriedWithoutStopSequences &&
                                    !mentionsStreamOptions &&
                                    !mentionsPromptCacheKey &&
                                    (0, kernel_3.isStopParameterUnsupportedError)(errorBody);
                                let strippedCompatField = false;
                                if (repeatedStopRejection) {
                                    strippedCompatField = false;
                                }
                                else if (shouldInjectPromptCacheKey && mentionsPromptCacheKey && !mentionsStreamOptions) {
                                    retriedWithoutPromptCacheKey = true;
                                    strippedCompatField = true;
                                }
                                else if (shouldInjectStreamUsage && mentionsStreamOptions && !mentionsPromptCacheKey) {
                                    retriedWithoutStreamOptions = true;
                                    strippedCompatField = true;
                                }
                                else if (shouldInjectStreamUsage && !(mentionsPromptCacheKey && !shouldInjectPromptCacheKey)) {
                                    retriedWithoutStreamOptions = true;
                                    if (shouldInjectPromptCacheKey)
                                        retriedWithoutPromptCacheKey = true;
                                    strippedCompatField = true;
                                }
                                else if (shouldInjectPromptCacheKey &&
                                    !mentionsStreamOptions &&
                                    isUnnamedUnknownParameterOrMentions(errorBody, /\bprompt_cache_key\b/i)) {
                                    retriedWithoutPromptCacheKey = true;
                                    strippedCompatField = true;
                                }
                                if (strippedCompatField) {
                                    upstream.destroy();
                                    iter -= 1;
                                    continue;
                                }
                            }
                            const decision = cloudCode && (0, google_pool_failover_1.isGoogleQuotaFailure)(status, errorBody)
                                ? (0, google_pool_policy_1.classifyGoogleRateLimit)(errorBody, upstream.headers['retry-after'])
                                : undefined;
                            const retryAfter = (0, upstream_errors_1.resolveUpstreamRetryAfterMs)(status, upstream.headers['retry-after'], errorBody, decision);
                            upstream.destroy();
                            throw (0, upstream_errors_1.classifyUpstreamFailure)(status, errorBody, {
                                cloudCode,
                                opencode,
                                decision,
                                retryAfterMs: retryAfter,
                            });
                        }
                        const createUpstreamError = (message, errStatus, retryable, retryAfter, mayFallback) => new upstream_errors_1.UpstreamError(message, errStatus, retryable, retryAfter, mayFallback);
                        const decoded = (0, stream_pipeline_1.openDecodedStream)(upstream, createUpstreamError);
                        const responseContentType = String(upstream.headers['content-type'] || '')
                            .split(';')[0]
                            .trim()
                            .toLowerCase();
                        const pipelineParams = {
                            decoded,
                            res,
                            signal,
                            format,
                            model,
                            effectiveModelName: effectiveModel.name,
                            externalName,
                            stateKey,
                            isStream,
                            cloudCode,
                            cloudEnvelope,
                            opencode,
                            kind,
                            status,
                            headerLatencyMs,
                            upstreamStartedAt,
                            toolSchemas,
                            artifactContext,
                            routingContext: prepared.context,
                            resolveSubagent,
                            accountLease,
                            diagnostic,
                            envelope,
                            writeCandidate,
                            observeReplayCandidate: (candidate) => observeReplayCandidate(candidate, replayState, format),
                            createUpstreamError,
                            classifyUpstreamFailure: upstream_errors_1.classifyUpstreamFailure,
                            onUpstreamOutput: () => {
                                upstreamOutput = true;
                            },
                            onFirstToken: (ttftMs) => {
                                if (lastTtftMs === undefined)
                                    lastTtftMs = ttftMs;
                            },
                            onReplayEncryptedItems: (items) => {
                                replayEncryptedItems = items;
                            },
                        };
                        if (responseContentType === 'text/event-stream') {
                            await (0, stream_pipeline_1.consumeSseUpstream)(pipelineParams);
                        }
                        else {
                            await (0, stream_pipeline_1.consumeJsonUpstream)(pipelineParams);
                        }
                        if (!signal.aborted) {
                            if (retriedWithoutStreamOptions)
                                streamUsageOptOut.mark(optOutKey);
                            if (retriedWithoutPromptCacheKey)
                                promptCacheKeyOptOut.mark(optOutKey);
                            if (retriedWithoutReasoningSummary)
                                reasoningSummaryOptOut.mark(optOutKey);
                            if (retriedWithoutAnthropicBeta)
                                anthropicBetaOptOut.mark(optOutKey);
                            if (retriedWithoutCacheTtl)
                                anthropicCacheTtlOptOut.mark(optOutKey);
                            if (retriedWithoutStopSequences)
                                stopSequencesOptOut.mark(optOutKey);
                        }
                        // Do not retain partial, failed, cancelled, or retried output. This cache
                        // outlives the per-attempt translator state, but never the proxy service.
                        if (supportsReasoningReplay(format) && !replayState.overflow && !signal.aborted) {
                            if (format === 'anthropic') {
                                const signedParts = (0, reasoning_replay_1.finalizeSignedThoughtAccumulator)(replayState.anthropic);
                                if (signedParts !== null) {
                                    reasoning_replay_1.reasoningReplayCache.record(originalBody, model, [...signedParts, ...replayState.calls]);
                                }
                            }
                            else if (format === 'openai-responses' && replayState.calls.length === 0) {
                                if (!replayState.outputTextOverflow && replayState.outputText.trim().length > 0) {
                                    reasoning_replay_1.reasoningReplayCache.record(originalBody, model, [{ text: replayState.outputText }], replayEncryptedItems);
                                }
                            }
                            else {
                                reasoning_replay_1.reasoningReplayCache.record(originalBody, model, [{ text: replayState.reasoning, thought: true }, ...replayState.calls], replayEncryptedItems);
                            }
                        }
                        circuits.succeed(circuitKey, permit.token);
                        circuitResolved = true;
                        completed = true;
                        accountLease?.release({ status, latencyMs: headerLatencyMs });
                        counts.succeeded += 1;
                        res.end();
                        return;
                    }
                    catch (error) {
                        failure = signal.aborted ? (0, upstream_errors_1.asUpstreamError)(error) : (timeoutFailure ?? (0, upstream_errors_1.asUpstreamError)(error));
                        const willSwitchAccount = !signal.aborted &&
                            !res.headersSent &&
                            !upstreamOutput &&
                            Boolean(accountLease) &&
                            accountSwitches < accountCount - 1 &&
                            [401, 403, 408, 429, 500, 502, 503, 504].includes(failure.status) &&
                            Date.now() < deadline;
                        const willRetryAfterBackoff = !signal.aborted &&
                            !res.headersSent &&
                            !upstreamOutput &&
                            !willSwitchAccount &&
                            failure.retryable &&
                            retryCount < retries &&
                            Date.now() < deadline;
                        const backoffMs = willRetryAfterBackoff
                            ? Math.min(failure.retryAfter || 500 * 2 ** retryCount, Math.max(1, deadline - Date.now()))
                            : 0;
                        const leaseRetryAfterMs = willRetryAfterBackoff
                            ? failure.googleRateLimit && failure.googleRateLimit.retryAfterMs > backoffMs
                                ? failure.googleRateLimit.retryAfterMs
                                : Math.max(0, Math.floor(backoffMs * 0.5))
                            : failure.googleRateLimit
                                ? failure.googleRateLimit.retryAfterMs
                                : failure.retryAfter || undefined;
                        accountLease?.release({
                            status: failure.status,
                            retryAfterMs: leaseRetryAfterMs,
                            cooldownReason: failure.googleRateLimit?.reason,
                            cancelled: signal.aborted,
                        });
                        if (signal.aborted) {
                            circuits.cancel(circuitKey, permit.token);
                            circuitResolved = true;
                            break modelLoop;
                        }
                        if (res.headersSent || upstreamOutput) {
                            if ((0, upstream_errors_1.shouldTripCircuit)(failure))
                                circuits.fail(circuitKey, model.circuitBreaker, permit.token);
                            else
                                circuits.cancel(circuitKey, permit.token);
                            circuitResolved = true;
                            break modelLoop;
                        }
                        if (willSwitchAccount) {
                            accountSwitches += 1;
                            counts.accountSwitches += 1;
                            continue;
                        }
                        if (willRetryAfterBackoff) {
                            retryCount += 1;
                            counts.retries += 1;
                            // Tear down the old attempt before waiting; timeout and error cannot each schedule a retry.
                            request?.destroy();
                            if (totalTimer)
                                clearTimeout(totalTimer);
                            signal.removeEventListener('abort', abort);
                            await delay(backoffMs, signal);
                        }
                        else {
                            modelFailed = (0, upstream_errors_1.shouldTripCircuit)(failure);
                            break;
                        }
                    }
                    finally {
                        if (totalTimer)
                            clearTimeout(totalTimer);
                        signal.removeEventListener('abort', abort);
                        request?.destroy();
                        accountLease?.release();
                        clearRequestState(stateKey);
                    }
                }
                if (modelFailed)
                    circuits.fail(circuitKey, model.circuitBreaker, permit.token);
                else
                    circuits.cancel(circuitKey, permit.token);
                circuitResolved = true;
                if (!failure.mayFallback)
                    break;
            }
            finally {
                if (!circuitResolved)
                    circuits.cancel(circuitKey, permit.token);
            }
        }
        if (!signal.aborted && !res.writableEnded && !res.destroyed) {
            if (res.headersSent) {
                res.write(`event: error\ndata: ${JSON.stringify((0, upstream_errors_1.rpcErrorPayload)(failure))}\n\n`);
            }
            else {
                const headers = { 'Content-Type': 'application/json' };
                if (failure.status === 429 || failure.status === 503) {
                    headers['Retry-After'] = String(Math.max(1, Math.ceil((failure.retryAfter || 1000) / 1000)));
                }
                res.writeHead(failure.status, headers);
                res.write(JSON.stringify((0, upstream_errors_1.rpcErrorPayload)(failure)));
            }
            res.end();
        }
    }
    catch {
        if (!signal.aborted && !res.writableEnded && !res.destroyed) {
            const fallbackErr = new upstream_errors_1.UpstreamError('Model request failed.', 502);
            if (!res.headersSent)
                res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify((0, upstream_errors_1.rpcErrorPayload)(fallbackErr)));
        }
    }
    finally {
        res.removeListener('close', onClose);
        controllers.delete(controller);
        counts.active -= 1;
        const routeReason = fallbackUsed ? 'fallback' : subagentRouted ? 'subagent' : isProbe ? kind : 'explicit';
        diagnostic.finish({
            outcome: signal.aborted ? 'cancelled' : completed ? 'succeeded' : 'failed',
            status: signal.aborted ? undefined : completed ? 200 : failure.status,
            model: effectiveModel.name,
            provider: effectiveModel.provider,
            headerLatencyMs: lastHeaderLatencyMs,
            ttftMs: lastTtftMs,
            routeReason,
            fallbackUsed: fallbackUsed || undefined,
            cacheUnknown: completed && diagnostic.isCacheUnknown() ? true : undefined,
        });
        if (!completed) {
            if (signal.aborted)
                counts.cancelled += 1;
            else
                counts.failed += 1;
        }
    }
}
//# sourceMappingURL=request-executor.js.map