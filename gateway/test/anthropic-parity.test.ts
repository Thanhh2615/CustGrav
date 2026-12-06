/**
 * Unit tests for GatewayMessagesAdapter header parity (Task D2) and
 * AnthropicAdapter parity with Desktop Proxy (Task D4).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { GatewayMessagesAdapter } from '../src/adapters/gateway-messages.js';

class InspectableGatewayMessagesAdapter extends GatewayMessagesAdapter {
  inspectHeaders(config?: Record<string, unknown>): Record<string, string> {
    return this.buildHeaders(config);
  }
}

// ─── Task D2: GatewayMessagesAdapter anthropic-version header ───────────

test('D2-1: GatewayMessagesAdapter.buildHeaders includes anthropic-version 2023-06-01 (gw_02)', () => {
  const adapter = new InspectableGatewayMessagesAdapter('https://opencode.ai/zen/go/v1', 'sek', 'opencode-go');
  const headers = adapter.inspectHeaders({ providerOptions: { sessionId: 'sess-d2' } });
  assert.equal(headers['anthropic-version'], '2023-06-01');
  assert.equal(headers['Content-Type'], 'application/json');
  assert.equal(headers['Authorization'], 'Bearer sek');
  assert.equal(headers['x-opencode-session'], 'sess-d2');
  assert.equal(headers['User-Agent'], 'custgrav-gateway/1.0.0');
  assert.equal(headers['x-api-key'], undefined);

  const fallbackHeaders = adapter.inspectHeaders();
  assert.equal(fallbackHeaders['anthropic-version'], '2023-06-01');
  assert.ok(fallbackHeaders['x-opencode-session'].length > 0);
});

test('D2-2: GatewayMessagesAdapter.stream sends anthropic-version header over HTTP', async () => {
  let receivedHeaders: http.IncomingHttpHeaders = {};
  const server = http.createServer((req, res) => {
    receivedHeaders = req.headers;
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n' +
          'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n' +
          'data: {"type":"message_stop"}\n\n',
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}/v1`;
  try {
    const adapter = new GatewayMessagesAdapter(baseUrl, 'sek', 'opencode-go');
    const chunks = [];
    for await (const chunk of adapter.stream('claude-sonnet-4-6', [{ role: 'user', content: 'hi' }])) {
      chunks.push(chunk);
    }
    assert.equal(receivedHeaders['anthropic-version'], '2023-06-01');
    assert.equal(receivedHeaders['authorization'], 'Bearer sek');
    assert.equal(receivedHeaders['x-api-key'], undefined);
    assert.ok(chunks.some((c) => c.type === 'text' && c.content === 'ok'));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
