import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import dotenv from 'dotenv';
import { USER_ENV_PATH, migrateUserData, dataFile, writeFileAtomic } from './data-paths.js';
import { validateProviderBaseUrl, workersAIBaseUrl } from '../support.js';
import { BUILTIN_PROVIDERS } from '../providers/provider-catalog.js';
import { validateCompactionEffort } from '@custgrav/kernel';

/** Validation errors are safe to show; filesystem failures remain generic in the dashboard. */
export class SettingsValidationError extends Error {}

export interface WriteSettingsResult {
  clearedApiKeys: string[];
}

export function initializeConfig(): string {
  migrateUserData();
  for (const name of ['models.json', 'pricing.json', 'blocklist.json', 'reasoning-effort.json']) dataFile(name);
  if (!fs.existsSync(USER_ENV_PATH)) {
    const defaults = {
      PROVIDER_PRIORITY: 'openai',
      PROXY_PORT: '51000',
      API_PORT: '51001',
      AG_GATEWAY_HOST: '127.0.0.1',
      AG_GATEWAY_REMOTE: 'false',
      AG_GATEWAY_TOKEN: randomBytes(32).toString('hex'),
      DASHBOARD_USER: 'admin',
      DASHBOARD_PASSWORD: randomBytes(24).toString('base64url'),
      CONTEXT_STRIP_MODE: 'passthrough',
      COMPACTION_ENABLED: 'true',
      PROXY_RETRIES: '2',
      PROXY_BACKOFF_MS: '500',
      LOG_LEVEL: 'info',
      RATE_LIMIT_GLOBAL: '0',
      RATE_LIMIT_PROVIDER: '0',
      RATE_LIMIT_WINDOW_MS: '60000',
    };
    fs.writeFileSync(
      USER_ENV_PATH,
      Object.entries(defaults)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n') + '\n',
      { mode: 0o600, flag: 'wx' },
    );
  }
  return USER_ENV_PATH;
}

export function readSettings(): Record<string, string> {
  return dotenv.parse(fs.readFileSync(initializeConfig(), 'utf8'));
}

export function writeSettings(updates: Record<string, unknown>): WriteSettingsResult {
  const current = readSettings();
  const before = { ...current };
  for (const [key, value] of Object.entries(updates)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key) || typeof value !== 'string' || /[\r\n\0]/.test(value))
      throw new Error('Settings must contain uppercase keys and single-line string values');
    if ((key === 'AG_GATEWAY_TOKEN' || key === 'DASHBOARD_PASSWORD') && value.length < 16)
      throw new Error(`${key} must contain at least 16 characters`);
    if (key === 'DASHBOARD_USER' && !value.trim()) throw new Error('Dashboard username cannot be empty');
    if (key === 'COMPACTION_REASONING_EFFORT') {
      try {
        validateCompactionEffort(value);
      } catch {
        throw new SettingsValidationError('Invalid compaction reasoning effort');
      }
    }
    if (key === 'COMPACTION_THRESHOLD') {
      const trimmed = value.trim();
      if (trimmed) {
        const n = Number(trimmed);
        if (!Number.isFinite(n) || n <= 0 || n >= 1) {
          throw new SettingsValidationError('COMPACTION_THRESHOLD must be a number between 0 and 1 (exclusive)');
        }
      }
      current[key] = trimmed;
      continue;
    }
    if (key === 'COMPACTION_TAIL_TURNS') {
      const trimmed = value.trim();
      if (trimmed) {
        const n = Number(trimmed);
        if (!Number.isInteger(n) || n < 1) {
          throw new SettingsValidationError('COMPACTION_TAIL_TURNS must be a positive integer (>= 1)');
        }
      }
      current[key] = trimmed;
      continue;
    }
    if (key.endsWith('_BASE_URL')) {
      const trimmed = value.trim();
      if (trimmed) {
        try {
          validateProviderBaseUrl(trimmed, key);
        } catch (err) {
          throw new SettingsValidationError(err instanceof Error ? err.message : `Invalid ${key}`);
        }
      }
      current[key] = trimmed;
      continue;
    }
    current[key] = value;
  }

  // Clear stored provider API keys (and aliases such as HF_TOKEN) when a
  // provider's *_BASE_URL origin changes without supplying a fresh credential.
  const clearedApiKeys: string[] = [];
  for (const provider of BUILTIN_PROVIDERS) {
    if (!provider.envKey || !Object.hasOwn(updates, provider.baseUrlEnv)) continue;
    const trimmedNext = current[provider.baseUrlEnv] || '';
    const currentEffective = before[provider.baseUrlEnv] || process.env[provider.baseUrlEnv] || provider.baseUrl;
    const nextEffective = trimmedNext || provider.baseUrl;
    let originChanged: boolean;
    try {
      originChanged = new URL(currentEffective).origin !== new URL(nextEffective).origin;
    } catch {
      originChanged = currentEffective !== nextEffective;
    }
    if (!originChanged) continue;
    const keyNames = [provider.envKey, ...(provider.apiKeyAliases || [])].filter(Boolean);
    const suppliedNewKey = keyNames.some(
      (k) => Object.hasOwn(updates, k) && typeof updates[k] === 'string' && updates[k].trim().length > 0,
    );
    if (suppliedNewKey) continue;
    const hasStoredKey = keyNames.some((k) => Boolean(before[k] || process.env[k]));
    if (!hasStoredKey) continue;
    for (const k of keyNames) current[k] = '';
    clearedApiKeys.push(provider.id);
  }

  // Check the complete effective configuration before touching the file. A key
  // update can activate a provider already selected in an existing profile.
  const effective = { ...process.env, ...current };
  const workersSelected = (effective.PROVIDER_PRIORITY || '')
    .split(',')
    .some((id) => id.trim().toLowerCase() === 'workers-ai');
  if (workersSelected || updates.WORKERS_AI_BASE_URL) {
    try {
      workersAIBaseUrl(
        effective.WORKERS_AI_BASE_URL || 'https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1',
      );
    } catch {
      throw new SettingsValidationError(
        'Set WORKERS_AI_BASE_URL to https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1 with your actual 32-character account ID.',
      );
    }
  }
  writeFileAtomic(
    USER_ENV_PATH,
    Object.entries(current)
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      .join('\n') + '\n',
    0o600,
  );
  return { clearedApiKeys };
}
