import { logger } from '../logger.js';
import type { OpenAIMessage } from '../mapper.js';
import type { StreamChunk, StreamUsage, ModelAdapter } from './types.js';
import { poolFetch } from '../http-pool.js';
import { parseToolArgs } from '@custgrav/kernel';

export type GeminiThinkingLevel = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH' | 'MAX';

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/avif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
  htm: 'text/html',
  md: 'text/markdown',
};

const VALID_MIME_RE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;
const GEMINI_3_MINIMAL_FLASH_RE =
  /(?:^|\/)gemini-(?:3-flash|3\.1-flash-lite|3\.5-flash(?:-lite)?|3\.6-flash(?:-lite)?|3\.8-flash(?:-lite)?)(?:-|$)/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function inferMimeType(url: string, explicitMime?: unknown): string {
  if (typeof explicitMime === 'string') {
    const base = explicitMime.trim().split(';')[0].trim().toLowerCase();
    if (VALID_MIME_RE.test(base)) return base;
  }
  const dataMatch = /^data:([^;,]+)/i.exec(url.trim());
  if (dataMatch) {
    const base = dataMatch[1].trim().toLowerCase();
    if (VALID_MIME_RE.test(base)) return base;
  }
  let pathname = url.trim().split(/[?#]/, 1)[0];
  try {
    pathname = new URL(url.trim()).pathname;
  } catch {
    // Non-standard URI (e.g. relative `files/...`): keep stripped path.
  }
  const extMatch = /\.([a-z0-9]+)$/i.exec(pathname);
  if (extMatch) {
    const mapped = EXT_TO_MIME[extMatch[1].toLowerCase()];
    if (mapped) return mapped;
  }
  return 'image/jpeg';
}

function readThoughtSignature(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.thoughtSignature === 'string' && value.thoughtSignature) return value.thoughtSignature;
  if (typeof value.thought_signature === 'string' && value.thought_signature) return value.thought_signature;
  const extra = isRecord(value.extra_content) ? value.extra_content : undefined;
  const google = isRecord(extra?.google) ? extra.google : undefined;
  if (typeof google?.thought_signature === 'string' && google.thought_signature) return google.thought_signature;
  return undefined;
}

export function resolveGeminiThinkingConfig(
  model: string,
  effort: string,
): { thinkingLevel: GeminiThinkingLevel } | { thinkingBudget: number } | undefined {
  const normalized = effort.trim().toLowerCase();
  if (!normalized || normalized === 'inherit' || normalized === 'default') return undefined;
  const name = model.replace(/^models\//i, '').toLowerCase();
  const version = /(?:^|\/)gemini-(\d+)(?:[.-]|$)/.exec(name);
  const major = version ? Number(version[1]) : 0;

  // INV-06: Always emit string ThinkingLevel names on REST JSON wire, never numeric enum IDs.
  if (major >= 4) {
    const g4Levels: Record<string, GeminiThinkingLevel> = {
      none: 'MINIMAL',
      minimal: 'MINIMAL',
      low: 'LOW',
      medium: 'MEDIUM',
      high: 'HIGH',
      xhigh: 'XHIGH',
      max: 'MAX',
      ultra: 'MAX',
    };
    const level = g4Levels[normalized];
    return level ? { thinkingLevel: level } : undefined;
  }

  if (major >= 3) {
    const supportsMinimal = GEMINI_3_MINIMAL_FLASH_RE.test(name);
    const supportsExtendedHigh = /(?:^|\/)gemini-3\.1-pro(?:-|$)/.test(name);
    let level: GeminiThinkingLevel | undefined;
    if (normalized === 'none' || normalized === 'minimal') {
      level = supportsMinimal ? 'MINIMAL' : 'LOW';
    } else if (normalized === 'low') {
      level = 'LOW';
    } else if (normalized === 'medium') {
      level = /(?:^|\/)gemini-3-pro(?:-|$)/.test(name) ? 'HIGH' : 'MEDIUM';
    } else if (normalized === 'high') {
      level = 'HIGH';
    } else if (normalized === 'xhigh') {
      level = supportsExtendedHigh ? 'XHIGH' : 'HIGH';
    } else if (normalized === 'max' || normalized === 'ultra') {
      level = supportsExtendedHigh ? 'MAX' : 'HIGH';
    }
    return level ? { thinkingLevel: level } : undefined;
  }

  const budgets: Record<string, number> = {
    none: 0,
    minimal: 1024,
    low: 1024,
    medium: 4096,
    high: 8192,
    xhigh: 16384,
    max: 24576,
    ultra: 24576,
  };
  if (!(normalized in budgets)) return undefined;
  const budget = normalized === 'none' && /(?:^|\/)gemini-2\.5-pro(?:-|$)/.test(name) ? 128 : budgets[normalized];
  return { thinkingBudget: budget };
}

function extractGoogleUsage(raw: Record<string, any> | null | undefined): StreamUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const usage: StreamUsage = {};
  let hasAny = false;
  if (typeof raw.promptTokenCount === 'number') {
    usage.inputTokens = raw.promptTokenCount;
    hasAny = true;
  }
  if (typeof raw.candidatesTokenCount === 'number') {
    usage.outputTokens = raw.candidatesTokenCount;
    hasAny = true;
  }
  if (typeof raw.cachedContentTokenCount === 'number') {
    usage.cachedTokens = raw.cachedContentTokenCount;
    hasAny = true;
  }
  if (typeof raw.thoughtsTokenCount === 'number') {
    usage.thoughtTokens = raw.thoughtsTokenCount;
    hasAny = true;
  }
  if (typeof raw.toolUsePromptTokenCount === 'number') {
    usage.toolUseTokens = raw.toolUsePromptTokenCount;
    hasAny = true;
  }
  if (typeof raw.totalTokenCount === 'number') {
    usage.totalTokens = raw.totalTokenCount;
    hasAny = true;
  }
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

    const handleLine = function* (adapter: GoogleAdapter, rawLine: string): Generator<StreamChunk> {
      const trimmed = rawLine.trim();
      const match = /^data:\s*(.*)$/.exec(trimmed);
      if (!match) return;
      const data = match[1].trim();
      if (!data || data === '[DONE]') return;
      let chunk: any;
      try {
        chunk = JSON.parse(data);
      } catch {
        return;
      }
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
          const args =
            typeof part.functionCall.args === 'string'
              ? adapter.parseToolArgs(part.functionCall.args)
              : part.functionCall.args || {};
          const id =
            typeof part.functionCall.id === 'string' && part.functionCall.id ? part.functionCall.id : undefined;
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
      (body as any).tools = [
        {
          functionDeclarations: Object.entries(tools).map(([name, tool]: [string, any]) => ({
            name,
            description: tool.description || '',
            parameters: tool.parameters || { type: 'object', properties: {} },
          })),
        },
      ];
      if (isRecord(config?.toolConfig)) {
        (body as any).toolConfig = config.toolConfig;
      }
    }
    const gc = body.generationConfig as any;
    if (config?.maxTokens) gc.maxOutputTokens = config.maxTokens;
    if (config?.temperature != null) gc.temperature = config.temperature;
    if (config?.topP != null) gc.topP = config.topP;
    if ((config as any)?.stopSequences?.length) gc.stopSequences = (config as any).stopSequences;
    const effort = config?.compactionEffort;
    if (typeof effort === 'string' && effort !== 'inherit') {
      const thinkingConfig = resolveGeminiThinkingConfig(model, effort);
      if (thinkingConfig) gc.thinkingConfig = thinkingConfig;
    }
    if (Object.keys(gc).length === 0) delete body.generationConfig;
    return body;
  }

  private convertMessages(messages: OpenAIMessage[]): Record<string, unknown>[] {
    const result: Record<string, unknown>[] = [];
    const callNameMap = new Map<string, string>();
    for (const m of messages) {
      if (m.role === 'system') continue;
      if (m.role === 'tool') {
        const name = callNameMap.get(m.tool_call_id || '') || 'unknown';
        result.push({
          role: 'function',
          parts: [
            { functionResponse: { name, response: { content: typeof m.content === 'string' ? m.content : '' } } },
          ],
        });
        continue;
      }
      const parts: Record<string, unknown>[] = [];
      const isAssistant = m.role === 'assistant';
      const msgSig = isAssistant ? readThoughtSignature(m) : undefined;
      const hasToolCalls = Array.isArray(m.tool_calls) && m.tool_calls.length > 0;
      let sigAttached = false;

      if (isAssistant && typeof m.reasoning_content === 'string' && m.reasoning_content.length > 0) {
        parts.push({
          thought: true,
          text: m.reasoning_content,
          ...(msgSig ? { thoughtSignature: msgSig } : {}),
        });
        if (msgSig) sigAttached = true;
      }

      if (typeof m.content === 'string' && m.content) {
        const attachToText = Boolean(msgSig && !sigAttached && !hasToolCalls);
        parts.push({
          text: m.content,
          ...(attachToText ? { thoughtSignature: msgSig } : {}),
        });
        if (attachToText) sigAttached = true;
      }

      if (Array.isArray(m.content)) {
        for (const item of m.content) {
          const rawPart: unknown = item;
          if (typeof rawPart === 'string') {
            if (rawPart) parts.push({ text: rawPart });
            continue;
          }
          if (!isRecord(rawPart)) continue;
          const partSig = readThoughtSignature(rawPart);
          if (rawPart.type === 'thought' || rawPart.thought === true) {
            parts.push({
              thought: true,
              text: typeof rawPart.text === 'string' ? rawPart.text : '',
              ...(partSig ? { thoughtSignature: partSig } : {}),
            });
            if (partSig) sigAttached = true;
          } else if (
            rawPart.type === 'image_url' &&
            isRecord(rawPart.image_url) &&
            typeof rawPart.image_url.url === 'string' &&
            rawPart.image_url.url
          ) {
            const url = rawPart.image_url.url;
            const m2 = /^data:([^;]+);base64,(.+)$/.exec(url);
            if (m2) {
              parts.push({
                inlineData: { mimeType: m2[1], data: m2[2] },
                ...(partSig ? { thoughtSignature: partSig } : {}),
              });
            } else {
              const explicitMime =
                rawPart.mimeType ?? rawPart.mime_type ?? rawPart.image_url.mimeType ?? rawPart.image_url.mime_type;
              parts.push({
                fileData: { fileUri: url, mimeType: inferMimeType(url, explicitMime) },
                ...(partSig ? { thoughtSignature: partSig } : {}),
              });
            }
          } else if (rawPart.type === 'text' && typeof rawPart.text === 'string' && rawPart.text) {
            parts.push({
              text: rawPart.text,
              ...(partSig ? { thoughtSignature: partSig } : {}),
            });
            if (partSig) sigAttached = true;
          }
        }
      }

      if (m.tool_calls) {
        for (const tc of m.tool_calls) {
          const explicitTcSig = readThoughtSignature(tc);
          const tcSig = explicitTcSig ?? (!sigAttached && msgSig ? msgSig : undefined);
          if (!explicitTcSig && tcSig) sigAttached = true;
          parts.push({
            functionCall: { name: tc.function.name, args: this.parseToolArgs(tc.function.arguments) },
            ...(tcSig ? { thoughtSignature: tcSig } : {}),
          });
          callNameMap.set(tc.id, tc.function.name);
        }
      }

      if (msgSig && !sigAttached) {
        parts.push({ thought: true, text: '', thoughtSignature: msgSig });
      }

      result.push({ role: isAssistant ? 'model' : 'user', parts });
    }
    return result;
  }

  private async fetchResponse(
    url: string,
    body: Record<string, unknown>,
    headers: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<Response> {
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
