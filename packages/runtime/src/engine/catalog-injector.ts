/** Catalog metadata builders and upstream Cloud Code / AICode / Mendel injectors. */
import type * as http from 'http';
import type * as https from 'https';
import type { CustomModel } from './server';
import type { ApiFormat } from '../catalog/providers';
import type { ModelIdentity } from '../catalog/model-identity';
import {
  detectModelCapabilities,
  isAdaptiveAnthropicModelName,
  nativeCatalogCapabilities,
  nativeModelExperiments,
  type ModelCapabilities,
} from '@custgrav/kernel';
import {
  catalogDisplayNames,
  mergeAICodeOrchestratorRoles,
  mergeCloudCodeCatalog,
  mergeOrchestratorModelRoles,
  type OrchestratorRoleIds,
} from './model-catalog';
import { toProtoInt32 } from './protobuf-codec';
import { forwardingHeaders } from './google-forwarder';

type ThinkingEffortKey = Exclude<NonNullable<CustomModel['reasoningEffort']>, 'none'>;

// google/internal/cloud/code/v1internal/model_configs.proto defines ModelDetails.thinking_level as int32.
// ccpa.BuildRequest casts ModelInfo.ThinkingLevel directly to
// google/cloud/aiplatform/master/content.proto GenerationConfig.ThinkingConfig.ThinkingLevel.
const THINKING_LEVEL_BY_EFFORT: Record<ThinkingEffortKey, 1 | 2 | 3 | 4 | 6 | 7> = {
  low: 1,
  medium: 2,
  high: 3,
  minimal: 4,
  max: 6,
  ultra: 6,
  xhigh: 7,
};

