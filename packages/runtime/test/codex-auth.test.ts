import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as https from 'https';
import * as os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import type { CustomModel } from '../src/engine/server';
import { stopCleanupInterval } from '../src/engine/shared';
import { runCustomModelRequest, stopCustomRequests } from '../src/engine/request-executor';
import { applyRequestOptions, type GeminiBody } from '../src/engine/request-options';
import { mapGeminiToOpenAIResponses } from '../src/engine/translators/openai-responses';
import {
  CODEX_AUTH_MAX_BYTES,
  CODEX_PINNED_API_URL,
  CodexAuthError,
  buildCodexRequestHeaders,
  discoverCodexCliModels,
  getCodexAuth,
  isExpiredJwt,
  isPinnedCodexApiUrl,
  parseDiscoveredReasoningMetadata,
  parseReasoningEffortList,
  resetCodexAuthCache,
  resolveCodexAuthFile,
  resolveCodexExecutable,
} from '../src/fleet/codex-auth';
import { validateCustomModel } from '../src/vault/schema-validator';
import { ModelStore } from '../src/vault/model-store';
import { createModelManager } from '../src/catalog/model-management';
import { resolveFormatForCatalog, resolveModelProviderForCatalog } from '../src/engine/catalog-injector';
import { runModelsCli } from '../../cli/commands/models.mjs';

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('https', () => ({ request: vi.fn() }));

const directories: string[] = [];
const servers: http.Server[] = [];
const originalCodexHome = process.env.CODEX_HOME;

function makeTempDir(prefix = 'agy-codex-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  directories.push(dir);
  return dir;
}

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  return new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)).then(
    () => `http://127.0.0.1:${(server.address() as { port: number }).port}`,
  );
}

function codexModel(overrides: Partial<CustomModel> = {}): CustomModel {
  return {
    name: 'models/codex-main',
    displayName: 'GPT-5.4 Codex',
    description: '',
    provider: 'openai-codex',
    apiUrl: CODEX_PINNED_API_URL,
    apiKey: '',
    apiFormat: 'openai-responses',
    authMode: 'codex-local',
    externalModelName: 'gpt-5.4',
    reasoningEffort: 'medium',
    enabled: true,
    ...overrides,
  };
}

function createFakeSpawn(
  onMessage: (msg: Record<string, unknown>, pushLine: (obj: unknown) => void, end: () => void) => void,
) {
  const sentMessages: Record<string, unknown>[] = [];
  const sentRawLines: string[] = [];
  const spawnCalls: Array<{ cmd: string; args: readonly string[]; options: Record<string, unknown> }> = [];
  let killCalls = 0;

  const spawnFn = ((cmd: string, args: readonly string[], options: Record<string, unknown>) => {
    spawnCalls.push({ cmd, args, options });
    const proc = new EventEmitter() as EventEmitter & {
      stdin: PassThrough;
      stdout: PassThrough;
      kill: () => boolean;
    };
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    proc.stdin = stdin;
    proc.stdout = stdout;
    let closed = false;
    const end = () => {
      if (closed) return;
      closed = true;
      stdout.end();
      queueMicrotask(() => proc.emit('close', 0));
    };
    proc.kill = () => {
      killCalls += 1;
      end();
      return true;
    };

    const pushLine = (obj: unknown) => {
      if (!closed) stdout.write(`${JSON.stringify(obj)}\n`);
    };

    let buf = '';
    stdin.on('data', (chunk: Buffer | string) => {
      buf += chunk.toString();
      let idx: number;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        if (!line) continue;
        sentRawLines.push(line);
        const parsed = JSON.parse(line) as Record<string, unknown>;
        sentMessages.push(parsed);
        onMessage(parsed, pushLine, end);
      }
    });
    stdin.on('end', () => {
      // Simulate graceful shutdown when stdin closes
      if (!closed) {
        queueMicrotask(end);
      }
    });

    return proc as unknown as ChildProcess;
  }) as unknown as typeof import('node:child_process').spawn;

  return {
    spawnFn,
    sentMessages,
    sentRawLines,
    spawnCalls,
    getKillCalls: () => killCalls,
  };
}

