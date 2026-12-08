import type { OpenAIMessage } from '../mapper.js';
import type { StreamChunk, StreamUsage, ModelAdapter } from './types.js';
import { poolFetch } from '../http-pool.js';
import { getEffortForModel } from '../reasoning-effort.js';
import { logger } from '../logger.js';
import { parseToolArgs } from '@custgrav/kernel';
import { openAIEndpoint, workersAIBaseUrl } from '../support.js';
import {
  COMPAT_OPT_OUT_MAX,
  CompatOptOutCache,
  compatOptOutKey,
  hasNoThinkPrefix,
  isGatewayUnknownParameterErrorBody,
  isOpenAIKeepaliveChunk,
  resolveDeltaToolIndex,
  safeTokenCount,
  type ToolCallBuffer,
} from '@custgrav/kernel';

const OPEN_THINK = '<think>';
const CLOSE_THINK = '</think>';

export { COMPAT_OPT_OUT_MAX, resolveDeltaToolIndex, type ToolCallBuffer };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isReasoningOrModernOpenAIModel(model: string): boolean {
  const lower = model.trim().toLowerCase();
  const isOSeries = /(?:^|\/)o[1-4](?:$|-)/i.test(lower);
  const isGpt5Plus = /(?:^|\/)gpt-[5-9](?:$|[.-])|(?:^|\/|-)codex(?:$|[.-])/i.test(lower);
  const isThinking =
    !hasNoThinkPrefix(lower) && /(?:^|\/|-)(?:thinking|reasoning|reasoner)(?:$|-)|(?:^|\/|-)r[12](?:$|-)/i.test(lower);
  return isOSeries || isGpt5Plus || isThinking;
}

function isDeepSeekReasoningModel(model: string): boolean {
  return /deepseek[-/._]?(?:reasoner|r[12]|v3\.2)(?:$|[-/._:])/i.test(model.trim().toLowerCase());
}

function createRetryableStreamError(provider: string): Error & { retryable: boolean; status: number } {
  return Object.assign(new Error(`[${provider}] Upstream reported a stream error`), {
    retryable: true,
    status: 502,
  });
}

export function isKeepaliveChunk(chunk: unknown): boolean {
  if (!isOpenAIKeepaliveChunk(chunk)) return false;
  if (!isRecord(chunk)) return false;
  return !(isRecord(chunk.usage) && Object.keys(chunk.usage).length > 0);
}

function mapOpenAIFinishReason(reason: unknown): string | undefined {
  if (typeof reason !== 'string' || !reason) return undefined;
  if (reason === 'stop' || reason === 'tool_calls' || reason === 'function_call') return 'STOP';
  if (reason === 'length') return 'MAX_TOKENS';
  if (reason === 'content_filter') return 'SAFETY';
  return reason.toUpperCase();
}

export function extractOpenAIUsage(raw: unknown): StreamUsage | undefined {
  if (!isRecord(raw)) return undefined;
  const usage: StreamUsage = {};
  let hasAny = false;
  const prompt = safeTokenCount(raw.prompt_tokens);
  if (prompt !== undefined) {
    usage.inputTokens = prompt;
    hasAny = true;
  }
  const rawCompletion = safeTokenCount(raw.completion_tokens);
  const promptDetails = isRecord(raw.prompt_tokens_details) ? raw.prompt_tokens_details : undefined;
  const completionDetails = isRecord(raw.completion_tokens_details) ? raw.completion_tokens_details : undefined;
  const cached =
    safeTokenCount(promptDetails?.cached_tokens) ??
    safeTokenCount(raw.prompt_cache_hit_tokens) ??
    safeTokenCount(raw.cached_tokens);
  if (cached !== undefined) {
    usage.cachedTokens = cached;
    hasAny = true;
  }
  const thought = safeTokenCount(completionDetails?.reasoning_tokens) ?? safeTokenCount(raw.reasoning_tokens);
  if (thought !== undefined) {
    usage.thoughtTokens = thought;
    hasAny = true;
  }
  if (rawCompletion !== undefined) {
    // OpenAI completion_tokens includes reasoning_tokens; subtract so server.ts never double-counts.
    usage.outputTokens = thought !== undefined ? Math.max(0, rawCompletion - thought) : rawCompletion;
    hasAny = true;
  }
  const total = safeTokenCount(raw.total_tokens);
  if (total !== undefined) {
    usage.totalTokens = total;
    hasAny = true;
  } else if (usage.inputTokens !== undefined && usage.outputTokens !== undefined) {
    usage.totalTokens = usage.inputTokens + usage.outputTokens + (usage.thoughtTokens ?? 0);
    hasAny = true;
  }
  return hasAny ? usage : undefined;
}

