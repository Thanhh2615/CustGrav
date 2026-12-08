import type * as http from 'http';
import { parseBodyRetryAfterMs } from '@custgrav/kernel';
import { describeOpencodeAccessError } from '../catalog/providers';
import { GoogleAccountError } from '../fleet/google-accounts';
import type { GoogleRateLimitDecision } from '../fleet/google-pool-policy';
import { describeGoogleAccessError } from '../fleet/google-access-errors';
import { parseRetryAfter } from './request-options';
import { SubagentRoutingError } from './subagent-routing';
import { ToolArgumentValidationError } from './tool-validation';
import { decompressBoundedBuffer } from './stream-pipeline';

export function resolveUpstreamRetryAfterMs(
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

export function defaultRpcStatus(httpStatus: number): string {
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

export class UpstreamError extends Error {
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

export function rpcErrorDetails(error: UpstreamError): Record<string, unknown>[] {
  const details: Record<string, unknown>[] = [];
  if (error.errorReason) {
    details.push({
      '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
      reason: error.errorReason,
      domain: 'custgrav.local',
    });
  } else if (error.status === 429) {
    details.push({
      '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
      reason: error.googleRateLimit?.reason === 'quota-exhausted' ? 'QUOTA_EXHAUSTED' : 'RATE_LIMIT_EXCEEDED',
      domain: 'custgrav.local',
    });
  } else if (error.status === 503) {
    details.push({
      '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
      reason: 'MODEL_CAPACITY_EXHAUSTED',
      domain: 'custgrav.local',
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

export function rpcErrorPayload(error: UpstreamError): {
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

export function shouldTripCircuit(error: UpstreamError): boolean {
  return error.status === 408 || error.status === 429 || error.status >= 500;
}

export function asUpstreamError(error: unknown): UpstreamError {
  if (error instanceof SubagentRoutingError) return new UpstreamError(error.message, error.status, false, 0, false);
  if (error instanceof ToolArgumentValidationError) {
    return new UpstreamError(error.message, error.status, error.retryable, error.retryAfter, error.mayFallback);
  }
  if (error instanceof GoogleAccountError) return new UpstreamError(error.message, error.status, false);
  return error instanceof UpstreamError ? error : new UpstreamError('Upstream connection failed.');
}

/** Read only a bounded error body for classification; never expose or persist its contents. */
export async function boundedErrorBody(upstream: http.IncomingMessage): Promise<string> {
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
  return raw
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trim();
}

export const CONTEXT_OVERFLOW_MESSAGE =
  'Request exceeds the model context window: the input token count exceeds the maximum number of tokens allowed.';

export function extractErrorFields(bodyOrObj: unknown): {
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

export function isContextOverflowText(combinedText: string, identifiers: string[]): boolean {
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
export function toolSchemaErrorHint(body: string): string {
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

export function classifyUpstreamFailure(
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
    else if (fields.errType === 'rate_limit_error' || fields.safeIdentifiers.includes('rate_limit_exceeded'))
      status = 429;
    else if (fields.errType === 'authentication_error' || fields.safeIdentifiers.includes('invalid_api_key'))
      status = 401;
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

  const hint =
    status === 400 || status === 422 ? toolSchemaErrorHint(typeof bodyOrObj === 'string' ? bodyOrObj : '') : '';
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
  else if (status === 404)
    message = `Upstream model or endpoint not found (HTTP 404). Check externalModelName and apiUrl.${safeTag}`;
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
