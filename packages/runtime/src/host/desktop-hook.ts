/** Custom-model integration installed alongside the current vendor desktop runtime. */
import { app, BrowserWindow, dialog, session } from 'electron';
import { registerCustomModelHandlers } from './ipc-bridge';
import { getProxyPort, setLanguageServerPortResolver, stopProxy } from '../engine/server';

interface TrackableWindowLike {
  isDestroyed?: () => boolean;
  webContents?: {
    id?: unknown;
    isDestroyed?: () => boolean;
    on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    once?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  };
}

let installed = false;

export function install(getLanguageServerPort: () => number): void {
  if (installed) return;
  installed = true;
  setLanguageServerPortResolver(getLanguageServerPort);

  const allowedWebContentsIds = new Set<number>();
  const trackHostWindow = (win: TrackableWindowLike | null | undefined): void => {
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return;
    const wc = win.webContents;
    if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) return;
    const id = wc.id;
    if (typeof id !== 'number' || allowedWebContentsIds.has(id)) return;
    allowedWebContentsIds.add(id);
    const remove = () => {
      allowedWebContentsIds.delete(id);
    };
    if (typeof wc.once === 'function') wc.once('destroyed', remove);
    else if (typeof wc.on === 'function') wc.on('destroyed', remove);
  };

  if (typeof BrowserWindow?.getAllWindows === 'function') {
    for (const existing of BrowserWindow.getAllWindows()) {
      trackHostWindow(existing);
    }
  }

  registerCustomModelHandlers({ allowedWebContentsIds, requireMainFrame: true });

  // Registered before the vendor's ready callback, without replacing its startup,
  // updater, WSL integration, certificate policy, or window configuration.
  void app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const proxyPort = getProxyPort();
      const lsPort = getLanguageServerPort();
      if (!proxyPort || !lsPort) return callback({});
      const url = new URL(details.url);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        !['127.0.0.1', 'localhost'].includes(url.hostname) ||
        Number(url.port) !== lsPort
      ) {
        return callback({});
      }
      if (/(?:\/|\.)LanguageServerService\/SetCloudCodeURL$/.test(url.pathname)) {
        callback({ cancel: true });
      } else if (/(?:\/|\.)LanguageServerService\/GetAvailableModels$/.test(url.pathname)) {
        (callback as (value: { redirectURL: string }) => void)({
          redirectURL: `http://127.0.0.1:${proxyPort}/GetAvailableModels?ls=${encodeURIComponent(details.url)}`,
        });
      } else callback({});
    });
  });

  app.on('browser-window-created', (_event, win) => {
    trackHostWindow(win);
    win.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (!isMainFrame || code === -3 || win.isDestroyed()) return;
      console.error('[CustGrav] Desktop page failed to load:', code, description);
      dialog.showErrorBox(
        'Antigravity could not load',
        `${description} (${code})\n\nCheck the Electron and language-server logs. ` +
          'If this began after an update, reinstall a clean vendor build and run the patch preflight again.',
      );
    });
    win.webContents.on('preload-error', (_event, _preload, error) => {
      console.error('[CustGrav] Preload failed:', error);
    });
  });
  app.on('will-quit', () => {
    void stopProxy();
  });
}
