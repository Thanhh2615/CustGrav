import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as http from 'node:http';
import { AddressInfo } from 'node:net';
import { ModelStore, isMaskedSecret, normalizeModelConfig } from '../src/vault/model-store';
import { createModelManager, modelListUrl, parseModels, requestJson } from '../src/catalog/model-management';
import { validateCustomModel } from '../src/vault/schema-validator';
import { resolveApiFormat } from '../src/catalog/providers';
import { GoogleLoginOptions } from '../src/fleet/google-oauth';
import {
  GoogleAccount,
  acquireGoogleAccount,
  getGooglePoolStatus,
  resetGoogleAccountState,
  setGoogleLoopbackHttpForTests,
} from '../src/fleet/google-accounts';
import { detectModelCapabilities } from '@custgrav/kernel';

const codec = {
  encryptString: (value: string) => `test:${Buffer.from(value).toString('base64')}`,
  decryptString: (value: string) =>
    value.startsWith('test:') ? Buffer.from(value.slice(5), 'base64').toString() : value,
};
const directories: string[] = [];
const servers: http.Server[] = [];
beforeEach(() => setGoogleLoopbackHttpForTests(true));
afterEach(() => setGoogleLoopbackHttpForTests(false));
function setup() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'model-management-'));
  directories.push(directory);
  return { directory, manager: createModelManager(directory, codec, async () => {}) };
}
async function server(handler: http.RequestListener) {
  const instance = http.createServer(handler);
  servers.push(instance);
  await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(instance.address() as AddressInfo).port}`;
}
const entry = {
  name: 'models/test',
  provider: 'openai',
  apiUrl: 'https://example.test/v1',
  externalModelName: 'test',
  apiKey: 'private-key',
  customHeaders: { 'x-project': 'private-header' },
};
const googleEntry = {
  name: 'models/cloud',
  provider: 'google-cloudcode',
  apiUrl: 'https://daily-cloudcode-pa.googleapis.com',
  externalModelName: 'gemini-test',
  apiKey: '',
};
describe('Google fleet account actions', () => {
  it('preserves live concurrency and cooldown state when preferring or editing pool options', async () => {
    resetGoogleAccountState();
    const { manager } = setup();
    const account = { id: 'busy-account', accessToken: 'valid-fixture-token', expiresAt: Date.now() + 3600000 };
    manager.saveModel({ ...googleEntry, googleAccounts: [account], googlePool: { maxConcurrency: 1 } });
    const lease = await acquireGoogleAccount(googleEntry.name, [account], { maxConcurrency: 1 });
    manager.googleSelectAccount({ modelName: googleEntry.name, accountId: account.id });
    manager.saveModel({ ...manager.store.list()[0], googlePool: { preferredAccountId: account.id, maxConcurrency: 1, strategy: 'adaptive' } });
    expect(getGooglePoolStatus().find(value => value.id === account.id)?.inFlight).toBe(1);
    await expect(acquireGoogleAccount(googleEntry.name, [account], { maxConcurrency: 1 })).rejects.toThrow(/eligible/);
    lease.release({ status: 429, retryAfterMs: 60000 });
    manager.googleSelectAccount({ modelName: googleEntry.name, accountId: account.id });
    await expect(acquireGoogleAccount(googleEntry.name, [account], { preferredAccountId: account.id })).rejects.toThrow(/eligible/);
    resetGoogleAccountState();
  });
  it('reconnects the selected pool using new pending tokens and preserves other pools', async () => {
    const { directory } = setup();
    const fresh = { id: 'new-login-id', email: 'same@example.com', label: 'same@example.com', accessToken: 'new-access', refreshToken: 'new-refresh', clientId: 'fixture.apps.googleusercontent.com', expiresAt: Date.now() + 3600000 };
    const manager = createModelManager(directory, codec, async () => {}, { loginGoogleAccount: async () => fresh });
    for (const name of ['models/first', 'models/second']) manager.saveModel({ ...googleEntry, name, customHeaders: { 'X-Private': 'keep-secret' }, googleAccounts: [
      { ...fresh, id: 'saved-id', label: 'Work account', accessToken: 'revoked-access', refreshToken: 'revoked-refresh' },
      { id: 'other', accessToken: 'other-access' },
    ] });
    const login = await manager.googleLogin({ clientId: fresh.clientId });
    expect(login.account.refreshToken).toBe('********');
    manager.googleLinkAccount({ modelName: 'models/first', accountId: login.account.id, replaceAccountId: 'saved-id' });
    for (const model of manager.store.read()) {
      const accounts = model.googleAccounts as GoogleAccount[];
      expect(accounts[0].id).toBe('saved-id');
      expect(accounts[0].label).toBe('Work account');
      expect(codec.decryptString(accounts[0].refreshToken!)).toBe(model.name === 'models/first' ? 'new-refresh' : 'revoked-refresh');
      expect(codec.decryptString(accounts[1].accessToken!)).toBe('other-access');
      expect(codec.decryptString((model.customHeaders as Record<string, string>)['X-Private'])).toBe('keep-secret');
    }
  });
  it('preserves saved refreshToken and clientSecret when OAuth relink omits them', async () => {
    const { directory } = setup();
    const relinkWithoutSecrets = {
      id: 'relink-login-id',
      email: 'same@example.com',
      label: 'same@example.com',
      accessToken: 'fresh-access-only',
      clientId: 'fixture.apps.googleusercontent.com',
      expiresAt: Date.now() + 3600000,
    };
    const manager = createModelManager(directory, codec, async () => {}, {
      loginGoogleAccount: async () => relinkWithoutSecrets,
    });
    manager.saveModel({
      ...googleEntry,
      googleAccounts: [
        {
          id: 'saved-id',
          email: 'same@example.com',
          label: 'Work account',
          accessToken: 'old-access',
          refreshToken: 'original-refresh-secret',
          clientId: 'fixture.apps.googleusercontent.com',
          clientSecret: 'original-client-secret',
          expiresAt: Date.now() + 3600000,
        },
      ],
    });
    const login = await manager.googleLogin({ clientId: relinkWithoutSecrets.clientId });
    manager.googleLinkAccount({ modelName: googleEntry.name, accountId: login.account.id, replaceAccountId: 'saved-id' });
    const savedModels = manager.store.read();
    const accounts = Array.isArray(savedModels[0]?.googleAccounts)
      ? (savedModels[0].googleAccounts as GoogleAccount[])
      : [];
    const stored = accounts[0];
    expect(stored).toBeDefined();
    expect(typeof stored?.accessToken === 'string' ? codec.decryptString(stored.accessToken) : '').toBe(
      'fresh-access-only',
    );
    expect(typeof stored?.refreshToken === 'string' ? codec.decryptString(stored.refreshToken) : '').toBe(
      'original-refresh-secret',
    );
    expect(typeof stored?.clientSecret === 'string' ? codec.decryptString(stored.clientSecret) : '').toBe(
      'original-client-secret',
    );
  });
  it('does not preserve previous refreshToken or clientSecret when re-linking with a different OAuth clientId', async () => {
    const { directory } = setup();
    const relinkDifferentClient = {
      id: 'pending-new-client',
      email: 'same@example.com',
      accessToken: 'fresh-access-new-client',
      clientId: 'different-client.apps.googleusercontent.com',
      expiresAt: Date.now() + 3600000,
    };
    const manager = createModelManager(directory, codec, async () => {}, {
      loginGoogleAccount: async () => relinkDifferentClient,
    });
    manager.saveModel({
      ...googleEntry,
      googleAccounts: [
        {
          id: 'saved-id',
          email: 'same@example.com',
          label: 'Work account',
          accessToken: 'old-access',
          refreshToken: 'old-client-refresh',
          clientId: 'original-client.apps.googleusercontent.com',
          clientSecret: 'old-client-secret',
          expiresAt: Date.now() + 3600000,
        },
      ],
    });
    const login = await manager.googleLogin({ clientId: relinkDifferentClient.clientId });
    manager.googleLinkAccount({ modelName: googleEntry.name, accountId: login.account.id, replaceAccountId: 'saved-id' });
    const savedModels = manager.store.read();
    const accounts = Array.isArray(savedModels[0]?.googleAccounts)
      ? (savedModels[0].googleAccounts as GoogleAccount[])
      : [];
    const stored = accounts[0];
    expect(stored?.clientId).toBe('different-client.apps.googleusercontent.com');
    expect(stored?.refreshToken).toBeFalsy();
    expect(stored?.clientSecret).toBeFalsy();
  });
  it('deduplicates matching emails and scopes preference and removal to the selected pool', async () => {
    const { directory } = setup();
    const account = { id: 'pending', email: 'SAME@example.com', accessToken: 'new-access', clientId: 'fixture.apps.googleusercontent.com', expiresAt: Date.now() + 3600000 };
    const manager = createModelManager(directory, codec, async () => {}, { loginGoogleAccount: async () => account });
    manager.saveModel({ ...googleEntry, googleAccounts: [{ id: 'saved', email: 'same@example.com', accessToken: 'old-access' }, { id: 'standby', accessToken: 'standby-token' }] });
    manager.saveModel({ ...googleEntry, name: 'models/last', googleAccounts: [{ id: 'saved', email: 'same@example.com', accessToken: 'old-access' }] });
    const login = await manager.googleLogin({ clientId: account.clientId });
    manager.googleLinkAccount({ modelName: googleEntry.name, accountId: login.account.id });
    expect((manager.store.read()[0].googleAccounts as GoogleAccount[])).toHaveLength(2);
    manager.googleSelectAccount({ modelName: googleEntry.name, accountId: 'saved' });
    expect((manager.store.read()[0].googlePool as { preferredAccountId: string }).preferredAccountId).toBe('saved');
    expect(manager.store.read()[1].googlePool).toBeUndefined();
    manager.googleRemoveAccount({ modelName: 'models/last', accountId: 'saved' });
    expect(manager.store.read()[1].enabled).toBe(false);
    expect((manager.store.read()[0].googleAccounts as GoogleAccount[]).some(value => value.id === 'saved')).toBe(true);
    expect(manager.store.read()[1].googleAccounts).toEqual([]);
    expect((manager.store.read()[1].googlePool as { preferredAccountId?: string }).preferredAccountId).toBeUndefined();
  });
  it('does not partially write a fleet link when one pool exceeds its account limit', async () => {
    const { directory } = setup();
    const account = { id: 'pending', accessToken: 'new-access', clientId: 'fixture.apps.googleusercontent.com', expiresAt: Date.now() + 3600000 };
    const manager = createModelManager(directory, codec, async () => {}, { loginGoogleAccount: async () => account });
    manager.saveModel({ ...googleEntry, googleAccounts: [{ id: 'old', accessToken: 'old' }] });
    manager.saveModel({ ...googleEntry, name: 'models/full', googleAccounts: Array.from({ length: 50 }, (_, i) => ({ id: `account-${i}`, accessToken: 'token' })) });
    const before = fs.readFileSync(manager.store.filename, 'utf8');
    const login = await manager.googleLogin({ clientId: account.clientId });
    expect(() => manager.googleLinkAccount({ modelName: 'models/full', accountId: login.account.id })).toThrow(/50 accounts/);
    expect(fs.readFileSync(manager.store.filename, 'utf8')).toBe(before);
    expect(() => manager.googleLinkAccount({ modelName: googleEntry.name, accountId: 'missing-login' })).toThrow(/expired/);
    expect(() => manager.googleRemoveAccount({ modelName: googleEntry.name, accountId: 'missing' })).toThrow(/No saved/);
  });
});
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (instance) =>
        new Promise<void>((resolve) => {
          instance.close(resolve as () => void);
          instance.closeAllConnections();
        }),
    ),
  );
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe('model storage and compatibility', () => {
  it('creates explicit effort variants without changing existing models or exposing secrets', () => {
    const { manager } = setup();
    manager.saveModel({ ...entry, displayName: 'Reasoner', supportsThinking: true });
    manager.saveModel({ ...entry, name: `${entry.name}-low`, externalModelName: 'keep-this' });
    const original = manager.store.read()[0];
    expect(manager.createEffortVariants(entry.name)).toEqual({ success: true, count: 3 });
    const saved = manager.store.read();
    expect(saved[0]).toEqual(original);
    expect(saved[1].externalModelName).toBe('keep-this');
    expect(saved.slice(2).map((model) => model.name)).toEqual([
      `${entry.name}-low-2`,
      `${entry.name}-medium`,
      `${entry.name}-high`,
    ]);
    expect(saved.slice(2).map((model) => model.reasoningEffort)).toEqual(['low', 'medium', 'high']);
    for (const model of saved.slice(2)) {
      expect(model.apiKey).toBe(original.apiKey);
      expect(model.customHeaders).toEqual(original.customHeaders);
      expect(model.externalModelName).toBe(entry.externalModelName);
    }
    expect(JSON.stringify(manager.store.list())).not.toContain('private-');
  });

  it('creates valid Anthropic thinking budgets and rejects unsupported or too-small configurations before writing', () => {
    const { manager } = setup();
    manager.saveModel({ ...entry, provider: 'anthropic', maxOutputTokens: 4096, contextWindow: 32000 });
    manager.createEffortVariants(entry.name);
    expect(
      manager.store
        .read()
        .slice(1)
        .map((model) => [model.thinkingBudget, model.maxOutputTokens]),
    ).toEqual([
      [1024, 4096],
      [4096, 5120],
      [8192, 9216],
    ]);
    manager.saveModel({ ...entry, supportsThinking: false });
    expect(() => manager.createEffortVariants(entry.name)).toThrow('without reasoning support');
    manager.saveModel({ ...entry, provider: 'anthropic', maxOutputTokens: 4096, contextWindow: 8192 });
    const before = manager.store.read();
    expect(() => manager.createEffortVariants(entry.name)).toThrow('context window is too small');
    expect(manager.store.read()).toEqual(before);
  });

  it('imports DeepSeek input modalities and preserves negative metadata over name heuristics', async () => {
    const url = await server((_req, res) => {
      res.end(
        JSON.stringify({
          data: [
            { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', input_modalities: ['text', 'image'] },
            { id: 'deepseek-v4-pro', input_modalities: ['text'] },
            { id: 'deepseek-vl2', input_modalities: ['text'], architecture: { input_modalities: ['text', 'image'] } },
            { id: 'deepseek-ai/Janus-Pro-7B', input_modalities: ['text', 'image'], supportsVision: false },
            { id: 'unknown-image-model', input_modalities: ['Text', 'Image'] },
            { id: 'deepseek-unknown' },
          ],
        }),
      );
    });
    const { manager } = setup();
    const { models } = await manager.discoverModels({ provider: 'deepseek', apiUrl: url, apiKey: 'test-key' });
    expect(models.map((model) => model.supportsVision)).toEqual([true, false, false, false, true, undefined]);
    for (const model of models) {
      expect(detectModelCapabilities({ ...model, name: model.id, provider: 'deepseek' }).supportsImages).toBe(
        model.supportsVision ?? false,
      );
    }
  });

  it('encrypts preserved legacy plaintext secrets when a masked model is saved', () => {
    const { manager } = setup();
    fs.writeFileSync(manager.store.filename, JSON.stringify({ models: [entry] }));
    manager.saveModel(manager.store.list()[0]);
    expect(fs.readFileSync(manager.store.filename, 'utf8')).not.toContain('private-');
    const stored = manager.store.read()[0];
    expect(codec.decryptString(stored.apiKey!)).toBe('private-key');
    expect(codec.decryptString((stored.customHeaders as Record<string, string>)['x-project'])).toBe('private-header');
  });

  it('requires fresh secrets before saving or discovering at a different provider origin', async () => {
    const { manager } = setup();
    let calls = 0;
    const destination = await server((_req, res) => {
      calls++;
      res.end('{"data":[]}');
    });
    manager.saveModel(entry);
    const masked = manager.store.list()[0];
    expect(() => manager.saveModel({ ...masked, apiUrl: destination })).toThrow('fresh credentials');
    await expect(
      manager.discoverModels({ name: entry.name, provider: entry.provider, apiUrl: destination }),
    ).rejects.toThrow('fresh credentials');
    await expect(manager.discoverModels({ ...masked, apiUrl: destination })).rejects.toThrow('fresh credentials');
    await expect(
      manager.discoverModels({ name: entry.name, provider: entry.provider, apiUrl: destination, apiKey: 'fresh-key' }),
    ).rejects.toThrow('fresh credentials');
    await expect(
      manager.discoverModels({
        name: entry.name,
        provider: entry.provider,
        apiUrl: destination,
        apiKey: 'fresh-key',
        customHeaders: {},
      }),
    ).resolves.toMatchObject({ success: true });
    expect(calls).toBe(1);
  });

  it('discovers and verifies Cloud Code model metadata through the selected OAuth account', async () => {
    const { manager } = setup();
    const destination = await server(async (req, res) => {
      expect(req.url).toBe('/v1internal:fetchAvailableModels');
      expect(req.headers.authorization).toBe('Bearer private-access');
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      expect(JSON.parse(Buffer.concat(chunks).toString())).toEqual({ project: 'fixture-project' });
      res.end(JSON.stringify({ models: { 'gemini-test': { displayName: 'Fixture Gemini' } } }));
    });
    manager.saveModel({
      ...googleEntry,
      apiUrl: destination,
      googleProject: 'fixture-project',
      googleAccounts: [{ id: 'a', accessToken: 'private-access', expiresAt: Date.now() + 3600000 }],
    });
    const listed = manager.store.list()[0];
    const result = await manager.discoverModels(listed);
    expect(result.models).toEqual([{ id: 'gemini-test', displayName: 'Fixture Gemini' }]);
    await expect(manager.testModel(listed)).resolves.toMatchObject({ success: true });
  });

  it('tests account quota at the saved model endpoint instead of the default endpoint', async () => {
    const { manager } = setup();
    let requests = 0;
    const endpoint = await server(async (req, res) => {
      requests++;
      expect(req.url).toBe('/v1internal:retrieveUserQuotaSummary');
      expect(req.headers.authorization).toBe('Bearer quota-fixture-access');
      res.end(JSON.stringify({ buckets: [{ bucketId: 'fixture', remainingFraction: 0.75 }] }));
    });
    manager.saveModel({
      ...googleEntry,
      apiUrl: endpoint,
      googleAccounts: [{ id: 'quota-endpoint', accessToken: 'quota-fixture-access', expiresAt: Date.now() + 3600000 }],
    });
    const result = await manager.googleTestAccount({ modelName: googleEntry.name, accountId: 'quota-endpoint' });
    expect(requests).toBe(1);
    expect(result.quota.buckets).toEqual([{ id: 'fixture', remainingFraction: 0.75, resetTime: undefined, scope: 'user' }]);
  });

  it('does not let a stale refresh overwrite credentials edited while a test was in flight', async () => {
    const { directory } = setup();
    let finish!: (account: GoogleAccount) => void;
    const manager = createModelManager(directory, codec, async () => {}, {
      loginGoogleAccount: async () => {
        throw new Error('Not used');
      },
      refreshGoogleAccount: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      fetchGoogleQuota: async (account) => ({ accountId: account.id, checkedAt: 123, buckets: [] }),
      now: Date.now,
    });
    manager.saveModel({ ...googleEntry, googleAccounts: [{ id: 'a', refreshToken: 'old-refresh' }] });
    const testing = manager.googleTestAccount({ modelName: googleEntry.name, accountId: 'a' });
    manager.saveModel({ ...googleEntry, googleAccounts: [{ id: 'a', refreshToken: 'new-refresh' }] });
    finish({ id: 'a', refreshToken: 'stale-refresh', accessToken: 'stale-access' });
    await testing;
    const stored = (manager.store.read()[0].googleAccounts as GoogleAccount[])[0];
    expect(codec.decryptString(stored.refreshToken!)).toBe('new-refresh');
    expect(stored.accessToken).toBeUndefined();
  });
  it('encrypts nested account credentials, preserves masked edits and excludes them from exports', () => {
    const { manager } = setup();
    manager.saveModel({
      ...googleEntry,
      googleAccounts: [
        { id: 'a', accessToken: 'private-access', refreshToken: 'private-refresh', clientSecret: 'private-client' },
      ],
    });
    expect(fs.readFileSync(manager.store.filename, 'utf8')).not.toContain('private-');
    const masked = manager.store.list()[0];
    expect((masked.googleAccounts as GoogleAccount[])[0]).toMatchObject({
      accessToken: '********',
      refreshToken: '********',
      clientSecret: '********',
    });
    manager.saveModel({ ...masked, displayName: 'Edited' });
    const account = (manager.store.read()[0].googleAccounts as GoogleAccount[])[0];
    expect(codec.decryptString(account.refreshToken!)).toBe('private-refresh');
    expect((manager.store.export().models[0].googleAccounts as GoogleAccount[])[0]).toEqual({ id: 'a' });
    expect(() => manager.saveModel({ ...googleEntry, googleAccounts: [{ id: 'a' }, { id: 'a' }] })).toThrow(
      /unique|Duplicate/,
    );
  });

  it('keeps login tokens in the main process and expires unsaved masked accounts', async () => {
    const { directory } = setup();
    let now = 1000;
    const account = {
      id: 'pending',
      accessToken: 'private-access',
      refreshToken: 'private-refresh',
      expiresAt: 1000000,
      clientId: 'fixture.apps.googleusercontent.com',
    };
    const manager = createModelManager(directory, codec, async () => {}, {
      loginGoogleAccount: async () => account,
      refreshGoogleAccount: async (value) => value,
      fetchGoogleQuota: async (value) => ({ accountId: value.id, checkedAt: now, buckets: [] }),
      now: () => now,
    });
    const login = await manager.googleLogin({ clientId: account.clientId });
    expect(JSON.stringify(login)).not.toContain('private-');
    expect(fs.existsSync(manager.store.filename)).toBe(false);
    await expect(manager.googleTestAccount({ account: login.account })).resolves.toMatchObject({ success: true });
    manager.saveModel({ ...googleEntry, googleAccounts: [login.account] });
    expect(codec.decryptString((manager.store.read()[0].googleAccounts as GoogleAccount[])[0].refreshToken!)).toBe(
      'private-refresh',
    );
    const next = await manager.googleLogin({ clientId: account.clientId });
    now += 600001;
    expect(() => manager.saveModel({ ...googleEntry, name: 'models/expired', googleAccounts: [next.account] })).toThrow(
      'expired',
    );
  });

  it('saves every selected catalog model and can refetch using the same masked Google login', async () => {
    const { directory } = setup();
    let requests = 0;
    const destination = await server(async (req, res) => {
      requests++;
      expect(req.url).toBe('/v1internal:fetchAvailableModels');
      expect(req.headers.authorization).toBe('Bearer private-batch-access');
      res.end(JSON.stringify({ models: { 'gemini-first': {}, 'gemini-second': {}, 'gemini-third': {} } }));
    });
    const account = {
      id: 'batch-login',
      clientId: 'fixture.apps.googleusercontent.com',
      accessToken: 'private-batch-access',
      refreshToken: 'private-batch-refresh',
      clientSecret: 'private-batch-client',
      expiresAt: Date.now() + 3600000,
    };
    const manager = createModelManager(directory, codec, async () => {}, {
      loginGoogleAccount: async () => account,
      refreshGoogleAccount: async (value) => value,
    });
    const login = await manager.googleLogin({ clientId: account.clientId });
    const probe = { provider: googleEntry.provider, apiUrl: destination, googleAccounts: [login.account] };
    const catalog = await manager.discoverModels(probe);
    for (const model of catalog.models) {
      manager.saveModel({
        ...googleEntry,
        ...probe,
        name: `models/${model.id}`,
        externalModelName: model.id,
      });
    }
    expect(manager.store.read().map((model) => model.externalModelName)).toEqual([
      'gemini-first',
      'gemini-second',
      'gemini-third',
    ]);
    await expect(manager.discoverModels(probe)).resolves.toEqual(catalog);
    expect(requests).toBe(2);
    for (const model of manager.store.read()) {
      expect(model.encryptedGoogleAccounts).toBe(true);
      const saved = (model.googleAccounts as GoogleAccount[])[0];
      for (const field of ['accessToken', 'refreshToken', 'clientSecret'] as const)
        expect(codec.decryptString(saved[field]!)).toBe(account[field]);
    }
    expect(fs.readFileSync(manager.store.filename, 'utf8')).not.toContain('private-batch-');
    expect(JSON.stringify(login)).not.toContain('private-batch-');
    expect(JSON.stringify(manager.store.list())).not.toContain('private-batch-');
  });

  it('does not extend the login expiry on batch saves or borrow credentials from saved models after expiry', async () => {
    const { directory } = setup();
    let now = 1000;
    const account = {
      id: 'expiring-batch',
      clientId: 'fixture.apps.googleusercontent.com',
      accessToken: 'private-expiring-access',
      refreshToken: 'private-expiring-refresh',
    };
    const manager = createModelManager(directory, codec, async () => {}, {
      loginGoogleAccount: async () => account,
      now: () => now,
    });
    const login = await manager.googleLogin({ clientId: account.clientId });
    const expiresAt = now + 10 * 60 * 1000;
    now = expiresAt - 2;
    manager.saveModel({ ...googleEntry, googleAccounts: [login.account] });
    now++;
    manager.saveModel({ ...googleEntry, name: 'models/second', googleAccounts: [login.account] });
    now = expiresAt;
    expect(() =>
      manager.saveModel({ ...googleEntry, name: 'models/expired-third', googleAccounts: [login.account] }),
    ).toThrow('Account credentials expired or unavailable');
    expect(manager.store.read()).toHaveLength(2);
    // Editing an existing model still resolves only that model's saved credentials.
    const saved = manager.store.list()[0];
    manager.saveModel({ ...saved, displayName: 'Edited after login expiry' });
    expect(manager.store.list()[0].displayName).toBe('Edited after login expiry');
  });

  it('prefers a saved model\'s edited credentials over the retained pending login', async () => {
    const { directory } = setup();
    const account = {
      id: 'edited-batch',
      clientId: 'fixture.apps.googleusercontent.com',
      accessToken: 'private-original-access',
      refreshToken: 'private-original-refresh',
    };
    const manager = createModelManager(directory, codec, async () => {}, {
      loginGoogleAccount: async () => account,
    });
    const login = await manager.googleLogin({ clientId: account.clientId });
    manager.saveModel({ ...googleEntry, googleAccounts: [login.account] });
    manager.saveModel({
      ...googleEntry,
      googleAccounts: [{ ...account, accessToken: 'private-edited-access', refreshToken: 'private-edited-refresh' }],
    });
    manager.saveModel({ ...manager.store.list()[0], displayName: 'Edited label' });
    const saved = (manager.store.read()[0].googleAccounts as GoogleAccount[])[0];
    expect(codec.decryptString(saved.accessToken!)).toBe('private-edited-access');
    expect(codec.decryptString(saved.refreshToken!)).toBe('private-edited-refresh');
  });

  it('resolves saved masked tokens for quota checks without saving unsaved edits', async () => {
    const { directory } = setup();
    let received: GoogleAccount | undefined;
    const manager = createModelManager(directory, codec, async () => {}, {
      loginGoogleAccount: async () => {
        throw new Error('Not used');
      },
      refreshGoogleAccount: async (account) => {
        received = account;
        return { ...account, accessToken: 'private-fresh', expiresAt: 999999 };
      },
      fetchGoogleQuota: async (account) => ({ accountId: account.id, checkedAt: 123, buckets: [] }),
      now: Date.now,
    });
    manager.saveModel({
      ...googleEntry,
      googleAccounts: [{ id: 'saved', accessToken: 'private-access', refreshToken: 'private-refresh' }],
    });
    const masked = (manager.store.list()[0].googleAccounts as GoogleAccount[])[0];
    await manager.googleTestAccount({ modelName: googleEntry.name, account: { ...masked, label: 'Unsaved' } });
    expect(received).toMatchObject({
      accessToken: 'private-access',
      refreshToken: 'private-refresh',
      label: 'Unsaved',
    });
    expect((manager.store.read()[0].googleAccounts as GoogleAccount[])[0].label).toBeUndefined();
    await manager.googleTestAccount({ modelName: googleEntry.name, accountId: 'saved' });
    expect(codec.decryptString((manager.store.read()[0].googleAccounts as GoogleAccount[])[0].accessToken!)).toBe(
      'private-fresh',
    );
  });

  it('prepares native login before returning a masked pending account and saves its project and encrypted credentials', async () => {
    const { directory } = setup();
    const native = {
      id: 'native-pending',
      authMode: 'antigravity' as const,
      clientId: 'native.apps.googleusercontent.com',
      clientSecret: 'private-native-client',
      accessToken: 'private-native-access',
      refreshToken: 'private-native-refresh',
      expiresAt: Date.now() + 3600000,
    };
    const login = vi.fn(async () => native);
    const prepare = vi.fn(async (account: GoogleAccount) => ({
      ...account,
      project: 'prepared-native-project',
      cloudCodeEndpoint: 'https://daily-cloudcode-pa.googleapis.com',
    }));
    const manager = createModelManager(directory, codec, async () => {}, {
      loginGoogleAccount: login,
      prepareGoogleAccount: prepare,
    });
    const result = await manager.googleLogin({ authMode: 'antigravity', label: 'Personal' });
    expect(login).toHaveBeenCalledWith(
      expect.objectContaining({ authMode: 'antigravity', signal: expect.any(AbortSignal) }),
      expect.any(Function),
    );
    expect(prepare).toHaveBeenCalledWith(
      native,
      expect.objectContaining({ allowOnboard: true, signal: expect.any(AbortSignal) }),
    );
    expect(JSON.stringify(result)).not.toContain('private-');
    expect(result.account).toMatchObject({
      authMode: 'antigravity',
      project: 'prepared-native-project',
      cloudCodeEndpoint: 'https://daily-cloudcode-pa.googleapis.com',
      accessToken: '********',
      refreshToken: '********',
      clientSecret: '********',
    });
    expect(fs.existsSync(manager.store.filename)).toBe(false);
    manager.saveModel({ ...googleEntry, googleAccounts: [result.account] });
    const stored = (manager.store.read()[0].googleAccounts as GoogleAccount[])[0];
    expect(stored).toMatchObject({
      authMode: 'antigravity',
      project: 'prepared-native-project',
      cloudCodeEndpoint: 'https://daily-cloudcode-pa.googleapis.com',
    });
    for (const field of ['accessToken', 'refreshToken', 'clientSecret'] as const)
      expect(codec.decryptString(stored[field]!)).toBe(native[field]);
    expect(fs.readFileSync(manager.store.filename, 'utf8')).not.toContain('private-');
  });

  it('does not enroll legacy custom OAuth logins automatically', async () => {
    const { directory } = setup();
    const prepare = vi.fn();
    const manager = createModelManager(directory, codec, async () => {}, {
      loginGoogleAccount: async () => ({
        id: 'custom-pending',
        clientId: 'custom.apps.googleusercontent.com',
        accessToken: 'private-custom-access',
        expiresAt: Date.now() + 3600000,
      }),
      prepareGoogleAccount: prepare,
    });
    await manager.googleLogin({ clientId: 'custom.apps.googleusercontent.com' });
    expect(prepare).not.toHaveBeenCalled();
  });

  it.each([
    ['accessToken', 'private-edited-access'],
    ['refreshToken', 'private-edited-refresh'],
    ['clientSecret', 'private-edited-secret'],
    ['clientId', 'edited.apps.googleusercontent.com'],
    ['project', 'edited-project'],
    ['authMode', 'custom'],
    ['cloudCodeEndpoint', 'https://cloudcode-pa.googleapis.com'],
  ])('refuses unsaved %s changes before refresh or preparation can start', async (field, value) => {
    const { directory } = setup();
    const refresh = vi.fn();
    const prepare = vi.fn();
    const manager = createModelManager(directory, codec, async () => {}, {
      refreshGoogleAccount: refresh,
      prepareGoogleAccount: prepare,
    });
    manager.saveModel({
      ...googleEntry,
      googleAccounts: [
        {
          id: 'save-first',
          clientId: 'original.apps.googleusercontent.com',
          clientSecret: 'private-original-secret',
          accessToken: 'private-original-access',
          refreshToken: 'private-original-refresh',
          project: 'original-project',
          authMode: 'antigravity',
          cloudCodeEndpoint: 'https://daily-cloudcode-pa.googleapis.com',
        },
      ],
    });
    const before = fs.readFileSync(manager.store.filename, 'utf8');
    const masked = (manager.store.list()[0].googleAccounts as GoogleAccount[])[0];
    await expect(
      manager.googlePrepareAccount({
        modelName: googleEntry.name,
        account: { ...masked, [field]: value },
        allowOnboard: true,
      }),
    ).rejects.toThrow('Save your edited account');
    expect(refresh).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(fs.readFileSync(manager.store.filename, 'utf8')).toBe(before);
  });

  it('prepares edited credentials after Save and retains the fresh credentials through a masked resave', async () => {
    const { directory } = setup();
    const prepare = vi.fn(async (account: GoogleAccount) => ({
      ...account,
      project: 'new-prepared-project',
      cloudCodeEndpoint: 'https://daily-cloudcode-pa.googleapis.com',
    }));
    const manager = createModelManager(directory, codec, async () => {}, {
      refreshGoogleAccount: async (account) => account,
      prepareGoogleAccount: prepare,
    });
    manager.saveModel({
      ...googleEntry,
      googleAccounts: [
        {
          id: 'edited-saved',
          clientId: 'original.apps.googleusercontent.com',
          clientSecret: 'private-original-secret',
          accessToken: 'private-original-access',
          refreshToken: 'private-original-refresh',
        },
      ],
    });
    const edited: GoogleAccount = {
      id: 'edited-saved',
      clientId: 'edited.apps.googleusercontent.com',
      clientSecret: 'private-edited-secret',
      accessToken: 'private-edited-access',
      refreshToken: 'private-edited-refresh',
      authMode: 'antigravity',
    };
    manager.saveModel({ ...googleEntry, googleAccounts: [edited] });
    const result = await manager.googlePrepareAccount({
      modelName: googleEntry.name,
      accountId: edited.id,
      allowOnboard: true,
    });
    expect(prepare).toHaveBeenCalledWith(edited, expect.objectContaining({ allowOnboard: true }));
    expect(JSON.stringify(result)).not.toContain('private-');
    manager.saveModel({ ...googleEntry, googleAccounts: [result.account] });
    const stored = (manager.store.read()[0].googleAccounts as GoogleAccount[])[0];
    expect(stored).toMatchObject({
      project: 'new-prepared-project',
      authMode: 'antigravity',
      clientId: edited.clientId,
      cloudCodeEndpoint: 'https://daily-cloudcode-pa.googleapis.com',
    });
    for (const field of ['accessToken', 'refreshToken', 'clientSecret'] as const)
      expect(codec.decryptString(stored[field]!)).toBe(edited[field]);
  });

  it.each([
    ['project', 'concurrent-project'],
    ['cloudCodeEndpoint', 'https://cloudcode-pa.googleapis.com'],
    ['authMode', 'custom'],
    ['clientId', 'concurrent.apps.googleusercontent.com'],
    ['clientSecret', 'private-concurrent-secret'],
    ['accessToken', 'private-concurrent-access'],
    ['refreshToken', 'private-concurrent-refresh'],
  ])('does not overwrite a saved %s edit with a stale preparation result', async (field, value) => {
    const { directory } = setup();
    let finish!: (account: GoogleAccount & { project: string; cloudCodeEndpoint: string }) => void;
    let started!: () => void;
    const preparing = new Promise<void>((resolve) => {
      started = resolve;
    });
    const manager = createModelManager(directory, codec, async () => {}, {
      refreshGoogleAccount: async (account) => account,
      prepareGoogleAccount: () =>
        new Promise((resolve) => {
          finish = resolve;
          started();
        }),
    });
    const original: GoogleAccount = {
      id: 'concurrent-preparation',
      clientId: 'original.apps.googleusercontent.com',
      clientSecret: 'private-original-secret',
      accessToken: 'private-original-access',
      refreshToken: 'private-original-refresh',
      project: 'original-project',
      authMode: 'antigravity',
      cloudCodeEndpoint: 'https://daily-cloudcode-pa.googleapis.com',
    };
    manager.saveModel({ ...googleEntry, googleAccounts: [original] });
    const result = manager.googlePrepareAccount({
      modelName: googleEntry.name,
      accountId: original.id,
      allowOnboard: true,
    });
    await preparing;
    manager.saveModel({ ...googleEntry, googleAccounts: [{ ...original, [field]: value }] });
    const savedAfterEdit = fs.readFileSync(manager.store.filename, 'utf8');
    finish({
      ...original,
      accessToken: 'private-stale-access',
      project: 'stale-prepared-project',
      cloudCodeEndpoint: 'https://daily-cloudcode-pa.googleapis.com',
    });
    await expect(result).rejects.toThrow('changed while preparation was running');
    expect(fs.readFileSync(manager.store.filename, 'utf8')).toBe(savedAfterEdit);
    // A failed operation must not leave stale credentials reusable through the pending-account path.
    expect(() =>
      manager.saveModel({
        ...googleEntry,
        name: 'models/no-stale-pending',
        googleAccounts: [{ id: original.id, accessToken: '********' }],
      }),
    ).toThrow('expired or unavailable');
  });

  it.each(['failure', 'cancel-preparation', 'cancel-refresh', 'success'] as const)(
    'retains a saved account’s rotated token when account preparation ends with %s',
    async (outcome) => {
      const { directory } = setup();
      const original: GoogleAccount = {
        id: 'rotating-preparation',
        clientId: 'fixture.apps.googleusercontent.com',
        clientSecret: 'private-client-secret',
        accessToken: 'private-old-access',
        refreshToken: 'private-old-refresh',
        expiresAt: 1,
        project: 'original-project',
        authMode: 'antigravity',
        cloudCodeEndpoint: 'https://cloudcode-pa.googleapis.com',
      };
      const rotated: GoogleAccount = {
        ...original,
        accessToken: 'private-rotated-access',
        refreshToken: 'private-rotated-refresh',
        expiresAt: Date.now() + 3600000,
      };
      let finishRefresh!: (account: GoogleAccount) => void;
      let finishPreparation!: (account: GoogleAccount & { project: string; cloudCodeEndpoint: string }) => void;
      let failPreparation!: (error: Error) => void;
      let started!: () => void;
      const preparing = new Promise<void>((resolve) => {
        started = resolve;
      });
      const prepare = vi.fn(
        () =>
          new Promise<GoogleAccount & { project: string; cloudCodeEndpoint: string }>((resolve, reject) => {
            finishPreparation = resolve;
            failPreparation = reject;
            started();
          }),
      );
      const manager = createModelManager(directory, codec, async () => {}, {
        refreshGoogleAccount: () =>
          new Promise((resolve) => {
            finishRefresh = resolve;
          }),
        prepareGoogleAccount: prepare,
      });
      manager.saveModel({ ...googleEntry, googleAccounts: [original] });
      const result = manager.googlePrepareAccount({
        modelName: googleEntry.name,
        accountId: original.id,
        allowOnboard: true,
      });
      if (outcome === 'cancel-refresh') manager.googleLoginCancel();
      finishRefresh(rotated);
      if (outcome !== 'cancel-refresh') {
        await preparing;
        // Rotation is durable before the next Google operation has returned.
        const duringPreparation = (manager.store.read()[0].googleAccounts as GoogleAccount[])[0];
        expect(codec.decryptString(duringPreparation.refreshToken!)).toBe(rotated.refreshToken);
        expect(duringPreparation.project).toBe(original.project);
        if (outcome === 'failure') failPreparation(new Error('Preparation fixture failed'));
        else {
          if (outcome === 'cancel-preparation') manager.googleLoginCancel();
          finishPreparation({
            ...rotated,
            project: 'new-prepared-project',
            cloudCodeEndpoint: 'https://daily-cloudcode-pa.googleapis.com',
          });
        }
      }
      if (outcome === 'success') await expect(result).resolves.toMatchObject({ success: true });
      else await expect(result).rejects.toThrow(outcome === 'failure' ? 'Preparation fixture failed' : /cancelled/i);
      const stored = (manager.store.read()[0].googleAccounts as GoogleAccount[])[0];
      expect(codec.decryptString(stored.refreshToken!)).toBe(rotated.refreshToken);
      expect(codec.decryptString(stored.accessToken!)).toBe(rotated.accessToken);
      expect(stored.expiresAt).toBe(rotated.expiresAt);
      expect(stored.project).toBe(outcome === 'success' ? 'new-prepared-project' : original.project);
      expect(stored.cloudCodeEndpoint).toBe(
        outcome === 'success' ? 'https://daily-cloudcode-pa.googleapis.com' : original.cloudCodeEndpoint,
      );
      expect(fs.readFileSync(manager.store.filename, 'utf8')).not.toContain('private-');
      if (outcome === 'cancel-refresh') expect(prepare).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['clientId', 'edited.apps.googleusercontent.com'],
    ['clientSecret', 'private-edited-secret'],
    ['accessToken', 'private-edited-access'],
    ['refreshToken', 'private-edited-refresh'],
  ])('does not persist a stale rotation over a %s edit made during refresh', async (field, value) => {
    const { directory } = setup();
    let finishRefresh!: (account: GoogleAccount) => void;
    const prepare = vi.fn();
    const manager = createModelManager(directory, codec, async () => {}, {
      refreshGoogleAccount: () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        }),
      prepareGoogleAccount: prepare,
    });
    const original: GoogleAccount = {
      id: 'concurrent-refresh-prepare',
      clientId: 'original.apps.googleusercontent.com',
      clientSecret: 'private-original-secret',
      accessToken: 'private-original-access',
      refreshToken: 'private-original-refresh',
      expiresAt: 1,
    };
    manager.saveModel({ ...googleEntry, googleAccounts: [original] });
    const result = manager.googlePrepareAccount({
      modelName: googleEntry.name,
      accountId: original.id,
      allowOnboard: true,
    });
    manager.saveModel({ ...googleEntry, googleAccounts: [{ ...original, [field]: value }] });
    const afterEdit = fs.readFileSync(manager.store.filename, 'utf8');
    finishRefresh({
      ...original,
      accessToken: 'private-stale-rotated-access',
      refreshToken: 'private-stale-rotated-refresh',
      expiresAt: Date.now() + 3600000,
    });
    await expect(result).rejects.toThrow('changed while preparation was running');
    expect(prepare).not.toHaveBeenCalled();
    expect(fs.readFileSync(manager.store.filename, 'utf8')).toBe(afterEdit);
  });

  it('retains a valid rotation but preserves a project edited during refresh and stops preparation', async () => {
    const { directory } = setup();
    let finishRefresh!: (account: GoogleAccount) => void;
    const prepare = vi.fn();
    const manager = createModelManager(directory, codec, async () => {}, {
      refreshGoogleAccount: () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        }),
      prepareGoogleAccount: prepare,
    });
    const original: GoogleAccount = {
      id: 'refresh-project-edit',
      clientId: 'original.apps.googleusercontent.com',
      accessToken: 'private-original-access',
      refreshToken: 'private-original-refresh',
      expiresAt: 1,
      project: 'original-project',
    };
    manager.saveModel({ ...googleEntry, googleAccounts: [original] });
    const result = manager.googlePrepareAccount({
      modelName: googleEntry.name,
      accountId: original.id,
      allowOnboard: true,
    });
    manager.saveModel({ ...googleEntry, googleAccounts: [{ ...original, project: 'edited-project' }] });
    finishRefresh({
      ...original,
      accessToken: 'private-rotated-access',
      refreshToken: 'private-rotated-refresh',
      expiresAt: Date.now() + 3600000,
    });
    await expect(result).rejects.toThrow('changed while preparation was running');
    expect(prepare).not.toHaveBeenCalled();
    const stored = (manager.store.read()[0].googleAccounts as GoogleAccount[])[0];
    expect(stored.project).toBe('edited-project');
    expect(codec.decryptString(stored.refreshToken!)).toBe('private-rotated-refresh');
  });

  it('does not create a saved or pending account from an unsuccessful unsaved preparation refresh', async () => {
    const { directory } = setup();
    const manager = createModelManager(directory, codec, async () => {}, {
      refreshGoogleAccount: async (account) => ({
        ...account,
        accessToken: 'private-new-access',
        refreshToken: 'private-new-refresh',
      }),
      prepareGoogleAccount: async () => {
        throw new Error('Preparation fixture failed');
      },
    });
    await expect(
      manager.googlePrepareAccount({
        account: {
          id: 'never-saved',
          clientId: 'fixture.apps.googleusercontent.com',
          refreshToken: 'private-original-refresh',
        },
        allowOnboard: true,
      }),
    ).rejects.toThrow('Preparation fixture failed');
    expect(fs.existsSync(manager.store.filename)).toBe(false);
    expect(() =>
      manager.saveModel({ ...googleEntry, googleAccounts: [{ id: 'never-saved', refreshToken: '********' }] }),
    ).toThrow('expired or unavailable');
  });

  it.each(['login', 'prepare'] as const)(
    'discards a cancelled %s bootstrap result that completes late',
    async (operation) => {
      const { directory } = setup();
      const account = {
        id: `cancelled-${operation}`,
        clientId: 'fixture.apps.googleusercontent.com',
        accessToken: 'private-cancelled-access',
        refreshToken: 'private-cancelled-refresh',
        expiresAt: Date.now() + 3600000,
        authMode: 'antigravity' as const,
      };
      let finish!: (account: GoogleAccount & { project: string; cloudCodeEndpoint: string }) => void;
      let started!: () => void;
      let signal!: AbortSignal;
      const preparing = new Promise<void>((resolve) => {
        started = resolve;
      });
      const manager = createModelManager(directory, codec, async () => {}, {
        loginGoogleAccount: async () => account,
        refreshGoogleAccount: async (value) => value,
        prepareGoogleAccount: (_account, options) =>
          new Promise((resolve) => {
            finish = resolve;
            signal = options!.signal!;
            started();
          }),
      });
      if (operation === 'prepare') manager.saveModel({ ...googleEntry, googleAccounts: [account] });
      const before = operation === 'prepare' ? fs.readFileSync(manager.store.filename, 'utf8') : undefined;
      const result =
        operation === 'login'
          ? manager.googleLogin({ authMode: 'antigravity' })
          : manager.googlePrepareAccount({ modelName: googleEntry.name, accountId: account.id, allowOnboard: true });
      await preparing;
      manager.googleLoginCancel();
      expect(signal.aborted).toBe(true);
      finish({
        ...account,
        project: 'cancelled-project',
        cloudCodeEndpoint: 'https://daily-cloudcode-pa.googleapis.com',
      });
      await expect(result).rejects.toThrow(/cancelled/i);
      if (before) expect(fs.readFileSync(manager.store.filename, 'utf8')).toBe(before);
      else expect(fs.existsSync(manager.store.filename)).toBe(false);
      expect(() =>
        manager.saveModel({
          ...googleEntry,
          name: 'models/cancelled-result',
          googleAccounts: [{ id: account.id, accessToken: '********' }],
        }),
      ).toThrow('expired or unavailable');
    },
  );

  it('cancels an active login and rejects overlapping login attempts', async () => {
    const { directory } = setup();
    const manager = createModelManager(directory, codec, async () => {}, {
      loginGoogleAccount: (options: GoogleLoginOptions) =>
        new Promise((_resolve, reject) =>
          options.signal!.addEventListener('abort', () => reject(new Error('Cancelled'))),
        ),
      refreshGoogleAccount: async (value) => value,
      fetchGoogleQuota: async (value) => ({ accountId: value.id, checkedAt: 1, buckets: [] }),
      now: Date.now,
    });
    const result = manager.googleLogin({ clientId: 'fixture.apps.googleusercontent.com' });
    await expect(manager.googleLogin({ clientId: 'fixture.apps.googleusercontent.com' })).rejects.toThrow('already');
    manager.googleLoginCancel();
    await expect(result).rejects.toThrow('Cancelled');
  });
  it('keeps encrypted keys and headers through edits, copies, renames and export', () => {
    const { manager } = setup();
    manager.store.save(entry);
    const raw = fs.readFileSync(manager.store.filename, 'utf8');
    expect(raw).not.toContain('private-key');
    expect(raw).not.toContain('private-header');
    const listed = manager.store.list()[0];
    expect(listed.apiKey).toBe('********');
    expect(listed.customHeaders).toEqual({ 'x-project': '********' });
    manager.store.save({ ...listed, name: 'models/copy', copyFrom: entry.name });
    manager.store.save({ ...listed, name: 'models/renamed', originalName: entry.name, displayName: 'Renamed' });
    expect(manager.store.read().map((m) => m.name)).toEqual(['models/renamed', 'models/copy']);
    for (const model of manager.store.read()) expect(codec.decryptString(model.apiKey!)).toBe('private-key');
    const exported = manager.store.export();
    expect(exported.models[0]).not.toHaveProperty('apiKey');
    expect(exported.models[0]).not.toHaveProperty('customHeaders');
    expect(JSON.stringify(exported)).not.toContain('private-');
  });

  it('migrates grouped provider exports, including disabled groups and field aliases', () => {
    const payload = {
      providers: [
        {
          id: 'local',
          provider: 'ollama',
          apiUrl: 'http://localhost:11434/v1',
          enabled: false,
          models: [{ id: 'llama', supportsImages: false, extraHeaders: { 'x-id': 'hi' } }],
        },
      ],
    };
    const models = normalizeModelConfig(payload);
    expect(models[0]).toMatchObject({
      name: 'models/local-llama',
      externalModelName: 'llama',
      enabled: false,
      supportsVision: false,
      customHeaders: { 'x-id': 'hi' },
    });
    expect(models[0]).not.toHaveProperty('extraHeaders');
    expect(normalizeModelConfig(Buffer.from(JSON.stringify(payload)).toString('base64'))).toEqual(models);
  });

  it('bulk import is atomic when any model fails validation', () => {
    const { manager } = setup();
    manager.store.save(entry);
    const before = fs.readFileSync(manager.store.filename, 'utf8');
    expect(() =>
      manager.store.import({
        models: [
          { ...entry, name: 'models/new' },
          { ...entry, apiUrl: 'file:///secret' },
        ],
      }),
    ).toThrow();
    expect(fs.readFileSync(manager.store.filename, 'utf8')).toBe(before);
    expect(fs.readdirSync(path.dirname(manager.store.filename))).not.toContain('.tmp');
  });

  it('does not overwrite malformed configuration or import duplicate names', () => {
    const { manager } = setup();
    fs.writeFileSync(manager.store.filename, '{broken');
    expect(() => manager.store.save(entry)).toThrow();
    expect(fs.readFileSync(manager.store.filename, 'utf8')).toBe('{broken');
    fs.writeFileSync(manager.store.filename, '{"models":[]}');
    expect(() => manager.store.import([entry, entry])).toThrow('Duplicate');
    expect(manager.store.list()).toEqual([]);
  });

  it('retargets fallback references on rename and removes deleted references', () => {
    const { manager } = setup();
    manager.store.save(entry);
    manager.store.save({ ...entry, name: 'models/other', fallbackModels: [entry.name] });
    manager.store.save({ ...manager.store.list()[0], originalName: entry.name, name: 'models/new' });
    expect(manager.store.read()[1].fallbackModels).toEqual(['models/new']);
    manager.store.delete('models/new');
    expect(manager.store.read()[0].fallbackModels).toEqual([]);
  });

  it('does not accept a masked or foreign encrypted key for a new model', () => {
    const { manager } = setup();
    expect(() => manager.store.save({ ...entry, apiKey: '********' })).toThrow('Enter a key');
    expect(() => manager.store.save({ ...entry, apiKey: 'enc:foreign' })).toThrow('cannot be imported');
  });
});

describe('provider discovery and saved credentials', () => {
  const workersAccount = '0123456789abcdef0123456789abcdef';
  const workersPath = `/client/v4/accounts/${workersAccount}/ai`;

  it('uses the Workers AI catalog for the preset and existing official Custom endpoints only', () => {
    const expected = `https://api.cloudflare.com${workersPath}/models/search?format=openrouter&task=Text+Generation&per_page=100&page=1`;
    expect(modelListUrl(`https://api.cloudflare.com${workersPath}/v1/chat/completions`, 'openai', 'workers-ai')).toBe(
      expected,
    );
    expect(modelListUrl(`https://api.cloudflare.com${workersPath}/v1`, 'openai', 'custom')).toBe(expected);
    expect(modelListUrl(`https://api.cloudflare.com.example${workersPath}/v1`, 'openai', 'custom')).toContain(
      '/ai/v1/models',
    );
    expect(modelListUrl(`http://api.cloudflare.com${workersPath}/v1`, 'openai', 'custom')).toContain('/ai/v1/models');
  });

  it('rejects an unfinished account URL before saving, importing, or discovering', async () => {
    const { manager } = setup();
    const template = manager.presets().find((preset) => preset.id === 'workers-ai')!;
    expect(template).toMatchObject({ label: 'Cloudflare Workers AI', apiFormat: 'openai', keyRequired: true });
    const input = { ...entry, provider: template.id, apiUrl: template.defaultUrl };
    expect(() => manager.saveModel(input)).toThrow('Account ID');
    expect(() => manager.store.import({ models: [input] })).toThrow('Account ID');
    await expect(manager.discoverModels(input)).rejects.toThrow('Account ID');
    await expect(
      manager.discoverModels({ ...input, apiUrl: `https://api.cloudflare.com${workersPath}/v1`, apiKey: '' }),
    ).rejects.toThrow('API token');
  });

  it('authenticates Workers AI catalog pages and uses model names instead of native UUIDs', async () => {
    const requests: string[] = [];
    const url = await server((req, res) => {
      expect(req.headers.authorization).toBe('Bearer private-workers-token');
      const request = new URL(req.url!, 'http://localhost');
      expect(request.pathname).toBe(`${workersPath}/models/search`);
      expect(request.searchParams.get('format')).toBe('openrouter');
      expect(request.searchParams.get('task')).toBe('Text Generation');
      requests.push(req.url!);
      const page = Number(request.searchParams.get('page'));
      res.end(
        JSON.stringify({
          success: true,
          result:
            page === 1
              ? [
                  { id: 'model-uuid-1', name: '@cf/text-one', task: { name: 'Text Generation' } },
                  { id: 'image-uuid', name: '@cf/image-model', task: { name: 'Text-to-Image' } },
                ]
              : [{ id: 'model-uuid-2', name: '@cf/text-two', task: { name: 'Text Generation' } }],
          result_info: { page, per_page: 2, total_count: 3, total_pages: 2 },
        }),
      );
    });
    const { manager } = setup();
    const input = {
      provider: 'workers-ai',
      apiUrl: `${url}${workersPath}/v1/chat/completions`,
      apiKey: 'private-workers-token',
    };
    expect((await manager.discoverModels(input)).models.map((model) => model.id)).toEqual([
      '@cf/text-one',
      '@cf/text-two',
    ]);
    expect(requests).toHaveLength(2);
    const result = await manager.testModel({ ...input, externalModelName: '@cf/text-two' });
    expect(result).toMatchObject({
      success: true,
      message: 'Model listing verified (2 models). Generation was not tested.',
    });
    expect(JSON.stringify(result)).not.toContain('private-workers-token');
  });

  it('preserves Workers AI marketplace metadata and follows pages without result_info', async () => {
    const pages: number[] = [];
    const url = await server((req, res) => {
      const page = Number(new URL(req.url!, 'http://localhost').searchParams.get('page'));
      pages.push(page);
      res.end(
        JSON.stringify({
          data:
            page === 1
              ? Array.from({ length: 100 }, (_, i) => ({
                  id: `@cf/text-${i}`,
                  name: `Text ${i}`,
                  context_length: 32768,
                  top_provider: { max_completion_tokens: 4096 },
                  architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
                }))
              : [
                  { id: '@cf/last', architecture: { output_modalities: ['text'] } },
                  { id: '@cf/image', architecture: { output_modalities: ['image'] } },
                ],
        }),
      );
    });
    const { manager } = setup();
    const found = await manager.discoverModels({
      provider: 'workers-ai',
      apiUrl: `${url}${workersPath}/v1`,
      apiKey: 'secret',
    });
    expect(pages).toEqual([1, 2]);
    expect(found.models).toHaveLength(101);
    expect(found.models[0]).toMatchObject({
      id: '@cf/text-0',
      displayName: 'Text 0',
      contextWindow: 32768,
      maxOutputTokens: 4096,
      supportsVision: true,
    });
  });

  it.each([
    { authorization: 'Bearer private-header-token' },
    { 'X-Auth-Key': 'private-global-key', 'x-AUTH-email': 'test@example.test' },
  ])('uses saved Workers AI authentication headers with no API-key field: %j', async (customHeaders) => {
    let requests = 0;
    const url = await server((req, res) => {
      requests++;
      expect(new URL(req.url!, 'http://localhost').pathname).toBe(`${workersPath}/models/search`);
      const expected = Object.fromEntries(
        Object.entries(customHeaders).map(([key, value]) => [key.toLowerCase(), value]),
      );
      const authenticated = Object.entries(expected).every(([key, value]) => req.headers[key] === value);
      if (!expected.authorization) expect(req.headers.authorization).toBeUndefined();
      res.writeHead(authenticated ? 200 : 401);
      res.end(JSON.stringify({ data: [{ id: '@cf/text-one' }] }));
    });
    const { manager } = setup();
    manager.saveModel({
      ...entry,
      provider: 'workers-ai',
      externalModelName: '@cf/text-one',
      apiUrl: `${url}${workersPath}/v1`,
      apiKey: 'none',
      customHeaders,
    });
    const masked = manager.store.list()[0];
    expect(Object.values(masked.customHeaders!)).toEqual(Object.keys(customHeaders).map(() => '********'));
    expect((await manager.discoverModels(masked)).models.map((model) => model.id)).toEqual(['@cf/text-one']);
    const result = await manager.testModel(masked);
    expect(result).toMatchObject({
      success: true,
      message: 'Model listing verified (1 models). Generation was not tested.',
    });
    expect(JSON.stringify(result)).not.toContain('private-');
    expect(requests).toBe(2);
    const invalidHeaders = Object.fromEntries(Object.keys(customHeaders).map((key) => [key, 'invalid']));
    await expect(manager.testModel({ ...masked, customHeaders: invalidHeaders })).rejects.toThrow('HTTP 401');
    expect(requests).toBe(3);
  });

  it.each([401, 403, 404, 405])('never treats a Workers AI HTTP %i as a successful connection', async (status) => {
    const url = await server((_req, res) => {
      res.writeHead(status);
      res.end(JSON.stringify({ errors: [{ message: 'private-workers-token' }] }));
    });
    const { manager } = setup();
    const request = manager.testModel({
      provider: 'workers-ai',
      apiUrl: `${url}${workersPath}/v1`,
      apiKey: 'private-workers-token',
    });
    await expect(request).rejects.toThrow(`HTTP ${status}`);
    await expect(request).rejects.not.toThrow('private-workers-token');
    await expect(request).rejects.toThrow(
      status === 401 || status === 403 ? 'Workers AI' : 'generation was not tested',
    );
  });

  it.each(['failure', 'repeat', 'empty', 'wrong-page'])(
    'rejects a Workers AI %s catalog rather than reporting success',
    async (kind) => {
      const url = await server((req, res) => {
        const page = Number(new URL(req.url!, 'http://localhost').searchParams.get('page'));
        res.end(
          JSON.stringify({
            success: kind !== 'failure',
            result: kind === 'empty' ? [] : [{ name: '@cf/text-one' }],
            result_info: { page: kind === 'wrong-page' ? 3 : page, total_count: 5 },
          }),
        );
      });
      const { manager } = setup();
      await expect(
        manager.discoverModels({ provider: 'workers-ai', apiUrl: `${url}${workersPath}/v1`, apiKey: 'secret' }),
      ).rejects.toThrow(/failed|repeated|incomplete|unexpected/);
    },
  );

  it('never forwards Workers AI credentials across a catalog redirect', async () => {
    let redirected = false;
    const destination = await server((_req, res) => {
      redirected = true;
      res.end('{}');
    });
    const url = await server((_req, res) => {
      res.writeHead(302, { Location: destination });
      res.end();
    });
    const { manager } = setup();
    await expect(
      manager.discoverModels({
        provider: 'workers-ai',
        apiUrl: `${url}${workersPath}/v1`,
        apiKey: 'private-workers-token',
      }),
    ).rejects.toThrow('HTTP 302');
    expect(redirected).toBe(false);
  });

  it('discovers a large OpenRouter-style catalog with metadata and skips non-chat outputs', async () => {
    const catalog = Array.from({ length: 450 }, (_, index) => ({
      id: `vendor/model-${index}`,
      name: `Model ${index}`,
      context_length: 128000,
      top_provider: { max_completion_tokens: 8192 },
      architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
      supported_parameters: ['tools', 'reasoning'],
    }));
    const url = await server((req, res) => {
      expect(req.url).toBe('/api/v1/models');
      expect(req.headers.authorization).toBe('Bearer catalog-key');
      res.end(
        JSON.stringify({
          data: [...catalog, catalog[0], { id: 'image-only', architecture: { output_modalities: ['image'] } }],
        }),
      );
    });
    const { manager } = setup();
    const found = await manager.discoverModels({
      provider: 'openrouter',
      apiUrl: `${url}/api/v1/chat/completions`,
      apiKey: 'catalog-key',
    });
    expect(found.models).toHaveLength(450);
    expect(found.models[449]).toEqual({
      id: 'vendor/model-449',
      displayName: 'Model 449',
      contextWindow: 128000,
      maxOutputTokens: 8192,
      supportsVision: true,
      supportsThinking: true,
    });
  });

  it('accepts Together-style top-level arrays and keeps chat models with context limits', async () => {
    const url = await server((_req, res) =>
      res.end(
        JSON.stringify([
          { id: 'org/chat-model', display_name: 'Chat model', type: 'chat', context_length: 64000 },
          { id: 'org/embedding-model', type: 'embedding' },
          { id: 'org/image-model', type: 'image' },
        ]),
      ),
    );
    const { manager } = setup();
    const found = await manager.discoverModels({
      provider: 'together',
      apiUrl: `${url}/v1/chat/completions`,
      apiKey: 'test',
    });
    expect(found.models).toEqual([{ id: 'org/chat-model', displayName: 'Chat model', contextWindow: 64000 }]);
  });

  it('uses the DashScope listing API on the configured origin and reads every advertised page', async () => {
    const paths: string[] = [];
    const url = await server((req, res) => {
      expect(req.headers.authorization).toBe('Bearer regional-key');
      const requested = new URL(req.url!, 'http://localhost');
      expect(requested.pathname).toBe('/api/v1/models');
      expect(requested.searchParams.get('capabilities')).toBe('TG');
      expect(requested.searchParams.get('page_size')).toBe('100');
      paths.push(requested.searchParams.get('page_no')!);
      const page = requested.searchParams.get('page_no');
      res.end(
        JSON.stringify({
          output: {
            total: 2,
            models: [
              {
                model: `qwen-${page}`,
                name: `Friendly Qwen ${page}`,
                model_info: { context_window: 32768 },
                inference_metadata: { request_modality: ['Text', 'Image'] },
              },
            ],
          },
        }),
      );
    });
    const { manager } = setup();
    const found = await manager.discoverModels({
      provider: 'dashscope',
      apiFormat: 'openai',
      apiUrl: `${url}/compatible-mode/v1/chat/completions`,
      apiKey: 'regional-key',
    });
    expect(paths).toEqual(['1', '2']);
    expect(found.models).toEqual(
      [1, 2].map((i) => ({
        id: `qwen-${i}`,
        displayName: `Friendly Qwen ${i}`,
        contextWindow: 32768,
        supportsVision: true,
      })),
    );
  });

  it('uses Fireworks resource names, Bearer listing auth, and continuation tokens', async () => {
    const pages: string[] = [];
    const url = await server((req, res) => {
      expect(req.headers.authorization).toBe('Bearer fireworks-key');
      const requested = new URL(req.url!, 'http://localhost');
      expect(requested.pathname).toBe('/v1/accounts/fireworks/models');
      expect(requested.searchParams.get('pageSize')).toBe('200');
      const cursor = requested.searchParams.get('pageToken') || '';
      pages.push(cursor);
      res.end(
        JSON.stringify({
          models: [
            {
              name: `accounts/fireworks/models/chat-${pages.length}`,
              displayName: 'Example chat',
              kind: 'HF_BASE_MODEL',
              state: 'READY',
              supportsServerless: true,
            },
            { name: 'embedding', kind: 'EMBEDDING_MODEL' },
            { name: 'private-only', supportsServerless: false },
          ],
          ...(cursor ? {} : { nextPageToken: 'cursor+/=' }),
        }),
      );
    });
    const { manager } = setup();
    const found = await manager.discoverModels({
      provider: 'fireworks',
      apiUrl: `${url}/inference/v1/chat/completions`,
      apiKey: 'fireworks-key',
    });
    expect(pages).toEqual(['', 'cursor+/=']);
    expect(found.models.map((value) => value.id)).toEqual([
      'accounts/fireworks/models/chat-1',
      'accounts/fireworks/models/chat-2',
    ]);
  });

  it('rejects repeated model page tokens instead of looping or returning a partial catalog', async () => {
    let calls = 0;
    const url = await server((_req, res) => {
      calls++;
      res.end(JSON.stringify({ models: [{ name: 'accounts/fireworks/models/one' }], nextPageToken: 'repeat' }));
    });
    const { manager } = setup();
    await expect(
      manager.discoverModels({ provider: 'fireworks', apiUrl: `${url}/inference/v1`, apiKey: 'test' }),
    ).rejects.toThrow('invalid model page token');
    expect(calls).toBe(2);
  });

  it('keeps HF context conservative and maps Novita/SambaNova catalog fields', async () => {
    const url = await server((_req, res) =>
      res.end(
        JSON.stringify({
          data: [
            { id: 'hf/model', providers: [{ context_length: 32768 }, { context_length: 65536 }] },
            { id: 'hf/unknown-route', providers: [{ context_length: 32768 }, {}] },
            { id: 'novita/model', title: 'Novita model', context_size: 8192 },
            { id: 'samba/model', context_length: 16384, max_completion_tokens: 4096 },
            { id: 'deepseek/model', context_window: 131072, max_output_tokens: 8192 },
            { id: 'hf/incomplete', providers: [null, { context_length: 32768 }] },
          ],
        }),
      ),
    );
    const { manager } = setup();
    const found = await manager.discoverModels({ provider: 'custom', apiUrl: `${url}/v1` });
    expect(found.models[0]).toMatchObject({ contextWindow: 32768 });
    expect(found.models[1]).not.toHaveProperty('contextWindow');
    expect(found.models[2]).toMatchObject({ displayName: 'Novita model', contextWindow: 8192 });
    expect(found.models[3]).toMatchObject({ contextWindow: 16384, maxOutputTokens: 4096 });
    expect(found.models[4]).toMatchObject({ contextWindow: 131072, maxOutputTokens: 8192 });
    expect(found.models[5]).not.toHaveProperty('contextWindow');
  });

  it('probes saved masked credentials and verifies the chosen model without generating', async () => {
    const requests: string[] = [];
    const url = await server((req, res) => {
      requests.push(`${req.method} ${req.url}`);
      expect(req.headers.authorization).toBe('Bearer private-key');
      expect(req.headers['x-project']).toBe('private-header');
      res.end(JSON.stringify({ data: [{ id: 'test' }] }));
    });
    const { manager } = setup();
    manager.store.save({ ...entry, apiUrl: url });
    const result = await manager.testModel(manager.store.list()[0]);
    expect(result.success).toBe(true);
    expect(result.message).toContain('Generation was not tested');
    expect(requests).toEqual(['GET /v1/models']);
    expect((await manager.testModel({ ...manager.store.list()[0], externalModelName: 'missing' })).success).toBe(false);
  });

  it.each([301, 400, 401, 403, 404, 405, 422, 429, 500])(
    'rejects HTTP %i instead of claiming a working model',
    async (status) => {
      const url = await server((_req, res) => {
        res.writeHead(status);
        res.end('{}');
      });
      const { manager } = setup();
      await expect(manager.testModel({ provider: 'openai', apiUrl: url })).rejects.toThrow(`HTTP ${status}`);
    },
  );

  it('rejects HTML success pages and malformed/empty model lists', async () => {
    const url = await server((_req, res) => res.end('<html>login</html>'));
    const { manager } = setup();
    await expect(manager.discoverModels({ provider: 'custom', apiUrl: url })).rejects.toThrow('JSON model list');
  });

  it('bounds incoming bodies and never follows redirects with credentials', async () => {
    const url = await server((_req, res) => res.end('x'.repeat(2 * 1024 * 1024 + 1)));
    await expect(requestJson(url)).rejects.toThrow('exceeds');
    let redirected = false;
    const target = await server((_req, res) => {
      redirected = true;
      res.end('{}');
    });
    const redirect = await server((_req, res) => {
      res.writeHead(302, { Location: target });
      res.end();
    });
    expect((await requestJson(redirect, { Authorization: 'Bearer secret' })).status).toBe(302);
    expect(redirected).toBe(false);
  });

  it.each([
    ['https://x.test/v1/chat/completions', 'openai', 'https://x.test/v1/models'],
    ['https://x.test/anthropic/v1/messages', 'anthropic', 'https://x.test/anthropic/v1/models'],
    ['https://x.test/v1beta/models/a:generateContent', 'google', 'https://x.test/v1beta/models'],
    ['https://x.test/v3/openai/chat/completions', 'openai', 'https://x.test/v3/openai/models'],
    ['https://x.test/openai/v1/chat/completions', 'openai', 'https://x.test/openai/v1/models'],
    ['https://x.test/compatible-mode/v1/chat/completions', 'openai', 'https://x.test/compatible-mode/v1/models'],
  ])('normalizes model discovery path %s', (url, format, expected) => expect(modelListUrl(url, format)).toBe(expected));
});

