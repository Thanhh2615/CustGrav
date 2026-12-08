import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { JSDOM } from 'jsdom';
import { BUILTIN_PROVIDERS } from '../src/providers/provider-catalog.js';
import { validateWebhookUrl } from '../src/console-api.js';
import { postValidatedWebhook } from '../src/router.js';

const CONSOLE_SCRIPTS = ['core', 'activity', 'config', 'models', 'providers', 'analytics', 'operations'];
const html = fs.readFileSync(new URL('../console/index.html', import.meta.url), 'utf8');
const consoleScript = CONSOLE_SCRIPTS.map((name) =>
  fs.readFileSync(new URL(`../console/js/${name}.js`, import.meta.url), 'utf8'),
).join('\n');
function definition(name: string, next: string): string {
  const start = consoleScript.indexOf(`function ${name}(`);
  const end = consoleScript.indexOf(`function ${next}(`, start);
  assert.ok(start >= 0 && end > start, `Expected ${name}..${next} in modular console scripts`);
  return consoleScript.slice(start, end);
}

function fixture() {
  const dom = new JSDOM('<body><input id="customModelAlias"><div id="customModelProvider"><div class="psel-wrap"><select><option value="openrouter">OpenRouter</option></select></div></div><div id="customModelResolved"></div><div id="existingModel"></div></body>', { url: 'http://localhost/', runScripts: 'outside-only' });
  const w = dom.window as any;
  const updates: unknown[][] = [];
  w.PROVIDER_META = { openrouter: { label: 'OpenRouter' } };
  w.logoHtml = () => '';
  w.esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  w._fetchedModels = {};
  w._toggledModels = {};
  w._modelConfig = { _provider_models: {} };
  w.setModelName = (...args: unknown[]) => updates.push(args);
  w.renderCustomModelMappings = w.renderModelCards = w.toast = () => {};
  w.eval(definition('attachModelField', 'createModelNameFieldHtml'));
  w.eval(definition('addCustomModelMapping', 'removeCustomModelMapping'));
  return { dom, w, updates };
}

test('custom mapping accepts an arbitrary model without discovery and adds only the requested alias', () => {
  const { dom, w, updates } = fixture();
  try {
    w.attachModelField('customModelResolved', 'custom_openrouter', 'openrouter', '');
    const search = w.document.querySelector('.rsel-menu input');
    search.value = 'fixture-model';
    search.dispatchEvent(new w.Event('input'));
    const manual = w.document.querySelector('.rsel-manual');
    assert.equal(manual.hidden, false);
    assert.equal(manual.textContent, 'Use model name: fixture-model');
    search.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    assert.equal(w.document.querySelector('#customModelResolved .rsel-value').value, 'fixture-model');
    assert.equal(updates.length, 0, 'draft selection must not add a phantom custom_<provider> mapping');
    w.document.getElementById('customModelAlias').value = 'browser-demo';
    w.addCustomModelMapping();
    assert.equal(JSON.stringify(w._modelConfig._provider_models), JSON.stringify({ 'browser-demo': { openrouter: 'fixture-model' } }));
  } finally { dom.window.close(); }
});

test('model picker uses fetched rows when the selected-model list is empty and supports explicit manual selection', () => {
  const { dom, w, updates } = fixture();
  try {
    w._fetchedModels.openrouter = ['discovered-model'];
    w._toggledModels.openrouter = [];
    w.attachModelField('existingModel', 'demo', 'openrouter', '');
    w.document.querySelector('.rsel-item').click();
    assert.deepEqual(updates[0], ['demo', 'openrouter', 'discovered-model']);
    const search = w.document.querySelector('.rsel-menu input');
    const name = 'manual/<model>"quoted';
    search.value = name;
    search.dispatchEvent(new w.Event('input'));
    w.document.querySelector('.rsel-manual').click();
    assert.deepEqual(updates[1], ['demo', 'openrouter', name]);
    assert.equal(w.document.querySelector('.rsel-text').textContent, name);
    assert.equal(w.document.querySelector('.rsel-text model'), null);
  } finally { dom.window.close(); }
});

