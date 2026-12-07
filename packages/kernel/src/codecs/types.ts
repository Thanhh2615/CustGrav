export type ImageMimeType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';

export type ImageSource =
  | { type: 'base64'; media_type: ImageMimeType; data: string }
  | { type: 'url'; url: string };

export type DocumentSource =
  | { type: 'base64'; media_type: 'application/pdf'; data: string }
  | { type: 'url'; url: string };

export interface GeminiImagePart {
  inlineData?: { mimeType: string; data: string };
  fileData?: { mimeType?: string; fileUri: string };
}

export interface GeminiNestedFunctionResponse {
  parts?: GeminiImagePart[];
}

export type AnthropicCacheTtl = '5m' | '1h';

export interface AnthropicCacheControl {
  type: 'ephemeral';
  ttl?: '1h';
}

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

export type AnthropicMessageRole = 'user' | 'assistant';

export interface AnthropicMessage {
  role: AnthropicMessageRole;
  content: string | AnthropicContentBlock[];
}

export interface GeminiWirePart {
  text?: string;
  functionCall?: { name: string; args: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
  thought?: boolean;
  inlineData?: { mimeType: string; data: string };
  fileData?: { mimeType: string; fileUri: string };
}

export interface GeminiWireContent {
  parts?: GeminiWirePart[];
  role?: string;
}

export interface GeminiWireCandidate {
  content?: GeminiWireContent;
  finishReason?: string;
  index?: number;
  safetyRatings?: unknown[];
  groundingMetadata?: unknown;
  citationMetadata?: unknown;
  urlContextMetadata?: unknown;
  continuationToken?: unknown;
  [key: string]: unknown;
}

export interface GeminiWireStreamChunk {
  candidates?: GeminiWireCandidate[];
  usageMetadata?: unknown;
  promptFeedback?: unknown;
  modelVersion?: string;
}

export interface GeminiWireRequestBody {
  model?: string;
  modelId?: string;
  contents?: GeminiWireContent[];
  systemInstruction?: { parts: { text?: string }[] };
  tools?: unknown[];
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
    topP?: number;
    topK?: number;
    stopSequences?: string[];
  };
}
