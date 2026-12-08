"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.install = install;
/** Custom-model integration installed alongside the current vendor desktop runtime. */
const electron_1 = require("electron");
const ipc_bridge_1 = require("./ipc-bridge");
const server_1 = require("../engine/server");
let installed = false;
function install(getLanguageServerPort) {
    if (installed)
        return;
    installed = true;
    (0, server_1.setLanguageServerPortResolver)(getLanguageServerPort);
    const allowedWebContentsIds = new Set();
    const trackHostWindow = (win) => {
        if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed()))
            return;
        const wc = win.webContents;
        if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed()))
            return;
        const id = wc.id;
        if (typeof id !== 'number' || allowedWebContentsIds.has(id))
            return;
        allowedWebContentsIds.add(id);
        const remove = () => {
            allowedWebContentsIds.delete(id);
        };
        if (typeof wc.once === 'function')
            wc.once('destroyed', remove);
        else if (typeof wc.on === 'function')
            wc.on('destroyed', remove);
    };
    if (typeof electron_1.BrowserWindow?.getAllWindows === 'function') {
        for (const existing of electron_1.BrowserWindow.getAllWindows()) {
            trackHostWindow(existing);
        }
    }
    (0, ipc_bridge_1.registerCustomModelHandlers)({ allowedWebContentsIds, requireMainFrame: true });
    // Registered before the vendor's ready callback, without replacing its startup,
    // updater, WSL integration, certificate policy, or window configuration.
    void electron_1.app.whenReady().then(() => {
        electron_1.session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
            const proxyPort = (0, server_1.getProxyPort)();
            const lsPort = getLanguageServerPort();
            if (!proxyPort || !lsPort)
                return callback({});
            const url = new URL(details.url);
            if (!['http:', 'https:'].includes(url.protocol) ||
                !['127.0.0.1', 'localhost'].includes(url.hostname) ||
                Number(url.port) !== lsPort) {
                return callback({});
            }
            if (/(?:\/|\.)LanguageServerService\/SetCloudCodeURL$/.test(url.pathname)) {
                callback({ cancel: true });
            }
            else if (/(?:\/|\.)LanguageServerService\/GetAvailableModels$/.test(url.pathname)) {
                callback({
                    redirectURL: `http://127.0.0.1:${proxyPort}/GetAvailableModels?ls=${encodeURIComponent(details.url)}`,
                });
            }
            else
                callback({});
        });
    });
    electron_1.app.on('browser-window-created', (_event, win) => {
        trackHostWindow(win);
        win.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
            if (!isMainFrame || code === -3 || win.isDestroyed())
                return;
            console.error('[CustGrav] Desktop page failed to load:', code, description);
            electron_1.dialog.showErrorBox('Antigravity could not load', `${description} (${code})\n\nCheck the Electron and language-server logs. ` +
                'If this began after an update, reinstall a clean vendor build and run the patch preflight again.');
        });
        win.webContents.on('preload-error', (_event, _preload, error) => {
            console.error('[CustGrav] Preload failed:', error);
        });
    });
    electron_1.app.on('will-quit', () => {
        void (0, server_1.stopProxy)();
    });
}
//# sourceMappingURL=desktop-hook.js.map