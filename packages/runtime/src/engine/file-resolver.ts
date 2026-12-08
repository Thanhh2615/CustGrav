import type * as http from 'http';
import type * as https from 'https';
import * as nodeFs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { StringDecoder } from 'string_decoder';

export const MAX_FILE_RESOLVE_BYTES = 20 * 1024 * 1024;

export class LocalFileValidationError extends Error {}

export type LocalAttachmentFsOps = Pick<typeof nodeFs, 'existsSync' | 'statSync' | 'readFileSync'> &
  Partial<
    Pick<
      typeof nodeFs,
      'lstatSync' | 'realpathSync' | 'openSync' | 'fstatSync' | 'readSync' | 'closeSync' | 'constants'
    >
  >;

export interface SafeLocalFileOptions {
  maxBytes?: number;
  mimeType?: string;
  allowedDirs?: string[];
  extraAllowedDirs?: string[];
  deniedDirs?: string[];
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  fsOps?: Partial<typeof nodeFs>;
  missingOk?: boolean;
}

export interface FileResolverDeps {
  fs: LocalAttachmentFsOps;
  https: Pick<typeof https, 'request'>;
  warn: (message: string, detail: string) => void;
  isStopping: () => boolean;
  trackUpstream: (request: http.ClientRequest) => void;
  localFilePath: (url: URL) => string;
  authenticatedGoogleFileUrl: (raw: string) => URL | null | undefined;
  allowedFileDirs?: string[];
  extraAllowedFileDirs?: string[];
  deniedFileDirs?: string[];
}

export interface FileResolvableBody {
  systemInstruction?: {
    parts?: unknown[];
  };
  contents?: {
    parts?: unknown[];
    role?: string;
  }[];
}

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

const ALLOWED_EXTENSIONS = new Set<string>([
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

const BINARY_MEDIA_MIME_BY_EXT: Readonly<Record<string, string>> = {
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

const ANTIGRAVITY_SAFE_SUBDIRS = ['brain', 'artifacts', 'attachments', 'scratch'] as const;
const MAX_SYSTEM_INSTRUCTION_CHARS = 2 * 1024 * 1024;
const MAX_HOST_STORAGE_BYTES = 4 * 1024 * 1024;
const HOST_WORKSPACES_CACHE_TTL_MS = 5_000;
const MAX_NESTED_PART_DEPTH = 4;
const POSIX_SYSTEM_DIRS = ['/etc', '/private/etc', '/usr', '/proc', '/sys', '/dev', '/boot', '/root'] as const;
const POSIX_SYSTEM_PATH_RE = /^\/(?:(?:private\/)?etc|usr|proc|sys|dev|boot|root)(?:\/|$)/i;
const WINDOWS_SYSTEM_PATH_RE = /^[A-Za-z]:[\\/](?:windows|programdata|program files(?: \(x86\))?)(?:[\\/]|$)/i;
const V1_WORKSPACE_HEADER_RE =
  /^The user has ([1-9]\d{0,2}) active workspaces, each defined by a URI and a CorpusName\. Multiple URIs potentially map to the same CorpusName\. The mapping is shown as follows in the format \[URI\] -> \[CorpusName\]:$/;
const READ_CHUNK_BYTES = 64 * 1024;

interface HostStorageCacheEntry {
  mtimeMs: number;
  size: number;
  expiresAt: number;
  rawPaths: string[];
}

const hostStorageCache = new Map<string, HostStorageCacheEntry>();

export function isBinaryAttachment(filePath: string, mimeType?: string): boolean {
  const normalizedMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : '';
  if (
    normalizedMime === 'application/pdf' ||
    normalizedMime.startsWith('audio/') ||
    normalizedMime.startsWith('video/') ||
    normalizedMime.startsWith('image/')
  ) {
    return true;
  }
  const ext = path.extname(path.basename(filePath).toLowerCase());
  return ext === '.pdf' || AUDIO_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext) || IMAGE_EXTENSIONS.has(ext);
}

function isSafeWorkspaceRoot(
  dirPath: string,
  homeDir: string,
  env: NodeJS.ProcessEnv,
  deniedDirs: string[],
  realpathFn: typeof nodeFs.realpathSync,
): boolean {
  const trimmed = dirPath.trim();
  if (!trimmed || trimmed.includes('\0') || /^[\\/]{2}/.test(trimmed) || !path.isAbsolute(trimmed)) return false;
  if (POSIX_SYSTEM_PATH_RE.test(trimmed) || WINDOWS_SYSTEM_PATH_RE.test(trimmed)) return false;
  if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(trimmed)) return false;
  if (trimmed.split(/[\\/]+/).some((segment) => segment === '.' || segment === '..')) return false;
  const resolved = path.resolve(trimmed);
  const fsRoot = path.parse(resolved).root;
  if (normalizeForCompare(resolved) === normalizeForCompare(fsRoot)) return false;
  if (normalizeForCompare(resolved) === normalizeForCompare(homeDir)) return false;
  return !isRestrictedDirectoryPath(path.join(resolved, 'probe.txt'), homeDir, env, deniedDirs, realpathFn);
}

function parseLocalWorkspaceCandidate(raw: string, allowFileUri: boolean): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('\0') || /[\x00-\x1f\x7f]/.test(trimmed)) return undefined;
  let candidate = trimmed;
  if (allowFileUri && /^file:/i.test(trimmed)) {
    if (trimmed.includes('\\') || /%(?:2f|5c|2e)/i.test(trimmed)) return undefined;
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return undefined;
    }
    if (
      parsed.protocol !== 'file:' ||
      (parsed.hostname && parsed.hostname !== 'localhost') ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      parsed.search ||
      parsed.hash
    ) {
      return undefined;
    }
    let pathname: string;
    try {
      pathname = decodeURIComponent(parsed.pathname);
    } catch {
      return undefined;
    }
    candidate = /^\/[A-Za-z]:\//.test(pathname) ? pathname.slice(1) : pathname;
  }
  if (/^[\\/]{2}/.test(candidate) || !path.isAbsolute(candidate)) return undefined;
  if (POSIX_SYSTEM_PATH_RE.test(candidate) || WINDOWS_SYSTEM_PATH_RE.test(candidate)) return undefined;
  if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(candidate)) return undefined;
  if (candidate.split(/[\\/]+/).some((segment) => segment === '.' || segment === '..')) return undefined;
  return path.resolve(candidate);
}

