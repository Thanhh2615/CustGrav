import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { HELP_TEXT, resolveCommand } from '../../cli/bin.mjs';
import { writeDistManifest } from '../../cli/commands/manifest.mjs';
import { parseServiceOptions, serviceCommand } from '../../cli/commands/proxy.mjs';
import {
  detectHostMode,
  formatUpSummary,
  isBuildStale,
  isSourceCheckout,
  parseUpArgs,
  runUpCommand,
  sanitizeUpReport,
} from '../../cli/commands/up.mjs';
import { parseMenuArgs, runInteractiveMenu } from '../../cli/commands/menu.mjs';

const tempDirs: string[] = [];
const activeServices: { port: number; dataDirectory: string }[] = [];

function waitForPrompt(
  output: PassThrough,
  getCaptured: () => string,
  marker: string,
  minOccurrences = 1,
  timeoutMs = 5000,
): Promise<void> {
  const count = () => getCaptured().split(marker).length - 1;
  if (count() >= minOccurrences) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      output.off('data', onData);
      reject(new Error(`Timed out waiting for "${marker}" (${count()}/${minOccurrences})`));
    }, timeoutMs);
    const onData = () => {
      if (count() >= minOccurrences) {
        clearTimeout(timer);
        output.off('data', onData);
        queueMicrotask(resolve);
      }
    };
    output.on('data', onData);
  });
}

function makeTempDir(prefix = 'custgrav-up-menu-'): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

function unusedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const svc of activeServices.splice(0)) {
    try {
      await serviceCommand({ command: 'stop', port: svc.port, dataDirectory: svc.dataDirectory });
    } catch {
      /* Ignore already-stopped service during teardown. */
    }
  }
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('bin.mjs friendly routing and proxy restart', () => {
  it('routes interactive empty invocation to menu while preserving non-interactive help', () => {
    expect(HELP_TEXT).toContain('custgrav up');
    expect(HELP_TEXT).toContain('custgrav menu');
    expect(HELP_TEXT).toContain('proxy <start|stop|restart|status>');
    expect(resolveCommand([])).toEqual({ builtin: 'help' });
    expect(resolveCommand([], { interactive: true })).toEqual({ script: 'commands/menu.mjs', args: [] });
    expect(resolveCommand(['up', '--launch'])).toEqual({ script: 'commands/up.mjs', args: ['--launch'] });
    expect(resolveCommand(['apply', '--dry-run'])).toEqual({ script: 'commands/up.mjs', args: ['--dry-run'] });
    expect(resolveCommand(['menu'])).toEqual({ script: 'commands/menu.mjs', args: [] });
  });

  it('restarts the loopback proxy cleanly whether stopped or running', async () => {
    expect(parseServiceOptions(['restart', '--port', '51235', '--open']).command).toBe('restart');

    const dataDirectory = makeTempDir('custgrav-proxy-restart-');
    const port = await unusedPort();
    activeServices.push({ port, dataDirectory });

    const fresh = await serviceCommand({ command: 'restart', port, dataDirectory });
    expect(fresh.status).toBe('running');
    expect(fresh.restarted).toBe(false);
    const firstPid = fresh.pid;

    const reloaded = await serviceCommand({ command: 'restart', port, dataDirectory });
    expect(reloaded.status).toBe('running');
    expect(reloaded.restarted).toBe(true);
    expect(reloaded.pid).not.toBe(firstPid);
  }, 20000);
});

