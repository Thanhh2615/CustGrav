import { setTimeout as wait } from 'node:timers/promises';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { checkBlocked } from './blocklist.js';
import { checkRateLimit, recordRequest } from './rate-limiter.js';
import { logger } from './logger.js';
import { config } from './config.js';
import type { ProviderConfig, ProviderId } from './adapter.js';
import { createAdapter } from './adapter.js';
import type { ModelAdapter, StreamChunk } from './adapters/types.js';
import type { OpenAIMessage } from './mapper.js';
import type { ModelResolver } from './models.js';

export interface WebhookValidationOptions {
  lookup?: (hostname: string, options: { all: true }) => Promise<Array<{ address: string; family: number }>>;
}

export interface ResolvedWebhookTarget {
  url: URL;
  hostname: string;
  address: string;
  family: 4 | 6;
}

export interface PostWebhookOptions extends WebhookValidationOptions {
  timeoutMs?: number;
  requestImpl?: (options: https.RequestOptions, callback: (res: http.IncomingMessage) => void) => http.ClientRequest;
}

const NON_EMPTY_TERMINAL_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
  'MALFORMED_FUNCTION_CALL',
  'MAX_TOKENS',
]);

function isValidTerminalWithoutContent(doneChunk?: StreamChunk): boolean {
  return Boolean(
    doneChunk?.finishReason && NON_EMPTY_TERMINAL_FINISH_REASONS.has(doneChunk.finishReason.toUpperCase()),
  );
}

