import { getEffortForModel } from '../reasoning-effort.js';
/**
 * OpenAI Responses API over an OpenCode gateway base URL (Go /responses,
 * Zen /responses). Used for models the gateways do NOT serve over
 * chat/completions (e.g. grok-4.6, gpt-5.6-luna, muse-spark contributors).
 * Always runs maximum reasoning effort (`reasoning.effort: 'high'` — the
 * highest Responses-API value with broad support).
 */

import { randomUUID } from 'crypto';
import type { OpenAIMessage } from '../mapper.js';
import type { StreamChunk, StreamUsage, ModelAdapter } from './types.js';
import { poolFetch } from '../http-pool.js';
import { logger } from '../logger.js';
import { parseToolArgs } from '@custgrav/kernel';
import { mapResponsesToolChoice } from './openai.js';

/** Convert OpenAI-style messages to Responses `input` items. */
export function toResponsesInput(messages: OpenAIMessage[], system?: string): { input: any[]; instructions?: string } {
  const systemTexts: string[] = [];
  if (system) systemTexts.push(system);
  const input: any[] = [];
  for (const m of messages) {
    if (m.role === 'system') {
      if (typeof m.content === 'string' && m.content) systemTexts.push(m.content);
      continue;
    }
    if (m.role === 'tool') {
      input.push({
        type: 'function_call_output',
        call_id: m.tool_call_id || '',
        output: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''),
      });
      continue;
    }
    if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) {
      if (m.content) {
        input.push({ type: 'message', role: 'assistant', content: contentToString(m.content) });
      }
      for (const tc of m.tool_calls) {
        input.push({ type: 'function_call', call_id: tc.id, name: tc.function.name, arguments: tc.function.arguments });
      }
      continue;
    }
    input.push({ type: 'message', role: m.role, content: toInputContent(m.content, m.role) });
  }
  return { input, instructions: systemTexts.length > 0 ? systemTexts.join('\n') : undefined };
}

function contentToString(content: OpenAIMessage['content']): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((p: any) => (typeof p === 'string' ? p : p.text || '')).join('');
  }
  return '';
}

function toInputContent(content: OpenAIMessage['content'], role?: string): any {
  if (typeof content === 'string' || content == null) return content ?? '';
  if (!Array.isArray(content)) return '';
  const textType = role === 'assistant' ? 'output_text' : 'input_text';
  const blocks: any[] = [];
  for (const p of content as any[]) {
    if (typeof p === 'string') {
      blocks.push({ type: textType, text: p });
    } else if (p.type === 'text' && p.text) {
      blocks.push({ type: textType, text: p.text });
    } else if (p.type === 'image_url' && p.image_url?.url) {
      blocks.push({ type: 'input_image', image_url: p.image_url.url });
    }
  }
  return blocks.length > 0 ? blocks : '';
}

export function buildResponsesRequest(
  model: string,
  messages: OpenAIMessage[],
  tools?: Record<string, unknown>,
  config?: Record<string, unknown>,
  system?: string,
): Record<string, unknown> {
  const { input, instructions } = toResponsesInput(messages, system);
  const body: Record<string, unknown> = {
    model,
    input,
    store: false,
    stream: true,
    // Maximum reasoning effort. 'high' is the highest Responses-API value
    // with broad model support. Temperature/top_p are deliberately omitted:
    // reasoning models restrict them.
  };
  const providerOptions = isRecord(config?.providerOptions) ? config.providerOptions : undefined;
  const openaiOptions = isRecord(providerOptions?.openai) ? providerOptions.openai : undefined;
  const explicitEffort = typeof openaiOptions?.reasoningEffort === 'string' ? openaiOptions.reasoningEffort : '';
  const effort = explicitEffort || getEffortForModel(model);
  if (effort && effort !== 'default' && effort !== 'none') {
    body.reasoning = { effort: effort === 'max' ? 'high' : effort };
  }
  if (instructions) body.instructions = instructions;
  if (tools && Object.keys(tools).length > 0) {
    body.tools = Object.entries(tools).map(([name, tool]: [string, any]) => ({
      type: 'function',
      name,
      description: tool.description || '',
      parameters: tool.parameters || { type: 'object', properties: {} },
    }));
    const toolChoice = mapResponsesToolChoice(config);
    if (toolChoice !== undefined) body.tool_choice = toolChoice;
  }
  if (config?.maxTokens) body.max_output_tokens = config.maxTokens;
  return body;
}