describe('custgrav up orchestration', () => {
  it('validates flags and rejects conflicting or invalid options', () => {
    const parsed = parseUpArgs(['--mode', 'ide', '--launch', '--port', '51050', '--no-doctor', '--model-url']);
    expect(parsed).toMatchObject({
      mode: 'ide',
      launch: true,
      port: 51050,
      noDoctor: true,
      advertiseModelUrl: true,
    });
    expect(parseUpArgs([]).advertiseModelUrl).toBeUndefined();
    expect(parseUpArgs(['--no-model-url']).advertiseModelUrl).toBe(false);
    expect(() => parseUpArgs(['--model-url', '--no-model-url'])).toThrow(/--model-url/i);
    expect(() => parseUpArgs(['--build', '--no-build'])).toThrow(/Combine|--build/i);
    expect(() => parseUpArgs(['--mode', 'invalid'])).toThrow(/--mode/i);
    expect(() => parseUpArgs(['--port', '99999'])).toThrow(/--port/i);
    expect(() => parseUpArgs(['--unknown'])).toThrow(/Unknown option/i);
  });

  it('detects missing or stale build artifacts and rejects symlinks cleanly', () => {
    const fakeRoot = makeTempDir('custgrav-stale-');
    const fakeDist = path.join(fakeRoot, 'packages', 'runtime', 'dist');
    expect(isBuildStale(fakeRoot, fakeDist)).toEqual({ stale: true, reason: 'missing-manifest' });

    const manifestPath = path.join(fakeDist, 'manifest.json');
    fs.mkdirSync(fakeDist, { recursive: true });
    fs.writeFileSync(manifestPath, '{"version":1,"files":[]}\n');
    const origLstat = fs.lstatSync.bind(fs);
    vi.spyOn(fs, 'lstatSync').mockImplementation((target: fs.PathLike) => {
      if (path.resolve(String(target)) === path.resolve(manifestPath)) {
        return { isSymbolicLink: () => true } as fs.Stats;
      }
      return origLstat(target);
    });
    expect(() => isBuildStale(fakeRoot, fakeDist)).toThrow(/UNSAFE_BUILD/);
    vi.restoreAllMocks();

    // Build a real temp dist + manifest; without .git/src it is treated as an installed prebuilt package.
    const modulePath = path.join(fakeDist, 'sample.js');
    fs.writeFileSync(modulePath, 'module.exports = {};\n');
    writeDistManifest(fakeDist);
    expect(isSourceCheckout(fakeRoot)).toBe(false);
    expect(isBuildStale(fakeRoot, fakeDist)).toEqual({ stale: false, files: 1, prebuilt: true });

    // Inside a source checkout (.git + packages/runtime/src), older source is fresh and newer source is stale.
    fs.mkdirSync(path.join(fakeRoot, '.git'), { recursive: true });
    const srcFile = path.join(fakeRoot, 'packages', 'runtime', 'src', 'sample.ts');
    fs.mkdirSync(path.dirname(srcFile), { recursive: true });
    fs.writeFileSync(srcFile, 'export const ok = true;\n');
    const manifestStat = fs.statSync(manifestPath);
    const older = new Date(manifestStat.mtimeMs - 10_000);
    fs.utimesSync(srcFile, older, older);
    expect(isSourceCheckout(fakeRoot)).toBe(true);
    expect(isBuildStale(fakeRoot, fakeDist)).toEqual({ stale: false, files: 1 });

    const newer = new Date(manifestStat.mtimeMs + 10_000);
    fs.utimesSync(srcFile, newer, newer);
    expect(isBuildStale(fakeRoot, fakeDist)).toEqual({ stale: true, reason: 'sources-newer', files: 1 });
  });

  it('guards installed npm packages against auto-rebuild and rejects --build with PREBUILT_PACKAGE', async () => {
    const installedRoot = makeTempDir('custgrav-installed-pkg-');
    const installedDist = path.join(installedRoot, 'packages', 'runtime', 'dist');
    fs.mkdirSync(installedDist, { recursive: true });
    fs.writeFileSync(path.join(installedDist, 'index.js'), 'module.exports = {};\n');
    writeDistManifest(installedDist);

    await expect(
      runUpCommand({ rootDir: installedRoot, dist: installedDist, forceBuild: true, mode: 'desktop' }),
    ).rejects.toThrow(/PREBUILT_PACKAGE.*npm i -g custgrav@latest/);

    const dry = await runUpCommand(
      { rootDir: installedRoot, dist: installedDist, mode: 'desktop', dryRun: true },
      { zeroPatchCommand: async () => ({ applied: false }) },
    );
    expect(dry.build).toEqual({ status: 'ok', rebuilt: false, files: 1 });
  });

  it('resolves zero-patch, IDE, Desktop, ambiguous dual-install, unverified IDE, and surfaces safety errors fail-closed', async () => {
    const noIde = () => {
      throw Object.assign(new Error('no ide'), { code: 'IDE_NOT_FOUND' });
    };
    const noDesktop = () => {
      throw Object.assign(new Error('no desktop'), { code: 'APP_NOT_FOUND' });
    };

    await expect(
      detectHostMode(
        { port: 50999 },
        {
          zeroPatchCommand: async () => ({ applied: true }),
          configureIde: noIde,
          preflight: noDesktop,
        },
      ),
    ).resolves.toMatchObject({ mode: 'zero-patch', reason: 'active-zero-patch' });

    await expect(
      detectHostMode(
        { port: 50999 },
        {
          zeroPatchCommand: async () => ({ applied: false }),
          configureIde: () => ({ applied: true }),
          preflight: () => ({ state: null }),
        },
      ),
    ).resolves.toMatchObject({ mode: 'ide', reason: 'active-ide' });

    await expect(
      detectHostMode(
        { port: 50999 },
        {
          zeroPatchCommand: async () => ({ applied: false }),
          configureIde: () => ({ applied: false }),
          preflight: () => ({ state: { schema: 2 } }),
        },
      ),
    ).resolves.toMatchObject({ mode: 'desktop', reason: 'active-desktop' });

    await expect(
      detectHostMode(
        { port: 50999 },
        {
          zeroPatchCommand: async () => ({ applied: false }),
          configureIde: () => ({ applied: false }),
          preflight: () => ({ state: null }),
        },
      ),
    ).rejects.toThrow(/AMBIGUOUS_HOST/);

    await expect(
      detectHostMode(
        { port: 50999 },
        {
          zeroPatchCommand: async () => ({ primaryConflict: { conflict: false } }),
          configureIde: () => {
            throw Object.assign(new Error('unverified'), { code: 'UNSUPPORTED_IDE' });
          },
          preflight: noDesktop,
        },
      ),
    ).rejects.toThrow(/UNVERIFIED_IDE/);

    // Integrity / symlink errors MUST surface fail-closed instead of returning HOST_NOT_FOUND
    await expect(
      detectHostMode(
        { port: 50999 },
        {
          zeroPatchCommand: async () => ({ applied: false }),
          configureIde: noIde,
          preflight: () => {
            throw Object.assign(new Error('UNSAFE_PATH: symlink detected'), { code: 'UNSAFE_PATH' });
          },
        },
      ),
    ).rejects.toThrow(/UNSAFE_PATH/);

    await expect(
      detectHostMode(
        { port: 50999 },
        {
          zeroPatchCommand: async () => ({ applied: false }),
          configureIde: () => {
            throw Object.assign(new Error('INVALID_STATE: bad manifest'), { code: 'INVALID_STATE' });
          },
          preflight: noDesktop,
        },
      ),
    ).rejects.toThrow(/INVALID_STATE/);
  });

  it('rebuilds stale dist BEFORE detecting/applying IDE, reuses verified proxy on launch with --model-url, runs doctor, and formats crisp ASCII output', async () => {
    const callOrder: string[] = [];
    const customDir = makeTempDir('custgrav-custom-data-');
    const recordInstallMetadata = vi.fn();
    let capturedDoctorArgs: Record<string, unknown> | undefined;
    const report = await runUpCommand(
      { rootDir: 'R:/fake', dist: 'R:/fake/dist', dataDirectory: customDir, launch: true, port: 51099, advertiseModelUrl: true },
      {
        recordInstallMetadata,
        isBuildStale: () => {
          callOrder.push('isBuildStale');
          return { stale: true, reason: 'sources-newer' };
        },
        runBuild: async () => {
          callOrder.push('runBuild');
        },
        verifyBuildManifest: () => {
          callOrder.push('verifyBuildManifest');
          return ['a.js', 'b.js'];
        },
        zeroPatchCommand: async () => ({ applied: false }),
        preflight: () => {
          throw Object.assign(new Error('no desktop'), { code: 'APP_NOT_FOUND' });
        },
        configureIde: (opts: { action: string }) => {
          callOrder.push(`configureIde:${opts.action}`);
          return { applied: opts.action === 'apply', status: opts.action === 'apply' ? 'configured' : 'unconfigured' };
        },
        serviceCommand: async (opts: { command: string; advertiseModelUrl?: boolean }) => {
          callOrder.push(`proxy:${opts.command}:${Boolean(opts.advertiseModelUrl)}`);
          return { status: 'running', restarted: true, endpoint: 'http://127.0.0.1:51099', pid: 4242 };
        },
        launchIde: async (_opts: unknown, hooks?: { startService?: () => Promise<unknown> }) => {
          callOrder.push('launchIde');
          expect(typeof hooks?.startService).toBe('function');
          await hooks?.startService?.();
          return { action: 'launch', status: 'launched' };
        },
        diagnose: async (args: Record<string, unknown>) => {
          capturedDoctorArgs = args;
          callOrder.push('diagnose');
          return { healthy: true, checks: [{ name: 'build', status: 'ok', message: 'All good' }] };
        },
      },
    );

    expect(callOrder).toEqual([
      'isBuildStale',
      'runBuild',
      'verifyBuildManifest',
      'configureIde:status',
      'configureIde:apply',
      'proxy:restart:true',
      'launchIde',
      'diagnose',
    ]);
    expect(capturedDoctorArgs?.models).toBe(path.join(customDir, 'custom_models.json'));
    expect(recordInstallMetadata).toHaveBeenCalledWith(
      customDir,
      expect.objectContaining({ mode: 'ide' }),
    );
    expect(report.ok).toBe(true);
    expect(report.mode).toBe('ide');
    const summary = formatUpSummary(report);
    expect(summary).toContain('[OK] Build: rebuilt (2 modules)');
    expect(summary).toContain('[OK] Host (ide): configured');
    expect(summary).toContain('[OK] Proxy: restarted on http://127.0.0.1:51099 (PID 4242)');
    expect(summary).toContain('[OK] Launched Antigravity (ide)');
    expect(summary).toContain('[OK] Doctor: 1 checks (0 warning(s), 0 error(s))');
  });

  it('defaults zero-patch advertiseModelUrl to true, supports --dry-run compact Desktop detection, and surfaces Desktop APP_RUNNING message', async () => {
    const zpCalls: { command: string; advertiseModelUrl?: boolean }[] = [];
    await runUpCommand(
      { rootDir: 'R:/fake', dist: 'R:/fake/dist', mode: 'zero-patch', noDoctor: true },
      {
        isBuildStale: () => ({ stale: false, files: 10 }),
        serviceCommand: async () => ({ status: 'stopped' }),
        zeroPatchCommand: async (opts: { command: string; advertiseModelUrl?: boolean }) => {
          zpCalls.push({ command: opts.command, advertiseModelUrl: opts.advertiseModelUrl });
          return { action: opts.command, status: 'active', proxy: { status: 'running' } };
        },
      },
    );
    expect(zpCalls).toEqual([{ command: 'install', advertiseModelUrl: true }]);

    const dryRunDesktop = await runUpCommand(
      { rootDir: 'R:/fake', dist: 'R:/fake/dist', dryRun: true },
      {
        isBuildStale: () => ({ stale: true, reason: 'missing-manifest' }),
        zeroPatchCommand: async () => ({ applied: false }),
        configureIde: () => {
          throw Object.assign(new Error('no ide'), { code: 'IDE_NOT_FOUND' });
        },
        preflight: () => {
          throw Object.assign(new Error('missing manifest'), { code: 'BUILD_MISSING' });
        },
        inspectForUpdate: () => ({
          resources: 'C:/Antigravity/resources',
          version: '2.35.2',
          status: 'managed',
          hugeInternalBuffer: Buffer.alloc(1024),
        }),
      },
    );
    expect(dryRunDesktop.dryRun).toBe(true);
    expect(dryRunDesktop.mode).toBe('desktop');
    expect(dryRunDesktop.host).toEqual({
      mode: 'desktop',
      resources: 'C:/Antigravity/resources',
      version: '2.35.2',
      patched: true,
    });
    expect(formatUpSummary(dryRunDesktop)).toContain('[DRY-RUN]');

    await expect(
      runUpCommand(
        { rootDir: 'R:/fake', dist: 'R:/fake/dist', mode: 'desktop' },
        {
          isBuildStale: () => ({ stale: false, files: 10 }),
          deploy: async () => {
            throw Object.assign(new Error('Antigravity is running'), { code: 'APP_RUNNING' });
          },
        },
      ),
    ).rejects.toThrow(/Close all Google Antigravity windows.*custgrav up/);
  });

  it('handles --launch in desktop mode (launches found binary or warns clearly when missing), --open in zero-patch, and redacts tokens by default', async () => {
    const desktopRoot = makeTempDir('custgrav-desktop-launch-');
    const resourcesDir = path.join(desktopRoot, 'resources');
    fs.mkdirSync(resourcesDir, { recursive: true });
    const launchDesktop = vi.fn(async () => {});

    // Missing desktop binary reports clearly instead of silently ignoring --launch
    const missingLaunchReport = await runUpCommand(
      { rootDir: desktopRoot, dist: path.join(desktopRoot, 'dist'), mode: 'desktop', launch: true, noDoctor: true },
      {
        recordInstallMetadata: vi.fn(),
        isBuildStale: () => ({ stale: false, files: 3 }),
        deploy: async () => ({ action: 'deploy', status: 'patched', resources: resourcesDir }),
        launchDesktop,
      },
    );
    expect(launchDesktop).not.toHaveBeenCalled();
    expect(missingLaunchReport.launched).toMatchObject({ status: 'not-found', mode: 'desktop' });
    expect(formatUpSummary(missingLaunchReport)).toContain('[WARN] Launch (desktop):');

    // Present desktop binary gets launched via launchDesktop
    const exeName = process.platform === 'win32' ? 'Antigravity.exe' : process.platform === 'darwin' ? 'MacOS/Antigravity' : 'antigravity';
    const exePath = path.join(desktopRoot, exeName);
    fs.mkdirSync(path.dirname(exePath), { recursive: true });
    fs.writeFileSync(exePath, 'stub', 'utf8');
    const launchedReport = await runUpCommand(
      { rootDir: desktopRoot, dist: path.join(desktopRoot, 'dist'), mode: 'desktop', launch: true, noDoctor: true },
      {
        recordInstallMetadata: vi.fn(),
        isBuildStale: () => ({ stale: false, files: 3 }),
        deploy: async () => ({ action: 'deploy', status: 'patched', resources: resourcesDir }),
        launchDesktop,
      },
    );
    expect(launchDesktop).toHaveBeenCalledWith(fs.realpathSync(exePath));
    expect(launchedReport.launched).toMatchObject({ status: 'launched', mode: 'desktop' });
    expect(formatUpSummary(launchedReport)).toContain('[OK] Launched Antigravity (desktop)');

    // zero-patch --open triggers proxy browser handoff
    const svcCalls: Array<{ command: string; open?: boolean }> = [];
    await runUpCommand(
      { rootDir: desktopRoot, dist: path.join(desktopRoot, 'dist'), mode: 'zero-patch', open: true, noRestart: true, noDoctor: true },
      {
        recordInstallMetadata: vi.fn(),
        isBuildStale: () => ({ stale: false, files: 3 }),
        serviceCommand: async (opts: { command: string; open?: boolean }) => {
          svcCalls.push({ command: opts.command, open: opts.open });
          return { status: 'running', endpoint: 'http://127.0.0.1:50999', pid: 77 };
        },
        zeroPatchCommand: async () => ({ action: 'install', status: 'configured', proxy: { status: 'running' } }),
      },
    );
    expect(svcCalls).toEqual([{ command: 'start', open: true }]);

    // sanitizeUpReport strips managementUrl token unless showToken is true
    const rawReport = {
      ok: true,
      proxy: { status: 'running', managementUrl: `http://127.0.0.1:50999/_addon/#token=${'a'.repeat(64)}` },
      apply: { proxy: { status: 'running', managementUrl: `http://127.0.0.1:50999/_addon/#token=${'a'.repeat(64)}` } },
    };
    expect(JSON.stringify(sanitizeUpReport(rawReport, false))).not.toContain('#token=');
    expect(JSON.stringify(sanitizeUpReport(rawReport, true))).toContain('#token=');
  });
});