describe('authenticated gateway integration', () => {
  it('imports gateway aliases, encrypts the token, and keeps secrets out of the renderer', async () => {
    const url = await server((req, res) => {
      expect(req.url).toBe('/models');
      expect(req.headers.authorization).toBe('Bearer gateway-secret');
      res.end(
        JSON.stringify({
          models: [
            {
              name: 'models/fast',
              displayName: 'Fast',
              contextWindow: 8192,
              supportsVision: false,
              supportsThinking: true,
            },
          ],
        }),
      );
    });
    const { directory, manager } = setup();
    await expect(manager.importGatewayModels({ url, token: 'gateway-secret', dashboardUrl: url })).resolves.toEqual({
      success: true,
      count: 1,
    });
    const model = manager.store.list()[0];
    expect(model).toMatchObject({
      provider: 'google',
      apiFormat: 'google',
      externalModelName: 'fast',
      apiUrl: `${url}/v1beta`,
      apiKey: '********',
    });
    expect(model).toMatchObject({ gateway: true, contextWindow: 8192, supportsVision: false, supportsThinking: true });
    expect(manager.getGateway().token).toBe('********');
    expect(fs.readFileSync(path.join(directory, 'gateway_connection.json'), 'utf8')).not.toContain('gateway-secret');
    expect((await manager.testGateway()).success).toBe(true);
    expect(() => manager.saveGateway({ url: 'https://different.test', token: '********' })).toThrow('new gateway');
  });

  it('fails closed when local credential decryption fails', async () => {
    const { directory } = setup();
    const manager = createModelManager(
      directory,
      { ...codec, decryptString: () => 'DECRYPTION_FAILED' },
      async () => {},
    );
    new ModelStore(manager.store.filename, codec).save(entry);
    await expect(manager.discoverModels(manager.store.list()[0])).rejects.toThrow('cannot be decrypted');
  });
});

