import { logger } from '../logger.js';
import type { OpenAIMessage } from '../mapper.js';
import type { StreamChunk, StreamUsage, ModelAdapter } from './types.js';
import { poolFetch } from '../http-pool.js';
import { parseToolArgs } from '../utils/parse-tool-args.js';

export const DEFAULT_ANTHROPIC_MAX_TOKENS = 16_000;
export const ANTHROPIC_COMPAT_OPT_OUT_MAX = 256;

const MIN_ANTHROPIC_THINKING_BUDGET = 1024;
const MAX_ANTHROPIC_CACHE_BREAKPOINTS = 4;
const MAX_SIGNATURE_DECODE_CHARS = 4096;
const PLACEHOLDER_THOUGHT_SIGNATURE = 'skip_thought_signature_validator';
const SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES = ['agym-sig-', 'byom-sig-', 'thought_sig_'] as const;
const NO_THINK_PREFIX_PATTERN = /^no-?think\//i;
const ADAPTIVE_ANTHROPIC_PATTERN =
  /(?:^|[/.])(?:(?:claude-)?(?:opus|sonnet|haiku|fable)-|claude-)(?:4[.-][6-9]|[5-9])(?=$|[^0-9])/i;
const DATA_URL_BASE64_PATTERN = /^data:([^;,]+)(?:;[^;,]*)*;base64,([\s\S]+)$/i;
const OVERFLOW_ERROR_PATTERN = /context[_ ]length|prompt is too long|too many tokens/i;

const LEGACY_EFFORT_BUDGETS: Readonly<Record<string, number>> = {
  minimal: 1024,
  low: 2048,
  medium: 8192,
  high: 16384,
  xhigh: 24576,
  max: 32768,
  ultra: 32768,
};

const cacheControlOptOut = new Set<string>();
const stopSequencesOptOut = new Set<string>();

export interface AnthropicStreamChunk extends StreamChunk {
  thoughtSignature?: string;
  redactedThinking?: string;
}

interface AnthropicCacheControl {
  type: 'ephemeral';
}

interface AnthropicSystemBlock {
  type: 'text';
  text: string;
  cache_control?: AnthropicCacheControl;
}

interface AnthropicToolDef {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  cache_control?: AnthropicCacheControl;
}

type AnthropicToolChoice =
  | { type: 'auto' }
  | { type: 'any' }
  | { type: 'none' }
  | { type: 'tool'; name: string };

type AnthropicContentBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'redacted_thinking'; data: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string | AnthropicContentBlock[]; is_error?: boolean }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } | { type: 'url'; url: string } }
  | {
      type: 'document';
      source: { type: 'base64'; media_type: 'application/pdf'; data: string } | { type: 'url'; url: string };
    };

export interface AnthropicMessage {
  role: string;
  content: string | AnthropicContentBlock[];
}

interface PendingToolBlock {
  id?: string;
  name: string;
  args: string;
  hasInitialInput: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readProp(target: object, key: string): unknown {
  return Reflect.get(target, key);
}

function readStringProp(target: object, key: string): string | undefined {
  const value = Reflect.get(target, key);
  return typeof value === 'string' ? value : undefined;
}

function readBooleanProp(target: object, key: string): boolean | undefined {
  const value = Reflect.get(target, key);
  return typeof value === 'boolean' ? value : undefined;
}

function readRecordProp(target: object, key: string): Record<string, unknown> | undefined {
  const value = Reflect.get(target, key);
  return isRecord(value) ? value : undefined;
}

function stripModelsPrefix(modelName: string): string {
  return modelName.trim().replace(/^models\//i, '');
}

/** Matches a leading `no-think/` or `nothink/` routing prefix case-insensitively. */
export function hasNoThinkPrefix(modelName: string): boolean {
  if (typeof modelName !== 'string') return false;
  return NO_THINK_PREFIX_PATTERN.test(stripModelsPrefix(modelName));
}

/** Matches Anthropic models that support adaptive thinking (4.6–4.9, 5.x+, haiku-5-5, fable-5+). */
export function isAdaptiveAnthropicModel(modelName: string): boolean {
  if (typeof modelName !== 'string') return false;
  const stripped = stripModelsPrefix(modelName);
  if (!stripped || hasNoThinkPrefix(stripped)) return false;
  return ADAPTIVE_ANTHROPIC_PATTERN.test(stripped);
}

function startsWithSyntheticPrefix(value: string): boolean {
  return SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES.some((prefix) => value.startsWith(prefix));
}

/** Validates that a thinking signature is non-empty and neither placeholder nor synthetic. */
export function isValidAnthropicThoughtSignature(signature: unknown): signature is string {
  if (typeof signature !== 'string') return false;
  const trimmed = signature.trim();
  if (!trimmed || trimmed === PLACEHOLDER_THOUGHT_SIGNATURE) return false;
  if (startsWithSyntheticPrefix(trimmed)) return false;
  if (trimmed.length <= MAX_SIGNATURE_DECODE_CHARS) {
    if (startsWithSyntheticPrefix(Buffer.from(trimmed, 'base64').toString('utf8'))) return false;
  }
  return true;
}

/** Clears bounded compatibility opt-out caches (for tests and lifecycle resets). */
export function clearAnthropicCompatOptOuts(): void {
  cacheControlOptOut.clear();
  stopSequencesOptOut.clear();
}

function compatOptOutKey(baseUrl: string, model: string): string {
  return `${baseUrl}\0${model}`;
}

function hasCompatOptOut(cache: Set<string>, key: string): boolean {
  if (!cache.has(key)) return false;
  cache.delete(key);
  cache.add(key);
  return true;
}

function markCompatOptOut(cache: Set<string>, key: string): void {
  if (cache.has(key)) cache.delete(key);
  cache.add(key);
  if (cache.size > ANTHROPIC_COMPAT_OPT_OUT_MAX) {
    const oldest = cache.values().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

function parsePositiveInt(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined;
  }
  return undefined;
}

function readExplicitThinkingBudget(config?: Record<string, unknown>): number | undefined {
  if (!config) return undefined;
  const thinkingConfig = readRecordProp(config, 'thinkingConfig');
  const providerOptions = readRecordProp(config, 'providerOptions');
  const anthropicOpts = providerOptions ? readRecordProp(providerOptions, 'anthropic') : undefined;
  const raw =
    config.thinkingBudget !== undefined
      ? config.thinkingBudget
      : thinkingConfig?.thinkingBudget !== undefined
        ? thinkingConfig.thinkingBudget
        : anthropicOpts?.thinkingBudget;
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      throw new Error('Anthropic thinkingBudget must be at least 1024 and smaller than maxOutputTokens.');
    }
    return Math.floor(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      throw new Error('Anthropic thinkingBudget must be at least 1024 and smaller than maxOutputTokens.');
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      throw new Error('Anthropic thinkingBudget must be at least 1024 and smaller than maxOutputTokens.');
    }
    return Math.floor(parsed);
  }
  throw new Error('Anthropic thinkingBudget must be at least 1024 and smaller than maxOutputTokens.');
}

function normalizeEffortString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized === 'default' || normalized === 'inherit') return undefined;
  return normalized;
}

