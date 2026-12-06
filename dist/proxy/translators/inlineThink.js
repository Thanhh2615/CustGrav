"use strict";
/**
 * Pure Markdown-aware inline `<think>...</think>` extraction and bounded streaming cursor.
 * Shared across provider translators so `<think>` inside fenced or inline code spans stays literal.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.findCodeRanges = findCodeRanges;
exports.isInsideCodeRange = isInsideCodeRange;
exports.extractInlineThink = extractInlineThink;
exports.createInlineThinkStreamCursor = createInlineThinkStreamCursor;
const OPEN_TAG = '<think>';
const CLOSE_TAG = '</think>';
const DEFAULT_MAX_HOLD_CHARS = 4096;
const MIN_HOLD_CHARS = CLOSE_TAG.length;
const MAX_FENCE_INDENT = 3;
const MIN_FENCE_LEN = 3;
function countRun(text, start, char) {
    let run = 0;
    while (start + run < text.length && text[start + run] === char) {
        run += 1;
    }
    return run;
}
function findMatchingBackticks(text, from, count) {
    let idx = from;
    while (idx < text.length) {
        if (text[idx] === '`') {
            const run = countRun(text, idx, '`');
            if (run === count)
                return idx;
            idx += run;
        }
        else {
            idx += 1;
        }
    }
    return -1;
}
function isClosingFenceLine(line, fenceChar, minLen) {
    const trimmed = line.replace(/\r$/, '').trim();
    if (trimmed.length < minLen)
        return false;
    for (let i = 0; i < trimmed.length; i += 1) {
        if (trimmed[i] !== fenceChar)
            return false;
    }
    return true;
}
function normalizeHoldLimit(raw) {
    if (raw === undefined)
        return DEFAULT_MAX_HOLD_CHARS;
    const coerced = Number(raw);
    if (!Number.isFinite(coerced) || coerced < MIN_HOLD_CHARS)
        return MIN_HOLD_CHARS;
    return Math.floor(coerced);
}
function trailingPrefixHold(text, tag) {
    const maxLen = Math.min(text.length, tag.length - 1);
    for (let len = maxLen; len > 0; len -= 1) {
        if (text.endsWith(tag.slice(0, len)))
            return len;
    }
    return 0;
}
function appendSegment(segments, text, thought) {
    if (!text)
        return;
    const prev = segments[segments.length - 1];
    if (prev && prev.thought === thought) {
        prev.text += text;
        return;
    }
    segments.push({ text, thought });
}
function advanceLineStart(line, emitted) {
    for (let i = 0; i < emitted.length; i += 1) {
        const ch = emitted[i];
        if (ch === '\n') {
            line.atLineStart = true;
            line.leadingSpaces = 0;
        }
        else if (line.atLineStart && ch === ' ') {
            line.leadingSpaces += 1;
        }
        else {
            line.atLineStart = false;
        }
    }
}
function createFenceState(char, len, inHeader) {
    return { char, len, inHeader, closeValid: true, closeCount: 0, seenTrailingWs: false };
}
function consumeFencedChunk(buffer, fence) {
    for (let i = 0; i < buffer.length; i += 1) {
        const ch = buffer[i];
        if (fence.inHeader) {
            if (ch === '\n') {
                fence.inHeader = false;
                fence.closeValid = true;
                fence.closeCount = 0;
                fence.seenTrailingWs = false;
            }
            continue;
        }
        if (ch === '\n') {
            if (fence.closeValid && fence.closeCount >= fence.len) {
                return { emitted: buffer.slice(0, i + 1), rest: buffer.slice(i + 1), closed: true };
            }
            fence.closeValid = true;
            fence.closeCount = 0;
            fence.seenTrailingWs = false;
            continue;
        }
        if (!fence.closeValid)
            continue;
        if (ch === fence.char && !fence.seenTrailingWs) {
            fence.closeCount += 1;
        }
        else if (ch === ' ' || ch === '\t') {
            if (fence.closeCount > 0)
                fence.seenTrailingWs = true;
        }
        else if (ch === '\r' && fence.closeCount > 0) {
            fence.seenTrailingWs = true;
        }
        else {
            fence.closeValid = false;
        }
    }
    return { emitted: buffer, rest: '', closed: false };
}
function findNextTrigger(buffer, line) {
    let atLineStart = line.atLineStart;
    let leadingSpaces = line.leadingSpaces;
    for (let i = 0; i < buffer.length; i += 1) {
        const ch = buffer[i];
        if (ch === '<' || ch === '`')
            return i;
        if (ch === '~' && atLineStart && leadingSpaces <= MAX_FENCE_INDENT)
            return i;
        if (ch === '\n') {
            atLineStart = true;
            leadingSpaces = 0;
        }
        else if (atLineStart && ch === ' ') {
            leadingSpaces += 1;
        }
        else {
            atLineStart = false;
        }
    }
    return -1;
}
/** Identify fenced code blocks (``` / ~~~) and inline backtick spans so markup inside code examples is ignored. */
function findCodeRanges(text) {
    const ranges = [];
    let i = 0;
    while (i < text.length) {
        const atLineStart = i === 0 || text[i - 1] === '\n';
        if (atLineStart) {
            let linePrefix = i;
            while (linePrefix < text.length && text[linePrefix] === ' ') {
                linePrefix += 1;
            }
            const fenceChar = text[linePrefix];
            if ((fenceChar === '`' || fenceChar === '~') && linePrefix - i <= MAX_FENCE_INDENT) {
                const len = countRun(text, linePrefix, fenceChar);
                if (len >= MIN_FENCE_LEN) {
                    const headerEnd = text.indexOf('\n', linePrefix + len);
                    const infoString = headerEnd >= 0 ? text.slice(linePrefix + len, headerEnd) : text.slice(linePrefix + len);
                    // CommonMark forbids backticks in backtick fence info strings; treat those lines as inline spans instead.
                    const isValidFence = fenceChar === '~' || !infoString.includes('`');
                    if (isValidFence) {
                        if (headerEnd < 0) {
                            ranges.push({ start: i, end: text.length });
                            break;
                        }
                        let search = headerEnd + 1;
                        let closeEnd = text.length;
                        while (search < text.length) {
                            const nextNl = text.indexOf('\n', search);
                            const lineEnd = nextNl >= 0 ? nextNl : text.length;
                            if (isClosingFenceLine(text.slice(search, lineEnd), fenceChar, len)) {
                                closeEnd = nextNl >= 0 ? nextNl + 1 : text.length;
                                break;
                            }
                            if (nextNl < 0)
                                break;
                            search = nextNl + 1;
                        }
                        ranges.push({ start: i, end: closeEnd });
                        i = closeEnd;
                        continue;
                    }
                }
            }
        }
        if (text[i] === '`') {
            const tickLen = countRun(text, i, '`');
            const closeStart = findMatchingBackticks(text, i + tickLen, tickLen);
            if (closeStart >= 0) {
                ranges.push({ start: i, end: closeStart + tickLen });
                i = closeStart + tickLen;
                continue;
            }
            i += tickLen;
            continue;
        }
        i += 1;
    }
    return ranges;
}
function isInsideCodeRange(index, ranges) {
    for (const r of ranges) {
        if (index < r.start)
            return false;
        if (index >= r.start && index < r.end)
            return true;
    }
    return false;
}
function extractInlineThink(text) {
    if (!text.includes(OPEN_TAG))
        return { reasoning: '', cleanText: text };
    const ranges = findCodeRanges(text);
    const thinkParts = [];
    let out = '';
    let pos = 0;
    let search = 0;
    while (search < text.length) {
        const open = text.indexOf(OPEN_TAG, search);
        if (open < 0)
            break;
        if (isInsideCodeRange(open, ranges)) {
            search = open + OPEN_TAG.length;
            continue;
        }
        const contentStart = open + OPEN_TAG.length;
        const close = text.indexOf(CLOSE_TAG, contentStart);
        out += text.slice(pos, open);
        if (close < 0) {
            thinkParts.push(text.slice(contentStart));
            pos = text.length;
            break;
        }
        thinkParts.push(text.slice(contentStart, close));
        pos = close + CLOSE_TAG.length;
        if (text.startsWith('\r\n', pos))
            pos += 2;
        else if (text[pos] === '\n')
            pos += 1;
        search = pos;
    }
    out += text.slice(pos);
    return { reasoning: thinkParts.join(''), cleanText: out };
}
/** Create a bounded streaming cursor that extracts `<think>...</think>` while keeping Markdown code spans literal. */
function createInlineThinkStreamCursor(maxHoldChars) {
    const holdLimit = normalizeHoldLimit(maxHoldChars);
    const line = { atLineStart: true, leadingSpaces: 0 };
    let buffer = '';
    let inThink = false;
    let justClosedThink = false;
    let fence = null;
    const emitText = (segments, slice) => {
        if (!slice)
            return;
        appendSegment(segments, slice, false);
        advanceLineStart(line, slice);
    };
    const drain = (terminal) => {
        const segments = [];
        while (buffer.length > 0) {
            if (justClosedThink) {
                if (buffer === '\r' && !terminal)
                    break;
                if (buffer.startsWith('\r\n')) {
                    buffer = buffer.slice(2);
                    line.atLineStart = true;
                    line.leadingSpaces = 0;
                }
                else if (buffer[0] === '\n') {
                    buffer = buffer.slice(1);
                    line.atLineStart = true;
                    line.leadingSpaces = 0;
                }
                else {
                    line.atLineStart = false;
                }
                justClosedThink = false;
                continue;
            }
            if (inThink) {
                const closeIdx = buffer.indexOf(CLOSE_TAG);
                if (closeIdx >= 0) {
                    appendSegment(segments, buffer.slice(0, closeIdx), true);
                    buffer = buffer.slice(closeIdx + CLOSE_TAG.length);
                    inThink = false;
                    justClosedThink = true;
                    continue;
                }
                if (terminal) {
                    appendSegment(segments, buffer, true);
                    buffer = '';
                    break;
                }
                const hold = trailingPrefixHold(buffer, CLOSE_TAG);
                const safeEnd = buffer.length - hold;
                appendSegment(segments, buffer.slice(0, safeEnd), true);
                buffer = buffer.slice(safeEnd);
                break;
            }
            if (fence) {
                const step = consumeFencedChunk(buffer, fence);
                appendSegment(segments, step.emitted, false);
                buffer = step.rest;
                if (step.closed) {
                    fence = null;
                    line.atLineStart = true;
                    line.leadingSpaces = 0;
                    continue;
                }
                break;
            }
            const trigger = findNextTrigger(buffer, line);
            if (trigger < 0) {
                emitText(segments, buffer);
                buffer = '';
                break;
            }
            if (trigger > 0) {
                emitText(segments, buffer.slice(0, trigger));
                buffer = buffer.slice(trigger);
                continue;
            }
            const ch = buffer[0];
            if (ch === '<') {
                if (buffer.startsWith(OPEN_TAG)) {
                    buffer = buffer.slice(OPEN_TAG.length);
                    inThink = true;
                    continue;
                }
                if (!terminal && OPEN_TAG.startsWith(buffer))
                    break;
                emitText(segments, '<');
                buffer = buffer.slice(1);
                continue;
            }
            if (ch === '~') {
                const run = countRun(buffer, 0, '~');
                if (run === buffer.length) {
                    if (!terminal && buffer.length <= holdLimit)
                        break;
                    if (!terminal && run >= MIN_FENCE_LEN) {
                        fence = createFenceState('~', run, true);
                        appendSegment(segments, buffer, false);
                    }
                    else {
                        emitText(segments, buffer);
                    }
                    buffer = '';
                    break;
                }
                if (run >= MIN_FENCE_LEN) {
                    fence = createFenceState('~', run, true);
                    appendSegment(segments, buffer.slice(0, run), false);
                    buffer = buffer.slice(run);
                    continue;
                }
                emitText(segments, buffer.slice(0, run));
                buffer = buffer.slice(run);
                continue;
            }
            const run = countRun(buffer, 0, '`');
            if (run === buffer.length) {
                if (!terminal && buffer.length <= holdLimit)
                    break;
                emitText(segments, buffer);
                buffer = '';
                break;
            }
            if (line.atLineStart && line.leadingSpaces <= MAX_FENCE_INDENT && run >= MIN_FENCE_LEN) {
                const nlIdx = buffer.indexOf('\n', run);
                const tickIdx = buffer.indexOf('`', run);
                const hasTickBeforeNl = tickIdx >= 0 && (nlIdx < 0 || tickIdx < nlIdx);
                if (!hasTickBeforeNl) {
                    if (nlIdx >= 0) {
                        appendSegment(segments, buffer.slice(0, nlIdx + 1), false);
                        fence = createFenceState('`', run, false);
                        line.atLineStart = true;
                        line.leadingSpaces = 0;
                        buffer = buffer.slice(nlIdx + 1);
                        continue;
                    }
                    if (terminal) {
                        emitText(segments, buffer);
                        buffer = '';
                        break;
                    }
                    if (buffer.length > holdLimit) {
                        fence = createFenceState('`', run, true);
                        appendSegment(segments, buffer, false);
                        buffer = '';
                        break;
                    }
                    break;
                }
            }
            const closeStart = findMatchingBackticks(buffer, run, run);
            if (closeStart >= 0) {
                const closeEnd = closeStart + run;
                if (closeEnd === buffer.length && !terminal && buffer.length <= holdLimit)
                    break;
                emitText(segments, buffer.slice(0, closeEnd));
                buffer = buffer.slice(closeEnd);
                continue;
            }
            if (!terminal && buffer.length <= holdLimit)
                break;
            emitText(segments, buffer.slice(0, run));
            buffer = buffer.slice(run);
        }
        if (terminal) {
            justClosedThink = false;
        }
        return segments;
    };
    return {
        push(chunk) {
            if (!chunk)
                return [];
            buffer += chunk;
            return drain(false);
        },
        flush() {
            return drain(true);
        },
    };
}
//# sourceMappingURL=inlineThink.js.map