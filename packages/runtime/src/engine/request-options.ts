import type { BackgroundGuardEffort, CustomModel } from './server';
import { isApiFormat, resolveApiFormat, type ApiFormat } from '../catalog/providers';
import {
  hasNoThinkPrefix,
  isAdaptiveAnthropicModelName,
  isAntigravityCompactionRequest,
  parseRetryAfterHeaderMs,
  resolveGoogleThinkingLevel,
  RUNTIME_EFFORT_BUDGETS,
  type GeminiBody,
} from '@custgrav/kernel';

export { isAntigravityCompactionRequest, type GeminiBody };

type AnyEffort = NonNullable<CustomModel['reasoningEffort']>;
type CompactionEffort = NonNullable<CustomModel['compactionReasoningEffort']>;

const EFFORT_BUDGETS = RUNTIME_EFFORT_BUDGETS;

export const DEFAULT_BACKGROUND_GUARD_EFFORT: BackgroundGuardEffort = 'low';
export const DEFAULT_BACKGROUND_GUARD_MAX_TOKENS = 4000;
export const MIN_BACKGROUND_GUARD_TOKENS = 64;
export const MAX_BACKGROUND_GUARD_TOKENS = 64_000;

const EFFORT_RANK: Record<AnyEffort, number> = {
  none: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  max: 6,
  ultra: 6,
};

function isNonEmptyToolEntry(entry: unknown): boolean {
  if (!isPlainObject(entry)) return false;
  for (const [key, value] of Object.entries(entry)) {
    if (key === 'functionDeclarations' || key === 'function_declarations') {
      if (Array.isArray(value) && value.length > 0) return true;
      continue;
    }
    if (Array.isArray(value)) {
      if (value.length > 0) return true;
      continue;
    }
    if (value !== undefined && value !== null && value !== false) return true;
  }
  return false;
}

export function hasDeclaredTools(body: GeminiBody): boolean {
  return Array.isArray(body.tools) && body.tools.some(isNonEmptyToolEntry);
}

function partHasMedia(part: unknown): boolean {
  if (!isPlainObject(part)) return false;
  return Boolean(
    part.inlineData ?? part.inline_data ?? part.fileData ?? part.file_data ?? part.videoMetadata ?? part.video_metadata,
  );
}

function partHasToolHistory(part: unknown): boolean {
  if (!isPlainObject(part)) return false;
  return Boolean(part.functionCall ?? part.function_call ?? part.functionResponse ?? part.function_response);
}

export function hasMediaOrToolHistory(body: GeminiBody): boolean {
  if (isPlainObject(body.systemInstruction) && Array.isArray(body.systemInstruction.parts)) {
    if (body.systemInstruction.parts.some(partHasMedia)) return true;
  }
  if (!Array.isArray(body.contents)) return false;
  for (const content of body.contents) {
    if (!isPlainObject(content) || !Array.isArray(content.parts)) continue;
    if (content.parts.some((part) => partHasMedia(part) || partHasToolHistory(part))) return true;
  }
  return false;
}

