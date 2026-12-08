import type * as http from 'http';
import * as zlib from 'zlib';
import type { GeminiBody } from './request-options';

export const MAX_DECOMPRESS_LAYERS = 4;

export class DecompressedResponseLimitError extends Error {
  readonly code = 'ERR_DECOMPRESSED_RESPONSE_LIMIT';

  constructor(limitBytes: number) {
    super(`Decompressed response exceeded ${limitBytes} byte limit`);
    this.name = 'DecompressedResponseLimitError';
  }
}

function parseContentEncodings(encodingHeader: string | string[] | undefined): string[] {
  const rawEncoding = Array.isArray(encodingHeader) ? encodingHeader.join(',') : encodingHeader || '';
  return rawEncoding
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry && entry !== 'identity')
    .reverse();
}

function applyDecompressionLayer(buffer: Buffer, encoding: string, maxOutputLength: number): Buffer {
  let result: Buffer;
  if (encoding === 'gzip' || encoding === 'x-gzip') {
    result = zlib.gunzipSync(buffer, { maxOutputLength });
  } else if (encoding === 'deflate') {
    result = zlib.inflateSync(buffer, { maxOutputLength });
  } else if (encoding === 'br') {
    result = zlib.brotliDecompressSync(buffer, { maxOutputLength });
  } else {
    throw new Error(`Unsupported content-encoding: ${encoding}`);
  }
  if (result.length > maxOutputLength) {
    throw new DecompressedResponseLimitError(maxOutputLength);
  }
  return result;
}

function isBufferLimitError(error: unknown): boolean {
  return (
    error instanceof DecompressedResponseLimitError ||
    Boolean(
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: unknown }).code === 'ERR_BUFFER_TOO_LARGE',
    )
  );
}

export function decodeMetadataBuffer(
  buffer: Buffer,
  encodingHeader: string | string[] | undefined,
  maxOutputLength = 8 * 1024 * 1024,
): Buffer {
  const encodings = parseContentEncodings(encodingHeader);
  if (encodings.length === 0) return buffer;
  if (encodings.length > MAX_DECOMPRESS_LAYERS) {
    throw new Error('Too many content-encoding layers');
  }
  let current = buffer;
  try {
    for (const enc of encodings) {
      current = applyDecompressionLayer(current, enc, maxOutputLength);
    }
    return current;
  } catch (e) {
    if (isBufferLimitError(e)) {
      throw new DecompressedResponseLimitError(maxOutputLength);
    }
    throw e;
  }
}

export function decompressBuffer(
  buffer: Buffer,
  encodingHeader: string | string[] | undefined,
  maxOutputLength = 64 * 1024 * 1024,
  onError?: (error: unknown) => void,
): Buffer {
  const encodings = parseContentEncodings(encodingHeader);
  if (encodings.length === 0) return buffer;
  try {
    let current = buffer;
    for (const enc of encodings) {
      if (enc === 'gzip' || enc === 'x-gzip' || enc === 'deflate' || enc === 'br') {
        current = applyDecompressionLayer(current, enc, maxOutputLength);
      }
    }
    return current;
  } catch (e) {
    if (isBufferLimitError(e)) {
      throw new DecompressedResponseLimitError(maxOutputLength);
    }
    onError?.(e);
    return buffer;
  }
}

export function fallbackEstimateTokens(body: GeminiBody): number {
  let chars = 0;
  const countParts = (parts: unknown) => {
    if (!Array.isArray(parts)) return;
    for (const part of parts) {
      if (!part || typeof part !== 'object') continue;
      const obj = part as Record<string, unknown>;
      if (typeof obj.text === 'string') chars += obj.text.length;
      else if (obj.functionCall || obj.functionResponse) chars += JSON.stringify(obj).length;
      else if (obj.inlineData) chars += 256 * 4;
    }
  };
  if (body.systemInstruction && typeof body.systemInstruction === 'object') {
    countParts((body.systemInstruction as { parts?: unknown[] }).parts);
  }
  if (Array.isArray(body.contents)) {
    for (const item of body.contents) {
      if (item && typeof item === 'object') countParts((item as { parts?: unknown[] }).parts);
    }
  }
  if (Array.isArray(body.tools) && body.tools.length > 0) chars += JSON.stringify(body.tools).length;
  return Math.max(1, Math.ceil(chars / 4));
}

export function estimateCustomModelTokens(body: GeminiBody): number {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const requestOptions = require('./request-options') as { estimateRequestTokens?: (b: GeminiBody) => number };
    if (typeof requestOptions?.estimateRequestTokens === 'function') {
      return requestOptions.estimateRequestTokens(body);
    }
  } catch {
    // Strict VM sandboxes omit ./request-options; fall back to deterministic estimate.
  }
  return fallbackEstimateTokens(body);
}

