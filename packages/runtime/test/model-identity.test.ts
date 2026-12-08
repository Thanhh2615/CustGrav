import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    openSync: vi.fn(actual.openSync),
    writeFileSync: vi.fn(actual.writeFileSync),
    unlinkSync: vi.fn(actual.unlinkSync),
  };
});
import {
  allocateModelIdentities,
  EXTENDED_NATIVE_MODEL_CAPACITY,
  getIdentityMemoStats,
  isOwnedCustomPlaceholder,
  legacyPlaceholderId,
  NATIVE_MODEL_CAPACITY,
  placeholderIndex,
} from '../src/catalog/model-identity';
import { catalogModelSlug, localModelSlug } from '../src/engine/model-catalog';

const directories: string[] = [];
function directory() {
  const value = fs.mkdtempSync(path.join(tmpdir(), 'agy-identity-'));
  directories.push(value);
  return value;
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const value of directories.splice(0)) {
    if (path.dirname(value) !== path.resolve(tmpdir()) || !path.basename(value).startsWith('agy-identity-'))
      throw new Error('Unexpected cleanup path');
    fs.rmSync(value, { recursive: true, force: true });
  }
});
const model = (name: string, displayName = name) => ({
  name: `models/${name}`,
  displayName,
  externalModelName: 'shared-upstream',
});

