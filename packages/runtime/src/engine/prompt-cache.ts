import { createHash } from 'crypto';
import type { GeminiBody } from './request-options';

export const PROMPT_CACHE_KEY_DOMAIN = 'antigravity-add-model:openai-prompt-cache-key:v1';
const FALLBACK_FINGERPRINT_CHAR_LIMIT = 16_384;
const MAX_FINGERPRINT_CONTENTS = 16;
const MAX_FINGERPRINT_PARTS = 64;
const MAX_FINGERPRINT_DEPTH = 6;
const MAX_FINGERPRINT_NODES = 128;
const MAX_MEDIA_MIME_CHARS = 128;
const MAX_MEDIA_SAMPLE_CHARS = 512;

export function nonEmptyTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function nonBlankString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

export function getLabelCascadeId(body: GeminiBody): string | undefined {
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

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function entryHasCacheControlTtl(entry: unknown): boolean {
  if (!isPlainRecord(entry)) return false;
  const cacheControl = entry.cache_control;
  return isPlainRecord(cacheControl) && cacheControl.ttl === '1h';
}

export function hasAnthropicCacheControlTtl(payload: Record<string, unknown>): boolean {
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

export function stripAnthropicCacheControl(payload: Record<string, unknown>): Record<string, unknown> {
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