export interface CatalogLogger {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface CatalogForwardDeps {
  httpsRequest: typeof https.request;
  trackUpstream: (request: http.ClientRequest) => void;
  isStopping: () => boolean;
  log: CatalogLogger;
}

export function resolveFormatForCatalog(
  model: Pick<CustomModel, 'provider' | 'apiFormat'>,
  resolveApiFormatFn?: (provider: string, apiFormat?: ApiFormat) => ApiFormat,
): ApiFormat {
  if (typeof resolveApiFormatFn === 'function') {
    return resolveApiFormatFn(model.provider, model.apiFormat);
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
    const providers = require('../catalog/providers') as {
      resolveApiFormat?: (provider: string, apiFormat?: ApiFormat) => ApiFormat;
    };
    if (typeof providers?.resolveApiFormat === 'function') {
      return providers.resolveApiFormat(model.provider, model.apiFormat);
    }
  } catch {
    // Strict VM sandboxes omit ../providers; fall back to equivalent format mapping.
  }
  if (model.apiFormat) return model.apiFormat;
  if (
    ['anthropic', 'minimax', 'wafer', 'zai', 'deepseek', 'kimi', 'fireworks', 'lmstudio', 'llamacpp'].includes(
      model.provider,
    )
  ) {
    return 'anthropic';
  }
  if (model.provider === 'google' || model.provider === 'google-cloudcode') return 'google';
  if (model.provider === 'openai-responses') return 'openai-responses';
  return 'openai';
}

export function advertisedMaxTokens(model: CustomModel, cap: ModelCapabilities): number {
  if (model.contextWindow) return cap.maxTokens;
  const combined = `${model.name || ''} ${model.externalModelName || ''}`;
  if (
    cap.isClaude ||
    /gemini/i.test(combined) ||
    model.provider === 'google' ||
    model.provider === 'google-cloudcode'
  ) {
    return cap.maxTokens;
  }
  return 128_000;
}

export function getAdvertisedModelCapabilities(model: CustomModel) {
  const cap = detectModelCapabilities(model);
  const format = resolveFormatForCatalog(model);
  const supportsPdf = (format === 'anthropic' || format === 'google') && model.supportsPdf !== false;
  const requiresImageOutputOutsideFunctionResponses = format === 'openai';
  const nativeGoogle =
    !model.gateway &&
    (model.apiFormat === 'google' || (!model.apiFormat && ['google', 'google-cloudcode'].includes(model.provider)));
  const targetModelName = model.externalModelName || model.name;
  const supportsAdaptiveThinking =
    cap.isThinking &&
    model.reasoningEffort !== 'none' &&
    format === 'anthropic' &&
    isAdaptiveAnthropicModelName(targetModelName);
  const supportsMidConversationDeveloperInstructions =
    format === 'anthropic' || format === 'openai' || format === 'openai-responses';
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

export function mapListedCustomModel(model: CustomModel, includeSampling = false) {
  const cap = detectModelCapabilities(model);
  return {
    name: model.name,
    version: '1.0',
    displayName: model.displayName,
    description: model.description,
    ...getAdvertisedModelCapabilities(model),
    inputTokenLimit: toProtoInt32(advertisedMaxTokens(model, cap), 128_000),
    outputTokenLimit: toProtoInt32(cap.maxOutputTokens, 16_384),
    supportedGenerationMethods: ['generateContent', 'countTokens'],
    ...(includeSampling ? { temperature: 0.7, topP: 0.9, topK: 40 } : {}),
  };
}

export function resolveModelProviderForCatalog(model: CustomModel): string {
  const format = resolveFormatForCatalog(model);
  const nativeGoogle =
    !model.gateway &&
    (model.apiFormat === 'google' || (!model.apiFormat && ['google', 'google-cloudcode'].includes(model.provider)));
  const combined = `${model.name || ''} ${model.externalModelName || ''}`;
  if (nativeGoogle || (format === 'google' && /\bgemini\b/i.test(combined))) return 'MODEL_PROVIDER_GOOGLE';
  if (model.provider === 'anthropic' || format === 'anthropic' || /\bclaude\b/i.test(combined)) {
    return 'MODEL_PROVIDER_ANTHROPIC';
  }
  if (model.provider === 'deepseek' || /\bdeepseek\b/i.test(combined)) return 'MODEL_PROVIDER_DEEPSEEK';
  if (model.provider === 'xai' || /\bgrok\b/i.test(combined)) return 'MODEL_PROVIDER_XAI';
  if (model.provider === 'kimi' || /\b(kimi|moonshot)\b/i.test(combined)) return 'MODEL_PROVIDER_KIMI';
  if (model.provider === 'glm' || /\b(glm|chatglm|zhipu)\b/i.test(combined)) return 'MODEL_PROVIDER_GLM';
  return 'MODEL_PROVIDER_OPENAI';
}

export function catalogThinkingConfig(model: CustomModel, cap: ModelCapabilities): Record<string, unknown> {
  if (!cap.isThinking || model.reasoningEffort === 'none') return {};
  const thinkingLevel =
    model.reasoningEffort && Object.prototype.hasOwnProperty.call(THINKING_LEVEL_BY_EFFORT, model.reasoningEffort)
      ? THINKING_LEVEL_BY_EFFORT[model.reasoningEffort as ThinkingEffortKey]
      : undefined;
  const result: Record<string, unknown> = {};
  if (thinkingLevel !== undefined) result.thinkingLevel = thinkingLevel;
  if (
    typeof model.thinkingBudget === 'number' &&
    Number.isFinite(model.thinkingBudget) &&
    Math.floor(model.thinkingBudget) >= 1
  ) {
    const budget = toProtoInt32(model.thinkingBudget, 8192);
    result.thinkingBudget = budget;
    result.minThinkingBudget = Math.min(1024, budget);
  } else if (thinkingLevel === undefined) {
    result.thinkingBudget = 8192;
    result.minThinkingBudget = 1024;
  }
  return result;
}

export function buildCloudCodeCatalog(
  models: CustomModel[],
  identities: Map<string, ModelIdentity>,
  upstream: unknown = {},
): Record<string, unknown> {
  const labels = catalogDisplayNames(models, upstream);
  return mergeCloudCodeCatalog(
    upstream,
    models
      .filter((model) => identities.get(model.name)?.placeholderId)
      .map((model) => {
        const identity = identities.get(model.name)!;
        const slug = identity.catalogId;
        const cap = detectModelCapabilities(model);
        const nativeCap = nativeCatalogCapabilities(model);
        const modelExperiments = nativeModelExperiments(model);
        const capabilities = getAdvertisedModelCapabilities(model);
        const maxTokens = toProtoInt32(
          model.contextWindow ? nativeCap.maxTokens : advertisedMaxTokens(model, cap),
          128_000,
        );
        const maxOutputTokens = toProtoInt32(cap.maxOutputTokens, 16_384);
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
            inputTokenLimit: toProtoInt32(advertisedMaxTokens(model, cap), 128_000),
            outputTokenLimit: maxOutputTokens,
            supportedGenerationMethods: ['generateContent', 'countTokens'],
          },
        };
      }),
  );
}

