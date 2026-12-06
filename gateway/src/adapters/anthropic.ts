import { logger } from '../logger.js';
import type { OpenAIMessage } from '../mapper.js';
import type { StreamChunk, StreamUsage, ModelAdapter } from './types.js';
import { poolFetch } from '../http-pool.js';
import { parseToolArgs } from '../utils/parse-tool-args.js';

function mapAnthropicStopReason(reason: unknown): string | undefined {
  if (typeof reason !== 'string' || !reason) return undefined;
  if (reason === 'end_turn' || reason === 'stop_sequence' || reason === 'tool_use') return 'STOP';
  if (reason === 'max_tokens') return 'MAX_TOKENS';
  if (reason === 'refusal') return 'SAFETY';
  return reason.toUpperCase();
}

export class AnthropicAdapter implements ModelAdapter {
  provider = 'anthropic';
  protected baseUrl: string;
  protected apiKey: string;

  constructor(baseUrl: string, apiKey: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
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
   * Thinking budget for `thinking: { type: 'enabled', budget_tokens }`.
   * Returns null when thinking should be off. Overridden by gateway adapters
   * that always run maximum thinking.
   */
  protected thinkingBudget(maxTokens: number, config?: Record<string, unknown>): number | null {
    const providerOptions = (config as any)?.providerOptions;
    const reasoningEffort: string | undefined = providerOptions?.openai?.reasoningEffort;
    if (config?.compactionEffort === 'none') return null;
    if (!reasoningEffort) return null;
    if (maxTokens <= 1024) throw new Error('Thinking requires maxOutputTokens greater than 1024');
    // Approximate budget_tokens by effort level. Anthropic requires
    // budget_tokens >= 1024, and <= max_tokens.
    const budgetByLevel: Record<string, number> = {
      low: Math.min(2048, maxTokens - 1),
      medium: Math.min(8192, maxTokens - 1),
      high: Math.min(16384, maxTokens - 1),
    };
    if (config?.compactionEffort === 'low' || config?.compactionEffort === 'minimal') return 1024;
    const budget = budgetByLevel[reasoningEffort] ?? Math.min(8192, maxTokens - 1);
    // Ensure we respect Anthropic's minimum (1024) and stay below max_tokens.
    return Math.max(1024, budget);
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
    const response = await this.fetchResponse(body, signal, config);

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let isThinking = false;
    // B10: track per-block state in a Map keyed by event.index so that
    // multiple parallel tool_use blocks in the same response don't overwrite
    // each other. Anthropic's SSE protocol assigns a unique `index` to each
    // content_block_start/delta/stop triplet.
    const toolBlocks = new Map<number, { id?: string; name: string; args: string }>();
    let uncachedInputTokens: number | undefined;
    let cacheCreationInputTokens: number | undefined;
    let cacheReadInputTokens: number | undefined;
    let outputTokens: number | undefined;
    let hasUsage = false;
    let finishReason: string | undefined;
    let emittedDone = false;

    const mergeUsage = (raw: Record<string, unknown> | null | undefined): void => {
      if (!raw || typeof raw !== 'object') return;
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

    const parseDataLine = (line: string): string | null => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('event:')) return null;
      const match = /^data:\s*(.*)$/.exec(trimmed);
      return match ? match[1].trim() : null;
    };

    const handleEvent = function* (
      adapter: AnthropicAdapter,
      event: Record<string, any>,
    ): Generator<StreamChunk, boolean> {
      if (event.type === 'message_start') {
        mergeUsage(event.message?.usage);
        return false;
      }
      if (event.type === 'content_block_start') {
        if (event.content_block?.type === 'thinking') {
          isThinking = true;
          if (event.content_block.thinking) {
            yield { type: 'thought', content: event.content_block.thinking };
          }
        }
        if (event.content_block?.type === 'tool_use' && typeof event.index === 'number') {
          toolBlocks.set(event.index, {
            id: typeof event.content_block.id === 'string' ? event.content_block.id : undefined,
            name: event.content_block.name || '',
            args: '',
          });
        }
        return false;
      }
      if (event.type === 'content_block_delta') {
        if (
          (event.delta?.type === 'thinking_delta' || event.delta?.type === 'thinking') &&
          event.delta.thinking
        ) {
          yield { type: 'thought', content: event.delta.thinking };
        }
        if (event.delta?.text) {
          yield { type: 'text', content: event.delta.text };
        }
        if (event.delta?.partial_json && typeof event.index === 'number') {
          const block = toolBlocks.get(event.index);
          if (block) block.args += event.delta.partial_json;
        }
        return false;
      }
      if (event.type === 'content_block_stop') {
        if (isThinking) {
          isThinking = false;
        }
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
      if (event.type === 'message_delta') {
        const mappedReason = mapAnthropicStopReason(event.delta?.stop_reason);
        if (mappedReason) finishReason = mappedReason;
        mergeUsage(event.usage);
        return false;
      }
      if (event.type === 'message_stop') {
        for (const [, block] of toolBlocks) {
          yield {
            type: 'tool-call',
            ...(block.id ? { id: block.id } : {}),
            name: block.name,
            args: adapter.parseToolArgs(block.args),
          };
        }
        toolBlocks.clear();
        emittedDone = true;
        const finalUsage = buildUsage();
        yield {
          type: 'done',
          ...(finishReason ? { finishReason } : {}),
          ...(finalUsage ? { usage: finalUsage } : {}),
        };
        return true;
      }
      if (event.type === 'error') {
        throw new Error(`[${adapter.provider}] ${event.error?.message || 'Upstream reported a stream error'}`);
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
          const data = parseDataLine(line);
          if (data === null) continue;
          if (data === '[DONE]') {
            emittedDone = true;
            const finalUsage = buildUsage();
            yield {
              type: 'done',
              ...(finishReason ? { finishReason } : {}),
              ...(finalUsage ? { usage: finalUsage } : {}),
            };
            return;
          }
          let event: any;
          try { event = JSON.parse(data); } catch { continue; }
          const gen = handleEvent(this, event);
          let step = gen.next();
          while (!step.done) {
            yield step.value;
            step = gen.next();
          }
          if (step.value) return;
        }
      }
      if (buffer.trim()) {
        const data = parseDataLine(buffer);
        if (data && data !== '[DONE]') {
          let event: any;
          let parsedOk = false;
          try {
            event = JSON.parse(data);
            parsedOk = true;
          } catch { /* ignore trailing malformed fragment */ }
          if (parsedOk) {
            const gen = handleEvent(this, event);
            let step = gen.next();
            while (!step.done) {
              yield step.value;
              step = gen.next();
            }
            if (step.value) return;
          }
        }
      }
      for (const [, block] of toolBlocks) {
        yield {
          type: 'tool-call',
          ...(block.id ? { id: block.id } : {}),
          name: block.name,
          args: this.parseToolArgs(block.args),
        };
      }
      toolBlocks.clear();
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
    const systemMessages = messages.filter(m => m.role === 'system');
    const nonSystemMessages = messages.filter(m => m.role !== 'system');

    const maxTokens = (config?.maxTokens as number) || 4096;
    const body: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      stream: true,
      messages: this.convertMessages(nonSystemMessages),
    };
    if (systemMessages.length > 0) {
      body.system = systemMessages.map(m => m.content).join('\n');
    }
    if (tools && Object.keys(tools).length > 0) {
      (body as any).tools = Object.entries(tools).map(([name, tool]: [string, any]) => ({
        name,
        description: tool.description || '',
        input_schema: tool.parameters || { type: 'object', properties: {} },
      }));
    }

    // A3: translate OpenAI-style `reasoningEffort` to Anthropic's `thinking`.
    // Antigravity sets providerOptions.openai.reasoningEffort = 'low'|'medium'|'high'
    // when the user wants visible chain-of-thought. Anthropic uses a different
    // shape: `thinking: { type: 'enabled', budget_tokens: N }`.
    const budget = this.thinkingBudget(maxTokens, config);
    if (config?.compactionEffort === 'none') body.thinking = { type: 'disabled' };
    if (budget != null) {
      (body as any).thinking = { type: 'enabled', budget_tokens: budget };
    } else {
      // Anthropic rejects temperature/top_p alongside thinking — only send
      // them for non-reasoning requests.
      if (config?.temperature != null) body.temperature = config.temperature;
      if (config?.topP != null) body.top_p = config.topP;
    }
    if ((config as any)?.stopSequences?.length) body.stop_sequences = (config as any).stopSequences;

    return body;
  }

