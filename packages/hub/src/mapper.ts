import type { Content, Part, Tool, ToolConfig, GenerationConfig } from './types.js';
import { logger } from './logger.js';
import { isImageMimeType, nestedFunctionResponseParts, validateCompactionEffort } from '@custgrav/kernel';

export interface OpenAITextPart {
  type: 'text';
  text: string;
}

export interface OpenAIImagePart {
  type: 'image_url';
  image_url: { url: string; detail?: 'auto' | 'low' | 'high' };
}

export type OpenAIContentPart = OpenAITextPart | OpenAIImagePart;

export interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | OpenAIContentPart[] | null;
  reasoning_content?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

export interface CoreTool {
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface MappedRequest {
  compactionEffort?: string;
  system?: string;
  messages: OpenAIMessage[];
  tools?: Record<string, CoreTool>;
  toolConfig?: ToolConfig;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  stopSequences?: string[];
  providerOptions?: { openai?: { reasoningEffort?: string } };
}

export interface MappedConfig {
  compactionEffort?: string;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  stopSequences?: string[];
  providerOptions?: { openai?: { reasoningEffort?: string } };
}

function callId(name: string, idx: number): string {
  const safeName = (name || 'tool').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48);
  return `call_${safeName}_${idx}`;
}

function isFileSchemeUri(value: string): boolean {
  return /^file:/i.test(value.trim());
}

function isAllowedImageUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || /^data:image\//i.test(url);
}

function partToOpenAIPart(p: any): string | OpenAIImagePart | null {
  if (!p) return null;
  if (typeof p.text === 'string' && p.text) return p.text;
  if (p.type === 'image' || p.type === 'image_url') {
    const rawUrl = p.image_url?.url ?? p.url;
    if (typeof rawUrl !== 'string') return null;
    const url = rawUrl.trim();
    if (!url) return null;
    if (isFileSchemeUri(url)) {
      logger.warn('[mapper] Dropped unsupported local file:// URI from image part');
      return null;
    }
    return isAllowedImageUrl(url) ? { type: 'image_url', image_url: { url } } : null;
  }
  if (p.inlineData?.data && p.inlineData?.mimeType) {
    const mime = String(p.inlineData.mimeType).trim().toLowerCase();
    if (!isImageMimeType(mime)) return null;
    return { type: 'image_url', image_url: { url: `data:${mime};base64,${p.inlineData.data}` } };
  }
  if (typeof p.image === 'string') {
    const rawImage = p.image.trim();
    if (!rawImage) return null;
    if (isFileSchemeUri(rawImage)) {
      logger.warn('[mapper] Dropped unsupported local file:// URI from image part');
      return null;
    }
    if (/^data:/i.test(rawImage)) {
      return /^data:image\//i.test(rawImage) ? { type: 'image_url', image_url: { url: rawImage } } : null;
    }
    if (/^https?:\/\//i.test(rawImage)) {
      return { type: 'image_url', image_url: { url: rawImage } };
    }
    return { type: 'image_url', image_url: { url: `data:image/png;base64,${rawImage}` } };
  }
  if (p.fileData?.fileUri && p.fileData?.mimeType) {
    const uri = String(p.fileData.fileUri).trim();
    if (!uri) return null;
    if (isFileSchemeUri(uri)) {
      logger.warn('[mapper] Dropped unsupported local file:// URI from fileData part');
      return null;
    }
    // Only forward fetchable remote/inline image references. Raw file:// URIs,
    // non-image MIME types, and Gemini-only `files/` / `gs://` refs are dropped.
    if (isImageMimeType(p.fileData.mimeType) && isAllowedImageUrl(uri)) {
      return { type: 'image_url', image_url: { url: uri } };
    }
    return null;
  }
  return null;
}

