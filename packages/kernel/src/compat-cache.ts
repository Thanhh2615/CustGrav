export const COMPAT_OPT_OUT_MAX = 256;
export const MAX_RETRY_DELAY_MS = 31 * 24 * 60 * 60 * 1000;
/** Linear-time base64 data URL matcher without nested catastrophic backtracking. */
export const DATA_URL_BASE64_PATTERN = /^data:([^;,]+)(?:;[^;,]*)*;base64,([\s\S]+)$/i;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function compatOptOutKey(apiUrl: string, externalModelName: string): string {
  return `${apiUrl}\0${externalModelName}`;
}

/**
 * Bounded LRU set for caching provider parameter opt-outs strictly after a verified 2xx retry.
 */
export class CompatOptOutCache {
  private readonly entries = new Set<string>();

  constructor(private readonly maxEntries = COMPAT_OPT_OUT_MAX) {}

  has(key: string): boolean {
    if (!this.entries.has(key)) return false;
    this.entries.delete(key);
    this.entries.add(key);
    return true;
  }

  mark(key: string): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.add(key);
    if (this.entries.size > this.maxEntries) {
      const oldest = this.entries.values().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

export function hasUnknownParameterPhrase(errorBody: string): boolean {
  return (
    /\b(?:unknown|unrecognized|unsupported|unexpected|extraneous|disallowed|forbidden)\s+(?:parameter|field|argument|property|key|input|keyword)/i.test(
      errorBody,
    ) ||
    /extra\s+(?:inputs|fields|parameters|properties)\s+(?:are\s+)?not\s+(?:permitted|allowed)/i.test(errorBody) ||
    /additional\s+properties\s+(?:are\s+)?not\s+allowed/i.test(errorBody) ||
    /unrecognized\s+request\s+argument/i.test(errorBody)
  );
}

export function isUnknownParameterErrorBody(errorBody: string): boolean {
  return /\bprompt_cache_key\b/i.test(errorBody) || hasUnknownParameterPhrase(errorBody);
}

export function isGatewayUnknownParameterErrorBody(errorBody: string): boolean {
  return (
    hasUnknownParameterPhrase(errorBody) ||
    /\b(?:unknown|unrecognized|unsupported|unexpected|extraneous|disallowed|forbidden|invalid)\s+(?:parameter|field|argument|property|key|input|keyword|option)/i.test(
      errorBody,
    ) ||
    /\bnot\s+(?:supported|permitted|allowed)\b/i.test(errorBody) ||
    /\bdoes\s+not\s+support\b/i.test(errorBody)
  );
}

export function isStopParameterUnsupportedError(errorBody: string): boolean {
  return /\b(?:stop_sequences|stop)\b/i.test(errorBody) && hasUnknownParameterPhrase(errorBody);
}

function parsePositiveSecondsToMs(raw: unknown): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return Math.min(MAX_RETRY_DELAY_MS, Math.ceil(raw * 1000));
  }
  if (typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return 0;
  const seconds = Number(trimmed);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.min(MAX_RETRY_DELAY_MS, Math.ceil(seconds * 1000));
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

export function parseRetryAfterHeaderMs(
  value: string | string[] | undefined,
  now = Date.now(),
  maxMs = 30_000,
): number {
  const raw = (Array.isArray(value) ? value[0] : value)?.trim();
  if (!raw) return 0;
  const delay = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - now;
  return Number.isFinite(delay) ? Math.max(0, Math.min(delay, maxMs)) : 0;
}