function resolveToolChoiceSpec(
  config?: Record<string, unknown>,
): { kind: 'mode'; mode: 'auto' | 'none' | 'required' } | { kind: 'tool'; name: string } | undefined {
  if (!config) return undefined;
  const rawChoice = config.toolChoice ?? config.tool_choice;
  if (typeof rawChoice === 'string') {
    const mode = rawChoice.trim().toLowerCase();
    if (mode === 'auto') return { kind: 'mode', mode: 'auto' };
    if (mode === 'none') return { kind: 'mode', mode: 'none' };
    if (mode === 'required' || mode === 'any') return { kind: 'mode', mode: 'required' };
  } else if (isRecord(rawChoice)) {
    const type = typeof rawChoice.type === 'string' ? rawChoice.type.trim().toLowerCase() : '';
    if (type === 'auto') return { kind: 'mode', mode: 'auto' };
    if (type === 'none') return { kind: 'mode', mode: 'none' };
    if (type === 'required' || type === 'any') return { kind: 'mode', mode: 'required' };
    if (type === 'function' || type === 'tool') {
      const fn = isRecord(rawChoice.function) ? rawChoice.function : undefined;
      const name =
        (typeof fn?.name === 'string' && fn.name.trim()) ||
        (typeof rawChoice.name === 'string' && rawChoice.name.trim()) ||
        '';
      if (name) return { kind: 'tool', name };
    }
  }
  const toolConfig = isRecord(config.toolConfig) ? config.toolConfig : undefined;
  const fcConfig = toolConfig
    ? isRecord(toolConfig.functionCallingConfig)
      ? toolConfig.functionCallingConfig
      : isRecord(toolConfig.function_calling_config)
        ? toolConfig.function_calling_config
        : undefined
    : undefined;
  const mode = typeof fcConfig?.mode === 'string' ? fcConfig.mode.trim().toUpperCase() : '';
  if (mode === 'AUTO') return { kind: 'mode', mode: 'auto' };
  if (mode === 'NONE') return { kind: 'mode', mode: 'none' };
  if (mode === 'ANY') {
    const allowed = Array.isArray(fcConfig?.allowedFunctionNames)
      ? fcConfig.allowedFunctionNames
      : Array.isArray(fcConfig?.allowed_function_names)
        ? fcConfig.allowed_function_names
        : undefined;
    if (allowed && allowed.length === 1 && typeof allowed[0] === 'string' && allowed[0].trim()) {
      return { kind: 'tool', name: allowed[0].trim() };
    }
    return { kind: 'mode', mode: 'required' };
  }
  return undefined;
}

export function mapOpenAIToolChoice(config?: Record<string, unknown>): unknown {
  const spec = resolveToolChoiceSpec(config);
  if (!spec) return undefined;
  return spec.kind === 'mode' ? spec.mode : { type: 'function', function: { name: spec.name } };
}

export function mapResponsesToolChoice(config?: Record<string, unknown>): unknown {
  const spec = resolveToolChoiceSpec(config);
  if (!spec) return undefined;
  return spec.kind === 'mode' ? spec.mode : { type: 'function', name: spec.name };
}

function getExplicitReasoningEffort(config?: Record<string, unknown>): string | undefined {
  if (!config) return undefined;
  const providerOptions = isRecord(config.providerOptions) ? config.providerOptions : undefined;
  const openaiOptions = isRecord(providerOptions?.openai) ? providerOptions.openai : undefined;
  const effort = openaiOptions?.reasoningEffort;
  return typeof effort === 'string' && effort ? effort : undefined;
}

function longestPartialPrefixSuffix(text: string, tokens: readonly string[]): number {
  let longest = 0;
  for (const token of tokens) {
    const maxLen = Math.min(text.length, token.length - 1);
    for (let len = maxLen; len > longest; len--) {
      if (text.endsWith(token.slice(0, len))) {
        longest = len;
        break;
      }
    }
  }
  return longest;
}

