"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.stripModelControlMarkup = stripModelControlMarkup;
exports.sanitizeAnthropicHistory = sanitizeAnthropicHistory;
const CONTROL_TOKEN_PATTERN = /<\|(?:fim_prefix|fim_middle|fim_suffix|endoftext)\|>/g;
const LEAKED_FUNCTION_BLOCK_PATTERN = /<function=[^\s>]+>[\s\S]*?<parameter=[^>]+>[\s\S]*?<\/function>/g;
const VALIDATION_ERROR_PATTERN = /\b(?:validation\s+error|invalid\s+tool|invalid\s+arg|missing\s+required|required\s+(?:parameter|field|property)|additional\s+properties|schema\s+(?:error|validation)|WRITE_ERROR|tool\s+execution\s+cancelled)\b/i;
function stripModelControlMarkup(text) {
    if (!text)
        return text;
    if (!text.includes('<|') && !text.includes('<function='))
        return text;
    return text.replace(CONTROL_TOKEN_PATTERN, '').replace(LEAKED_FUNCTION_BLOCK_PATTERN, '');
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
function isDegradedToolResult(block) {
    if (block.is_error === true)
        return true;
    const text = extractToolResultText(block.content);
    return text.length > 0 && VALIDATION_ERROR_PATTERN.test(text);
}
function sanitizeAnthropicHistory(messages) {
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
            if (!toolName || !isDegradedToolResult(block))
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
        transformed.push({
            role: message.role,
            content: modified ? nextBlocks : message.content,
        });
    }
    const merged = [];
    for (const message of transformed) {
        const prev = merged[merged.length - 1];
        if (prev && prev.role === message.role) {
            prev.content = [...toBlockArray(prev.content), ...toBlockArray(message.content)];
            continue;
        }
        merged.push(message);
    }
    return { messages: merged, neutralizedCount };
}
//# sourceMappingURL=degradedToolSanitizer.js.map