const plainCodec = {
  encryptString: (v: string) => `enc:${v}`,
  decryptString: (v: string) => (v.startsWith('enc:') ? v.slice(4) : v),
};

afterAll(stopCleanupInterval);
afterEach(async () => {
  vi.restoreAllMocks();
  stopCustomRequests();
  resetCodexAuthCache();
  if (originalCodexHome === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = originalCodexHome;
  for (const server of servers) server.closeAllConnections();
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
  for (const dir of directories.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Item 2 codex-local read-only auth, discovery, pinning, and execution', () => {
  it('loads auth.json strictly read-only, extracts account_id/JWT expiry, caches cleanly, and rejects expired/symlink/oversized files', () => {
    const dir = makeTempDir();
    const home = path.join(dir, 'home');
    fs.mkdirSync(path.join(home, '.codex'), { recursive: true });

    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const validJwt = makeJwt({
      exp: futureExp,
      'https://api.openai.com/auth': { chatgpt_account_id: 'acct-from-jwt' },
    });
    const defaultAuthFile = resolveCodexAuthFile({ USERPROFILE: home });
    expect(defaultAuthFile).toBe(path.join(home, '.codex', 'auth.json'));

    const rawBody = JSON.stringify({
      tokens: {
        access_token: validJwt,
        refresh_token: 'rt-unchanged',
      },
    });
    fs.writeFileSync(defaultAuthFile, rawBody, 'utf8');
    const beforeStat = fs.statSync(defaultAuthFile);

    const auth = getCodexAuth({ env: {}, homeDir: home });
    expect(auth.accessToken).toBe(validJwt);
    expect(auth.accountId).toBe('acct-from-jwt');
    expect(auth.credentialKey).toBe('acct-from-jwt');
    expect(auth.expiresAtMs).toBe(futureExp * 1000);

    // Explicit tokens.account_id takes precedence and CODEX_HOME overrides default path
    const codexHome = path.join(dir, 'custom-codex');
    fs.mkdirSync(codexHome, { recursive: true });
    const overrideFile = path.join(codexHome, 'auth.json');
    fs.writeFileSync(
      overrideFile,
      JSON.stringify({ tokens: { access_token: 'opaque-token-no-exp', account_id: 'acct-explicit' } }),
      'utf8',
    );
    const overrideAuth = getCodexAuth({ env: { CODEX_HOME: codexHome }, homeDir: home });
    expect(overrideAuth.accountId).toBe('acct-explicit');
    expect(overrideAuth.sourcePath).toBe(overrideFile);
    expect(isExpiredJwt('opaque-token-no-exp')).toBe(false);

    // File contents & mtime never mutated on read
    expect(fs.readFileSync(defaultAuthFile, 'utf8')).toBe(rawBody);
    expect(fs.statSync(defaultAuthFile).mtimeMs).toBe(beforeStat.mtimeMs);

    // Expired JWT throws actionable read-only message referencing `codex login`
    const expiredJwt = makeJwt({ exp: Math.floor(Date.now() / 1000) - 60 });
    fs.writeFileSync(
      overrideFile,
      JSON.stringify({ tokens: { access_token: expiredJwt } }),
      'utf8',
    );
    expect(() => getCodexAuth({ env: { CODEX_HOME: codexHome }, homeDir: home })).toThrow(/codex login.*read-only/i);

    // Missing file message mentions `codex login` and OS keyring limitation
    expect(() => getCodexAuth({ env: { CODEX_HOME: path.join(dir, 'absent') }, homeDir: home })).toThrow(CodexAuthError);
    expect(() => getCodexAuth({ env: { CODEX_HOME: path.join(dir, 'absent') }, homeDir: home })).toThrow(
      /codex login[\s\S]*OS keyring-only/i,
    );

    // Oversized file rejected
    fs.writeFileSync(overrideFile, ' '.repeat(CODEX_AUTH_MAX_BYTES + 1), 'utf8');
    expect(() => getCodexAuth({ env: { CODEX_HOME: codexHome }, homeDir: home })).toThrow(/256 KiB/);

    // Invalid JSON & missing tokens rejected
    fs.writeFileSync(overrideFile, '{not-json', 'utf8');
    expect(() => getCodexAuth({ env: { CODEX_HOME: codexHome }, homeDir: home })).toThrow(/invalid JSON/i);
    fs.writeFileSync(overrideFile, JSON.stringify({ tokens: {} }), 'utf8');
    expect(() => getCodexAuth({ env: { CODEX_HOME: codexHome }, homeDir: home })).toThrow(/OS keyring-only/i);

    // Symlinked parent directory (junction works without Windows Admin) rejected
    const targetDir = path.join(dir, 'real-codex');
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, 'auth.json'), rawBody, 'utf8');
    const linkParent = path.join(dir, 'linked-codex');
    fs.symlinkSync(targetDir, linkParent, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => getCodexAuth({ env: { CODEX_HOME: linkParent }, homeDir: home })).toThrow(/symlink/i);

    // Symlinked leaf file rejected (real file symlink when OS allows, deterministic lstatFn fallback on Windows EPERM)
    const outsideAuth = path.join(dir, 'outside-auth.json');
    const symlinkLeafDir = path.join(dir, 'leaf-link-codex');
    fs.mkdirSync(symlinkLeafDir, { recursive: true });
    fs.writeFileSync(outsideAuth, rawBody, 'utf8');
    const symlinkLeafFile = path.join(symlinkLeafDir, 'auth.json');
    let usedRealFileLink = false;
    try {
      fs.symlinkSync(outsideAuth, symlinkLeafFile, 'file');
      usedRealFileLink = true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EACCES') throw error;
    }
    if (usedRealFileLink) {
      expect(() => getCodexAuth({ env: { CODEX_HOME: symlinkLeafDir }, homeDir: home })).toThrow(/symlink/i);
    } else {
      fs.writeFileSync(overrideFile, rawBody, 'utf8');
      const lstatFn = ((target: fs.PathLike, ...rest: unknown[]) => {
        if (path.resolve(String(target)) === path.resolve(overrideFile)) {
          return {
            isSymbolicLink: () => true,
            isDirectory: () => false,
            isFile: () => false,
          } as unknown as fs.Stats;
        }
        return (fs.lstatSync as (...args: unknown[]) => fs.Stats)(target, ...rest);
      }) as typeof fs.lstatSync;
      expect(() => getCodexAuth({ env: { CODEX_HOME: codexHome }, homeDir: home, lstatFn })).toThrow(/symlink/i);
    }
  });

  it('resolves codex binary safely without cwd/shim hijack and discovers models via app-server JSONL without jsonrpc field', async () => {
    const dir = makeTempDir();
    const binDir = path.join(dir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const shimCmd = path.join(binDir, 'codex.cmd');
    const nativeExe = path.join(binDir, process.platform === 'win32' ? 'codex.exe' : 'codex');
    fs.writeFileSync(shimCmd, '@echo off\r\n', 'utf8');
    fs.writeFileSync(nativeExe, 'stub', { mode: 0o755 });

    // Skips relative `.` PATH segment and rejects explicit `.cmd` shim on win32
    expect(
      resolveCodexExecutable({
        env: { PATH: `.${path.delimiter}${binDir}` },
        platform: process.platform,
      }),
    ).toBe(nativeExe);
    if (process.platform === 'win32') {
      expect(() => resolveCodexExecutable({ executablePath: shimCmd, platform: 'win32' })).toThrow(/codex\.exe/i);
    }

    // Successful paginated discovery + notification ignore + control char sanitization + NO "jsonrpc" field
    const happy = createFakeSpawn((msg, pushLine) => {
      if (msg.method === 'initialize') {
        pushLine({ method: 'server/notice', params: { ok: true } });
        pushLine({ id: msg.id, result: { serverInfo: { name: 'codex-app-server' } } });
      } else if (msg.method === 'account/read') {
        pushLine({ id: msg.id, result: { account: { email: 'u\u0007ser@example.com', planType: 'plus' } } });
      } else if (msg.method === 'model/list') {
        const cursor = (msg.params as { cursor?: string } | undefined)?.cursor;
        if (!cursor) {
          pushLine({
            id: msg.id,
            result: {
              data: [
                {
                  model: 'gpt-5.4\u0000',
                  displayName: 'GPT\u001b 5.4',
                  inputModalities: ['text', 'image'],
                  supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }],
                  defaultReasoningEffort: 'medium',
                  contextWindow: 400000,
                  maxOutputTokens: 128000,
                },
                { model: 'internal-hidden', hidden: true },
              ],
              nextCursor: 'page-2',
            },
          });
        } else {
          pushLine({
            id: msg.id,
            result: {
              data: [{ id: 'gpt-5.3-codex', displayName: 'Codex 5.3' }],
              nextCursor: null,
            },
          });
        }
      }
    });

    const result = await discoverCodexCliModels({
      executablePath: nativeExe,
      platform: process.platform,
      spawnFn: happy.spawnFn,
    });
    expect(happy.spawnCalls[0].args).toEqual(['app-server', '--stdio']);
    expect(happy.spawnCalls[0].options.shell).toBe(false);
    if (process.platform === 'win32') {
      expect((happy.spawnCalls[0].options.env as NodeJS.ProcessEnv).NoDefaultCurrentDirectoryInExePath).toBe('1');
    }
    for (const msg of happy.sentMessages) {
      expect('jsonrpc' in msg).toBe(false);
    }
    expect(result.account).toEqual({ authenticated: true, email: 'user@example.com', planType: 'plus' });
    expect(result.models).toEqual([
      {
        id: 'gpt-5.4',
        displayName: 'GPT 5.4',
        contextWindow: 400000,
        maxOutputTokens: 128000,
        supportsVision: true,
        supportsThinking: true,
        supportedReasoningEfforts: ['low', 'high'],
        defaultReasoningEffort: 'medium',
      },
      {
        id: 'gpt-5.3-codex',
        displayName: 'Codex 5.3',
      },
    ]);

    // Unauthenticated CLI reports actionable error
    const unauth = createFakeSpawn((msg, pushLine) => {
      if (msg.method === 'initialize') pushLine({ id: msg.id, result: {} });
      else if (msg.method === 'account/read') pushLine({ id: msg.id, result: { account: null, requiresOpenaiAuth: true } });
    });
    await expect(
      discoverCodexCliModels({ executablePath: nativeExe, platform: process.platform, spawnFn: unauth.spawnFn }),
    ).rejects.toThrow(/codex login/i);
  });

  it('translates codexBackend payloads with developer role, instructions fallback, stream:true, store:false, and stripped token caps', () => {
    const body: GeminiBody & { contents: Array<{ role?: string; parts: Array<{ text?: string }> }> } = {
      systemInstruction: { parts: [{ text: 'System instruction from host' }] },
      generationConfig: { maxOutputTokens: 8192 },
      contents: [
        { role: 'developer', parts: [{ text: 'Developer instruction' }] },
        { role: 'user', parts: [{ text: 'Hi' }] },
      ],
    };
    const translated = mapGeminiToOpenAIResponses(body, 'gpt-5.4', 'state-1', { codexBackend: true });
    expect(translated.instructions).toBe('Follow the conversation instructions.');
    expect(translated.input).toEqual([
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'System instruction from host' }] },
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'Developer instruction' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Hi' }] },
    ]);

    const configured = codexModel({
      maxOutputTokens: 16384,
      extraBody: {
        max_output_tokens: 9999,
        max_tokens: 8888,
        max_completion_tokens: 7777,
      },
    });
    const finalPayload = applyRequestOptions({ ...translated, instructions: '   ' }, configured, 'openai-responses', false, undefined, {
      codexBackend: true,
    });
    expect(finalPayload.stream).toBe(true);
    expect(finalPayload.store).toBe(false);
    expect(finalPayload.max_output_tokens).toBeUndefined();
    expect(finalPayload.max_tokens).toBeUndefined();
    expect(finalPayload.max_completion_tokens).toBeUndefined();
    expect(finalPayload.instructions).toBe('Follow the conversation instructions.');
  });

  it('pins CODEX_PINNED_API_URL + TLS, coalesces SSE for non-stream callers, completes tool round-trip, and retries once on 401', async () => {
    const dir = makeTempDir();
    process.env.CODEX_HOME = dir;
    const authFile = path.join(dir, 'auth.json');
    fs.writeFileSync(
      authFile,
      JSON.stringify({ tokens: { access_token: 'tok-v1', account_id: 'acct-pin' } }),
      'utf8',
    );

    let callIndex = 0;
    const seenRequests: Array<{ headers: http.IncomingHttpHeaders; body: Record<string, unknown> }> = [];
    const upstreamUrl = await serve((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        callIndex += 1;
        seenRequests.push({
          headers: req.headers,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
        });
        if (callIndex === 1) {
          // Simulate rotated token written externally by `codex login` before 401 retry
          fs.writeFileSync(
            authFile,
            JSON.stringify({ tokens: { access_token: 'tok-v2', account_id: 'acct-pin' } }),
            'utf8',
          );
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'expired' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(
          'data: {"type":"response.output_text.delta","delta":"Codex "}\n\n' +
            'data: {"type":"response.output_text.delta","delta":"ok"}\n\n' +
            'data: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"Codex ok"}]}],"usage":{"input_tokens":5,"output_tokens":2,"total_tokens":7}}}\n\n',
        );
        res.end();
      });
    });

    vi.mocked(https.request).mockImplementation(((
      target: string | URL,
      options: https.RequestOptions,
      receive: (res: http.IncomingMessage) => void,
    ) => {
      expect(String(target)).toBe(CODEX_PINNED_API_URL);
      expect(options.rejectUnauthorized).toBe(true);
      return http.request(upstreamUrl, { method: options.method, headers: options.headers }, receive);
    }) as typeof https.request);

    // Bypass attempt with rawUrl + allowUnauthorized:true on disk still pins URL and rejectsUnauthorized:false
    const runtimeModel = codexModel({ rawUrl: true, allowUnauthorized: true, maxOutputTokens: 2048 });
    const proxy = await serve((_req, res) => {
      void runCustomModelRequest(
        res,
        runtimeModel,
        {
          systemInstruction: { parts: [{ text: 'Be brief' }] },
          contents: [{ role: 'user', parts: [{ text: 'Say ok' }] }],
        },
        false,
        [runtimeModel],
        false,
      );
    });

    const resp = await fetch(proxy);
    expect(resp.status).toBe(200);
    const json = (await resp.json()) as { candidates: Array<{ content: { parts: Array<{ text?: string }> } }> };
    expect(json.candidates[0].content.parts[0].text).toBe('Codex ok');
    expect(seenRequests).toHaveLength(2);
    expect(seenRequests[0].headers.authorization).toBe('Bearer tok-v1');
    expect(seenRequests[1].headers.authorization).toBe('Bearer tok-v2');
    expect(seenRequests[1].headers['chatgpt-account-id']).toBe('acct-pin');
    expect(seenRequests[1].headers.originator).toBe('codex_cli_rs');
    expect(seenRequests[1].headers.accept).toBe('text/event-stream');
    expect(seenRequests[1].body.stream).toBe(true);
    expect(seenRequests[1].body.store).toBe(false);
    expect(seenRequests[1].body.max_output_tokens).toBeUndefined();

    // Tool call round-trip
    const upstreamToolUrl = await serve((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          input: Array<{ type?: string; call_id?: string; output?: string }>;
        };
        const toolOut = parsed.input.find((item) => item.type === 'function_call_output');
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(
          `data: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"Tool:${toolOut?.call_id}"}]}]}}\n\n`,
        );
        res.end();
      });
    });
    vi.mocked(https.request).mockImplementation(((
      target: string | URL,
      options: https.RequestOptions,
      receive: (res: http.IncomingMessage) => void,
    ) => {
      expect(String(target)).toBe(CODEX_PINNED_API_URL);
      expect(options.rejectUnauthorized).toBe(true);
      return http.request(upstreamToolUrl, { method: options.method, headers: options.headers }, receive);
    }) as typeof https.request);

    const toolProxy = await serve((_req, res) => {
      void runCustomModelRequest(
        res,
        codexModel(),
        {
          contents: [
            { role: 'user', parts: [{ text: 'Check dir' }] },
            { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'list_dir', args: {} } }] },
            { role: 'user', parts: [{ functionResponse: { id: 'call_1', name: 'list_dir', response: { ok: true } } }] },
          ],
        },
        false,
        [codexModel()],
        false,
      );
    });
    const toolRes = await fetch(toolProxy);
    expect(toolRes.status).toBe(200);
    expect(JSON.stringify(await toolRes.json())).toContain('Tool:call_1');

    // Non-pinned URL and custom Authorization overrides are rejected cleanly
    const badUrlRes = await fetch(
      await serve((_req, res) => {
        void runCustomModelRequest(
          res,
          codexModel({ apiUrl: 'https://evil.example/backend-api/codex/responses' }),
          { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
          false,
          [],
          false,
        );
      }),
    );
    expect(badUrlRes.status).toBe(400);

    const badHeaderRes = await fetch(
      await serve((_req, res) => {
        void runCustomModelRequest(
          res,
          codexModel({ customHeaders: { Authorization: 'Bearer spoof' } }),
          { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
          false,
          [],
          false,
        );
      }),
    );
    expect(badHeaderRes.status).toBe(400);
  });

  it('normalizes extended reasoning effort schemas in parseReasoningEffortList and parseDiscoveredReasoningMetadata', () => {
    expect(
      parseReasoningEffortList([
        'LOW',
        { reasoningEffort: 'extra_high' },
        { effort: 'extra-high' },
        { thinkingSuffix: 'Max' },
        { level: 'minimal' },
        { id: 'ULTRA' },
        { effort: 'bogus' },
        'low',
      ]),
    ).toEqual(['low', 'xhigh', 'max', 'minimal', 'ultra']);

    expect(
      parseDiscoveredReasoningMetadata({
        reasoning: {
          supported_efforts: ['none', 'extra_high', 'high'],
          default_effort: 'extra-high',
        },
      }),
    ).toEqual({
      supportedReasoningEfforts: ['none', 'xhigh', 'high'],
      defaultReasoningEffort: 'xhigh',
    });

    expect(
      parseDiscoveredReasoningMetadata({
        supportedThinkingLevels: [{ level: 'low' }, { thinkingSuffix: 'medium' }],
        defaultThinkingSuffix: 'medium',
      }),
    ).toEqual({
      supportedReasoningEfforts: ['low', 'medium'],
      defaultReasoningEffort: 'medium',
    });

    expect(
      parseDiscoveredReasoningMetadata({
        thinking: {
          levels: ['minimal', 'high'],
          default_level: 'high',
        },
      }),
    ).toEqual({
      supportedReasoningEfforts: ['minimal', 'high'],
      defaultReasoningEffort: 'high',
    });
  });

  it('validates schema, vault authMode switch/import safety, catalog fallback, manager discovery, and models CLI', async () => {
    expect(isPinnedCodexApiUrl(CODEX_PINNED_API_URL)).toBe(true);
    expect(isPinnedCodexApiUrl(`${CODEX_PINNED_API_URL}/`)).toBe(true);
    expect(isPinnedCodexApiUrl('http://chatgpt.com/backend-api/codex/responses')).toBe(false);
    expect(isPinnedCodexApiUrl('https://chatgpt.com:8443/backend-api/codex/responses')).toBe(false);
    expect(isPinnedCodexApiUrl('https://evil.example/backend-api/codex/responses')).toBe(false);
    expect(buildCodexRequestHeaders({ accessToken: 't', accountId: 'a', sourcePath: 'x', credentialKey: 'k' })).toMatchObject({
      Authorization: 'Bearer t',
      'ChatGPT-Account-ID': 'a',
      Accept: 'text/event-stream',
      originator: 'codex_cli_rs',
    });

    // Schema validator checks
    expect(validateCustomModel(codexModel()).valid).toBe(true);
    expect(validateCustomModel(codexModel({ apiUrl: 'https://evil.example/v1/responses' })).valid).toBe(false);
    expect(validateCustomModel(codexModel({ allowUnauthorized: true })).valid).toBe(false);
    expect(validateCustomModel(codexModel({ apiFormat: 'openai' })).valid).toBe(false);
    expect(validateCustomModel(codexModel({ authMode: 'api-key' })).valid).toBe(false);
    expect(validateCustomModel(codexModel({ customHeaders: { 'ChatGPT-Account-ID': 'x' } })).valid).toBe(false);

    // Catalog VM fallback & provider classification
    const vmFallbackModel = codexModel();
    delete vmFallbackModel.apiFormat;
    expect(resolveFormatForCatalog(vmFallbackModel)).toBe('openai-responses');
    expect(resolveModelProviderForCatalog(vmFallbackModel)).toBe('MODEL_PROVIDER_OPENAI');

    // Vault ModelStore: blocks masked secret reuse across authMode switch & disables imported codex-local models
    const dir = makeTempDir();
    const store = new ModelStore(path.join(dir, 'custom_models.json'), plainCodec);
    store.save({
      name: 'models/switch-test',
      provider: 'openai-responses',
      apiUrl: 'https://api.openai.com/v1/responses',
      apiFormat: 'openai-responses',
      authMode: 'api-key',
      apiKey: 'secret-api-key',
      externalModelName: 'gpt-5',
      enabled: true,
    });
    expect(() =>
      store.save({
        name: 'models/switch-test',
        provider: 'openai-responses',
        apiUrl: CODEX_PINNED_API_URL,
        apiFormat: 'openai-responses',
        authMode: 'codex-local',
        apiKey: '********',
        externalModelName: 'gpt-5',
        enabled: true,
      }),
    ).toThrow(/authentication mode/i);
    store.save({
      name: 'models/switch-test',
      provider: 'openai-responses',
      apiUrl: CODEX_PINNED_API_URL,
      apiFormat: 'openai-responses',
      authMode: 'codex-local',
      apiKey: '',
      externalModelName: 'gpt-5',
      enabled: true,
    });
    expect(store.read()[0].apiKey).toBe('');

    store.import({
      version: 1,
      models: [
        {
          name: 'models/imported-codex',
          provider: 'openai-codex',
          apiUrl: CODEX_PINNED_API_URL,
          apiFormat: 'openai-responses',
          authMode: 'codex-local',
          externalModelName: 'gpt-5.4',
          enabled: true,
        },
      ],
    });
    const imported = store.read().find((m) => m.name === 'models/imported-codex');
    expect(imported?.enabled).toBe(false);

    // ModelManager discovers codex-local via discoverCodexCliModels override
    const mockDiscovery = vi.fn(async () => ({
      models: [{ id: 'gpt-5.4', displayName: 'GPT-5.4' }],
      account: { authenticated: true },
    }));
    const manager = createModelManager(dir, plainCodec, async () => {}, {
      discoverCodexCliModels: mockDiscovery,
    });
    const discovered = await manager.discoverModels({
      provider: 'openai-codex',
      apiUrl: CODEX_PINNED_API_URL,
      authMode: 'codex-local',
    });
    expect(discovered.models).toEqual([{ id: 'gpt-5.4', displayName: 'GPT-5.4' }]);
    expect(mockDiscovery).toHaveBeenCalledOnce();

    // models CLI supports --provider openai-codex without API key
    const cliDir = makeTempDir();
    const added = await runModelsCli({
      args: ['add', '--data-dir', cliDir, '--provider', 'openai-codex', '--model', 'gpt-5.4'],
    });
    expect(added).toMatchObject({
      success: true,
      provider: 'openai-codex',
      apiFormat: 'openai-responses',
      authMode: 'codex-local',
    });
  });
});
