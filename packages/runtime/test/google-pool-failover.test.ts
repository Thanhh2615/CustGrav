import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import { once } from 'node:events';
import {
  attemptGooglePoolFailover,
  isGoogleQuotaFailure,
  resolveGoogleFailoverPool,
  type PoolFailoverOptions,
} from '../src/engine/google-pool-failover';
import * as nativeSubagentResponse from '../src/engine/native-subagent-response';
import {
  acquireGoogleAccount,
  getGooglePoolStatus,
  recordGoogleAccessTokenLease,
  refreshGoogleAccount,
  resetGoogleAccountState,
  resolveGoogleAccountIdByToken,
  setGoogleLoopbackHttpForTests,
} from '../src/fleet/google-accounts';

const servers: http.Server[] = [];
const clients: http.ClientRequest[] = [];
const quotaError = JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED' } });
type Pool = ReturnType<PoolFailoverOptions['loadCustomModels']>[number];

beforeEach(() => setGoogleLoopbackHttpForTests(true));
afterEach(async () => {
  setGoogleLoopbackHttpForTests(false);
  for (const client of clients.splice(0)) client.destroy();
  for (const server of servers) server.closeAllConnections();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  resetGoogleAccountState();
});

async function serve(handler: http.RequestListener) {
  const server = http.createServer(handler);
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
function pool(apiUrl = 'https://daily-cloudcode-pa.googleapis.com'): Pool {
  return {
    name: 'models/my-work',
    provider: 'google-cloudcode',
    externalModelName: 'gemini-pro',
    apiUrl,
    googlePool: { nativeFailoverEnabled: true, maxConcurrency: 1 },
    googleAccounts: [
      { id: 'first', accessToken: 'token-first', project: 'standby-project' },
      { id: 'second', accessToken: 'token-second' },
    ],
  };
}
async function gateway(models: Pool[], options: Partial<PoolFailoverOptions> = {}, originalStatus = 429) {
  const completions: Promise<boolean>[] = [];
  const origin = await serve((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const operation = attemptGooglePoolFailover(
        req,
        res,
        Buffer.concat(chunks),
        { statusCode: originalStatus, headers: {} } as http.IncomingMessage,
        quotaError,
        {
          loadCustomModels: () => models,
          forwardingHeaders: (headers) => {
            const result = { ...headers };
            delete result.connection;
            delete result['transfer-encoding'];
            return result;
          },
          timeoutMs: 1000,
          ...options,
        },
      );
      completions.push(operation);
      void operation.then((handled) => {
        if (!handled && !res.destroyed && !res.writableEnded) {
          res.writeHead(429);
          res.end(quotaError);
        }
      });
    });
  });
  return { origin, completions };
}
function send(origin: string, model = 'gemini-pro', path = '/v1internal:streamGenerateContent?alt=sse') {
  let outgoing!: http.ClientRequest;
  const response = new Promise<http.IncomingMessage>((resolve, reject) => {
    outgoing = http.request(
      `${origin}${path}`,
      {
        method: 'POST',
        headers: { authorization: 'Bearer original', 'x-goog-user-project': 'original-project' },
      },
      resolve,
    );
    outgoing.on('error', reject);
    outgoing.end(JSON.stringify({ model, project: 'original-project' }));
    clients.push(outgoing);
  });
  return { request: outgoing, response };
}
async function text(response: http.IncomingMessage) {
  let value = '';
  for await (const chunk of response) value += chunk.toString();
  return value;
}

