/** Minimal protobuf wire-format codec and GetAvailableModels entry helpers. */
export declare const PROTO_INT32_MAX = 2147483647;
export interface ProtoField {
    tag: number;
    wireType: number;
    fieldNum: number;
    value: number | Buffer | ProtoField[];
    start: number;
    end: number;
}
export declare function toProtoInt32(value: unknown, fallback: number): number;
export declare function readVarint(buf: Buffer, offset: number): {
    value: number;
    bigValue: bigint;
    bytes: number;
};
export declare function encodeVarint(value: number | bigint): Buffer;
export declare function parseProto(buf: Buffer, offset: number, end: number): ProtoField[];
export declare function encodeProtoBuf(fields: {
    tag: number;
    value: Buffer;
}[]): Buffer;
export declare function findModelEntryFieldTag(fields: ProtoField[]): number | null;
export declare function extractFieldMapping(entry: ProtoField[]): Map<number, 'string' | 'varint' | 'bytes'>;
export declare function encodeModelEntryForGetModels(name: string, displayName: string, mapping: Map<number, 'string' | 'varint' | 'bytes'>): Buffer;
//# sourceMappingURL=protobuf-codec.d.ts.map