function resolveAntigravityStoragePath(homeDir: string, env: NodeJS.ProcessEnv): string {
  if (process.platform === 'win32') {
    const appData =
      typeof env.APPDATA === 'string' && env.APPDATA.trim()
        ? env.APPDATA.trim()
        : path.join(homeDir, 'AppData', 'Roaming');
    return path.join(appData, 'Antigravity', 'User', 'globalStorage', 'storage.json');
  }
  if (process.platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', 'Antigravity', 'User', 'globalStorage', 'storage.json');
  }
  const xdgConfig =
    typeof env.XDG_CONFIG_HOME === 'string' && env.XDG_CONFIG_HOME.trim()
      ? env.XDG_CONFIG_HOME.trim()
      : path.join(homeDir, '.config');
  return path.join(xdgConfig, 'Antigravity', 'User', 'globalStorage', 'storage.json');
}

function collectStorageWorkspaceUris(parsed: unknown): string[] {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const root = parsed as Record<string, unknown>;
  const uris: string[] = [];
  const pushString = (value: unknown) => {
    if (typeof value === 'string' && value.trim() && !/\.code-workspace$/i.test(value.trim())) {
      uris.push(value.trim());
    }
  };

  const windowsState = root.windowsState;
  if (windowsState && typeof windowsState === 'object' && !Array.isArray(windowsState)) {
    const ws = windowsState as Record<string, unknown>;
    if (ws.lastActiveWindow && typeof ws.lastActiveWindow === 'object' && !Array.isArray(ws.lastActiveWindow)) {
      pushString((ws.lastActiveWindow as Record<string, unknown>).folder);
    }
    if (Array.isArray(ws.openedWindows)) {
      for (const win of ws.openedWindows) {
        if (win && typeof win === 'object' && !Array.isArray(win)) {
          pushString((win as Record<string, unknown>).folder);
        }
      }
    }
  }

  const backupWorkspaces = root.backupWorkspaces;
  if (backupWorkspaces && typeof backupWorkspaces === 'object' && !Array.isArray(backupWorkspaces)) {
    const folders = (backupWorkspaces as Record<string, unknown>).folders;
    if (Array.isArray(folders)) {
      for (const entry of folders) {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          pushString((entry as Record<string, unknown>).folderUri);
        }
      }
    }
  }

  const profileAssociations = root.profileAssociations;
  if (profileAssociations && typeof profileAssociations === 'object' && !Array.isArray(profileAssociations)) {
    const workspaces = (profileAssociations as Record<string, unknown>).workspaces;
    if (workspaces && typeof workspaces === 'object' && !Array.isArray(workspaces)) {
      for (const key of Object.keys(workspaces as Record<string, unknown>)) {
        pushString(key);
      }
    }
  }
  return uris;
}

