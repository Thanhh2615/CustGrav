import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseModelsCliArgs, runModelsCli } from '../../../scripts/models-cli.mjs';

const directories: string[] = [];
const servers: http.Server[] = [];

function temporary(prefix = 'agy-cli-') {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  directories.push(directory);
  return directory;
}

async function listen(server: http.Server) {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  }
  for (const directory of directories.splice(0))
    fs.rmSync(directory, { recursive: true, force: true });
});

describe('models CLI', () => {
  it('rejects the raw --api-key flag', () => {
    expect(() =>
      parseModelsCliArgs(['add', '--provider', 'openai', '--model', 'gpt-5', '--api-key', 'sk-secret']),
    ).toThrow(/--api-key-env/);
  });

  it('lists saved models without exposing secrets', async () => {
    const dataDirectory = temporary();
    fs.writeFileSync(
      path.join(dataDirectory, 'custom_models.json'),
      JSON.stringify({
        models: [
          {
            name: 'models/secret',
            provider: 'openai',
            apiUrl: 'http://127.0.0.1:1/v1',
            apiKey: 'private-secret-key',
            externalModelName: 'secret',
            customHeaders: { Authorization: 'private-header' },
            googleAccounts: [{ id: 'acct', accessToken: 'private-access' }],
          },
        ],
      }),
    );
    const result = await runModelsCli({ command: 'list', dataDir: dataDirectory });
    const text = JSON.stringify(result);
    expect(text).toContain('********');
    for (const secret of ['private-secret-key', 'private-header', 'private-access'])
      expect(text).not.toContain(secret);
  });

  it('adds a model using an environment variable and never stores the raw key', async () => {
    const dataDirectory = temporary();
    process.env.AGY_P2_TEST_KEY = 'env-secret-value';
    try {
      const result = await runModelsCli({
        command: 'add',
        dataDir: dataDirectory,
        provider: 'openai',
        model: 'gpt-test',
        apiUrl: 'http://127.0.0.1:1/v1',
        apiKeyEnv: 'AGY_P2_TEST_KEY',
        name: 'models/env-test',
      });
      expect(result).toMatchObject({ success: true, name: 'models/env-test' });
      const raw = fs.readFileSync(path.join(dataDirectory, 'custom_models.json'), 'utf8');
      expect(raw).not.toContain('env-secret-value');
      expect(JSON.stringify(await runModelsCli({ command: 'list', dataDir: dataDirectory }))).not.toContain(
        'env-secret-value',
      );
    } finally {
      delete process.env.AGY_P2_TEST_KEY;
    }
  });

  it('detects local servers and optionally adds their models', async () => {
    const saved: Array<Record<string, unknown>> = [];
    const manager = {
      store: { list: () => saved.map((model) => ({ ...model })) },
      discoverLocal: async () => ({
        success: true,
        servers: [
          {
            provider: 'ollama',
            apiUrl: 'http://127.0.0.1:11434/v1',
            models: [{ id: 'llama3', displayName: 'Llama 3' }, { id: 'qwen2.5' }],
          },
        ],
      }),
      saveModel: (model: Record<string, unknown>) => {
        saved.push(model);
        return { success: true };
      },
    };
    const deps = {
      createModelManager: () => manager,
      codec: { configureCredentialDirectory() {}, encryptString: (value: string) => value, decryptString: (value: string) => value },
    };
    const detected = await runModelsCli({ command: 'detect-local', add: true }, deps);
    expect(detected.added).toEqual(['models/ollama-llama3', 'models/ollama-qwen2.5']);
    expect(saved).toHaveLength(2);
    const listed = await runModelsCli({ command: 'detect-local' }, deps);
    expect(listed.added).toEqual([]);
    expect(listed.servers).toHaveLength(1);
  });

  it('runs a real 2-turn tool probe through a local fixture', async () => {
    const calls: unknown[] = [];
    const functionCall = (nonce: string) =>
      JSON.stringify({
        candidates: [
          {
            content: { parts: [{ functionCall: { name: 'ping_check', args: { nonce } } }], role: 'model' },
            finishReason: 'STOP',
            index: 0,
          },
        ],
      });
    const text = JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'pong' }], role: 'model' }, finishReason: 'STOP', index: 0 }],
    });
    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      calls.push(body);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(body).includes('functionResponse') ? text : functionCall('nonce-cli'));
    });
    const port = await listen(server);
    const dataDirectory = temporary();
    process.env.AGY_P2_TOOL_KEY = 'private-tool-key';
    try {
      const result = await runModelsCli({
        command: 'test-tools',
        dataDir: dataDirectory,
        provider: 'google',
        apiFormat: 'google',
        apiUrl: `http://127.0.0.1:${port}`,
        model: 'gemini-test',
        apiKeyEnv: 'AGY_P2_TOOL_KEY',
      });
      expect(result).toMatchObject({
        success: true,
        toolCalled: true,
        toolName: 'ping_check',
        roundTripVerified: true,
      });
      expect(calls).toHaveLength(2);
      expect(JSON.stringify(result)).not.toContain('private-tool-key');
    } finally {
      delete process.env.AGY_P2_TOOL_KEY;
    }
  });
});
