/** Addon-owned channels only; vendor desktop APIs are left intact. */
import { app, ipcMain, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import * as cryptoStore from '../vault/crypto-store';
import { createModelManager } from '../catalog/model-management';
import { createModelActions } from '../catalog/model-actions';

export interface IpcSenderFrameLike {
  url?: string;
  detached?: boolean;
  parent?: unknown;
  top?: unknown;
  isDestroyed?: () => boolean;
}

export interface IpcSenderEventLike {
  senderFrame?: IpcSenderFrameLike | null;
  sender?: {
    id?: number;
    mainFrame?: IpcSenderFrameLike | null;
    getType?: () => string;
    isDestroyed?: () => boolean;
  } | null;
}

export interface IpcSenderValidationOptions {
  allowedOrigin?: string;
  allowedWebContentsIds?: ReadonlySet<number>;
  requireMainFrame?: boolean;
  onUnrecognizedSender?: (sender: NonNullable<IpcSenderEventLike['sender']>) => boolean;
}

function isSafeFileUrl(parsed: URL, rawUrl?: string): { ok: boolean; decodedPathname: string } {
  if (parsed.username || parsed.password) return { ok: false, decodedPathname: '' };
  if (parsed.hostname && parsed.hostname.toLowerCase() !== 'localhost') return { ok: false, decodedPathname: '' };
  let decodedPathname = parsed.pathname;
  try {
    decodedPathname = decodeURIComponent(parsed.pathname);
  } catch {
    return { ok: false, decodedPathname: '' };
  }
  if (/^[\\/]{2}/.test(parsed.pathname) || /^[\\/]{2}/.test(decodedPathname)) {
    return { ok: false, decodedPathname: '' };
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(decodedPathname)) {
    return { ok: false, decodedPathname: '' };
  }
  if (typeof rawUrl === 'string') {
    const rawWithoutScheme = rawUrl.replace(/^file:\/\//i, '').split(/[?#]/, 1)[0] || '';
    let decodedRaw = rawWithoutScheme;
    try {
      decodedRaw = decodeURIComponent(rawWithoutScheme);
    } catch {
      return { ok: false, decodedPathname: '' };
    }
    if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(rawWithoutScheme) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(decodedRaw)) {
      return { ok: false, decodedPathname: '' };
    }
  }
  return { ok: true, decodedPathname };
}

function matchesPinnedOrigin(parsed: URL, pinnedRaw: string, rawUrl?: string): boolean {
  let expected: URL;
  try {
    expected = new URL(pinnedRaw);
  } catch {
    return false;
  }
  if (expected.username || expected.password) return false;
  if (expected.protocol === 'http:' || expected.protocol === 'https:') {
    if (parsed.protocol !== expected.protocol) return false;
    return parsed.origin === expected.origin;
  }
  if (expected.protocol === 'app:' || expected.protocol === 'vscode-file:') {
    if (parsed.protocol !== expected.protocol) return false;
    return (
      Boolean(parsed.hostname) &&
      parsed.hostname.toLowerCase() === expected.hostname.toLowerCase() &&
      parsed.port === expected.port
    );
  }
  if (expected.protocol === 'file:') {
    if (parsed.protocol !== 'file:') return false;
    const candidate = isSafeFileUrl(parsed, rawUrl);
    const pinnedFile = isSafeFileUrl(expected, pinnedRaw);
    if (!candidate.ok || !pinnedFile.ok) return false;
    if (!pinnedFile.decodedPathname || pinnedFile.decodedPathname === '/') return true;
    const base = pinnedFile.decodedPathname.endsWith('/')
      ? pinnedFile.decodedPathname
      : `${pinnedFile.decodedPathname}/`;
    const actual = candidate.decodedPathname;
    if (process.platform === 'win32') {
      const lowerBase = base.toLowerCase();
      const lowerActual = actual.toLowerCase();
      return lowerActual === pinnedFile.decodedPathname.toLowerCase() || lowerActual.startsWith(lowerBase);
    }
    return actual === pinnedFile.decodedPathname || actual.startsWith(base);
  }
  return false;
}

function isAllowedSenderFrameUrl(
  rawUrl: unknown,
  options?: Pick<IpcSenderValidationOptions, 'allowedOrigin'>,
): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) return false;

  const pinnedOrigin = (options?.allowedOrigin ?? process.env.WINDOW_ORIGIN ?? '').trim();
  if (pinnedOrigin) {
    return matchesPinnedOrigin(parsed, pinnedOrigin, rawUrl);
  }

  if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost';
  }
  if (parsed.protocol === 'file:') {
    return isSafeFileUrl(parsed, rawUrl).ok;
  }
  if (parsed.protocol === 'app:' || parsed.protocol === 'vscode-file:') {
    return Boolean(parsed.hostname);
  }
  return false;
}

