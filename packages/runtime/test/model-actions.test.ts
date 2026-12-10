import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createModelManager } from '../src/catalog/model-management';
import { createModelActions } from '../src/catalog/model-actions';
import {
  allocateModelIdentities,
  EXTENDED_NATIVE_MODEL_CAPACITY,
  NATIVE_MODEL_CAPACITY,
} from '../src/catalog/model-identity';
import type { ModelEntry } from '../src/vault/model-store';
import { fallbackModelDisplayName } from '../src/engine/model-catalog';
import { setOrchestratorRolesDiagnostics } from '../src/engine/diagnostics';

const directories: string[] = [];
const codec = {
  encryptString: (value: string) => `test:${Buffer.from(value).toString('base64')}`,
  decryptString: (value: string) =>
    value.startsWith('test:') ? Buffer.from(value.slice(5), 'base64').toString() : value,
};
const example = {
  name: 'models/local-one',
  displayName: 'One',
  provider: 'openai',
  apiUrl: 'https://provider.example/v1',
  externalModelName: 'provider-model',
  apiKey: 'private-key-12345',
  customHeaders: { 'x-tenant': 'private-header-12345' },
};
function fixture() {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-actions-test-')));
  directories.push(directory);
  const manager = createModelManager(directory, codec, async () => {});
  const actions = createModelActions(manager);
  const list = () => actions['storage:get-custom-models']() as ModelEntry[];
  return { directory, manager, actions, list };
}
afterEach(() => {
  for (const directory of directories.splice(0)) {
    expect(path.dirname(directory)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(directory)).toMatch(/^agy-actions-test-/);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('shared management model identity responses', () => {
  it('returns the proxy identity for each saved model without exposing secrets or the registry', () => {
    const f = fixture();
    f.manager.saveModel(example);
    f.manager.saveModel({ ...example, name: 'models/local-two', displayName: 'Two' });
    const identities = allocateModelIdentities(f.directory, f.manager.store.read());
    const response = f.list();
    for (const model of response) {
      const identity = identities.find((entry) => entry.name === model.name)!;
      expect(model).toMatchObject({
        nativeCatalogId: identity.catalogId,
        nativeModelId: identity.placeholderId,
        nativePickerAvailable: true,
        apiKey: '********',
        customHeaders: { 'x-tenant': '********' },
      });
      expect(model).not.toHaveProperty('assignments');
      expect(model).not.toHaveProperty('reserved');
      expect(model.nativePickerError).toBeUndefined();
    }
    expect(new Set(response.map((model) => model.nativeModelId)).size).toBe(2);
    const metadata = fs.readFileSync(path.join(f.directory, 'custom_model_identities.json'), 'utf8');
    for (const secret of [example.apiKey, example.customHeaders['x-tenant']]) {
      expect(JSON.stringify(response)).not.toContain(secret);
      expect(metadata).not.toContain(secret);
    }
  });

  it('keeps native identity after a displayed name edit and reconstructing the management transport', async () => {
    const f = fixture();
    f.manager.saveModel(example);
    const original = f.list()[0];
    await f.actions['storage:save-custom-model']({ ...original, displayName: 'A completely different label' });
    const reopened = createModelActions(createModelManager(f.directory, codec, async () => {}));
    const updated = reopened['storage:get-custom-models']() as ModelEntry[];
    expect(updated[0]).toMatchObject({
      displayName: 'A completely different label',
      nativeCatalogId: original.nativeCatalogId,
      nativeModelId: original.nativeModelId,
      nativePickerAvailable: true,
    });
  });

  it('returns computed checkpoint metadata to both managers without persisting it', async () => {
    const f = fixture();
    f.manager.saveModel({
      ...example,
      contextWindow: 85000,
      maxOutputTokens: 8192,
      compactionReasoningEffort: 'low',
      compactionThresholdPercent: 80,
    });
    const [returned] = f.list();
    expect(returned).toMatchObject({ contextWindow: 85000, nativeContextWindow: 90000, nativeMaxOutputTokens: 8192 });
    const experiments = returned.nativeModelExperiments as { experiments: Record<string, { stringValue: string }> };
    expect(JSON.parse(experiments.experiments.CASCADE_USE_EXPERIMENT_CHECKPOINTER.stringValue)).toEqual({
      useLastPlannerModel: true,
      maxOutputTokens: 8192,
      tokenThreshold: 68000,
      maxTokenLimit: 75784,
    });
    await f.actions['storage:save-custom-model'](returned);
    expect(f.manager.store.read()[0]).not.toHaveProperty('nativeModelExperiments');
    expect(f.manager.store.read()[0]).toMatchObject({ compactionThresholdPercent: 80, contextWindow: 85000 });
    expect(f.list()[0].nativeModelExperiments).toEqual(experiments);
    await f.actions['storage:save-custom-model']({
      ...returned,
      compactionThresholdPercent: undefined,
      compactionReasoningEffort: undefined,
    });
    expect(f.list()[0].nativeModelExperiments).toBeUndefined();
  });

  it('does not trust or persist identity fields supplied by save and import clients', async () => {
    const f = fixture();
    const forged = {
      nativeCatalogId: 'native-victim',
      nativeModelId: 'MODEL_PLACEHOLDER_M99999',
      nativePickerAvailable: true,
      nativePickerError: 'forged error',
      nativeContextWindow: 999999999,
      nativeMaxOutputTokens: 1,
      nativeModelExperiments: { experiments: { attacker: { boolValue: true } } },
    };
    await f.actions['storage:save-custom-model']({ ...example, ...forged });
    await f.actions['storage:import-custom-models']({ models: [{ ...example, name: 'models/imported', ...forged }] });
    for (const saved of f.manager.store.read()) {
      expect(saved).not.toHaveProperty('nativeCatalogId');
      expect(saved).not.toHaveProperty('nativeModelId');
      expect(saved).not.toHaveProperty('nativePickerAvailable');
      expect(saved).not.toHaveProperty('nativePickerError');
      expect(saved).not.toHaveProperty('nativeContextWindow');
      expect(saved).not.toHaveProperty('nativeMaxOutputTokens');
      expect(saved).not.toHaveProperty('nativeModelExperiments');
    }
    for (const returned of f.list()) {
      expect(returned.nativeCatalogId).not.toBe(forged.nativeCatalogId);
      expect(returned.nativeModelId).not.toBe(forged.nativeModelId);
      expect(returned.nativeContextWindow).not.toBe(forged.nativeContextWindow);
      expect(returned.nativeMaxOutputTokens).not.toBe(forged.nativeMaxOutputTokens);
      expect(returned.nativeModelExperiments).toBeUndefined();
    }
  });

  it('keeps management available but disables native injection when the identity registry cannot be read', () => {
    const f = fixture();
    f.manager.saveModel(example);
    const filename = path.join(f.directory, 'custom_model_identities.json');
    fs.writeFileSync(filename, '{corrupted registry');
    expect(f.list()).toMatchObject([{ name: example.name, nativePickerAvailable: false, apiKey: '********' }]);
    expect(f.list()[0].nativeModelId).toBeUndefined();
    expect(f.list()[0].nativePickerError).toEqual(expect.any(String));
    expect(f.list()[0].nativePickerError).not.toContain('capacity reached');
    expect(fs.readFileSync(filename, 'utf8')).toBe('{corrupted registry');
  });

  it('reports capacity overflow explicitly while keeping all models editable with unique assigned IDs', () => {
    const f = fixture();
    f.manager.store.import({
      models: Array.from({ length: NATIVE_MODEL_CAPACITY + 1 }, (_, index) => ({
        ...example,
        name: `models/entry-${index}`,
        displayName: `Model ${index}`,
      })),
    });
    const response = f.list();
    expect(response).toHaveLength(NATIVE_MODEL_CAPACITY + 1);
    const available = response.filter((model) => model.nativePickerAvailable);
    expect(available).toHaveLength(NATIVE_MODEL_CAPACITY);
    expect(new Set(available.map((model) => model.nativeModelId)).size).toBe(NATIVE_MODEL_CAPACITY);
    expect(response.filter((model) => !model.nativePickerAvailable)).toMatchObject([{ nativeModelId: undefined }]);
    expect(response.find((model) => !model.nativePickerAvailable)?.nativePickerError).toContain(
      `${NATIVE_MODEL_CAPACITY} supported slots`,
    );
  });

  it('reports extended capacity dynamically in nativePickerError when 1651-slot registry is active', () => {
    const f = fixture();
    allocateModelIdentities(f.directory, [], { models: { upstream238: { model: 'MODEL_PLACEHOLDER_M700' } } });
    f.manager.store.import({
      models: Array.from({ length: EXTENDED_NATIVE_MODEL_CAPACITY }, (_, index) => ({
        ...example,
        name: `models/ext-entry-${index}`,
        displayName: `Ext Model ${index}`,
      })),
    });
    const response = f.list();
    expect(response).toHaveLength(EXTENDED_NATIVE_MODEL_CAPACITY);
    const available = response.filter((model) => model.nativePickerAvailable);
    const overflow = response.filter((model) => !model.nativePickerAvailable);
    expect(available).toHaveLength(EXTENDED_NATIVE_MODEL_CAPACITY - 1);
    expect(overflow).toHaveLength(1);
    expect(overflow[0]?.nativePickerError).toMatch(
      new RegExp(`\\b${EXTENDED_NATIVE_MODEL_CAPACITY} supported slots\\b`),
    );
    expect(overflow[0]?.nativePickerError).not.toMatch(/\b651 supported slots\b/);
  });
});

describe('duplicate names and blank labels', () => {
  it('gives the native picker identity only to the first model with a name', () => {
    const f = fixture();
    f.manager.saveModel(example);
    const [first] = f.manager.store.list();
    f.manager.store.list = () => [first, { ...first, displayName: 'Duplicate' }];
    const response = f.list();
    expect(response[0]).toMatchObject({ nativePickerAvailable: true });
    expect(response[0].nativePickerError).toBeUndefined();
    expect(response[1]).toMatchObject({
      nativePickerAvailable: false,
      nativePickerError: 'Duplicate model name in configuration; only the first entry is active in the native picker.',
    });
    expect(response[1].nativeModelId).toBeUndefined();
  });

  it('falls back from a blank displayName to the external name and then the short model name', () => {
    expect(fallbackModelDisplayName({ name: 'models/a', displayName: ' Shown ' })).toBe('Shown');
    expect(fallbackModelDisplayName({ name: 'models/a', displayName: '  ', externalModelName: 'ext-model' })).toBe(
      'ext-model',
    );
    expect(fallbackModelDisplayName({ name: 'models/short-id' })).toBe('short-id');
  });

  it('attaches transient effectiveReasoningEfforts without persisting it and exposes storage:refresh-model-metadata', async () => {
    const f = fixture();
    await f.actions['storage:save-custom-model']({
      ...example,
      name: 'models/adaptive-claude',
      provider: 'anthropic',
      apiFormat: 'anthropic',
      apiUrl: 'https://api.anthropic.com/v1/messages',
      externalModelName: 'claude-sonnet-4-6',
    });
    const [returned] = f.list();
    expect(returned.effectiveReasoningEfforts).toEqual(['none', 'low', 'medium', 'high', 'max']);

    await f.actions['storage:save-custom-model'](returned);
    await f.actions['storage:import-custom-models']({
      models: [{ ...example, name: 'models/forged-efforts', effectiveReasoningEfforts: ['max', 'ultra'] }],
    });
    for (const stored of f.manager.store.read()) {
      expect(stored).not.toHaveProperty('effectiveReasoningEfforts');
    }

    await expect(
      (f.actions['storage:refresh-model-metadata'] as (name: string) => Promise<unknown>)('models/missing-model'),
    ).rejects.toThrow(/no longer exists|not found/i);
  });

  it('includes runtime Mendel and orchestrator role counts in storage:get-diagnostics', async () => {
    const f = fixture();
    await f.actions['storage:save-custom-model']({ ...example, nativeRoles: ['orchestrator', 'executor'] });
    setOrchestratorRolesDiagnostics({
      aicodeMendelActive: true,
      aicodeFetchConfigSeen: true,
      seedDrift: true,
      counters: { cloudCodeMerged: 1, aicodeMerged: 2, synthesized: 1, seedDrift: 1, parseWarnings: 0, unchanged: 0 },
    });
    const diag = (f.actions['storage:get-diagnostics'] as () => Record<string, unknown>)();
    expect(diag.orchestratorRoles).toMatchObject({
      aicodeMendelActive: true,
      aicodeFetchConfigSeen: true,
      seedDrift: true,
      orchestratorCount: 5,
      executorCount: 3,
      counters: { cloudCodeMerged: 1, aicodeMerged: 2, synthesized: 1, seedDrift: 1, parseWarnings: 0, unchanged: 0 },
    });

    await (f.actions['storage:save-orchestrator-roles-config'] as (cfg: unknown) => Promise<unknown>)({
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'replace',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
    });
    const replacedDiag = (f.actions['storage:get-diagnostics'] as () => Record<string, unknown>)();
    expect(replacedDiag.orchestratorRoles).toMatchObject({
      mode: 'replace',
      orchestratorCount: 1,
      executorCount: 1,
    });
  });
});

describe('orchestrator roles IPC payload, revisions and guarded native roles', () => {
  type Action = (...args: unknown[]) => Promise<Record<string, any>> | Record<string, any>;
  const call = (actions: Record<string, unknown>, channel: string) => actions[channel] as Action;
  const writeModels = (directory: string, models: Record<string, unknown>[]) =>
    fs.writeFileSync(path.join(directory, 'custom_models.json'), JSON.stringify({ models }), 'utf8');
  const rawModel = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    displayName: name.replace('models/', ''),
    provider: 'openai',
    apiUrl: 'https://provider.example/v1',
    externalModelName: name.replace('models/', '') + '-ext',
    apiKey: 'plain-key-12345',
    enabled: true,
    ...extra,
  });
  const identityFiles = (directory: string) =>
    fs.readdirSync(directory).filter((name) => name.startsWith('custom_model_identities'));

  it('adds a revision and effectiveSwarm to get/save/reset and enforces expectedRevision with legacy arity intact', async () => {
    const f = fixture();
    f.manager.saveModel(example);
    const get = call(f.actions, 'storage:get-orchestrator-roles-config');
    const save = call(f.actions, 'storage:save-orchestrator-roles-config');
    const reset = call(f.actions, 'storage:reset-orchestrator-roles-config');

    const initial = (await get()) as Record<string, any>;
    expect(initial).not.toHaveProperty('success');
    expect(initial.revision).toMatch(/^[0-9a-f]{64}$/);
    expect(initial.effectiveSwarm).toMatchObject({ mode: 'off', defaultWorkerStatus: 'inherit' });

    const config = {
      schemaVersion: 1,
      includeCustomInSwarmSuggestedModels: true,
      swarmSuggestedModels: [example.name],
    };
    const saved = await save(config, initial.revision);
    expect(saved).toMatchObject({ success: true, config: { swarmSuggestedModels: [example.name] } });
    expect(saved.revision).toMatch(/^[0-9a-f]{64}$/);
    expect(saved.revision).not.toBe(initial.revision);
    expect(saved.effectiveSwarm).toMatchObject({ mode: 'selected', suggestedModels: [example.name] });

    await expect(Promise.resolve(save({ schemaVersion: 1, mode: 'replace' }, initial.revision))).rejects.toMatchObject({
      status: 409,
    });
    await expect(Promise.resolve(save({ schemaVersion: 1 }, null))).rejects.toMatchObject({ status: 400 });
    await expect(Promise.resolve(reset(null))).rejects.toMatchObject({ status: 400 });
    expect(((await get()) as Record<string, any>).revision).toBe(saved.revision);

    // Legacy 1-argument and explicit-undefined calls stay unchecked.
    const legacy = await save({ schemaVersion: 1, fallbackSynthesis: 'never' }, undefined);
    expect(legacy.success).toBe(true);
    const checkedReset = await reset(legacy.revision);
    expect(checkedReset).toMatchObject({ success: true, config: { schemaVersion: 1 } });
    await expect(Promise.resolve(reset(legacy.revision))).rejects.toMatchObject({ status: 409 });
    expect((await reset()).success).toBe(true);
  });

  it('keeps diagnostics free of Swarm resolution and identity allocation while the roles payload resolves lazily', async () => {
    const f = fixture();
    writeModels(f.directory, [rawModel('models/alpha')]);
    fs.writeFileSync(
      path.join(f.directory, 'orchestrator_roles_config.json'),
      JSON.stringify({ schemaVersion: 1, includeCustomInSwarmSuggestedModels: true }),
      'utf8',
    );
    const diagnostics = (await call(f.actions, 'storage:get-diagnostics')()) as Record<string, any>;
    expect(diagnostics.orchestratorRoles).toMatchObject({ configSource: 'file' });
    expect(diagnostics.orchestratorRoles).not.toHaveProperty('effectiveSwarm');
    expect(identityFiles(f.directory)).toEqual([]);

    const payload = (await call(f.actions, 'storage:get-orchestrator-roles-config')()) as Record<string, any>;
    expect(payload.effectiveSwarm).toMatchObject({ mode: 'all', suggestedModels: ['models/alpha'] });
    expect(payload.effectiveSwarm.suggestedCatalogIds).toEqual([expect.stringMatching(/^custom-/)]);
    expect(identityFiles(f.directory).length).toBeGreaterThan(0);
  });

  it('does not throw on duplicate saved names and reports ambiguous Swarm entries as unavailable', async () => {
    const f = fixture();
    writeModels(f.directory, [
      rawModel('models/dup'),
      rawModel('models/dup', { displayName: 'Second' }),
      rawModel('models/solo'),
    ]);
    fs.writeFileSync(
      path.join(f.directory, 'orchestrator_roles_config.json'),
      JSON.stringify({
        schemaVersion: 1,
        swarmDefaultWorkerModel: 'models/dup',
        swarmSuggestedModels: ['models/dup', 'models/solo'],
      }),
      'utf8',
    );
    const payload = (await call(f.actions, 'storage:get-orchestrator-roles-config')()) as Record<string, any>;
    expect(payload.effectiveSwarm).toMatchObject({
      mode: 'selected',
      defaultWorkerStatus: 'missing',
      suggestedModels: ['models/solo'],
      unavailableModels: ['models/dup'],
    });
  });

  describe('storage:save-custom-model set-native-roles overload', () => {
    const setRoles = (f: ReturnType<typeof fixture>, payload: unknown) =>
      Promise.resolve().then(() => call(f.actions, 'storage:save-custom-model')(payload));

    it('updates only nativeRoles for a reordered expected set and preserves concurrent provider and credential edits', async () => {
      const f = fixture();
      f.manager.saveModel({ ...example, nativeRoles: ['orchestrator', 'executor'] });
      // A concurrent edit of unrelated fields lands before the guarded role write.
      f.manager.saveModel({
        ...example,
        displayName: 'Edited elsewhere',
        provider: 'custom',
        apiKey: 'fresh-private-key-67890',
        nativeRoles: ['orchestrator', 'executor'],
      });
      const rawBefore = f.manager.store.read()[0];
      const result = await setRoles(f, {
        action: 'set-native-roles',
        name: example.name,
        expectedNativeRoles: ['executor', 'orchestrator'],
        nativeRoles: ['orchestrator'],
      });
      expect(result).toEqual({ success: true });
      expect(f.manager.store.read()[0]).toEqual({ ...rawBefore, nativeRoles: ['orchestrator'] });
      expect(f.manager.store.read()[0]).toMatchObject({ displayName: 'Edited elsewhere', provider: 'custom' });
    });

    it('rejects role conflicts, missing or aliased models, extra keys, prototype keys, bad roles and undefined expectations without writing', async () => {
      const f = fixture();
      f.manager.saveModel({ ...example, nativeRoles: ['orchestrator'] });
      const before = fs.readFileSync(f.manager.store.filename, 'utf8');
      const valid = {
        action: 'set-native-roles',
        name: example.name,
        expectedNativeRoles: ['orchestrator'],
        nativeRoles: ['executor'],
      };
      const rejected: [unknown, number][] = [
        [{ ...valid, expectedNativeRoles: ['executor'] }, 409],
        [{ ...valid, name: 'models/missing' }, 409],
        [{ ...valid, name: 'local-one' }, 409],
        [{ ...valid, extra: true }, 400],
        [{ action: valid.action, name: valid.name, nativeRoles: valid.nativeRoles }, 400],
        [{ ...valid, expectedNativeRoles: undefined }, 400],
        [{ ...valid, nativeRoles: ['planner'] }, 400],
        [{ ...valid, nativeRoles: ['executor', 'executor'] }, 400],
        [{ ...valid, expectedNativeRoles: 'orchestrator' }, 400],
        [{ ...valid, name: 42 }, 400],
        [
          JSON.parse(
            `{"action":"set-native-roles","name":"${example.name}","expectedNativeRoles":[],"nativeRoles":[],"__proto__":{"x":1}}`,
          ),
          400,
        ],
      ];
      for (const [payload, status] of rejected) {
        await expect(setRoles(f, payload)).rejects.toMatchObject({ status });
      }
      expect(fs.readFileSync(f.manager.store.filename, 'utf8')).toBe(before);
    });

    it('rejects malformed guarded discriminants without invoking accessors or saving', async () => {
      const f = fixture();
      const getter = vi.fn(() => 'set-native-roles');
      const base = { action: 'set-native-roles', name: example.name, expectedNativeRoles: [], nativeRoles: [] };
      const nonplain = Object.assign(Object.create({ inherited: true }), base);
      const accessor = Object.defineProperty({ name: example.name }, 'action', { get: getter });
      for (const payload of [nonplain, accessor, { ...base, [Symbol('extra')]: true }]) {
        await expect(setRoles(f, payload)).rejects.toMatchObject({ status: 400 });
      }
      expect(getter).not.toHaveBeenCalled();
      expect(f.manager.store.list()).toEqual([]);
    });

    it('rejects sparse arrays, symbol properties and index getters on nativeRoles or expectedNativeRoles with 400 without invoking getters', async () => {
      const f = fixture();
      f.manager.saveModel({ ...example, nativeRoles: ['orchestrator'] });
      const before = fs.readFileSync(f.manager.store.filename, 'utf8');
      const roleGetter = vi.fn(() => 'executor');

      const getterRoles: unknown[] = [];
      Object.defineProperty(getterRoles, 0, { enumerable: true, get: roleGetter });
      const symbolRoles = Object.assign(['executor'], { [Symbol('role-sym')]: 1 });
      const sparseRoles: unknown[] = [];
      sparseRoles[1] = 'executor';

      for (const bad of [
        {
          action: 'set-native-roles',
          name: example.name,
          expectedNativeRoles: ['orchestrator'],
          nativeRoles: getterRoles,
        },
        { action: 'set-native-roles', name: example.name, expectedNativeRoles: getterRoles, nativeRoles: ['executor'] },
        {
          action: 'set-native-roles',
          name: example.name,
          expectedNativeRoles: ['orchestrator'],
          nativeRoles: symbolRoles,
        },
        { action: 'set-native-roles', name: example.name, expectedNativeRoles: symbolRoles, nativeRoles: ['executor'] },
        {
          action: 'set-native-roles',
          name: example.name,
          expectedNativeRoles: ['orchestrator'],
          nativeRoles: sparseRoles,
        },
        { action: 'set-native-roles', name: example.name, expectedNativeRoles: sparseRoles, nativeRoles: ['executor'] },
      ]) {
        await expect(setRoles(f, bad)).rejects.toMatchObject({ status: 400 });
      }
      expect(roleGetter).not.toHaveBeenCalled();
      expect(fs.readFileSync(f.manager.store.filename, 'utf8')).toBe(before);
    });

    it('fails closed when the store has no guarded async mutator and never falls back to saveModel', async () => {
      const f = fixture();
      f.manager.saveModel({ ...example, nativeRoles: ['orchestrator'] });
      const saveModelAsync = vi.fn();
      const saveModel = vi.fn();
      const store = Object.assign(Object.create(f.manager.store), { setModelNativeRolesAsync: undefined });
      const actions = createModelActions({ ...f.manager, store, saveModelAsync, saveModel } as never);
      await expect(
        Promise.resolve().then(() =>
          call(
            actions,
            'storage:save-custom-model',
          )({
            action: 'set-native-roles',
            name: example.name,
            expectedNativeRoles: ['orchestrator'],
            nativeRoles: [],
          }),
        ),
      ).rejects.toThrow();
      expect(saveModelAsync).not.toHaveBeenCalled();
      expect(saveModel).not.toHaveBeenCalled();
    });
  });
});
