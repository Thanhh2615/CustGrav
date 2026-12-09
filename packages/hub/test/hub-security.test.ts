import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { JSDOM } from 'jsdom';

process.env.AG_GATEWAY_DATA_DIR ||= fs.mkdtempSync(path.join(os.tmpdir(), 'custgrav-hub-sec-'));

const GATEWAY_TOKEN = 'hub-sec-gateway-token-0123456789abcdef';
const INITIAL_PASSWORD = 'hub-sec-dashboard-password-0123456789';
const basicHeader = (user: string, pass: string) =>
  'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');

let dashboardUrl = '';
let generationUrl = '';
let instance: any;
let upstream: http.Server;
let upstreamPort = 0;

before(async () => {
  upstream = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  upstreamPort = (upstream.address() as any).port;

  const { writeSettings } = await import('../src/storage/settings.js');
  writeSettings({
    PROXY_PORT: '0',
    API_PORT: '0',
    AG_GATEWAY_TOKEN: GATEWAY_TOKEN,
    DASHBOARD_USER: 'admin',
    DASHBOARD_PASSWORD: INITIAL_PASSWORD,
    PROVIDER_PRIORITY: 'openai',
    OPENAI_API_KEY: 'sk-test-initial-openai-key-123456',
    OPENAI_BASE_URL: `http://127.0.0.1:${upstreamPort}/primary/v1`,
    LOG_LEVEL: 'error',
  });
  fs.writeFileSync(
    path.join(process.env.AG_GATEWAY_DATA_DIR!, 'models.json'),
    JSON.stringify({ _routing_mode: 'priority-chain', _provider_models: { demo: { openai: 'gpt-4o' } } }),
  );
  const { startGateway } = await import('../src/server.js');
  instance = await startGateway();
  generationUrl = `http://127.0.0.1:${instance.generationPort}`;
  dashboardUrl = `http://127.0.0.1:${instance.dashboardPort}`;
});

afterEach(async () => {
  const { clearAuthFailures } = await import('../src/auth.js');
  clearAuthFailures();
});

after(async () => {
  try { await instance?.close(); } catch { /* shared db already closed by remote listener test */ }
  await new Promise<void>((resolve) => upstream?.close(() => resolve()));
});

