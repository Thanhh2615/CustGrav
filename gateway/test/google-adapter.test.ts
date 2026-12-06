/**
 * Unit tests for Fix #2 (A2) — Google API key never appears in request URLs.
 *
 * Background:
 *   The old code built URLs like:
 *     https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:streamGenerateContent?alt=sse&key=AIza...
 *   That leaks the API key into logs, HTTP referers, and any proxy in the path.
 *   The fix routes the key via the x-goog-api-key header instead.
 *
 * The fix is verified by asserting that:
 *   1. buildStreamUrl() returns a URL with no `key=` query param.
 *   2. buildAuthHeaders() includes x-goog-api-key with the original key.
 *   3. The API key value never appears anywhere in the URL.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GoogleAdapter } from '../src/adapters/google.js';

const FAKE_KEY = 'test-google-api-key-do-not-use-12345';
const FAKE_BASE = 'https://generativelanguage.googleapis.com';

test('A2: GoogleAdapter.buildStreamUrl does not include any "key=" query parameter', () => {
  const adapter = new GoogleAdapter(FAKE_BASE, FAKE_KEY);
  const url = (adapter as any).buildStreamUrl('gemini-1.5-pro-latest') as string;
  assert.ok(!url.includes('key='), `URL must not contain "key=" query param, got: ${url}`);
  assert.ok(!url.includes(encodeURIComponent(FAKE_KEY)), `URL must not contain the encoded key, got: ${url}`);
});

test('A2: GoogleAdapter.buildStreamUrl does not leak the API key value', () => {
  const adapter = new GoogleAdapter(FAKE_BASE, FAKE_KEY);
  const url = (adapter as any).buildStreamUrl('gemini-1.5-pro-latest') as string;
  assert.ok(!url.includes(FAKE_KEY), `URL must not contain the raw API key, got: ${url}`);
  // The only query param should be alt=sse
  assert.match(url, /[?&]alt=sse(?:&|$)/, `URL should still include alt=sse, got: ${url}`);
});

test('A2: GoogleAdapter.buildStreamUrl preserves the path and base URL', () => {
  const adapter = new GoogleAdapter(FAKE_BASE, FAKE_KEY);
  const url = (adapter as any).buildStreamUrl('gemini-1.5-pro-latest') as string;
  assert.equal(
    url,
    `${FAKE_BASE}/v1beta/models/gemini-1.5-pro-latest:streamGenerateContent?alt=sse`,
    'URL shape should be unchanged (sans key=)',
  );
});

test('A2: GoogleAdapter.buildStreamUrl handles trailing slashes in baseUrl', () => {
  const adapter = new GoogleAdapter(FAKE_BASE + '///', FAKE_KEY);
  const url = (adapter as any).buildStreamUrl('gemini-1.5-pro-latest') as string;
  assert.ok(!url.includes('//v1beta'), `URL should not contain double-slashes, got: ${url}`);
  assert.equal(url, `${FAKE_BASE}/v1beta/models/gemini-1.5-pro-latest:streamGenerateContent?alt=sse`);
});

test('A2: GoogleAdapter.buildAuthHeaders puts the key in x-goog-api-key header', () => {
  const adapter = new GoogleAdapter(FAKE_BASE, FAKE_KEY);
  const headers = (adapter as any).buildAuthHeaders() as Record<string, string>;
  assert.equal(headers['x-goog-api-key'], FAKE_KEY, 'x-goog-api-key header must hold the API key');
  assert.equal(headers['Content-Type'], 'application/json', 'Content-Type must remain application/json');
  // Ensure no Authorization header (we use x-goog-api-key, not Bearer)
  assert.ok(!headers['Authorization'], 'Google auth uses x-goog-api-key, not Authorization');
});

test('A2: GoogleAdapter.buildAuthHeaders does not put the key in the URL', () => {
  const adapter = new GoogleAdapter(FAKE_BASE, FAKE_KEY);
  const headers = (adapter as any).buildAuthHeaders() as Record<string, string>;
  const headerStr = JSON.stringify(headers);
  // The URL is not in headers, but verify the key appears in x-goog-api-key, not some other header
  assert.ok(headerStr.includes(FAKE_KEY), 'Key should appear in x-goog-api-key');
  assert.ok(!headerStr.includes(`key=${FAKE_KEY}`), 'Key should not be in query-string form');
});

test('D5-G1: GoogleAdapter emits string thinkingLevel (INV-06) for Gemini 3.5/3.8 Flash, 3.1 Pro, and Gemini 4 models', () => {
  const adapter = new GoogleAdapter(FAKE_BASE, FAKE_KEY);
  const messages = [{ role: 'user' as const, content: 'hi' }];
  const levelOf = (model: string, effort: string) => {
    const body = (adapter as any).buildRequest(model, messages, undefined, { compactionEffort: effort });
    const cfg = body.generationConfig?.thinkingConfig;
    assert.ok(cfg && typeof cfg.thinkingLevel === 'string', `${model} (${effort}) must emit string thinkingLevel, got ${JSON.stringify(cfg)}`);
    return cfg.thinkingLevel;
  };

  for (const flash of ['gemini-3.5-flash', 'gemini-3.5-flash-preview', 'gemini-3.8-flash', 'models/gemini-3.8-flash']) {
    assert.equal(levelOf(flash, 'none'), 'MINIMAL', flash);
    assert.equal(levelOf(flash, 'minimal'), 'MINIMAL', flash);
    assert.equal(levelOf(flash, 'low'), 'LOW', flash);
    assert.equal(levelOf(flash, 'medium'), 'MEDIUM', flash);
    assert.equal(levelOf(flash, 'high'), 'HIGH', flash);
    assert.equal(levelOf(flash, 'xhigh'), 'HIGH', flash);
    assert.equal(levelOf(flash, 'max'), 'HIGH', flash);
  }

  for (const pro of ['gemini-3.1-pro', 'gemini-3.1-pro-preview']) {
    assert.equal(levelOf(pro, 'none'), 'LOW', pro);
    assert.equal(levelOf(pro, 'minimal'), 'LOW', pro);
    assert.equal(levelOf(pro, 'low'), 'LOW', pro);
    assert.equal(levelOf(pro, 'medium'), 'MEDIUM', pro);
    assert.equal(levelOf(pro, 'high'), 'HIGH', pro);
    assert.equal(levelOf(pro, 'xhigh'), 'XHIGH', pro);
    assert.equal(levelOf(pro, 'max'), 'MAX', pro);
  }

  for (const g4 of ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'gemini-4-hydrogen', 'models/gemini-4-neon']) {
    assert.equal(levelOf(g4, 'none'), 'MINIMAL', g4);
    assert.equal(levelOf(g4, 'minimal'), 'MINIMAL', g4);
    assert.equal(levelOf(g4, 'low'), 'LOW', g4);
    assert.equal(levelOf(g4, 'medium'), 'MEDIUM', g4);
    assert.equal(levelOf(g4, 'high'), 'HIGH', g4);
    assert.equal(levelOf(g4, 'xhigh'), 'XHIGH', g4);
    assert.equal(levelOf(g4, 'max'), 'MAX', g4);
  }
});

test('D5-G2: GoogleAdapter infers MIME type from URL extension and metadata instead of hardcoding image/jpeg', () => {
  const adapter = new GoogleAdapter(FAKE_BASE, FAKE_KEY);
  const converted = (adapter as any).convertMessages([
    {
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: 'https://cdn.example.com/photo.png?token=abc#frag' } },
        { type: 'image_url', image_url: { url: 'https://cdn.example.com/banner.WEBP' } },
        { type: 'image_url', image_url: { url: 'https://cdn.example.com/anim.gif' } },
        { type: 'image_url', image_url: { url: 'https://cdn.example.com/spec.pdf' } },
        { type: 'image_url', image_url: { url: 'https://cdn.example.com/blob?id=7', mimeType: 'image/avif' } },
        { type: 'image_url', mime_type: 'application/pdf', image_url: { url: 'gs://bucket/file-without-ext' } },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
      ],
    },
  ]);
  const parts = converted[0].parts;
  assert.deepEqual(parts, [
    { fileData: { fileUri: 'https://cdn.example.com/photo.png?token=abc#frag', mimeType: 'image/png' } },
    { fileData: { fileUri: 'https://cdn.example.com/banner.WEBP', mimeType: 'image/webp' } },
    { fileData: { fileUri: 'https://cdn.example.com/anim.gif', mimeType: 'image/gif' } },
    { fileData: { fileUri: 'https://cdn.example.com/spec.pdf', mimeType: 'application/pdf' } },
    { fileData: { fileUri: 'https://cdn.example.com/blob?id=7', mimeType: 'image/avif' } },
    { fileData: { fileUri: 'gs://bucket/file-without-ext', mimeType: 'application/pdf' } },
    { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
  ]);
});

test('D5-G3: GoogleAdapter preserves thoughtSignature across history replay', () => {
  const adapter = new GoogleAdapter(FAKE_BASE, FAKE_KEY);
  const converted = (adapter as any).convertMessages([
    {
      role: 'assistant',
      reasoning_content: 'step 1',
      thoughtSignature: 'sig-thought-1',
      content: 'answer 1',
    },
    {
      role: 'assistant',
      content: [
        { type: 'thought', text: 'step 2', thought_signature: 'sig-part-thought' },
        { type: 'text', text: 'answer 2', thoughtSignature: 'sig-part-text' },
      ],
    },
    {
      role: 'assistant',
      content: null,
      tool_calls: [
        { id: 'c1', type: 'function', function: { name: 'lookup', arguments: '{"q":"a"}' }, thoughtSignature: 'sig-tc-1' },
        { id: 'c2', type: 'function', function: { name: 'lookup', arguments: '{"q":"b"}' }, extra_content: { google: { thought_signature: 'sig-tc-2' } } },
      ],
    },
    {
      role: 'assistant',
      content: null,
      thoughtSignature: 'sig-turn-fc',
      tool_calls: [
        { id: 'c3', type: 'function', function: { name: 'run', arguments: '{}' } },
      ],
    },
    {
      role: 'assistant',
      content: null,
      thoughtSignature: 'sig-only',
    },
  ]);

  assert.deepEqual(converted[0].parts, [
    { thought: true, text: 'step 1', thoughtSignature: 'sig-thought-1' },
    { text: 'answer 1' },
  ]);
  assert.deepEqual(converted[1].parts, [
    { thought: true, text: 'step 2', thoughtSignature: 'sig-part-thought' },
    { text: 'answer 2', thoughtSignature: 'sig-part-text' },
  ]);
  assert.deepEqual(converted[2].parts, [
    { functionCall: { name: 'lookup', args: { q: 'a' } }, thoughtSignature: 'sig-tc-1' },
    { functionCall: { name: 'lookup', args: { q: 'b' } }, thoughtSignature: 'sig-tc-2' },
  ]);
  assert.deepEqual(converted[3].parts, [
    { functionCall: { name: 'run', args: {} }, thoughtSignature: 'sig-turn-fc' },
  ]);
  assert.deepEqual(converted[4].parts, [
    { thought: true, text: '', thoughtSignature: 'sig-only' },
  ]);
});
