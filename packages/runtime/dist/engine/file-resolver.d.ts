import type * as http from 'http';
import type * as https from 'https';
import type * as fs from 'fs';
export declare const MAX_FILE_RESOLVE_BYTES: number;
export declare class LocalFileValidationError extends Error {
}
export interface FileResolverDeps {
    fs: Pick<typeof fs, 'existsSync' | 'statSync' | 'readFileSync'>;
    https: Pick<typeof https, 'request'>;
    warn: (message: string, detail: string) => void;
    isStopping: () => boolean;
    trackUpstream: (request: http.ClientRequest) => void;
    localFilePath: (url: URL) => string;
    authenticatedGoogleFileUrl: (raw: string) => URL | null | undefined;
}
export interface FileResolvableBody {
    contents?: {
        parts?: unknown[];
        role?: string;
    }[];
}
export declare function resolveRequestFileData(body: FileResolvableBody, reqHeaders: Record<string, string | string[] | undefined>, downstream: http.ServerResponse, deps: FileResolverDeps): Promise<void>;
//# sourceMappingURL=file-resolver.d.ts.map