import { dataFile, writeFileAtomic } from './storage/data-paths.js';
import { hasForbiddenKey, isForbiddenKey, isPlainObject } from './support.js';
import fs from 'fs';

const pricingPath = dataFile('pricing.json');
const MAX_PROVIDERS = 100;
const MAX_MODELS_PER_PROVIDER = 1000;
const MAX_FREE_PROVIDERS = 100;
const PROVIDER_KEY_RE = /^[a-zA-Z0-9._-]{1,128}$/;
const ALLOWED_META_KEYS = new Set(['autoFree', 'freeProviders', 'label']);
const ALLOWED_ENTRY_KEYS = new Set(['input', 'output', '_note']);

export class PricingValidationError extends Error {}

interface PriceEntry {
  input: number;
  output: number;
  _note?: string;
}

interface PricingMeta {
  autoFree?: boolean;
  freeProviders?: string[];
  label?: string;
}

type ProviderPricing = Record<string, PriceEntry>;
type PricingData = Record<string, ProviderPricing | PricingMeta>;

let pricingData: PricingData = {};
let meta: PricingMeta = {};

const DEFAULT_FREE_PROVIDERS = ['nvidia', 'ollama', 'vllm', 'lmstudio'];

export function validatePricingData(raw: unknown): PricingData {
  if (!isPlainObject(raw)) {
    throw new PricingValidationError('Pricing payload must be a plain JSON object');
  }
  if (hasForbiddenKey(raw)) {
    throw new PricingValidationError('Pricing payload contains forbidden prototype keys');
  }
  const keys = Object.keys(raw);
  if (keys.length > MAX_PROVIDERS + 1) {
    throw new PricingValidationError(`Pricing payload exceeds maximum provider limit (${MAX_PROVIDERS})`);
  }

  const validated: PricingData = {};
  for (const key of keys) {
    if (isForbiddenKey(key)) {
      throw new PricingValidationError('Pricing payload contains forbidden prototype keys');
    }
    const value = raw[key];
    if (key === '$meta') {
      if (!isPlainObject(value) || hasForbiddenKey(value)) {
        throw new PricingValidationError('$meta must be a plain object without forbidden keys');
      }
      const nextMeta: PricingMeta = {};
      for (const mk of Object.keys(value)) {
        if (!ALLOWED_META_KEYS.has(mk)) {
          throw new PricingValidationError(`Unsupported $meta field: ${mk}`);
        }
        const mv = value[mk];
        if (mk === 'autoFree') {
          if (typeof mv !== 'boolean') throw new PricingValidationError('$meta.autoFree must be a boolean');
          nextMeta.autoFree = mv;
        } else if (mk === 'freeProviders') {
          if (!Array.isArray(mv) || mv.length > MAX_FREE_PROVIDERS) {
            throw new PricingValidationError(
              `$meta.freeProviders must be an array of at most ${MAX_FREE_PROVIDERS} strings`,
            );
          }
          const list: string[] = [];
          for (const item of mv) {
            if (typeof item !== 'string' || !PROVIDER_KEY_RE.test(item)) {
              throw new PricingValidationError('$meta.freeProviders entries must be valid provider IDs');
            }
            list.push(item);
          }
          nextMeta.freeProviders = list;
        } else if (mk === 'label') {
          if (typeof mv !== 'string' || mv.length > 128) {
            throw new PricingValidationError('$meta.label must be a string up to 128 characters');
          }
          nextMeta.label = mv;
        }
      }
      validated['$meta'] = nextMeta;
      continue;
    }

    if (!PROVIDER_KEY_RE.test(key)) {
      throw new PricingValidationError(`Invalid provider key in pricing payload: ${key}`);
    }
    if (!isPlainObject(value) || hasForbiddenKey(value)) {
      throw new PricingValidationError(`Pricing entries for provider "${key}" must be a plain object`);
    }
    const modelKeys = Object.keys(value);
    if (modelKeys.length > MAX_MODELS_PER_PROVIDER) {
      throw new PricingValidationError(`Provider "${key}" exceeds maximum model limit (${MAX_MODELS_PER_PROVIDER})`);
    }
    const provPricing: ProviderPricing = {};
    for (const modelKey of modelKeys) {
      if (isForbiddenKey(modelKey)) {
        throw new PricingValidationError('Pricing model key contains a forbidden prototype key');
      }
      if (!modelKey || modelKey.length > 256 || /[\x00-\x1f\x7f]/.test(modelKey)) {
        throw new PricingValidationError(`Invalid model key for provider "${key}"`);
      }
      const entry = value[modelKey];
      if (!isPlainObject(entry) || hasForbiddenKey(entry)) {
        throw new PricingValidationError(`Price entry for "${key}/${modelKey}" must be a plain object`);
      }
      for (const ek of Object.keys(entry)) {
        if (!ALLOWED_ENTRY_KEYS.has(ek)) {
          throw new PricingValidationError(`Unsupported field "${ek}" in price entry "${key}/${modelKey}"`);
        }
      }
      if (typeof entry.input !== 'number' || !Number.isFinite(entry.input) || entry.input < 0) {
        throw new PricingValidationError(`Price input for "${key}/${modelKey}" must be a finite number >= 0`);
      }
      if (typeof entry.output !== 'number' || !Number.isFinite(entry.output) || entry.output < 0) {
        throw new PricingValidationError(`Price output for "${key}/${modelKey}" must be a finite number >= 0`);
      }
      const sanitizedEntry: PriceEntry = { input: entry.input, output: entry.output };
      if (entry._note !== undefined) {
        if (typeof entry._note !== 'string' || entry._note.length > 500) {
          throw new PricingValidationError(
            `Price _note for "${key}/${modelKey}" must be a string up to 500 characters`,
          );
        }
        sanitizedEntry._note = entry._note;
      }
      provPricing[modelKey] = sanitizedEntry;
    }
    validated[key] = provPricing;
  }

  return validated;
}

