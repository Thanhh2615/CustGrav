import type { OpenAIMessage } from '../mapper.js';
import type { StreamChunk, StreamUsage, ModelAdapter } from './types.js';
import { poolFetch } from '../http-pool.js';
import { getEffortForModel } from '../reasoning-effort.js';
import { logger } from '../logger.js';
import { parseToolArgs } from '../utils/parse-tool-args.js';
import { openAIEndpoint, workersAIBaseUrl } from '../provider-endpoints.js';

const OPEN_THINK = '<think>';
const CLOSE_THINK = '</think>';

function mapOpenAIFinishReason(reason: unknown): string | undefined {
  if (typeof reason !== 'string' || !reason) return undefined;
  if (reason === 'stop' || reason === 'tool_calls' || reason === 'function_call') return 'STOP';
  if (reason === 'length') return 'MAX_TOKENS';
  if (reason === 'content_filter') return 'SAFETY';
  return reason.toUpperCase();
}

function extractOpenAIUsage(raw: Record<string, any> | null | undefined): StreamUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const usage: StreamUsage = {};
  let hasAny = false;
  if (typeof raw.prompt_tokens === 'number') { usage.inputTokens = raw.prompt_tokens; hasAny = true; }
  if (typeof raw.completion_tokens === 'number') { usage.outputTokens = raw.completion_tokens; hasAny = true; }
  const cached = raw.prompt_tokens_details?.cached_tokens ?? raw.cached_tokens;
  if (typeof cached === 'number') { usage.cachedTokens = cached; hasAny = true; }
  const thought = raw.completion_tokens_details?.reasoning_tokens ?? raw.reasoning_tokens;
  if (typeof thought === 'number') { usage.thoughtTokens = thought; hasAny = true; }
  if (typeof raw.total_tokens === 'number') {
    usage.totalTokens = raw.total_tokens;
    hasAny = true;
  } else if (usage.inputTokens !== undefined && usage.outputTokens !== undefined) {
    // OpenAI completion_tokens already includes reasoning_tokens, so total is prompt + completion.
    usage.totalTokens = usage.inputTokens + usage.outputTokens;
  }
  return hasAny ? usage : undefined;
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
    const finalMessages = system && !messages.some(m => m.role === 'system')
      ? [{ role: 'system' as const, content: system }, ...messages]
      : messages;
    const body = this.buildRequest(model, finalMessages, tools, config);
    const response = await this.fetchWithRetry(body, signal, config);

    if (!this.isStreaming(response)) {
      const data = await response.json() as any;
      const choice = data.choices?.[0];
      // Universal reasoning extraction: check all known field names
      const reason = choice?.message ? extractReasoning(choice.message) : null;
      if (reason) {
        yield { type: 'thought', content: reason };
      }
      if (choice?.message?.content) {
        const parser = createThinkTagParser();
        yield* parser.push(choice.message.content);
        yield* parser.flush();
      }
      if (choice?.message?.tool_calls) {
        for (const tc of choice.message.tool_calls) {
          const args = this.parseToolArgs(tc.function.arguments);
          yield {
            type: 'tool-call',
            ...(typeof tc.id === 'string' && tc.id ? { id: tc.id } : {}),
            name: tc.function.name,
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

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const toolCallBuffers = new Map<number, { id?: string; name?: string; arguments: string }>();
    let capturedSessionId: string | undefined;
    let lastFinishReason: string | undefined;
    let lastUsage: StreamUsage | undefined;
    const thinkParser = createThinkTagParser(() => capturedSessionId);

    const processDataLine = function* (
      adapter: OpenAICompatAdapter,
      rawLine: string,
    ): Generator<StreamChunk, boolean> {
      const trimmed = rawLine.trim();
      const match = /^data:\s*(.*)$/.exec(trimmed);
      if (!match) return false;
      const data = match[1].trim();
      if (!data) return false;
      if (data === '[DONE]') {
        yield* thinkParser.flush();
        for (const [, pending] of toolCallBuffers) {
          yield {
            type: 'tool-call',
            ...(pending.id ? { id: pending.id } : {}),
            name: pending.name || 'unknown',
            args: adapter.parseToolArgs(pending.arguments),
          };
        }
        toolCallBuffers.clear();
        if (lastFinishReason || lastUsage) {
          yield {
            type: 'done',
            ...(lastFinishReason ? { finishReason: lastFinishReason } : {}),
            ...(lastUsage ? { usage: lastUsage } : {}),
          };
        }
        return true;
      }
      let chunk: any;
      try { chunk = JSON.parse(data); } catch { return false; }
      if (chunk.error || chunk.type === 'error') throw new Error(`[${adapter.provider}] Upstream reported a stream error`);
      // Capture session_id from OpenCode Go response (may appear on any chunk)
      if (chunk.session_id && !capturedSessionId) {
        capturedSessionId = chunk.session_id;
      }
      const chunkUsage = extractOpenAIUsage(chunk.usage);
      if (chunkUsage) lastUsage = chunkUsage;
      const choice = chunk.choices?.[0];
      if (!choice) return false;
      const mappedFinish = mapOpenAIFinishReason(choice.finish_reason);
      if (mappedFinish) lastFinishReason = mappedFinish;
      const delta = choice.delta || {};
      // Universal reasoning extraction: check delta-level fields first
      const deltaReason = extractReasoning(delta);
      if (deltaReason) {
        yield { type: 'thought', content: deltaReason, sessionId: capturedSessionId };
      }
      // Some providers put reasoning at the choice level (not inside delta)
      if (!deltaReason) {
        const choiceReason = extractReasoning(choice);
        if (choiceReason) {
          yield { type: 'thought', content: choiceReason, sessionId: capturedSessionId };
        }
      }
      if (delta.content) {
        yield* thinkParser.push(delta.content);
      }
      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index;
          if (!toolCallBuffers.has(idx)) toolCallBuffers.set(idx, { arguments: '' });
          const buf = toolCallBuffers.get(idx)!;
          if (tc.id) buf.id = tc.id;
          if (tc.function?.name) buf.name = tc.function.name;
          if (tc.function?.arguments) buf.arguments += tc.function.arguments;
        }
      }
      if (choice.finish_reason === 'tool_calls') {
        for (const [, buf] of toolCallBuffers) {
          yield {
            type: 'tool-call',
            ...(buf.id ? { id: buf.id } : {}),
            name: buf.name || 'unknown',
            args: adapter.parseToolArgs(buf.arguments),
          };
        }
        toolCallBuffers.clear();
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
      if (buffer.trim()) {
        const gen = processDataLine(this, buffer);
        let step = gen.next();
        while (!step.done) {
          yield step.value;
          step = gen.next();
        }
        if (step.value) return;
      }
      // Flush any remaining think parser buffer on stream end
      yield* thinkParser.flush();
      if (toolCallBuffers.size > 0) {
        for (const [, buf] of toolCallBuffers) {
          yield {
            type: 'tool-call',
            ...(buf.id ? { id: buf.id } : {}),
            name: buf.name || 'unknown',
            args: this.parseToolArgs(buf.arguments),
          };
        }
        toolCallBuffers.clear();
      }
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
  private static REASONING_PROVIDERS = new Set(['openai', 'zen', 'opencode-go', 'nvidia', 'openrouter', 'groq', 'minimax']);

  protected buildRequest(
    model: string,
    messages: OpenAIMessage[],
    tools?: Record<string, unknown>,
    config?: Record<string, unknown>,
  ): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model,
      messages: this.serializeMessages(messages),
      stream: true,
      stream_options: { include_usage: true },
    };
    if (tools && Object.keys(tools).length > 0) {
      body.tools = Object.entries(tools).map(([name, tool]: [string, any]) => ({
        type: 'function',
        function: { name, description: tool.description || '', parameters: tool.parameters || {} },
      }));
    }
    if (config?.maxTokens) body.max_tokens = config.maxTokens;
    if (config?.temperature != null) body.temperature = config.temperature;
    if (config?.topP != null) body.top_p = config.topP;
    if ((config as any)?.stopSequences?.length) body.stop = (config as any).stopSequences;
    // Reasoning effort: check explicit providerOptions first, then per-model config
    const explicitEffort = (config as any)?.providerOptions?.openai?.reasoningEffort;
    const perModelEffort = getEffortForModel(model);
    const effort = explicitEffort || (perModelEffort && perModelEffort !== 'default' ? perModelEffort : null);
    if (effort) body.reasoning_effort = effort;
    if (config?.compactionEffort && this.provider === 'openrouter') {
      delete body.reasoning_effort;
      body.reasoning = config.compactionEffort === 'none'
        ? { effort: 'none', enabled: false }
        : { effort: config.compactionEffort, enabled: true };
    }
    // SiliconFlow's DeepSeek V3.1 endpoint requires thinking disabled with tools.
    if (this.provider === 'siliconflow' && body.tools && /deepseek-v3\.1(?:$|[-/])/i.test(model)) body.enable_thinking = false;
    return body;
  }

  protected serializeMessages(messages: OpenAIMessage[]): any[] {
    return messages.map(m => {
      const out: any = { role: m.role };
      if (Array.isArray(m.content)) {
        const cleaned = m.content.map((part: any) => {
          if (part && part.type === 'image_url' && part.image_url && part.image_url.url) {
            const u = part.image_url.url;
            if (!/^(https?:|data:|file:)/i.test(u)) return null;
          }
          if (part && part.type === 'text' && typeof part.text === 'string') {
            return { type: 'text', text: part.text };
          }
          return part;
        }).filter(Boolean);
        out.content = cleaned.length === 0 ? '' : cleaned;
      } else {
        // Null content (emitted by the mapper for tool-call-only assistant
        // turns) is spec-legal but rejected as "illegal" by strict gateways —
        // normalize to '' which is accepted everywhere null is.
        out.content = m.content ?? '';
      }
      if (m.tool_calls) out.tool_calls = m.tool_calls;
      if (m.tool_call_id) out.tool_call_id = m.tool_call_id;
      if (m.reasoning_content) out.reasoning_content = m.reasoning_content;
      return out;
    });
  }

  protected buildHeaders(config?: Record<string, unknown>): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${this.apiKey}`,
    };
  }

  protected async fetchWithRetry(body: Record<string, unknown>, signal?: AbortSignal, config?: Record<string, unknown>): Promise<Response> {
    const response = await poolFetch(openAIEndpoint(this.baseUrl, 'chat/completions'), {
      method: 'POST',
      headers: this.buildHeaders(config),
      body: JSON.stringify(body),
      signal,
      redirect: 'error',
    });
    if (!response.ok) {
      const err = await response.text().catch(() => 'unknown');
      const rawMessages = Array.isArray(body['messages']) ? (body['messages'] as Array<Record<string, unknown>>) : [];
      const rawTools = Array.isArray(body['tools']) ? (body['tools'] as unknown[]) : [];
      logger.debug(`[${this.provider}] rejected request metadata for ${String(body['model'] ?? 'unknown')}`, {
        status: response.status,
        model: body['model'],
        stream: body['stream'],
        messageCount: rawMessages.length,
        roles: rawMessages.map(m => String(m?.['role'] ?? 'unknown')),
        toolCount: rawTools.length,
        bodyKeys: Object.keys(body),
        bodyBytes: Buffer.byteLength(JSON.stringify(body), 'utf8'),
      });
      throw new Error(`[${this.provider}] API error ${response.status}: ${err}`);
    }
    return response;
  }

  protected isStreaming(res: Response): boolean {
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    return ct.includes('text/event-stream') || ct.includes('application/x-ndjson');
  }

  protected parseToolArgs(raw: string): Record<string, unknown> {
    return parseToolArgs(raw);
  }
}
