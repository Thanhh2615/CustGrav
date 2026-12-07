/**
 * Model Capability Detection
 *
 * Detects and caches model capabilities (reasoning, tools, streaming, etc.)
 * based on model name patterns and provider-level defaults.
 *
 * This enables the router and engine to make intelligent decisions about
 * which models to use for which tasks, without requiring manual config.
 *
 * ## Capability Sources (in priority order)
 * 1. Explicit provider-level capabilities (from local-discovery)
 * 2. Model name pattern matching (e.g., "r1" → supports reasoning)
 * 3. Default fallback (conservative — assumes no special capabilities)
 */

import { NO_THINK_PREFIX_PATTERN } from '@custgrav/kernel';
import { logger } from './logger.js';
import type { LocalProviderInfo } from './providers/local-discovery.js';

// ─── Types ─────────────────────────────────────────────────────────────

export interface ModelCapabilities {
  /** Whether the model supports reasoning/thinking output */
  supportsReasoning: boolean;
  /** Whether the model supports function/tool calling */
  supportsTools: boolean;
  /** Whether the model supports streaming responses */
  supportsStreaming: boolean;
  /** Whether the model supports system messages */
  supportsSystemMessages: boolean;
  /** Whether the model supports image inputs */
  supportsImages: boolean;
  /** Whether the model supports structured JSON output */
  supportsJsonMode: boolean;
}

/** Default (conservative) capabilities — assumes nothing special */
const DEFAULT_CAPABILITIES: ModelCapabilities = {
  supportsReasoning: false,
  supportsTools: false,
  supportsStreaming: true,
  supportsSystemMessages: true,
  supportsImages: false,
  supportsJsonMode: false,
};

// ─── Model name pattern matching ──────────────────────────────────────

interface ModelPattern {
  pattern: RegExp;
  capabilities: Partial<ModelCapabilities>;
  label: string;
}

const TEXT_ONLY_IMAGE_RE = /audio|embedding|embed-|(?:^|[^a-z0-9])o[13]-mini(?=$|[^a-z0-9])/i;

/**
 * Patterns for detecting model capabilities from model names.
 * All matching patterns are merged onto DEFAULT_CAPABILITIES.
 */
