import type * as http from 'http';
import * as zlib from 'zlib';
import type { GeminiBody } from './request-options';

export class DecompressedResponseLimitError extends Error {
  readonly code = 'ERR_DECOMPRESSED_RESPONSE_LIMIT';

  constructor(limitBytes: number) {
    super(`Decompressed response exceeded ${limitBytes} byte limit`);
    this.name = 'DecompressedResponseLimitError';
  }
}

export function decompressBuffer(
  buffer: Buffer,
  encodingHeader: string | string[] | undefined,
  maxOutputLength = 64 * 1024 * 1024,
  onError?: (error: unknown) => void,
): Buffer {
  const rawEncoding = Array.isArray(encodingHeader) ? encodingHeader.join(',') : encodingHeader || '';
  const encodings = rawEncoding
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry && entry !== 'identity')
    .reverse();
  if (encodings.length === 0) return buffer;
  try {
    let current = buffer;
    for (const enc of encodings) {
      if (enc === 'gzip' || enc === 'x-gzip') current = zlib.gunzipSync(current, { maxOutputLength });
      else if (enc === 'deflate') current = zlib.inflateSync(current, { maxOutputLength });
      else if (enc === 'br') current = zlib.brotliDecompressSync(current, { maxOutputLength });
      if (current.length > maxOutputLength) {
        throw new DecompressedResponseLimitError(maxOutputLength);
      }
    }
    return current;
  } catch (e) {
    if (
      e instanceof DecompressedResponseLimitError ||
      (e && typeof e === 'object' && 'code' in e && (e as { code?: unknown }).code === 'ERR_BUFFER_TOO_LARGE')
    ) {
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