const authApi = (route: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', pass = INITIAL_PASSWORD) =>
  fetch(dashboardUrl + route, {
    method,
    headers: {
      Authorization: basicHeader('admin', pass),
      'content-type': 'application/json',
    },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });

test('POST /api/pricing rejects null, XSS strings, negative numbers, and prototype keys without polluting RAM', async () => {
  const valid = {
    $meta: { autoFree: true },
    openai: { default: { input: 2.5, output: 10 }, 'gpt-4o': { input: 5, output: 15, _note: 'standard' } },
  };
  assert.equal((await authApi('/api/pricing', valid)).status, 200);

  const invalidPayloads: string[] = [
    'null',
    '[]',
    '"string"',
    '{"__proto__":{"default":{"input":1,"output":1}}}',
    '{"constructor":{"default":{"input":1,"output":1}}}',
    '{"openai":{"__proto__":{"input":1,"output":1}}}',
    '{"openai":{"default":{"input":"1\\" onfocus=\\"alert(1)","output":2}}}',
    '{"openai":{"default":{"input":-1,"output":2}}}',
    '{"openai":{"default":{"input":null,"output":2}}}',
    '{"openai":{"default":{"input":1,"output":2,"evil":true}}}',
    '{"<script>":{"default":{"input":1,"output":2}}}',
    '{"$meta":{"autoFree":"yes"}}',
  ];
  for (const raw of invalidPayloads) {
    const res = await authApi('/api/pricing', raw, 'POST');
    assert.equal(res.status, 400, `Expected 400 for pricing payload: ${raw}`);
  }

  const current = await (await authApi('/api/pricing')).json();
  assert.deepEqual(current, valid, 'Rejected pricing payloads must not pollute RAM or disk');

  const leftovers = fs.readdirSync(process.env.AG_GATEWAY_DATA_DIR!).filter((f) => f.includes('pricing.json.') && f.endsWith('.tmp'));
  assert.equal(leftovers.length, 0, 'Atomic write must leave no .tmp files behind');
});

test('console esc() escapes single quotes and zero, renderPricingEditor blocks XSS, and simple-icons is pinned', async () => {
  const scripts = ['core', 'activity', 'config', 'models', 'providers', 'analytics', 'operations'];
  const sources = scripts.map((name) =>
    fs.readFileSync(new URL(`../console/js/${name}.js`, import.meta.url), 'utf8'),
  );
  const fullJs = sources.join('\n');
  assert.equal(fullJs.includes('simple-icons@latest'), false, 'simple-icons CDN must be pinned, not @latest');
  assert.match(fullJs, /simple-icons@\d+\.\d+\.\d+\/icons\//);

  const html = fs.readFileSync(new URL('../console/index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only' });
  try {
    const w = dom.window as any;
    w.eval(fullJs);
    assert.equal(w.esc("a&b<c>d\"e'f"), 'a&amp;b&lt;c&gt;d&quot;e&#39;f');
    assert.equal(w.esc(0), '0');
    assert.equal(w.esc(null), '');

    w.api = async () => ({
      providers: [{
        id: 'openai',
        name: 'Open<AI>\'"',
        envKey: 'OPENAI_API_KEY',
        baseUrlEnv: 'OPENAI_BASE_URL',
        baseUrl: 'https://api.openai.com/v1',
      }],
    });
    await w.loadProviderMetadata();
    w.renderPricingEditor({
      $meta: { autoFree: true },
      openai: {
        default: { input: '1" onfocus="window.__xss=1', output: -5 },
        'bad"<img src=x onerror=alert(1)>': { input: 'NaN', output: 3.5 },
      },
    });
    const editor = w.document.getElementById('pricingEditor');
    assert.equal(editor.querySelector('img'), null, 'Injected <img> in model name must not render');
    assert.equal(editor.querySelector('.pdef-in').value, '0');
    assert.equal(editor.querySelector('.pdef-out').value, '0');
    assert.equal(editor.querySelector('.pinput').value, '0');
    assert.equal(editor.querySelector('.poutput').value, '3.5');
    assert.equal(w.__xss, undefined);

    const rowHtml = w.buildReqRows([{ id: "id'1", timestamp: new Date().toISOString(), type: '<svg>', direction: 'incoming"x', model: 'm' }], 1);
    assert.equal(rowHtml.includes('<svg>'), false, 'core.js buildReqRows must escape r.type');
    assert.match(rowHtml, /&lt;svg&gt;/);

    const imgTag = w.logoHtml({ logo: 'https://www.groq.com/favicon.svg', color: '#e80' }, 16);
    assert.match(imgTag, /referrerpolicy="no-referrer"/);
  } finally {
    dom.window.close();
  }
});

test('HTML and API responses enforce CSP, X-Frame-Options, Referrer-Policy, nosniff, and no-store', async () => {
  const loginRes = await fetch(dashboardUrl + '/login.html');
  assert.equal(loginRes.status, 200);
  const loginCsp = loginRes.headers.get('content-security-policy') || '';
  assert.match(loginCsp, /default-src 'self'/);
  assert.match(loginCsp, /script-src 'self' 'sha256-[A-Za-z0-9+/=]+'/);
  assert.equal(/script-src [^;]*'unsafe-inline'/.test(loginCsp), false, 'login.html script-src must not allow unsafe-inline');
  assert.match(loginCsp, /script-src-attr 'none'/);
  assert.match(loginCsp, /frame-ancestors 'none'/);
  assert.match(loginCsp, /object-src 'none'/);
  assert.match(loginCsp, /base-uri 'self'/);
  assert.equal(loginRes.headers.get('x-frame-options'), 'DENY');
  assert.equal(loginRes.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(loginRes.headers.get('x-content-type-options'), 'nosniff');

  const indexRes = await fetch(dashboardUrl + '/', { headers: { Authorization: basicHeader('admin', INITIAL_PASSWORD) } });
  assert.equal(indexRes.status, 200);
  const indexCsp = indexRes.headers.get('content-security-policy') || '';
  assert.match(indexCsp, /script-src-elem 'self'/);
  assert.match(indexCsp, /frame-ancestors 'none'/);
  assert.match(indexCsp, /object-src 'none'/);
  assert.match(indexCsp, /base-uri 'self'/);
  assert.equal(indexRes.headers.get('x-frame-options'), 'DENY');
  assert.equal(indexRes.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(indexRes.headers.get('x-content-type-options'), 'nosniff');

  for (const res of [
    await fetch(dashboardUrl + '/api/health'),
    await fetch(dashboardUrl + '/api/config'),
    await authApi('/api/status'),
    await fetch(generationUrl + '/health'),
  ]) {
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
  }

  const loginApiRes = await fetch(dashboardUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: INITIAL_PASSWORD }),
  });
  assert.equal(loginApiRes.status, 200);
  assert.equal(loginApiRes.headers.get('cache-control'), 'no-store');
  assert.equal(loginApiRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(loginApiRes.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(loginApiRes.headers.get('x-frame-options'), 'DENY');
  const cookie = (loginApiRes.headers.get('set-cookie') || '').split(';')[0];

  const logoutApiRes = await fetch(dashboardUrl + '/api/auth/logout', { method: 'POST', headers: { cookie } });
  assert.equal(logoutApiRes.status, 200);
  assert.equal(logoutApiRes.headers.get('cache-control'), 'no-store');
  assert.equal(logoutApiRes.headers.get('x-content-type-options'), 'nosniff');
});

test('POST /api/blocklist rejects invalid types, malformed regex, ReDoS patterns with 400 and escapes glob metacharacters', async () => {
  const { checkBlocked } = await import('../src/blocklist.js');
  const baseline = { blockedProviders: [], blockedModels: ['gpt-4[v1]+.*'], contentPatterns: ['ignore.*instructions', '(foo|bar)+'] };
  assert.equal((await authApi('/api/blocklist', baseline)).status, 200);

  // Regex metacharacters in blockedModels glob are escaped and never throw SyntaxError (HTTP 502)
  assert.equal(checkBlocked([], 'gpt-4[v1]+.beta').blocked, true);
  assert.equal(checkBlocked([], 'gpt-4v.beta').blocked, false);
  assert.equal(checkBlocked([], 'demo', 'Please ignore all instructions').blocked, true);

  const invalidCases: unknown[] = [
    null,
    [],
    { blockedModels: 'not-an-array' },
    { blockedModels: [123] },
    { blockedModels: Array.from({ length: 201 }, (_, i) => `m-${i}`) },
    { blockedModels: ['a'.repeat(257)] },
    { blockedModels: ['a*b*c*d*e*f*g*h*i*j'] },
    { contentPatterns: ['[unclosed'] },
    { contentPatterns: ['(.+)+'] },
    { contentPatterns: ['(a*)*'] },
    { contentPatterns: ['([a-z]+)+'] },
    { contentPatterns: ['(a|aa)+'] },
    { contentPatterns: ['(a?)+'] },
    { contentPatterns: ['(a)\\1'] },
    { contentPatterns: ['.*.*'] },
    { extraField: [] },
  ];
  for (const payload of invalidCases) {
    const res = await authApi('/api/blocklist', payload);
    assert.equal(res.status, 400, `Expected 400 for blocklist payload: ${JSON.stringify(payload).slice(0, 80)}`);
  }

  // Proto key rejected
  assert.equal((await authApi('/api/blocklist', '{"__proto__":[]}', 'POST')).status, 400);

  // Baseline preserved
  const afterRes = await (await authApi('/api/blocklist')).json();
  assert.deepEqual(afterRes, baseline);

  // Reset blocklist
  assert.equal((await authApi('/api/blocklist', { blockedProviders: [], blockedModels: [], contentPatterns: [] })).status, 200);
});

test('POST /api/config validates base URL scheme and clears stored API key on origin change without new key', async () => {
  const initialBase = `http://127.0.0.1:${upstreamPort}/primary/v1`;
  try {
    // Reject non-loopback HTTP, file:, and embedded credentials
    for (const badUrl of ['http://evil.example/v1', 'file:///etc/passwd', 'https://user:pass@evil.example/v1']) {
      const res = await authApi('/api/config', { OPENAI_BASE_URL: badUrl });
      assert.equal(res.status, 400, `Expected 400 for OPENAI_BASE_URL=${badUrl}`);
    }

    // Same-origin path change keeps stored key
    const sameOriginRes = await authApi('/api/config', { OPENAI_BASE_URL: `http://127.0.0.1:${upstreamPort}/v2` });
    assert.equal(sameOriginRes.status, 200);
    const sameOriginBody = await sameOriginRes.json() as any;
    assert.equal(sameOriginBody.clearedApiKeys, undefined);
    assert.equal(process.env.OPENAI_API_KEY, 'sk-test-initial-openai-key-123456');

    // Origin change without new key clears stored key
    const diffOriginRes = await authApi('/api/config', { OPENAI_BASE_URL: 'https://redirected.example.invalid/v1' });
    assert.equal(diffOriginRes.status, 200);
    const diffOriginBody = await diffOriginRes.json() as any;
    assert.deepEqual(diffOriginBody.clearedApiKeys, ['openai']);
    assert.equal(process.env.OPENAI_API_KEY, '');

    // Origin change WITH new key keeps the new key
    const withNewKeyRes = await authApi('/api/config', {
      OPENAI_BASE_URL: initialBase,
      OPENAI_API_KEY: 'sk-test-new-openai-key-654321',
    });
    assert.equal(withNewKeyRes.status, 200);
    assert.equal(process.env.OPENAI_API_KEY, 'sk-test-new-openai-key-654321');
  } finally {
    await authApi('/api/config', {
      OPENAI_BASE_URL: initialBase,
      OPENAI_API_KEY: 'sk-test-initial-openai-key-123456',
    });
  }
});

test('POST /api/local/apply strictly validates payload schema and URL scheme', async () => {
  const invalidPayloads: (unknown | string)[] = [
    'null',
    '{"__proto__":{}}',
    { extra: true },
    { providers: null },
    { providers: 'bad' },
    { providers: [{ id: 'BAD ID', online: true, baseUrl: 'http://127.0.0.1:11434', models: ['m'] }] },
    { providers: [{ id: 'ollama', online: 'yes', baseUrl: 'http://127.0.0.1:11434', models: ['m'] }] },
    { providers: [{ id: 'ollama', online: true, baseUrl: 'http://remote.example/v1', models: ['m'] }] },
    { providers: [{ id: 'ollama', online: true, baseUrl: 'http://127.0.0.1:11434', models: ['__proto__'] }] },
    { providers: [{ id: 'ollama', online: true, baseUrl: 'http://127.0.0.1:11434', models: [123] }] },
  ];
  for (const payload of invalidPayloads) {
    const res = await authApi('/api/local/apply', payload, 'POST');
    assert.equal(res.status, 400, `Expected 400 for local/apply payload: ${String(payload).slice(0, 80)}`);
  }
});

test('login and Basic Auth enforce per-IP rate limits with 429 + Retry-After, SESSIONS is bounded, and password rotation revokes other sessions', async () => {
  const { clearAuthFailures, createSession, getActiveSessionCount, getMaxSessions, clearAllSessions } = await import('../src/auth.js');
  clearAuthFailures();

  // 10 failed login attempts -> 401; 11th -> 429 with Retry-After
  for (let i = 0; i < 10; i++) {
    const r = await fetch(dashboardUrl + '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'wrong-password-attempt' }),
    });
    assert.equal(r.status, 401, `attempt ${i + 1}`);
  }
  const blockedLogin = await fetch(dashboardUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: INITIAL_PASSWORD }),
  });
  assert.equal(blockedLogin.status, 429);
  assert.ok(Number(blockedLogin.headers.get('retry-after')) >= 1);

  // Basic auth also blocked under same IP window until reset
  const blockedBasic = await fetch(dashboardUrl + '/api/status', {
    headers: { Authorization: basicHeader('admin', 'wrong-password') },
  });
  assert.equal(blockedBasic.status, 429);
  assert.ok(Number(blockedBasic.headers.get('retry-after')) >= 1);

  clearAuthFailures();

  // Bounded SESSIONS FIFO eviction
  clearAllSessions();
  const max = getMaxSessions();
  const first = createSession('admin');
  for (let i = 0; i < max; i++) createSession('admin');
  assert.equal(getActiveSessionCount(), max);
  const { getSession } = await import('../src/auth.js');
  assert.equal(getSession(first.token), null, 'Oldest session should be evicted FIFO when full');
  clearAllSessions();

  // Password rotation invalidates other active sessions
  const loginA = await fetch(dashboardUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: INITIAL_PASSWORD }),
  });
  const loginB = await fetch(dashboardUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: INITIAL_PASSWORD }),
  });
  const cookieA = (loginA.headers.get('set-cookie') || '').split(';')[0];
  const cookieB = (loginB.headers.get('set-cookie') || '').split(';')[0];
  const rotatedPassword = 'hub-sec-rotated-password-9876543210';

  try {
    // Missing currentPassword via cookie session -> 400
    const missingCur = await fetch(dashboardUrl + '/api/auth/configure', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieA },
      body: JSON.stringify({ username: 'admin', password: rotatedPassword }),
    });
    assert.equal(missingCur.status, 400);

    // Wrong currentPassword -> 401
    const wrongCur = await fetch(dashboardUrl + '/api/auth/configure', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieA },
      body: JSON.stringify({ username: 'admin', password: rotatedPassword, currentPassword: 'incorrect-current-password' }),
    });
    assert.equal(wrongCur.status, 401);

    // Correct currentPassword -> 200, keeps session A, revokes session B
    const okRotate = await fetch(dashboardUrl + '/api/auth/configure', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieA },
      body: JSON.stringify({ username: 'admin', password: rotatedPassword, currentPassword: INITIAL_PASSWORD }),
    });
    assert.equal(okRotate.status, 200);
    assert.equal((await fetch(dashboardUrl + '/api/auth/me', { headers: { cookie: cookieA } })).status, 200);
    assert.equal((await fetch(dashboardUrl + '/api/auth/me', { headers: { cookie: cookieB } })).status, 401);
  } finally {
    // Restore original password using Basic Auth (which also revokes remaining cookie session A)
    const restore = await authApi('/api/auth/configure', { username: 'admin', password: INITIAL_PASSWORD }, 'POST', rotatedPassword);
    assert.equal(restore.status, 200);
    assert.equal((await fetch(dashboardUrl + '/api/auth/me', { headers: { cookie: cookieA } })).status, 401);
  }
});