function readConfiguredEffort(config?: Record<string, unknown>): string | undefined {
  if (!config) return undefined;
  const providerOptions = readRecordProp(config, 'providerOptions');
  const anthropicOpts = providerOptions ? readRecordProp(providerOptions, 'anthropic') : undefined;
  const openaiOpts = providerOptions ? readRecordProp(providerOptions, 'openai') : undefined;
  return (
    normalizeEffortString(anthropicOpts?.reasoningEffort) ??
    normalizeEffortString(openaiOpts?.reasoningEffort) ??
    normalizeEffortString(config.reasoningEffort)
  );
}

function mapAdaptiveEffort(effort: string): 'low' | 'medium' | 'high' | 'max' {
  if (effort === 'minimal' || effort === 'low') return 'low';
  if (effort === 'medium') return 'medium';
  if (effort === 'high') return 'high';
  if (effort === 'xhigh' || effort === 'max' || effort === 'ultra') return 'max';
  return 'medium';
}

function normalizeAnthropicToolChoice(config?: Record<string, unknown>): AnthropicToolChoice | undefined {
  if (!config) return undefined;
  const rawChoice = config.toolChoice ?? config.tool_choice;
  if (typeof rawChoice === 'string') {
    const mode = rawChoice.trim().toLowerCase();
    if (mode === 'auto') return { type: 'auto' };
    if (mode === 'none') return { type: 'none' };
    if (mode === 'any' || mode === 'required') return { type: 'any' };
  } else if (isRecord(rawChoice)) {
    const type = readStringProp(rawChoice, 'type')?.trim().toLowerCase();
    if (type === 'auto') return { type: 'auto' };
    if (type === 'none') return { type: 'none' };
    if (type === 'any') return { type: 'any' };
    if (type === 'tool') {
      const name = readStringProp(rawChoice, 'name')?.trim();
      if (name) return { type: 'tool', name };
    }
    if (type === 'function') {
      const fn = readRecordProp(rawChoice, 'function');
      const name = fn ? readStringProp(fn, 'name')?.trim() : undefined;
      if (name) return { type: 'tool', name };
    }
  }
  const toolConfig = readRecordProp(config, 'toolConfig');
  const fcConfig = toolConfig ? readRecordProp(toolConfig, 'functionCallingConfig') : undefined;
  const mode = fcConfig ? readStringProp(fcConfig, 'mode')?.trim().toUpperCase() : undefined;
  if (mode === 'AUTO') return { type: 'auto' };
  if (mode === 'NONE') return { type: 'none' };
  if (mode === 'ANY') {
    const allowed = fcConfig?.allowedFunctionNames;
    if (Array.isArray(allowed) && allowed.length === 1 && typeof allowed[0] === 'string' && allowed[0].trim()) {
      return { type: 'tool', name: allowed[0].trim() };
    }
    return { type: 'any' };
  }
  return undefined;
}

function isThinkingActive(body: Record<string, unknown>): boolean {
  const thinking = readRecordProp(body, 'thinking');
  return thinking?.type === 'enabled' || thinking?.type === 'adaptive';
}

/**
 * Anthropic rejects thinking alongside forced tool use (`any` / `tool`).
 * Matches Desktop Proxy (`src/proxy/requestOptions.ts:231-238`).
 */
function downgradeToolChoiceForThinking(body: Record<string, unknown>): void {
  if (!isThinkingActive(body)) return;
  const toolChoice = readRecordProp(body, 'tool_choice');
  if (toolChoice?.type === 'any' || toolChoice?.type === 'tool') {
    body.tool_choice = { type: 'auto' };
  }
}

function extractMessageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === 'string') {
      if (part.length > 0) parts.push(part);
    } else if (isRecord(part) && readStringProp(part, 'type') === 'text') {
      const text = readStringProp(part, 'text');
      if (text) parts.push(text);
    }
  }
  return parts.join('\n');
}

function buildSystemBlocks(
  messages: readonly OpenAIMessage[],
  addCacheControl: boolean,
): { system?: AnthropicSystemBlock[]; nonSystemMessages: OpenAIMessage[]; usedBreakpoint: boolean } {
  const staticParts: string[] = [];
  const dynamicParts: string[] = [];
  const nonSystemMessages: OpenAIMessage[] = [];
  let sawNonSystem = false;

  for (const message of messages) {
    if (message.role === 'system') {
      const text = extractMessageText(message.content);
      if (!text) continue;
      if (!sawNonSystem) staticParts.push(text);
      else dynamicParts.push(text);
      continue;
    }
    sawNonSystem = true;
    nonSystemMessages.push(message);
  }

  const blocks: AnthropicSystemBlock[] = [];
  let usedBreakpoint = false;
  const staticText = staticParts.join('\n\n');
  if (staticText.length > 0) {
    blocks.push(
      addCacheControl
        ? { type: 'text', text: staticText, cache_control: { type: 'ephemeral' } }
        : { type: 'text', text: staticText },
    );
    usedBreakpoint = addCacheControl;
  }
  for (const dynamicText of dynamicParts) {
    blocks.push({ type: 'text', text: dynamicText });
  }
  return {
    ...(blocks.length > 0 ? { system: blocks } : {}),
    nonSystemMessages,
    usedBreakpoint,
  };
}

function omitCacheControl(entry: unknown): unknown {
  if (!isRecord(entry) || !Object.prototype.hasOwnProperty.call(entry, 'cache_control')) return entry;
  const copy: Record<string, unknown> = { ...entry };
  delete copy.cache_control;
  return copy;
}

