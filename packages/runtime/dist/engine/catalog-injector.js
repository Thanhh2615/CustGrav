"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveFormatForCatalog = resolveFormatForCatalog;
exports.advertisedMaxTokens = advertisedMaxTokens;
exports.getAdvertisedModelCapabilities = getAdvertisedModelCapabilities;
exports.mapListedCustomModel = mapListedCustomModel;
exports.resolveModelProviderForCatalog = resolveModelProviderForCatalog;
exports.catalogThinkingConfig = catalogThinkingConfig;
exports.buildCloudCodeCatalog = buildCloudCodeCatalog;
exports.collectOptedInOrchestratorRoleIds = collectOptedInOrchestratorRoleIds;
exports.detectAicodeMendelFlag = detectAicodeMendelFlag;
exports.forwardCloudCodeCatalog = forwardCloudCodeCatalog;
exports.forwardAICodeFetchConfig = forwardAICodeFetchConfig;
exports.forwardCloudCodeExperiments = forwardCloudCodeExperiments;
const kernel_1 = require("../kernel/index.js");
const model_catalog_1 = require("./model-catalog");
const protobuf_codec_1 = require("./protobuf-codec");
const google_forwarder_1 = require("./google-forwarder");
const http_helpers_1 = require("./http-helpers");
// google/internal/cloud/code/v1internal/model_configs.proto defines ModelDetails.thinking_level as int32.
// ccpa.BuildRequest casts ModelInfo.ThinkingLevel directly to
// google/cloud/aiplatform/master/content.proto GenerationConfig.ThinkingConfig.ThinkingLevel.
const THINKING_LEVEL_BY_EFFORT = {
    low: 1,
    medium: 2,
    high: 3,
    minimal: 4,
    max: 6,
    ultra: 6,
    xhigh: 7,
};
function resolveFormatForCatalog(model, resolveApiFormatFn) {
    if (typeof resolveApiFormatFn === 'function') {
        return resolveApiFormatFn(model.provider, model.apiFormat);
    }
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
        const providers = require('../catalog/providers');
        if (typeof providers?.resolveApiFormat === 'function') {
            return providers.resolveApiFormat(model.provider, model.apiFormat);
        }
    }
    catch {
        // Strict VM sandboxes omit ../providers; fall back to equivalent format mapping.
    }
    if (model.apiFormat)
        return model.apiFormat;
    if (['anthropic', 'minimax', 'wafer', 'zai', 'deepseek', 'kimi', 'fireworks', 'lmstudio', 'llamacpp'].includes(model.provider)) {
        return 'anthropic';
    }
    if (model.provider === 'google' || model.provider === 'google-cloudcode')
        return 'google';
    if (model.provider === 'openai-responses' || model.provider === 'openai-codex')
        return 'openai-responses';
    return 'openai';
}
function advertisedMaxTokens(model, cap) {
    if (model.contextWindow)
        return cap.maxTokens;
    const combined = `${model.name || ''} ${model.externalModelName || ''}`;
    if (cap.isClaude ||
        /gemini/i.test(combined) ||
        model.provider === 'google' ||
        model.provider === 'google-cloudcode') {
        return cap.maxTokens;
    }
    return 128000;
}
function getAdvertisedModelCapabilities(model) {
    const cap = (0, kernel_1.detectModelCapabilities)(model);
    const format = resolveFormatForCatalog(model);
    const supportsPdf = (format === 'anthropic' || format === 'google') && model.supportsPdf !== false;
    const requiresImageOutputOutsideFunctionResponses = format === 'openai';
    const nativeGoogle = !model.gateway &&
        (model.apiFormat === 'google' || (!model.apiFormat && ['google', 'google-cloudcode'].includes(model.provider)));
    const targetModelName = model.externalModelName || model.name;
    const supportsAdaptiveThinking = cap.isThinking &&
        model.reasoningEffort !== 'none' &&
        format === 'anthropic' &&
        (0, kernel_1.isAdaptiveAnthropicModelName)(targetModelName);
    const supportsMidConversationDeveloperInstructions = format === 'anthropic' || format === 'openai' || format === 'openai-responses';
    return {
        supportsImages: cap.supportsImages,
        supportsThinking: cap.isThinking,
        supportsThoughtCirculation: cap.isThinking,
        supportsVideo: false,
        supportsPdf,
        supportsEstimateTokenCounter: true,
        requiresImageOutputOutsideFunctionResponses,
        ...(supportsAdaptiveThinking ? { supportsAdaptiveThinking: true } : {}),
        ...(supportsMidConversationDeveloperInstructions ? { supportsMidConversationDeveloperInstructions: true } : {}),
        supportedMimeTypes: {
            ...(cap.supportsImages
                ? {
                    'image/png': true,
                    'image/jpeg': true,
                    'image/webp': true,
                    'image/gif': true,
                    ...(nativeGoogle ? { 'image/heic': true, 'image/heif': true } : {}),
                }
                : {}),
            'text/plain': true,
            'text/markdown': true,
            'text/html': true,
            'text/css': true,
            'text/xml': true,
            'text/csv': true,
            'text/javascript': true,
            'text/x-typescript': true,
            'text/x-python': true,
            'application/json': true,
            ...(supportsPdf ? { 'application/pdf': true } : {}),
            'application/x-javascript': true,
            'application/x-typescript': true,
            'application/x-python-code': true,
            'application/x-ipynb+json': true,
        },
    };
}
function mapListedCustomModel(model, includeSampling = false) {
    const cap = (0, kernel_1.detectModelCapabilities)(model);
    return {
        name: model.name,
        version: '1.0',
        displayName: model.displayName,
        description: model.description,
        ...getAdvertisedModelCapabilities(model),
        inputTokenLimit: (0, protobuf_codec_1.toProtoInt32)(advertisedMaxTokens(model, cap), 128000),
        outputTokenLimit: (0, protobuf_codec_1.toProtoInt32)(cap.maxOutputTokens, 16384),
        supportedGenerationMethods: ['generateContent', 'countTokens'],
        ...(includeSampling ? { temperature: 0.7, topP: 0.9, topK: 40 } : {}),
    };
}
function resolveModelProviderForCatalog(model) {
    const format = resolveFormatForCatalog(model);
    const nativeGoogle = !model.gateway &&
        (model.apiFormat === 'google' || (!model.apiFormat && ['google', 'google-cloudcode'].includes(model.provider)));
    const combined = `${model.name || ''} ${model.externalModelName || ''}`;
    if (model.provider === 'openai-codex')
        return 'MODEL_PROVIDER_OPENAI';
    if (nativeGoogle || (format === 'google' && /\bgemini\b/i.test(combined)))
        return 'MODEL_PROVIDER_GOOGLE';
    if (model.provider === 'anthropic' || format === 'anthropic' || /\bclaude\b/i.test(combined)) {
        return 'MODEL_PROVIDER_ANTHROPIC';
    }
    if (model.provider === 'deepseek' || /\bdeepseek\b/i.test(combined))
        return 'MODEL_PROVIDER_DEEPSEEK';
    if (model.provider === 'xai' || /\bgrok\b/i.test(combined))
        return 'MODEL_PROVIDER_XAI';
    if (model.provider === 'kimi' || /\b(kimi|moonshot)\b/i.test(combined))
        return 'MODEL_PROVIDER_KIMI';
    if (model.provider === 'glm' || /\b(glm|chatglm|zhipu)\b/i.test(combined))
        return 'MODEL_PROVIDER_GLM';
    return 'MODEL_PROVIDER_OPENAI';
}
function catalogThinkingConfig(model, cap) {
    if (!cap.isThinking || model.reasoningEffort === 'none')
        return {};
    const thinkingLevel = model.reasoningEffort && Object.prototype.hasOwnProperty.call(THINKING_LEVEL_BY_EFFORT, model.reasoningEffort)
        ? THINKING_LEVEL_BY_EFFORT[model.reasoningEffort]
        : undefined;
    const result = {};
    if (thinkingLevel !== undefined)
        result.thinkingLevel = thinkingLevel;
    if (typeof model.thinkingBudget === 'number' &&
        Number.isFinite(model.thinkingBudget) &&
        Math.floor(model.thinkingBudget) >= 1) {
        const budget = (0, protobuf_codec_1.toProtoInt32)(model.thinkingBudget, 8192);
        result.thinkingBudget = budget;
        result.minThinkingBudget = Math.min(1024, budget);
    }
    else if (thinkingLevel === undefined) {
        result.thinkingBudget = 8192;
        result.minThinkingBudget = 1024;
    }
    return result;
}
function buildCloudCodeCatalog(models, identities, upstream = {}, options) {
    const labels = (0, model_catalog_1.catalogDisplayNames)(models, upstream);
    return (0, model_catalog_1.mergeCloudCodeCatalog)(upstream, models
        .filter((model) => identities.get(model.name)?.placeholderId)
        .map((model) => {
        const identity = identities.get(model.name);
        const slug = identity.catalogId;
        const cap = (0, kernel_1.detectModelCapabilities)(model);
        const nativeCap = (0, kernel_1.nativeCatalogCapabilities)(model);
        const modelExperiments = (0, kernel_1.nativeModelExperiments)(model);
        const capabilities = getAdvertisedModelCapabilities(model);
        const maxTokens = (0, protobuf_codec_1.toProtoInt32)(model.contextWindow ? nativeCap.maxTokens : advertisedMaxTokens(model, cap), 128000);
        const maxOutputTokens = (0, protobuf_codec_1.toProtoInt32)(cap.maxOutputTokens, 16384);
        return {
            slug,
            mapEntry: {
                displayName: labels.get(model.name),
                ...(model.description ? { description: model.description } : {}),
                ...capabilities,
                ...catalogThinkingConfig(model, cap),
                recommended: true,
                maxTokens,
                maxOutputTokens,
                tokenizerType: 'LLAMA_WITH_SPECIAL',
                model: identity.placeholderId,
                apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
                modelProvider: resolveModelProviderForCatalog(model),
                ...(options?.advertiseModelUrl ? { modelUrl: `gemini-api://${slug}` } : {}),
                // IDE 2.5.5 otherwise summarizes custom chats with its built-in M50.
                // Use its per-model checkpoint configuration so the selected custom
                // model receives the native summary request and its effort override.
                ...(modelExperiments ? { modelExperiments } : {}),
            },
            listEntry: {
                name: 'models/' + slug,
                version: '1.0',
                displayName: labels.get(model.name),
                description: model.description,
                ...capabilities,
                inputTokenLimit: (0, protobuf_codec_1.toProtoInt32)(advertisedMaxTokens(model, cap), 128000),
                outputTokenLimit: maxOutputTokens,
                supportedGenerationMethods: ['generateContent', 'countTokens'],
            },
        };
    }));
}
function collectOptedInOrchestratorRoleIds(models, resolveIdentities, options) {
    const enabledModels = models.filter((model) => model.enabled !== false);
    // The language server polls listExperiments; without an opted-in enabled model, skip the
    // identity allocation (a file lock and a write) and forward the response untouched.
    if (!enabledModels.some((model) => Array.isArray(model.nativeRoles) && model.nativeRoles.length > 0)) {
        return { orchestrators: [], executors: [] };
    }
    const roleIdMode = options?.roleIdMode ?? 'exact';
    const identities = resolveIdentities(models);
    const familySuffixes = new Map();
    if (roleIdMode === 'group' || roleIdMode === 'both') {
        for (const model of enabledModels) {
            const identity = identities.get(model.name);
            if (!identity?.placeholderId || !identity.catalogId)
                continue;
            const parsed = typeof model_catalog_1.extractEffortSlugGroup === 'function' ? (0, model_catalog_1.extractEffortSlugGroup)(identity.catalogId) : undefined;
            if (!parsed)
                continue;
            let suffixes = familySuffixes.get(parsed.groupKey);
            if (!suffixes) {
                suffixes = new Set();
                familySuffixes.set(parsed.groupKey, suffixes);
            }
            suffixes.add(parsed.suffix);
        }
    }
    const orchestrators = [];
    const executors = [];
    const seenOrchestrators = new Set();
    const seenExecutors = new Set();
    const pushUnique = (target, seen, id) => {
        if (!id || seen.has(id))
            return;
        seen.add(id);
        target.push(id);
    };
    for (const model of enabledModels) {
        const roles = model.nativeRoles;
        if (!Array.isArray(roles) || roles.length === 0)
            continue;
        const identity = identities.get(model.name);
        if (!identity?.placeholderId || !identity.catalogId)
            continue;
        const exactId = identity.catalogId;
        const parsed = roleIdMode !== 'exact' && typeof model_catalog_1.extractEffortSlugGroup === 'function'
            ? (0, model_catalog_1.extractEffortSlugGroup)(exactId)
            : undefined;
        const groupId = parsed && (familySuffixes.get(parsed.groupKey)?.size ?? 0) >= 2 ? parsed.groupKey : undefined;
        const emittedIds = roleIdMode === 'group'
            ? [groupId ?? exactId]
            : roleIdMode === 'both'
                ? groupId
                    ? [exactId, groupId]
                    : [exactId]
                : [exactId];
        for (const id of emittedIds) {
            if (roles.includes('orchestrator'))
                pushUnique(orchestrators, seenOrchestrators, id);
            if (roles.includes('executor'))
                pushUnique(executors, seenExecutors, id);
        }
    }
    return { orchestrators, executors };
}
function readMendelFlagFromContainer(container) {
    if (Array.isArray(container)) {
        const mendel = container.find((entry) => Boolean(entry) &&
            typeof entry === 'object' &&
            !Array.isArray(entry) &&
            (entry.name === 'use-aicode-mendel' ||
                entry.key === 'use-aicode-mendel'));
        if (!mendel)
            return undefined;
        return mendel.boolValue === true || mendel.bool_value === true;
    }
    if (container && typeof container === 'object') {
        const map = container;
        if (!Object.prototype.hasOwnProperty.call(map, 'use-aicode-mendel'))
            return undefined;
        const entry = map['use-aicode-mendel'];
        if (typeof entry === 'boolean')
            return entry;
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            const obj = entry;
            return obj.boolValue === true || obj.bool_value === true;
        }
    }
    return undefined;
}
/** Read-only check for upstream `use-aicode-mendel` flag. Returns undefined when absent. */
function detectAicodeMendelFlag(upstream) {
    if (!upstream || typeof upstream !== 'object' || Array.isArray(upstream))
        return undefined;
    const root = upstream;
    for (const key of ['flags', 'experimentFlags', 'experiment_flags']) {
        const detected = readMendelFlagFromContainer(root[key]);
        if (detected !== undefined)
            return detected;
    }
    for (const cfgKey of ['experimentConfig', 'experiment_config']) {
        const cfg = root[cfgKey];
        if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg))
            continue;
        const cfgObj = cfg;
        for (const key of ['experimentFlags', 'experiment_flags', 'flags']) {
            const detected = readMendelFlagFromContainer(cfgObj[key]);
            if (detected !== undefined)
                return detected;
        }
    }
    return undefined;
}
function headerToString(value) {
    if (typeof value === 'string')
        return value;
    if (Array.isArray(value))
        return value.join(', ');
    return undefined;
}
function prepareMetadataForwardHeaders(req, body, parsedUrl) {
    const fwdHeaders = (0, google_forwarder_1.forwardingHeaders)(req.headers);
    fwdHeaders['host'] = parsedUrl.host;
    delete fwdHeaders['accept-encoding'];
    delete fwdHeaders['if-none-match'];
    delete fwdHeaders['if-modified-since'];
    if ((req.method === 'GET' || req.method === 'HEAD') && body.length === 0) {
        delete fwdHeaders['content-length'];
    }
    else {
        fwdHeaders['content-length'] = String(body.length);
    }
    return fwdHeaders;
}
/** Forward the native model catalog and add saved models; any upstream failure lists saved models only. */
function forwardCloudCodeCatalog(req, res, body, targetUrl, buildCatalog, deps, onUpstreamCatalog) {
    const parsedUrl = new URL(req.url, targetUrl);
    const fwdHeaders = prepareMetadataForwardHeaders(req, body, parsedUrl);
    let responded = false;
    let googleReq;
    const onClose = () => {
        if (!responded && !res.writableEnded)
            googleReq?.destroy();
    };
    const reply = (catalog = {}, failure) => {
        res.removeListener?.('close', onClose);
        if (responded || res.headersSent || res.writableEnded || res.destroyed || res.socket?.destroyed)
            return;
        responded = true;
        // Log the reason: otherwise a missing native list only shows up as a picker with saved models.
        if (failure) {
            deps.log.warn(`[Proxy] Native model catalog unavailable from ${parsedUrl.host} (${failure}); listing saved models only.`);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(buildCatalog(catalog)));
    };
    googleReq = deps.httpsRequest(parsedUrl, { method: req.method, headers: fwdHeaders }, (googleRes) => {
        const chunks = [];
        let length = 0;
        googleRes.on('data', (chunk) => {
            const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            length += bytes.length;
            if (length > 8 * 1024 * 1024) {
                reply({}, 'response larger than 8 MB');
                googleReq?.destroy();
                return;
            }
            chunks.push(bytes);
        });
        googleRes.on('error', () => reply({}, 'response error'));
        googleRes.on('aborted', () => reply({}, 'response aborted'));
        googleRes.on('end', () => {
            if (!googleRes.statusCode || googleRes.statusCode < 200 || googleRes.statusCode >= 300) {
                reply({}, `HTTP ${googleRes.statusCode || 'unknown'}`);
                return;
            }
            try {
                const decoded = (0, http_helpers_1.decodeMetadataBuffer)(Buffer.concat(chunks), googleRes.headers?.['content-encoding'], 8 * 1024 * 1024);
                const parsed = JSON.parse(decoded.toString('utf8'));
                try {
                    onUpstreamCatalog?.(parsed);
                }
                catch {
                    // Catalog observer errors must never break catalog forwarding.
                }
                reply(parsed);
            }
            catch (error) {
                if (error instanceof http_helpers_1.DecompressedResponseLimitError) {
                    reply({}, 'decompressed response larger than 8 MB');
                }
                else if (error instanceof Error && /content-encoding/i.test(error.message)) {
                    reply({}, 'unsupported content-encoding');
                }
                else {
                    reply({}, 'unreadable response');
                }
            }
        });
    });
    // Install before headers arrive: an upstream that never sends headers still gets a bounded fallback.
    googleReq.setTimeout(30000, () => {
        reply({}, 'timed out');
        googleReq?.destroy();
    });
    googleReq.on('error', (error) => reply({}, error.message));
    res.once?.('close', onClose);
    deps.trackUpstream(googleReq);
    if (body.length > 0)
        googleReq.write(body);
    googleReq.end();
}
function forwardRoleInjectedConfig(req, res, body, targetUrl, roleIds, label, source, mergeRoles, inspectExperimentsFlags, deps, policy, onOutcome) {
    const parsedUrl = new URL(req.url, targetUrl);
    const fwdHeaders = prepareMetadataForwardHeaders(req, body, parsedUrl);
    let responded = false;
    let upstreamReq;
    const onClose = () => {
        if (!responded && !res.writableEnded)
            upstreamReq?.destroy();
    };
    const fail = (status, message) => {
        res.removeListener?.('close', onClose);
        if (responded || deps.isStopping() || res.destroyed || res.writableEnded || res.socket?.destroyed)
            return;
        responded = true;
        if (res.headersSent) {
            res.destroy();
            return;
        }
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message } }));
    };
    upstreamReq = deps.httpsRequest(parsedUrl, { method: req.method, headers: fwdHeaders }, (upstreamRes) => {
        const chunks = [];
        let length = 0;
        let overflow = false;
        upstreamRes.on('data', (chunk) => {
            if (overflow)
                return;
            const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            length += bytes.length;
            if (length > 8 * 1024 * 1024) {
                overflow = true;
                fail(502, `Upstream ${label} response exceeded 8 MB`);
                upstreamReq?.destroy();
                return;
            }
            chunks.push(bytes);
        });
        upstreamRes.on('error', () => fail(502, `Upstream ${label} response error`));
        upstreamRes.on('aborted', () => fail(502, `Upstream ${label} response aborted`));
        upstreamRes.on('end', () => {
            res.removeListener?.('close', onClose);
            if (overflow || responded || deps.isStopping() || res.destroyed || res.writableEnded || res.socket?.destroyed) {
                return;
            }
            responded = true;
            const rawBody = Buffer.concat(chunks);
            const resHeaders = (0, google_forwarder_1.forwardingHeaders)(upstreamRes.headers || {});
            let outBody = rawBody;
            if (req.method !== 'HEAD') {
                resHeaders['content-length'] = String(rawBody.length);
            }
            const statusCode = upstreamRes.statusCode || 502;
            if (upstreamRes.statusCode === 200 && req.method !== 'HEAD') {
                try {
                    const decoded = (0, http_helpers_1.decodeMetadataBuffer)(rawBody, upstreamRes.headers?.['content-encoding'], 8 * 1024 * 1024);
                    const parsed = JSON.parse(decoded.toString('utf8'));
                    inspectExperimentsFlags(parsed);
                    const merged = mergeRoles(parsed, roleIds, policy);
                    if (merged.changed) {
                        outBody = Buffer.from(JSON.stringify(merged.payload), 'utf8');
                        delete resHeaders['content-encoding'];
                        delete resHeaders['etag'];
                        delete resHeaders['content-md5'];
                        delete resHeaders['content-digest'];
                        delete resHeaders['digest'];
                        delete resHeaders['repr-digest'];
                        delete resHeaders['last-modified'];
                        resHeaders['content-length'] = String(outBody.length);
                    }
                    try {
                        onOutcome?.({
                            source,
                            statusCode: 200,
                            changed: merged.changed,
                            ...(merged.synthesized ? { synthesized: true } : {}),
                            ...(merged.seedDrift ? { seedDrift: true } : {}),
                        });
                    }
                    catch {
                        // Telemetry callback must never fail response forwarding.
                    }
                }
                catch {
                    try {
                        onOutcome?.({
                            source,
                            statusCode: 200,
                            changed: false,
                            parseError: true,
                            contentType: headerToString(upstreamRes.headers?.['content-type']),
                            contentEncoding: headerToString(upstreamRes.headers?.['content-encoding']),
                        });
                    }
                    catch {
                        // Telemetry callback must never fail response forwarding.
                    }
                }
            }
            else {
                try {
                    onOutcome?.({ source, statusCode, changed: false });
                }
                catch {
                    // Telemetry callback must never fail response forwarding.
                }
            }
            res.writeHead(statusCode, resHeaders);
            res.end(outBody);
        });
    });
    upstreamReq.setTimeout(30000, () => {
        fail(502, `Upstream ${label} request timed out`);
        upstreamReq?.destroy();
    });
    upstreamReq.on('error', (error) => fail(502, error.message));
    res.once?.('close', onClose);
    deps.trackUpstream(upstreamReq);
    if (body.length > 0)
        upstreamReq.write(body);
    upstreamReq.end();
}
/** Forward AICode `:fetchConfig` and append opted-in catalog IDs to `orchestrator-model-roles` only. */
function forwardAICodeFetchConfig(req, res, body, targetUrl, roleIds, inspectExperimentsFlags, deps, policy, onOutcome) {
    forwardRoleInjectedConfig(req, res, body, targetUrl, roleIds, 'AICode config', 'aicode', model_catalog_1.mergeAICodeOrchestratorRoles, inspectExperimentsFlags, deps, policy, onOutcome);
}
/** Forward `/v1internal:listExperiments` and append opted-in catalog IDs to `orchestrator-model-roles` only. */
function forwardCloudCodeExperiments(req, res, body, targetUrl, roleIds, inspectExperimentsFlags, deps, policy, onOutcome) {
    forwardRoleInjectedConfig(req, res, body, targetUrl, roleIds, 'experiments', 'cloudcode', model_catalog_1.mergeOrchestratorModelRoles, inspectExperimentsFlags, deps, policy, onOutcome);
}
//# sourceMappingURL=catalog-injector.js.map