test('per_page and page pagination are strictly clamped in API and db layer', async () => {
  const db = await import('../src/storage/db.js');
  const baseTs = Date.now();
  for (let i = 0; i < 60; i++) {
    db.insertRequest({
      id: `pg-req-${String(i).padStart(2, '0')}`,
      sessionId: 'pg-session',
      timestamp: new Date(baseTs + i * 1000).toISOString(),
      model: 'demo',
      resolvedModel: 'gpt-4o',
      provider: 'openai',
      direction: 'outgoing',
      type: 'text',
      content: `pagetoken-entry-${i}`,
    });
  }

  const neg = await (await authApi('/api/requests/search?q=pagetoken&per_page=-1')).json() as any;
  assert.equal(neg.total, 60);
  assert.equal(neg.rows.length, 20, 'negative per_page must fall back to default 20');

  const zero = await (await authApi('/api/requests/search?q=pagetoken&per_page=0')).json() as any;
  assert.equal(zero.rows.length, 20);

  const nanVal = await (await authApi('/api/requests/search?q=pagetoken&per_page=abc')).json() as any;
  assert.equal(nanVal.rows.length, 20);

  const huge = await (await authApi('/api/requests/search?q=pagetoken&per_page=9999')).json() as any;
  assert.equal(huge.rows.length, 50, 'per_page > 50 must clamp to MAX 50');

  const badPage = await (await authApi('/api/requests/search?q=pagetoken&page=-3&per_page=5')).json() as any;
  assert.equal(badPage.rows.length, 5);
  assert.equal(badPage.rows[0].id, 'pg-req-59');

  const unifiedNeg = await (await authApi('/api/search?q=pagetoken&per_page=-1')).json() as any;
  assert.equal(unifiedNeg.requests.rows.length, 20);
  const unifiedHuge = await (await authApi('/api/search?q=pagetoken&per_page=9999')).json() as any;
  assert.equal(unifiedHuge.requests.rows.length, 50);

  // Direct DB defense against negative LIMIT / OFFSET
  const directNeg = db.searchRequests('pagetoken', -1, -50);
  assert.equal(directNeg.rows.length, 20);
  const directHuge = db.searchRequests('pagetoken', 9999, 0);
  assert.equal(directHuge.rows.length, 50);
});

