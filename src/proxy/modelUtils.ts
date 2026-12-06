/**
 * Centralized model capability detection.
 * Replaces ~9 duplicate regex blocks across proxy.js.
 */

// ─── Types ────────────────────────────────────────────────────────────────

export interface CustomModelConfig {
  name: string;
  provider: string;
  externalModelName?: string;
  displayName?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  supportsVision?: boolean;
  supportsThinking?: boolean;
  reasoningEffort?: string;
  defaultReasoningEffort?: string;
  supportedReasoningEfforts?: string[];
  thinkingBudget?: number;
  compactionReasoningEffort?: string;
  compactionThresholdPercent?: number;
}

export interface ModelCapabilities {
  isThinking: boolean;
  isDeepSeek: boolean;
  isClaude: boolean;
  maxTokens: number;
  maxOutputTokens: number;
  supportsImages: boolean;
}

export interface ModelNameCapabilities {
  isClaudeThinkingModel: boolean;
  isThinkingModel: boolean;
}

export interface NativeCheckpointConfig {
  useLastPlannerModel?: boolean;
  maxOutputTokens?: number;
  tokenThreshold?: number;
  maxTokenLimit?: number;
}

/** Extra room for the native checkpoint prompt and a final tool result. */
export const COMPACTION_TOKEN_RESERVE = 1024;
export const NATIVE_DEFAULT_CHECKPOINT_THRESHOLD = 50_000;

/** Keep the provider's real context/output limits; only change the IDE checkpoint policy. */
export function nativeCheckpointConfig(model: CustomModelConfig): NativeCheckpointConfig | undefined {
  const config: NativeCheckpointConfig = {};
  const cap = detectModelCapabilities(model);
  // The manager can list old hand-edited files before a save validates them.
  // Do not turn malformed capability values into an active native override.
  if (!Number.isSafeInteger(cap.maxTokens) || !Number.isSafeInteger(cap.maxOutputTokens) ||
      cap.maxOutputTokens <= 0 || cap.maxTokens <= cap.maxOutputTokens) return undefined;
  if (model.compactionReasoningEffort && ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'].includes(model.compactionReasoningEffort)) {
    config.useLastPlannerModel = true;
    // The native default is an 8192-token summary. Its validator rejects a
    // checkpoint config if the selected custom model cannot emit that much.
    config.maxOutputTokens = Math.min(8192, cap.maxOutputTokens);
  }
  const percent = model.compactionThresholdPercent;
  if (percent !== undefined) {
    const maxTokenLimit = cap.maxTokens - cap.maxOutputTokens - COMPACTION_TOKEN_RESERVE;
    const tokenThreshold = Math.min(Math.floor(cap.maxTokens * percent / 100), maxTokenLimit);
    // Validation rejects unusable limits. Older hand-edited files fail closed.
    if (Number.isSafeInteger(percent) && percent >= 10 && percent <= 90 &&
        Number.isSafeInteger(model.contextWindow) && Number.isSafeInteger(tokenThreshold) && tokenThreshold >= 1024 &&
        maxTokenLimit >= NATIVE_DEFAULT_CHECKPOINT_THRESHOLD) {
      config.maxTokenLimit = maxTokenLimit;
      // Native IDE independently checks new tokens since the last checkpoint
      // and total input against these fields. Leaving the old 50k threshold
      // would still trigger a checkpoint before a larger configured limit.
      config.tokenThreshold = tokenThreshold;
    }
  }
  return Object.keys(config).length ? config : undefined;
}

/** Shared by the proxy catalog and the sandbox preload's IPC fallback. */
export function nativeModelExperiments(model: CustomModelConfig) {
  const checkpoint = nativeCheckpointConfig(model);
  return checkpoint
    ? { experiments: { CASCADE_USE_EXPERIMENT_CHECKPOINTER: { stringValue: JSON.stringify(checkpoint) } } }
    : undefined;
}

/**
 * IDE 2.5.5 validates its 50k threshold / 40k reserve defaults BEFORE reading
 * the per-model override. Only its catalog needs this compatibility floor.
 * The default 50k input budget must still fit the real provider before the
 * experiment cache warms. Saved limits, provider trimming and the override
 * itself always use detectModelCapabilities() and the real context window.
 */
