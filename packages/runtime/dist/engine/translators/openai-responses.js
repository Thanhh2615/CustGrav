"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.clearLeadingOutputItemIDs = clearLeadingOutputItemIDs;
exports.trimTrailingReasoningItems = trimTrailingReasoningItems;
exports.mapGeminiToOpenAIResponses = mapGeminiToOpenAIResponses;
exports.mapOpenAIResponsesToGemini = mapOpenAIResponsesToGemini;
exports.resolveResponsesToolKey = resolveResponsesToolKey;
exports.resolveResponsesItemDoneArguments = resolveResponsesItemDoneArguments;
exports.mapOpenAIResponsesChunkToGemini = mapOpenAIResponsesChunkToGemini;
exports.getOpenAIResponsesApiUrl = getOpenAIResponsesApiUrl;
/**
 * OpenAI Responses API (/v1/responses) translator.
 *
 * Unlike Chat Completions, Responses uses typed input/output items and keys
 * in-flight tool calls by server item id / output_index. Tool results must be
 * paired with the originating `call_id` (never the server item `id`).
 */
const images_1 = require("./images");
const utils_1 = require("./utils");
const shared_1 = require("../shared");
const kernel_1 = require("../../kernel/index.js");
// ─── Helpers ──────────────────────────────────────────────────────────────
function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function inputPartType(role) {
    return role === 'assistant' ? 'output_text' : 'input_text';
}
function normalizeRole(role, preserveDeveloper = false) {
    if (role === 'model' || role === 'assistant')
        return 'assistant';
    if (role === 'developer')
        return preserveDeveloper ? 'developer' : 'system';
    if (role === 'system')
        return preserveDeveloper ? 'developer' : 'system';
    return 'user';
}
function serializeToolResponse(value) {
    if (typeof value === 'string')
        return value;
    try {
        return JSON.stringify(value ?? {});
    }
    catch {
        return '{}';
    }
}
function mapFinishReason(status, incompleteReason) {
    if (status === 'incomplete') {
        if (incompleteReason === 'max_output_tokens')
            return 'MAX_TOKENS';
        if (incompleteReason === 'content_filter')
            return 'SAFETY';
        return 'STOP';
    }
    return 'STOP';
}
function parseArguments(value) {
    if (typeof value !== 'string')
        return value;
    const trimmed = value.trim();
    if (!trimmed)
        return {};
    try {
        return JSON.parse(trimmed);
    }
    catch {
        return {};
    }
}
function buildMappedFunctionCallPart(id, name, rawArgs, modelName, toolSchemas) {
    const resolvedName = (0, utils_1.resolveUndeclaredToolAlias)(name, toolSchemas);
    let args = (0, utils_1.safeToolArgsObject)(typeof rawArgs === 'string' ? parseArguments(rawArgs) : rawArgs);
    args = (0, utils_1.normalizeToolArgs)(resolvedName, args, toolSchemas);
    const modelTCIds = shared_1.modelToolCallIds.get(modelName) || {};
    modelTCIds[resolvedName] = id;
    shared_1.modelToolCallIds.set(modelName, modelTCIds);
    (0, shared_1.touchStateTimestamp)(shared_1.stateTimestamps.toolCallIds, modelName);
    const translated = (0, utils_1.translateToolCallToNative)(resolvedName, args, toolSchemas);
    if (translated.name !== resolvedName) {
        translated.args = (0, utils_1.normalizeToolArgs)(translated.name, translated.args, toolSchemas);
        shared_1.translatedToolCalls.set(id, {
            originalName: resolvedName,
            translatedName: translated.name,
            cmd: typeof args.CommandLine === 'string' ? args.CommandLine : '',
            cwd: typeof args.Cwd === 'string' ? args.Cwd : '',
        });
        (0, shared_1.touchStateTimestamp)(shared_1.stateTimestamps.translatedCalls, id);
    }
    return { functionCall: { name: translated.name, args: translated.args, ...(id ? { id } : {}) } };
}
function mapInputParts(parts, role, fileOptions) {
    const result = [];
    for (const part of parts) {
        if (part.thought)
            continue;
        const image = (0, images_1.getImageSource)(part, fileOptions);
        if (image) {
            result.push({
                type: 'input_image',
                image_url: image.type === 'url' ? image.url : `data:${image.media_type};base64,${image.data}`,
                detail: 'auto',
            });
            continue;
        }
        if (typeof part.text === 'string' && part.text) {
            result.push({ type: inputPartType(role), text: part.text });
            continue;
        }
        if (part.fileData) {
            const file = part.fileData;
            let text = `[File reference: ${file.fileUri ?? ''} (${file.mimeType ?? 'unknown'})]`;
            let url;
            if (typeof file.fileUri === 'string' && file.fileUri) {
                try {
                    url = new URL(file.fileUri);
                }
                catch {
                    // Preserve the reference fallback for malformed URIs.
                }
            }
            if (url?.protocol === 'file:') {
                let localPath;
                try {
                    localPath = (0, images_1.localFilePath)(url);
                }
                catch (error) {
                    if (/network shares/i.test(error.message))
                        throw error;
                    // Preserve reference fallback for cross-OS file:// paths (e.g. POSIX /tmp on Windows).
                }
                if (localPath && !(0, images_1.isBinaryAttachment)(localPath, file.mimeType)) {
                    try {
                        text = `[File content from ${file.fileUri}]:\n${(0, images_1.readBoundedLocalFile)(localPath, undefined, { ...fileOptions, mimeType: file.mimeType }).toString('utf-8')}`;
                    }
                    catch {
                        // Preserve the reference fallback for unreadable local text files.
                    }
                }
            }
            result.push({ type: inputPartType(role), text });
            continue;
        }
        if (part.inlineData) {
            const decoded = (0, utils_1.decodeInlineTextData)(part.inlineData.mimeType, part.inlineData.data);
            const text = decoded !== null
                ? `[Attached file (${(0, utils_1.normalizeMimeBase)(part.inlineData.mimeType)})]\n${decoded}`
                : `[Inline data: ${part.inlineData.mimeType ?? 'unknown'}, length: ${(part.inlineData.data || '').length} chars]`;
            result.push({ type: inputPartType(role), text });
        }
    }
    return result;
}
function mergedToolChoice(fcConfig) {
    if (!fcConfig?.mode)
        return undefined;
    const mode = fcConfig.mode.toUpperCase();
    if (mode === 'AUTO')
        return 'auto';
    if (mode === 'NONE')
        return 'none';
    if (mode === 'ANY') {
        if (Array.isArray(fcConfig.allowedFunctionNames) && fcConfig.allowedFunctionNames.length === 1)
            return { type: 'function', name: fcConfig.allowedFunctionNames[0] };
        return 'required';
    }
    return undefined;
}
function mapTools(tools) {
    const result = [];
    if (!Array.isArray(tools))
        return result;
    for (const group of tools) {
        if (!Array.isArray(group?.functionDeclarations))
            continue;
        for (const declaration of group.functionDeclarations) {
            if (!declaration.name?.trim())
                continue;
            const schema = (0, utils_1.sanitizeProviderToolSchema)(declaration.parametersJsonSchema ?? declaration.parameters ?? { type: 'object', properties: {} });
            result.push({
                type: 'function',
                name: declaration.name,
                description: declaration.description || '',
                parameters: schema,
            });
        }
    }
    return result;
}
function isReasoningInputItem(item) {
    return isRecord(item) && item.type === 'reasoning';
}
function isAssistantOutputInputItem(item) {
    if (!isRecord(item))
        return false;
    if (item.type === 'reasoning' || item.type === 'function_call')
        return true;
    return item.type === 'message' && item.role === 'assistant';
}
function isUserMessageInputItem(item) {
    return isRecord(item) && item.type === 'message' && item.role === 'user';
}
function stripOutputItemId(item) {
    if (!Object.prototype.hasOwnProperty.call(item, 'id'))
        return item;
    const copy = { ...item };
    delete copy.id;
    return copy;
}
/**
 * Strip stale server-assigned output item `id`s (e.g. `rs_*`, `msg_*`, `fc_*`)
 * from leading assistant output items before the first user turn on stateless
 * (`store: false`) replays without modifying `call_id` pairing.
 */