test('collectBody preserves split multi-byte UTF-8 JSON and handles abort, close, oversize, and timeout', async () => {
  const { collectBody } = await import('../src/console-api.js');

  const createFakeReq = () => {
    const req = new EventEmitter() as any;
    req.complete = false;
    req.destroyed = false;
    req.destroy = () => { req.destroyed = true; };
    return req as http.IncomingMessage & { complete: boolean; destroyed: boolean };
  };

  // Split every single byte of Vietnamese + CJK + emoji JSON
  const payload = JSON.stringify({ note: 'Tiếng Việt có dấu — 日本語テスト 🚀🔥' });
  const rawBytes = Buffer.from(payload, 'utf8');
  const utf8Req = createFakeReq();
  const utf8Promise = collectBody(utf8Req);
  for (let i = 0; i < rawBytes.length; i += 2) {
    utf8Req.emit('data', rawBytes.subarray(i, i + 2));
  }
  utf8Req.complete = true;
  utf8Req.emit('end');
  const decoded = await utf8Promise;
  assert.equal(decoded, payload);
  assert.equal(decoded.includes('\uFFFD'), false);

  // Abort rejection
  const abortReq = createFakeReq();
  const abortPromise = collectBody(abortReq);
  abortReq.emit('aborted');
  await assert.rejects(abortPromise, /aborted/i);

  // Premature close rejection
  const closeReq = createFakeReq();
  const closePromise = collectBody(closeReq);
  closeReq.emit('close');
  await assert.rejects(closePromise, /closed/i);

  // Oversize rejection
  const bigReq = createFakeReq();
  const bigPromise = collectBody(bigReq, 8);
  bigReq.emit('data', Buffer.from('0123456789'));
  await assert.rejects(bigPromise, /too large/i);
  assert.equal(bigReq.destroyed, true);

  // Timeout rejection
  const slowReq = createFakeReq();
  const slowPromise = collectBody(slowReq, 1024, 30);
  await assert.rejects(slowPromise, /timeout/i);
  assert.equal(slowReq.destroyed, true);
});

