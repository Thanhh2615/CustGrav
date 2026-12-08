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
exports.CodexAuthError = exports.CODEX_AUTH_MAX_BYTES = exports.CODEX_PINNED_API_URL = void 0;
exports.parseReasoningEffortList = parseReasoningEffortList;
exports.parseDiscoveredReasoningMetadata = parseDiscoveredReasoningMetadata;
exports.isCodexLocalModel = isCodexLocalModel;
exports.isPinnedCodexApiUrl = isPinnedCodexApiUrl;
exports.resolveCodexAuthFile = resolveCodexAuthFile;
exports.assertNoSymlinkSegments = assertNoSymlinkSegments;
exports.getJwtExpiryMs = getJwtExpiryMs;
exports.isExpiredJwt = isExpiredJwt;
exports.getCodexAuth = getCodexAuth;
exports.buildCodexRequestHeaders = buildCodexRequestHeaders;
exports.resetCodexAuthCache = resetCodexAuthCache;
exports.resolveCodexExecutable = resolveCodexExecutable;
exports.discoverCodexCliModels = discoverCodexCliModels;
/**
 * Read-only integration for local OpenAI Codex CLI ChatGPT OAuth credentials (`~/.codex/auth.json`)
 * and opt-in `codex app-server --stdio` JSONL model discovery.
 *
 * Security invariants:
 * - Never writes, mutates, deletes, or refreshes `~/.codex/auth.json`.
 * - Rejects symlinked parent directories and symlinked auth files via segment-by-segment `lstatSync`
 *   plus double-`lstat` / `fstat` verification around bounded read-only file descriptors (`<= 256 KiB`).
 * - Pins upstream traffic strictly to `https://chatgpt.com/backend-api/codex/responses`.
 * - Spawns `codex` with `shell: false` (Windows: native `codex.exe` only; skips `.` and relative PATH entries).
 */