describe('interactive menu (menu.mjs)', () => {
  it('runs apply/reload via option 1 and assigns model roles interactively via option 4 without typing internal slugs', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let captured = '';
    output.on('data', (chunk) => {
      captured += chunk.toString('utf8');
    });

    const runUp = vi.fn(async () => ({
      ok: true,
      dryRun: false,
      mode: 'ide',
      build: { status: 'ok', files: 12 },
      apply: { status: 'configured' },
      proxy: { status: 'running', restarted: true, endpoint: 'http://127.0.0.1:50999', pid: 111 },
      doctor: { healthy: true, checks: [] },
    }));
    const runModelsCli = vi.fn(async ({ args }: { args: string[] }) => {
      if (args[0] === 'list') {
        return {
          success: true,
          models: [
            { name: 'models/custom/codex-sol', displayName: 'Codex 6.2 Sol', externalModelName: 'gpt-6.2-sol' },
          ],
        };
      }
      return { success: true };
    });

    const menuPromise = runInteractiveMenu({
      input,
      output,
      runners: { runUp, runModelsCli },
    });

    await waitForPrompt(output, () => captured, 'Select action (0-6): ', 1);
    input.write('1\n');
    await waitForPrompt(output, () => captured, 'Select action (0-6): ', 2);
    input.write('4\n');
    await waitForPrompt(output, () => captured, 'Model number (', 1);
    input.write('1\n');
    await waitForPrompt(output, () => captured, 'Choice (1-4): ', 1);
    input.write('3\n');
    await waitForPrompt(output, () => captured, 'Select action (0-6): ', 3);
    input.write('0\n');

    await expect(menuPromise).resolves.toEqual({ exited: true });
    expect(runUp).toHaveBeenCalledTimes(1);
    expect(runModelsCli).toHaveBeenCalledWith({
      args: ['roles', 'model', 'models/custom/codex-sol', 'orchestrator,executor'],
    });
    expect(captured).toContain('CustGrav Quick Menu');
    expect(captured).toContain('Updated roles for Codex 6.2 Sol: orchestrator,executor');
  });

  it('exits cleanly on mid-prompt EOF inside option 4 and forwards custom --port to doctor option 5', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let captured = '';
    output.on('data', (chunk) => {
      captured += chunk.toString('utf8');
    });

    const diagnose = vi.fn(async () => ({ healthy: true, checks: [] }));
    const runModelsCli = vi.fn(async () => ({
      success: true,
      models: [{ name: 'models/a', displayName: 'Model A', externalModelName: 'a' }],
    }));

    const menuPromise = runInteractiveMenu({
      input,
      output,
      port: 51123,
      runners: { diagnose, runModelsCli },
    });

    await waitForPrompt(output, () => captured, 'Select action (0-6): ', 1);
    input.write('5\n');
    await waitForPrompt(output, () => captured, 'Select action (0-6): ', 2);
    input.write('4\n');
    await waitForPrompt(output, () => captured, 'Model number (', 1);
    input.end();

    await expect(menuPromise).resolves.toEqual({ exited: true });
    expect(diagnose).toHaveBeenCalledWith({ proxyUrl: 'http://127.0.0.1:51123' });
    expect(captured).not.toContain('[ERROR]');
  });

  it('supports --help cleanly on menu and every CLI subcommand with exit code 0', () => {
    expect(parseMenuArgs(['--help'])).toEqual({ help: true });
    expect(parseMenuArgs(['-h'])).toEqual({ help: true });
    expect(() => parseMenuArgs(['--unknown'])).toThrow(/Unknown option/);

    const scripts = [
      'packages/cli/bin.mjs',
      'packages/cli/commands/up.mjs',
      'packages/cli/commands/menu.mjs',
      'packages/cli/commands/zero-patch.mjs',
      'packages/cli/commands/proxy.mjs',
      'packages/cli/commands/models.mjs',
      'packages/cli/commands/doctor.mjs',
      'packages/cli/commands/ide.mjs',
      'packages/cli/commands/ide-mcp.mjs',
      'packages/cli/commands/workers-ai.mjs',
      'packages/cli/patcher/update-preflight.mjs',
    ];
    for (const rel of scripts) {
      const res = spawnSync(process.execPath, [path.resolve(rel), '--help'], {
        encoding: 'utf8',
        timeout: 15_000,
        windowsHide: true,
      });
      expect(res.status, `${rel} --help exited with ${res.status}: ${res.stderr}`).toBe(0);
      expect(res.stdout.trim().length, `${rel} --help printed empty stdout`).toBeGreaterThan(0);
    }
  }, 45_000);

  it('defaults dataDirectory when serviceCommand or menu option 3 runs without --data-dir', async () => {
    const fakeHome = makeTempDir('custgrav-menu3-home-');
    vi.spyOn(os, 'homedir').mockReturnValue(fakeHome);
    const defaultDir = path.join(fakeHome, '.gemini', 'antigravity');

    await expect(serviceCommand({ command: 'status' })).resolves.toEqual({ status: 'stopped' });
    await expect(serviceCommand({ command: 'status', dataDirectory: undefined })).resolves.toEqual({
      status: 'stopped',
    });
    await expect(serviceCommand({ command: 'status', dataDirectory: '   ' })).rejects.toThrow(/non-empty path/i);

    const port = await unusedPort();
    activeServices.push({ port, dataDirectory: defaultDir });
    const openedUrls: string[] = [];
    const input = new PassThrough();
    const output = new PassThrough();
    let captured = '';
    output.on('data', (chunk) => {
      captured += chunk.toString('utf8');
    });

    const menuPromise = runInteractiveMenu({
      input,
      output,
      port,
      runners: {
        serviceCommand: (opts: Record<string, unknown>) =>
          serviceCommand(opts, {
            openBrowser: async (url: string) => {
              openedUrls.push(url);
            },
          }),
      },
    });

    await waitForPrompt(output, () => captured, 'Select action (0-6): ', 1);
    input.write('3\n');
    await waitForPrompt(output, () => captured, 'Select action (0-6): ', 2);
    input.write('0\n');

    await expect(menuPromise).resolves.toEqual({ exited: true });
    expect(captured).not.toContain('[ERROR]');
    expect(captured).toContain(`[OK] Opened Model Manager UI at http://127.0.0.1:${port}`);
    expect(openedUrls).toHaveLength(1);
    expect(openedUrls[0]).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${port}/_addon/#code=[a-f0-9]{64}$`));
    expect(fs.existsSync(path.join(defaultDir, '.ide-proxy', 'state.json'))).toBe(true);
  }, 20_000);
});