const MODEL_PATTERNS: ModelPattern[] = [
  // Reasoning keywords (word/separator-bounded so e.g. 'tier1-basic' is not false-positive)
  { pattern: /(?:^|[^a-z0-9])r1(?=$|[^a-z0-9])/i,        capabilities: { supportsReasoning: true }, label: 'reasoning-r1' },
  { pattern: /(?:^|[^a-z0-9])r2(?=$|[^a-z0-9])/i,        capabilities: { supportsReasoning: true }, label: 'reasoning-r2' },
  { pattern: /(?:^|[^a-z0-9])reasoner(?=$|[^a-z0-9])/i,  capabilities: { supportsReasoning: true }, label: 'reasoning-reasoner' },
  { pattern: /(?:^|[^a-z0-9])thinking(?=$|[^a-z0-9])/i,  capabilities: { supportsReasoning: true }, label: 'reasoning-thinking' },
  { pattern: /(?:^|[^a-z0-9])reasoning(?=$|[^a-z0-9])/i, capabilities: { supportsReasoning: true }, label: 'reasoning-keyword' },
  { pattern: /(?:^|[^a-z0-9])qwq(?=$|[^a-z0-9])/i,       capabilities: { supportsReasoning: true }, label: 'reasoning-qwq' },
  { pattern: /(?:^|[^a-z0-9])deepseek[-/.]?r[0-9]/i,     capabilities: { supportsReasoning: true }, label: 'reasoning-deepseek-r' },
  { pattern: /(?:^|\/)o[1-9](?:$|-)/i,                   capabilities: { supportsReasoning: true, supportsTools: true }, label: 'reasoning-o-series' },
  { pattern: /(?:^|[^a-z0-9])stepfun(?=$|[^a-z0-9])/i,   capabilities: { supportsReasoning: true }, label: 'reasoning-stepfun' },
  { pattern: /(?:^|[^a-z0-9])step-[0-9]/i,               capabilities: { supportsReasoning: true }, label: 'reasoning-step' },

  // Anthropic Claude 3 / 4 / 5 (incl. standalone opus/sonnet/haiku/fable)
  {
    pattern: /(?:^|[/.])(?:claude-(?:[3-9]|[a-z]+-[3-9])|(?:opus|sonnet|haiku|fable)-[3-9])(?=$|[^0-9])/i,
    capabilities: { supportsTools: true, supportsImages: true },
    label: 'family-claude-3-plus',
  },
  {
    pattern: /(?:^|[^a-z0-9])(?:claude-3[.-]7|(?:opus|sonnet)-[4-9]|haiku-(?:4[.-][5-9]|[5-9])|fable-[5-9]|claude-(?:[a-z]+-[5-9]|[4-9]))(?=$|[^0-9])/i,
    capabilities: { supportsReasoning: true },
    label: 'reasoning-claude-3.7-plus',
  },

  // OpenAI GPT-4o / 4.1 / 4.5 / 5+ / Codex / o3-o4 vision
  {
    pattern: /(?:^|\/)gpt-4(?:o|-turbo|\.[15])(?=$|[.-])/i,
    capabilities: { supportsTools: true, supportsImages: true, supportsJsonMode: true },
    label: 'family-gpt-4o-4.1',
  },
  {
    pattern: /(?:^|\/)gpt-[5-9](?:$|[.-])/i,
    capabilities: { supportsTools: true, supportsImages: true, supportsReasoning: true, supportsJsonMode: true },
    label: 'family-gpt-5-plus',
  },
  {
    pattern: /(?:^|\/|-)codex(?:$|[.-])/i,
    capabilities: { supportsTools: true, supportsReasoning: true, supportsJsonMode: true },
    label: 'family-codex',
  },
  {
    pattern: /(?:^|\/)o[34](?:$|-)/i,
    capabilities: { supportsImages: true },
    label: 'vision-o3-o4',
  },

  // Google Gemini 1.5 / 2 / 2.5 / 3 / 4
  {
    pattern: /(?:^|\/)gemini-(?:1\.5|[2-9](?:\.\d+)?)(?:$|[.-])/i,
    capabilities: { supportsTools: true, supportsImages: true, supportsJsonMode: true },
    label: 'family-gemini',
  },
  {
    pattern: /(?:^|\/)gemini-(?:2\.5|[3-9](?:\.\d+)?)(?:$|[.-])/i,
    capabilities: { supportsReasoning: true },
    label: 'reasoning-gemini-2.5-plus',
  },

  // DeepSeek
  {
    pattern: /(?:^|\/)deepseek(?:$|[.-])/i,
    capabilities: { supportsTools: true, supportsJsonMode: true },
    label: 'family-deepseek',
  },
  {
    pattern: /(?:^|\/)deepseek[-/.]?(?:v3[.-][2-9]|r[1-9]|reasoner)(?:$|[^0-9])/i,
    capabilities: { supportsReasoning: true },
    label: 'reasoning-deepseek',
  },
  {
    pattern: /(?:^|\/)deepseek[-_ ]?vl2?(?:$|[^a-z0-9])/i,
    capabilities: { supportsImages: true },
    label: 'vision-deepseek-vl',
  },

  // xAI Grok
  {
    pattern: /(?:^|\/)grok-[2-9](?:$|[.-])/i,
    capabilities: { supportsTools: true, supportsJsonMode: true },
    label: 'family-grok',
  },
  {
    pattern: /(?:^|\/)grok-(?:3-mini|[4-9])(?:$|[.-])/i,
    capabilities: { supportsReasoning: true },
    label: 'reasoning-grok',
  },
  {
    pattern: /(?:^|\/)grok-(?:2-vision|[4-9])(?:$|[.-])/i,
    capabilities: { supportsImages: true },
    label: 'vision-grok',
  },

  // Qwen
  {
    pattern: /(?:^|\/)qwen[-_]?(?:2\.5|[3-9](?:\.\d+)?)(?:$|[-_])/i,
    capabilities: { supportsTools: true },
    label: 'family-qwen',
  },
  {
    pattern: /(?:^|\/)qwen[-_]?3(?![.\d])(?:$|[-_])/i,
    capabilities: { supportsReasoning: true },
    label: 'reasoning-qwen3',
  },

  // GLM (Zhipu)
  {
    pattern: /(?:^|\/)glm-(?:4(?:\.[0-9]+)?|[5-9](?:\.\d+)?)(?:$|[-v])/i,
    capabilities: { supportsTools: true },
    label: 'family-glm',
  },
  {
    pattern: /(?:^|\/)glm-(?:4[.-][5-9]|[5-9](?:[.-]\d+)?)(?:$|[^0-9])/i,
    capabilities: { supportsReasoning: true },
    label: 'reasoning-glm-4.5-plus',
  },
  {
    pattern: /(?:^|\/)glm-[4-9](?:\.\d+)?v(?:$|[^a-z0-9])/i,
    capabilities: { supportsImages: true },
    label: 'vision-glm-v',
  },

  // Kimi (Moonshot)
  {
    pattern: /(?:^|\/)kimi(?:$|[.-])/i,
    capabilities: { supportsTools: true },
    label: 'family-kimi',
  },
  {
    pattern: /(?:^|\/)kimi-(?:k1\.5|k2[.-]thinking|k2\.5)(?:$|[.-])/i,
    capabilities: { supportsReasoning: true },
    label: 'reasoning-kimi',
  },
  {
    pattern: /(?:^|\/)kimi-(?:vl|k2\.5)(?:$|[.-])/i,
    capabilities: { supportsImages: true },
    label: 'vision-kimi',
  },

  // Generic vision keywords
  { pattern: /vision/i,                                  capabilities: { supportsImages: true }, label: 'vision' },
  { pattern: /(?:^|[^a-z0-9])vl(?=$|[^a-z0-9])/i,        capabilities: { supportsImages: true }, label: 'vision-vl' },
  { pattern: /multimodal/i,                              capabilities: { supportsImages: true }, label: 'vision-multimodal' },
  { pattern: /llava/i,                                   capabilities: { supportsImages: true }, label: 'vision-llava' },
  { pattern: /cogvlm/i,                                  capabilities: { supportsImages: true }, label: 'vision-cogvlm' },
  { pattern: /pixtral/i,                                 capabilities: { supportsImages: true }, label: 'vision-pixtral' },

  // Generic tool keywords
  { pattern: /function/i,                                capabilities: { supportsTools: true },  label: 'tools-function' },
  { pattern: /tool/i,                                    capabilities: { supportsTools: true },  label: 'tools-tool' },
];

