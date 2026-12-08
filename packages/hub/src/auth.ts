import crypto from 'crypto';
import { config } from './config.js';
import { logger } from './logger.js';
import { DEFAULT_PROVIDER_CONFIGS } from './adapter.js';

function getMissingApiKeyVars(): string[] {
  const missing: string[] = [];
  for (const [id, def] of Object.entries(DEFAULT_PROVIDER_CONFIGS)) {
    if (id === 'ollama' || id === 'vllm' || id === 'lmstudio') continue;
    if (!def.envKey) continue;
    const cfg = config.providers.find((p) => p.id === id);
    const hasKey = !!(cfg && cfg.apiKey) || !!process.env[def.envKey];
    if (!hasKey) missing.push(def.envKey);
  }
  return missing;
}

export function validateApiKey(): boolean {
  if (config.isConfigured) return true;
  const missing = getMissingApiKeyVars();
  if (missing.length === 0) {
    logger.error('No provider is configured. Add at least one API key in .env or via the dashboard.');
  } else {
    const shown = missing.slice(0, 3).join(', ');
    const more = missing.length > 3 ? ` (and ${missing.length - 3} more)` : '';
    logger.error(`No provider API key configured. Set one of: ${shown}${more}`);
  }
  return false;
}

export interface Session {
  token: string;
  username: string;
  createdAt: number;
  expiresAt: number;
}

const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_SESSIONS = 1000;
const SESSIONS = new Map<string, Session>();

const AUTH_RATE_LIMIT_MAX_FAILURES = 10;
const AUTH_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const AUTH_RATE_LIMIT_MAX_IPS = 10_000;
const AUTH_FAILURES = new Map<string, number[]>();

function timingSafeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a, 'utf-8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf-8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function getClientIp(req: { socket?: { remoteAddress?: string } }): string {
  const raw = req.socket?.remoteAddress || 'unknown';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function pruneIpFailures(ip: string, now: number): number[] {
  const entries = AUTH_FAILURES.get(ip);
  if (!entries) return [];
  const cutoff = now - AUTH_RATE_LIMIT_WINDOW_MS;
  const recent = entries.filter((ts) => ts > cutoff);
  if (recent.length === 0) {
    AUTH_FAILURES.delete(ip);
    return [];
  }
  if (recent.length !== entries.length) AUTH_FAILURES.set(ip, recent);
  return recent;
}

export function checkAuthRateLimit(ip: string, now = Date.now()): { limited: boolean; retryAfterSeconds: number } {
  const recent = pruneIpFailures(ip, now);
  if (recent.length < AUTH_RATE_LIMIT_MAX_FAILURES) {
    return { limited: false, retryAfterSeconds: 0 };
  }
  const retryAfterMs = Math.max(1000, recent[0] + AUTH_RATE_LIMIT_WINDOW_MS - now);
  return { limited: true, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
}

export function recordAuthFailure(ip: string, now = Date.now()): { limited: boolean; retryAfterSeconds: number } {
  const recent = pruneIpFailures(ip, now);
  if (!AUTH_FAILURES.has(ip) && AUTH_FAILURES.size >= AUTH_RATE_LIMIT_MAX_IPS) {
    purgeExpiredAuthFailures(now);
    while (AUTH_FAILURES.size >= AUTH_RATE_LIMIT_MAX_IPS) {
      const oldestIp = AUTH_FAILURES.keys().next().value;
      if (oldestIp === undefined) break;
      AUTH_FAILURES.delete(oldestIp);
    }
  }
  recent.push(now);
  AUTH_FAILURES.set(ip, recent);
  if (recent.length < AUTH_RATE_LIMIT_MAX_FAILURES) {
    return { limited: false, retryAfterSeconds: 0 };
  }
  const retryAfterMs = Math.max(1000, recent[0] + AUTH_RATE_LIMIT_WINDOW_MS - now);
  return { limited: true, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
}

export function clearAuthFailures(ip?: string): void {
  if (ip === undefined) {
    AUTH_FAILURES.clear();
    return;
  }
  AUTH_FAILURES.delete(ip);
}

function purgeExpiredAuthFailures(now = Date.now()): void {
  for (const ip of AUTH_FAILURES.keys()) {
    pruneIpFailures(ip, now);
  }
}

export function isAuthEnabled(): boolean {
  // Dashboard authentication is a gateway invariant, including after reload.
  return true;
}

export function verifyCredentials(username: string, password: string): boolean {
  if (!config.dashboardUser || config.dashboardPassword.length < 16) return false;
  if (!username || !password) return false;
  return timingSafeEqual(username, config.dashboardUser) && timingSafeEqual(password, config.dashboardPassword);
}

export function createSession(username: string): Session {
  if (SESSIONS.size >= MAX_SESSIONS) {
    purgeExpired();
    while (SESSIONS.size >= MAX_SESSIONS) {
      const oldest = SESSIONS.keys().next().value;
      if (oldest === undefined) break;
      SESSIONS.delete(oldest);
    }
  }
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const sess: Session = {
    token,
    username,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  SESSIONS.set(token, sess);
  return sess;
}

export function getSession(token: string | null | undefined): Session | null {
  if (!token) return null;
  const sess = SESSIONS.get(token);
  if (!sess) return null;
  if (Date.now() > sess.expiresAt) {
    SESSIONS.delete(token);
    return null;
  }
  return sess;
}

export function destroySession(token: string | null | undefined): void {
  if (!token) return;
  SESSIONS.delete(token);
}

export function revokeOtherSessions(keepToken?: string | null): number {
  let removed = 0;
  for (const token of SESSIONS.keys()) {
    if (token !== keepToken) {
      SESSIONS.delete(token);
      removed++;
    }
  }
  return removed;
}

export function clearAllSessions(): void {
  SESSIONS.clear();
}

export function getActiveSessionCount(): number {
  return SESSIONS.size;
}

export function getMaxSessions(): number {
  return MAX_SESSIONS;
}

export function purgeExpired(): void {
  const now = Date.now();
  for (const [k, v] of SESSIONS) {
    if (now > v.expiresAt) SESSIONS.delete(k);
  }
  purgeExpiredAuthFailures(now);
}

export function getSessionTtlMs(): number {
  return SESSION_TTL_MS;
}

// Purge expired sessions every 30 minutes to prevent unbounded Map growth.
// The interval is unref'd so it doesn't keep the process alive.
setInterval(purgeExpired, 30 * 60 * 1000).unref();

/**
 * Parse a Cookie header and return the value for the given name.
 * Handles quoted values and trims whitespace.
 */
export function getCookie(req: { headers: { cookie?: string } }, name: string): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  const parts = raw.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    if (k !== name) continue;
    let v = part.slice(idx + 1).trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    try {
      v = decodeURIComponent(v);
    } catch {
      /* keep raw */
    }
    return v;
  }
  return null;
}

/**
 * Build a Set-Cookie value for the session token (HttpOnly, SameSite=Lax).
 * `secure` should be true when serving over HTTPS.
 */
export function buildSessionCookie(token: string, secure: boolean): string {
  const parts = [
    `ag_session=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearSessionCookie(secure: boolean): string {
  const parts = ['ag_session=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}
