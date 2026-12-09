/** Custom-model integration installed alongside the current vendor desktop runtime. */
import * as electron from 'electron';
import { registerCustomModelHandlers } from './ipc-bridge';
import { getProxyPort, setLanguageServerPortResolver, stopProxy } from '../engine/server';
import * as httpHelpers from '../engine/http-helpers';

const { app, BrowserWindow, dialog, session } = electron;

interface TrackableWebContentsLike {
  id?: unknown;
  isDestroyed?: () => boolean;
  getType?: () => unknown;
  getURL?: () => unknown;
  on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  once?: (event: string, listener: (...args: unknown[]) => void) => unknown;
}

interface TrackableWindowLike {
  isDestroyed?: () => boolean;
  webContents?: TrackableWebContentsLike | null;
  contentView?: object | null;
}

type WebContentsOwnership = 'base-window' | 'legacy-browser-window';

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function isTrackableWebContentsLike(value: unknown): value is TrackableWebContentsLike {
  return isObjectRecord(value);
}

function isTrackableWindowLike(value: unknown): value is TrackableWindowLike {
  return isObjectRecord(value);
}

function readPropSafe(target: object, key: string): unknown {
  try {
    return Reflect.get(target, key);
  } catch {
    return undefined;
  }
}

function readWebContentsIdSafe(wc: TrackableWebContentsLike): number | undefined {
  const id = readPropSafe(wc, 'id');
  return typeof id === 'number' ? id : undefined;
}

function isPureBaseWindow(win: TrackableWindowLike): boolean {
  try {
    return !Reflect.get(win, 'webContents') && isObjectRecord(Reflect.get(win, 'contentView'));
  } catch {
    return false;
  }
}

function scrubLogValue(value: unknown): unknown {
  if (typeof httpHelpers?.scrubConsoleValue === 'function') {
    return httpHelpers.scrubConsoleValue(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return '[REDACTED]';
}

function parseUrlSafe(rawUrl: string): URL | undefined {
  try {
    return new URL(rawUrl);
  } catch {
    return undefined;
  }
}

function decodeUriComponentSafe(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function getPinnedWindowOrigin(): string {
  if (typeof process === 'undefined' || !process?.env) return '';
  return typeof process.env.WINDOW_ORIGIN === 'string' ? process.env.WINDOW_ORIGIN.trim() : '';
}

function isSafeFileUrl(parsed: URL, rawUrl?: string): { ok: boolean; decodedPathname: string } {
  if (parsed.username || parsed.password) return { ok: false, decodedPathname: '' };
  if (parsed.hostname && parsed.hostname.toLowerCase() !== 'localhost') return { ok: false, decodedPathname: '' };
  const decodedPathname = decodeUriComponentSafe(parsed.pathname);
  if (decodedPathname === undefined) return { ok: false, decodedPathname: '' };
  if (/^[\\/]{2}/.test(parsed.pathname) || /^[\\/]{2}/.test(decodedPathname)) {
    return { ok: false, decodedPathname: '' };
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(decodedPathname)) {
    return { ok: false, decodedPathname: '' };
  }
  if (typeof rawUrl === 'string') {
    const rawWithoutScheme = rawUrl.replace(/^file:\/\//i, '').split(/[?#]/, 1)[0] || '';
    const decodedRaw = decodeUriComponentSafe(rawWithoutScheme);
    if (decodedRaw === undefined) return { ok: false, decodedPathname: '' };
    if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(rawWithoutScheme) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(decodedRaw)) {
      return { ok: false, decodedPathname: '' };
    }
  }
  return { ok: true, decodedPathname };
}

function matchesPinnedOrigin(parsed: URL, pinnedRaw: string, rawUrl?: string): boolean {
  const expected = parseUrlSafe(pinnedRaw);
  if (!expected || expected.username || expected.password) return false;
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
    if (typeof process !== 'undefined' && process.platform === 'win32') {
      const lowerBase = base.toLowerCase();
      const lowerActual = actual.toLowerCase();
      return lowerActual === pinnedFile.decodedPathname.toLowerCase() || lowerActual.startsWith(lowerBase);
    }
    return actual === pinnedFile.decodedPathname || actual.startsWith(base);
  }
  return false;
}

function isAllowedHubUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  const parsed = parseUrlSafe(trimmed);
  if (!parsed || parsed.username || parsed.password) return false;

  const pinnedOrigin = getPinnedWindowOrigin();
  if (pinnedOrigin) {
    return matchesPinnedOrigin(parsed, pinnedOrigin, trimmed);
  }

  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost';
  }
  if (parsed.protocol === 'file:') {
    return isSafeFileUrl(parsed, trimmed).ok;
  }
  if (parsed.protocol === 'app:' || parsed.protocol === 'vscode-file:') {
    return Boolean(parsed.hostname);
  }
  return false;
}

