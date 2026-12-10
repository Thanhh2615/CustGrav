import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { humanOutput, MODELS_HELP_TEXT, parseModelsCliArgs, runModelsCli } from '../../cli/commands/models.mjs';
import { createModelManager } from '../src/catalog/model-management';
import { createModelActions } from '../src/catalog/model-actions';
import { updateOrchestratorRolesConfigAsync } from '../src/vault/model-store';
import * as cryptoStore from '../src/vault/crypto-store';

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
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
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
    for (const secret of ['private-secret-key', 'private-header', 'private-access']) expect(text).not.toContain(secret);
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
      codec: {
        configureCredentialDirectory() {},
        encryptString: (value: string) => value,
        decryptString: (value: string) => value,
      },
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

  it('supports --native-roles on add, validates invalid roles, and preserves list --json schema', async () => {
    expect(() =>
      parseModelsCliArgs(['add', '--provider', 'openai', '--model', 'gpt-5', '--native-roles', 'planner']),
    ).toThrow(/native-roles/);
    expect(() =>
      parseModelsCliArgs([
        'add',
        '--provider',
        'openai',
        '--model',
        'gpt-5',
        '--native-roles',
        'orchestrator,orchestrator',
      ]),
    ).toThrow(/native-roles/);

    const dataDirectory = temporary();
    process.env.AGY_ROLE_ADD_KEY = 'role-secret';
    try {
      const parsedAdd = parseModelsCliArgs([
        'add',
        '--data-dir',
        dataDirectory,
        '--provider',
        'openai',
        '--model',
        'gpt-role',
        '--api-url',
        'http://127.0.0.1:1/v1',
        '--api-key-env',
        'AGY_ROLE_ADD_KEY',
        '--native-roles',
        'orchestrator,executor',
      ]);
      expect(parsedAdd.nativeRoles).toEqual(['orchestrator', 'executor']);
      const added = await runModelsCli(parsedAdd);
      expect(added).toMatchObject({ success: true, nativeRoles: ['orchestrator', 'executor'] });

      const listed = await runModelsCli({ command: 'list', dataDir: dataDirectory, json: true });
      expect(Object.keys(listed).sort()).toEqual(['models', 'success']);
      expect(listed.models[0].nativeRoles).toEqual(['orchestrator', 'executor']);
      expect(humanOutput('list', listed)).toContain('[Orchestrator, Executor]');
    } finally {
      delete process.env.AGY_ROLE_ADD_KEY;
    }
  });

  it('supports models roles show, set, reset, and model subcommands', async () => {
    const dataDirectory = temporary();
    process.env.AGY_ROLE_SUB_KEY = 'sub-secret';
    try {
      await runModelsCli({
        args: [
          'add',
          '--data-dir',
          dataDirectory,
          '--provider',
          'openai',
          '--model',
          'fam-low',
          '--api-url',
          'http://127.0.0.1:1/v1',
          '--api-key-env',
          'AGY_ROLE_SUB_KEY',
          '--name',
          'models/fam-low',
        ],
      });
      await runModelsCli({
        args: [
          'add',
          '--data-dir',
          dataDirectory,
          '--provider',
          'openai',
          '--model',
          'fam-high',
          '--api-url',
          'http://127.0.0.1:1/v1',
          '--api-key-env',
          'AGY_ROLE_SUB_KEY',
          '--name',
          'models/fam-high',
        ],
      });

      const showInitial = await runModelsCli({ args: ['roles', 'show', '--data-dir', dataDirectory, '--json'] });
      expect(showInitial).toMatchObject({
        success: true,
        action: 'show',
        config: { fallbackSynthesis: 'auto', mode: 'merge', roleIdMode: 'exact' },
      });

      const updatedModel = await runModelsCli({
        args: ['roles', 'model', 'models/fam-low', 'orchestrator', '--data-dir', dataDirectory],
      });
      expect(updatedModel).toMatchObject({
        success: true,
        action: 'model',
        name: 'models/fam-low',
        nativeRoles: ['orchestrator'],
      });
      await runModelsCli({
        args: ['roles', 'model', 'fam-high', 'orchestrator', '--data-dir', dataDirectory],
      });

      const setRes = await runModelsCli({
        args: [
          'roles',
          'set',
          '--data-dir',
          dataDirectory,
          '--fallback',
          'never',
          '--mode',
          'replace',
          '--placement',
          'prepend',
          '--filter-catalog',
          'false',
          '--role-id-mode',
          'group',
          '--pinned-executors',
          'pinned-exec',
        ],
      });
      expect(setRes).toMatchObject({
        success: true,
        action: 'set',
        config: {
          fallbackSynthesis: 'never',
          mode: 'replace',
          customPlacement: 'prepend',
          filterByUpstreamCatalog: false,
          roleIdMode: 'group',
          pinned: { executors: ['pinned-exec'] },
        },
        effectiveRoles: {
          orchestrators: ['custom-fam'],
          executors: ['pinned-exec'],
        },
      });

      const clearedModel = await runModelsCli({
        args: ['roles', 'model', 'models/fam-low', 'none', '--data-dir', dataDirectory],
      });
      expect(clearedModel.nativeRoles).toEqual([]);
      expect(clearedModel.effectiveRoles.orchestrators).toEqual(['custom-fam']);
      const listAfterClear = await runModelsCli({ args: ['list', '--data-dir', dataDirectory] });
      expect(
        listAfterClear.models.find((m: { name: string }) => m.name === 'models/fam-low')?.nativeRoles,
      ).toBeUndefined();

      const resetRes = await runModelsCli({ args: ['roles', 'reset', '--data-dir', dataDirectory] });
      expect(resetRes).toMatchObject({
        success: true,
        action: 'reset',
        config: { fallbackSynthesis: 'auto', mode: 'merge', roleIdMode: 'exact' },
      });
    } finally {
      delete process.env.AGY_ROLE_SUB_KEY;
    }
  });

  it('rejects roles set flags outside roles set, handles --native-orchestrators default vs none, formats humanOutput roles, and avoids concurrent/deleted-model races', async () => {
    // Rejects roles set flags when rolesAction !== 'set' or command !== 'roles'
    expect(() => parseModelsCliArgs(['roles', '--mode', 'replace'])).toThrow(/roles set/);
    expect(() => parseModelsCliArgs(['roles', 'show', '--mode', 'replace'])).toThrow(/roles set/);
    expect(() => parseModelsCliArgs(['roles', 'reset', '--fallback', 'never'])).toThrow(/roles set/);
    expect(() => parseModelsCliArgs(['roles', 'model', 'models/a', 'orchestrator', '--placement', 'prepend'])).toThrow(
      /roles set/,
    );
    expect(() => parseModelsCliArgs(['list', '--mode', 'replace'])).toThrow(/roles set/);

    const dataDirectory = temporary();
    process.env.AGY_RACE_KEY = 'race-secret';
    try {
      await runModelsCli({
        args: [
          'add',
          '--data-dir',
          dataDirectory,
          '--provider',
          'openai',
          '--model',
          'gpt-race',
          '--api-url',
          'http://127.0.0.1:1/v1',
          '--api-key-env',
          'AGY_RACE_KEY',
          '--name',
          'models/gpt-race',
        ],
      });

      // --native-orchestrators explicit list, none ([]), and default (reverts to built-in)
      const withCustomSeeds = await runModelsCli({
        args: ['roles', 'set', '--data-dir', dataDirectory, '--native-orchestrators', 'custom-seed-1'],
      });
      expect(withCustomSeeds.config.nativeSeeds).toEqual({ orchestrators: ['custom-seed-1'] });
      expect(humanOutput('roles', withCustomSeeds)).toContain('Effective orchestrators: custom-seed-1');

      const withEmptySeeds = await runModelsCli({
        args: ['roles', 'set', '--data-dir', dataDirectory, '--native-orchestrators', 'none'],
      });
      expect(withEmptySeeds.config.nativeSeeds).toEqual({ orchestrators: [] });
      expect(humanOutput('roles', withEmptySeeds)).toContain('Effective orchestrators: (none)');

      const backToDefault = await runModelsCli({
        args: ['roles', 'set', '--data-dir', dataDirectory, '--native-orchestrators', 'default'],
      });
      expect(backToDefault.config.nativeSeeds).toBeUndefined();

      const updatedModel = await runModelsCli({
        args: ['roles', 'model', 'models/gpt-race', 'orchestrator', '--data-dir', dataDirectory],
      });
      expect(humanOutput('roles', updatedModel)).toContain('Updated models/gpt-race nativeRoles: orchestrator');

      // Concurrent real CLI roles set does not lose either flag update
      await Promise.all([
        runModelsCli({ args: ['roles', 'set', '--data-dir', dataDirectory, '--fallback', 'never'] }),
        runModelsCli({ args: ['roles', 'set', '--data-dir', dataDirectory, '--placement', 'prepend'] }),
      ]);
      const mergedDisk = await runModelsCli({ args: ['roles', 'show', '--data-dir', dataDirectory] });
      expect(mergedDisk.config).toMatchObject({ fallbackSynthesis: 'never', customPlacement: 'prepend' });

      // Missing model in roles model fails without resurrecting
      await expect(
        runModelsCli({ args: ['roles', 'model', 'models/does-not-exist', 'executor', '--data-dir', dataDirectory] }),
      ).rejects.toThrow(/not found/i);

      // Concurrent in-memory deps roles set must not drop either flag update
      let inMemConfig: Record<string, unknown> = {
        schemaVersion: 1,
        fallbackSynthesis: 'auto',
        mode: 'merge',
        customPlacement: 'append',
        filterByUpstreamCatalog: true,
        roleIdMode: 'exact',
      };
      const inMemDeps = {
        createModelManager: () => ({ store: { list: () => [] } }),
        createModelActions: () => ({
          'storage:get-orchestrator-roles-config': async () => {
            await new Promise((r) => setTimeout(r, 15));
            return {
              config: { ...inMemConfig },
              defaults: { ...inMemConfig },
              effectiveRoles: { orchestrators: [], executors: [] },
              configSource: 'file',
            };
          },
          'storage:save-orchestrator-roles-config': async (next: Record<string, unknown>) => {
            await new Promise((r) => setTimeout(r, 15));
            inMemConfig = { ...next };
            return {
              success: true,
              config: { ...inMemConfig },
              defaults: {},
              effectiveRoles: { orchestrators: [], executors: [] },
              configSource: 'file',
            };
          },
        }),
        codec: { configureCredentialDirectory() {}, encryptString: (v: string) => v, decryptString: (v: string) => v },
      };
      await Promise.all([
        runModelsCli({ args: ['roles', 'set', '--data-dir', dataDirectory, '--fallback', 'never'] }, inMemDeps),
        runModelsCli({ args: ['roles', 'set', '--data-dir', dataDirectory, '--placement', 'prepend'] }, inMemDeps),
      ]);
      expect(inMemConfig).toMatchObject({ fallbackSynthesis: 'never', customPlacement: 'prepend' });
    } finally {
      delete process.env.AGY_RACE_KEY;
    }
  });

  it('wires opt-in --swarm-default-worker and --include-swarm-suggested flags with validation, clearing, preservation, display, and help', async () => {
    // Documented in --help text
    expect(MODELS_HELP_TEXT).toContain('--swarm-default-worker');
    expect(MODELS_HELP_TEXT).toContain('--include-swarm-suggested');

    // Valid parsing & clearing conventions ("" / none / off / default)
    expect(parseModelsCliArgs(['roles', 'set', '--swarm-default-worker', '  models/worker-sol  '])).toMatchObject({
      swarmDefaultWorkerModel: 'models/worker-sol',
    });
    for (const clearToken of ['', '   ', 'none', 'NONE', 'off', 'Off', 'default', 'DEFAULT']) {
      expect(
        parseModelsCliArgs(['roles', 'set', '--swarm-default-worker', clearToken]).swarmDefaultWorkerModel,
      ).toBeNull();
    }
    expect(parseModelsCliArgs(['roles', 'set', '--include-swarm-suggested', 'true'])).toMatchObject({
      includeCustomInSwarmSuggestedModels: true,
    });
    expect(parseModelsCliArgs(['roles', 'set', '--include-swarm-suggested', 'false'])).toMatchObject({
      includeCustomInSwarmSuggestedModels: false,
    });

    // Rejects missing values & accidental --* tokens consistently (matches --filter-catalog)
    expect(() => parseModelsCliArgs(['roles', 'set', '--swarm-default-worker'])).toThrow(/Missing value/);
    expect(() => parseModelsCliArgs(['roles', 'set', '--swarm-default-worker', '--json'])).toThrow(/Missing value/);
    expect(() => parseModelsCliArgs(['roles', 'set', '--include-swarm-suggested'])).toThrow(/Missing value/);
    expect(() => parseModelsCliArgs(['roles', 'set', '--include-swarm-suggested', '--json'])).toThrow(/Missing value/);
    expect(() => parseModelsCliArgs(['roles', 'set', '--include-swarm-suggested', 'yes'])).toThrow(/"true" or "false"/);

    // Rejects control chars, oversized IDs (> 128 chars), and prototype keys
    expect(() => parseModelsCliArgs(['roles', 'set', '--swarm-default-worker', 'bad\nname'])).toThrow(
      /printable string/,
    );
    expect(() => parseModelsCliArgs(['roles', 'set', '--swarm-default-worker', 'a'.repeat(129)])).toThrow(
      /at most 128/,
    );
    for (const forbidden of ['__proto__', 'constructor', 'prototype']) {
      expect(() => parseModelsCliArgs(['roles', 'set', '--swarm-default-worker', forbidden])).toThrow(
        /forbidden identifier/,
      );
    }

    // Rejects both flags outside `roles set`
    for (const badArgs of [
      ['roles', '--swarm-default-worker', 'models/worker-sol'],
      ['roles', 'show', '--swarm-default-worker', 'models/worker-sol'],
      ['roles', 'reset', '--include-swarm-suggested', 'true'],
      ['roles', 'model', 'models/a', 'orchestrator', '--include-swarm-suggested', 'true'],
      ['list', '--swarm-default-worker', 'models/worker-sol'],
      ['list', '--include-swarm-suggested', 'false'],
    ]) {
      expect(() => parseModelsCliArgs(badArgs)).toThrow(/roles set/);
    }

    // End-to-end persistence against real runtime source schema validator & locked store
    const srcDeps = {
      createModelManager,
      createModelActions,
      updateOrchestratorRolesConfigAsync,
      codec: cryptoStore,
    };
    const dataDirectory = temporary('agy-swarm-roles-');

    const initial = await runModelsCli({ args: ['roles', 'show', '--data-dir', dataDirectory] }, srcDeps);
    expect(initial.config.swarmDefaultWorkerModel).toBeUndefined();
    expect(initial.config.includeCustomInSwarmSuggestedModels).toBeUndefined();
    expect(humanOutput('roles', initial)).toContain(
      'Swarm defaults (opt-in): defaultWorker=(inherit), includeSuggested=false',
    );

    const enabled = await runModelsCli(
      {
        args: [
          'roles',
          'set',
          '--data-dir',
          dataDirectory,
          '--swarm-default-worker',
          'models/worker-sol',
          '--include-swarm-suggested',
          'true',
        ],
      },
      srcDeps,
    );
    expect(enabled.config).toMatchObject({
      swarmDefaultWorkerModel: 'models/worker-sol',
      includeCustomInSwarmSuggestedModels: true,
    });
    expect(humanOutput('roles', enabled)).toContain(
      'Swarm defaults (opt-in): defaultWorker=models/worker-sol, includeSuggested=true',
    );

    // Updating an unrelated flag preserves both opt-in swarm fields
    const afterUnrelated = await runModelsCli(
      { args: ['roles', 'set', '--data-dir', dataDirectory, '--mode', 'replace'] },
      srcDeps,
    );
    expect(afterUnrelated.config).toMatchObject({
      mode: 'replace',
      swarmDefaultWorkerModel: 'models/worker-sol',
      includeCustomInSwarmSuggestedModels: true,
    });

    // Clearing via --swarm-default-worker none and --include-swarm-suggested false omits both keys
    const cleared = await runModelsCli(
      {
        args: [
          'roles',
          'set',
          '--data-dir',
          dataDirectory,
          '--swarm-default-worker',
          'none',
          '--include-swarm-suggested',
          'false',
        ],
      },
      srcDeps,
    );
    expect(cleared.config).not.toHaveProperty('swarmDefaultWorkerModel');
    expect(cleared.config).not.toHaveProperty('includeCustomInSwarmSuggestedModels');
    expect(humanOutput('roles', cleared)).toContain(
      'Swarm defaults (opt-in): defaultWorker=(inherit), includeSuggested=false',
    );

    // Setting again and clearing via empty string "" also omits swarmDefaultWorkerModel
    await runModelsCli(
      { args: ['roles', 'set', '--data-dir', dataDirectory, '--swarm-default-worker', 'models/worker-b'] },
      srcDeps,
    );
    const clearedEmpty = await runModelsCli(
      { args: ['roles', 'set', '--data-dir', dataDirectory, '--swarm-default-worker', ''] },
      srcDeps,
    );
    expect(clearedEmpty.config).not.toHaveProperty('swarmDefaultWorkerModel');

    // Concurrent roles set merges both swarm fields without losing either
    await Promise.all([
      runModelsCli(
        { args: ['roles', 'set', '--data-dir', dataDirectory, '--swarm-default-worker', 'models/worker-c'] },
        srcDeps,
      ),
      runModelsCli(
        { args: ['roles', 'set', '--data-dir', dataDirectory, '--include-swarm-suggested', 'true'] },
        srcDeps,
      ),
    ]);
    const merged = await runModelsCli({ args: ['roles', 'show', '--data-dir', dataDirectory] }, srcDeps);
    expect(merged.config).toMatchObject({
      swarmDefaultWorkerModel: 'models/worker-c',
      includeCustomInSwarmSuggestedModels: true,
    });

    // Reset reverts both back to default OFF
    const reset = await runModelsCli({ args: ['roles', 'reset', '--data-dir', dataDirectory] }, srcDeps);
    expect(reset.config).not.toHaveProperty('swarmDefaultWorkerModel');
    expect(reset.config).not.toHaveProperty('includeCustomInSwarmSuggestedModels');
  });
});