export function nativeCatalogCapabilities(model: CustomModelConfig): ModelCapabilities {
  const cap = detectModelCapabilities(model);
  const checkpoint = nativeCheckpointConfig(model);
  if (checkpoint?.tokenThreshold === undefined ||
      checkpoint.maxTokenLimit! < NATIVE_DEFAULT_CHECKPOINT_THRESHOLD) return cap;
  return {
    ...cap,
    maxTokens: Math.max(cap.maxTokens, NATIVE_DEFAULT_CHECKPOINT_THRESHOLD + Math.max(40_000, cap.maxOutputTokens)),
  };
}

// ─── Detection ────────────────────────────────────────────────────────────

const NO_THINK_PREFIX_PATTERN = /^no-?think\//i;
const CLAUDE_THINKING_V4_PLUS_PATTERN =
  /(?:^|[^a-z0-9])(?:(?:opus|sonnet)-[4-9]|haiku-(?:4[.-][5-9]|[5-9])|fable-[5-9]|claude-(?:[a-z]+-[5-9]|[4-9]))(?=$|[^0-9])/i;
const CLAUDE_3_7_PATTERN = /(?:^|[^a-z0-9])claude-3[.-]7(?=$|[^0-9])/i;
const GENERAL_THINKING_PATTERN =
  /thinking|reasoning|reasoner|(?:^|[^a-z0-9])(?:o1|o3|o4|r1|gpt-[5-9]|codex|gemini-(?:2\.5|[34](?:\.\d+)?)|deepseek-v3[.-][2-9]|glm-(?:4[.-][5-9]|[5-9](?:[.-]\d+)?)|qwen[-_]?3(?![.\d]))(?=$|[^a-z0-9])/i;
const LEGACY_THINKING_VERSION_PATTERN = /3-7|4-7|3\.7|4\.7/i;
const ADAPTIVE_ANTHROPIC_PATTERN =
  /(?:^|\/)(?:(?:(?:claude-)?(?:opus|sonnet|haiku)-|claude-)(?:4[.-][6-9]|[5-9])|fable-[5-9])(?=$|[^0-9])/i;
const DEEPSEEK_PATTERN = /deepseek/i;
const CLAUDE_PATTERN = /(?:claude|opus|sonnet|(?:^|[^a-z0-9])(?:haiku|fable)(?=$|[^a-z0-9]))/i;
const IMAGE_SUPPORT_PATTERN =
  /gpt-4o|gpt-4-turbo|claude|gemini|vision|llava|qwenvl|pixtral|yi-vision|cogvlm|kimi|moonshot|(?:^|[^a-z0-9])(?:gpt-5|o3|o4)(?=$|[^a-z0-9])/i;
// Newer OpenAI families are vision-capable, but audio-preview, embedding, and
// o3-mini variants share their family prefix and must stay text-only.
const TEXT_ONLY_IMAGE_PATTERN = /audio|embedding|embed-|(?:^|[^a-z0-9])o3-mini(?=$|[^a-z0-9])/i;
// Positive family matches avoid excluding vision models just because their name
// also contains a provider's text-only model family (for example DeepSeek-VL2).
const DEEPSEEK_IMAGE_PATTERN =
  /(?:^|[\s/])(?:deepseek[-_ ]?vl2?|janus(?:[-_ ]?pro)?|deepseek-flash|deepseek-v4\.1-flash)(?=$|[-_:/\s])/i;

