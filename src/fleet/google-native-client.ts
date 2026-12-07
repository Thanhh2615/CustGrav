/** Read a public desktop OAuth profile from a recognized local vendor installation; never execute its code. */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export interface GoogleNativeClient {
  clientId: string;
  clientSecret: string;
  scopes: string[];
}

export interface GoogleNativeClientOptions {
  resources?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  home?: string;
  runtimeResources?: string;
}

const SUPPORTED_IDE_VERSIONS = new Set(['2.5.5', '2.6.0', '2.7.0', '2.9.0']);
const PINNED_COMMIT_BY_VERSION: Readonly<Record<string, string>> = {
  '2.5.5': 'ecfbad74d93962fc8ca485d93ab9b4f3d4cb6cf8',
};
const EXTENSION_LAYOUTS = [
  { relativePath: 'extensions/antigravity/package.json', name: 'antigravity' },
  { relativePath: 'extensions/agy/package.json', name: 'google-antigravity' },
] as const;
const MODULE_MARKER = '"out-build/vs/platform/cloudCode/common/oauthClient.js"(){"use strict";';
export const GOOGLE_NATIVE_SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/cclog',
  'https://www.googleapis.com/auth/experimentsandconfigs',
] as const;
const UNAVAILABLE =
  'A supported Antigravity IDE installation (2.5.5-2.9.0) is required for Antigravity sign-in. ' +
  'For a portable installation, set ANTIGRAVITY_IDE_RESOURCES to its resources directory and restart the service, ' +
  'or use Custom Desktop OAuth.';

function readFile(filename: string, maximum: number): string {
  const resolved = path.resolve(filename);
  let current = path.parse(resolved).root;
  for (const part of resolved.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error(UNAVAILABLE);
  }
  const handle = fs.openSync(resolved, 'r');
  try {
    const stat = fs.fstatSync(handle);
    if (!stat.isFile() || stat.size > maximum) throw new Error(UNAVAILABLE);
    const value = fs.readFileSync(handle, 'utf8');
    if (Buffer.byteLength(value) > maximum) throw new Error(UNAVAILABLE);
    return value;
  } finally {
    fs.closeSync(handle);
  }
}

function readRecognizedExtension(app: string): Record<string, unknown> {
  for (const layout of EXTENSION_LAYOUTS) {
    const extensionFile = path.join(app, layout.relativePath);
    let raw: string;
    try {
      raw = readFile(extensionFile, 1024 * 1024);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
      throw error;
    }
    const extension = JSON.parse(raw) as Record<string, unknown>;
    if (
      extension.name !== layout.name ||
      extension.publisher !== 'google' ||
      extension.main !== './dist/extension.js'
    ) {
      throw new Error(UNAVAILABLE);
    }
    return extension;
  }
  throw new Error(UNAVAILABLE);
}

