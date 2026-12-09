/**
 * Antigravity Local Proxy Server.
 * Routes requests to Google, OpenAI, Anthropic, Ollama, and custom provider endpoints.
 * Intercepts model lists to inject user-defined custom models.
 */
import * as http from 'http';
type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
export type { ModelAuthMode } from '../fleet/codex-auth';
export type BackgroundGuardEffort = 'minimal' | 'low' | 'medium';
export interface BackgroundGuardOptions {
    enabled: boolean;
    effort?: BackgroundGuardEffort;
    maxApproxTokens?: number;
}
export interface CustomModel {
    name: string;
    displayName: string;
    description: string;
    provider: string;
    apiKey: string;
    apiUrl: string;
    externalModelName: string;
    allowUnauthorized?: boolean;
    encrypted?: boolean;
    _slug?: string;
    timeout?: number;
    maxRetries?: number;
    enabled?: boolean;
    nativeRoles?: import('./model-catalog').NativeModelRole[];
    apiFormat?: import('../catalog/providers').ApiFormat;
    authMode?: import('../fleet/codex-auth').ModelAuthMode;
    fallbackModels?: string[];
    reasoningEffort?: ReasoningEffort;
    defaultReasoningEffort?: ReasoningEffort;
    supportedReasoningEfforts?: ReasoningEffort[];
    compactionReasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
    compactionThresholdPercent?: number;
    backgroundGuard?: BackgroundGuardOptions;
    thinkingBudget?: number;
    maxOutputTokens?: number;
    contextWindow?: number;
    idleTimeout?: number;
    retryBudgetMs?: number;
    circuitBreaker?: import('./circuit-breaker').CircuitBreakerOptions;
    customHeaders?: Record<string, string>;
    encryptedHeaders?: boolean;
    extraBody?: Record<string, unknown>;
    /** Extra instructions appended after Antigravity's own system instruction for this model. */
    systemPrompt?: string;
    rawUrl?: boolean;
    gateway?: boolean;
    supportsVision?: boolean;
    supportsThinking?: boolean;
    supportsPdf?: boolean;
    anthropicBetas?: string[];
    anthropicCacheTtl?: '5m' | '1h';
    googleProject?: string;
    googleAccounts?: import('../fleet/google-accounts').GoogleAccount[];
    googlePool?: import('../fleet/google-accounts').GooglePoolOptions;
    encryptedGoogleAccounts?: boolean;
    pricing?: import('../catalog/catalog-manifest').CustomModelPricing;
}
interface GeminiRequestBody {
    [key: string]: unknown;
    model?: string;
    modelId?: string;
    model_id?: string;
    sessionId?: string;
    conversationId?: string;
    labels?: Record<string, unknown>;
    request?: GeminiRequestBody;
    systemInstruction?: {
        parts: {
            text?: string;
        }[];
    };
    contents?: {
        parts?: {
            text?: string;
            functionCall?: unknown;
            functionResponse?: unknown;
            thought?: boolean;
        }[];
        role?: string;
    }[];
    tools?: unknown[];
    generationConfig?: {
        temperature?: number;
        maxOutputTokens?: number;
    };
}
export interface ProxyStartOptions {
    /** Fixed loopback port for the IDE service; no automatic port fallback. */
    port?: number;
    dataDirectory?: string;
    /** Addon-owned HTTP management routes. Return true when handled. */
    handleManagement?: (req: http.IncomingMessage, res: http.ServerResponse) => boolean;
    /** IDE service has no owned desktop LS; never reuse desktop routing/origin exceptions. */
    allowLanguageServerRouting?: boolean;
    /** Bound draining of unfinished requests on shutdown (default 1500 ms). */
    shutdownGraceMs?: number;
    /** IDE account bootstrap uses PROD, then the account's declared Cloud Code tier. */
    ideCloudCodeRouting?: boolean;
    /** Override the AICode upstream origin for local fixtures; defaults to aicode.googleapis.com. */
    aicodeOrigin?: string;
    /** Opt-in zero-patch catalog advertisement adding `modelUrl: gemini-api://<slug>`; default false. */
    advertiseModelUrl?: boolean;
}
import { encodeProtoBuf, encodeVarint, parseProto, readVarint, toProtoInt32 } from './protobuf-codec';
import { catalogThinkingConfig, resolveModelProviderForCatalog } from './catalog-injector';
export { toProtoInt32, readVarint, encodeVarint, parseProto, encodeProtoBuf, resolveModelProviderForCatalog, catalogThinkingConfig, };
/** Registered by the desktop with its own live language-server port getter. */
export declare function setLanguageServerPortResolver(resolve: () => number | undefined): void;
export declare function hasPersonalGeminiApiKey(req: http.IncomingMessage, requestUrl: URL): boolean;
export interface UnreadableEncryptedModel {
    name: string;
    reason: string;
}
export declare function getUnreadableEncryptedModels(): UnreadableEncryptedModel[];
export declare function loadCustomModels(options?: {
    includeDisabled?: boolean;
}): CustomModel[];
export declare function resolveFileData(body: GeminiRequestBody, reqHeaders: Record<string, string | string[] | undefined>, downstream: http.ServerResponse): Promise<void>;
export declare function startProxy(options?: ProxyStartOptions): Promise<number>;
export declare function stopProxy(): Promise<void>;
export declare function getProxyPort(): number;
//# sourceMappingURL=server.d.ts.map