/** Shared types, constants, runtime state, and IPC bridge for the sandboxed custom-model preload. */
import { ipcRenderer } from 'electron';
import { UiError, isUiError, message, type UiLanguagePref, type UiMessage, type UiText } from './i18n';

export { UiError, isUiError };

export interface CustomModelEntry {
  name: string;
  displayName?: string;
  catalogDisplayName?: string;
  description?: string;
  provider: string;
  apiKey: string;
  apiUrl: string;
  externalModelName: string;
  apiFormat?: string;
  authMode?: 'api-key' | 'codex-local';
  enabled?: boolean;
  supportsThinking?: boolean;
  thinkingBudget?: number;
  reasoningEffort?: string;
  defaultReasoningEffort?: string;
  supportedReasoningEfforts?: string[];
  effectiveReasoningEfforts?: string[];
  nativeCatalogId?: string;
  nativeModelId?: string;
  nativePickerAvailable?: boolean;
  nativeRoles?: ('orchestrator' | 'executor')[];
  backgroundGuard?: {
    enabled: boolean;
    effort?: 'minimal' | 'low' | 'medium';
    maxApproxTokens?: number;
  };
  allowUnauthorized?: boolean;
  encrypted?: boolean;
  [key: string]: unknown;
}
export interface UpstreamUpdateCommit {
  sha: string;
  message: string;
  date?: string;
}
export interface UpstreamUpdateResult extends ActionResult {
  repo?: string;
  branch?: string;
  currentVersion?: string;
  currentCommit?: string;
  currentBranch?: string;
  latestCommit?: string;
  latestCommitFull?: string;
  latestMessage?: string;
  latestNotes?: string;
  latestDate?: string;
  aheadBy?: number;
  commits?: UpstreamUpdateCommit[];
  commitUrl?: string;
  compareUrl?: string;
  repoUrl?: string;
  upToDate?: boolean;
  canAutoUpdate?: boolean;
  autoUpdateMode?: 'desktop-staged' | 'standalone-reload' | 'manual';
  autoUpdateReason?: string;
  updateCommand?: string;
}
export interface ApplyUpdateResult extends ActionResult {
  mode?: 'desktop-staged' | 'standalone-restart' | 'built' | 'up-to-date';
  code?: string;
  fromCommit?: string;
  toCommit?: string;
  logPath?: string;
  updateCommand?: string;
}
export interface ProviderPreset {
  id: string;
  label: string;
  defaultUrl: string;
  apiFormat: string;
  keyRequired: boolean;
}
export interface ModelPricing {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  currency?: string;
}
export interface ModelChoice {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  supportsVision?: boolean;
  supportsThinking?: boolean;
  supportedReasoningEfforts?: string[];
  defaultReasoningEffort?: string;
  pricing?: ModelPricing;
}
export interface ActionResult {
  success: boolean;
  error?: string;
  message?: string;
  count?: number;
  status?: number;
}
export interface ToolProbeResult extends ActionResult {
  toolCalled?: boolean;
  toolName?: string;
  roundTripVerified?: boolean;
  latencyMs?: number;
}
export type OrchestratorRolesFallbackMode = 'auto' | 'never';
export type OrchestratorRolesMergeMode = 'merge' | 'replace';
export type OrchestratorRolesPlacement = 'append' | 'prepend';
export type OrchestratorRoleIdMode = 'exact' | 'group' | 'both';
export type SwarmSuggestedMode = 'off' | 'selected' | 'all';
export type DefaultWorkerStatus = 'inherit' | 'active' | 'disabled' | 'unavailable' | 'missing';

export interface SwarmModelCandidate {
  name: string;
  enabled?: boolean;
  displayName?: string;
  externalModelName?: string;
}

export interface EffectiveSwarmSummary {
  mode: SwarmSuggestedMode;
  defaultWorkerModel?: string;
  defaultWorkerResolvedName?: string;
  defaultWorkerStatus: DefaultWorkerStatus;
  suggestedModels: string[];
  suggestedCatalogIds: string[];
  unavailableModels: string[];
}

export interface OrchestratorRoleListPair {
  orchestrators?: string[];
  executors?: string[];
}

export interface OrchestratorRolesConfigEntry {
  schemaVersion: 1;
  fallbackSynthesis: OrchestratorRolesFallbackMode;
  mode: OrchestratorRolesMergeMode;
  customPlacement: OrchestratorRolesPlacement;
  filterByUpstreamCatalog: boolean;
  roleIdMode: OrchestratorRoleIdMode;
  nativeSeeds?: OrchestratorRoleListPair;
  pinned?: OrchestratorRoleListPair;
  exclude?: OrchestratorRoleListPair;
  swarmDefaultWorkerModel?: string;
  includeCustomInSwarmSuggestedModels?: boolean;
  swarmSuggestedModels?: string[];
}

