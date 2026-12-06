import type { AnthropicMessage } from './anthropic';
export interface SanitizeAnthropicMessagesResult {
    messages: AnthropicMessage[];
    neutralizedCount: number;
}
export declare function stripModelControlMarkup(text: string): string;
export declare function sanitizeAnthropicHistory(messages: AnthropicMessage[]): SanitizeAnthropicMessagesResult;
//# sourceMappingURL=degradedToolSanitizer.d.ts.map