function entryHasCacheControl(entry: unknown): boolean {
  return isRecord(entry) && entry.cache_control !== undefined;
}

function hasAnthropicCacheControl(payload: Record<string, unknown>): boolean {
  if (entryHasCacheControl(payload)) return true;
  if (Array.isArray(payload.system) && payload.system.some(entryHasCacheControl)) return true;
  if (Array.isArray(payload.tools) && payload.tools.some(entryHasCacheControl)) return true;
  if (Array.isArray(payload.messages)) {
    for (const message of payload.messages) {
      if (entryHasCacheControl(message)) return true;
      if (isRecord(message) && Array.isArray(message.content) && message.content.some(entryHasCacheControl)) {
        return true;
      }
    }
  }
  return false;
}

function stripAnthropicCacheControl(payload: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...payload };
  delete next.cache_control;
  if (Array.isArray(next.system)) {
    next.system = next.system.map(omitCacheControl);
  }
  if (Array.isArray(next.tools)) {
    next.tools = next.tools.map(omitCacheControl);
  }
  if (Array.isArray(next.messages)) {
    next.messages = next.messages.map((message) => {
      if (!isRecord(message)) return message;
      const cleaned = omitCacheControl(message);
      if (!isRecord(cleaned)) return cleaned;
      if (Array.isArray(cleaned.content)) {
        return { ...cleaned, content: cleaned.content.map(omitCacheControl) };
      }
      return cleaned;
    });
  }
  return next;
}

function hasStopSequences(payload: Record<string, unknown>): boolean {
  return Array.isArray(payload.stop_sequences) && payload.stop_sequences.length > 0;
}

function stripStopSequences(payload: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...payload };
  delete next.stop_sequences;
  return next;
}

function isUnsupportedParameterError(errorBody: string): boolean {
  return (
    /\b(?:unknown|unrecognized|unsupported|unexpected|extraneous|disallowed|forbidden)\s+(?:parameter|field|argument|property|key|input|keyword)/i.test(
      errorBody,
    ) ||
    /extra\s+(?:inputs|fields|parameters|properties)\s+(?:are\s+)?not\s+(?:permitted|allowed)/i.test(errorBody) ||
    /additional\s+properties\s+(?:are\s+)?not\s+allowed/i.test(errorBody) ||
    /unrecognized\s+request\s+argument/i.test(errorBody) ||
    /\bstop_sequences\b[^.\n]{0,40}\b(?:is|are)\s+(?:unsupported|not\s+(?:supported|allowed|permitted|recognized))/i.test(
      errorBody,
    )
  );
}

function isStopSequencesUnsupportedError(errorBody: string): boolean {
  return /\bstop_sequences\b/i.test(errorBody) && isUnsupportedParameterError(errorBody);
}

function rejectLocalFileUrl(provider: string): never {
  throw Object.assign(
    new Error(
      `[${provider}] Local file:// URLs are not supported for remote requests; supply inline base64 data or an HTTP(S) URL instead.`,
    ),
    { status: 400 },
  );
}

function isFileSchemeUrl(url: string): boolean {
  return /^file:/i.test(url.trim());
}

function isPdfHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.pathname.toLowerCase().endsWith('.pdf')
    );
  } catch {
    return false;
  }
}

function normalizeBase64(raw: string): string {
  return raw.replace(/\s+/g, '');
}

function mapUrlToAnthropicBlock(rawUrl: string, provider: string): AnthropicContentBlock | null {
  const url = rawUrl.trim();
  if (!url) return null;
  if (isFileSchemeUrl(url)) rejectLocalFileUrl(provider);
  const dataMatch = DATA_URL_BASE64_PATTERN.exec(url);
  if (dataMatch) {
    const mime = dataMatch[1].trim().toLowerCase();
    const data = normalizeBase64(dataMatch[2]);
    if (!data) return null;
    if (mime === 'application/pdf') {
      return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } };
    }
    if (mime.startsWith('image/')) {
      return { type: 'image', source: { type: 'base64', media_type: mime, data } };
    }
    return null;
  }
  if (/^https?:\/\//i.test(url)) {
    if (isPdfHttpUrl(url)) {
      return { type: 'document', source: { type: 'url', url } };
    }
    return { type: 'image', source: { type: 'url', url } };
  }
  return null;
}

function mapDocumentSourceBlock(source: Record<string, unknown>, provider: string): AnthropicContentBlock | null {
  const sourceType = readStringProp(source, 'type');
  if (sourceType === 'base64') {
    const mediaType = readStringProp(source, 'media_type')?.trim().toLowerCase();
    const rawData = readStringProp(source, 'data');
    if (mediaType !== 'application/pdf' || !rawData) return null;
    const data = normalizeBase64(rawData);
    return data ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } } : null;
  }
  if (sourceType === 'url') {
    const url = readStringProp(source, 'url')?.trim();
    if (!url) return null;
    if (isFileSchemeUrl(url)) rejectLocalFileUrl(provider);
    if (/^https?:\/\//i.test(url)) {
      return { type: 'document', source: { type: 'url', url } };
    }
  }
  return null;
}