function createThinkTagParser(getSessionId?: () => string | undefined) {
  let pending = '';
  let inThink = false;
  let fence: { char: '`' | '~'; len: number } | null = null;
  let inlineCodeLen = 0;
  let atLineStart = true;

  const makeChunk = (type: 'text' | 'thought', content: string): StreamChunk => {
    const sessionId = getSessionId?.();
    return sessionId ? { type, content, sessionId } : { type, content };
  };

  return {
    *push(text: string): Generator<StreamChunk> {
      pending += text;
      while (pending.length > 0) {
        if (inThink) {
          const endIdx = pending.indexOf(CLOSE_THINK);
          if (endIdx >= 0) {
            if (endIdx > 0) yield makeChunk('thought', pending.slice(0, endIdx));
            pending = pending.slice(endIdx + CLOSE_THINK.length);
            inThink = false;
            atLineStart = false;
            continue;
          }
          const keep = longestPartialPrefixSuffix(pending, [CLOSE_THINK]);
          const emitLen = pending.length - keep;
          if (emitLen > 0) {
            yield makeChunk('thought', pending.slice(0, emitLen));
            pending = pending.slice(emitLen);
          }
          break;
        }

        if (fence) {
          const nlIdx = pending.indexOf('\n');
          if (nlIdx >= 0) {
            const line = pending.slice(0, nlIdx + 1);
            if (atLineStart) {
              const stripped = line.replace(/\r?\n$/, '');
              const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(stripped);
              if (m && m[1][0] === fence.char && m[1].length >= fence.len) {
                fence = null;
              }
            }
            yield makeChunk('text', line);
            pending = pending.slice(nlIdx + 1);
            atLineStart = true;
            continue;
          }
          if (!atLineStart) {
            yield makeChunk('text', pending);
            pending = '';
            break;
          }
          const fenceChar = fence.char;
          const partialCloseRe = new RegExp(`^ {0,3}${fenceChar}*[ \\t]*\\r?$`);
          if (partialCloseRe.test(pending)) {
            break;
          }
          yield makeChunk('text', pending);
          pending = '';
          atLineStart = false;
          break;
        }

        if (inlineCodeLen > 0) {
          const blankMatch = /\r?\n\r?\n/.exec(pending);
          const btIdx = pending.indexOf('`');
          if (blankMatch && (btIdx < 0 || blankMatch.index < btIdx)) {
            const cut = blankMatch.index + blankMatch[0].length;
            yield makeChunk('text', pending.slice(0, cut));
            pending = pending.slice(cut);
            inlineCodeLen = 0;
            atLineStart = true;
            continue;
          }
          if (btIdx >= 0) {
            if (btIdx > 0) {
              const prefix = pending.slice(0, btIdx);
              yield makeChunk('text', prefix);
              atLineStart = prefix.endsWith('\n');
              pending = pending.slice(btIdx);
            }
            let runEnd = 0;
            while (runEnd < pending.length && pending[runEnd] === '`') runEnd++;
            if (runEnd === pending.length) break;
            yield makeChunk('text', pending.slice(0, runEnd));
            pending = pending.slice(runEnd);
            atLineStart = false;
            if (runEnd === inlineCodeLen) inlineCodeLen = 0;
            continue;
          }
          const hold = pending.endsWith('\r\n') ? 2 : pending.endsWith('\n') || pending.endsWith('\r') ? 1 : 0;
          const emitLen = pending.length - hold;
          if (emitLen > 0) {
            const chunk = pending.slice(0, emitLen);
            yield makeChunk('text', chunk);
            atLineStart = chunk.endsWith('\n');
            pending = pending.slice(emitLen);
          }
          break;
        }

        if (atLineStart) {
          let spaces = 0;
          while (spaces < pending.length && spaces < 3 && pending[spaces] === ' ') spaces++;
          if (spaces === pending.length && spaces <= 3) break;
          const ch = pending[spaces];
          if (ch === '`' || ch === '~') {
            let runEnd = spaces;
            while (runEnd < pending.length && pending[runEnd] === ch) runEnd++;
            if (runEnd === pending.length) break;
            const runLen = runEnd - spaces;
            if (runLen >= 3) {
              const nlIdx = pending.indexOf('\n', runEnd);
              if (ch === '`') {
                const infoEnd = nlIdx >= 0 ? nlIdx : pending.length;
                const infoStr = pending.slice(runEnd, infoEnd);
                if (infoStr.includes('`')) {
                  yield makeChunk('text', pending.slice(0, runEnd));
                  pending = pending.slice(runEnd);
                  inlineCodeLen = runLen;
                  atLineStart = false;
                  continue;
                }
                if (nlIdx < 0) break;
                yield makeChunk('text', pending.slice(0, nlIdx + 1));
                pending = pending.slice(nlIdx + 1);
                fence = { char: '`', len: runLen };
                atLineStart = true;
                continue;
              }
              if (nlIdx >= 0) {
                yield makeChunk('text', pending.slice(0, nlIdx + 1));
                pending = pending.slice(nlIdx + 1);
                fence = { char: '~', len: runLen };
                atLineStart = true;
              } else {
                yield makeChunk('text', pending.slice(0, runEnd));
                pending = pending.slice(runEnd);
                fence = { char: '~', len: runLen };
                atLineStart = false;
              }
              continue;
            }
            yield makeChunk('text', pending.slice(0, runEnd));
            pending = pending.slice(runEnd);
            if (ch === '`') inlineCodeLen = runLen;
            atLineStart = false;
            continue;
          }
        }

        const nlIdx = pending.indexOf('\n');
        const btIdx = pending.indexOf('`');
        const thinkIdx = pending.indexOf(OPEN_THINK);
        const candidates = [
          nlIdx >= 0 ? { kind: 'nl' as const, idx: nlIdx } : null,
          btIdx >= 0 ? { kind: 'bt' as const, idx: btIdx } : null,
          thinkIdx >= 0 ? { kind: 'think' as const, idx: thinkIdx } : null,
        ].filter((c): c is NonNullable<typeof c> => c !== null);

        if (candidates.length > 0) {
          candidates.sort((a, b) => a.idx - b.idx);
          const first = candidates[0];
          if (first.kind === 'nl') {
            yield makeChunk('text', pending.slice(0, first.idx + 1));
            pending = pending.slice(first.idx + 1);
            atLineStart = true;
            continue;
          }
          if (first.kind === 'think') {
            if (first.idx > 0) yield makeChunk('text', pending.slice(0, first.idx));
            pending = pending.slice(first.idx + OPEN_THINK.length);
            inThink = true;
            atLineStart = false;
            continue;
          }
          if (first.idx > 0) {
            yield makeChunk('text', pending.slice(0, first.idx));
            pending = pending.slice(first.idx);
            atLineStart = false;
          }
          let runEnd = 0;
          while (runEnd < pending.length && pending[runEnd] === '`') runEnd++;
          if (runEnd === pending.length) break;
          yield makeChunk('text', pending.slice(0, runEnd));
          pending = pending.slice(runEnd);
          inlineCodeLen = runEnd;
          atLineStart = false;
          continue;
        }

        const keep = longestPartialPrefixSuffix(pending, [OPEN_THINK]);
        const emitLen = pending.length - keep;
        if (emitLen > 0) {
          yield makeChunk('text', pending.slice(0, emitLen));
          pending = pending.slice(emitLen);
          atLineStart = false;
        }
        break;
      }
    },
    *flush(): Generator<StreamChunk> {
      if (pending.length > 0) {
        const rest = pending;
        pending = '';
        yield makeChunk(inThink ? 'thought' : 'text', rest);
      }
    },
  };
}

