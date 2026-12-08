import { describe, expect, it } from 'vitest';
import {
  detectModelCapabilities,
  IMAGE_SUPPORT_PATTERN,
  TEXT_ONLY_IMAGE_PATTERN,
} from '../src/capabilities.js';
import { sanitizeAnthropicHistory } from '../src/codecs/degraded-tools.js';
import { isAntigravityCompactionRequest, type GeminiBody } from '../src/reasoning.js';

const M432_COMPACTION_PROMPT = `You have been working on the task described above but have not yet completed
it. Write a continuation summary that will allow you (or another instance of
yourself) to resume work efficiently in a future context window where the
full conversation history will NOT be available—only this summary.

This summary is all that will be available to you going forward in the future
context window. Do not call any tools, simply just provide the summary based on
the information available in the current context window.

1. **Task Overview**
2. **Done**
3. **Files Already Read**
4. **Code Map**
5. **Key Findings**
6. **Active Context**
7. **Commitments & Constraints**
8. **Next Steps** (always the last section)

Wrap your response in <summary></summary> tags.`;

const CONTINUATION_6_PROMPT = `You have been working on the task described above but have not yet completed it. Write a continuation summary that will allow you (or another instance of yourself) to resume work efficiently in a future context window where the full conversation history will NOT be available...only this summary.

Do not call any tools, simply just provide the summary based on the information available in the current context window.

1. **Task Overview**
2. **Progress**
3. **Key Findings**
4. **Active Context**
5. **Next Steps**
6. **Commitments & Constraints**

Wrap your response in <summary></summary> tags.`;

const CONTINUATION_7_PROMPT = `You have been working on the task described above but have not yet completed it. Write a continuation summary that will allow you (or another instance of yourself) to resume work efficiently in a future context window where the full conversation history will NOT be available—only this summary.

Do not call any tools, simply just provide the summary based on the information available in the current context window.

1. **Task Overview**
2. **Progress**
3. **Key Findings**
4. **Errors & Fixes**
5. **Active Context**
6. **Next Steps**
7. **Commitments & Constraints**

Wrap your response in <summary></summary> tags.`;

function userBody(text: string): GeminiBody {
  return { contents: [{ role: 'user', parts: [{ text }] }] };
}

describe('BUG-1: IMAGE_SUPPORT_PATTERN and detectModelCapabilities vision coverage', () => {
  it.each([
    'cockpit-gpt-6.2-astra',
    'cockpit-gpt-6.2-sol',
    'cockpit-gpt-6.1-terra',
    'models/cockpit-gpt-6.2-sol',
    'gpt-4.1',
    'gpt-4.1-mini',
    'gpt-4.5-preview',
    'gpt-5',
    'gpt-5.2',
    'gpt-7-pro',
    'gpt-9',
    'qwenvl',
    'qwen-vl-plus',
    'qwen2.5-vl-7b',
    'qwen3-vl',
    'qwen/qwen3-vl-32b',
    'glm-4v',
    'glm-4.5v',
    'zhipu/glm-5.1v',
    'o3',
    'o4-mini',
  ])('enables supportsImages for vision model %s', (modelName) => {
    expect(IMAGE_SUPPORT_PATTERN.test(modelName)).toBe(true);
    expect(
      detectModelCapabilities({
        name: modelName,
        externalModelName: modelName,
        provider: 'custom',
      }).supportsImages,
    ).toBe(true);
  });

  it.each([
    'gpt-4',
    'gpt-4.0',
    'gpt-4.10',
    'gpt-50',
    'gpt-6.2-audio',
    'gpt-4.1-embedding',
    'embed-gpt-5',
    'o3-mini',
    'o3-mini-audio',
    'my-coreo3-mini',
    'qwen3-32b',
    'qwen3-vllm',
    'qwen3-vl-embedding',
    'glm-4',
    'glm-4.5',
    'glm-4.5-air',
    'glm-4version',
    'glm-4.5v-audio',
    'llama-4-scout',
    'gemma3:12b',
    'acme-txt-1',
  ])('keeps supportsImages false for text-only or unrelated model %s', (modelName) => {
    expect(
      detectModelCapabilities({
        name: modelName,
        externalModelName: modelName,
        provider: 'custom',
      }).supportsImages,
    ).toBe(false);
  });

  it('keeps TEXT_ONLY_IMAGE_PATTERN active and honors explicit supportsVision: false', () => {
    expect(TEXT_ONLY_IMAGE_PATTERN.test('gpt-6.2-audio')).toBe(true);
    expect(TEXT_ONLY_IMAGE_PATTERN.test('o3-mini')).toBe(true);
    expect(
      detectModelCapabilities({
        name: 'cockpit-gpt-6.2-sol',
        externalModelName: 'gpt-6.2-sol',
        provider: 'custom',
        supportsVision: false,
      }).supportsImages,
    ).toBe(false);
  });
});