/**
 * Handle one parsed Responses SSE event. Returns the chunks it produces
 * (possibly empty). Throws on terminal error events.
 */
export interface ResponsesStreamState {
  toolArgs: Map<string, string>;
  toolNames: Map<string, string>;
  emittedItemIds?: Set<string>;
  emittedCallIds?: Set<string>;
  emittedToolsByIndex?: Map<number, { itemId: string; callId: string }>;
}

export function createResponsesStreamState(): ResponsesStreamState {
  return {
    toolArgs: new Map(),
    toolNames: new Map(),
    emittedItemIds: new Set(),
    emittedCallIds: new Set(),
    emittedToolsByIndex: new Map(),
  };
}

function recordEmittedTool(
  state: ResponsesStreamState,
  index: number | undefined,
  itemId: string,
  callId: string,
): void {
  state.emittedItemIds ||= new Set();
  state.emittedCallIds ||= new Set();
  state.emittedToolsByIndex ||= new Map();
  if (itemId) state.emittedItemIds.add(itemId);
  if (callId) state.emittedCallIds.add(callId);
  if (typeof index === 'number') state.emittedToolsByIndex.set(index, { itemId, callId });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function safeTokenCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;
}

function extractResponsesUsage(raw: unknown): StreamUsage | undefined {
  if (!isRecord(raw)) return undefined;
  const usage: StreamUsage = {};
  let hasAny = false;
  const input = safeTokenCount(raw.input_tokens);
  if (input !== undefined) {
    usage.inputTokens = input;
    hasAny = true;
  }
  const rawOutput = safeTokenCount(raw.output_tokens);
  const inputDetails = isRecord(raw.input_tokens_details) ? raw.input_tokens_details : undefined;
  const outputDetails = isRecord(raw.output_tokens_details) ? raw.output_tokens_details : undefined;
  const cached = safeTokenCount(inputDetails?.cached_tokens) ?? safeTokenCount(raw.cached_tokens);
  if (cached !== undefined) {
    usage.cachedTokens = cached;
    hasAny = true;
  }
  const thought = safeTokenCount(outputDetails?.reasoning_tokens) ?? safeTokenCount(raw.reasoning_tokens);
  if (thought !== undefined) {
    usage.thoughtTokens = thought;
    hasAny = true;
  }
  if (rawOutput !== undefined) {
    usage.outputTokens = thought !== undefined ? Math.max(0, rawOutput - thought) : rawOutput;
    hasAny = true;
  }
  const total = safeTokenCount(raw.total_tokens);
  if (total !== undefined) {
    usage.totalTokens = total;
    hasAny = true;
  } else if (usage.inputTokens !== undefined && usage.outputTokens !== undefined) {
    usage.totalTokens = usage.inputTokens + usage.outputTokens + (thought ?? 0);
    hasAny = true;
  }
  return hasAny ? usage : undefined;
}

function streamItemKey(event: any): string {
  return String(event?.output_index ?? event?.item_id ?? event?.item?.id ?? '');
}