export function collectOptedInOrchestratorRoleIds(
  models: CustomModel[],
  resolveIdentities: (models: CustomModel[]) => Map<string, ModelIdentity>,
): OrchestratorRoleIds {
  // The language server polls listExperiments; without an opted-in model, skip the identity
  // allocation (a file lock and a write) and forward the response untouched.
  if (!models.some((model) => Array.isArray(model.nativeRoles) && model.nativeRoles.length > 0)) {
    return { orchestrators: [], executors: [] };
  }
  const identities = resolveIdentities(models);
  const orchestrators: string[] = [];
  const executors: string[] = [];
  const seenOrchestrators = new Set<string>();
  const seenExecutors = new Set<string>();
  for (const model of models) {
    const roles = model.nativeRoles;
    if (!Array.isArray(roles) || roles.length === 0) continue;
    const identity = identities.get(model.name);
    if (!identity?.placeholderId || !identity.catalogId) continue;
    if (roles.includes('orchestrator') && !seenOrchestrators.has(identity.catalogId)) {
      seenOrchestrators.add(identity.catalogId);
      orchestrators.push(identity.catalogId);
    }
    if (roles.includes('executor') && !seenExecutors.has(identity.catalogId)) {
      seenExecutors.add(identity.catalogId);
      executors.push(identity.catalogId);
    }
  }
  return { orchestrators, executors };
}

/** Read-only check for upstream `use-aicode-mendel` flag. Returns undefined when absent. */
export function detectAicodeMendelFlag(upstream: unknown): boolean | undefined {
  if (!upstream || typeof upstream !== 'object' || Array.isArray(upstream)) return undefined;
  const flags = (upstream as { flags?: unknown }).flags;
  if (!Array.isArray(flags)) return undefined;
  const mendel = flags.find(
    (entry) =>
      Boolean(entry) &&
      typeof entry === 'object' &&
      !Array.isArray(entry) &&
      (entry as Record<string, unknown>).name === 'use-aicode-mendel',
  ) as Record<string, unknown> | undefined;
  if (!mendel) return undefined;
  return mendel.boolValue === true || mendel.bool_value === true;
}