export interface OrchestratorRolesPayload {
  success?: boolean;
  config: OrchestratorRolesConfigEntry;
  defaults: OrchestratorRolesConfigEntry;
  effectiveRoles: { orchestrators: string[]; executors: string[] };
  effectiveSwarm?: EffectiveSwarmSummary;
  configSource: 'default' | 'file' | 'corrupt-fallback';
  revision?: string;
}

export interface ModelMetadataRefreshResult extends ActionResult {
  found: boolean;
  modelName?: string;
  externalModelName?: string;
  supportsThinking?: boolean;
  supportedReasoningEfforts?: string[];
  defaultReasoningEffort?: string;
  supportsVision?: boolean;
  supportsPdf?: boolean;
  contextWindow?: number;
  maxOutputTokens?: number;
}

export interface RestartRuntimeResult extends ActionResult {
  mode?: 'app-relaunch' | 'proxy-reload';
  resetCircuits?: number;
}

export interface OrchestratorRolesDiagnostics {
  aicodeMendelActive?: boolean;
  aicodeFetchConfigSeen?: boolean;
  seedDrift?: boolean;
  lastEvent?: string | null;
  configSource?: 'default' | 'file' | 'corrupt-fallback';
  fallbackSynthesis?: OrchestratorRolesFallbackMode;
  mode?: OrchestratorRolesMergeMode;
  roleIdMode?: OrchestratorRoleIdMode;
  orchestratorCount?: number;
  executorCount?: number;
  counters?: {
    cloudCodeMerged: number;
    aicodeMerged: number;
    synthesized: number;
    seedDrift: number;
    parseWarnings: number;
    unchanged: number;
  };
}

export interface DiscoveryResult extends ActionResult {
  models?: ModelChoice[];
}
export interface DiagnosticsSummary {
  requests: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  measuredRequests: number;
  measuredInputRequests?: number;
  measuredOutputRequests?: number;
  measuredCachedRequests?: number;
  measuredCacheCreateRequests?: number;
  cacheUnknownRequests?: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  cacheCreateTokens?: number;
  avgLatencyMs?: number;
  avgTtftMs?: number;
  cacheHitRatePct?: number;
  [key: string]: unknown;
}
export interface DiagnosticsSnapshot extends ActionResult {
  active: number;
  summary: DiagnosticsSummary;
  orchestratorRoles?: OrchestratorRolesDiagnostics;
  recentModels: string[];
  requests: {
    model: string;
    provider: string;
    timestamp: number;
    outcome: string;
    status?: number;
    latencyMs: number;
    headerLatencyMs?: number;
    ttftMs?: number;
    stream: boolean;
    kind: string;
    inputTokens?: number;
    outputTokens?: number;
    cachedTokens?: number;
    cacheCreateTokens?: number;
    cacheUnknown?: boolean;
    thoughtTokens?: number;
    routeReason?: string;
    fallbackUsed?: boolean;
  }[];
}
export interface GatewayConfig {
  url: string;
  token: string;
  dashboardUrl: string;
  autoSync?: boolean;
}
export interface GatewaySyncResult {
  success: boolean;
  status: 'synced' | 'unchanged' | 'skipped' | 'offline';
  added: number;
  updated: number;
  removed: number;
  skippedCollisions: number;
  count: number;
  changed: boolean;
  reason?: string;
  error?: string;
}
export interface GoogleAccountEntry {
  id: string;
  label?: string;
  email?: string;
  refreshToken?: string;
  accessToken?: string;
  expiresAt?: number;
  clientId?: string;
  clientSecret?: string;
  project?: string;
  authMode?: 'custom' | 'antigravity';
  cloudCodeEndpoint?: string;
  enabled?: boolean;
}
export interface QuotaBucket {
  id: string;
  displayName?: string;
  groupName?: string;
  remainingFraction?: number;
  resetTime?: string;
}
export interface AccountQuota {
  buckets: QuotaBucket[];
  groups?: { name?: string; displayName?: string; buckets?: QuotaBucket[] }[];
  planTier?: string;
  email?: string;
}

