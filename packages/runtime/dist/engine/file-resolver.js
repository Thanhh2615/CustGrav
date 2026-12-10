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
exports.LocalFileValidationError = exports.MAX_FILE_RESOLVE_BYTES = void 0;
exports.isBinaryAttachment = isBinaryAttachment;
exports.extractActiveWorkspaceDirsFromSystemInstruction = extractActiveWorkspaceDirsFromSystemInstruction;
exports.readSafeLocalAttachment = readSafeLocalAttachment;
exports.resolveRequestFileData = resolveRequestFileData;
const nodeFs = __importStar(require("node:fs"));
const os = __importStar(require("node:os"));
const path = __importStar(require("node:path"));
const string_decoder_1 = require("string_decoder");
exports.MAX_FILE_RESOLVE_BYTES = 20 * 1024 * 1024;
class LocalFileValidationError extends Error {
}
exports.LocalFileValidationError = LocalFileValidationError;
const IMAGE_EXTENSIONS = new Set([
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.bmp',
    '.tif',
    '.tiff',
    '.avif',
    '.heic',
    '.heif',
    '.ico',
]);
const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.aac', '.m4a', '.opus', '.weba']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v']);
const TEXT_AND_CODE_EXTENSIONS = new Set([
    '.txt',
    '.md',
    '.markdown',
    '.rst',
    '.csv',
    '.tsv',
    '.log',
    '.json',
    '.jsonl',
    '.ndjson',
    '.yaml',
    '.yml',
    '.toml',
    '.ini',
    '.cfg',
    '.conf',
    '.xml',
    '.html',
    '.htm',
    '.css',
    '.scss',
    '.less',
    '.svg',
    '.js',
    '.mjs',
    '.cjs',
    '.jsx',
    '.ts',
    '.mts',
    '.cts',
    '.tsx',
    '.py',
    '.ipynb',
    '.sh',
    '.bash',
    '.zsh',
    '.rb',
    '.go',
    '.rs',
    '.java',
    '.kt',
    '.kts',
    '.scala',
    '.c',
    '.h',
    '.cpp',
    '.cc',
    '.hpp',
    '.cs',
    '.php',
    '.swift',
    '.m',
    '.mm',
    '.sql',
    '.graphql',
    '.gql',
    '.proto',
    '.vue',
    '.svelte',
    '.astro',
    '.lua',
    '.r',
    '.pl',
    '.ex',
    '.exs',
    '.erl',
    '.hs',
    '.dart',
    '.zig',
    '.nim',
    '.diff',
    '.patch',
    '.tex',
    '.rtf',
    '.dockerfile',
    '.makefile',
    '.gitignore',
    '.editorconfig',
    '.prettierrc',
    '.eslintrc',
    '.properties',
    '.gradle',
    '.cmake',
]);
const ALLOWED_EXTENSIONS = new Set([
    '.pdf',
    ...IMAGE_EXTENSIONS,
    ...AUDIO_EXTENSIONS,
    ...VIDEO_EXTENSIONS,
    ...TEXT_AND_CODE_EXTENSIONS,
]);
const ALLOWED_EXTENSIONLESS_BASENAMES = new Set([
    'readme',
    'license',
    'licence',
    'changelog',
    'makefile',
    'dockerfile',
    'notice',
    'authors',
    'gemfile',
    'procfile',
]);
const BLOCKED_EXTENSIONS = new Set([
    '.pem',
    '.key',
    '.p12',
    '.pfx',
    '.kdbx',
    '.jks',
    '.keystore',
    '.ppk',
    '.der',
    '.p8',
    '.csr',
    '.gpg',
    '.asc',
    '.pgp',
    '.ovpn',
    '.exe',
    '.dll',
    '.so',
    '.dylib',
    '.msi',
    '.com',
    '.scr',
    '.app',
    '.bin',
    '.dmg',
    '.iso',
    '.deb',
    '.rpm',
    '.cab',
    '.sys',
    '.drv',
    '.sqlite',
    '.sqlite3',
    '.db',
    '.ldb',
    '.wal',
    '.env',
    '.secret',
    '.secrets',
    '.token',
    '.passwd',
    '.bak',
    '.lock',
    '.tmp',
    '.bat',
    '.cmd',
    '.ps1',
    '.vbs',
]);
const BLOCKED_BASENAMES = new Set([
    'custom_models.json',
    'custom_models.json.bak',
    'gateway_connection.json',
    'custgrav_install.json',
    'custom_model_identities.json',
    'custom_model_catalog.json',
    'orchestrator_roles.json',
    'custgrav-update.log',
    '.model-credentials-key',
    '.credential-key',
    'credential.key',
    'credential-key',
    'auth.json',
    'id_rsa',
    'id_ed25519',
    'id_ecdsa',
    'id_dsa',
    'id_xmss',
    'authorized_keys',
    'known_hosts',
    'credentials',
    '.npmrc',
    '.netrc',
    '.pypirc',
    '.git-credentials',
    '.env',
    'shadow',
    'passwd',
    'master.key',
    'wallet.dat',
    'custgrav-proxy.json',
]);
const BLOCKED_DIR_SEGMENTS = new Set(['.ssh', '.gnupg', '.aws', '.codex', '.kube', '.ide-proxy', '.git']);
const ALLOWED_APPLICATION_MIMES = new Set([
    'application/pdf',
    'application/json',
    'application/ld+json',
    'application/xml',
    'application/xhtml+xml',
    'application/javascript',
    'application/ecmascript',
    'application/typescript',
    'application/x-javascript',
    'application/x-typescript',
    'application/yaml',
    'application/x-yaml',
    'application/toml',
    'application/sql',
    'application/graphql',
    'application/rtf',
    'application/x-ndjson',
    'application/jsonl',
    'application/csv',
    'application/markdown',
    'application/x-ipynb+json',
    'application/x-python-code',
    'application/x-sh',
]);
const BINARY_MEDIA_MIME_BY_EXT = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.aac': 'audio/aac',
    '.m4a': 'audio/mp4',
    '.opus': 'audio/opus',
    '.weba': 'audio/webm',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.m4v': 'video/x-m4v',
};
const ANTIGRAVITY_SAFE_SUBDIRS = ['brain', 'artifacts', 'attachments', 'scratch'];
const MAX_WORKTREE_GITFILE_BYTES = 4096;
const MAX_WORKTREE_NESTING_DEPTH = 2;
const MAX_SYSTEM_INSTRUCTION_CHARS = 2 * 1024 * 1024;
const MAX_HOST_STORAGE_BYTES = 4 * 1024 * 1024;
const HOST_WORKSPACES_CACHE_TTL_MS = 5000;
const MAX_NESTED_PART_DEPTH = 4;
const POSIX_SYSTEM_DIRS = ['/etc', '/private/etc', '/usr', '/proc', '/sys', '/dev', '/boot', '/root'];
const POSIX_SYSTEM_PATH_RE = /^\/(?:(?:private\/)?etc|usr|proc|sys|dev|boot|root)(?:\/|$)/i;
const WINDOWS_SYSTEM_PATH_RE = /^[A-Za-z]:[\\/](?:windows|programdata|program files(?: \(x86\))?)(?:[\\/]|$)/i;
const V1_WORKSPACE_HEADER_RE = /^The user has ([1-9]\d{0,2}) active workspaces, each defined by a URI and a CorpusName\. Multiple URIs potentially map to the same CorpusName\. The mapping is shown as follows in the format \[URI\] -> \[CorpusName\]:$/;
const READ_CHUNK_BYTES = 64 * 1024;
const hostStorageCache = new Map();
function isBinaryAttachment(filePath, mimeType) {
    const normalizedMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : '';
    if (normalizedMime === 'application/pdf' ||
        normalizedMime.startsWith('audio/') ||
        normalizedMime.startsWith('video/') ||
        normalizedMime.startsWith('image/')) {
        return true;
    }
    const ext = path.extname(path.basename(filePath).toLowerCase());
    return ext === '.pdf' || AUDIO_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext) || IMAGE_EXTENSIONS.has(ext);
}
function isSafeWorkspaceRoot(dirPath, homeDir, env, deniedDirs, realpathFn, fsOps) {
    const trimmed = dirPath.trim();
    if (!trimmed || trimmed.includes('\0') || /^[\\/]{2}/.test(trimmed) || !path.isAbsolute(trimmed))
        return false;
    if (POSIX_SYSTEM_PATH_RE.test(trimmed) || WINDOWS_SYSTEM_PATH_RE.test(trimmed))
        return false;
    if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(trimmed))
        return false;
    if (trimmed.split(/[\\/]+/).some((segment) => segment === '.' || segment === '..'))
        return false;
    const resolved = path.resolve(trimmed);
    const fsRoot = path.parse(resolved).root;
    if (normalizeForCompare(resolved) === normalizeForCompare(fsRoot))
        return false;
    if (normalizeForCompare(resolved) === normalizeForCompare(homeDir))
        return false;
    return !isRestrictedDirectoryPath(path.join(resolved, 'probe.txt'), homeDir, env, deniedDirs, realpathFn, undefined, fsOps);
}
function parseLocalWorkspaceCandidate(raw, allowFileUri) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.includes('\0') || /[\x00-\x1f\x7f]/.test(trimmed))
        return undefined;
    let candidate = trimmed;
    if (allowFileUri && /^file:/i.test(trimmed)) {
        if (trimmed.includes('\\') || /%(?:2f|5c|2e)/i.test(trimmed))
            return undefined;
        let parsed;
        try {
            parsed = new URL(trimmed);
        }
        catch {
            return undefined;
        }
        if (parsed.protocol !== 'file:' ||
            (parsed.hostname && parsed.hostname !== 'localhost') ||
            parsed.username ||
            parsed.password ||
            parsed.port ||
            parsed.search ||
            parsed.hash) {
            return undefined;
        }
        let pathname;
        try {
            pathname = decodeURIComponent(parsed.pathname);
        }
        catch {
            return undefined;
        }
        candidate = /^\/[A-Za-z]:\//.test(pathname) ? pathname.slice(1) : pathname;
    }
    if (/^[\\/]{2}/.test(candidate) || !path.isAbsolute(candidate))
        return undefined;
    if (POSIX_SYSTEM_PATH_RE.test(candidate) || WINDOWS_SYSTEM_PATH_RE.test(candidate))
        return undefined;
    if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(candidate))
        return undefined;
    if (candidate.split(/[\\/]+/).some((segment) => segment === '.' || segment === '..'))
        return undefined;
    return path.resolve(candidate);
}
function resolveAntigravityStoragePath(homeDir, env) {
    if (process.platform === 'win32') {
        const appData = typeof env.APPDATA === 'string' && env.APPDATA.trim()
            ? env.APPDATA.trim()
            : path.join(homeDir, 'AppData', 'Roaming');
        return path.join(appData, 'Antigravity', 'User', 'globalStorage', 'storage.json');
    }
    if (process.platform === 'darwin') {
        return path.join(homeDir, 'Library', 'Application Support', 'Antigravity', 'User', 'globalStorage', 'storage.json');
    }
    const xdgConfig = typeof env.XDG_CONFIG_HOME === 'string' && env.XDG_CONFIG_HOME.trim()
        ? env.XDG_CONFIG_HOME.trim()
        : path.join(homeDir, '.config');
    return path.join(xdgConfig, 'Antigravity', 'User', 'globalStorage', 'storage.json');
}
function collectStorageWorkspaceUris(parsed) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        return [];
    const root = parsed;
    const uris = [];
    const pushString = (value) => {
        if (typeof value === 'string' && value.trim() && !/\.code-workspace$/i.test(value.trim())) {
            uris.push(value.trim());
        }
    };
    const windowsState = root.windowsState;
    if (windowsState && typeof windowsState === 'object' && !Array.isArray(windowsState)) {
        const ws = windowsState;
        if (ws.lastActiveWindow && typeof ws.lastActiveWindow === 'object' && !Array.isArray(ws.lastActiveWindow)) {
            pushString(ws.lastActiveWindow.folder);
        }
        if (Array.isArray(ws.openedWindows)) {
            for (const win of ws.openedWindows) {
                if (win && typeof win === 'object' && !Array.isArray(win)) {
                    pushString(win.folder);
                }
            }
        }
    }
    const backupWorkspaces = root.backupWorkspaces;
    if (backupWorkspaces && typeof backupWorkspaces === 'object' && !Array.isArray(backupWorkspaces)) {
        const folders = backupWorkspaces.folders;
        if (Array.isArray(folders)) {
            for (const entry of folders) {
                if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
                    pushString(entry.folderUri);
                }
            }
        }
    }
    const profileAssociations = root.profileAssociations;
    if (profileAssociations && typeof profileAssociations === 'object' && !Array.isArray(profileAssociations)) {
        const workspaces = profileAssociations.workspaces;
        if (workspaces && typeof workspaces === 'object' && !Array.isArray(workspaces)) {
            for (const key of Object.keys(workspaces)) {
                pushString(key);
            }
        }
    }
    return uris;
}
function readHostStorageWorkspacePaths(storagePath, fsOps) {
    const lstatFn = fsOps?.lstatSync ?? nodeFs.lstatSync;
    const readFileFn = fsOps?.readFileSync ?? nodeFs.readFileSync;
    let stat;
    try {
        stat = lstatFn(storagePath);
    }
    catch {
        return [];
    }
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size <= 0 || stat.size > MAX_HOST_STORAGE_BYTES) {
        return [];
    }
    const now = Date.now();
    const useCache = !fsOps;
    const cacheKey = normalizeForCompare(storagePath);
    if (useCache) {
        const cached = hostStorageCache.get(cacheKey);
        if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && now < cached.expiresAt) {
            return cached.rawPaths;
        }
    }
    let rawPaths = [];
    try {
        const content = readFileFn(storagePath, 'utf8');
        if (typeof content === 'string' && Buffer.byteLength(content, 'utf8') <= MAX_HOST_STORAGE_BYTES) {
            const parsed = JSON.parse(content);
            rawPaths = collectStorageWorkspaceUris(parsed)
                .map((uri) => parseLocalWorkspaceCandidate(uri, true))
                .filter((candidate) => Boolean(candidate));
        }
    }
    catch {
        rawPaths = [];
    }
    if (useCache) {
        if (hostStorageCache.size > 32)
            hostStorageCache.clear();
        hostStorageCache.set(cacheKey, {
            mtimeMs: stat.mtimeMs,
            size: stat.size,
            expiresAt: now + HOST_WORKSPACES_CACHE_TTL_MS,
            rawPaths,
        });
    }
    return rawPaths;
}
function getHostVerifiedWorkspaceRoots(homeDir, env, deniedDirs, fsOps, realpathFn) {
    const storagePath = resolveAntigravityStoragePath(homeDir, env);
    const candidates = [...readHostStorageWorkspacePaths(storagePath, fsOps)];
    const configured = typeof env.CUSTGRAV_ALLOWED_FILE_DIRS === 'string' ? env.CUSTGRAV_ALLOWED_FILE_DIRS : '';
    for (const entry of configured.split(path.delimiter)) {
        const parsed = parseLocalWorkspaceCandidate(entry, false);
        if (parsed)
            candidates.push(parsed);
    }
    const verified = [];
    const seen = new Set();
    for (const candidate of candidates) {
        if (!isSafeWorkspaceRoot(candidate, homeDir, env, deniedDirs, realpathFn, fsOps))
            continue;
        const realRoot = tryRealpath(candidate, realpathFn);
        if (!realRoot || !isSafeWorkspaceRoot(realRoot, homeDir, env, deniedDirs, realpathFn, fsOps))
            continue;
        const key = `${normalizeForCompare(candidate)}\0${normalizeForCompare(realRoot)}`;
        if (seen.has(key))
            continue;
        seen.add(key);
        verified.push({ declaredRoot: candidate, realRoot });
    }
    return verified;
}
/**
 * Extract local active workspace directories declared in Antigravity's request
 * `systemInstruction` (never from user `contents`), intersected by default with
 * host-persisted Antigravity `storage.json` workspace roots (and
 * `CUSTGRAV_ALLOWED_FILE_DIRS`). Unverified request workspaces are rejected
 * unless `CUSTGRAV_TRUST_REQUEST_WORKSPACES=1` is explicitly enabled.
 */
