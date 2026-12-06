import { describe, expect, it } from 'vitest';
import {
  sanitizeAnthropicHistory,
  stripModelControlMarkup,
} from '../proxy/translators/degradedToolSanitizer';

describe('degradedToolSanitizer', () => {
  describe('stripModelControlMarkup', () => {
    it('strips leaked FIM/endoftext tokens and malformed <function=...><parameter=...> blocks without touching valid code', () => {
      const leaked =
        'Inspecting <|fim_prefix|>file<|fim_middle|> contents<|fim_suffix|><|endoftext|>\n' +
        '<function=view_file><parameter=AbsolutePath>/tmp/a.ts</parameter></function>\n' +
        'Done.';
      const cleaned = stripModelControlMarkup(leaked);
      expect(cleaned).not.toContain('<|fim_prefix|>');
      expect(cleaned).not.toContain('<|fim_middle|>');
      expect(cleaned).not.toContain('<|fim_suffix|>');
      expect(cleaned).not.toContain('<|endoftext|>');
      expect(cleaned).not.toContain('<function=view_file>');
      expect(cleaned).toContain('Inspecting file contents');
      expect(cleaned).toContain('Done.');

      const validCode = [
        'export function identity<T>(value: T): T {',
        '  const html = "<div data-fn=\\"x\\">ok</div>";',
        '  return value;',
        '}',
      ].join('\n');
      expect(stripModelControlMarkup(validCode)).toBe(validCode);
    });
  });

  describe('sanitizeAnthropicHistory', () => {
    it('neutralizes empty-input tool_use + error/validation tool_result pairs into prose and merges consecutive same-role messages', () => {
      const result = sanitizeAnthropicHistory([
        { role: 'user', content: 'Please read package.json' },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'toolu_bad_1', name: 'view_file', input: {} }],
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_bad_1',
              content: 'Validation error: missing required parameter AbsolutePath',
              is_error: true,
            },
          ],
        },
      ]);

      expect(result.neutralizedCount).toBe(1);
      // Consecutive user messages must be merged; no adjacent user, user allowed.
      for (let i = 1; i < result.messages.length; i++) {
        expect(result.messages[i].role).not.toBe(result.messages[i - 1].role);
      }
      expect(result.messages).toHaveLength(1);
      expect(result.messages[0].role).toBe('user');
      const serialized = JSON.stringify(result.messages);
      expect(serialized).not.toContain('"tool_use"');
      expect(serialized).not.toContain('"tool_result"');
      expect(serialized).toContain('view_file');
      expect(serialized).toContain('AbsolutePath');
    });

    it('neutralizes validation error tool_result even when is_error is omitted, while preserving valid non-empty tool calls', () => {
      const result = sanitizeAnthropicHistory([
        { role: 'user', content: 'Check files' },
        {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'toolu_ok', name: 'list_dir', input: { DirectoryPath: '/src' } },
            { type: 'tool_use', id: 'toolu_bad', name: 'view_file', input: {} },
          ],
        },
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'toolu_ok', content: '["a.ts"]' },
            {
              type: 'tool_result',
              tool_use_id: 'toolu_bad',
              content: 'Invalid tool call: missing required parameter AbsolutePath',
            },
          ],
        },
      ]);

      expect(result.neutralizedCount).toBe(1);
      expect(result.messages).toHaveLength(3);
      const assistantBlocks = result.messages[1].content as Array<{ type: string; id?: string }>;
      expect(assistantBlocks.filter((b) => b.type === 'tool_use').map((b) => b.id)).toEqual(['toolu_ok']);
      const userBlocks = result.messages[2].content as Array<{ type: string; tool_use_id?: string }>;
      expect(userBlocks.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id)).toEqual(['toolu_ok']);
    });
  });
});