function mapUserPartToBlock(part: unknown, provider: string): AnthropicContentBlock | null {
  if (typeof part === 'string') {
    return part.length > 0 ? { type: 'text', text: part } : null;
  }
  if (!isRecord(part)) return null;
  const type = readStringProp(part, 'type');

  if (type === 'image_url') {
    const imageUrl = readRecordProp(part, 'image_url');
    const url = imageUrl ? readStringProp(imageUrl, 'url') : undefined;
    return url ? mapUrlToAnthropicBlock(url, provider) : null;
  }
  if (type === 'image') {
    const source = readRecordProp(part, 'source');
    if (!source) return null;
    const sourceType = readStringProp(source, 'type');
    if (sourceType === 'url') {
      const url = readStringProp(source, 'url')?.trim();
      if (!url) return null;
      if (isFileSchemeUrl(url)) rejectLocalFileUrl(provider);
      return /^https?:\/\//i.test(url) ? { type: 'image', source: { type: 'url', url } } : null;
    }
    if (sourceType === 'base64') {
      const mediaType = readStringProp(source, 'media_type')?.trim().toLowerCase();
      const rawData = readStringProp(source, 'data');
      const data = rawData ? normalizeBase64(rawData) : '';
      return mediaType && data ? { type: 'image', source: { type: 'base64', media_type: mediaType, data } } : null;
    }
    return null;
  }
  if (type === 'document') {
    const source = readRecordProp(part, 'source');
    return source ? mapDocumentSourceBlock(source, provider) : null;
  }
  if (type === 'file') {
    const file = readRecordProp(part, 'file');
    const fileData = file ? readStringProp(file, 'file_data') : undefined;
    if (!fileData) return null;
    if (/^(?:data:|https?:|file:)/i.test(fileData.trim())) {
      return mapUrlToAnthropicBlock(fileData, provider);
    }
    const mime = file ? readStringProp(file, 'mime_type')?.trim().toLowerCase() : undefined;
    const filename = file ? readStringProp(file, 'filename')?.trim().toLowerCase() : undefined;
    if (mime === 'application/pdf' || filename?.endsWith('.pdf')) {
      const data = normalizeBase64(fileData);
      return data ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } } : null;
    }
    return null;
  }
  const inlineData = readRecordProp(part, 'inlineData');
  if (inlineData) {
    const mime = readStringProp(inlineData, 'mimeType')?.trim().toLowerCase();
    const rawData = readStringProp(inlineData, 'data');
    const data = rawData ? normalizeBase64(rawData) : '';
    if (!mime || !data) return null;
    if (mime === 'application/pdf') {
      return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } };
    }
    if (mime.startsWith('image/')) {
      return { type: 'image', source: { type: 'base64', media_type: mime, data } };
    }
    return null;
  }
  if (type === 'text') {
    const text = readStringProp(part, 'text');
    return text ? { type: 'text', text } : null;
  }
  return null;
}

function collectExplicitThinkingBlocks(message: OpenAIMessage): AnthropicContentBlock[] {
  const blocks: AnthropicContentBlock[] = [];
  const rawList = readProp(message, 'thinking_blocks') ?? readProp(message, 'thinkingBlocks');
  if (!Array.isArray(rawList)) return blocks;
  for (const item of rawList) {
    if (!isRecord(item)) continue;
    const type = readStringProp(item, 'type');
    if (type === 'thinking') {
      const sig = readStringProp(item, 'signature') ?? readStringProp(item, 'thoughtSignature');
      if (isValidAnthropicThoughtSignature(sig)) {
        blocks.push({
          type: 'thinking',
          thinking: readStringProp(item, 'thinking') ?? '',
          signature: sig,
        });
      }
    } else if (type === 'redacted_thinking') {
      const data = readStringProp(item, 'data') ?? readStringProp(item, 'redactedThinking');
      if (data) blocks.push({ type: 'redacted_thinking', data });
    }
  }
  return blocks;
}

function collectAssistantArrayParts(
  parts: readonly unknown[],
  parseArgs: (raw: string) => Record<string, unknown>,
): { thinkingBlocks: AnthropicContentBlock[]; bodyBlocks: AnthropicContentBlock[] } {
  const thinkingBlocks: AnthropicContentBlock[] = [];
  const bodyBlocks: AnthropicContentBlock[] = [];
  let pendingThinking = '';
  let pendingSignature = '';

  const flushThoughtRun = (): void => {
    if (pendingSignature) {
      thinkingBlocks.push({ type: 'thinking', thinking: pendingThinking, signature: pendingSignature });
    }
    pendingThinking = '';
    pendingSignature = '';
  };

  for (const part of parts) {
    if (typeof part === 'string') {
      flushThoughtRun();
      if (part.length > 0) bodyBlocks.push({ type: 'text', text: part });
      continue;
    }
    if (!isRecord(part)) continue;
    const type = readStringProp(part, 'type');

    if (type === 'thinking') {
      flushThoughtRun();
      const sig = readStringProp(part, 'signature') ?? readStringProp(part, 'thoughtSignature');
      if (isValidAnthropicThoughtSignature(sig)) {
        thinkingBlocks.push({ type: 'thinking', thinking: readStringProp(part, 'thinking') ?? '', signature: sig });
      }
      continue;
    }
    if (type === 'redacted_thinking') {
      flushThoughtRun();
      const data = readStringProp(part, 'data') ?? readStringProp(part, 'redactedThinking');
      if (data) thinkingBlocks.push({ type: 'redacted_thinking', data });
      continue;
    }
    if (readBooleanProp(part, 'thought') === true) {
      const redacted = readStringProp(part, 'redactedThinking') ?? readStringProp(part, 'redacted_thinking');
      if (redacted) {
        flushThoughtRun();
        thinkingBlocks.push({ type: 'redacted_thinking', data: redacted });
        continue;
      }
      const partText = readStringProp(part, 'text') ?? '';
      const rawSig = readStringProp(part, 'thoughtSignature') ?? readStringProp(part, 'thought_signature') ?? '';
      const hasRawSig = rawSig.trim().length > 0;
      const validSig = isValidAnthropicThoughtSignature(rawSig) ? rawSig : '';
      if (pendingSignature) flushThoughtRun();
      if (hasRawSig && !validSig) {
        pendingThinking = '';
        pendingSignature = '';
        continue;
      }
      if (validSig && partText.length > 0 && pendingThinking.length > 0) {
        pendingThinking = '';
      }
      pendingThinking += partText;
      if (validSig) pendingSignature = validSig;
      continue;
    }

    flushThoughtRun();
    if (type === 'text') {
      const text = readStringProp(part, 'text');
      if (text) bodyBlocks.push({ type: 'text', text });
    } else if (type === 'tool_use') {
      const id = readStringProp(part, 'id') ?? '';
      const name = readStringProp(part, 'name') ?? '';
      const rawInput = part.input;
      const input = isRecord(rawInput) ? rawInput : typeof rawInput === 'string' ? parseArgs(rawInput) : {};
      bodyBlocks.push({ type: 'tool_use', id, name, input });
    }
  }

  flushThoughtRun();
  return { thinkingBlocks, bodyBlocks };
}