describe('BUG-4: sanitizeAnthropicHistory empty-arg tool_result handling', () => {
  it('never neutralizes a tool_result with is_error === false even when text contains validation error phrases', () => {
    const result = sanitizeAnthropicHistory([
      { role: 'user', content: 'Check the swarm board.' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_1', name: 'read_board', input: {} }] },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'tu_1',
            is_error: false,
            content: '{"messages":[{"seq":12,"agent":"auditor","text":"Fixed validation error in schema parser."}]}',
          },
        ],
      },
    ]);

    expect(result.neutralizedCount).toBe(0);
    expect(result.messages).toHaveLength(3);

    const plainExplicitOk = sanitizeAnthropicHistory([
      { role: 'user', content: 'Read error reference.' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_2', name: 'read_status', input: {} }] },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'tu_2',
            is_error: false,
            content: 'Validation error: missing required parameter AbsolutePath',
          },
        ],
      },
    ]);

    expect(plainExplicitOk.neutralizedCount).toBe(0);
    expect(plainExplicitOk.messages).toHaveLength(3);
  });

  it.each([
    '{"messages":[{"seq":12,"agent":"auditor","text":"Fixed validation error in schema parser."}]}',
    '{"messages":[{"seq":15,"agent":"dev","text":"Do not report missing required fields for empty args."}]}',
    '{"accounts":[{"id":"a1","note":"schema validation ok"}]}',
    '{"status":"ok","message":"Validation error count: 0"}',
    '{"ok":true,"error":"validation error cleared"}',
    '{"messages":[],"error":"fixed validation error"}',
    '{"message":"Fixed validation error in schema parser."}',
    '{"error":"Rate limited"}',
    '{"truncated":"validation error',
    '{"result":"Discussed validation error and tool execution cancelled in board #12."}',
    '{"result":"{\\"messages\\":[{\\"text\\":\\"validation error\\"}]}"}',
    '["validation error", "missing required"]',
    'Board summary: auditor resolved a validation error and a missing required field bug.',
    'Validation error count: 0 (all schemas passed)',
    'Error: normal diagnostic line\nFollow-up note mentioning validation error',
    `Validation error: ${'x'.repeat(600)}`,
  ])('does not neutralize normal response when is_error is undefined: %s', (content) => {
    const result = sanitizeAnthropicHistory([
      { role: 'user', content: 'Inspect state.' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_ok', name: 'read_board', input: {} }] },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'tu_ok', content }],
      },
    ]);

    expect(result.neutralizedCount).toBe(0);
    expect(result.messages).toHaveLength(3);
  });

  it('does not neutralize media-bearing tool_result when is_error is undefined', () => {
    const result = sanitizeAnthropicHistory([
      { role: 'user', content: 'Take screenshot.' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_img', name: 'capture', input: {} }] },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'tu_img',
            content: [
              { type: 'text', text: 'Validation error: captured toast' },
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
            ],
          },
        ],
      },
    ]);

    expect(result.neutralizedCount).toBe(0);
    expect(result.messages).toHaveLength(3);
  });

  it.each([
    'Validation error: missing required parameter AbsolutePath',
    'Invalid tool call: missing required parameter AbsolutePath',
    'Invalid arguments: Path is required',
    'Missing required property "CommandLine"',
    'Required parameter "Path" was not provided',
    'Additional properties not allowed',
    'Schema validation failed: expected object with Path',
    'WRITE_ERROR: invalid tool call: missing required TargetFile',
    'Tool execution cancelled or missing result.',
    'Error: missing required parameter Path',
    'Error calling tool read_file: validation error on input',
    '[Error] invalid arguments for tool write_file',
    'MCP error -32602: Invalid arguments',
    'Tool "read_file" failed: missing required field Path',
    '{"error":"Tool execution cancelled or missing result."}',
    '{"error":"Invalid arguments: missing Path"}',
    '{"error":"Validation error: missing required parameter Path"}',
    '{"error":{"message":"missing required property Path"}}',
    '{"status":"error","message":"Invalid tool arguments"}',
    '{"ok":false,"detail":"schema error: missing Path"}',
    '{"result":"Validation error: missing required parameter Path"}',
  ])('still neutralizes genuine implicit validation error when is_error is undefined: %s', (content) => {
    const result = sanitizeAnthropicHistory([
      { role: 'user', content: 'Run tool.' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_bad', name: 'read_file', input: {} }] },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'tu_bad', content }],
      },
    ]);

    expect(result.neutralizedCount).toBe(1);
    expect(result.messages).toHaveLength(1);
    const mergedContent = result.messages[0].content;
    expect(Array.isArray(mergedContent)).toBe(true);
    const textBlocks = Array.isArray(mergedContent)
      ? mergedContent.map((block) => block.text ?? '').join('\n')
      : mergedContent;
    expect(textBlocks).toContain('Previous tool call "read_file" with empty arguments failed');
  });

  it('skips tools in zeroRequiredTools unless is_error === true', () => {
    const zeroRequired = new Set(['read_board', 'list_plugin_accounts']);

    const implicitZeroArg = sanitizeAnthropicHistory(
      [
        { role: 'user', content: 'Check board.' },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_z1', name: 'read_board', input: {} }] },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tu_z1',
              content: 'Validation error: missing required parameter AbsolutePath',
            },
          ],
        },
      ],
      zeroRequired,
    );
    expect(implicitZeroArg.neutralizedCount).toBe(0);
    expect(implicitZeroArg.messages).toHaveLength(3);

    const explicitErrZeroArg = sanitizeAnthropicHistory(
      [
        { role: 'user', content: 'Check board.' },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_z2', name: 'read_board', input: {} }] },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tu_z2',
              is_error: true,
              content: 'Internal swarm store error',
            },
          ],
        },
      ],
      zeroRequired,
    );
    expect(explicitErrZeroArg.neutralizedCount).toBe(1);
    expect(explicitErrZeroArg.messages).toHaveLength(1);

    const requiredArgTool = sanitizeAnthropicHistory(
      [
        { role: 'user', content: 'Read file.' },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_req', name: 'read_file', input: {} }] },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tu_req',
              content: 'Validation error: missing required parameter Path',
            },
          ],
        },
      ],
      zeroRequired,
    );
    expect(requiredArgTool.neutralizedCount).toBe(1);
  });
});