export const PICKER_CACHE_KEY = 'agy_custom_models_picker_cache_v1';
export const UI_PREFS_KEY = 'agy_custom_models_ui_prefs_v1';
export interface CustomModelsUiPrefs {
  showConfig: boolean;
  showDisabled: boolean;
  collapsedGroups: string[];
  language?: UiLanguagePref;
  autoCheckUpdates?: boolean;
  skippedCommit?: string;
  lastUpdateCheckAt?: number;
  lastUpdateResult?: UpstreamUpdateResult;
}
export const PROVIDER_DISPLAY_LABELS: Record<string, string> = {
  openai: 'OpenAI',
  'openai-responses': 'OpenAI Responses',
  'openai-codex': 'OpenAI Codex (ChatGPT OAuth)',
  anthropic: 'Anthropic',
  google: 'Google Gemini',
  'google-cloudcode': 'Google Cloud Code',
  openrouter: 'OpenRouter',
  'workers-ai': 'Cloudflare Workers AI',
  together: 'Together AI',
  huggingface: 'Hugging Face',
  sambanova: 'SambaNova',
  siliconflow: 'SiliconFlow',
  novita: 'Novita AI',
  dashscope: 'Alibaba Cloud Model Studio',
  deepseek: 'DeepSeek',
  kimi: 'Moonshot / Kimi',
  fireworks: 'Fireworks AI',
  groq: 'Groq',
  mistral: 'Mistral',
  codestral: 'Codestral',
  cerebras: 'Cerebras',
  nvidia: 'NVIDIA NIM',
  minimax: 'MiniMax',
  opencode: 'OpenCode',
  zen: 'OpenCode Zen',
  'opencode-go': 'OpenCode Go',
  wafer: 'Wafer',
  zai: 'Z.AI',
  xai: 'xAI',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  llamacpp: 'llama.cpp',
  vllm: 'vLLM',
  localai: 'LocalAI',
  tabby: 'TabbyAPI',
  textgen: 'Text Generation WebUI',
  litellm: 'LiteLLM',
  aphrodite: 'Aphrodite',
  custom: 'Custom Endpoint',
};

export const NORMAL_REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export const STANDARD_DEFAULT_EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
export const NO_THINK_PREFIX_PATTERN = /^no-?think\//i;
export const ADAPTIVE_ANTHROPIC_PATTERN =
  /(?:^|[/.])(?:(?:claude-)?(?:opus|sonnet|haiku|fable)-|claude-)(?:4[.-][6-9]|[5-9])(?=$|[^0-9])/i;
export const LEGACY_ANTHROPIC_PROVIDERS = new Set(['deepseek', 'kimi', 'fireworks', 'lmstudio', 'llamacpp']);
export const STATIC_ANTHROPIC_PROVIDERS = new Set([
  'anthropic',
  'minimax',
  'wafer',
  'zai',
  ...LEGACY_ANTHROPIC_PROVIDERS,
]);
export const STATIC_GOOGLE_PROVIDERS = new Set(['google', 'google-cloudcode']);

export interface NativeEffortStyle {
  color?: string;
  opacity?: string;
  fontSize?: string;
  fontWeight?: string;
  fontFamily?: string;
  lineHeight?: string;
  letterSpacing?: string;
  gapPx?: number;
}

export interface NativeMenuTokens {
  itemPaddingTop?: string;
  itemPaddingRight?: string;
  itemPaddingBottom?: string;
  itemPaddingLeft?: string;
  itemBorderRadius?: string;
  itemFontSize?: string;
  itemLineHeight?: string;
  itemFontFamily?: string;
  itemFontWeight?: string;
  itemColor?: string;
  selectedColor?: string;
  headerFontSize?: string;
  headerFontWeight?: string;
  headerFontFamily?: string;
  headerLineHeight?: string;
  headerColor?: string;
  headerOpacity?: string;
}

export interface QuotaCacheEntry {
  quota?: AccountQuota;
  error?: UiText;
  at: number;
}

export type PendingApplyScope = 'restart-required' | 'new-session' | 'next-request';

export interface PendingApplyNotice {
  scope: PendingApplyScope;
  reason: string;
  reasonMessage?: UiMessage;
}

export interface GoogleFleetPanel {
  invalidateQuotas: () => void;
  refreshFleetQuotas: (force?: boolean) => Promise<void>;
  renderGoogleFleet: () => void;
}

export interface ModelManagerPanel {
  modelsChanged: () => Promise<void>;
  renderCustomModelsList: () => Promise<void>;
  openModelModal: (existing?: CustomModelEntry, mode?: 'edit' | 'duplicate' | 'discover') => Promise<void>;
  openImportExport: (kind: 'import' | 'export') => Promise<void>;
  discoverLocal: () => Promise<void>;
  openDiagnostics: () => Promise<void>;
  openGateway: () => Promise<void>;
  openOrchestratorRoles: () => Promise<void>;
}