export function handleResponsesEvent(
  event: any,
  state: ResponsesStreamState = createResponsesStreamState(),
): StreamChunk[] {
  if (!event || typeof event.type !== 'string') return [];
  switch (event.type) {
    case 'response.output_text.delta':
      return event.delta ? [{ type: 'text', content: event.delta }] : [];
    case 'response.reasoning_summary_text.delta':
    case 'response.reasoning_text.delta':
      return event.delta ? [{ type: 'thought', content: event.delta }] : [];
    case 'response.function_call_arguments.delta': {
      const key = streamItemKey(event);
      if (typeof event.delta === 'string') state.toolArgs.set(key, (state.toolArgs.get(key) || '') + event.delta);
      return [];
    }
    case 'response.output_item.added': {
      const item = event.item;
      if (item?.type === 'function_call' && item.name) state.toolNames.set(streamItemKey(event), item.name);
      return [];
    }
    case 'response.output_item.done': {
      const item = event.item;
      if (item?.type === 'function_call') {
        const key = streamItemKey(event);
        const rawArgs = item.arguments || state.toolArgs.get(key) || '{}';
        let args: Record<string, unknown> = {};
        try {
          args = parseToolArgs(rawArgs);
        } catch {
          /* keep empty */
        }
        const itemId = typeof item.id === 'string' ? item.id : '';
        const explicitCallId = typeof item.call_id === 'string' ? item.call_id : '';
        const id = explicitCallId || itemId || undefined;
        const outputIndex = typeof event.output_index === 'number' ? event.output_index : undefined;
        recordEmittedTool(state, outputIndex, itemId, explicitCallId);
        return [
          {
            type: 'tool-call',
            ...(id ? { id } : {}),
            name: item.name || state.toolNames.get(key) || 'unknown',
            args,
          },
        ];
      }
      return [];
    }
    case 'response.completed':
    case 'response.incomplete': {
      const responseObj = isRecord(event.response) ? event.response : undefined;
      const chunks: StreamChunk[] = [];
      const outputItems = Array.isArray(responseObj?.output) ? responseObj.output : [];
      for (const [idx, item] of outputItems.entries()) {
        if (!isRecord(item) || item.type !== 'function_call') continue;
        const itemId = typeof item.id === 'string' ? item.id : '';
        const explicitCallId = typeof item.call_id === 'string' ? item.call_id : '';
        const alreadyById =
          Boolean(itemId && state.emittedItemIds?.has(itemId)) ||
          Boolean(explicitCallId && state.emittedCallIds?.has(explicitCallId));
        const priorAtIndex = state.emittedToolsByIndex?.get(idx);
        const alreadyByIndex =
          priorAtIndex !== undefined &&
          ((!itemId && !explicitCallId) || (!priorAtIndex.itemId && !priorAtIndex.callId));
        if (alreadyById || alreadyByIndex) continue;
        const name =
          (typeof item.name === 'string' && item.name) ||
          state.toolNames.get(String(idx)) ||
          (itemId ? state.toolNames.get(itemId) : undefined) ||
          '';
        if (!name) continue;
        const rawArgs =
          (typeof item.arguments === 'string' && item.arguments) ||
          state.toolArgs.get(String(idx)) ||
          (itemId ? state.toolArgs.get(itemId) : undefined) ||
          '{}';
        let args: Record<string, unknown> = {};
        try {
          args = parseToolArgs(rawArgs);
        } catch {
          /* keep empty */
        }
        const id = explicitCallId || itemId || undefined;
        recordEmittedTool(state, idx, itemId, explicitCallId);
        chunks.push({
          type: 'tool-call',
          ...(id ? { id } : {}),
          name,
          args,
        });
      }
      const incompleteDetails = isRecord(responseObj?.incomplete_details) ? responseObj.incomplete_details : undefined;
      const isIncomplete = event.type === 'response.incomplete' || responseObj?.status === 'incomplete';
      const finishReason = isIncomplete && incompleteDetails?.reason === 'max_output_tokens' ? 'MAX_TOKENS' : 'STOP';
      const usage = extractResponsesUsage(responseObj?.usage ?? event.usage);
      chunks.push({ type: 'done', finishReason, ...(usage ? { usage } : {}) });
      return chunks;
    }
    case 'response.failed': {
      const msg = event.response?.error?.message || 'response failed';
      throw new Error(msg);
    }
    case 'error':
      throw new Error(event.message || event.error || 'responses error');
    default:
      return [];
  }
}

