import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createTelemetryServer, parseTelemetryOptions } from '../../../scripts/telemetry-mcp.mjs';
import { CircuitBreaker } from '../src/engine/circuit-breaker';
import { clearDiagnostics, getDiagnostics, recordRequest } from '../src/engine/diagnostics';
import { createModelManager } from '../src/catalog/model-management';
import { createModelActions } from '../src/catalog/model-actions';
import { getProxyMetrics, resetCircuitBreakers, runCustomModelRequest } from '../src/engine/request-executor';
import type { CustomModel } from '../src/engine/server';

const directories: string[] = [];
const servers: http.Server[] = [];
const clients: Client[] = [];

afterEach(async () => {
  resetCircuitBreakers();
  clearDiagnostics();
  for (const client of clients.splice(0)) await client.close();
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  }
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function tempDirectory(prefix: string): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  directories.push(directory);
  return directory;
}

async function listen(handler: http.RequestListener): Promise<number> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

async function unusedPort(): Promise<number> {
  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

async function connectTelemetry(options: { dataDirectory: string; proxyPort: number }): Promise<Client> {
  const server = createTelemetryServer(options, { timeoutMs: 1000 });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'telemetry-test', version: '1.0.0' });
  clients.push(client);
  await client.connect(clientTransport);
  return client;
}

type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };
const parseTool = (result: ToolResult) => JSON.parse(result.content[0].text);

describe('CircuitBreaker reset and details', () => {
  it('reports open and probing states, sanitizes keys and returns the cleared count', () => {
    let now = 1000;
    const circuit = new CircuitBreaker(() => now);
    const openKey = JSON.stringify([
      'models/open',
      'https://user:pass@provider.example/v1?api_key=supersecret',
      'openai',
    ]);
    circuit.fail(openKey);
    circuit.fail(openKey);
    circuit.fail(openKey);
    circuit.fail('models/idle');

    const open = circuit.details().find((detail) => detail.key.includes('models/open'))!;
    expect(open).toMatchObject({ failures: 3, open: true, probing: false, openedAt: now });
    expect(open.key).not.toContain('pass');
    expect(open.key).not.toContain('supersecret');
    expect(circuit.details().find((detail) => detail.key === 'models/idle')).toMatchObject({
      failures: 1,
      open: false,
      probing: false,
    });

    now += 30_001;
    expect(circuit.acquirePermit(openKey)).toMatchObject({ acquired: true, probing: true });
    const probing = circuit.details().find((detail) => detail.key.includes('models/open'))!;
    expect(probing).toMatchObject({ open: true, probing: true });

    expect(circuit.reset()).toBe(2);
    expect(circuit.details()).toEqual([]);
    expect(circuit.snapshot()).toEqual({ tracked: 0, open: 0, probing: 0 });
    expect(circuit.reset()).toBe(0);
  });
});