function extractActiveWorkspaceDirsFromSystemInstruction(body, options) {
    if (!body || typeof body !== 'object' || Array.isArray(body))
        return [];
    const sys = body.systemInstruction;
    if (!sys || typeof sys !== 'object' || Array.isArray(sys))
        return [];
    const parts = sys.parts;
    if (!Array.isArray(parts))
        return [];
    const text = parts
        .map((part) => part && typeof part === 'object' && typeof part.text === 'string'
        ? part.text
        : '')
        .join('');
    if (!text || text.length > MAX_SYSTEM_INSTRUCTION_CHARS)
        return [];
    const lines = text.split(/\r?\n/);
    const rawCandidates = [];
    const userStarts = lines.flatMap((line, index) => (line === '<user_information>' ? [index] : []));
    const userEnds = lines.flatMap((line, index) => (line === '</user_information>' ? [index] : []));
    if (userStarts.length === 1 && userEnds.length === 1 && userEnds[0] > userStarts[0]) {
        const block = lines.slice(userStarts[0] + 1, userEnds[0]);
        const wsHeaders = block.flatMap((line, index) => (line === 'Active Workspaces:' ? [index] : []));
        if (wsHeaders.length === 1) {
            for (let i = wsHeaders[0] + 1; i < block.length; i++) {
                const line = block[i];
                if (!line.startsWith('- '))
                    break;
                const parsed = parseLocalWorkspaceCandidate(line.slice(2), true);
                if (parsed)
                    rawCandidates.push(parsed);
            }
        }
    }
    if (rawCandidates.length === 0) {
        const v1Headers = lines.flatMap((line, index) => (V1_WORKSPACE_HEADER_RE.test(line) ? [index] : []));
        if (v1Headers.length === 1) {
            const match = V1_WORKSPACE_HEADER_RE.exec(lines[v1Headers[0]]);
            const count = match ? Number(match[1]) : 0;
            const mappings = lines
                .slice(v1Headers[0] + 1)
                .filter((line) => line.trim())
                .slice(0, count);
            if (mappings.length === count) {
                for (const mapping of mappings) {
                    const pieces = mapping.split(' -> ');
                    if (pieces.length !== 2 || !pieces[1].trim())
                        continue;
                    const parsed = parseLocalWorkspaceCandidate(pieces[0], true);
                    if (parsed)
                        rawCandidates.push(parsed);
                }
            }
        }
    }
    if (rawCandidates.length === 0)
        return [];
    const env = options?.env ?? process.env;
    const homeDir = path.resolve(options?.homeDir ?? os.homedir());
    const deniedDirs = options?.deniedDirs ?? [];
    const realpathFn = options?.fsOps?.realpathSync ?? nodeFs.realpathSync;
    const trustRequestWorkspaces = env.CUSTGRAV_TRUST_REQUEST_WORKSPACES === '1';
    const verifiedRoots = trustRequestWorkspaces
        ? undefined
        : getHostVerifiedWorkspaceRoots(homeDir, env, deniedDirs, options?.fsOps, realpathFn);
    const result = [];
    const seen = new Set();
    for (const candidate of rawCandidates) {
        if (!isSafeWorkspaceRoot(candidate, homeDir, env, deniedDirs, realpathFn, options?.fsOps))
            continue;
        const real = tryRealpath(candidate, realpathFn);
        if (real && !isSafeWorkspaceRoot(real, homeDir, env, deniedDirs, realpathFn, options?.fsOps))
            continue;
        if (verifiedRoots) {
            if (!real)
                continue;
            const hostVerified = verifiedRoots.some((vr) => (isWithinDirectory(vr.declaredRoot, candidate) || isWithinDirectory(vr.realRoot, candidate)) &&
                isWithinDirectory(vr.realRoot, real));
            const validWorktreeRoot = hostVerified
                ? undefined
                : resolveValidAntigravityWorktreeRoot(candidate, homeDir, realpathFn, options?.fsOps, env, deniedDirs);
            const worktreeVerified = validWorktreeRoot !== undefined && normalizeForCompare(validWorktreeRoot) === normalizeForCompare(real);
            if (!hostVerified && !worktreeVerified)
                continue;
        }
        const key = normalizeForCompare(candidate);
        if (seen.has(key))
            continue;
        seen.add(key);
        result.push(candidate);
    }
    return result;
}
function normalizeForCompare(value) {
    const resolved = path.resolve(value);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}