function clearLeadingOutputItemIDs(items, store = false) {
    if (store || items.length === 0)
        return [...items];
    const result = [...items];
    for (let i = 0; i < result.length; i++) {
        const item = result[i];
        if (isUserMessageInputItem(item))
            break;
        if (isAssistantOutputInputItem(item)) {
            result[i] = stripOutputItemId(item);
        }
    }
    return result;
}
/**
 * Remove trailing dangling `reasoning` items that have no subsequent assistant
 * `message` or `function_call` item.
 */
function trimTrailingReasoningItems(items) {
    let end = items.length;
    while (end > 0 && isReasoningInputItem(items[end - 1])) {
        end -= 1;
    }
    return items.slice(0, end);
}
function mapGeminiToOpenAIResponses(geminiBody, modelName, stateKey = modelName, options) {
    const codexBackend = options?.codexBackend === true;
    const input = [];
    const tracker = (0, utils_1.createToolCallTracker)('openai', shared_1.modelToolCallIds.get(stateKey));
    const workspaceDirs = (0, images_1.extractActiveWorkspaceDirsFromSystemInstruction)(geminiBody);
    const fileOptions = workspaceDirs.length > 0 ? { extraAllowedDirs: workspaceDirs } : undefined;
    const contents = geminiBody.contents || [];
    const topLevelEncryptedItems = Array.isArray(geminiBody.openaiResponsesEncryptedItems)
        ? geminiBody.openaiResponsesEncryptedItems.filter(isRecord)
        : [];
    const hasPerTurnEncryptedItems = contents.some((content) => Array.isArray(content.openaiResponsesEncryptedItems) && content.openaiResponsesEncryptedItems.some(isRecord));
    let lastAssistantTurn = -1;
    if (!hasPerTurnEncryptedItems && topLevelEncryptedItems.length > 0) {
        for (let i = 0; i < contents.length; i++) {
            const content = contents[i];
            if (normalizeRole(content.role) !== 'assistant' || !Array.isArray(content.parts))
                continue;
            if (content.parts.some((part) => part.functionResponse))
                continue;
            if (content.parts.some((part) => part.functionCall) ||
                mapInputParts(content.parts, 'assistant', fileOptions).length > 0) {
                lastAssistantTurn = i;
            }
        }
    }
    const instructions = (geminiBody.systemInstruction?.parts || [])
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .filter((text) => text.trim().length > 0)
        .join('\n\n');
    if (codexBackend && instructions) {
        input.push({
            type: 'message',
            role: 'developer',
            content: [{ type: 'input_text', text: instructions }],
        });
    }
    const pendingToolUserParts = [];
    const deferredSystemItems = [];
    const flushToolExchange = () => {
        for (const orphan of tracker.drainOrphanedCalls()) {
            input.push({
                type: 'function_call_output',
                call_id: orphan.id,
                output: '{"error":"Tool execution cancelled or missing result."}',
            });
        }
        if (pendingToolUserParts.length > 0) {
            input.push({ type: 'message', role: 'user', content: [...pendingToolUserParts] });
            pendingToolUserParts.length = 0;
        }
        if (deferredSystemItems.length > 0) {
            input.push(...deferredSystemItems);
            deferredSystemItems.length = 0;
        }
    };
    for (let contentIndex = 0; contentIndex < contents.length; contentIndex++) {
        const content = contents[contentIndex];
        if (!Array.isArray(content.parts))
            continue;
        const role = normalizeRole(content.role, codexBackend);
        tracker.nextTurn();
        (0, images_1.assertUserImageParts)(content.parts, role);
        const turnEncryptedItems = Array.isArray(content.openaiResponsesEncryptedItems)
            ? content.openaiResponsesEncryptedItems.filter(isRecord)
            : !hasPerTurnEncryptedItems && contentIndex === lastAssistantTurn
                ? topLevelEncryptedItems
                : [];
        let turnEncryptedInserted = false;
        const insertTurnEncrypted = () => {
            if (turnEncryptedInserted || turnEncryptedItems.length === 0)
                return;
            turnEncryptedInserted = true;
            for (const encryptedItem of turnEncryptedItems) {
                input.push({ ...encryptedItem });
            }
        };
        const functionResponses = content.parts.filter((part) => part.functionResponse);
        if (functionResponses.length > 0) {
            let responseIndex = 0;
            for (const part of content.parts) {
                if (!part.functionResponse) {
                    if (!part.thought)
                        pendingToolUserParts.push(...mapInputParts([part], 'user', fileOptions));
                    continue;
                }
                const response = part.functionResponse;
                const funcName = response.name || '';
                const resolved = tracker.resolveResponse(response.id, funcName, responseIndex++);
                const translatedInfo = shared_1.translatedToolCalls.get(resolved.id) || (response.id ? shared_1.translatedToolCalls.get(response.id) : undefined);
                const output = translatedInfo
                    ? (0, utils_1.formatTranslatedResponse)(translatedInfo, response.response)
                    : serializeToolResponse(response.response);
                if (resolved.paired) {
                    input.push({
                        type: 'function_call_output',
                        call_id: resolved.id,
                        output,
                    });
                }
                else {
                    input.push({
                        type: 'message',
                        role: 'user',
                        content: [{ type: 'input_text', text: `[Tool result (${funcName || 'tool'}): ${output}]` }],
                    });
                }
                const nested = (0, images_1.nestedFunctionResponseParts)(part);
                if (nested.length > 0) {
                    const nestedContent = mapInputParts(nested, 'user', fileOptions);
                    if (nestedContent.length > 0)
                        pendingToolUserParts.push(...nestedContent);
                }
            }
            continue;
        }
        const hasFunctionCall = content.parts.some((part) => part.functionCall);
        if ((role === 'system' || role === 'developer') &&
            !hasFunctionCall &&
            (tracker.hasPendingCalls() || pendingToolUserParts.length > 0)) {
            const deferredParts = mapInputParts(content.parts, role, fileOptions);
            if (deferredParts.length > 0) {
                deferredSystemItems.push({ type: 'message', role, content: deferredParts });
            }
            continue;
        }
        flushToolExchange();
        if (hasFunctionCall && role === 'assistant') {
            const textParts = mapInputParts(content.parts.filter((part) => !part.functionCall), 'assistant', fileOptions);
            if (textParts.length > 0) {
                insertTurnEncrypted();
                input.push({ type: 'message', role: 'assistant', content: textParts });
            }
            let callIndex = 0;
            for (const part of content.parts) {
                if (!part.functionCall)
                    continue;
                const call = part.functionCall;
                const callId = tracker.registerCall(call.id, call.name || '', callIndex++);
                const translatedInfo = shared_1.translatedToolCalls.get(callId) || (call.id ? shared_1.translatedToolCalls.get(call.id) : undefined);
                const originalName = translatedInfo ? translatedInfo.originalName : call.name || '';
                const originalArgs = translatedInfo
                    ? { CommandLine: translatedInfo.cmd, Cwd: translatedInfo.cwd }
                    : (0, utils_1.safeToolArgsObject)(call.args);
                insertTurnEncrypted();
                const item = {
                    type: 'function_call',
                    call_id: callId,
                    name: originalName,
                    arguments: JSON.stringify(originalArgs),
                };
                input.push(item);
            }
            continue;
        }
        const parts = mapInputParts(content.parts, role, fileOptions);
        if (parts.length === 0)
            continue;
        if (role === 'assistant') {
            insertTurnEncrypted();
        }
        input.push({ type: 'message', role: role === 'system' ? 'system' : role, content: parts });
    }
    flushToolExchange();
    const store = false;
    const finalizedInput = clearLeadingOutputItemIDs(trimTrailingReasoningItems(input), store);
    const tools = mapTools(geminiBody.tools);
    const toolChoice = mergedToolChoice(geminiBody.toolConfig?.functionCallingConfig);
    const generation = geminiBody.generationConfig;
    const payload = {
        model: modelName,
        input: finalizedInput,
        store,
        stream: geminiBody.stream === true,
    };
    if (codexBackend) {
        payload.instructions = 'Follow the conversation instructions.';
    }
    else if (instructions) {
        payload.instructions = instructions;
    }
    if (tools.length > 0) {
        payload.tools = tools;
        if (toolChoice !== undefined)
            payload.tool_choice = toolChoice;
    }
    const lowerName = modelName.toLowerCase();
    const isThinkingModel = !(0, kernel_1.hasNoThinkPrefix)(lowerName) && /thinking|reasoning/i.test(lowerName);
    const isReasoningModel = /(?:^|\/)o(?:1|3|4)(?:$|-)/i.test(lowerName);
    const isGpt5PlusModel = /(?:^|\/)(?:gpt-)?[5-9](?:$|[.-])|(?:^|\/|-)codex(?:$|[.-])/i.test(lowerName);
    const needsNoTemperature = isThinkingModel || isReasoningModel || isGpt5PlusModel;
    if (typeof generation?.maxOutputTokens === 'number')
        payload.max_output_tokens = generation.maxOutputTokens;
    if (!needsNoTemperature && typeof generation?.temperature === 'number')
        payload.temperature = generation.temperature;
    if (!needsNoTemperature && typeof generation?.topP === 'number')
        payload.top_p = generation.topP;
    const responseSchema = generation?.responseJsonSchema ?? generation?.responseSchema;
    if (responseSchema && typeof responseSchema === 'object' && !Array.isArray(responseSchema)) {
        payload.text = {
            format: {
                type: 'json_schema',
                name: 'response',
                schema: (0, utils_1.sanitizeProviderToolSchema)(responseSchema),
            },
        };
    }
    else if (generation?.responseMimeType === 'application/json') {
        payload.text = { format: { type: 'json_object' } };
    }
    return payload;
}
// ─── RESPONSE: Responses → Gemini ─────────────────────────────────────────
function responseError(response) {
    if (response.status === 'failed')
        return response.error?.message || 'Responses request failed.';
    if (response.error?.message)
        return response.error.message;
    return undefined;
}
function mapCompletedItemParts(item, modelName, toolSchemas) {
    if (item.type === 'message') {
        const parts = [];
        for (const part of item.content || []) {
            if (part.type === 'output_text' && typeof part.text === 'string' && part.text)
                parts.push({ text: part.text });
            else if (part.type === 'refusal' && typeof part.refusal === 'string' && part.refusal)
                parts.push({ text: part.refusal });
        }
        return parts;
    }
    if (item.type === 'reasoning') {
        return (item.summary || [])
            .filter((part) => typeof part.text === 'string' && part.text)
            .map((part) => ({ text: part.text, thought: true }));
    }
    if (item.type === 'function_call') {
        const callId = item.call_id || item.id || '';
        return [buildMappedFunctionCallPart(callId, item.name || '', item.arguments ?? '{}', modelName, toolSchemas)];
    }
    return [];
}
function mapOpenAIResponsesToGemini(response, modelName, toolSchemas) {
    const error = responseError(response);
    if (error)
        throw new Error(error);
    const parts = [];
    for (const item of response.output || []) {
        parts.push(...mapCompletedItemParts(item, modelName, toolSchemas));
    }
    const usageMetadata = (0, kernel_1.extractOpenAIResponsesUsageMetadata)(response.usage) ?? {
        promptTokenCount: 0,
        candidatesTokenCount: 0,
        totalTokenCount: 0,
    };
    const modelVersion = (0, kernel_1.normalizeModelVersion)(response.model, modelName);
    return {
        candidates: [
            {
                content: { parts, role: 'model' },
                finishReason: mapFinishReason(response.status, response.incomplete_details?.reason),
                index: 0,
            },
        ],
        usageMetadata,
        ...(modelVersion ? { modelVersion } : {}),
    };
}
// ─── STREAM CHUNK: Responses → Gemini ─────────────────────────────────────
const streamCursors = new WeakMap();
function getCursor(context) {
    let cursor = streamCursors.get(context);
    if (!cursor) {
        cursor = {
            emittedToolsByIndex: new Map(),
            emittedItemIds: new Set(),
            emittedCallIds: new Set(),
            sawText: false,
            sawReasoning: false,
            terminal: false,
        };
        streamCursors.set(context, cursor);
    }
    return cursor;
}
function ensureContext(streamId) {
    let context = shared_1.activeStreamContexts.get(streamId);
    if (!context) {
        context = { accumulatedText: '', accumulatedReasoning: '', toolCalls: {} };
        shared_1.activeStreamContexts.set(streamId, context);
        (0, shared_1.touchStateTimestamp)(shared_1.stateTimestamps.streamCtx, streamId);
    }
    return context;
}
function usageAndModel(chunk) {
    const response = isRecord(chunk.response) ? chunk.response : undefined;
    const usage = (0, kernel_1.extractOpenAIResponsesUsageMetadata)(response?.usage ?? chunk.usage);
    const modelVersion = (0, kernel_1.normalizeModelVersion)(response?.model ?? chunk.model ?? chunk.modelVersion);
    return {
        ...(usage ? { usageMetadata: usage } : {}),
        ...(modelVersion ? { modelVersion } : {}),
    };
}
function outputIndexFor(chunk) {
    const index = chunk.output_index;
    return typeof index === 'number' && Number.isFinite(index) ? index : undefined;
}
function itemIdFor(chunk) {
    if (typeof chunk.item_id === 'string' && chunk.item_id)
        return chunk.item_id;
    const item = isRecord(chunk.item) ? chunk.item : undefined;
    if (typeof item?.id === 'string' && item.id)
        return item.id;
    return undefined;
}
function candidateToolIdsFor(chunk) {
    const ids = [];
    if (typeof chunk.item_id === 'string' && chunk.item_id)
        ids.push(chunk.item_id);
    const item = isRecord(chunk.item) ? chunk.item : undefined;
    if (typeof item?.call_id === 'string' && item.call_id && !ids.includes(item.call_id))
        ids.push(item.call_id);
    if (typeof item?.id === 'string' && item.id && !ids.includes(item.id))
        ids.push(item.id);
    return ids;
}
function resolveResponsesToolKey(toolCalls, chunk) {
    const explicit = outputIndexFor(chunk);
    if (explicit !== undefined)
        return explicit;
    const candidateIds = candidateToolIdsFor(chunk);
    for (const candidateId of candidateIds) {
        const found = Object.keys(toolCalls).find((key) => toolCalls[Number(key)]?.id === candidateId);
        if (found !== undefined)
            return Number(found);
    }
    const keys = Object.keys(toolCalls).map(Number).filter(Number.isFinite);
    return keys.length > 0 ? Math.max(...keys) : 0;
}
function resolveResponsesItemDoneArguments(toolCalls, chunk) {
    const item = isRecord(chunk.item) ? chunk.item : undefined;
    if (item && item.arguments !== undefined && item.arguments !== '') {
        return item.arguments;
    }
    const key = resolveResponsesToolKey(toolCalls, chunk);
    return toolCalls[key]?.arguments ?? '';
}
function findToolKey(context, chunk) {
    return resolveResponsesToolKey(context.toolCalls, chunk);
}
function mapOpenAIResponsesChunkToGemini(chunk, modelName, streamKey, toolSchemas) {
    if (!isRecord(chunk))
        return null;
    const type = typeof chunk.type === 'string' ? chunk.type : '';
    const streamId = streamKey || (typeof chunk.id === 'string' ? chunk.id : undefined) || 'responses-stream';
    const meta = usageAndModel(chunk);
    if (type === 'response.output_text.delta' || type === 'response.refusal.delta') {
        const delta = typeof chunk.delta === 'string' ? chunk.delta : '';
        if (!delta)
            return null;
        const context = ensureContext(streamId);
        getCursor(context).sawText = true;
        return {
            content: { parts: [{ text: delta }], role: 'model' },
            finishReason: 'OTHER',
            index: 0,
            ...meta,
        };
    }
    if (type === 'response.reasoning_text.delta' || type === 'response.reasoning_summary_text.delta') {
        const delta = typeof chunk.delta === 'string' ? chunk.delta : '';
        if (!delta)
            return null;
        const context = ensureContext(streamId);
        getCursor(context).sawReasoning = true;
        return {
            content: { parts: [{ text: delta, thought: true }], role: 'model' },
            finishReason: 'OTHER',
            index: 0,
            ...meta,
        };
    }
    if (type === 'response.function_call_arguments.delta') {
        const delta = typeof chunk.delta === 'string' ? chunk.delta : '';
        const context = ensureContext(streamId);
        const key = findToolKey(context, chunk);
        if (!context.toolCalls[key])
            context.toolCalls[key] = { id: '', name: '', arguments: '' };
        const itemId = itemIdFor(chunk);
        if (itemId && !context.toolCalls[key].id)
            context.toolCalls[key].id = itemId;
        if (delta)
            context.toolCalls[key].arguments += delta;
        return null;
    }
    if (type === 'response.output_item.added') {
        const item = isRecord(chunk.item) ? chunk.item : undefined;
        if (item?.type !== 'function_call')
            return null;
        const context = ensureContext(streamId);
        const key = outputIndexFor(chunk) ?? findToolKey(context, chunk);
        context.toolCalls[key] = {
            id: (typeof item.call_id === 'string' && item.call_id) || (typeof item.id === 'string' ? item.id : ''),
            name: typeof item.name === 'string' ? item.name : '',
            arguments: typeof item.arguments === 'string' ? item.arguments : '',
        };
        return null;
    }
    if (type === 'response.output_item.done') {
        const item = isRecord(chunk.item) ? chunk.item : undefined;
        if (item?.type !== 'function_call')
            return null;
        const context = ensureContext(streamId);
        const cursor = getCursor(context);
        const key = resolveResponsesToolKey(context.toolCalls, chunk);
        const existing = context.toolCalls[key];
        const itemId = typeof item.id === 'string' ? item.id : '';
        const explicitCallId = (typeof item.call_id === 'string' && item.call_id) || (existing?.id && existing.id !== itemId ? existing.id : '');
        const callId = explicitCallId || existing?.id || itemId;
        const name = (typeof item.name === 'string' && item.name) || existing?.name || '';
        const args = resolveResponsesItemDoneArguments(context.toolCalls, chunk);
        // Finalize and clear pending partial delta state so response.completed does not re-validate stale fragments.
        delete context.toolCalls[key];
        cursor.emittedToolsByIndex.set(key, { itemId, callId: explicitCallId });
        if (itemId)
            cursor.emittedItemIds.add(itemId);
        if (explicitCallId)
            cursor.emittedCallIds.add(explicitCallId);
        if (!name)
            return null;
        return {
            content: { parts: [buildMappedFunctionCallPart(callId, name, args, modelName, toolSchemas)], role: 'model' },
            finishReason: 'OTHER',
            index: 0,
            ...meta,
        };
    }
    if (type === 'response.completed' || type === 'response.incomplete') {
        const response = isRecord(chunk.response) ? chunk.response : undefined;
        const context = ensureContext(streamId);
        const cursor = getCursor(context);
        cursor.terminal = true;
        const error = response ? responseError(response) : undefined;
        if (error)
            throw new Error(error);
        const parts = [];
        for (const [key, item] of (response?.output || []).entries()) {
            if (item?.type === 'function_call') {
                const itemId = item.id || '';
                const explicitCallId = item.call_id || '';
                const callId = explicitCallId || itemId;
                const alreadyById = Boolean(itemId && cursor.emittedItemIds.has(itemId)) ||
                    Boolean(explicitCallId && cursor.emittedCallIds.has(explicitCallId));
                const priorAtIndex = cursor.emittedToolsByIndex.get(key);
                const alreadyByIndex = priorAtIndex !== undefined &&
                    ((!itemId && !explicitCallId) || (!priorAtIndex.itemId && !priorAtIndex.callId));
                if (alreadyById || alreadyByIndex)
                    continue;
                const pending = context.toolCalls[key];
                const name = item.name || pending?.name || '';
                if (!name)
                    continue;
                const args = item.arguments || pending?.arguments || '{}';
                parts.push(buildMappedFunctionCallPart(callId, name, args, modelName, toolSchemas));
                continue;
            }
            if (item?.type === 'reasoning') {
                if (cursor.sawReasoning)
                    continue;
                parts.push(...mapCompletedItemParts(item, modelName, toolSchemas));
                continue;
            }
            if (item?.type === 'message') {
                if (cursor.sawText)
                    continue;
                parts.push(...mapCompletedItemParts(item, modelName, toolSchemas));
            }
        }
        const usage = (0, kernel_1.extractOpenAIResponsesUsageMetadata)(response?.usage) ?? meta.usageMetadata;
        const modelVersion = (0, kernel_1.normalizeModelVersion)(response?.model, meta.modelVersion ?? modelName);
        const finishReason = mapFinishReason(response?.status, response?.incomplete_details?.reason);
        shared_1.activeStreamContexts.delete(streamId);
        return {
            content: { parts, role: 'model' },
            finishReason,
            index: 0,
            ...(usage ? { usageMetadata: usage } : {}),
            ...(modelVersion ? { modelVersion } : {}),
        };
    }
    if (type === 'response.failed') {
        const response = isRecord(chunk.response) ? chunk.response : undefined;
        throw new Error(response?.error?.message || 'Responses request failed.');
    }
    if (type === 'error') {
        const message = (isRecord(chunk.error) && typeof chunk.error.message === 'string' && chunk.error.message) ||
            (typeof chunk.message === 'string' && chunk.message) ||
            'Responses stream error.';
        throw new Error(message);
    }
    if (meta.usageMetadata || meta.modelVersion) {
        return {
            content: { parts: [], role: 'model' },
            finishReason: 'OTHER',
            index: 0,
            ...meta,
        };
    }
    return null;
}
// ─── URL ──────────────────────────────────────────────────────────────────
function getOpenAIResponsesApiUrl(baseUrl) {
    const url = new URL(baseUrl);
    let pathname = url.pathname.replace(/\/+$/, '');
    pathname = pathname.replace(/\/(?:chat\/completions|completions|messages|responses)$/, '');
    if (!pathname)
        pathname = '/v1';
    pathname += '/responses';
    url.pathname = pathname;
    return url.toString();
}
//# sourceMappingURL=openai-responses.js.map