function collectTopLevelThinkingBlocks(message: OpenAIMessage): AnthropicContentBlock[] {
  const blocks: AnthropicContentBlock[] = [];
  const rawSig = readStringProp(message, 'thoughtSignature') ?? readStringProp(message, 'thought_signature');
  if (isValidAnthropicThoughtSignature(rawSig)) {
    blocks.push({
      type: 'thinking',
      thinking: typeof message.reasoning_content === 'string' ? message.reasoning_content : '',
      signature: rawSig,
    });
  }
  const rawRedacted = readProp(message, 'redactedThinking') ?? readProp(message, 'redacted_thinking');
  if (typeof rawRedacted === 'string' && rawRedacted.length > 0) {
    blocks.push({ type: 'redacted_thinking', data: rawRedacted });
  } else if (Array.isArray(rawRedacted)) {
    for (const entry of rawRedacted) {
      if (typeof entry === 'string' && entry.length > 0) {
        blocks.push({ type: 'redacted_thinking', data: entry });
      }
    }
  }
  return blocks;
}

function convertAssistantMessage(
  message: OpenAIMessage,
  parseArgs: (raw: string) => Record<string, unknown>,
): AnthropicMessage {
  const explicitThinking = collectExplicitThinkingBlocks(message);
  const arrayParts = Array.isArray(message.content)
    ? collectAssistantArrayParts(message.content, parseArgs)
    : { thinkingBlocks: [], bodyBlocks: [] };
  const thinkingBlocks =
    explicitThinking.length > 0 || arrayParts.thinkingBlocks.length > 0
      ? [...explicitThinking, ...arrayParts.thinkingBlocks]
      : collectTopLevelThinkingBlocks(message);
  const hasToolCalls = Boolean(message.tool_calls && message.tool_calls.length > 0);

  if (thinkingBlocks.length === 0 && !hasToolCalls && !Array.isArray(message.content)) {
    return { role: 'assistant', content: typeof message.content === 'string' ? message.content : '' };
  }

  const content: AnthropicContentBlock[] = [...thinkingBlocks];
  if (Array.isArray(message.content)) {
    content.push(...arrayParts.bodyBlocks);
  } else if (typeof message.content === 'string' && message.content.length > 0) {
    content.push({ type: 'text', text: message.content });
  }
  if (message.tool_calls) {
    for (const tc of message.tool_calls) {
      content.push({
        type: 'tool_use',
        id: tc.id,
        name: tc.function.name,
        input: parseArgs(tc.function.arguments),
      });
    }
  }
  return { role: 'assistant', content: content.length > 0 ? content : '' };
}

function convertToolResultContent(
  rawContent: OpenAIMessage['content'],
  provider: string,
): string | AnthropicContentBlock[] {
  if (typeof rawContent === 'string') return rawContent;
  if (!Array.isArray(rawContent)) return '';
  const blocks: AnthropicContentBlock[] = [];
  for (const part of rawContent) {
    const mapped = mapUserPartToBlock(part, provider);
    if (mapped) blocks.push(mapped);
  }
  return blocks.length > 0 ? blocks : '';
}

function isToolResultError(message: OpenAIMessage): boolean {
  const snake = readBooleanProp(message, 'is_error');
  if (snake !== undefined) return snake;
  const camel = readBooleanProp(message, 'isError');
  return camel === true;
}

function mapAnthropicStopReason(reason: unknown): string | undefined {
  if (typeof reason !== 'string' || !reason) return undefined;
  if (reason === 'end_turn' || reason === 'stop_sequence' || reason === 'tool_use') return 'STOP';
  if (reason === 'max_tokens') return 'MAX_TOKENS';
  if (reason === 'refusal') return 'SAFETY';
  return reason.toUpperCase();
}

function parseSseDataLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('event:')) return null;
  const match = /^data:\s*(.*)$/.exec(trimmed);
  return match ? match[1].trim() : null;
}

export class AnthropicAdapter implements ModelAdapter {
  provider = 'anthropic';
  protected baseUrl: string;
  protected apiKey: string;

  constructor(baseUrl: string, apiKey: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
  }

  static clearCompatOptOuts(): void {
    clearAnthropicCompatOptOuts();
  }

  /** Endpoint path — '/messages' for Anthropic and compatible gateways. */
  protected endpointPath(): string {
    return '/messages';
  }