export function mapContentsToMessages(contents: Content[], systemInstruction?: string): MappedRequest {
  const messages: OpenAIMessage[] = [];
  let callIndex = 0;
  const recentCallIds: Map<string, string[]> = new Map();
  const pendingToolFeedback: OpenAIMessage[] = [];
  const flushToolFeedback = () => {
    messages.push(...pendingToolFeedback);
    pendingToolFeedback.length = 0;
  };

  for (const content of contents) {
    const role = content.role === 'model' ? 'assistant' : (content.role as OpenAIMessage['role']);
    const parts = content.parts || (Array.isArray(content.content) ? content.content : []);

    if (parts.length === 0 && content.content && typeof content.content === 'string') {
      flushToolFeedback();
      messages.push({ role, content: content.content });
      continue;
    }

    const thoughtParts = parts
      .filter((p: any) => p.thought && p.text)
      .map((p: any) => p.text)
      .join('');

    const textParts = parts
      .filter((p: any) => (p.text || (p.type === 'text' && p.text)) && !p.thought)
      .map((p: any) => p.text || '')
      .join('');

    const imageParts: OpenAIImagePart[] = [];
    for (const p of parts) {
      const ip = partToOpenAIPart(p);
      if (ip && typeof ip === 'object') imageParts.push(ip);
    }

    const googleToolCalls = parts.filter((p: any) => p.functionCall);
    const googleToolResults = parts.filter((p: any) => p.functionResponse);
    const sdkToolCalls = googleToolResults.length === 0 ? parts.filter((p: any) => p.type === 'tool-call') : [];
    const sdkToolResults = googleToolResults.length === 0 ? parts.filter((p: any) => p.type === 'tool-result') : [];
    if (googleToolResults.length === 0 && sdkToolResults.length === 0) flushToolFeedback();

    if (googleToolCalls.length > 0 || sdkToolCalls.length > 0) {
      const toolParts = googleToolCalls.length > 0 ? googleToolCalls : sdkToolCalls;
      const toolCalls = toolParts.map((p: any) => {
        const fc = p.functionCall || {};
        const name = fc.name || p.toolName || 'unknown';
        const args = parseJSONArgs(fc.args || p.args);
        const explicitId =
          (typeof fc.id === 'string' && fc.id.trim()) ||
          (typeof p.toolCallId === 'string' && p.toolCallId.trim()) ||
          (typeof p.id === 'string' && p.id.trim()) ||
          '';
        const id = explicitId || callId(name, callIndex++);
        const ids = recentCallIds.get(name) || [];
        ids.push(id);
        recentCallIds.set(name, ids);
        return { id, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } };
      });
      messages.push({
        role: 'assistant',
        content: textParts || null,
        reasoning_content: thoughtParts || undefined,
        tool_calls: toolCalls,
      });
    } else if (googleToolResults.length > 0 || sdkToolResults.length > 0) {
      const results = googleToolResults.length > 0 ? googleToolResults : sdkToolResults;
      const deferredParts: OpenAIContentPart[] = [];
      for (const p of results) {
        const fr = p.functionResponse || {};
        const name = fr.name || p.toolName || 'unknown';
        const resultObj = fr.response || p.result || {};
        const contentStr = typeof resultObj === 'string' ? resultObj : JSON.stringify(parseJSONArgs(resultObj));
        const explicitId =
          (typeof fr.id === 'string' && fr.id.trim()) ||
          (typeof p.toolCallId === 'string' && p.toolCallId.trim()) ||
          (typeof p.id === 'string' && p.id.trim()) ||
          '';
        const ids = recentCallIds.get(name) || [];
        let id: string;
        if (explicitId) {
          id = explicitId;
          const idx = ids.indexOf(explicitId);
          if (idx !== -1) {
            ids.splice(idx, 1);
          } else {
            for (const queue of recentCallIds.values()) {
              const qIdx = queue.indexOf(explicitId);
              if (qIdx !== -1) {
                queue.splice(qIdx, 1);
                break;
              }
            }
          }
        } else {
          id = ids.shift() || callId(name, callIndex++);
        }
        messages.push({ role: 'tool', tool_call_id: id, content: contentStr });

        // Preserve nested functionResponse.parts (e.g. /browser & read_file screenshots)
        // as deferred user parts so consecutive role:tool messages stay adjacent.
        for (const nestedPart of nestedFunctionResponseParts(p)) {
          if (nestedPart && typeof nestedPart === 'object' && (nestedPart as Part).thought) continue;
          const mappedPart = partToOpenAIPart(nestedPart);
          if (typeof mappedPart === 'string' && mappedPart) {
            deferredParts.push({ type: 'text', text: mappedPart });
          } else if (mappedPart && typeof mappedPart === 'object') {
            deferredParts.push(mappedPart);
          }
        }
      }
      // Antigravity can put validation failures or media beside an otherwise empty tool
      // response. Defer them until consecutive result messages finish so feedback
      // cannot interrupt the results of parallel calls.
      if (textParts) deferredParts.unshift({ type: 'text', text: textParts });
      if (imageParts.length > 0) deferredParts.push(...imageParts);
      if (deferredParts.length > 0) {
        const feedbackContent =
          deferredParts.length === 1 && deferredParts[0].type === 'text' ? deferredParts[0].text : deferredParts;
        pendingToolFeedback.push({ role: 'user', content: feedbackContent });
      }
    } else if (imageParts.length > 0) {
      const content: OpenAIContentPart[] = [];
      if (textParts) {
        content.push({ type: 'text', text: textParts });
      }
      content.push(...imageParts);
      messages.push({
        role,
        content: content.length === 1 && content[0].type === 'text' ? (content[0] as OpenAITextPart).text : content,
      });
    } else {
      messages.push({ role, content: textParts, reasoning_content: thoughtParts || undefined });
    }
  }

  flushToolFeedback();
  return { system: systemInstruction, messages };
}