export function resolveBackgroundGuardEffort(
  body: GeminiBody,
  model: CustomModel,
  format: ApiFormat,
  options?: { isProbe?: boolean; isCompaction?: boolean },
): BackgroundGuardEffort | undefined {
  if (model.backgroundGuard?.enabled !== true) return undefined;
  if (format !== 'openai-responses') return undefined;
  if (options?.isProbe || options?.isCompaction) return undefined;
  if (model.reasoningEffort === undefined) return undefined;
  if (
    isPlainObject(model.extraBody?.reasoning) &&
    Object.prototype.hasOwnProperty.call(model.extraBody.reasoning, 'effort')
  ) {
    return undefined;
  }
  if (hasDeclaredTools(body) || hasMediaOrToolHistory(body)) return undefined;

  const guardEffort = model.backgroundGuard.effort ?? DEFAULT_BACKGROUND_GUARD_EFFORT;
  if (guardEffort !== 'minimal' && guardEffort !== 'low' && guardEffort !== 'medium') {
    return undefined;
  }
  if (
    Array.isArray(model.supportedReasoningEfforts) &&
    model.supportedReasoningEfforts.length > 0 &&
    !model.supportedReasoningEfforts.includes(guardEffort)
  ) {
    return undefined;
  }

  const openRouter = isOpenRouterEndpoint(model);
  const mappedCurrent = mapEffortForOpenAI(model, model.reasoningEffort, openRouter) as AnyEffort;
  const mappedGuard = mapEffortForOpenAI(model, guardEffort, openRouter) as AnyEffort;
  const currentRank = EFFORT_RANK[mappedCurrent];
  const guardRank = EFFORT_RANK[mappedGuard];
  if (currentRank === undefined || guardRank === undefined || guardRank >= currentRank) {
    return undefined;
  }

  const maxTokens = model.backgroundGuard.maxApproxTokens ?? DEFAULT_BACKGROUND_GUARD_MAX_TOKENS;
  if (estimateRequestTokens(body) > maxTokens) return undefined;

  return guardEffort;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const FORBIDDEN_MERGE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function cloneSanitizedValue(value: unknown): unknown {
  if (isPlainObject(value)) return deepMergeObjects({}, value);
  if (Array.isArray(value)) return value.map(cloneSanitizedValue);
  return value;
}

function deepMergeObjects(base: Record<string, unknown>, overlay: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base)) {
    if (FORBIDDEN_MERGE_KEYS.has(key)) continue;
    merged[key] = value;
  }
  for (const [key, value] of Object.entries(overlay)) {
    if (FORBIDDEN_MERGE_KEYS.has(key)) continue;
    const existing = Object.prototype.hasOwnProperty.call(merged, key) ? merged[key] : undefined;
    if (isPlainObject(value) && isPlainObject(existing)) {
      merged[key] = deepMergeObjects(existing, value);
    } else if (isPlainObject(value)) {
      merged[key] = deepMergeObjects({}, value);
    } else if (Array.isArray(value)) {
      merged[key] = value.map(cloneSanitizedValue);
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

/**
 * Append a model's configured system prompt after Antigravity's own system
 * instruction. The IDE's instruction carries tool and agent rules, so it is kept
 * first and never replaced. Returns the same body when there is nothing to add.
 */
export function appendModelSystemPrompt(body: GeminiBody, systemPrompt: string | undefined): GeminiBody {
  const text = systemPrompt?.trim();
  if (!text) return body;
  const instruction = (body.systemInstruction ?? {}) as { parts?: unknown[]; [key: string]: unknown };
  const parts = Array.isArray(instruction.parts) ? instruction.parts : [];
  return { ...body, systemInstruction: { ...instruction, parts: [...parts, { text }] } };
}

function stripCompetingReasoningKnobs(result: Record<string, unknown>): Record<string, unknown> {
  const reasoning = isPlainObject(result.reasoning) ? { ...result.reasoning } : {};
  delete reasoning.effort;
  delete reasoning.max_tokens;
  delete reasoning.enabled;
  delete result.reasoning_effort;
  delete result.reasoning;
  delete result.thinking;
  delete result.thinking_budget;
  if (isPlainObject(result.output_config)) {
    const output = { ...result.output_config };
    delete output.effort;
    if (Object.keys(output).length) result.output_config = output;
    else delete result.output_config;
  }
  return reasoning;
}

function hasHttpsHost(apiUrl: unknown, expectedHost: string): boolean {
  if (typeof apiUrl !== 'string') return false;
  const trimmed = apiUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

function isOpenRouterEndpoint(model: CustomModel): boolean {
  return model.provider === 'openrouter' || hasHttpsHost(model.apiUrl, 'openrouter.ai');
}

function isOfficialOpenAIEndpoint(model: CustomModel): boolean {
  return model.provider === 'openai' || hasHttpsHost(model.apiUrl, 'api.openai.com');
}

function mapEffortForOpenAI(model: CustomModel, effort: AnyEffort, openRouter: boolean): string {
  if (openRouter) {
    return effort === 'max' || effort === 'ultra' ? 'xhigh' : effort;
  }
  if (effort !== 'max' && effort !== 'ultra') return effort;
  if (Array.isArray(model.supportedReasoningEfforts) && model.supportedReasoningEfforts.includes(effort)) {
    return effort;
  }
  const name = (model.externalModelName || model.name || '').toLowerCase();
  if (/(?:^|\/)o(?:1|3|4)(?:$|-)/i.test(name)) return 'high';
  return isOfficialOpenAIEndpoint(model) ? 'xhigh' : effort;
}

function applyOpenAIReasoning(result: Record<string, unknown>, model: CustomModel, effort: AnyEffort): void {
  const reasoning = stripCompetingReasoningKnobs(result);
  const openRouter = isOpenRouterEndpoint(model);
  const mapped = mapEffortForOpenAI(model, effort, openRouter);
  if (openRouter) {
    result.reasoning =
      mapped === 'none'
        ? { ...reasoning, effort: 'none', enabled: false }
        : { ...reasoning, effort: mapped, enabled: true };
  } else {
    result.reasoning_effort = mapped;
  }
}

/**
 * Responses API accepts a structured `reasoning.effort` (not Chat Completions'
 * `reasoning_effort`) and requires `include: ['reasoning.encrypted_content']`
 * so reasoning survives stateless replay. Temperature/top_p must be omitted
 * while reasoning is active.
 */
function applyOpenAIResponsesEffort(
  result: Record<string, unknown>,
  model: CustomModel,
  effort: AnyEffort,
  includeReasoningSummary = true,
): void {
  const reasoning = stripCompetingReasoningKnobs(result);
  delete result.reasoning_effort;
  if (effort === 'none') {
    delete result.reasoning;
    return;
  }
  const mapped = mapEffortForOpenAI(model, effort, isOpenRouterEndpoint(model));
  const rawExtraReasoning = isPlainObject(model.extraBody?.reasoning) ? model.extraBody.reasoning : undefined;
  const hasExplicitSummary =
    rawExtraReasoning !== undefined && Object.prototype.hasOwnProperty.call(rawExtraReasoning, 'summary');
  const nextReasoning: Record<string, unknown> = { ...reasoning, effort: mapped };
  if (hasExplicitSummary) {
    if (rawExtraReasoning.summary === null) delete nextReasoning.summary;
  } else if (nextReasoning.summary === undefined && includeReasoningSummary) {
    nextReasoning.summary = 'auto';
  }
  result.reasoning = nextReasoning;
  const include = Array.isArray(result.include)
    ? result.include.filter((value): value is string => typeof value === 'string')
    : [];
  if (!include.includes('reasoning.encrypted_content')) include.push('reasoning.encrypted_content');
  result.include = include;
  delete result.temperature;
  delete result.top_p;
}

/**
 * Anthropic rejects thinking together with forced tool use; downgrade a forced
 * `any`/`tool` choice to `auto` whenever thinking ends up enabled.
 */
function downgradeAnthropicToolChoiceForThinking(result: Record<string, unknown>): void {
  const thinking = isPlainObject(result.thinking) ? result.thinking : undefined;
  if (thinking?.type !== 'enabled' && thinking?.type !== 'adaptive') return;
  const toolChoice = isPlainObject(result.tool_choice) ? result.tool_choice : undefined;
  if (toolChoice?.type === 'any' || toolChoice?.type === 'tool') {
    result.tool_choice = { type: 'auto' };
  }
}

function isNoThinkAnthropicModel(model: CustomModel): boolean {
  const extName = (model.externalModelName || '').trim().replace(/^models\//i, '');
  const rawName = (model.name || '').trim().replace(/^models\//i, '');
  return hasNoThinkPrefix(extName) || hasNoThinkPrefix(rawName);
}

function isAdaptiveAnthropicModel(model: CustomModel): boolean {
  if (isNoThinkAnthropicModel(model)) return false;
  return isAdaptiveAnthropicModelName(model.externalModelName || model.name);
}

function stripAnthropicIncompatibleSampling(result: Record<string, unknown>): void {
  delete result.temperature;
  delete result.top_p;
  delete result.top_k;
}

function mapAdaptiveAnthropicEffort(effort: AnyEffort): 'low' | 'medium' | 'high' | 'max' {
  if (effort === 'minimal' || effort === 'low') return 'low';
  if (effort === 'medium') return 'medium';
  if (effort === 'high') return 'high';
  return 'max';
}

function resolveGoogleNonV3Budget(name: string, effort: AnyEffort): number {
  return effort === 'none' && /(?:^|\/)gemini-2\.5-pro(?:-|$)/.test(name) ? 128 : EFFORT_BUDGETS[effort];
}

function applyAnthropicEffort(
  result: Record<string, unknown>,
  model: CustomModel,
  effort: AnyEffort,
  isCompaction: boolean,
): void {
  stripCompetingReasoningKnobs(result);
  if (effort === 'none') {
    if (!isAdaptiveAnthropicModel(model) && !isNoThinkAnthropicModel(model)) {
      result.thinking = { type: 'disabled' };
    }
    return;
  }
  if (isAdaptiveAnthropicModel(model)) {
    const adaptiveEffort = mapAdaptiveAnthropicEffort(effort);
    result.thinking = { type: 'adaptive' };
    const output = isPlainObject(result.output_config) ? { ...result.output_config } : {};
    output.effort = adaptiveEffort;
    result.output_config = output;
    stripAnthropicIncompatibleSampling(result);
    downgradeAnthropicToolChoiceForThinking(result);
    return;
  }

  const targetBudget = EFFORT_BUDGETS[effort];
  if (result.max_tokens !== undefined || isCompaction) {
    const available = Number(result.max_tokens) - 1;
    if (available < 1024 || !Number.isFinite(available)) {
      throw new Error(
        isCompaction
          ? 'Compaction thinking requires maxOutputTokens greater than 1024 for Anthropic; use none to disable it.'
          : 'Anthropic thinking requires maxOutputTokens greater than 1024; use none to disable it.',
      );
    }
    result.thinking = { type: 'enabled', budget_tokens: Math.min(targetBudget, available) };
  } else {
    result.thinking = { type: 'enabled', budget_tokens: targetBudget };
  }
  stripAnthropicIncompatibleSampling(result);
  downgradeAnthropicToolChoiceForThinking(result);
}

function applyGoogleEffort(
  result: Record<string, unknown>,
  model: CustomModel,
  effort: AnyEffort,
  isCompaction: boolean,
): void {
  const generation = { ...(isPlainObject(result.generationConfig) ? result.generationConfig : {}) };
  const existingThinking = isPlainObject(generation.thinkingConfig) ? generation.thinkingConfig : {};
  const includeThoughts =
    typeof existingThinking.includeThoughts === 'boolean' ? existingThinking.includeThoughts : undefined;

  if (model.gateway) {
    if (isCompaction) {
      delete generation.thinkingConfig;
      generation.compactionReasoningEffort = effort as CompactionEffort;
    }
    result.generationConfig = generation;
    return;
  }

  const name = ((model.externalModelName || '').trim() || (model.name || '').trim())
    .replace(/^models\//i, '')
    .toLowerCase();
  const version = name.match(/(?:^|\/)gemini-(\d+)(?:[.-]|$)/);
  if (version && Number(version[1]) >= 3) {
    generation.thinkingConfig = {
      ...(includeThoughts !== undefined ? { includeThoughts } : {}),
      thinkingLevel: resolveGoogleThinkingLevel(name, Number(version[1]), effort),
    };
  } else {
    const budget = resolveGoogleNonV3Budget(name, effort);
    generation.thinkingConfig = {
      ...(includeThoughts !== undefined ? { includeThoughts } : {}),
      thinkingBudget: budget,
    };
  }
  result.generationConfig = generation;
}

// A budgeting estimate, not a provider tokenizer. Image and PDF token costs depend on
// the model and dimensions; base64 byte counts are not text token counts.
const ESTIMATED_IMAGE_TOKENS = 1024;
const ESTIMATED_PDF_TOKENS = 2048;

type AttachmentField = 'inlineData' | 'fileData';

function isImageAttachment(field: AttachmentField, attachment: { mimeType?: unknown; fileUri?: unknown }): boolean {
  return (
    (typeof attachment.mimeType === 'string' && /^image\//i.test(attachment.mimeType.trim())) ||
    (field === 'fileData' && typeof attachment.fileUri === 'string' && /^data:image\//i.test(attachment.fileUri))
  );
}

function isPdfAttachment(field: AttachmentField, attachment: { mimeType?: unknown; fileUri?: unknown }): boolean {
  return (
    (typeof attachment.mimeType === 'string' && /^application\/pdf(?:\s*;|$)/i.test(attachment.mimeType.trim())) ||
    (field === 'fileData' &&
      typeof attachment.fileUri === 'string' &&
      /^data:application\/pdf[;,]/i.test(attachment.fileUri))
  );
}

/**
 * Blank every image and PDF payload on a copy of the part and report how many were found.
 * Tool media is nested in `functionResponse.parts`, so this must recurse; otherwise
 * a base64 screenshot or PDF inside a tool result would be billed as raw text.
 */
function estimatePart(part: Record<string, unknown>): { part: Record<string, unknown>; images: number; pdfs: number } {
  let images = 0;
  let pdfs = 0;
  let estimatedPart = part;
  for (const field of ['inlineData', 'fileData'] as const) {
    const attachment = part[field] as { mimeType?: unknown; data?: unknown; fileUri?: unknown } | undefined;
    if (!attachment || typeof attachment !== 'object') continue;
    const image = isImageAttachment(field, attachment);
    const pdf = !image && isPdfAttachment(field, attachment);
    if (!image && !pdf) continue;
    if (image) images += 1;
    else pdfs += 1;
    estimatedPart = {
      ...estimatedPart,
      [field]: { ...attachment, [field === 'inlineData' ? 'data' : 'fileUri']: '' },
    };
  }
  const response = estimatedPart.functionResponse as { parts?: unknown } | undefined;
  if (response && typeof response === 'object' && Array.isArray(response.parts)) {
    const nested = response.parts.map((nestedPart) => {
      const estimate = estimatePart((nestedPart || {}) as Record<string, unknown>);
      images += estimate.images;
      pdfs += estimate.pdfs;
      return estimate.part;
    });
    estimatedPart = { ...estimatedPart, functionResponse: { ...response, parts: nested } };
  }
  return { part: estimatedPart, images, pdfs };
}

function sanitizePartsForBudget(parts: unknown[]): { parts: unknown[]; mediaTokens: number } {
  let mediaTokens = 0;
  const sanitized = parts.map((part) => {
    const estimate = estimatePart((part || {}) as Record<string, unknown>);
    mediaTokens += estimate.images * ESTIMATED_IMAGE_TOKENS + estimate.pdfs * ESTIMATED_PDF_TOKENS;
    return estimate.part;
  });
  return { parts: sanitized, mediaTokens };
}

/** Deterministic token estimator over `systemInstruction`, `tools`, `contents`, and fixed image/PDF budgets. */
export function estimateRequestTokens(body: GeminiBody): number {
  if (!body || typeof body !== 'object') return 0;
  let mediaTokens = 0;
  const payload: Record<string, unknown> = {};

  if (body.systemInstruction !== undefined) {
    if (isPlainObject(body.systemInstruction) && Array.isArray(body.systemInstruction.parts)) {
      const sanitized = sanitizePartsForBudget(body.systemInstruction.parts);
      mediaTokens += sanitized.mediaTokens;
      payload.systemInstruction = { ...body.systemInstruction, parts: sanitized.parts };
    } else {
      payload.systemInstruction = body.systemInstruction;
    }
  }

  if (body.tools !== undefined) {
    payload.tools = body.tools;
  }

  if (body.contents !== undefined) {
    payload.contents = Array.isArray(body.contents)
      ? body.contents.map((content) => {
          if (!content || !Array.isArray(content.parts)) return content;
          const sanitized = sanitizePartsForBudget(content.parts);
          mediaTokens += sanitized.mediaTokens;
          return { ...content, parts: sanitized.parts };
        })
      : body.contents;
  }

  if (Object.keys(payload).length === 0) return 0;
  return Math.ceil(Buffer.byteLength(JSON.stringify(payload), 'utf8') / 3) + mediaTokens;
}

type ContentItem = NonNullable<GeminiBody['contents']>[number];

function isInitialUserItem(content: ContentItem): boolean {
  return content.role !== 'model' && !content.parts?.some((part) => part.functionResponse);
}

function trimSinglePromptAgenticLoop(turn: ContentItem[], base: GeminiBody, budget: number): ContentItem[] {
  let prefixCount = 0;
  while (prefixCount < turn.length && isInitialUserItem(turn[prefixCount])) {
    prefixCount += 1;
  }
  const initialPrefix = turn.slice(0, prefixCount);
  const rest = turn.slice(prefixCount);
  const exchanges: ContentItem[][] = [];
  for (const item of rest) {
    if (!exchanges.length || item.role === 'model') {
      exchanges.push([item]);
    } else {
      exchanges[exchanges.length - 1].push(item);
    }
  }
  let contents = [...initialPrefix, ...exchanges.flat()];
  while (estimateRequestTokens({ ...base, contents }) > budget && exchanges.length > 1) {
    exchanges.shift();
    contents = [...initialPrefix, ...exchanges.flat()];
  }
  return contents;
}

/** Approximate input budget. Drop whole oldest turns, never half a tool exchange. */
export function trimContext(body: GeminiBody, contextWindow?: number, maxOutputTokens = 0): GeminiBody {
  if (typeof maxOutputTokens !== 'number' || !Number.isFinite(maxOutputTokens) || maxOutputTokens < 0) {
    throw new Error('maxOutputTokens must be a finite non-negative number.');
  }
  if (contextWindow === undefined) return body;
  if (typeof contextWindow !== 'number' || !Number.isFinite(contextWindow) || contextWindow < 0) {
    throw new Error('contextWindow must be a finite non-negative number.');
  }
  if (contextWindow === 0) return body;

  const budget = contextWindow - maxOutputTokens;
  const groups: ContentItem[][] = [];
  for (const content of body.contents || []) {
    const startsTurn = isInitialUserItem(content);
    if (!groups.length || startsTurn) groups.push([]);
    groups[groups.length - 1].push(content);
  }

  const result = { ...body, contents: groups.flat() };
  while (estimateRequestTokens(result) > budget && groups.length > 1) {
    groups.shift();
    result.contents = groups.flat();
  }

  if (estimateRequestTokens(result) > budget && groups.length === 1) {
    result.contents = trimSinglePromptAgenticLoop(groups[0], result, budget);
  }

  if (estimateRequestTokens(result) > budget) {
    throw new Error('The latest turn, system instructions and tools exceed the configured contextWindow.');
  }
  return result;
}

export interface RequestOptionFlags {
  includeStreamUsage?: boolean;
  promptCacheKey?: string;
  includeReasoningSummary?: boolean;
  backgroundGuardEffort?: BackgroundGuardEffort;
  codexBackend?: boolean;
}

export function applyRequestOptions(
  payload: Record<string, unknown>,
  model: CustomModel,
  format: ApiFormat,
  stream: boolean,
  compactionEffort?: CompactionEffort,
  options?: RequestOptionFlags,
): Record<string, unknown> {
  const result = { ...payload };
  const reserved = new Set(['model', 'messages', 'contents', 'system', 'systemInstruction', 'tools', 'stream']);
  if (format === 'openai-responses') {
    reserved.add('input');
    reserved.add('instructions');
  }
  const extraBody = model.extraBody || {};

  for (const [key, value] of Object.entries(extraBody)) {
    if (FORBIDDEN_MERGE_KEYS.has(key)) continue;
    if (reserved.has(key)) throw new Error(`extraBody cannot override ${key}`);
    if (key === 'generationConfig' && isPlainObject(value) && isPlainObject(result.generationConfig)) {
      result.generationConfig = deepMergeObjects(result.generationConfig, value);
    } else if (isPlainObject(value)) {
      result[key] = deepMergeObjects({}, value);
    } else if (Array.isArray(value)) {
      result[key] = value.map(cloneSanitizedValue);
    } else {
      result[key] = value;
    }
  }

  const backgroundGuardEffort =
    format === 'openai-responses' && compactionEffort === undefined ? options?.backgroundGuardEffort : undefined;

  if (format === 'google') {
    delete result.stream;
    const generation = { ...(isPlainObject(result.generationConfig) ? result.generationConfig : {}) };
    if (model.maxOutputTokens !== undefined) generation.maxOutputTokens = model.maxOutputTokens;
    if (compactionEffort === undefined) {
      if (model.thinkingBudget !== undefined) {
        const existingThinking = isPlainObject(generation.thinkingConfig) ? generation.thinkingConfig : {};
        const nextThinking: Record<string, unknown> = {
          ...(typeof existingThinking.includeThoughts === 'boolean'
            ? { includeThoughts: existingThinking.includeThoughts }
            : {}),
          thinkingBudget: model.thinkingBudget,
        };
        generation.thinkingConfig = nextThinking;
      } else if (model.reasoningEffort !== undefined) {
        result.generationConfig = generation;
        applyGoogleEffort(result, model, model.reasoningEffort, false);
        return result;
      }
    }
    result.generationConfig = generation;
    if (compactionEffort !== undefined) applyGoogleEffort(result, model, compactionEffort, true);
    return result;
  }

  result.stream = stream;
  if (format === 'openai-responses') {
    // stream_options is Chat Completions-only and invalid on /responses.
    delete result.stream_options;
  }
  if (format === 'openai' || format === 'openai-responses') {
    if (options?.promptCacheKey !== undefined) {
      if (result.prompt_cache_key === undefined) {
        result.prompt_cache_key = options.promptCacheKey;
      }
    } else if (!Object.prototype.hasOwnProperty.call(extraBody, 'prompt_cache_key')) {
      delete result.prompt_cache_key;
    }
  }
  if (format === 'openai') {
    if (stream && options?.includeStreamUsage !== false) {
      if (result.stream_options === undefined) {
        result.stream_options = { include_usage: true };
      }
    } else if (!Object.prototype.hasOwnProperty.call(extraBody, 'stream_options')) {
      delete result.stream_options;
    }
    if ('max_completion_tokens' in extraBody) delete result.max_tokens;
    else if ('max_tokens' in extraBody) delete result.max_completion_tokens;
  }

  if (model.maxOutputTokens !== undefined) {
    if (format === 'openai-responses') {
      result.max_output_tokens = model.maxOutputTokens;
      delete result.max_tokens;
      delete result.max_completion_tokens;
    } else if (format === 'openai' && result.max_completion_tokens !== undefined) {
      result.max_completion_tokens = model.maxOutputTokens;
      delete result.max_tokens;
    } else {
      result.max_tokens = model.maxOutputTokens;
      if (format === 'openai') delete result.max_completion_tokens;
    }
  } else if (format === 'openai' && result.max_completion_tokens !== undefined && result.max_tokens !== undefined) {
    delete result.max_tokens;
  }

  if (format === 'openai-responses') {
    if (options?.codexBackend) {
      result.stream = true;
      result.store = false;
      delete result.max_output_tokens;
      delete result.max_tokens;
      delete result.max_completion_tokens;
      if (typeof result.instructions !== 'string' || !result.instructions.trim()) {
        result.instructions = 'Follow the conversation instructions.';
      }
    }
    const effort = compactionEffort ?? backgroundGuardEffort ?? model.reasoningEffort;
    const shouldIncludeSummary =
      options?.includeReasoningSummary !== false &&
      compactionEffort === undefined &&
      backgroundGuardEffort === undefined;
    if (effort !== undefined) applyOpenAIResponsesEffort(result, model, effort, shouldIncludeSummary);
    return result;
  }

  if (compactionEffort !== undefined) {
    if (format === 'openai') applyOpenAIReasoning(result, model, compactionEffort);
    else applyAnthropicEffort(result, model, compactionEffort, true);
    return result;
  }

  if (format === 'openai') {
    if (model.reasoningEffort !== undefined) {
      applyOpenAIReasoning(result, model, model.reasoningEffort);
    } else if (result.reasoning !== undefined && result.reasoning_effort !== undefined) {
      if (isOpenRouterEndpoint(model)) delete result.reasoning_effort;
      else delete result.reasoning;
    }
    return result;
  }

  // Anthropic non-compaction path: explicit thinkingBudget takes precedence over reasoningEffort
  if (model.thinkingBudget !== undefined) {
    stripCompetingReasoningKnobs(result);
    if (model.thinkingBudget === 0) {
      result.thinking = { type: 'disabled' };
    } else {
      if (model.thinkingBudget < 1024 || model.thinkingBudget >= Number(result.max_tokens)) {
        throw new Error('Anthropic thinkingBudget must be at least 1024 and smaller than maxOutputTokens.');
      }
      result.thinking = { type: 'enabled', budget_tokens: model.thinkingBudget };
      stripAnthropicIncompatibleSampling(result);
      downgradeAnthropicToolChoiceForThinking(result);
    }
  } else if (
    model.reasoningEffort !== undefined &&
    (!isNoThinkAnthropicModel(model) || model.supportsThinking === true)
  ) {
    applyAnthropicEffort(result, model, model.reasoningEffort, false);
  }

  return result;
}

export function parseRetryAfter(value: string | string[] | undefined, now = Date.now()): number {
  return parseRetryAfterHeaderMs(value, now, 30_000);
}

const UI_EFFORT_ORDER: readonly AnyEffort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const VALID_EFFORT_SET = new Set<string>(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
const EFFORT_ALIASES: Record<string, AnyEffort> = {
  extra_high: 'xhigh',
  'extra-high': 'xhigh',
};

function normalizeEffortToken(value: unknown): AnyEffort | undefined {
  if (typeof value !== 'string') return undefined;
  const lowered = value.trim().toLowerCase();
  const normalized = EFFORT_ALIASES[lowered] ?? lowered;
  return VALID_EFFORT_SET.has(normalized) ? (normalized as AnyEffort) : undefined;
}

function appendRetainedSavedEfforts(efforts: readonly AnyEffort[], model: CustomModel): string[] {
  const out: string[] = [...efforts];
  for (const candidate of [model.reasoningEffort, model.defaultReasoningEffort]) {
    const normalized = normalizeEffortToken(candidate);
    if (normalized && !out.includes(normalized)) out.push(normalized);
  }
  return out;
}

const CANONICAL_BUDGET_DEDUPE_ORDER: readonly AnyEffort[] = [
  'none',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'minimal',
];

function dedupeEffortsByBudget(order: readonly AnyEffort[], resolveBudget: (effort: AnyEffort) => number): AnyEffort[] {
  const seenBudgetKeys = new Set<string>();
  const kept = new Set<AnyEffort>();
  for (const effort of order) {
    const key = `${effort === 'none' ? 'none' : 'budget'}:${resolveBudget(effort)}`;
    if (seenBudgetKeys.has(key)) continue;
    seenBudgetKeys.add(key);
    kept.add(effort);
  }
  return UI_EFFORT_ORDER.filter((effort) => kept.has(effort));
}

/**
 * Derive distinct, non-colliding reasoning efforts supported on the wire by a model,
 * preserving explicitly declared lists and out-of-band saved user selections.
 */
export function deriveEffectiveReasoningEfforts(model: CustomModel): string[] {
  const strippedModelName = (model.name || '').trim().replace(/^models\//i, '');
  const strippedExternalName = (model.externalModelName || '').trim().replace(/^models\//i, '');
  if (
    model.enabled === false ||
    model.supportsThinking === false ||
    isNoThinkAnthropicModel(model) ||
    hasNoThinkPrefix(strippedExternalName) ||
    hasNoThinkPrefix(strippedModelName)
  ) {
    return [];
  }

  if (Array.isArray(model.supportedReasoningEfforts) && model.supportedReasoningEfforts.length > 0) {
    const normalized: AnyEffort[] = [];
    for (const entry of model.supportedReasoningEfforts) {
      const token = normalizeEffortToken(entry);
      if (token && !normalized.includes(token)) normalized.push(token);
    }
    if (normalized.length > 0) return appendRetainedSavedEfforts(normalized, model);
  }

  const format = resolveApiFormat(
    typeof model.provider === 'string' ? model.provider : '',
    isApiFormat(model.apiFormat) ? model.apiFormat : undefined,
  );

  if (format === 'anthropic') {
    if (isAdaptiveAnthropicModel(model)) {
      const levels = UI_EFFORT_ORDER.filter(
        (effort) => effort === 'none' || mapAdaptiveAnthropicEffort(effort) === effort,
      );
      return appendRetainedSavedEfforts(levels, model);
    }
    return appendRetainedSavedEfforts(
      dedupeEffortsByBudget(CANONICAL_BUDGET_DEDUPE_ORDER, (effort) => EFFORT_BUDGETS[effort]),
      model,
    );
  }

  if (format === 'google') {
    if (model.gateway) {
      return appendRetainedSavedEfforts(['none', 'minimal', 'low', 'medium', 'high', 'xhigh'], model);
    }
    const name = ((model.externalModelName || '').trim() || (model.name || '').trim())
      .replace(/^models\//i, '')
      .toLowerCase();
    const version = name.match(/(?:^|\/)gemini-(\d+)(?:[.-]|$)/);
    if (version && Number(version[1]) >= 3) {
      const major = Number(version[1]);
      const levels = (['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const).filter(
        (effort) => resolveGoogleThinkingLevel(name, major, effort) === effort.toUpperCase(),
      );
      return appendRetainedSavedEfforts(levels, model);
    }
    return appendRetainedSavedEfforts(
      dedupeEffortsByBudget(CANONICAL_BUDGET_DEDUPE_ORDER, (effort) => resolveGoogleNonV3Budget(name, effort)),
      model,
    );
  }

  if (isOpenRouterEndpoint(model)) {
    return appendRetainedSavedEfforts(UI_EFFORT_ORDER, model);
  }

  return appendRetainedSavedEfforts(
    UI_EFFORT_ORDER.filter((effort) => mapEffortForOpenAI(model, effort, false) === effort),
    model,
  );
}