/** Extract chunks from a complete (non-streaming) Responses object. */
export function responsesObjectToChunks(data: any): StreamChunk[] {
  const chunks: StreamChunk[] = [];
  for (const item of data?.output || []) {
    if (item?.type === 'message' && Array.isArray(item.content)) {
      for (const part of item.content) {
        if (part.type === 'output_text' && part.text) chunks.push({ type: 'text', content: part.text });
      }
    } else if (item?.type === 'function_call') {
      let args: Record<string, unknown> = {};
      try {
        args = parseToolArgs(item.arguments || '{}');
      } catch {
        /* keep empty */
      }
      const id =
        (typeof item.call_id === 'string' && item.call_id) || (typeof item.id === 'string' && item.id) || undefined;
      chunks.push({
        type: 'tool-call',
        ...(id ? { id } : {}),
        name: item.name || 'unknown',
        args,
      });
    }
  }
  return chunks;
}

export class GatewayResponsesAdapter implements ModelAdapter {
  provider: string;
  private baseUrl: string;
  private apiKey: string;

  constructor(baseUrl: string, apiKey: string, gatewayProvider: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.provider = gatewayProvider;
  }

  private buildHeaders(config?: Record<string, unknown>): Record<string, string> {
    const sessionId = (config as any)?.providerOptions?.sessionId || randomUUID();
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.apiKey}`,
      'x-opencode-session': String(sessionId),
      'User-Agent': 'custgrav-gateway/1.0.0',
    };
  }

  async *stream(
    model: string,
    messages: OpenAIMessage[],
    tools?: Record<string, unknown>,
    config?: Record<string, unknown>,
    signal?: AbortSignal,
    system?: string,
  ): AsyncGenerator<StreamChunk> {
    const body = buildResponsesRequest(model, messages, tools, config, system);
    const response = await poolFetch(`${this.baseUrl}/responses`, {
      method: 'POST',
      headers: this.buildHeaders(config),
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      const err = await response.text().catch(() => 'unknown');
      const inputItems = Array.isArray((body as Record<string, unknown>)['input'])
        ? ((body as Record<string, unknown>)['input'] as unknown[])
        : [];
      const toolItems = Array.isArray((body as Record<string, unknown>)['tools'])
        ? ((body as Record<string, unknown>)['tools'] as unknown[])
        : [];
      logger.debug(`[${this.provider}] rejected request metadata for ${model}`, {
        status: response.status,
        model,
        inputCount: inputItems.length,
        toolCount: toolItems.length,
        bodyKeys: Object.keys(body as Record<string, unknown>),
        bodyBytes: Buffer.byteLength(JSON.stringify(body), 'utf8'),
      });
      throw new Error(`[${this.provider}] API error ${response.status}: ${err}`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/event-stream')) {
      const data = (await response.json()) as any;
      for (const chunk of responsesObjectToChunks(data)) yield chunk;
      return;
    }

    if (!response.body) return;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const streamState = createResponsesStreamState();
    let buffer = '';
    const processLine = (rawLine: string): { chunks: StreamChunk[]; stop: boolean } => {
      const trimmed = rawLine.trim();
      if (!trimmed.startsWith('data:')) return { chunks: [], stop: false };
      const data = trimmed.slice(5).trim();
      if (!data) return { chunks: [], stop: false };
      if (data === '[DONE]') return { chunks: [], stop: true };
      let event: unknown;
      try {
        event = JSON.parse(data);
      } catch {
        return { chunks: [], stop: false };
      }
      const chunks = handleResponsesEvent(event, streamState);
      const eventType = isRecord(event) ? event.type : undefined;
      const stop = eventType === 'response.completed' || eventType === 'response.incomplete';
      return { chunks, stop };
    };
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const { chunks, stop } = processLine(line);
          for (const chunk of chunks) yield chunk;
          if (stop) return;
        }
      }
      const tail = buffer + decoder.decode();
      if (tail.trim()) {
        for (const line of tail.split('\n')) {
          const { chunks, stop } = processLine(line);
          for (const chunk of chunks) yield chunk;
          if (stop) return;
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
}