describe('reasoning effort persistence and upstream update check', () => {
  it('persists OpenAI reasoning effort updates via setReasoningEffort and validates declared efforts', () => {
    const { manager } = setup();
    manager.saveModel({
      ...entry,
      supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'ultra'],
      defaultReasoningEffort: 'low',
      reasoningEffort: 'low',
    });
    manager.store.setReasoningEffort(
      {
        name: entry.name,
        provider: entry.provider,
        apiUrl: entry.apiUrl,
        externalModelName: entry.externalModelName,
      },
      'ultra',
    );
    expect(manager.store.list()[0].reasoningEffort).toBe('ultra');
    expect(() =>
      manager.store.setReasoningEffort(
        {
          name: entry.name,
          provider: entry.provider,
          apiUrl: entry.apiUrl,
          externalModelName: entry.externalModelName,
        },
        'minimal',
      ),
    ).toThrow(/supportedReasoningEfforts/);
  });

  it('checks Thanhh2615/CustGrav main branch commits and restricts openUpstreamUrl', async () => {
    const opened: string[] = [];
    const upstreamUrl = await server((req, res) => {
      expect(req.url).toBe('/repos/Thanhh2615/CustGrav/commits/main');
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          sha: 'def4567890abcdef1234567890abcdef12345678',
          html_url: 'https://github.com/Thanhh2615/CustGrav/commit/def4567890abcdef1234567890abcdef12345678',
          commit: {
            message: 'feat: upstream update\n\nmore details',
            committer: { date: '2026-12-03T01:00:00Z' },
          },
        }),
      );
    });
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'model-management-'));
    directories.push(directory);
    const manager = createModelManager(directory, codec, async (url) => {
      opened.push(url);
    }, { upstreamCommitUrl: `${upstreamUrl}/repos/Thanhh2615/CustGrav/commits/main` });

    const result = await manager.checkUpstreamUpdate();
    expect(result).toMatchObject({
      success: true,
      repo: 'Thanhh2615/CustGrav',
      branch: 'main',
      latestCommit: 'def4567',
      latestMessage: 'feat: upstream update',
      upToDate: false,
    });
    await expect(
      manager.openUpstreamUrl('https://github.com/Thanhh2615/CustGrav/compare/0c5a962...main'),
    ).resolves.toEqual({ success: true });
    expect(opened).toEqual(['https://github.com/Thanhh2615/CustGrav/compare/0c5a962...main']);
    await expect(manager.openUpstreamUrl('https://evil.example/phish')).rejects.toThrow(/Thanhh2615\/CustGrav/);
    await expect(
      manager.openUpstreamUrl('https://github.com:8443/Thanhh2615/CustGrav'),
    ).rejects.toThrow(/Thanhh2615\/CustGrav/);
  });

  it('returns commit notes, compare commits, and guards applyUpstreamUpdate fail-closed', async () => {
    const serverUrl = await server((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url?.includes('/compare/')) {
        res.end(
          JSON.stringify({
            ahead_by: 2,
            commits: [
              { sha: '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', commit: { message: 'fix: first item\nbody' } },
              { sha: '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', commit: { message: 'feat: second item' } },
            ],
          }),
        );
        return;
      }
      res.end(
        JSON.stringify({
          sha: '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          html_url: 'https://github.com/Thanhh2615/CustGrav/commit/2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          commit: {
            message: 'feat: second item\n\nDetailed release notes line.',
            committer: { date: '2026-12-07T02:00:00Z' },
          },
        }),
      );
    });
    const fakeRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'custgrav-repo-'));
    directories.push(fakeRepo);
    fs.mkdirSync(path.join(fakeRepo, 'packages', 'runtime', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(fakeRepo, 'packages', 'runtime', 'dist', 'manifest.json'), '{"version":1,"files":[]}\n');

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'model-management-'));
    directories.push(directory);

    // 1. Fail-closed when checkout cannot auto-update
    const manualManager = createModelManager(directory, codec, async () => {}, {
      upstreamCommitUrl: `${serverUrl}/commits/main`,
      upstreamCompareUrl: `${serverUrl}/compare/0000000...main`,
      upstreamBaseCommit: '0000000',
      inspectAutoUpdate: () => ({
        canAutoUpdate: false,
        mode: 'manual',
        reason: 'Local checkout has uncommitted changes.',
        updateCommand: 'git pull --ff-only && npm run build && custgrav up',
      }),
    });
    const checked = await manualManager.checkUpstreamUpdate();
    expect(checked).toMatchObject({
      success: true,
      latestCommit: '2222222',
      latestNotes: 'Detailed release notes line.',
      aheadBy: 2,
      canAutoUpdate: false,
      autoUpdateMode: 'manual',
      autoUpdateReason: 'Local checkout has uncommitted changes.',
    });
    expect(checked.commits).toEqual([
      { sha: '2222222', message: 'feat: second item' },
      { sha: '1111111', message: 'fix: first item' },
    ]);
    await expect(manualManager.applyUpstreamUpdate()).resolves.toMatchObject({
      success: false,
      error: 'Local checkout has uncommitted changes.',
    });

    // 2. Auto-runs npm ci --ignore-scripts before npm run build when package-lock.json changes (using full SHAs)
    const fromFull = '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const toFull = '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const lockCalls: string[] = [];
    const lockHooks: { fromCommit: string; toCommit: string }[] = [];
    let lockHeadReads = 0;
    const lockManager = createModelManager(directory, codec, async () => {}, {
      upstreamBaseCommit: '1111111',
      inspectAutoUpdate: () => ({
        canAutoUpdate: true,
        mode: 'desktop-staged',
        repoRoot: fakeRepo,
        resources: fakeRepo,
        currentBranch: 'main',
        updateCommand: 'git pull --ff-only && npm run build && custgrav up',
      }),
      runCommand: async (file, args) => {
        lockCalls.push(`${file} ${args.join(' ')}`);
        if (args.includes('HEAD')) {
          lockHeadReads += 1;
          return { stdout: lockHeadReads === 1 ? fromFull : toFull, stderr: '' };
        }
        if (args.includes('origin/main')) return { stdout: toFull, stderr: '' };
        if (args.includes('package-lock.json')) return { stdout: 'package-lock.json', stderr: '' };
        return { stdout: '', stderr: '' };
      },
    });
    await expect(
      lockManager.applyUpstreamUpdate(async (ctx) => {
        lockHooks.push({ fromCommit: ctx.fromCommit, toCommit: ctx.toCommit });
        return { mode: 'desktop-staged', message: 'Staged update with refreshed dependencies.' };
      }),
    ).resolves.toMatchObject({
      success: true,
      mode: 'desktop-staged',
      fromCommit: '1111111',
      toCommit: '2222222',
      message: 'Staged update with refreshed dependencies.',
    });
    const mergeIdx = lockCalls.findIndex((c) => c.includes(`merge --ff-only ${toFull}`));
    const ciIdx = lockCalls.findIndex((c) => c.includes('ci --ignore-scripts'));
    const buildIdx = lockCalls.findIndex((c) => c.includes('run build'));
    expect(lockCalls.some((c) => c.includes(`diff --name-only ${fromFull} ${toFull}`))).toBe(true);
    expect(mergeIdx).toBeGreaterThanOrEqual(0);
    expect(ciIdx).toBeGreaterThan(mergeIdx);
    expect(buildIdx).toBeGreaterThan(ciIdx);
    expect(lockHooks).toEqual([{ fromCommit: '1111111', toCommit: '2222222' }]);

    // 2a. Auto-runs npm ci --ignore-scripts when checkout is already at origin/main, running runtime is older, and lockfile changed
    const staleLockCalls: string[] = [];
    const staleLockManager = createModelManager(directory, codec, async () => {}, {
      upstreamBaseCommit: '1111111',
      inspectAutoUpdate: () => ({
        canAutoUpdate: true,
        mode: 'standalone-reload',
        repoRoot: fakeRepo,
        currentBranch: 'main',
        updateCommand: 'git pull --ff-only && npm run build && custgrav up',
      }),
      runCommand: async (file, args) => {
        staleLockCalls.push(`${file} ${args.join(' ')}`);
        if (args.includes('HEAD') || args.includes('origin/main')) return { stdout: toFull, stderr: '' };
        if (args.includes('package-lock.json')) return { stdout: 'package-lock.json', stderr: '' };
        return { stdout: '', stderr: '' };
      },
    });
    await expect(staleLockManager.applyUpstreamUpdate()).resolves.toMatchObject({
      success: true,
      mode: 'built',
      fromCommit: '1111111',
      toCommit: '2222222',
    });
    expect(staleLockCalls.some((c) => c.includes('merge'))).toBe(false);
    const staleCiIdx = staleLockCalls.findIndex((c) => c.includes('ci --ignore-scripts'));
    const staleBuildIdx = staleLockCalls.findIndex((c) => c.includes('run build'));
    expect(staleCiIdx).toBeGreaterThanOrEqual(0);
    expect(staleBuildIdx).toBeGreaterThan(staleCiIdx);

    // 2a-fail. Returns LOCKFILE_INSTALL_FAILED and skips build when npm ci --ignore-scripts fails
    const failCiCalls: string[] = [];
    const failCiManager = createModelManager(directory, codec, async () => {}, {
      upstreamBaseCommit: '1111111',
      inspectAutoUpdate: () => ({
        canAutoUpdate: true,
        mode: 'standalone-reload',
        repoRoot: fakeRepo,
        currentBranch: 'main',
        updateCommand: 'git pull --ff-only && npm run build && custgrav up',
      }),
      runCommand: async (file, args) => {
        const line = `${file} ${args.join(' ')}`;
        failCiCalls.push(line);
        if (args.includes('HEAD') || args.includes('origin/main')) return { stdout: toFull, stderr: '' };
        if (args.includes('package-lock.json')) return { stdout: 'package-lock.json', stderr: '' };
        if (line.includes('ci --ignore-scripts')) throw new Error('ENOTFOUND registry.npmjs.org');
        return { stdout: '', stderr: '' };
      },
    });
    await expect(failCiManager.applyUpstreamUpdate()).resolves.toMatchObject({
      success: false,
      code: 'LOCKFILE_INSTALL_FAILED',
      fromCommit: '1111111',
      toCommit: '2222222',
      error: expect.stringContaining('ENOTFOUND registry.npmjs.org'),
      updateCommand: 'npm ci --ignore-scripts && npm run build && custgrav up',
    });
    expect(failCiCalls.some((c) => c.includes('run build'))).toBe(false);

    // 2b. Does NOT falsely report up-to-date when checkout is already at origin/main and skips npm ci when lockfile is unchanged
    let staleBuilt = false;
    let staleRanCi = false;
    const staleRuntimeManager = createModelManager(directory, codec, async () => {}, {
      upstreamBaseCommit: '1111111',
      inspectAutoUpdate: () => ({
        canAutoUpdate: true,
        mode: 'standalone-reload',
        repoRoot: fakeRepo,
        currentBranch: 'main',
        updateCommand: 'git pull --ff-only && npm run build && custgrav up',
      }),
      runCommand: async (file, args) => {
        const line = `${file} ${args.join(' ')}`;
        if (args.includes('HEAD') || args.includes('origin/main')) return { stdout: toFull, stderr: '' };
        if (line.includes('ci --ignore-scripts')) staleRanCi = true;
        if (args.includes('npm run build') || (file === 'npm' && args.includes('build'))) staleBuilt = true;
        return { stdout: '', stderr: '' };
      },
    });
    await expect(staleRuntimeManager.applyUpstreamUpdate()).resolves.toMatchObject({
      success: true,
      mode: 'built',
      fromCommit: '1111111',
      toCommit: '2222222',
    });
    expect(staleRanCi).toBe(false);
    expect(staleBuilt).toBe(true);

    // 3. Clean fast-forward merge (full SHA) + build + hook + single-flight lock
    let releaseFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    let headReads = 0;
    const cleanCalls: string[] = [];
    const hookCalls: { fromCommit: string; toCommit: string; repoRoot: string }[] = [];
    const cleanManager = createModelManager(directory, codec, async () => {}, {
      upstreamBaseCommit: '1111111',
      inspectAutoUpdate: () => ({
        canAutoUpdate: true,
        mode: 'desktop-staged',
        repoRoot: fakeRepo,
        resources: fakeRepo,
        currentBranch: 'main',
        updateCommand: 'git pull --ff-only && npm run build && custgrav up',
      }),
      runCommand: async (file, args) => {
        cleanCalls.push(`${file} ${args.join(' ')}`);
        if (args.includes('fetch')) {
          await fetchGate;
          return { stdout: '', stderr: '' };
        }
        if (args.includes('HEAD')) {
          headReads += 1;
          return { stdout: headReads === 1 ? fromFull : toFull, stderr: '' };
        }
        if (args.includes('origin/main')) return { stdout: toFull, stderr: '' };
        return { stdout: '', stderr: '' };
      },
    });
    const firstRun = cleanManager.applyUpstreamUpdate(async (ctx) => {
      hookCalls.push({ fromCommit: ctx.fromCommit, toCommit: ctx.toCommit, repoRoot: ctx.repoRoot });
      return { mode: 'desktop-staged', message: 'Staged update.' };
    });
    const secondRun = await cleanManager.applyUpstreamUpdate();
    expect(secondRun).toMatchObject({ success: false, error: expect.stringContaining('already running') });
    releaseFetch();
    await expect(firstRun).resolves.toMatchObject({
      success: true,
      mode: 'desktop-staged',
      fromCommit: '1111111',
      toCommit: '2222222',
      message: 'Staged update.',
    });
    expect(cleanCalls.some((c) => c.includes(`merge --ff-only ${toFull}`))).toBe(true);
    expect(hookCalls).toEqual([{ fromCommit: '1111111', toCommit: '2222222', repoRoot: fakeRepo }]);

    // 4. Deterministic build (empty build-info commit ""): uses installedCommit for upToDate & triggers rebuild when repo version differs
    fs.writeFileSync(path.join(fakeRepo, 'package.json'), JSON.stringify({ name: 'custgrav', version: '9.9.9' }));
    let versionMismatchBuilt = false;
    const emptyCommitManager = createModelManager(directory, codec, async () => {}, {
      upstreamBaseCommit: '',
      upstreamCommitUrl: 'http://127.0.0.1:1/unused',
      inspectAutoUpdate: () => ({
        canAutoUpdate: true,
        mode: 'desktop-staged',
        repoRoot: fakeRepo,
        resources: fakeRepo,
        currentBranch: 'main',
        updateCommand: 'git pull --ff-only && npm run build && custgrav up',
      }),
      runCommand: async (file, args) => {
        if (args.includes('HEAD') || args.includes('origin/main')) return { stdout: toFull, stderr: '' };
        if (args.includes('npm run build') || (file === 'npm' && args.includes('build'))) versionMismatchBuilt = true;
        return { stdout: '', stderr: '' };
      },
    });
    await expect(
      emptyCommitManager.applyUpstreamUpdate(async () => ({ mode: 'desktop-staged', message: 'Rebuilt 9.9.9.' })),
    ).resolves.toMatchObject({ success: true, mode: 'desktop-staged', toCommit: '2222222' });
    expect(versionMismatchBuilt).toBe(true);

    // 4b. When installedCommit matches origin/main, checkUpstreamUpdate reports upToDate: true even with empty build-info commit
    const lowercaseServer = await new Promise<http.Server>((resolve) => {
      const s = http.createServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            sha: toFull,
            html_url: `https://github.com/Thanhh2615/custgrav/commit/${toFull}`,
            commit: { message: 'chore(release): v2.0.3 [skip release]' },
          }),
        );
      });
      s.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (lowercaseServer.address() as AddressInfo).port;
      const trackedManager = createModelManager(directory, codec, async () => {}, {
        upstreamBaseCommit: '',
        upstreamCommitUrl: `http://127.0.0.1:${port}/commit`,
        inspectAutoUpdate: () => ({
          canAutoUpdate: true,
          mode: 'desktop-staged',
          repoRoot: fakeRepo,
          resources: fakeRepo,
          currentBranch: 'main',
          installedCommit: toFull,
          installedVersion: '2.0.3',
          updateCommand: 'git pull --ff-only && npm run build && custgrav up',
        }),
      });
      await expect(trackedManager.checkUpstreamUpdate()).resolves.toMatchObject({
        success: true,
        upToDate: true,
        currentCommit: '2222222',
        commitUrl: `https://github.com/Thanhh2615/custgrav/commit/${toFull}`,
      });
      await expect(trackedManager.openUpstreamUrl(`https://github.com/Thanhh2615/custgrav/releases/tag/v2.0.3`)).resolves.toEqual({
        success: true,
      });
    } finally {
      await new Promise<void>((resolve) => lowercaseServer.close(() => resolve()));
    }
  });

  it('tracks lastFailedBuildCommit on empty runtimeBase retries, exposes isUpdateInProgress, handles HTTP 429, and formats timeout seconds', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'model-management-'));
    directories.push(directory);
    const fakeRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'custgrav-retry-repo-'));
    directories.push(fakeRepo);
    const manifestPath = path.join(fakeRepo, 'packages', 'runtime', 'dist', 'manifest.json');
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(manifestPath, '{"version":1,"files":[]}\n');

    const baseFull = '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const buildFailFull = '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const ciFailFull = '3333333ccccccccccccccccccccccccccccccccc';
    const manifestFailFull = '4444444ddddddddddddddddddddddddddddddddd';

    let currentHead = baseFull;
    let currentTarget = buildFailFull;
    let lockDiffOut = '';
    let failBuildNext = true;
    let failCiNext = false;
    let removeManifestOnBuild = false;
    let observedInProgressDuringRun = false;
    const ranCommands: string[] = [];

    let retryManager!: ReturnType<typeof createModelManager>;
    retryManager = createModelManager(directory, codec, async () => {}, {
      upstreamBaseCommit: '',
      inspectAutoUpdate: () => ({
        canAutoUpdate: true,
        mode: 'standalone-reload',
        repoRoot: fakeRepo,
        currentBranch: 'main',
        updateCommand: 'git pull --ff-only && npm run build && custgrav up',
      }),
      runCommand: async (file, args) => {
        const line = `${file} ${args.join(' ')}`;
        ranCommands.push(line);
        if (retryManager.isUpdateInProgress()) observedInProgressDuringRun = true;
        if (args.includes('HEAD')) return { stdout: currentHead, stderr: '' };
        if (args.includes('origin/main')) return { stdout: currentTarget, stderr: '' };
        if (args.includes('--ff-only')) {
          currentHead = currentTarget;
          return { stdout: '', stderr: '' };
        }
        if (args.includes('package-lock.json')) return { stdout: lockDiffOut, stderr: '' };
        if (line.includes('ci --ignore-scripts')) {
          if (failCiNext) {
            failCiNext = false;
            throw new Error('simulated npm ci failure');
          }
          return { stdout: '', stderr: '' };
        }
        if (line.includes('run build')) {
          if (failBuildNext) {
            failBuildNext = false;
            throw new Error('simulated build failure');
          }
          if (removeManifestOnBuild) {
            removeManifestOnBuild = false;
            fs.rmSync(manifestPath, { force: true });
          } else if (!fs.existsSync(manifestPath)) {
            fs.writeFileSync(manifestPath, '{"version":1,"files":[]}\n');
          }
          return { stdout: '', stderr: '' };
        }
        return { stdout: '', stderr: '' };
      },
    });

    expect(retryManager.isUpdateInProgress()).toBe(false);
    // 1. npm run build fails after merge -> retry must rebuild rather than returning up-to-date
    await expect(retryManager.applyUpstreamUpdate()).resolves.toMatchObject({
      success: false,
      error: 'simulated build failure',
    });
    expect(observedInProgressDuringRun).toBe(true);
    expect(retryManager.isUpdateInProgress()).toBe(false);
    ranCommands.length = 0;
    await expect(retryManager.applyUpstreamUpdate()).resolves.toMatchObject({
      success: true,
      mode: 'built',
      toCommit: '2222222',
    });
    expect(ranCommands.some((c) => c.includes('run build'))).toBe(true);
    // Subsequent call after successful build returns up-to-date
    await expect(retryManager.applyUpstreamUpdate()).resolves.toMatchObject({
      success: true,
      mode: 'up-to-date',
      toCommit: '2222222',
    });

    // 2. npm ci fails after merge with empty runtimeBase -> retry must still rebuild (not up-to-date)
    currentTarget = ciFailFull;
    lockDiffOut = 'package-lock.json';
    failCiNext = true;
    await expect(retryManager.applyUpstreamUpdate()).resolves.toMatchObject({
      success: false,
      code: 'LOCKFILE_INSTALL_FAILED',
    });
    lockDiffOut = '';
    ranCommands.length = 0;
    await expect(retryManager.applyUpstreamUpdate()).resolves.toMatchObject({
      success: true,
      mode: 'built',
      toCommit: '3333333',
    });
    expect(ranCommands.some((c) => c.includes('ci --ignore-scripts'))).toBe(true);
    expect(ranCommands.some((c) => c.includes('run build'))).toBe(true);

    // 3. Missing manifest.json after build -> retry must rebuild rather than returning up-to-date
    currentTarget = manifestFailFull;
    removeManifestOnBuild = true;
    await expect(retryManager.applyUpstreamUpdate()).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('manifest.json'),
    });
    ranCommands.length = 0;
    await expect(retryManager.applyUpstreamUpdate()).resolves.toMatchObject({
      success: true,
      mode: 'built',
      toCommit: '4444444',
    });
    expect(ranCommands.some((c) => c.includes('run build'))).toBe(true);

    // 4. HTTP 429 rate-limit message in checkUpstreamUpdate
    const rateLimitedUrl = await server((_req, res) => {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'API rate limit exceeded' }));
    });
    const rateLimitedManager = createModelManager(directory, codec, async () => {}, {
      upstreamCommitUrl: `${rateLimitedUrl}/commits/main`,
    });
    await expect(rateLimitedManager.checkUpstreamUpdate()).rejects.toThrow(
      'GitHub API rate limit reached. Try again later.',
    );

    // 5. requestJson formats actual timeoutMs in seconds
    const hangingUrl = await server(() => {
      /* keep connection open */
    });
    await expect(requestJson(`${hangingUrl}/slow`, {}, false, 'GET', undefined, 1600)).rejects.toThrow(
      'Connection timed out after 2 seconds',
    );
  });
});