export interface PickerObserver {
  findSettingsMount: () => HTMLElement | null;
  injectCustomModelsSection: () => void;
  checkModelPickerSearch: () => void;
  syncModelTriggerEffort: (sourceModels?: CustomModelEntry[]) => void;
  setupInjectionObserver: () => void;
  getCustomModelsForInjection: () => Promise<CustomModelEntry[]>;
  notifyConfigChange: (scope: PendingApplyScope, reason: UiText) => void;
  requestRestart: () => void;
}

export interface PreloadState {
  modelList: CustomModelEntry[];
  searchTerm: string;
  fleetBusy: boolean;
  cancelModalOperation: (() => void) | undefined;
  customModelsCache: { models: CustomModelEntry[]; ts: number };
  providersCache: ProviderPreset[];
  knownNativeLabels: Set<string>;
  customCatalogLabels: Map<string, string>;
  ambiguousCustomModels: Set<string>;
  pendingApplyNotice: PendingApplyNotice | undefined;
  orchestratorRolesConfig: OrchestratorRolesPayload | null;
  onSyncModelTriggerEffort: (sourceModels?: CustomModelEntry[]) => void;
  onRenderCustomModelsList: () => Promise<void>;
  onModelsChanged: () => Promise<void>;
  onNotifyConfigChange: (scope: PendingApplyScope, reason: UiText) => void;
  onRequestRestart: () => void;
  onRenderGoogleFleet: () => void;
  onRefreshFleetQuotas: (force?: boolean) => Promise<void>;
  onFindSettingsMount: () => HTMLElement | null;
  onOpenModelModal: (existing?: CustomModelEntry, mode?: 'edit' | 'duplicate' | 'discover') => Promise<void>;
  onOpenImportExport: (kind: 'import' | 'export') => Promise<void>;
  onDiscoverLocal: () => Promise<void>;
  onOpenGateway: () => Promise<void>;
  onOpenDiagnostics: () => Promise<void>;
  onOpenOrchestratorRoles: () => Promise<void>;
}

export function createPreloadState(): PreloadState {
  return {
    modelList: [],
    searchTerm: '',
    fleetBusy: false,
    cancelModalOperation: undefined,
    customModelsCache: { models: [], ts: 0 },
    providersCache: [],
    knownNativeLabels: new Set<string>(),
    customCatalogLabels: new Map<string, string>(),
    ambiguousCustomModels: new Set<string>(),
    pendingApplyNotice: undefined,
    orchestratorRolesConfig: null,
    onSyncModelTriggerEffort: () => {},
    onRenderCustomModelsList: async () => {},
    onModelsChanged: async () => {},
    onNotifyConfigChange: () => {},
    onRequestRestart: () => {},
    onRenderGoogleFleet: () => {},
    onRefreshFleetQuotas: async () => {},
    onFindSettingsMount: () => null,
    onOpenModelModal: async () => {},
    onOpenImportExport: async () => {},
    onDiscoverLocal: async () => {},
    onOpenGateway: async () => {},
    onOpenDiagnostics: async () => {},
    onOpenOrchestratorRoles: async () => {},
  };
}

