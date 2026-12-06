export declare const PLACEHOLDER_THOUGHT_SIGNATURE = "skip_thought_signature_validator";
export declare const SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES: readonly ["agym-sig-", "byom-sig-", "thought_sig_"];
export declare function isSyntheticThoughtSignature(value: unknown): boolean;
export declare function sanitizeGoogleRequestObject<T>(value: T): {
    value: T;
    modified: boolean;
};
export declare function sanitizeOutgoingGoogleRequestBody(rawBody: Buffer, contentEncoding?: string): {
    body: Buffer;
    modified: boolean;
};
//# sourceMappingURL=thoughtSignatureSanitizer.d.ts.map