describe('parity fixes: store, schemaValidator, discovery, effort variants & formats', () => {
  it('supports setReasoningEffort for openai, anthropic (including legacy presets) and google when thinking enabled', () => {
    const { manager } = setup();
    for (const [name, provider, apiFormat] of [
      ['models/claude', 'anthropic', 'anthropic'],
      ['models/deepseek-legacy', 'deepseek', undefined],
      ['models/gemini', 'google', 'google'],
    ] as const) {
      manager.saveModel({
        ...entry,
        name,
        provider,
        ...(apiFormat ? { apiFormat } : {}),
        supportedReasoningEfforts: ['low', 'medium', 'high', 'max'],
      });
      manager.store.setReasoningEffort(
        {
          name,
          provider,
          apiUrl: entry.apiUrl,
          externalModelName: entry.externalModelName,
          ...(apiFormat ? { apiFormat } : {}),
        },
        'high',
      );
      expect(manager.store.list().find((m) => m.name === name)?.reasoningEffort).toBe('high');
    }
    expect(resolveApiFormat('deepseek')).toBe('anthropic');
    expect(resolveApiFormat('kimi')).toBe('anthropic');
    expect(resolveApiFormat('fireworks')).toBe('anthropic');
    expect(resolveApiFormat('lmstudio')).toBe('anthropic');
    expect(resolveApiFormat('llamacpp')).toBe('anthropic');
    expect(resolveApiFormat('openrouter')).toBe('openai');
  });

  it('matches only exact masked secrets and round-trips real secrets containing "..." or "***"', () => {
    expect(isMaskedSecret('********')).toBe(true);
    expect(isMaskedSecret('***')).toBe(true);
    expect(isMaskedSecret('sk-live...secret')).toBe(false);
    expect(isMaskedSecret('***secret***')).toBe(false);
    const { manager } = setup();
    manager.saveModel({
      ...entry,
      apiKey: 'sk-live...secret',
      customHeaders: { 'x-token': '***header...value***' },
    });
    const stored = manager.store.read()[0];
    expect(codec.decryptString(stored.apiKey!)).toBe('sk-live...secret');
    expect(codec.decryptString((stored.customHeaders as Record<string, string>)['x-token'])).toBe(
      '***header...value***',
    );
  });

  it('drops legacy fallbackModel in normalizeModelConfig, ignores empty strings, and tolerates invalid existing apiUrl', () => {
    const normalized = normalizeModelConfig({
      models: [
        { ...entry, fallbackModel: '' },
        { ...entry, name: 'models/with-fb', fallbackModel: 'models/test' },
      ],
    });
    expect(normalized[0]).not.toHaveProperty('fallbackModel');
    expect(normalized[0]).not.toHaveProperty('fallbackModels');
    expect(normalized[1]).not.toHaveProperty('fallbackModel');
    expect(normalized[1].fallbackModels).toEqual(['models/test']);

    const { manager } = setup();
    fs.writeFileSync(
      manager.store.filename,
      JSON.stringify({ models: [{ ...entry, apiUrl: 'not-a-valid-url', apiKey: '' }] }),
    );
    expect(() => manager.saveModel({ ...entry, apiKey: '' })).not.toThrow();
    fs.writeFileSync(
      manager.store.filename,
      JSON.stringify({ models: [{ ...entry, apiUrl: 'not-a-valid-url', apiKey: 'old-key' }] }),
    );
    expect(() => manager.saveModel({ ...entry, apiKey: '********' })).toThrow('fresh credentials');
  });

  it('serializes in-process store writes cleanly without dropping updates', async () => {
    const { manager } = setup();
    await Promise.all([
      manager.store.runSerialized(async () => {
        await new Promise((r) => setTimeout(r, 10));
        manager.store.save({ ...entry, name: 'models/one' });
      }),
      manager.store.runSerialized(() => {
        manager.store.save({ ...entry, name: 'models/two' });
      }),
    ]);
    expect(manager.store.read().map((m) => m.name)).toEqual(['models/one', 'models/two']);
  });

  it('validates empty-suffix names, falsy non-strings, Anthropic thinkingBudget, cloudcode Authorization, and header control chars', () => {
    for (const badName of ['models/', '/', 'provider/', 'models/   ']) {
      expect(validateCustomModel({ ...entry, name: badName }).valid).toBe(false);
    }
    for (const badField of ['externalModelName', 'displayName', 'apiKey', 'description'] as const) {
      for (const falsy of [false, 0, null]) {
        expect(validateCustomModel({ ...entry, [badField]: falsy }).valid).toBe(false);
      }
    }
    expect(validateCustomModel({ ...entry, provider: 'anthropic', thinkingBudget: 512 }).valid).toBe(false);
    expect(
      validateCustomModel({ ...entry, provider: 'anthropic', thinkingBudget: 4096, maxOutputTokens: 4096 }).valid,
    ).toBe(false);
    expect(
      validateCustomModel({ ...entry, provider: 'anthropic', thinkingBudget: 4096, maxOutputTokens: 8192 }).valid,
    ).toBe(true);
    expect(validateCustomModel({ ...entry, provider: 'anthropic', thinkingBudget: 0 }).valid).toBe(true);
    expect(
      validateCustomModel({ ...googleEntry, customHeaders: { authorization: 'Bearer hijack' } }).valid,
    ).toBe(false);
    for (const badVal of ['val\0x', 'val\x01x', 'val\x08x']) {
      expect(validateCustomModel({ ...entry, customHeaders: { 'X-Custom': badVal } }).valid).toBe(false);
    }
  });

  it('discovers paginated Anthropic, paginated Google with thinking/methods filter, non-chat filtered OpenAI, and Ollama /api/show metadata', async () => {
    const anthropicPages: string[] = [];
    const anthropicUrl = await server((req, res) => {
      const u = new URL(req.url!, 'http://localhost');
      const after = u.searchParams.get('after_id') || '';
      anthropicPages.push(after);
      res.end(
        JSON.stringify(
          after
            ? { data: [{ id: 'claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6', max_input_tokens: 200000, max_tokens: 64000 }], has_more: false }
            : { data: [{ id: 'claude-opus-4-6', display_name: 'Claude Opus 4.6', max_input_tokens: 1000000, max_tokens: 128000 }], has_more: true, last_id: 'claude-opus-4-6' },
        ),
      );
    });
    const { manager } = setup();
    const anthropicFound = await manager.discoverModels({ provider: 'anthropic', apiUrl: `${anthropicUrl}/v1/messages`, apiKey: 'k' });
    expect(anthropicPages).toEqual(['', 'claude-opus-4-6']);
    expect(anthropicFound.models).toEqual([
      { id: 'claude-opus-4-6', displayName: 'Claude Opus 4.6', contextWindow: 1000000, maxOutputTokens: 128000 },
      { id: 'claude-sonnet-4-6', displayName: 'Claude Sonnet 4.6', contextWindow: 200000, maxOutputTokens: 64000 },
    ]);

    const googlePages: string[] = [];
    const googleUrl = await server((req, res) => {
      const u = new URL(req.url!, 'http://localhost');
      const token = u.searchParams.get('pageToken') || '';
      googlePages.push(token);
      res.end(
        JSON.stringify(
          token
            ? {
                models: [
                  { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', inputTokenLimit: 1048576, outputTokenLimit: 65536, thinking: true, supportedGenerationMethods: ['generateContent', 'countTokens'] },
                  { name: 'models/text-embedding-004', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
                ],
              }
            : {
                models: [{ name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', inputTokenLimit: 1048576, outputTokenLimit: 65536, thinking: true, supportedGenerationMethods: ['generateContent'] }],
                nextPageToken: 'page-2',
              },
        ),
      );
    });
    const googleFound = await manager.discoverModels({ provider: 'google', apiUrl: `${googleUrl}/v1beta`, apiKey: 'g' });
    expect(googlePages).toEqual(['', 'page-2']);
    expect(googleFound.models).toEqual([
      { id: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', contextWindow: 1048576, maxOutputTokens: 65536, supportsThinking: true },
      { id: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', contextWindow: 1048576, maxOutputTokens: 65536, supportsThinking: true },
    ]);

    const openaiUrl = await server((_req, res) => {
      res.end(
        JSON.stringify({
          data: [
            { id: 'gpt-5' },
            { id: 'gpt-4o' },
            { id: 'text-embedding-3-small' },
            { id: 'dall-e-3' },
            { id: 'gpt-image-1' },
            { id: 'whisper-1' },
            { id: 'tts-1-hd' },
            { id: 'omni-moderation-latest' },
            { id: 'babbage-002' },
            { id: 'gpt-4o-transcribe' },
            { id: 'gpt-4o-realtime-preview' },
          ],
        }),
      );
    });
    const openaiFound = await manager.discoverModels({ provider: 'openai', apiUrl: `${openaiUrl}/v1/chat/completions`, apiKey: 'o' });
    expect(openaiFound.models.map((m) => m.id)).toEqual(['gpt-5', 'gpt-4o']);

    const ollamaUrl = await server(async (req, res) => {
      if (req.url === '/v1/models') {
        res.end(JSON.stringify({ data: [{ id: 'qwen3:8b' }, { id: 'nomic-embed-text' }] }));
        return;
      }
      if (req.url === '/api/show') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (body.model === 'qwen3:8b') {
          res.end(
            JSON.stringify({
              model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 40960 },
              capabilities: ['completion', 'thinking', 'vision'],
            }),
          );
          return;
        }
        res.end(JSON.stringify({ capabilities: ['embedding'], model_info: { 'bert.context_length': 8192 } }));
        return;
      }
      res.writeHead(404).end();
    });
    const ollamaFound = await manager.discoverModels({ provider: 'ollama', apiUrl: `${ollamaUrl}/v1/chat/completions`, apiKey: '' });
    expect(ollamaFound.models).toEqual([
      { id: 'qwen3:8b', displayName: 'qwen3:8b', contextWindow: 40960, supportsThinking: true, supportsVision: true },
    ]);
  });

  it('creates all declared effort variants without dropping high/xhigh and does not throw spuriously on contextWindow === 16384', () => {
    const { manager } = setup();
    manager.saveModel({
      ...entry,
      name: 'models/all-efforts',
      provider: 'anthropic',
      contextWindow: 16384,
      supportedReasoningEfforts: ['minimal', 'low', 'medium', 'high'],
    });
    expect(manager.createEffortVariants('models/all-efforts')).toEqual({ success: true, count: 4 });
    const created = manager.store.read().slice(1);
    expect(created.map((m) => m.reasoningEffort)).toEqual(['minimal', 'low', 'medium', 'high']);
    expect(created.every((m) => Number(m.maxOutputTokens) < 16384)).toBe(true);
  });

  it('does not assign Anthropic/Google thinkingBudget for openai-responses models in createEffortVariants and createEffortVariantsAsync', async () => {
    const { manager } = setup();
    manager.saveModel({
      ...entry,
      name: 'models/o3-responses',
      provider: 'openai',
      apiFormat: 'openai-responses',
      apiUrl: 'https://api.openai.com/v1/responses',
      externalModelName: 'o3',
      supportsThinking: true,
      thinkingBudget: 4096,
      supportedReasoningEfforts: ['low', 'high'],
    });
    expect(manager.createEffortVariants('models/o3-responses')).toEqual({ success: true, count: 2 });
    const syncVariants = manager.store
      .read()
      .filter((m) => m.name.startsWith('models/o3-responses-') && !m.name.startsWith('models/o3-responses-async'));
    expect(syncVariants).toHaveLength(2);
    expect(syncVariants.every((m) => m.thinkingBudget === undefined)).toBe(true);
    expect(syncVariants.every((m) => m.apiFormat === 'openai-responses')).toBe(true);

    manager.saveModel({
      ...entry,
      name: 'models/o3-responses-async',
      provider: 'openai',
      apiFormat: 'openai-responses',
      apiUrl: 'https://api.openai.com/v1/responses',
      externalModelName: 'o3',
      supportsThinking: true,
      thinkingBudget: 8192,
      supportedReasoningEfforts: ['low', 'medium'],
    });
    await expect(manager.createEffortVariantsAsync('models/o3-responses-async')).resolves.toEqual({
      success: true,
      count: 2,
    });
    const asyncVariants = manager.store.read().filter((m) => m.name.startsWith('models/o3-responses-async-'));
    expect(asyncVariants).toHaveLength(2);
    expect(asyncVariants.every((m) => m.thinkingBudget === undefined)).toBe(true);
    expect(asyncVariants.every((m) => m.apiFormat === 'openai-responses')).toBe(true);
  });

  it('extracts optional supportsPdf from file_input and PDF input modalities while leaving unspecified models undefined', async () => {
    const payload = {
      data: [
        { id: 'c2a/claude-sonnet-5-5', file_input: false },
        { id: 'c2a/claude-with-file', file_input: true },
        { id: 'modality-pdf', input_modalities: ['text', 'image', 'pdf'] },
        { id: 'modality-mime-pdf', architecture: { input_modalities: ['Text', 'Application/PDF'] } },
        { id: 'override-false', file_input: false, input_modalities: ['text', 'pdf'] },
        { id: 'explicit-false', supportsPdf: false, file_input: true },
        { id: 'vision-only', input_modalities: ['text', 'image'] },
        { id: 'plain-model' },
      ],
    };
    const parsed = parseModels(payload, 'custom');
    expect(parsed.map((model) => [model.id, model.supportsPdf])).toEqual([
      ['c2a/claude-sonnet-5-5', false],
      ['c2a/claude-with-file', true],
      ['modality-pdf', true],
      ['modality-mime-pdf', true],
      ['override-false', false],
      ['explicit-false', false],
      ['vision-only', undefined],
      ['plain-model', undefined],
    ]);
    expect('supportsPdf' in parsed[6]).toBe(false);
    expect('supportsPdf' in parsed[7]).toBe(false);

    const url = await server((_req, res) => {
      res.end(JSON.stringify(payload));
    });
    const { manager } = setup();
    const { models } = await manager.discoverModels({ provider: 'custom', apiUrl: `${url}/v1`, apiKey: 'k' });
    expect(models.find((model) => model.id === 'c2a/claude-sonnet-5-5')?.supportsPdf).toBe(false);
    expect(models.find((model) => model.id === 'modality-pdf')?.supportsPdf).toBe(true);
  });

  it('validates optional boolean supportsPdf on custom model configurations and rejects non-boolean values', () => {
    expect(validateCustomModel({ ...entry }).valid).toBe(true);
    expect(validateCustomModel({ ...entry, supportsPdf: true }).valid).toBe(true);
    expect(validateCustomModel({ ...entry, supportsPdf: false }).valid).toBe(true);
    for (const badValue of ['true', 'false', 1, 0, null, {}]) {
      const result = validateCustomModel({ ...entry, supportsPdf: badValue });
      expect(result.valid, `supportsPdf=${String(badValue)}`).toBe(false);
      expect(result.error).toContain('supportsPdf must be a boolean');
    }
  });

  it('preserves explicit supportsPdf metadata when importing gateway models', async () => {
    const url = await server((_req, res) => {
      res.end(
        JSON.stringify({
          models: [
            {
              name: 'models/no-pdf-alias',
              displayName: 'No PDF Alias',
              file_input: false,
            },
          ],
        }),
      );
    });
    const { manager } = setup();
    await manager.importGatewayModels({ url, token: 'gateway-secret', dashboardUrl: url });
    expect(manager.store.list()[0]?.supportsPdf).toBe(false);
  });

  it('parses reasoning effort schemas and enforces A3 supportsThinking precedence in parseModels and importGatewayModels', async () => {
    const parsed = parseModels(
      {
        data: [
          {
            id: 'models/no-think/claude-sonnet-4-6',
            supportsThinking: true,
            supported_parameters: ['tools', 'reasoning'],
            supported_reasoning_efforts: ['low', 'high'],
          },
          {
            id: 'reasoning-effort-param',
            supported_parameters: ['tools', 'reasoning_effort'],
          },
          {
            id: 'include-reasoning-param',
            supported_parameters: ['tools', 'include_reasoning'],
          },
          {
            id: 'thinking-param',
            supported_parameters: ['thinking'],
          },
          {
            id: 'explicit-non-thinking-params',
            supported_parameters: ['tools', 'temperature'],
          },
          {
            id: 'nested-efforts',
            thinking: true,
            reasoning: {
              supported_efforts: ['minimal', 'extra_high', 'max'],
              default_effort: 'extra-high',
            },
          },
          {
            id: 'unspecified-model',
          },
        ],
      },
      'custom',
    );
    expect(parsed.find((m) => m.id === 'no-think/claude-sonnet-4-6')?.supportsThinking).toBe(false);
    expect(parsed.find((m) => m.id === 'reasoning-effort-param')?.supportsThinking).toBe(true);
    expect(parsed.find((m) => m.id === 'include-reasoning-param')?.supportsThinking).toBe(true);
    expect(parsed.find((m) => m.id === 'thinking-param')?.supportsThinking).toBe(true);
    expect(parsed.find((m) => m.id === 'explicit-non-thinking-params')?.supportsThinking).toBe(false);
    expect(parsed.find((m) => m.id === 'nested-efforts')).toMatchObject({
      supportsThinking: true,
      supportedReasoningEfforts: ['minimal', 'xhigh', 'max'],
      defaultReasoningEffort: 'xhigh',
    });
    expect('supportsThinking' in parsed.find((m) => m.id === 'unspecified-model')!).toBe(false);

    const url = await server((_req, res) => {
      res.end(
        JSON.stringify({
          models: [
            {
              name: 'models/gateway-reasoning',
              displayName: 'Gateway Reasoning',
              supported_reasoning_efforts: ['low', 'extra_high'],
              default_reasoning_effort: 'extra-high',
            },
            {
              name: 'models/gateway-mismatch-default',
              displayName: 'Gateway Mismatch',
              supported_reasoning_efforts: ['low', 'high'],
              default_reasoning_effort: 'medium',
            },
          ],
        }),
      );
    });
    const { manager } = setup();
    await expect(manager.importGatewayModels({ url, token: 'gateway-secret', dashboardUrl: url })).resolves.toEqual({
      success: true,
      count: 2,
    });
    const imported = manager.store.list();
    expect(imported.find((m) => m.externalModelName === 'gateway-reasoning')).toMatchObject({
      supportsThinking: true,
      supportedReasoningEfforts: ['low', 'xhigh'],
      defaultReasoningEffort: 'xhigh',
    });
    expect(imported.find((m) => m.externalModelName === 'gateway-mismatch-default')).toMatchObject({
      supportsThinking: true,
      supportedReasoningEfforts: ['low', 'high'],
    });
    expect(imported.find((m) => m.externalModelName === 'gateway-mismatch-default')?.defaultReasoningEffort).toBeUndefined();
  });

  it('refreshes live provider capability metadata for saved API and codex-local models via refreshModelMetadata', async () => {
    const url = await server((_req, res) => {
      res.end(
        JSON.stringify({
          data: [
            {
              id: 'gpt-5.4',
              display_name: 'GPT 5.4',
              context_length: 400000,
              max_completion_tokens: 128000,
              input_modalities: ['text', 'image', 'pdf'],
              supported_parameters: ['tools', 'reasoning_effort'],
              supported_reasoning_efforts: ['low', 'medium', 'high', 'extra_high'],
              default_reasoning_effort: 'medium',
            },
          ],
        }),
      );
    });
    const { directory } = setup();
    const codexMock = vi.fn(async () => ({
      models: [
        {
          id: 'gpt-5.4-codex',
          displayName: 'GPT 5.4 Codex',
          contextWindow: 256000,
          maxOutputTokens: 64000,
          supportsVision: true,
          supportsThinking: true,
          supportedReasoningEfforts: ['low', 'high', 'xhigh'],
          defaultReasoningEffort: 'high',
        },
      ],
    }));
    const manager = createModelManager(directory, codec, async () => {}, {
      discoverCodexCliModels: codexMock,
    });
    manager.saveModel({
      ...entry,
      name: 'models/saved-gpt',
      apiUrl: `${url}/v1/chat/completions`,
      customHeaders: { 'x-tenant': 'tenant-secret' },
      rawUrl: true,
      externalModelName: 'GPT-5.4',
    });
    const refreshed = await manager.refreshModelMetadata('models/saved-gpt');
    expect(refreshed).toEqual({
      success: true,
      found: true,
      modelName: 'models/saved-gpt',
      externalModelName: 'gpt-5.4',
      supportsThinking: true,
      supportsVision: true,
      supportsPdf: true,
      contextWindow: 400000,
      maxOutputTokens: 128000,
      supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
      defaultReasoningEffort: 'medium',
    });
    // Does not silently mutate saved storage until user confirms save
    expect(manager.store.list()[0].supportedReasoningEfforts).toBeUndefined();

    manager.saveModel({
      name: 'models/saved-missing',
      provider: 'openai',
      apiUrl: `${url}/v1/chat/completions`,
      apiKey: 'private-key',
      externalModelName: 'does-not-exist',
      enabled: true,
    });
    await expect(manager.refreshModelMetadata('models/saved-missing')).resolves.toEqual({
      success: true,
      found: false,
      modelName: 'models/saved-missing',
      externalModelName: 'does-not-exist',
    });

    manager.saveModel({
      name: 'models/saved-codex',
      provider: 'openai-codex',
      apiFormat: 'openai-responses',
      authMode: 'codex-local',
      apiUrl: 'https://chatgpt.com/backend-api/codex/responses',
      apiKey: '',
      externalModelName: 'gpt-5.4-codex',
      enabled: true,
    });
    await expect(manager.refreshModelMetadata('models/saved-codex')).resolves.toMatchObject({
      success: true,
      found: true,
      modelName: 'models/saved-codex',
      externalModelName: 'gpt-5.4-codex',
      supportedReasoningEfforts: ['low', 'high', 'xhigh'],
      defaultReasoningEffort: 'high',
    });
    expect(codexMock).toHaveBeenCalledTimes(1);

    await expect(manager.refreshModelMetadata('models/non-existent')).rejects.toThrow(/no longer exists|not found/i);
  });

  it('does not fall back to saved googleProject in discoverModels when input.googleProject is explicitly empty string', async () => {
    const { manager } = setup();
    const requestBodies: Record<string, unknown>[] = [];
    const destination = await server(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      requestBodies.push(JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>);
      res.end(JSON.stringify({ models: { 'gemini-test': { displayName: 'Fixture Gemini' } } }));
    });
    manager.saveModel({
      ...googleEntry,
      apiUrl: destination,
      googleProject: 'stale-proj',
      googleAccounts: [
        { id: 'no-proj', accessToken: 'tok-no-proj', expiresAt: Date.now() + 3600000 },
        { id: 'with-proj', accessToken: 'tok-with-proj', project: 'acct-proj', expiresAt: Date.now() + 3600000 },
      ],
    });

    // Explicit empty string clears saved default project when account has no per-account project
    await manager.discoverModels({
      name: googleEntry.name,
      provider: 'google-cloudcode',
      apiUrl: destination,
      googleProject: '',
      googleAccounts: [{ id: 'no-proj', enabled: true }],
    });
    expect(requestBodies[0]).toEqual({});

    // Omitting googleProject (undefined) preserves saved default fallback
    await manager.discoverModels({
      name: googleEntry.name,
      provider: 'google-cloudcode',
      apiUrl: destination,
      googleAccounts: [{ id: 'no-proj', enabled: true }],
    });
    expect(requestBodies[1]).toEqual({ project: 'stale-proj' });

    // Explicit empty googleProject preserves per-account project precedence
    await manager.discoverModels({
      name: googleEntry.name,
      provider: 'google-cloudcode',
      apiUrl: destination,
      googleProject: '',
      googleAccounts: [{ id: 'with-proj', enabled: true }],
    });
    expect(requestBodies[2]).toEqual({ project: 'acct-proj' });
  });

  it('preserves stored and pending google account email when incoming account omits or empties it', async () => {
    const { directory } = setup();
    const pendingFresh = {
      id: 'pending-acc',
      email: 'pending@example.com',
      label: 'Pending',
      accessToken: 'pending-access',
      refreshToken: 'pending-refresh',
      expiresAt: Date.now() + 3600000,
    };
    const manager = createModelManager(directory, codec, async () => {}, {
      loginGoogleAccount: async () => pendingFresh,
    });

    const login = await manager.googleLogin({});
    manager.saveModel({
      ...googleEntry,
      googleAccounts: [
        { id: login.account.id, label: 'Pending Updated', accessToken: '********' },
        { id: 'stored-acc', email: 'stored@example.com', label: 'Stored', accessToken: 'stored-access' },
      ],
    });
    let savedAccounts = manager.store.read()[0].googleAccounts as GoogleAccount[];
    expect(savedAccounts.find((a) => a.id === login.account.id)?.email).toBe('pending@example.com');
    expect(savedAccounts.find((a) => a.id === 'stored-acc')?.email).toBe('stored@example.com');

    // Omitting email or sending empty string on subsequent save preserves stored email
    manager.saveModel({
      ...googleEntry,
      googleAccounts: [
        { id: login.account.id, label: 'Edited Label', accessToken: '********' },
        { id: 'stored-acc', email: '', label: 'Stored Edited', accessToken: '********' },
      ],
    });
    savedAccounts = manager.store.read()[0].googleAccounts as GoogleAccount[];
    expect(savedAccounts.find((a) => a.id === login.account.id)?.email).toBe('pending@example.com');
    expect(savedAccounts.find((a) => a.id === 'stored-acc')?.email).toBe('stored@example.com');

    // Explicit non-empty email updates as expected
    manager.saveModel({
      ...googleEntry,
      googleAccounts: [
        { id: login.account.id, email: 'override@example.com', label: 'Edited Label', accessToken: '********' },
      ],
    });
    savedAccounts = manager.store.read()[0].googleAccounts as GoogleAccount[];
    expect(savedAccounts.find((a) => a.id === login.account.id)?.email).toBe('override@example.com');
  });
});

describe('ModelStore reconcileGatewayModels', () => {
  const gatewayOrigin = 'http://127.0.0.1:51000';
  const gatewayUrl = `${gatewayOrigin}/v1beta`;
  const makeGatewayCandidate = (alias: string, overrides: Record<string, unknown> = {}) => ({
    name: `models/gateway-${alias}`,
    externalModelName: alias,
    displayName: `${alias} (Gateway)`,
    provider: 'google',
    apiFormat: 'google',
    gateway: true,
    contextWindow: 128000,
    supportsVision: false,
    supportsThinking: true,
    apiUrl: gatewayUrl,
    apiKey: 'gw-token-1',
    enabled: true,
    ...overrides,
  });

  it('adds gateway entries once, skips disk writes on identical input, preserves local overrides, updates credentials, skips manual collisions, and prunes same-origin stale aliases', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-reconcile-'));
    directories.push(directory);
    const nonDeterministicCodec = {
      encryptString: (value: string) => `enc:${Math.random().toString(36).slice(2)}:${Buffer.from(value).toString('base64')}`,
      decryptString: (value: string) => {
        if (!value.startsWith('enc:')) return value;
        const payload = value.split(':')[2] ?? '';
        return Buffer.from(payload, 'base64').toString();
      },
    };
    const store = new ModelStore(path.join(directory, 'custom_models.json'), nonDeterministicCodec);

    // Seed: a manual colliding entry, a manual model referencing a gateway alias in fallbackModels,
    // and an entry from a second gateway origin that must remain untouched.
    store.save({
      name: 'models/gateway-collision',
      provider: 'openai',
      apiUrl: 'https://manual.example.test/v1',
      externalModelName: 'manual-collision',
      displayName: 'My Manual Model',
      apiKey: 'manual-secret',
      enabled: true,
    });
    store.save({
      name: 'models/other-gw-model',
      provider: 'google',
      apiFormat: 'google',
      gateway: true,
      apiUrl: 'http://127.0.0.1:52000/v1beta',
      externalModelName: 'other',
      displayName: 'other (Gateway)',
      apiKey: 'other-secret',
      enabled: true,
    });

    const first = store.reconcileGatewayModels(
      [
        makeGatewayCandidate('smart', { displayName: 'smart (Gateway)' }),
        makeGatewayCandidate('fast', { contextWindow: 32000 }),
        makeGatewayCandidate('collision'),
      ],
      { gatewayOrigin, pruneRemoved: true },
    );
    expect(first).toEqual({
      added: 2,
      updated: 0,
      removed: 0,
      skippedCollisions: 1,
      count: 2,
      changed: true,
    });

    // Pin deterministic past mtime so identical re-sync verifies zero unnecessary disk write.
    const modelsFile = path.join(directory, 'custom_models.json');
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(modelsFile, past, past);
    const beforeMtime = fs.statSync(modelsFile).mtimeMs;

    const noop = store.reconcileGatewayModels(
      [
        makeGatewayCandidate('smart', { displayName: 'smart (Gateway)' }),
        makeGatewayCandidate('fast', { contextWindow: 32000 }),
        makeGatewayCandidate('collision'),
      ],
      { gatewayOrigin, pruneRemoved: true },
    );
    expect(noop).toEqual({
      added: 0,
      updated: 0,
      removed: 0,
      skippedCollisions: 1,
      count: 2,
      changed: false,
    });
    expect(fs.statSync(modelsFile).mtimeMs).toBe(beforeMtime);

    // Customize local overrides on models/gateway-smart and reference models/gateway-fast in fallbackModels
    store.save({
      ...store.read().find((m) => m.name === 'models/gateway-smart')!,
      apiKey: '********',
      displayName: 'Custom Smart Label',
      enabled: false,
      reasoningEffort: 'high',
      compactionThresholdPercent: 75,
      compactionReasoningEffort: 'low',
      nativeRoles: ['orchestrator'],
      fallbackModels: ['models/gateway-fast'],
      customHeaders: { 'x-local': 'keep' },
      maxRetries: 4,
      timeoutMs: 45000,
    });
    store.save({
      ...store.read().find((m) => m.name === 'models/gateway-collision')!,
      apiKey: '********',
      fallbackModels: ['models/gateway-fast', 'models/other-gw-model'],
    });

    // Update metadata + rotate token on 'smart', remove 'fast', keep 'collision' untouched
    const synced = store.reconcileGatewayModels(
      [
        makeGatewayCandidate('smart', {
          contextWindow: 256000,
          supportsVision: true,
          apiKey: 'gw-token-rotated',
        }),
        makeGatewayCandidate('collision'),
      ],
      { gatewayOrigin, pruneRemoved: true },
    );
    expect(synced).toEqual({
      added: 0,
      updated: 1,
      removed: 1,
      skippedCollisions: 1,
      count: 1,
      changed: true,
    });

    const smartAfter = store.read().find((m) => m.name === 'models/gateway-smart');
    expect(smartAfter).toMatchObject({
      displayName: 'Custom Smart Label',
      enabled: false,
      reasoningEffort: 'high',
      compactionThresholdPercent: 75,
      compactionReasoningEffort: 'low',
      nativeRoles: ['orchestrator'],
      fallbackModels: [],
      maxRetries: 4,
      timeoutMs: 45000,
      contextWindow: 256000,
      supportsVision: true,
      gateway: true,
    });
    expect(nonDeterministicCodec.decryptString(String(smartAfter?.apiKey))).toBe('gw-token-rotated');
    expect(
      nonDeterministicCodec.decryptString(String((smartAfter?.customHeaders as Record<string, string>)?.['x-local'])),
    ).toBe('keep');

    // Manual collision untouched and fallbackModels scrubbed of pruned models/gateway-fast
    const collisionAfter = store.read().find((m) => m.name === 'models/gateway-collision');
    expect(collisionAfter?.gateway).toBeUndefined();
    expect(collisionAfter?.displayName).toBe('My Manual Model');
    expect(collisionAfter?.fallbackModels).toEqual(['models/other-gw-model']);

    // Other origin untouched
    expect(store.read().some((m) => m.name === 'models/other-gw-model')).toBe(true);

    // Valid empty incoming list prunes remaining same-origin gateway alias, spares manual collision & other origin
    const emptied = store.reconcileGatewayModels([], { gatewayOrigin, pruneRemoved: true });
    expect(emptied).toEqual({
      added: 0,
      updated: 0,
      removed: 1,
      skippedCollisions: 0,
      count: 0,
      changed: true,
    });
    expect(store.read().map((m) => m.name)).toEqual(['models/gateway-collision', 'models/other-gw-model']);
  });
});

describe('gateway auto-sync (syncGatewayModels)', () => {
  it('supports ETag 304, concurrent dedupe, cooldown, disabled/unconfigured skips, fail-soft errors without token leak, valid [] pruning, and importGatewayModels autoSync semantics', async () => {
    let aliases: Array<{ id: string; contextWindow?: number }> = [{ id: 'fast', contextWindow: 8192 }];
    let mode: 'normal' | '401' | '502-html' | 'malformed-200' = 'normal';
    let expectedToken = 'gw-secret-xyz-987';
    let requestCount = 0;
    const seenIfNoneMatch: Array<string | undefined> = [];

    const url = await server((req, res) => {
      requestCount += 1;
      seenIfNoneMatch.push(
        typeof req.headers['if-none-match'] === 'string' ? req.headers['if-none-match'] : undefined,
      );
      if (mode === '401' || req.headers.authorization !== `Bearer ${expectedToken}`) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: `Invalid bearer ${expectedToken}` }));
        return;
      }
      if (mode === '502-html') {
        res.writeHead(502, { 'content-type': 'text/html' });
        res.end('<html><body>Bad Gateway</body></html>');
        return;
      }
      if (mode === 'malformed-200') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      const payload = JSON.stringify({
        models: aliases.map((a) => ({
          name: `models/${a.id}`,
          displayName: a.id,
          contextWindow: a.contextWindow ?? 128000,
          supportsVision: false,
          supportsThinking: true,
        })),
      });
      const etag = `"etag-${aliases.map((a) => `${a.id}:${a.contextWindow ?? 128000}`).join('|')}"`;
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { etag });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', etag });
      res.end(payload);
    });

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-autosync-'));
    directories.push(directory);
    let currentTime = 1_700_000_000_000;
    const manager = createModelManager(directory, codec, async () => {}, {
      now: () => currentTime,
    });

    // Preserve a manual model across all sync/prune operations
    manager.saveModel({
      ...entry,
      name: 'models/manual-keep',
    });

    // Unconfigured before token is saved
    await expect(manager.syncGatewayModels()).resolves.toMatchObject({
      success: true,
      status: 'skipped',
      changed: false,
      reason: 'unconfigured',
    });

    // Save connection with explicit autoSync: true
    manager.saveGateway({ url, token: expectedToken, dashboardUrl: url, autoSync: true });
    expect(manager.getGateway()).toMatchObject({ url, token: '********', autoSync: true });

    // 1st sync: 200 + ETag -> added: 1
    await expect(manager.syncGatewayModels()).resolves.toEqual({
      success: true,
      status: 'synced',
      added: 1,
      updated: 0,
      removed: 0,
      skippedCollisions: 0,
      count: 1,
      changed: true,
    });
    expect(requestCount).toBe(1);
    expect(seenIfNoneMatch[0]).toBeUndefined();

    // Cooldown skips without HTTP request when force is omitted
    currentTime += 5_000;
    await expect(manager.syncGatewayModels({ minIntervalMs: 15_000 })).resolves.toMatchObject({
      success: true,
      status: 'skipped',
      changed: false,
      reason: 'cooldown',
    });
    expect(requestCount).toBe(1);

    // Forced 2nd sync sends If-None-Match -> 304 -> not-modified
    currentTime += 5_000;
    await expect(manager.syncGatewayModels({ force: true })).resolves.toEqual({
      success: true,
      status: 'unchanged',
      added: 0,
      updated: 0,
      removed: 0,
      skippedCollisions: 0,
      count: 1,
      changed: false,
      reason: 'not-modified',
    });
    expect(requestCount).toBe(2);
    expect(seenIfNoneMatch[1]).toBe('"etag-fast:8192"');

    // Concurrent calls deduplicate to 1 HTTP request when alias list changes
    aliases = [
      { id: 'fast', contextWindow: 8192 },
      { id: 'smart', contextWindow: 64000 },
    ];
    currentTime += 20_000;
    const beforeBurst = requestCount;
    const [r1, r2] = await Promise.all([
      manager.syncGatewayModels({ force: true }),
      manager.syncGatewayModels({ force: true }),
    ]);
    expect(requestCount - beforeBurst).toBe(1);
    expect(r1).toEqual(r2);
    expect(r1).toMatchObject({ success: true, status: 'synced', added: 1, count: 2, changed: true });

    // Fail-soft across 401 (with token redaction), 502 HTML, and malformed 200 {} — keep both gateway aliases!
    for (const failMode of ['401', '502-html', 'malformed-200'] as const) {
      mode = failMode;
      currentTime += 20_000;
      const failed = await manager.syncGatewayModels({ force: true });
      expect(failed).toMatchObject({
        success: true,
        status: 'offline',
        changed: false,
        reason: 'error',
      });
      expect(failed.error).toBeTruthy();
      expect(failed.error).not.toContain(expectedToken);
      expect(manager.store.list().filter((m) => m.gateway === true).map((m) => m.externalModelName)).toEqual([
        'fast',
        'smart',
      ]);
    }
    mode = 'normal';

    // saveGateway token rotation clears in-memory ETag -> omits If-None-Match & updates alias apiKey
    expectedToken = 'gw-secret-rotated-456';
    manager.saveGateway({ url, token: expectedToken, dashboardUrl: url, autoSync: true });
    currentTime += 20_000;
    const reqIndexBeforeRotate = requestCount;
    const rotated = await manager.syncGatewayModels({ force: true });
    expect(seenIfNoneMatch[reqIndexBeforeRotate]).toBeUndefined();
    expect(rotated).toMatchObject({
      success: true,
      status: 'synced',
      added: 0,
      updated: 2,
      removed: 0,
      changed: true,
    });
    const storedFast = manager.store.read().find((m) => m.name === 'models/gateway-fast');
    expect(codec.decryptString(String(storedFast?.apiKey))).toBe('gw-secret-rotated-456');

    // Valid empty list 200 { models: [] } prunes gateway aliases, preserves manual model
    aliases = [];
    currentTime += 20_000;
    await expect(manager.syncGatewayModels()).resolves.toMatchObject({
      success: true,
      status: 'synced',
      added: 0,
      updated: 0,
      removed: 2,
      count: 0,
      changed: true,
    });
    expect(manager.store.list().map((m) => m.name)).toEqual(['models/manual-keep']);

    // Manual importGatewayModels still throws on []
    await expect(manager.importGatewayModels()).rejects.toThrow(
      'Gateway has no model aliases. Add them in the dashboard first.',
    );

    // Explicit autoSync: false blocks automatic sync and is preserved by manual importGatewayModels
    aliases = [{ id: 'explicit-off', contextWindow: 16000 }];
    manager.saveGateway({ url, token: expectedToken, dashboardUrl: url, autoSync: false });
    await expect(manager.syncGatewayModels()).resolves.toMatchObject({
      success: true,
      status: 'skipped',
      changed: false,
      reason: 'disabled',
    });
    await expect(manager.importGatewayModels()).resolves.toEqual({ success: true, count: 1 });
    expect(manager.getGateway().autoSync).toBe(false);

    // Fresh setup with autoSync === undefined defaults to autoSync: true after first manual importGatewayModels
    const fresh = setup();
    await expect(fresh.manager.importGatewayModels({ url, token: expectedToken, dashboardUrl: url })).resolves.toEqual({
      success: true,
      count: 1,
    });
    expect(fresh.manager.getGateway().autoSync).toBe(true);
  });

  it('serializes syncGatewayModels and importGatewayModels through ModelStore.withWriteLockAsync when another async write holds the lock', async () => {
    const url = await server((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json', etag: '"etag-lock-1"' });
      res.end(
        JSON.stringify({
          models: [{ name: 'models/fast', displayName: 'fast', contextWindow: 8192 }],
        }),
      );
    });
    const { manager } = setup();
    manager.saveGateway({ url, token: 'gw-lock-token', autoSync: true });

    const lockPath = `${manager.store.filename}.lock`;
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: 'external-holder', createdAt: Date.now() }));
    const pendingAsyncSave = manager.saveModelAsync({ ...entry, name: 'models/concurrent-async-save' });
    await Promise.resolve();
    await Promise.resolve();

    const releaseTimer = setTimeout(() => {
      fs.rmSync(lockPath, { force: true });
    }, 60);
    const syncResult = await manager.syncGatewayModels({ force: true });
    await pendingAsyncSave;
    clearTimeout(releaseTimer);

    expect(syncResult).toMatchObject({
      success: true,
      status: 'synced',
      added: 1,
      count: 1,
      changed: true,
    });
    expect(manager.store.list().map((m) => m.name).sort()).toEqual([
      'models/concurrent-async-save',
      'models/gateway-fast',
    ]);

    // Also verify importGatewayModels awaits reconcileGatewayModelsAsync under lock contention
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: 'external-holder-2', createdAt: Date.now() }));
    const pendingAsyncSave2 = manager.saveModelAsync({ ...entry, name: 'models/concurrent-async-save-2' });
    await Promise.resolve();
    await Promise.resolve();

    const releaseTimer2 = setTimeout(() => {
      fs.rmSync(lockPath, { force: true });
    }, 60);
    const importResult = await manager.importGatewayModels({ url, token: 'gw-lock-token' });
    await pendingAsyncSave2;
    clearTimeout(releaseTimer2);

    expect(importResult).toEqual({ success: true, count: 1 });
    expect(manager.store.list().map((m) => m.name)).toContain('models/concurrent-async-save-2');
  });

  it('serializes bypassEtag: true behind an active in-flight sync so earlier responses cannot overwrite newer state', async () => {
    let releaseFirstFetch!: () => void;
    let fetchCount = 0;
    const seenIfNoneMatch: Array<string | undefined> = [];
    const url = await server((req, res) => {
      fetchCount += 1;
      const callNo = fetchCount;
      seenIfNoneMatch.push(typeof req.headers['if-none-match'] === 'string' ? req.headers['if-none-match'] : undefined);
      if (callNo === 1) {
        new Promise<void>((resolve) => {
          releaseFirstFetch = resolve;
        }).then(() => {
          res.writeHead(200, { 'content-type': 'application/json', etag: '"etag-v1"' });
          res.end(JSON.stringify({ models: [{ name: 'models/v1-only', displayName: 'v1-only', contextWindow: 8192 }] }));
        });
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', etag: '"etag-v2"' });
      res.end(JSON.stringify({ models: [{ name: 'models/v2-final', displayName: 'v2-final', contextWindow: 16384 }] }));
    });

    const { manager } = setup();
    manager.saveGateway({ url, token: 'gw-race-token', autoSync: true });

    const call1 = manager.syncGatewayModels({ force: true });
    await vi.waitFor(() => expect(fetchCount).toBe(1));

    const call2Bypass = manager.syncGatewayModels({ force: true, bypassEtag: true });
    const call3Deduped = manager.syncGatewayModels({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 25));

    // bypassEtag call must wait for active sync before issuing its HTTP fetch
    expect(fetchCount).toBe(1);

    releaseFirstFetch();
    const [res1, res2, res3] = await Promise.all([call1, call2Bypass, call3Deduped]);

    expect(fetchCount).toBe(2);
    expect(seenIfNoneMatch).toEqual([undefined, undefined]);
    expect(res1.status).toBe('synced');
    expect(res3).toEqual(res1);
    expect(res2.status).toBe('synced');
    expect(manager.store.list().map((m) => m.name)).toEqual(['models/gateway-v2-final']);
  });
});