// ─── Cache ─────────────────────────────────────────────────────────────

interface CachedEntry {
  capabilities: ModelCapabilities;
  timestamp: number;
}

const capabilityCache = new Map<string, CachedEntry>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

// ─── Detector ──────────────────────────────────────────────────────────

/**
 * Detect capabilities for a given model name.
 * Applies pattern matching and caches results.
 */
export function detectModelCapabilities(modelName: string): ModelCapabilities {
  const lower = modelName.toLowerCase();

  // Check cache first
  const cached = capabilityCache.get(lower);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return { ...cached.capabilities };
  }

  // Apply patterns
  const result: ModelCapabilities = { ...DEFAULT_CAPABILITIES };
  for (const mp of MODEL_PATTERNS) {
    if (mp.pattern.test(lower)) {
      Object.assign(result, mp.capabilities);
    }
  }
  if (NO_THINK_PREFIX_PATTERN.test(lower.trim())) {
    result.supportsReasoning = false;
  }
  if (TEXT_ONLY_IMAGE_RE.test(lower)) {
    result.supportsImages = false;
  }

  // Cache and return
  capabilityCache.set(lower, {
    capabilities: { ...result },
    timestamp: Date.now(),
  });

  return result;
}

/**
 * Detect capabilities for a model, overriding with provider-level defaults
 * when the provider is known.
 */
export function detectModelCapabilitiesWithProvider(
  modelName: string,
  providerInfo?: LocalProviderInfo,
): ModelCapabilities {
  const modelCaps = detectModelCapabilities(modelName);

  if (!providerInfo) return modelCaps;

  // Merge: provider-level capabilities serve as a baseline,
  // model-level pattern matching can add to them
  return {
    supportsReasoning: modelCaps.supportsReasoning || providerInfo.capabilities.supportsReasoning,
    supportsTools: modelCaps.supportsTools || providerInfo.capabilities.supportsTools,
    supportsStreaming: modelCaps.supportsStreaming && providerInfo.capabilities.supportsStreaming,
    supportsSystemMessages: modelCaps.supportsSystemMessages && providerInfo.capabilities.supportsSystemMessages,
    supportsImages: modelCaps.supportsImages,
    supportsJsonMode: modelCaps.supportsJsonMode,
  };
}

/**
 * Get a human-readable label describing a model's key capabilities.
 */
export function getModelCapabilityLabel(modelName: string): string {
  const caps = detectModelCapabilities(modelName);
  const tags: string[] = [];
  if (caps.supportsReasoning) tags.push('🧠 reasoning');
  if (caps.supportsTools) tags.push('🔧 tools');
  if (caps.supportsImages) tags.push('🖼️ vision');
  return tags.length > 0 ? tags.join(' ') : 'basic';
}

/**
 * Clear the capability cache (e.g. on config reload).
 */
export function clearModelCapabilityCache(): void {
  capabilityCache.clear();
  logger.info('[model-capabilities] Cache cleared');
}

/**
 * Get the number of cached model entries.
 */
export function getModelCapabilityCacheSize(): number {
  return capabilityCache.size;
}
