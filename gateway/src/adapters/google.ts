import { logger } from '../logger.js';
import type { OpenAIMessage } from '../mapper.js';
import type { StreamChunk, StreamUsage, ModelAdapter } from './types.js';
import { poolFetch } from '../http-pool.js';
import { parseToolArgs } from '../utils/parse-tool-args.js';

function extractGoogleUsage(raw: Record<string, any> | null | undefined): StreamUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const usage: StreamUsage = {};
  let hasAny = false;
  if (typeof raw.promptTokenCount === 'number') { usage.inputTokens = raw.promptTokenCount; hasAny = true; }
  if (typeof raw.candidatesTokenCount === 'number') { usage.outputTokens = raw.candidatesTokenCount; hasAny = true; }
  if (typeof raw.cachedContentTokenCount === 'number') { usage.cachedTokens = raw.cachedContentTokenCount; hasAny = true; }
  if (typeof raw.thoughtsTokenCount === 'number') { usage.thoughtTokens = raw.thoughtsTokenCount; hasAny = true; }
  if (typeof raw.toolUsePromptTokenCount === 'number') { usage.toolUseTokens = raw.toolUsePromptTokenCount; hasAny = true; }
  if (typeof raw.totalTokenCount === 'number') { usage.totalTokens = raw.totalTokenCount; hasAny = true; }
  return hasAny ? usage : undefined;
}

export class GoogleAdapter implements ModelAdapter {
  provider = 'google';
  private baseUrl: string;
  private apiKey: string;

  constructor(baseUrl: string, apiKey: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
  }

  /**
   * Build the Google streaming endpoint URL.
   * SECURITY: API key is sent in headers (x-goog-api-key), NOT in URL.
   * Keys in URLs leak to logs, HTTP proxies, and referer headers.
   */
  private buildStreamUrl(model: string): string {
    return `${this.baseUrl}/v1beta/models/${model}:streamGenerateContent?alt=sse`;
  }