describe('diagnostics derived analytics', () => {
  beforeEach(clearDiagnostics);

  it('computes latency, TTFT, cache hit rate and per-model totals without changing existing fields', () => {
    recordRequest({
      model: 'models/a',
      provider: 'openai',
      stream: true,
      kind: 'request',
      outcome: 'succeeded',
      latencyMs: 100,
      ttftMs: 20,
      inputTokens: 1000,
      outputTokens: 10,
      cachedTokens: 400,
    });
    recordRequest({
      model: 'models/a',
      provider: 'openai',
      stream: true,
      kind: 'request',
      outcome: 'failed',
      latencyMs: 200,
      ttftMs: 60,
      inputTokens: 500,
      outputTokens: 5,
      cachedTokens: 100,
    });
    recordRequest({
      model: 'models/b',
      provider: 'google',
      stream: false,
      kind: 'request',
      outcome: 'succeeded',
      latencyMs: 300,
      inputTokens: 0,
      outputTokens: 3,
      cachedTokens: 50,
    });
    recordRequest({
      model: 'models/b',
      provider: 'google',
      stream: false,
      kind: 'request',
      outcome: 'failed',
      latencyMs: 50,
    });

    const summary = getDiagnostics().summary;
    expect(summary).toMatchObject({ requests: 4, succeeded: 2, failed: 2, inputTokens: 1500 });
    expect(summary.avgLatencyMs).toBe(163);
    expect(summary.avgTtftMs).toBe(40);
    expect(summary.cacheHitRatePct).toBe(33.3);
    expect(summary.perModel).toHaveLength(2);
    expect(summary.perModel[0]).toMatchObject({
      model: 'models/a',
      provider: 'openai',
      requests: 2,
      succeeded: 1,
      failed: 1,
      inputTokens: 1500,
      outputTokens: 15,
      cachedTokens: 500,
      cacheCreateTokens: 0,
      avgLatencyMs: 150,
      avgTtftMs: 40,
    });
    expect(summary.perModel[1]).toMatchObject({
      model: 'models/b',
      provider: 'google',
      requests: 2,
      succeeded: 1,
      failed: 1,
      inputTokens: 0,
      outputTokens: 3,
      cachedTokens: 50,
      avgLatencyMs: 175,
    });
    expect(summary.perModel[1]).not.toHaveProperty('avgTtftMs');
  });

  it('omits derived averages when no measurable requests exist', () => {
    const summary = getDiagnostics().summary;
    expect(summary).not.toHaveProperty('avgLatencyMs');
    expect(summary).not.toHaveProperty('avgTtftMs');
    expect(summary).not.toHaveProperty('cacheHitRatePct');
    expect(summary.perModel).toEqual([]);
  });

  it('caps the per-model breakdown to the 30 busiest models', () => {
    for (let index = 0; index < 35; index++) {
      recordRequest({
        model: `models/m${index}`,
        provider: 'openai',
        stream: false,
        kind: 'request',
        outcome: 'succeeded',
        latencyMs: index,
      });
    }
    expect(getDiagnostics().summary.perModel).toHaveLength(30);
  });
});

const codec = {
  encryptString: (value: string) => `test:${Buffer.from(value).toString('base64')}`,
  decryptString: (value: string) =>
    value.startsWith('test:') ? Buffer.from(value.slice(5), 'base64').toString() : value,
};

function modelFixture() {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-telemetry-actions-')));
  directories.push(directory);
  const manager = createModelManager(directory, codec, async () => {});
  const actions = createModelActions(manager);
  return { directory, manager, actions };
}