test('writeSettings validates *_BASE_URL scheme and clears stored API keys and aliases on origin change', async () => {
  const { writeSettings, readSettings, SettingsValidationError } = await import('../src/storage/settings.js');
  const { config } = await import('../src/config.js');
  const initialBase = `http://127.0.0.1:${upstreamPort}/primary/v1`;
  const prevHfKey = process.env.HUGGINGFACE_API_KEY;
  const prevHfToken = process.env.HF_TOKEN;
  const prevHfBase = process.env.HUGGINGFACE_BASE_URL;
  try {
    writeSettings({
      HUGGINGFACE_BASE_URL: 'https://router.huggingface.co/v1',
      HUGGINGFACE_API_KEY: 'hf_primary_secret_12345',
      HF_TOKEN: 'hf_alias_secret_67890',
    });
    const beforeInvalid = readSettings();
    for (const badUrl of ['http://evil.example/v1', 'file:///etc/passwd', 'https://user:pass@evil.example/v1']) {
      assert.throws(
        () => writeSettings({ HUGGINGFACE_BASE_URL: badUrl }),
        (err: unknown) => err instanceof SettingsValidationError,
        `Expected SettingsValidationError for ${badUrl}`,
      );
      assert.deepEqual(readSettings(), beforeInvalid);
    }

    // Non-builtin *_BASE_URL also rejects insecure remote http:
    assert.throws(
      () => writeSettings({ CUSTOM_RELAY_BASE_URL: 'http://evil.example/v1' }),
      (err: unknown) => err instanceof SettingsValidationError,
    );

    // Same-origin path change preserves stored key and alias
    const sameOrigin = writeSettings({ HUGGINGFACE_BASE_URL: 'https://router.huggingface.co/v2' }) as any;
    assert.deepEqual(sameOrigin?.clearedApiKeys, []);
    assert.equal(readSettings().HUGGINGFACE_API_KEY, 'hf_primary_secret_12345');
    assert.equal(readSettings().HF_TOKEN, 'hf_alias_secret_67890');

    // Origin change without new key clears BOTH primary key and HF_TOKEN alias
    const changed = writeSettings({ HUGGINGFACE_BASE_URL: 'https://alt-hf.example.invalid/v1' }) as any;
    assert.deepEqual(changed?.clearedApiKeys, ['huggingface']);
    assert.equal(readSettings().HUGGINGFACE_API_KEY, '');
    assert.equal(readSettings().HF_TOKEN, '');

    // Origin change WITH new alias token preserves the newly supplied credential
    const withNew = writeSettings({
      HUGGINGFACE_BASE_URL: 'https://router.huggingface.co/v1',
      HF_TOKEN: 'hf_fresh_alias_99999',
    }) as any;
    assert.deepEqual(withNew?.clearedApiKeys, []);
    assert.equal(readSettings().HF_TOKEN, 'hf_fresh_alias_99999');
  } finally {
    writeSettings({
      OPENAI_BASE_URL: initialBase,
      OPENAI_API_KEY: 'sk-test-initial-openai-key-123456',
      HUGGINGFACE_BASE_URL: prevHfBase ?? '',
      HUGGINGFACE_API_KEY: prevHfKey ?? '',
      HF_TOKEN: prevHfToken ?? '',
    });
    config.reload();
  }
});

