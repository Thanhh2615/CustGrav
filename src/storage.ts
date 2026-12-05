import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import { randomUUID } from 'crypto';
import * as path from 'path';
import { BrowserWindow } from 'electron';
import { EventEmitter } from 'events';

const TRANSIENT_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function renameWithRetry(source: string, target: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(source, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!code || !TRANSIENT_FS_CODES.has(code) || attempt >= 11) throw error;
      await delay(Math.min(5 + attempt * 5, 60));
    }
  }
}

async function writeFileAtomic(target: string, content: string): Promise<void> {
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    const handle = await fs.open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(content, 'utf-8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(temporary, target);
  } finally {
    await fs.unlink(temporary).catch(() => undefined);
  }
}

/**
 * Manages persistent storage for the application.
 * Stores key-value pairs.
 */
export class StorageManager {
  private storagePath: string;
  private defaults: Map<string, boolean> | undefined;
  private emitter: EventEmitter;
  private writeQueue: Promise<void> = Promise.resolve();
  onDidChange: (listener: (changes: Record<string, string | null>) => void) => { dispose(): void };

  constructor(storagePath: string, defaults?: Map<string, boolean>) {
    this.storagePath = storagePath;
    this.defaults = defaults;
    this.emitter = new EventEmitter();
    this.onDidChange = (listener) => {
      this.emitter.on('changed', listener);
      return {
        dispose: () => this.emitter.off('changed', listener),
      };
    };
  }

  /**
   * Gets raw items from the storage file.
   */
  async getRawItems(): Promise<Record<string, string>> {
    try {
      if (!existsSync(this.storagePath)) {
        return {};
      }
      const content = await fs.readFile(this.storagePath, 'utf-8');
      if (!content || content.trim() === '') {
        return {};
      }
      return JSON.parse(content);
    } catch (e) {
      console.error('Error reading storage items:', e);
      return {};
    }
  }

  /**
   * Gets all items from the storage, with defaults applied.
   *
   * @returns A record of key-value pairs.
   */
  async getItems(): Promise<Record<string, string | null>> {
    const items = await this.getRawItems();
    const merged: Record<string, string | null> = { ...items };
    if (this.defaults) {
      for (const [key, value] of this.defaults.entries()) {
        if (merged[key] === undefined) {
          merged[key] = String(value);
        }
      }
    }
    return merged;
  }

  /**
   * Updates items in the storage.
   *
   * @param changes A record of key-value pairs to update. If a value is null, the key will be deleted.
   */
  async updateItems(changes: Record<string, string | null>): Promise<void> {
    const run = this.writeQueue.catch(() => undefined).then(() => this.applyChanges(changes));
    this.writeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async applyChanges(changes: Record<string, string | null>): Promise<void> {
    try {
      const currentItems = await this.getRawItems();
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) {
          delete currentItems[key];
        } else {
          currentItems[key] = value;
        }
      }
      // Ensure directory exists
      const dir = path.dirname(this.storagePath);
      if (!existsSync(dir)) {
        await fs.mkdir(dir, { recursive: true });
      }
      await writeFileAtomic(this.storagePath, JSON.stringify(currentItems, null, 2));
      const windows = BrowserWindow.getAllWindows();
      for (const win of windows) {
        win.webContents.send('storage:changed', changes);
      }
      this.emitter.emit('changed', changes);
    } catch (e) {
      console.error('Error updating storage items:', e);
      throw e;
    }
  }
}