test('login redirect stays on the dashboard origin and tolerates malformed next URLs', () => {
  const login = fs.readFileSync(new URL('../console/login.html', import.meta.url), 'utf8');
  const start = login.indexOf('const params =');
  const end = login.indexOf('const stored =', start);
  for (const [next, expected] of [
    ['javascript:alert(1)', '/'], ['//outside.invalid/', '/'], ['http://[', '/'], ['/models?view=custom', '/models?view=custom'],
    // Dot segments are removed while parsing, which can leave a path that itself starts with two slashes.
    ['/.//outside.invalid/', '/'], ['/%2e//outside.invalid/x', '/'], ['/a/..//outside.invalid', '/'],
  ]) {
    const dom = new JSDOM('', { url: 'http://localhost/login.html?next=' + encodeURIComponent(next), runScripts: 'outside-only' });
    try {
      dom.window.eval(login.slice(start, end) + '\nwindow.redirectResult = nextUrl;');
      assert.equal((dom.window as any).redirectResult, expected);
    } finally { dom.window.close(); }
  }
});

test('history Replay handles colon IDs and sends only the stored request ID and selected alias', async () => {
  const id = 'fixture-uuid:out';
  const dom = new JSDOM(`<body><button id="replay-${id}">Replay</button><select id="rmodel-${id}"><option value="demo">demo</option></select><span id="rr-${id}" style="display:none"></span></body>`, { url: 'http://localhost/', runScripts: 'outside-only' });
  const w = dom.window as any;
  const calls: any[] = [];
  w.api = async (...args: any[]) => { calls.push(args); return { ok: true, text: 'Replayed the complete stored request' }; };
  w.toast = () => {};
  w.eval('async ' + definition('replayRequest', 'renderFailoverTimeline'));
  try {
    await w.replayRequest(id);
    assert.equal(JSON.stringify(calls), JSON.stringify([['POST', '/api/replay', { requestId: id, model: 'demo' }]]));
    assert.equal(w.document.getElementById('rr-' + id).textContent, 'Replayed the complete stored request');
    assert.equal(w.document.getElementById('replay-' + id).disabled, false);
  } finally { dom.window.close(); }
});

function providerFixture() {
  const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only' });
  const w = dom.window as any;
  assert.equal(/<script>[\s\S]{200,}<\/script>/.test(html), false, 'index.html must load modular /js/*.js files instead of an inline monolith');
  w.eval(consoleScript);
  const providers = [...BUILTIN_PROVIDERS, {
    id: 'future-cloud', name: 'Future Cloud', envKey: 'FUTURE_API_KEY',
    baseUrlEnv: 'FUTURE_BASE_URL', baseUrl: 'https://future.invalid/v1',
  }];
  const calls: any[][] = [];
  w.api = async (...args: any[]) => {
    calls.push(args);
    if (args[1] === '/api/providers') return { providers };
    if (args[1] === '/api/provider-models') {
      if (args[0] === 'GET') return { providers: [] };
      return { models: ['discovered/' + args[2].provider], fetchedAt: 1 };
    }
    return { ok: true };
  };
  const reloadStatus = w.reloadAll;
  w.reloadAll = w.toast = () => {};
  return { dom, w, calls, providers, reloadStatus };
}

test('registry metadata supplies settings, routing and model selectors including future providers', async () => {
  const { dom, w, providers } = providerFixture();
  try {
    await w.loadProviderMetadata();
    const expected = providers.map(provider => provider.id);
    assert.equal(w.document.querySelectorAll('.provider-config-card').length, expected.length);
    const selector = w.createProviderSelect('huggingface', () => {});
    assert.deepEqual(Array.from(selector.querySelectorAll('option'), (option: any) => option.value), expected);
    assert.equal(selector.querySelector('select').value, 'huggingface');
    w.attachProviderField('customModelProvider', 'demo', 'future-cloud', () => {});
    assert.equal(w.document.querySelector('#customModelProvider select').value, 'future-cloud');
    assert.equal(w.document.querySelectorAll('#customModelProvider option').length, expected.length);

    const status = [{ id: 'together', hasKey: true }, { id: 'huggingface', hasKey: false }];
    w.renderProviderPriority(['together'], status);
    w.showAddProviderModal(['together'], status);
    w.document.querySelector('.provider-picker [data-provider="huggingface"]').click();
    assert.equal(w.getProviderPriority(), 'together,huggingface');
    const drop = new w.Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { getData: () => 'together' } });
    w.document.querySelector('.prio-item[data-provider="huggingface"]').dispatchEvent(drop);
    assert.equal(w.getProviderPriority(), 'huggingface,together');
    assert.match(w.document.querySelector('.prio-item[data-provider="together"]').textContent, /✓/);
    assert.match(w.document.querySelector('.prio-item[data-provider="huggingface"]').textContent, /○/);

    w.renderPricingEditor({});
    assert.ok(w.document.getElementById('pe-future-cloud'));
    assert.ok(w.collectPricingFromEditor()['future-cloud']);
    assert.ok(w.document.querySelector('img[src="/logo.png"], img[src="logo.png"]'), 'CustGrav brand console logo is rendered');
    assert.equal(w.document.querySelector('img[src*="antigravity-logo"]'), null, 'legacy logo asset must not be referenced');
  } finally { dom.window.close(); }
});

