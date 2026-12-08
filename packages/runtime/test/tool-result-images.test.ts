import { describe, expect, it } from 'vitest';
import { mapGeminiToOpenAI } from '../src/engine/translators/openai';
import { mapGeminiToAnthropic } from '../src/engine/translators/anthropic';
import { omitUnsupportedToolImages } from '../src/engine/translators/images';
import { trimContext, type GeminiBody } from '../src/engine/request-options';

// A real one-pixel PNG. Tool results carry the same bytes the language server reads from disk.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const imageUrl = 'https://example.com/screenshot.png?version=2';
type GeminiRequest = Parameters<typeof mapGeminiToOpenAI>[0];
type Content = NonNullable<GeminiRequest['contents']>[number];

/**
 * The Antigravity language server reports media from tool executions as
 * `functionResponse.parts[].inlineData` (or `fileData`), because the response
 * payload itself is a JSON Struct and cannot hold image bytes. These parts must
 * reach the provider as native images rather than being silently dropped.
 */
function toolResultTurn(parts: Record<string, unknown>[]): Content[] {
  return [
    { role: 'user', parts: [{ text: 'Read the screenshot.' }] },
    {
      role: 'model',
      parts: [{ functionCall: { name: 'read_file', id: 'call_shot', args: { Path: 'shot.png' } } }],
    },
    {
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'read_file',
            id: 'call_shot',
            response: { Path: 'shot.png', Output: 'Showing binary file of type image/png' },
            parts,
          },
        },
      ],
    },
  ] as Content[];
}