describe('CHK-11: isAntigravityCompactionRequest 8-section M432 prompt support', () => {
  it('recognizes the 8-section MODEL_PLACEHOLDER_M432 compaction prompt alongside 6- and 7-section prompts', () => {
    expect(isAntigravityCompactionRequest(userBody(M432_COMPACTION_PROMPT))).toBe(true);
    expect(isAntigravityCompactionRequest(userBody(M432_COMPACTION_PROMPT.replace(/\n/g, '\r\n')))).toBe(true);
    expect(isAntigravityCompactionRequest(userBody(CONTINUATION_6_PROMPT))).toBe(true);
    expect(isAntigravityCompactionRequest(userBody(CONTINUATION_7_PROMPT))).toBe(true);
  });

  it('rejects 8-section prompts with missing, reordered, or wrapped headers', () => {
    expect(isAntigravityCompactionRequest(userBody(M432_COMPACTION_PROMPT.replace('4. **Code Map**\n', '')))).toBe(
      false,
    );
    expect(
      isAntigravityCompactionRequest(
        userBody(
          M432_COMPACTION_PROMPT.replace(
            '7. **Commitments & Constraints**\n8. **Next Steps**',
            '8. **Next Steps**\n7. **Commitments & Constraints**',
          ),
        ),
      ),
    ).toBe(false);
    expect(isAntigravityCompactionRequest(userBody(`Quote:\n${M432_COMPACTION_PROMPT}`))).toBe(false);
    expect(isAntigravityCompactionRequest(userBody(`${M432_COMPACTION_PROMPT}\nExtra`))).toBe(false);
  });
});