test('provider settings save canonical keys and endpoint overrides without replaying masked credentials', async () => {
  const { dom, w, calls, providers } = providerFixture();
  try {
    await w.loadProviderMetadata();
    w.updateProviderSettings({ providers: [{ id: 'huggingface', hasKey: true }], env: { HUGGINGFACE_API_KEY: 'secr••••tail', TOGETHER_BASE_URL: 'https://old.invalid/v1' } });
    const hf = w.document.getElementById('provider-key-huggingface');
    assert.equal(hf.type, 'password');
    assert.equal(hf.value, '');
    assert.match(hf.placeholder, /Configured/);
    assert.ok(!w.document.getElementById('providerConfigFields').innerHTML.includes('secr••••tail'));
    for (const provider of providers.filter(provider => provider.envKey && provider.id !== 'huggingface')) {
      w.document.getElementById('provider-key-' + provider.id).value = 'fixture-key-' + provider.id;
    }
    const url = w.document.getElementById('provider-url-together');
    url.value = '';
    url.dispatchEvent(new w.Event('input'));
    const customUrl = w.document.getElementById('provider-url-dashscope');
    customUrl.value = 'https://regional.invalid/compatible-mode/v1';
    customUrl.dispatchEvent(new w.Event('input'));
    // A periodic status update must not discard a user's unsaved endpoint edit.
    w.updateProviderSettings({ env: { DASHSCOPE_BASE_URL: 'https://old.invalid/v1' } });
    assert.equal(customUrl.value, 'https://regional.invalid/compatible-mode/v1');
    await w.saveConfig();
    const saved = calls.find(call => call[0] === 'POST' && call[1] === '/api/config')![2];
    assert.equal(saved.HUGGINGFACE_API_KEY, undefined, 'blank key preserves a key or HF_TOKEN configured on the server');
    assert.equal(saved.TOGETHER_BASE_URL, '', 'empty endpoint explicitly resets the override');
    assert.equal(saved.DASHSCOPE_BASE_URL, 'https://regional.invalid/compatible-mode/v1');
    for (const provider of providers.filter(provider => provider.envKey && provider.id !== 'huggingface')) {
      assert.equal(saved[provider.envKey], 'fixture-key-' + provider.id);
      assert.equal(w.document.getElementById('provider-key-' + provider.id).value, '', 'saved credential is cleared from the form');
    }
  } finally { dom.window.close(); }
});

test('Browse discovers new-provider models and discards a temporary key when the provider changes', async () => {
  const { dom, w, calls } = providerFixture();
  try {
    await w.loadProviderMetadata();
    w.browseInit();
    w.selectBrowseProvider('siliconflow');
    w.document.getElementById('browseApiKey').value = 'temporary-siliconflow-key';
    await w.browseFetch(false);
    const request = calls.find(call => call[0] === 'POST' && call[1] === '/api/provider-models');
    assert.equal(JSON.stringify(request![2]), JSON.stringify({ provider: 'siliconflow', apiKey: 'temporary-siliconflow-key', force: false }));
    assert.match(w.document.getElementById('browseModelList').textContent, /discovered\/siliconflow/);
    w.attachModelField('customModelResolved', 'demo', 'siliconflow', '');
    assert.equal(w.document.querySelector('.rsel-item').dataset.model, 'discovered/siliconflow');
    w.selectBrowseProvider('novita');
    assert.equal(w.document.getElementById('browseApiKey').value, '');
    assert.equal(w.document.getElementById('browseResultsPanel').style.display, 'none');
    await w.browseFetch(false);
    const last = calls.filter(call => call[0] === 'POST' && call[1] === '/api/provider-models').at(-1);
    assert.equal(last![2].provider, 'novita');
    assert.equal(last![2].apiKey, undefined, 'uses that provider’s saved key instead of the previous temporary key');
  } finally { dom.window.close(); }
});