describe.each(['openai', 'anthropic'] as const)('%s tool-result image translation', (format) => {
  const translate = (contents: Content[]) =>
    format === 'openai'
      ? mapGeminiToOpenAI({ contents }, 'deepseek-flash')
      : mapGeminiToAnthropic({ contents }, 'deepseek-flash');
  const expectedInline = () =>
    format === 'openai'
      ? { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG}` } }
      : { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } };
  const expectedUrl = () =>
    format === 'openai'
      ? { type: 'image_url', image_url: { url: imageUrl } }
      : { type: 'image', source: { type: 'url', url: imageUrl } };

  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

  const stripCacheControl = (block: Record<string, unknown>): Record<string, unknown> => {
    if (!('cache_control' in block)) return block;
    const copy = { ...block };
    delete copy.cache_control;
    return copy;
  };

  /**
   * Collect the image blocks from a translated request, in order (ignoring optional prompt-cache metadata).
   * Anthropic nests tool-result images directly inside `tool_result.content[]` (REQ-B3);
   * OpenAI Chat Completions carries them in the companion `user` message because `role: 'tool'` is text-only.
   */
  const imagesOf = (messages: { content: unknown }[]): Record<string, unknown>[] => {
    const blocks = messages.flatMap((message) => (Array.isArray(message.content) ? message.content : []));
    if (format === 'anthropic') {
      return blocks
        .filter((block): block is Record<string, unknown> => isRecord(block) && block.type === 'tool_result')
        .flatMap((block) => (Array.isArray(block.content) ? block.content : []))
        .filter((inner): inner is Record<string, unknown> => isRecord(inner) && inner.type === 'image')
        .map(stripCacheControl);
    }
    return blocks
      .filter((block): block is Record<string, unknown> => isRecord(block) && block.type === 'image_url')
      .map(stripCacheControl);
  };

  it('forwards an inline image nested in a function response as a native image', () => {
    const contents = toolResultTurn([{ inlineData: { mimeType: 'image/png', data: PNG } }]);
    expect(imagesOf(translate(contents).messages)).toEqual([expectedInline()]);
  });

  it('forwards a file-data image nested in a function response as a native image', () => {
    const contents = toolResultTurn([{ fileData: { mimeType: 'image/png', fileUri: imageUrl } }]);
    expect(imagesOf(translate(contents).messages)).toEqual([expectedUrl()]);
  });

  it('keeps the tool response text next to the image it produced', () => {
    const contents = toolResultTurn([{ inlineData: { mimeType: 'image/png', data: PNG } }]);
    const messages = translate(contents).messages;
    const serialized = JSON.stringify(messages);
    // The tool summary must survive; the image is additive, not a replacement.
    expect(serialized).toContain('Showing binary file of type image/png');
    expect(imagesOf(messages)).toHaveLength(1);
  });

  it('preserves several images and their order across parallel tool results', () => {
    const contents = toolResultTurn([
      { inlineData: { mimeType: 'image/png', data: PNG } },
      { fileData: { mimeType: 'image/png', fileUri: imageUrl } },
    ]);
    expect(imagesOf(translate(contents).messages)).toEqual([expectedInline(), expectedUrl()]);
  });

  it('rejects unsupported nested image formats instead of dropping them', () => {
    const contents = toolResultTurn([{ inlineData: { mimeType: 'image/svg+xml', data: 'private-svg-content' } }]);
    expect(() => translate(contents)).toThrow('Unsupported image format. Use JPEG, PNG, GIF, or WebP.');
  });

  it('does not treat a plain nested text part as an image', () => {
    const contents = toolResultTurn([{ text: 'Not an image.' }]);
    const messages = translate(contents).messages;
    expect(imagesOf(messages)).toEqual([]);
    expect(JSON.stringify(messages)).toContain('Not an image.');
  });
});

describe('tool-result image context budgeting', () => {
  it('budgets images nested in a function response independently of base64 size', () => {
    const body = { contents: toolResultTurn([{ inlineData: { mimeType: 'image/png', data: 'a'.repeat(400_000) } }]) };
    // A raw base64 budget would blow 30k tokens; the image must cost a fixed estimate.
    expect(trimContext(body as GeminiBody, 30_000).contents).toEqual(body.contents);
  });

  it('still drops the whole tool exchange when it genuinely exceeds the budget', () => {
    const body = {
      contents: [
        { role: 'user', parts: [{ text: 'x'.repeat(60_000) }] },
        ...toolResultTurn([{ inlineData: { mimeType: 'image/png', data: PNG } }]),
      ],
    };
    expect(trimContext(body as GeminiBody, 6000).contents).toHaveLength(3);
  });
});

describe('anthropic nested tool_result.content[] images (B3)', () => {
  it('nests text and image directly inside tool_result.content without spilling sibling user image blocks', () => {
    const result = mapGeminiToAnthropic(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Read the screenshot.' }] },
          {
            role: 'model',
            parts: [{ functionCall: { name: 'read_file', id: 'call_shot', args: { Path: 'shot.png' } } }],
          },
          {
            role: 'user',
            parts: [
              {
                functionResponse: {
                  name: 'read_file',
                  id: 'call_shot',
                  response: { Path: 'shot.png', Output: 'Showing binary file of type image/png' },
                  parts: [{ inlineData: { mimeType: 'image/png', data: PNG } }],
                },
              },
            ],
          },
        ],
      },
      'claude-sonnet-4-6',
    );

    expect(result.messages[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'call_shot',
          content: [
            {
              type: 'text',
              text: JSON.stringify({ Path: 'shot.png', Output: 'Showing binary file of type image/png' }),
            },
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/png', data: PNG },
            },
          ],
          cache_control: { type: 'ephemeral' },
        },
      ],
    });
  });

  it.each([
    ['empty string response', ''],
    ['undefined response', undefined],
    ['null response', null],
  ])('omits empty or synthetic text block for image-only functionResponse (%s)', (_label, response) => {
    const result = mapGeminiToAnthropic(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Capture screen.' }] },
          {
            role: 'model',
            parts: [{ functionCall: { name: 'screenshot', id: 'call_img_only', args: {} } }],
          },
          {
            role: 'user',
            parts: [
              {
                functionResponse: {
                  name: 'screenshot',
                  id: 'call_img_only',
                  response,
                  parts: [{ fileData: { mimeType: 'image/png', fileUri: imageUrl } }],
                },
              },
            ],
          },
        ],
      },
      'claude-sonnet-4-6',
      undefined,
      { skipCacheControl: true },
    );

    expect(result.messages[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'call_img_only',
          content: [{ type: 'image', source: { type: 'url', url: imageUrl } }],
        },
      ],
    });
  });

  it('keeps each parallel tool_result image nested inside its own tool_result block', () => {
    const result = mapGeminiToAnthropic(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Compare two screenshots.' }] },
          {
            role: 'model',
            parts: [
              { functionCall: { name: 'read_file', id: 'call_a', args: { Path: 'a.png' } } },
              { functionCall: { name: 'read_file', id: 'call_b', args: { Path: 'b.png' } } },
            ],
          },
          {
            role: 'user',
            parts: [
              {
                functionResponse: {
                  name: 'read_file',
                  id: 'call_a',
                  response: { Output: 'first' },
                  parts: [{ inlineData: { mimeType: 'image/png', data: PNG } }],
                },
              },
              {
                functionResponse: {
                  name: 'read_file',
                  id: 'call_b',
                  response: { Output: 'second' },
                  parts: [
                    { text: 'Caption B' },
                    { fileData: { mimeType: 'image/png', fileUri: imageUrl } },
                    { inlineData: { mimeType: 'application/pdf', data: 'JVBERi0x' } },
                  ],
                },
              },
            ],
          },
        ],
      },
      'claude-sonnet-4-6',
      undefined,
      { skipCacheControl: true },
    );

    expect(result.messages[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'call_a',
          content: [
            { type: 'text', text: '{"Output":"first"}' },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
          ],
        },
        {
          type: 'tool_result',
          tool_use_id: 'call_b',
          content: [
            { type: 'text', text: '{"Output":"second"}' },
            { type: 'text', text: 'Caption B' },
            { type: 'image', source: { type: 'url', url: imageUrl } },
          ],
        },
        {
          type: 'document',
          source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0x' },
        },
      ],
    });
  });

  it('keeps text-only tool_result content as a string and preserves supportsImages=false omission fallback', () => {
    const rawBody = {
      contents: [
        { role: 'user', parts: [{ text: 'Read the screenshot.' }] },
        {
          role: 'model',
          parts: [{ functionCall: { name: 'read_file', id: 'call_shot', args: { Path: 'shot.png' } } }],
        },
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: 'read_file',
                id: 'call_shot',
                response: { Output: 'Showing binary file of type image/png' },
                parts: [{ inlineData: { mimeType: 'image/png', data: PNG } }],
              },
            },
          ],
        },
      ],
    };

    const guardedBody = omitUnsupportedToolImages(rawBody, false);
    const result = mapGeminiToAnthropic(guardedBody, 'claude-sonnet-4-6', undefined, { skipCacheControl: true });

    expect(result.messages[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'call_shot',
          content: '{"Output":"Showing binary file of type image/png"}',
        },
        {
          type: 'text',
          text: '[Image omitted: this model does not support image input.]',
        },
      ],
    });
    expect(JSON.stringify(result.messages)).not.toContain(PNG);
  });

  it('preserves image as sibling user block when functionResponse is orphaned without matching functionCall', () => {
    const result = mapGeminiToAnthropic(
      {
        contents: [
          {
            role: 'user',
            parts: [
              {
                functionResponse: {
                  name: 'read_file',
                  id: 'missing_call',
                  response: { Output: 'orphan shot' },
                  parts: [{ inlineData: { mimeType: 'image/png', data: PNG } }],
                },
              },
            ],
          },
        ],
      },
      'claude-sonnet-4-6',
      undefined,
      { skipCacheControl: true },
    );

    expect(result.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: '[Tool result (read_file): {"Output":"orphan shot"}]' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
        ],
      },
    ]);
  });
});
