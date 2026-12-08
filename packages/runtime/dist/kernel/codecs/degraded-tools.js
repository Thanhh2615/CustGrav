"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.stripModelControlMarkup = stripModelControlMarkup;
exports.sanitizeAnthropicHistory = sanitizeAnthropicHistory;
const CONTROL_TOKEN_PATTERN = /<\|(?:fim_prefix|fim_middle|fim_suffix|endoftext)\|>/g;
const LEAKED_FUNCTION_BLOCK_PATTERN = /<function=[^\s>]+>[\s\S]*?<parameter=[^>]+>[\s\S]*?<\/function>/g;
const MAX_IMPLICIT_ERROR_CHARS = 512;
const VALIDATION_ERROR_PATTERN = /\b(?:validation\s+errors?|invalid\s+tool|invalid\s+arg(?:ument)?s?|missing\s+required|required\s+(?:parameter|field|property)|additional\s+properties|schema\s+(?:error|validation)|WRITE_ERROR|tool\s+execution\s+cancelled)\b/i;
const VALIDATION_ERROR_START_PATTERN = /^(?:validation\s+errors?(?:\s*[:(!.-]|\s+(?:in|for|on|while)\b|$)|invalid\s+(?:tool(?:\s+(?:call|input|arg(?:ument)?s?|param(?:eter)?s?))?(?:\s|[:!-]|$)|arg(?:ument)?s?(?:\s|[:-]|$))|missing\s+required\b|required\s+(?:parameter|field|property)\b|additional\s+properties\b|schema\s+(?:error|validation(?:\s+(?:error|failed))?)\b|WRITE_ERROR\b|tool\s+execution\s+cancelled\b)/i;
const PLAIN_ERROR_PREFIX_PATTERN = /^(?:\[(?:tool\s+)?error\]:?|(?:(?:tool|mcp|rpc|argument|parameter|input|schema|request)\s+)?error(?:\s+(?:executing|calling|running|invoking)\s+[^\r\n:]{1,64}:|\s*[:-])|(?:tool(?:\s+call)?(?:\s+"?[a-z0-9_.-]{1,64}"?)?\s+(?:failed|error)|failed\s+to\s+(?:execute|call|run|invoke|validate)\s+[^\r\n:]{1,64})[:-])\s*/i;
const ERROR_ENVELOPE_KEYS = new Set([
    'error',
    'code',
    'status',
    'ok',
    'success',
    'message',
    'detail',
    'details',
    'reason',
    'type',
    'name',
    'is_error',
    'isError',
    'tool',
    'toolName',
    'result',
]);
function stripPlainSegment(segment) {
    if (!segment.includes('<|') && !segment.includes('<function='))
        return segment;
    return segment.replace(CONTROL_TOKEN_PATTERN, '').replace(LEAKED_FUNCTION_BLOCK_PATTERN, '');
}
function findFenceClose(text, start, fenceChar, fenceLen) {
    let cursor = start;
    while (cursor < text.length) {
        const lineEnd = text.indexOf('\n', cursor);
        const nextCursor = lineEnd === -1 ? text.length : lineEnd + 1;
        const line = text.slice(cursor, lineEnd === -1 ? text.length : lineEnd).replace(/\r$/, '');
        let indent = 0;
        while (indent < 3 && line[indent] === ' ')
            indent += 1;
        let count = 0;
        while (line[indent + count] === fenceChar)
            count += 1;
        if (count >= fenceLen && line.slice(indent + count).trim().length === 0) {
            return nextCursor;
        }
        cursor = nextCursor;
    }
    return text.length;
}
function stripModelControlMarkup(text) {
    if (!text)
        return text;
    if (!text.includes('<|') && !text.includes('<function='))
        return text;
    let out = '';
    let plainStart = 0;
    let i = 0;
    while (i < text.length) {
        const atLineStart = i === 0 || text[i - 1] === '\n';
        if (atLineStart) {
            let indent = 0;
            while (indent < 3 && text[i + indent] === ' ')
                indent += 1;
            const ch = text[i + indent];
            if (ch === '`' || ch === '~') {
                let len = 0;
                while (text[i + indent + len] === ch)
                    len += 1;
                const lineEnd = text.indexOf('\n', i + indent + len);
                const infoString = text.slice(i + indent + len, lineEnd === -1 ? text.length : lineEnd);
                const validFence = len >= 3 && (ch === '~' || !infoString.includes('`'));
                if (validFence) {
                    out += stripPlainSegment(text.slice(plainStart, i));
                    const bodyStart = lineEnd === -1 ? text.length : lineEnd + 1;
                    const fenceEnd = lineEnd === -1 ? text.length : findFenceClose(text, bodyStart, ch, len);
                    out += text.slice(i, fenceEnd);
                    i = fenceEnd;
                    plainStart = i;
                    continue;
                }
            }
        }
        if (text[i] === '`') {
            let tickLen = 0;
            while (text[i + tickLen] === '`')
                tickLen += 1;
            const needle = '`'.repeat(tickLen);
            let searchFrom = i + tickLen;
            let closeIdx = -1;
            while (searchFrom < text.length) {
                const found = text.indexOf(needle, searchFrom);
                if (found === -1)
                    break;
                const beforeIsTick = found > 0 && text[found - 1] === '`';
                const afterIsTick = text[found + tickLen] === '`';
                if (!beforeIsTick && !afterIsTick) {
                    closeIdx = found + tickLen;
                    break;
                }
                searchFrom = found + 1;
            }
            if (closeIdx !== -1) {
                out += stripPlainSegment(text.slice(plainStart, i));
                out += text.slice(i, closeIdx);
                i = closeIdx;
                plainStart = i;
                continue;
            }
            i += tickLen;
            continue;
        }
        i += 1;
    }
    out += stripPlainSegment(text.slice(plainStart));
    return out;
}
function orderUserToolResultsFirst(blocks) {
    const toolResults = [];
    const otherBlocks = [];
    for (const block of blocks) {
        if (block.type === 'tool_result')
            toolResults.push(block);
        else
            otherBlocks.push(block);
    }
    return toolResults.length > 0 && otherBlocks.length > 0 ? [...toolResults, ...otherBlocks] : blocks;
}
function toBlockArray(content) {
    if (Array.isArray(content))
        return content;
    return content.length > 0 ? [{ type: 'text', text: content }] : [];
}
function isEmptyToolInput(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
        return true;
    return Object.keys(input).length === 0;
}
function extractToolResultText(content) {
    if (typeof content === 'string')
        return content;
    if (!Array.isArray(content))
        return '';
    return content
        .map((block) => (typeof block.text === 'string' ? block.text : ''))
        .filter((segment) => segment.length > 0)
        .join('\n');
}
function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isExplicitSuccessEnvelope(record) {
    return (record.is_error === false ||
        record.isError === false ||
        record.ok === true ||
        record.success === true ||
        record.status === 'ok' ||
        record.status === 'success');
}
function isExplicitErrorEnvelope(record) {
    return (record.is_error === true ||
        record.isError === true ||
        record.error === true ||
        record.ok === false ||
        record.success === false ||
        record.status === 'error' ||
        record.status === 'failed' ||
        record.type === 'error');
}
function isPlainTextValidationError(trimmed) {
    if (!trimmed || trimmed.length > MAX_IMPLICIT_ERROR_CHARS)
        return false;
    if (VALIDATION_ERROR_START_PATTERN.test(trimmed))
        return true;
    const prefixMatch = PLAIN_ERROR_PREFIX_PATTERN.exec(trimmed);
    if (!prefixMatch)
        return false;
    const remainder = trimmed.slice(prefixMatch[0].length);
    const firstLineEnd = remainder.search(/[\r\n]/);
    const firstLine = firstLineEnd === -1 ? remainder : remainder.slice(0, firstLineEnd);
    return firstLine.length > 0 && VALIDATION_ERROR_PATTERN.test(firstLine);
}
function isJsonValidationError(trimmed) {
    if (!trimmed.endsWith('}'))
        return false;
    let parsed;
    try {
        parsed = JSON.parse(trimmed);
    }
    catch {
        return false;
    }
    if (!isPlainObject(parsed) || isExplicitSuccessEnvelope(parsed))
        return false;
    const keys = Object.keys(parsed);
    if (keys.length === 1 && (keys[0] === 'result' || keys[0] === 'output')) {
        const wrapped = parsed[keys[0]];
        return typeof wrapped === 'string' && isPlainTextValidationError(wrapped.trim());
    }
    if (!keys.every((key) => ERROR_ENVELOPE_KEYS.has(key)))
        return false;
    const candidates = [];
    if (typeof parsed.error === 'string') {
        candidates.push(parsed.error);
    }
    else if (isPlainObject(parsed.error)) {
        candidates.push(parsed.error.message, parsed.error.error, parsed.error.detail, parsed.error.code);
    }
    if (isExplicitErrorEnvelope(parsed)) {
        candidates.push(parsed.message, parsed.detail, parsed.reason, parsed.result);
    }
    return candidates.some((value) => typeof value === 'string' && VALIDATION_ERROR_PATTERN.test(value));
}
function isDegradedToolResult(block) {
    if (block.is_error === true)
        return true;
    if (block.is_error === false)
        return false;
    if (Array.isArray(block.content) && block.content.some((part) => part.type === 'image' || part.type === 'document')) {
        return false;
    }
    const trimmed = extractToolResultText(block.content).trim();
    if (!trimmed || trimmed.length > MAX_IMPLICIT_ERROR_CHARS)
        return false;
    if (trimmed.startsWith('{')) {
        return isJsonValidationError(trimmed);
    }
    return isPlainTextValidationError(trimmed);
}
function sanitizeAnthropicHistory(messages, zeroRequiredTools) {
    const degradedPairs = new Map();
    for (let i = 0; i < messages.length - 1; i++) {
        const current = messages[i];
        const next = messages[i + 1];
        if (current.role !== 'assistant' || next.role !== 'user')
            continue;
        const assistantBlocks = toBlockArray(current.content);
        const userBlocks = toBlockArray(next.content);
        const emptyCalls = new Map();
        for (const block of assistantBlocks) {
            if (block.type === 'tool_use' && typeof block.id === 'string' && block.id && isEmptyToolInput(block.input)) {
                emptyCalls.set(block.id, block.name || 'tool');
            }
        }
        if (emptyCalls.size === 0)
            continue;
        for (const block of userBlocks) {
            if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string')
                continue;
            const toolName = emptyCalls.get(block.tool_use_id);
            if (!toolName)
                continue;
            if (block.is_error !== true && zeroRequiredTools?.has(toolName))
                continue;
            if (!isDegradedToolResult(block))
                continue;
            degradedPairs.set(block.tool_use_id, {
                name: toolName,
                errorText: stripModelControlMarkup(extractToolResultText(block.content)).trim(),
            });
        }
    }
    let neutralizedCount = 0;
    const transformed = [];
    for (const message of messages) {
        if (typeof message.content === 'string') {
            const cleaned = stripModelControlMarkup(message.content);
            if (cleaned !== message.content) {
                if (cleaned.trim().length > 0)
                    transformed.push({ role: message.role, content: cleaned });
            }
            else if (message.content.length > 0) {
                transformed.push({ role: message.role, content: message.content });
            }
            continue;
        }
        const nextBlocks = [];
        let modified = false;
        for (const block of message.content) {
            if (block.type === 'tool_use' && typeof block.id === 'string' && degradedPairs.has(block.id)) {
                modified = true;
                continue;
            }
            if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
                const degraded = degradedPairs.get(block.tool_use_id);
                if (degraded) {
                    modified = true;
                    neutralizedCount += 1;
                    const detail = degraded.errorText || 'validation error';
                    nextBlocks.push({
                        type: 'text',
                        text: `[Previous tool call "${degraded.name}" with empty arguments failed: ${detail}]`,
                    });
                    continue;
                }
            }
            if (block.type === 'text' && typeof block.text === 'string') {
                const cleaned = stripModelControlMarkup(block.text);
                if (cleaned !== block.text) {
                    modified = true;
                    if (cleaned.trim().length > 0)
                        nextBlocks.push({ ...block, text: cleaned });
                    continue;
                }
            }
            nextBlocks.push(block);
        }
        if (nextBlocks.length === 0)
            continue;
        const orderedBlocks = message.role === 'user' && modified ? orderUserToolResultsFirst(nextBlocks) : nextBlocks;
        transformed.push({
            role: message.role,
            content: modified ? orderedBlocks : message.content,
        });
    }
    const merged = [];
    for (const message of transformed) {
        const prev = merged[merged.length - 1];
        if (prev && prev.role === message.role) {
            const combined = [...toBlockArray(prev.content), ...toBlockArray(message.content)];
            prev.content = prev.role === 'user' ? orderUserToolResultsFirst(combined) : combined;
            continue;
        }
        merged.push(message);
    }
    return { messages: merged, neutralizedCount };
}
//# sourceMappingURL=degraded-tools.js.map