function isBlockedIPv4Octets(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function parseIPv6Words(raw: string): number[] | null {
  if (raw.includes('%')) return null; // Reject scoped zone IDs
  let addr = raw.toLowerCase();
  const lastColon = addr.lastIndexOf(':');
  if (lastColon >= 0 && addr.slice(lastColon + 1).includes('.')) {
    const v4Parts = addr
      .slice(lastColon + 1)
      .split('.')
      .map(Number);
    if (v4Parts.length !== 4 || v4Parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((v4Parts[0] << 8) | v4Parts[1]).toString(16);
    const lo = ((v4Parts[2] << 8) | v4Parts[3]).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const groups = part.split(':');
    const out: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const left = parsePart(halves[0]);
  const right = halves.length === 2 ? parsePart(halves[1]) : [];
  if (!left || !right) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIPAddress(address: string): boolean {
  const ip = address.trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    return isBlockedIPv4Octets(parts[0], parts[1], parts[2], parts[3]);
  }
  if (version === 6) {
    const words = parseIPv6Words(ip);
    if (!words) return true;
    const allZero = words.every((w) => w === 0);
    if (allZero) return true; // ::
    if (words.slice(0, 7).every((w) => w === 0) && words[7] === 1) return true; // ::1
    // IPv4-mapped (::ffff:0:0/96) or IPv4-compatible (::/96)
    if (words.slice(0, 5).every((w) => w === 0) && (words[5] === 0xffff || words[5] === 0)) {
      return isBlockedIPv4Octets(words[6] >> 8, words[6] & 0xff, words[7] >> 8, words[7] & 0xff);
    }
    // NAT64 well-known prefix 64:ff9b::/96
    if (words[0] === 0x0064 && words[1] === 0xff9b && words.slice(2, 6).every((w) => w === 0)) {
      return isBlockedIPv4Octets(words[6] >> 8, words[6] & 0xff, words[7] >> 8, words[7] & 0xff);
    }
    // 6to4 prefix 2002::/16
    if (words[0] === 0x2002) {
      return isBlockedIPv4Octets(words[1] >> 8, words[1] & 0xff, words[2] >> 8, words[2] & 0xff);
    }
    if ((words[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((words[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((words[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
    if ((words[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (words[0] === 0x2001 && words[1] === 0x0db8) return true; // documentation
    return false;
  }
  return true;
}

/** Resolve and validate a failover webhook URL against SSRF, pinning the verified IP address. */
export async function resolveValidatedWebhook(
  rawUrl: string,
  options: WebhookValidationOptions = {},
): Promise<ResolvedWebhookTarget> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid webhook URL');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Webhook URL must not include embedded credentials');
  }
  const allowlist = (process.env.AG_GATEWAY_WEBHOOK_ALLOWLIST || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const hostLower = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const isAllowlistedHost = allowlist.includes(hostLower);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isAllowlistedHost)) {
    throw new Error('Webhook URL must use https://');
  }
  if (!hostLower || hostLower === 'localhost' || hostLower.endsWith('.localhost')) {
    if (!isAllowlistedHost) throw new Error('Webhook URL cannot target localhost or loopback');
  }
  const ipVersion = net.isIP(hostLower);
  if (ipVersion) {
    if (!isAllowlistedHost && isBlockedIPAddress(hostLower)) {
      throw new Error('Webhook URL cannot target a private, loopback, or link-local IP address');
    }
    return { url: parsed, hostname: hostLower, address: hostLower, family: ipVersion === 6 ? 6 : 4 };
  }
  const lookupFn = options.lookup ?? ((h: string, opts: { all: true }) => dns.lookup(h, opts));
  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupFn(hostLower, { all: true });
  } catch {
    throw new Error('Webhook hostname could not be resolved');
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('Webhook hostname did not resolve to any address');
  }
  if (!isAllowlistedHost) {
    for (const record of records) {
      if (isBlockedIPAddress(record.address)) {
        throw new Error('Webhook URL resolves to a blocked private, loopback, or link-local address');
      }
    }
  }
  const pinned = records[0];
  const pinnedFamily: 4 | 6 = pinned.family === 6 || net.isIP(pinned.address) === 6 ? 6 : 4;
  return { url: parsed, hostname: hostLower, address: pinned.address, family: pinnedFamily };
}

/** Validate a failover webhook URL against SSRF (HTTPS-only + DNS/IP private-network blocklist). */
export async function validateWebhookUrl(rawUrl: string, options: WebhookValidationOptions = {}): Promise<URL> {
  const resolved = await resolveValidatedWebhook(rawUrl, options);
  return resolved.url;
}

/** POST JSON to a validated webhook URL pinned strictly to its pre-validated IP (prevents DNS rebinding & redirects). */
export async function postValidatedWebhook(
  rawUrl: string,
  payload: string,
  options: PostWebhookOptions = {},
): Promise<{ ok: boolean; status: number }> {
  const timeoutMs = Math.max(1, options.timeoutMs ?? 5000);
  const deadline = Date.now() + timeoutMs;
  const resolved = await new Promise<Awaited<ReturnType<typeof resolveValidatedWebhook>>>((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      reject(new Error('Webhook request timed out'));
    }, timeoutMs);
    timer.unref?.();
    resolveValidatedWebhook(rawUrl, options).then(
      (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) {
    throw new Error('Webhook request timed out');
  }
  const isHttps = resolved.url.protocol === 'https:';
  const defaultPort = isHttps ? 443 : 80;
  const port = resolved.url.port ? Number(resolved.url.port) : defaultPort;
  const pinnedLookup = ((_host: string, opts: any, cb?: any) => {
    const callback = typeof opts === 'function' ? opts : cb;
    if (typeof opts === 'object' && opts?.all) {
      callback(null, [{ address: resolved.address, family: resolved.family }]);
    } else {
      callback(null, resolved.address, resolved.family);
    }
  }) as any;
  const requestOptions: https.RequestOptions = {
    protocol: resolved.url.protocol,
    hostname: resolved.hostname,
    port,
    path: `${resolved.url.pathname}${resolved.url.search}`,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(payload),
      host: resolved.url.host,
    },
    lookup: pinnedLookup,
    ...(isHttps && !net.isIP(resolved.hostname) ? { servername: resolved.hostname } : {}),
  };
  const doRequest = options.requestImpl ?? (isHttps ? https.request : http.request);
  return await new Promise<{ ok: boolean; status: number }>((resolve, reject) => {
    let settled = false;
    let activeRes: http.IncomingMessage | undefined;
    let totalTimer: NodeJS.Timeout | undefined;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (totalTimer) clearTimeout(totalTimer);
      fn();
    };
    const req = doRequest(requestOptions, (res) => {
      activeRes = res;
      const status = res.statusCode ?? 0;
      res.resume();
      if (status >= 300 && status < 400) {
        req.destroy();
        finish(() => reject(new Error(`Webhook redirects are not allowed (HTTP ${status})`)));
        return;
      }
      res.on('end', () => finish(() => resolve({ ok: status >= 200 && status < 300, status })));
      res.on('error', (err) => finish(() => reject(err)));
    });
    const abortOnTimeout = () => {
      const timeoutErr = new Error('Webhook request timed out');
      activeRes?.destroy(timeoutErr);
      req.destroy(timeoutErr);
      finish(() => reject(timeoutErr));
    };
    totalTimer = setTimeout(abortOnTimeout, remainingMs);
    totalTimer.unref?.();
    req.setTimeout(remainingMs, abortOnTimeout);
    req.on('error', (err) => finish(() => reject(err)));
    req.write(payload);
    req.end();
  });
}

function fireFailoverWebhook(provider: string, model: string, error: string, status: string): void {
  const url = config.failoverWebhookUrl;
  if (!url) return;
  const body = JSON.stringify({
    event: 'failover',
    provider,
    model,
    error,
    status,
    timestamp: new Date().toISOString(),
  });
  void postValidatedWebhook(url, body).catch(() => {});
}

export interface RouterOptions {
  retries: number;
  backoffMs: number;
}

const DEFAULT_OPTIONS: RouterOptions = { retries: 10, backoffMs: 1000 };

export type BlockScope = 'global' | 'provider' | 'none';
type BlockChecker = (
  providers: string | string[],
  model: string,
  content?: string,
) => { blocked: boolean; reason?: string };

/**
 * Content and model/alias blocks apply to every provider and must abort the
 * request. A provider-only block is a routing hint: fail over to the next
 * provider instead of failing the whole request.
 */
export function classifyBlockScope(
  providerId: string,
  model: string,
  content?: string,
  check: BlockChecker = checkBlocked,
): BlockScope {
  if (!check(providerId, model, content).blocked) return 'none';
  return check([], model, content).blocked ? 'global' : 'provider';
}

type RateLimitChecker = (provider?: string) => { allowed: boolean; retryAfter: number };

/** A global rate limit stops routing; a per-provider limit only skips that provider. */
export function classifyRateLimitScope(
  providerId: string,
  globalCheck: RateLimitChecker = checkRateLimit,
  providerCheck: RateLimitChecker = checkRateLimit,
): 'global' | 'provider' | 'none' {
  if (!globalCheck().allowed) return 'global';
  if (!providerCheck(providerId).allowed) return 'provider';
  return 'none';
}

export type ProviderErrorClass = 'retry' | 'failover';

// Matched first: these are always worth backing off and retrying.
const RETRYABLE_PATTERNS = [
  /429/,
  /rate_limit/i,
  /413/,
  /Request too large/i,
  /API error 5\d\d/,
  /timeout/i,
  /timed out/i,
  /fetch failed/i,
  /ECONN/i,
  /socket hang up/i,
  /Too Many Requests/,
];

// Only reached when nothing retryable matched: the same request can never
// succeed, so fail over immediately instead of burning latency/quota/money.
const DETERMINISTIC_PATTERNS = [
  /API error 400/,
  /API error 401/,
  /API error 403/,
  /API error 404/,
  /API error 410/,
  /which this proxy does not support/,
  /FreeUsageLimitError/,
];

/**
 * Classify a provider failure as retryable (429/5xx/network — back off and
 * retry) or deterministic (400/401/403/404/410 … — fail over without retrying).
 */
export function classifyProviderError(message: string): ProviderErrorClass {
  const msg = message || '';
  if (RETRYABLE_PATTERNS.some((r) => r.test(msg))) return 'retry';
  if (DETERMINISTIC_PATTERNS.some((r) => r.test(msg))) return 'failover';
  return 'retry';
}

/** Account/billing failures need human action in the provider console. */
export function isAccountFailure(message: string): boolean {
  return /CreditsError|Insufficient balance|billing|RegionError|DataPolicyError|opt in/i.test(message || '');
}

export class Router {
  private adapters = new Map<string, ModelAdapter>();
  private options: RouterOptions;
  private modelResolver: ModelResolver;

  constructor(providers: ProviderConfig[], modelResolver: ModelResolver, options?: Partial<RouterOptions>) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.modelResolver = modelResolver;
    this.addProviders(providers);
  }

  private addProviders(providers: ProviderConfig[]): void {
    for (const cfg of providers) {
      if (cfg.enabled) {
        this.adapters.set(cfg.id, createAdapter(cfg));
      }
    }
  }

  updateProviders(providers: ProviderConfig[], options?: Partial<RouterOptions>): void {
    this.adapters.clear();
    this.addProviders(providers);
    if (options) this.options = { ...this.options, ...options };
  }

  async *execute(
    providerIds: ProviderId[],
    model: string,
    messages: OpenAIMessage[],
    tools?: Record<string, unknown>,
    config?: Record<string, unknown>,
    signal?: AbortSignal,
    system?: string,
  ): AsyncGenerator<StreamChunk & { provider?: string; resolvedModel?: string }> {
    // Create server-side timeout signal
    const timeoutMs = (config?.requestTimeoutMs as number) || 300000; // 5 minutes default
    const timeoutController = new AbortController();
    const timeoutId = setTimeout(() => timeoutController.abort(), timeoutMs);

    // Combine with client abort signal
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutController.signal]) : timeoutController.signal;

    try {
      // Determine candidate providers based on routing mode
      let candidates: ProviderId[];
      const routingMode = this.modelResolver.routingMode;

      if (routingMode === 'per-model-per-provider') {
        const modelProviders = this.modelResolver.getProvidersForModel(model);
        if (modelProviders && modelProviders.length > 0) {
          candidates = [modelProviders[0] as ProviderId];
        } else {
          // No per-model config — use default provider if available,
          // otherwise fall through to the full priority chain
          if (this.modelResolver.defaultProvider) {
            candidates = [this.modelResolver.defaultProvider];
          } else {
            candidates = providerIds;
          }
        }
      } else {
        candidates = providerIds;
      }

      if (candidates.length === 0) {
        logger.warn(`[router] No providers available for model: ${model}`);
        yield {
          type: 'error',
          content: `No providers available for model: ${model}`,
          provider: '',
          resolvedModel: model,
        };
        return;
      }

      logger.info(`[router] Mode: ${routingMode} | Candidates: ${candidates.join(' → ')} → ${model}`);

      // First pass: try the explicit/configured provider list.
      // When multiple providers are candidates, cap per-provider retries low (2) so we
      // don't burn 11 attempts × 50s backoff on a single broken provider when a
      // working one is next in line.
      const perProviderRetries = candidates.length > 1 ? Math.min(2, this.options.retries) : this.options.retries;
      const tried = new Set<string>();
      let lastError: string | null = null;
      for (const providerId of candidates) {
        tried.add(providerId);
        const adapter = this.adapters.get(providerId);
        if (!adapter) {
          logger.debug(`[router] Skipping disabled provider: ${providerId}`);
          continue;
        }

        // Model fallback: try fallback models for this provider before moving to next
        const fallbackModels = this.modelResolver.getFallbackModels(model, providerId);
        let providerFullyFailed = false;

        for (let modelIdx = 0; modelIdx < fallbackModels.length; modelIdx++) {
          const candidateModel = fallbackModels[modelIdx];
          let resolvedModel = candidateModel;

          // Only run the complex resolution when using the primary (first) model.
          // Fallback models are already provider-specific strings from the config.
          if (modelIdx === 0) {
            const primaryResolved = this.modelResolver.resolve(model, providerId);
            if (primaryResolved && primaryResolved !== model) {
              resolvedModel = primaryResolved;
            } else {
              const providerMap = this.modelResolver.getProviderMap();
              const short = model.replace(/^models\//, '');
              const explicitMapping = providerMap[model]?.[providerId] || providerMap[short]?.[providerId];
              if (explicitMapping) {
                resolvedModel = Array.isArray(explicitMapping) ? explicitMapping[0] : explicitMapping;
              } else {
                let parentKey: string | null = null;
                for (const key of Object.keys(providerMap)) {
                  if (key === 'default' || key === short) continue;
                  if (short.startsWith(key + '-') || key.startsWith(short + '-')) {
                    parentKey = key;
                    break;
                  }
                }
                const parentMapping = parentKey ? providerMap[parentKey]?.[providerId] : undefined;
                if (parentMapping) {
                  resolvedModel = Array.isArray(parentMapping) ? parentMapping[0] : parentMapping;
                } else {
                  const providerDefault = this.modelResolver.getDefaultModel(providerId);
                  if (providerDefault) {
                    resolvedModel = providerDefault;
                  } else if (this.modelResolver.defaultModel) {
                    resolvedModel = this.modelResolver.defaultModel;
                  }
                }
              }
            }
          }

          const isFallbackModel = modelIdx > 0;
          if (isFallbackModel) {
            logger.info(
              `[router] ${providerId} trying fallback model ${modelIdx + 1}/${fallbackModels.length}: ${resolvedModel}`,
            );
          } else {
            logger.info(`[router] Trying ${providerId} → ${resolvedModel} (from ${model})`);
          }

          let hasStreamedData = false;

          for (let attempt = 0; attempt <= perProviderRetries; attempt++) {
            yield {
              type: 'attempt',
              provider: providerId,
              resolvedModel,
              attempt: attempt + 1,
              status: attempt === 0 ? 'trying' : 'retrying',
              ...(isFallbackModel ? { modelFallback: true } : {}),
            };
            try {
              const content = JSON.stringify(messages);
              const blocked = checkBlocked(providerId, resolvedModel, content);
              if (blocked.blocked) {
                if (classifyBlockScope(providerId, resolvedModel, content) === 'global') {
                  throw Object.assign(new Error(blocked.reason), { status: 403 });
                }
                const reason = blocked.reason || 'Provider blocked';
                logger.warn(`[router] ${providerId} blocked by provider policy — failing over: ${reason}`);
                fireFailoverWebhook(providerId, resolvedModel, reason, 'failover');
                yield {
                  type: 'attempt',
                  provider: providerId,
                  resolvedModel,
                  attempt: attempt + 1,
                  status: 'failover',
                  ...(isFallbackModel ? { modelFallback: true } : {}),
                };
                lastError = reason;
                providerFullyFailed = true;
                break;
              }
              const rateScope = classifyRateLimitScope(providerId);
              if (rateScope === 'global')
                throw Object.assign(new Error('Gateway rate limit exceeded'), { status: 429 });
              if (rateScope === 'provider') {
                const reason = 'Gateway provider rate limit exceeded';
                logger.warn(`[router] ${providerId} ${reason} — failing over`);
                fireFailoverWebhook(providerId, resolvedModel, reason, 'failover');
                yield {
                  type: 'attempt',
                  provider: providerId,
                  resolvedModel,
                  attempt: attempt + 1,
                  status: 'failover',
                  ...(isFallbackModel ? { modelFallback: true } : {}),
                };
                lastError = reason;
                providerFullyFailed = true;
                break;
              }
              recordRequest(providerId);
              const gen = adapter.stream(resolvedModel, messages, tools, config, combinedSignal, system);
              let pendingDone: StreamChunk | undefined;
              for await (const chunk of gen) {
                if (chunk.type === 'error') throw new Error(chunk.content || 'provider error');
                if (chunk.type === 'done') {
                  pendingDone = chunk;
                  continue;
                }
                if (
                  (chunk.type === 'text' && chunk.content) ||
                  (chunk.type === 'thought' && (chunk.content || chunk.thoughtSignature || chunk.redactedThinking)) ||
                  chunk.type === 'tool-call'
                )
                  hasStreamedData = true;
                yield { ...chunk, provider: providerId, resolvedModel };
              }
              if (!hasStreamedData && !isValidTerminalWithoutContent(pendingDone))
                throw new Error('Provider returned an empty completion');
              if (pendingDone) yield { ...pendingDone, provider: providerId, resolvedModel };
              logger.info(`[router] ${providerId} succeeded with ${resolvedModel}`);
              return;
            } catch (err: any) {
              if (combinedSignal.aborted || err.status === 403 || err.status === 429) throw err;

              // Mid-stream failure prevents retrying the same model (would duplicate content)
              if (hasStreamedData) {
                throw err;
              }

              // Deterministic failures (400/401/403/404/410 …) can never succeed
              // on retry. Account-wide failures skip the provider's remaining
              // models too; model-specific ones advance to the next fallback model.
              if (classifyProviderError(err.message) === 'failover') {
                if (isAccountFailure(err.message)) {
                  logger.error(
                    `[router] ${providerId} account/billing failure (check console billing or usage limits) — failing over without retry: ${err.message}`,
                  );
                  providerFullyFailed = true;
                } else {
                  logger.warn(
                    `[router] ${providerId} model ${resolvedModel} deterministic failure — failing over without retry: ${err.message}`,
                  );
                }
                fireFailoverWebhook(providerId, resolvedModel, err.message, 'failover');
                yield {
                  type: 'attempt',
                  provider: providerId,
                  resolvedModel,
                  attempt: attempt + 1,
                  status: 'failover',
                  ...(isFallbackModel ? { modelFallback: true } : {}),
                };
                lastError = err.message;
                break;
              }

              const isLastAttempt = attempt >= perProviderRetries;
              const isLastFallbackModel = modelIdx === fallbackModels.length - 1;
              const isLastProvider = candidates.indexOf(providerId) === candidates.length - 1;

              if (isLastAttempt && isLastFallbackModel && isLastProvider) {
                lastError = err.message;
                providerFullyFailed = true;
                break;
              }

              if (!isLastAttempt) {
                const isRateLimit =
                  err.message.includes('429') ||
                  err.message.includes('rate_limit') ||
                  err.message.includes('413') ||
                  err.message.includes('Request too large');
                const waitMs = isRateLimit
                  ? Math.min(10000 * Math.pow(2, attempt), 60000)
                  : this.options.backoffMs * Math.pow(2, attempt);
                logger.warn(
                  `[router] ${providerId} ${resolvedModel} attempt ${attempt + 1}/${perProviderRetries + 1} failed, retry in ${waitMs}ms: ${err.message}`,
                );
                await wait(waitMs, undefined, { signal: combinedSignal });
              } else {
                logger.warn(`[router] ${providerId} model ${resolvedModel} exhausted: ${err.message}`);
                fireFailoverWebhook(providerId, resolvedModel, err.message, 'failover');
                yield {
                  type: 'attempt',
                  provider: providerId,
                  resolvedModel,
                  attempt: attempt + 1,
                  status: 'failover',
                  ...(isFallbackModel ? { modelFallback: true } : {}),
                };
                lastError = err.message;
              }
            }
          }

          if (providerFullyFailed) break;
        }
      }

      // Second pass (A6): the first-pass candidate failed.
      // Fall back to remaining providers in the priority chain (excluding ones we already tried).
      //
      // In per-model-per-provider mode with no per-model config, `tried` contains
      // just the default provider, so `fallback` becomes the rest of the priority chain.
      // If you want to disable the global fallback (strict whitelist), set
      // DISABLE_GLOBAL_FALLBACK=1 in the environment.
      const disableGlobalFallback =
        process.env.DISABLE_GLOBAL_FALLBACK === '1' || process.env.DISABLE_GLOBAL_FALLBACK?.toLowerCase() === 'true';
      const fallback = disableGlobalFallback ? [] : providerIds.filter((id) => !tried.has(id) && this.adapters.has(id));
      if (fallback.length > 0) {
        logger.warn(
          `[router] All explicit providers failed for ${model} — falling back to: ${fallback.join(' → ')} (last error: ${lastError})`,
        );
        const fallbackRetries = Math.min(2, this.options.retries);
        for (const providerId of fallback) {
          tried.add(providerId);
          const adapter = this.adapters.get(providerId);
          if (!adapter) continue;

          // Model fallback in the global fallback pass too
          const fallbackModels = this.modelResolver.getFallbackModels(model, providerId);
          let providerFullyFailed = false;

          for (let modelIdx = 0; modelIdx < fallbackModels.length; modelIdx++) {
            const candidateModel = fallbackModels[modelIdx];
            let resolvedModel = candidateModel;

            if (modelIdx === 0) {
              const primaryResolved = this.modelResolver.resolve(model, providerId);
              if (primaryResolved && primaryResolved !== model) {
                resolvedModel = primaryResolved;
              } else {
                const providerMap = this.modelResolver.getProviderMap();
                const short = model.replace(/^models\//, '');
                const explicitMapping = providerMap[model]?.[providerId] || providerMap[short]?.[providerId];
                if (explicitMapping) {
                  resolvedModel = Array.isArray(explicitMapping) ? explicitMapping[0] : explicitMapping;
                } else {
                  let parentKey: string | null = null;
                  for (const key of Object.keys(providerMap)) {
                    if (key === 'default' || key === short) continue;
                    if (short.startsWith(key + '-') || short.startsWith(key)) {
                      parentKey = key;
                      break;
                    }
                  }
                  if (!parentKey) {
                    for (const key of Object.keys(providerMap)) {
                      if (key === 'default' || key === short) continue;
                      if (key.startsWith(short + '-') || key.startsWith(short)) {
                        parentKey = key;
                        break;
                      }
                    }
                  }
                  const parentMapping = parentKey ? providerMap[parentKey]?.[providerId] : undefined;
                  if (parentMapping) {
                    resolvedModel = Array.isArray(parentMapping) ? parentMapping[0] : parentMapping;
                  } else {
                    const providerDefault = this.modelResolver.getDefaultModel(providerId);
                    if (providerDefault) {
                      resolvedModel = providerDefault;
                    } else if (this.modelResolver.defaultModel) {
                      resolvedModel = this.modelResolver.defaultModel;
                    }
                  }
                }
              }
            }

            const isFallbackModel = modelIdx > 0;
            if (isFallbackModel) {
              logger.info(
                `[router] ${providerId} (fallback) trying model ${modelIdx + 1}/${fallbackModels.length}: ${resolvedModel}`,
              );
            } else {
              logger.info(`[router] Fallback trying ${providerId} → ${resolvedModel} (from ${model})`);
            }

            for (let attempt = 0; attempt <= fallbackRetries; attempt++) {
              yield {
                type: 'attempt',
                provider: providerId,
                resolvedModel,
                attempt: attempt + 1,
                status: attempt === 0 ? 'trying' : 'retrying',
                fallback: true,
                ...(isFallbackModel ? { modelFallback: true } : {}),
              };
              let hasStreamedData = false;
              try {
                const content = JSON.stringify(messages);
                const blocked = checkBlocked(providerId, resolvedModel, content);
                if (blocked.blocked) {
                  if (classifyBlockScope(providerId, resolvedModel, content) === 'global') {
                    throw Object.assign(new Error(blocked.reason), { status: 403 });
                  }
                  const reason = blocked.reason || 'Provider blocked';
                  logger.warn(`[router] ${providerId} blocked by provider policy — failing over: ${reason}`);
                  fireFailoverWebhook(providerId, resolvedModel, reason, 'failover');
                  yield {
                    type: 'attempt',
                    provider: providerId,
                    resolvedModel,
                    attempt: attempt + 1,
                    status: 'failover',
                    fallback: true,
                    ...(isFallbackModel ? { modelFallback: true } : {}),
                  };
                  lastError = reason;
                  providerFullyFailed = true;
                  break;
                }
                const rateScope = classifyRateLimitScope(providerId);
                if (rateScope === 'global')
                  throw Object.assign(new Error('Gateway rate limit exceeded'), { status: 429 });
                if (rateScope === 'provider') {
                  const reason = 'Gateway provider rate limit exceeded';
                  logger.warn(`[router] ${providerId} ${reason} (fallback) — failing over`);
                  fireFailoverWebhook(providerId, resolvedModel, reason, 'failover');
                  yield {
                    type: 'attempt',
                    provider: providerId,
                    resolvedModel,
                    attempt: attempt + 1,
                    status: 'failover',
                    fallback: true,
                    ...(isFallbackModel ? { modelFallback: true } : {}),
                  };
                  lastError = reason;
                  providerFullyFailed = true;
                  break;
                }
                recordRequest(providerId);
                const gen = adapter.stream(resolvedModel, messages, tools, config, combinedSignal, system);
                let pendingDone: StreamChunk | undefined;
                for await (const chunk of gen) {
                  if (chunk.type === 'error') throw new Error(chunk.content || 'provider error');
                  if (chunk.type === 'done') {
                    pendingDone = chunk;
                    continue;
                  }
                  if (
                    (chunk.type === 'text' && chunk.content) ||
                    (chunk.type === 'thought' && (chunk.content || chunk.thoughtSignature || chunk.redactedThinking)) ||
                    chunk.type === 'tool-call'
                  )
                    hasStreamedData = true;
                  yield { ...chunk, provider: providerId, resolvedModel };
                }
                if (!hasStreamedData && !isValidTerminalWithoutContent(pendingDone))
                  throw new Error('Provider returned an empty completion');
                if (pendingDone) yield { ...pendingDone, provider: providerId, resolvedModel };
                logger.info(`[router] ${providerId} succeeded with ${resolvedModel} (fallback)`);
                return;
              } catch (err: any) {
                if (combinedSignal.aborted || err.status === 403 || err.status === 429) throw err;
                if (hasStreamedData) {
                  throw err;
                }
                // Deterministic failures never succeed on retry — advance to the
                // next fallback model (or provider). Account-wide failures skip
                // the provider's remaining models too.
                if (classifyProviderError(err.message) === 'failover') {
                  if (isAccountFailure(err.message)) {
                    logger.error(
                      `[router] ${providerId} (fallback) account/billing failure (check console billing or usage limits) — trying next without retry: ${err.message}`,
                    );
                    providerFullyFailed = true;
                  } else {
                    logger.warn(
                      `[router] ${providerId} model ${resolvedModel} (fallback) deterministic failure — trying next without retry: ${err.message}`,
                    );
                  }
                  fireFailoverWebhook(providerId, resolvedModel, err.message, 'failover');
                  yield {
                    type: 'attempt',
                    provider: providerId,
                    resolvedModel,
                    attempt: attempt + 1,
                    status: 'failover',
                    fallback: true,
                    ...(isFallbackModel ? { modelFallback: true } : {}),
                  };
                  lastError = err.message;
                  break;
                }
                const isLastAttempt = attempt >= fallbackRetries;
                const isLastFallbackModel = modelIdx === fallbackModels.length - 1;
                const isLastFallbackProvider = fallback.indexOf(providerId) === fallback.length - 1;

                if (isLastAttempt && isLastFallbackModel && isLastFallbackProvider) {
                  logger.error(`[router] All providers (including fallback) exhausted for ${model}`);
                  fireFailoverWebhook(providerId, resolvedModel, err.message, 'failed');
                  yield {
                    type: 'attempt',
                    provider: providerId,
                    resolvedModel,
                    attempt: attempt + 1,
                    status: 'failed',
                    fallback: true,
                  };
                  yield {
                    type: 'error',
                    content: `All providers failed: ${err.message}`,
                    provider: providerId,
                    resolvedModel,
                  };
                  return;
                }
                if (!isLastAttempt) {
                  const isRateLimit =
                    err.message.includes('429') ||
                    err.message.includes('rate_limit') ||
                    err.message.includes('413') ||
                    err.message.includes('Request too large');
                  const waitMs = isRateLimit
                    ? Math.min(10000 * Math.pow(2, attempt), 60000)
                    : this.options.backoffMs * Math.pow(2, attempt);
                  logger.warn(
                    `[router] ${providerId} ${resolvedModel} (fallback) attempt ${attempt + 1}/${fallbackRetries + 1} failed, retry in ${waitMs}ms: ${err.message}`,
                  );
                  await wait(waitMs, undefined, { signal: combinedSignal });
                } else {
                  logger.warn(`[router] ${providerId} model ${resolvedModel} (fallback) exhausted: ${err.message}`);
                  fireFailoverWebhook(providerId, resolvedModel, err.message, 'failover');
                  yield {
                    type: 'attempt',
                    provider: providerId,
                    resolvedModel,
                    attempt: attempt + 1,
                    status: 'failover',
                    fallback: true,
                  };
                  lastError = err.message;
                }
              }
            }

            if (providerFullyFailed) break;
          }
        }
      }

      yield { type: 'error', content: `All providers failed: ${lastError || 'unknown'}` };
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

export type { ProviderId, ProviderConfig } from './adapter.js';
