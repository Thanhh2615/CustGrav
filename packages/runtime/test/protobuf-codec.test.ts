import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
  PROTO_INT32_MAX,
  encodeModelEntryForGetModels,
  encodeProtoBuf,
  encodeVarint,
  extractFieldMapping,
  findModelEntryFieldTag,
  parseProto,
  readVarint,
  toProtoInt32,
  type ProtoField,
} from '../src/engine/protobuf-codec';
import { resolveFormatForCatalog } from '../src/engine/catalog-injector';

describe('protobufCodec', () => {
  describe('toProtoInt32', () => {
    it('floors valid positive numbers and clamps to PROTO_INT32_MAX', () => {
      expect(toProtoInt32(128_000, 1024)).toBe(128_000);
      expect(toProtoInt32(4096.9, 1024)).toBe(4096);
      expect(toProtoInt32(PROTO_INT32_MAX + 500, 1024)).toBe(PROTO_INT32_MAX);
    });

    it('returns fallback for zero, negative, non-finite, and non-numeric inputs', () => {
      expect(toProtoInt32(0, 8192)).toBe(8192);
      expect(toProtoInt32(-10, 8192)).toBe(8192);
      expect(toProtoInt32(Number.NaN, 8192)).toBe(8192);
      expect(toProtoInt32(Number.POSITIVE_INFINITY, 8192)).toBe(8192);
      expect(toProtoInt32('128000', 8192)).toBe(8192);
      expect(toProtoInt32(undefined, 8192)).toBe(8192);
    });
  });

  describe('encodeVarint and readVarint', () => {
    it('round-trips numbers and 64-bit bigints across multi-byte boundaries', () => {
      const numbers = [0, 1, 127, 128, 300, 16_384, PROTO_INT32_MAX, Number.MAX_SAFE_INTEGER];
      for (const n of numbers) {
        const encoded = encodeVarint(n);
        const decoded = readVarint(encoded, 0);
        expect(decoded.value).toBe(n);
        expect(decoded.bigValue).toBe(BigInt(n));
        expect(decoded.bytes).toBe(encoded.length);
      }

      const bigVal = (1n << 63n) + 42n;
      const bigEncoded = encodeVarint(bigVal);
      const bigDecoded = readVarint(bigEncoded, 0);
      expect(bigDecoded.bigValue).toBe(bigVal);
      expect(bigDecoded.value).toBe(Number.MAX_SAFE_INTEGER);
      expect(bigDecoded.bytes).toBe(10);

      const negEncoded = encodeVarint(-1);
      const negDecoded = readVarint(negEncoded, 0);
      expect(negDecoded.value).toBe(0xffffffff);
    });

    it('rejects out-of-bounds, truncated, overlong, and overflowing varints', () => {
      expect(() => readVarint(Buffer.alloc(0), 0)).toThrow(RangeError);
      expect(() => readVarint(Buffer.from([0x01]), -1)).toThrow(RangeError);
      expect(() => readVarint(Buffer.from([0x80]), 0)).toThrow(/Truncated varint/);
      expect(() => readVarint(Buffer.from(new Array(11).fill(0x80)), 0)).toThrow(/overflows|10-byte/);
      // Byte index 9 with bits above bit 0 set overflows uint64
      const overflowBuf = Buffer.from([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x02]);
      expect(() => readVarint(overflowBuf, 0)).toThrow(/overflows 64-bit/);
    });
  });

  describe('encodeProtoBuf and parseProto', () => {
    it('round-trips varint, length-delimited string, nested message, fixed64, and fixed32 fields', () => {
      const nestedMsg = encodeProtoBuf([
        { tag: (1 << 3) | 2, value: Buffer.from('models/custom-a', 'utf8') },
        { tag: (2 << 3) | 0, value: encodeVarint(42) },
      ]);
      const fixed64 = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
      const fixed32 = Buffer.from([9, 10, 11, 12]);
      const payload = encodeProtoBuf([
        { tag: (1 << 3) | 0, value: encodeVarint(999) },
        { tag: (2 << 3) | 2, value: Buffer.from('hello-proto', 'utf8') },
        { tag: (3 << 3) | 2, value: nestedMsg },
        { tag: (4 << 3) | 1, value: fixed64 },
        { tag: (5 << 3) | 5, value: fixed32 },
      ]);

      const parsed = parseProto(payload, 0, payload.length);
      expect(parsed).toHaveLength(5);
      expect(parsed[0]).toMatchObject({ fieldNum: 1, wireType: 0, value: 999 });
      expect(Buffer.isBuffer(parsed[1].value)).toBe(true);
      expect((parsed[1].value as Buffer).toString('utf8')).toBe('hello-proto');
      expect(Array.isArray(parsed[2].value)).toBe(true);
      const nestedFields = parsed[2].value as ProtoField[];
      expect(nestedFields[0].fieldNum).toBe(1);
      expect((nestedFields[0].value as Buffer).toString('utf8')).toBe('models/custom-a');
      expect(nestedFields[1]).toMatchObject({ fieldNum: 2, wireType: 0, value: 42 });
      expect(parsed[3]).toMatchObject({ fieldNum: 4, wireType: 1 });
      expect(Buffer.compare(parsed[3].value as Buffer, fixed64)).toBe(0);
      expect(parsed[4]).toMatchObject({ fieldNum: 5, wireType: 5 });
      expect(Buffer.compare(parsed[4].value as Buffer, fixed32)).toBe(0);
    });

    it('rejects malformed bounds, field 0, truncated payloads, and unsupported wire types', () => {
      expect(() => parseProto(Buffer.from([0x08, 0x01]), -1, 2)).toThrow(RangeError);
      expect(() => parseProto(Buffer.from([0x08, 0x01]), 0, 5)).toThrow(RangeError);
      expect(() => parseProto(Buffer.from([0x00]), 0, 1)).toThrow(/field number 0/);
      // Length-delimited claiming 10 bytes with only 1 available
      expect(() => parseProto(Buffer.from([(1 << 3) | 2, 10, 0x41]), 0, 3)).toThrow(/exceeds bounds/);
      // Wire type 3 (deprecated start group)
      expect(() => parseProto(Buffer.from([(1 << 3) | 3]), 0, 1)).toThrow(/Unsupported protobuf wire type/);
      // Truncated fixed32
      expect(() => parseProto(Buffer.from([(1 << 3) | 5, 1, 2]), 0, 3)).toThrow(/Truncated protobuf 32-bit/);
    });
  });

  describe('model entry helpers', () => {
    it('detects repeated model entry tag, extracts field mapping, and encodes a valid custom entry', () => {
      const makeEntry = (name: string, display: string) =>
        encodeProtoBuf([
          { tag: (1 << 3) | 2, value: Buffer.from(name, 'utf8') },
          { tag: (2 << 3) | 2, value: Buffer.from(display, 'utf8') },
          { tag: (3 << 3) | 0, value: encodeVarint(1) },
        ]);
      const entryTag = (4 << 3) | 2;
      const listPayload = encodeProtoBuf([
        { tag: entryTag, value: makeEntry('models/m1', 'Model One') },
        { tag: entryTag, value: makeEntry('models/m2', 'Model Two') },
      ]);

      const parsed = parseProto(listPayload, 0, listPayload.length);
      const foundTag = findModelEntryFieldTag(parsed);
      expect(foundTag).toBe(entryTag);

      const sample = parsed.find((field) => field.tag === foundTag && Array.isArray(field.value));
      expect(sample).toBeDefined();
      const mapping = extractFieldMapping(sample!.value as ProtoField[]);
      expect(mapping.get(1)).toBe('string');
      expect(mapping.get(2)).toBe('string');
      expect(mapping.get(3)).toBe('varint');

      const encodedCustom = encodeModelEntryForGetModels('models/custom-x', 'Custom X', mapping);
      const parsedCustom = parseProto(encodedCustom, 0, encodedCustom.length);
      expect((parsedCustom[0].value as Buffer).toString('utf8')).toBe('models/custom-x');
      expect((parsedCustom[1].value as Buffer).toString('utf8')).toBe('Custom X');
      expect(parsedCustom[2].value).toBe(0);
    });

    it('ignores repeated string fields that outnumber model entries (v2.39 experiment_ids / deprecated_model_ids)', () => {
      const makeEntry = (name: string, display: string) =>
        encodeProtoBuf([
          { tag: (1 << 3) | 2, value: Buffer.from(name, 'utf8') },
          { tag: (2 << 3) | 2, value: Buffer.from(display, 'utf8') },
        ]);
      const makeNonModelSubmessage = (flag: number) =>
        encodeProtoBuf([
          { tag: (1 << 3) | 0, value: encodeVarint(flag) },
          { tag: (2 << 3) | 0, value: encodeVarint(1) },
        ]);
      const modelTag = (1 << 3) | 2;
      const nonModelTag = (7 << 3) | 2;
      const deprecatedTag = (9 << 3) | 2;
      const experimentTag = (13 << 3) | 2;

      const buf = encodeProtoBuf([
        { tag: modelTag, value: makeEntry('models/a', 'Model A') },
        { tag: modelTag, value: makeEntry('models/b', 'Model B') },
        ...Array.from({ length: 4 }, (_, index) => ({ tag: nonModelTag, value: makeNonModelSubmessage(index) })),
        ...Array.from({ length: 5 }, (_, index) => ({ tag: deprecatedTag, value: Buffer.from(`dep-${index}`) })),
        ...Array.from({ length: 10 }, (_, index) => ({ tag: experimentTag, value: Buffer.from(`exp-${index}`) })),
      ]);
      const parsed = parseProto(buf, 0, buf.length);
      expect(findModelEntryFieldTag(parsed)).toBe(modelTag);
    });

    it('returns null when response contains only repeated strings and no nested model entries', () => {
      const experimentTag = (13 << 3) | 2;
      const buf = encodeProtoBuf(
        Array.from({ length: 5 }, (_, index) => ({ tag: experimentTag, value: Buffer.from(`exp-${index}`) })),
      );
      expect(findModelEntryFieldTag(parseProto(buf, 0, buf.length))).toBeNull();
      expect(findModelEntryFieldTag([])).toBeNull();

      const nonModelBuf = encodeProtoBuf([
        {
          tag: (7 << 3) | 2,
          value: encodeProtoBuf([{ tag: (1 << 3) | 0, value: encodeVarint(123) }]),
        },
      ]);
      expect(findModelEntryFieldTag(parseProto(nonModelBuf, 0, nonModelBuf.length))).toBeNull();
    });
  });

  describe('catalogInjector resolveFormatForCatalog provider resolution', () => {
    it('uses CommonJS ../providers when available and falls back cleanly when ../providers is unavailable', () => {
      // 1. Live CommonJS ../providers resolution branch
      expect(resolveFormatForCatalog({ provider: 'deepseek' })).toBe('anthropic');
      expect(resolveFormatForCatalog({ provider: 'openai' })).toBe('openai');
      expect(resolveFormatForCatalog({ provider: 'openai', apiFormat: 'openai-responses' })).toBe('openai-responses');

      // 2. Unavailable ../providers fallback branch executed in an isolated VM context
      const compiledCatalog = ts.transpileModule(
        fs.readFileSync(path.resolve('packages/runtime/src/engine/catalog-injector.ts'), 'utf8'),
        {
          compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
        },
      ).outputText;
      const mod = { exports: {} as { resolveFormatForCatalog: typeof resolveFormatForCatalog } };
      runInNewContext(compiledCatalog, {
        module: mod,
        exports: mod.exports,
        Buffer,
        URL,
        require: (id: string) => {
          if (id === '../catalog/providers') throw new Error('providers module unavailable');
          if (id === './modelUtils') return { formatModelLabel: (m: { name: string }) => m.name };
          if (id === './model-catalog') return { sanitizeAICodeFetchConfigBody: (s: string) => s };
          if (id === './subagent-models') return { isNativeOrchestratorRole: () => false };
          return {};
        },
      });
      expect(mod.exports.resolveFormatForCatalog({ provider: 'deepseek' })).toBe('anthropic');
      expect(mod.exports.resolveFormatForCatalog({ provider: 'google-cloudcode' })).toBe('google');
      expect(mod.exports.resolveFormatForCatalog({ provider: 'openai-responses' })).toBe('openai-responses');
      expect(mod.exports.resolveFormatForCatalog({ provider: 'ollama' })).toBe('openai');
      expect(mod.exports.resolveFormatForCatalog({ provider: 'openai' })).toBe('openai');
      expect(mod.exports.resolveFormatForCatalog({ provider: 'custom', apiFormat: 'openai-responses' })).toBe(
        'openai-responses',
      );
    });
  });
});
