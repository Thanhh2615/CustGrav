import { dataFile } from './storage/data-paths.js';
import fs from 'fs';
import { logger } from './logger.js';
import {
  getReasoningLabel,
  REASONING_EFFORT_PATTERNS,
  supportsReasoningEffort,
  VALID_REASONING_EFFORTS,
  type ReasoningEffort,
} from '@custgrav/kernel';

export {
  getReasoningLabel,
  REASONING_EFFORT_PATTERNS,
  supportsReasoningEffort,
  VALID_REASONING_EFFORTS,
  type ReasoningEffort,
};

const CONFIG_PATH = dataFile('reasoning-effort.json');

export interface ReasoningEffortConfig {
  /** model id (resolved model name, not alias) → effort level */
  models: Record<string, ReasoningEffort>;
}

// ---- Persistence ----

let _config: ReasoningEffortConfig = { models: {} };

function loadFromDisk(): void {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      _config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8')) as ReasoningEffortConfig;
      if (!_config.models) _config.models = {};
    }
  } catch (e: any) {
    logger.warn('[reasoning-effort] Failed to load config: ' + e.message);
    _config = { models: {} };
  }
}

function saveToDisk(): boolean {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(_config, null, 2), 'utf-8');
    return true;
  } catch (e: any) {
    logger.error('[reasoning-effort] Failed to save config: ' + e.message);
    return false;
  }
}

loadFromDisk();

export function getReasoningEffortConfig(): ReasoningEffortConfig {
  return _config;
}

export function setModelReasoningEffort(model: string, effort: ReasoningEffort | null): boolean {
  if (!effort || effort === 'default') {
    delete _config.models[model];
  } else {
    _config.models[model] = effort;
  }
  return saveToDisk();
}

export function getEffortForModel(resolvedModel: string): ReasoningEffort | null {
  return _config.models[resolvedModel] || null;
}

export function reload(): void {
  loadFromDisk();
}
