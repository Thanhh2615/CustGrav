import { ImageSource } from './images';
import { ToolSchemas } from './utils';
import { type GeminiUsageMetadata } from '@custgrav/kernel';
export type AnthropicCacheTtl = '5m' | '1h';
export interface AnthropicCacheControl {
    type: 'ephemeral';
    ttl?: '1h';
}
export interface TranslateRequestOptions {
    skipCacheControl?: boolean;
    cacheTtl?: AnthropicCacheTtl;
}
interface GeminiTool {
    functionDeclarations?: GeminiFunctionDeclaration[];
}
interface GeminiFunctionDeclaration {
    name: string;
    description?: string;
    parameters?: GeminiParameters;
    parametersJsonSchema?: Record<string, unknown>;
}
interface GeminiParameters {
    type: string;
    properties?: Record<string, unknown>;
}
interface AnthropicTool {
    name: string;
    description: string;
    input_schema: Record<string, unknown>;
    cache_control?: AnthropicCacheControl;
}
interface GeminiContent {
    role?: string;
    parts?: GeminiPart[];
}
interface GeminiPart {
    text?: string;
    thought?: boolean;
    thoughtSignature?: string;
    redactedThinking?: string;
    functionCall?: GeminiFunctionCall;
    functionResponse?: GeminiFunctionResponse;
    fileData?: {
        mimeType?: string;
        fileUri: string;
    };
    inlineData?: {
        mimeType: string;
        data: string;
    };
}
interface GeminiFunctionCall {
    name: string;
    args: Record<string, unknown>;
    id?: string;
}
interface GeminiFunctionResponse {
    name: string;
    response: unknown;
    id?: string;
    /** Media produced by the tool; the language server nests images here. */
    parts?: GeminiPart[];
}
interface GeminiRequestBody {
    systemInstruction?: {
        parts: GeminiPart[];
    };
    contents?: GeminiContent[];
    tools?: GeminiTool[];
    toolConfig?: {
        functionCallingConfig?: {
            mode?: string;
            allowedFunctionNames?: string[];
        };
    };
    generationConfig?: {
        temperature?: number;
        maxOutputTokens?: number;
        topP?: number;
        topK?: number;
        stopSequences?: string[];
        thinkingConfig?: {
            thinkingBudget?: number;
            thinkingLevel?: string;
        };
    };
}
type DocumentSource = {
    type: 'base64';
    media_type: 'application/pdf';
    data: string;
} | {
    type: 'url';
    url: string;
};
export interface AnthropicContentBlock {
    type: 'text' | 'tool_use' | 'tool_result' | 'thinking' | 'redacted_thinking' | 'image' | 'document';
    text?: string;
    thinking?: string;
    signature?: string;
    data?: string;
    id?: string;
    name?: string;
    input?: Record<string, unknown>;
    tool_use_id?: string;
    content?: string | AnthropicContentBlock[];
    is_error?: boolean;
    source?: ImageSource | DocumentSource;
    cache_control?: AnthropicCacheControl;
}
interface AnthropicSystemBlock {
    type: 'text';
    text: string;
    cache_control?: AnthropicCacheControl;
}
export type AnthropicMessageRole = 'user' | 'assistant';
export interface AnthropicMessage {
    role: AnthropicMessageRole;
    content: string | AnthropicContentBlock[];
}
type AnthropicToolChoice = {
    type: 'auto';
} | {
    type: 'any';
} | {
    type: 'none';
} | {
    type: 'tool';
    name: string;
};
interface AnthropicRequestBody {
    model: string;
    messages: AnthropicMessage[];
    system?: AnthropicSystemBlock[];
    max_tokens: number;
    temperature?: number;
    top_p?: number;
    top_k?: number;
    stop_sequences?: string[];
    tools?: AnthropicTool[];
    tool_choice?: AnthropicToolChoice;
}
interface AnthropicUsage {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
}
interface AnthropicResponse {
    model?: string;
    content?: AnthropicContentBlock[];
    usage?: AnthropicUsage;
    stop_reason?: string;
    type?: string;
    message?: {
        id?: string;
        model?: string;
        usage?: AnthropicUsage;
    };
    index?: number;
    content_block?: AnthropicContentBlock;
    delta?: {
        type?: string;
        text?: string;
        thinking?: string;
        signature?: string;
        partial_json?: string;
        stop_reason?: string;
    };
}
interface GeminiGenerateContentResponse {
    candidates: GeminiCandidate[];
    usageMetadata?: GeminiUsageMetadata;
    modelVersion?: string;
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
declare function mapGeminiToolsToAnthropic(geminiTools: GeminiTool[]): AnthropicTool[];
export declare function mapGeminiToAnthropic(geminiBody: GeminiRequestBody, modelName: string, stateKey?: string, options?: TranslateRequestOptions): AnthropicRequestBody;
export declare function mapAnthropicToGemini(anthRes: AnthropicResponse, modelName: string, toolSchemas?: ToolSchemas): GeminiGenerateContentResponse;
export declare function mapAnthropicChunkToGemini(chunk: AnthropicResponse, modelName: string, streamKey?: string, toolSchemas?: ToolSchemas): GeminiCandidate | null;
export { mapGeminiToolsToAnthropic };
//# sourceMappingURL=anthropic.d.ts.map