describe('storage:get-overview and storage:reset-circuits', () => {
  it('returns a secret-free overview with missing, disabled and self fallback warnings', () => {
    const fixture = modelFixture();
    fixture.manager.saveModel({
      name: 'models/primary',
      displayName: 'Primary',
      provider: 'openai',
      apiUrl: 'https://provider.example/v1',
      apiKey: 'private-api-key',
      customHeaders: { 'x-tenant': 'private-header' },
      externalModelName: 'primary-model',
      fallbackModels: ['models/missing', 'models/disabled', 'models/primary'],
      nativeRoles: ['orchestrator'],
    });
    fixture.manager.saveModel({
      name: 'models/disabled',
      displayName: 'Disabled',
      provider: 'openai',
      apiUrl: 'https://disabled.example/v1',
      apiKey: 'disabled-secret',
      externalModelName: 'disabled-model',
      enabled: false,
    });

    const overview = fixture.actions['storage:get-overview']() as {
      success: boolean;
      uptimeSec: number;
      metrics: unknown;
      diagnostics: unknown;
      googlePool: unknown;
      models: Array<{
        name: string;
        enabled: boolean;
        apiFormat: string;
        fallbackModels: string[];
        routingWarnings: string[];
      }>;
    };
    expect(overview.success).toBe(true);
    expect(overview.uptimeSec).toEqual(expect.any(Number));
    expect(overview.metrics).toBeDefined();
    expect(overview.diagnostics).toBeDefined();
    expect(overview.googlePool).toBeDefined();

    const primary = overview.models.find((model) => model.name === 'models/primary')!;
    expect(primary.enabled).toBe(true);
    expect(primary.apiFormat).toBe('openai');
    expect(primary.fallbackModels).toEqual(['models/missing', 'models/disabled', 'models/primary']);
    expect(primary.routingWarnings).toEqual(
      expect.arrayContaining([
        'Missing fallback target: models/missing',
        'Disabled fallback target: models/disabled',
        'Self-referencing fallback: models/primary',
      ]),
    );
    expect(overview.models.find((model) => model.name === 'models/disabled')!.enabled).toBe(false);

    const serialized = JSON.stringify(overview);
    for (const secret of ['private-api-key', 'private-header', 'disabled-secret']) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('reports SAFE_STORAGE_UNAVAILABLE in storage:get-overview without throwing on enc: models in headless mode', () => {
    const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-telemetry-actions-')));
    directories.push(directory);
    const headlessCodec = {
      encryptString: (value: string) => `local-gcm:${Buffer.from(value).toString('base64')}`,
      decryptString: (value: string) =>
        value.startsWith('enc:') ? 'DECRYPTION_FAILED_STORAGE_UNAVAILABLE' : value,
    };
    fs.writeFileSync(
      path.join(directory, 'custom_models.json'),
      JSON.stringify({
        models: [
          {
            name: 'models/desktop-enc',
            displayName: 'Desktop Only',
            provider: 'openai',
            apiUrl: 'https://provider.example/v1',
            apiKey: 'enc:c2VjcmV0',
            encrypted: true,
            externalModelName: 'gpt-4o',
          },
          {
            name: { leaked: 'object-name' },
            displayName: 'Malformed Name',
            provider: 'openai',
            apiUrl: 'https://provider.example/v1',
            apiKey: 'enc:c2VjcmV0Mg==',
            encrypted: true,
            externalModelName: 'gpt-4o-mini',
          },
        ],
      }),
    );
    const manager = createModelManager(directory, headlessCodec, async () => {});
    const actions = createModelActions(manager);
    const overview = actions['storage:get-overview']() as {
      success: boolean;
      credentialMode: string;
      unreadableEncryptedModels: Array<{ name: string; reason: string }>;
    };
    expect(overview.success).toBe(true);
    expect(['auto', 'portable', 'safe-storage']).toContain(overview.credentialMode);
    expect(overview.unreadableEncryptedModels).toEqual([
      { name: 'models/desktop-enc', reason: 'SAFE_STORAGE_UNAVAILABLE' },
      { name: 'unknown', reason: 'SAFE_STORAGE_UNAVAILABLE' },
    ]);
    expect(JSON.stringify(overview)).not.toContain('object-name');
  });

  it('resets tripped circuits through the management action', async () => {
    resetCircuitBreakers();
    const upstreamPort = await listen((_req, res) => {
      res.statusCode = 500;
      res.end('upstream secret-text');
    });
    const target: CustomModel = {
      name: 'models/trip',
      displayName: 'Trip',
      description: '',
      provider: 'openai',
      apiKey: 'secret-key',
      externalModelName: 'trip-model',
      apiUrl: `http://127.0.0.1:${upstreamPort}`,
      maxRetries: 0,
    };
    const proxyPort = await listen((req, res) => {
      void runCustomModelRequest(
        res,
        target,
        { contents: [{ role: 'user', parts: [{ text: req.url || 'ping' }] }] },
        false,
        [target],
      );
    });

    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await fetch(`http://127.0.0.1:${proxyPort}/`);
      await response.text();
    }
    expect(getProxyMetrics().circuits.open).toBeGreaterThanOrEqual(1);

    const fixture = modelFixture();
    const result = fixture.actions['storage:reset-circuits']() as {
      success: boolean;
      reset: number;
      circuits: { tracked: number; open: number; probing: number };
    };
    expect(result.success).toBe(true);
    expect(result.reset).toBeGreaterThanOrEqual(1);
    expect(result.circuits).toEqual({ tracked: 0, open: 0, probing: 0 });
    expect(getProxyMetrics().circuits.open).toBe(0);
  });
});

type StandaloneFixture = {
  dataDirectory: string;
  token: string;
  port: number;
  requests: Array<{ url?: string; authorization?: string; body?: unknown }>;
};

async function standaloneFixture(): Promise<StandaloneFixture> {
  const dataDirectory = tempDirectory('agy-telemetry-standalone-');
  const token = randomBytes(32).toString('hex');
  const state = { version: 1, token, instance: randomUUID(), pid: process.pid, port: 0 };
  const requests: StandaloneFixture['requests'] = [];
  const overview = {
    success: true,
    uptimeSec: 123,
    metrics: {
      requests: 7,
      active: 1,
      succeeded: 6,
      failed: 1,
      cancelled: 0,
      circuits: { tracked: 1, open: 0, probing: 0 },
      uptimeSec: 123,
      circuitDetails: [
        {
          key: JSON.stringify(['models/leak', 'https://user:pass@provider.example/v1?token=leakme', 'openai']),
          failures: 1,
          open: false,
          probing: false,
        },
      ],
    },
    diagnostics: {
      summary: { requests: 7, succeeded: 6, failed: 1, avgLatencyMs: 12, perModel: [] },
      recentModels: ['models/leak'],
      requests: Array.from({ length: 30 }, (_, index) => ({
        id: `id-${index}`,
        timestamp: index,
        model: 'models/leak',
        provider: 'openai',
        outcome: 'succeeded',
        latencyMs: 10,
        inputTokens: 100,
        outputTokens: 5,
        cachedTokens: 50,
        conversationId: 'conversation-not-needed',
      })),
    },
    models: [
      {
        name: 'models/leak',
        displayName: `Leak ${token}`,
        provider: 'openai',
        apiFormat: 'openai',
        externalModelName: 'leak-model',
        enabled: true,
        fallbackModels: ['models/missing'],
        nativeRoles: ['orchestrator'],
        apiKey: 'LEAK_API_KEY',
        customHeaders: { 'x-tenant': 'LEAK_HEADER' },
        routingWarnings: [],
      },
      {
        name: 'models/off',
        displayName: 'Off',
        provider: 'google',
        externalModelName: 'off-model',
        enabled: false,
        fallbackModels: [],
        nativeRoles: [],
        accessToken: 'LEAK_ACCESS',
      },
    ],
    googlePool: { success: true, accounts: [] },
  };
  const port = await listen(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    requests.push({ url: req.url, authorization: req.headers.authorization, body: text ? JSON.parse(text) : undefined });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/_addon/health') {
      res.end(JSON.stringify({ service: 'antigravity-model-proxy', instance: state.instance, pid: state.pid, port: state.port }));
    } else if (req.url === '/_addon/rpc') {
      res.end(JSON.stringify(overview));
    } else if (req.url === '/health') {
      res.end(JSON.stringify({ status: 'ok', uptime: 55 }));
    } else if (req.url === '/metrics') {
      res.end(JSON.stringify({ requests: 7, active: 1, circuits: { tracked: 1, open: 0, probing: 0 } }));
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  state.port = port;
  fs.mkdirSync(path.join(dataDirectory, '.ide-proxy'));
  fs.writeFileSync(path.join(dataDirectory, '.ide-proxy', 'state.json'), JSON.stringify(state));
  return { dataDirectory, token, port, requests };
}

async function readonlyFixture(): Promise<{ dataDirectory: string; port: number }> {
  const dataDirectory = tempDirectory('agy-telemetry-readonly-');
  fs.writeFileSync(
    path.join(dataDirectory, 'custom_models.json'),
    JSON.stringify({
      models: [
        {
          name: 'models/local',
          displayName: 'Local',
          provider: 'openai',
          apiFormat: 'openai-responses',
          externalModelName: 'local-model',
          enabled: true,
          fallbackModels: ['models/missing-local', 'models/disabled-local', 'models/local'],
          nativeRoles: ['executor'],
          apiKey: 'DISK_API_KEY',
          customHeaders: { 'x-tenant': 'DISK_HEADER' },
          accessToken: 'DISK_TOKEN',
        },
        {
          name: 'models/disabled-local',
          displayName: 'Disabled local',
          provider: 'anthropic',
          externalModelName: 'claude-x',
          enabled: false,
          fallbackModels: [],
        },
      ],
    }),
  );
  const port = await listen((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/health') {
      res.end(JSON.stringify({ status: 'ok', uptime: 77 }));
    } else if (req.url === '/metrics') {
      res.end(
        JSON.stringify({
          requests: 5,
          active: 2,
          succeeded: 4,
          failed: 1,
          cancelled: 0,
          circuits: { tracked: 2, open: 1, probing: 0 },
        }),
      );
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  return { dataDirectory, port };
}

describe('read-only telemetry MCP server', () => {
  it('parses only the documented telemetry options', () => {
    expect(parseTelemetryOptions([])).toMatchObject({
      dataDirectory: path.join(os.homedir(), '.gemini', 'antigravity'),
      proxyPort: 50999,
    });
    expect(parseTelemetryOptions(['--data-dir', '.', '--proxy-port', '12345'])).toMatchObject({
      dataDirectory: path.resolve('.'),
      proxyPort: 12345,
    });
    expect(() => parseTelemetryOptions(['--port', '1'])).toThrow('Usage:');
    expect(() => parseTelemetryOptions(['--data-dir'])).toThrow('Usage:');
    expect(() => parseTelemetryOptions(['--proxy-port', '0'])).toThrow('Usage:');
  });

  it('serves standalone telemetry with state auth, health identity and no secret leakage', async () => {
    const fixture = await standaloneFixture();
    const client = await connectTelemetry({ dataDirectory: fixture.dataDirectory, proxyPort: fixture.port });

    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).toEqual(['byom_status', 'byom_stats', 'byom_routes']);
    for (const tool of tools.tools) expect(tool.inputSchema.additionalProperties).toBe(false);

    const status = parseTool((await client.callTool({ name: 'byom_status', arguments: {} })) as ToolResult);
    expect(status).toMatchObject({
      mode: 'standalone',
      endpoint: `http://127.0.0.1:${fixture.port}`,
      uptimeSec: 123,
      active: 1,
      modelCount: 2,
      enabledCount: 1,
      circuits: { tracked: 1, open: 0, probing: 0 },
    });

    const routes = parseTool((await client.callTool({ name: 'byom_routes', arguments: {} })) as ToolResult);
    expect(routes.warningsCount).toBe(1);
    expect(routes.models.find((model: { name: string }) => model.name === 'models/leak').routingWarnings).toEqual([
      'Missing fallback target: models/missing',
    ]);

    const stats = parseTool((await client.callTool({ name: 'byom_stats', arguments: {} })) as ToolResult);
    expect(stats.summary.avgLatencyMs).toBe(12);
    expect(stats.recentModels).toEqual(['models/leak']);
    expect(stats.recentRequests).toHaveLength(25);

    const serialized = JSON.stringify({ status, routes, stats });
    for (const secret of [
      fixture.token,
      'LEAK_API_KEY',
      'LEAK_HEADER',
      'LEAK_ACCESS',
      'user:pass',
      'leakme',
      'conversation-not-needed',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(serialized).toContain('[redacted]');
    expect(
      fixture.requests.some(
        (request) => request.url === '/_addon/health' && request.authorization === `Bearer ${fixture.token}`,
      ),
    ).toBe(true);
    expect(
      fixture.requests.some(
        (request) =>
          request.url === '/_addon/rpc' &&
          (request.body as { channel?: string } | undefined)?.channel === 'storage:get-overview',
      ),
    ).toBe(true);
  });

  it('falls back to desktop-readonly inspection with redacted disk models', async () => {
    const fixture = await readonlyFixture();
    const client = await connectTelemetry({ dataDirectory: fixture.dataDirectory, proxyPort: fixture.port });

    const status = parseTool((await client.callTool({ name: 'byom_status', arguments: {} })) as ToolResult);
    expect(status).toMatchObject({
      mode: 'desktop-readonly',
      endpoint: `http://127.0.0.1:${fixture.port}`,
      uptimeSec: 77,
      active: 2,
      modelCount: 2,
      enabledCount: 1,
      circuits: { tracked: 2, open: 1, probing: 0 },
    });

    const routes = parseTool((await client.callTool({ name: 'byom_routes', arguments: {} })) as ToolResult);
    expect(routes.warningsCount).toBe(3);
    expect(routes.models.find((model: { name: string }) => model.name === 'models/local')).toMatchObject({
      apiFormat: 'openai-responses',
      enabled: true,
    });
    expect(
      routes.models.find((model: { name: string }) => model.name === 'models/disabled-local'),
    ).toMatchObject({ apiFormat: 'anthropic', enabled: false });

    const stats = parseTool((await client.callTool({ name: 'byom_stats', arguments: {} })) as ToolResult);
    expect(stats).toMatchObject({ summary: { requests: 5, succeeded: 4, failed: 1 }, recentRequests: [] });

    const serialized = JSON.stringify({ status, routes, stats });
    for (const secret of ['DISK_API_KEY', 'DISK_HEADER', 'DISK_TOKEN']) expect(serialized).not.toContain(secret);
  });

  it('returns offline mode with redacted disk models when no proxy responds', async () => {
    const dataDirectory = tempDirectory('agy-telemetry-offline-');
    fs.writeFileSync(
      path.join(dataDirectory, 'custom_models.json'),
      JSON.stringify({
        models: [
          {
            name: 'models/offline',
            provider: 'openai',
            externalModelName: 'offline-model',
            apiKey: 'OFFLINE_KEY',
            fallbackModels: ['models/gone'],
          },
        ],
      }),
    );
    const client = await connectTelemetry({ dataDirectory, proxyPort: await unusedPort() });

    const status = parseTool((await client.callTool({ name: 'byom_status', arguments: {} })) as ToolResult);
    expect(status.mode).toBe('offline');
    expect(status.modelCount).toBe(1);
    expect(status.hint).toContain('npm run proxy:start');
    expect(status.circuits).toEqual({ tracked: 0, open: 0, probing: 0 });
    expect(JSON.stringify(status)).not.toContain('OFFLINE_KEY');

    const routes = parseTool((await client.callTool({ name: 'byom_routes', arguments: {} })) as ToolResult);
    expect(routes.warningsCount).toBe(1);
  });

  it('ignores a symlinked proxy state without contacting it or leaking its token', async () => {
    const real = await standaloneFixture();
    const dataDirectory = tempDirectory('agy-telemetry-linked-');
    fs.symlinkSync(
      path.join(real.dataDirectory, '.ide-proxy'),
      path.join(dataDirectory, '.ide-proxy'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    const client = await connectTelemetry({ dataDirectory, proxyPort: await unusedPort() });

    const status = parseTool((await client.callTool({ name: 'byom_status', arguments: {} })) as ToolResult);
    expect(status.mode).toBe('offline');
    expect(real.requests).toEqual([]);
    expect(JSON.stringify(status)).not.toContain(real.token);
  });

  it('passes configured proxy token to /metrics and surfaces HTTP 401 auth errors instead of reporting degraded health', async () => {
    const dataDirectory = tempDirectory('agy-telemetry-auth-');
    const secretToken = 'telemetry-metrics-secret-token-123';
    const port = await listen((req, res) => {
      if (req.url === '/health') {
        res.end(JSON.stringify({ status: 'ok', uptime: 42 }));
        return;
      }
      if (req.url === '/metrics') {
        if (req.headers.authorization !== `Bearer ${secretToken}`) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Proxy authentication token required' }));
          return;
        }
        res.end(
          JSON.stringify({
            uptimeSec: 42,
            active: 1,
            requests: 9,
            succeeded: 8,
            failed: 1,
            unreadableEncryptedModels: [{ name: 'models/locked', reason: 'DECRYPTION_FAILED' }],
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });

    // Without token: must report clear auth error instead of silently claiming desktop-readonly with blank metrics.
    const unauthedClient = await connectTelemetry({ dataDirectory, proxyPort: port });
    const unauthed = (await unauthedClient.callTool({ name: 'byom_status', arguments: {} })) as ToolResult;
    expect(unauthed.isError).toBe(true);
    expect(unauthed.content[0].text).toMatch(/401|CUSTGRAV_PROXY_TOKEN|authentication/i);

    // With configured proxyToken: retrieves metrics + unreadableEncryptedModels and never leaks the token.
    const authedServer = createTelemetryServer(
      { dataDirectory, proxyPort: port, proxyToken: secretToken } as { dataDirectory: string; proxyPort: number },
      { timeoutMs: 1000 },
    );
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await authedServer.connect(serverTransport);
    const authedClient = new Client({ name: 'telemetry-auth-test', version: '1.0.0' });
    clients.push(authedClient);
    await authedClient.connect(clientTransport);

    const status = parseTool((await authedClient.callTool({ name: 'byom_status', arguments: {} })) as ToolResult);
    expect(status.mode).toBe('desktop-readonly');
    expect(status.metrics).toMatchObject({
      requests: 9,
      succeeded: 8,
      failed: 1,
      unreadableEncryptedModels: [{ name: 'models/locked', reason: 'DECRYPTION_FAILED' }],
    });
    expect(JSON.stringify(status)).not.toContain(secretToken);
  });

  it('rejects unknown tool arguments and tool names', async () => {
    const fixture = await readonlyFixture();
    const client = await connectTelemetry({ dataDirectory: fixture.dataDirectory, proxyPort: fixture.port });

    const rejectedArgs = (await client.callTool({
      name: 'byom_status',
      arguments: { apiKey: 'never-accepted' },
    })) as ToolResult;
    expect(rejectedArgs.isError).toBe(true);
    expect(JSON.stringify(rejectedArgs)).not.toContain('never-accepted');

    const unknownTool = (await client.callTool({ name: 'not_a_tool', arguments: {} })) as ToolResult;
    expect(unknownTool.isError).toBe(true);
  });
});