function normalizeRelative(value) {
    return process.platform === 'win32' ? value.toLowerCase() : value;
}
function isWithinDirectory(parent, child) {
    const normParent = normalizeForCompare(parent);
    const normChild = normalizeForCompare(child);
    const rel = path.relative(normParent, normChild);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
function invokeRealpath(target, realpathFn) {
    const fn = realpathFn === nodeFs.realpathSync && typeof nodeFs.realpathSync.native === 'function'
        ? nodeFs.realpathSync.native
        : realpathFn;
    return path.resolve(fn(target));
}
function tryRealpath(target, realpathFn) {
    try {
        return invokeRealpath(target, realpathFn);
    }
    catch {
        return undefined;
    }
}
function sensitiveHomeDirectories(homeDir, env) {
    const resolvedHome = path.resolve(homeDir);
    const dirs = [
        path.join(resolvedHome, '.ssh'),
        path.join(resolvedHome, '.gnupg'),
        path.join(resolvedHome, '.aws'),
        path.join(resolvedHome, '.azure'),
        path.join(resolvedHome, '.config', 'gcloud'),
        path.join(resolvedHome, '.codex'),
        path.join(resolvedHome, '.kube'),
        path.join(resolvedHome, '.docker'),
        path.join(resolvedHome, '.npm'),
        path.join(resolvedHome, '.pki'),
        path.join(resolvedHome, 'Library', 'Keychains'),
        path.join(resolvedHome, 'Library', 'Application Support'),
    ];
    const codexHome = typeof env.CODEX_HOME === 'string' ? env.CODEX_HOME.trim() : '';
    if (codexHome)
        dirs.push(path.resolve(codexHome));
    return dirs;
}
function restrictedOsSystemDirectories(env) {
    if (process.platform !== 'win32') {
        return [...POSIX_SYSTEM_DIRS];
    }
    const rawDrive = typeof env.SystemDrive === 'string' ? env.SystemDrive.trim() : '';
    const systemDrive = /^[A-Za-z]:/.test(rawDrive) ? `${rawDrive.slice(0, 2)}\\` : 'C:\\';
    const dirs = [
        path.join(systemDrive, 'Windows'),
        path.join(systemDrive, 'ProgramData'),
        path.join(systemDrive, 'Program Files'),
        path.join(systemDrive, 'Program Files (x86)'),
    ];
    for (const envKey of ['SystemRoot', 'WINDIR', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)']) {
        const rawVal = env[envKey];
        const val = typeof rawVal === 'string' ? rawVal.trim() : '';
        if (val && /^[A-Za-z]:[\\/]/.test(val))
            dirs.push(path.resolve(val));
    }
    return dirs;
}
function isInsideRestrictedAppData(target, homeDir, realpathFn) {
    const appDataDir = path.join(path.resolve(homeDir), 'AppData');
    const appDataRoots = [appDataDir, tryRealpath(appDataDir, realpathFn)].filter((v) => Boolean(v));
    if (!appDataRoots.some((root) => isWithinDirectory(root, target)))
        return false;
    // On Windows os.tmpdir() lives inside ~/AppData/Local/Temp; keep the real temp dir usable.
    const tmpDir = path.resolve(os.tmpdir());
    const tmpRoots = [tmpDir, tryRealpath(tmpDir, realpathFn)].filter((v) => Boolean(v));
    const tmpLivesInThisAppData = appDataRoots.some((root) => tmpRoots.some((tmpRoot) => isWithinDirectory(root, tmpRoot)));
    if (tmpLivesInThisAppData && tmpRoots.some((tmpRoot) => isWithinDirectory(tmpRoot, target))) {
        return false;
    }
    return true;
}
function tryLstat(target, lstatFn) {
    try {
        return lstatFn(target);
    }
    catch {
        return undefined;
    }
}
function tryStat(target, statFn) {
    try {
        return statFn(target);
    }
    catch {
        return undefined;
    }
}
function tryOpen(target, flags, openFn) {
    try {
        return openFn(target, flags);
    }
    catch {
        return undefined;
    }
}
function tryFstat(fd, fstatFn) {
    try {
        return fstatFn(fd);
    }
    catch {
        return undefined;
    }
}
function tryClose(fd, closeFn) {
    try {
        closeFn(fd);
    }
    catch {
        /* ignore close failure */
    }
}
function readBoundedRegularUtf8File(filePath, maxBytes, fsOps) {
    const lstatFn = fsOps?.lstatSync ?? nodeFs.lstatSync;
    const openFn = fsOps?.openSync ?? nodeFs.openSync;
    const fstatFn = fsOps?.fstatSync ?? nodeFs.fstatSync;
    const readFn = fsOps?.readSync ?? nodeFs.readSync;
    const closeFn = fsOps?.closeSync ?? nodeFs.closeSync;
    const fsConstants = fsOps?.constants ?? nodeFs.constants;
    const preStat = tryLstat(filePath, lstatFn);
    if (!preStat || preStat.isSymbolicLink() || !preStat.isFile() || preStat.size <= 0 || preStat.size > maxBytes) {
        return undefined;
    }
    const openFlags = (fsConstants.O_RDONLY ?? 0) | (fsConstants.O_NOFOLLOW ?? 0);
    const fd = tryOpen(filePath, openFlags, openFn);
    if (fd === undefined)
        return undefined;
    const readResult = (() => {
        try {
            const fdStat = tryFstat(fd, fstatFn);
            if (!fdStat || !fdStat.isFile() || fdStat.size <= 0 || fdStat.size > maxBytes || !statsMatch(preStat, fdStat)) {
                return undefined;
            }
            const scratch = Buffer.allocUnsafe(Math.min(maxBytes + 1, READ_CHUNK_BYTES));
            const chunks = [];
            const readLoop = (accumulated) => {
                const remaining = maxBytes + 1 - accumulated;
                const bytesRead = readFn(fd, scratch, 0, Math.min(scratch.length, remaining), null);
                if (bytesRead === 0) {
                    return accumulated === fdStat.size ? Buffer.concat(chunks, accumulated) : undefined;
                }
                const nextTotal = accumulated + bytesRead;
                if (nextTotal > maxBytes)
                    return undefined;
                chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
                return readLoop(nextTotal);
            };
            return readLoop(0);
        }
        catch {
            return undefined;
        }
        finally {
            tryClose(fd, closeFn);
        }
    })();
    if (!readResult)
        return undefined;
    const postStat = tryLstat(filePath, lstatFn);
    if (!postStat || postStat.isSymbolicLink() || !postStat.isFile() || !statsMatch(preStat, postStat)) {
        return undefined;
    }
    const text = readResult.toString('utf8');
    if (!text || text.includes('\0'))
        return undefined;
    return text;
}
function parseSinglePathLine(rawContent, prefixRegex) {
    const firstLine = rawContent.split(/\r?\n/, 1)[0] ?? '';
    const extracted = prefixRegex ? prefixRegex.exec(firstLine)?.[1] : firstLine;
    if (!extracted)
        return undefined;
    const trimmed = extracted.trim();
    if (!trimmed || trimmed.includes('\0') || /[\x00-\x1f\x7f]/.test(trimmed) || /^[\\/]{2}/.test(trimmed)) {
        return undefined;
    }
    return trimmed;
}
function extractRelativeSegments(bases, resolvedTarget) {
    for (const base of bases) {
        if (!isWithinDirectory(base, resolvedTarget))
            continue;
        const rel = path.relative(base, resolvedTarget);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel))
            continue;
        const segments = rel.split(/[\\/]+/).filter(Boolean);
        if (segments.length > 0)
            return segments;
    }
    return undefined;
}
function isSafeWorktreeGitDir(resolvedGitDir, realGitDir, homeDir, env, realpathFn, extraDeniedDirs = []) {
    const stateDir = path.join(path.resolve(homeDir), '.gemini', 'antigravity');
    const realStateDir = tryRealpath(stateDir, realpathFn);
    const denied = [
        ...sensitiveHomeDirectories(homeDir, env),
        ...restrictedOsSystemDirectories(env),
        ...extraDeniedDirs.map((dir) => path.resolve(dir)),
    ];
    for (const candidate of [resolvedGitDir, realGitDir]) {
        if (POSIX_SYSTEM_PATH_RE.test(candidate) || WINDOWS_SYSTEM_PATH_RE.test(candidate))
            return false;
        const fsRoot = path.parse(candidate).root;
        if (normalizeForCompare(candidate) === normalizeForCompare(fsRoot))
            return false;
        if (normalizeForCompare(candidate) === normalizeForCompare(homeDir))
            return false;
        if (isInsideRestrictedAppData(candidate, homeDir, realpathFn))
            return false;
        if (isWithinDirectory(stateDir, candidate))
            return false;
        if (realStateDir && isWithinDirectory(realStateDir, candidate))
            return false;
        for (const dir of denied) {
            if (isWithinDirectory(dir, candidate))
                return false;
            const realDir = tryRealpath(dir, realpathFn);
            if (realDir && isWithinDirectory(realDir, candidate))
                return false;
        }
    }
    return true;
}
function hasValidWorktreeGitFile(slotDir, homeDir, env, realpathFn, fsOps, extraDeniedDirs = []) {
    const lstatFn = fsOps?.lstatSync ?? nodeFs.lstatSync;
    const statFn = fsOps?.statSync ?? nodeFs.statSync;
    const dotGitPath = path.join(slotDir, '.git');
    const dotGitContent = readBoundedRegularUtf8File(dotGitPath, MAX_WORKTREE_GITFILE_BYTES, fsOps);
    if (!dotGitContent)
        return false;
    const rawGitDir = parseSinglePathLine(dotGitContent, /^gitdir:\s*(.+)$/);
    if (!rawGitDir)
        return false;
    const resolvedGitDir = path.isAbsolute(rawGitDir) ? path.resolve(rawGitDir) : path.resolve(slotDir, rawGitDir);
    const gitDirLstat = tryLstat(resolvedGitDir, lstatFn);
    const gitDirStat = tryStat(resolvedGitDir, statFn);
    if (!gitDirLstat || gitDirLstat.isSymbolicLink() || !gitDirStat || !gitDirStat.isDirectory())
        return false;
    const realGitDir = tryRealpath(resolvedGitDir, realpathFn);
    if (!realGitDir || !isSafeWorktreeGitDir(resolvedGitDir, realGitDir, homeDir, env, realpathFn, extraDeniedDirs)) {
        return false;
    }
    // Verify the linked worktree's `gitdir` backlink points to this exact slot's `.git` marker.
    const backlinkContent = readBoundedRegularUtf8File(path.join(realGitDir, 'gitdir'), MAX_WORKTREE_GITFILE_BYTES, fsOps);
    if (!backlinkContent)
        return false;
    const rawBacklink = parseSinglePathLine(backlinkContent);
    if (!rawBacklink)
        return false;
    const resolvedBacklink = path.isAbsolute(rawBacklink)
        ? path.resolve(rawBacklink)
        : path.resolve(realGitDir, rawBacklink);
    const backlinkLstat = tryLstat(resolvedBacklink, lstatFn);
    const dotGitLstat = tryLstat(dotGitPath, lstatFn);
    if (!backlinkLstat ||
        backlinkLstat.isSymbolicLink() ||
        !backlinkLstat.isFile() ||
        !dotGitLstat ||
        dotGitLstat.isSymbolicLink() ||
        !dotGitLstat.isFile()) {
        return false;
    }
    if (!statsMatch(dotGitLstat, backlinkLstat))
        return false;
    const realBacklink = tryRealpath(resolvedBacklink, realpathFn);
    const realDotGit = tryRealpath(dotGitPath, realpathFn);
    if (!realBacklink || !realDotGit || normalizeForCompare(realBacklink) !== normalizeForCompare(realDotGit)) {
        return false;
    }
    // Verify `commondir` points to a safe, real Git common directory containing this worktree metadata and a regular HEAD.
    const commonDirContent = readBoundedRegularUtf8File(path.join(realGitDir, 'commondir'), MAX_WORKTREE_GITFILE_BYTES, fsOps);
    if (!commonDirContent)
        return false;
    const rawCommonDir = parseSinglePathLine(commonDirContent);
    if (!rawCommonDir)
        return false;
    const resolvedCommonDir = path.isAbsolute(rawCommonDir)
        ? path.resolve(rawCommonDir)
        : path.resolve(realGitDir, rawCommonDir);
    const commonDirLstat = tryLstat(resolvedCommonDir, lstatFn);
    const commonDirStat = tryStat(resolvedCommonDir, statFn);
    if (!commonDirLstat || commonDirLstat.isSymbolicLink() || !commonDirStat || !commonDirStat.isDirectory()) {
        return false;
    }
    const realCommonDir = tryRealpath(resolvedCommonDir, realpathFn);
    if (!realCommonDir ||
        !isSafeWorktreeGitDir(resolvedCommonDir, realCommonDir, homeDir, env, realpathFn, extraDeniedDirs)) {
        return false;
    }
    const relGitToCommon = path.relative(realCommonDir, realGitDir);
    if (!relGitToCommon || relGitToCommon.startsWith('..') || path.isAbsolute(relGitToCommon))
        return false;
    const gitDirParent = path.dirname(realGitDir);
    if (path.basename(gitDirParent).toLowerCase() !== 'worktrees' ||
        normalizeForCompare(path.dirname(gitDirParent)) !== normalizeForCompare(realCommonDir)) {
        return false;
    }
    return Boolean(readBoundedRegularUtf8File(path.join(realCommonDir, 'HEAD'), MAX_WORKTREE_GITFILE_BYTES, fsOps));
}
function resolveValidAntigravityWorktreeRoot(target, homeDir, realpathFn, fsOps, env = process.env, extraDeniedDirs = []) {
    const lstatFn = fsOps?.lstatSync ?? nodeFs.lstatSync;
    const worktreesDir = path.join(path.resolve(homeDir), '.gemini', 'antigravity', 'worktrees');
    const worktreesStat = tryLstat(worktreesDir, lstatFn);
    if (!worktreesStat || worktreesStat.isSymbolicLink() || !worktreesStat.isDirectory())
        return undefined;
    const realWorktreesDir = tryRealpath(worktreesDir, realpathFn);
    if (!realWorktreesDir)
        return undefined;
    const relSegments = extractRelativeSegments([worktreesDir, realWorktreesDir], path.resolve(target));
    if (!relSegments)
        return undefined;
    const maxDepth = Math.min(relSegments.length, MAX_WORKTREE_NESTING_DEPTH);
    for (const depth of Array.from({ length: maxDepth }, (_, idx) => idx + 1)) {
        const segment = relSegments[depth - 1];
        if (!segment ||
            segment === '.' ||
            segment === '..' ||
            segment.includes('\0') ||
            BLOCKED_DIR_SEGMENTS.has(segment.toLowerCase())) {
            return undefined;
        }
        const prefix = relSegments.slice(0, depth);
        const slotDir = path.join(worktreesDir, ...prefix);
        const slotStat = tryLstat(slotDir, lstatFn);
        if (!slotStat || slotStat.isSymbolicLink() || !slotStat.isDirectory())
            return undefined;
        const realSlotDir = tryRealpath(slotDir, realpathFn);
        if (!realSlotDir)
            return undefined;
        const expectedRel = normalizeRelative(path.join(...prefix));
        const actualRel = normalizeRelative(path.relative(realWorktreesDir, realSlotDir));
        if (expectedRel !== actualRel)
            return undefined;
        if (hasValidWorktreeGitFile(slotDir, homeDir, env, realpathFn, fsOps, extraDeniedDirs)) {
            return realSlotDir;
        }
    }
    return undefined;
}
function isInsideRestrictedAntigravityState(target, homeDir, realpathFn, fsOps, env, extraDeniedDirs = []) {
    const stateDir = path.join(path.resolve(homeDir), '.gemini', 'antigravity');
    const stateRoots = [stateDir, tryRealpath(stateDir, realpathFn)].filter((v) => Boolean(v));
    const insideState = stateRoots.some((root) => isWithinDirectory(root, target));
    if (!insideState)
        return false;
    for (const sub of ANTIGRAVITY_SAFE_SUBDIRS) {
        const allowedSub = path.join(stateDir, sub);
        if (isWithinDirectory(allowedSub, target))
            return false;
        const realSub = tryRealpath(allowedSub, realpathFn);
        if (realSub && isWithinDirectory(realSub, target))
            return false;
    }
    if (path.basename(path.resolve(target)).toLowerCase() !== '.git' &&
        resolveValidAntigravityWorktreeRoot(target, homeDir, realpathFn, fsOps, env, extraDeniedDirs)) {
        return false;
    }
    return true;
}
function isRestrictedDirectoryPath(target, homeDir, env, extraDeniedDirs, realpathFn, rawTarget, fsOps) {
    if (rawTarget && (POSIX_SYSTEM_PATH_RE.test(rawTarget.trim()) || WINDOWS_SYSTEM_PATH_RE.test(rawTarget.trim()))) {
        return true;
    }
    if (POSIX_SYSTEM_PATH_RE.test(target) || WINDOWS_SYSTEM_PATH_RE.test(target))
        return true;
    if (isInsideRestrictedAntigravityState(target, homeDir, realpathFn, fsOps, env, extraDeniedDirs))
        return true;
    if (isInsideRestrictedAppData(target, homeDir, realpathFn))
        return true;
    const segments = path
        .resolve(target)
        .split(/[\\/]+/)
        .filter(Boolean);
    for (const segment of segments) {
        if (BLOCKED_DIR_SEGMENTS.has(segment.toLowerCase()))
            return true;
    }
    const denied = [
        ...sensitiveHomeDirectories(homeDir, env),
        ...restrictedOsSystemDirectories(env),
        ...extraDeniedDirs.map((d) => path.resolve(d)),
    ];
    for (const dir of denied) {
        if (isWithinDirectory(dir, target))
            return true;
        const realDir = tryRealpath(dir, realpathFn);
        if (realDir && isWithinDirectory(realDir, target))
            return true;
    }
    return false;
}
function isBlockedFilename(filePath) {
    const base = path.basename(filePath).toLowerCase();
    if (!base)
        return true;
    if (BLOCKED_BASENAMES.has(base))
        return true;
    if (base.startsWith('.env.') || base.startsWith('.credential') || base.startsWith('custgrav-apply-update-')) {
        return true;
    }
    const ext = path.extname(base);
    if (ext && BLOCKED_EXTENSIONS.has(ext))
        return true;
    return false;
}
function assertAllowedAttachmentType(filePath, mimeType) {
    if (isBlockedFilename(filePath)) {
        throw new LocalFileValidationError('Local file type or name is not allowed for attachments');
    }
    const base = path.basename(filePath).toLowerCase();
    const ext = path.extname(base);
    if (!ext) {
        if (!ALLOWED_EXTENSIONLESS_BASENAMES.has(base)) {
            throw new LocalFileValidationError('Local file extension is not allowed for attachments');
        }
    }
    else if (!ALLOWED_EXTENSIONS.has(ext)) {
        throw new LocalFileValidationError('Local file extension is not allowed for attachments');
    }
    const normalizedMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : '';
    if (!normalizedMime)
        return;
    const mimeAllowed = normalizedMime.startsWith('image/') ||
        normalizedMime.startsWith('audio/') ||
        normalizedMime.startsWith('video/') ||
        normalizedMime.startsWith('text/') ||
        ALLOWED_APPLICATION_MIMES.has(normalizedMime);
    if (!mimeAllowed) {
        throw new LocalFileValidationError('Local file MIME type is not allowed for attachments');
    }
    if (normalizedMime === 'application/pdf' && ext !== '.pdf') {
        throw new LocalFileValidationError('PDF attachment URI must reference a .pdf file');
    }
    if (normalizedMime.startsWith('image/') && !IMAGE_EXTENSIONS.has(ext)) {
        throw new LocalFileValidationError('Image attachment URI must reference a supported image file');
    }
    if (normalizedMime.startsWith('audio/') && !AUDIO_EXTENSIONS.has(ext)) {
        throw new LocalFileValidationError('Audio attachment URI must reference a supported audio file');
    }
    if (normalizedMime.startsWith('video/') && !VIDEO_EXTENSIONS.has(ext)) {
        throw new LocalFileValidationError('Video attachment URI must reference a supported video file');
    }
}
function buildAllowedRoots(options, homeDir, env, realpathFn) {
    const candidates = [];
    if (Array.isArray(options.allowedDirs)) {
        candidates.push(...options.allowedDirs);
    }
    else {
        candidates.push(os.tmpdir());
        for (const sub of ANTIGRAVITY_SAFE_SUBDIRS) {
            candidates.push(path.join(homeDir, '.gemini', 'antigravity', sub));
        }
        const configured = typeof env.CUSTGRAV_ALLOWED_FILE_DIRS === 'string' ? env.CUSTGRAV_ALLOWED_FILE_DIRS : '';
        for (const entry of configured.split(path.delimiter)) {
            const trimmed = entry.trim();
            if (trimmed)
                candidates.push(trimmed);
        }
        try {
            const cwd = path.resolve(process.cwd());
            if (isSafeWorkspaceRoot(cwd, homeDir, env, options.deniedDirs || [], realpathFn, options.fsOps)) {
                candidates.push(cwd);
            }
        }
        catch {
            /* ignore inaccessible cwd */
        }
        if (Array.isArray(options.extraAllowedDirs)) {
            const denied = options.deniedDirs || [];
            for (const extra of options.extraAllowedDirs) {
                if (typeof extra !== 'string' || !isSafeWorkspaceRoot(extra, homeDir, env, denied, realpathFn, options.fsOps)) {
                    continue;
                }
                const resolvedExtra = path.resolve(extra.trim());
                const realExtra = tryRealpath(resolvedExtra, realpathFn);
                if (!realExtra || !isSafeWorkspaceRoot(realExtra, homeDir, env, denied, realpathFn, options.fsOps))
                    continue;
                candidates.push(resolvedExtra);
            }
        }
    }
    const roots = [];
    const seen = new Set();
    for (const raw of candidates) {
        const trimmed = typeof raw === 'string' ? raw.trim() : '';
        if (!trimmed || trimmed.includes('\0') || /^[\\/]{2}/.test(trimmed))
            continue;
        const declaredRoot = path.resolve(trimmed);
        const realRoot = tryRealpath(declaredRoot, realpathFn);
        if (!realRoot)
            continue;
        const key = `${normalizeForCompare(declaredRoot)}\0${normalizeForCompare(realRoot)}`;
        if (seen.has(key))
            continue;
        seen.add(key);
        roots.push({ declaredRoot, realRoot });
    }
    return roots;
}
function matchAllowedRoot(resolvedPath, roots) {
    let best;
    for (const root of roots) {
        if (isWithinDirectory(root.declaredRoot, resolvedPath)) {
            const len = normalizeForCompare(root.declaredRoot).length;
            if (!best || len > best.length)
                best = { matchedRoot: root.declaredRoot, realRoot: root.realRoot, length: len };
        }
        if (isWithinDirectory(root.realRoot, resolvedPath)) {
            const len = normalizeForCompare(root.realRoot).length;
            if (!best || len > best.length)
                best = { matchedRoot: root.realRoot, realRoot: root.realRoot, length: len };
        }
    }
    return best ? { matchedRoot: best.matchedRoot, realRoot: best.realRoot } : undefined;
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
/**
 * Safely read a local attachment file using symlink-free segment walking,
 * realpath canonicalization, allowlist/denylist containment, MIME/extension
 * allowlisting, O_NOFOLLOW open, fstat regular-file + dev/ino TOCTOU checks,
 * and strict byte-budget enforcement. Never echoes filesystem paths in errors.
 */
function readSafeLocalAttachment(localPath, options = {}) {
    const maxBytes = options.maxBytes ?? exports.MAX_FILE_RESOLVE_BYTES;
    if (typeof localPath !== 'string' || !localPath || localPath.includes('\0') || /^[\\/]{2}/.test(localPath)) {
        throw new LocalFileValidationError('Invalid local attachment file path');
    }
    if (!Number.isFinite(maxBytes) || maxBytes < 0) {
        throw new LocalFileValidationError('Invalid maximum file size limit');
    }
    const fsOps = options.fsOps;
    const lstatFn = fsOps?.lstatSync ?? nodeFs.lstatSync;
    const realpathFn = fsOps?.realpathSync ?? nodeFs.realpathSync;
    const openFn = fsOps?.openSync ?? nodeFs.openSync;
    const fstatFn = fsOps?.fstatSync ?? nodeFs.fstatSync;
    const readFn = fsOps?.readSync ?? nodeFs.readSync;
    const closeFn = fsOps?.closeSync ?? nodeFs.closeSync;
    const fsConstants = (fsOps?.constants ?? nodeFs.constants ?? {});
    const env = options.env ?? process.env;
    const homeDir = path.resolve(options.homeDir ?? os.homedir());
    const deniedDirs = options.deniedDirs ?? [];
    const resolvedPath = path.resolve(localPath);
    if (isRestrictedDirectoryPath(resolvedPath, homeDir, env, deniedDirs, realpathFn, localPath, fsOps)) {
        throw new LocalFileValidationError('Local file URI targets a restricted directory');
    }
    const roots = buildAllowedRoots(options, homeDir, env, realpathFn);
    const match = matchAllowedRoot(resolvedPath, roots);
    if (!match) {
        throw new LocalFileValidationError('Local file URI is outside allowed attachment directories');
    }
    const resolvedDir = path.dirname(resolvedPath);
    const relDir = path.relative(match.matchedRoot, resolvedDir);
    if (relDir.startsWith('..') || path.isAbsolute(relDir)) {
        throw new LocalFileValidationError('Local file URI is outside allowed attachment directories');
    }
    // Walk every directory segment beneath the matched root and reject symlinks.
    let current = match.matchedRoot;
    for (const segment of relDir.split(path.sep).filter(Boolean)) {
        current = path.join(current, segment);
        let segStat;
        try {
            segStat = lstatFn(current);
        }
        catch (error) {
            if (error.code === 'ENOENT' && options.missingOk) {
                assertAllowedAttachmentType(resolvedPath, options.mimeType);
                return null;
            }
            throw new LocalFileValidationError('Unable to inspect local attachment directory');
        }
        if (segStat.isSymbolicLink()) {
            throw new LocalFileValidationError('Local file URI must not traverse symbolic links');
        }
        if (!segStat.isDirectory()) {
            throw new LocalFileValidationError('Local file URI parent path is not a directory');
        }
    }
    let preStat;
    try {
        preStat = lstatFn(resolvedPath);
    }
    catch (error) {
        if (error.code === 'ENOENT' && options.missingOk) {
            assertAllowedAttachmentType(resolvedPath, options.mimeType);
            return null;
        }
        throw new LocalFileValidationError('Local file URI does not exist or is not readable');
    }
    if (preStat.isSymbolicLink()) {
        throw new LocalFileValidationError('Local file URI must not be a symbolic link');
    }
    if (!preStat.isFile()) {
        throw new LocalFileValidationError('Local file URI must point to a regular file');
    }
    let realPath;
    try {
        realPath = invokeRealpath(resolvedPath, realpathFn);
    }
    catch {
        throw new LocalFileValidationError('Unable to resolve canonical local attachment path');
    }
    if (!isWithinDirectory(match.realRoot, realPath)) {
        throw new LocalFileValidationError('Local file URI escapes allowed attachment directory');
    }
    const expectedRel = normalizeRelative(path.relative(match.matchedRoot, resolvedPath));
    const actualRel = normalizeRelative(path.relative(match.realRoot, realPath));
    if (expectedRel !== actualRel) {
        throw new LocalFileValidationError('Local file URI must not traverse symbolic links');
    }
    if (isRestrictedDirectoryPath(realPath, homeDir, env, deniedDirs, realpathFn, undefined, fsOps)) {
        throw new LocalFileValidationError('Local file URI targets a restricted directory');
    }
    assertAllowedAttachmentType(resolvedPath, options.mimeType);
    assertAllowedAttachmentType(realPath, options.mimeType);
    if (preStat.size > maxBytes) {
        throw new LocalFileValidationError('Local file exceeds maximum allowed size');
    }
    const openFlags = (fsConstants.O_RDONLY ?? 0) | (fsConstants.O_NOFOLLOW ?? 0);
    let fd;
    try {
        fd = openFn(resolvedPath, openFlags);
    }
    catch (error) {
        const code = error.code;
        if (code === 'ELOOP') {
            throw new LocalFileValidationError('Local file URI must not be a symbolic link');
        }
        throw new LocalFileValidationError('Unable to open local attachment file');
    }
    const chunks = [];
    let totalBytes = 0;
    let fdStat;
    try {
        fdStat = fstatFn(fd);
        if (!fdStat.isFile()) {
            throw new LocalFileValidationError('Local file URI must point to a regular file');
        }
        if (fdStat.size > maxBytes) {
            throw new LocalFileValidationError('Local file exceeds maximum allowed size');
        }
        if (!statsMatch(preStat, fdStat)) {
            throw new LocalFileValidationError('Local file changed before it could be read');
        }
        const scratchSize = Math.max(1, Math.min(READ_CHUNK_BYTES, Math.max(fdStat.size, 1)));
        const scratch = Buffer.allocUnsafe(scratchSize);
        while (true) {
            const bytesRead = readFn(fd, scratch, 0, scratch.length, null);
            if (bytesRead === 0)
                break;
            totalBytes += bytesRead;
            if (totalBytes > maxBytes) {
                throw new LocalFileValidationError('Local file exceeds maximum allowed size');
            }
            chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
        }
        if (totalBytes !== fdStat.size) {
            throw new LocalFileValidationError('Local file changed while reading');
        }
    }
    finally {
        closeFn(fd);
    }
    let postStat;
    try {
        postStat = lstatFn(resolvedPath);
    }
    catch {
        throw new LocalFileValidationError('Local file changed while reading');
    }
    if (postStat.isSymbolicLink() || !postStat.isFile() || !statsMatch(preStat, postStat)) {
        throw new LocalFileValidationError('Local file changed while reading');
    }
    return Buffer.concat(chunks, totalBytes);
}
function downloadFileContent(url, authHeader, deps) {
    return new Promise((resolve, reject) => {
        const u = deps.authenticatedGoogleFileUrl(url);
        if (!u) {
            reject(new Error('Authenticated file downloads require a Google API HTTPS URL'));
            return;
        }
        const request = deps.https.request({
            hostname: u.hostname,
            path: u.pathname + u.search,
            method: 'GET',
            headers: { Authorization: authHeader },
            timeout: 30000,
        }, (res) => {
            res.on('error', reject);
            if (res.statusCode !== 200) {
                res.resume();
                reject(new Error('HTTP ' + res.statusCode));
                return;
            }
            const decoder = new string_decoder_1.StringDecoder('utf8');
            let decodedText = '';
            let totalBytes = 0;
            let overflowed = false;
            res.on('data', (c) => {
                if (overflowed)
                    return;
                const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
                totalBytes += buf.length;
                if (totalBytes > exports.MAX_FILE_RESOLVE_BYTES) {
                    overflowed = true;
                    res.destroy();
                    reject(new Error('Downloaded file exceeds maximum allowed size'));
                    return;
                }
                decodedText += decoder.write(buf);
            });
            res.on('end', () => {
                if (overflowed)
                    return;
                resolve(decodedText + decoder.end());
            });
        });
        request.on('error', reject);
        request.on('timeout', () => request.destroy(new Error('File download timed out')));
        deps.trackUpstream(request);
        request.end();
    });
}
async function resolvePartsFileData(parts, authHeader, downstream, deps, extraAllowedDirs, depth = 0) {
    if (depth > MAX_NESTED_PART_DEPTH)
        return;
    for (let i = 0; i < parts.length; i++) {
        if (deps.isStopping() || downstream.destroyed || downstream.writableEnded)
            return;
        const p = parts[i];
        if (!p || typeof p !== 'object')
            continue;
        const fr = p.functionResponse;
        if (fr && typeof fr === 'object' && Array.isArray(fr.parts)) {
            await resolvePartsFileData(fr.parts, authHeader, downstream, deps, extraAllowedDirs, depth + 1);
            if (deps.isStopping() || downstream.destroyed || downstream.writableEnded)
                return;
        }
        const fd = p.fileData;
        if (!fd || typeof fd !== 'object' || typeof fd.fileUri !== 'string' || !fd.fileUri)
            continue;
        // Keep image bytes/URLs intact for the wire-format translator. In particular,
        // never decode a binary image as UTF-8 or send incoming Google credentials
        // to an arbitrary image URL. Remote images must be accessible to the provider.
        const normalizedMime = typeof fd.mimeType === 'string' ? fd.mimeType.split(';')[0].trim().toLowerCase() : '';
        if (normalizedMime.startsWith('image/') || /^data:image\//i.test(fd.fileUri))
            continue;
        try {
            const uri = fd.fileUri;
            let fileContent = '';
            if (/^file:\/\//i.test(uri)) {
                // Same rule as the translators: local paths only, never a network share.
                const fp = deps.localFilePath(new URL(uri));
                const ext = path.extname(path.basename(fp).toLowerCase());
                if (IMAGE_EXTENSIONS.has(ext) && !normalizedMime)
                    continue;
                const rawBytes = readSafeLocalAttachment(fp, {
                    maxBytes: exports.MAX_FILE_RESOLVE_BYTES,
                    mimeType: normalizedMime || undefined,
                    allowedDirs: deps.allowedFileDirs,
                    extraAllowedDirs: deps.allowedFileDirs ? undefined : extraAllowedDirs,
                    deniedDirs: deps.deniedFileDirs,
                    fsOps: deps.fs,
                    missingOk: true,
                });
                if (rawBytes !== null) {
                    if (normalizedMime === 'application/pdf' || ext === '.pdf') {
                        parts[i] = {
                            inlineData: { mimeType: 'application/pdf', data: rawBytes.toString('base64') },
                        };
                        continue;
                    }
                    if (normalizedMime.startsWith('audio/') ||
                        normalizedMime.startsWith('video/') ||
                        AUDIO_EXTENSIONS.has(ext) ||
                        VIDEO_EXTENSIONS.has(ext)) {
                        parts[i] = {
                            inlineData: {
                                mimeType: normalizedMime || BINARY_MEDIA_MIME_BY_EXT[ext] || 'application/octet-stream',
                                data: rawBytes.toString('base64'),
                            },
                        };
                        continue;
                    }
                    fileContent = rawBytes.toString('utf-8');
                }
            }
            else if (authHeader && deps.authenticatedGoogleFileUrl(uri)) {
                if (normalizedMime === 'application/pdf' ||
                    normalizedMime.startsWith('audio/') ||
                    normalizedMime.startsWith('video/')) {
                    continue;
                }
                fileContent = await downloadFileContent(uri, authHeader, deps);
            }
            if (fileContent) {
                parts[i] = { text: '[File content]:\n\n' + fileContent };
            }
        }
        catch (e) {
            if (e instanceof LocalFileValidationError)
                throw e;
            deps.warn('[Proxy] File resolve failed:', e.message);
        }
    }
}
async function resolveRequestFileData(body, reqHeaders, downstream, deps) {
    const contents = body.contents;
    if (!Array.isArray(contents))
        return;
    const authHeader = (reqHeaders['authorization'] || reqHeaders['Authorization'] || '');
    const extraAllowedDirs = deps.allowedFileDirs
        ? []
        : (deps.extraAllowedFileDirs ??
            extractActiveWorkspaceDirsFromSystemInstruction(body, {
                deniedDirs: deps.deniedFileDirs,
                fsOps: deps.fs,
            }));
    for (const item of contents) {
        if (!item || typeof item !== 'object' || !Array.isArray(item.parts))
            continue;
        await resolvePartsFileData(item.parts, authHeader, downstream, deps, extraAllowedDirs);
        if (deps.isStopping() || downstream.destroyed || downstream.writableEnded)
            return;
    }
}
//# sourceMappingURL=file-resolver.js.map