function readHostStorageWorkspacePaths(storagePath: string, fsOps?: Partial<typeof nodeFs>): string[] {
  const lstatFn = fsOps?.lstatSync ?? nodeFs.lstatSync;
  const readFileFn = fsOps?.readFileSync ?? nodeFs.readFileSync;
  let stat: nodeFs.Stats;
  try {
    stat = lstatFn(storagePath);
  } catch {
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
  let rawPaths: string[] = [];
  try {
    const content = readFileFn(storagePath, 'utf8');
    if (typeof content === 'string' && Buffer.byteLength(content, 'utf8') <= MAX_HOST_STORAGE_BYTES) {
      const parsed: unknown = JSON.parse(content);
      rawPaths = collectStorageWorkspaceUris(parsed)
        .map((uri) => parseLocalWorkspaceCandidate(uri, true))
        .filter((candidate): candidate is string => Boolean(candidate));
    }
  } catch {
    rawPaths = [];
  }
  if (useCache) {
    if (hostStorageCache.size > 32) hostStorageCache.clear();
    hostStorageCache.set(cacheKey, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      expiresAt: now + HOST_WORKSPACES_CACHE_TTL_MS,
      rawPaths,
    });
  }
  return rawPaths;
}

function getHostVerifiedWorkspaceRoots(
  homeDir: string,
  env: NodeJS.ProcessEnv,
  deniedDirs: string[],
  fsOps: Partial<typeof nodeFs> | undefined,
  realpathFn: typeof nodeFs.realpathSync,
): ResolvedAllowedRoot[] {
  const storagePath = resolveAntigravityStoragePath(homeDir, env);
  const candidates = [...readHostStorageWorkspacePaths(storagePath, fsOps)];
  const configured = typeof env.CUSTGRAV_ALLOWED_FILE_DIRS === 'string' ? env.CUSTGRAV_ALLOWED_FILE_DIRS : '';
  for (const entry of configured.split(path.delimiter)) {
    const parsed = parseLocalWorkspaceCandidate(entry, false);
    if (parsed) candidates.push(parsed);
  }
  const verified: ResolvedAllowedRoot[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!isSafeWorkspaceRoot(candidate, homeDir, env, deniedDirs, realpathFn)) continue;
    const realRoot = tryRealpath(candidate, realpathFn);
    if (!realRoot || !isSafeWorkspaceRoot(realRoot, homeDir, env, deniedDirs, realpathFn)) continue;
    const key = `${normalizeForCompare(candidate)}\0${normalizeForCompare(realRoot)}`;
    if (seen.has(key)) continue;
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
export function extractActiveWorkspaceDirsFromSystemInstruction(
  body: unknown,
  options?: Pick<SafeLocalFileOptions, 'homeDir' | 'env' | 'deniedDirs' | 'fsOps'>,
): string[] {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  const sys = (body as { systemInstruction?: unknown }).systemInstruction;
  if (!sys || typeof sys !== 'object' || Array.isArray(sys)) return [];
  const parts = (sys as { parts?: unknown }).parts;
  if (!Array.isArray(parts)) return [];
  const text = parts
    .map((part) =>
      part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
        ? (part as { text: string }).text
        : '',
    )
    .join('');
  if (!text || text.length > MAX_SYSTEM_INSTRUCTION_CHARS) return [];

  const lines = text.split(/\r?\n/);
  const rawCandidates: string[] = [];

  const userStarts = lines.flatMap((line, index) => (line === '<user_information>' ? [index] : []));
  const userEnds = lines.flatMap((line, index) => (line === '</user_information>' ? [index] : []));
  if (userStarts.length === 1 && userEnds.length === 1 && userEnds[0] > userStarts[0]) {
    const block = lines.slice(userStarts[0] + 1, userEnds[0]);
    const wsHeaders = block.flatMap((line, index) => (line === 'Active Workspaces:' ? [index] : []));
    if (wsHeaders.length === 1) {
      for (let i = wsHeaders[0] + 1; i < block.length; i++) {
        const line = block[i];
        if (!line.startsWith('- ')) break;
        const parsed = parseLocalWorkspaceCandidate(line.slice(2), true);
        if (parsed) rawCandidates.push(parsed);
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
          if (pieces.length !== 2 || !pieces[1].trim()) continue;
          const parsed = parseLocalWorkspaceCandidate(pieces[0], true);
          if (parsed) rawCandidates.push(parsed);
        }
      }
    }
  }

  if (rawCandidates.length === 0) return [];
  const env = options?.env ?? process.env;
  const homeDir = path.resolve(options?.homeDir ?? os.homedir());
  const deniedDirs = options?.deniedDirs ?? [];
  const realpathFn = options?.fsOps?.realpathSync ?? nodeFs.realpathSync;
  const trustRequestWorkspaces = env.CUSTGRAV_TRUST_REQUEST_WORKSPACES === '1';
  const verifiedRoots = trustRequestWorkspaces
    ? undefined
    : getHostVerifiedWorkspaceRoots(homeDir, env, deniedDirs, options?.fsOps, realpathFn);
  if (verifiedRoots && verifiedRoots.length === 0) return [];

  const result: string[] = [];
  const seen = new Set<string>();
  for (const candidate of rawCandidates) {
    if (!isSafeWorkspaceRoot(candidate, homeDir, env, deniedDirs, realpathFn)) continue;
    const real = tryRealpath(candidate, realpathFn);
    if (real && !isSafeWorkspaceRoot(real, homeDir, env, deniedDirs, realpathFn)) continue;
    if (verifiedRoots) {
      if (!real) continue;
      const hostVerified = verifiedRoots.some(
        (vr) =>
          (isWithinDirectory(vr.declaredRoot, candidate) || isWithinDirectory(vr.realRoot, candidate)) &&
          isWithinDirectory(vr.realRoot, real),
      );
      if (!hostVerified) continue;
    }
    const key = normalizeForCompare(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(candidate);
  }
  return result;
}

function normalizeForCompare(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function normalizeRelative(value: string): string {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

function isWithinDirectory(parent: string, child: string): boolean {
  const normParent = normalizeForCompare(parent);
  const normChild = normalizeForCompare(child);
  const rel = path.relative(normParent, normChild);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function tryRealpath(target: string, realpathFn: typeof nodeFs.realpathSync): string | undefined {
  try {
    return path.resolve(realpathFn(target));
  } catch {
    return undefined;
  }
}

function sensitiveHomeDirectories(homeDir: string, env: NodeJS.ProcessEnv): string[] {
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
  if (codexHome) dirs.push(path.resolve(codexHome));
  return dirs;
}

function restrictedOsSystemDirectories(env: NodeJS.ProcessEnv): string[] {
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
  for (const envKey of ['SystemRoot', 'WINDIR', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)'] as const) {
    const rawVal = env[envKey];
    const val = typeof rawVal === 'string' ? rawVal.trim() : '';
    if (val && /^[A-Za-z]:[\\/]/.test(val)) dirs.push(path.resolve(val));
  }
  return dirs;
}

function isInsideRestrictedAppData(target: string, homeDir: string, realpathFn: typeof nodeFs.realpathSync): boolean {
  const appDataDir = path.join(path.resolve(homeDir), 'AppData');
  const appDataRoots = [appDataDir, tryRealpath(appDataDir, realpathFn)].filter((v): v is string => Boolean(v));
  if (!appDataRoots.some((root) => isWithinDirectory(root, target))) return false;
  // On Windows os.tmpdir() lives inside ~/AppData/Local/Temp; keep the real temp dir usable.
  const tmpDir = path.resolve(os.tmpdir());
  const tmpRoots = [tmpDir, tryRealpath(tmpDir, realpathFn)].filter((v): v is string => Boolean(v));
  const tmpLivesInThisAppData = appDataRoots.some((root) =>
    tmpRoots.some((tmpRoot) => isWithinDirectory(root, tmpRoot)),
  );
  if (tmpLivesInThisAppData && tmpRoots.some((tmpRoot) => isWithinDirectory(tmpRoot, target))) {
    return false;
  }
  return true;
}

function isInsideRestrictedAntigravityState(
  target: string,
  homeDir: string,
  realpathFn: typeof nodeFs.realpathSync,
): boolean {
  const stateDir = path.join(path.resolve(homeDir), '.gemini', 'antigravity');
  const stateRoots = [stateDir, tryRealpath(stateDir, realpathFn)].filter((v): v is string => Boolean(v));
  const insideState = stateRoots.some((root) => isWithinDirectory(root, target));
  if (!insideState) return false;
  for (const sub of ANTIGRAVITY_SAFE_SUBDIRS) {
    const allowedSub = path.join(stateDir, sub);
    if (isWithinDirectory(allowedSub, target)) return false;
    const realSub = tryRealpath(allowedSub, realpathFn);
    if (realSub && isWithinDirectory(realSub, target)) return false;
  }
  return true;
}

function isRestrictedDirectoryPath(
  target: string,
  homeDir: string,
  env: NodeJS.ProcessEnv,
  extraDeniedDirs: string[],
  realpathFn: typeof nodeFs.realpathSync,
  rawTarget?: string,
): boolean {
  if (rawTarget && (POSIX_SYSTEM_PATH_RE.test(rawTarget.trim()) || WINDOWS_SYSTEM_PATH_RE.test(rawTarget.trim()))) {
    return true;
  }
  if (POSIX_SYSTEM_PATH_RE.test(target) || WINDOWS_SYSTEM_PATH_RE.test(target)) return true;
  if (isInsideRestrictedAntigravityState(target, homeDir, realpathFn)) return true;
  if (isInsideRestrictedAppData(target, homeDir, realpathFn)) return true;
  const segments = path
    .resolve(target)
    .split(/[\\/]+/)
    .filter(Boolean);
  for (const segment of segments.slice(0, -1)) {
    if (BLOCKED_DIR_SEGMENTS.has(segment.toLowerCase())) return true;
  }
  const denied = [
    ...sensitiveHomeDirectories(homeDir, env),
    ...restrictedOsSystemDirectories(env),
    ...extraDeniedDirs.map((d) => path.resolve(d)),
  ];
  for (const dir of denied) {
    if (isWithinDirectory(dir, target)) return true;
    const realDir = tryRealpath(dir, realpathFn);
    if (realDir && isWithinDirectory(realDir, target)) return true;
  }
  return false;
}

function isBlockedFilename(filePath: string): boolean {
  const base = path.basename(filePath).toLowerCase();
  if (!base) return true;
  if (BLOCKED_BASENAMES.has(base)) return true;
  if (base.startsWith('.env.') || base.startsWith('.credential') || base.startsWith('custgrav-apply-update-')) {
    return true;
  }
  const ext = path.extname(base);
  if (ext && BLOCKED_EXTENSIONS.has(ext)) return true;
  return false;
}

function assertAllowedAttachmentType(filePath: string, mimeType?: string): void {
  if (isBlockedFilename(filePath)) {
    throw new LocalFileValidationError('Local file type or name is not allowed for attachments');
  }
  const base = path.basename(filePath).toLowerCase();
  const ext = path.extname(base);
  if (!ext) {
    if (!ALLOWED_EXTENSIONLESS_BASENAMES.has(base)) {
      throw new LocalFileValidationError('Local file extension is not allowed for attachments');
    }
  } else if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new LocalFileValidationError('Local file extension is not allowed for attachments');
  }

  const normalizedMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : '';
  if (!normalizedMime) return;

  const mimeAllowed =
    normalizedMime.startsWith('image/') ||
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

interface ResolvedAllowedRoot {
  declaredRoot: string;
  realRoot: string;
}

function buildAllowedRoots(
  options: SafeLocalFileOptions,
  homeDir: string,
  env: NodeJS.ProcessEnv,
  realpathFn: typeof nodeFs.realpathSync,
): ResolvedAllowedRoot[] {
  const candidates: string[] = [];
  if (Array.isArray(options.allowedDirs)) {
    candidates.push(...options.allowedDirs);
  } else {
    candidates.push(os.tmpdir());
    for (const sub of ANTIGRAVITY_SAFE_SUBDIRS) {
      candidates.push(path.join(homeDir, '.gemini', 'antigravity', sub));
    }
    const configured = typeof env.CUSTGRAV_ALLOWED_FILE_DIRS === 'string' ? env.CUSTGRAV_ALLOWED_FILE_DIRS : '';
    for (const entry of configured.split(path.delimiter)) {
      const trimmed = entry.trim();
      if (trimmed) candidates.push(trimmed);
    }
    try {
      const cwd = path.resolve(process.cwd());
      if (isSafeWorkspaceRoot(cwd, homeDir, env, options.deniedDirs || [], realpathFn)) {
        candidates.push(cwd);
      }
    } catch {
      /* ignore inaccessible cwd */
    }
    if (Array.isArray(options.extraAllowedDirs)) {
      const denied = options.deniedDirs || [];
      for (const extra of options.extraAllowedDirs) {
        if (typeof extra !== 'string' || !isSafeWorkspaceRoot(extra, homeDir, env, denied, realpathFn)) continue;
        const resolvedExtra = path.resolve(extra.trim());
        const realExtra = tryRealpath(resolvedExtra, realpathFn);
        if (!realExtra || !isSafeWorkspaceRoot(realExtra, homeDir, env, denied, realpathFn)) continue;
        candidates.push(resolvedExtra);
      }
    }
  }

  const roots: ResolvedAllowedRoot[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed || trimmed.includes('\0') || /^[\\/]{2}/.test(trimmed)) continue;
    const declaredRoot = path.resolve(trimmed);
    const realRoot = tryRealpath(declaredRoot, realpathFn);
    if (!realRoot) continue;
    const key = `${normalizeForCompare(declaredRoot)}\0${normalizeForCompare(realRoot)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    roots.push({ declaredRoot, realRoot });
  }
  return roots;
}

function matchAllowedRoot(
  resolvedPath: string,
  roots: ResolvedAllowedRoot[],
): { matchedRoot: string; realRoot: string } | undefined {
  let best: { matchedRoot: string; realRoot: string; length: number } | undefined;
  for (const root of roots) {
    if (isWithinDirectory(root.declaredRoot, resolvedPath)) {
      const len = normalizeForCompare(root.declaredRoot).length;
      if (!best || len > best.length) best = { matchedRoot: root.declaredRoot, realRoot: root.realRoot, length: len };
    }
    if (isWithinDirectory(root.realRoot, resolvedPath)) {
      const len = normalizeForCompare(root.realRoot).length;
      if (!best || len > best.length) best = { matchedRoot: root.realRoot, realRoot: root.realRoot, length: len };
    }
  }
  return best ? { matchedRoot: best.matchedRoot, realRoot: best.realRoot } : undefined;
}

function statsMatch(a: nodeFs.Stats, b: nodeFs.Stats): boolean {
  if (a.size !== b.size || Math.abs(a.mtimeMs - b.mtimeMs) > 1e-3) return false;
  if (a.ino && b.ino && a.ino !== b.ino) return false;
  if (a.dev && b.dev && a.dev !== b.dev) return false;
  return true;
}

/**
 * Safely read a local attachment file using symlink-free segment walking,
 * realpath canonicalization, allowlist/denylist containment, MIME/extension
 * allowlisting, O_NOFOLLOW open, fstat regular-file + dev/ino TOCTOU checks,
 * and strict byte-budget enforcement. Never echoes filesystem paths in errors.
 */
export function readSafeLocalAttachment(localPath: string, options: SafeLocalFileOptions = {}): Buffer | null {
  const maxBytes = options.maxBytes ?? MAX_FILE_RESOLVE_BYTES;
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
  const fsConstants = (fsOps?.constants ?? nodeFs.constants ?? {}) as { O_RDONLY?: number; O_NOFOLLOW?: number };

  const env = options.env ?? process.env;
  const homeDir = path.resolve(options.homeDir ?? os.homedir());
  const deniedDirs = options.deniedDirs ?? [];
  const resolvedPath = path.resolve(localPath);

  if (isRestrictedDirectoryPath(resolvedPath, homeDir, env, deniedDirs, realpathFn, localPath)) {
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
    let segStat: nodeFs.Stats;
    try {
      segStat = lstatFn(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && options.missingOk) {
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

  let preStat: nodeFs.Stats;
  try {
    preStat = lstatFn(resolvedPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && options.missingOk) {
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

  let realPath: string;
  try {
    realPath = path.resolve(realpathFn(resolvedPath));
  } catch {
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
  if (isRestrictedDirectoryPath(realPath, homeDir, env, deniedDirs, realpathFn)) {
    throw new LocalFileValidationError('Local file URI targets a restricted directory');
  }

  assertAllowedAttachmentType(resolvedPath, options.mimeType);
  assertAllowedAttachmentType(realPath, options.mimeType);

  if (preStat.size > maxBytes) {
    throw new LocalFileValidationError('Local file exceeds maximum allowed size');
  }

  const openFlags = (fsConstants.O_RDONLY ?? 0) | (fsConstants.O_NOFOLLOW ?? 0);
  let fd: number;
  try {
    fd = openFn(resolvedPath, openFlags);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ELOOP') {
      throw new LocalFileValidationError('Local file URI must not be a symbolic link');
    }
    throw new LocalFileValidationError('Unable to open local attachment file');
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let fdStat: nodeFs.Stats;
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
      if (bytesRead === 0) break;
      totalBytes += bytesRead;
      if (totalBytes > maxBytes) {
        throw new LocalFileValidationError('Local file exceeds maximum allowed size');
      }
      chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
    }
    if (totalBytes !== fdStat.size) {
      throw new LocalFileValidationError('Local file changed while reading');
    }
  } finally {
    closeFn(fd);
  }

  let postStat: nodeFs.Stats;
  try {
    postStat = lstatFn(resolvedPath);
  } catch {
    throw new LocalFileValidationError('Local file changed while reading');
  }
  if (postStat.isSymbolicLink() || !postStat.isFile() || !statsMatch(preStat, postStat)) {
    throw new LocalFileValidationError('Local file changed while reading');
  }

  return Buffer.concat(chunks, totalBytes);
}

function downloadFileContent(url: string, authHeader: string, deps: FileResolverDeps): Promise<string> {
  return new Promise((resolve, reject) => {
    const u = deps.authenticatedGoogleFileUrl(url);
    if (!u) {
      reject(new Error('Authenticated file downloads require a Google API HTTPS URL'));
      return;
    }
    const request = deps.https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: 'GET',
        headers: { Authorization: authHeader },
        timeout: 30000,
      },
      (res) => {
        res.on('error', reject);
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error('HTTP ' + res.statusCode));
          return;
        }
        const decoder = new StringDecoder('utf8');
        let decodedText = '';
        let totalBytes = 0;
        let overflowed = false;
        res.on('data', (c: Buffer) => {
          if (overflowed) return;
          const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
          totalBytes += buf.length;
          if (totalBytes > MAX_FILE_RESOLVE_BYTES) {
            overflowed = true;
            res.destroy();
            reject(new Error('Downloaded file exceeds maximum allowed size'));
            return;
          }
          decodedText += decoder.write(buf);
        });
        res.on('end', () => {
          if (overflowed) return;
          resolve(decodedText + decoder.end());
        });
      },
    );
    request.on('error', reject);
    request.on('timeout', () => request.destroy(new Error('File download timed out')));
    deps.trackUpstream(request);
    request.end();
  });
}

async function resolvePartsFileData(
  parts: unknown[],
  authHeader: string,
  downstream: http.ServerResponse,
  deps: FileResolverDeps,
  extraAllowedDirs: string[],
  depth = 0,
): Promise<void> {
  if (depth > MAX_NESTED_PART_DEPTH) return;
  for (let i = 0; i < parts.length; i++) {
    if (deps.isStopping() || downstream.destroyed || downstream.writableEnded) return;
    const p = parts[i] as Record<string, unknown> | null | undefined;
    if (!p || typeof p !== 'object') continue;
    const fr = p.functionResponse as { parts?: unknown } | undefined;
    if (fr && typeof fr === 'object' && Array.isArray(fr.parts)) {
      await resolvePartsFileData(fr.parts, authHeader, downstream, deps, extraAllowedDirs, depth + 1);
      if (deps.isStopping() || downstream.destroyed || downstream.writableEnded) return;
    }
    const fd = p.fileData as { mimeType?: string; fileUri?: string } | undefined;
    if (!fd || typeof fd !== 'object' || typeof fd.fileUri !== 'string' || !fd.fileUri) continue;
    // Keep image bytes/URLs intact for the wire-format translator. In particular,
    // never decode a binary image as UTF-8 or send incoming Google credentials
    // to an arbitrary image URL. Remote images must be accessible to the provider.
    const normalizedMime = typeof fd.mimeType === 'string' ? fd.mimeType.split(';')[0].trim().toLowerCase() : '';
    if (normalizedMime.startsWith('image/') || /^data:image\//i.test(fd.fileUri)) continue;
    try {
      const uri = fd.fileUri;
      let fileContent = '';
      if (/^file:\/\//i.test(uri)) {
        // Same rule as the translators: local paths only, never a network share.
        const fp = deps.localFilePath(new URL(uri));
        const ext = path.extname(path.basename(fp).toLowerCase());
        if (IMAGE_EXTENSIONS.has(ext) && !normalizedMime) continue;
        const rawBytes = readSafeLocalAttachment(fp, {
          maxBytes: MAX_FILE_RESOLVE_BYTES,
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
          if (
            normalizedMime.startsWith('audio/') ||
            normalizedMime.startsWith('video/') ||
            AUDIO_EXTENSIONS.has(ext) ||
            VIDEO_EXTENSIONS.has(ext)
          ) {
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
      } else if (authHeader && deps.authenticatedGoogleFileUrl(uri)) {
        if (
          normalizedMime === 'application/pdf' ||
          normalizedMime.startsWith('audio/') ||
          normalizedMime.startsWith('video/')
        ) {
          continue;
        }
        fileContent = await downloadFileContent(uri, authHeader, deps);
      }
      if (fileContent) {
        parts[i] = { text: '[File content]:\n\n' + fileContent };
      }
    } catch (e) {
      if (e instanceof LocalFileValidationError) throw e;
      deps.warn('[Proxy] File resolve failed:', (e as Error).message);
    }
  }
}

export async function resolveRequestFileData(
  body: FileResolvableBody,
  reqHeaders: Record<string, string | string[] | undefined>,
  downstream: http.ServerResponse,
  deps: FileResolverDeps,
): Promise<void> {
  const contents = body.contents;
  if (!Array.isArray(contents)) return;
  const authHeader = (reqHeaders['authorization'] || reqHeaders['Authorization'] || '') as string;
  const extraAllowedDirs = deps.allowedFileDirs
    ? []
    : (deps.extraAllowedFileDirs ??
      extractActiveWorkspaceDirsFromSystemInstruction(body, {
        deniedDirs: deps.deniedFileDirs,
        fsOps: deps.fs,
      }));
  for (const item of contents) {
    if (!item || typeof item !== 'object' || !Array.isArray(item.parts)) continue;
    await resolvePartsFileData(item.parts, authHeader, downstream, deps, extraAllowedDirs);
    if (deps.isStopping() || downstream.destroyed || downstream.writableEnded) return;
  }
}