function readWebContentsUrl(wc: TrackableWebContentsLike, urlOverride?: unknown): string | undefined {
  if (typeof urlOverride === 'string') return urlOverride;
  if (typeof wc.getURL !== 'function') return undefined;
  try {
    const raw = wc.getURL();
    return typeof raw === 'string' ? raw : '';
  } catch {
    return '';
  }
}

function isWebviewGuest(wc: TrackableWebContentsLike): boolean {
  if (typeof wc.getType !== 'function') return false;
  try {
    return wc.getType() === 'webview';
  } catch {
    return true;
  }
}

function isWindowDestroyedSafe(win: TrackableWindowLike): boolean {
  if (typeof win.isDestroyed !== 'function') return false;
  try {
    return win.isDestroyed();
  } catch {
    return true;
  }
}

function isTrackableHubWebContents(
  wc: TrackableWebContentsLike | null | undefined,
  options?: { requireExplicitOrigin?: boolean; urlOverride?: unknown },
): boolean {
  if (!wc) return false;
  try {
    if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return false;
  } catch {
    return false;
  }
  if (readWebContentsIdSafe(wc) === undefined) return false;
  if (isWebviewGuest(wc)) return false;
  const rawUrl = readWebContentsUrl(wc, options?.urlOverride);
  if (typeof rawUrl === 'string' && rawUrl.trim().length > 0) {
    return isAllowedHubUrl(rawUrl);
  }
  if (getPinnedWindowOrigin()) return false;
  if (options?.requireExplicitOrigin) return false;
  return rawUrl === undefined;
}

function getAllBaseWindows(): ReadonlyArray<TrackableWindowLike> {
  try {
    if (!('BaseWindow' in electron)) return [];
    const baseWindow: unknown = Reflect.get(electron, 'BaseWindow');
    if (!baseWindow || (typeof baseWindow !== 'object' && typeof baseWindow !== 'function')) return [];
    const getAll: unknown = Reflect.get(baseWindow, 'getAllWindows');
    if (typeof getAll !== 'function') return [];
    const result: unknown = Reflect.apply(getAll, baseWindow, []);
    return Array.isArray(result) ? result.filter(isTrackableWindowLike) : [];
  } catch {
    return [];
  }
}

function viewContainsWebContents(
  view: unknown,
  target: TrackableWebContentsLike,
  visitedViews: WeakSet<object>,
  depth = 0,
): boolean {
  if (!isObjectRecord(view) || depth > 8 || visitedViews.has(view)) return false;
  visitedViews.add(view);
  const viewWebContents: unknown = readPropSafe(view, 'webContents');
  if (isTrackableWebContentsLike(viewWebContents)) {
    if (viewWebContents === target) return true;
    const viewId = readWebContentsIdSafe(viewWebContents);
    const targetId = readWebContentsIdSafe(target);
    if (targetId !== undefined && viewId !== undefined && viewId === targetId) {
      return true;
    }
  }
  const children: unknown = readPropSafe(view, 'children');
  if (Array.isArray(children)) {
    for (const child of children) {
      if (viewContainsWebContents(child, target, visitedViews, depth + 1)) return true;
    }
  }
  return false;
}

