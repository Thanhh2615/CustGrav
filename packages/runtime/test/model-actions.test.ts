import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createModelManager } from '../src/catalog/model-management';
import { createModelActions } from '../src/catalog/model-actions';
import { allocateModelIdentities, EXTENDED_NATIVE_MODEL_CAPACITY, NATIVE_MODEL_CAPACITY } from '../src/catalog/model-identity';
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
    expect(overflow[0]?.nativePickerError).toMatch(new RegExp(`\\b${EXTENDED_NATIVE_MODEL_CAPACITY} supported slots\\b`));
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
