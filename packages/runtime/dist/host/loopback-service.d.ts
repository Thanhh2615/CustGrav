export declare function openBrowser(value: string): Promise<void>;
export interface ServiceOptions {
    port: number;
    dataDirectory: string;
    token: string;
    instance: string;
    onStop?: () => void;
    bodyTimeoutMs?: number;
    advertiseModelUrl?: boolean;
}
export declare function startStandaloneService(options: ServiceOptions): Promise<{
    port: number;
    stop: () => Promise<void>;
}>;
//# sourceMappingURL=loopback-service.d.ts.map