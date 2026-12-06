import { dataFile } from './data-paths.js';
/**
 * Reasoning Effort Configuration
 *
 * Tracks per-model reasoning effort settings. Some models (DeepSeek R-series,
 * NVIDIA stepfun, certain OpenAI o-series) support a reasoning_effort parameter
 * that controls how much "thinking" the model does before answering.
 *
 * Stored in proxy/reasoning-effort.json.
 * Applied in the OpenAI adapter when building the request body.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { logger } from './logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = dataFile('reasoning-effort.json');

export type ReasoningEffort = 'default' | 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export const VALID_REASONING_EFFORTS: readonly ReasoningEffort[] = [
  'default',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

const NO_THINK_PREFIX_RE = /^no-?think\//i;

export interface ReasoningEffortConfig {
  /** model id (resolved model name, not alias) → effort level */
  models: Record<string, ReasoningEffort>;
}

/**
 * Models known to support reasoning_effort.
 * Matched against BOTH the model alias AND the resolved model name (both lowercased).
 *
 * Design decision: we match on the ALIAS (what Antigravity sends) because that's
 * what you set reasoning effort for in the dashboard — the alias is stable across
 * provider changes. Resolved names are also checked as a fallback so direct
 * provider model names work too.
 *
 * Patterns are ordered most-specific first to get the best label.
 */
export const REASONING_EFFORT_PATTERNS: { pattern: RegExp; provider: string; label: string }[] = [
  // DeepSeek R-series, Reasoner, and V3.2+
  { pattern: /deepseek[-/.]?r1(?:$|[^0-9])/i,          provider: 'deepseek',  label: 'DeepSeek R1' },
  { pattern: /deepseek[-/.]?r2(?:$|[^0-9])/i,          provider: 'deepseek',  label: 'DeepSeek R2' },
  { pattern: /deepseek[-/.]?r[0-9]/i,                  provider: 'deepseek',  label: 'DeepSeek R-series' },
  { pattern: /deepseek[-/.]?reasoner/i,                provider: 'deepseek',  label: 'DeepSeek Reasoner' },
  { pattern: /deepseek[-/.]?v3[.-][2-9](?:$|[^0-9])/i, provider: 'deepseek',  label: 'DeepSeek V3.2+' },
  // OpenAI GPT-5+, Codex, and o-series (direct and via OpenRouter/Zen)
  { pattern: /(?:^|\/|-)codex(?:$|[.-])/i,             provider: 'openai',    label: 'OpenAI Codex' },
  { pattern: /(?:^|\/)gpt-[5-9](?:$|[.-])/i,           provider: 'openai',    label: 'OpenAI GPT-5+' },
  { pattern: /^o[1-9][-\s]/i,                          provider: 'openai',    label: 'OpenAI o-series' },
  { pattern: /^o[1-9]$/i,                              provider: 'openai',    label: 'OpenAI o-series' },
  { pattern: /openai\/o[1-9]/i,                        provider: 'openai',    label: 'OpenAI o-series (OpenRouter)' },
  { pattern: /o4-mini/i,                               provider: 'openai',    label: 'OpenAI o4-mini' },
  { pattern: /o3-mini/i,                               provider: 'openai',    label: 'OpenAI o3-mini' },
  { pattern: /o1-mini/i,                               provider: 'openai',    label: 'OpenAI o1-mini' },
  // Anthropic Claude 4.6+/5.x (adaptive thinking, incl. haiku-5-5 and fable-5)
  {
    pattern: /(?:^|[/.])(?:(?:claude-)?(?:opus|sonnet|haiku|fable)-|claude-)(?:4[.-][6-9]|[5-9])(?=$|[^0-9])/i,
    provider: 'anthropic',
    label: 'Claude Adaptive',
  },
  // Google Gemini 2.5 / 3 / 3.5 / 3.8 / 4
  { pattern: /(?:^|\/)gemini-(?:2\.5|[3-9](?:\.\d+)?)(?:$|[.-])/i, provider: 'google', label: 'Gemini Thinking' },
  // xAI Grok 3-mini and Grok 4+
  { pattern: /(?:^|\/)grok-3-mini(?:$|[.-])/i,         provider: 'xai',       label: 'Grok 3 Mini' },
  { pattern: /(?:^|\/)grok-[4-9](?:$|[.-])/i,          provider: 'xai',       label: 'Grok 4+' },
  // NVIDIA stepfun / step models
  { pattern: /stepfun/i,                               provider: 'nvidia',    label: 'NVIDIA stepfun' },
  { pattern: /step-[0-9]/i,                            provider: 'nvidia',    label: 'NVIDIA stepfun' },
  // Qwen thinking variants
  { pattern: /qwen.*think/i,                           provider: 'qwen',      label: 'Qwen Thinking' },
  { pattern: /qwq/i,                                   provider: 'qwen',      label: 'QwQ (Qwen reasoning)' },
  // GLM thinking
  { pattern: /glm.*think/i,                            provider: 'zhipu',     label: 'GLM Thinking' },
  // Kimi thinking
  { pattern: /kimi.*think/i,                           provider: 'moonshot',  label: 'Kimi Thinking' },
  // Generic thinking/reasoning suffix patterns
  { pattern: /-thinking$/i,                            provider: 'generic',   label: 'Thinking model' },
  { pattern: /[-/]thinking[-/]/i,                      provider: 'generic',   label: 'Thinking model' },
  { pattern: /[-/]reasoner/i,                          provider: 'generic',   label: 'Reasoning model' },
];

/** Returns true if a resolved model name is known to support reasoning_effort */
export function supportsReasoningEffort(resolvedModel: string): boolean {
  const lower = resolvedModel.trim().toLowerCase();
  if (!lower || NO_THINK_PREFIX_RE.test(lower)) return false;
  return REASONING_EFFORT_PATTERNS.some(p => p.pattern.test(lower));
}

/** Returns a human label for a model's reasoning support, or null */
export function getReasoningLabel(resolvedModel: string): string | null {
  const lower = resolvedModel.trim().toLowerCase();
  if (!lower || NO_THINK_PREFIX_RE.test(lower)) return null;
  const match = REASONING_EFFORT_PATTERNS.find(p => p.pattern.test(lower));
  return match ? match.label : null;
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