const node_crypto_1 = require("node:crypto");
const node_child_process_1 = require("node:child_process");
const fs = __importStar(require("node:fs"));
const http = __importStar(require("node:http"));
const os = __importStar(require("node:os"));
const path = __importStar(require("node:path"));
exports.CODEX_PINNED_API_URL = 'https://chatgpt.com/backend-api/codex/responses';
exports.CODEX_AUTH_MAX_BYTES = 256 * 1024;
const CODEX_ORIGINATOR = 'codex_cli_rs';
const CODEX_CLIENT_VERSION = '0.118.0';
const MAX_JWT_PAYLOAD_BYTES = 32 * 1024;
const MAX_DISCOVERY_PAGES = 64;
const MAX_DISCOVERY_STDOUT_BYTES = 4 * 1024 * 1024;
const MAX_DISCOVERY_LINE_BYTES = 1 * 1024 * 1024;
const DEFAULT_DISCOVERY_TIMEOUT_MS = 30000;
const DEFAULT_EOF_KILL_MS = 2000;
const DEFAULT_JWT_EXPIRY_SKEW_MS = 30000;
const VALID_REASONING_EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
const EFFORT_ALIASES = {
    extra_high: 'xhigh',
    'extra-high': 'xhigh',
};
function normalizeReasoningEffortToken(raw) {
    if (typeof raw !== 'string')
        return undefined;
    const cleaned = stripControlChars(raw).toLowerCase();
    const normalized = EFFORT_ALIASES[cleaned] ?? cleaned;
    return normalized && VALID_REASONING_EFFORTS.has(normalized) ? normalized : undefined;
}
function parseReasoningEffortList(raw) {
    if (!Array.isArray(raw))
        return undefined;
    const out = [];
    const seen = new Set();
    for (const item of raw) {
        let effort;
        if (typeof item === 'string')
            effort = item;
        else if (isPlainObject(item)) {
            effort =
                item.reasoningEffort ??
                    item.reasoning_effort ??
                    item.effort ??
                    item.thinkingSuffix ??
                    item.thinking_suffix ??
                    item.level ??
                    item.id;
        }
        const normalized = normalizeReasoningEffortToken(effort);
        if (!normalized || seen.has(normalized))
            continue;
        seen.add(normalized);
        out.push(normalized);
    }
    return out.length > 0 ? out : undefined;
}
function parseDiscoveredReasoningMetadata(raw) {
    if (!isPlainObject(raw))
        return {};
    const reasoning = isPlainObject(raw.reasoning) ? raw.reasoning : undefined;
    const thinking = isPlainObject(raw.thinking) ? raw.thinking : undefined;
    const listCandidates = [
        raw.supportedReasoningEfforts,
        raw.supported_reasoning_efforts,
        raw.reasoningEfforts,
        raw.reasoning_efforts,
        raw.supportedThinkingLevels,
        raw.supported_thinking_levels,
        reasoning?.supported_efforts,
        reasoning?.supportedEfforts,
        reasoning?.efforts,
        thinking?.supported_efforts,
        thinking?.supportedEfforts,
        thinking?.levels,
    ];
    let supportedReasoningEfforts;
    for (const candidate of listCandidates) {
        const parsed = parseReasoningEffortList(candidate);
        if (parsed) {
            supportedReasoningEfforts = parsed;
            break;
        }
    }
    const defaultCandidates = [
        raw.defaultReasoningEffort,
        raw.default_reasoning_effort,
        raw.defaultThinkingSuffix,
        raw.default_thinking_suffix,
        reasoning?.default_effort,
        reasoning?.defaultEffort,
        thinking?.default_level,
        thinking?.defaultLevel,
        thinking?.default_effort,
        thinking?.defaultEffort,
    ];
    let defaultReasoningEffort;
    for (const candidate of defaultCandidates) {
        const normalized = normalizeReasoningEffortToken(candidate);
        if (normalized) {
            defaultReasoningEffort = normalized;
            break;
        }
    }
    return {
        ...(supportedReasoningEfforts ? { supportedReasoningEfforts } : {}),
        ...(defaultReasoningEffort ? { defaultReasoningEffort } : {}),
    };
}
class CodexAuthError extends Error {
    constructor(message) {
        super(message);
        this.name = 'CodexAuthError';
    }
}
exports.CodexAuthError = CodexAuthError;
const authCache = new Map();
function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function stripControlChars(value) {
    let out = '';
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code < 0x20 || (code >= 0x7f && code <= 0x9f))
            continue;
        out += value[i];
    }
    return out.trim();
}
function positiveInteger(value) {
    if (typeof value !== 'number' || !Number.isFinite(value))
        return undefined;
    const rounded = Math.floor(value);
    return rounded >= 1 && rounded <= 1000000000 ? rounded : undefined;
}
function isCodexLocalModel(model) {
    return model.authMode === 'codex-local' || (model.authMode === undefined && model.provider === 'openai-codex');
}
function isPinnedCodexApiUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim())
        return false;
    try {
        const url = new URL(rawUrl.trim());
        return (url.protocol === 'https:' &&
            url.hostname.toLowerCase() === 'chatgpt.com' &&
            (url.port === '' || url.port === '443') &&
            !url.username &&
            !url.password &&
            url.pathname.replace(/\/+$/, '') === '/backend-api/codex/responses' &&
            url.search === '' &&
            url.hash === '');
    }
    catch {
        return false;
    }
}
function resolveEffectiveHome(env = process.env, homeDir) {
    if (homeDir !== undefined)
        return path.resolve(homeDir);
    const envHome = process.platform === 'win32'
        ? (typeof env.USERPROFILE === 'string' && env.USERPROFILE.trim()) ||
            (typeof env.HOME === 'string' && env.HOME.trim()) ||
            ''
        : (typeof env.HOME === 'string' && env.HOME.trim()) ||
            (typeof env.USERPROFILE === 'string' && env.USERPROFILE.trim()) ||
            '';
    return envHome ? path.resolve(envHome) : os.homedir();
}
function resolveCodexAuthFile(env = process.env, homeDir) {
    const configuredHome = typeof env.CODEX_HOME === 'string' ? env.CODEX_HOME.trim() : '';
    const baseDir = configuredHome
        ? path.resolve(configuredHome)
        : path.join(resolveEffectiveHome(env, homeDir), '.codex');
    return path.join(baseDir, 'auth.json');
}
function isWithinDirectory(parent, child) {
    const normalizedParent = path.resolve(parent);
    const relative = path.relative(normalizedParent, path.resolve(child));
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}
function resolveWalkBase(resolvedDir, homeDir) {
    const tmpBase = path.resolve(os.tmpdir());
    if (isWithinDirectory(tmpBase, resolvedDir))
        return tmpBase;
    const resolvedHome = path.resolve(homeDir);
    if (isWithinDirectory(resolvedHome, resolvedDir))
        return resolvedHome;
    return path.parse(resolvedDir).root;
}
function missingAuthMessage() {
    return ('Codex local auth file not found (~/.codex/auth.json). Run `codex login` to sign in with ChatGPT/Codex CLI. ' +
        'OS keyring-only Codex credential storage is not supported; configure file-based auth.json storage.');
}
function assertDirectorySegmentSafe(segmentPath, lstatFn) {
    let stat;
    try {
        stat = lstatFn(segmentPath);
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            throw new CodexAuthError(missingAuthMessage());
        }
        throw new CodexAuthError(`Unable to inspect Codex auth directory (${error.code || 'IO error'}).`);
    }
    if (stat.isSymbolicLink()) {
        throw new CodexAuthError('Refusing to read Codex auth through a symlinked directory.');
    }
    if (!stat.isDirectory()) {
        throw new CodexAuthError('Codex auth parent path is not a directory.');
    }
}
function assertNoSymlinkSegments(filePath, homeDir = os.homedir(), lstatFn = fs.lstatSync) {
    const resolvedFile = path.resolve(filePath);
    const resolvedDir = path.dirname(resolvedFile);
    const walkBase = resolveWalkBase(resolvedDir, homeDir);
    const relative = path.relative(walkBase, resolvedDir);
    let current = walkBase;
    for (const segment of relative.split(path.sep).filter(Boolean)) {
        current = path.join(current, segment);
        assertDirectorySegmentSafe(current, lstatFn);
    }
    let stat;
    try {
        stat = lstatFn(resolvedFile);
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            throw new CodexAuthError(missingAuthMessage());
        }
        throw new CodexAuthError(`Unable to inspect Codex auth file (${error.code || 'IO error'}).`);
    }
    if (stat.isSymbolicLink()) {
        throw new CodexAuthError('Refusing to read symlinked Codex auth file.');
    }
    if (!stat.isFile()) {
        throw new CodexAuthError('Codex auth path is not a regular file.');
    }
    if (stat.size > exports.CODEX_AUTH_MAX_BYTES) {
        throw new CodexAuthError('Codex auth file exceeds the 256 KiB safety limit.');
    }
    return stat;
}
function statsMatch(a, b) {
    if (a.size !== b.size || Math.abs(a.mtimeMs - b.mtimeMs) > 1e-3)
        return false;
    if (a.ino && b.ino && a.ino !== b.ino)
        return false;
    if (a.dev && b.dev && a.dev !== b.dev)
        return false;
    return true;
}
function readCodexAuthFileBounded(filePath, homeDir, lstatFn = fs.lstatSync) {
    const fsConstants = (fs.constants ?? {});
    const openFlags = (fsConstants.O_RDONLY ?? 0) | (fsConstants.O_NOFOLLOW ?? 0);
    for (let attempt = 0; attempt < 2; attempt++) {
        const pre = assertNoSymlinkSegments(filePath, homeDir, lstatFn);
        let fd;
        try {
            fd = fs.openSync(filePath, openFlags);
        }
        catch (error) {
            const code = error.code;
            if (code === 'ELOOP')
                throw new CodexAuthError('Refusing to read symlinked Codex auth file.');
            if (code === 'ENOENT')
                throw new CodexAuthError(missingAuthMessage());
            throw new CodexAuthError(`Unable to open Codex auth file (${code || 'IO error'}).`);
        }
        let chunks;
        let fdStat;
        try {
            fdStat = fs.fstatSync(fd);
            if (!fdStat.isFile()) {
                throw new CodexAuthError('Codex auth path is not a regular file.');
            }
            if (fdStat.size > exports.CODEX_AUTH_MAX_BYTES) {
                throw new CodexAuthError('Codex auth file exceeds the 256 KiB safety limit.');
            }
            chunks = [];
            let total = 0;
            const scratch = Buffer.allocUnsafe(16 * 1024);
            while (true) {
                const read = fs.readSync(fd, scratch, 0, scratch.length, null);
                if (read === 0)
                    break;
                total += read;
                if (total > exports.CODEX_AUTH_MAX_BYTES) {
                    throw new CodexAuthError('Codex auth file exceeds the 256 KiB safety limit.');
                }
                chunks.push(Buffer.from(scratch.subarray(0, read)));
            }
        }
        finally {
            fs.closeSync(fd);
        }
        const post = assertNoSymlinkSegments(filePath, homeDir, lstatFn);
        if (statsMatch(pre, fdStat) && statsMatch(pre, post)) {
            return { text: Buffer.concat(chunks).toString('utf8'), stat: post };
        }
    }
    throw new CodexAuthError('Codex auth file changed while reading. Retry the request.');
}
function decodeJwtPayload(token) {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2])
        return undefined;
    const payloadB64 = parts[1];
    if (payloadB64.length > MAX_JWT_PAYLOAD_BYTES * 2)
        return undefined;
    try {
        const raw = Buffer.from(payloadB64, 'base64url');
        if (raw.length === 0 || raw.length > MAX_JWT_PAYLOAD_BYTES)
            return undefined;
        const parsed = JSON.parse(raw.toString('utf8'));
        return isPlainObject(parsed) ? parsed : undefined;
    }
    catch {
        return undefined;
    }
}
function getJwtExpiryMs(token) {
    const payload = decodeJwtPayload(token);
    const exp = payload?.exp;
    if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= 0)
        return undefined;
    return exp * 1000;
}
function isExpiredJwt(token, nowMs = Date.now(), skewMs = DEFAULT_JWT_EXPIRY_SKEW_MS) {
    const expiryMs = getJwtExpiryMs(token);
    if (expiryMs === undefined)
        return false;
    return expiryMs <= nowMs + skewMs;
}
function extractAccountId(tokens, accessToken, idToken) {
    if (typeof tokens.account_id === 'string' && tokens.account_id.trim()) {
        return tokens.account_id.trim();
    }
    for (const jwt of [accessToken, idToken]) {
        if (!jwt)
            continue;
        const claims = decodeJwtPayload(jwt);
        const openAiAuth = claims?.['https://api.openai.com/auth'];
        if (isPlainObject(openAiAuth) && typeof openAiAuth.chatgpt_account_id === 'string') {
            const candidate = openAiAuth.chatgpt_account_id.trim();
            if (candidate)
                return candidate;
        }
    }
    return undefined;
}
function assertValidHeaderSecret(headerName, value) {
    try {
        http.validateHeaderValue(headerName, value);
    }
    catch {
        throw new CodexAuthError(`Codex auth credential contains invalid ${headerName} header characters.`);
    }
}
function getCodexAuth(options) {
    const env = options?.env ?? process.env;
    const homeDir = resolveEffectiveHome(env, options?.homeDir);
    const nowMs = (options?.now ?? Date.now)();
    const skewMs = options?.skewMs ?? DEFAULT_JWT_EXPIRY_SKEW_MS;
    const lstatFn = options?.lstatFn ?? fs.lstatSync;
    const authPath = resolveCodexAuthFile(env, homeDir);
    const currentStat = assertNoSymlinkSegments(authPath, homeDir, lstatFn);
    const cached = authCache.get(authPath);
    if (!options?.forceReload && cached && statsMatch(cached, currentStat)) {
        if (isExpiredJwt(cached.auth.accessToken, nowMs, skewMs)) {
            authCache.delete(authPath);
            throw new CodexAuthError('Codex local OAuth access token has expired. Run `codex login` to refresh ~/.codex/auth.json; CustGrav reads it in read-only mode.');
        }
        return cached.auth;
    }
    const { text, stat } = readCodexAuthFileBounded(authPath, homeDir, lstatFn);
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        throw new CodexAuthError('Codex auth file contains invalid JSON. Run `codex login` to regenerate ~/.codex/auth.json.');
    }
    if (!isPlainObject(parsed)) {
        throw new CodexAuthError('Codex auth file must contain a JSON object. Run `codex login` to sign in again.');
    }
    const tokens = isPlainObject(parsed.tokens) ? parsed.tokens : undefined;
    const accessToken = typeof tokens?.access_token === 'string' ? tokens.access_token.trim() : '';
    if (!accessToken) {
        throw new CodexAuthError('Codex auth file does not contain ChatGPT OAuth tokens (`tokens.access_token`). Run `codex login` with your ChatGPT account. ' +
            'OS keyring-only Codex credential storage is not supported; configure file-based auth.json storage.');
    }
    if (isExpiredJwt(accessToken, nowMs, skewMs)) {
        authCache.delete(authPath);
        throw new CodexAuthError('Codex local OAuth access token has expired. Run `codex login` to refresh ~/.codex/auth.json; CustGrav reads it in read-only mode.');
    }
    const idToken = typeof tokens?.id_token === 'string' ? tokens.id_token.trim() : undefined;
    const accountId = extractAccountId(tokens, accessToken, idToken);
    assertValidHeaderSecret('Authorization', `Bearer ${accessToken}`);
    if (accountId)
        assertValidHeaderSecret('ChatGPT-Account-ID', accountId);
    const expiresAtMs = getJwtExpiryMs(accessToken);
    const credentialKey = accountId || (0, node_crypto_1.createHash)('sha256').update(accessToken).digest('hex').slice(0, 16);
    const auth = {
        accessToken,
        ...(accountId ? { accountId } : {}),
        ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
        sourcePath: authPath,
        credentialKey,
    };
    authCache.set(authPath, {
        auth,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        ino: stat.ino,
        dev: stat.dev,
    });
    return auth;
}
function buildCodexRequestHeaders(auth) {
    return {
        Authorization: `Bearer ${auth.accessToken}`,
        Accept: 'text/event-stream',
        originator: CODEX_ORIGINATOR,
        version: CODEX_CLIENT_VERSION,
        'User-Agent': `${CODEX_ORIGINATOR}/${CODEX_CLIENT_VERSION}`,
        ...(auth.accountId ? { 'ChatGPT-Account-ID': auth.accountId } : {}),
    };
}
function resetCodexAuthCache() {
    authCache.clear();
}
function resolveCodexExecutable(options) {
    const platform = options?.platform ?? process.platform;
    const isWin = platform === 'win32';
    if (options?.executablePath !== undefined) {
        const resolved = path.resolve(options.executablePath);
        if (isWin && !/\.exe$/i.test(resolved)) {
            throw new Error('Codex CLI discovery on Windows only executes native `codex.exe` binaries (.cmd/.bat shims are not allowed).');
        }
        try {
            const stat = fs.statSync(resolved);
            if (!stat.isFile())
                throw new Error('not a file');
            if (!isWin)
                fs.accessSync(resolved, fs.constants.X_OK);
            return resolved;
        }
        catch {
            throw new Error(`Codex CLI executable is not accessible at ${resolved}.`);
        }
    }
    const env = options?.env ?? process.env;
    const rawPath = env.PATH ?? env.Path ?? '';
    const binaryName = isWin ? 'codex.exe' : 'codex';
    const delimiter = isWin ? ';' : ':';
    for (const segment of rawPath.split(delimiter)) {
        const dir = segment.trim().replace(/^"(.*)"$/, '$1');
        if (!dir || dir === '.' || !path.isAbsolute(dir))
            continue;
        const candidate = path.join(dir, binaryName);
        try {
            const stat = fs.statSync(candidate);
            if (!stat.isFile())
                continue;
            if (!isWin)
                fs.accessSync(candidate, fs.constants.X_OK);
            return candidate;
        }
        catch {
            continue;
        }
    }
    throw new Error(isWin
        ? 'Native `codex.exe` was not found on PATH (.cmd shims are not supported). Install OpenAI Codex CLI or enter the model ID manually.'
        : 'Codex CLI (`codex`) was not found on PATH. Install OpenAI Codex CLI or enter the model ID manually.');
}
function mapDiscoveredEntry(raw) {
    if (!isPlainObject(raw))
        return undefined;
    if (raw.hidden === true)
        return undefined;
    const rawId = typeof raw.model === 'string'
        ? raw.model
        : typeof raw.id === 'string'
            ? raw.id
            : typeof raw.slug === 'string'
                ? raw.slug
                : '';
    const id = stripControlChars(rawId);
    if (!id || id.length > 256)
        return undefined;
    const rawDisplay = typeof raw.displayName === 'string'
        ? raw.displayName
        : typeof raw.display_name === 'string'
            ? raw.display_name
            : typeof raw.name === 'string'
                ? raw.name
                : id;
    const displayName = stripControlChars(rawDisplay).slice(0, 256) || id;
    const { supportedReasoningEfforts, defaultReasoningEffort } = parseDiscoveredReasoningMetadata(raw);
    const modalities = Array.isArray(raw.inputModalities ?? raw.input_modalities)
        ? (raw.inputModalities ?? raw.input_modalities)
            .filter((item) => typeof item === 'string')
            .map((item) => item.toLowerCase())
        : undefined;
    const supportsVision = typeof raw.supportsVision === 'boolean'
        ? raw.supportsVision
        : modalities
            ? modalities.includes('image')
            : undefined;
    const supportsThinking = typeof raw.supportsThinking === 'boolean'
        ? raw.supportsThinking
        : supportedReasoningEfforts
            ? supportedReasoningEfforts.some((effort) => effort !== 'none')
            : undefined;
    const contextWindow = positiveInteger(raw.contextWindow ?? raw.context_window ?? raw.inputTokenLimit);
    const maxOutputTokens = positiveInteger(raw.maxOutputTokens ?? raw.max_output_tokens ?? raw.outputTokenLimit);
    return {
        id,
        displayName,
        ...(contextWindow !== undefined ? { contextWindow } : {}),
        ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
        ...(supportsVision !== undefined ? { supportsVision } : {}),
        ...(supportsThinking !== undefined ? { supportsThinking } : {}),
        ...(supportedReasoningEfforts ? { supportedReasoningEfforts } : {}),
        ...(defaultReasoningEffort ? { defaultReasoningEffort } : {}),
    };
}
async function discoverCodexCliModels(options) {
    const platform = options?.platform ?? process.platform;
    const env = options?.env ?? process.env;
    const executable = resolveCodexExecutable({
        env,
        platform,
        executablePath: options?.executablePath,
    });
    const timeoutMs = options?.timeoutMs ?? DEFAULT_DISCOVERY_TIMEOUT_MS;
    const eofKillMs = options?.eofKillMs ?? DEFAULT_EOF_KILL_MS;
    const maxPages = Math.min(MAX_DISCOVERY_PAGES, Math.max(1, options?.maxPages ?? MAX_DISCOVERY_PAGES));
    const maxStdoutBytes = options?.maxStdoutBytes ?? MAX_DISCOVERY_STDOUT_BYTES;
    const maxLineBytes = options?.maxLineBytes ?? MAX_DISCOVERY_LINE_BYTES;
    const spawnImpl = options?.spawnFn ?? node_child_process_1.spawn;
    const spawnEnv = platform === 'win32' ? { ...env, NoDefaultCurrentDirectoryInExePath: '1' } : { ...env };
    const child = spawnImpl(executable, ['app-server', '--stdio'], {
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
        env: spawnEnv,
    });
    if (!child.stdin || !child.stdout) {
        try {
            child.kill();
        }
        catch {
            // ignore cleanup failure
        }
        throw new Error('Codex CLI app-server failed to open stdio pipes.');
    }
    let closed = false;
    let totalBytes = 0;
    let lineBuffer = Buffer.alloc(0);
    let fatalError;
    let nextId = 1;
    const pending = new Map();
    const failAll = (error) => {
        if (!fatalError)
            fatalError = error;
        for (const waiter of pending.values())
            waiter.reject(error);
        pending.clear();
    };
    const deadlineTimer = setTimeout(() => {
        failAll(new Error(`Codex CLI model discovery timed out after ${Math.ceil(timeoutMs / 1000)} seconds.`));
        try {
            child.kill();
        }
        catch {
            // ignore
        }
    }, timeoutMs);
    deadlineTimer.unref?.();
    const handleLine = (rawLine) => {
        if (rawLine.length > maxLineBytes) {
            failAll(new Error('Codex CLI model discovery returned a line exceeding the 1 MiB limit.'));
            try {
                child.kill();
            }
            catch {
                // ignore
            }
            return;
        }
        const text = rawLine.toString('utf8').replace(/\r$/, '').trim();
        if (!text)
            return;
        let parsed;
        try {
            parsed = JSON.parse(text);
        }
        catch {
            failAll(new Error('Codex CLI model discovery returned malformed JSONL output.'));
            try {
                child.kill();
            }
            catch {
                // ignore
            }
            return;
        }
        if (!isPlainObject(parsed) || typeof parsed.id !== 'number')
            return;
        const waiter = pending.get(parsed.id);
        if (!waiter)
            return;
        pending.delete(parsed.id);
        if (parsed.error !== undefined && parsed.error !== null) {
            const errMsg = isPlainObject(parsed.error) && typeof parsed.error.message === 'string'
                ? stripControlChars(parsed.error.message).slice(0, 240)
                : 'Codex CLI returned an error response.';
            waiter.reject(new Error(errMsg || 'Codex CLI returned an error response.'));
            return;
        }
        waiter.resolve(parsed.result);
    };
    child.stdout.on('data', (chunk) => {
        if (fatalError)
            return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
        totalBytes += buf.length;
        if (totalBytes > maxStdoutBytes) {
            failAll(new Error('Codex CLI model discovery output exceeded the 4 MiB limit.'));
            try {
                child.kill();
            }
            catch {
                // ignore
            }
            return;
        }
        let start = 0;
        while (start < buf.length) {
            const nl = buf.indexOf(0x0a, start);
            if (nl === -1) {
                const tail = buf.subarray(start);
                if (lineBuffer.length + tail.length > maxLineBytes) {
                    failAll(new Error('Codex CLI model discovery returned a line exceeding the 1 MiB limit.'));
                    try {
                        child.kill();
                    }
                    catch {
                        // ignore
                    }
                    return;
                }
                lineBuffer = lineBuffer.length === 0 ? Buffer.from(tail) : Buffer.concat([lineBuffer, tail]);
                break;
            }
            const part = buf.subarray(start, nl);
            const fullLine = lineBuffer.length === 0 ? part : Buffer.concat([lineBuffer, part]);
            lineBuffer = Buffer.alloc(0);
            handleLine(fullLine);
            if (fatalError)
                return;
            start = nl + 1;
        }
    });
    child.stdin.on('error', () => {
        // Broken pipe errors are surfaced via child close/error handling.
    });
    const closePromise = new Promise((resolve) => {
        child.once('close', (code) => {
            closed = true;
            if (lineBuffer.length > 0 && !fatalError) {
                handleLine(lineBuffer);
                lineBuffer = Buffer.alloc(0);
            }
            if (pending.size > 0) {
                failAll(new Error(`Codex CLI app-server exited unexpectedly (code ${code ?? 'unknown'}).`));
            }
            resolve();
        });
    });
    child.once('error', (error) => {
        closed = true;
        failAll(new Error(`Failed to launch Codex CLI: ${stripControlChars(error.message).slice(0, 200)}`));
    });
    const sendMessage = (message) => {
        if (fatalError)
            throw fatalError;
        if (closed)
            throw new Error('Codex CLI app-server is already closed.');
        // Codex app-server --stdio speaks newline-delimited JSON without a "jsonrpc" field.
        child.stdin.write(`${JSON.stringify(message)}\n`, 'utf8');
    };
    const rpcCall = (method, params) => {
        if (fatalError)
            return Promise.reject(fatalError);
        const id = nextId++;
        return new Promise((resolve, reject) => {
            pending.set(id, { resolve, reject });
            try {
                sendMessage({ id, method, params });
            }
            catch (error) {
                pending.delete(id);
                reject(error);
            }
        });
    };
    try {
        await rpcCall('initialize', {
            clientInfo: { name: 'custgrav', version: '2.0.0' },
        });
        sendMessage({ method: 'initialized', params: {} });
        let account;
        try {
            const accountResult = await rpcCall('account/read', {});
            if (isPlainObject(accountResult)) {
                const accountObj = isPlainObject(accountResult.account) ? accountResult.account : undefined;
                if (!accountObj && accountResult.requiresOpenaiAuth === true) {
                    throw new CodexAuthError('Codex CLI is not signed in. Run `codex login` first.');
                }
                if (accountObj) {
                    const email = typeof accountObj.email === 'string' ? stripControlChars(accountObj.email).slice(0, 256) : undefined;
                    const planType = typeof accountObj.planType === 'string'
                        ? stripControlChars(accountObj.planType).slice(0, 64)
                        : typeof accountObj.plan_type === 'string'
                            ? stripControlChars(accountObj.plan_type).slice(0, 64)
                            : undefined;
                    account = {
                        authenticated: true,
                        ...(email ? { email } : {}),
                        ...(planType ? { planType } : {}),
                    };
                }
            }
        }
        catch (error) {
            if (error instanceof CodexAuthError)
                throw error;
            // Older or restricted app-server builds may reject account/read; continue to model/list.
        }
        const models = new Map();
        const seenCursors = new Set();
        let cursor = null;
        for (let page = 0; page < maxPages; page++) {
            const params = { includeHidden: false };
            if (cursor)
                params.cursor = cursor;
            const pageResult = await rpcCall('model/list', params);
            if (!isPlainObject(pageResult))
                break;
            const entries = Array.isArray(pageResult.data)
                ? pageResult.data
                : Array.isArray(pageResult.models)
                    ? pageResult.models
                    : [];
            for (const entry of entries) {
                const mapped = mapDiscoveredEntry(entry);
                if (mapped && !models.has(mapped.id))
                    models.set(mapped.id, mapped);
            }
            const nextCursor = typeof pageResult.nextCursor === 'string' && pageResult.nextCursor
                ? pageResult.nextCursor
                : typeof pageResult.next_cursor === 'string' && pageResult.next_cursor
                    ? pageResult.next_cursor
                    : null;
            if (!nextCursor || seenCursors.has(nextCursor))
                break;
            seenCursors.add(nextCursor);
            cursor = nextCursor;
        }
        return { models: [...models.values()], ...(account ? { account } : {}) };
    }
    finally {
        clearTimeout(deadlineTimer);
        try {
            child.stdin.end();
        }
        catch {
            // ignore
        }
        if (!closed) {
            let timer;
            let hardKill;
            try {
                await Promise.race([
                    closePromise,
                    new Promise((resolve) => {
                        timer = setTimeout(() => {
                            if (closed) {
                                resolve();
                                return;
                            }
                            try {
                                child.kill();
                            }
                            catch {
                                // ignore
                            }
                            hardKill = setTimeout(() => {
                                if (!closed) {
                                    try {
                                        child.kill('SIGKILL');
                                    }
                                    catch {
                                        // ignore
                                    }
                                }
                                resolve();
                            }, 250);
                            hardKill.unref?.();
                        }, eofKillMs);
                        timer.unref?.();
                    }),
                ]);
            }
            finally {
                if (timer)
                    clearTimeout(timer);
                if (hardKill)
                    clearTimeout(hardKill);
            }
        }
    }
}
//# sourceMappingURL=codex-auth.js.map