export const RPC_STATUS_BY_HTTP: Record<number, string> = {
  400: 'INVALID_ARGUMENT',
  401: 'UNAUTHENTICATED',
  403: 'PERMISSION_DENIED',
  404: 'NOT_FOUND',
  413: 'INVALID_ARGUMENT',
  429: 'RESOURCE_EXHAUSTED',
  500: 'INTERNAL',
  502: 'UNAVAILABLE',
  503: 'UNAVAILABLE',
  504: 'DEADLINE_EXCEEDED',
};

export function sendJsonErrorResponse(
  res: http.ServerResponse,
  status: number,
  message: string,
  rpcStatus?: string,
  isStopping = false,
): void {
  if (isStopping || res.destroyed || res.writableEnded || res.socket?.destroyed) return;
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      error: {
        code: status,
        status: rpcStatus || RPC_STATUS_BY_HTTP[status] || 'UNKNOWN',
        message,
      },
    }),
  );
}

const SAFE_LOG_QUERY_KEYS = new Set(['alt', 'page', 'pagesize', 'pagetoken']);

/** Strip/redact query parameter values so secrets (?key=, ?access_token=, ?token=, etc.) are never logged. */
export function sanitizeUrlForLog(rawUrl: string | undefined): string {
  if (typeof rawUrl !== 'string' || !rawUrl) return '/';
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    if (!parsed.search) return parsed.pathname;
    const parts: string[] = [];
    for (const [key, value] of parsed.searchParams.entries()) {
      const normalizedKey = key.toLowerCase();
      if (SAFE_LOG_QUERY_KEYS.has(normalizedKey)) {
        parts.push(`${key}=${value}`);
      } else {
        parts.push(`${key}=[REDACTED]`);
      }
    }
    return parts.length > 0 ? `${parsed.pathname}?${parts.join('&')}` : parsed.pathname;
  } catch {
    const hasQuery = rawUrl.includes('?');
    const base = rawUrl.split(/[?#]/, 1)[0] || '/';
    return hasQuery ? `${base}?[REDACTED]` : base;
  }
}

/** Scrub bearer tokens, API keys, and query secrets from emitted log strings. */
export function scrubSensitiveLogText(text: string): string {
  if (!text) return text;
  return text
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, '$1[REDACTED]')
    .replace(
      /(\b(?:x-api-key|x-goog-api-key|x-custgrav-token|api[-_]?key|client[-_]?secret|refresh[-_]?token|access[-_]?token)\s*[:=]\s*["']?)[^\s"',;)}&\]]+/gi,
      '$1[REDACTED]',
    )
    .replace(
      /([?&](?:key|api_key|apikey|x-goog-api-key|access_token|refresh_token|id_token|token|auth|authorization|secret|client_secret|code|password|passwd|sig|signature)=)[^&\s"'#)]+/gi,
      '$1[REDACTED]',
    )
    .replace(/\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}/g, '[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{16,}/g, '[REDACTED]')
    .replace(/\bya29\.[0-9A-Za-z._-]{16,}/g, '[REDACTED]')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, '[REDACTED]');
}

function scrubLogArgument(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return scrubSensitiveLogText(value);
  if (depth >= 4 || !value || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (value instanceof Error) {
    const scrubbedMessage = scrubSensitiveLogText(value.message || '');
    const scrubbedStack = typeof value.stack === 'string' ? scrubSensitiveLogText(value.stack) : undefined;
    if (scrubbedMessage === value.message && scrubbedStack === value.stack) return value;
    const copy = new Error(scrubbedMessage);
    copy.name = value.name;
    if (scrubbedStack !== undefined) copy.stack = scrubbedStack;
    return copy;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubLogArgument(item, depth + 1, seen));
  }
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (
      /^(?:authorization|x-api-key|x-goog-api-key|x-custgrav-token|apikey|api_key|token|access_token|refresh_token|client_secret|password|secret)$/i.test(
        key,
      )
    ) {
      output[key] = '[REDACTED]';
    } else {
      output[key] = scrubLogArgument(entry, depth + 1, seen);
    }
  }
  return output;
}

const REDACTED_LOGGERS = new WeakSet<object>();

/** Attach a single idempotent redaction hook to an electron-log instance. */
export function installLogRedactionHook(logger: unknown): boolean {
  if (!logger || typeof logger !== 'object') return false;
  if (REDACTED_LOGGERS.has(logger)) return false;
  const candidate = logger as { hooks?: unknown };
  if (!Array.isArray(candidate.hooks)) return false;
  const hooks = candidate.hooks as Array<(message: { data?: unknown[] }) => { data?: unknown[] }>;
  hooks.push((message) => {
    if (message && typeof message === 'object' && Array.isArray(message.data)) {
      message.data = message.data.map((entry) => scrubLogArgument(entry));
    }
    return message;
  });
  REDACTED_LOGGERS.add(logger);
  return true;
}