test('compaction effort loads independently and the settings form submits the selected override', async () => {
  const { dom, w, calls, reloadStatus } = providerFixture();
  try {
    w.reloadAll = reloadStatus;
    w.loadLocalProviders = w.updateAuthStatus = w.updateProviderSettings = () => {};
    let effort: string | undefined = 'low';
    w.api = async (...args: any[]) => {
      calls.push(args);
      if (args[1] === '/api/status') return {
        stats: { totalRequests: 0, totalTokens: 0, totalToolCalls: 0, errors: 0 },
        env: {}, providerPriority: [], providers: [], compactionReasoningEffort: effort,
      };
      return { ok: true };
    };
    await w.reloadAll();
    const select = w.document.getElementById('cfgCompactionEffort');
    assert.equal(select.value, 'low');
    assert.deepEqual(Array.from(select.options, (option: any) => option.value), ['inherit', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
    select.value = 'none';
    await w.saveConfig();
    const saved = calls.find(call => call[0] === 'POST' && call[1] === '/api/config')![2];
    assert.equal(saved.COMPACTION_REASONING_EFFORT, 'none');
    assert.equal(calls.some(call => call[1] === '/api/reasoning-effort'), false, 'normal model effort is not edited');
    effort = undefined;
    await w.reloadAll();
    assert.equal(select.value, 'inherit');
  } finally { dom.window.close(); }
});

test('validateWebhookUrl rejects non-https, loopback, link-local, RFC1918, and DNS-rebound private IPs', async () => {
  for (const bad of [
    'http://127.0.0.1:8080/hook',
    'https://127.0.0.1/hook',
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.1/hook',
    'https://192.168.1.1/hook',
    'https://[::1]/hook',
    'file:///etc/passwd',
    'http://hooks.example.com/non-tls',
  ]) {
    await assert.rejects(() => validateWebhookUrl(bad), /webhook|https|private|loopback|blocked|invalid/i, bad);
  }
  await assert.rejects(
    () => validateWebhookUrl('https://rebind.example/hook', {
      lookup: async () => [{ address: '169.254.169.254', family: 4 }],
    }),
    /private|loopback|blocked/i,
  );
  const ok = await validateWebhookUrl('https://hooks.example/ok', {
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
  });
  assert.equal(ok.href, 'https://hooks.example/ok');
});

test('postValidatedWebhook pins resolved IP to socket lookup, keeps TLS servername, and rejects 3xx redirects', async () => {
  let lookupCalls = 0;
  let capturedOpts: any = null;
  const fakeRequest = (opts: any, onResponse: (res: any) => void) => {
    capturedOpts = opts;
    const req: any = {
      on() { return req; },
      setTimeout() { return req; },
      write() {},
      end() {
        queueMicrotask(() => {
          onResponse({ statusCode: 204, resume() {}, on(ev: string, fn: () => void) { if (ev === 'end') queueMicrotask(fn); } });
        });
      },
      destroy() {},
    };
    return req;
  };
  const result = await postValidatedWebhook(
    'https://hooks.example/event',
    JSON.stringify({ event: 'test' }),
    {
      lookup: async () => {
        lookupCalls++;
        return [{ address: '93.184.216.34', family: 4 }];
      },
      requestImpl: fakeRequest as any,
    },
  );
  assert.deepEqual(result, { ok: true, status: 204 });
  assert.equal(lookupCalls, 1, 'DNS lookup must run once during validation and never re-resolve at connect time');
  assert.equal(capturedOpts.hostname, 'hooks.example');
  assert.equal(capturedOpts.servername, 'hooks.example');
  // Verify the custom socket lookup returns the exact pinned IP for both single and { all: true } modes
  const single = await new Promise<{ address: string; family: number }>((resolve, reject) => {
    capturedOpts.lookup('hooks.example', {}, (err: any, address: string, family: number) =>
      err ? reject(err) : resolve({ address, family }),
    );
  });
  assert.deepEqual(single, { address: '93.184.216.34', family: 4 });
  const all = await new Promise<Array<{ address: string; family: number }>>((resolve, reject) => {
    capturedOpts.lookup('hooks.example', { all: true }, (err: any, entries: Array<{ address: string; family: number }>) =>
      err ? reject(err) : resolve(entries),
    );
  });
  assert.deepEqual(all, [{ address: '93.184.216.34', family: 4 }]);

  // 3xx redirect must fail closed
  const redirectRequest = (_opts: any, onResponse: (res: any) => void) => {
    const req: any = {
      on() { return req; },
      setTimeout() { return req; },
      write() {},
      end() {
        queueMicrotask(() => {
          onResponse({ statusCode: 302, headers: { location: 'http://169.254.169.254/' }, resume() {}, on() {} });
        });
      },
      destroy() {},
    };
    return req;
  };
  await assert.rejects(
    () =>
      postValidatedWebhook('https://hooks.example/redirect', '{}', {
        lookup: async () => [{ address: '93.184.216.34', family: 4 }],
        requestImpl: redirectRequest as any,
      }),
    /redirect/i,
  );
});

test('postValidatedWebhook enforces a hard total deadline even when upstream continuously drips bytes', async () => {
  const timers: NodeJS.Timeout[] = [];
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    let count = 0;
    const tick = setInterval(() => {
      if (res.destroyed || res.writableEnded) {
        clearInterval(tick);
        return;
      }
      count++;
      res.write('x');
      if (count >= 12) {
        clearInterval(tick);
        res.end();
      }
    }, 35);
    timers.push(tick);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  const started = Date.now();
  try {
    await assert.rejects(
      () =>
        postValidatedWebhook('https://hooks.example/slow-drip', '{"event":"failover"}', {
          timeoutMs: 140,
          lookup: async () => [{ address: '93.184.216.34', family: 4 }],
          requestImpl: ((_opts: any, onResponse: any) =>
            http.request({ host: '127.0.0.1', port, method: 'POST', path: '/slow-drip' }, onResponse)) as any,
        }),
      /timed out/i,
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 340, `Expected hard total deadline well below 420ms, took ${elapsed}ms`);
  } finally {
    for (const t of timers) clearInterval(t);
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('topbar Refresh invokes reloadAll once on dashboard and once alongside tab refresh on other tabs', async () => {
  const { dom, w } = providerFixture();
  try {
    const refreshBtn = w.document.querySelector('.topbar-actions .btn');
    assert.ok(refreshBtn, 'Refresh button exists in topbar');
    assert.equal(refreshBtn.getAttribute('onclick'), null, 'Refresh button must not duplicate reloadAll via inline onclick');

    let reloadCalls = 0;
    let modelConfigCalls = 0;
    w.reloadAll = () => { reloadCalls++; };
    w.loadModelConfig = () => { modelConfigCalls++; };

    refreshBtn.click();
    assert.equal(reloadCalls, 1, 'Dashboard refresh must call reloadAll strictly once');

    w.document.querySelector('.nav-item[data-tab="models"]').click();
    reloadCalls = 0;
    modelConfigCalls = 0;
    refreshBtn.click();
    assert.equal(modelConfigCalls, 1, 'Non-dashboard refresh must refresh active tab once');
    assert.equal(reloadCalls, 1, 'Non-dashboard refresh must call reloadAll strictly once');
  } finally { dom.window.close(); }
});

test('request and history detail/replay buttons handle single quotes and backslashes in r.id safely without inline onclick', async () => {
  const { dom, w, calls } = providerFixture();
  try {
    const trickyId = "req'1\\b');window.__xss=1;//";
    w.api = async (...args: unknown[]) => {
      calls.push(args);
      if (String(args[1]).startsWith('/api/requests/by-date')) {
        return [{
          id: trickyId,
          timestamp: new Date().toISOString(),
          provider: 'openai',
          model: 'demo-model',
          type: 'text',
          content: 'hist',
        }];
      }
      if (args[1] === '/api/replay') return { ok: true, text: 'Replayed tricky' };
      return { ok: true };
    };

    const reqTable = w.document.getElementById('requestsContent');
    reqTable.innerHTML = '<table><tbody>' + w.buildReqRows([{
      id: trickyId,
      timestamp: new Date().toISOString(),
      type: 'text',
      direction: 'outgoing',
      model: 'demo-model',
      content: 'hello',
    }], 1) + '</tbody></table>';
    const reqDetailBtn = reqTable.querySelector('button[data-tooltip="Details"]');
    assert.ok(reqDetailBtn, 'Request detail button rendered');
    assert.equal(reqDetailBtn.getAttribute('onclick'), null, 'Request detail button must not use inline onclick interpolation');
    const reqSvg = reqDetailBtn.querySelector('svg');
    reqSvg.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const reqDetailRow = w.document.getElementById('d-' + trickyId);
    assert.ok(reqDetailRow, 'Detail row id d-<id> preserved');
    assert.equal(reqDetailRow.style.display, 'table-row');
    reqDetailBtn.click();
    assert.equal(reqDetailRow.style.display, 'none');

    w.document.getElementById('historyDate').value = '2026-12-08';
    await w.loadRequestsByDate();

    const histContent = w.document.getElementById('historyContent');
    const histDetailBtn = histContent.querySelector('button[data-tooltip="Details"]');
    const replayBtn = w.document.getElementById('replay-' + trickyId);
    assert.ok(histDetailBtn, 'History detail button rendered');
    assert.ok(replayBtn, 'History replay button with id replay-<id> preserved');
    assert.equal(histDetailBtn.getAttribute('onclick'), null, 'History detail button must not use inline onclick interpolation');
    assert.equal(replayBtn.getAttribute('onclick'), null, 'Replay button must not use inline onclick interpolation');

    histDetailBtn.querySelector('svg').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const histDetailRow = w.document.getElementById('hd-' + trickyId);
    assert.ok(histDetailRow, 'History detail row id hd-<id> preserved');
    assert.equal(histDetailRow.style.display, 'table-row');

    assert.ok(w.document.getElementById('rmodel-' + trickyId), 'Replay model select id rmodel-<id> preserved');
    replayBtn.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const replayCall = calls.find((c) => c[0] === 'POST' && c[1] === '/api/replay');
    assert.ok(replayCall, 'Replay API must be invoked by delegated click listener');
    assert.equal(replayCall[2].requestId, trickyId);
    assert.equal(replayCall[2].model, 'demo-model');
    assert.equal(w.document.getElementById('rr-' + trickyId).textContent, 'Replayed tricky');
    assert.equal(w.__xss, undefined);
  } finally { dom.window.close(); }
});

test('adding and removing a custom model mapping persists via POST /api/models', async () => {
  const { dom, w, calls, providers } = providerFixture();
  try {
    let persistedModels: { _routing_mode: string; _provider_models: Record<string, Record<string, string>> } = {
      _routing_mode: 'priority-chain',
      _provider_models: {},
    };
    const toasts: Array<{ msg: string; isError?: boolean }> = [];
    w.toast = (msg: string, isError?: boolean) => { toasts.push({ msg, isError }); };
    w.api = async (...args: unknown[]) => {
      calls.push(args);
      if (args[1] === '/api/providers') return { providers };
      if (args[0] === 'GET' && args[1] === '/api/models') return JSON.parse(JSON.stringify(persistedModels));
      if (args[0] === 'POST' && args[1] === '/api/models') {
        persistedModels = JSON.parse(JSON.stringify(args[2]));
        return { ok: true };
      }
      return { ok: true };
    };

    await w.loadModelConfig();
    w.document.getElementById('customModelAlias').value = 'custom-alias';
    const menu = w.document.getElementById('customModelResolved')._modelMenu;
    const search = menu.querySelector('input');
    search.value = 'openrouter/demo-model';
    search.dispatchEvent(new w.Event('input'));
    menu.querySelector('.rsel-manual').click();

    await w.addCustomModelMapping();
    const postCallsAfterAdd = calls.filter((c) => c[0] === 'POST' && c[1] === '/api/models');
    assert.equal(postCallsAfterAdd.length, 1, 'addCustomModelMapping must persist via POST /api/models');
    assert.equal(
      JSON.stringify(persistedModels._provider_models['custom-alias']),
      JSON.stringify({ openrouter: 'openrouter/demo-model' }),
    );
    assert.equal(toasts.at(-1)?.msg, 'Model config saved');

    await w.loadModelConfig();
    assert.match(w.document.getElementById('customModelMappingsList').textContent, /custom-alias/);

    await w.removeCustomModelMapping('custom-alias');
    const postCallsAfterRemove = calls.filter((c) => c[0] === 'POST' && c[1] === '/api/models');
    assert.equal(postCallsAfterRemove.length, 2, 'removeCustomModelMapping must persist via POST /api/models');
    assert.equal(persistedModels._provider_models['custom-alias'], undefined);
  } finally { dom.window.close(); }
});

test('reasoning effort selectors match kernel VALID_REASONING_EFFORTS with medium selected by default', async () => {
  const { dom, w } = providerFixture();
  try {
    const manualSelect = w.document.getElementById('reManualEffort');
    assert.deepEqual(
      Array.from(manualSelect.options as ArrayLike<{ value: string }>, (o) => o.value),
      ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    );
    assert.equal(manualSelect.value, 'medium');

    w.api = async (_m: string, p: string) => {
      if (p === '/api/reasoning-effort') {
        return {
          autoDetected: [{ model: 'openai/o3', label: 'o3' }],
          config: { models: { 'openai/o3': 'xhigh', 'custom/r1': 'minimal' } },
        };
      }
      return { ok: true };
    };
    await w.loadReasoningEffort();
    const autoOpts = Array.from(
      w.document.querySelectorAll('#reAutoList select option') as ArrayLike<{ value: string }>,
      (o) => o.value,
    );
    const manualOpts = Array.from(
      w.document.querySelectorAll('#reManualList select option') as ArrayLike<{ value: string }>,
      (o) => o.value,
    );
    assert.deepEqual(autoOpts, ['default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
    assert.deepEqual(manualOpts, ['default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
  } finally { dom.window.close(); }
});

test('saveConfig preserves empty COMPACTION_MODEL and surfaces clearedApiKeys toast', async () => {
  const { dom, w, calls } = providerFixture();
  try {
    const toasts: Array<{ msg: string; isError?: boolean }> = [];
    w.toast = (msg: string, isError?: boolean) => { toasts.push({ msg, isError }); };
    w.api = async (...args: unknown[]) => {
      calls.push(args);
      if (args[0] === 'POST' && args[1] === '/api/config') {
        return { ok: true, clearedApiKeys: ['openai', 'nvidia'] };
      }
      return { ok: true };
    };
    w.document.getElementById('cfgCompactionModel').value = '   ';
    await w.saveConfig();
    const configCall = calls.find((c) => c[0] === 'POST' && c[1] === '/api/config');
    assert.ok(configCall, 'POST /api/config should be called');
    const saved = configCall[2] as { COMPACTION_MODEL?: string };
    assert.equal(saved.COMPACTION_MODEL, '', 'clearing COMPACTION_MODEL must send empty string');
    assert.match(toasts.at(-1)?.msg || '', /openai.*nvidia/);
    assert.ok(!toasts.at(-1)?.isError);
  } finally { dom.window.close(); }
});

test('api() extracts JSON error messages, redirects only on auth-gate 401, and testWebhook surfaces errors', async () => {
  const dom = new JSDOM(html, { url: 'http://localhost/console?tab=config', runScripts: 'outside-only' });
  const w = dom.window as unknown as {
    eval: (code: string) => unknown;
    navigateTo: (url: string) => void;
    fetch: () => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;
    api: (method: string, path: string, body?: unknown) => Promise<unknown>;
    testWebhook: () => Promise<void>;
    document: Document;
  };
  try {
    w.eval(consoleScript);
    const redirects: string[] = [];
    w.navigateTo = (url: string) => { redirects.push(url); };

    // 400 JSON error -> extracts parsed.error
    w.fetch = async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: 'Invalid threshold' }) });
    await assert.rejects(() => w.api('POST', '/api/config', {}), /Invalid threshold/);
    assert.equal(redirects.length, 0);

    // 401 password rotation error -> MUST NOT redirect
    w.fetch = async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: 'Current password is incorrect' }) });
    await assert.rejects(() => w.api('POST', '/api/auth/configure', {}), /Current password is incorrect/);
    assert.equal(redirects.length, 0, 'password rotation 401 must not trigger login redirect');

    // 401 auth-gate unauthorized -> redirects to /login.html?next=...
    w.fetch = async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: 'unauthorized' }) });
    await assert.rejects(() => w.api('GET', '/api/status'), /unauthorized/);
    assert.deepEqual(redirects, ['/login.html?next=' + encodeURIComponent('/console?tab=config')]);

    // testWebhook displays e.message on rejected api()
    w.fetch = async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: 'No FAILOVER_WEBHOOK_URL configured' }) });
    await w.testWebhook();
    assert.equal(w.document.getElementById('webhookTestResult').textContent, '✕ Failed: No FAILOVER_WEBHOOK_URL configured');
  } finally { dom.window.close(); }
});

