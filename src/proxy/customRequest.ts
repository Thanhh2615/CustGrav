import * as http from 'http';
import * as https from 'https';
import { createHash, randomUUID } from 'crypto';
import type { CustomModel } from '../proxy';
import { describeOpencodeAccessError, isOpencodeEndpoint, resolveApiFormat, type ApiFormat } from '../providers';
import {
  acquireGoogleAccount,
  googleAccountEndpoint,
  GoogleAccountError,
  GoogleAccountLease,
  GOOGLE_CLOUD_CODE_USER_AGENT,
} from '../googleAccounts';
import { classifyGoogleRateLimit, type GoogleRateLimitDecision } from '../googlePoolPolicy';
import { describeGoogleAccessError } from '../googleAccessErrors';
import { beginDiagnosticRequest } from '../diagnostics';
import * as registry from './registry';
import { CircuitBreaker, type CircuitPermit } from './circuitBreaker';
import {
  appendModelSystemPrompt,
  applyRequestOptions,
  GeminiBody,
  isAntigravityCompactionRequest,
  parseRetryAfter,
  trimContext,
} from './requestOptions';
import { activeStreamContexts, modelToolCallIds, stateTimestamps } from './shared';
import { sanitizeGoogleRequestObject } from './thoughtSignatureSanitizer';
import { collectToolSchemas } from './translators/utils';
import { collectArtifactContext } from './artifactMetadata';
import { omitUnsupportedToolImages } from './translators/images';
import { detectModelCapabilities, hasActiveReasoningEffort } from './modelUtils';
import { subagentRouting, SubagentRoutingError, type SubagentRoutingContext } from './subagentRouting';
import { resolveConfiguredSubagentModel } from './subagentModels';
import { isGoogleQuotaFailure } from './googlePoolFailover';
import {
  createSignedThoughtAccumulator,
  finalizeSignedThoughtAccumulator,
  observeSignedThoughtPart,
  reasoningReplayCache,
  type SignedThoughtAccumulator,
} from './reasoningReplay';
import type { StreamResponseMetadata } from './usageMetadata';
import { ToolArgumentValidationError, clearDeltaToolIndex } from './toolValidation';
import {
  consumeJsonUpstream,
  consumeSseUpstream,
  decompressBoundedBuffer,
  openDecodedStream,
} from './streamPipeline';

export interface PreparedSubagentRequestInput {
  body: GeminiBody;
  context: SubagentRoutingContext;
  modelName?: string;
}

const circuits = new CircuitBreaker();
const proxyStartedAt = Date.now();
const controllers = new Set<AbortController>();
const COMPAT_OPT_OUT_MAX = 256;
const MAX_DELAY_MS = 31 * 24 * 60 * 60 * 1000;
const streamUsageOptOut = new Set<string>();
const promptCacheKeyOptOut = new Set<string>();
const anthropicBetaOptOut = new Set<string>();
const anthropicCacheTtlOptOut = new Set<string>();
const stopSequencesOptOut = new Set<string>();
const PROMPT_CACHE_KEY_DOMAIN = 'antigravity-add-model:openai-prompt-cache-key:v1';
const FALLBACK_FINGERPRINT_CHAR_LIMIT = 16_384;
const MAX_FINGERPRINT_CONTENTS = 16;
const MAX_FINGERPRINT_PARTS = 64;
const MAX_FINGERPRINT_DEPTH = 6;
const MAX_FINGERPRINT_NODES = 128;
const MAX_MEDIA_MIME_CHARS = 128;
const MAX_MEDIA_SAMPLE_CHARS = 512;