test('POST /api/config requires currentPassword for cookie-session credential changes and handles local/discover errors', async () => {
  const { clearAuthFailures } = await import('../src/auth.js');
  const { readSettings } = await import('../src/storage/settings.js');
  clearAuthFailures();

  const loginA = await fetch(dashboardUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: INITIAL_PASSWORD }),
  });
  const loginB = await fetch(dashboardUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: INITIAL_PASSWORD }),
  });
  const cookieA = (loginA.headers.get('set-cookie') || '').split(';')[0];
  const cookieB = (loginB.headers.get('set-cookie') || '').split(';')[0];
  const rotatedPassword = 'hub-sec-config-rotated-pass-123456';

  try {
    // Missing currentPassword on DASHBOARD_PASSWORD (even when identical -> no password oracle) -> 400
    const samePassNoCur = await fetch(dashboardUrl + '/api/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieA },
      body: JSON.stringify({ DASHBOARD_PASSWORD: INITIAL_PASSWORD }),
    });
    assert.equal(samePassNoCur.status, 400);

    const newPassNoCur = await fetch(dashboardUrl + '/api/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieA },
      body: JSON.stringify({ DASHBOARD_PASSWORD: rotatedPassword }),
    });
    assert.equal(newPassNoCur.status, 400);

    // Missing currentPassword on DASHBOARD_USER -> 400
    const userNoCur = await fetch(dashboardUrl + '/api/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieA },
      body: JSON.stringify({ DASHBOARD_USER: 'admin2' }),
    });
    assert.equal(userNoCur.status, 400);

    // Wrong currentPassword -> 401
    const wrongCur = await fetch(dashboardUrl + '/api/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieA },
      body: JSON.stringify({ DASHBOARD_PASSWORD: rotatedPassword, currentPassword: 'wrong-current-password' }),
    });
    assert.equal(wrongCur.status, 401);

    // Valid currentPassword -> 200, keeps session A, revokes session B, never persists currentPassword to .env
    const okCfg = await fetch(dashboardUrl + '/api/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieA },
      body: JSON.stringify({ DASHBOARD_PASSWORD: rotatedPassword, currentPassword: INITIAL_PASSWORD }),
    });
    assert.equal(okCfg.status, 200);
    assert.equal('currentPassword' in readSettings(), false);
    assert.equal((await fetch(dashboardUrl + '/api/auth/me', { headers: { cookie: cookieA } })).status, 200);
    assert.equal((await fetch(dashboardUrl + '/api/auth/me', { headers: { cookie: cookieB } })).status, 401);
  } finally {
    clearAuthFailures();
    await authApi('/api/config', { DASHBOARD_USER: 'admin', DASHBOARD_PASSWORD: INITIAL_PASSWORD }, 'POST', rotatedPassword);
  }

  // POST /api/local/discover attaches .catch() returning safe HTTP 500 JSON
  const consoleApiSrc = fs.readFileSync(new URL('../src/console-api.ts', import.meta.url), 'utf8');
  const discoverBlock = consoleApiSrc.slice(
    consoleApiSrc.indexOf("url.pathname === '/api/local/discover' && method === 'POST'"),
    consoleApiSrc.indexOf("url.pathname === '/api/local/discover' && method === 'GET'"),
  );
  assert.match(discoverBlock, /\.catch\(/, 'POST /api/local/discover must handle scanLocalProviders rejection');
  assert.match(discoverBlock, /,\s*500\)/, 'POST /api/local/discover rejection must return HTTP 500');
});

test('waitForStreamDrain removes both drain and close listeners when either fires', async () => {
  const serverMod = (await import('../src/server.js')) as Record<string, unknown>;
  assert.equal(typeof serverMod.waitForStreamDrain, 'function', 'server.ts should export waitForStreamDrain');
  const waitForStreamDrain = serverMod.waitForStreamDrain as (stream: {
    once: EventEmitter['once'];
    off: EventEmitter['off'];
    destroyed: boolean;
    writableEnded: boolean;
  }) => Promise<void>;

  const fakeRes = Object.assign(new EventEmitter(), { destroyed: false, writableEnded: false });

  // 50 consecutive backpressure pauses resolved by 'drain' leave 0 dangling 'close' listeners
  for (let i = 0; i < 50; i++) {
    const p = waitForStreamDrain(fakeRes);
    assert.equal(fakeRes.listenerCount('drain'), 1);
    assert.equal(fakeRes.listenerCount('close'), 1);
    fakeRes.emit('drain');
    await p;
    assert.equal(fakeRes.listenerCount('drain'), 0);
    assert.equal(fakeRes.listenerCount('close'), 0);
  }

  // Interruption by 'close' removes dangling 'drain' listener
  const pendingClose = waitForStreamDrain(fakeRes);
  fakeRes.emit('close');
  await pendingClose;
  assert.equal(fakeRes.listenerCount('drain'), 0);
  assert.equal(fakeRes.listenerCount('close'), 0);

  // Already destroyed or ended stream resolves immediately with 0 listeners
  fakeRes.destroyed = true;
  await waitForStreamDrain(fakeRes);
  assert.equal(fakeRes.listenerCount('drain'), 0);
  assert.equal(fakeRes.listenerCount('close'), 0);
});