function load(): void {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(pricingPath, 'utf-8'));
    pricingData = validatePricingData(parsed);
  } catch {
    pricingData = {};
  }
  const m = pricingData['$meta'] as PricingMeta | undefined;
  meta = m ? { ...m } : {};
}

load();

export function reload(): void {
  load();
}

export function getMeta(): PricingMeta {
  return { ...meta };
}

function isProviderFree(provider: string): boolean {
  if (!meta.autoFree) return false;
  const free = meta.freeProviders || DEFAULT_FREE_PROVIDERS;
  return free.includes(provider);
}

function getProviderPricing(provider: string): ProviderPricing | undefined {
  const prov = pricingData[provider] as ProviderPricing | undefined;
  if (!prov) return undefined;
  return prov;
}

export function getPrice(provider: string, model: string): PriceEntry {
  const prov = getProviderPricing(provider);
  if (!prov) return { input: 0, output: 0 };
  const exact = prov[model];
  if (exact) return exact;
  for (const [key, val] of Object.entries(prov)) {
    if (key !== 'default' && (model.startsWith(key) || model.includes(key))) return val;
  }
  const def = prov['default'];
  if (isProviderFree(provider) && (!def || (def.input === 0 && def.output === 0))) return { input: 0, output: 0 };
  return def || { input: 0, output: 0 };
}

export function calculateCost(provider: string, model: string, promptTokens: number, outputTokens: number): number {
  if (!provider) return 0;
  const price = getPrice(provider, model);
  const cost = (promptTokens * price.input + outputTokens * price.output) / 1_000_000;
  return cost < 0.00000001 ? 0 : cost;
}

export function getAllPricing(): PricingData {
  return pricingData;
}

export function savePricing(data: unknown): boolean {
  const validated = validatePricingData(data);
  try {
    writeFileAtomic(pricingPath, JSON.stringify(validated, null, 2), 0o600);
    pricingData = validated;
    const m = validated['$meta'] as PricingMeta | undefined;
    meta = m ? { ...m } : {};
    return true;
  } catch {
    return false;
  }
}
