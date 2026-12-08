export interface ErrorResponse {
  error: {
    message: string;
    code: string;
  };
}

export function formatErrorResponse(error: Error | string): ErrorResponse {
  const message = error instanceof Error ? error.message : String(error);
  const code = error instanceof Error ? (error as { code?: string }).code || 'INTERNAL_ERROR' : 'INTERNAL_ERROR';
  return { error: { message, code } };
}

interface WritableResponse {
  destroyed?: boolean;
  writableEnded?: boolean;
  write(data: string, encoding?: string): boolean;
}

export function safeWrite(res: WritableResponse, data: string): boolean {
  if (res.destroyed || res.writableEnded) {
    return false;
  }
  try {
    return res.write(data, 'utf-8');
  } catch {
    return false;
  }
}

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_OBJECT_KEYS.has(key);
}

export function hasForbiddenKey(obj: Record<string, unknown>): boolean {
  return Object.getOwnPropertyNames(obj).some((key) => FORBIDDEN_OBJECT_KEYS.has(key));
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.replace(/^\[|\]$/g, '').toLowerCase();
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1';
}

/** Preserve provider-specific prefixes such as /inference/v1 and /openai/v1. */
export function providerUrl(value: string): URL {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Provider URL must use HTTP(S) without embedded credentials');
  }
  url.hash = '';
  return url;
}

/** Require https: for remote endpoints; allow http: only on loopback hosts. */
export function validateProviderBaseUrl(value: string, label = 'Base URL'): URL {
  let url: URL;
  try {
    url = providerUrl(value);
  } catch {
    throw new Error(`${label} must be a valid URL without embedded credentials`);
  }
  if (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) {
    throw new Error(`${label} must use https:// for non-loopback hosts`);
  }
  return url;
}

export function openAIEndpoint(baseUrl: string, endpoint: 'models' | 'chat/completions'): string {
  const url = providerUrl(baseUrl);
  let pathname = url.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|models)$/, '');
  if (!/\/v\d+(?:beta)?(?:\/|$)/.test(pathname)) pathname += '/v1';
  url.pathname = `${pathname}/${endpoint}`;
  return url.toString();
}

/** Workers AI needs a real account path; the catalog default is only a form placeholder. */
export function workersAIBaseUrl(baseUrl: string): URL {
  const url = providerUrl(baseUrl);
  const pathname = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  if (!/^\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/v1$/i.test(pathname)) {
    throw new Error(
      'Set WORKERS_AI_BASE_URL to https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1 with your actual account ID.',
    );
  }
  url.pathname = pathname;
  return url;
}

const DEFAULT_CONTEXT_WINDOW = 128000;

const contextWindows = new Map<string, number>();
const manualOverrides = new Map<string, number>();

export function setContextWindow(model: string, tokens: number): void {
  manualOverrides.set(model, tokens);
}

export function getContextWindow(model: string): number {
  const manual = manualOverrides.get(model);
  if (manual !== undefined) return manual;
  const loaded = contextWindows.get(model);
  if (loaded !== undefined) return loaded;
  for (const [key, value] of contextWindows) {
    if (model.startsWith(key)) return value;
  }
  return DEFAULT_CONTEXT_WINDOW;
}

export function loadContextWindowsFromModels(windows: Record<string, number>): void {
  for (const [model, tokens] of Object.entries(windows)) {
    if (!manualOverrides.has(model)) {
      contextWindows.set(model, tokens);
    }
  }
}

export function clearContextWindows(): void {
  contextWindows.clear();
  manualOverrides.clear();
}
