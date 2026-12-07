import { ModelStore, ModelEntry, ReasoningEffortTarget, SecretCodec } from '../vault/model-store';
import type { CustomModelPricing } from './catalog-manifest';
import { type ApiFormat } from './providers';
import { loginGoogleAccount, GoogleLoginOptions } from '../fleet/google-oauth';
import { prepareGoogleAccount } from '../fleet/google-onboarding';
import { type ToolProbeOptions } from '../engine/generation-probe';
import { type CredentialStorageMode } from '../vault/crypto-store';
import { GoogleAccount, GooglePoolOptions, refreshGoogleAccount, fetchGoogleQuota } from '../fleet/google-accounts';
export interface ProbeParams {
    name?: string;
    provider: string;
    apiUrl: string;
    apiKey?: string;
    apiFormat?: ApiFormat;
    externalModelName?: string;
    allowUnauthorized?: boolean;
    customHeaders?: Record<string, string>;
    googleAccounts?: GoogleAccount[];
    googleProject?: string;
    googlePool?: GooglePoolOptions;
}
export interface GatewayConnection {
    url: string;
    token?: string;
    dashboardUrl?: string;
}
export interface DiscoveredModel {
    id: string;
    displayName: string;
    contextWindow?: number;
    maxOutputTokens?: number;
    supportsVision?: boolean;
    supportsThinking?: boolean;
    supportsPdf?: boolean;
    pricing?: CustomModelPricing;
}
export declare function checkedUrl(value: string): URL;
/** Small bounded requests, no credential forwarding across redirects. */
export declare function requestJson(urlValue: string, headers?: Record<string, string>, allowUnauthorized?: boolean, method?: 'GET' | 'POST', body?: string, timeoutMs?: number): Promise<{
    status: number;
    data: unknown;
}>;
export declare function modelListUrl(apiUrl: string, format: string, provider?: string): string;
export declare function parseModels(data: unknown, provider?: string): DiscoveredModel[];
export declare function createModelManager(directory: string, codec: SecretCodec, openExternal: (url: string) => Promise<unknown>, overrides?: Partial<{
    loginGoogleAccount: typeof loginGoogleAccount;
    refreshGoogleAccount: typeof refreshGoogleAccount;
    fetchGoogleQuota: typeof fetchGoogleQuota;
    prepareGoogleAccount: typeof prepareGoogleAccount;
    now: () => number;
    upstreamCommitUrl: string;
    upstreamBaseCommit: string;
}>): {
    store: ModelStore;
    saveModel: (model: ModelEntry) => {
        success: boolean;
    };
    saveModelAsync: (model: ModelEntry) => Promise<{
        success: boolean;
    }>;
    deleteModelAsync(name: string): Promise<{
        success: boolean;
    }>;
    importModelsAsync(payload: unknown): Promise<{
        success: boolean;
        count: number;
    }>;
    setReasoningEffortAsync(target: ReasoningEffortTarget, effort: string | undefined): Promise<{
        success: boolean;
    }>;
    syncCatalog: () => void;
    presets: () => readonly import("./providers").ProviderPreset[];
    discoverModels: (input: ProbeParams) => Promise<{
        success: boolean;
        models: {
            id: string;
            displayName: string;
        }[];
        status: number;
    }>;
    createEffortVariants(name: string): {
        success: boolean;
        count: number;
    };
    createEffortVariantsAsync(name: string): Promise<{
        success: boolean;
        count: number;
    }>;
    googleLogin(options: GoogleLoginOptions): Promise<{
        success: boolean;
        account: GoogleAccount;
    }>;
    googleLoginCancel(): {
        success: boolean;
    };
    googlePoolStatus(): {
        success: boolean;
        accounts: {
            id: string;
            label: string;
            inFlight: number;
            status: string;
            cooldownUntil: number;
            modelCooldowns: {
                modelName: string;
                cooldownUntil: number;
                reason: import("../fleet/google-pool-policy").GoogleCooldownReason;
            }[];
            requests: number;
            succeeded: number;
            failed: number;
            avgLatencyMs: number;
            lastStatus: number;
            lastError: {
                category: import("../fleet/google-access-errors").GoogleAccessErrorCategory;
                message: string;
            };
            quotaAgeMs: number;
            quotaFresh: boolean;
            quotaExhausted: boolean;
            quota: import("../fleet/google-accounts").GoogleQuotaSnapshot;
        }[];
    };
    getCredentialDiagnostics(): {
        mode: CredentialStorageMode;
        unreadableEncryptedModels: Array<{
            name: string;
            reason: string;
        }>;
    };
    googleLinkAccount(input: {
        modelName: string;
        accountId: string;
        replaceAccountId?: string;
    }): {
        success: boolean;
        count: number;
    };
    googleSelectAccount(input: {
        modelName: string;
        accountId?: string;
    }): {
        success: boolean;
        count: number;
    };
    googleRemoveAccount(input: {
        modelName: string;
        accountId: string;
    }): {
        success: boolean;
        count: number;
    };
    googlePrepareAccount(input: {
        modelName?: string;
        accountId?: string;
        account?: GoogleAccount;
        allowOnboard?: boolean;
    }): Promise<{
        success: boolean;
        account: GoogleAccount;
        message: string;
    }>;
    googleTestAccount(input: {
        modelName?: string;
        accountId?: string;
        account?: GoogleAccount;
    }): Promise<{
        success: boolean;
        quota: import("../fleet/google-accounts").GoogleQuotaSnapshot;
    }>;
    testModel(input: ProbeParams): Promise<{
        success: boolean;
        status: number;
        error: string;
        message?: undefined;
    } | {
        success: boolean;
        status: number;
        message: string;
        error?: undefined;
    }>;
    testGeneration(input: ProbeParams): Promise<{
        success: boolean;
        status: number;
        error: string;
        message?: undefined;
    } | {
        success: boolean;
        status: number;
        message: string;
        error?: undefined;
    }>;
    testTools(input: ProbeParams & ToolProbeOptions): Promise<import("../engine/generation-probe").ToolProbeResult>;
    discoverLocal(): Promise<{
        success: boolean;
        servers: {
            provider: string;
            apiUrl: string;
            models: DiscoveredModel[];
        }[];
    }>;
    getGateway(): {
        token: string;
        url: string;
        dashboardUrl?: string;
    };
    saveGateway(input: GatewayConnection): {
        success: boolean;
    };
    testGateway(input?: GatewayConnection): Promise<{
        success: boolean;
        message: string;
        models: DiscoveredModel[];
    }>;
    importGatewayModels(input?: GatewayConnection): Promise<{
        success: boolean;
        count: number;
    }>;
    openDashboard(): Promise<{
        success: boolean;
    }>;
    checkUpstreamUpdate(): Promise<{
        success: boolean;
        repo: string;
        branch: string;
        currentVersion: string;
        currentCommit: string;
        latestCommit: string;
        latestCommitFull: string;
        latestMessage: string;
        latestDate: string;
        commitUrl: string;
        compareUrl: string;
        repoUrl: string;
        upToDate: boolean;
    }>;
    openUpstreamUrl(targetUrl: string): Promise<{
        success: boolean;
    }>;
};
//# sourceMappingURL=model-management.d.ts.map