/** Forward the native model catalog and add saved models; any upstream failure lists saved models only. */
export function forwardCloudCodeCatalog(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Buffer,
  targetUrl: string,
  buildCatalog: (upstream: unknown) => Record<string, unknown>,
  deps: CatalogForwardDeps,
): void {
  const parsedUrl = new URL(req.url!, targetUrl);
  const fwdHeaders = forwardingHeaders(req.headers);
  fwdHeaders['host'] = parsedUrl.host;
  fwdHeaders['content-length'] = String(body.length);
  delete fwdHeaders['accept-encoding'];

  let responded = false;
  const reply = (catalog: unknown = {}, failure?: string) => {
    if (responded || res.headersSent || res.writableEnded || res.destroyed || res.socket?.destroyed) return;
    responded = true;
    // Log the reason: otherwise a missing native list only shows up as a picker with saved models.
    if (failure) {
      deps.log.warn(
        `[Proxy] Native model catalog unavailable from ${parsedUrl.host} (${failure}); listing saved models only.`,
      );
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(buildCatalog(catalog)));
  };
  const googleReq = deps.httpsRequest(
    parsedUrl,
    { method: req.method, headers: fwdHeaders as Record<string, string> },
    (googleRes) => {
      const chunks: Buffer[] = [];
      let length = 0;
      googleRes.on('data', (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        length += bytes.length;
        if (length > 8 * 1024 * 1024) {
          reply({}, 'response larger than 8 MB');
          googleReq.destroy();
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
          reply(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reply({}, 'unreadable response');
        }
      });
    },
  );
  // Install before headers arrive: an upstream that never sends headers still gets a bounded fallback.
  googleReq.setTimeout(30_000, () => {
    reply({}, 'timed out');
    googleReq.destroy();
  });
  googleReq.on('error', (error) => reply({}, error.message));
  deps.trackUpstream(googleReq);

  if (body.length > 0) googleReq.write(body);
  googleReq.end();
}

function forwardRoleInjectedConfig(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Buffer,
  targetUrl: string,
  roleIds: OrchestratorRoleIds,
  label: string,
  mergeRoles: (parsed: unknown, roles: OrchestratorRoleIds) => { changed: boolean; payload: unknown },
  inspectExperimentsFlags: (upstream: unknown) => void,
  deps: CatalogForwardDeps,
): void {
  const parsedUrl = new URL(req.url!, targetUrl);
  const fwdHeaders = forwardingHeaders(req.headers);
  fwdHeaders['host'] = parsedUrl.host;
  fwdHeaders['content-length'] = String(body.length);
  delete fwdHeaders['accept-encoding'];

  let responded = false;
  const fail = (status: number, message: string) => {
    if (responded || deps.isStopping() || res.destroyed || res.writableEnded || res.socket?.destroyed) return;
    responded = true;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message } }));
  };

  const upstreamReq = deps.httpsRequest(
    parsedUrl,
    { method: req.method, headers: fwdHeaders as Record<string, string> },
    (upstreamRes) => {
      const chunks: Buffer[] = [];
      let length = 0;
      let overflow = false;
      upstreamRes.on('data', (chunk: Buffer | string) => {
        if (overflow) return;
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        length += bytes.length;
        if (length > 8 * 1024 * 1024) {
          overflow = true;
          fail(502, `Upstream ${label} response exceeded 8 MB`);
          upstreamReq.destroy();
          return;
        }
        chunks.push(bytes);
      });
      upstreamRes.on('error', () => fail(502, `Upstream ${label} response error`));
      upstreamRes.on('aborted', () => fail(502, `Upstream ${label} response aborted`));
      upstreamRes.on('end', () => {
        if (overflow || responded || deps.isStopping() || res.destroyed || res.writableEnded || res.socket?.destroyed) {
          return;
        }
        responded = true;
        const rawBody = Buffer.concat(chunks);
        const resHeaders = forwardingHeaders(upstreamRes.headers);
        let outBody = rawBody;
        resHeaders['content-length'] = String(rawBody.length);
        const encoding = upstreamRes.headers['content-encoding'];
        const uncompressed = !encoding || String(encoding).toLowerCase() === 'identity';
        if (upstreamRes.statusCode && upstreamRes.statusCode >= 200 && upstreamRes.statusCode < 300 && uncompressed) {
          try {
            const parsed = JSON.parse(rawBody.toString('utf8'));
            inspectExperimentsFlags(parsed);
            const merged = mergeRoles(parsed, roleIds);
            if (merged.changed) {
              outBody = Buffer.from(JSON.stringify(merged.payload), 'utf8');
              delete resHeaders['content-encoding'];
              resHeaders['content-length'] = String(outBody.length);
            }
          } catch {
            /* Malformed or non-JSON upstream responses pass through unchanged. */
          }
        }
        res.writeHead(upstreamRes.statusCode || 502, resHeaders);
        res.end(outBody);
      });
    },
  );
  upstreamReq.setTimeout(30_000, () => {
    fail(502, `Upstream ${label} request timed out`);
    upstreamReq.destroy();
  });
  upstreamReq.on('error', (error) => fail(502, error.message));
  deps.trackUpstream(upstreamReq);

  if (body.length > 0) upstreamReq.write(body);
  upstreamReq.end();
}

/** Forward AICode `:fetchConfig` and append opted-in catalog IDs to `orchestrator-model-roles` only. */
export function forwardAICodeFetchConfig(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Buffer,
  targetUrl: string,
  roleIds: OrchestratorRoleIds,
  inspectExperimentsFlags: (upstream: unknown) => void,
  deps: CatalogForwardDeps,
): void {
  forwardRoleInjectedConfig(
    req,
    res,
    body,
    targetUrl,
    roleIds,
    'AICode config',
    mergeAICodeOrchestratorRoles,
    inspectExperimentsFlags,
    deps,
  );
}

/** Forward `/v1internal:listExperiments` and append opted-in catalog IDs to `orchestrator-model-roles` only. */
export function forwardCloudCodeExperiments(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Buffer,
  targetUrl: string,
  roleIds: OrchestratorRoleIds,
  inspectExperimentsFlags: (upstream: unknown) => void,
  deps: CatalogForwardDeps,
): void {
  forwardRoleInjectedConfig(
    req,
    res,
    body,
    targetUrl,
    roleIds,
    'experiments',
    mergeOrchestratorModelRoles,
    inspectExperimentsFlags,
    deps,
  );
}