function compatOptOutKey(apiUrl: string, externalModelName: string): string {
  return `${apiUrl}\0${externalModelName}`;
}
function hasCompatFieldUnsupported(cache: Set<string>, key: string): boolean {
  if (!cache.has(key)) return false;
  cache.delete(key);
  cache.add(key);
  return true;
}
function markCompatFieldUnsupported(cache: Set<string>, key: string): void {
  if (cache.has(key)) cache.delete(key);
  cache.add(key);
  if (cache.size > COMPAT_OPT_OUT_MAX) {
    const oldest = cache.values().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

function nonEmptyTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function nonBlankString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function getLabelCascadeId(body: GeminiBody): string | undefined {
  const labels = body.labels;
  if (!labels || typeof labels !== 'object' || Array.isArray(labels)) return undefined;
  return nonEmptyTrimmedString((labels as Record<string, unknown>).cascade_id);
}

function isInitialUserContent(item: { role?: string; parts?: { functionResponse?: unknown }[] } | undefined): boolean {
  if (!item || (item.role !== undefined && item.role !== 'user')) return false;
  return Array.isArray(item.parts) && item.parts.some((part) => part && !part.functionResponse);
}

function feedBoundedCustomValue(
  value: unknown,
  feed: (tag: string, text: string) => void,
  budget: { nodes: number; remaining: () => number },
  seen: WeakSet<object>,
  depth: number,
): void {
  if (budget.remaining() <= 0 || budget.nodes <= 0 || depth > MAX_FINGERPRINT_DEPTH) return;
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (value.trim().length > 0) feed('str', value);
    return;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    feed('prim', String(value));
    return;
  }
  if (typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  budget.nodes -= 1;
  if (Array.isArray(value)) {
    const limit = Math.min(value.length, MAX_FINGERPRINT_PARTS);
    for (let i = 0; i < limit && budget.remaining() > 0 && budget.nodes > 0; i++) {
      feedBoundedCustomValue(value[i], feed, budget, seen, depth + 1);
    }
    return;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const limit = Math.min(keys.length, MAX_FINGERPRINT_PARTS);
  for (let i = 0; i < limit && budget.remaining() > 0 && budget.nodes > 0; i++) {
    const key = keys[i];
    const entry = record[key];
    if (entry === undefined) continue;
    if (typeof entry === 'string' && entry.trim().length === 0) continue;
    feed('key', key);
    feedBoundedCustomValue(entry, feed, budget, seen, depth + 1);
  }
}

function fingerprintUserParts(parts: readonly unknown[]): string | undefined {
  const hash = createHash('sha256');
  let remaining = FALLBACK_FINGERPRINT_CHAR_LIMIT;
  let hasSignal = false;
  const feed = (tag: string, value: string): void => {
    if (remaining <= 0 || !value) return;
    const slice = value.slice(0, remaining);
    remaining -= slice.length;
    hash.update(tag);
    hash.update('\0');
    hash.update(slice);
    hash.update('\0');
    hasSignal = true;
  };
  const limit = Math.min(parts.length, MAX_FINGERPRINT_PARTS);
  for (let i = 0; i < limit && remaining > 0; i++) {
    const rawPart = parts[i];
    if (!rawPart || typeof rawPart !== 'object' || Array.isArray(rawPart)) continue;
    const part = rawPart as Record<string, unknown>;
    if (typeof part.text === 'string') {
      if (part.text.trim().length > 0) feed('text', part.text);
      if (Object.keys(part).every((key) => key === 'text' || key === 'thought')) continue;
    }
    if (part.inlineData && typeof part.inlineData === 'object' && !Array.isArray(part.inlineData)) {
      const inline = part.inlineData as { mimeType?: unknown; data?: unknown };
      const mime = typeof inline.mimeType === 'string' ? inline.mimeType.slice(0, MAX_MEDIA_MIME_CHARS) : '';
      const data = typeof inline.data === 'string' ? inline.data : '';
      if (mime || data) feed('inlineData', `${mime}:${data.length}:${data.slice(0, MAX_MEDIA_SAMPLE_CHARS)}`);
      continue;
    }
    if (part.fileData && typeof part.fileData === 'object' && !Array.isArray(part.fileData)) {
      const file = part.fileData as { mimeType?: unknown; fileUri?: unknown };
      const mime = typeof file.mimeType === 'string' ? file.mimeType.slice(0, MAX_MEDIA_MIME_CHARS) : '';
      const uri = typeof file.fileUri === 'string' ? file.fileUri : '';
      if (mime || uri) feed('fileData', `${mime}:${uri.length}:${uri.slice(0, MAX_MEDIA_SAMPLE_CHARS)}`);
      continue;
    }
    const budget = { nodes: MAX_FINGERPRINT_NODES, remaining: () => remaining };
    feedBoundedCustomValue(part, feed, budget, new WeakSet<object>(), 0);
  }
  return hasSignal ? hash.digest('hex') : undefined;
}

function fingerprintInitialUserMessage(body: GeminiBody): string | undefined {
  const contents = body.contents;
  if (!Array.isArray(contents) || contents.length === 0) return undefined;
  const maxItems = Math.min(contents.length, MAX_FINGERPRINT_CONTENTS);
  for (let i = 0; i < maxItems; i++) {
    const item = contents[i];
    if (!isInitialUserContent(item)) continue;
    const digest = fingerprintUserParts(item.parts || []);
    if (digest) return digest;
  }
  for (let i = 0; i < maxItems; i++) {
    const item = contents[i];
    if (
      !item ||
      (item.role !== undefined && item.role !== 'user') ||
      !Array.isArray(item.parts) ||
      item.parts.length === 0
    ) {
      continue;
    }
    const digest = fingerprintUserParts(item.parts);
    if (digest) return digest;
  }
  return undefined;
}

function resolvePromptCacheIdentity(body: GeminiBody): [string, string] | undefined {
  const cascadeId = getLabelCascadeId(body);
  if (cascadeId) return ['cascade_id', cascadeId];
  const conversationId = nonEmptyTrimmedString(body.conversationId);
  if (conversationId) return ['conversationId', conversationId];
  const sessionId = nonEmptyTrimmedString(body.sessionId);
  if (sessionId) return ['sessionId', sessionId];
  const fallback = fingerprintInitialUserMessage(body);
  return fallback ? ['first_user', fallback] : undefined;
}

function formatUuidV5FromDigest(digest: Buffer): string {
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function deriveOpenAIPromptCacheKey(
  body: GeminiBody,
  apiUrl: string,
  externalModelName: string,
): string | undefined {
  const identity = resolvePromptCacheIdentity(body);
  if (!identity) return undefined;
  const digest = createHash('sha256')
    .update(JSON.stringify([PROMPT_CACHE_KEY_DOMAIN, apiUrl, externalModelName, identity[0], identity[1]]))
    .digest();
  return formatUuidV5FromDigest(digest);
}

function hasUnknownParameterPhrase(errorBody: string): boolean {
  return (
    /\b(?:unknown|unrecognized|unsupported|unexpected|extraneous|disallowed|forbidden)\s+(?:parameter|field|argument|property|key|input|keyword)/i.test(
      errorBody,
    ) ||
    /extra\s+(?:inputs|fields|parameters|properties)\s+(?:are\s+)?not\s+(?:permitted|allowed)/i.test(errorBody) ||
    /additional\s+properties\s+(?:are\s+)?not\s+allowed/i.test(errorBody) ||
    /unrecognized\s+request\s+argument/i.test(errorBody)
  );
}

function isUnknownParameterErrorBody(errorBody: string): boolean {
  return /\bprompt_cache_key\b/i.test(errorBody) || hasUnknownParameterPhrase(errorBody);
}

function isStopParameterUnsupportedError(errorBody: string): boolean {
  return /\b(?:stop_sequences|stop)\b/i.test(errorBody) && hasUnknownParameterPhrase(errorBody);
}

function parsePositiveSecondsToMs(raw: unknown): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return Math.min(MAX_DELAY_MS, Math.ceil(raw * 1000));
  }
  if (typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return 0;
  const seconds = Number(trimmed);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.min(MAX_DELAY_MS, Math.ceil(seconds * 1000));
}

function extractJsonRetryAfterMs(trimmed: string): number {
  if (!trimmed.startsWith('{')) return 0;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return 0;
  }
  if (!isPlainRecord(parsed)) return 0;
  const topLevelMs = parsePositiveSecondsToMs(parsed.retry_after);
  if (topLevelMs > 0) return topLevelMs;
  return isPlainRecord(parsed.error) ? parsePositiveSecondsToMs(parsed.error.retry_after) : 0;
}

export function parseBodyRetryAfterMs(errorBody: string): number {
  const trimmed = errorBody.trim();
  if (!trimmed) return 0;
  const jsonMs = extractJsonRetryAfterMs(trimmed);
  if (jsonMs > 0) return jsonMs;
  const resetMatch = /\breset\s+after\s+(\d+(?:\.\d+)?)\s*s\b/i.exec(trimmed);
  return resetMatch ? parsePositiveSecondsToMs(resetMatch[1]) : 0;
}

function resolveUpstreamRetryAfterMs(
  status: number,
  retryAfterHeader: string | string[] | undefined,
  errorBody: string,
  decision?: GoogleRateLimitDecision,
): number {
  if (decision?.retryAfterMs !== undefined) return decision.retryAfterMs;
  const firstHeader = Array.isArray(retryAfterHeader) ? retryAfterHeader[0] : retryAfterHeader;
  if (typeof firstHeader === 'string' && firstHeader.trim().length > 0) {
    return parseRetryAfter(retryAfterHeader);
  }
  if (status === 408 || status === 429 || status >= 500) {
    return parseBodyRetryAfterMs(errorBody);
  }
  return 0;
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
export function getProxyMetrics() {
  return { ...counts, circuits: circuits.snapshot(), uptimeSec: getProxyUptimeSec(), circuitDetails: circuits.details() };
}
export function getProxyUptimeSec(): number {
  return Math.max(0, Math.floor((Date.now() - proxyStartedAt) / 1000));
}
export function getCircuitDetails(): ReturnType<CircuitBreaker['details']> {
  return circuits.details();
}
export function resetCircuitBreakers(): { reset: number; circuits: { tracked: number; open: number; probing: number } } {
  const reset = circuits.reset();
  return { reset, circuits: circuits.snapshot() };
}
export function stopCustomRequests(): void {
  for (const controller of controllers) controller.abort();
  reasoningReplayCache.clear();
  streamUsageOptOut.clear();
  promptCacheKeyOptOut.clear();
  anthropicBetaOptOut.clear();
  anthropicCacheTtlOptOut.clear();
  stopSequencesOptOut.clear();
}

function defaultRpcStatus(httpStatus: number): string {
  if (httpStatus === 400 || httpStatus === 413 || httpStatus === 422) return 'INVALID_ARGUMENT';
  if (httpStatus === 401) return 'UNAUTHENTICATED';
  if (httpStatus === 403) return 'PERMISSION_DENIED';
  if (httpStatus === 404) return 'NOT_FOUND';
  if (httpStatus === 408 || httpStatus === 504) return 'DEADLINE_EXCEEDED';
  if (httpStatus === 409) return 'FAILED_PRECONDITION';
  if (httpStatus === 429) return 'RESOURCE_EXHAUSTED';
  if (httpStatus === 500) return 'INTERNAL';
  if (httpStatus === 502 || httpStatus === 503) return 'UNAVAILABLE';
  return httpStatus >= 500 ? 'UNAVAILABLE' : 'INVALID_ARGUMENT';
}

class UpstreamError extends Error {
  readonly rpcStatus: string;
  constructor(
    message: string,
    readonly status = 502,
    readonly retryable = true,
    readonly retryAfter = 0,
    readonly mayFallback = true,
    readonly googleRateLimit?: GoogleRateLimitDecision,
    rpcStatus?: string,
    readonly errorReason?: string,
  ) {
    super(message);
    this.rpcStatus = rpcStatus ?? defaultRpcStatus(status);
  }
}

function rpcErrorDetails(error: UpstreamError): Record<string, unknown>[] {
  const details: Record<string, unknown>[] = [];
  if (error.errorReason) {
    details.push({
      '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
      reason: error.errorReason,
      domain: 'antigravity.local',
    });
  } else if (error.status === 429) {
    details.push({
      '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
      reason: error.googleRateLimit?.reason === 'quota-exhausted' ? 'QUOTA_EXHAUSTED' : 'RATE_LIMIT_EXCEEDED',
      domain: 'antigravity.local',
    });
  } else if (error.status === 503) {
    details.push({
      '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
      reason: 'MODEL_CAPACITY_EXHAUSTED',
      domain: 'antigravity.local',
    });
  }
  if (error.status === 429 || error.status === 503) {
    const seconds = Math.max(1, Math.ceil((error.retryAfter || 1000) / 1000));
    details.push({
      '@type': 'type.googleapis.com/google.rpc.RetryInfo',
      retryDelay: `${seconds}s`,
    });
  }
  return details;
}

function rpcErrorPayload(error: UpstreamError): {
  error: { code: number; status: string; message: string; details?: Record<string, unknown>[] };
} {
  const details = rpcErrorDetails(error);
  return {
    error: {
      code: error.status,
      status: error.rpcStatus,
      message: error.message,
      ...(details.length ? { details } : {}),
    },
  };
}

function shouldTripCircuit(error: UpstreamError): boolean {
  return error.status === 408 || error.status === 429 || error.status >= 500;
}

function asUpstreamError(error: unknown): UpstreamError {
  if (error instanceof SubagentRoutingError) return new UpstreamError(error.message, error.status, false, 0, false);
  if (error instanceof ToolArgumentValidationError) {
    return new UpstreamError(error.message, error.status, error.retryable, error.retryAfter, error.mayFallback);
  }
  if (error instanceof GoogleAccountError) return new UpstreamError(error.message, error.status, false);
  return error instanceof UpstreamError ? error : new UpstreamError('Upstream connection failed.');
}
function clearRequestState(key: string): void {
  activeStreamContexts.delete(key);
  modelToolCallIds.delete(key);
  for (const timestamps of Object.values(stateTimestamps)) timestamps.delete(key);
  clearDeltaToolIndex(key);
}
function envelope(value: unknown, cloud: boolean): unknown {
  return cloud ? { response: value, traceId: '', metadata: {} } : value;
}

/** Read only a bounded error body for classification; never expose or persist its contents. */
async function boundedErrorBody(upstream: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  const limit = 16 * 1024;
  const timer = setTimeout(() => upstream.destroy(), 1000);
  timer.unref();
  try {
    for await (const chunk of upstream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const bounded = bytes.subarray(0, limit - size);
      chunks.push(bounded);
      size += bounded.length;
      if (size >= limit) break;
    }
  } catch {
    // Diagnostics must not replace the original HTTP status on a broken response.
  } finally {
    clearTimeout(timer);
    upstream.destroy();
  }
  let raw: Buffer = Buffer.concat(chunks);
  try {
    raw = decompressBoundedBuffer(raw, upstream.headers['content-encoding']);
  } catch {
    // Fall back to raw bytes when error response is truncated/corrupt compressed data.
  }
  return raw.toString('utf8').replace(/^\uFEFF/, '').trim();
}

const CONTEXT_OVERFLOW_MESSAGE =
  'Request exceeds the model context window: the input token count exceeds the maximum number of tokens allowed.';

function extractErrorFields(bodyOrObj: unknown): {
  rawText: string;
  texts: string[];
  safeIdentifiers: string[];
  codeNum?: number;
  errType?: string;
} {
  let rawText = '';
  let parsed: Record<string, unknown> | undefined;
  if (typeof bodyOrObj === 'string') {
    rawText = bodyOrObj;
    const trimmed = bodyOrObj.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const value = JSON.parse(trimmed);
        if (value && typeof value === 'object' && !Array.isArray(value)) parsed = value as Record<string, unknown>;
      } catch {
        // Non-JSON error body
      }
    }
  } else if (bodyOrObj && typeof bodyOrObj === 'object' && !Array.isArray(bodyOrObj)) {
    parsed = bodyOrObj as Record<string, unknown>;
  }
  const texts: string[] = [];
  const safeIdentifiers: string[] = [];
  let codeNum: number | undefined;
  let errType: string | undefined;
  const addId = (value: unknown) => {
    if (typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(value.trim())) {
      safeIdentifiers.push(value.trim());
    }
  };
  if (parsed) {
    const err =
      parsed.error && typeof parsed.error === 'object' && !Array.isArray(parsed.error)
        ? (parsed.error as Record<string, unknown>)
        : parsed;
    if (typeof parsed.error === 'string') texts.push(parsed.error);
    if (typeof err.message === 'string') texts.push(err.message);
    if (typeof parsed.message === 'string') texts.push(parsed.message);
    if (Array.isArray(parsed.errors)) {
      for (const item of parsed.errors) {
        if (item && typeof item === 'object' && typeof (item as { message?: unknown }).message === 'string') {
          texts.push((item as { message: string }).message);
        }
      }
    }
    if (typeof err.type === 'string') {
      errType = err.type.trim().toLowerCase();
      addId(err.type);
    }
    if (typeof err.code === 'string') addId(err.code);
    if (typeof err.code === 'number' && Number.isInteger(err.code) && err.code >= 400 && err.code <= 599) {
      codeNum = err.code;
    }
    if (typeof err.status === 'string') addId(err.status);
    if (typeof err.status === 'number' && Number.isInteger(err.status) && err.status >= 400 && err.status <= 599) {
      codeNum = codeNum ?? err.status;
    }
    if (typeof err.param === 'string') addId(err.param);
  } else if (rawText) {
    texts.push(rawText);
  }
  return { rawText, texts, safeIdentifiers, codeNum, errType };
}

function isContextOverflowText(combinedText: string, identifiers: string[]): boolean {
  if (identifiers.some((id) => /^(?:context_length_exceeded|string_above_max_length|max_tokens_exceeded)$/i.test(id))) {
    return true;
  }
  return (
    /context_length_exceeded/i.test(combinedText) ||
    /maximum context length/i.test(combinedText) ||
    /input token count exceeds the maximum/i.test(combinedText) ||
    /exceeds the maximum number of tokens/i.test(combinedText) ||
    /prompt is too long/i.test(combinedText) ||
    /input is too long/i.test(combinedText) ||
    /too many tokens/i.test(combinedText) ||
    /reduce (?:the )?length of (?:the )?messages/i.test(combinedText) ||
    /exceed(?:s|ed)? (?:the )?(?:n_ctx|context(?:[-_\s]?(?:window|length|size|limit))?|token\s*limit|configured contextwindow)/i.test(
      combinedText,
    ) ||
    /context (?:window|length|size|limit).{0,40}exceed/i.test(combinedText) ||
    /\bn_ctx\b/i.test(combinedText)
  );
}

/** Classify schema errors without returning provider text, credentials or echoed prompts. */
function toolSchemaErrorHint(body: string): string {
  const { texts } = extractErrorFields(body);
  const message = texts.join('\n');
  if (!/\b(?:schema|parameters)\b/i.test(message) || !/\b(?:invalid|rejected|not of type|must be)\b/i.test(message))
    return '';
  const bounds = [
    'minLength',
    'maxLength',
    'minItems',
    'maxItems',
    'minProperties',
    'maxProperties',
    'minContains',
    'maxContains',
  ].filter((keyword) => new RegExp(`\\b${keyword}\\b`).test(message));
  return bounds.length
    ? ` Tool schema rejected; check non-negative integer constraints (${bounds.join(', ')}).`
    : ' Tool schema rejected; check the declared parameter types and constraints.';
}

function classifyUpstreamFailure(
  rawStatus: number,
  bodyOrObj: unknown,
  options: {
    cloudCode: boolean;
    opencode: boolean;
    decision?: GoogleRateLimitDecision;
    retryAfterMs: number;
    fromStreamOrInline?: boolean;
  },
): UpstreamError {
  const fields = extractErrorFields(bodyOrObj);
  const combinedText = fields.texts.join('\n');

  if (isContextOverflowText(combinedText, fields.safeIdentifiers)) {
    return new UpstreamError(
      CONTEXT_OVERFLOW_MESSAGE,
      400,
      false,
      0,
      false,
      undefined,
      'INVALID_ARGUMENT',
      'CONTEXT_LENGTH_EXCEEDED',
    );
  }

  let status = rawStatus;
  if (options.fromStreamOrInline && rawStatus === 200) {
    if (fields.codeNum) status = fields.codeNum;
    else if (fields.errType === 'overloaded_error') status = 529;
    else if (fields.errType === 'rate_limit_error' || fields.safeIdentifiers.includes('rate_limit_exceeded')) status = 429;
    else if (fields.errType === 'authentication_error' || fields.safeIdentifiers.includes('invalid_api_key')) status = 401;
    else if (fields.errType === 'permission_error') status = 403;
    else if (fields.errType === 'not_found_error') status = 404;
    else if (fields.errType === 'invalid_request_error') status = 400;
    else status = 502;
  }

  if (status === 529 || fields.errType === 'overloaded_error') {
    return new UpstreamError(
      'Upstream model is temporarily overloaded (HTTP 503).',
      503,
      true,
      options.retryAfterMs,
      true,
      options.decision,
      'UNAVAILABLE',
      'MODEL_CAPACITY_EXHAUSTED',
    );
  }

  const hint = status === 400 || status === 422 ? toolSchemaErrorHint(typeof bodyOrObj === 'string' ? bodyOrObj : '') : '';
  const safeTag =
    fields.safeIdentifiers.length > 0 && !options.cloudCode && !options.opencode
      ? ` [${fields.safeIdentifiers.slice(0, 2).join(', ')}]`
      : '';

  if (options.cloudCode) {
    const message =
      options.decision && status === 403
        ? 'Google Cloud Code reported a rate or quota limit (HTTP 403). Respect the provider retry/reset delay; signing in again does not increase quota.'
        : describeGoogleAccessError(status).message;
    return new UpstreamError(
      `${message}${hint}`,
      status,
      !!options.decision || status === 408 || status === 429 || status >= 500,
      options.retryAfterMs,
      status !== 400 && status !== 422,
      options.decision,
    );
  }

  if (options.opencode && [401, 403].includes(status)) {
    return new UpstreamError(
      `${describeOpencodeAccessError(status, typeof bodyOrObj === 'string' ? bodyOrObj : combinedText)}${hint}`,
      status,
      false,
      options.retryAfterMs,
      true,
      options.decision,
    );
  }

  let message: string;
  if (status === 401) message = `Upstream authentication failed (HTTP 401). Check your API key.${safeTag}`;
  else if (status === 403) message = `Upstream denied access (HTTP 403). Check permissions or model access.${safeTag}`;
  else if (status === 404) message = `Upstream model or endpoint not found (HTTP 404). Check externalModelName and apiUrl.${safeTag}`;
  else if (status === 413) message = `Upstream rejected request payload as too large (HTTP 413).${safeTag}`;
  else if (status === 429) message = `Upstream rate or quota limit exceeded (HTTP 429).${safeTag}`;
  else if (status === 503) message = `Upstream service temporarily unavailable (HTTP 503).${safeTag}`;
  else if (status === 504) message = `Upstream gateway timed out (HTTP 504).${safeTag}`;
  else if (status >= 500) message = `Upstream service error (HTTP ${status}).${safeTag}`;
  else message = `Upstream returned HTTP ${status}.${hint}`;

  return new UpstreamError(
    message,
    status,
    status === 408 || status === 429 || status >= 500,
    options.retryAfterMs,
    ![400, 413, 422].includes(status),
    options.decision,
    undefined,
    status === 503 ? 'MODEL_CAPACITY_EXHAUSTED' : undefined,
  );
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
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
export function buildFallbackChain(primary: CustomModel, allModels: CustomModel[]): CustomModel[] {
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

export function resolveAttemptTimeoutMs(model: CustomModel, isThinking: boolean): number {
  return model.timeout ?? (isThinking ? 300_000 : 120_000);
}

export function isThinkingRequestModel(model: CustomModel, capabilities = detectModelCapabilities(model)): boolean {
  return (
    capabilities.isThinking ||
    (typeof model.thinkingBudget === 'number' && model.thinkingBudget > 0) ||
    hasActiveReasoningEffort(model.reasoningEffort)
  );
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function entryHasCacheControlTtl(entry: unknown): boolean {
  if (!isPlainRecord(entry)) return false;
  const cacheControl = entry.cache_control;
  return isPlainRecord(cacheControl) && cacheControl.ttl === '1h';
}

function hasAnthropicCacheControlTtl(payload: Record<string, unknown>): boolean {
  if (entryHasCacheControlTtl(payload)) return true;
  if (Array.isArray(payload.system) && payload.system.some(entryHasCacheControlTtl)) return true;
  if (Array.isArray(payload.tools) && payload.tools.some(entryHasCacheControlTtl)) return true;
  if (Array.isArray(payload.messages)) {
    for (const message of payload.messages) {
      if (entryHasCacheControlTtl(message)) return true;
      if (isPlainRecord(message) && Array.isArray(message.content) && message.content.some(entryHasCacheControlTtl)) {
        return true;
      }
    }
  }
  return false;
}

function omitCacheControl(entry: unknown): unknown {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
  const record = entry as Record<string, unknown>;
  if (!('cache_control' in record)) return entry;
  const copy = { ...record };
  delete copy.cache_control;
  return copy;
}

function stripAnthropicCacheControl(payload: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...payload };
  delete next.cache_control;
  if (Array.isArray(next.system)) {
    next.system = next.system.map(omitCacheControl);
  }
  if (Array.isArray(next.tools)) {
    next.tools = next.tools.map(omitCacheControl);
  }
  if (Array.isArray(next.messages)) {
    next.messages = next.messages.map((message) => {
      if (!message || typeof message !== 'object' || Array.isArray(message)) return message;
      const cleanedMessage = omitCacheControl(message) as Record<string, unknown>;
      if (Array.isArray(cleanedMessage.content)) {
        return { ...cleanedMessage, content: cleanedMessage.content.map(omitCacheControl) };
      }
      return cleanedMessage;
    });
  }
  return next;
}

export async function runCustomModelRequest(
  res: http.ServerResponse,
  primary: CustomModel,
  originalBody: GeminiBody,
  isStream: boolean,
  allModels: CustomModel[],
  cloudEnvelope = true,
  kind: 'request' | 'generation-test' | 'tool-test' = 'request',
  preparedSubagent?: PreparedSubagentRequestInput,
): Promise<void> {
  const resolveSubagent = (selector: string) => resolveConfiguredSubagentModel(allModels, selector)?.name;
  let prepared: PreparedSubagentRequestInput;
  try {
    prepared = preparedSubagent ?? subagentRouting.prepareRequest(originalBody, resolveSubagent, primary.name);
    originalBody = prepared.body;
    if (prepared.modelName) {
      const resolvedPrimary = resolveConfiguredSubagentModel(allModels, prepared.modelName);
      if (!resolvedPrimary) {
        throw new SubagentRoutingError('The requested subagent model is not an enabled configured custom model.', 400);
      }
      primary = resolvedPrimary;
    }
  } catch (error) {
    const routingErr =
      error instanceof SubagentRoutingError
        ? new UpstreamError(error.message, error.status, false, 0, false)
        : new UpstreamError('Invalid subagent routing request.', 400, false, 0, false);
    res.writeHead(routingErr.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(rpcErrorPayload(routingErr)));
    return;
  }
  // Resolve once before trimming/translating; retries and fallback providers
  // must preserve the primary model's choice for this compaction operation.
  const compactionEffort = isAntigravityCompactionRequest(originalBody) ? primary.compactionReasoningEffort : undefined;
  const toolSchemas = collectToolSchemas(originalBody);
  const artifactContext = collectArtifactContext(originalBody, toolSchemas);
  const controller = new AbortController();
  const { signal } = controller;
  const requestId = randomUUID();
  controllers.add(controller);
  counts.requests += 1;
  counts.active += 1;
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once('close', onClose);
  let completed = false;
  let upstreamOutput = false;
  const chain = buildFallbackChain(primary, allModels);
  const isProbe = kind !== 'request';
  const primaryRetries = isProbe ? 0 : Math.min(5, Math.max(0, primary.maxRetries ?? 3));
  const primaryAccounts =
    primary.provider === 'google-cloudcode' && !isProbe
      ? (primary.googleAccounts || []).filter((account) => account.enabled !== false).length
      : 0;
  const hasRetryOrFallback = primaryRetries > 0 || chain.length > 1 || primaryAccounts > 1;
  const baseAttemptTimeout = resolveAttemptTimeoutMs(primary, isThinkingRequestModel(primary));
  const defaultBudgetMs = hasRetryOrFallback ? Math.max(baseAttemptTimeout * 2, 240_000) : Math.max(baseAttemptTimeout, 120_000);
  const deadline = Date.now() + (primary.retryBudgetMs ?? defaultBudgetMs);
  let failure = new UpstreamError('No configured model is currently available.', 503);
  let effectiveModel = primary;
  let currentFormat: ApiFormat = resolveApiFormat(primary.provider, primary.apiFormat);
  const rawConversationId =
    getLabelCascadeId(originalBody) ??
    nonEmptyTrimmedString(originalBody.conversationId) ??
    nonEmptyTrimmedString(originalBody.sessionId);
  const diagnostic = beginDiagnosticRequest({
    model: primary.name,
    provider: primary.provider,
    stream: isStream,
    kind,
    conversationId: rawConversationId,
  });
  let lastHeaderLatencyMs: number | undefined;
  let lastTtftMs: number | undefined;
  let fallbackUsed = false;
  const subagentRouted = Boolean(prepared.modelName);

  interface ReplayObservationState {
    reasoning: string;
    outputText: string;
    outputTextBytes: number;
    outputTextOverflow: boolean;
    anthropic: SignedThoughtAccumulator;
    calls: unknown[];
    overflow: boolean;
  }

  const MAX_REPLAY_TEXT_BOUND = 256 * 1024;

  const supportsReasoningReplay = (fmt: ApiFormat): boolean =>
    fmt === 'openai' || fmt === 'openai-responses' || fmt === 'anthropic';

  const extractReplayParts = (candidate: unknown): readonly unknown[] => {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return [];
    const content: unknown = Reflect.get(candidate, 'content');
    if (!content || typeof content !== 'object' || Array.isArray(content)) return [];
    const parts: unknown = Reflect.get(content, 'parts');
    return Array.isArray(parts) ? parts : [];
  };

  const observeReplayCandidate = (candidate: unknown, state: ReplayObservationState, fmt: ApiFormat) => {
    for (const rawPart of extractReplayParts(candidate)) {
      if (state.overflow) break;
      const part = rawPart && typeof rawPart === 'object' && !Array.isArray(rawPart) ? rawPart : undefined;
      if (fmt === 'anthropic') {
        observeSignedThoughtPart(state.anthropic, rawPart);
        if (part && Reflect.get(part, 'functionCall')) state.calls.push(part);
        if (state.anthropic.overflow || state.calls.length > 128) {
          state.overflow = true;
          state.anthropic = createSignedThoughtAccumulator();
          state.calls.length = 0;
        }
        continue;
      }
      if (!part) continue;
      const text: unknown = Reflect.get(part, 'text');
      const isThought = Reflect.get(part, 'thought') === true;
      if (isThought && typeof text === 'string') {
        state.reasoning += text;
      } else if (fmt === 'openai-responses' && !state.outputTextOverflow && typeof text === 'string' && text.length > 0) {
        const chunkBytes = Buffer.byteLength(text, 'utf8');
        if (
          state.outputText.length + text.length > MAX_REPLAY_TEXT_BOUND ||
          state.outputTextBytes + chunkBytes > MAX_REPLAY_TEXT_BOUND
        ) {
          state.outputTextOverflow = true;
          state.outputText = '';
          state.outputTextBytes = 0;
        } else {
          state.outputText += text;
          state.outputTextBytes += chunkBytes;
        }
      }
      if (Reflect.get(part, 'functionCall')) state.calls.push(part);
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
      if (signal.aborted) break;
      if (Date.now() >= deadline) {
        failure = new UpstreamError('Request retry budget exhausted.', 504, false);
        break;
      }
      // Include transport configuration so editing a broken endpoint does not retain its open circuit.
      const circuitKey = JSON.stringify([model.name, model.apiUrl, model.apiFormat || model.provider]);
      const permit: CircuitPermit = circuits.acquirePermit(circuitKey, model.circuitBreaker);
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
        const opencode = !cloudCode && isOpencodeEndpoint(model.apiUrl, model.provider);
        const accountCount =
          cloudCode && !isProbe
            ? (model.googleAccounts || []).filter((account) => account.enabled !== false).length
            : 0;
        let accountSwitches = 0;
        let retryCount = 0;
        const maxIterations = retries + Math.max(0, accountCount - 1) + 1;
        let retriedWithoutStreamOptions = false;
        let retriedWithoutPromptCacheKey = false;
        let retriedWithoutAnthropicCacheControl = false;
        let retriedWithoutAnthropicBeta = false;
        let retriedWithoutCacheTtl = false;
        let retriedWithoutStopSequences = false;

        for (let iter = 0; iter < maxIterations; iter++) {
          const stateKey = randomUUID();
          const replayState: ReplayObservationState = {
            reasoning: '',
            outputText: '',
            outputTextBytes: 0,
            outputTextOverflow: false,
            anthropic: createSignedThoughtAccumulator(),
            calls: [],
            overflow: false,
          };
          let replayEncryptedItems: Record<string, unknown>[] | undefined;
          const writeCandidate = (
            candidate: unknown,
            outerMeta?: Record<string, unknown> | StreamResponseMetadata,
          ) => {
            if (signal.aborted || res.destroyed) throw new Error('Cancelled');
            prepared.context.modelName = effectiveModel.name;
            const routed = subagentRouting.rewriteCandidate(candidate, prepared.context, resolveSubagent);
            if (supportsReasoningReplay(currentFormat)) {
              observeReplayCandidate(routed, replayState, currentFormat);
            }
            const candidateObj =
              routed && typeof routed === 'object' && !Array.isArray(routed)
                ? { ...(routed as Record<string, unknown>) }
                : {};
            const metaObj = outerMeta as Record<string, unknown> | undefined;
            const outer: Record<string, unknown> = {};
            for (const key of ['usageMetadata', 'promptFeedback', 'modelVersion'] as const) {
              const lifted = metaObj?.[key] !== undefined ? metaObj[key] : candidateObj[key];
              if (lifted !== undefined) outer[key] = lifted;
              delete candidateObj[key];
            }
            if (candidateObj.content === undefined && candidateObj.finishReason === undefined) {
              candidateObj.content = { parts: [], role: 'model' };
              if (candidateObj.index === undefined) candidateObj.index = 0;
            }
            if (!res.headersSent)
              res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                'X-Accel-Buffering': 'no',
              });
            const payloadObj: Record<string, unknown> = { candidates: [candidateObj], ...outer };
            res.write(`data: ${JSON.stringify(envelope(payloadObj, cloudEnvelope))}\n\n`);
          };

          let request: http.ClientRequest | undefined;
          let upstreamRef: http.IncomingMessage | undefined;
          let accountLease: GoogleAccountLease | undefined;
          let totalTimer: ReturnType<typeof setTimeout> | undefined;
          let headerLatencyMs: number | undefined;
          let timeoutFailure: UpstreamError | undefined;
          const abort = () => request?.destroy(new Error('Cancelled'));
          try {
            if (signal.aborted) break;
            const remaining = deadline - Date.now();
            if (remaining <= 0) throw new UpstreamError('Request retry budget exhausted.', 504, false);
            effectiveModel = model;
            lastHeaderLatencyMs = undefined;
            lastTtftMs = undefined;
            diagnostic.resetUsage();
            const format = resolveApiFormat(model.provider, model.apiFormat);
            currentFormat = format;
            const externalName = model.externalModelName || model.name.replace(/^models\//, '');
            const optOutKey = compatOptOutKey(model.apiUrl, externalName);
            const userSetStreamOptions =
              model.extraBody !== undefined && Object.prototype.hasOwnProperty.call(model.extraBody, 'stream_options');
            const userSetPromptCacheKey =
              model.extraBody !== undefined && Object.prototype.hasOwnProperty.call(model.extraBody, 'prompt_cache_key');
            const shouldInjectStreamUsage =
              format === 'openai' &&
              isStream &&
              !userSetStreamOptions &&
              !retriedWithoutStreamOptions &&
              !hasCompatFieldUnsupported(streamUsageOptOut, optOutKey);
            const derivedPromptCacheKey =
              format === 'openai' &&
              !isProbe &&
              !userSetPromptCacheKey &&
              !retriedWithoutPromptCacheKey &&
              !hasCompatFieldUnsupported(promptCacheKeyOptOut, optOutKey)
                ? deriveOpenAIPromptCacheKey(originalBody, model.apiUrl, externalName)
                : undefined;
            const shouldInjectPromptCacheKey = derivedPromptCacheKey !== undefined;
            const hasConfiguredBetaList =
              format === 'anthropic' &&
              Array.isArray(model.anthropicBetas) &&
              model.anthropicBetas.some((token) => typeof token === 'string' && token.trim().length > 0);
            const modelRequestsAnthropicBeta =
              format === 'anthropic' && (hasConfiguredBetaList || model.anthropicCacheTtl === '1h');
            const skipAnthropicBeta =
              modelRequestsAnthropicBeta &&
              (retriedWithoutAnthropicBeta || hasCompatFieldUnsupported(anthropicBetaOptOut, optOutKey));
            const skipAnthropicCacheTtl =
              format === 'anthropic' &&
              model.anthropicCacheTtl === '1h' &&
              (retriedWithoutCacheTtl || hasCompatFieldUnsupported(anthropicCacheTtlOptOut, optOutKey));
            const suppressAutoCacheTtlBeta = skipAnthropicCacheTtl || retriedWithoutAnthropicCacheControl;
            const effectiveCacheTtl: registry.AnthropicCacheTtl | undefined =
              format === 'anthropic' &&
              model.anthropicCacheTtl === '1h' &&
              !skipAnthropicCacheTtl &&
              !skipAnthropicBeta
                ? '1h'
                : undefined;
            const hasAutoOrConfiguredAnthropicBeta =
              format === 'anthropic' &&
              !skipAnthropicBeta &&
              (hasConfiguredBetaList || (model.anthropicCacheTtl === '1h' && !suppressAutoCacheTtlBeta));
            let sentConfiguredAnthropicBeta = false;
            let sentAnthropicCacheTtl = false;
            let sentStopSequences = false;
            if (cloudCode) {
              const identity =
                nonBlankString(originalBody.sessionId) ??
                nonBlankString(originalBody.conversationId) ??
                getLabelCascadeId(originalBody);
              accountLease = await acquireGoogleAccount(
                model.name,
                model.googleAccounts || [],
                model.googlePool,
                identity,
                externalName.replace(/^models\//, ''),
                model.apiUrl,
              );
              if (signal.aborted) break;
            }
            let payload: Record<string, unknown>;
            let url: URL;
            let headers: registry.ProviderHeaders;
            const capabilities = detectModelCapabilities(model);
            try {
              const rawCallerMax = originalBody.generationConfig?.maxOutputTokens;
              let callerMaxOutput: number | undefined;
              if (rawCallerMax !== undefined && rawCallerMax !== null) {
                const numericCallerMax =
                  typeof rawCallerMax === 'number'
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
                ? Math.min(
                    Math.max(capabilities.maxOutputTokens, model.thinkingBudget ? model.thinkingBudget + 4096 : 0),
                    Math.max(1, Math.floor(model.contextWindow / 4)),
                  )
                : 0;
              const configuredOrDefaultMax = model.maxOutputTokens ?? defaultContextOutput;
              const outputBudget =
                callerMaxOutput !== undefined && configuredOrDefaultMax > 0
                  ? Math.min(configuredOrDefaultMax, callerMaxOutput)
                  : callerMaxOutput ?? configuredOrDefaultMax;

              // The IDE can omit thought parts when replaying completed tool calls.
              // Recover only this conversation/provider's matching turn before budgeting.
              let history = supportsReasoningReplay(format)
                ? reasoningReplayCache.restore(originalBody, model)
                : originalBody;
              if (format === 'openai-responses') {
                history = reasoningReplayCache.restoreEncryptedTurns(history, model);
              }
              // Each attempt uses its own model's prompt, so a fallback never inherits the
              // primary's. Added before trimming so the context budget counts it.
              const prompted = appendModelSystemPrompt(history, model.systemPrompt);
              // A text-only provider fails the whole request when it receives an image,
              // so strip tool-result media the model cannot use before trimming and
              // translating. Google's native format already carried nested tool media,
              // so it keeps its bytes to stay identical to the pre-fix behaviour.
              const guardedBody =
                format === 'google'
                  ? prompted
                  : omitUnsupportedToolImages(prompted, capabilities.supportsImages);
              const body = trimContext(guardedBody, model.contextWindow, outputBudget);
              const effectiveBudgetModel = outputBudget ? { ...model, maxOutputTokens: outputBudget } : model;
              const translateOptions: registry.TranslateRequestOptions | undefined =
                format === 'anthropic' && (retriedWithoutAnthropicCacheControl || effectiveCacheTtl)
                  ? {
                      ...(retriedWithoutAnthropicCacheControl ? { skipCacheControl: true } : {}),
                      ...(effectiveCacheTtl ? { cacheTtl: effectiveCacheTtl } : {}),
                    }
                  : undefined;
              payload = applyRequestOptions(
                registry.translateRequest(
                  model.provider,
                  body,
                  externalName,
                  format,
                  stateKey,
                  translateOptions,
                ) as Record<
                  string,
                  unknown
                >,
                effectiveBudgetModel,
                format,
                isStream,
                compactionEffort,
                { includeStreamUsage: shouldInjectStreamUsage, promptCacheKey: derivedPromptCacheKey },
              );
              if (format === 'anthropic' && retriedWithoutAnthropicCacheControl) {
                payload = stripAnthropicCacheControl(payload);
              }
              sentAnthropicCacheTtl =
                format === 'anthropic' && effectiveCacheTtl === '1h' && hasAnthropicCacheControlTtl(payload);
              if (format === 'anthropic' || format === 'openai') {
                const stopField = format === 'anthropic' ? 'stop_sequences' : 'stop';
                if (payload[stopField] !== undefined) {
                  if (retriedWithoutStopSequences || hasCompatFieldUnsupported(stopSequencesOptOut, optOutKey)) {
                    const withoutStop: Record<string, unknown> = { ...payload };
                    delete withoutStop[stopField];
                    payload = withoutStop;
                  } else {
                    sentStopSequences = true;
                  }
                }
              }
              if (format === 'google') {
                payload = sanitizeGoogleRequestObject(payload).value;
              }
              const target =
                cloudCode || model.rawUrl
                  ? model.apiUrl
                  : registry.getProviderUrl(
                      model.apiUrl,
                      externalName,
                      isStream,
                      registry.getTranslator(model.provider, format),
                    );
              url = new URL(target);
              if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported endpoint protocol');
              const customHeaders = model.customHeaders || {};
              for (const [key, value] of Object.entries(customHeaders)) {
                if (/^(host|content-length|connection|transfer-encoding)$/i.test(key))
                  throw new Error('Reserved HTTP header');
                if (cloudCode && /^authorization$/i.test(key))
                  throw new Error('Google pool authorization comes from the selected account');
                http.validateHeaderName(key);
                http.validateHeaderValue(key, value);
              }
              headers = registry.getProviderHeaders(
                model.provider,
                cloudCode ? '' : model.apiKey,
                format,
                model.apiUrl,
                modelRequestsAnthropicBeta
                  ? {
                      anthropicBetas: model.anthropicBetas,
                      anthropicCacheTtl: model.anthropicCacheTtl,
                      skipAnthropicBeta,
                      skipAnthropicCacheTtl: suppressAutoCacheTtlBeta,
                      existingHeaders: customHeaders,
                    }
                  : undefined,
              );
              if (headers['anthropic-beta'] !== undefined) {
                http.validateHeaderValue('anthropic-beta', headers['anthropic-beta']);
              }
              sentConfiguredAnthropicBeta =
                hasAutoOrConfiguredAnthropicBeta &&
                typeof headers['anthropic-beta'] === 'string' &&
                headers['anthropic-beta'].length > 0;
              if (accountLease) {
                url = new URL(googleAccountEndpoint(accountLease.account, model.apiUrl));
                if (accountLease.account.authMode === 'antigravity' && !accountLease.account.project)
                  throw new Error('Prepare this Antigravity account in the model manager before generating a response');
                url.pathname = `/v1internal:${isStream ? 'streamGenerateContent' : 'generateContent'}`;
                url.search = isStream ? '?alt=sse' : '';
                headers.Authorization = `Bearer ${accountLease.account.accessToken}`;
                headers['User-Agent'] = GOOGLE_CLOUD_CODE_USER_AGENT;
                const project = accountLease.account.project || model.googleProject;
                payload = { model: externalName, ...(project ? { project } : {}), request: payload };
              }
              if (opencode) {
                const identity =
                  nonBlankString(originalBody.sessionId) ??
                  nonBlankString(originalBody.conversationId) ??
                  getLabelCascadeId(originalBody);
                // Preserve conversation affinity without putting arbitrary Unicode or control characters in a header.
                headers['x-opencode-session'] = identity
                  ? createHash('sha256').update(identity).digest('hex')
                  : requestId;
              }
              if (model.gateway) {
                const identity =
                  nonBlankString(originalBody.conversationId) ??
                  nonBlankString(originalBody.sessionId) ??
                  getLabelCascadeId(originalBody);
                if (identity) {
                  // Stable across turns and safe as a header, even when callers use Unicode/control characters.
                  headers['x-antigravity-conversation-id'] = createHash('sha256').update(identity).digest('hex');
                }
              }
              for (const [key, value] of Object.entries(customHeaders)) {
                const lowerKey = key.toLowerCase();
                if (
                  lowerKey === 'anthropic-beta' &&
                  (sentConfiguredAnthropicBeta ||
                    skipAnthropicBeta ||
                    (modelRequestsAnthropicBeta && suppressAutoCacheTtlBeta))
                ) {
                  continue;
                }
                for (const existingKey of Object.keys(headers)) {
                  if (existingKey.toLowerCase() === lowerKey) delete headers[existingKey];
                }
                headers[key] = value;
              }
            } catch (error) {
              const msg = (error as Error).message || '';
              if (isContextOverflowText(msg, [])) {
                throw new UpstreamError(
                  CONTEXT_OVERFLOW_MESSAGE,
                  400,
                  false,
                  0,
                  false,
                  undefined,
                  'INVALID_ARGUMENT',
                  'CONTEXT_LENGTH_EXCEEDED',
                );
              }
              throw new UpstreamError(`Invalid model configuration: ${msg}`, 400, false, 0, false);
            }
            counts.upstreamAttempts += 1;
            const upstreamStartedAt = Date.now();
            const isThinkingModel = isThinkingRequestModel(model, capabilities);
            const defaultIdleTimeout = isThinkingModel ? 90_000 : 30_000;
            const effectiveIdleTimeout = model.idleTimeout ?? defaultIdleTimeout;
            const attemptTimeoutMs = resolveAttemptTimeoutMs(model, isThinkingModel);

            const upstream = await new Promise<http.IncomingMessage>((resolve, reject) => {
              request = (url.protocol === 'https:' ? https : http).request(
                url,
                { method: 'POST', headers, rejectUnauthorized: !model.allowUnauthorized },
                resolve,
              );
              request.once('error', reject);
              request.setTimeout(effectiveIdleTimeout, () => {
                timeoutFailure = new UpstreamError('Upstream idle timeout.', 504);
                request?.destroy(timeoutFailure);
                upstreamRef?.destroy(timeoutFailure);
              });
              totalTimer = setTimeout(
                () => {
                  timeoutFailure = new UpstreamError('Upstream request timeout.', 504);
                  request?.destroy(timeoutFailure);
                  upstreamRef?.destroy(timeoutFailure);
                },
                Math.min(attemptTimeoutMs, remaining),
              );
              signal.addEventListener('abort', abort, { once: true });
              request.end(JSON.stringify(payload));
            });
            upstreamRef = upstream;
            headerLatencyMs = Date.now() - upstreamStartedAt;
            lastHeaderLatencyMs = headerLatencyMs;
            const status = upstream.statusCode || 502;
            if (status < 200 || status >= 300) {
              const shouldReadBody =
                [400, 401, 403, 404, 413, 422, 429, 529].includes(status) || status >= 500;
              const errorBody = shouldReadBody ? await boundedErrorBody(upstream) : '';
              const errorFields = errorBody ? extractErrorFields(errorBody) : undefined;
              const isOverflowError =
                errorFields !== undefined &&
                isContextOverflowText([...errorFields.texts, errorFields.rawText].join(' '), errorFields.safeIdentifiers);
              if (
                format === 'anthropic' &&
                status === 400 &&
                !res.headersSent &&
                !upstreamOutput &&
                !isOverflowError
              ) {
                const mentionsExtendedCacheTtlBeta = errorBody
                  .toLowerCase()
                  .includes(registry.ANTHROPIC_EXTENDED_CACHE_TTL_BETA.toLowerCase());
                const mentionsCacheControlTtl = /\bcache_control(?:\.[a-z0-9_]+)*\.ttl\b/i.test(errorBody);
                if (
                  sentAnthropicCacheTtl &&
                  !retriedWithoutCacheTtl &&
                  (mentionsExtendedCacheTtlBeta || mentionsCacheControlTtl)
                ) {
                  retriedWithoutCacheTtl = true;
                  upstream.destroy();
                  iter -= 1;
                  continue;
                }
                if (
                  sentConfiguredAnthropicBeta &&
                  !retriedWithoutAnthropicBeta &&
                  /\banthropic-beta\b/i.test(errorBody)
                ) {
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
              if (
                (status === 400 || status === 422) &&
                sentStopSequences &&
                !retriedWithoutStopSequences &&
                !res.headersSent &&
                !upstreamOutput &&
                !isOverflowError &&
                isStopParameterUnsupportedError(errorBody)
              ) {
                retriedWithoutStopSequences = true;
                upstream.destroy();
                iter -= 1;
                continue;
              }
              if (
                (status === 400 || status === 422) &&
                (shouldInjectStreamUsage || shouldInjectPromptCacheKey) &&
                !res.headersSent &&
                !upstreamOutput &&
                !isOverflowError
              ) {
                const mentionsStreamOptions = /\bstream_options\b|include_usage/i.test(errorBody);
                const mentionsPromptCacheKey = /\bprompt_cache_key\b/i.test(errorBody);
                const repeatedStopRejection =
                  retriedWithoutStopSequences &&
                  !mentionsStreamOptions &&
                  !mentionsPromptCacheKey &&
                  isStopParameterUnsupportedError(errorBody);
                let strippedCompatField = false;
                if (repeatedStopRejection) {
                  strippedCompatField = false;
                } else if (shouldInjectPromptCacheKey && mentionsPromptCacheKey && !mentionsStreamOptions) {
                  retriedWithoutPromptCacheKey = true;
                  strippedCompatField = true;
                } else if (shouldInjectStreamUsage && mentionsStreamOptions && !mentionsPromptCacheKey) {
                  retriedWithoutStreamOptions = true;
                  strippedCompatField = true;
                } else if (shouldInjectStreamUsage && !(mentionsPromptCacheKey && !shouldInjectPromptCacheKey)) {
                  retriedWithoutStreamOptions = true;
                  if (shouldInjectPromptCacheKey) retriedWithoutPromptCacheKey = true;
                  strippedCompatField = true;
                } else if (
                  shouldInjectPromptCacheKey &&
                  !mentionsStreamOptions &&
                  isUnknownParameterErrorBody(errorBody)
                ) {
                  retriedWithoutPromptCacheKey = true;
                  strippedCompatField = true;
                }
                if (strippedCompatField) {
                  upstream.destroy();
                  iter -= 1;
                  continue;
                }
              }
              const decision =
                cloudCode && isGoogleQuotaFailure(status, errorBody)
                  ? classifyGoogleRateLimit(errorBody, upstream.headers['retry-after'])
                  : undefined;
              const retryAfter = resolveUpstreamRetryAfterMs(
                status,
                upstream.headers['retry-after'],
                errorBody,
                decision,
              );
              upstream.destroy();
              throw classifyUpstreamFailure(status, errorBody, {
                cloudCode,
                opencode,
                decision,
                retryAfterMs: retryAfter,
              });
            }
            if (retriedWithoutStreamOptions) {
              markCompatFieldUnsupported(streamUsageOptOut, optOutKey);
            }
            if (retriedWithoutPromptCacheKey) {
              markCompatFieldUnsupported(promptCacheKeyOptOut, optOutKey);
            }
            if (retriedWithoutAnthropicBeta) {
              markCompatFieldUnsupported(anthropicBetaOptOut, optOutKey);
            }
            if (retriedWithoutCacheTtl) {
              markCompatFieldUnsupported(anthropicCacheTtlOptOut, optOutKey);
            }
            if (retriedWithoutStopSequences) {
              markCompatFieldUnsupported(stopSequencesOptOut, optOutKey);
            }

            const createUpstreamError = (
              message: string,
              errStatus?: number,
              retryable?: boolean,
              retryAfter?: number,
              mayFallback?: boolean,
            ) => new UpstreamError(message, errStatus, retryable, retryAfter, mayFallback);
            const decoded = openDecodedStream(upstream, createUpstreamError);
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
              observeReplayCandidate: (candidate: unknown) => observeReplayCandidate(candidate, replayState, format),
              createUpstreamError,
              classifyUpstreamFailure,
              onUpstreamOutput: () => {
                upstreamOutput = true;
              },
              onFirstToken: (ttftMs: number) => {
                if (lastTtftMs === undefined) lastTtftMs = ttftMs;
              },
              onReplayEncryptedItems: (items: Record<string, unknown>[]) => {
                replayEncryptedItems = items;
              },
            };

            if (responseContentType === 'text/event-stream') {
              await consumeSseUpstream(pipelineParams);
            } else {
              await consumeJsonUpstream(pipelineParams);
            }
            // Do not retain partial, failed, cancelled, or retried output. This cache
            // outlives the per-attempt translator state, but never the proxy service.
            if (supportsReasoningReplay(format) && !replayState.overflow && !signal.aborted) {
              if (format === 'anthropic') {
                const signedParts = finalizeSignedThoughtAccumulator(replayState.anthropic);
                if (signedParts !== null) {
                  reasoningReplayCache.record(originalBody, model, [...signedParts, ...replayState.calls]);
                }
              } else if (format === 'openai-responses' && replayState.calls.length === 0) {
                if (!replayState.outputTextOverflow && replayState.outputText.trim().length > 0) {
                  reasoningReplayCache.record(
                    originalBody,
                    model,
                    [{ text: replayState.outputText }],
                    replayEncryptedItems,
                  );
                }
              } else {
                reasoningReplayCache.record(
                  originalBody,
                  model,
                  [{ text: replayState.reasoning, thought: true }, ...replayState.calls],
                  replayEncryptedItems,
                );
              }
            }
            circuits.succeed(circuitKey, permit.token);
            circuitResolved = true;
            completed = true;
            accountLease?.release({ status, latencyMs: headerLatencyMs });
            counts.succeeded += 1;
            res.end();
            return;
          } catch (error) {
            failure = signal.aborted ? asUpstreamError(error) : timeoutFailure ?? asUpstreamError(error);
            const willSwitchAccount =
              !signal.aborted &&
              !res.headersSent &&
              !upstreamOutput &&
              Boolean(accountLease) &&
              accountSwitches < accountCount - 1 &&
              [401, 403, 408, 429, 500, 502, 503, 504].includes(failure.status) &&
              Date.now() < deadline;
            const willRetryAfterBackoff =
              !signal.aborted &&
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
              if (shouldTripCircuit(failure)) circuits.fail(circuitKey, model.circuitBreaker, permit.token);
              else circuits.cancel(circuitKey, permit.token);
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
              if (totalTimer) clearTimeout(totalTimer);
              signal.removeEventListener('abort', abort);
              await delay(backoffMs, signal);
            } else {
              modelFailed = shouldTripCircuit(failure);
              break;
            }
          } finally {
            if (totalTimer) clearTimeout(totalTimer);
            signal.removeEventListener('abort', abort);
            request?.destroy();
            accountLease?.release();
            clearRequestState(stateKey);
          }
        }
        if (modelFailed) circuits.fail(circuitKey, model.circuitBreaker, permit.token);
        else circuits.cancel(circuitKey, permit.token);
        circuitResolved = true;
        if (!failure.mayFallback) break;
      } finally {
        if (!circuitResolved) circuits.cancel(circuitKey, permit.token);
      }
    }
    if (!signal.aborted && !res.writableEnded && !res.destroyed) {
      if (res.headersSent) {
        res.write(`event: error\ndata: ${JSON.stringify(rpcErrorPayload(failure))}\n\n`);
      } else {
        const headers: http.OutgoingHttpHeaders = { 'Content-Type': 'application/json' };
        if (failure.status === 429 || failure.status === 503) {
          headers['Retry-After'] = String(Math.max(1, Math.ceil((failure.retryAfter || 1000) / 1000)));
        }
        res.writeHead(failure.status, headers);
        res.write(JSON.stringify(rpcErrorPayload(failure)));
      }
      res.end();
    }
  } catch {
    if (!signal.aborted && !res.writableEnded && !res.destroyed) {
      const fallbackErr = new UpstreamError('Model request failed.', 502);
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(rpcErrorPayload(fallbackErr)));
    }
  } finally {
    res.removeListener('close', onClose);
    controllers.delete(controller);
    counts.active -= 1;
    const routeReason = fallbackUsed
      ? 'fallback'
      : subagentRouted
        ? 'subagent'
        : isProbe
          ? kind
          : 'explicit';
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
      if (signal.aborted) counts.cancelled += 1;
      else counts.failed += 1;
    }
  }
}