test('auth UI text, dead disableAuth removal, and topbar Logout button work cleanly', async () => {
  const { dom, w, calls } = providerFixture();
  try {
    assert.equal(typeof w.disableAuth, 'undefined', 'dead disableAuth() must be removed');
    const logoutBtn = w.document.getElementById('logoutBtn');
    assert.ok(logoutBtn, 'Logout button exists in topbar');
    assert.equal(logoutBtn.style.display, 'none', 'Logout button is hidden by default');

    w.updateAuthStatus({ dashboardAuth: true });
    assert.equal(w.document.getElementById('authUsername').placeholder, 'Username (required)');
    assert.equal(logoutBtn.style.display, '');

    w.updateAuthStatus({ dashboardAuth: false });
    assert.equal(logoutBtn.style.display, 'none');

    const redirects: string[] = [];
    w.navigateTo = (url: string) => { redirects.push(url); };
    w.updateAuthStatus({ dashboardAuth: true });
    logoutBtn.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(calls.some((c) => c[0] === 'POST' && c[1] === '/api/auth/logout'));
    assert.deepEqual(redirects, ['/login.html']);
  } finally { dom.window.close(); }
});

test('config defaults, numeric ranges, and port restart hint match backend contract', async () => {
  const { dom, w, reloadStatus } = providerFixture();
  try {
    assert.equal(w.document.getElementById('cfgRetries').getAttribute('placeholder'), '2');
    assert.equal(w.document.getElementById('cfgCompactionThreshold').getAttribute('max'), '0.95');
    assert.match(w.document.getElementById('sec-config').textContent, /changing ports requires a restart/i);

    w.reloadAll = reloadStatus;
    w.loadLocalProviders = w.updateAuthStatus = w.updateProviderSettings = () => {};

    // retries: 0 and backoffMs: 0 must be preserved (not coerced to defaults)
    w.api = async () => ({
      stats: { totalRequests: 0, totalTokens: 0, totalToolCalls: 0, errors: 0 },
      env: {}, providerPriority: [], providers: [],
      retries: 0, backoffMs: 0, contextStripMode: undefined,
    });
    await w.reloadAll();
    assert.equal(w.document.getElementById('cfgRetries').value, '0');
    assert.equal(w.document.getElementById('cfgBackoffMs').value, '0');
    assert.equal(w.document.getElementById('cfgContextStripMode').value, 'passthrough');

    // undefined retries/backoffMs fall back to 2 and 1000
    w.api = async () => ({
      stats: { totalRequests: 0, totalTokens: 0, totalToolCalls: 0, errors: 0 },
      env: {}, providerPriority: [], providers: [],
    });
    await w.reloadAll();
    assert.equal(w.document.getElementById('cfgRetries').value, '2');
    assert.equal(w.document.getElementById('cfgBackoffMs').value, '1000');
  } finally { dom.window.close(); }
});