function inspect(app: string): GoogleNativeClient {
  const pkg = JSON.parse(readFile(path.join(app, 'package.json'), 256 * 1024));
  const product = JSON.parse(readFile(path.join(app, 'product.json'), 1024 * 1024));
  readRecognizedExtension(app);
  const pinnedCommit =
    typeof product.ideVersion === 'string' ? PINNED_COMMIT_BY_VERSION[product.ideVersion] : undefined;
  const validCommit =
    typeof product.commit === 'string' &&
    (pinnedCommit ? product.commit === pinnedCommit : /^[a-f0-9]{7,64}$/i.test(product.commit));
  if (
    pkg.name !== 'Antigravity IDE' ||
    typeof pkg.version !== 'string' ||
    !/^\d+\.\d+\.\d+/.test(pkg.version) ||
    pkg.author?.name !== 'Google' ||
    pkg.main !== './out/main.js' ||
    product.nameShort !== 'Antigravity IDE' ||
    product.applicationName !== 'antigravity-ide' ||
    typeof product.ideVersion !== 'string' ||
    !SUPPORTED_IDE_VERSIONS.has(product.ideVersion) ||
    !validCommit
  )
    throw new Error(UNAVAILABLE);

  const source = readFile(path.join(app, 'out/main.js'), 64 * 1024 * 1024);
  const start = source.indexOf(MODULE_MARKER);
  if (start < 0 || source.indexOf(MODULE_MARKER, start + MODULE_MARKER.length) !== -1) throw new Error(UNAVAILABLE);
  const end = source.indexOf('}})', start);
  if (end < 0 || end - start > 8192) throw new Error(UNAVAILABLE);
  const body = source.slice(start + MODULE_MARKER.length, end);
  const profile =
    /^([\w$]+)="([A-Za-z0-9_.-]+\.apps\.googleusercontent\.com)",([\w$]+)="(GOCSPX-[A-Za-z0-9_-]+)",([\w$]+)="([A-Za-z0-9_.-]+\.apps\.googleusercontent\.com)",([\w$]+)="(GOCSPX-[A-Za-z0-9_-]+)",([\w$]+)=(\[[^\]]+\])$/.exec(
      body,
    );
  if (!profile) throw new Error(UNAVAILABLE);
  const [, personalId, clientId, personalSecret, clientSecret, gcpId, , gcpSecret, , scopeVariable, rawScopes] =
    profile;
  const scopes: unknown = JSON.parse(rawScopes);
  if (
    !Array.isArray(scopes) ||
    JSON.stringify(scopes) !== JSON.stringify(GOOGLE_NATIVE_SCOPES) ||
    clientId.length > 512 ||
    clientSecret.length > 2048 ||
    new Set([personalId, personalSecret, gcpId, gcpSecret, scopeVariable]).size !== 5
  )
    throw new Error(UNAVAILABLE);

  // Confirm that the first pair is actually selected by the personal-account branch.
  // Unknown vendor layouts fail closed rather than guessing which OAuth identity to use.
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const selection = `${escape(gcpId)}:${escape(personalId)},[\\w$]+=[\\w$]+\\?${escape(gcpSecret)}:${escape(personalSecret)}`;
  if (
    !new RegExp(`getLoginUrl\\([\\w$]+\\)\\{[^}]{0,500}${selection}`).test(source) ||
    !new RegExp(`exchangeCodeForToken\\([^)]*\\)\\{[^}]{0,500}${selection}`).test(source) ||
    !source.includes(`scope:${scopeVariable},state:`) ||
    !source.includes('.generateAuthUrl({access_type:"offline",') ||
    !source.includes(
      'getLocalhostRedirectUri(){return this._port===null?null:`http://localhost:${this._port}/oauth-callback`}',
    )
  )
    throw new Error(UNAVAILABLE);
  return { clientId, clientSecret, scopes: scopes as string[] };
}

export function resolveGoogleNativeClient(options: GoogleNativeClientOptions = {}): GoogleNativeClient {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const home = options.home || os.homedir();
  const explicit = options.resources || env.ANTIGRAVITY_IDE_RESOURCES;
  const runtime = options.runtimeResources ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const roots = explicit
    ? [path.resolve(explicit)]
    : [
        ...(runtime ? [runtime] : []),
        ...(platform === 'win32'
          ? [
              path.join(env.LOCALAPPDATA || path.join(home, 'AppData/Local'), 'Programs/Antigravity IDE'),
              path.join(env.LOCALAPPDATA || path.join(home, 'AppData/Local'), 'Programs/Antigravity'),
              ...(env.ProgramFiles
                ? [path.join(env.ProgramFiles, 'Antigravity IDE'), path.join(env.ProgramFiles, 'Antigravity')]
                : []),
            ]
          : platform === 'darwin'
            ? [
                '/Applications/Antigravity IDE.app',
                '/Applications/Antigravity.app',
                path.join(home, 'Applications/Antigravity IDE.app'),
                path.join(home, 'Applications/Antigravity.app'),
              ]
            : [
                '/opt/antigravity',
                '/usr/share/antigravity',
                '/usr/lib/antigravity',
                '/usr/local/lib/antigravity',
                path.join(home, '.local/share/antigravity-ide'),
              ]),
      ];
  for (const root of roots) {
    for (const app of [
      path.join(root, 'app'),
      path.join(root, 'resources/app'),
      path.join(root, 'Contents/Resources/app'),
      root,
    ]) {
      try {
        return inspect(app);
      } catch {
        /* Try other recognized install layouts without exposing vendor contents or paths. */
      }
    }
  }
  throw new Error(UNAVAILABLE);
}
