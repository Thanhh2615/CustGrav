import type { GoogleCooldownReason } from './google-pool-policy';
import { type GoogleAccessErrorCategory } from './google-access-errors';
import { fetchGoogleUserInfo } from './google-oauth';
/** A consistent identifier for this application across Cloud Code account and generation requests. */
export declare const GOOGLE_CLOUD_CODE_USER_AGENT = "custgrav";
export interface GoogleAccount {
    id: string;
    label?: string;
    email?: string;
    refreshToken?: string;
    accessToken?: string;
    expiresAt?: number;
    clientId?: string;
    clientSecret?: string;
    authMode?: 'custom' | 'antigravity';
    /** Origin returned by explicit account preparation; never a provider-supplied arbitrary URL. */
    cloudCodeEndpoint?: string;
    project?: string;
    enabled?: boolean;
}
export interface GooglePoolOptions {
    strategy?: 'round-robin' | 'least-loaded' | 'quota' | 'adaptive';
    maxConcurrency?: number;
    cooldownMs?: number;
    /** Maximum consecutive turns a conversation stays pinned to one account in round-robin mode (1..50, default 3). */
    stickyLimit?: number;
    /** An eligible preferred account wins over session affinity and balancing strategy. */
    preferredAccountId?: string;
    /** Explicitly permit this pool to rescue matching native Cloud Code generations. */
    nativeFailoverEnabled?: boolean;
}
export interface GoogleQuotaBucket {
    id: string;
    displayName?: string;
    groupName?: string;
    remainingFraction?: number;
    resetTime?: string;
    /** Project measurements and complementary user measurements remain distinguishable. */
    scope?: 'project' | 'user';
}
export interface GoogleQuotaGroup {
    name: string;
    displayName?: string;
    buckets: GoogleQuotaBucket[];
}
export interface GoogleQuotaSnapshot {
    accountId: string;
    checkedAt: number;
    remainingFraction?: number;
    planTier?: string;
    email?: string;
    name?: string;
    buckets: GoogleQuotaBucket[];
    groups?: GoogleQuotaGroup[];
    project?: string;
    endpoint?: string;
}
export interface GoogleAccountLease {
    account: GoogleAccount;
    release(result?: {
        status?: number;
        retryAfterMs?: number;
        cooldownReason?: GoogleCooldownReason;
        latencyMs?: number;
        cancelled?: boolean;
    }): void;
}
export declare class GoogleAccountError extends Error {
    readonly status: number;
    readonly category: GoogleAccessErrorCategory;
    constructor(message: string, status?: number);
}
declare let persistAccount: ((modelName: string, account: GoogleAccount, previousAccount: GoogleAccount) => Promise<void> | void) | undefined;
/** Track rotated access tokens by SHA-256 hash so failover can still identify all matching failing accounts without storing raw tokens as map keys. */
export declare function recordGoogleAccessTokenLease(accessToken: string, accountId: string, ttlMs?: number): void;
export declare function resolveGoogleAccountIdsByToken(accessToken: string): string[];
export declare function resolveGoogleAccountIdByToken(accessToken: string): string | undefined;
export declare function configureGoogleAccountPersistence(callback?: typeof persistAccount): void;
export declare function quotaFamily(name: string): 'third-party' | 'gemini' | undefined;
export interface GoogleEndpointOptions {
    /** Explicitly opt into plaintext/loopback mock endpoints (test fixtures only; never enabled in production). */
    allowLoopbackHttp?: boolean;
}
/** Test-only injection hook for integration suites targeting local mock Cloud Code servers. */
export declare function setGoogleLoopbackHttpForTests(enabled: boolean): void;
/** Use the prepared official tier origin; loopback HTTP requires explicit test opt-in. */
export declare function googleAccountEndpoint(account: GoogleAccount, configured?: string, options?: GoogleEndpointOptions): string;
/** Refresh requests are coalesced and cached. Loopback endpoints require explicit test opt-in. */
export declare function refreshGoogleAccount(account: GoogleAccount, tokenEndpointOverride?: string, options?: GoogleEndpointOptions): Promise<GoogleAccount>;
/** Explicit quota refresh; never infers subscription eligibility or fabricates an available quota. */
export declare function fetchGoogleQuota(account: GoogleAccount, baseURL?: string, options?: {
    includeIdentity?: boolean;
    signal?: AbortSignal;
    fetchUserInfo?: typeof fetchGoogleUserInfo;
    allowLoopbackHttp?: boolean;
}): Promise<GoogleQuotaSnapshot>;
/** Discover only the models returned for this authenticated account/project. */
export declare function fetchGoogleModels(account: GoogleAccount, baseURL?: string, options?: GoogleEndpointOptions): Promise<{
    id: string;
    displayName: string;
}[]>;
export declare function acquireGoogleAccount(modelName: string, accounts: GoogleAccount[], options?: GooglePoolOptions, requestIdentity?: string, cooldownScope?: string, endpoint?: string): Promise<GoogleAccountLease>;
export declare function recordGoogleAccountFailure(account: GoogleAccount, status: number, retryAfterMs?: number, cooldownScope?: string, reason?: GoogleCooldownReason, endpoint?: string): void;
export declare function getGooglePoolStatus(): {
    id: string;
    label: string;
    inFlight: number;
    status: string;
    cooldownUntil: number;
    modelCooldowns: {
        modelName: string;
        cooldownUntil: number;
        reason: GoogleCooldownReason;
    }[];
    requests: number;
    succeeded: number;
    failed: number;
    avgLatencyMs: number;
    lastStatus: number;
    lastError: {
        category: GoogleAccessErrorCategory;
        message: string;
    };
    quotaAgeMs: number;
    quotaFresh: boolean;
    quotaExhausted: boolean;
    quota: GoogleQuotaSnapshot;
}[];
/** Clear volatile account state after explicit account edits or sign-in. */
export declare function resetGoogleAccountState(id?: string): void;
export {};
//# sourceMappingURL=google-accounts.d.ts.map