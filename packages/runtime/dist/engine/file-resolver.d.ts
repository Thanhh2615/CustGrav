import type * as http from 'http';
import type * as https from 'https';
import * as nodeFs from 'node:fs';
export declare const MAX_FILE_RESOLVE_BYTES: number;
export declare class LocalFileValidationError extends Error {
}
export type LocalAttachmentFsOps = Pick<typeof nodeFs, 'existsSync' | 'statSync' | 'readFileSync'> & Partial<Pick<typeof nodeFs, 'lstatSync' | 'realpathSync' | 'openSync' | 'fstatSync' | 'readSync' | 'closeSync' | 'constants'>>;
export interface SafeLocalFileOptions {
    maxBytes?: number;
    mimeType?: string;
    allowedDirs?: string[];
    extraAllowedDirs?: string[];
    deniedDirs?: string[];
    homeDir?: string;
    env?: NodeJS.ProcessEnv;
    fsOps?: Partial<typeof nodeFs>;
    missingOk?: boolean;
}
export interface FileResolverDeps {
    fs: LocalAttachmentFsOps;
    https: Pick<typeof https, 'request'>;
    warn: (message: string, detail: string) => void;
    isStopping: () => boolean;
    trackUpstream: (request: http.ClientRequest) => void;
    localFilePath: (url: URL) => string;
    authenticatedGoogleFileUrl: (raw: string) => URL | null | undefined;
    allowedFileDirs?: string[];
    extraAllowedFileDirs?: string[];
    deniedFileDirs?: string[];
}
export interface FileResolvableBody {
    systemInstruction?: {
        parts?: unknown[];
    };
    contents?: {
        parts?: unknown[];
        role?: string;
    }[];
}
export declare function isBinaryAttachment(filePath: string, mimeType?: string): boolean;
/**
 * Extract local active workspace directories declared in Antigravity's request
 * `systemInstruction` (never from user `contents`), intersected by default with
 * host-persisted Antigravity `storage.json` workspace roots (and
 * `CUSTGRAV_ALLOWED_FILE_DIRS`). Unverified request workspaces are rejected
 * unless `CUSTGRAV_TRUST_REQUEST_WORKSPACES=1` is explicitly enabled.
 */
export declare function extractActiveWorkspaceDirsFromSystemInstruction(body: unknown, options?: Pick<SafeLocalFileOptions, 'homeDir' | 'env' | 'deniedDirs' | 'fsOps'>): string[];
/**
 * Safely read a local attachment file using symlink-free segment walking,
 * realpath canonicalization, allowlist/denylist containment, MIME/extension
 * allowlisting, O_NOFOLLOW open, fstat regular-file + dev/ino TOCTOU checks,
 * and strict byte-budget enforcement. Never echoes filesystem paths in errors.
 */
export declare function readSafeLocalAttachment(localPath: string, options?: SafeLocalFileOptions): Buffer | null;
export declare function resolveRequestFileData(body: FileResolvableBody, reqHeaders: Record<string, string | string[] | undefined>, downstream: http.ServerResponse, deps: FileResolverDeps): Promise<void>;
//# sourceMappingURL=file-resolver.d.ts.map