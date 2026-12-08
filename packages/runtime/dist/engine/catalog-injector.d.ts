/** Catalog metadata builders and upstream Cloud Code / AICode / Mendel injectors. */
import type * as http from 'http';
import type * as https from 'https';
import type { CustomModel } from './server';
import type { ApiFormat } from '../catalog/providers';
import type { ModelIdentity } from '../catalog/model-identity';
import { type ModelCapabilities } from '@custgrav/kernel';
import { type OrchestratorRoleIds, type OrchestratorRolesPolicy } from './model-catalog';
export interface CatalogLogger {
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
}
export interface CatalogForwardDeps {
    httpsRequest: typeof https.request;
    trackUpstream: (request: http.ClientRequest) => void;
    isStopping: () => boolean;
    log: CatalogLogger;
}
export declare function resolveFormatForCatalog(model: Pick<CustomModel, 'provider' | 'apiFormat'>, resolveApiFormatFn?: (provider: string, apiFormat?: ApiFormat) => ApiFormat): ApiFormat;
export declare function advertisedMaxTokens(model: CustomModel, cap: ModelCapabilities): number;
export declare function getAdvertisedModelCapabilities(model: CustomModel): {
    supportedMimeTypes: {
        'application/x-javascript': boolean;
        'application/x-typescript': boolean;
        'application/x-python-code': boolean;
        'application/x-ipynb+json': boolean;
        'application/pdf'?: boolean;
        'text/plain': boolean;
        'text/markdown': boolean;
        'text/html': boolean;
        'text/css': boolean;
        'text/xml': boolean;
        'text/csv': boolean;
        'text/javascript': boolean;
        'text/x-typescript': boolean;
        'text/x-python': boolean;
        'application/json': boolean;
        'image/heic'?: boolean;
        'image/heif'?: boolean;
        'image/png'?: boolean;
        'image/jpeg'?: boolean;
        'image/webp'?: boolean;
        'image/gif'?: boolean;
    };
    supportsMidConversationDeveloperInstructions?: boolean;
    supportsAdaptiveThinking?: boolean;
    supportsImages: boolean;
    supportsThinking: boolean;
    supportsThoughtCirculation: boolean;
    supportsVideo: boolean;
    supportsPdf: boolean;
    supportsEstimateTokenCounter: boolean;
    requiresImageOutputOutsideFunctionResponses: boolean;
};
export declare function mapListedCustomModel(model: CustomModel, includeSampling?: boolean): {
    temperature?: number;
    topP?: number;
    topK?: number;
    inputTokenLimit: number;
    outputTokenLimit: number;
    supportedGenerationMethods: string[];
    supportedMimeTypes: {
        'application/x-javascript': boolean;
        'application/x-typescript': boolean;
        'application/x-python-code': boolean;
        'application/x-ipynb+json': boolean;
        'application/pdf'?: boolean;
        'text/plain': boolean;
        'text/markdown': boolean;
        'text/html': boolean;
        'text/css': boolean;
        'text/xml': boolean;
        'text/csv': boolean;
        'text/javascript': boolean;
        'text/x-typescript': boolean;
        'text/x-python': boolean;
        'application/json': boolean;
        'image/heic'?: boolean;
        'image/heif'?: boolean;
        'image/png'?: boolean;
        'image/jpeg'?: boolean;
        'image/webp'?: boolean;
        'image/gif'?: boolean;
    };
    supportsMidConversationDeveloperInstructions?: boolean;
    supportsAdaptiveThinking?: boolean;
    supportsImages: boolean;
    supportsThinking: boolean;
    supportsThoughtCirculation: boolean;
    supportsVideo: boolean;
    supportsPdf: boolean;
    supportsEstimateTokenCounter: boolean;
    requiresImageOutputOutsideFunctionResponses: boolean;
    name: string;
    version: string;
    displayName: string;
    description: string;
};
export declare function resolveModelProviderForCatalog(model: CustomModel): string;
export declare function catalogThinkingConfig(model: CustomModel, cap: ModelCapabilities): Record<string, unknown>;
export declare function buildCloudCodeCatalog(models: CustomModel[], identities: Map<string, ModelIdentity>, upstream?: unknown, options?: {
    advertiseModelUrl?: boolean;
}): Record<string, unknown>;
export type OrchestratorRoleIdMode = 'exact' | 'group' | 'both';
export interface RoleForwardOutcome {
    source: 'cloudcode' | 'aicode';
    statusCode: number;
    changed: boolean;
    synthesized?: boolean;
    seedDrift?: boolean;
    parseError?: boolean;
    contentType?: string;
    contentEncoding?: string;
}
export declare function collectOptedInOrchestratorRoleIds(models: CustomModel[], resolveIdentities: (models: CustomModel[]) => Map<string, ModelIdentity>, options?: {
    roleIdMode?: OrchestratorRoleIdMode;
}): OrchestratorRoleIds;
/** Read-only check for upstream `use-aicode-mendel` flag. Returns undefined when absent. */
export declare function detectAicodeMendelFlag(upstream: unknown): boolean | undefined;
/** Forward the native model catalog and add saved models; any upstream failure lists saved models only. */
export declare function forwardCloudCodeCatalog(req: http.IncomingMessage, res: http.ServerResponse, body: Buffer, targetUrl: string, buildCatalog: (upstream: unknown) => Record<string, unknown>, deps: CatalogForwardDeps, onUpstreamCatalog?: (upstream: unknown) => void): void;
/** Forward AICode `:fetchConfig` and append opted-in catalog IDs to `orchestrator-model-roles` only. */
export declare function forwardAICodeFetchConfig(req: http.IncomingMessage, res: http.ServerResponse, body: Buffer, targetUrl: string, roleIds: OrchestratorRoleIds, inspectExperimentsFlags: (upstream: unknown) => void, deps: CatalogForwardDeps, policy?: OrchestratorRolesPolicy, onOutcome?: (outcome: RoleForwardOutcome) => void): void;
/** Forward `/v1internal:listExperiments` and append opted-in catalog IDs to `orchestrator-model-roles` only. */
export declare function forwardCloudCodeExperiments(req: http.IncomingMessage, res: http.ServerResponse, body: Buffer, targetUrl: string, roleIds: OrchestratorRoleIds, inspectExperimentsFlags: (upstream: unknown) => void, deps: CatalogForwardDeps, policy?: OrchestratorRolesPolicy, onOutcome?: (outcome: RoleForwardOutcome) => void): void;
//# sourceMappingURL=catalog-injector.d.ts.map