function admitUnrecognizedSender(
  sender: NonNullable<IpcSenderEventLike['sender']>,
  options: IpcSenderValidationOptions,
): boolean {
  if (typeof options.onUnrecognizedSender !== 'function') return false;
  try {
    return options.onUnrecognizedSender(sender) === true;
  } catch {
    return false;
  }
}

export function isAllowedIpcSender(
  event: IpcSenderEventLike | null | undefined,
  options?: IpcSenderValidationOptions,
): boolean {
  const frame = event?.senderFrame;
  if (!frame || frame.detached === true) return false;
  try {
    if (typeof frame.isDestroyed === 'function' && frame.isDestroyed()) return false;
    if (typeof event?.sender?.isDestroyed === 'function' && event.sender.isDestroyed()) return false;
  } catch {
    return false;
  }
  // Reject subframes/iframes and Electron <webview> guest renderers.
  if (event?.sender?.mainFrame !== undefined && frame !== event.sender.mainFrame) return false;
  if (frame.parent !== undefined && frame.parent !== null) return false;
  if (frame.top !== undefined && frame.top !== null && frame.top !== frame) return false;
  if (typeof event?.sender?.getType === 'function' && event.sender.getType() === 'webview') return false;
  if (options?.requireMainFrame && !event?.sender?.mainFrame) return false;
  // Validate frame URL/origin before any sender-admission callback so denied origins have zero side effects.
  if (!isAllowedSenderFrameUrl(frame.url, options)) return false;

  if (options?.allowedWebContentsIds) {
    const sender = event?.sender;
    const senderId = sender?.id;
    if (typeof senderId !== 'number') return false;
    if (!options.allowedWebContentsIds.has(senderId)) {
      if (!sender || !admitUnrecognizedSender(sender, options) || !options.allowedWebContentsIds.has(senderId)) {
        return false;
      }
    }
  }
  return true;
}

