/** Wire-format dispatch, independent from provider branding and authentication. */
import * as openai from './translators/openai';
import * as openaiResponses from './translators/openai-responses';
import * as anthropic from './translators/anthropic';
import { getGoogleApiUrl, mapGeminiToGoogle, mapGoogleChunkToGemini, mapGoogleToGemini } from '@custgrav/kernel';
const google = { getGoogleApiUrl, mapGeminiToGoogle, mapGoogleChunkToGemini, mapGoogleToGemini };
import * as ollama from './translators/ollama';
import { ApiFormat, isOpencodeEndpoint, OPENCODE_USER_AGENT, resolveApiFormat } from '../catalog/providers';
import type { ToolSchemas } from './translators/utils';
import { normalizeArtifactCandidate, normalizeArtifactResponse, type ArtifactContext } from './artifact-metadata';

export type { AnthropicCacheTtl } from './translators/anthropic';
export type { OpenAIResponsesTranslateOptions } from './translators/openai-responses';
export type TranslateRequestOptions = anthropic.TranslateRequestOptions &
  openaiResponses.OpenAIResponsesTranslateOptions;

export const ANTHROPIC_EXTENDED_CACHE_TTL_BETA = 'extended-cache-ttl-2025-04-11';

export interface ProviderHeaderOptions {
  anthropicBetas?: readonly string[];
  anthropicCacheTtl?: anthropic.AnthropicCacheTtl;
  skipAnthropicBeta?: boolean;
  skipAnthropicCacheTtl?: boolean;
  existingHeaders?: Readonly<Record<string, string | undefined>>;
}

export interface TranslatorModule {
  [key: string]: unknown;
}
export interface ProviderHeaders {
  'Content-Type': string;
  [key: string]: string | undefined;
}

export function getTranslator(provider: string, apiFormat?: ApiFormat): TranslatorModule {
  const format = resolveApiFormat(provider, apiFormat);
  if (format === 'google') return google;
  if (format === 'openai-responses') return openaiResponses;
  if (format === 'anthropic') return anthropic;
  return provider === 'ollama' ? ollama : openai;
}

export function translateRequest(
  provider: string,
  body: unknown,
  modelName: string,
  apiFormat?: ApiFormat,
  stateKey?: string,
  options?: TranslateRequestOptions,
): unknown {
  const format = resolveApiFormat(provider, apiFormat);
  if (format === 'google') return google.mapGeminiToGoogle(body as never, modelName);
  if (format === 'openai-responses')
    return openaiResponses.mapGeminiToOpenAIResponses(body as never, modelName, stateKey, options);
  if (format === 'anthropic') return anthropic.mapGeminiToAnthropic(body as never, modelName, stateKey, options);
  return openai.mapGeminiToOpenAI(body as never, modelName, stateKey);
}

export function translateResponse(
  provider: string,
  response: unknown,
  stateKey: string,
  apiFormat?: ApiFormat,
  toolSchemas?: ToolSchemas,
  artifactContext?: ArtifactContext,
): unknown {
  const format = resolveApiFormat(provider, apiFormat);
  const mapped =
    format === 'google'
      ? google.mapGoogleToGemini(response, stateKey)
      : format === 'openai-responses'
        ? openaiResponses.mapOpenAIResponsesToGemini(response as never, stateKey, toolSchemas)
        : format === 'anthropic'
          ? anthropic.mapAnthropicToGemini(response as never, stateKey, toolSchemas)
          : openai.mapOpenAIToGemini(response as never, stateKey, toolSchemas);
  return normalizeArtifactResponse(mapped, artifactContext);
}

export function translateStreamChunk(
  provider: string,
  chunk: unknown,
  stateKey: string,
  apiFormat?: ApiFormat,
  streamKey?: string,
  toolSchemas?: ToolSchemas,
  artifactContext?: ArtifactContext,
): unknown {
  const format = resolveApiFormat(provider, apiFormat);
  const mapped =
    format === 'google'
      ? google.mapGoogleChunkToGemini(chunk, stateKey)
      : format === 'openai-responses'
        ? openaiResponses.mapOpenAIResponsesChunkToGemini(chunk, stateKey, streamKey, toolSchemas)
        : format === 'anthropic'
          ? anthropic.mapAnthropicChunkToGemini(chunk as never, stateKey, streamKey, toolSchemas)
          : openai.mapOpenAIChunkToGemini(chunk as never, stateKey, streamKey, toolSchemas);
  // Normalize before customRequest records reasoning against the emitted arguments.
  return normalizeArtifactCandidate(mapped, artifactContext);
}