  protected convertMessages(messages: OpenAIMessage[]): any[] {
    const result: any[] = [];
    let prevWasToolResult = false;
    for (const m of messages) {
      if (m.role === 'tool') {
        const block = {
          type: 'tool_result',
          tool_use_id: m.tool_call_id || '',
          content: typeof m.content === 'string' ? m.content : '',
        };
        if (prevWasToolResult && result.length > 0 && Array.isArray(result[result.length - 1].content)) {
          result[result.length - 1].content.push(block);
        } else {
          result.push({ role: 'user', content: [block] });
        }
        prevWasToolResult = true;
      } else if (m.tool_calls && m.tool_calls.length > 0) {
        prevWasToolResult = false;
        const content: any[] = [];
        if (m.content) content.push({ type: 'text', text: typeof m.content === 'string' ? m.content : '' });
        for (const tc of m.tool_calls) {
          content.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.function.name,
            input: this.parseToolArgs(tc.function.arguments),
          });
        }
        result.push({ role: 'assistant', content });
      } else {
        prevWasToolResult = false;
        if (Array.isArray(m.content)) {
          const blocks: any[] = [];
          for (const p of m.content) {
            if (p.type === 'image_url' && p.image_url?.url) {
              const url = p.image_url.url;
              const m2 = url.match(/^data:([^;]+);base64,(.+)$/);
              if (m2) {
                blocks.push({ type: 'image', source: { type: 'base64', media_type: m2[1], data: m2[2] } });
              } else if (/^(https?:|file:)/i.test(url)) {
                blocks.push({ type: 'image', source: { type: 'url', url } });
              }
            } else if (p.type === 'text' && p.text) {
              blocks.push({ type: 'text', text: p.text });
            } else if (typeof p === 'string') {
              blocks.push({ type: 'text', text: p });
            }
          }
          if (blocks.length > 0) { result.push({ role: m.role as string, content: blocks }); continue; }
        }
        result.push({ role: m.role as string, content: typeof m.content === 'string' ? m.content : '' });
      }
    }
    return result;
  }

  protected async fetchResponse(body: Record<string, unknown>, signal?: AbortSignal, config?: Record<string, unknown>): Promise<Response> {
    const response = await poolFetch(`${this.baseUrl}${this.endpointPath()}`, {
      method: 'POST',
      headers: this.buildHeaders(config),
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      const err = await response.text().catch(() => 'unknown');
      const rawMessages = Array.isArray(body['messages']) ? (body['messages'] as Array<Record<string, unknown>>) : [];
      const rawTools = Array.isArray(body['tools']) ? (body['tools'] as unknown[]) : [];
      logger.debug(`[${this.provider}] rejected request metadata`, {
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

  private parseToolArgs(raw: string): Record<string, unknown> {
    return parseToolArgs(raw);
  }
}