export function resolveNodeExecutable(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const isElectron = Boolean((process.versions as Record<string, string | undefined>)?.electron);
  if (!isElectron && process.execPath && path.isAbsolute(process.execPath)) {
    try {
      if (fs.statSync(process.execPath).isFile()) return process.execPath;
    } catch {
      /* fall through to PATH scan */
    }
  }
  const isWin = platform === 'win32';
  const rawPath = env.PATH ?? env.Path ?? '';
  const binaryName = isWin ? 'node.exe' : 'node';
  const delimiter = isWin ? ';' : ':';
  for (const segment of rawPath.split(delimiter)) {
    const dir = segment.trim().replace(/^"(.*)"$/, '$1');
    if (!dir || dir === '.' || !path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, binaryName);
    try {
      if (!fs.statSync(candidate).isFile()) continue;
      if (!isWin) fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return binaryName;
}

function readPatchLanguageServerPreference(targetDataDir: string): boolean {
  try {
    const metaPath = path.join(targetDataDir, 'custgrav_install.json');
    if (!fs.existsSync(metaPath) || fs.lstatSync(metaPath).isSymbolicLink()) return false;
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as { patchLanguageServer?: unknown };
    return meta?.patchLanguageServer === true;
  } catch {
    return false;
  }
}

export function buildDesktopUpdateHelperSource(params: {
  parentPid: number;
  repoRoot: string;
  binPath: string;
  resourcesPath: string;
  dataDir: string;
  appExecPath: string;
  logPath: string;
  patchLanguageServer?: boolean;
}): string {
  return [
    "import fs from 'node:fs';",
    "import path from 'node:path';",
    "import { spawn, spawnSync } from 'node:child_process';",
    "import { fileURLToPath } from 'node:url';",
    `const parentPid = ${JSON.stringify(params.parentPid)};`,
    `const repoRoot = ${JSON.stringify(params.repoRoot)};`,
    `const binPath = ${JSON.stringify(params.binPath)};`,
    `const resourcesPath = ${JSON.stringify(params.resourcesPath)};`,
    `const dataDir = ${JSON.stringify(params.dataDir)};`,
    `const appExecPath = ${JSON.stringify(params.appExecPath)};`,
    `const logPath = ${JSON.stringify(params.logPath)};`,
    `const requestedPatchLanguageServer = ${JSON.stringify(params.patchLanguageServer === true)};`,
    "const PATCHED_LS_MARKER = Buffer.from('http://localhost:50999/v1internal/xxxxxxx');",
    'const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));',
    "const isProcessAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code !== 'ESRCH'; } };",
    'const safeEnv = process.platform === "win32" ? { ...process.env, NoDefaultCurrentDirectoryInExePath: "1" } : { ...process.env };',
    'async function waitForParentExit(pid, maxWaitMs = 45000) {',
    '  const deadline = Date.now() + maxWaitMs;',
    '  let delayMs = 200;',
    '  while (isProcessAlive(pid) && Date.now() < deadline) {',
    '    await sleep(Math.min(delayMs, Math.max(50, deadline - Date.now())));',
    '    delayMs = Math.min(1000, Math.round(delayMs * 1.5));',
    '  }',
    '  return !isProcessAlive(pid);',
    '}',
    'async function waitForArchiveUnlock(resDir) {',
    '  if (!resDir) return;',
    "  const archivePath = path.join(resDir, 'app.asar');",
    '  let delayMs = 250;',
    '  for (let attempt = 0; attempt < 10; attempt += 1) {',
    '    if (!fs.existsSync(archivePath)) return;',
    '    try {',
    "      const fd = fs.openSync(archivePath, 'r+');",
    '      fs.closeSync(fd);',
    '      return;',
    '    } catch (error) {',
    "      if (error?.code !== 'EBUSY' && error?.code !== 'EPERM' && error?.code !== 'EACCES') return;",
    '      await sleep(delayMs);',
    '      delayMs = Math.min(1000, delayMs + 250);',
    '    }',
    '  }',
    '}',
    'function detectPatchedLanguageServer(resDir) {',
    '  if (requestedPatchLanguageServer) return true;',
    "  if (process.platform !== 'win32' || !resDir) return false;",
    "  const binFile = path.join(resDir, 'bin', 'language_server.exe');",
    '  try {',
    '    if (!fs.existsSync(binFile) || fs.lstatSync(binFile).isSymbolicLink()) return false;',
    '    const raw = fs.readFileSync(binFile);',
    '    return raw.includes(PATCHED_LS_MARKER);',
    '  } catch {',
    '    return false;',
    '  }',
    '}',
    'function spawnDetached(execPath) {',
    '  return new Promise((resolve, reject) => {',
    "    const child = spawn(execPath, [], { detached: true, stdio: 'ignore', windowsHide: false, env: safeEnv });",
    "    child.once('error', reject);",
    "    child.once('spawn', () => {",
    '      child.unref();',
    '      resolve();',
    '    });',
    '  });',
    '}',
    'const lines = [`[CustGravUpdater] Started at ${new Date().toISOString()} waiting for PID ${parentPid}`];',
    'try {',
    '  const exited = await waitForParentExit(parentPid);',
    '  if (!exited) {',
    '    lines.push("[CustGravUpdater] Timed out waiting for Antigravity to exit. Skipped patching.");',
    '  } else {',
    '    await waitForArchiveUnlock(resourcesPath);',
    "    const args = [binPath, 'up', '--mode', 'desktop', '--no-build', '--no-doctor'];",
    "    if (resourcesPath) args.push('--resources', resourcesPath);",
    "    if (dataDir) args.push('--data-dir', dataDir);",
    "    if (detectPatchedLanguageServer(resourcesPath)) args.push('--patch-language-server');",
    "    const res = spawnSync(process.execPath, args, { cwd: repoRoot, encoding: 'utf8', windowsHide: true, timeout: 120000, env: safeEnv });",
    "    lines.push(`[CustGravUpdater] custgrav up exit=${res.status} signal=${res.signal ?? 'none'}`);",
    '    if (res.stdout) lines.push(res.stdout.trim());',
    '    if (res.stderr) lines.push(res.stderr.trim());',
    '    if (res.error) lines.push(String(res.error.message || res.error));',
    '    const succeeded = res.status === 0 && !res.error && !res.signal;',
    '    if (!succeeded) {',
    '      lines.push("[CustGravUpdater] Update failed; skipped relaunching Antigravity.");',
    '    } else if (appExecPath && fs.existsSync(appExecPath)) {',
    '      await spawnDetached(appExecPath);',
    '      lines.push("[CustGravUpdater] Relaunched Antigravity.");',
    '    }',
    '  }',
    '} catch (error) {',
    '  lines.push(`[CustGravUpdater] Error: ${error instanceof Error ? error.message : String(error)}`);',
    '} finally {',
    '  try {',
    '    let logTargetSafe = false;',
    "    try { logTargetSafe = !fs.lstatSync(logPath).isSymbolicLink(); } catch (error) { if (error?.code === 'ENOENT') logTargetSafe = true; }",
    "    if (logTargetSafe) fs.writeFileSync(logPath, `${lines.join('\\n')}\\n`, { encoding: 'utf8', mode: 0o600 });",
    '  } catch {}',
    '  try { fs.rmSync(fileURLToPath(import.meta.url), { force: true }); } catch {}',
    '}',
    '',
  ].join('\n');
}

export function registerCustomModelHandlers(options?: IpcSenderValidationOptions): void {
  const dataDir = path.join(app.getPath('home'), '.gemini', 'antigravity');
  const manager = createModelManager(dataDir, cryptoStore, (url) => shell.openExternal(url), { hostMode: 'desktop' });
  manager.syncCatalog();
  const handle = (channel: string, action: (...args: unknown[]) => unknown) => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isAllowedIpcSender(event as IpcSenderEventLike, options)) throw new Error('IPC_ORIGIN_DENIED');
      try {
        return await action(...args);
      } catch (error) {
        if (channel === 'storage:get-custom-models' || channel === 'storage:export-custom-models') throw error;
        const status = (error as { status?: number }).status;
        return { success: false, error: (error as Error).message, ...(status ? { status } : {}) };
      }
    });
  };
  let relaunchScheduled = false;
  let relaunchFallbackTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleRelaunchAction = (delayMs: number, action: () => void) => {
    relaunchScheduled = true;
    if (relaunchFallbackTimer) clearTimeout(relaunchFallbackTimer);
    const fallbackTimer = setTimeout(() => {
      if (relaunchFallbackTimer === fallbackTimer) {
        relaunchFallbackTimer = undefined;
      }
      relaunchScheduled = false;
    }, 50_000);
    fallbackTimer.unref?.();
    relaunchFallbackTimer = fallbackTimer;
    const actionTimer = setTimeout(() => {
      try {
        action();
      } catch {
        if (relaunchFallbackTimer === fallbackTimer) {
          clearTimeout(fallbackTimer);
          relaunchFallbackTimer = undefined;
        }
        relaunchScheduled = false;
      }
    }, delayMs);
    actionTimer.unref?.();
  };
  const actions = createModelActions(manager, {
    onRestartRuntime: () => {
      if (typeof app?.relaunch === 'function' && typeof app?.quit === 'function') {
        if (!relaunchScheduled) {
          scheduleRelaunchAction(120, () => {
            app.relaunch();
            app.quit();
          });
        }
        return { mode: 'app-relaunch', message: 'Restarting Antigravity…' };
      }
      return { mode: 'proxy-reload', message: 'Reloaded custom model catalog and reset circuit breakers.' };
    },
    onApplyUpstreamUpdate: async ({ repoRoot, resources, fromCommit, toCommit, dataDir: targetDataDir }) => {
      if (relaunchScheduled) {
        return {
          mode: 'built',
          message: `Built ${fromCommit} -> ${toCommit}. A restart is already scheduled; run "custgrav up" after closing Antigravity if needed.`,
        };
      }
      const binPath = path.join(repoRoot, 'packages', 'cli', 'bin.mjs');
      const resourcesPath = resources || (typeof process.resourcesPath === 'string' ? process.resourcesPath : '');
      const logPath = path.join(targetDataDir, 'custgrav-update.log');
      if (typeof app?.quit !== 'function' || !resourcesPath || !fs.existsSync(binPath)) {
        return {
          mode: 'built',
          message: `Built ${fromCommit} -> ${toCommit}. Close Antigravity and run "custgrav up" to apply.`,
        };
      }
      fs.mkdirSync(targetDataDir, { recursive: true, mode: 0o700 });
      const helperPath = path.join(targetDataDir, `custgrav-apply-update-${process.pid}-${Date.now()}.mjs`);
      let helperIsSymlink = false;
      try {
        helperIsSymlink = fs.lstatSync(helperPath).isSymbolicLink();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      if (helperIsSymlink) {
        throw new Error('Refusing to overwrite symlinked updater helper path.');
      }
      const script = buildDesktopUpdateHelperSource({
        parentPid: process.pid,
        repoRoot,
        binPath,
        resourcesPath,
        dataDir: targetDataDir,
        appExecPath: process.execPath,
        logPath,
        patchLanguageServer: readPatchLanguageServerPreference(targetDataDir),
      });
      const removeHelper = () => {
        try {
          fs.rmSync(helperPath, { force: true });
        } catch {
          /* ignore cleanup error */
        }
      };
      fs.writeFileSync(helperPath, script, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      const nodeExec = resolveNodeExecutable();
      const childEnv =
        process.platform === 'win32' ? { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' } : { ...process.env };
      try {
        await new Promise<void>((resolve, reject) => {
          const child = spawn(nodeExec, [helperPath], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            env: childEnv,
          });
          child.once('error', (error) => {
            reject(new Error(`Could not launch Node updater helper: ${error.message}`));
          });
          child.once('spawn', () => {
            child.unref();
            resolve();
          });
        });
      } catch (error) {
        removeHelper();
        throw error;
      }
      scheduleRelaunchAction(180, () => {
        app.quit();
      });
      return {
        mode: 'desktop-staged',
        logPath,
        message: `Built ${fromCommit} -> ${toCommit}. Closing Antigravity to patch and relaunch…`,
      };
    },
  });
  for (const [channel, action] of Object.entries(actions)) handle(channel, action);
}
