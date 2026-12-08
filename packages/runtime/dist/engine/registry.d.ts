import * as openaiResponses from './translators/openai-responses';
import * as anthropic from './translators/anthropic';
import { ApiFormat } from '../catalog/providers';
import type { ToolSchemas } from './translators/utils';
import { type ArtifactContext } from './artifact-metadata';
export type { AnthropicCacheTtl } from './translators/anthropic';
export type { OpenAIResponsesTranslateOptions } from './translators/openai-responses';
export type TranslateRequestOptions = anthropic.TranslateRequestOptions & openaiResponses.OpenAIResponsesTranslateOptions;
export declare const ANTHROPIC_EXTENDED_CACHE_TTL_BETA = "extended-cache-ttl-2025-04-11";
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
export declare function getTranslator(provider: string, apiFormat?: ApiFormat): TranslatorModule;
export declare function translateRequest(provider: string, body: unknown, modelName: string, apiFormat?: ApiFormat, stateKey?: string, options?: TranslateRequestOptions): unknown;
export declare function translateResponse(provider: string, response: unknown, stateKey: string, apiFormat?: ApiFormat, toolSchemas?: ToolSchemas, artifactContext?: ArtifactContext): unknown;
export declare function translateStreamChunk(provider: string, chunk: unknown, stateKey: string, apiFormat?: ApiFormat, streamKey?: string, toolSchemas?: ToolSchemas, artifactContext?: ArtifactContext): unknown;
export declare function getProviderHeaders(provider: string, apiKey?: string, apiFormat?: ApiFormat, apiUrl?: string, options?: ProviderHeaderOptions): ProviderHeaders;
export declare function supportsStreaming(_provider: string): boolean;
export declare function getProviderUrl(baseUrl: string, modelName: string, isStream: boolean, translator: TranslatorModule | null): string;
//# sourceMappingURL=registry.d.ts.map