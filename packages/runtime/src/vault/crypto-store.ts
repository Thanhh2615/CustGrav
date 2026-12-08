// eslint-disable-next-line @typescript-eslint/no-var-requires
const { safeStorage, app } = (() => {
  try {
    return require('electron');
  } catch {
    return {};
  }
})();
import * as fs from 'fs';
import * as path from 'path';
import { randomBytes, createCipheriv, createDecipheriv } from 'crypto';
import * as os from 'node:os';
import log from 'electron-log';

let credentialDirectory: string | undefined;
/** Set before reading credentials when running the owned Node proxy service. */
export function configureCredentialDirectory(directory: string): void {
  credentialDirectory = path.resolve(directory);
}

export type CredentialStorageMode = 'auto' | 'portable' | 'safe-storage';

class CredentialSymlinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CredentialSymlinkError';
  }
}

export function getCredentialStorageMode(): CredentialStorageMode {
  const raw =
    typeof process !== 'undefined' && process.env && typeof process.env.CUSTGRAV_CREDENTIAL_MODE === 'string'
      ? process.env.CUSTGRAV_CREDENTIAL_MODE.trim().toLowerCase()
      : '';
  if (raw === 'portable') return 'portable';
  if (raw === 'safe-storage') return 'safe-storage';
  return 'auto';
}

function assertPathSegmentSafe(targetPath: string, expect: 'dir' | 'file'): fs.Stats | undefined {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(targetPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  if (stat.isSymbolicLink()) {
    throw new CredentialSymlinkError('Refusing to use symlinked credential key path');
  }
  if (expect === 'dir' && typeof stat.isDirectory === 'function' && !stat.isDirectory()) {
    throw new CredentialSymlinkError('Refusing to use non-directory credential key path');
  }
  if (expect === 'file' && !stat.isFile()) {
    throw new CredentialSymlinkError('Refusing to use non-regular credential key file');
  }
  return stat;
}

function resolveTrustedWalkBase(resolvedDir: string, trustedHomeBase?: string): { base: string; checkBase: boolean } {
  const isWithin = (parent: string, child: string): boolean => {
    const normalizedParent = path.resolve(parent);
    const relative = path.relative(normalizedParent, child);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  };
  if (trustedHomeBase && isWithin(trustedHomeBase, resolvedDir)) {
    return { base: path.resolve(trustedHomeBase), checkBase: true };
  }
  const tmpBase = path.resolve(os.tmpdir());
  if (isWithin(tmpBase, resolvedDir)) {
    return { base: tmpBase, checkBase: false };
  }
  const homeDir = path.resolve(app?.getPath('home') || os.homedir());
  if (isWithin(homeDir, resolvedDir)) {
    return { base: homeDir, checkBase: false };
  }
  return { base: path.parse(resolvedDir).root, checkBase: false };
}

function assertSafeKeyDirectory(directory: string, trustedHomeBase?: string): fs.Stats | undefined {
  const resolvedDir = path.resolve(directory);
  const { base, checkBase } = resolveTrustedWalkBase(resolvedDir, trustedHomeBase);
  let lastStat: fs.Stats | undefined;
  if (checkBase) {
    lastStat = assertPathSegmentSafe(base, 'dir');
    if (!lastStat) return undefined;
  }
  const relative = path.relative(base, resolvedDir);
  if (!relative) {
    return lastStat ?? assertPathSegmentSafe(resolvedDir, 'dir');
  }
  let current = base;
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const stat = assertPathSegmentSafe(current, 'dir');
    if (!stat) return undefined;
    lastStat = stat;
  }
  return lastStat;
}