export const storageAPI = {
  getCustomModels: (): Promise<CustomModelEntry[]> => ipcRenderer.invoke('storage:get-custom-models'),
  saveCustomModel: (model: CustomModelEntry): Promise<ActionResult> =>
    ipcRenderer.invoke('storage:save-custom-model', model),
  setReasoningEffort: (
    { name, provider, apiUrl, externalModelName, apiFormat }: Partial<CustomModelEntry>,
    effort: string | undefined,
  ): Promise<ActionResult> =>
    ipcRenderer.invoke(
      'storage:set-model-reasoning-effort',
      { name, provider, apiUrl, externalModelName, apiFormat },
      effort,
    ),
  deleteCustomModel: (name: string): Promise<ActionResult> => ipcRenderer.invoke('storage:delete-custom-model', name),
  testModelConnection: (model: Partial<CustomModelEntry>): Promise<ActionResult> =>
    ipcRenderer.invoke('storage:test-model-connection', model),
  testModelGeneration: (model: Partial<CustomModelEntry>): Promise<ActionResult> =>
    ipcRenderer.invoke('storage:test-model-generation', model),
  testModelTools: (model: Partial<CustomModelEntry>): Promise<ToolProbeResult> =>
    ipcRenderer.invoke('storage:test-model-tools', model),
  getPresets: (): Promise<ProviderPreset[]> => ipcRenderer.invoke('storage:get-provider-presets'),
  discoverModels: (params: Partial<CustomModelEntry>): Promise<DiscoveryResult> =>
    ipcRenderer.invoke('storage:discover-models', params),
  refreshModelMetadata: (name: string, externalModelName?: string): Promise<ModelMetadataRefreshResult> =>
    ipcRenderer.invoke('storage:refresh-model-metadata', name, externalModelName),
  getOrchestratorRolesConfig: (): Promise<OrchestratorRolesPayload> =>
    ipcRenderer.invoke('storage:get-orchestrator-roles-config'),
  saveOrchestratorRolesConfig: (
    config: OrchestratorRolesConfigEntry,
    expectedRevision?: string,
  ): Promise<ActionResult & OrchestratorRolesPayload> =>
    expectedRevision === undefined
      ? ipcRenderer.invoke('storage:save-orchestrator-roles-config', config)
      : ipcRenderer.invoke('storage:save-orchestrator-roles-config', config, expectedRevision),
  resetOrchestratorRolesConfig: (expectedRevision?: string): Promise<ActionResult & OrchestratorRolesPayload> =>
    expectedRevision === undefined
      ? ipcRenderer.invoke('storage:reset-orchestrator-roles-config')
      : ipcRenderer.invoke('storage:reset-orchestrator-roles-config', expectedRevision),
  setNativeRoles: (
    name: string,
    nativeRoles: ('orchestrator' | 'executor')[],
    expectedNativeRoles: ('orchestrator' | 'executor')[],
  ): Promise<ActionResult> =>
    ipcRenderer.invoke('storage:save-custom-model', {
      action: 'set-native-roles',
      name,
      expectedNativeRoles,
      nativeRoles,
    }),
  checkUpstreamUpdate: (): Promise<UpstreamUpdateResult> => ipcRenderer.invoke('storage:check-upstream-update'),
  applyUpstreamUpdate: (): Promise<ApplyUpdateResult> => ipcRenderer.invoke('storage:apply-upstream-update'),
  openUpstreamUrl: (url: string): Promise<ActionResult> => ipcRenderer.invoke('storage:open-upstream-url', url),
  restartRuntime: (): Promise<RestartRuntimeResult> => ipcRenderer.invoke('storage:restart-runtime'),
  syncGatewayModels: (options?: {
    force?: boolean;
    bypassEtag?: boolean;
    minIntervalMs?: number;
  }): Promise<GatewaySyncResult | undefined> => ipcRenderer.invoke('storage:sync-gateway-models', options),
};

export function nonBlankText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export function requireSuccess<T extends ActionResult>(
  result: T,
  fallback: UiMessage = message('common.operationFailed'),
): T {
  if (!result || typeof result !== 'object' || Array.isArray(result) || result.success !== true) {
    const err =
      result && typeof result === 'object' && !Array.isArray(result)
        ? (result as { error?: unknown }).error
        : undefined;
    if (typeof err === 'string' && err.trim()) {
      throw new Error(err);
    }
    throw new UiError(fallback);
  }
  return result;
}

export function assertIpcValue<T>(value: unknown, fallbackError: UiMessage = message('common.operationFailed')): T {
  if (!value || typeof value !== 'object') {
    throw new UiError(fallbackError);
  }
  if ('success' in value && (value as { success?: unknown }).success === false) {
    const err = (value as { error?: unknown }).error;
    if (typeof err === 'string' && err.trim()) {
      throw new Error(err);
    }
    throw new UiError(fallbackError);
  }
  if (!Array.isArray(value) && Object.keys(value).length === 0) {
    throw new UiError(fallbackError);
  }
  return value as T;
}

export function assertIpcArray<T>(value: unknown, fallbackError: UiMessage = message('common.operationFailed')): T[] {
  const checked = assertIpcValue<unknown>(value, fallbackError);
  if (!Array.isArray(checked)) throw new UiError(fallbackError);
  return checked as T[];
}

export function formatErrorMessage(error: unknown, fallback: UiText = ''): UiText {
  if (isUiError(error)) return error.uiMessage;
  if (error instanceof Error && error.message.trim()) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const rawMsg = (error as { message?: unknown }).message;
    if (typeof rawMsg === 'string' && rawMsg.trim()) return rawMsg;
  }
  if (typeof error === 'string') {
    const cleaned = error.replace(/^Error:\s*/i, '').trim();
    if (cleaned) return cleaned;
  }
  return fallback;
}
