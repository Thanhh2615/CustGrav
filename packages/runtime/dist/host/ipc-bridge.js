"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.isAllowedIpcSender = isAllowedIpcSender;
exports.registerCustomModelHandlers = registerCustomModelHandlers;
/** Addon-owned channels only; vendor desktop APIs are left intact. */
const electron_1 = require("electron");
const path = __importStar(require("node:path"));
const cryptoStore = __importStar(require("../vault/crypto-store"));
const model_management_1 = require("../catalog/model-management");
const model_actions_1 = require("../catalog/model-actions");
function isAllowedIpcSender(event) {
    const rawUrl = event?.senderFrame?.url;
    if (typeof rawUrl !== 'string' || !rawUrl.trim())
        return false;
    let parsed;
    try {
        parsed = new URL(rawUrl);
    }
    catch {
        return false;
    }
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        if (parsed.username || parsed.password)
            return false;
        const host = parsed.hostname.toLowerCase();
        return host === '127.0.0.1' || host === 'localhost';
    }
    if (parsed.protocol === 'file:') {
        if (parsed.username || parsed.password)
            return false;
        if (parsed.hostname && parsed.hostname.toLowerCase() !== 'localhost')
            return false;
        let decodedPathname = parsed.pathname;
        try {
            decodedPathname = decodeURIComponent(parsed.pathname);
        }
        catch {
            return false;
        }
        return !/^[\\/]{2}/.test(parsed.pathname) && !/^[\\/]{2}/.test(decodedPathname);
    }
    if (parsed.protocol === 'app:' || parsed.protocol === 'vscode-file:') {
        return !parsed.username && !parsed.password;
    }
    return false;
}
function registerCustomModelHandlers() {
    const manager = (0, model_management_1.createModelManager)(path.join(electron_1.app.getPath('home'), '.gemini', 'antigravity'), cryptoStore, (url) => electron_1.shell.openExternal(url));
    manager.syncCatalog();
    const handle = (channel, action) => {
        electron_1.ipcMain.handle(channel, async (event, ...args) => {
            if (!isAllowedIpcSender(event))
                throw new Error('IPC_ORIGIN_DENIED');
            try {
                return await action(...args);
            }
            catch (error) {
                if (channel === 'storage:get-custom-models' || channel === 'storage:export-custom-models')
                    throw error;
                const status = error.status;
                return { success: false, error: error.message, ...(status ? { status } : {}) };
            }
        });
    };
    for (const [channel, action] of Object.entries((0, model_actions_1.createModelActions)(manager)))
        handle(channel, action);
}
//# sourceMappingURL=ipc-bridge.js.map