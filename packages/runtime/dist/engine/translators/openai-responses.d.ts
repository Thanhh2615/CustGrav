import { type ToolSchemas } from './utils';
import { type StreamContext } from '../shared';
import { type GeminiUsageMetadata } from '@custgrav/kernel';
interface GeminiFunctionCall {
    id?: string;
    name?: string;
    args?: unknown;
}
interface GeminiFunctionResponse {
    id?: string;
    name?: string;
    response?: unknown;
    parts?: GeminiPart[];
}
interface GeminiPart {
    text?: string;
    thought?: boolean;
    functionCall?: GeminiFunctionCall;
    functionResponse?: GeminiFunctionResponse;
    inlineData?: {
        mimeType?: string;
        data?: string;
    };
    fileData?: {
        mimeType?: string;
        fileUri?: string;
    };
}
interface GeminiContent {
    role?: string;
    parts?: GeminiPart[];
    openaiResponsesEncryptedItems?: unknown;
}
interface GeminiFunctionDeclaration {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
    parametersJsonSchema?: Record<string, unknown>;
}
interface GeminiRequestBody {
    stream?: boolean;
    systemInstruction?: {
        parts?: GeminiPart[];
    };
    contents?: GeminiContent[];
    tools?: {
        functionDeclarations?: GeminiFunctionDeclaration[];
    }[];
    toolConfig?: {
        functionCallingConfig?: {
            mode?: string;
            allowedFunctionNames?: string[];
        };
    };
    generationConfig?: {
        temperature?: number;
        topP?: number;
        maxOutputTokens?: number;
        responseMimeType?: string;
        responseSchema?: Record<string, unknown>;
        responseJsonSchema?: Record<string, unknown>;
    };
    openaiResponsesEncryptedItems?: unknown;
}
interface ResponsesOutputPart {
    type?: string;
    text?: string;
    refusal?: string;
}
interface ResponsesOutputItem {
    type?: string;
    id?: string;
    call_id?: string;
    name?: string;
    arguments?: string;
    content?: ResponsesOutputPart[];
    summary?: ResponsesOutputPart[];
}
interface ResponsesObject {
    id?: string;
    model?: string;
    status?: string;
    incomplete_details?: {
        reason?: string;
    };
    error?: {
        message?: string;
    };
    output?: ResponsesOutputItem[];
    usage?: unknown;
}
interface GeminiCandidate {
    content: {
        parts: GeminiPart[];
        role: string;
    };
    finishReason: string;
    index: number;
    usageMetadata?: GeminiUsageMetadata;
    modelVersion?: string;
}
interface GeminiResponse {
    candidates: GeminiCandidate[];
    usageMetadata?: GeminiUsageMetadata;
    modelVersion?: string;
}
/**
 * Strip stale server-assigned output item `id`s (e.g. `rs_*`, `msg_*`, `fc_*`)
 * from leading assistant output items before the first user turn on stateless
 * (`store: false`) replays without modifying `call_id` pairing.
 */
export declare function clearLeadingOutputItemIDs(items: readonly unknown[], store?: boolean): unknown[];
/**
 * Remove trailing dangling `reasoning` items that have no subsequent assistant
 * `message` or `function_call` item.
 */
export declare function trimTrailingReasoningItems(items: readonly unknown[]): unknown[];
export interface OpenAIResponsesTranslateOptions {
    codexBackend?: boolean;
}
export declare function mapGeminiToOpenAIResponses(geminiBody: GeminiRequestBody, modelName: string, stateKey?: string, options?: OpenAIResponsesTranslateOptions): Record<string, unknown>;
export declare function mapOpenAIResponsesToGemini(response: ResponsesObject, modelName: string, toolSchemas?: ToolSchemas): GeminiResponse;
export declare function resolveResponsesToolKey(toolCalls: StreamContext['toolCalls'], chunk: Record<string, unknown>): number;
export declare function resolveResponsesItemDoneArguments(toolCalls: StreamContext['toolCalls'], chunk: Record<string, unknown>): unknown;
export declare function mapOpenAIResponsesChunkToGemini(chunk: unknown, modelName: string, streamKey?: string, toolSchemas?: ToolSchemas): GeminiCandidate | null;
export declare function getOpenAIResponsesApiUrl(baseUrl: string): string;
export {};
//# sourceMappingURL=openai-responses.d.ts.map