  /**
   * Build request headers. Includes the API key as x-goog-api-key.
   * Never place the API key in the URL.
   */
  private buildAuthHeaders(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'x-goog-api-key': this.apiKey,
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
    const body = this.buildRequest(model, messages, tools, config, system);
    const url = this.buildStreamUrl(model);
    const response = await this.fetchResponse(url, body, this.buildAuthHeaders(), signal);

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let lastUsage: StreamUsage | undefined;
    let lastFinishReason: string | undefined;

    const handleLine = function* (
      adapter: GoogleAdapter,
      rawLine: string,
    ): Generator<StreamChunk> {
      const trimmed = rawLine.trim();
      const match = /^data:\s*(.*)$/.exec(trimmed);
      if (!match) return;
      const data = match[1].trim();
      if (!data || data === '[DONE]') return;
      let chunk: any;
      try { chunk = JSON.parse(data); } catch { return; }
      const usage = extractGoogleUsage(chunk.usageMetadata);
      if (usage) lastUsage = usage;
      const candidate = chunk.candidates?.[0];
      if (!candidate) return;
      const parts = candidate.content?.parts || [];
      for (const part of parts) {
        if (part.thought) {
          if (part.text) yield { type: 'thought', content: part.text };
        } else if (part.text) {
          yield { type: 'text', content: part.text };
        }
        if (part.functionCall) {
          const args = typeof part.functionCall.args === 'string'
            ? adapter.parseToolArgs(part.functionCall.args)
            : (part.functionCall.args || {});
          const id = typeof part.functionCall.id === 'string' && part.functionCall.id ? part.functionCall.id : undefined;
          yield { type: 'tool-call', ...(id ? { id } : {}), name: part.functionCall.name, args };
        }
      }
      if (typeof candidate.finishReason === 'string' && candidate.finishReason) {
        lastFinishReason = candidate.finishReason;
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          yield* handleLine(this, line);
        }
      }
      if (buffer.trim()) {
        yield* handleLine(this, buffer);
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

  private buildRequest(
    model: string,
    messages: OpenAIMessage[],
    tools?: Record<string, unknown>,
    config?: Record<string, unknown>,
    system?: string,
  ): Record<string, unknown> {
    const body: Record<string, unknown> = {
      contents: this.convertMessages(messages),
      generationConfig: {},
    };
    // Include system instruction as native Gemini system_instruction field
    if (system) {
      (body as any).system_instruction = { parts: [{ text: system }] };
    }
    if (tools && Object.keys(tools).length > 0) {
      (body as any).tools = [{
        functionDeclarations: Object.entries(tools).map(([name, tool]: [string, any]) => ({
          name,
          description: tool.description || '',
          parameters: tool.parameters || { type: 'object', properties: {} },
        })),
      }];
    }
    const gc = body.generationConfig as any;
    if (config?.maxTokens) gc.maxOutputTokens = config.maxTokens;
    if (config?.temperature != null) gc.temperature = config.temperature;
    if (config?.topP != null) gc.topP = config.topP;
    if ((config as any)?.stopSequences?.length) gc.stopSequences = (config as any).stopSequences;
    const effort = config?.compactionEffort;
    if (typeof effort === 'string' && effort !== 'inherit') {
      const name = model.replace(/^models\//, '').toLowerCase();
      const version = name.match(/(?:^|\/)gemini-(\d+)(?:[.-]|$)/);
      if (version && Number(version[1]) >= 3) {
        // Gemini 3+ does not offer a guaranteed off switch. Pro has no minimal level.
        const supportsMinimal = /(?:^|\/)gemini-(?:3-flash|3\.1-flash-lite|3\.5-flash-lite|3\.6-flash)(?:-|$)/.test(name);
        let level = effort === 'none' || effort === 'minimal' ? (supportsMinimal ? 'MINIMAL' : 'LOW')
          : effort === 'xhigh' ? 'HIGH' : effort.toUpperCase();
        if (/(?:^|\/)gemini-3-pro(?:-|$)/.test(name) && level === 'MEDIUM') level = 'HIGH';
        gc.thinkingConfig = { thinkingLevel: level };
      } else {
        const budgets: Record<string, number> = { none: 0, minimal: 1024, low: 1024, medium: 4096, high: 8192, xhigh: 16384 };
        gc.thinkingConfig = { thinkingBudget: effort === 'none' && /(?:^|\/)gemini-2\.5-pro(?:-|$)/.test(name) ? 128 : budgets[effort] };
      }
    }
    if (Object.keys(gc).length === 0) delete body.generationConfig;
    return body;
  }

  private convertMessages(messages: OpenAIMessage[]): any[] {
    const result: any[] = [];
    const callNameMap = new Map<string, string>();
    for (const m of messages) {
      if (m.role === 'system') continue;
      if (m.role === 'tool') {
        const name = callNameMap.get(m.tool_call_id || '') || 'unknown';
        result.push({
          role: 'function',
          parts: [{ functionResponse: { name, response: { content: typeof m.content === 'string' ? m.content : '' } } }],
        });
        continue;
      }
      const parts: any[] = [];
      if (typeof m.content === 'string' && m.content) parts.push({ text: m.content });
      if (Array.isArray(m.content)) {
        for (const p of m.content) {
          if (p.type === 'image_url' && p.image_url?.url) {
            const url = p.image_url.url;
            const m2 = url.match(/^data:([^;]+);base64,(.+)$/);
            if (m2) {
              parts.push({ inlineData: { mimeType: m2[1], data: m2[2] } });
            } else {
              parts.push({ fileData: { fileUri: url, mimeType: 'image/jpeg' } });
            }
          } else if (p.type === 'text' && p.text) {
            parts.push({ text: p.text });
          } else if (typeof p === 'string') {
            parts.push({ text: p });
          }
        }
      }
      if (m.tool_calls) {
        for (const tc of m.tool_calls) {
          parts.push({
            functionCall: { name: tc.function.name, args: this.parseToolArgs(tc.function.arguments) },
          });
          callNameMap.set(tc.id, tc.function.name);
        }
      }
      result.push({ role: m.role === 'assistant' ? 'model' : 'user', parts });
    }
    return result;
  }

  private async fetchResponse(url: string, body: Record<string, unknown>, headers: Record<string, string>, signal?: AbortSignal): Promise<Response> {
    const response = await poolFetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      const err = await response.text().catch(() => 'unknown');
      throw new Error(`[google] API error ${response.status}: ${err}`);
    }
    return response;
  }

  private parseToolArgs(raw: string): Record<string, unknown> {
    return parseToolArgs(raw);
  }
}