describe('persistent native model identities', () => {
  it('allocates 300 distinct enums even when every display label and external model are identical', () => {
    const models = Array.from({ length: 300 }, (_, index) => model(`variant-${index}`, 'Shared model'));
    const identities = allocateModelIdentities(directory(), models);
    expect(new Set(identities.map((item) => item.placeholderId)).size).toBe(300);
    expect(new Set(identities.map((item) => item.catalogId)).size).toBe(300);
    expect(identities.every((item) => item.placeholderValue! >= 1000 && item.placeholderValue! <= 1650)).toBe(true);
  });

  it('preserves assignments after reload, reordering, label edits and another model with the same legacy hash', () => {
    const dir = directory();
    const initial = [model('first', 'Identical'), model('second', 'Identical')];
    const first = allocateModelIdentities(dir, initial);
    const changed = allocateModelIdentities(dir, [
      model('new', 'Identical'),
      { ...initial[1], displayName: 'Renamed' },
      initial[0],
    ]);
    for (const entry of first)
      expect(changed.find((item) => item.name === entry.name)?.placeholderId).toBe(entry.placeholderId);
  });

  it('retains an unambiguous legacy enum and never gives a deleted model selection to a different model', () => {
    const dir = directory();
    const original = model('first', 'Known label');
    const first = allocateModelIdentities(dir, [original])[0];
    expect(first.placeholderId).toBe(legacyPlaceholderId(original));
    allocateModelIdentities(dir, []);
    const second = allocateModelIdentities(dir, [model('replacement', 'Known label')])[0];
    expect(second.placeholderId).not.toBe(first.placeholderId);
    expect(allocateModelIdentities(dir, [original])[0].placeholderId).toBe(first.placeholderId);
  });

  it('reserves numeric and symbolic native enums and keeps the reservation during offline fallback', () => {
    const dir = directory();
    const original = model('first');
    const initial = allocateModelIdentities(dir, [original])[0];
    const native = { models: { googleA: { model: initial.placeholderId }, googleB: { model: 1000 } } };
    const updated = allocateModelIdentities(dir, [original], native)[0];
    expect(updated.placeholderId).not.toBe(initial.placeholderId);
    expect(updated.placeholderValue).not.toBe(1000);
    expect(allocateModelIdentities(dir, [original])[0]).toEqual(updated);
  });

  it('reclaims oldest tombstoned slots only when all 651 slots are full while keeping active assignments unchanged', () => {
    const dir = directory();
    const initial = Array.from({ length: NATIVE_MODEL_CAPACITY }, (_, index) => model(`old-${index}`, `Old ${index}`));
    const first = allocateModelIdentities(dir, initial);
    expect(first.every((item) => item.placeholderId)).toBe(true);
    const activeExpected = first.find((item) => item.name === 'models/old-0')?.placeholderId;

    const next = allocateModelIdentities(dir, [model('old-0', 'Old 0'), model('fresh-model', 'Fresh')]);
    expect(next.find((item) => item.name === 'models/old-0')?.placeholderId).toBe(activeExpected);
    const fresh = next.find((item) => item.name === 'models/fresh-model');
    expect(fresh?.placeholderId).toMatch(/^MODEL_PLACEHOLDER_M\d+$/);
    expect(fresh?.placeholderId).not.toBe(activeExpected);
    expect(fresh?.catalogId).toBeTruthy();
  });

  it('leaves overflow model unallocated when all 651 slots are occupied by active models', () => {
    const dir = directory();
    const active652 = Array.from({ length: NATIVE_MODEL_CAPACITY + 1 }, (_, index) =>
      model(`active-${index}`, `Active ${index}`),
    );
    const allocated = allocateModelIdentities(dir, active652);
    const assigned = allocated.filter((item) => item.placeholderId !== undefined);
    const unallocated = allocated.filter((item) => item.placeholderId === undefined);
    expect(assigned).toHaveLength(NATIVE_MODEL_CAPACITY);
    expect(unallocated).toHaveLength(1);
    expect(unallocated[0]?.placeholderValue).toBeUndefined();
    expect(unallocated[0]?.catalogId).toBeTruthy();
  });

  it('never persists keys, endpoints or other model properties in identity metadata', () => {
    const dir = directory();
    allocateModelIdentities(dir, [
      {
        ...model('private'),
        apiKey: 'secret-key',
        apiUrl: 'https://private.example',
        prompt: 'private prompt',
      } as ReturnType<typeof model>,
    ]);
    const metadata = fs.readFileSync(path.join(dir, 'custom_model_identities.json'), 'utf8');
    expect(metadata).not.toMatch(/secret-key|private\.example|private prompt|apiKey|apiUrl/);
    expect(metadata).toContain('models/private');
  });

  it('fails closed on corrupt metadata and a held cross-process allocation lock', () => {
    const dir = directory();
    const filename = path.join(dir, 'custom_model_identities.json');
    fs.writeFileSync(filename, '{broken');
    expect(() => allocateModelIdentities(dir, [model('one')])).toThrow();
    expect(fs.readFileSync(filename, 'utf8')).toBe('{broken');
    expect(fs.existsSync(path.join(dir, 'custom_model_identities.lock'))).toBe(false);
    fs.writeFileSync(
      path.join(dir, 'custom_model_identities.lock'),
      JSON.stringify({ pid: process.pid, token: 'another owner' }),
    );
    expect(() => allocateModelIdentities(dir, [model('one')])).toThrow('another process');
    expect(fs.readFileSync(filename, 'utf8')).toBe('{broken');
  });

  it('prevents an external alias from shadowing another saved model local alias', () => {
    const first = model('first');
    const duplicate = model('duplicate');
    const shadow = { ...model('shadow'), externalModelName: localModelSlug(first).slice('custom-'.length) };
    const models = [first, duplicate, shadow];
    expect(new Set(models.map((entry) => catalogModelSlug(entry, models))).size).toBe(3);
  });

  it('reclaims a stale custom_model_identities.lock left by a dead PID instead of throwing', () => {
    const dir = directory();
    const lockfile = path.join(dir, 'custom_model_identities.lock');
    fs.writeFileSync(lockfile, JSON.stringify({ pid: 99999999, token: 'dead', createdAt: 0 }));
    const allocated = allocateModelIdentities(dir, [model('alpha', 'Alpha')]);
    expect(allocated[0]?.placeholderId).toBe(legacyPlaceholderId(model('alpha', 'Alpha')));
    expect(fs.existsSync(lockfile)).toBe(false);
  });

  it('accepts only verified enum values', () => {
    expect(NATIVE_MODEL_CAPACITY).toBe(651);
    expect(EXTENDED_NATIVE_MODEL_CAPACITY).toBe(1651);
    expect(placeholderIndex('MODEL_PLACEHOLDER_M650')).toBe(650);
    expect(placeholderIndex(1650)).toBe(650);
    expect(placeholderIndex('MODEL_PLACEHOLDER_M651')).toBe(651);
    expect(placeholderIndex(1651)).toBe(651);
    expect(placeholderIndex('MODEL_PLACEHOLDER_M1650')).toBe(1650);
    expect(placeholderIndex(2650)).toBe(1650);
    for (const input of [999, 2651, 1000.5, 'MODEL_PLACEHOLDER_M1651', 'MODEL_PLACEHOLDER_M-1', '1000', null])
      expect(placeholderIndex(input)).toBeUndefined();
    expect(placeholderIndex('MODEL_PLACEHOLDER_M650', NATIVE_MODEL_CAPACITY)).toBe(650);
    for (const input of [1651, 'MODEL_PLACEHOLDER_M651', 2650, 'MODEL_PLACEHOLDER_M1650'])
      expect(placeholderIndex(input, NATIVE_MODEL_CAPACITY)).toBeUndefined();
  });

  it('exhausts 0..650 before spilling into 651..1650 and caps at EXTENDED_NATIVE_MODEL_CAPACITY', () => {
    const dir = directory();
    const models656 = Array.from({ length: NATIVE_MODEL_CAPACITY + 5 }, (_, index) =>
      model(`ext-${index}`, `Ext ${index}`),
    );
    const allocated = allocateModelIdentities(dir, models656, undefined, {
      capacity: EXTENDED_NATIVE_MODEL_CAPACITY,
    });
    const indices = allocated.map((item) => placeholderIndex(item.placeholderId));
    expect(indices.every((idx) => idx !== undefined)).toBe(true);
    expect(new Set(indices).size).toBe(NATIVE_MODEL_CAPACITY + 5);

    const legacySlots = new Set(indices.filter((idx): idx is number => idx !== undefined && idx < NATIVE_MODEL_CAPACITY));
    const extendedSlots = indices.filter((idx): idx is number => idx !== undefined && idx >= NATIVE_MODEL_CAPACITY);
    expect(legacySlots.size).toBe(NATIVE_MODEL_CAPACITY);
    expect(extendedSlots).toHaveLength(5);
    expect(extendedSlots.every((idx) => idx >= NATIVE_MODEL_CAPACITY && idx < EXTENDED_NATIVE_MODEL_CAPACITY)).toBe(true);

    const capDir = directory();
    const models1652 = Array.from({ length: EXTENDED_NATIVE_MODEL_CAPACITY + 1 }, (_, index) =>
      model(`cap-${index}`, `Cap ${index}`),
    );
    const capped = allocateModelIdentities(capDir, models1652, undefined, {
      capacity: EXTENDED_NATIVE_MODEL_CAPACITY,
    });
    const assigned = capped.filter((item) => item.placeholderId !== undefined);
    const overflow = capped.filter((item) => item.placeholderId === undefined);
    expect(assigned).toHaveLength(EXTENDED_NATIVE_MODEL_CAPACITY);
    expect(overflow).toHaveLength(1);
    expect(overflow[0]?.catalogId).toBeTruthy();
  }, 20_000);

  it('auto-upgrades capacity when upstream reserves M651..M1650 and preserves extended capacity offline', () => {
    const dir = directory();
    const upstream238 = {
      models: {
        nativeExtA: { model: 'MODEL_PLACEHOLDER_M700' },
        nativeExtB: { model: 2650 },
      },
    };
    const models653 = Array.from({ length: NATIVE_MODEL_CAPACITY + 2 }, (_, index) =>
      model(`up-${index}`, `Up ${index}`),
    );
    const allocated = allocateModelIdentities(dir, models653, upstream238);
    expect(allocated.every((item) => item.placeholderId !== undefined)).toBe(true);
    const indices = allocated.map((item) => placeholderIndex(item.placeholderId)!);
    expect(new Set(indices).size).toBe(NATIVE_MODEL_CAPACITY + 2);
    expect(indices).not.toContain(700);
    expect(indices).not.toContain(1650);
    expect(indices.filter((idx) => idx < NATIVE_MODEL_CAPACITY)).toHaveLength(NATIVE_MODEL_CAPACITY);
    expect(indices.filter((idx) => idx >= NATIVE_MODEL_CAPACITY)).toHaveLength(2);
    expect(isOwnedCustomPlaceholder(dir, 'MODEL_PLACEHOLDER_M700')).toBe(false);
    expect(isOwnedCustomPlaceholder(dir, 'MODEL_PLACEHOLDER_M1650')).toBe(false);

    const offlineAdded = allocateModelIdentities(dir, [...models653, model('offline-extra', 'Offline Extra')]);
    const extra = offlineAdded.find((item) => item.name === 'models/offline-extra');
    const extraIdx = placeholderIndex(extra?.placeholderId);
    expect(extraIdx).toBeGreaterThanOrEqual(NATIVE_MODEL_CAPACITY);
    expect(extraIdx).toBeLessThan(EXTENDED_NATIVE_MODEL_CAPACITY);
    expect(extraIdx).not.toBe(700);
    expect(extraIdx).not.toBe(1650);
  });

  it('memoizes repeated unchanged identity reads without acquiring the lock file, while failing closed on lock or file change', () => {
    const dir = directory();
    const list = [model('alpha', 'Alpha'), model('beta', 'Beta')];
    const before = getIdentityMemoStats();

    const first = allocateModelIdentities(dir, list);
    const afterFirst = getIdentityMemoStats();
    expect(afterFirst.misses).toBe(before.misses + 1);

    // Repeated calls with identical models & unchanged metadata file must hit memo without acquiring .lock
    const second = allocateModelIdentities(dir, list);
    const third = allocateModelIdentities(dir, list);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    const afterHits = getIdentityMemoStats();
    expect(afterHits.misses).toBe(afterFirst.misses);
    expect(afterHits.hits).toBe(afterFirst.hits + 2);

    // Mutating returned array must not corrupt memoized state
    second[0].catalogId = 'mutated';
    expect(allocateModelIdentities(dir, list)[0].catalogId).toBe(first[0].catalogId);

    // Presence of a lockfile must bypass memo and fail closed
    const lockfile = path.join(dir, 'custom_model_identities.lock');
    fs.writeFileSync(lockfile, JSON.stringify({ pid: process.pid, token: 'external' }));
    expect(() => allocateModelIdentities(dir, list)).toThrow('another process');
    fs.unlinkSync(lockfile);

    // Corrupting the file on disk must invalidate memo and fail closed
    fs.writeFileSync(path.join(dir, 'custom_model_identities.json'), '{broken');
    expect(() => allocateModelIdentities(dir, list)).toThrow();
  });

  it('retries transient EEXIST briefly and cleans up lockfile if writeFileSync throws', () => {
    const dir = directory();
    const lockfile = path.join(dir, 'custom_model_identities.lock');
    let attempts = 0;
    const openMock = vi.mocked(fs.openSync);
    const realOpen = openMock.getMockImplementation()!;
    openMock.mockImplementation((...args) => {
      if (String(args[0]) === lockfile && attempts++ < 2) {
        throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
      }
      return realOpen(...args);
    });
    try {
      const allocated = allocateModelIdentities(dir, [model('retry-ok')]);
      expect(allocated[0].placeholderId).toMatch(/^MODEL_PLACEHOLDER_M\d+$/);
      expect(fs.existsSync(lockfile)).toBe(false);
    } finally {
      openMock.mockImplementation(realOpen);
    }

    const writeMock = vi.mocked(fs.writeFileSync);
    const realWrite = writeMock.getMockImplementation()!;
    writeMock.mockImplementationOnce((...args) => {
      if (typeof args[0] === 'number') throw new Error('ENOSPC: disk full');
      return realWrite(...args);
    });
    try {
      expect(() => allocateModelIdentities(dir, [model('disk-full')])).toThrow('ENOSPC');
      expect(fs.existsSync(lockfile)).toBe(false);
    } finally {
      writeMock.mockImplementation(realWrite);
    }
  });

  it('retries transient EBUSY/EPERM unlinkSync contention when releasing lockfile', () => {
    const dir = directory();
    const lockfile = path.join(dir, 'custom_model_identities.lock');
    let unlinkFailures = 0;
    const unlinkMock = vi.mocked(fs.unlinkSync);
    const realUnlink = unlinkMock.getMockImplementation()!;
    unlinkMock.mockImplementation((target) => {
      if (String(target) === lockfile && unlinkFailures < 2) {
        unlinkFailures += 1;
        const code = unlinkFailures === 1 ? 'EBUSY' : 'EPERM';
        throw Object.assign(new Error(`${code}: temporary lock`), { code });
      }
      return realUnlink(target);
    });
    try {
      const allocated = allocateModelIdentities(dir, [model('unlink-retry')]);
      expect(allocated[0].placeholderId).toMatch(/^MODEL_PLACEHOLDER_M\d+$/);
      expect(unlinkFailures).toBe(2);
      expect(fs.existsSync(lockfile)).toBe(false);
    } finally {
      unlinkMock.mockImplementation(realUnlink);
    }
  });
});