function localKey(create: boolean): Buffer {
  const usingCustomDirectory = Boolean(credentialDirectory);
  const homeBase = path.resolve(app?.getPath('home') || os.homedir());
  const directory = credentialDirectory || path.join(homeBase, '.gemini', 'antigravity');
  const trustedHomeBase = usingCustomDirectory ? undefined : homeBase;
  const filename = path.join(directory, '.model-credentials-key');
  const fsConstants = (fs.constants ?? {}) as {
    O_RDONLY?: number;
    O_WRONLY?: number;
    O_CREAT?: number;
    O_EXCL?: number;
    O_NOFOLLOW?: number;
  };
  const noFollowFlag = fsConstants.O_NOFOLLOW ?? 0;

  assertSafeKeyDirectory(directory, trustedHomeBase);
  assertPathSegmentSafe(filename, 'file');

  if (create && !fs.existsSync(filename)) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const dirBeforeCreate = assertSafeKeyDirectory(directory, trustedHomeBase);
    assertPathSegmentSafe(filename, 'file');
    const writeFlags =
      (fsConstants.O_WRONLY ?? 1) | (fsConstants.O_CREAT ?? 64) | (fsConstants.O_EXCL ?? 128) | noFollowFlag;
    let createFd: number | undefined;
    try {
      createFd = fs.openSync(filename, writeFlags, 0o600);
      const createdStat = fs.fstatSync(createFd);
      if (!createdStat.isFile()) {
        throw new CredentialSymlinkError('Refusing to use non-regular credential key file');
      }
      const dirAfterCreate = assertSafeKeyDirectory(directory, trustedHomeBase);
      if (
        dirBeforeCreate &&
        dirAfterCreate &&
        (dirBeforeCreate.dev !== dirAfterCreate.dev || dirBeforeCreate.ino !== dirAfterCreate.ino)
      ) {
        throw new CredentialSymlinkError('Credential key directory changed during creation');
      }
      const newKey = randomBytes(32);
      fs.writeSync(createFd, newKey, 0, newKey.length, 0);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ELOOP') {
        throw new CredentialSymlinkError('Refusing to use symlinked credential key path');
      }
      if (code !== 'EEXIST') throw error;
    } finally {
      if (createFd !== undefined) fs.closeSync(createFd);
    }
  }

  const dirBeforeOpen = assertSafeKeyDirectory(directory, trustedHomeBase);
  const fileBeforeOpen = assertPathSegmentSafe(filename, 'file');
  let readFd: number | undefined;
  try {
    readFd = fs.openSync(filename, (fsConstants.O_RDONLY ?? 0) | noFollowFlag);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') {
      throw new CredentialSymlinkError('Refusing to use symlinked credential key path');
    }
    throw error;
  }
  try {
    const fdStat = fs.fstatSync(readFd);
    if (!fdStat.isFile()) {
      throw new CredentialSymlinkError('Refusing to use non-regular credential key file');
    }
    const dirAfterOpen = assertSafeKeyDirectory(directory, trustedHomeBase);
    if (
      dirBeforeOpen &&
      dirAfterOpen &&
      (dirBeforeOpen.dev !== dirAfterOpen.dev || dirBeforeOpen.ino !== dirAfterOpen.ino)
    ) {
      throw new CredentialSymlinkError('Credential key directory changed during read');
    }
    if (fileBeforeOpen && (fileBeforeOpen.dev !== fdStat.dev || fileBeforeOpen.ino !== fdStat.ino)) {
      throw new CredentialSymlinkError('Credential key file changed during read');
    }
    const key = fs.readFileSync(readFd);
    if (key.length !== 32) throw new Error('Invalid local credential encryption key');
    return key;
  } finally {
    fs.closeSync(readFd);
  }
}