function findOwningPureBaseWindow(target: TrackableWebContentsLike): TrackableWindowLike | undefined {
  for (const win of getAllBaseWindows()) {
    if (isWindowDestroyedSafe(win) || !isPureBaseWindow(win)) continue;
    const contentView = readPropSafe(win, 'contentView');
    if (viewContainsWebContents(contentView, target, new WeakSet<object>())) {
      return win;
    }
  }
  return undefined;
}

const installState = { installed: false };

export function install(getLanguageServerPort: () => number): void {
  if (installState.installed) return;
  installState.installed = true;
  setLanguageServerPortResolver(getLanguageServerPort);

  const allowedWebContentsIds = new Set<number>();
  const baseWindowHubIds = new Set<number>();
  const legacyBrowserWindowIds = new Set<number>();
  const knownLegacyBrowserWebContents = new WeakSet<object>();
  const observedWebContents = new WeakSet<object>();
  const boundDiagnosticWebContents = new WeakSet<object>();
  const hubMode = { baseWindowActive: false };

  const removeIdFromAllSets = (id: number | undefined): void => {
    if (id === undefined) return;
    baseWindowHubIds.delete(id);
    legacyBrowserWindowIds.delete(id);
    allowedWebContentsIds.delete(id);
  };

  const activateBaseWindowHubMode = (): void => {
    if (hubMode.baseWindowActive) return;
    hubMode.baseWindowActive = true;
    for (const legacyId of legacyBrowserWindowIds) {
      if (!baseWindowHubIds.has(legacyId)) {
        allowedWebContentsIds.delete(legacyId);
      }
    }
    legacyBrowserWindowIds.clear();
  };

  const bindWebContentsDiagnostics = (wc: TrackableWebContentsLike, ownerWindow?: TrackableWindowLike | null): void => {
    if (boundDiagnosticWebContents.has(wc)) return;
    const onFn = readPropSafe(wc, 'on');
    if (typeof onFn !== 'function') return;
    boundDiagnosticWebContents.add(wc);
    const isOwnerDestroyed = (): boolean => {
      try {
        const resolvedOwner = ownerWindow ?? findOwningPureBaseWindow(wc);
        if (resolvedOwner && isWindowDestroyedSafe(resolvedOwner)) return true;
        if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return true;
      } catch {
        return true;
      }
      return false;
    };
    const isKnownOrTrackedOwner = (): boolean => {
      const wcId = readWebContentsIdSafe(wc);
      return (
        Boolean(findOwningPureBaseWindow(wc)) ||
        knownLegacyBrowserWebContents.has(wc) ||
        (wcId !== undefined && allowedWebContentsIds.has(wcId))
      );
    };
    wc.on?.('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === -3 || isWebviewGuest(wc) || isOwnerDestroyed()) return;
      const failedUrlStr = typeof failedUrl === 'string' ? failedUrl.trim() : '';
      if (failedUrlStr) {
        if (!isAllowedHubUrl(failedUrlStr)) return;
      } else if (!isKnownOrTrackedOwner()) {
        return;
      }
      const scrubbedCode = scrubLogValue(code);
      const scrubbedDescription = scrubLogValue(description);
      console.error('[CustGrav] Desktop page failed to load:', scrubbedCode, scrubbedDescription);
      dialog.showErrorBox(
        'Antigravity could not load',
        `${String(scrubbedDescription)} (${String(scrubbedCode)})\n\nCheck the Electron and language-server logs. ` +
          'If this began after an update, reinstall a clean vendor build and run the patch preflight again.',
      );
    });
    wc.on?.('preload-error', (_event, _preload, error) => {
      if (isWebviewGuest(wc) || isOwnerDestroyed()) return;
      const currentUrl = readWebContentsUrl(wc);
      if (typeof currentUrl === 'string' && currentUrl.trim().length > 0 && !isAllowedHubUrl(currentUrl)) return;
      const isBlankUrl = typeof currentUrl === 'string' && currentUrl.trim().length === 0;
      if (!isKnownOrTrackedOwner() && !isBlankUrl) return;
      console.error('[CustGrav] Preload failed:', scrubLogValue(error));
    });
  };

  const observeWebContentsLifecycle = (
    wc: TrackableWebContentsLike,
    fallbackOwner?: TrackableWindowLike | null,
  ): void => {
    if (observedWebContents.has(wc)) return;
    observedWebContents.add(wc);

    const id = readWebContentsIdSafe(wc);
    if (id !== undefined) {
      const remove = (): void => {
        removeIdFromAllSets(id);
      };
      if (typeof readPropSafe(wc, 'once') === 'function') wc.once?.('destroyed', remove);
      else if (typeof readPropSafe(wc, 'on') === 'function') wc.on?.('destroyed', remove);
    }

    if (typeof readPropSafe(wc, 'on') === 'function') {
      const handleNavigation = (navigatedUrl?: unknown): void => {
        const owningBase = findOwningPureBaseWindow(wc);
        if (owningBase) {
          syncWebContentsTracking(wc, owningBase, 'base-window', {
            requireExplicitOrigin: true,
            urlOverride: typeof navigatedUrl === 'string' ? navigatedUrl : undefined,
          });
          return;
        }
        if (!hubMode.baseWindowActive && knownLegacyBrowserWebContents.has(wc)) {
          syncWebContentsTracking(wc, fallbackOwner, 'legacy-browser-window', {
            requireExplicitOrigin: true,
            urlOverride: typeof navigatedUrl === 'string' ? navigatedUrl : undefined,
          });
          return;
        }
        removeIdFromAllSets(readWebContentsIdSafe(wc));
      };
      wc.on?.('did-navigate', (_event, navigatedUrl) => {
        handleNavigation(navigatedUrl);
      });
      wc.on?.('did-finish-load', () => {
        handleNavigation();
      });
    }
  };

  const syncWebContentsTracking = (
    wc: TrackableWebContentsLike | null | undefined,
    ownerWindow: TrackableWindowLike | null | undefined,
    ownership: WebContentsOwnership,
    options?: { requireExplicitOrigin?: boolean; urlOverride?: unknown; bindDiagnosticsOnBlank?: boolean },
  ): void => {
    if (!wc) return;
    const id = readWebContentsIdSafe(wc);
    if (isWebviewGuest(wc)) {
      removeIdFromAllSets(id);
      return;
    }
    try {
      if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) {
        removeIdFromAllSets(id);
        return;
      }
    } catch {
      removeIdFromAllSets(id);
      return;
    }

    if (ownership === 'legacy-browser-window' && hubMode.baseWindowActive) {
      if (id !== undefined) {
        legacyBrowserWindowIds.delete(id);
        if (!baseWindowHubIds.has(id)) allowedWebContentsIds.delete(id);
      }
      return;
    }

    const trackable = isTrackableHubWebContents(wc, options);
    if (ownership === 'base-window') {
      if (trackable && id !== undefined) {
        activateBaseWindowHubMode();
        baseWindowHubIds.add(id);
        allowedWebContentsIds.add(id);
      } else if (id !== undefined) {
        baseWindowHubIds.delete(id);
        allowedWebContentsIds.delete(id);
      }
    } else if (id !== undefined) {
      if (trackable) {
        legacyBrowserWindowIds.add(id);
        allowedWebContentsIds.add(id);
      } else {
        legacyBrowserWindowIds.delete(id);
        if (!baseWindowHubIds.has(id)) allowedWebContentsIds.delete(id);
      }
    }

    const rawUrl = readWebContentsUrl(wc, options?.urlOverride);
    const hasNonHubUrl = typeof rawUrl === 'string' && rawUrl.trim().length > 0 && !isAllowedHubUrl(rawUrl);
    const canBindBlankDiagnostics =
      Boolean(options?.bindDiagnosticsOnBlank || ownership === 'base-window') && !hasNonHubUrl;
    if (trackable || canBindBlankDiagnostics) {
      bindWebContentsDiagnostics(wc, ownerWindow);
    }

    observeWebContentsLifecycle(wc, ownerWindow);
  };

  const collectBaseWindowViews = (
    view: unknown,
    ownerWindow: TrackableWindowLike,
    visitedViews: WeakSet<object>,
    depth = 0,
  ): void => {
    if (!isObjectRecord(view) || depth > 8 || visitedViews.has(view)) return;
    visitedViews.add(view);
    const viewWebContents: unknown = readPropSafe(view, 'webContents');
    if (isTrackableWebContentsLike(viewWebContents)) {
      syncWebContentsTracking(viewWebContents, ownerWindow, 'base-window');
    }
    const children: unknown = readPropSafe(view, 'children');
    if (Array.isArray(children)) {
      for (const child of children) {
        collectBaseWindowViews(child, ownerWindow, visitedViews, depth + 1);
      }
    }
  };

  const trackPureBaseWindow = (win: TrackableWindowLike): void => {
    if (isWindowDestroyedSafe(win) || !isPureBaseWindow(win)) return;
    collectBaseWindowViews(readPropSafe(win, 'contentView'), win, new WeakSet<object>());
  };

  const trackLegacyBrowserWindow = (
    win: TrackableWindowLike | null | undefined,
    options?: { bindDiagnosticsOnBlank?: boolean },
  ): void => {
    if (!win || isWindowDestroyedSafe(win)) return;
    if (isPureBaseWindow(win)) {
      trackPureBaseWindow(win);
      return;
    }
    if (hubMode.baseWindowActive) return;
    const winWc = readPropSafe(win, 'webContents');
    if (!isTrackableWebContentsLike(winWc)) return;
    knownLegacyBrowserWebContents.add(winWc);
    syncWebContentsTracking(winWc, win, 'legacy-browser-window', {
      bindDiagnosticsOnBlank: options?.bindDiagnosticsOnBlank,
    });
  };

  for (const existingBase of getAllBaseWindows()) {
    if (isPureBaseWindow(existingBase)) {
      trackPureBaseWindow(existingBase);
    }
  }
  if (!hubMode.baseWindowActive && typeof BrowserWindow?.getAllWindows === 'function') {
    let existingBrowserWindows: unknown[] = [];
    try {
      const listed = BrowserWindow.getAllWindows();
      if (Array.isArray(listed)) existingBrowserWindows = listed;
    } catch {
      existingBrowserWindows = [];
    }
    for (const existing of existingBrowserWindows) {
      if (isTrackableWindowLike(existing)) {
        trackLegacyBrowserWindow(existing);
      }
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

  app.on('browser-window-created', (_event, win: unknown) => {
    if (isTrackableWindowLike(win)) {
      trackLegacyBrowserWindow(win, { bindDiagnosticsOnBlank: true });
    }
  });
  app.on('browser-window-focus', (_event, win: unknown) => {
    if (isTrackableWindowLike(win) && isPureBaseWindow(win)) {
      trackPureBaseWindow(win);
    }
  });
  app.on('web-contents-created', (_event, wc: unknown) => {
    if (!isTrackableWebContentsLike(wc) || isWebviewGuest(wc)) return;
    const owningBase = findOwningPureBaseWindow(wc);
    if (owningBase) {
      syncWebContentsTracking(wc, owningBase, 'base-window', {
        requireExplicitOrigin: true,
        bindDiagnosticsOnBlank: true,
      });
      return;
    }
    bindWebContentsDiagnostics(wc, undefined);
    observeWebContentsLifecycle(wc, undefined);
  });
  app.on('will-quit', () => {
    void stopProxy();
  });
}
