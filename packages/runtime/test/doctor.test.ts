import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { AddressInfo } from 'node:net';
import { diagnose, languageServerEndpointCheck } from '../../cli/commands/doctor.mjs';

const directories: string[] = [];
const servers: http.Server[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    ),
  );
  for (const directory of directories.splice(0)) {
    expect(path.dirname(directory)).toBe(path.resolve(os.tmpdir()));
    expect(path.basename(directory)).toMatch(/^agy-doctor-/);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
async function fixture(contents?: string) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-doctor-'));
  directories.push(directory);
  const models = path.join(directory, 'models.json');
  if (contents) fs.writeFileSync(models, contents);
  const server = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end('{"status":"ok"}');
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { directory, models, proxyUrl: url, gatewayUrl: url };
}
describe('native model picker endpoint diagnostics', () => {
  it('warns when a recognized language server still targets the remote catalogue', () => {
    const check = languageServerEndpointCheck('dynamic');
    expect(check).toEqual(expect.objectContaining({ name: 'native model picker', status: 'warning' }));
    expect(check?.message).toContain('--patch-language-server');
    expect(check?.message).toContain('50999');
  });

  it('confirms the fixed local endpoint and ignores unknown binaries', () => {
    expect(languageServerEndpointCheck('fixed')).toEqual({
      name: 'native model picker',
      status: 'ok',
      message: 'The language-server endpoint is configured to use the local proxy on port 50999.',
    });
    expect(languageServerEndpointCheck('unknown')).toBeNull();
  });
});

