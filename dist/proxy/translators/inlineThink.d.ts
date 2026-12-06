/**
 * Pure Markdown-aware inline `<think>...</think>` extraction and bounded streaming cursor.
 * Shared across provider translators so `<think>` inside fenced or inline code spans stays literal.
 */
export interface CodeRange {
    start: number;
    end: number;
}
export interface InlineThinkExtraction {
    reasoning: string;
    cleanText: string;
}
export interface InlineThinkSegment {
    text: string;
    thought: boolean;
}
export interface InlineThinkStreamCursor {
    push(chunk: string): InlineThinkSegment[];
    flush(): InlineThinkSegment[];
}
/** Identify fenced code blocks (``` / ~~~) and inline backtick spans so markup inside code examples is ignored. */
export declare function findCodeRanges(text: string): CodeRange[];
export declare function isInsideCodeRange(index: number, ranges: readonly CodeRange[]): boolean;
export declare function extractInlineThink(text: string): InlineThinkExtraction;
/** Create a bounded streaming cursor that extracts `<think>...</think>` while keeping Markdown code spans literal. */
export declare function createInlineThinkStreamCursor(maxHoldChars?: number): InlineThinkStreamCursor;
//# sourceMappingURL=inlineThink.d.ts.map