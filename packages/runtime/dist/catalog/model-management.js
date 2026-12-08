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
exports.parseDiscoveredReasoningMetadata = exports.parseReasoningEffortList = void 0;
exports.checkedUrl = checkedUrl;
exports.requestJson = requestJson;
exports.modelListUrl = modelListUrl;
exports.parseModels = parseModels;
exports.inspectLocalCheckout = inspectLocalCheckout;
exports.createModelManager = createModelManager;
const http = __importStar(require("node:http"));
const https = __importStar(require("node:https"));
const fs = __importStar(require("node:fs"));
const path = __importStar(require("node:path"));
const node_child_process_1 = require("node:child_process");
const model_store_1 = require("../vault/model-store");
const providers_1 = require("./providers");
const google_oauth_1 = require("../fleet/google-oauth");
const google_onboarding_1 = require("../fleet/google-onboarding");
const codex_auth_1 = require("../fleet/codex-auth");
Object.defineProperty(exports, "parseDiscoveredReasoningMetadata", { enumerable: true, get: function () { return codex_auth_1.parseDiscoveredReasoningMetadata; } });
Object.defineProperty(exports, "parseReasoningEffortList", { enumerable: true, get: function () { return codex_auth_1.parseReasoningEffortList; } });
const kernel_1 = require("../kernel/index.js");
const generation_probe_1 = require("../engine/generation-probe");
const model_cache_1 = require("../engine/model-cache");
const schema_validator_1 = require("../vault/schema-validator");
const crypto_store_1 = require("../vault/crypto-store");
const google_accounts_1 = require("../fleet/google-accounts");
function parsePerTokenPriceToPerMillion(raw) {
    const numeric = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw.trim()) : Number.NaN;
    if (!Number.isFinite(numeric) || numeric < 0 || numeric > 1)
        return undefined;
    return Number((numeric * 1000000).toFixed(6));
}
function parseDiscoveredPricing(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return undefined;
    const pricing = raw;
    const input = parsePerTokenPriceToPerMillion(pricing.prompt);
    const output = parsePerTokenPriceToPerMillion(pricing.completion);
    const cacheRead = parsePerTokenPriceToPerMillion(pricing.input_cache_read);
    const cacheWrite = parsePerTokenPriceToPerMillion(pricing.input_cache_write);
    if (input === undefined && output === undefined && cacheRead === undefined && cacheWrite === undefined) {
        return undefined;
    }
    return {
        ...(input !== undefined ? { input } : {}),
        ...(output !== undefined ? { output } : {}),
        ...(cacheRead !== undefined ? { cacheRead } : {}),
        ...(cacheWrite !== undefined ? { cacheWrite } : {}),
        currency: 'USD',
    };
}
function checkedUrl(value) {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        throw new Error('Use an HTTP(S) URL without embedded credentials');
    url.hash = '';
    return url;
}
/** Small bounded requests, no credential forwarding across redirects. */
function requestJson(urlValue, headers = {}, allowUnauthorized = false, method = 'GET', body, timeoutMs = 10000) {
    const url = checkedUrl(urlValue);
    return new Promise((resolve, reject) => {
        let completed = false;
        let timer;
        const finish = (error, value) => {
            if (completed)
                return;
            completed = true;
            clearTimeout(timer);
            if (error)
                reject(error);
            else
                resolve(value);
        };
        const requestHeaders = { Accept: 'application/json', ...headers };
        if (body !== undefined) {
            requestHeaders['Content-Type'] = 'application/json';
            requestHeaders['Content-Length'] = String(Buffer.byteLength(body));
        }
        const req = (url.protocol === 'https:' ? https : http).request(url, {
            method,
            headers: requestHeaders,
            rejectUnauthorized: !allowUnauthorized,
        }, (res) => {
            const chunks = [];
            let size = 0;
            res.on('data', (chunk) => {
                size += chunk.length;
                if (size > 2 * 1024 * 1024) {
                    finish(new Error('Response exceeds 2 MB'));
                    req.destroy();
                    res.destroy();
                }
                else
                    chunks.push(chunk);
            });
            res.on('error', (error) => finish(error));
            res.on('aborted', () => finish(new Error('Server closed the response early')));
            res.on('end', () => {
                const status = res.statusCode || 502;
                const text = Buffer.concat(chunks).toString('utf8');
                try {
                    finish(undefined, { status, data: text ? JSON.parse(text) : {}, headers: res.headers });
                }
                catch {
                    finish(undefined, { status, data: null, headers: res.headers });
                }
            });
        });
        timer = setTimeout(() => {
            finish(new Error(`Connection timed out after ${Math.round(timeoutMs / 1000)} seconds`));
            req.destroy();
        }, timeoutMs);
        req.on('error', (error) => finish(error));
        req.end(body);
    });
}
function statusError(status, workersAi = false) {
    if (workersAi && (status === 401 || status === 403))
        return `Cloudflare authentication failed — check the Account ID and API token's Workers AI Read or Write permission (HTTP ${status}). Use the Workers AI API token template for generation.`;
    if (workersAi && (status === 404 || status === 405))
        return `Cloudflare model catalog is unavailable (HTTP ${status}). Check the account API URL. You can enter a model ID manually; generation was not tested.`;
    const messages = {
        401: 'Authentication rejected — check the API key',
        403: 'Access denied — check provider permissions',
        404: 'Model listing endpoint not found — check the API URL',
        405: 'Provider does not support model listing',
        429: 'Rate limited — check provider quota and retry later',
    };
    return `${messages[status] || 'Provider request failed'} (HTTP ${status})`;
}
function modelListUrl(apiUrl, format, provider) {
    const url = checkedUrl(apiUrl);
    url.search = '';
    const workersPath = (0, providers_1.workersAiAccountPath)(apiUrl, provider);
    if (workersPath) {
        url.pathname = `${workersPath}/models/search`;
        url.searchParams.set('format', 'openrouter');
        url.searchParams.set('task', 'Text Generation');
        url.searchParams.set('per_page', '100');
        url.searchParams.set('page', '1');
        return url.toString();
    }
    if ((0, providers_1.isOpencodeEndpoint)(apiUrl, provider)) {
        const legacy = /^\/zen(?:\/|$)/.test(url.pathname);
        const go = /^\/(?:zen|inference)\/go(?:\/|$)/.test(url.pathname) || provider === 'opencode-go';
        url.pathname = `/${legacy ? 'zen' : 'inference'}${go ? '/go' : ''}/v1/models`;
        return url.toString();
    }
    let pathname = url.pathname.replace(/\/+$/, '');
    pathname = pathname
        .replace(/\/(chat\/completions|completions|responses|messages)$/, '')
        .replace(/\/models(?:\/.*)?$/, '');
    if (provider === 'dashscope') {
        url.pathname = `${pathname.replace(/\/(?:compatible-mode\/)?v1$/, '')}/api/v1/models`;
        url.searchParams.set('capabilities', 'TG');
        url.searchParams.set('page_no', '1');
        url.searchParams.set('page_size', '100');
        return url.toString();
    }
    if (provider === 'fireworks') {
        url.pathname = `${pathname.replace(/\/(?:inference\/)?v1$/, '')}/v1/accounts/fireworks/models`;
        url.searchParams.set('pageSize', '200');
        return url.toString();
    }
    if (format === 'google') {
        if (!/\/v1(?:beta)?$/.test(pathname))
            pathname += '/v1beta';
    }
    else if (!/(?:^|\/)v\d+(?:beta\d*)?(?:\/|$)/.test(pathname))
        pathname += '/v1';
    url.pathname = `${pathname}/models`;
    if (provider === 'siliconflow')
        url.searchParams.set('sub_type', 'chat');
    return url.toString();
}
const OPENAI_NON_CHAT_ID = /^(?:openai\/)?(?:text-embedding-|text-similarity-|text-search-|code-search-|embedding-|dall-e-|gpt-image-|chatgpt-image-|whisper-|tts-|omni-moderation-|text-moderation-|babbage-\d|davinci-\d|sora-|gpt-realtime|gpt-4o-(?:mini-)?(?:transcribe|tts|realtime)|gpt-(?:audio|image))/i;
const positiveLimit = (...values) => values.find((value) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 1000000000);
function parseModels(data, provider) {
    if (!data || typeof data !== 'object')
        throw new Error('Provider did not return a JSON model list');
    const root = data;
    if (provider === 'workers-ai' && root.success === false)
        throw new Error('Cloudflare model catalog request failed — check the Account ID and Workers AI token permissions');
    const nativeWorkers = provider === 'workers-ai' && Array.isArray(root.result);
    const items = nativeWorkers
        ? root.result
        : Array.isArray(data)
            ? data
            : Array.isArray(root.data)
                ? root.data
                : root.models || root.output?.models;
    if (!Array.isArray(items))
        throw new Error('Provider response has no model list');
    const seen = new Set();
    return items
        .filter((item) => item && typeof item === 'object')
        .filter((item) => !nativeWorkers || !item.task?.name || item.task.name === 'Text Generation')
        .filter((item) => provider !== 'together' || item.type === 'chat')
        .filter((item) => provider !== 'fireworks' ||
        (item.supportsServerless !== false &&
            (!item.state || item.state === 'READY') &&
            item.kind !== 'EMBEDDING_MODEL'))
        .filter((item) => !Array.isArray(item.supportedGenerationMethods) ||
        item.supportedGenerationMethods.some((m) => m === 'generateContent' || m === 'streamGenerateContent'))
        .filter((item) => !['embedding', 'embeddings', 'image', 'audio', 'rerank', 'moderation', 'tts', 'whisper', 'video'].includes(String(item.type || '').toLowerCase()))
        .filter((item) => !Array.isArray(item.architecture?.output_modalities) || item.architecture.output_modalities.includes('text'))
        .map((item) => {
        const providerLimits = Array.isArray(item.providers)
            ? item.providers.map((value) => positiveLimit(value?.context_length))
            : [];
        const contextWindow = positiveLimit(item.contextWindow, item.context_window, item.context_length, item.context_size, item.inputTokenLimit, item.max_input_tokens, item.maxInputTokens, item.top_provider?.context_length, item.model_info?.context_window, providerLimits.length && providerLimits.every((value) => typeof value === 'number')
            ? Math.min(...providerLimits)
            : undefined);
        const maxOutputTokens = positiveLimit(item.maxOutputTokens, item.max_output_tokens, item.max_completion_tokens, item.outputTokenLimit, item.top_provider?.max_completion_tokens, item.max_tokens, item.maxTokens);
        const inputModalities = [
            item.input_modalities,
            item.architecture?.input_modalities,
            item.inference_metadata?.request_modality,
        ].find(Array.isArray);
        const supportsVision = typeof item.supportsVision === 'boolean'
            ? item.supportsVision
            : inputModalities?.some((value) => typeof value === 'string' && value.toLowerCase() === 'image');
        const hasPdfModality = inputModalities?.some((value) => {
            if (typeof value !== 'string')
                return false;
            const normalized = value.trim().toLowerCase();
            return normalized === 'pdf' || normalized === 'application/pdf';
        });
        const supportsPdf = typeof item.supportsPdf === 'boolean'
            ? item.supportsPdf
            : typeof item.file_input === 'boolean'
                ? item.file_input
                : hasPdfModality
                    ? true
                    : undefined;
        const id = String(nativeWorkers ? item.name || '' : item.id || item.model || item.name || '').replace(/^models\//, '');
        const thinkingParameters = new Set(['reasoning', 'reasoning_effort', 'include_reasoning', 'thinking']);
        const supportsThinking = item.supportsThinking === false || item.thinking === false || (0, kernel_1.hasNoThinkPrefix)(id)
            ? false
            : item.supportsThinking === true || item.thinking === true
                ? true
                : Array.isArray(item.supported_parameters)
                    ? item.supported_parameters.some((value) => typeof value === 'string' && thinkingParameters.has(value))
                    : undefined;
        const { supportedReasoningEfforts, defaultReasoningEffort } = (0, codex_auth_1.parseDiscoveredReasoningMetadata)(item);
        const pricing = parseDiscoveredPricing(item.pricing);
        return {
            id,
            displayName: String(item.displayName || item.display_name || item.title || item.name || item.id || item.model || ''),
            ...(contextWindow ? { contextWindow } : {}),
            ...(maxOutputTokens ? { maxOutputTokens } : {}),
            ...(supportsVision !== undefined ? { supportsVision } : {}),
            ...(supportsThinking !== undefined ? { supportsThinking } : {}),
            ...(supportedReasoningEfforts ? { supportedReasoningEfforts } : {}),
            ...(defaultReasoningEffort ? { defaultReasoningEffort } : {}),
            ...(supportsPdf !== undefined ? { supportsPdf } : {}),
            ...(pricing ? { pricing } : {}),
        };
    })
        .filter((item) => {
        if (!item.id || seen.has(item.id))
            return false;
        if ((!provider || ['openai', 'custom', 'litellm'].includes(provider)) && OPENAI_NON_CHAT_ID.test(item.id)) {
            return false;
        }
        seen.add(item.id);
        return true;
    });
}
const UPSTREAM_REPO = 'Thanhh2615/CustGrav';
const UPSTREAM_BRANCH = 'main';
const UPSTREAM_COMMIT_API_URL = `https://api.github.com/repos/${UPSTREAM_REPO}/commits/${UPSTREAM_BRANCH}`;
const UPSTREAM_REPO_URL = `https://github.com/${UPSTREAM_REPO}`;
const MANUAL_UPDATE_COMMAND = 'git pull --ff-only && npm run build && custgrav up';
const NPM_UPDATE_COMMAND = 'npm i -g custgrav@latest';
const MANUAL_LOCKFILE_POST_PULL_COMMAND = 'npm ci --ignore-scripts && npm run build && custgrav up';
const INSTALL_METADATA_FILENAME = 'custgrav_install.json';
const MAX_RELEASE_NOTES_CHARS = 600;
const MAX_COMPARE_COMMITS = 8;
const MAX_CMD_ERROR_CHARS = 400;
const GIT_SHA_RE = /^[a-f0-9]{7,40}$/i;
let cachedBuildInfo;
function readBuildInfo() {
    if (cachedBuildInfo)
        return cachedBuildInfo;
    const infoCandidates = [
        path.resolve(__dirname, '..', 'build-info.js'),
        path.resolve(__dirname, '..', '..', 'dist', 'build-info.js'),
    ];
    for (const candidate of infoCandidates) {
        try {
            if (!fs.existsSync(candidate))
                continue;
            const raw = fs.readFileSync(candidate, 'utf8');
            const match = raw.match(/^exports\.BUILD_INFO = Object\.freeze\((\{[^\r\n]*\})\);$/m);
            if (!match?.[1])
                continue;
            const parsed = JSON.parse(match[1]);
            const version = typeof parsed.version === 'string' && parsed.version.trim() ? parsed.version.trim() : '';
            const commit = typeof parsed.commit === 'string' && /^[a-f0-9]{7,40}$/i.test(parsed.commit.trim())
                ? parsed.commit.trim().slice(0, 7).toLowerCase()
                : '';
            const branch = typeof parsed.branch === 'string' && parsed.branch.trim() ? parsed.branch.trim() : UPSTREAM_BRANCH;
            if (version) {
                cachedBuildInfo = { version, commit, branch };
                return cachedBuildInfo;
            }
        }
        catch {
            /* try next fallback */
        }
    }
    const pkgCandidates = [
        path.resolve(__dirname, '..', 'package.json'),
        path.resolve(__dirname, '..', '..', '..', 'package.json'),
        path.resolve(__dirname, '..', '..', '..', '..', 'package.json'),
    ];
    for (const candidate of pkgCandidates) {
        try {
            if (!fs.existsSync(candidate))
                continue;
            const pkg = JSON.parse(fs.readFileSync(candidate, 'utf8'));
            if (typeof pkg.version === 'string' && pkg.version.trim()) {
                cachedBuildInfo = { version: pkg.version.trim(), commit: '', branch: UPSTREAM_BRANCH };
                return cachedBuildInfo;
            }
        }
        catch {
            /* try next fallback */
        }
    }
    cachedBuildInfo = { version: '2.0.5', commit: '', branch: UPSTREAM_BRANCH };
    return cachedBuildInfo;
}
function isCustGravRemoteUrl(rawUrl) {
    const trimmed = rawUrl.trim();
    if (/^git@github\.com:Thanhh2615\/CustGrav(?:\.git)?$/i.test(trimmed))
        return true;
    try {
        const parsed = new URL(trimmed);
        return (parsed.protocol === 'https:' &&
            parsed.hostname.toLowerCase() === 'github.com' &&
            !parsed.port &&
            !parsed.username &&
            !parsed.password &&
            !parsed.search &&
            !parsed.hash &&
            /^\/Thanhh2615\/CustGrav(?:\.git)?$/i.test(parsed.pathname));
    }
    catch {
        return false;
    }
}
function isSafeLocalAbsolutePath(candidate) {
    return (Boolean(candidate) && path.isAbsolute(candidate) && !/[\0\r\n]/.test(candidate) && !/^[\\/]{2}/.test(candidate));
}
function isSymlinkPath(targetPath) {
    try {
        return fs.lstatSync(targetPath).isSymbolicLink();
    }
    catch {
        return false;
    }
}
function isValidCheckoutRoot(candidate) {
    if (!isSafeLocalAbsolutePath(candidate))
        return false;
    try {
        if (isSymlinkPath(candidate))
            return false;
        const binPath = path.join(candidate, 'packages', 'cli', 'bin.mjs');
        const pkgPath = path.join(candidate, 'package.json');
        if (!fs.existsSync(path.join(candidate, '.git')))
            return false;
        if (!fs.existsSync(binPath) || isSymlinkPath(binPath))
            return false;
        if (!fs.existsSync(pkgPath) || isSymlinkPath(pkgPath))
            return false;
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        return pkg?.name === 'custgrav';
    }
    catch {
        return false;
    }
}
function runGitSync(repoRoot, args) {
    try {
        const stdout = (0, node_child_process_1.execFileSync)('git', ['-C', repoRoot, ...args], {
            encoding: 'utf8',
            timeout: 3000,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'ignore'],
        });
        return { ok: true, stdout: stdout.trim() };
    }
    catch {
        return { ok: false, stdout: '' };
    }
}
function execFileAsync(file, args, options) {
    return new Promise((resolve, reject) => {
        (0, node_child_process_1.execFile)(file, args, {
            cwd: options.cwd,
            timeout: options.timeout ?? 30000,
            windowsHide: true,
            encoding: 'utf8',
            maxBuffer: 4 * 1024 * 1024,
            ...(process.platform === 'win32'
                ? { env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' } }
                : {}),
        }, (error, stdout, stderr) => {
            if (error) {
                const rawDetail = (stderr || stdout || error.message || '')
                    .trim()
                    .split(/\r?\n/)
                    .slice(-4)
                    .join(' | ')
                    .replace(/https?:\/\/[^@\s]+@/gi, 'https://***@')
                    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
                    .trim();
                const detail = rawDetail.length > MAX_CMD_ERROR_CHARS
                    ? `${rawDetail.slice(0, MAX_CMD_ERROR_CHARS - 1).trimEnd()}…`
                    : rawDetail;
                reject(new Error(detail || `${file} exited with an error.`));
                return;
            }
            resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
        });
    });
}
function isNonGitCustGravPackageRoot(candidate) {
    try {
        if (!isSafeLocalAbsolutePath(candidate) || isSymlinkPath(candidate))
            return false;
        if (fs.existsSync(path.join(candidate, '.git')))
            return false;
        const pkgPath = path.join(candidate, 'package.json');
        if (!fs.existsSync(pkgPath) || isSymlinkPath(pkgPath))
            return false;
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        return pkg?.name === 'custgrav';
    }
    catch {
        return false;
    }
}
function inspectLocalCheckout(dataDir, hostMode, packageCandidates) {
    const insideAsar = __dirname.toLowerCase().includes('.asar');
    const resolvedHostMode = hostMode ?? (insideAsar ? 'desktop' : 'standalone');
    const directCandidates = packageCandidates ?? [
        path.resolve(__dirname, '..', '..', '..'),
        path.resolve(__dirname, '..', '..', '..', '..'),
    ];
    let repoRoot;
    let resources;
    let installedCommit;
    let installedVersion;
    let npmInstalled = false;
    if (resolvedHostMode === 'standalone' && !insideAsar) {
        repoRoot = directCandidates.find(isValidCheckoutRoot);
    }
    if (!repoRoot) {
        try {
            const metaPath = path.join(dataDir, INSTALL_METADATA_FILENAME);
            if (fs.existsSync(metaPath) && !isSymlinkPath(metaPath)) {
                const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
                if (typeof meta.installedCommit === 'string' && GIT_SHA_RE.test(meta.installedCommit.trim())) {
                    installedCommit = meta.installedCommit.trim().toLowerCase();
                }
                if (typeof meta.installedVersion === 'string' && meta.installedVersion.trim()) {
                    installedVersion = meta.installedVersion.trim();
                }
                if (meta.installKind === 'npm') {
                    npmInstalled = true;
                }
                if (typeof meta.repoRoot === 'string') {
                    if (isValidCheckoutRoot(meta.repoRoot)) {
                        repoRoot = path.resolve(meta.repoRoot);
                    }
                    else if (isNonGitCustGravPackageRoot(meta.repoRoot)) {
                        npmInstalled = true;
                    }
                }
                if (typeof meta.resources === 'string' &&
                    isSafeLocalAbsolutePath(meta.resources) &&
                    !isSymlinkPath(meta.resources) &&
                    fs.existsSync(meta.resources)) {
                    resources = path.resolve(meta.resources);
                }
            }
        }
        catch {
            /* treat missing/corrupt metadata as manual */
        }
    }
    if (!repoRoot && !insideAsar && !directCandidates.some(isValidCheckoutRoot)) {
        npmInstalled = npmInstalled || directCandidates.some(isNonGitCustGravPackageRoot);
    }
    if (!repoRoot) {
        if (npmInstalled) {
            return {
                canAutoUpdate: false,
                mode: 'manual',
                reason: `Installed from npm (no .git checkout detected). Update with "${NPM_UPDATE_COMMAND}".`,
                updateCommand: NPM_UPDATE_COMMAND,
            };
        }
        return {
            canAutoUpdate: false,
            mode: 'manual',
            reason: 'Run "custgrav up" once from your local CustGrav git checkout to enable one-click updates.',
            updateCommand: MANUAL_UPDATE_COMMAND,
        };
    }
    const remote = runGitSync(repoRoot, ['remote', 'get-url', 'origin']);
    if (!remote.ok || !isCustGravRemoteUrl(remote.stdout)) {
        return {
            canAutoUpdate: false,
            mode: 'manual',
            reason: `Git remote origin does not match ${UPSTREAM_REPO}.`,
            updateCommand: MANUAL_UPDATE_COMMAND,
        };
    }
    const branchResult = runGitSync(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const currentBranch = branchResult.ok ? branchResult.stdout : '';
    if (currentBranch !== UPSTREAM_BRANCH) {
        return {
            canAutoUpdate: false,
            mode: 'manual',
            currentBranch: currentBranch || undefined,
            reason: `Checkout is on branch "${currentBranch || 'detached'}" (one-click update only tracks ${UPSTREAM_BRANCH}).`,
            updateCommand: MANUAL_UPDATE_COMMAND,
        };
    }
    const statusResult = runGitSync(repoRoot, ['status', '--porcelain']);
    if (!statusResult.ok) {
        return {
            canAutoUpdate: false,
            mode: 'manual',
            currentBranch,
            reason: 'Could not verify git working tree status.',
            updateCommand: MANUAL_UPDATE_COMMAND,
        };
    }
    if (statusResult.stdout.length > 0) {
        return {
            canAutoUpdate: false,
            mode: 'manual',
            currentBranch,
            reason: 'Local checkout has uncommitted changes. Commit or stash them before updating.',
            updateCommand: MANUAL_UPDATE_COMMAND,
        };
    }
    if (resolvedHostMode === 'desktop') {
        try {
            (0, node_child_process_1.execFileSync)('node', ['--version'], {
                encoding: 'utf8',
                timeout: 3000,
                windowsHide: true,
                stdio: ['ignore', 'ignore', 'ignore'],
            });
        }
        catch {
            return {
                canAutoUpdate: false,
                mode: 'manual',
                currentBranch,
                reason: 'Node.js is not available on PATH to rebuild and re-patch Antigravity.',
                updateCommand: MANUAL_UPDATE_COMMAND,
            };
        }
        if (!resources && typeof process.resourcesPath === 'string' && fs.existsSync(process.resourcesPath)) {
            resources = process.resourcesPath;
        }
    }
    return {
        canAutoUpdate: true,
        mode: resolvedHostMode === 'desktop' ? 'desktop-staged' : 'standalone-reload',
        repoRoot,
        ...(resources ? { resources } : {}),
        currentBranch,
        ...(installedCommit ? { installedCommit } : {}),
        ...(installedVersion ? { installedVersion } : {}),
        updateCommand: MANUAL_UPDATE_COMMAND,
    };
}
function isAllowedUpstreamUrl(rawUrl) {
    try {
        const url = checkedUrl(rawUrl);
        const allowedPrefix = `/${UPSTREAM_REPO}`.toLowerCase();
        const pathname = url.pathname.toLowerCase();
        if (url.origin !== 'https://github.com' ||
            (pathname !== allowedPrefix && !pathname.startsWith(`${allowedPrefix}/`))) {
            return null;
        }
        return url;
    }
    catch {
        return null;
    }
}
function createModelManager(directory, codec, openExternal, overrides = {}) {
    const buildInfo = readBuildInfo();
    const dependencies = {
        loginGoogleAccount: google_oauth_1.loginGoogleAccount,
        refreshGoogleAccount: google_accounts_1.refreshGoogleAccount,
        fetchGoogleQuota: google_accounts_1.fetchGoogleQuota,
        prepareGoogleAccount: google_onboarding_1.prepareGoogleAccount,
        discoverCodexCliModels: codex_auth_1.discoverCodexCliModels,
        now: Date.now,
        upstreamCommitUrl: UPSTREAM_COMMIT_API_URL,
        upstreamCompareUrl: '',
        upstreamBaseCommit: buildInfo.commit,
        inspectAutoUpdate: () => inspectLocalCheckout(directory, overrides.hostMode),
        runCommand: execFileAsync,
        ...overrides,
    };
    let updateInProgress = false;
    let lastFailedBuildCommit = '';
    let lastFailedBuildRequiresCi = false;
    let lastGatewayEtag;
    let lastGatewayEtagUrl;
    let lastGatewaySyncAt = 0;
    let inFlightGatewaySync;
    const pending = new Map();
    let loginController;
    function pendingAccount(id) {
        for (const [key, value] of pending)
            if (value.expiresAt <= dependencies.now())
                pending.delete(key);
        return pending.get(id)?.account;
    }
    const store = new model_store_1.ModelStore(path.join(directory, 'custom_models.json'), codec, (id) => {
        const account = pendingAccount(id);
        return account ? { ...account } : undefined;
    });
    function persistGoogleAccount(modelName, account, previous, includePreparation = false, requireUnchangedCredentials = includePreparation) {
        const raw = store.read().find((item) => item.name === modelName);
        if (!raw || !Array.isArray(raw.googleAccounts))
            return false;
        const stored = raw.googleAccounts.find((item) => item.id === account.id);
        if (!stored)
            return false;
        if (previous) {
            const secret = (value) => raw.encryptedGoogleAccounts ? (0, model_store_1.decodeSecret)(value, codec) : value || '';
            if (stored.clientId !== previous.clientId ||
                (secret(stored.refreshToken) || secret(stored.accessToken)) !==
                    (previous.refreshToken || previous.accessToken || ''))
                return false;
            if (includePreparation &&
                ['project', 'cloudCodeEndpoint', 'authMode'].some((field) => stored[field] !== previous[field]))
                return false;
            if (requireUnchangedCredentials &&
                ['accessToken', 'refreshToken', 'clientSecret'].some((field) => secret(stored[field]) !== (previous[field] || '')))
                return false;
        }
        const model = (0, model_store_1.redactModel)(raw);
        if (!Array.isArray(model.googleAccounts))
            return false;
        const index = model.googleAccounts.findIndex((item) => item.id === account.id);
        if (index < 0)
            return false; // Account or model removed while a request was in flight.
        model.googleAccounts[index] = {
            ...model.googleAccounts[index],
            accessToken: account.accessToken,
            refreshToken: account.refreshToken,
            expiresAt: account.expiresAt,
            ...(includePreparation
                ? { project: account.project, cloudCodeEndpoint: account.cloudCodeEndpoint, authMode: account.authMode }
                : {}),
        };
        store.save(model);
        return true;
    }
    (0, google_accounts_1.configureGoogleAccountPersistence)((modelName, account, previous) => {
        persistGoogleAccount(modelName, account, previous);
    });
    function resetChangedGoogleAccounts(modelName, previous) {
        const current = store.read().find((saved) => saved.name === modelName);
        for (const account of Array.isArray(current?.googleAccounts) ? current.googleAccounts : []) {
            const old = (Array.isArray(previous?.googleAccounts) ? previous.googleAccounts : []).find((value) => value.id === account.id);
            if (!old)
                continue;
            const secretChanged = ['accessToken', 'refreshToken', 'clientSecret'].some((field) => (current?.encryptedGoogleAccounts ? (0, model_store_1.decodeSecret)(account[field], codec) : account[field] || '') !==
                (previous?.encryptedGoogleAccounts ? (0, model_store_1.decodeSecret)(old[field], codec) : old[field] || ''));
            if (secretChanged ||
                ['clientId', 'project', 'authMode', 'cloudCodeEndpoint'].some((field) => old[field] !== account[field])) {
                (0, google_accounts_1.resetGoogleAccountState)(account.id);
            }
        }
        return { success: true };
    }
    function saveModel(model) {
        const previous = store.read().find((saved) => saved.name === (model.originalName || model.name));
        store.save(model);
        return resetChangedGoogleAccounts(model.name, previous);
    }
    async function saveModelAsync(model) {
        const previous = store.read().find((saved) => saved.name === (model.originalName || model.name));
        await store.saveAsync(model);
        return resetChangedGoogleAccounts(model.name, previous);
    }
    function buildEffortVariants(name) {
        const source = store.list().find((model) => model.name === name);
        if (!source)
            throw new Error('Original model no longer exists');
        if (source.supportsThinking === false)
            throw new Error('This model is configured without reasoning support');
        const names = new Set(store.list().map((model) => model.name));
        const format = (0, providers_1.resolveApiFormat)(source.provider, (0, providers_1.isApiFormat)(source.apiFormat) ? source.apiFormat : undefined);
        const declared = Array.isArray(source.supportedReasoningEfforts)
            ? source.supportedReasoningEfforts.filter((effort) => typeof effort === 'string')
            : undefined;
        let efforts = ['low', 'medium', 'high'];
        if (declared) {
            efforts = declared.filter((effort) => effort !== 'none');
            if (efforts.length === 0)
                throw new Error('This model does not declare any enabled reasoning effort. Add at least one supported level other than none before creating variants.');
        }
        const EFFORT_BUDGETS = {
            minimal: 1024,
            low: 1024,
            medium: 4096,
            high: 8192,
            xhigh: 16384,
            max: 32768,
            ultra: 32768,
        };
        return efforts.map((effort) => {
            let target = `${name}-${effort}`;
            let suffix = 2;
            while (names.has(target))
                target = `${name}-${effort}-${suffix++}`;
            names.add(target);
            const copy = {
                ...source,
                name: target,
                copyFrom: name,
                displayName: `${source.displayName || source.externalModelName || source.name} (${effort})`,
                reasoningEffort: !declared || declared.includes(effort) ? effort : undefined,
            };
            if (format !== 'openai' && format !== 'openai-responses') {
                const budget = EFFORT_BUDGETS[effort] ?? 4096;
                const fallbackMaxOutput = source.contextWindow
                    ? Math.max(1, Math.min(16384, Math.floor(Number(source.contextWindow) / 2)))
                    : 16384;
                copy.thinkingBudget = budget;
                copy.maxOutputTokens = Math.max(Number(source.maxOutputTokens) || fallbackMaxOutput, budget + 1024);
                if (source.contextWindow && Number(source.contextWindow) <= Number(copy.maxOutputTokens))
                    throw new Error('The configured context window is too small for these thinking budgets. Adjust the model limits first.');
            }
            else {
                delete copy.thinkingBudget;
            }
            const validation = (0, schema_validator_1.validateCustomModel)(copy);
            if (!validation.valid)
                throw new Error(validation.error);
            return copy;
        });
    }
    function resolveGoogleAccount(input) {
        const savedModel = input.modelName ? store.read().find((item) => item.name === input.modelName) : undefined;
        const id = input.accountId || input.account?.id;
        const saved = Array.isArray(savedModel?.googleAccounts)
            ? savedModel.googleAccounts.find((item) => item.id === id)
            : undefined;
        const temporary = id ? pendingAccount(id) : undefined;
        const account = { ...(saved || temporary || {}), ...(input.account || {}) };
        if (!account.id)
            throw new Error('Select a Google account first');
        for (const field of ['accessToken', 'refreshToken', 'clientSecret']) {
            const supplied = input.account?.[field];
            if (supplied && !(0, model_store_1.isMaskedSecret)(supplied) && supplied !== saved?.[field]) {
                if ((0, model_store_1.hasEncryptedSecretPrefix)(supplied))
                    throw new Error('Enter fresh Google credentials instead of a machine-encrypted value');
                account[field] = supplied;
            }
            else if (saved?.[field])
                account[field] = savedModel?.encryptedGoogleAccounts ? (0, model_store_1.decodeSecret)(saved[field], codec) : saved[field];
            else
                account[field] = temporary?.[field];
        }
        return account;
    }
    function maskedGoogleAccount(account) {
        const masked = (0, model_store_1.redactModel)({
            name: '',
            provider: '',
            apiUrl: '',
            externalModelName: '',
            googleAccounts: [account],
        });
        return masked.googleAccounts[0];
    }
    function rememberGoogleAccount(account) {
        pendingAccount(account.id);
        if (!pending.has(account.id) && pending.size >= 20)
            pending.delete(pending.keys().next().value);
        pending.set(account.id, { account, expiresAt: dependencies.now() + 10 * 60 * 1000 });
    }
    function googleModels() {
        return store.list().filter((model) => model.provider === 'google-cloudcode');
    }
    function updateGoogleModels(models, ids) {
        if (!models.length)
            throw new Error('No saved Google model contains this account. Reload the account list.');
        // ModelStore validates every entry before one atomic write; masked unrelated
        // credentials are preserved and partial updates cannot split a shared pool.
        store.import(models);
        for (const id of new Set(ids))
            (0, google_accounts_1.resetGoogleAccountState)(id);
        return { success: true, count: models.length };
    }
    const gatewayFile = path.join(directory, 'gateway_connection.json');
    function gatewayRaw() {
        try {
            return JSON.parse(fs.readFileSync(gatewayFile, 'utf8'));
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return { url: 'http://127.0.0.1:51000', dashboardUrl: 'http://127.0.0.1:51001', token: '' };
            throw error;
        }
    }
    function assertNoEncryptedGoogleAccountSecrets(accounts) {
        if (!Array.isArray(accounts))
            return;
        for (const entry of accounts) {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry))
                continue;
            const record = entry;
            for (const field of ['accessToken', 'refreshToken', 'clientSecret']) {
                if ((0, model_store_1.hasEncryptedSecretPrefix)(record[field])) {
                    throw new Error('Enter fresh Google credentials instead of a machine-encrypted value');
                }
            }
        }
    }
    function resolveGateway(input) {
        if (input && (0, model_store_1.hasEncryptedSecretPrefix)(input.token)) {
            throw new Error('Machine-encrypted gateway tokens cannot be supplied directly. Enter a fresh token.');
        }
        const previous = gatewayRaw();
        const connection = input ? { ...previous, ...input } : previous;
        connection.url = checkedUrl(connection.url).toString().replace(/\/$/, '');
        if (input &&
            checkedUrl(connection.url).origin !== checkedUrl(previous.url).origin &&
            (!input.token || (0, model_store_1.isMaskedSecret)(input.token))) {
            throw new Error('Enter the token for the new gateway address');
        }
        if (connection.dashboardUrl)
            connection.dashboardUrl = checkedUrl(connection.dashboardUrl).toString();
        const nextAutoSync = typeof input?.autoSync === 'boolean'
            ? input.autoSync
            : typeof previous.autoSync === 'boolean'
                ? previous.autoSync
                : undefined;
        if (nextAutoSync !== undefined)
            connection.autoSync = nextAutoSync;
        else
            delete connection.autoSync;
        const useStoredToken = !input || input.token === undefined || (0, model_store_1.isMaskedSecret)(input.token);
        connection.token = useStoredToken
            ? (0, model_store_1.decodeSecret)(previous.token, codec)
            : input.token === 'none'
                ? ''
                : String(input.token || '');
        if (!connection.token)
            throw new Error('Gateway access token is required. Run gateway setup to obtain it.');
        return connection;
    }
    function resolveProbe(input) {
        if ((0, model_store_1.hasEncryptedSecretPrefix)(input.apiKey)) {
            throw new Error('Machine-encrypted API keys cannot be supplied directly. Enter a fresh key.');
        }
        if (input.customHeaders && typeof input.customHeaders === 'object') {
            for (const [key, value] of Object.entries(input.customHeaders)) {
                if ((0, model_store_1.hasEncryptedSecretPrefix)(value)) {
                    throw new Error(`Header ${key} contains a machine-encrypted value. Enter a fresh value.`);
                }
            }
        }
        assertNoEncryptedGoogleAccountSecrets(input.googleAccounts);
        const stored = input.name ? store.read().find((model) => model.name === input.name) : undefined;
        const model = { ...(stored || {}), ...input };
        const { authModeChanged, nextAuthMode } = (0, model_store_1.validateCredentialTransition)({
            next: {
                ...model,
                googleAccounts: Array.isArray(model.googleAccounts) ? model.googleAccounts : undefined,
            },
            existing: stored
                ? {
                    ...stored,
                    googleAccounts: Array.isArray(stored.googleAccounts) ? stored.googleAccounts : undefined,
                }
                : undefined,
            originChanged: stored ? checkedUrl(stored.apiUrl).origin !== checkedUrl(model.apiUrl).origin : false,
            suppliedApiKey: input.apiKey,
            suppliedCustomHeaders: input.customHeaders,
            suppliedGoogleAccounts: Array.isArray(input.googleAccounts) ? input.googleAccounts : undefined,
            treatExistingKeyEchoAsMasked: true,
        });
        if (authModeChanged && nextAuthMode === 'codex-local' && (input.apiKey === undefined || input.apiKey === 'none')) {
            model.apiKey = '';
        }
        else if ((0, model_store_1.isMaskedSecret)(input.apiKey) || input.apiKey === undefined) {
            if ((0, model_store_1.isMaskedSecret)(input.apiKey) && !stored?.apiKey)
                throw new Error('Enter an API key or select a saved model');
            model.apiKey = (0, model_store_1.decodeSecret)(stored?.apiKey, codec);
        }
        else {
            model.apiKey = input.apiKey === 'none' ? '' : input.apiKey;
        }
        const savedHeaders = (stored?.customHeaders || {});
        model.customHeaders = Object.fromEntries(Object.entries(model.customHeaders || {}).map(([key, value]) => {
            const callerSupplied = input.customHeaders !== undefined && Object.prototype.hasOwnProperty.call(input.customHeaders, key);
            const useSaved = !callerSupplied || (0, model_store_1.isMaskedSecret)(value);
            const resolved = useSaved ? savedHeaders[key] : value;
            if (!resolved || (0, model_store_1.isMaskedSecret)(resolved))
                throw new Error(`Enter a value for header ${key}`);
            return [key, useSaved && stored?.encryptedHeaders ? (0, model_store_1.decodeSecret)(resolved, codec) : resolved];
        }));
        return model;
    }
    async function discoverModels(input) {
        if (input.provider === 'google-cloudcode') {
            assertNoEncryptedGoogleAccountSecrets(input.googleAccounts);
            const saved = input.name ? store.read().find((model) => model.name === input.name) : undefined;
            const accounts = input.googleAccounts || saved?.googleAccounts;
            if (saved) {
                const effectiveApiUrl = input.apiUrl || saved.apiUrl;
                const originChanged = Boolean(input.apiUrl) && checkedUrl(saved.apiUrl).origin !== checkedUrl(effectiveApiUrl).origin;
                (0, model_store_1.validateCredentialTransition)({
                    next: {
                        provider: input.provider,
                        apiUrl: effectiveApiUrl,
                        apiKey: input.apiKey,
                        googleAccounts: Array.isArray(accounts) ? accounts : undefined,
                    },
                    existing: {
                        ...saved,
                        googleAccounts: Array.isArray(saved.googleAccounts) ? saved.googleAccounts : undefined,
                    },
                    originChanged,
                    suppliedApiKey: input.apiKey,
                    suppliedGoogleAccounts: Array.isArray(input.googleAccounts) ? input.googleAccounts : undefined,
                    treatExistingKeyEchoAsMasked: true,
                });
            }
            const selected = accounts?.find((account) => account.enabled !== false);
            if (!selected)
                throw new Error('Add or enable a Google account before discovering models');
            const previous = resolveGoogleAccount({ modelName: input.name, account: selected });
            const requestedProject = input.googleProject !== undefined ? input.googleProject : saved?.googleProject;
            previous.project || (previous.project = requestedProject);
            const account = await dependencies.refreshGoogleAccount(previous);
            // Persist refreshed tokens only if their source credentials are still current.
            if (input.name)
                persistGoogleAccount(input.name, account, previous);
            else if (pending.has(account.id))
                pending.set(account.id, { account, expiresAt: dependencies.now() + 10 * 60 * 1000 });
            return { success: true, models: await (0, google_accounts_1.fetchGoogleModels)(account, input.apiUrl), status: 200 };
        }
        const saved = input.name ? store.read().find((model) => model.name === input.name) : undefined;
        const effectiveAuthMode = input.authMode ?? saved?.authMode;
        if ((0, codex_auth_1.isCodexLocalModel)({ provider: input.provider, authMode: effectiveAuthMode })) {
            const discovered = await dependencies.discoverCodexCliModels();
            return { success: true, models: discovered.models, status: 200 };
        }
        const model = resolveProbe(input);
        const workersAi = !!(0, providers_1.workersAiAccountPath)(model.apiUrl, model.provider);
        const format = (0, providers_1.resolveApiFormat)(model.provider, model.apiFormat);
        if (workersAi && format !== 'openai')
            throw new Error('Cloudflare Workers AI requires the OpenAI compatible API format');
        const authenticationHeaders = Object.fromEntries(Object.entries(model.customHeaders || {}).map(([key, value]) => [
            key.toLowerCase(),
            typeof value === 'string' ? value.trim() : '',
        ]));
        if (workersAi &&
            (!model.apiKey || model.apiKey === 'none') &&
            !authenticationHeaders.authorization &&
            !(authenticationHeaders['x-auth-key'] && authenticationHeaders['x-auth-email']))
            throw new Error('Enter a Cloudflare Workers AI API token or authentication headers');
        const headers = {};
        if ((0, providers_1.isOpencodeEndpoint)(model.apiUrl, model.provider)) {
            if (model.apiKey && model.apiKey !== 'none')
                headers.Authorization = `Bearer ${model.apiKey}`;
            headers['User-Agent'] = providers_1.OPENCODE_USER_AGENT;
        }
        else if (model.provider === 'fireworks') {
            if (model.apiKey)
                headers.Authorization = `Bearer ${model.apiKey}`;
        }
        else if (format === 'anthropic') {
            headers['anthropic-version'] = '2023-06-01';
            if (model.apiKey)
                headers['x-api-key'] = model.apiKey;
        }
        else if (format === 'google') {
            if (model.apiKey)
                headers['x-goog-api-key'] = model.apiKey;
        }
        else if (model.apiKey && (!workersAi || model.apiKey !== 'none'))
            headers.Authorization = `Bearer ${model.apiKey}`;
        for (const [key, value] of Object.entries(model.customHeaders || {})) {
            if (/^(host|content-length|connection|transfer-encoding)$/i.test(key))
                throw new Error('Reserved HTTP header');
            http.validateHeaderName(key);
            http.validateHeaderValue(key, value);
            headers[key] = value;
        }
        const listUrl = new URL(modelListUrl(model.apiUrl, format, model.provider));
        const models = new Map();
        const cursors = new Set();
        const workersPages = new Set();
        const deadline = Date.now() + 30000;
        let received = 0;
        for (let page = 1; page <= 50; page++) {
            if (Date.now() >= deadline)
                throw new Error('Model discovery exceeded its 30-second time budget');
            const response = await requestJson(listUrl.toString(), headers, model.allowUnauthorized);
            if (response.status < 200 || response.status >= 300)
                throw Object.assign(new Error(statusError(response.status, workersAi)), { status: response.status });
            for (const found of parseModels(response.data, workersAi ? 'workers-ai' : model.provider))
                models.set(found.id, found);
            if (models.size > 10000)
                throw new Error('Model catalog exceeds 10000 entries');
            const data = response.data;
            if (workersAi) {
                const catalog = response.data;
                const items = catalog.result || catalog.data;
                const info = catalog.result_info;
                if (info &&
                    Object.values(info).some((value) => typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0))
                    throw new Error('Cloudflare returned invalid model pagination');
                if (info?.page !== undefined && info.page !== page)
                    throw new Error('Cloudflare returned an unexpected model page');
                const signature = JSON.stringify(items);
                if (items.length && workersPages.has(signature))
                    throw new Error('Cloudflare repeated a model catalog page');
                workersPages.add(signature);
                received += items.length;
                if (received > 10000)
                    throw new Error('Model catalog exceeds 10000 entries');
                const hasMore = info?.total_count !== undefined
                    ? received < info.total_count
                    : info?.total_pages !== undefined
                        ? page < info.total_pages
                        : items.length >= (info?.per_page || 100);
                if (hasMore) {
                    if (!items.length)
                        throw new Error('Cloudflare returned an incomplete model catalog');
                    listUrl.searchParams.set('page', String(page + 1));
                    continue;
                }
            }
            else if (model.provider === 'dashscope' && Array.isArray(data.output?.models)) {
                received += data.output.models.length;
                const total = data.output.total;
                if (typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 && received < total) {
                    if (!data.output.models.length)
                        throw new Error('Provider returned an incomplete model catalog');
                    listUrl.searchParams.set('page_no', String(page + 1));
                    continue;
                }
                if (total === undefined && data.output.models.length === 100) {
                    listUrl.searchParams.set('page_no', String(page + 1));
                    continue;
                }
            }
            else if (format === 'anthropic' && response.data.has_more === true) {
                const anthropicCatalog = response.data;
                const items = Array.isArray(anthropicCatalog.data) ? anthropicCatalog.data : [];
                const lastItem = items[items.length - 1];
                const token = typeof anthropicCatalog.last_id === 'string' && anthropicCatalog.last_id
                    ? anthropicCatalog.last_id
                    : typeof lastItem?.id === 'string' && lastItem.id
                        ? lastItem.id
                        : '';
                if (!token || token.length > 4096 || cursors.has(token)) {
                    throw new Error('Provider returned an invalid model page token');
                }
                cursors.add(token);
                listUrl.searchParams.set('after_id', token);
                continue;
            }
            else if ((model.provider === 'fireworks' || format === 'google') && data.nextPageToken) {
                const token = data.nextPageToken;
                if (typeof token !== 'string' || token.length > 4096 || cursors.has(token))
                    throw new Error('Provider returned an invalid model page token');
                cursors.add(token);
                listUrl.searchParams.set('pageToken', token);
                continue;
            }
            if (model.provider === 'ollama' && models.size > 0) {
                await enrichOllamaModels(listUrl, models, headers, model.allowUnauthorized, deadline);
            }
            return { success: true, models: [...models.values()], status: response.status };
        }
        throw new Error('Model discovery exceeded the maximum number of pages');
    }
    async function enrichOllamaModels(listUrl, models, headers, allowUnauthorized, deadline) {
        const showUrl = new URL(listUrl.toString());
        showUrl.search = '';
        showUrl.pathname = `${showUrl.pathname.replace(/\/(?:v\d+(?:beta\d*)?\/)?models$/, '')}/api/show`;
        const entries = [...models.values()].slice(0, 100);
        let cursor = 0;
        const worker = async () => {
            while (cursor < entries.length && Date.now() < deadline) {
                const current = entries[cursor++];
                try {
                    const remaining = Math.min(3000, deadline - Date.now());
                    if (remaining <= 0)
                        break;
                    const res = await requestJson(showUrl.toString(), headers, allowUnauthorized, 'POST', JSON.stringify({ model: current.id }), remaining);
                    if (res.status !== 200 || !res.data || typeof res.data !== 'object' || Array.isArray(res.data))
                        continue;
                    const show = res.data;
                    if (Array.isArray(show.capabilities)) {
                        const caps = show.capabilities.filter((c) => typeof c === 'string');
                        if (caps.includes('embedding') && !caps.includes('completion')) {
                            models.delete(current.id);
                            continue;
                        }
                        if (caps.length > 0) {
                            if (current.supportsVision === undefined)
                                current.supportsVision = caps.includes('vision');
                            if (current.supportsThinking === undefined)
                                current.supportsThinking = caps.includes('thinking');
                        }
                    }
                    else if (current.supportsVision === undefined &&
                        Array.isArray(show.details?.families) &&
                        show.details.families.some((f) => typeof f === 'string' && /^(?:clip|mllama)$/i.test(f))) {
                        current.supportsVision = true;
                    }
                    if (current.contextWindow === undefined) {
                        let ctx;
                        if (show.model_info && typeof show.model_info === 'object' && !Array.isArray(show.model_info)) {
                            const arch = typeof show.model_info['general.architecture'] === 'string'
                                ? show.model_info['general.architecture']
                                : undefined;
                            ctx = positiveLimit(arch ? show.model_info[`${arch}.context_length`] : undefined, ...Object.entries(show.model_info)
                                .filter(([key]) => key === 'context_length' || key.endsWith('.context_length'))
                                .map(([, val]) => val));
                        }
                        if (!ctx && typeof show.parameters === 'string') {
                            const match = show.parameters.match(/^\s*num_ctx\s+(\d+)\b/m);
                            if (match)
                                ctx = positiveLimit(Number(match[1]));
                        }
                        if (ctx)
                            current.contextWindow = ctx;
                    }
                }
                catch {
                    // Best-effort metadata enrichment; keep base /v1/models discovery intact on failure.
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(4, entries.length) }, () => worker()));
    }
    async function gatewayModels(input, options) {
        const connection = resolveGateway(input);
        const headers = { Authorization: `Bearer ${connection.token}` };
        if (options?.ifNoneMatch)
            headers['If-None-Match'] = options.ifNoneMatch;
        const response = await requestJson(`${connection.url}/models`, headers, false, 'GET', undefined, options?.timeoutMs ?? 10000);
        const rawEtag = response.headers?.etag;
        const etag = typeof rawEtag === 'string' && rawEtag.trim() ? rawEtag.trim() : undefined;
        if (response.status === 304) {
            return { connection, notModified: true, etag, models: [] };
        }
        if (response.status !== 200)
            throw new Error(statusError(response.status));
        const payload = response.data;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !Array.isArray(payload.models)) {
            throw new Error('Invalid gateway models response');
        }
        return { connection, notModified: false, etag, models: parseModels(payload) };
    }
    function buildIncomingGatewayModels(models, connection) {
        return models.map((model) => {
            const validDefaultEffort = model.defaultReasoningEffort &&
                (!model.supportedReasoningEfforts || model.supportedReasoningEfforts.includes(model.defaultReasoningEffort))
                ? model.defaultReasoningEffort
                : undefined;
            return {
                name: `models/gateway-${model.id}`,
                externalModelName: model.id,
                displayName: `${model.displayName} (Gateway)`,
                provider: 'google',
                apiFormat: 'google',
                gateway: true,
                contextWindow: model.contextWindow ?? 128000,
                supportsVision: model.supportsVision ?? false,
                supportsThinking: model.supportsThinking ?? model.supportedReasoningEfforts?.some((effort) => effort !== 'none') ?? false,
                ...(model.supportsPdf !== undefined ? { supportsPdf: model.supportsPdf } : {}),
                ...(model.supportedReasoningEfforts ? { supportedReasoningEfforts: model.supportedReasoningEfforts } : {}),
                ...(validDefaultEffort ? { defaultReasoningEffort: validDefaultEffort } : {}),
                ...(model.maxOutputTokens ? { maxOutputTokens: model.maxOutputTokens } : {}),
                apiUrl: `${connection.url}/v1beta`,
                apiKey: connection.token,
                enabled: true,
            };
        });
    }
    async function refreshModelMetadata(modelName, externalModelNameOverride) {
        const normalizedName = typeof modelName === 'string' ? modelName.trim() : '';
        if (!normalizedName)
            throw new Error('Invalid model name');
        const saved = store.read().find((model) => model.name === normalizedName);
        if (!saved)
            throw new Error('Original model no longer exists');
        const targetId = (externalModelNameOverride ?? saved.externalModelName ?? '').trim().replace(/^models\//, '');
        if (!targetId)
            throw new Error('Model has no provider model ID configured');
        const discovered = await discoverModels({
            name: saved.name,
            provider: saved.provider,
            apiUrl: saved.apiUrl,
            apiFormat: (0, providers_1.isApiFormat)(saved.apiFormat) ? saved.apiFormat : undefined,
            authMode: saved.authMode,
            rawUrl: typeof saved.rawUrl === 'boolean' ? saved.rawUrl : undefined,
            allowUnauthorized: typeof saved.allowUnauthorized === 'boolean' ? saved.allowUnauthorized : undefined,
            googleAccounts: Array.isArray(saved.googleAccounts) ? saved.googleAccounts : undefined,
            googleProject: typeof saved.googleProject === 'string' ? saved.googleProject : undefined,
        });
        const stripModelsPrefix = (value) => value.trim().replace(/^models\//, '');
        const lowerTarget = targetId.toLowerCase();
        const discoveredModels = discovered.models;
        const matched = discoveredModels.find((item) => stripModelsPrefix(item.id) === targetId) ??
            discoveredModels.find((item) => stripModelsPrefix(item.id).toLowerCase() === lowerTarget);
        if (!matched) {
            return {
                success: true,
                found: false,
                modelName: saved.name,
                externalModelName: targetId,
            };
        }
        return {
            success: true,
            found: true,
            modelName: saved.name,
            externalModelName: matched.id,
            ...(matched.supportsThinking !== undefined ? { supportsThinking: matched.supportsThinking } : {}),
            ...(matched.supportedReasoningEfforts ? { supportedReasoningEfforts: matched.supportedReasoningEfforts } : {}),
            ...(matched.defaultReasoningEffort ? { defaultReasoningEffort: matched.defaultReasoningEffort } : {}),
            ...(matched.supportsVision !== undefined ? { supportsVision: matched.supportsVision } : {}),
            ...(matched.supportsPdf !== undefined ? { supportsPdf: matched.supportsPdf } : {}),
            ...(matched.contextWindow !== undefined ? { contextWindow: matched.contextWindow } : {}),
            ...(matched.maxOutputTokens !== undefined ? { maxOutputTokens: matched.maxOutputTokens } : {}),
        };
    }
    return {
        store,
        saveModel,
        saveModelAsync,
        async deleteModelAsync(name) {
            await store.deleteAsync(name);
            return { success: true };
        },
        async importModelsAsync(payload) {
            return { success: true, count: await store.importAsync(payload) };
        },
        async setReasoningEffortAsync(target, effort) {
            await store.setReasoningEffortAsync(target, effort);
            return { success: true };
        },
        syncCatalog: () => {
            try {
                (0, model_store_1.syncCustomModelCatalogFromDisk)(directory);
            }
            catch {
                // Best-effort catalog manifest sync on startup.
            }
        },
        presets: () => providers_1.PROVIDERS,
        discoverModels,
        refreshModelMetadata,
        refreshModelMetadataAsync: refreshModelMetadata,
        createEffortVariants(name) {
            const copies = buildEffortVariants(name);
            for (const copy of copies)
                store.save(copy);
            return { success: true, count: copies.length };
        },
        async createEffortVariantsAsync(name) {
            const copies = buildEffortVariants(name);
            for (const copy of copies)
                await store.saveAsync(copy);
            return { success: true, count: copies.length };
        },
        async googleLogin(options) {
            if (loginController)
                throw new Error('A Google login is already in progress');
            const controller = new AbortController();
            loginController = controller;
            try {
                let account = await dependencies.loginGoogleAccount({
                    authMode: options.authMode,
                    clientId: options.clientId,
                    clientSecret: options.clientSecret,
                    label: options.label,
                    signal: controller.signal,
                }, openExternal);
                if (controller.signal.aborted)
                    throw new Error('Google login cancelled');
                if (options.authMode === 'antigravity')
                    account = await dependencies.prepareGoogleAccount({ ...account, authMode: 'antigravity' }, { signal: controller.signal, allowOnboard: true });
                if (controller.signal.aborted)
                    throw new Error('Google login cancelled');
                rememberGoogleAccount(account);
                return { success: true, account: maskedGoogleAccount(account) };
            }
            finally {
                if (loginController === controller)
                    loginController = undefined;
            }
        },
        googleLoginCancel() {
            loginController?.abort();
            return { success: true };
        },
        googlePoolStatus() {
            return { success: true, accounts: (0, google_accounts_1.getGooglePoolStatus)() };
        },
        getCredentialDiagnostics() {
            const reasons = new Map();
            const recordReason = (modelName, reason) => {
                if (reasons.get(modelName) !== 'SAFE_STORAGE_UNAVAILABLE') {
                    reasons.set(modelName, reason);
                }
            };
            const inspectSecret = (modelName, raw, isEncrypted) => {
                if (typeof raw !== 'string' || !raw || raw === 'none')
                    return;
                if (!isEncrypted && !/^(enc:|fallback:|local-gcm:)/.test(raw))
                    return;
                let decoded;
                try {
                    decoded = codec.decryptString(raw);
                }
                catch {
                    recordReason(modelName, 'DECRYPTION_FAILED');
                    return;
                }
                if (!/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(decoded || ''))
                    return;
                const reason = decoded === 'DECRYPTION_FAILED_STORAGE_UNAVAILABLE' ? 'SAFE_STORAGE_UNAVAILABLE' : 'DECRYPTION_FAILED';
                recordReason(modelName, reason);
            };
            for (const model of store.read()) {
                const name = typeof model.name === 'string' && model.name.trim() ? model.name.trim() : 'unknown';
                inspectSecret(name, model.apiKey, Boolean(model.encrypted));
                if (model.customHeaders && typeof model.customHeaders === 'object') {
                    for (const value of Object.values(model.customHeaders)) {
                        inspectSecret(name, value, Boolean(model.encryptedHeaders));
                    }
                }
                if (Array.isArray(model.googleAccounts)) {
                    for (const account of model.googleAccounts) {
                        inspectSecret(name, account.accessToken, Boolean(model.encryptedGoogleAccounts));
                        inspectSecret(name, account.refreshToken, Boolean(model.encryptedGoogleAccounts));
                        inspectSecret(name, account.clientSecret, Boolean(model.encryptedGoogleAccounts));
                    }
                }
            }
            return {
                mode: (0, crypto_store_1.getCredentialStorageMode)(),
                unreadableEncryptedModels: [...reasons.entries()].map(([name, reason]) => ({ name, reason })),
            };
        },
        googleLinkAccount(input) {
            const account = pendingAccount(input.accountId);
            if (!account)
                throw new Error('This login has expired. Sign in again.');
            const changed = [];
            const resetIds = [account.id];
            for (const model of googleModels().filter((model) => model.name === input.modelName)) {
                const accounts = Array.isArray(model.googleAccounts) ? model.googleAccounts : [];
                const index = accounts.findIndex((existing) => input.replaceAccountId
                    ? existing.id === input.replaceAccountId
                    : existing.id === account.id ||
                        (!!account.email && existing.email?.toLowerCase() === account.email.toLowerCase()));
                if (input.replaceAccountId && index < 0)
                    continue;
                if (index >= 0) {
                    const previous = accounts[index];
                    if (previous.email && account.email && previous.email.toLowerCase() !== account.email.toLowerCase())
                        throw new Error('The signed-in email does not match this account. Add it as a separate account instead.');
                    // The renderer receives masked secrets. Resolve the fresh credentials
                    // using the pending login ID before preserving the saved account ID.
                    const sameOAuthClient = !previous.clientId || !account.clientId || previous.clientId === account.clientId;
                    accounts[index] = {
                        ...account,
                        refreshToken: account.refreshToken || (sameOAuthClient ? previous.refreshToken || '' : ''),
                        clientSecret: account.clientSecret || (sameOAuthClient ? previous.clientSecret || '' : ''),
                        id: previous.id,
                        label: previous.label || account.label,
                        enabled: previous.enabled,
                    };
                    resetIds.push(previous.id);
                }
                else
                    accounts.push({ ...account, enabled: true });
                changed.push({ ...model, googleAccounts: accounts });
            }
            return updateGoogleModels(changed, resetIds);
        },
        googleSelectAccount(input) {
            const changed = googleModels().filter((model) => model.name === input.modelName &&
                Array.isArray(model.googleAccounts) &&
                (input.accountId === undefined ||
                    model.googleAccounts.some((account) => account.id === input.accountId && account.enabled !== false)));
            for (const model of changed) {
                const pool = { ...(model.googlePool || {}) };
                if (input.accountId === undefined)
                    delete pool.preferredAccountId;
                else
                    pool.preferredAccountId = input.accountId;
                model.googlePool = pool;
            }
            return updateGoogleModels(changed, []);
        },
        googleRemoveAccount(input) {
            const changed = [];
            for (const model of googleModels()) {
                if (model.name !== input.modelName)
                    continue;
                if (!Array.isArray(model.googleAccounts) ||
                    !model.googleAccounts.some((account) => account.id === input.accountId))
                    continue;
                const accounts = model.googleAccounts.filter((account) => account.id !== input.accountId);
                const pool = { ...(model.googlePool || {}) };
                if (pool.preferredAccountId === input.accountId)
                    delete pool.preferredAccountId;
                changed.push({
                    ...model,
                    googleAccounts: accounts,
                    googlePool: pool,
                    ...(!accounts.some((account) => account.enabled !== false) ? { enabled: false } : {}),
                });
            }
            const result = updateGoogleModels(changed, []);
            if (!googleModels().some((model) => Array.isArray(model.googleAccounts) &&
                model.googleAccounts.some((account) => account.id === input.accountId))) {
                (0, google_accounts_1.resetGoogleAccountState)(input.accountId);
                pending.delete(input.accountId);
            }
            return result;
        },
        async googlePrepareAccount(input) {
            if (loginController)
                throw new Error('A Google login or account preparation is already in progress');
            const controller = new AbortController();
            loginController = controller;
            try {
                let previous = resolveGoogleAccount(input);
                const saved = input.modelName ? store.read().find((model) => model.name === input.modelName) : undefined;
                const savedAccount = saved?.googleAccounts?.find((account) => account.id === previous.id);
                if (savedAccount) {
                    const metadataChanged = ['clientId', 'project', 'authMode', 'cloudCodeEndpoint'].some((field) => savedAccount[field] !== previous[field]);
                    const credentialsChanged = ['accessToken', 'refreshToken', 'clientSecret'].some((field) => {
                        const raw = savedAccount[field];
                        const value = raw && saved?.encryptedGoogleAccounts ? (0, model_store_1.decodeSecret)(raw, codec) : raw;
                        return (value || '') !== (previous[field] || '');
                    });
                    if (metadataChanged || credentialsChanged)
                        throw new Error('Save your edited account credentials and settings before preparing this account.');
                }
                const refreshed = await dependencies.refreshGoogleAccount(previous);
                if (input.modelName && savedAccount) {
                    const tokensChanged = ['accessToken', 'refreshToken', 'expiresAt'].some((field) => refreshed[field] !== previous[field]);
                    // A successful refresh may rotate the only usable refresh token. Retain it even if
                    // preparation subsequently fails or is cancelled, without overwriting account edits.
                    if (tokensChanged && !persistGoogleAccount(input.modelName, refreshed, previous, false, true))
                        throw new Error('This account changed while preparation was running. Reload it and prepare again.');
                    previous = {
                        ...previous,
                        accessToken: refreshed.accessToken,
                        refreshToken: refreshed.refreshToken,
                        expiresAt: refreshed.expiresAt,
                    };
                    const current = resolveGoogleAccount({ modelName: input.modelName, accountId: previous.id });
                    if (['clientId', 'project', 'authMode', 'cloudCodeEndpoint'].some((field) => current[field] !== previous[field]) ||
                        ['accessToken', 'refreshToken', 'clientSecret'].some((field) => (current[field] || '') !== (previous[field] || '')))
                        throw new Error('This account changed while preparation was running. Reload it and prepare again.');
                }
                if (controller.signal.aborted)
                    throw new Error('Google account preparation cancelled');
                const account = await dependencies.prepareGoogleAccount(refreshed, {
                    signal: controller.signal,
                    allowOnboard: input.allowOnboard === true,
                });
                if (controller.signal.aborted)
                    throw new Error('Google account preparation cancelled');
                if (input.modelName && savedAccount && !persistGoogleAccount(input.modelName, account, previous, true))
                    throw new Error('This account changed while preparation was running. Reload it and prepare again.');
                rememberGoogleAccount(account);
                (0, google_accounts_1.resetGoogleAccountState)(account.id);
                return {
                    success: true,
                    account: maskedGoogleAccount(account),
                    message: 'Account project prepared. Save the model, then test model discovery and generation.',
                };
            }
            finally {
                if (loginController === controller)
                    loginController = undefined;
            }
        },
        async googleTestAccount(input) {
            const endpoint = input.modelName
                ? store.read().find((model) => model.name === input.modelName)?.apiUrl
                : undefined;
            const previous = resolveGoogleAccount(input);
            const account = await dependencies.refreshGoogleAccount(previous);
            if (input.modelName)
                persistGoogleAccount(input.modelName, account, previous);
            else if (pending.has(account.id))
                pending.set(account.id, { account, expiresAt: dependencies.now() + 10 * 60 * 1000 });
            const quota = await dependencies.fetchGoogleQuota(account, endpoint);
            return { success: true, quota };
        },
        async testModel(input) {
            const result = await discoverModels(input);
            const selected = input.externalModelName?.replace(/^models\//, '');
            if (selected && !result.models.some((model) => model.id === selected)) {
                return {
                    success: false,
                    status: result.status,
                    error: `Endpoint authenticated, but model "${selected}" was not listed. Generation was not tested.`,
                };
            }
            return {
                success: true,
                status: result.status,
                message: `Model listing verified (${result.models.length} models). Generation was not tested.`,
            };
        },
        async testGeneration(input) {
            const probe = resolveProbe(input);
            if (!probe.externalModelName?.trim())
                throw new Error('Enter the provider model ID before testing generation');
            if (probe.provider === 'google-cloudcode') {
                const selected = probe.googleAccounts?.find((account) => account.enabled !== false);
                if (!selected)
                    throw new Error('Add or enable a Google account before testing generation');
                probe.googleAccounts = [resolveGoogleAccount({ modelName: probe.name, account: selected })];
            }
            const model = { ...probe, name: probe.name || 'models/generation-test', enabled: true };
            const validation = (0, schema_validator_1.validateCustomModel)(model);
            if (!validation.valid)
                throw new Error(validation.error);
            return (0, generation_probe_1.runGenerationProbe)(model);
        },
        async testTools(input) {
            const probe = resolveProbe(input);
            if (!probe.externalModelName?.trim())
                throw new Error('Enter the provider model ID before testing tools');
            if (probe.provider === 'google-cloudcode') {
                const selected = probe.googleAccounts?.find((account) => account.enabled !== false);
                if (!selected)
                    throw new Error('Add or enable a Google account before testing tools');
                probe.googleAccounts = [resolveGoogleAccount({ modelName: probe.name, account: selected })];
            }
            const model = { ...probe, name: probe.name || 'models/tool-test', enabled: true };
            const validation = (0, schema_validator_1.validateCustomModel)(model);
            if (!validation.valid)
                throw new Error(validation.error);
            return (0, generation_probe_1.runToolCallingProbe)(model, { stream: input.stream, roundTrip: input.roundTrip });
        },
        async discoverLocal() {
            const targets = [
                ['ollama', 11434],
                ['lmstudio', 1234],
                ['llamacpp', 8080],
                ['vllm', 8000],
                ['textgen', 5000],
                ['tabby', 5001],
                ['localai', 8081],
                ['litellm', 4000],
                ['aphrodite', 2242],
            ];
            const results = await Promise.allSettled(targets.map(async ([provider, port]) => {
                const apiUrl = `http://127.0.0.1:${port}/v1`;
                const found = await discoverModels({ provider, apiUrl, apiFormat: 'openai', apiKey: '' });
                return { provider: (0, providers_1.getProvider)(provider)?.id || 'custom', apiUrl, models: found.models };
            }));
            return {
                success: true,
                servers: results
                    .filter((r) => r.status === 'fulfilled')
                    .map((r) => r.value),
            };
        },
        getGateway() {
            const connection = gatewayRaw();
            return {
                ...connection,
                token: connection.token ? '********' : '',
                ...(typeof connection.autoSync === 'boolean' ? { autoSync: connection.autoSync } : {}),
            };
        },
        saveGateway(input) {
            const connection = resolveGateway(input);
            const stored = { ...connection, token: codec.encryptString(connection.token || '') };
            if (connection.autoSync === undefined)
                delete stored.autoSync;
            (0, model_store_1.writeJsonAtomic)(gatewayFile, stored);
            lastGatewayEtag = undefined;
            lastGatewayEtagUrl = undefined;
            lastGatewaySyncAt = 0;
            return { success: true };
        },
        async testGateway(input) {
            const { models } = await gatewayModels(input);
            return { success: true, message: `Gateway authenticated; ${models.length} model aliases available`, models };
        },
        async importGatewayModels(input) {
            const { connection, models, etag } = await gatewayModels(input);
            if (!models.length)
                throw new Error('Gateway has no model aliases. Add them in the dashboard first.');
            const incoming = buildIncomingGatewayModels(models, connection);
            const reconciled = await store.reconcileGatewayModelsAsync(incoming, {
                gatewayOrigin: new URL(connection.url).origin,
                pruneRemoved: true,
            });
            const autoSync = connection.autoSync === undefined ? true : connection.autoSync;
            (0, model_store_1.writeJsonAtomic)(gatewayFile, {
                ...connection,
                autoSync,
                token: codec.encryptString(connection.token || ''),
            });
            lastGatewayEtag = etag;
            lastGatewayEtagUrl = connection.url;
            lastGatewaySyncAt = dependencies.now();
            if (reconciled.changed)
                (0, model_cache_1.invalidateCustomModelsCache)();
            return { success: true, count: reconciled.count };
        },
        async syncGatewayModels(options = {}) {
            const force = options.force === true;
            const bypassEtag = options.bypassEtag === true;
            const minIntervalMs = typeof options.minIntervalMs === 'number' && Number.isFinite(options.minIntervalMs)
                ? Math.min(300000, Math.max(0, options.minIntervalMs))
                : 15000;
            while (inFlightGatewaySync) {
                if (!bypassEtag)
                    return inFlightGatewaySync;
                await inFlightGatewaySync;
            }
            const task = (async () => {
                let tokenForRedact = '';
                try {
                    const raw = gatewayRaw();
                    if (!raw.token) {
                        return {
                            success: true,
                            status: 'skipped',
                            added: 0,
                            updated: 0,
                            removed: 0,
                            skippedCollisions: 0,
                            count: 0,
                            changed: false,
                            reason: 'unconfigured',
                        };
                    }
                    if (!force && raw.autoSync !== true) {
                        return {
                            success: true,
                            status: 'skipped',
                            added: 0,
                            updated: 0,
                            removed: 0,
                            skippedCollisions: 0,
                            count: 0,
                            changed: false,
                            reason: 'disabled',
                        };
                    }
                    const now = dependencies.now();
                    if (!force && lastGatewaySyncAt > 0 && now - lastGatewaySyncAt < minIntervalMs) {
                        return {
                            success: true,
                            status: 'skipped',
                            added: 0,
                            updated: 0,
                            removed: 0,
                            skippedCollisions: 0,
                            count: 0,
                            changed: false,
                            reason: 'cooldown',
                        };
                    }
                    try {
                        tokenForRedact = (0, model_store_1.decodeSecret)(raw.token, codec);
                    }
                    catch {
                        tokenForRedact = '';
                    }
                    const resolvedUrl = checkedUrl(raw.url).toString().replace(/\/$/, '');
                    lastGatewaySyncAt = now;
                    const ifNoneMatch = !bypassEtag && lastGatewayEtag && lastGatewayEtagUrl === resolvedUrl ? lastGatewayEtag : undefined;
                    const result = await gatewayModels(undefined, {
                        ifNoneMatch,
                        timeoutMs: force ? 10000 : 4000,
                    });
                    tokenForRedact = result.connection.token || tokenForRedact;
                    if (result.notModified) {
                        if (result.etag) {
                            lastGatewayEtag = result.etag;
                            lastGatewayEtagUrl = result.connection.url;
                        }
                        const gatewayOrigin = new URL(result.connection.url).origin;
                        const existingCount = store
                            .read()
                            .filter((entry) => entry.gateway === true && (0, model_store_1.parseUrlOrigin)(entry.apiUrl) === gatewayOrigin).length;
                        return {
                            success: true,
                            status: 'unchanged',
                            added: 0,
                            updated: 0,
                            removed: 0,
                            skippedCollisions: 0,
                            count: existingCount,
                            changed: false,
                            reason: 'not-modified',
                        };
                    }
                    const incoming = buildIncomingGatewayModels(result.models, result.connection);
                    const reconciled = await store.reconcileGatewayModelsAsync(incoming, {
                        gatewayOrigin: new URL(result.connection.url).origin,
                        pruneRemoved: true,
                    });
                    lastGatewayEtag = result.etag;
                    lastGatewayEtagUrl = result.connection.url;
                    if (reconciled.changed)
                        (0, model_cache_1.invalidateCustomModelsCache)();
                    return {
                        success: true,
                        status: reconciled.changed ? 'synced' : 'unchanged',
                        ...reconciled,
                        ...(reconciled.changed ? {} : { reason: 'no-diff' }),
                    };
                }
                catch (error) {
                    const rawMessage = error instanceof Error ? error.message : String(error || 'Gateway sync failed');
                    const sanitizedError = (tokenForRedact ? rawMessage.split(tokenForRedact).join('[REDACTED]') : rawMessage).trim();
                    return {
                        success: true,
                        status: 'offline',
                        added: 0,
                        updated: 0,
                        removed: 0,
                        skippedCollisions: 0,
                        count: 0,
                        changed: false,
                        reason: 'error',
                        error: sanitizedError || 'Gateway sync failed',
                    };
                }
            })();
            let settled;
            settled = task.finally(() => {
                if (inFlightGatewaySync === settled) {
                    inFlightGatewaySync = undefined;
                }
            });
            inFlightGatewaySync = settled;
            return settled;
        },
        async openDashboard() {
            const connection = gatewayRaw();
            if (!connection.dashboardUrl)
                throw new Error('Set the dashboard URL first');
            await openExternal(checkedUrl(connection.dashboardUrl).toString());
            return { success: true };
        },
        async checkUpstreamUpdate() {
            const response = await requestJson(dependencies.upstreamCommitUrl, {
                Accept: 'application/vnd.github+json',
                'User-Agent': 'custgrav',
            });
            if (response.status !== 200) {
                throw new Error(response.status === 403 || response.status === 429
                    ? 'GitHub API rate limit reached. Try again later.'
                    : `GitHub update check failed (HTTP ${response.status}).`);
            }
            const payload = response.data;
            const sha = typeof payload?.sha === 'string' ? payload.sha.trim() : '';
            if (!/^[a-f0-9]{7,40}$/i.test(sha)) {
                throw new Error('GitHub returned an unexpected commit response.');
            }
            const shortSha = sha.slice(0, 7);
            const inspection = dependencies.inspectAutoUpdate();
            const rawBaseCommit = (dependencies.upstreamBaseCommit || inspection.installedCommit || '').trim();
            const hasBaseCommit = GIT_SHA_RE.test(rawBaseCommit);
            const baseCommit = hasBaseCommit ? rawBaseCommit.slice(0, 7).toLowerCase() : '';
            const rawMessage = typeof payload.commit?.message === 'string' ? payload.commit.message : '';
            const messageLines = rawMessage.split(/\r?\n/);
            const latestMessage = messageLines[0]?.trim() || 'Latest commit on main';
            const rawNotes = messageLines.slice(1).join('\n').trim();
            const latestNotes = rawNotes.length > MAX_RELEASE_NOTES_CHARS
                ? `${rawNotes.slice(0, MAX_RELEASE_NOTES_CHARS - 1).trimEnd()}…`
                : rawNotes;
            const latestDate = typeof payload.commit?.committer?.date === 'string'
                ? payload.commit.committer.date
                : typeof payload.commit?.author?.date === 'string'
                    ? payload.commit.author.date
                    : '';
            const validatedCommitUrl = typeof payload.html_url === 'string' ? isAllowedUpstreamUrl(payload.html_url) : null;
            const commitUrl = validatedCommitUrl ? validatedCommitUrl.toString() : `${UPSTREAM_REPO_URL}/commit/${sha}`;
            const upToDate = hasBaseCommit && sha.toLowerCase().startsWith(baseCommit.toLowerCase());
            let aheadBy;
            let commits;
            const compareApiUrl = dependencies.upstreamCompareUrl ||
                (!upToDate && dependencies.upstreamCommitUrl === UPSTREAM_COMMIT_API_URL && hasBaseCommit
                    ? `https://api.github.com/repos/${UPSTREAM_REPO}/compare/${encodeURIComponent(baseCommit)}...${UPSTREAM_BRANCH}`
                    : '');
            if (compareApiUrl && !upToDate) {
                try {
                    const compareRes = await requestJson(compareApiUrl, { Accept: 'application/vnd.github+json', 'User-Agent': 'custgrav' }, false, 'GET', undefined, 4000);
                    if (compareRes.status === 200 && compareRes.data && typeof compareRes.data === 'object') {
                        const cmp = compareRes.data;
                        if (typeof cmp.ahead_by === 'number' && Number.isFinite(cmp.ahead_by) && cmp.ahead_by >= 0) {
                            aheadBy = cmp.ahead_by;
                        }
                        if (Array.isArray(cmp.commits) && cmp.commits.length > 0) {
                            commits = cmp.commits
                                .slice(-MAX_COMPARE_COMMITS)
                                .reverse()
                                .map((item) => {
                                const itemSha = typeof item?.sha === 'string' ? item.sha.trim().slice(0, 7) : '';
                                const itemMsg = typeof item?.commit?.message === 'string'
                                    ? item.commit.message.split(/\r?\n/, 1)[0]?.trim() || ''
                                    : '';
                                const itemDate = typeof item?.commit?.committer?.date === 'string'
                                    ? item.commit.committer.date
                                    : typeof item?.commit?.author?.date === 'string'
                                        ? item.commit.author.date
                                        : undefined;
                                return itemSha && itemMsg
                                    ? { sha: itemSha, message: itemMsg, ...(itemDate ? { date: itemDate } : {}) }
                                    : null;
                            })
                                .filter((item) => item !== null);
                        }
                    }
                }
                catch {
                    /* non-fatal: commit summary already available */
                }
            }
            return {
                success: true,
                repo: UPSTREAM_REPO,
                branch: UPSTREAM_BRANCH,
                currentVersion: buildInfo.version,
                currentCommit: baseCommit,
                currentBranch: inspection.currentBranch || buildInfo.branch,
                latestCommit: shortSha,
                latestCommitFull: sha,
                latestMessage,
                ...(latestNotes ? { latestNotes } : {}),
                latestDate,
                ...(aheadBy !== undefined ? { aheadBy } : {}),
                ...(commits?.length ? { commits } : {}),
                commitUrl,
                compareUrl: hasBaseCommit
                    ? `${UPSTREAM_REPO_URL}/compare/${encodeURIComponent(baseCommit)}...${UPSTREAM_BRANCH}`
                    : `${UPSTREAM_REPO_URL}/commits/${UPSTREAM_BRANCH}`,
                repoUrl: UPSTREAM_REPO_URL,
                upToDate,
                canAutoUpdate: inspection.canAutoUpdate,
                autoUpdateMode: inspection.mode,
                ...(inspection.reason ? { autoUpdateReason: inspection.reason } : {}),
                updateCommand: inspection.updateCommand,
            };
        },
        async applyUpstreamUpdate(onApplyUpdate) {
            if (updateInProgress) {
                return {
                    success: false,
                    error: 'An update is already running. Wait for it to finish.',
                    updateCommand: MANUAL_UPDATE_COMMAND,
                };
            }
            updateInProgress = true;
            try {
                const inspection = dependencies.inspectAutoUpdate();
                if (!inspection.canAutoUpdate || !inspection.repoRoot) {
                    return {
                        success: false,
                        error: inspection.reason || 'Automatic update is unavailable for this installation.',
                        updateCommand: inspection.updateCommand || MANUAL_UPDATE_COMMAND,
                    };
                }
                const repoRoot = inspection.repoRoot;
                const fromResult = await dependencies.runCommand('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], {
                    timeout: 10000,
                });
                const fromFull = fromResult.stdout.trim();
                if (!GIT_SHA_RE.test(fromFull)) {
                    throw new Error('Could not resolve local HEAD commit SHA.');
                }
                const fromCommit = fromFull.slice(0, 7);
                await dependencies.runCommand('git', ['-C', repoRoot, 'fetch', '--no-tags', 'origin', UPSTREAM_BRANCH], {
                    timeout: 30000,
                });
                const targetResult = await dependencies.runCommand('git', ['-C', repoRoot, 'rev-parse', `origin/${UPSTREAM_BRANCH}`], { timeout: 10000 });
                const targetFull = targetResult.stdout.trim();
                if (!GIT_SHA_RE.test(targetFull)) {
                    throw new Error(`Could not resolve upstream origin/${UPSTREAM_BRANCH} commit SHA.`);
                }
                const targetCommit = targetFull.slice(0, 7);
                const targetLower = targetFull.toLowerCase();
                const runtimeBase = (dependencies.upstreamBaseCommit || inspection.installedCommit || '').trim().toLowerCase();
                const alreadyMerged = fromFull.toLowerCase() === targetLower;
                let repoVersion = '';
                try {
                    const parsedPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
                    if (typeof parsedPkg?.version === 'string')
                        repoVersion = parsedPkg.version.trim();
                }
                catch {
                    /* ignore when mock repoRoot has no package.json */
                }
                const buildFailedForTarget = lastFailedBuildCommit.length > 0 && lastFailedBuildCommit === targetLower;
                const runtimeMatchesTarget = !buildFailedForTarget &&
                    (runtimeBase.length > 0
                        ? GIT_SHA_RE.test(runtimeBase) && targetLower.startsWith(runtimeBase)
                        : repoVersion.length === 0 || repoVersion === buildInfo.version);
                if (alreadyMerged && runtimeMatchesTarget) {
                    return {
                        success: true,
                        mode: 'up-to-date',
                        fromCommit,
                        toCommit: targetCommit,
                        message: `Already up to date (${targetCommit}).`,
                    };
                }
                let toFull = fromFull;
                let lockfileChanged = false;
                if (!alreadyMerged) {
                    const lockDiff = await dependencies.runCommand('git', ['-C', repoRoot, 'diff', '--name-only', fromFull, targetFull, '--', 'package-lock.json'], { timeout: 10000 });
                    lockfileChanged = Boolean(lockDiff.stdout.trim());
                    await dependencies.runCommand('git', ['-C', repoRoot, 'merge', '--ff-only', targetFull], {
                        timeout: 30000,
                    });
                    const toResult = await dependencies.runCommand('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], {
                        timeout: 10000,
                    });
                    const mergedFull = toResult.stdout.trim();
                    if (!GIT_SHA_RE.test(mergedFull)) {
                        throw new Error('Could not resolve merged HEAD commit SHA.');
                    }
                    toFull = mergedFull;
                }
                else if (GIT_SHA_RE.test(runtimeBase)) {
                    try {
                        const staleLockDiff = await dependencies.runCommand('git', ['-C', repoRoot, 'diff', '--name-only', runtimeBase, targetFull, '--', 'package-lock.json'], { timeout: 10000 });
                        lockfileChanged = Boolean(staleLockDiff.stdout.trim());
                    }
                    catch {
                        /* proceed to rebuild if running commit is outside shallow history */
                    }
                }
                else if (buildFailedForTarget && lastFailedBuildRequiresCi) {
                    lockfileChanged = true;
                }
                const effectiveFrom = alreadyMerged && runtimeBase.length >= 7 ? runtimeBase.slice(0, 7) : fromCommit;
                const toCommit = toFull.slice(0, 7);
                const runNpm = (npmArgs, timeout) => process.platform === 'win32'
                    ? dependencies.runCommand(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `npm ${npmArgs.join(' ')}`], {
                        cwd: repoRoot,
                        timeout,
                    })
                    : dependencies.runCommand('npm', [...npmArgs], {
                        cwd: repoRoot,
                        timeout,
                    });
                if (lockfileChanged) {
                    try {
                        await runNpm(['ci', '--ignore-scripts'], 300000);
                    }
                    catch (installError) {
                        lastFailedBuildCommit = targetLower;
                        lastFailedBuildRequiresCi = true;
                        const detail = installError instanceof Error ? installError.message : 'npm ci failed.';
                        return {
                            success: false,
                            code: 'LOCKFILE_INSTALL_FAILED',
                            fromCommit: effectiveFrom,
                            toCommit,
                            error: `Automatic dependency sync (npm ci --ignore-scripts) failed (${effectiveFrom} -> ${toCommit}): ${detail}`,
                            updateCommand: MANUAL_LOCKFILE_POST_PULL_COMMAND,
                        };
                    }
                }
                try {
                    await runNpm(['run', 'build'], 120000);
                    if (!fs.existsSync(path.join(repoRoot, 'packages', 'runtime', 'dist', 'manifest.json'))) {
                        throw new Error('Build completed without generating packages/runtime/dist/manifest.json.');
                    }
                    lastFailedBuildCommit = '';
                    lastFailedBuildRequiresCi = false;
                }
                catch (buildError) {
                    lastFailedBuildCommit = targetLower;
                    lastFailedBuildRequiresCi = false;
                    throw buildError;
                }
                const outcome = (await onApplyUpdate?.({
                    repoRoot,
                    resources: inspection.resources,
                    fromCommit: effectiveFrom,
                    toCommit,
                    dataDir: directory,
                })) ?? {
                    mode: 'built',
                    message: `Updated ${effectiveFrom} -> ${toCommit} and rebuilt. Run "custgrav up" to apply.`,
                };
                return {
                    success: true,
                    mode: outcome.mode,
                    fromCommit: effectiveFrom,
                    toCommit,
                    ...(outcome.logPath ? { logPath: outcome.logPath } : {}),
                    message: outcome.message || `Updated ${effectiveFrom} -> ${toCommit}.`,
                };
            }
            catch (error) {
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Update failed.',
                    updateCommand: MANUAL_UPDATE_COMMAND,
                };
            }
            finally {
                updateInProgress = false;
            }
        },
        isUpdateInProgress: () => updateInProgress,
        async openUpstreamUrl(targetUrl) {
            const url = isAllowedUpstreamUrl(targetUrl);
            if (!url) {
                throw new Error(`Only ${UPSTREAM_REPO} GitHub URLs are allowed`);
            }
            await openExternal(url.toString());
            return { success: true };
        },
    };
}
//# sourceMappingURL=model-management.js.map