describe('native Google account failover', () => {
  it('requires one explicit matching pool and never combines unrelated models', () => {
    const configured = pool();
    const body = Buffer.from('{"model":"models/gemini-pro"}');
    expect(resolveGoogleFailoverPool([configured], body)).toBe(configured);
    expect(resolveGoogleFailoverPool([{ ...configured, googlePool: {} }], body)).toBeUndefined();
    expect(resolveGoogleFailoverPool([{ ...configured, enabled: false }], body)).toBeUndefined();
    expect(resolveGoogleFailoverPool([{ ...configured, externalModelName: 'claude-sonnet' }], body)).toBeUndefined();
    expect(resolveGoogleFailoverPool([configured, { ...configured, name: 'models/duplicate' }], body)).toBeUndefined();
    expect(resolveGoogleFailoverPool([{ ...configured, externalModelName: 'gemini-flash' }], body)).toBeUndefined();
    expect(
      resolveGoogleFailoverPool(
        [{ ...configured, externalModelName: 'gpt-oss' }],
        Buffer.from('{"model":"claude-sonnet"}'),
      ),
    ).toBeUndefined();
  });
  it('recognizes only structured quota diagnoses for HTTP 400', () => {
    expect(isGoogleQuotaFailure(400, quotaError)).toBe(true);
    expect(isGoogleQuotaFailure(400, '{"error":{"message":"Prompt contains: quota exceeded"}}')).toBe(false);
    expect(
      isGoogleQuotaFailure(400, '{"error":{"status":"INVALID_ARGUMENT"},"request":{"prompt":"quota exceeded"}}'),
    ).toBe(false);
  });

  it('keeps public Gemini requests closed instead of replaying an incompatible Cloud Code envelope', async () => {
    const requestFn = vi.fn(() => {
      throw new Error('Public request must not be replayed');
    });
    const fixture = await gateway([pool()], { requestFn: requestFn as unknown as typeof http.request });
    const response = await send(fixture.origin, 'gemini-pro', '/v1beta/models/gemini-pro:generateContent').response;
    expect(response.statusCode).toBe(429);
    await text(response);
    expect(requestFn).not.toHaveBeenCalled();
    expect(getGooglePoolStatus()).toEqual([]);
  });

  it('recovers from quota HTTP 400 and keeps the exhausted standby out of subsequent attempts', async () => {
    const attempted: string[] = [];
    const upstream = await serve((req, res) => {
      attempted.push(req.headers.authorization!);
      if (req.headers.authorization === 'Bearer token-first') {
        res.writeHead(400);
        res.end(
          JSON.stringify({
            error: { status: 'RESOURCE_EXHAUSTED', message: 'Individual quota exceeded. Resets in 1h.' },
          }),
        );
      } else res.end('recovered');
    });
    const fixture = await gateway([pool(upstream)], {}, 400);
    expect(await text(await send(fixture.origin).response)).toBe('recovered');
    expect(await text(await send(fixture.origin).response)).toBe('recovered');
    expect(attempted).toEqual(['Bearer token-first', 'Bearer token-second', 'Bearer token-second']);
    expect(getGooglePoolStatus().find((account) => account.id === 'first')).toMatchObject({
      status: 'cooldown',
      modelCooldowns: [{ modelName: 'gemini-pro', reason: 'quota-exhausted' }],
    });
  });

  it('returns a standby validation error without retrying another account', async () => {
    let attempts = 0;
    const upstream = await serve((_req, res) => {
      attempts++;
      res.writeHead(400);
      res.end('{"error":{"status":"INVALID_ARGUMENT","message":"invalid schema"}}');
    });
    const fixture = await gateway([pool(upstream)]);
    const response = await send(fixture.origin).response;
    expect(response.statusCode).toBe(400);
    expect(await text(response)).toContain('INVALID_ARGUMENT');
    expect(attempts).toBe(1);
  });

  it('distinguishes explicit quota 403 from permission errors mentioning quota', () => {
    expect(isGoogleQuotaFailure(403, quotaError)).toBe(true);
    expect(isGoogleQuotaFailure(403, '{"error":{"message":"Permission denied to inspect quota"}}')).toBe(false);
    expect(
      isGoogleQuotaFailure(
        403,
        '{"error":{"details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"RATE_LIMIT_EXCEEDED"}]}}',
      ),
    ).toBe(true);
    expect(isGoogleQuotaFailure(429, 'unavailable')).toBe(true);
  });

  it('uses only the chosen pool and replaces both project fields with the standby account', async () => {
    let received: { auth?: string; project?: string; body?: string } = {};
    const upstream = await serve((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString();
      });
      req.on('end', () => {
        received = { auth: req.headers.authorization, project: req.headers['x-goog-user-project'] as string, body };
        res.end('done');
      });
    });
    const selected = pool(upstream);
    selected.googlePool!.preferredAccountId = 'second';
    const unrelated = { ...pool(upstream), name: 'models/other', externalModelName: 'claude-sonnet' };
    const fixture = await gateway([unrelated, selected]);
    const response = await send(fixture.origin).response;
    expect(await text(response)).toBe('done');
    expect(received.auth).toBe('Bearer token-second');
    expect(received.project).toBeUndefined();
    expect(JSON.parse(received.body!)).not.toHaveProperty('project');
    expect(getGooglePoolStatus().find((account) => account.id === 'second')).toMatchObject({
      inFlight: 0,
      succeeded: 1,
    });
  });

  it('keeps the lease for the full SSE stream and enforces maxConcurrency', async () => {
    let streaming!: http.ServerResponse;
    const upstream = await serve((_req, res) => {
      streaming = res;
      res.writeHead(200);
      res.write('data: first\n\n');
    });
    const selected = pool(upstream);
    selected.googleAccounts = selected.googleAccounts!.slice(0, 1);
    const fixture = await gateway([selected]);
    const first = await send(fixture.origin).response;
    expect(getGooglePoolStatus()[0].inFlight).toBe(1);
    const second = await send(fixture.origin).response;
    expect(second.statusCode).toBe(429);
    await text(second);
    expect(getGooglePoolStatus()[0].inFlight).toBe(1);
    streaming.end('data: end\n\n');
    expect(await text(first)).toContain('data: end');
    expect(getGooglePoolStatus()[0]).toMatchObject({ inFlight: 0, succeeded: 1 });
  });

  it('releases and retries after an aborted standby error body', async () => {
    const attempted: string[] = [];
    const upstream = await serve((req, res) => {
      attempted.push(req.headers.authorization!);
      if (req.headers.authorization === 'Bearer token-first') {
        res.writeHead(429, { 'content-length': '1000' });
        res.write('{"error":');
        setImmediate(() => res.socket?.destroy());
      } else res.end('recovered');
    });
    const fixture = await gateway([pool(upstream)]);
    expect(await text(await send(fixture.origin).response)).toBe('recovered');
    expect(attempted).toEqual(['Bearer token-first', 'Bearer token-second']);
    expect(getGooglePoolStatus().every((account) => account.inFlight === 0)).toBe(true);
  });

  it('bounds a standby that never returns headers and releases its lease', async () => {
    const upstream = await serve(() => {});
    const track = vi.fn();
    const fixture = await gateway([pool(upstream)], { timeoutMs: 40, trackUpstream: track });
    const response = await send(fixture.origin).response;
    expect(response.statusCode).toBe(429);
    await text(response);
    expect(track).toHaveBeenCalledOnce();
    expect((track.mock.calls[0][0] as http.ClientRequest).destroyed).toBe(true);
    expect(getGooglePoolStatus().every((account) => account.inFlight === 0)).toBe(true);
  });

  it('cancels an active standby stream when the downstream disconnects', async () => {
    const upstream = await serve((_req, res) => {
      res.writeHead(200);
      res.write('data: first\n\n');
    });
    const track = vi.fn();
    const fixture = await gateway([pool(upstream)], { trackUpstream: track });
    const call = send(fixture.origin);
    const response = await call.response;
    response.destroy();
    await fixture.completions[0];
    expect(getGooglePoolStatus().every((account) => account.inFlight === 0)).toBe(true);
    expect((track.mock.calls[0][0] as http.ClientRequest).destroyed).toBe(true);
  });

  it('does not start another standby when the tracked request is stopped during shutdown', async () => {
    const upstream = await serve(() => {});
    let stopping = false;
    let tracked!: http.ClientRequest;
    const fixture = await gateway([pool(upstream)], {
      trackUpstream: (request) => {
        tracked = request;
      },
      isStopping: () => stopping,
    });
    const call = send(fixture.origin);
    void call.response.catch(() => {});
    await vi.waitFor(() => expect(tracked).toBeDefined());
    stopping = true;
    tracked.destroy();
    expect(await fixture.completions[0]).toBe(true);
    call.request.destroy();
    expect(getGooglePoolStatus().every((account) => account.inFlight === 0)).toBe(true);
    expect(getGooglePoolStatus().filter((account) => account.requests > 0)).toHaveLength(1);
  });

  it('does not mark standby as succeeded when forwardNativeGeneration returns false', async () => {
    const spy = vi.spyOn(nativeSubagentResponse, 'forwardNativeGeneration').mockResolvedValueOnce(false as never);
    try {
      const upstream = await serve((_req, res) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end('data: {"candidates":[]}\n\n');
      });
      const selected = pool(upstream);
      selected.googlePool!.preferredAccountId = 'second';
      const server = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          void attemptGooglePoolFailover(
            req,
            res,
            Buffer.concat(chunks),
            { statusCode: 429, headers: {} } as http.IncomingMessage,
            quotaError,
            {
              loadCustomModels: () => [selected],
              forwardingHeaders: (h) => ({ ...h }),
              timeoutMs: 1000,
            },
            {
              context: { scope: 'conversation:test', stable: true, requestId: 'req-1' },
              resolve: () => undefined,
            },
          ).then((handled) => {
            if (!res.writableEnded) {
              res.writeHead(handled ? 502 : 429);
              res.end();
            }
          });
        });
      });
      servers.push(server);
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const response = await send(origin).response;
      await text(response);
      expect(spy).toHaveBeenCalledOnce();
      const second = getGooglePoolStatus().find((account) => account.id === 'second');
      expect(second).toMatchObject({ inFlight: 0, succeeded: 0, failed: 1 });
    } finally {
      spy.mockRestore();
    }
  });

  it('identifies and cools down a failing account via sha256 access-token lease map after token rotation', async () => {
    const attempted: string[] = [];
    const upstream = await serve((req, res) => {
      attempted.push(req.headers.authorization!);
      res.end('recovered-via-standby');
    });
    const configured = pool(upstream);
    configured.googleAccounts = [
      { id: 'acct-1', accessToken: 'ya29.old-token', project: 'proj-a' },
      { id: 'acct-2', accessToken: 'ya29.standby-token', project: 'proj-b' },
    ];
    recordGoogleAccessTokenLease('ya29.rotated-token', 'acct-1');
    expect(resolveGoogleAccountIdByToken('ya29.rotated-token')).toBe('acct-1');

    const fixture = await gateway([configured]);
    let req!: http.ClientRequest;
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      req = http.request(
        `${fixture.origin}/v1internal:streamGenerateContent?alt=sse`,
        {
          method: 'POST',
          headers: { authorization: 'Bearer ya29.rotated-token', 'x-goog-user-project': 'proj-other' },
        },
        resolve,
      );
      req.on('error', reject);
      req.end(JSON.stringify({ model: 'gemini-pro', project: 'proj-other' }));
      clients.push(req);
    });
    expect(await text(response)).toBe('recovered-via-standby');
    // acct-1 must be excluded from candidates and recorded in cooldown.
    expect(attempted).toEqual(['Bearer ya29.standby-token']);
    const failed = getGooglePoolStatus().find((account) => account.id === 'acct-1');
    expect(failed).toMatchObject({ failed: 1, status: 'cooldown' });
  });

  it('identifies and excludes a failing account by unique request project when token is unknown', async () => {
    const attempted: string[] = [];
    const upstream = await serve((req, res) => {
      attempted.push(req.headers.authorization!);
      res.end('recovered-by-project');
    });
    const configured = pool(upstream);
    configured.googleAccounts = [
      { id: 'acct-1', accessToken: 'ya29.saved-old', project: 'unique-proj-1' },
      { id: 'acct-2', accessToken: 'ya29.standby-2', project: 'unique-proj-2' },
    ];

    const fixture = await gateway([configured]);
    let req!: http.ClientRequest;
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      req = http.request(
        `${fixture.origin}/v1internal:streamGenerateContent?alt=sse`,
        {
          method: 'POST',
          headers: { authorization: 'Bearer ya29.untracked-token' },
        },
        resolve,
      );
      req.on('error', reject);
      req.end(JSON.stringify({ model: 'gemini-pro', project: 'unique-proj-1' }));
      clients.push(req);
    });
    expect(await text(response)).toBe('recovered-by-project');
    expect(attempted).toEqual(['Bearer ya29.standby-2']);
    expect(getGooglePoolStatus().find((account) => account.id === 'acct-1')).toMatchObject({
      failed: 1,
      status: 'cooldown',
    });
  });

  it('rotates round-robin sticky affinity after stickyLimit consecutive turns', async () => {
    const accounts = [
      { id: 'rr-a', accessToken: 'ya29.a', expiresAt: Date.now() + 3_600_000 },
      { id: 'rr-b', accessToken: 'ya29.b', expiresAt: Date.now() + 3_600_000 },
    ];
    const picked: string[] = [];
    for (let turn = 0; turn < 7; turn++) {
      const lease = await acquireGoogleAccount(
        'models/rr',
        accounts,
        { strategy: 'round-robin', stickyLimit: 3 },
        'conv-sticky-window',
      );
      picked.push(lease.account.id);
      lease.release({ status: 200 });
    }
    expect(picked).toEqual(['rr-a', 'rr-a', 'rr-a', 'rr-b', 'rr-b', 'rr-b', 'rr-a']);
  });

  it('enforces stickyLimit under concurrent acquires, interleaved sessions, and only for round-robin', async () => {
    const accounts = [
      { id: 'rr-a', accessToken: 'ya29.a', expiresAt: Date.now() + 3_600_000 },
      { id: 'rr-b', accessToken: 'ya29.b', expiresAt: Date.now() + 3_600_000 },
    ];
    // Concurrent burst of 4 acquires with stickyLimit: 3 must not exceed 3 on rr-a.
    const burst = await Promise.all(
      Array.from({ length: 4 }, () =>
        acquireGoogleAccount(
          'models/rr-conc',
          accounts,
          { strategy: 'round-robin', stickyLimit: 3, maxConcurrency: 10 },
          'conv-concurrent',
        ),
      ),
    );
    expect(burst.map((lease) => lease.account.id)).toEqual(['rr-a', 'rr-a', 'rr-a', 'rr-b']);
    for (const lease of burst) lease.release({ status: 200 });

    resetGoogleAccountState();
    // Interleaved session bumping rr-b's lastUsed must not cause conv-1 to stay on rr-a on turn 4.
    const seq: string[] = [];
    for (let turn = 0; turn < 3; turn++) {
      const lease = await acquireGoogleAccount(
        'models/rr-interleaved',
        accounts,
        { strategy: 'round-robin', stickyLimit: 3 },
        'conv-1',
      );
      seq.push(lease.account.id);
      lease.release({ status: 200 });
    }
    const otherSession = await acquireGoogleAccount(
      'models/rr-interleaved',
      accounts,
      { strategy: 'round-robin', stickyLimit: 3 },
      'conv-2',
    );
    expect(otherSession.account.id).toBe('rr-b');
    otherSession.release({ status: 200 });
    const fourth = await acquireGoogleAccount(
      'models/rr-interleaved',
      accounts,
      { strategy: 'round-robin', stickyLimit: 3 },
      'conv-1',
    );
    seq.push(fourth.account.id);
    fourth.release({ status: 200 });
    expect(seq).toEqual(['rr-a', 'rr-a', 'rr-a', 'rr-b']);

    resetGoogleAccountState();
    // Non-round-robin strategies (e.g. least-loaded) do not enforce stickyLimit rotation.
    const leastLoadedPicked: string[] = [];
    for (let turn = 0; turn < 4; turn++) {
      const lease = await acquireGoogleAccount(
        'models/ll-sticky',
        accounts,
        { strategy: 'least-loaded', stickyLimit: 2 },
        'conv-ll',
      );
      leastLoadedPicked.push(lease.account.id);
      lease.release({ status: 200 });
    }
    expect(leastLoadedPicked).toEqual(['rr-a', 'rr-a', 'rr-a', 'rr-a']);
  });

  it('does not resurface an access-token lease when resetGoogleAccountState runs during an in-flight refresh', async () => {
    const tokenServer = await serve((_req, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ access_token: 'ya29.in-flight-token', expires_in: 3600 }));
      }, 30);
    });
    const pendingRefresh = refreshGoogleAccount(
      {
        id: 'acct-reset',
        refreshToken: 'rt-1',
        clientId: 'cid-1',
      },
      `${tokenServer}/token`,
    );
    resetGoogleAccountState('acct-reset');
    await pendingRefresh;
    expect(resolveGoogleAccountIdByToken('ya29.in-flight-token')).toBeUndefined();
  });

  it('records trimmed project cooldown so the cooled-down account cannot be immediately re-acquired', async () => {
    const attempted: string[] = [];
    const upstream = await serve((req, res) => {
      attempted.push(req.headers.authorization!);
      res.end('recovered-trimmed-proj');
    });
    const configured = pool(upstream);
    configured.googleAccounts = [
      { id: 'acct-trim-1', accessToken: 'ya29.trim-1', project: 'proj-trimmed', expiresAt: Date.now() + 3_600_000 },
      { id: 'acct-trim-2', accessToken: 'ya29.trim-2', project: 'proj-other-2', expiresAt: Date.now() + 3_600_000 },
    ];
    const fixture = await gateway([configured]);
    let req!: http.ClientRequest;
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      req = http.request(
        `${fixture.origin}/v1internal:streamGenerateContent?alt=sse`,
        {
          method: 'POST',
          headers: { authorization: 'Bearer ya29.untracked-trim' },
        },
        resolve,
      );
      req.on('error', reject);
      req.end(JSON.stringify({ model: 'gemini-pro', project: '  proj-trimmed  ' }));
      clients.push(req);
    });
    expect(await text(response)).toBe('recovered-trimmed-proj');
    expect(attempted).toEqual(['Bearer ya29.trim-2']);
    await expect(
      acquireGoogleAccount(
        'models/custom-google',
        [configured.googleAccounts[0]],
        {},
        undefined,
        'gemini-pro',
        'https://daily-cloudcode-pa.googleapis.com',
      ),
    ).rejects.toThrow(/No Google account is currently eligible/);
  });

  it('excludes and cools down all pool account IDs sharing a rotated access token', async () => {
    const attempted: string[] = [];
    const upstream = await serve((req, res) => {
      attempted.push(req.headers.authorization!);
      res.end('recovered-clean-account');
    });
    const configured = pool(upstream);
    configured.googleAccounts = [
      { id: 'dup-1', accessToken: 'ya29.old-dup', project: 'p1', expiresAt: Date.now() + 3_600_000 },
      { id: 'dup-2', accessToken: 'ya29.old-dup', project: 'p2', expiresAt: Date.now() + 3_600_000 },
      { id: 'clean-3', accessToken: 'ya29.clean-3', project: 'p3', expiresAt: Date.now() + 3_600_000 },
    ];
    recordGoogleAccessTokenLease('ya29.shared-rotated', 'dup-1');
    recordGoogleAccessTokenLease('ya29.shared-rotated', 'dup-2');
    const fixture = await gateway([configured]);
    let req!: http.ClientRequest;
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      req = http.request(
        `${fixture.origin}/v1internal:streamGenerateContent?alt=sse`,
        {
          method: 'POST',
          headers: { authorization: 'Bearer ya29.shared-rotated' },
        },
        resolve,
      );
      req.on('error', reject);
      req.end(JSON.stringify({ model: 'gemini-pro', project: 'unrelated' }));
      clients.push(req);
    });
    expect(await text(response)).toBe('recovered-clean-account');
    expect(attempted).toEqual(['Bearer ya29.clean-3']);
    const status = getGooglePoolStatus();
    expect(status.find((a) => a.id === 'dup-1')).toMatchObject({ failed: 1, status: 'cooldown' });
    expect(status.find((a) => a.id === 'dup-2')).toMatchObject({ failed: 1, status: 'cooldown' });
  });
});
