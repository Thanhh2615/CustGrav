/** Addon-owned channels only; vendor desktop APIs are left intact. */
import { app, ipcMain, shell } from 'electron';
import * as path from 'node:path';
import * as cryptoStore from '../vault/crypto-store';
import { createModelManager } from '../catalog/model-management';
import { createModelActions } from '../catalog/model-actions';

export function isAllowedIpcSender(event: { senderFrame?: { url?: string } | null } | null | undefined): boolean {
  const rawUrl = event?.senderFrame?.url;
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost';
  }
  if (parsed.protocol === 'file:') {
    if (parsed.username || parsed.password) return false;
    if (parsed.hostname && parsed.hostname.toLowerCase() !== 'localhost') return false;
    let decodedPathname = parsed.pathname;
    try {
      decodedPathname = decodeURIComponent(parsed.pathname);
    } catch {
      return false;
    }
    return !/^[\\/]{2}/.test(parsed.pathname) && !/^[\\/]{2}/.test(decodedPathname);
  }
  if (parsed.protocol === 'app:' || parsed.protocol === 'vscode-file:') {
    return !parsed.username && !parsed.password;
  }
  return false;
}

export function registerCustomModelHandlers(): void {
  const manager = createModelManager(path.join(app.getPath('home'), '.gemini', 'antigravity'), cryptoStore, (url) =>
    shell.openExternal(url),
  );
  manager.syncCatalog();
  const handle = (channel: string, action: (...args: unknown[]) => unknown) => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isAllowedIpcSender(event)) throw new Error('IPC_ORIGIN_DENIED');
      try {
        return await action(...args);
      } catch (error) {
        if (channel === 'storage:get-custom-models' || channel === 'storage:export-custom-models') throw error;
        const status = (error as { status?: number }).status;
        return { success: false, error: (error as Error).message, ...(status ? { status } : {}) };
      }
    });
  };
  for (const [channel, action] of Object.entries(createModelActions(manager))) handle(channel, action);
}