describe('read-only diagnostics', () => {
  it('reports absent build files and preserves malformed model files', async () => {
    const f = await fixture('{broken');
    const before = fs.readFileSync(f.models, 'utf8');
    const report = await diagnose({ ...f, dist: path.join(f.directory, 'absent-build') });
    expect(report.healthy).toBe(false);
    expect(report.checks.find((check) => check.name === 'build').status).toBe('error');
    const modelsCheck = report.checks.find((check) => check.name === 'models');
    expect(modelsCheck.status).toBe('error');
    expect(modelsCheck.message).not.toContain('JSON syntax');
    expect(modelsCheck.message).toMatch(/missing from dist/i);
    expect(fs.readFileSync(f.models, 'utf8')).toBe(before);
  });
  it('validates configuration and warns about missing fallbacks without exposing credentials', async () => {
    const f = await fixture(
      JSON.stringify({
        models: [
          {
            name: 'models/test',
            provider: 'openai',
            externalModelName: 'test',
            apiUrl: 'http://localhost:1234/v1',
            apiKey: 'private-test-key',
            fallbackModels: ['models/missing'],
          },
        ],
      }),
    );
    const before = fs.readFileSync(f.models, 'utf8');
    const report = await diagnose(f);
    expect(report.healthy).toBe(true);
    expect(report.checks).toContainEqual(expect.objectContaining({ name: 'model 1 fallback', status: 'warning' }));
    expect(report.checks).toContainEqual(expect.objectContaining({ name: 'gateway', status: 'ok' }));
    expect(JSON.stringify(report)).not.toContain('private-test-key');
    expect(fs.readFileSync(f.models, 'utf8')).toBe(before);
  });

  it('reports a stale stopped-PID identity lock as an error without modifying or deleting it', async () => {
    const f = await fixture(JSON.stringify({ models: [] }));
    const lockfile = path.join(path.dirname(f.models), 'custom_model_identities.lock');
    const contents = JSON.stringify({ pid: 999999, token: 'abandoned' });
    fs.writeFileSync(lockfile, contents);
    const realKill = process.kill.bind(process);
    vi.spyOn(process, 'kill').mockImplementation((pid: number, signal?: string | number) => {
      if (pid === 999999 && signal === 0) {
        throw Object.assign(new Error('No such process'), { code: 'ESRCH' });
      }
      return realKill(pid, signal as number);
    });

    const report = await diagnose(f);
    expect(report.healthy).toBe(false);
    const lockCheck = report.checks.find((check: { name: string }) => check.name === 'identity lock');
    expect(lockCheck).toBeDefined();
    expect(lockCheck.status).toBe('error');
    expect(lockCheck.message).toContain('999999');
    expect(lockCheck.message).toContain(lockfile);
    expect(lockCheck.message).toContain('custom_model_identities.json');
    expect(fs.readFileSync(lockfile, 'utf8')).toBe(contents);
  });

  it('warns when a live process holds the identity lock without modifying or deleting it', async () => {
    const f = await fixture(JSON.stringify({ models: [] }));
    const lockfile = path.join(path.dirname(f.models), 'custom_model_identities.lock');
    const contents = JSON.stringify({ pid: process.pid, token: 'active' });
    fs.writeFileSync(lockfile, contents);

    const report = await diagnose(f);
    const lockCheck = report.checks.find((check: { name: string }) => check.name === 'identity lock');
    expect(lockCheck).toBeDefined();
    expect(lockCheck.status).toBe('warning');
    expect(lockCheck.message).toContain(String(process.pid));
    expect(fs.readFileSync(lockfile, 'utf8')).toBe(contents);
  });

  it('reports orchestrator roles notice when opted-in models run under AICode Mendel health or language-server log', async () => {
    const modelsJson = JSON.stringify({
      models: [
        {
          name: 'models/codex-astra',
          provider: 'custom',
          apiFormat: 'openai',
          externalModelName: 'gpt-6.2-astra',
          apiUrl: 'http://localhost:57756/v1',
          apiKey: '',
          enabled: true,
          nativeRoles: ['orchestrator', 'executor'],
        },
      ],
    });
    const f = await fixture(modelsJson);

    // Without AICode Mendel signal, no orchestrator roles notice is emitted
    const baseline = await diagnose(f);
    expect(baseline.checks.find((check: { name: string }) => check.name === 'orchestrator roles')).toBeUndefined();

    // Via /health returning aicodeMendelActive: true
    const aicodeServer = http.createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end('{"status":"ok","aicodeMendelActive":true}');
    });
    servers.push(aicodeServer);
    await new Promise<void>((resolve) => aicodeServer.listen(0, '127.0.0.1', resolve));
    const aicodeUrl = `http://127.0.0.1:${(aicodeServer.address() as AddressInfo).port}`;

    const viaHealth = await diagnose({ ...f, proxyUrl: aicodeUrl, gatewayUrl: aicodeUrl });
    expect(viaHealth.healthy).toBe(true);
    const healthCheck = viaHealth.checks.find((check: { name: string }) => check.name === 'orchestrator roles');
    expect(healthCheck).toBeDefined();
    expect(healthCheck.status).toBe('info');
    expect(healthCheck.message).toContain('AICode Mendel');
    expect(healthCheck.message).toContain('1 enabled model');

    // Via explicit lsLog containing UseAICodeMendel routing switch
    const lsLog = path.join(f.directory, 'language_server.log');
    fs.writeFileSync(
      lsLog,
      'I1204 12:44:18.023888 130 code_assist_client.go:666] CCPA routed this account to AICode; serving AICode FetchConfig flags\n' +
        'I1204 12:44:18.111741 99 http_helpers.go:108] UseAICodeMendel routing switch changed: false -> true\n',
    );
    const viaLog = await diagnose({ ...f, lsLog });
    expect(viaLog.healthy).toBe(true);
    const logCheck = viaLog.checks.find((check: { name: string }) => check.name === 'orchestrator roles');
    expect(logCheck).toBeDefined();
    expect(logCheck.status).toBe('info');
    expect(logCheck.message).toContain('aicode.googleapis.com');
    expect(logCheck.message).toContain('AICODE_ENDPOINT_URL');
    expect(logCheck.message).toContain('custgrav up');
    expect(logCheck.message).toContain('custgrav host');
    expect(logCheck.message).toContain('ide apply');
    expect(logCheck.message).toContain('zero-patch launch');

    // When proxy /health reports orchestratorRoles.aicodeFetchConfigSeen=true and seedDrift=true
    const seenServer = http.createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          status: 'ok',
          aicodeMendelActive: true,
          orchestratorRoles: { aicodeFetchConfigSeen: true, seedDrift: true },
        }),
      );
    });
    servers.push(seenServer);
    await new Promise<void>((resolve) => seenServer.listen(0, '127.0.0.1', resolve));
    const seenUrl = `http://127.0.0.1:${(seenServer.address() as AddressInfo).port}`;

    const viaSeen = await diagnose({ ...f, proxyUrl: seenUrl, gatewayUrl: seenUrl });
    expect(viaSeen.healthy).toBe(true);
    const okCheck = viaSeen.checks.find((check: { name: string }) => check.name === 'orchestrator roles');
    expect(okCheck?.status).toBe('ok');
    expect(okCheck?.message).toContain(':fetchConfig');
    const driftCheck = viaSeen.checks.find((check: { name: string }) => check.name === 'orchestrator roles seed drift');
    expect(driftCheck?.status).toBe('warning');

    // Direct aicodeFetchConfigSeen=true without CCPA/log Mendel flags reports ok (:fetchConfig requests observed)
    const seenOnlyServer = http.createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          status: 'ok',
          orchestratorRoles: { aicodeFetchConfigSeen: true, seedDrift: false },
        }),
      );
    });
    servers.push(seenOnlyServer);
    await new Promise<void>((resolve) => seenOnlyServer.listen(0, '127.0.0.1', resolve));
    const seenOnlyUrl = `http://127.0.0.1:${(seenOnlyServer.address() as AddressInfo).port}`;

    const viaSeenOnly = await diagnose({ ...f, proxyUrl: seenOnlyUrl, gatewayUrl: seenOnlyUrl });
    const seenOnlyCheck = viaSeenOnly.checks.find((check: { name: string }) => check.name === 'orchestrator roles');
    expect(seenOnlyCheck?.status).toBe('ok');
    expect(seenOnlyCheck?.message).toContain(':fetchConfig');
    expect(seenOnlyCheck?.message).not.toContain('AICode Mendel (aicode.googleapis.com) is active');
  });

  it('warns about disabled and self-referencing fallbacks without exposing credentials', async () => {
    const f = await fixture(
      JSON.stringify({
        models: [
          {
            name: 'models/primary',
            provider: 'openai',
            apiFormat: 'openai',
            externalModelName: 'primary',
            apiUrl: 'http://localhost:1234/v1',
            apiKey: 'private-test-key',
            enabled: true,
            fallbackModels: ['models/disabled', 'models/primary'],
          },
          {
            name: 'models/disabled',
            provider: 'openai',
            apiFormat: 'openai',
            externalModelName: 'disabled',
            apiUrl: 'http://localhost:1234/v1',
            apiKey: 'private-test-key',
            enabled: false,
          },
        ],
      }),
    );
    const report = await diagnose(f);
    expect(report.healthy).toBe(true);
    expect(report.checks).toContainEqual(
      expect.objectContaining({ name: 'model 1 fallback disabled', status: 'warning' }),
    );
    expect(report.checks).toContainEqual(
      expect.objectContaining({ name: 'model 1 fallback self', status: 'warning' }),
    );
    expect(JSON.stringify(report)).not.toContain('private-test-key');
  });

  it('warns on Desktop BYOK gemini_api_key without leaking secret bytes and emits mcp-allowlist info', async () => {
    const f = await fixture(JSON.stringify({ models: [] }));
    const emptyConfigDir = path.join(f.directory, 'empty-config');
    fs.mkdirSync(emptyConfigDir, { recursive: true });

    const baseline = await diagnose({ ...f, userConfigDir: emptyConfigDir });
    expect(baseline.healthy).toBe(true);
    expect(baseline.checks.find((check: { name: string }) => check.name === 'gemini-byok')).toBeUndefined();
    expect(baseline.checks.find((check: { name: string }) => check.name === 'mcp-allowlist')).toBeUndefined();

    const userConfigDir = path.join(f.directory, 'user-config');
    const agyDir = path.join(userConfigDir, 'antigravity');
    fs.mkdirSync(agyDir, { recursive: true });
    fs.writeFileSync(
      path.join(agyDir, 'byok-secrets.json'),
      JSON.stringify({ gemini_api_key: 'AIzaSyDummy' }),
    );
    fs.writeFileSync(
      path.join(path.dirname(f.models), 'mcp_config.json'),
      JSON.stringify({ mcpServers: { 'custom-models': { command: 'node', args: ['server.js'] } } }),
    );

    const report = await diagnose({ ...f, userConfigDir });
    expect(report.healthy).toBe(true);
    const byokCheck = report.checks.find((check: { name: string }) => check.name === 'gemini-byok');
    expect(byokCheck).toBeDefined();
    expect(byokCheck.status).toBe('warning');
    expect(byokCheck.message).toMatch(/generativelanguage\.googleapis\.com/i);
    expect(byokCheck.message).not.toContain('AIzaSyDummy');
    expect(JSON.stringify(report)).not.toContain('AIzaSyDummy');

    const mcpCheck = report.checks.find((check: { name: string }) => check.name === 'mcp-allowlist');
    expect(mcpCheck).toBeDefined();
    expect(mcpCheck.status).toBe('info');
    expect(mcpCheck.message).toContain('custom-models');
    expect(mcpCheck.message).toMatch(/allowlist/i);

    // Whitespace-only BYOK key does not trigger warning
    fs.writeFileSync(
      path.join(agyDir, 'byok-secrets.json'),
      JSON.stringify({ gemini_api_key: '   ' }),
    );
    const blankReport = await diagnose({ ...f, userConfigDir });
    expect(blankReport.checks.find((check: { name: string }) => check.name === 'gemini-byok')).toBeUndefined();
  });
});

describe('doctor CLI json output', () => {
  it('prints a clean JSON report for --json', async () => {
    const f = await fixture(JSON.stringify({ models: [] }));
    const script = path.resolve('packages/cli/commands/doctor.mjs');
    const result = spawnSync(
      process.execPath,
      [
        script,
        '--json',
        '--models',
        f.models,
        '--proxy-url',
        f.proxyUrl,
        '--gateway-url',
        f.gatewayUrl,
      ],
      { encoding: 'utf8', timeout: 20000 },
    );
    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report).toHaveProperty('healthy', true);
    expect(Array.isArray(report.checks)).toBe(true);
    expect(report.checks.some((check: { name: string }) => check.name === 'models')).toBe(true);
  }, 25_000);
});
