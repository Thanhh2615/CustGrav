/** Google / Cloud Code / AICode upstream forwarding with 16 MiB buffer cap, failover, and observers. */
import type * as http from 'http';
import type * as https from 'https';
import type { CustomModel } from './server';
import type { CloudCodeRouting } from './cloud-code-routing';
import { type NativeSubagentRouting } from './native-subagent-response';
export declare const MAX_BUFFERED_GOOGLE_RESPONSE_BYTES: number;
export declare const LS_FORWARDED_HEADERS: readonly ["authorization", "x-codeium-csrf-token", "connect-protocol-version", "content-type"];
export interface GoogleForwardLogger {
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
}
export interface GoogleForwardDeps {
    httpsRequest: typeof https.request;
    decompressBuffer: (buffer: Buffer, encodingHeader: string | string[] | undefined, maxOutputLength?: number) => Buffer;
    log: GoogleForwardLogger;
    trackUpstream: (request: http.ClientRequest) => void;
    isStopping: () => boolean;
    loadCustomModels: () => CustomModel[];
    recordOfficialQuota: (payload: unknown, context: {
        accountId: string;
        clientId?: string;
        project?: string;
        endpoint?: string;
    }) => void;
    inspectUpstreamExperimentsFlags: (upstream: unknown) => void;
    cloudCodeRouting?: CloudCodeRouting;
    aicodeOrigin: string;
}
export declare function normalizeRequestPathname(rawUrl: string): string;
export declare function isAICodeFetchConfigPath(pathname: string, rawUrl?: string): boolean;
export declare function isAICodePath(pathname: string, rawUrl?: string): boolean;
export declare function forwardingHeaders(source: http.IncomingHttpHeaders): http.OutgoingHttpHeaders;
export declare function proxyToGoogle(req: http.IncomingMessage, res: http.ServerResponse, reqBody: Buffer, deps: GoogleForwardDeps, nativeSubagent?: NativeSubagentRouting): void;
export declare function forwardToGoogle(req: http.IncomingMessage, res: http.ServerResponse, reqBody: Buffer, deps: GoogleForwardDeps, nativeSubagent?: NativeSubagentRouting, cloudCodeOrigin?: string): void;
//# sourceMappingURL=google-forwarder.d.ts.map