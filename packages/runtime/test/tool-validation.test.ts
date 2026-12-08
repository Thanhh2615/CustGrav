import { afterEach, describe, expect, it } from 'vitest';
import {
  ToolArgumentValidationError,
  clearDeltaToolIndex,
  validateNonStreamingToolCalls,
  validateStreamingToolEvent,
  validateToolArguments,
} from '../src/engine/tool-validation';

const trackedKeys: string[] = [];
function nextKey(label: string): string {
  const key = `tool-validation-test-${label}-${trackedKeys.length}`;
  trackedKeys.push(key);
  return key;
}

afterEach(() => {
  for (const key of trackedKeys.splice(0)) {
    clearDeltaToolIndex(key);
  }
});

describe('toolValidation', () => {
  describe('validateToolArguments', () => {
    it('accepts valid JSON object strings, empty strings, and plain objects', () => {
      expect(() => validateToolArguments('{"path":"README.md","lines":10}')).not.toThrow();
      expect(() => validateToolArguments('')).not.toThrow();
      expect(() => validateToolArguments('   ')).not.toThrow();
      expect(() => validateToolArguments({ path: 'README.md' })).not.toThrow();
    });

    it('throws non-retryable 502 ToolArgumentValidationError for incomplete or non-object tool arguments', () => {
      for (const badJson of ['{"path":', '{"a": 1', '{unquoted: true}']) {
        let caught: unknown;
        try {
          validateToolArguments(badJson);
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(ToolArgumentValidationError);
        expect(caught).toMatchObject({
          message: 'Upstream returned incomplete tool arguments.',
          status: 502,
          retryable: false,
          mayFallback: false,
        });
      }

      for (const nonObject of ['[1, 2]', '"text"', '42', 'true', 'null', null, [1, 2]]) {
        let caught: unknown;
        try {
          validateToolArguments(nonObject);
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(ToolArgumentValidationError);
        expect(caught).toMatchObject({
          message: 'Upstream returned invalid tool arguments.',
          status: 502,
          retryable: false,
          mayFallback: false,
        });
      }
    });
  });

  describe('validateStreamingToolEvent', () => {
    it('validates OpenAI Chat tool calls combining pending fragments and final delta before commit', () => {
      const stateKey = nextKey('openai-chat');
      const pending = {
        '0': { id: 'call_1', name: 'read_file', arguments: '{"path":"a.ts"' },
      };
      // Closing fragment arrives in the same chunk as finish_reason -> valid
      expect(() =>
        validateStreamingToolEvent({
          format: 'openai',
          stateKey,
          pendingTools: pending,
          chunk: {
            choices: [
              {
                delta: {
                  tool_calls: [{ index: 0, function: { arguments: '}' } }],
                },
                finish_reason: 'tool_calls',
              },
            ],
          },
        }),
      ).not.toThrow();

      // Truncated pending JSON on finish_reason -> rejected
      expect(() =>
        validateStreamingToolEvent({
          format: 'openai',
          stateKey,
          pendingTools: pending,
          chunk: {
            choices: [{ delta: {}, finish_reason: 'tool_calls' }],
          },
        }),
      ).toThrow(/incomplete tool arguments/);
    });

    it('handles OpenAI Chat indexless tool_calls deltas by opening a new slot instead of concatenating onto the previous slot', () => {
      const stateKey = nextKey('openai-indexless');
      const pending = {
        '0': { id: 'call_a', name: 'first_tool', arguments: '{"ok":true}' },
      };
      // First chunk establishes last index 0.
      validateStreamingToolEvent({
        format: 'openai',
        stateKey,
        pendingTools: {},
        chunk: {
          choices: [
            { delta: { tool_calls: [{ id: 'call_a', function: { name: 'first_tool', arguments: '{"ok":true}' } }] } },
          ],
        },
      });
      // Second indexless tool with complete valid JSON MUST pass only if opened in a new slot (1).
      // If wrongly concatenated onto slot 0, '{"ok":true}{"step":2}' would fail JSON.parse and throw.
      expect(() =>
        validateStreamingToolEvent({
          format: 'openai',
          stateKey,
          pendingTools: pending,
          chunk: {
            choices: [
              {
                delta: {
                  tool_calls: [{ function: { name: 'second_tool', arguments: '{"step":2}' } }],
                },
                finish_reason: 'tool_calls',
              },
            ],
          },
        }),
      ).not.toThrow();
    });

    it('validates OpenAI Responses output_item.done and response.completed / response.incomplete', () => {
      const stateKey = nextKey('openai-responses');
      // output_item.done with valid inline arguments
      expect(() =>
        validateStreamingToolEvent({
          format: 'openai-responses',
          stateKey,
          pendingTools: {},
          chunk: {
            type: 'response.output_item.done',
            output_index: 0,
            item: { type: 'function_call', call_id: 'fc_1', name: 'run', arguments: '{"cmd":"ls"}' },
          },
        }),
      ).not.toThrow();

      // output_item.done with truncated inline arguments -> rejected
      expect(() =>
        validateStreamingToolEvent({
          format: 'openai-responses',
          stateKey,
          pendingTools: {},
          chunk: {
            type: 'response.output_item.done',
            output_index: 0,
            item: { type: 'function_call', call_id: 'fc_1', name: 'run', arguments: '{"cmd":' },
          },
        }),
      ).toThrow(/incomplete tool arguments/);

      // output_item.done omitting inline arguments falls back to pending fragments
      expect(() =>
        validateStreamingToolEvent({
          format: 'openai-responses',
          stateKey,
          pendingTools: { '0': { id: 'fc_2', name: 'run', arguments: '{"cmd":' } },
          chunk: {
            type: 'response.output_item.done',
            output_index: 0,
            item: { type: 'function_call', call_id: 'fc_2', name: 'run', arguments: '' },
          },
        }),
      ).toThrow(/incomplete tool arguments/);

      // response.completed validates pending tools and response.output function_call items
      expect(() =>
        validateStreamingToolEvent({
          format: 'openai-responses',
          stateKey,
          pendingTools: {},
          chunk: {
            type: 'response.completed',
            response: {
              output: [{ type: 'function_call', call_id: 'fc_3', name: 'run', arguments: '[1,2]' }],
            },
          },
        }),
      ).toThrow(/invalid tool arguments/);

      // response.incomplete with truncated pending tool arguments -> rejected
      expect(() =>
        validateStreamingToolEvent({
          format: 'openai-responses',
          stateKey,
          pendingTools: { '0': { id: 'fc_4', name: 'run', arguments: '{"partial":' } },
          chunk: {
            type: 'response.incomplete',
            response: { output: [] },
          },
        }),
      ).toThrow(/incomplete tool arguments/);
    });

    it('validates Anthropic pending tools on message_delta and message_stop', () => {
      const stateKey = nextKey('anthropic');
      expect(() =>
        validateStreamingToolEvent({
          format: 'anthropic',
          stateKey,
          pendingTools: { '0': { id: 'toolu_1', name: 'search', arguments: '{"q":"test"}' } },
          chunk: { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
        }),
      ).not.toThrow();

      expect(() =>
        validateStreamingToolEvent({
          format: 'anthropic',
          stateKey,
          pendingTools: { '0': { id: 'toolu_1', name: 'search', arguments: '{"q":' } },
          chunk: { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
        }),
      ).toThrow(/incomplete tool arguments/);

      expect(() =>
        validateStreamingToolEvent({
          format: 'anthropic',
          stateKey,
          pendingTools: { '0': { id: 'toolu_2', name: 'search', arguments: '["bad"]' } },
          chunk: { type: 'message_stop' },
        }),
      ).toThrow(/invalid tool arguments/);
    });
  });

  describe('validateNonStreamingToolCalls', () => {
    it('marks output seen before throwing ToolArgumentValidationError on malformed entries like [null]', () => {
      let seenBeforeThrow = false;
      expect(() =>
        validateNonStreamingToolCalls(
          'openai',
          {
            choices: [{ message: { tool_calls: [null] } }],
          },
          () => {
            seenBeforeThrow = true;
          },
        ),
      ).toThrow(ToolArgumentValidationError);
      expect(seenBeforeThrow).toBe(true);

      let seenBadFn = false;
      expect(() =>
        validateNonStreamingToolCalls(
          'openai',
          {
            choices: [{ message: { tool_calls: [{ function: null }] } }],
          },
          () => {
            seenBadFn = true;
          },
        ),
      ).toThrow(ToolArgumentValidationError);
      expect(seenBadFn).toBe(true);
    });
  });
});
