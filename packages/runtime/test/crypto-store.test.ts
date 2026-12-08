import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as crypto from 'node:crypto';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(fs.readFileSync(path.resolve('packages/runtime/src/vault/crypto-store.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const directories: string[] = [];
function fixture(
  available = false,
  failEncryption = false,
  failDecryption = false,
  options: { env?: Record<string, string | undefined>; fsOverride?: typeof fs } = {},
) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-crypto-'));
  directories.push(directory);
  const logs: unknown[][] = [];
  const api = {} as {
    configureCredentialDirectory(dir: string): void;
    getCredentialStorageMode(): 'auto' | 'portable' | 'safe-storage';
    encryptString(value: string): string;
    decryptString(value: string): string;
    protectStoredSecret(value: string): string;
    removePlaintextBackup(filePath: string): boolean;
    migrateModelSecretsToPortable(models: Record<string, unknown>[]): {
      models: Record<string, unknown>[];
      migratedCount: number;
    };
  };
  const dependencies: Record<string, unknown> = {
    fs: options.fsOverride ?? fs,
    path,
    crypto,
    'node:os': os,
    'electron-log': { info: (...args: unknown[]) => logs.push(args), error: (...args: unknown[]) => logs.push(args) },
    electron: {
      app: { getPath: () => directory },
      safeStorage: {
        isEncryptionAvailable: () => available,
        encryptString: (value: string) => {
          if (failEncryption) throw new Error('sensitive-provider-token');
          return Buffer.from(`os:${value}`);
        },
        decryptString: (value: Buffer) => {
          if (failDecryption) throw new Error('sensitive-provider-token');
          return value.toString().slice(3);
        },
      },
    },
  };
  runInNewContext(source, {
    exports: api,
    require: (id: string) => {
      if (!(id in dependencies)) throw new Error(`Unexpected import: ${id}`);
      return dependencies[id];
    },
    Buffer,
    process: { env: options.env ?? {} },
    console: { log() {}, error() {} },
  });
  return { ...api, logs, directory, keyPath: path.join(directory, '.gemini', 'antigravity', '.model-credentials-key') };
}
afterEach(() => {
  for (const directory of directories.splice(0)) {
    if (path.dirname(directory) !== path.resolve(os.tmpdir()) || !path.basename(directory).startsWith('agy-crypto-'))
      throw new Error('Invalid fixture path');
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
describe('credential encryption', () => {
  it('uses randomized authenticated encryption when OS storage is unavailable', () => {
    const codec = fixture();
    const first = codec.encryptString('secret-token');
    const second = codec.encryptString('secret-token');
    expect(first).toMatch(/^local-gcm:/);
    expect(second).not.toBe(first);
    expect(codec.decryptString(first)).toBe('secret-token');
    expect(fs.readFileSync(codec.keyPath)).toHaveLength(32);
    const tampered = Buffer.from(first.slice(10), 'base64');
    tampered[tampered.length - 1] ^= 1;
    expect(codec.decryptString(`local-gcm:${tampered.toString('base64')}`)).toBe('DECRYPTION_FAILED');
  });
  it('fails closed for missing, replaced or truncated encryption data', () => {
    const codec = fixture();
    const encrypted = codec.encryptString('secret');
    fs.writeFileSync(codec.keyPath, crypto.randomBytes(32));
    expect(codec.decryptString(encrypted)).toBe('DECRYPTION_FAILED');
    fs.unlinkSync(codec.keyPath);
    expect(codec.decryptString(encrypted)).toBe('DECRYPTION_FAILED');
    expect(fs.existsSync(codec.keyPath)).toBe(false);
    expect(codec.decryptString('local-gcm:AA==')).toBe('DECRYPTION_FAILED');
    expect(codec.decryptString('enc:AA==')).toBe('DECRYPTION_FAILED_STORAGE_UNAVAILABLE');
  });
  it('prefers OS storage and can still read legacy configuration', () => {
    const codec = fixture(true);
    const encrypted = codec.encryptString('secret');
    expect(encrypted).toMatch(/^enc:/);
    expect(codec.decryptString(encrypted)).toBe('secret');
    expect(fs.existsSync(codec.keyPath)).toBe(false);
    expect(codec.decryptString('fallback:c2VjcmV0')).toBe('secret');
    expect(codec.decryptString('plain-old-key')).toBe('plain-old-key');
  });
  it('uses authenticated fallback when OS encryption throws', () => {
    const codec = fixture(true, true);
    const encrypted = codec.encryptString('secret');
    expect(encrypted).toMatch(/^local-gcm:/);
    expect(codec.decryptString(encrypted)).toBe('secret');
    expect(codec.logs.flat().join(' ')).toContain('safeStorage encryption failed');
    expect(JSON.stringify(codec.logs)).not.toContain('sensitive-provider-token');
  });
  it('reports credential failures through the logger without raw exception details', () => {
    const codec = fixture(true, false, true);
    expect(codec.decryptString('enc:c2VjcmV0')).toBe('DECRYPTION_FAILED');
    expect(codec.logs.flat().join(' ')).toContain('OS-backed credentials could not be decrypted');
    expect(JSON.stringify(codec.logs)).not.toContain('sensitive-provider-token');
  });
  it('re-protects secrets stored in clear or in the retired base64 form', () => {
    const codec = fixture();
    for (const stored of ['plain-old-key', 'fallback:c2VjcmV0']) {
      const upgraded = codec.protectStoredSecret(stored);
      expect(upgraded).toMatch(/^local-gcm:/);
      expect(codec.decryptString(upgraded)).toBe(stored === 'plain-old-key' ? 'plain-old-key' : 'secret');
    }
    const current = codec.encryptString('secret');
    expect(codec.protectStoredSecret(current)).toBe(current);
    expect(codec.protectStoredSecret('enc:AA==')).toBe('enc:AA==');
    expect(codec.protectStoredSecret('none')).toBe('none');
    expect(codec.protectStoredSecret('')).toBe('');
  });

  it('refuses symlinked parent/ancestor directories, symlinked keyfiles, non-directory parents, and non-regular keyfiles', () => {
    const sampleCipher = 'local-gcm:' + Buffer.alloc(32).toString('base64');

    // 1) Parent and ancestor directory symlink/junction (real link when OS permits, deterministic lstatSync fallback on EPERM/EACCES)
    const parentCodec = fixture(false);
    const realTargetDir = path.join(parentCodec.directory, 'real-dir');
    const linkDir = path.join(parentCodec.directory, 'linked-dir');
    fs.mkdirSync(path.join(realTargetDir, 'nested'), { recursive: true });
    let usedRealDirLink = false;
    try {
      fs.symlinkSync(realTargetDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
      usedRealDirLink = true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EACCES') throw error;
    }

    if (usedRealDirLink) {
      parentCodec.configureCredentialDirectory(linkDir);
      expect(() => parentCodec.encryptString('secret')).toThrow(/symlink/i);
      expect(() => parentCodec.decryptString(sampleCipher)).toThrow(/symlink/i);

      // Ancestor directory symlink (linked-dir/nested) must also be rejected.
      parentCodec.configureCredentialDirectory(path.join(linkDir, 'nested'));
      expect(() => parentCodec.encryptString('secret')).toThrow(/symlink/i);
      expect(() => parentCodec.decryptString(sampleCipher)).toThrow(/symlink/i);
    } else {
      const fakeDirSymlinkFs = {
        ...fs,
        lstatSync: (target: fs.PathLike, ...rest: unknown[]) => {
          if (path.basename(String(target)) === 'linked-dir') {
            return {
              isSymbolicLink: () => true,
              isDirectory: () => false,
              isFile: () => false,
            } as unknown as fs.Stats;
          }
          return (fs.lstatSync as (...args: unknown[]) => fs.Stats)(target, ...rest);
        },
      } as typeof fs;
      const guardedDirCodec = fixture(false, false, false, { fsOverride: fakeDirSymlinkFs });
      guardedDirCodec.configureCredentialDirectory(path.join(guardedDirCodec.directory, 'linked-dir', 'nested'));
      expect(() => guardedDirCodec.encryptString('secret')).toThrow(/symlink/i);
      expect(() => guardedDirCodec.decryptString(sampleCipher)).toThrow(/symlink/i);
    }

    // 2) Key file symlink (real symlink when OS allows, deterministic lstatSync fallback on Windows EPERM)
    const fileCodecBase = fixture(false);
    const keyDir = path.dirname(fileCodecBase.keyPath);
    fs.mkdirSync(keyDir, { recursive: true });
    const outsideKey = path.join(fileCodecBase.directory, 'outside-key');
    fs.writeFileSync(outsideKey, crypto.randomBytes(32));
    let usedRealFileSymlink = false;
    try {
      fs.symlinkSync(outsideKey, fileCodecBase.keyPath, 'file');
      usedRealFileSymlink = true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EACCES') throw error;
    }

    if (usedRealFileSymlink) {
      expect(() => fileCodecBase.encryptString('secret')).toThrow(/symlink/i);
      expect(() => fileCodecBase.decryptString(sampleCipher)).toThrow(/symlink/i);
    } else {
      const fakeFileSymlinkFs = {
        ...fs,
        lstatSync: (target: fs.PathLike, ...rest: unknown[]) => {
          if (path.basename(String(target)) === '.model-credentials-key') {
            return {
              isSymbolicLink: () => true,
              isDirectory: () => false,
              isFile: () => false,
            } as unknown as fs.Stats;
          }
          return (fs.lstatSync as (...args: unknown[]) => fs.Stats)(target, ...rest);
        },
      } as typeof fs;
      const guardedFileCodec = fixture(false, false, false, { fsOverride: fakeFileSymlinkFs });
      expect(() => guardedFileCodec.encryptString('secret')).toThrow(/symlink/i);
      expect(() => guardedFileCodec.decryptString(sampleCipher)).toThrow(/symlink/i);
    }

    // 3) Parent directory path is a regular file (not a directory)
    const fileParentCodec = fixture(false);
    const notADir = path.join(fileParentCodec.directory, 'not-a-dir');
    fs.writeFileSync(notADir, 'not a directory');
    fileParentCodec.configureCredentialDirectory(notADir);
    expect(() => fileParentCodec.encryptString('secret')).toThrow(/non-directory/i);
    expect(() => fileParentCodec.decryptString(sampleCipher)).toThrow(/non-directory/i);

    // 4) Key file path is a directory (non-regular file)
    const dirKeyCodec = fixture(false);
    fs.mkdirSync(dirKeyCodec.keyPath, { recursive: true });
    expect(() => dirKeyCodec.encryptString('secret')).toThrow(/non-regular/i);
    expect(() => dirKeyCodec.decryptString(sampleCipher)).toThrow(/non-regular/i);
  });

  it('encrypts with local-gcm: when CUSTGRAV_CREDENTIAL_MODE=portable even when safeStorage is available, and migrates secrets cleanly', () => {
    const desktopPortable = fixture(true, false, false, { env: { CUSTGRAV_CREDENTIAL_MODE: 'portable' } });
    expect(desktopPortable.getCredentialStorageMode()).toBe('portable');
    const portableCipher = desktopPortable.encryptString('cross-runtime-secret');
    expect(portableCipher).toMatch(/^local-gcm:/);

    // Standalone Node (safeStorage unavailable) reading the same credential directory decrypts cleanly
    const standaloneNode = fixture(false);
    standaloneNode.configureCredentialDirectory(path.dirname(desktopPortable.keyPath));
    expect(standaloneNode.decryptString(portableCipher)).toBe('cross-runtime-secret');

    // Default auto mode with safeStorage available still uses enc: without creating keyfile
    const desktopAuto = fixture(true);
    expect(desktopAuto.getCredentialStorageMode()).toBe('auto');
    const osCipher = desktopAuto.encryptString('os-only-secret');
    expect(osCipher).toMatch(/^enc:/);
    expect(fs.existsSync(desktopAuto.keyPath)).toBe(false);

    // migrateModelSecretsToPortable converts enc: secrets across apiKey, customHeaders, and googleAccounts into local-gcm:
    const inputModels = [
      {
        name: 'models/a',
        apiKey: desktopAuto.encryptString('key-a'),
        encrypted: true,
        customHeaders: { 'X-Token': desktopAuto.encryptString('hdr-a') },
        encryptedHeaders: true,
        googleAccounts: [
          {
            id: 'acc-1',
            accessToken: desktopAuto.encryptString('tok-a'),
            refreshToken: desktopAuto.encryptString('ref-a'),
            clientSecret: desktopAuto.encryptString('sec-a'),
          },
        ],
        encryptedGoogleAccounts: true,
      },
    ];
    const snapshot = structuredClone(inputModels);
    const migrated = desktopAuto.migrateModelSecretsToPortable(inputModels);
    expect(migrated.migratedCount).toBe(5);
    expect(inputModels).toEqual(snapshot);
    const out = migrated.models[0] as Record<string, unknown>;
    expect(out.apiKey).toMatch(/^local-gcm:/);
    expect((out.customHeaders as Record<string, string>)['X-Token']).toMatch(/^local-gcm:/);
    const acc = (out.googleAccounts as Record<string, string>[])[0];
    expect(acc.accessToken).toMatch(/^local-gcm:/);
    expect(acc.refreshToken).toMatch(/^local-gcm:/);
    expect(acc.clientSecret).toMatch(/^local-gcm:/);
    expect(desktopAuto.decryptString(out.apiKey as string)).toBe('key-a');
    expect(desktopAuto.decryptString((out.customHeaders as Record<string, string>)['X-Token'])).toBe('hdr-a');
    expect(desktopAuto.decryptString(acc.refreshToken)).toBe('ref-a');
  });
});
describe('leftover configuration backup', () => {
  const write = (codec: ReturnType<typeof fixture>, value: unknown) => {
    const file = path.join(codec.directory, 'custom_models.json');
    fs.writeFileSync(`${file}.bak`, typeof value === 'string' ? value : JSON.stringify(value));
    return file;
  };
  it.each([
    ['an API key', { models: [{ name: 'models/a', apiKey: 'plain-old-key' }] }],
    ['a retired base64 key', { models: [{ name: 'models/a', apiKey: 'fallback:c2VjcmV0', encrypted: true }] }],
    ['a header value', { models: [{ name: 'models/a', apiKey: 'none', customHeaders: { 'X-Key': 'plain' } }] }],
    ['an account token', { models: [{ name: 'models/a', googleAccounts: [{ refreshToken: 'plain-refresh' }] }] }],
  ])('removes a backup that still holds %s in readable form', (_name, value) => {
    const codec = fixture();
    const file = write(codec, value);
    expect(codec.removePlaintextBackup(file)).toBe(true);
    expect(fs.existsSync(`${file}.bak`)).toBe(false);
    expect(JSON.stringify(codec.logs)).not.toMatch(/plain|c2VjcmV0/);
  });
  it('keeps a backup that holds no readable credential, and anything it cannot parse', () => {
    const codec = fixture();
    const protectedKey = codec.encryptString('secret');
    for (const value of [
      {
        models: [
          { name: 'models/a', apiKey: protectedKey, encrypted: true },
          { name: 'models/b', apiKey: 'none' },
        ],
      },
      '{not json',
      { unrelated: true },
    ]) {
      const file = write(codec, value);
      expect(codec.removePlaintextBackup(file)).toBe(false);
      expect(fs.existsSync(`${file}.bak`)).toBe(true);
    }
    expect(codec.removePlaintextBackup(path.join(codec.directory, 'missing.json'))).toBe(false);
  });
});