export function mapExternalMessagesToCore(messages: any[]): MappedRequest {
  const coreMessages: OpenAIMessage[] = [];

  for (const msg of messages) {
    const role =
      msg.role === 'assistant' ? 'assistant' : msg.role === 'system' ? 'system' : msg.role === 'tool' ? 'tool' : 'user';

    if (msg.parts && Array.isArray(msg.parts)) {
      const text = msg.parts.map((p: any) => p.text || '').join('');
      coreMessages.push({ role, content: text });
    } else if (msg.content) {
      coreMessages.push({ role, content: msg.content });
    }
  }

  return { messages: coreMessages };
}

export function mapTools(tools: Tool[] | undefined): Record<string, CoreTool> | undefined {
  if (!tools || tools.length === 0) return undefined;

  const result: Record<string, CoreTool> = {};
  for (const tool of tools) {
    if (tool.functionDeclarations) {
      for (const fd of tool.functionDeclarations) {
        const parameters = fd.parametersJsonSchema ?? fd.parameters;
        result[fd.name] = {
          description: fd.description || '',
          parameters: parameters == null ? undefined : mapSchema(parameters),
        };
      }
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

const TYPE_MAP: Record<string, string> = {
  STRING: 'string',
  INTEGER: 'integer',
  BOOLEAN: 'boolean',
  ARRAY: 'array',
  OBJECT: 'object',
  NUMBER: 'number',
  NULL: 'null',
};

const PROTOBUF_TYPE_MAP: Record<number, string> = {
  1: 'string',
  2: 'number',
  3: 'integer',
  4: 'boolean',
  5: 'array',
  6: 'object',
};

function normalizeSchemaTypeScalar(rawType: unknown): string | undefined {
  if (typeof rawType === 'number') {
    if (!Number.isInteger(rawType) || rawType === 0) return undefined;
    return PROTOBUF_TYPE_MAP[rawType];
  }
  if (typeof rawType === 'string') {
    const mapped = TYPE_MAP[rawType] ?? rawType.trim().toLowerCase();
    return mapped && mapped !== 'type_unspecified' ? mapped : undefined;
  }
  return undefined;
}

function mapSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const result = structuredClone(schema);
  normalizeSchemaTypes(result);
  if (
    result.type === undefined &&
    !result.$ref &&
    !result.anyOf &&
    !result.oneOf &&
    !result.allOf &&
    !result.not &&
    !result.enum &&
    result.const === undefined
  ) {
    result.type = 'object';
    if (result.properties === undefined) result.properties = {};
  }
  return result;
}

const INTEGER_CONSTRAINTS = [
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'minProperties',
  'maxProperties',
  'minContains',
  'maxContains',
];

function hasNullBranch(list: unknown[]): boolean {
  return list.some((item) =>
    Boolean(item && typeof item === 'object' && (item as Record<string, unknown>).type === 'null'),
  );
}

function normalizeSchemaTypes(schema: unknown): void {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return;
  const node = schema as Record<string, unknown>;
  delete node.propertyOrdering;

  // Gemini/protobuf encodes int64 constraints as decimal strings. Only convert
  // exact safe integers at schema nodes; defaults/examples remain user data.
  for (const key of INTEGER_CONSTRAINTS) {
    const value = node[key];
    if (typeof value === 'string' && /^(?:0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(Number(value))) {
      node[key] = Number(value);
    }
  }
  if (typeof node.type === 'number' || typeof node.type === 'string') {
    const mapped = normalizeSchemaTypeScalar(node.type);
    if (mapped) node.type = mapped;
    else delete node.type;
  } else if (Array.isArray(node.type)) {
    const filtered = node.type
      .map((item) => (typeof item === 'number' || typeof item === 'string' ? normalizeSchemaTypeScalar(item) : item))
      .filter((item) => item !== undefined);
    if (filtered.length === 0) delete node.type;
    else if (filtered.length === 1 && typeof filtered[0] === 'string') node.type = filtered[0];
    else node.type = filtered;
  }

  const isNullable = node.nullable === true;
  if ('nullable' in node) delete node.nullable;
  if (isNullable) {
    if (typeof node.type === 'string' && node.type !== 'null') {
      node.type = [node.type, 'null'];
    } else if (Array.isArray(node.type) && !node.type.includes('null')) {
      node.type.push('null');
    } else if (Array.isArray(node.anyOf) && !hasNullBranch(node.anyOf)) {
      node.anyOf.push({ type: 'null' });
    } else if (Array.isArray(node.oneOf) && !hasNullBranch(node.oneOf)) {
      node.oneOf.push({ type: 'null' });
    }
  }

  const hasObjectType = node.type === 'object' || (Array.isArray(node.type) && node.type.includes('object'));
  if (hasObjectType && node.properties === undefined && !node.$ref) {
    node.properties = {};
  }

  if (
    Array.isArray(node.required) &&
    node.properties &&
    typeof node.properties === 'object' &&
    !Array.isArray(node.properties) &&
    !node.$ref &&
    !node.allOf &&
    !node.anyOf &&
    !node.oneOf &&
    !node.patternProperties &&
    !node.dependentSchemas
  ) {
    const declared = node.properties as Record<string, unknown>;
    const seen = new Set<string>();
    node.required = node.required.filter((key): key is string => {
      if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(declared, key) || seen.has(key))
        return false;
      seen.add(key);
      return true;
    });
  }

  const hasArrayType = node.type === 'array' || (Array.isArray(node.type) && node.type.includes('array'));
  if (hasArrayType && node.items === undefined && node.prefixItems === undefined && !node.$ref) {
    node.items = {};
  }

  // Only visit schema-bearing keywords: values in const, enum, default and
  // examples are application data, even when they contain a property "type".
  for (const key of ['$defs', 'definitions', 'properties', 'patternProperties', 'dependentSchemas', 'dependencies']) {
    const children = node[key];
    if (children && typeof children === 'object' && !Array.isArray(children)) {
      for (const child of Object.values(children)) normalizeSchemaTypes(child);
    }
  }
  for (const key of [
    'additionalProperties',
    'unevaluatedProperties',
    'propertyNames',
    'additionalItems',
    'unevaluatedItems',
    'contains',
    'not',
    'if',
    'then',
    'else',
    'contentSchema',
  ]) {
    normalizeSchemaTypes(node[key]);
  }
  for (const key of ['items', 'prefixItems', 'allOf', 'anyOf', 'oneOf']) {
    const children = node[key];
    if (Array.isArray(children)) {
      for (const child of children) normalizeSchemaTypes(child);
    } else {
      normalizeSchemaTypes(children);
    }
  }
}

export function mapGenerationConfig(config: GenerationConfig | null | undefined): MappedConfig {
  if (!config) return {};
  const result: MappedConfig = {
    maxTokens: config.maxOutputTokens,
    temperature: config.temperature,
    topP: config.topP,
    topK: config.topK,
    stopSequences: config.stopSequences,
  };
  if (config.thinkingConfig?.includeThoughts) {
    result.providerOptions = {
      openai: { reasoningEffort: 'medium' },
    };
  }
  if (config.compactionReasoningEffort !== undefined) {
    let effort;
    try {
      effort = validateCompactionEffort(config.compactionReasoningEffort);
    } catch {
      throw Object.assign(new Error('Invalid compaction reasoning effort'), { status: 400 });
    }
    if (effort !== 'inherit') {
      result.compactionEffort = effort;
      result.providerOptions = { openai: { reasoningEffort: effort } };
      delete result.temperature;
      delete result.topP;
      delete result.topK;
    }
  }
  return result;
}

export function constructToolCallText(name: string, args: Record<string, unknown>): string {
  return `<function_calls><invoke name="${name}">${JSON.stringify(args)}</invoke></function_calls>`;
}

function parseJSONArgs(args: Buffer | string | Record<string, unknown> | undefined): Record<string, unknown> {
  if (!args) return {};
  if (typeof args === 'object' && !Buffer.isBuffer(args)) return args as Record<string, unknown>;
  try {
    const str = Buffer.isBuffer(args) ? args.toString('utf-8') : args;
    return JSON.parse(str);
  } catch {
    return {};
  }
}
