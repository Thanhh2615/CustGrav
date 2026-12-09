"use strict";
/** Minimal protobuf wire-format codec and GetAvailableModels entry helpers. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROTO_INT32_MAX = void 0;
exports.toProtoInt32 = toProtoInt32;
exports.readVarint = readVarint;
exports.encodeVarint = encodeVarint;
exports.parseProto = parseProto;
exports.encodeProtoBuf = encodeProtoBuf;
exports.findModelEntryFieldTag = findModelEntryFieldTag;
exports.extractFieldMapping = extractFieldMapping;
exports.encodeModelEntryForGetModels = encodeModelEntryForGetModels;
exports.PROTO_INT32_MAX = 2147483647;
function toProtoInt32(value, fallback) {
    if (typeof value === 'number' && Number.isFinite(value)) {
        const floored = Math.floor(value);
        if (floored >= 1)
            return Math.min(exports.PROTO_INT32_MAX, floored);
    }
    return fallback;
}
function readVarint(buf, offset) {
    if (offset < 0 || offset >= buf.length) {
        throw new RangeError('Varint offset out of bounds');
    }
    let result = 0n;
    let shift = 0n;
    let bytes = 0;
    while (offset + bytes < buf.length) {
        if (bytes >= 10) {
            throw new RangeError('Varint exceeds 10-byte 64-bit limit');
        }
        const byte = buf[offset + bytes];
        if (bytes === 9 && (byte & 0x7e) !== 0) {
            throw new RangeError('Varint overflows 64-bit unsigned integer');
        }
        result |= BigInt(byte & 0x7f) << shift;
        bytes++;
        if ((byte & 0x80) === 0) {
            const numVal = result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : Number.MAX_SAFE_INTEGER;
            return { value: numVal, bigValue: result, bytes };
        }
        shift += 7n;
    }
    throw new RangeError('Truncated varint');
}
function encodeVarint(value) {
    const parts = [];
    let v = typeof value === 'bigint'
        ? BigInt.asUintN(64, value)
        : value < 0
            ? BigInt.asUintN(32, BigInt(Math.trunc(value)))
            : BigInt.asUintN(64, BigInt(Math.trunc(value)));
    do {
        let b = Number(v & 0x7fn);
        v >>= 7n;
        if (v !== 0n)
            b |= 0x80;
        parts.push(b);
    } while (v !== 0n);
    return Buffer.from(parts);
}
function parseProto(buf, offset, end) {
    if (offset < 0 || end < offset || end > buf.length) {
        throw new RangeError('Protobuf slice out of bounds');
    }
    const fields = [];
    let pos = offset;
    while (pos < end) {
        const start = pos;
        const tagVarint = readVarint(buf, pos);
        const tag = tagVarint.value;
        const wireType = tag & 0x07;
        const fieldNum = tag >>> 3;
        if (fieldNum === 0)
            throw new RangeError('Invalid protobuf field number 0');
        pos += tagVarint.bytes;
        if (pos > end)
            throw new RangeError('Truncated protobuf field tag');
        if (wireType === 0) {
            const v = readVarint(buf, pos);
            if (pos + v.bytes > end)
                throw new RangeError('Truncated protobuf varint value');
            fields.push({ tag, wireType, fieldNum, value: v.value, start, end: pos + v.bytes });
            pos += v.bytes;
        }
        else if (wireType === 2) {
            const lenVarint = readVarint(buf, pos);
            pos += lenVarint.bytes;
            const len = lenVarint.value;
            if (len < 0 || pos + len > end) {
                throw new RangeError('Protobuf length-delimited field exceeds bounds');
            }
            const slice = buf.subarray(pos, pos + len);
            let nested;
            if (len > 0) {
                try {
                    const candidate = parseProto(buf, pos, pos + len);
                    if (candidate.length > 0 && candidate[candidate.length - 1].end === pos + len) {
                        nested = candidate;
                    }
                }
                catch {
                    nested = undefined;
                }
            }
            fields.push({
                tag,
                wireType,
                fieldNum,
                value: nested ?? slice,
                start,
                end: pos + len,
            });
            pos += len;
        }
        else if (wireType === 1) {
            if (pos + 8 > end)
                throw new RangeError('Truncated protobuf 64-bit field');
            fields.push({ tag, wireType, fieldNum, value: buf.subarray(pos, pos + 8), start, end: pos + 8 });
            pos += 8;
        }
        else if (wireType === 5) {
            if (pos + 4 > end)
                throw new RangeError('Truncated protobuf 32-bit field');
            fields.push({ tag, wireType, fieldNum, value: buf.subarray(pos, pos + 4), start, end: pos + 4 });
            pos += 4;
        }
        else {
            throw new Error(`Unsupported protobuf wire type: ${wireType}`);
        }
    }
    return fields;
}
function encodeProtoBuf(fields) {
    const parts = [];
    for (const field of fields) {
        const tagBuf = encodeVarint(field.tag);
        const data = field.value;
        if ((field.tag & 0x07) === 2) {
            parts.push(tagBuf, encodeVarint(data.length), data);
        }
        else {
            parts.push(tagBuf, data);
        }
    }
    return Buffer.concat(parts);
}
function findModelEntryFieldTag(fields) {
    const tagCounts = new Map();
    for (const field of fields) {
        if (field.wireType !== 2 || !Array.isArray(field.value))
            continue;
        // Length-delimited metadata can outnumber model entries; count only entries with a model ID.
        if (!field.value.some((child) => child.fieldNum === 1 && child.wireType === 2 && Buffer.isBuffer(child.value))) {
            continue;
        }
        tagCounts.set(field.tag, (tagCounts.get(field.tag) ?? 0) + 1);
    }
    let bestTag = null;
    let bestCount = 0;
    for (const [tag, count] of tagCounts) {
        if (count > bestCount) {
            bestCount = count;
            bestTag = tag;
        }
    }
    return bestTag;
}
function extractFieldMapping(entry) {
    const mapping = new Map();
    for (const f of entry) {
        if (f.wireType === 2 && Buffer.isBuffer(f.value)) {
            mapping.set(f.fieldNum, 'string');
        }
        else if (f.wireType === 0) {
            mapping.set(f.fieldNum, 'varint');
        }
        else if (f.wireType === 2 && Array.isArray(f.value)) {
            mapping.set(f.fieldNum, 'bytes');
        }
    }
    return mapping;
}
function encodeModelEntryForGetModels(name, displayName, mapping) {
    const fields = [];
    for (const [fieldNum, protoType] of mapping) {
        if (protoType === 'string') {
            const tag = (fieldNum << 3) | 2;
            if (fieldNum === 1) {
                fields.push({ tag, value: Buffer.from(name, 'utf-8') });
            }
            else if (fieldNum === 2) {
                fields.push({ tag, value: Buffer.from(displayName, 'utf-8') });
            }
            else {
                fields.push({ tag, value: Buffer.alloc(0) });
            }
        }
        else if (protoType === 'varint') {
            const tag = (fieldNum << 3) | 0;
            fields.push({ tag, value: encodeVarint(0) });
        }
        else {
            const tag = (fieldNum << 3) | 2;
            fields.push({ tag, value: Buffer.alloc(0) });
        }
    }
    return encodeProtoBuf(fields);
}
//# sourceMappingURL=protobuf-codec.js.map