/** Shared types, constants, runtime state, and IPC bridge for the sandboxed custom-model preload. */
import { ipcRenderer } from 'electron';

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
  enabled?: boolean;
  supportsThinking?: boolean;
  thinkingBudget?: number;
  reasoningEffort?: string;
  defaultReasoningEffort?: string;
  supportedReasoningEfforts?: string[];
  nativeCatalogId?: string;
  nativeModelId?: string;
  nativePickerAvailable?: boolean;
  nativeRoles?: ('orchestrator' | 'executor')[];
  allowUnauthorized?: boolean;
  encrypted?: boolean;
  [key: string]: unknown;
}
export interface UpstreamUpdateResult extends ActionResult {
  repo?: string;
  branch?: string;
  currentVersion?: string;
  currentCommit?: string;
  latestCommit?: string;
  latestCommitFull?: string;
  latestMessage?: string;
  latestDate?: string;
  commitUrl?: string;
  compareUrl?: string;
  repoUrl?: string;
  upToDate?: boolean;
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
}
export const PROVIDER_DISPLAY_LABELS: Record<string, string> = {
  openai: 'OpenAI',
  'openai-responses': 'OpenAI Responses',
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
  error?: string;
  at: number;
}

export interface PickerSearchController {
  menu: HTMLElement;
  update: () => void;
  refresh: () => Promise<void>;
  cleanup: () => void;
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
  openGenerationTest: (model: CustomModelEntry) => void;
  openToolTest: (model: CustomModelEntry) => void;
  openDiagnostics: () => Promise<void>;
  openGateway: () => Promise<void>;
}

export interface PickerObserver {
  findSettingsMount: () => HTMLElement | null;
  injectCustomModelsSection: () => void;
  checkModelPickerSearch: () => void;
  syncModelTriggerEffort: (sourceModels?: CustomModelEntry[]) => void;
  setupInjectionObserver: () => void;
  getCustomModelsForInjection: () => Promise<CustomModelEntry[]>;
}

export interface PreloadState {
  modelList: CustomModelEntry[];
  searchTerm: string;
  fleetBusy: boolean;
  cancelModalOperation: (() => void) | undefined;
  customModelsCache: { models: CustomModelEntry[]; ts: number };
  knownNativeLabels: Set<string>;
  customCatalogLabels: Map<string, string>;
  ambiguousCustomModels: Set<string>;
  onSyncModelTriggerEffort: (sourceModels?: CustomModelEntry[]) => void;
  onRenderCustomModelsList: () => Promise<void>;
  onModelsChanged: () => Promise<void>;
  onRenderGoogleFleet: () => void;
  onRefreshFleetQuotas: (force?: boolean) => Promise<void>;
  onFindSettingsMount: () => HTMLElement | null;
  onOpenModelModal: (existing?: CustomModelEntry, mode?: 'edit' | 'duplicate' | 'discover') => Promise<void>;
  onOpenImportExport: (kind: 'import' | 'export') => Promise<void>;
  onDiscoverLocal: () => Promise<void>;
  onOpenGateway: () => Promise<void>;
  onOpenDiagnostics: () => Promise<void>;
}

export function createPreloadState(): PreloadState {
  return {
    modelList: [],
    searchTerm: '',
    fleetBusy: false,
    cancelModalOperation: undefined,
    customModelsCache: { models: [], ts: 0 },
    knownNativeLabels: new Set<string>(),
    customCatalogLabels: new Map<string, string>(),
    ambiguousCustomModels: new Set<string>(),
    onSyncModelTriggerEffort: () => {},
    onRenderCustomModelsList: async () => {},
    onModelsChanged: async () => {},
    onRenderGoogleFleet: () => {},
    onRefreshFleetQuotas: async () => {},
    onFindSettingsMount: () => null,
    onOpenModelModal: async () => {},
    onOpenImportExport: async () => {},
    onDiscoverLocal: async () => {},
    onOpenGateway: async () => {},
    onOpenDiagnostics: async () => {},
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
  checkUpstreamUpdate: (): Promise<UpstreamUpdateResult> => ipcRenderer.invoke('storage:check-upstream-update'),
  openUpstreamUrl: (url: string): Promise<ActionResult> => ipcRenderer.invoke('storage:open-upstream-url', url),
};

export const requireSuccess = (result: ActionResult): ActionResult => {
  if (!result?.success) throw new Error(result?.error || 'The operation could not be completed.');
  return result;
};
