import type { OpenAIMessage } from '../mapper.js';

export interface StreamUsage {
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  thoughtTokens?: number;
  toolUseTokens?: number;
  totalTokens?: number;
}

export interface StreamChunk {
  type: 'text' | 'tool-call' | 'error' | 'done' | 'thought' | 'attempt' | 'session-id';
  id?: string;
  content?: string;
  thoughtSignature?: string;
  redactedThinking?: string;
  name?: string;
  args?: Record<string, unknown>;
  finishReason?: string;
  usage?: StreamUsage;
  attempt?: number;
  status?: 'trying' | 'retrying' | 'failover' | 'failed';
  fallback?: boolean;
  sessionId?: string;
}

export interface ModelAdapter {
  provider: string;
  stream(
    model: string,
    messages: OpenAIMessage[],
    tools?: Record<string, unknown>,
    config?: Record<string, unknown>,
    signal?: AbortSignal,
    system?: string,
  ): AsyncGenerator<StreamChunk>;
}