function stripModelsPrefix(modelName: string): string {
  return modelName.trim().replace(/^models\//i, '');
}

function matchesThinkingPattern(value: string): boolean {
  if (!value) return false;
  return (
    CLAUDE_THINKING_V4_PLUS_PATTERN.test(value) ||
    GENERAL_THINKING_PATTERN.test(value) ||
    LEGACY_THINKING_VERSION_PATTERN.test(value)
  );
}

/** Matches a leading `no-think/` or `nothink/` routing prefix case-insensitively. */
export function hasNoThinkPrefix(modelName: string): boolean {
  if (typeof modelName !== 'string') return false;
  return NO_THINK_PREFIX_PATTERN.test(modelName.trimStart());
}

/** Matches Anthropic models that support adaptive thinking (4.6–4.9, 5.x+, fable-5+). */
export function isAdaptiveAnthropicModelName(modelName: string): boolean {
  if (typeof modelName !== 'string') return false;
  const stripped = stripModelsPrefix(modelName);
  if (!stripped || hasNoThinkPrefix(stripped)) return false;
  return ADAPTIVE_ANTHROPIC_PATTERN.test(stripped);
}

export function hasActiveReasoningEffort(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '' && value.trim() !== 'none';
}

export function hasExplicitThinkingConfig(m: Partial<CustomModelConfig>): boolean {
  if (typeof m.thinkingBudget === 'number' && Number.isFinite(m.thinkingBudget) && m.thinkingBudget > 0) {
    return true;
  }
  if (hasActiveReasoningEffort(m.reasoningEffort) || hasActiveReasoningEffort(m.defaultReasoningEffort)) {
    return true;
  }
  return Array.isArray(m.supportedReasoningEfforts) && m.supportedReasoningEfforts.some(hasActiveReasoningEffort);
}

/**
 * Detects model capabilities from a custom model config object.
 */
export function detectModelCapabilities(m: CustomModelConfig, includeDisplayName = true): ModelCapabilities {
  const nameLower = (m.name || '').toLowerCase();
  const extLower = (m.externalModelName || '').toLowerCase();
  const displayLower = includeDisplayName ? (m.displayName || '').toLowerCase() : '';
  const noThink = hasNoThinkPrefix(extLower) || hasNoThinkPrefix(stripModelsPrefix(nameLower));

  const isThinking =
    m.supportsThinking ??
    (hasExplicitThinkingConfig(m) ||
      (!noThink &&
        (m.provider === 'anthropic' ||
          m.provider === 'openai' ||
          m.provider === 'openrouter' ||
          matchesThinkingPattern(nameLower) ||
          matchesThinkingPattern(extLower) ||
          (includeDisplayName && matchesThinkingPattern(displayLower)))));

  const isDeepSeek =
    DEEPSEEK_PATTERN.test(nameLower) ||
    DEEPSEEK_PATTERN.test(extLower) ||
    (includeDisplayName && DEEPSEEK_PATTERN.test(displayLower));

  const isClaude = m.provider === 'anthropic' || CLAUDE_PATTERN.test(nameLower) || CLAUDE_PATTERN.test(extLower);

  const maxTokens = m.contextWindow ?? (isClaude ? 200_000 : 1_048_576);
  const maxOutputTokens = m.maxOutputTokens ?? (isDeepSeek ? 32_768 : isThinking ? 32_768 : 16_384);

  // Explicit configuration (including imported provider metadata) wins over
  // provider/name fallbacks, in both directions. Unknown models remain text-only.
  const allNames = nameLower + ' ' + extLower + ' ' + displayLower;
  const supportsImages =
    m.supportsVision ??
    (m.provider === 'anthropic' ||
      m.provider === 'google' ||
      m.provider === 'google-cloudcode' ||
      (IMAGE_SUPPORT_PATTERN.test(allNames) && !TEXT_ONLY_IMAGE_PATTERN.test(allNames)) ||
      DEEPSEEK_IMAGE_PATTERN.test(allNames));

  return { isThinking, isDeepSeek, isClaude, maxTokens, maxOutputTokens, supportsImages };
}

/**
 * Simplified detection for Gemini↔Anthropic translation (checks modelName string only).
 */
export function detectModelCapabilitiesByName(modelName: string): ModelNameCapabilities {
  if (typeof modelName !== 'string') {
    return { isClaudeThinkingModel: false, isThinkingModel: false };
  }
  const stripped = stripModelsPrefix(modelName);
  if (!stripped || hasNoThinkPrefix(stripped)) {
    return { isClaudeThinkingModel: false, isThinkingModel: false };
  }
  const lower = stripped.toLowerCase();
  const isClaudeV4Plus = CLAUDE_THINKING_V4_PLUS_PATTERN.test(lower);
  return {
    isClaudeThinkingModel: isClaudeV4Plus || CLAUDE_3_7_PATTERN.test(lower),
    isThinkingModel: isClaudeV4Plus || GENERAL_THINKING_PATTERN.test(lower),
  };
}
