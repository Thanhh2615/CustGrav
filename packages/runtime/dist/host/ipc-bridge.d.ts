export interface IpcSenderFrameLike {
    url?: string;
    detached?: boolean;
    parent?: unknown;
    top?: unknown;
    isDestroyed?: () => boolean;
}
export interface IpcSenderEventLike {
    senderFrame?: IpcSenderFrameLike | null;
    sender?: {
        id?: number;
        mainFrame?: IpcSenderFrameLike | null;
        getType?: () => string;
        isDestroyed?: () => boolean;
    } | null;
}
export interface IpcSenderValidationOptions {
    allowedOrigin?: string;
    allowedWebContentsIds?: ReadonlySet<number>;
    requireMainFrame?: boolean;
    onUnrecognizedSender?: (sender: NonNullable<IpcSenderEventLike['sender']>) => boolean;
}
export declare function isAllowedIpcSender(event: IpcSenderEventLike | null | undefined, options?: IpcSenderValidationOptions): boolean;
export declare function resolveNodeExecutable(env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform): string;
export declare function buildDesktopUpdateHelperSource(params: {
    parentPid: number;
    repoRoot: string;
    binPath: string;
    resourcesPath: string;
    dataDir: string;
    appExecPath: string;
    logPath: string;
    patchLanguageServer?: boolean;
}): string;
export declare function registerCustomModelHandlers(options?: IpcSenderValidationOptions): void;
//# sourceMappingURL=ipc-bridge.d.ts.map