function parseBetaTokens(value: string | undefined): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

function resolveAnthropicBetaHeader(options?: ProviderHeaderOptions): string | undefined {
  if (!options || options.skipAnthropicBeta) return undefined;
  const tokens: string[] = [];
  const seen = new Set<string>();
  const addToken = (raw: string) => {
    const token = raw.trim();
    if (!token || seen.has(token)) return;
    if (options.skipAnthropicCacheTtl && token.toLowerCase() === ANTHROPIC_EXTENDED_CACHE_TTL_BETA.toLowerCase())
      return;
    seen.add(token);
    tokens.push(token);
  };
  if (options.existingHeaders) {
    for (const [key, value] of Object.entries(options.existingHeaders)) {
      if (key.toLowerCase() === 'anthropic-beta') {
        for (const token of parseBetaTokens(value)) addToken(token);
      }
    }
  }
  if (Array.isArray(options.anthropicBetas)) {
    for (const value of options.anthropicBetas) {
      if (typeof value === 'string') addToken(value);
    }
  }
  if (options.anthropicCacheTtl === '1h' && !options.skipAnthropicCacheTtl) {
    addToken(ANTHROPIC_EXTENDED_CACHE_TTL_BETA);
  }
  return tokens.length > 0 ? tokens.join(',') : undefined;
}

export function getProviderHeaders(
  provider: string,
  apiKey = '',
  apiFormat?: ApiFormat,
  apiUrl = '',
  options?: ProviderHeaderOptions,
): ProviderHeaders {
  const headers: ProviderHeaders = {
    'Content-Type': 'application/json',
    'Accept-Encoding': 'gzip, deflate, br',
  };
  const format = resolveApiFormat(provider, apiFormat);
  const opencode = isOpencodeEndpoint(apiUrl, provider);
  if (format === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    const betaHeader = resolveAnthropicBetaHeader(options);
    if (betaHeader) headers['anthropic-beta'] = betaHeader;
  }
  if (apiKey && apiKey !== 'none') {
    if (/^(enc:|fallback:|local-gcm:|DECRYPTION_FAILED)/.test(apiKey))
      throw new Error('API key could not be decrypted; save the key again.');
    if (opencode) headers.Authorization = `Bearer ${apiKey}`;
    else if (format === 'google') headers['x-goog-api-key'] = apiKey;
    else if (format === 'anthropic') headers['x-api-key'] = apiKey;
    else headers.Authorization = `Bearer ${apiKey}`;
  }
  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://antigravity.google';
    headers['X-Title'] = 'Antigravity';
  }
  if (opencode) headers['User-Agent'] = OPENCODE_USER_AGENT;
  return headers;
}

export function supportsStreaming(_provider: string): boolean {
  return true;
}

export function getProviderUrl(
  baseUrl: string,
  modelName: string,
  isStream: boolean,
  translator: TranslatorModule | null,
): string {
  if (typeof translator?.getGoogleApiUrl === 'function')
    return translator.getGoogleApiUrl(baseUrl, modelName, isStream);
  if (typeof translator?.getOllamaApiUrl === 'function') return translator.getOllamaApiUrl(baseUrl);
  if (typeof translator?.getOpenAIResponsesApiUrl === 'function')
    return translator.getOpenAIResponsesApiUrl(baseUrl, modelName, isStream);
  const url = new URL(baseUrl);
  let pathname = url.pathname.replace(/\/+$/, '');
  const anthropicFormat = translator === anthropic;
  pathname = pathname.replace(/\/(?:chat\/completions|completions|messages)$/, '');
  if (!pathname) pathname = '/v1';
  pathname += anthropicFormat ? '/messages' : '/chat/completions';
  url.pathname = pathname;
  return url.toString();
}