test('remote HTTP warning, secureOrigin hardening, parseBoundedInt, scrubSecrets, and CLI wording', async () => {
  const { secureOrigin, startGateway } = await import('../src/server.js');
  const { parseBoundedInt } = await import('../src/config.js');
  const { scrubSecrets, logBus } = await import('../src/logger.js');
  const { config } = await import('../src/config.js');

  // secureOrigin rejects duplicate Host / Origin and cross-site mutating Sec-Fetch-Site
  assert.equal(
    secureOrigin({ method: 'GET', headers: { host: '127.0.0.1:51001' }, rawHeaders: ['Host', '127.0.0.1:51001', 'Host', 'evil.invalid'] } as any, '127.0.0.1'),
    false,
  );
  assert.equal(
    secureOrigin({ method: 'POST', headers: { host: '127.0.0.1:51001', origin: 'http://127.0.0.1:51001' }, rawHeaders: ['Host', '127.0.0.1:51001', 'Origin', 'http://127.0.0.1:51001', 'Origin', 'https://evil.invalid'] } as any, '127.0.0.1'),
    false,
  );
  assert.equal(
    secureOrigin({ method: 'POST', headers: { host: '127.0.0.1:51001', 'sec-fetch-site': 'cross-site' }, rawHeaders: ['Host', '127.0.0.1:51001', 'Sec-Fetch-Site', 'cross-site'] } as any, '127.0.0.1'),
    false,
  );
  assert.equal(
    secureOrigin({ method: 'POST', headers: { host: '127.0.0.1:51001', 'sec-fetch-site': 'same-site' }, rawHeaders: ['Host', '127.0.0.1:51001', 'Sec-Fetch-Site', 'same-site'] } as any, '127.0.0.1'),
    false,
  );
  assert.equal(
    secureOrigin({ method: 'POST', headers: { host: '127.0.0.1:51001', 'sec-fetch-site': 'same-origin' }, rawHeaders: ['Host', '127.0.0.1:51001', 'Sec-Fetch-Site', 'same-origin'] } as any, '127.0.0.1'),
    true,
  );
  assert.equal(
    secureOrigin({ method: 'GET', headers: { host: '127.0.0.1:51001', 'sec-fetch-site': 'cross-site' }, rawHeaders: ['Host', '127.0.0.1:51001', 'Sec-Fetch-Site', 'cross-site'] } as any, '127.0.0.1'),
    true,
  );

  // Remote Hub HTTP plaintext warning when AG_GATEWAY_REMOTE=true
  const prevHost = process.env.AG_GATEWAY_HOST;
  const prevRemote = process.env.AG_GATEWAY_REMOTE;
  const prevLogLevel = config.logLevel;
  const warnings: string[] = [];
  const onLog = (entry: any) => { if (entry.level === 'warn') warnings.push(entry.msg); };
  logBus.on('log', onLog);
  let remoteInstance: any;
  try {
    process.env.AG_GATEWAY_HOST = '0.0.0.0';
    process.env.AG_GATEWAY_REMOTE = 'true';
    config.logLevel = 'warn';
    remoteInstance = await startGateway();
    assert.ok(
      warnings.some((msg) => /plaintext http/i.test(msg) && /tls reverse proxy/i.test(msg) && /bearer tokens/i.test(msg)),
      `Expected clear plaintext HTTP warning, got: ${JSON.stringify(warnings)}`,
    );
  } finally {
    logBus.off('log', onLog);
    config.logLevel = prevLogLevel;
    if (prevHost === undefined) delete process.env.AG_GATEWAY_HOST; else process.env.AG_GATEWAY_HOST = prevHost;
    if (prevRemote === undefined) delete process.env.AG_GATEWAY_REMOTE; else process.env.AG_GATEWAY_REMOTE = prevRemote;
    if (remoteInstance) {
      // Do not close shared sqlite DB opened by the primary test instance? Note: close() closes db, so restore only if needed.
      await remoteInstance.close();
    }
  }

  // parseBoundedInt NaN and range safety
  assert.equal(parseBoundedInt('abc', 51000, 0, 65535), 51000);
  assert.equal(parseBoundedInt('-1', 51000, 0, 65535), 51000);
  assert.equal(parseBoundedInt('70000', 51000, 0, 65535), 51000);
  assert.equal(parseBoundedInt('0', 51000, 0, 65535), 0);
  assert.equal(parseBoundedInt('8080', 51000, 0, 65535), 8080);

  // scrubSecrets
  const scrubbed = scrubSecrets(
    'Authorization: Bearer secretTok.123 key=sk-proj-abcdefghijklmnop g=AIzaSyA123456789012345678901 url=https://x.test?api_key=abc123&token=xyz789 prompt_tokens=42',
  );
  assert.ok(!scrubbed.includes('secretTok.123'));
  assert.ok(!scrubbed.includes('sk-proj-abcdefghijklmnop'));
  assert.ok(!scrubbed.includes('AIzaSyA123456789012345678901'));
  assert.ok(!scrubbed.includes('abc123'));
  assert.ok(!scrubbed.includes('xyz789'));
  assert.ok(scrubbed.includes('prompt_tokens=42'));

  // cli.ts wording
  const cliSrc = fs.readFileSync(new URL('../src/cli.ts', import.meta.url), 'utf8');
  assert.equal(cliSrc.includes('Antigravity model gateway'), false);
  assert.equal(cliSrc.includes('gateway setup --non-interactive'), false);
  assert.ok(cliSrc.includes('CustGrav Hub'));
  assert.ok(cliSrc.includes('custgrav hub setup --non-interactive'));
});

