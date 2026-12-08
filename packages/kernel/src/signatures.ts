/**
 * Pure thought-signature verification and request sanitizer shared across runtime and hub.
 */
import * as zlib from 'node:zlib';

export const PLACEHOLDER_THOUGHT_SIGNATURE = 'skip_thought_signature_validator';
export const SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES = ['agym-sig-', 'byom-sig-', 'thought_sig_'] as const;
export const MAX_SIGNATURE_DECODE_CHARS = 4096;

const MAX_GUNZIP_BYTES = 32 * 1024 * 1024;
const SIGNATURE_KEYS = ['thoughtSignature', 'thought_signature'] as const;

function startsWithSyntheticPrefix(value: string): boolean {
  return SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES.some((prefix) => value.startsWith(prefix));
}

export function isSyntheticThoughtSignature(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (startsWithSyntheticPrefix(trimmed)) return true;
  if (trimmed.length > MAX_SIGNATURE_DECODE_CHARS) return false;
  return startsWithSyntheticPrefix(Buffer.from(trimmed, 'base64').toString('utf8'));
}

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeNode(node: unknown, seen = new WeakSet<object>()): boolean {
  if (!node || typeof node !== 'object') return false;
  if (seen.has(node)) return false;
  seen.add(node);

  if (Array.isArray(node)) {
    let modified = false;
    for (const child of node) {
      if (sanitizeNode(child, seen)) modified = true;
    }
    return modified;
  }
  if (!isJsonObject(node)) return false;

  let modified = false;
  const hasFunctionCall =
    Object.prototype.hasOwnProperty.call(node, 'functionCall') ||
    Object.prototype.hasOwnProperty.call(node, 'function_call');
  for (const key of SIGNATURE_KEYS) {
    if (!isSyntheticThoughtSignature(node[key])) continue;
    if (hasFunctionCall) node[key] = PLACEHOLDER_THOUGHT_SIGNATURE;
    else delete node[key];
    modified = true;
  }
  for (const child of Object.values(node)) {
    if (sanitizeNode(child, seen)) modified = true;
  }
  return modified;
}

export function sanitizeGoogleRequestObject<T>(value: T): { value: T; modified: boolean } {
  if (!value || typeof value !== 'object') return { value, modified: false };
  const cloned = structuredClone(value);
  const modified = sanitizeNode(cloned);
  return { value: cloned, modified };
}

export function sanitizeOutgoingGoogleRequestBody(
  rawBody: Buffer,
  contentEncoding?: string,
): { body: Buffer; modified: boolean } {
  if (rawBody.length === 0) return { body: rawBody, modified: false };

  const encoding = (contentEncoding || '').trim().toLowerCase();
  let decoded = rawBody;
  if (encoding === 'gzip' || encoding === 'x-gzip') {
    try {
      decoded = zlib.gunzipSync(rawBody, { maxOutputLength: MAX_GUNZIP_BYTES });
    } catch {
      return { body: rawBody, modified: false };
    }
  }

  if (!decoded.includes('thoughtSignature') && !decoded.includes('thought_signature')) {
    return { body: rawBody, modified: false };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded.toString('utf8'));
  } catch {
    return { body: rawBody, modified: false };
  }

  if (!sanitizeNode(parsed)) return { body: rawBody, modified: false };
  return { body: Buffer.from(JSON.stringify(parsed), 'utf8'), modified: true };
}