/**
 * Known field names that providers use to emit reasoning/thinking content.
 * Checked at both the choice-level and delta-level in streaming responses,
 * and at the message-level in non-streaming responses.
 */
const REASONING_FIELD_NAMES = new Set([
  'reasoning_content',
  'reasoning',
  'reasoning_text',
  'thinking',
  'thinking_content',
  'reasoning_content_blocks',
  'reasoning_details',
]);

/**
 * Extract reasoning content from an object by checking all known field names.
 * Returns the first non-empty string found, or null.
 */
function extractReasoning(obj: Record<string, unknown> | null | undefined): string | null {
  if (!obj) return null;
  for (const field of REASONING_FIELD_NAMES) {
    const val = obj[field];
    if (typeof val === 'string' && val.length > 0) return val;
  }
  return null;
}

export class OpenAICompatAdapter implements ModelAdapter {
  provider: string;
  protected baseUrl: string;
  protected apiKey: string;
  protected supportsImages: boolean;
  private streamOptionsOptOut = new CompatOptOutCache(COMPAT_OPT_OUT_MAX);
  private stopOptOut = new CompatOptOutCache(COMPAT_OPT_OUT_MAX);

  constructor(provider: string, baseUrl: string, apiKey: string) {
    if (provider === 'workers-ai') workersAIBaseUrl(baseUrl);
    this.provider = provider;
    // Validation and joining happen in one helper shared with model discovery.
    openAIEndpoint(baseUrl, 'chat/completions');
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.supportsImages = true;
  }