test('sessions compare checkboxes enforce max 2 visually and compare table columns match 4-column headers', async () => {
  const { dom, w } = providerFixture();
  try {
    const sessFiles = ['s1.jsonl', 's2.jsonl', 's3.jsonl'];
    w.api = async (_m: string, p: string) => {
      if (p === '/api/sessions') return [{ date: '2026-12-08', count: 3 }];
      if (p.startsWith('/api/sessions?date=')) {
        return sessFiles.map((file) => ({ file, requestCount: 1, models: ['demo'], duration: '1s' }));
      }
      if (p.startsWith('/api/sessions/requests')) {
        return [{ timestamp: Date.now(), model: 'demo', prompt_tokens: 10, output_tokens: 5, cost: 0.001 }];
      }
      return { ok: true };
    };

    await w.loadSessions();
    const boxes = Array.from(
      w.document.querySelectorAll('#sessionsContent input[type=checkbox]'),
    ) as Array<{ checked: boolean; dataset: { sessFile?: string } }>;
    assert.equal(boxes.length, 3);
    assert.deepEqual(boxes.map((b) => b.dataset.sessFile), sessFiles);

    boxes[0].checked = true;
    w.toggleSessCompare(sessFiles[0]);
    boxes[1].checked = true;
    w.toggleSessCompare(sessFiles[1]);
    boxes[2].checked = true;
    w.toggleSessCompare(sessFiles[2]);
    assert.equal(boxes[0].checked, true);
    assert.equal(boxes[1].checked, true);
    assert.equal(boxes[2].checked, false, '3rd checkbox must be unchecked immediately on max-2 rejection');

    await w.sessCompare();
    const panel = w.document.getElementById('comparePanel');
    assert.ok(panel, 'comparePanel rendered');
    const headerCount = panel.querySelectorAll('thead tr th').length;
    assert.equal(headerCount, 9);
    const bodyRows = Array.from(panel.querySelectorAll('tbody tr')) as Element[];
    assert.equal(bodyRows.length, 2);
    const titleCells = Array.from(bodyRows[0].children) as Element[];
    assert.equal(titleCells[0].getAttribute('colspan'), '4');
    assert.equal(titleCells[2].getAttribute('colspan'), '4');
    assert.equal(bodyRows[1].querySelectorAll('th').length, 0, 'data rows must not contain stray th Time cells');
    assert.equal(bodyRows[1].querySelectorAll('td').length, 9, 'data rows must match 9 header columns');
  } finally { dom.window.close(); }
});