describe('swarm models CLI parity', () => {
  const deps = { createModelManager, createModelActions, updateOrchestratorRolesConfigAsync, codec: cryptoStore };
  it('parses valid modes and rejects malformed and out-of-scope values', () => {
    expect(MODELS_HELP_TEXT).toContain('--swarm-models');
    expect(MODELS_HELP_TEXT).not.toContain('--subagent-dropdown');
    for (const [raw, expected] of [
      ['models/a,models/b', ['models/a', 'models/b']],
      ['ALL', 'all'],
      ['none', null],
      ['OFF', null],
      ['default', null],
      ['', null],
    ] as const) {
      expect(parseModelsCliArgs(['roles', 'set', '--swarm-models', raw]).swarmModels).toEqual(expected);
    }
    for (const raw of [
      '\nmodels/a',
      'models/a,',
      'all,models/a',
      'none,models/a',
      'off,models/a',
      'default,models/a',
      '__proto__',
      'constructor',
      'prototype',
      'models/a,models/a',
      'a'.repeat(129),
      Array.from({ length: 65 }, (_, i) => `models/${i}`).join(','),
    ]) {
      expect(() => parseModelsCliArgs(['roles', 'set', '--swarm-models', raw])).toThrow();
    }
    for (const prefix of [['list'], ['roles', 'show'], ['roles', 'reset'], ['roles', 'model', 'models/a', 'none']]) {
      expect(() => parseModelsCliArgs([...prefix, '--swarm-models', 'all'])).toThrow(/roles set/);
    }
    for (const pair of [
      ['false', 'all'],
      ['false', 'models/a'],
      ['true', 'none'],
    ]) {
      for (const flags of [
        ['--include-swarm-suggested', pair[0], '--swarm-models', pair[1]],
        ['--swarm-models', pair[1], '--include-swarm-suggested', pair[0]],
      ]) {
        expect(() => parseModelsCliArgs(['roles', 'set', ...flags])).toThrow();
      }
    }
  });

  it('preserves and clears selected lists and validates programmatic conflicts', async () => {
    const dataDir = temporary('agy-swarm-cli-');
    const run = (args: string[]) => runModelsCli({ args: ['roles', 'set', '--data-dir', dataDir, ...args] }, deps);
    const selected = await run(['--swarm-models', 'models/a,models/b']);
    expect(selected.config.swarmSuggestedModels).toEqual(['models/a', 'models/b']);
    expect(humanOutput('roles', selected)).toContain('mode=selected');
    expect((await run(['--mode', 'replace'])).config.swarmSuggestedModels).toEqual(['models/a', 'models/b']);
    expect((await run(['--include-swarm-suggested', 'true'])).config.swarmSuggestedModels).toEqual([
      'models/a',
      'models/b',
    ]);
    for (const options of [
      { swarmModels: null },
      { swarmModels: [] },
      { includeCustomInSwarmSuggestedModels: false },
    ]) {
      const cleared = await runModelsCli({ command: 'roles', rolesAction: 'set', dataDir, ...options }, deps);
      expect(cleared.config).not.toHaveProperty('swarmSuggestedModels');
      expect(cleared.config).not.toHaveProperty('includeCustomInSwarmSuggestedModels');
      await run(['--swarm-models', 'models/a']);
    }
    for (const options of [
      { swarmModels: 'all', includeCustomInSwarmSuggestedModels: false },
      { swarmModels: [], includeCustomInSwarmSuggestedModels: true },
      { swarmModels: 'off' },
      { swarmModels: 'none' },
      { swarmModels: false },
      { swarmModels: 'models/a' },
    ]) {
      await expect(runModelsCli({ command: 'roles', rolesAction: 'set', dataDir, ...options }, deps)).rejects.toThrow();
    }
  });

  it('never pairs a saved config with concurrent readback preview or revision', async () => {
    const dataDir = temporary('agy-swarm-cli-');
    const raceDeps = {
      ...deps,
      createModelActions: (manager: ReturnType<typeof createModelManager>) => {
        const actions = createModelActions(manager);
        return {
          ...actions,
          'storage:get-orchestrator-roles-config': async () => ({
            config: { mode: 'merge' },
            revision: 'other',
            effectiveSwarm: { mode: 'off' },
          }),
        };
      },
    };
    const result = await runModelsCli({ args: ['roles', 'set', '--data-dir', dataDir, '--mode', 'replace'] }, raceDeps);
    expect(result.config.mode).toBe('replace');
    expect(result).not.toHaveProperty('revision');
    expect(result).not.toHaveProperty('effectiveSwarm');
  });
});