  /** Request headers. Overridden by gateway adapters (Bearer + session). */
  protected buildHeaders(_config?: Record<string, unknown>): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'x-api-key': this.apiKey,
      'anthropic-version': '2023-06-01',
    };
  }

  /**
   * Thinking budget for legacy `thinking: { type: 'enabled', budget_tokens }`.
   * Returns null when thinking should be off. Accepts effort strings directly
   * so widened `ReasoningEffort` values (`none`/`minimal`/`xhigh`) work seamlessly.
   */
  protected thinkingBudget(maxTokens: number, config?: Record<string, unknown>): number | null {
    const compactionEffort = normalizeEffortString(config?.compactionEffort);
    if (compactionEffort === 'none') return null;

    if (compactionEffort === undefined) {
      const explicitBudget = readExplicitThinkingBudget(config);
      if (explicitBudget !== undefined) {
        if (explicitBudget === 0) return null;
        if (explicitBudget < MIN_ANTHROPIC_THINKING_BUDGET || explicitBudget >= maxTokens) {
          throw new Error('Anthropic thinkingBudget must be at least 1024 and smaller than maxOutputTokens.');
        }
        return explicitBudget;
      }
    }

    const reasoningEffort = compactionEffort ?? readConfiguredEffort(config);
    if (!reasoningEffort || reasoningEffort === 'none') return null;
    if (maxTokens <= MIN_ANTHROPIC_THINKING_BUDGET) {
      throw new Error('Thinking requires maxOutputTokens greater than 1024');
    }
    if (compactionEffort === 'low' || compactionEffort === 'minimal') {
      return MIN_ANTHROPIC_THINKING_BUDGET;
    }
    const targetBudget = LEGACY_EFFORT_BUDGETS[reasoningEffort] ?? LEGACY_EFFORT_BUDGETS.medium;
    return Math.max(MIN_ANTHROPIC_THINKING_BUDGET, Math.min(targetBudget, maxTokens - 1));
  }

  async *stream(
    model: string,
    messages: OpenAIMessage[],
    tools?: Record<string, unknown>,
    config?: Record<string, unknown>,
    signal?: AbortSignal,
    system?: string,
  ): AsyncGenerator<AnthropicStreamChunk> {
    const hasLeadingSameSystem =
      typeof system === 'string' &&
      system.length > 0 &&
      messages.length > 0 &&
      messages[0].role === 'system' &&
      extractMessageText(messages[0].content) === system;
    const finalMessages =
      typeof system === 'string' && system.length > 0 && !hasLeadingSameSystem
        ? [{ role: 'system' as const, content: system }, ...messages]
        : messages;
    const body = this.buildRequest(model, finalMessages, tools, config);
    const response = await this.fetchResponse(body, signal, config);
    if (!response.body) {
      throw new Error(`[${this.provider}] Empty response body`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const toolBlocks = new Map<number, PendingToolBlock>();
    const pendingSignatures = new Map<number, string>();
    let uncachedInputTokens: number | undefined;
    let cacheCreationInputTokens: number | undefined;
    let cacheReadInputTokens: number | undefined;
    let outputTokens: number | undefined;
    let hasUsage = false;
    let finishReason: string | undefined;
    let emittedDone = false;

    const mergeUsage = (raw: unknown): void => {
      if (!isRecord(raw)) return;
      if (typeof raw.input_tokens === 'number') { uncachedInputTokens = raw.input_tokens; hasUsage = true; }
      if (typeof raw.cache_creation_input_tokens === 'number') { cacheCreationInputTokens = raw.cache_creation_input_tokens; hasUsage = true; }
      if (typeof raw.cache_read_input_tokens === 'number') { cacheReadInputTokens = raw.cache_read_input_tokens; hasUsage = true; }
      if (typeof raw.output_tokens === 'number') { outputTokens = raw.output_tokens; hasUsage = true; }
    };

    const buildUsage = (): StreamUsage | undefined => {
      if (!hasUsage) return undefined;
      const usage: StreamUsage = {};
      const hasInput =
        uncachedInputTokens !== undefined ||
        cacheCreationInputTokens !== undefined ||
        cacheReadInputTokens !== undefined;
      if (hasInput) {
        usage.inputTokens =
          (uncachedInputTokens ?? 0) +
          (cacheCreationInputTokens ?? 0) +
          (cacheReadInputTokens ?? 0);
      }
      if (outputTokens !== undefined) usage.outputTokens = outputTokens;
      if (cacheReadInputTokens !== undefined) usage.cachedTokens = cacheReadInputTokens;
      if (usage.inputTokens !== undefined && usage.outputTokens !== undefined) {
        usage.totalTokens = usage.inputTokens + usage.outputTokens;
      }
      return usage;
    };

    const appendSignature = (idx: number, sig: string): void => {
      if (!sig) return;
      pendingSignatures.set(idx, (pendingSignatures.get(idx) ?? '') + sig);
    };

    const flushSignatureAt = function* (idx: number): Generator<AnthropicStreamChunk> {
      const sig = pendingSignatures.get(idx);
      if (sig === undefined) return;
      pendingSignatures.delete(idx);
      if (sig.length > 0) {
        yield { type: 'thought', content: '', thoughtSignature: sig };
      }
    };

    const flushAllPendingSignatures = function* (): Generator<AnthropicStreamChunk> {
      const indices = [...pendingSignatures.keys()].sort((a, b) => a - b);
      for (const idx of indices) {
        yield* flushSignatureAt(idx);
      }
    };

    const flushAllToolBlocks = function* (adapter: AnthropicAdapter): Generator<AnthropicStreamChunk> {
      for (const [, block] of toolBlocks) {
        yield {
          type: 'tool-call',
          ...(block.id ? { id: block.id } : {}),
          name: block.name,
          args: adapter.parseToolArgs(block.args),
        };
      }
      toolBlocks.clear();
    };

    const handleEvent = function* (
      adapter: AnthropicAdapter,
      event: Record<string, unknown>,
    ): Generator<AnthropicStreamChunk, boolean> {
      const eventType = readStringProp(event, 'type');
      const idx = typeof event.index === 'number' && Number.isFinite(event.index) ? event.index : 0;

      if (eventType === 'message_start') {
        const message = readRecordProp(event, 'message');
        mergeUsage(message?.usage);
        return false;
      }
      if (eventType === 'content_block_start') {
        const block = readRecordProp(event, 'content_block');
        const blockType = block ? readStringProp(block, 'type') : undefined;
        if (block && blockType === 'thinking') {
          const initialSig = readStringProp(block, 'signature');
          if (initialSig) appendSignature(idx, initialSig);
          const initialThinking = readStringProp(block, 'thinking');
          if (initialThinking) {
            yield { type: 'thought', content: initialThinking };
          }
        } else if (block && blockType === 'redacted_thinking') {
          const data = readStringProp(block, 'data');
          if (data) {
            yield { type: 'thought', content: '', redactedThinking: data };
          }
        } else if (block && blockType === 'text') {
          const initialText = readStringProp(block, 'text');
          if (initialText) {
            yield { type: 'text', content: initialText };
          }
        } else if (block && blockType === 'tool_use' && typeof event.index === 'number') {
          const rawInput = block.input;
          const hasInitialInput = isRecord(rawInput) && Object.keys(rawInput).length > 0;
          toolBlocks.set(event.index, {
            id: readStringProp(block, 'id'),
            name: readStringProp(block, 'name') ?? '',
            args: hasInitialInput ? JSON.stringify(rawInput) : '',
            hasInitialInput,
          });
        }
        return false;
      }
      if (eventType === 'content_block_delta') {
        const delta = readRecordProp(event, 'delta');
        if (!delta) return false;
        const deltaType = readStringProp(delta, 'type');
        if (deltaType === 'thinking_delta' || deltaType === 'thinking') {
          const thinking = readStringProp(delta, 'thinking');
          if (thinking) yield { type: 'thought', content: thinking };
        }
        if (deltaType === 'signature_delta') {
          const sig = readStringProp(delta, 'signature');
          if (sig) appendSignature(idx, sig);
        }
        const text = readStringProp(delta, 'text');
        if (text) {
          yield { type: 'text', content: text };
        }
        const partialJson = readStringProp(delta, 'partial_json');
        if (partialJson && typeof event.index === 'number') {
          const block = toolBlocks.get(event.index);
          if (block) {
            if (block.hasInitialInput) {
              block.args = partialJson;
              block.hasInitialInput = false;
            } else {
              block.args += partialJson;
            }
          }
        }
        return false;
      }
      if (eventType === 'content_block_stop') {
        yield* flushSignatureAt(idx);
        if (typeof event.index === 'number') {
          const block = toolBlocks.get(event.index);
          if (block) {
            yield {
              type: 'tool-call',
              ...(block.id ? { id: block.id } : {}),
              name: block.name,
              args: adapter.parseToolArgs(block.args),
            };
            toolBlocks.delete(event.index);
          }
        }
        return false;
      }
      if (eventType === 'message_delta') {
        const delta = readRecordProp(event, 'delta');
        const mappedReason = mapAnthropicStopReason(delta?.stop_reason);
        if (mappedReason) {
          finishReason = mappedReason;
          yield* flushAllPendingSignatures();
        }
        mergeUsage(event.usage);
        return false;
      }
      if (eventType === 'message_stop') {
        yield* flushAllPendingSignatures();
        yield* flushAllToolBlocks(adapter);
        emittedDone = true;
        const finalUsage = buildUsage();
        yield {
          type: 'done',
          ...(finishReason ? { finishReason } : {}),
          ...(finalUsage ? { usage: finalUsage } : {}),
        };
        return true;
      }
      if (eventType === 'error') {
        const errRecord = readRecordProp(event, 'error');
        const errMessage = errRecord ? readStringProp(errRecord, 'message') : undefined;
        throw new Error(`[${adapter.provider}] ${errMessage || 'Upstream reported a stream error'}`);
      }
      return false;
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const data = parseSseDataLine(line);
          if (data === null) continue;
          if (data === '[DONE]') {
            yield* flushAllPendingSignatures();
            yield* flushAllToolBlocks(this);
            emittedDone = true;
            const finalUsage = buildUsage();
            yield {
              type: 'done',
              ...(finishReason ? { finishReason } : {}),
              ...(finalUsage ? { usage: finalUsage } : {}),
            };
            return;
          }
          let parsed: unknown;
          try { parsed = JSON.parse(data); } catch { continue; }
          if (!isRecord(parsed)) continue;
          const gen = handleEvent(this, parsed);
          let step = gen.next();
          while (!step.done) {
            yield step.value;
            step = gen.next();
          }
          if (step.value) return;
        }
      }
      if (buffer.trim()) {
        const data = parseSseDataLine(buffer);
        if (data && data !== '[DONE]') {
          let parsed: unknown;
          let parsedOk = false;
          try {
            parsed = JSON.parse(data);
            parsedOk = isRecord(parsed);
          } catch { /* ignore trailing malformed fragment */ }
          if (parsedOk && isRecord(parsed)) {
            const gen = handleEvent(this, parsed);
            let step = gen.next();
            while (!step.done) {
              yield step.value;
              step = gen.next();
            }
            if (step.value) return;
          }
        }
      }
      yield* flushAllPendingSignatures();
      yield* flushAllToolBlocks(this);
      if (!emittedDone && (finishReason || hasUsage)) {
        const finalUsage = buildUsage();
        yield {
          type: 'done',
          ...(finishReason ? { finishReason } : {}),
          ...(finalUsage ? { usage: finalUsage } : {}),
        };
      }
    } finally {
      reader.releaseLock();
    }
  }

  protected buildRequest(
    model: string,
    messages: OpenAIMessage[],
    tools?: Record<string, unknown>,
    config?: Record<string, unknown>,
  ): Record<string, unknown> {
    const optOutKey = compatOptOutKey(this.baseUrl, model);
    const skipCacheControl = config?.skipCacheControl === true || hasCompatOptOut(cacheControlOptOut, optOutKey);
    const skipStopSequences = hasCompatOptOut(stopSequencesOptOut, optOutKey);
    let breakpoints = 0;

    const { system, nonSystemMessages, usedBreakpoint } = buildSystemBlocks(
      messages,
      !skipCacheControl && breakpoints < MAX_ANTHROPIC_CACHE_BREAKPOINTS,
    );
    if (usedBreakpoint) breakpoints += 1;

    const maxTokens = parsePositiveInt(config?.maxTokens) ?? DEFAULT_ANTHROPIC_MAX_TOKENS;
    const body: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      stream: true,
      messages: this.convertMessages(nonSystemMessages),
    };
    if (system) {
      body.system = system;
    }

    if (tools && Object.keys(tools).length > 0) {
      const anthropicTools: AnthropicToolDef[] = Object.entries(tools).map(([name, rawTool]) => {
        const tool = isRecord(rawTool) ? rawTool : {};
        const rawParams = readRecordProp(tool, 'parameters');
        return {
          name,
          description: readStringProp(tool, 'description') ?? '',
          input_schema: rawParams ?? { type: 'object', properties: {} },
        };
      });
      if (!skipCacheControl && breakpoints < MAX_ANTHROPIC_CACHE_BREAKPOINTS) {
        anthropicTools[anthropicTools.length - 1].cache_control = { type: 'ephemeral' };
        breakpoints += 1;
      }
      body.tools = anthropicTools;
      const toolChoice = normalizeAnthropicToolChoice(config);
      if (toolChoice) body.tool_choice = toolChoice;
    }

    this.applyThinkingConfig(body, model, maxTokens, config);

    if (isThinkingActive(body)) {
      delete body.temperature;
      delete body.top_p;
      delete body.top_k;
      downgradeToolChoiceForThinking(body);
    } else {
      if (config?.temperature != null) body.temperature = config.temperature;
      if (config?.topP != null) body.top_p = config.topP;
      if (config?.topK != null) body.top_k = config.topK;
    }

    if (!skipStopSequences && Array.isArray(config?.stopSequences)) {
      const stops = config.stopSequences.filter((s): s is string => typeof s === 'string' && s.length > 0);
      if (stops.length > 0) body.stop_sequences = stops;
    }

    return body;
  }

  private applyEffortConfig(
    body: Record<string, unknown>,
    model: string,
    maxTokens: number,
    effort: string,
    isCompaction: boolean,
    config?: Record<string, unknown>,
  ): void {
    if (effort === 'none') {
      if (!isAdaptiveAnthropicModel(model) && !hasNoThinkPrefix(model)) {
        body.thinking = { type: 'disabled' };
      }
      return;
    }
    if (isAdaptiveAnthropicModel(model)) {
      const existingOutput =
        (config ? readRecordProp(config, 'outputConfig') ?? readRecordProp(config, 'output_config') : undefined) ?? {};
      body.thinking = { type: 'adaptive' };
      body.output_config = { ...existingOutput, effort: mapAdaptiveEffort(effort) };
      return;
    }
    const effectiveConfig = isCompaction ? { ...config, compactionEffort: effort } : config;
    const budget = this.thinkingBudget(maxTokens, effectiveConfig);
    if (budget !== null) {
      body.thinking = { type: 'enabled', budget_tokens: budget };
    }
  }

  private applyThinkingConfig(
    body: Record<string, unknown>,
    model: string,
    maxTokens: number,
    config?: Record<string, unknown>,
  ): void {
    const compactionEffort = normalizeEffortString(config?.compactionEffort);
    if (compactionEffort !== undefined) {
      this.applyEffortConfig(body, model, maxTokens, compactionEffort, true, config);
      return;
    }

    const explicitBudget = readExplicitThinkingBudget(config);
    if (explicitBudget !== undefined) {
      if (explicitBudget === 0) {
        body.thinking = { type: 'disabled' };
        return;
      }
      if (explicitBudget < MIN_ANTHROPIC_THINKING_BUDGET || explicitBudget >= maxTokens) {
        throw new Error('Anthropic thinkingBudget must be at least 1024 and smaller than maxOutputTokens.');
      }
      body.thinking = { type: 'enabled', budget_tokens: explicitBudget };
      return;
    }

    const effort = readConfiguredEffort(config);
    if (effort === undefined) return;
    if (hasNoThinkPrefix(model) && config?.supportsThinking !== true) return;
    this.applyEffortConfig(body, model, maxTokens, effort, false, config);
  }

  protected convertMessages(messages: OpenAIMessage[]): AnthropicMessage[] {
    const result: AnthropicMessage[] = [];
    let prevWasToolResult = false;

    for (const m of messages) {
      if (m.role === 'tool') {
        const block: AnthropicContentBlock = {
          type: 'tool_result',
          tool_use_id: m.tool_call_id || '',
          content: convertToolResultContent(m.content, this.provider),
          ...(isToolResultError(m) ? { is_error: true } : {}),
        };
        const last = result[result.length - 1];
        if (prevWasToolResult && last && Array.isArray(last.content)) {
          last.content.push(block);
        } else {
          result.push({ role: 'user', content: [block] });
        }
        prevWasToolResult = true;
        continue;
      }

      prevWasToolResult = false;
      if (m.role === 'assistant') {
        result.push(convertAssistantMessage(m, (raw) => this.parseToolArgs(raw)));
        continue;
      }

      if (Array.isArray(m.content)) {
        const blocks: AnthropicContentBlock[] = [];
        for (const p of m.content) {
          const mapped = mapUserPartToBlock(p, this.provider);
          if (mapped) blocks.push(mapped);
        }
        if (blocks.length > 0) {
          result.push({ role: m.role, content: blocks });
          continue;
        }
      }
      result.push({ role: m.role, content: typeof m.content === 'string' ? m.content : '' });
    }
    return result;
  }

  protected async fetchResponse(
    body: Record<string, unknown>,
    signal?: AbortSignal,
    config?: Record<string, unknown>,
  ): Promise<Response> {
    const model = readStringProp(body, 'model') ?? '';
    const optOutKey = compatOptOutKey(this.baseUrl, model);
    let currentBody = body;
    if (hasCompatOptOut(cacheControlOptOut, optOutKey) && hasAnthropicCacheControl(currentBody)) {
      currentBody = stripAnthropicCacheControl(currentBody);
    }
    if (hasCompatOptOut(stopSequencesOptOut, optOutKey) && hasStopSequences(currentBody)) {
      currentBody = stripStopSequences(currentBody);
    }

    let retriedWithoutCacheControl = false;
    let retriedWithoutStopSequences = false;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const serialized = JSON.stringify(currentBody);
      const response = await poolFetch(`${this.baseUrl}${this.endpointPath()}`, {
        method: 'POST',
        headers: this.buildHeaders(config),
        body: serialized,
        signal,
      });
      if (response.ok) {
        if (retriedWithoutCacheControl) markCompatOptOut(cacheControlOptOut, optOutKey);
        if (retriedWithoutStopSequences) markCompatOptOut(stopSequencesOptOut, optOutKey);
        return response;
      }

      const err = await response.text().catch(() => 'unknown');
      const isCompatStatus = response.status === 400 || response.status === 422;
      if (isCompatStatus && !OVERFLOW_ERROR_PATTERN.test(err)) {
        const shouldStripCache =
          !retriedWithoutCacheControl &&
          hasAnthropicCacheControl(currentBody) &&
          /\bcache_control\b/i.test(err);
        const shouldStripStop =
          !retriedWithoutStopSequences &&
          hasStopSequences(currentBody) &&
          isStopSequencesUnsupportedError(err);
        if (shouldStripCache || shouldStripStop) {
          if (shouldStripCache) {
            currentBody = stripAnthropicCacheControl(currentBody);
            retriedWithoutCacheControl = true;
          }
          if (shouldStripStop) {
            currentBody = stripStopSequences(currentBody);
            retriedWithoutStopSequences = true;
          }
          continue;
        }
      }

      const rawMessages = Array.isArray(currentBody.messages) ? currentBody.messages : [];
      const rawTools = Array.isArray(currentBody.tools) ? currentBody.tools : [];
      logger.debug(`[${this.provider}] rejected request metadata`, {
        status: response.status,
        model: currentBody.model,
        stream: currentBody.stream,
        messageCount: rawMessages.length,
        roles: rawMessages.map((m) => (isRecord(m) ? String(m.role ?? 'unknown') : 'unknown')),
        toolCount: rawTools.length,
        bodyKeys: Object.keys(currentBody),
        bodyBytes: Buffer.byteLength(serialized, 'utf8'),
      });
      throw new Error(`[${this.provider}] API error ${response.status}: ${err}`);
    }

    throw new Error(`[${this.provider}] API error: retry budget exhausted`);
  }

  private parseToolArgs(raw: string): Record<string, unknown> {
    return parseToolArgs(raw);
  }
}