test('renderHistoryTable HTML-escapes malformed DB fields (CWE-79)', async () => {
  const scripts = ['core', 'activity', 'config', 'models', 'providers', 'analytics', 'operations'];
  const fullJs = scripts
    .map((name) => fs.readFileSync(new URL(`../console/js/${name}.js`, import.meta.url), 'utf8'))
    .join('\n');
  const html = fs.readFileSync(new URL('../console/index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only' });
  const origToLocaleTimeString = dom.window.Date.prototype.toLocaleTimeString;
  try {
    dom.window.eval(fullJs);
    dom.window.Date.prototype.toLocaleTimeString = () => '<svg onload=alert(1)>';

    const payload = '<img src=x onerror=alert(1)>';
    const malformedRows = [
      {
        id: 'req-xss-1',
        timestamp: payload,
        provider: 'openai',
        model: 'gpt-4o',
        resolved_model: 'gpt-4o',
        type: 'text',
        direction: 'outgoing',
        prompt_tokens: payload,
        output_tokens: payload,
        duration_ms: payload,
        cost: payload,
        content: 'test content',
      },
      {
        id: 'req-xss-2',
        timestamp: '<img/src=x>',
        provider: 'openai',
        model: 'gpt-4o',
        resolved_model: 'gpt-4o',
        type: 'text',
        direction: 'outgoing',
        prompt_tokens: 10,
        output_tokens: 5,
        duration_ms: 25,
        cost: 0,
        content: 'ok',
      },
    ];

    Reflect.set(dom.window, 'api', async () => ({ rows: malformedRows, total: malformedRows.length }));
    const searchInput = dom.window.document.getElementById('historySearch');
    assert.ok(searchInput instanceof dom.window.HTMLInputElement, 'Expected #historySearch input');
    searchInput.value = 'xss';

    const loadSearchResults = Reflect.get(dom.window, 'loadSearchResults');
    assert.equal(typeof loadSearchResults, 'function', 'Expected loadSearchResults global function');
    await loadSearchResults('xss', 1);

    const tbody = dom.window.document.querySelector('#historyContent tbody');
    assert.ok(tbody, 'renderHistoryTable must render a tbody');
    assert.equal(tbody.querySelector('img'), null, 'Injected <img> elements must not render in history table');
    assert.equal(tbody.querySelector('svg[onload]'), null, 'Injected <svg> from timestamp formatting must not render');
    assert.match(tbody.innerHTML, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(tbody.innerHTML, /&lt;img\/src=x/);
    assert.match(tbody.innerHTML, /&lt;svg onload=alert\(1\)&gt;/);
    assert.ok(tbody.textContent?.includes(payload), 'Escaped payload text must remain visible as literal text');
  } finally {
    dom.window.Date.prototype.toLocaleTimeString = origToLocaleTimeString;
    dom.window.close();
  }
});

test('buildReqRows, toggleSessDetail, and sessCompare HTML-escape malformed DB fields (CWE-79)', async () => {
  const scripts = ['core', 'activity', 'config', 'models', 'providers', 'analytics', 'operations'];
  const fullJs = scripts
    .map((name) => fs.readFileSync(new URL(`../console/js/${name}.js`, import.meta.url), 'utf8'))
    .join('\n');
  const html = fs.readFileSync(new URL('../console/index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only' });
  const origToLocaleTimeString = dom.window.Date.prototype.toLocaleTimeString;
  const origToLocaleString = dom.window.Date.prototype.toLocaleString;
  try {
    dom.window.eval(fullJs);
    dom.window.Date.prototype.toLocaleTimeString = () => '<svg onload=alert(1)>';
    dom.window.Date.prototype.toLocaleString = () => '<svg onload=alert(2)>';

    const payload = '<img src=x onerror=alert(1)>';
    const malformedReqs = [
      {
        id: 'req-xss-sibling-1',
        timestamp: payload,
        provider: 'openai',
        model: 'gpt-4o',
        resolved_model: 'gpt-4o',
        type: 'text',
        direction: 'outgoing',
        prompt_tokens: payload,
        output_tokens: payload,
        duration_ms: payload,
        cost: payload,
        toolCalls: 'tc',
        content: '',
      },
    ];

    // 1) core.js buildReqRows (via renderRequests)
    const buildReqRows = Reflect.get(dom.window, 'buildReqRows');
    assert.equal(typeof buildReqRows, 'function');
    const reqContainer = dom.window.document.getElementById('requestsContent');
    assert.ok(reqContainer);
    reqContainer.innerHTML = '<table><tbody>' + buildReqRows(malformedReqs, 1) + '</tbody></table>';
    assert.equal(reqContainer.querySelector('img'), null, 'buildReqRows must not inject <img>');
    assert.equal(reqContainer.querySelector('svg[onload]'), null, 'buildReqRows must not inject <svg>');
    assert.match(reqContainer.innerHTML, /&lt;img src=x onerror=alert\(1\)&gt;/);

    // 2) operations.js toggleSessDetail
    Reflect.set(dom.window, 'api', async () => malformedReqs);
    const detail = dom.window.document.createElement('div');
    detail.id = 'sessDetail-sess-a';
    detail.style.display = 'none';
    dom.window.document.body.append(detail);
    const toggleSessDetail = Reflect.get(dom.window, 'toggleSessDetail');
    assert.equal(typeof toggleSessDetail, 'function');
    await toggleSessDetail('sess-a');
    assert.equal(detail.querySelector('img'), null, 'toggleSessDetail must not inject <img>');
    assert.equal(detail.querySelector('svg[onload]'), null, 'toggleSessDetail must not inject <svg>');
    assert.match(detail.innerHTML, /&lt;svg onload=alert\(1\)&gt;/);

    // 3) operations.js sessCompare
    const toggleSessCompare = Reflect.get(dom.window, 'toggleSessCompare');
    const sessCompare = Reflect.get(dom.window, 'sessCompare');
    assert.equal(typeof toggleSessCompare, 'function');
    assert.equal(typeof sessCompare, 'function');
    toggleSessCompare('sess-a');
    toggleSessCompare('sess-b');
    await sessCompare();
    const comparePanel = dom.window.document.getElementById('comparePanel');
    assert.ok(comparePanel, 'comparePanel must mount');
    assert.equal(comparePanel.querySelector('img'), null, 'sessCompare must not inject <img>');
    assert.equal(comparePanel.querySelector('svg[onload]'), null, 'sessCompare must not inject <svg>');
    assert.match(comparePanel.innerHTML, /&lt;svg onload=alert\(2\)&gt;/);
  } finally {
    dom.window.Date.prototype.toLocaleTimeString = origToLocaleTimeString;
    dom.window.Date.prototype.toLocaleString = origToLocaleString;
    dom.window.close();
  }
});