function encryptLocal(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', localKey(true), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return 'local-gcm:' + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

/** A stored secret that anyone who can read the file can also read: clear text or the retired base64 form. */
function readable(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value !== 'none' && !/^(enc:|local-gcm:)/.test(value);
}

/**
 * Earlier releases copied the configuration to "<file>.bak" before encrypting it.
 * Remove that copy while it still holds a readable credential; leave any other file alone.
 */
export function removePlaintextBackup(filePath: string): boolean {
  const backupPath = filePath + '.bak';
  try {
    if (!fs.lstatSync(backupPath).isFile()) return false;
    const parsed = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    const models: unknown = Array.isArray(parsed) ? parsed : parsed?.models;
    if (!Array.isArray(models)) return false;
    const exposed = models.some(
      (model) =>
        model &&
        typeof model === 'object' &&
        (readable(model.apiKey) ||
          Object.values(model.customHeaders || {}).some(readable) ||
          (Array.isArray(model.googleAccounts) ? model.googleAccounts : []).some(
            (account: Record<string, unknown> | null) =>
              account && [account.accessToken, account.refreshToken, account.clientSecret].some(readable),
          )),
    );
    if (!exposed) return false;
    fs.unlinkSync(backupPath);
    log.info('[CryptoStore] Removed an unencrypted configuration backup left by an earlier release.');
    return true;
  } catch {
    // A missing or unreadable backup is not ours to judge.
    return false;
  }
}

/**
 * Checks if Electron's safeStorage API is fully functional on the current system.
 */
export function isEncryptionAvailable(): boolean {
  try {
    return !!(safeStorage && safeStorage.isEncryptionAvailable());
  } catch (_e) {
    return false;
  }
}

/**
 * Use OS-backed storage when available; otherwise AES-GCM with a local user key.
 */
export function encryptString(plainText: string): string {
  if (!plainText || plainText === 'none') return plainText;

  const mode = getCredentialStorageMode();
  if (mode === 'portable') {
    return encryptLocal(plainText);
  }

  if (mode === 'safe-storage') {
    if (!isEncryptionAvailable()) {
      throw new Error('OS safeStorage is unavailable in safe-storage credential mode');
    }
    try {
      const buffer = safeStorage.encryptString(plainText);
      return 'enc:' + buffer.toString('base64');
    } catch {
      log.error('[CryptoStore] safeStorage encryption failed in safe-storage mode.');
      throw new Error('OS safeStorage encryption failed');
    }
  }

  if (isEncryptionAvailable()) {
    try {
      const buffer = safeStorage.encryptString(plainText);
      return 'enc:' + buffer.toString('base64');
    } catch {
      log.error('[CryptoStore] safeStorage encryption failed; using local authenticated encryption.');
      return encryptLocal(plainText);
    }
  } else {
    return encryptLocal(plainText);
  }
}

/**
 * Decrypts a previously encrypted string. Handles safeStorage, base64 fallback, and plaintext gracefully.
 */
export function decryptString(encryptedText: string): string {
  if (!encryptedText || encryptedText === 'none') return encryptedText;

  if (encryptedText.startsWith('local-gcm:')) {
    try {
      const bytes = Buffer.from(encryptedText.slice(10), 'base64');
      if (bytes.length < 28) throw new Error('Truncated ciphertext');
      const cipher = createDecipheriv('aes-256-gcm', localKey(false), bytes.subarray(0, 12), { authTagLength: 16 });
      cipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
    } catch (error) {
      if (error instanceof CredentialSymlinkError) throw error;
      log.error(
        '[CryptoStore] Local credentials could not be decrypted. Check the credential key or re-enter the key.',
      );
      return 'DECRYPTION_FAILED';
    }
  }

  if (encryptedText.startsWith('enc:')) {
    const base64Data = encryptedText.substring(4);
    if (isEncryptionAvailable()) {
      try {
        const buffer = Buffer.from(base64Data, 'base64');
        return safeStorage.decryptString(buffer);
      } catch {
        log.error('[CryptoStore] OS-backed credentials could not be decrypted. Re-enter them in the model manager.');
        return 'DECRYPTION_FAILED';
      }
    } else {
      log.error(
        '[CryptoStore] OS-encrypted credentials are unavailable in this runtime. Re-enter them in its model manager.',
      );
      return 'DECRYPTION_FAILED_STORAGE_UNAVAILABLE';
    }
  } else if (encryptedText.startsWith('fallback:')) {
    const base64Data = encryptedText.substring(9);
    try {
      return Buffer.from(base64Data, 'base64').toString('utf-8');
    } catch {
      log.error('[CryptoStore] Legacy credentials could not be decoded. Re-enter them in the model manager.');
      return 'DECRYPTION_FAILED';
    }
  }

  // Plaintext (older config, not yet migrated)
  return encryptedText;
}

/** Re-protect a stored secret kept in clear or in the retired base64 form; other values are returned unchanged. */
export function protectStoredSecret(value: string): string {
  if (!readable(value)) return value;
  if (!value.startsWith('fallback:')) return encryptString(value);
  const plain = decryptString(value);
  return plain === 'DECRYPTION_FAILED' ? value : encryptString(plain);
}

export interface ModelWithKey {
  apiKey?: string;
  encrypted?: boolean;
  provider?: string;
  customHeaders?: Record<string, string>;
  encryptedHeaders?: boolean;
  googleAccounts?: Array<Record<string, unknown>>;
  encryptedGoogleAccounts?: boolean;
  [key: string]: unknown;
}

type SecretMigrationResult = { migrated: true; value: string } | { migrated: false; value: unknown };

function migrateSecretFieldToPortable(value: unknown): SecretMigrationResult {
  if (typeof value !== 'string' || !value || value === 'none' || value.startsWith('local-gcm:')) {
    return { value, migrated: false };
  }
  const plain = value.startsWith('enc:') || value.startsWith('fallback:') ? decryptString(value) : value;
  if (!plain || plain === 'DECRYPTION_FAILED' || plain === 'DECRYPTION_FAILED_STORAGE_UNAVAILABLE') {
    return { value, migrated: false };
  }
  return { value: encryptLocal(plain), migrated: true };
}

export function migrateModelSecretsToPortable(models: ModelWithKey[] | null): {
  models: ModelWithKey[];
  migratedCount: number;
} {
  if (!models || !Array.isArray(models)) return { models: [], migratedCount: 0 };
  let migratedCount = 0;
  const migratedModels = models.map((model) => {
    const next: ModelWithKey = { ...model };
    const apiKeyResult = migrateSecretFieldToPortable(next.apiKey);
    if (apiKeyResult.migrated) {
      next.apiKey = apiKeyResult.value;
      next.encrypted = true;
      migratedCount += 1;
    }
    if (next.customHeaders && typeof next.customHeaders === 'object' && !Array.isArray(next.customHeaders)) {
      let headersChanged = false;
      const nextHeaderEntries: Array<[string, string]> = [];
      for (const [key, value] of Object.entries(next.customHeaders)) {
        const headerResult = migrateSecretFieldToPortable(value);
        if (headerResult.migrated) {
          nextHeaderEntries.push([key, headerResult.value]);
          headersChanged = true;
          migratedCount += 1;
        } else {
          nextHeaderEntries.push([key, value]);
        }
      }
      if (headersChanged) {
        next.customHeaders = Object.fromEntries(nextHeaderEntries);
        next.encryptedHeaders = true;
      }
    }
    if (Array.isArray(next.googleAccounts)) {
      let accountsChanged = false;
      const nextAccounts = next.googleAccounts.map((account) => {
        if (!account || typeof account !== 'object') return account;
        const copy = { ...account };
        let accountChanged = false;
        for (const field of ['accessToken', 'refreshToken', 'clientSecret'] as const) {
          const fieldResult = migrateSecretFieldToPortable(copy[field]);
          if (fieldResult.migrated) {
            copy[field] = fieldResult.value;
            accountChanged = true;
            accountsChanged = true;
            migratedCount += 1;
          }
        }
        return accountChanged ? copy : account;
      });
      if (accountsChanged) {
        next.googleAccounts = nextAccounts;
        next.encryptedGoogleAccounts = true;
      }
    }
    return next;
  });
  return { models: migratedModels, migratedCount };
}

/**
 * Iterates through a list of custom models and encrypts their API keys.
 */
export function encryptModels(models: ModelWithKey[] | null): ModelWithKey[] {
  if (!models || !Array.isArray(models)) return [];
  return models.map((model) => {
    if (model.apiKey && model.apiKey !== 'none' && !model.encrypted) {
      return {
        ...model,
        apiKey: encryptString(model.apiKey),
        encrypted: true,
      };
    }
    return model;
  });
}

/**
 * Iterates through a list of custom models and decrypts their API keys for in-memory use.
 */
export function decryptModels(models: ModelWithKey[] | null): ModelWithKey[] {
  if (!models || !Array.isArray(models)) return [];
  return models.map((model) => {
    if (model.encrypted) {
      return {
        ...model,
        apiKey: decryptString(model.apiKey as string),
        encrypted: false,
      };
    }
    return model;
  });
}