  async *stream(
    model: string,
    messages: OpenAIMessage[],
    tools?: Record<string, unknown>,
    config?: Record<string, unknown>,
    signal?: AbortSignal,
    system?: string,
  ): AsyncGenerator<StreamChunk> {
    // If system instruction provided and no system message exists, prepend it
    const finalMessages =
      system && !messages.some((m) => m.role === 'system')
        ? [{ role: 'system' as const, content: system }, ...messages]
        : messages;
    const body = this.buildRequest(model, finalMessages, tools, config);
    const response = await this.fetchWithRetry(body, signal, config);

    if (!this.isStreaming(response)) {
      const rawData: unknown = await response.json();
      const data = isRecord(rawData) ? rawData : {};
      const choices = Array.isArray(data.choices) ? data.choices : [];
      const choice = isRecord(choices[0]) ? choices[0] : undefined;
      if (data.error || data.type === 'error' || choice?.finish_reason === 'error') {
        throw createRetryableStreamError(this.provider);
      }
      const message = isRecord(choice?.message) ? choice.message : undefined;
      // Universal reasoning extraction: check all known field names
      const reason = message ? extractReasoning(message) : null;
      if (reason) {
        yield { type: 'thought', content: reason };
      }
      if (typeof message?.content === 'string' && message.content) {
        const parser = createThinkTagParser();
        yield* parser.push(message.content);
        yield* parser.flush();
      }
      if (Array.isArray(message?.tool_calls)) {
        for (const rawTc of message.tool_calls) {
          if (!isRecord(rawTc)) continue;
          const fn = isRecord(rawTc.function) ? rawTc.function : undefined;
          const args = this.parseToolArgs(typeof fn?.arguments === 'string' ? fn.arguments : '');
          yield {
            type: 'tool-call',
            ...(typeof rawTc.id === 'string' && rawTc.id ? { id: rawTc.id } : {}),
            name: typeof fn?.name === 'string' && fn.name ? fn.name : 'unknown',
            args,
          };
        }
      }
      const finishReason = mapOpenAIFinishReason(choice?.finish_reason);
      const usage = extractOpenAIUsage(data.usage);
      if (finishReason || usage) {
        yield {
          type: 'done',
          ...(finishReason ? { finishReason } : {}),
          ...(usage ? { usage } : {}),
        };
      }
      return;
    }

    if (!response.body) return;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const toolCallBuffers = new Map<number, ToolCallBuffer>();
    let lastToolCallIdx: number | undefined;
    let capturedSessionId: string | undefined;
    let lastFinishReason: string | undefined;
    let lastUsage: StreamUsage | undefined;
    let emittedContent = false;
    let sawDone = false;
    const thinkParser = createThinkTagParser(() => capturedSessionId);

    const flushPending = function* (adapter: OpenAICompatAdapter): Generator<StreamChunk> {
      for (const flushed of thinkParser.flush()) {
        emittedContent = true;
        yield flushed;
      }
      for (const [, pending] of toolCallBuffers) {
        emittedContent = true;
        yield {
          type: 'tool-call',
          ...(pending.id ? { id: pending.id } : {}),
          name: pending.name || 'unknown',
          args: adapter.parseToolArgs(pending.arguments),
        };
      }
      toolCallBuffers.clear();
      lastToolCallIdx = undefined;
    };

    const processDataLine = function* (adapter: OpenAICompatAdapter, rawLine: string): Generator<StreamChunk, boolean> {
      const trimmed = rawLine.trim();
      const match = /^data:\s*(.*)$/.exec(trimmed);
      if (!match) return false;
      const data = match[1].trim();
      if (!data) return false;
      if (data === '[DONE]') {
        if (sawDone) return false;
        yield* flushPending(adapter);
        if (!emittedContent) {
          // Keep inspecting trailing lines on zero-content streams so post-[DONE] errors are caught.
          sawDone = true;
          return false;
        }
        if (lastFinishReason || lastUsage) {
          yield {
            type: 'done',
            ...(lastFinishReason ? { finishReason: lastFinishReason } : {}),
            ...(lastUsage ? { usage: lastUsage } : {}),
          };
        }
        return true;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        return false;
      }
      if (!isRecord(parsed) || isKeepaliveChunk(parsed)) return false;
      const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
      const choice = isRecord(choices[0]) ? choices[0] : undefined;
      if (parsed.error || parsed.type === 'error' || choice?.finish_reason === 'error') {
        throw createRetryableStreamError(adapter.provider);
      }
      if (sawDone) return false;
      // Capture session_id from OpenCode Go response (may appear on any chunk)
      if (typeof parsed.session_id === 'string' && parsed.session_id && !capturedSessionId) {
        capturedSessionId = parsed.session_id;
      }
      const chunkUsage = extractOpenAIUsage(parsed.usage);
      if (chunkUsage) lastUsage = chunkUsage;
      if (!choice) return false;
      const mappedFinish = mapOpenAIFinishReason(choice.finish_reason);
      if (mappedFinish) lastFinishReason = mappedFinish;
      const delta = isRecord(choice.delta) ? choice.delta : {};
      // Universal reasoning extraction: check delta-level fields first
      const deltaReason = extractReasoning(delta);
      if (deltaReason) {
        emittedContent = true;
        yield { type: 'thought', content: deltaReason, sessionId: capturedSessionId };
      }
      // Some providers put reasoning at the choice level (not inside delta)
      if (!deltaReason) {
        const choiceReason = extractReasoning(choice);
        if (choiceReason) {
          emittedContent = true;
          yield { type: 'thought', content: choiceReason, sessionId: capturedSessionId };
        }
      }
      if (typeof delta.content === 'string' && delta.content) {
        for (const chunk of thinkParser.push(delta.content)) {
          emittedContent = true;
          yield chunk;
        }
      }
      if (Array.isArray(delta.tool_calls)) {
        const batchSize = delta.tool_calls.length;
        for (const rawTc of delta.tool_calls) {
          if (!isRecord(rawTc)) continue;
          const idx = resolveDeltaToolIndex(toolCallBuffers, lastToolCallIdx, rawTc, batchSize);
          lastToolCallIdx = idx;
          let buf = toolCallBuffers.get(idx);
          if (!buf) {
            buf = { arguments: '' };
            toolCallBuffers.set(idx, buf);
          }
          if (typeof rawTc.id === 'string' && rawTc.id) buf.id = rawTc.id;
          const fn = isRecord(rawTc.function) ? rawTc.function : undefined;
          if (typeof fn?.name === 'string' && fn.name) {
            const hasArgs = buf.arguments.length > 0 || (typeof fn.arguments === 'string' && fn.arguments.length > 0);
            if (!buf.name) {
              buf.name = fn.name;
            } else if (!(fn.name === buf.name && hasArgs)) {
              buf.name += fn.name;
            }
          }
          if (typeof fn?.arguments === 'string' && fn.arguments) buf.arguments += fn.arguments;
        }
      }
      if (choice.finish_reason === 'tool_calls') {
        for (const [, buf] of toolCallBuffers) {
          emittedContent = true;
          yield {
            type: 'tool-call',
            ...(buf.id ? { id: buf.id } : {}),
            name: buf.name || 'unknown',
            args: adapter.parseToolArgs(buf.arguments),
          };
        }
        toolCallBuffers.clear();
        lastToolCallIdx = undefined;
      }
      return false;
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const gen = processDataLine(this, line);
          let step = gen.next();
          while (!step.done) {
            yield step.value;
            step = gen.next();
          }
          if (step.value) return;
        }
      }
      const tail = buffer + decoder.decode();
      if (tail.trim()) {
        for (const line of tail.split('\n')) {
          const gen = processDataLine(this, line);
          let step = gen.next();
          while (!step.done) {
            yield step.value;
            step = gen.next();
          }
          if (step.value) return;
        }
      }
      // Flush any remaining think parser buffer / tool calls on stream end
      yield* flushPending(this);
      if (lastFinishReason || lastUsage) {
        yield {
          type: 'done',
          ...(lastFinishReason ? { finishReason: lastFinishReason } : {}),
          ...(lastUsage ? { usage: lastUsage } : {}),
        };
      }
    } finally {
      reader.releaseLock();
    }
  }

  // Providers that support OpenAI-specific params like reasoning_effort
  // (kept for potential future per-provider guards; effort is now driven by model config)
  private static REASONING_PROVIDERS = new Set([
    'openai',
    'zen',
    'opencode-go',
    'nvidia',
    'openrouter',
    'groq',
    'minimax',
  ]);

  protected buildRequest(
    model: string,
    messages: OpenAIMessage[],
    tools?: Record<string, unknown>,
    config?: Record<string, unknown>,
  ): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model,
      messages: this.serializeMessages(messages, model),
      stream: true,
      stream_options: { include_usage: true },
    };
    if (tools && Object.keys(tools).length > 0) {
      body.tools = Object.entries(tools).map(([name, rawTool]) => {
        const tool = isRecord(rawTool) ? rawTool : {};
        return {
          type: 'function',
          function: {
            name,
            description: typeof tool.description === 'string' ? tool.description : '',
            parameters: isRecord(tool.parameters) ? tool.parameters : {},
          },
        };
      });
      const toolChoice = mapOpenAIToolChoice(config);
      if (toolChoice !== undefined) body.tool_choice = toolChoice;
    }
    const reasoningModel = isReasoningOrModernOpenAIModel(model);
    if (config?.maxTokens != null) {
      const maxTokens = Number(config.maxTokens);
      if (Number.isFinite(maxTokens) && maxTokens > 0) {
        body[reasoningModel ? 'max_completion_tokens' : 'max_tokens'] = maxTokens;
      }
    }
    if (!reasoningModel && config?.temperature != null) body.temperature = config.temperature;
    if (!reasoningModel && config?.topP != null) body.top_p = config.topP;
    if (Array.isArray(config?.stopSequences) && config.stopSequences.length > 0) {
      body.stop = config.stopSequences;
    }
    // Reasoning effort: check explicit providerOptions first, then per-model config
    const explicitEffort = getExplicitReasoningEffort(config);
    const perModelEffort = getEffortForModel(model);
    const effort = explicitEffort || (perModelEffort && perModelEffort !== 'default' ? perModelEffort : null);
    if (effort) body.reasoning_effort = effort;
    if (config?.compactionEffort && this.provider === 'openrouter') {
      delete body.reasoning_effort;
      body.reasoning =
        config.compactionEffort === 'none'
          ? { effort: 'none', enabled: false }
          : { effort: config.compactionEffort, enabled: true };
    }
    // SiliconFlow's DeepSeek V3.1 endpoint requires thinking disabled with tools.
    if (this.provider === 'siliconflow' && body.tools && /deepseek-v3\.1(?:$|[-/])/i.test(model))
      body.enable_thinking = false;
    return body;
  }

  protected serializeMessages(messages: OpenAIMessage[], model?: string): Record<string, unknown>[] {
    const isDeepSeek = this.provider === 'deepseek' || (typeof model === 'string' && /deepseek/i.test(model));
    const hasHistoryReasoning = messages.some((msg) => typeof msg.reasoning_content === 'string');
    const needsDeepSeekToolReasoning =
      (typeof model === 'string' && isDeepSeekReasoningModel(model)) || (isDeepSeek && hasHistoryReasoning);

    return messages.map((m) => {
      const out: Record<string, unknown> = { role: m.role };
      if (Array.isArray(m.content)) {
        const cleaned = m.content
          .map((part: unknown) => {
            if (isRecord(part) && part.type === 'image_url') {
              const imageUrl = isRecord(part.image_url) ? part.image_url : undefined;
              const u = typeof imageUrl?.url === 'string' ? imageUrl.url.trim() : '';
              // Never forward raw file: URLs or non-HTTP/data schemes over HTTP.
              if (!/^(https?:|data:)/i.test(u)) return null;
              return part;
            }
            if (isRecord(part) && part.type === 'text' && typeof part.text === 'string') {
              return { type: 'text', text: part.text };
            }
            return part;
          })
          .filter((part): part is NonNullable<typeof part> => Boolean(part));
        out.content = cleaned.length === 0 ? '' : cleaned;
      } else {
        // Null content (emitted by the mapper for tool-call-only assistant
        // turns) is spec-legal but rejected as "illegal" by strict gateways —
        // normalize to '' which is accepted everywhere null is.
        out.content = m.content ?? '';
      }
      if (m.tool_calls) out.tool_calls = m.tool_calls;
      if (m.tool_call_id) out.tool_call_id = m.tool_call_id;
      if (typeof m.reasoning_content === 'string' && m.reasoning_content.length > 0) {
        out.reasoning_content = m.reasoning_content;
      } else if (
        m.role === 'assistant' &&
        Array.isArray(m.tool_calls) &&
        m.tool_calls.length > 0 &&
        (needsDeepSeekToolReasoning || (isDeepSeek && m.reasoning_content === ''))
      ) {
        out.reasoning_content = '';
      }
      return out;
    });
  }

  protected buildHeaders(config?: Record<string, unknown>): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.apiKey}`,
    };
  }

  protected async fetchWithRetry(
    body: Record<string, unknown>,
    signal?: AbortSignal,
    config?: Record<string, unknown>,
  ): Promise<Response> {
    const cacheKey = compatOptOutKey(this.baseUrl, String(body['model'] ?? ''));
    const currentBody: Record<string, unknown> = { ...body };
    let retriedWithoutStreamOptions = false;
    let retriedWithoutStop = false;
    if ('stream_options' in currentBody && this.streamOptionsOptOut.has(cacheKey)) {
      delete currentBody.stream_options;
    }
    if ('stop' in currentBody && this.stopOptOut.has(cacheKey)) {
      delete currentBody.stop;
    }

    while (true) {
      const response = await poolFetch(openAIEndpoint(this.baseUrl, 'chat/completions'), {
        method: 'POST',
        headers: this.buildHeaders(config),
        body: JSON.stringify(currentBody),
        signal,
        redirect: 'error',
      });
      if (response.ok) {
        // Persist compatibility opt-outs ONLY after a verified 2xx response.
        if (retriedWithoutStreamOptions) this.streamOptionsOptOut.mark(cacheKey);
        if (retriedWithoutStop) this.stopOptOut.mark(cacheKey);
        return response;
      }
      const err = await response.text().catch(() => 'unknown');
      if ((response.status === 400 || response.status === 422) && isGatewayUnknownParameterErrorBody(err)) {
        let stripped = false;
        if (
          'stream_options' in currentBody &&
          !retriedWithoutStreamOptions &&
          /\bstream_options\b|\binclude_usage\b/i.test(err)
        ) {
          delete currentBody.stream_options;
          retriedWithoutStreamOptions = true;
          stripped = true;
        }
        if ('stop' in currentBody && !retriedWithoutStop && /\bstop(?:_sequences)?\b/i.test(err)) {
          delete currentBody.stop;
          retriedWithoutStop = true;
          stripped = true;
        }
        if (stripped) continue;
      }
      const rawMessages = Array.isArray(currentBody['messages']) ? currentBody['messages'] : [];
      const rawTools = Array.isArray(currentBody['tools']) ? currentBody['tools'] : [];
      logger.debug(`[${this.provider}] rejected request metadata for ${String(currentBody['model'] ?? 'unknown')}`, {
        status: response.status,
        model: currentBody['model'],
        stream: currentBody['stream'],
        messageCount: rawMessages.length,
        roles: rawMessages.map((m) => (isRecord(m) ? String(m['role'] ?? 'unknown') : 'unknown')),
        toolCount: rawTools.length,
        bodyKeys: Object.keys(currentBody),
        bodyBytes: Buffer.byteLength(JSON.stringify(currentBody), 'utf8'),
      });
      throw new Error(`[${this.provider}] API error ${response.status}: ${err}`);
    }
  }

  protected isStreaming(res: Response): boolean {
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    return ct.includes('text/event-stream') || ct.includes('application/x-ndjson');
  }

  protected parseToolArgs(raw: string): Record<string, unknown> {
    return parseToolArgs(raw);
  }
}
