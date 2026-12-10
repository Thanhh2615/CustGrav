/** Sandboxed custom-model UI bundle generated from src/preload/*.ts. Requires Electron only. */
'use strict';
const __electron = require('electron');
const __modules = {
  './types': function (exports, module) {
Object.defineProperty(exports, "__esModule", { value: true });
exports.storageAPI = exports.STATIC_GOOGLE_PROVIDERS = exports.STATIC_ANTHROPIC_PROVIDERS = exports.LEGACY_ANTHROPIC_PROVIDERS = exports.ADAPTIVE_ANTHROPIC_PATTERN = exports.NO_THINK_PREFIX_PATTERN = exports.STANDARD_DEFAULT_EFFORTS = exports.NORMAL_REASONING_EFFORTS = exports.PROVIDER_DISPLAY_LABELS = exports.UI_PREFS_KEY = exports.PICKER_CACHE_KEY = exports.isUiError = exports.UiError = void 0;
exports.createPreloadState = createPreloadState;
exports.nonBlankText = nonBlankText;
exports.requireSuccess = requireSuccess;
exports.assertIpcValue = assertIpcValue;
exports.assertIpcArray = assertIpcArray;
exports.formatErrorMessage = formatErrorMessage;
/** Shared types, constants, runtime state, and IPC bridge for the sandboxed custom-model preload. */
const electron_1 = __electron;
const i18n_1 = __load("./i18n");
Object.defineProperty(exports, "UiError", { enumerable: true, get: function () { return i18n_1.UiError; } });
Object.defineProperty(exports, "isUiError", { enumerable: true, get: function () { return i18n_1.isUiError; } });
exports.PICKER_CACHE_KEY = 'agy_custom_models_picker_cache_v1';
exports.UI_PREFS_KEY = 'agy_custom_models_ui_prefs_v1';
exports.PROVIDER_DISPLAY_LABELS = {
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
exports.NORMAL_REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
exports.STANDARD_DEFAULT_EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
exports.NO_THINK_PREFIX_PATTERN = /^no-?think\//i;
exports.ADAPTIVE_ANTHROPIC_PATTERN = /(?:^|[/.])(?:(?:claude-)?(?:opus|sonnet|haiku|fable)-|claude-)(?:4[.-][6-9]|[5-9])(?=$|[^0-9])/i;
exports.LEGACY_ANTHROPIC_PROVIDERS = new Set(['deepseek', 'kimi', 'fireworks', 'lmstudio', 'llamacpp']);
exports.STATIC_ANTHROPIC_PROVIDERS = new Set([
    'anthropic',
    'minimax',
    'wafer',
    'zai',
    ...exports.LEGACY_ANTHROPIC_PROVIDERS,
]);
exports.STATIC_GOOGLE_PROVIDERS = new Set(['google', 'google-cloudcode']);
function createPreloadState() {
    return {
        modelList: [],
        searchTerm: '',
        fleetBusy: false,
        cancelModalOperation: undefined,
        customModelsCache: { models: [], ts: 0 },
        providersCache: [],
        knownNativeLabels: new Set(),
        customCatalogLabels: new Map(),
        ambiguousCustomModels: new Set(),
        pendingApplyNotice: undefined,
        orchestratorRolesConfig: null,
        onSyncModelTriggerEffort: () => { },
        onRenderCustomModelsList: async () => { },
        onModelsChanged: async () => { },
        onNotifyConfigChange: () => { },
        onRequestRestart: () => { },
        onRenderGoogleFleet: () => { },
        onRefreshFleetQuotas: async () => { },
        onFindSettingsMount: () => null,
        onOpenModelModal: async () => { },
        onOpenImportExport: async () => { },
        onDiscoverLocal: async () => { },
        onOpenGateway: async () => { },
        onOpenDiagnostics: async () => { },
        onOpenOrchestratorRoles: async () => { },
    };
}
exports.storageAPI = {
    getCustomModels: () => electron_1.ipcRenderer.invoke('storage:get-custom-models'),
    saveCustomModel: (model) => electron_1.ipcRenderer.invoke('storage:save-custom-model', model),
    setReasoningEffort: ({ name, provider, apiUrl, externalModelName, apiFormat }, effort) => electron_1.ipcRenderer.invoke('storage:set-model-reasoning-effort', { name, provider, apiUrl, externalModelName, apiFormat }, effort),
    deleteCustomModel: (name) => electron_1.ipcRenderer.invoke('storage:delete-custom-model', name),
    testModelConnection: (model) => electron_1.ipcRenderer.invoke('storage:test-model-connection', model),
    testModelGeneration: (model) => electron_1.ipcRenderer.invoke('storage:test-model-generation', model),
    testModelTools: (model) => electron_1.ipcRenderer.invoke('storage:test-model-tools', model),
    getPresets: () => electron_1.ipcRenderer.invoke('storage:get-provider-presets'),
    discoverModels: (params) => electron_1.ipcRenderer.invoke('storage:discover-models', params),
    refreshModelMetadata: (name, externalModelName) => electron_1.ipcRenderer.invoke('storage:refresh-model-metadata', name, externalModelName),
    getOrchestratorRolesConfig: () => electron_1.ipcRenderer.invoke('storage:get-orchestrator-roles-config'),
    saveOrchestratorRolesConfig: (config, expectedRevision) => expectedRevision === undefined
        ? electron_1.ipcRenderer.invoke('storage:save-orchestrator-roles-config', config)
        : electron_1.ipcRenderer.invoke('storage:save-orchestrator-roles-config', config, expectedRevision),
    resetOrchestratorRolesConfig: (expectedRevision) => expectedRevision === undefined
        ? electron_1.ipcRenderer.invoke('storage:reset-orchestrator-roles-config')
        : electron_1.ipcRenderer.invoke('storage:reset-orchestrator-roles-config', expectedRevision),
    setNativeRoles: (name, nativeRoles, expectedNativeRoles) => electron_1.ipcRenderer.invoke('storage:save-custom-model', {
        action: 'set-native-roles',
        name,
        expectedNativeRoles,
        nativeRoles,
    }),
    checkUpstreamUpdate: () => electron_1.ipcRenderer.invoke('storage:check-upstream-update'),
    applyUpstreamUpdate: () => electron_1.ipcRenderer.invoke('storage:apply-upstream-update'),
    openUpstreamUrl: (url) => electron_1.ipcRenderer.invoke('storage:open-upstream-url', url),
    restartRuntime: () => electron_1.ipcRenderer.invoke('storage:restart-runtime'),
    syncGatewayModels: (options) => electron_1.ipcRenderer.invoke('storage:sync-gateway-models', options),
};
function nonBlankText(value) {
    return typeof value === 'string' && value.trim() ? value : undefined;
}
function requireSuccess(result, fallback = (0, i18n_1.message)('common.operationFailed')) {
    if (!result || typeof result !== 'object' || Array.isArray(result) || result.success !== true) {
        const err = result && typeof result === 'object' && !Array.isArray(result)
            ? result.error
            : undefined;
        if (typeof err === 'string' && err.trim()) {
            throw new Error(err);
        }
        throw new i18n_1.UiError(fallback);
    }
    return result;
}
function assertIpcValue(value, fallbackError = (0, i18n_1.message)('common.operationFailed')) {
    if (!value || typeof value !== 'object') {
        throw new i18n_1.UiError(fallbackError);
    }
    if ('success' in value && value.success === false) {
        const err = value.error;
        if (typeof err === 'string' && err.trim()) {
            throw new Error(err);
        }
        throw new i18n_1.UiError(fallbackError);
    }
    if (!Array.isArray(value) && Object.keys(value).length === 0) {
        throw new i18n_1.UiError(fallbackError);
    }
    return value;
}
function assertIpcArray(value, fallbackError = (0, i18n_1.message)('common.operationFailed')) {
    const checked = assertIpcValue(value, fallbackError);
    if (!Array.isArray(checked))
        throw new i18n_1.UiError(fallbackError);
    return checked;
}
function formatErrorMessage(error, fallback = '') {
    if ((0, i18n_1.isUiError)(error))
        return error.uiMessage;
    if (error instanceof Error && error.message.trim())
        return error.message;
    if (error && typeof error === 'object' && 'message' in error) {
        const rawMsg = error.message;
        if (typeof rawMsg === 'string' && rawMsg.trim())
            return rawMsg;
    }
    if (typeof error === 'string') {
        const cleaned = error.replace(/^Error:\s*/i, '').trim();
        if (cleaned)
            return cleaned;
    }
    return fallback;
}
  },
  './host-dom-labels': function (exports, module) {
/** Host-side Antigravity DOM label normalization and English/Vietnamese recognition. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeHostLabel = normalizeHostLabel;
exports.matchesHostLabel = matchesHostLabel;
exports.matchesHostLabelPrefix = matchesHostLabelPrefix;
exports.hasHostMcpEvidence = hasHostMcpEvidence;
exports.isHostByokBadgeActive = isHostByokBadgeActive;
const HOST_LABEL_MAP = new Map([
    ['settings', ['settings', 'cài đặt']],
    [
        'modelsUsage',
        ['models & usage', 'models and usage', 'model settings', 'mô hình & mức sử dụng', 'mô hình và mức sử dụng'],
    ],
    ['mcpServers', ['mcp servers', 'mcp', 'máy chủ mcp']],
    ['refresh', ['refresh', 'làm mới']],
    ['refreshQuota', ['refresh quota', 'làm mới quota', 'làm mới dữ liệu quota và credit']],
    ['orchestratorModel', ['orchestrator model', 'model orchestrator']],
    ['executorModel', ['executor model', 'model executor']],
    ['viewUsage', ['view usage', 'xem mức sử dụng']],
    ['thinkingEffort', ['thinking effort', 'mức độ suy luận']],
    ['modelUsage', ['usage', 'model usage', 'mức sử dụng']],
    ['model', ['model', 'mô hình']],
]);
function normalizeHostLabel(text) {
    if (typeof text !== 'string')
        return '';
    return text
        .normalize('NFC')
        .replace(/\u00a0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}
function matchesHostLabel(kind, text) {
    const normalized = normalizeHostLabel(text);
    if (!normalized)
        return false;
    const aliases = HOST_LABEL_MAP.get(kind);
    return aliases ? aliases.includes(normalized) : false;
}
function matchesHostLabelPrefix(kind, text) {
    const normalized = normalizeHostLabel(text);
    if (!normalized)
        return false;
    const aliases = HOST_LABEL_MAP.get(kind);
    if (!aliases)
        return false;
    for (const alias of aliases) {
        if (normalized === alias)
            return true;
        if (!normalized.startsWith(alias))
            continue;
        const boundary = normalized.charAt(alias.length);
        if (boundary === ' ' ||
            boundary === ':' ||
            boundary === '-' ||
            boundary === '–' ||
            boundary === '—' ||
            boundary === '(') {
            return true;
        }
    }
    return false;
}
function hasHostMcpEvidence(text) {
    const normalized = normalizeHostLabel(text);
    if (!normalized)
        return false;
    return (/\bmcp\b/i.test(normalized) || normalized.includes('model context protocol') || normalized.includes('máy chủ mcp'));
}
function isHostByokBadgeActive(text) {
    const normalized = normalizeHostLabel(text);
    if (!normalized)
        return false;
    if (/\binactive\b/i.test(normalized) || /(?:không|chưa|ngừng)\s+(?:hoạt động|kích hoạt)/i.test(normalized)) {
        return false;
    }
    return /\bactive\b/i.test(normalized) || /(?:đang\s+hoạt động|hoạt động|(?:đang|đã)\s+kích hoạt)/i.test(normalized);
}
  },
  './ui-messages': function (exports, module) {
/** Typed English and Vietnamese message catalogs for the CustGrav renderer overlay. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.viMessages = exports.enMessages = void 0;
exports.enMessages = {
    // Common
    'common.close': 'Close',
    'common.cancel': 'Cancel',
    'common.save': 'Save',
    'common.enabled': 'Enabled',
    'common.disabled': 'Disabled',
    'common.unavailable': 'Unavailable',
    'common.duplicate': 'Duplicate',
    'common.selected': 'Selected',
    'common.use': 'Use',
    'common.hide': 'Hide',
    'common.unknown': 'unknown',
    'common.yes': 'yes',
    'common.no': 'no',
    'common.detected': 'detected',
    'common.none': 'none',
    'common.aboutField': 'About {field}',
    'common.countModelsOne': '{count} model',
    'common.countModelsMany': '{count} models',
    'common.validationJsonObject': '{field} must be a JSON object.',
    'common.validationMinInteger': '{field} must be a whole number of at least {min}.',
    'common.validationInvalidUrl': 'Enter a complete http:// or https:// API URL.',
    'common.validationUrlCredentials': 'Use an HTTP or HTTPS URL. Enter credentials in the API key field.',
    'common.operationFailed': 'The operation could not be completed.',
    'common.joinComma': '{first}, {second}',
    'common.joinSpace': '{first} {second}',
    'common.joinNewline': '{first}\n{second}',
    'common.joinDot': '{first} · {second}',
    'common.colonPair': '{label}: {value}',
    'common.effortDefault': 'Default',
    'common.effortNone': 'None',
    'common.effortMinimal': 'Minimal',
    'common.effortLow': 'Low',
    'common.effortMedium': 'Medium',
    'common.effortHigh': 'High',
    'common.effortXhigh': 'Extra High',
    'common.effortMax': 'Max',
    'common.effortUltra': 'Ultra',
    'common.effortOff': 'Off',
    'common.effortProviderDefault': 'Provider default',
    'common.effortDefaultWith': 'Default ({effort})',
    'common.effortModelDefault': 'Model default',
    // Settings section & apply notice
    'settings.sectionAria': 'Custom Models',
    'settings.title': 'Custom Models',
    'settings.subtitle': 'Provider connections, local models, and remote gateways',
    'settings.restart': 'Restart',
    'settings.restarting': 'Restarting…',
    'settings.restartEllipsis': 'Restart…',
    'settings.restartTooltip': 'Relaunch Antigravity (or reload the standalone proxy) so runtime, catalog, and role changes take effect immediately',
    'settings.addModel': 'Add model',
    'settings.addModelTooltip': 'Configure a new provider model or fetch models from an endpoint',
    'settings.configToolsLabel': 'Configuration tools',
    'settings.configToolsDesc': 'Updates, import/export, and row actions',
    'settings.showDisabledLabel': 'Show disabled models',
    'settings.showDisabledDesc': 'Display disabled presets and inactive provider groups',
    'settings.showDisabledHiddenDesc': 'Display disabled presets and inactive provider groups · {count} hidden',
    'settings.languageLabel': 'Language',
    'settings.languageDesc': 'CustGrav interface language (independent from host)',
    'settings.languageAuto': 'Auto',
    'settings.searchModels': 'Search models',
    'settings.searchPlaceholder': 'Filter by name, ID, or provider',
    'settings.discoverLocal': 'Discover local',
    'settings.discoverLocalTooltip': 'Scan localhost for Ollama, LM Studio, or llama.cpp servers',
    'settings.import': 'Import',
    'settings.importTooltip': 'Import custom model definitions from JSON or base64 text',
    'settings.export': 'Export',
    'settings.exportTooltip': 'Export saved models as redacted JSON without credentials',
    'settings.remoteGateway': 'Remote gateway',
    'settings.remoteGatewayTooltip': 'Connect to @custgrav/hub or a remote gateway for model aliases',
    'settings.rolesSwarm': 'Roles & Swarm',
    'settings.rolesSwarmTooltip': 'Configure Orchestrator/Executor role pickers and optional custom model suggestions for /swarm',
    'settings.diagnostics': 'Diagnostics',
    'settings.diagnosticsTooltip': 'Inspect proxy metrics, cache hits, role routing, and circuit breakers',
    'settings.byokTitle': 'Personal Gemini API key active (BYOK)',
    'settings.byokDetail': 'Native Gemini requests route directly to generativelanguage.googleapis.com and bypass CustGrav Cloud Code proxy overrides.',
    'settings.applyTitleRestart': 'Restart recommended',
    'settings.applyTitleNewSession': 'New session recommended',
    'settings.applyTitleNextRequest': 'Changes saved',
    'settings.applyGuidanceRestartStandalone': 'Reload the local proxy so catalog, role, and compaction changes take effect.',
    'settings.applyGuidanceRestartDesktop': 'Restart Antigravity or start a new session for role or compaction changes to take effect.',
    'settings.applyGuidanceSessionStandalone': 'Reload the local proxy or open a new session for updated models to appear.',
    'settings.applyGuidanceSessionDesktop': 'Start a new session or restart Antigravity for updated model metadata to appear.',
    'settings.applyGuidanceNextRequest': 'Proxy settings apply on the next request.',
    'settings.applyDetailWithReason': '{reason} {guidance}',
    'settings.dismiss': 'Dismiss',
    'settings.restartBlockedUpdating': 'An update is currently running. Wait for it to finish before restarting.',
    'settings.confirmRestartTitle': 'Confirm restart',
    'settings.confirmRestartMessage': 'Restart now to apply runtime, catalog, and role changes?',
    'settings.confirmRestartDetailStandalone': 'The local proxy will reload your custom model catalog and reset circuit breakers.',
    'settings.confirmRestartDetailDesktop': 'Antigravity will close and relaunch immediately. Any active chat streams or background tasks will be interrupted.',
    'settings.restartNow': 'Restart now',
    'settings.runtimeReloaded': 'Runtime reloaded.',
    'settings.restartError': 'Could not restart runtime.',
    // Updates
    'updates.diffCurrent': 'current',
    'updates.diffNew': 'new',
    'updates.check': 'Check update',
    'updates.checking': 'Checking…',
    'updates.checkTooltip': 'Check GitHub for newer CustGrav commits without altering local files',
    'updates.autoCheck': 'Auto-check',
    'updates.autoCheckTooltip': 'Check GitHub automatically when opening Settings (cached for 6 hours)',
    'updates.updateNow': 'Update now',
    'updates.updating': 'Updating…',
    'updates.restarting': 'Restarting…',
    'updates.built': 'Built',
    'updates.copyCommand': 'Copy command',
    'updates.copied': 'Copied',
    'updates.copyFailed': 'Could not copy automatically. Copy the command above manually.',
    'updates.copySuccess': 'Update command copied to clipboard.',
    'updates.standaloneReloadNote': 'Reload this page after the proxy restarts, or run `custgrav proxy start --open` if the session expires.',
    'updates.applyFailed': 'Could not apply update automatically.',
    'updates.alreadyUpToDate': 'CustGrav is already up to date.',
    'updates.desktopStaged': 'Update built and staged. Closing Antigravity to patch and relaunch…',
    'updates.standaloneRestart': 'Update built. Restarting standalone proxy…',
    'updates.builtManualRestart': 'Update built. Restart CustGrav manually to apply changes.',
    'updates.updateFailed': 'Update failed.',
    'updates.toastAria': 'CustGrav update available',
    'updates.toastTitle': 'CustGrav update',
    'updates.toastDismissAria': 'Dismiss update notice',
    'updates.toastDefaultMessage': 'New commit available on main',
    'updates.aheadCommit': '+{count} commit',
    'updates.aheadCommits': '+{count} commits',
    'updates.skipVersion': 'Skip version',
    'updates.unskip': 'Unskip',
    'updates.releaseNotes': 'Release notes',
    'updates.releaseNotesError': 'Could not open release notes.',
    'updates.manualCommandTooltip': '{reason} Click for the manual command',
    'updates.autoApplyToastTooltip': 'Pull fast-forward, rebuild, and apply the latest CustGrav commit',
    'updates.autoApplyBannerTooltip': 'Pull fast-forward from main, rebuild, and apply the update',
    'updates.statusStaged': 'Update staged',
    'updates.statusRestarting': 'Restarting…',
    'updates.statusBuilt': 'Update built',
    'updates.statusUpToDate': 'Up to date',
    'updates.statusSkipped': 'Update skipped',
    'updates.statusAvailable': 'Update available',
    'updates.builtBannerMsg': 'Update built. Restart CustGrav manually to finish.',
    'updates.hintStaged': 'Antigravity will relaunch automatically.',
    'updates.hintRestarting': 'Proxy restart in progress.',
    'updates.hintBuilt': 'Restart required to load the new build.',
    'updates.syncedWith': 'Synced with {repo}',
    'updates.openRepo': 'Open repo',
    'updates.viewChanges': 'View changes',
    'updates.checkError': 'Could not check upstream updates.',
    // Picker
    'picker.searchPlaceholder': 'Search models…',
    'picker.searchAria': 'Search models',
    'picker.noMatchingModels': 'No matching models',
    'picker.thinkingEffort': 'Thinking effort',
    'picker.thinkingEffortFor': 'Thinking effort for {model}: {effort}',
    'picker.thinkingEffortForTitle': 'Thinking effort for {model}',
    'picker.aboutThinkingEffort': 'About thinking effort',
    'picker.thinkingEffortTooltip': 'Higher thinking effort lets the model spend more time reasoning before responding. Higher levels may be slower and use more tokens.',
    'picker.modelUnavailable': 'The selected model is unavailable',
    'picker.saveEffortError': 'Could not save thinking effort. Try again.',
    'picker.triggerEffortBadge': ' {effort}',
    'picker.syncedGatewaySummary': 'Synced gateway aliases ({summary}).',
    'picker.syncedGateway': 'Synced gateway aliases.',
    'picker.gatewayAdded': '+{count} added',
    'picker.gatewayUpdated': '~{count} updated',
    'picker.gatewayRemoved': '-{count} removed',
    // Model Manager & List
    'models.loadError': 'Could not load custom models.',
    'models.deleteModalTitle': 'Delete model',
    'models.deleteModalPrompt': 'Delete “{name}”?',
    'models.deleteModalDetail': 'This removes the saved model configuration from this app.',
    'models.deleteModalConfirm': 'Delete model',
    'models.deletingStatus': 'Deleting model…',
    'models.deletedNotice': 'Deleted model "{name}".',
    'models.hiddenDisabledOne': '{count} disabled model hidden.',
    'models.hiddenDisabledMany': '{count} disabled models hidden.',
    'models.showAllModels': 'Show all models',
    'models.noSearchMatch': 'No models match this search.',
    'models.emptyHint': 'Add a provider model, discover a local server, or import a configuration to get started.',
    'models.groupCount': '{enabled}/{total} enabled',
    'models.groupCountFiltered': '{enabled}/{total} enabled · {shown} shown',
    'models.discoverModels': 'Discover models',
    'models.discoverModelsTooltip': 'Fetch and add models from this provider endpoint',
    'models.disableVisible': 'Disable visible',
    'models.enableVisible': 'Enable visible',
    'models.disableGroup': 'Disable group',
    'models.enableGroup': 'Enable group',
    'models.disableVisibleTip': 'Disable the visible models in this provider group without deleting credentials',
    'models.enableVisibleTip': 'Enable the visible models in this provider group',
    'models.disableGroupTip': 'Disable every model in this provider group without deleting credentials',
    'models.enableGroupTip': 'Enable every model in this provider group',
    'models.groupDisabledNotice': 'Disabled {count}.',
    'models.groupEnabledNotice': 'Enabled {count}.',
    'models.partialGroupDisableError': 'Disabled {saved} of {total} before error: {error}',
    'models.partialGroupEnableError': 'Enabled {saved} of {total} before error: {error}',
    'models.saveFailed': 'Save failed.',
    'models.effortPill': 'Effort: {effort}',
    'models.notInNativePicker': 'Not currently available in the native model picker. Direct API access remains available.',
    'models.enable': 'Enable',
    'models.disable': 'Disable',
    'models.enableTip': 'Enable this model in the Antigravity picker',
    'models.disableTip': 'Disable this model in the Antigravity picker while preserving settings',
    'models.enabledNotice': 'Enabled {name}.',
    'models.disabledNotice': 'Disabled {name}.',
    'models.edit': 'Edit',
    'models.editTip': 'Edit endpoint, credentials, limits, and advanced settings',
    'models.test': 'Test',
    'models.testingStatus': 'Testing…',
    'models.connectionOk': 'Connection successful.',
    'models.testTip': 'Verify endpoint authentication and model listing without running generation',
    'models.testGeneration': 'Test generation',
    'models.testingGenerationStatus': 'Sending a short generation test…',
    'models.generationOk': 'Generation succeeded.',
    'models.testGenerationTip': 'Sends one “Reply with OK.” request with a 1024-token output limit using saved settings. Your provider may charge for the request; no conversation content is sent',
    'models.testTools': 'Test tools',
    'models.testingToolsStatus': 'Testing tool calling…',
    'models.toolsRoundTripOk': 'Tool calling verified (round-trip OK).',
    'models.toolsRoundTripOkMs': 'Tool calling verified (round-trip OK, {ms} ms).',
    'models.toolsOk': 'Tool calling succeeded.',
    'models.toolsOkMs': 'Tool calling succeeded ({ms} ms).',
    'models.testToolsTip': 'Sends a synthetic, side-effect-free ping_check tool call and verifies a 2-turn tool-result round trip. Your provider may charge for the request; no conversation content is sent',
    'models.sync': 'Sync',
    'models.syncingMetadataStatus': 'Syncing model metadata…',
    'models.notListedByProvider': 'Model "{id}" was not listed by the provider; existing settings kept.',
    'models.syncedMetadataNotice': 'Synced metadata for {id}.',
    'models.syncTip': 'Sync supported thinking levels, vision support, and token limits from the provider',
    'models.roleOrchestrator': 'Orchestrator',
    'models.roleExecutor': 'Executor',
    'models.roleOrchestratorTip': 'Toggle inclusion in the native Orchestrator role selector',
    'models.roleExecutorTip': 'Toggle inclusion in the native Executor role selector',
    'models.roleUpdatedNotice': 'Updated {role} role for {name}.',
    'models.swarm': 'Swarm',
    'models.swarmTip': 'Toggle opt-in Custom Swarm suggestion membership (merges only into an existing upstream suggested flag)',
    'models.swarmUpdatedNotice': 'Updated Swarm suggestions for {name}.',
    'models.swarmToggleError': 'Could not update Swarm suggestion.',
    'models.swarmCorruptConfig': 'Roles & Swarm configuration file is invalid and using fallback defaults. Open Roles & Swarm and reset configuration first.',
    'models.swarmRevisionRequired': 'Swarm toggle requires configuration revision support. Open Roles & Swarm to configure suggestions.',
    'models.duplicate': 'Duplicate',
    'models.duplicateTip': 'Open a pre-filled copy of this model to create another preset',
    'models.delete': 'Delete',
    'models.deleteTip': 'Delete this saved model configuration',
    'models.effortVariants': 'Effort variants',
    'models.creatingVariantsStatus': 'Creating reasoning variants…',
    'models.createdVariantsNotice': 'Created {count} reasoning variants for {name}.',
    'models.createdVariantsRow': 'Created {count} reasoning variants.',
    'models.effortVariantsDeclaredTip': 'Creates up to three copies using thinking levels declared for this model. Existing models and credentials are preserved',
    'models.effortVariantsDefaultTip': 'Creates three copies with low, medium and high reasoning effort. For Google and Anthropic formats the thinking budgets are 1,024 / 4,096 / 8,192 tokens; existing models and credentials are preserved',
    // Add/Edit/Discover Model Modal
    'models.modalTitleDuplicate': 'Duplicate model',
    'models.modalTitleDiscover': 'Discover provider models',
    'models.modalTitleEdit': 'Edit model',
    'models.modalTitleAdd': 'Add custom model',
    'models.modalSubtitleDiscover': 'Fetch models from this endpoint and select presets to add',
    'models.modalSubtitleDefault': 'Connect an external endpoint, set a model ID, and choose thinking effort',
    'models.presetsUnavailable': 'Provider presets are unavailable. Close this dialog and try again.',
    'models.tabBasics': 'Basics',
    'models.tabRouting': 'Routing & limits',
    'models.tabAdvanced': 'Advanced',
    'models.sectionEndpoint': 'Endpoint',
    'models.provider': 'Provider',
    'models.apiUrl': 'API URL',
    'models.workersHint': 'Cloudflare: replace ACCOUNT_ID with your 32-char Account ID and use the Workers AI API token template.',
    'models.apiKey': 'API key',
    'models.apiKeyRequiredPlaceholder': 'Enter provider API key',
    'models.apiKeyOptionalPlaceholder': 'Optional for local servers',
    'models.opencodeAuth': 'OpenCode authentication',
    'models.opencodeAuthKey': 'API key',
    'models.opencodeAuthKeyless': 'Keyless request',
    'models.opencodeAuthInfo': 'OpenCode may restrict keyless free models to its own app. Add an API key if keyless requests are rejected',
    'models.authentication': 'Authentication',
    'models.authApiKey': 'API key',
    'models.authCodexLocal': 'Codex CLI OAuth (read-only)',
    'models.authCodexInfo': 'Codex CLI OAuth reads ~/.codex/auth.json in read-only mode. Run `codex login` to sign in or refresh',
    'models.sectionModel': 'Model',
    'models.modelId': 'Model ID',
    'models.modelIdPlaceholder': 'e.g. gpt-5.2 or claude-sonnet-4-5',
    'models.displayName': 'Display name',
    'models.duplicateCopyName': '{name} copy',
    'models.displayNamePlaceholder': 'Shown in model pickers',
    'models.thinkingEffort': 'Thinking effort',
    'models.thinkingEffortInfo': 'Default effort level sent for this model. Can also be switched from any model picker',
    'models.status': 'Status',
    'models.googleDefaultProject': 'Default Cloud Code project (optional)',
    'models.poolStrategy': 'Account selection',
    'models.poolRoundRobin': 'Round robin',
    'models.poolLeastLoaded': 'Least loaded',
    'models.poolQuota': 'Remaining quota',
    'models.poolAdaptive': 'Adaptive health and load',
    'models.poolConcurrency': 'Max requests per account',
    'models.poolCooldown': 'Cooldown (ms)',
    'models.nativeFallback': 'Native request fallback',
    'models.nativeFallbackOff': 'Off',
    'models.nativeFallbackOn': 'Use pool on native failure',
    'models.nativeFallbackInfo': 'Uses this Google account pool only when a native request for the exact model fails; never changes your IDE sign-in',
    'models.sectionProtocolRoles': 'Protocol & roles',
    'models.apiFormat': 'API format',
    'models.apiFormatOpenAi': 'OpenAI compatible',
    'models.apiFormatResponses': 'OpenAI Responses (/v1/responses)',
    'models.apiFormatAnthropic': 'Anthropic Messages',
    'models.apiFormatGoogle': 'Google Gemini',
    'models.rolePickers': 'Role pickers',
    'models.rolePickersOff': 'Off (default)',
    'models.rolePickersOrch': 'Orchestrator only',
    'models.rolePickersExec': 'Executor only',
    'models.rolePickersBoth': 'Orchestrator and Executor',
    'models.rolePickersInfo': 'Advertise this model in native Orchestrator and Executor dropdowns for CCPA and AICode Mendel accounts (AICODE_ENDPOINT_URL is wired automatically via custgrav up)',
    'models.rolePickersNote': 'Supports CCPA and AICode Mendel dropdowns (AICODE_ENDPOINT_URL wired via custgrav up).',
    'models.fallbackModels': 'Fallback models',
    'models.fallbackModelsPlaceholder': 'Comma-separated configuration names',
    'models.fallbackModelsInfo': 'Ordered fallback configuration names tried automatically if this endpoint fails',
    'models.sectionCapabilities': 'Capabilities & limits',
    'models.reasoningThinking': 'Reasoning / thinking',
    'models.imageInput': 'Image input',
    'models.autoDetect': 'Auto detect',
    'models.supported': 'Supported',
    'models.unsupported': 'Unsupported',
    'models.contextWindow': 'Context window',
    'models.maxOutput': 'Max output',
    'models.thinkingBudget': 'Thinking budget',
    'models.tokensPlaceholder': 'Tokens',
    'models.sectionIdentity': 'Identity',
    'models.configId': 'Config ID',
    'models.configIdPlaceholder': 'Auto-generated if blank',
    'models.configIdInfo': 'Unique internal configuration identifier (e.g. models/openai/gpt-5.2)',
    'models.description': 'Description',
    'models.descriptionPlaceholder': 'Optional internal note',
    'models.sectionCompaction': 'Compaction & defaults',
    'models.defaultEffort': 'Default effort',
    'models.compactionEffort': 'Compaction effort',
    'models.compactionEffortInfo': 'Applied only to recognized IDE continuation summaries. Pick Low for faster summaries or None when supported; restart IDE after changing',
    'models.compactionThreshold': 'Compaction threshold (%)',
    'models.compactionThresholdPlaceholder': '10–90 (default)',
    'models.compactionThresholdInfo': 'Optional 10–90% of actual context window since last checkpoint (start around 50% with many tools). Reserves max output + 1,024 tokens; restart IDE after changing',
    'models.sectionSupportedEfforts': 'Supported thinking efforts',
    'models.sectionSupportedEffortsInfo': 'Restrict options shown in the model picker Thinking effort menu. Leave all unchecked to use provider defaults',
    'models.uncheckedUsesDefaults': 'Unchecked uses provider defaults',
    'models.syncFromProvider': 'Sync from provider',
    'models.enterModelIdBeforeSync': 'Enter the provider model ID before syncing metadata.',
    'models.customHeadersField': 'Custom headers',
    'models.enterFreshCredentialsBeforeSync': 'Enter fresh credentials when changing the provider, API URL, or authentication mode before syncing metadata.',
    'models.enterOpencodeKeyOrKeyless': 'Enter an API key for OpenCode authentication or switch to Keyless request.',
    'models.enterApiKey': 'Enter an API key for this provider.',
    'models.enterFreshHeaderValue': 'Enter a fresh value for custom header "{header}" before syncing metadata.',
    'models.syncedMetadataSaveHint': 'Synced metadata for {id}. Save model to apply changes.',
    'models.sectionNetwork': 'Network & guardrails',
    'models.timeout': 'Timeout (ms)',
    'models.timeoutField': 'Timeout',
    'models.maxRetries': 'Max retries (0–5)',
    'models.maxRetriesField': 'Maximum retries',
    'models.endpointPath': 'Endpoint path',
    'models.normalizeUrl': 'Normalize for provider',
    'models.exactUrl': 'Use exact URL',
    'models.tlsCertificates': 'TLS certificates',
    'models.tlsVerify': 'Verify certificates',
    'models.tlsAllowSelfSigned': 'Allow self-signed',
    'models.shortPromptCap': 'Short-prompt effort cap',
    'models.shortPromptCapOff': 'Off (default)',
    'models.shortPromptCapLow': 'Cap at Low',
    'models.shortPromptCapMinimal': 'Cap at Minimal',
    'models.shortPromptCapMedium': 'Cap at Medium',
    'models.shortPromptCapInfo': 'Caps effort on short tool-less, media-less OpenAI Responses requests (excludes compaction and MCP delegation)',
    'models.maxApproxTokens': 'Max approx tokens',
    'models.shortTokensField': 'Short text-only max tokens',
    'models.sectionCircuitBreaker': 'Circuit breaker',
    'models.breakerState': 'State',
    'models.failureThreshold': 'Failure threshold',
    'models.cooldownMs': 'Cooldown (ms)',
    'models.cooldownField': 'Cooldown',
    'models.payloadsSummary': 'System prompt & raw JSON payloads',
    'models.systemPrompt': 'System prompt',
    'models.systemPromptPlaceholder': 'Appended after Antigravity instructions (optional)',
    'models.customHeadersJson': 'Custom headers (JSON)',
    'models.extraBodyJson': 'Extra request fields (JSON)',
    'models.extraBodyField': 'Additional request fields',
    'models.providerModelsTitle': 'Provider models',
    'models.searchFetchedModels': 'Search fetched models',
    'models.discoverySearchPlaceholder': 'Search by model ID or display name',
    'models.clearModelSearch': 'Clear model search',
    'models.workersInvalidAccountId': 'Replace ACCOUNT_ID in the Cloudflare API URL with your 32-character Account ID.',
    'models.workersRequireOpenAi': 'Cloudflare Workers AI requires the OpenAI compatible API format.',
    'models.workersRequireAuth': 'Enter a Cloudflare Workers AI API token or authentication headers.',
    'models.poolConcurrencyField': 'Account concurrency',
    'models.poolCooldownField': 'Account cooldown',
    'models.requireGoogleAccount': 'Add and enable at least one Google account.',
    'models.maxRetriesMax': 'Maximum retries cannot exceed 5.',
    'models.compactionThresholdField': 'IDE compaction threshold',
    'models.compactionThresholdMax': 'IDE compaction threshold cannot exceed 90%.',
    'models.compactionRequireContext': 'Set the actual context window before configuring the IDE compaction threshold.',
    'models.headersMustBeStrings': 'Custom header values must be strings.',
    'models.shortTokensMax': 'Short text-only max tokens cannot exceed 64000.',
    'models.enterValidModelId': 'Enter a model ID without spaces.',
    'models.maxOutputField': 'Maximum output tokens',
    'models.contextWindowField': 'Context window',
    'models.thinkingBudgetField': 'Thinking budget',
    'models.specVision': 'Vision',
    'models.specThinking': 'Thinking',
    'models.showModelsCount': 'Show models ({count})',
    'models.selectedStatus': 'Selected {id}. Review fields and choose Save model.',
    'models.previous': 'Previous',
    'models.previousPageAria': 'Previous page',
    'models.next': 'Next',
    'models.nextPageAria': 'Next page',
    'models.addSelected': 'Add selected',
    'models.selectAtLeastOne': 'Select at least one model from the fetched list.',
    'models.savedPartialBeforeError': 'Saved {saved} of {total} before error: {error}',
    'models.savedCountNotice': 'Saved {count}.',
    'models.discoveryZeroModels': '0 of {total} models · {selected} selected',
    'models.discoveryQueryPaged': 'Showing {start}–{end} of {visible} matching ({total} total) · {selected} selected',
    'models.discoveryQueryShort': '{visible} of {total} matching · {selected} selected',
    'models.discoveryAllPaged': 'Showing {start}–{end} of {total} models · {selected} selected',
    'models.discoveryAllShort': '{visible} of {total} models · {selected} selected',
    'models.selectFiltered': 'Select filtered',
    'models.selectAll': 'Select all',
    'models.clearSelection': 'Clear selection',
    'models.noFetchedMatch': 'No provider models match this search.',
    'models.clearSearch': 'Clear search',
    'models.selectForBatchAria': 'Select {id} for batch import',
    'models.pageOf': 'Page {page} of {total}',
    'models.testConnection': 'Test connection',
    'models.testConnectionTip': 'Verify endpoint auth and list models without incurring generation charges',
    'models.testGenerationModalTip': 'Send one short prompt (may incur provider charges)',
    'models.mayIncurChargesSuffix': ' (may incur charges)',
    'models.testToolsModalTip': 'Send a synthetic ping_check tool call round-trip (may incur provider charges)',
    'models.fetchProviderModels': 'Fetch provider models',
    'models.fetchingModels': 'Fetching models…',
    'models.loadedModelsHint': 'Loaded {count}. Click a row to fill Model ID, or check multiple and choose Add selected.',
    'models.noModelsReturned': 'This provider returned no models. You can enter a model ID manually.',
    'models.modalFooterNote': 'Start a new session or restart Antigravity for catalog, role, or compaction updates',
    'models.saveModel': 'Save model',
    'models.savedModelNotice': 'Saved model "{name}".',
    'models.openModalError': 'Could not open model settings.',
    // Import / Export & Local Discovery
    'models.exportTitle': 'Export models',
    'models.importTitle': 'Import models',
    'models.exportDesc': 'Credentials are removed from this export. Add API keys on the destination device.',
    'models.importDesc': 'Paste a model configuration as JSON or an exported base64 string. Existing configurations are merged by name.',
    'models.configurationField': 'Configuration',
    'models.exportError': 'Could not export custom models.',
    'models.copyJson': 'Copy JSON',
    'models.nothingToCopy': 'Nothing to copy yet.',
    'models.configCopied': 'Configuration copied.',
    'models.chooseJsonFile': 'Or choose a JSON file',
    'models.fileTooLarge2Mb': 'Configuration files must be smaller than 2 MB.',
    'models.readFileError': 'Could not read configuration file.',
    'models.importConfigurationBtn': 'Import configuration',
    'models.importEmptyError': 'Paste a configuration or choose a file first.',
    'models.importError': 'Could not import configuration.',
    'models.importedNotice': 'Imported {count}.',
    'models.importedStatus': 'Imported {count}. Add any missing API keys before use.',
    'models.scanningLocal': 'Scanning for local model servers on this computer…',
    'models.discoverLocalError': 'Could not discover local model servers.',
    'models.noLocalServers': 'No local model servers were found. Start a server or add its URL manually.',
    'models.foundServersBusyOne': 'Found {count} local model server. Close the active dialog and run Discover local again to configure them.',
    'models.foundServersBusyMany': 'Found {count} local model servers. Close the active dialog and run Discover local again to configure them.',
    'models.localServersTitle': 'Local model servers',
    'models.chooseServerStatus': 'Choose a server to configure its models.',
    'models.configure': 'Configure',
    // Diagnostics
    'diagnostics.title': 'Proxy diagnostics',
    'diagnostics.subtitle': 'In-memory metrics for this process (last 200 requests; prompts and secrets are never recorded)',
    'diagnostics.filterLabel': 'Filter by model or provider',
    'diagnostics.filterPlaceholder': 'Model or provider name',
    'diagnostics.exportAria': 'Exported diagnostic metadata',
    'diagnostics.statCompleted': 'Completed',
    'diagnostics.statActive': 'Active',
    'diagnostics.statSucceeded': 'Succeeded',
    'diagnostics.statFailed': 'Failed',
    'diagnostics.srSummary': '{requests} completed · {active} active · {succeeded} succeeded · {failed} failed · {cancelled} cancelled',
    'diagnostics.cacheCreate': ' · {count} cache create',
    'diagnostics.unknownCache': ' ({count} unknown cache)',
    'diagnostics.tokensMeasured': 'Tokens: {input} input · {output} output · {cached} cached{cacheCreate}{unknownCache} ({measured}/{requests} measured)',
    'diagnostics.tokensUnknown': 'Token usage: unknown{unknownCache}',
    'diagnostics.avgTtft': 'Avg TTFT {ms} ms',
    'diagnostics.avgLatency': 'Avg latency {ms} ms',
    'diagnostics.cacheHitRate': 'Cache hit {pct}%',
    'diagnostics.cancelledCount': '{count} cancelled',
    'diagnostics.rolesCounts': '{orch} orchestrators, {exec} executors',
    'diagnostics.rolesCounters': 'ccpa={ccpa}, aicode={aicode}, synth={synth}, drift={drift}, warn={warn}',
    'diagnostics.rolesSummary': 'Orchestrator roles / Mendel: {routeMode} · :fetchConfig seen: {fetchConfigSeen} · seedDrift: {seedDrift}{counts}',
    'diagnostics.recent': 'Recent: {models}',
    'diagnostics.noMatchingRequests': 'No matching requests recorded.',
    'diagnostics.httpStatus': ' (HTTP {status})',
    'diagnostics.rowTop': '{outcome}{status} · {latencyMs} ms',
    'diagnostics.kindToolTest': 'tool test',
    'diagnostics.kindGenTest': 'generation test',
    'diagnostics.kindStreaming': 'streaming',
    'diagnostics.kindRequest': 'request',
    'diagnostics.fallbackWithReason': 'Fallback ({reason})',
    'diagnostics.fallback': 'Fallback',
    'diagnostics.ttftMs': 'TTFT {ms} ms',
    'diagnostics.cacheUnknown': 'Cache ?',
    'diagnostics.cachedTokens': '{count} cached',
    'diagnostics.rowTokens': 'Tokens: {input} input · {output} output · {cache}{cacheCreate}',
    'diagnostics.loadError': 'Could not load diagnostics.',
    'diagnostics.refresh': 'Refresh diagnostics',
    'diagnostics.export': 'Export diagnostics',
    'diagnostics.noSnapshot': 'No diagnostics snapshot loaded yet. Refresh diagnostics first.',
    'diagnostics.resetCircuits': 'Reset circuit breakers',
    'diagnostics.circuitsReset': 'Circuit breakers reset ({count} cleared).',
    'diagnostics.clearHistory': 'Clear diagnostic history',
    'diagnostics.clearConfirmTitle': 'Clear diagnostic history',
    'diagnostics.clearConfirmMessage': 'Clear all recorded proxy diagnostics for this session?',
    'diagnostics.clearConfirmDetail': 'In-memory request logs and summary counters will be reset.',
    'diagnostics.clearConfirmBtn': 'Clear history',
    'diagnostics.clearError': 'Could not clear diagnostic history.',
    'diagnostics.clearedStatus': 'Diagnostic history cleared.',
    'diagnostics.refreshError': 'Could not refresh diagnostics.',
    // Gateway
    'gateway.title': 'Remote gateway',
    'gateway.subtitle': 'Connect to a proxy gateway to import model aliases and open its dashboard',
    'gateway.loadError': 'Could not load gateway configuration.',
    'gateway.url': 'Gateway URL',
    'gateway.token': 'Gateway token',
    'gateway.dashboardUrl': 'Dashboard URL (optional)',
    'gateway.autoSync': 'Auto-sync aliases when switching back to Antigravity',
    'gateway.autoSyncTooltip': 'Pulls Hub alias updates on focus/picker open using ETag; removes stale gateway aliases while keeping manual models and local overrides intact.',
    'gateway.test': 'Test gateway',
    'gateway.connecting': 'Connecting…',
    'gateway.reachable': 'Gateway reachable and authentication accepted.',
    'gateway.importAliases': 'Import model aliases',
    'gateway.importedOne': 'Imported {count} gateway model.',
    'gateway.importedMany': 'Imported {count} gateway models.',
    'gateway.openDashboard': 'Open dashboard',
    'gateway.saveConnection': 'Save connection',
    'gateway.saved': 'Gateway connection saved.',
    // Roles & Swarm
    'roles.modalTitle': 'Roles & Swarm',
    'roles.modalSubtitle': 'Role pickers, opt-in Swarm suggestions, merge rules, and live effective preview',
    'roles.loadConfigError': 'Could not load Orchestrator roles configuration.',
    'roles.configUnavailable': 'Orchestrator roles configuration is unavailable.',
    'roles.tabModels': 'Models',
    'roles.tabSwarm': 'Swarm',
    'roles.tabAdvanced': 'Advanced',
    'roles.tabPreview': 'Preview',
    'roles.modelsSectionTitle': 'Custom model roles & Swarm inclusion',
    'roles.modelsSectionTip': 'Toggle native Orchestrator/Executor picker assignments or Swarm custom suggestion membership',
    'roles.filterModels': 'Filter models',
    'roles.filterPlaceholder': 'Filter by name, model ID, or provider',
    'roles.allEnabled': 'All enabled',
    'roles.clearSwarm': 'Clear Swarm',
    'roles.readOnlyNote': 'Per-model Orchestrator/Executor toggles are read-only because guarded role writes or configuration revisions are unavailable in this runtime.',
    'roles.noSavedModels': 'No saved custom models yet.',
    'roles.noMatchingModels': 'No models match this filter.',
    'roles.modelsCounters': 'Showing {visible} of {total} · {enabled} enabled · Orch: {orch} · Exec: {exec} · Swarm: {swarm}',
    'roles.orchBtnTip': 'Include this model in the native Orchestrator picker',
    'roles.execBtnTip': 'Include this model in the native Executor picker',
    'roles.swarmBtnDisabledTip': 'Disabled models cannot be included in Swarm suggestions',
    'roles.swarmBtnTip': 'Toggle inclusion in Custom Swarm suggestions',
    'roles.mergePolicyTitle': 'Merge policy',
    'roles.fallbackSynthesis': 'Missing flag synthesis',
    'roles.fallbackAuto': 'Auto synthesize (default)',
    'roles.fallbackNever': 'Never synthesize',
    'roles.mergeMode': 'Merge mode',
    'roles.mergeWithNative': 'Merge with native seeds (default)',
    'roles.replaceNative': 'Replace native seeds',
    'roles.customPlacement': 'Custom placement',
    'roles.placementAppend': 'Append after native (default)',
    'roles.placementPrepend': 'Prepend before native',
    'roles.catalogFiltering': 'Catalog filtering',
    'roles.filterByUpstream': 'Filter by upstream catalog (default)',
    'roles.keepAllSeeds': 'Keep all configured seeds',
    'roles.roleIdMatching': 'Role ID matching',
    'roles.roleIdExact': 'Exact placeholder IDs (default)',
    'roles.roleIdGroup': 'Capability group IDs',
    'roles.roleIdBoth': 'Both exact and group IDs',
    'roles.roleIdTip': 'Use group or both when pairing Effort variants with separate Orchestrator and Executor roles',
    'roles.seedsSectionTitle': 'Native seed overrides',
    'roles.seedsSectionTip': 'Enable override to replace built-in native seeds (leave empty for an empty list)',
    'roles.overrideOrchSeeds': 'Override orchestrator seeds',
    'roles.overrideExecSeeds': 'Override executor seeds',
    'roles.orchSeeds': 'Orchestrator seeds',
    'roles.execSeeds': 'Executor seeds',
    'roles.seedsPlaceholder': 'Comma or newline separated IDs',
    'roles.pinnedExcludedTitle': 'Pinned & excluded IDs',
    'roles.pinnedOrch': 'Pinned orchestrators',
    'roles.pinnedExec': 'Pinned executors',
    'roles.alwaysBeforeCustom': 'Always before custom models',
    'roles.excludeOrch': 'Excluded orchestrators',
    'roles.excludeExec': 'Excluded executors',
    'roles.stripOrch': 'Strip from orchestrators',
    'roles.stripExec': 'Strip from executors',
    'roles.previewSectionTitle': 'Effective summary & JSON',
    'roles.statSource': 'Source',
    'roles.statSwarmMode': 'Swarm mode',
    'roles.statDefaultWorker': 'Default worker',
    'roles.statRolesSwarm': 'Roles / Swarm',
    'roles.sourceDefault': 'default',
    'roles.sourceFile': 'file',
    'roles.sourceCorruptFallback': 'corrupt-fallback',
    'roles.sourceDraftUnsaved': 'draft (unsaved)',
    'roles.workerInherit': 'inherit',
    'roles.workerActive': 'active',
    'roles.workerDisabled': 'disabled',
    'roles.workerUnavailable': 'unavailable',
    'roles.workerMissing': 'missing',
    'roles.previewNote': 'Pre-upstream catalog filtering (filterByUpstreamCatalog) runs at proxy runtime against the observed upstream catalog. On unsaved drafts or unverified local fixtures, a local "missing" worker status means not resolved by local preview; the saved server summary is authoritative.',
    'roles.corruptLoadedStatus': 'Roles & Swarm configuration file is invalid and using fallback defaults. Reset defaults before saving.',
    'roles.resetDefaults': 'Reset defaults',
    'roles.resetConfirmTitle': 'Reset orchestrator roles',
    'roles.resetConfirmMessage': 'Reset all orchestrator role rules and overrides to defaults?',
    'roles.resetConfirmDetail': 'Custom pinned, excluded, Swarm defaults, and seed overrides will be cleared.',
    'roles.resetError': 'Could not reset orchestrator roles configuration.',
    'roles.resetNotice': 'Orchestrator roles configuration reset to defaults.',
    'roles.resetSavedStatus': 'Orchestrator roles configuration reset to defaults. Restart Antigravity or start a new session for role changes to take effect.',
    'roles.corruptSaveBlocked': 'Roles & Swarm configuration file is invalid and using fallback defaults. Reset configuration before saving.',
    'roles.updateRoleError': 'Could not update roles for {name}.',
    'roles.saveError': 'Could not save orchestrator roles configuration.',
    'roles.savedStatus': 'Orchestrator roles configuration saved. Restart Antigravity or start a new session for role changes to take effect.',
    'roles.savedNotice': 'Orchestrator roles configuration saved.',
    'roles.partialSaveOne': ' ({count} model role change already saved; reload before retrying.)',
    'roles.partialSaveMany': ' ({count} model role changes already saved; reload before retrying.)',
    'roles.errorWithPartial': '{error}{partial}',
    // Swarm
    'swarm.unavailableOrAmbiguous': 'Model is unavailable or ambiguous.',
    'swarm.max64Enabled': 'Cannot select from more than 64 enabled models.',
    'swarm.ambiguousDuplicates': 'Cannot select ambiguous duplicate model names.',
    'swarm.max64Selected': 'Cannot select more than 64 models.',
    'swarm.calloutTitle': 'Swarm behavior & boundaries',
    'swarm.calloutLine1': 'Orchestrator/Executor toggles govern native role pickers only and do not automatically assign /swarm workers.',
    'swarm.calloutLine2': 'Custom suggestions only merge configured custom models into an already-present upstream native-swarm-suggested-models flag. They are not a host-wide worker allowlist, "Off" or absent upstream flags leave upstream suggestions untouched, and explicit /swarm model arguments or native popup rendering are never altered.',
    'swarm.customSuggestionsTitle': 'Custom suggestions',
    'swarm.modeGroupAria': 'Custom suggestions mode',
    'swarm.modeOff': 'Off',
    'swarm.modeSelected': 'Selected models',
    'swarm.modeAll': 'All enabled',
    'swarm.statModeOff': 'off',
    'swarm.statModeSelected': 'selected',
    'swarm.statModeAll': 'all',
    'swarm.defaultWorkerTitle': 'Default Swarm worker model',
    'swarm.inheritCoordinator': 'Inherit coordinator (off)',
    'swarm.unavailableOption': '{model} (unavailable)',
    'swarm.defaultWorkerInfo': 'When set, omitted swarm{action:"add"} model arguments use this enabled custom model; explicit model selections are always preserved',
    'swarm.clearToInherit': 'Clear to inherit',
    'swarm.offNote': 'Custom models are not added to upstream Swarm suggestions.',
    'swarm.allNote': 'All enabled custom models with verified identities ({count}) will be suggested when upstream provides native-swarm-suggested-models.',
    'swarm.selectedEmptyNote': 'No models selected yet. Saving with an empty Selected models list normalizes Custom suggestions back to Off.',
    'swarm.tagMissing': 'missing',
    'swarm.tagDuplicate': 'duplicate',
    'swarm.tagDisabled': 'disabled',
    'swarm.tagUnavailable': 'unavailable',
    'swarm.chipStatus': '{display} · {status}',
    'swarm.removeChipAria': 'Remove {model} from Swarm suggestions',
    'swarm.allToSelectedLimitError': 'Cannot switch from All enabled to Selected models with more than 64 enabled models (limit 64).',
    'swarm.allToSelectedDuplicateError': 'Cannot switch from All enabled to Selected models while duplicate model names exist.',
    // Google Fleet & Accounts
    'fleet.sectionAria': 'Google account fleet and quotas',
    'fleet.accountVerifiedNoQuota': 'Account verified. Generation was not tested.',
    'fleet.accountVerifiedHeader': 'Account verified{identity}.',
    'fleet.noQuotaBuckets': 'No quota buckets reported.',
    'fleet.quotaFallbackLabel': 'Quota',
    'fleet.pctRemaining': '{pct}% remaining',
    'fleet.remainingUnknown': 'remaining unknown',
    'fleet.extraBuckets': ' (+{count} more)',
    'fleet.bucketListLine': '{items}{extra}.',
    'fleet.quotaRemainingScalar': 'Quota remaining: {remaining}.',
    'fleet.generationNotTested': 'Generation was not tested.',
    'fleet.poolStatusRetrieved': 'Google pool status retrieved.',
    'fleet.poolStatusEmpty': 'Google pool status: no active accounts tracked yet.',
    'fleet.accountUnknown': 'Account: unknown',
    'fleet.accountFallbackName': 'Account',
    'fleet.statusReady': 'ready',
    'fleet.inFlightCount': '{count} in flight',
    'fleet.requestsOk': '{ok}/{requests} ok',
    'fleet.quotaExhausted': 'quota exhausted',
    'fleet.poolStatusHeaderOne': 'Google pool status ({count} account):',
    'fleet.poolStatusHeaderMany': 'Google pool status ({count} accounts):',
    'fleet.googleAccountsSummary': 'Google accounts',
    'fleet.googleAccountsDesc': 'Add up to 50 accounts you own using Antigravity sign-in, your Desktop OAuth client, or a credential file. Save the model to retain changes. Existing secrets stay masked. Prepare account checks the Cloud Code project and may activate the available free tier.',
    'fleet.needIdAndToken': 'An account needs an ID and a refresh token or access token.',
    'fleet.refreshNeedsClientId': 'An OAuth client ID is required with a refresh token.',
    'fleet.max50Accounts': 'A model can contain at most 50 Google accounts.',
    'fleet.editAccountTitle': 'Edit account',
    'fleet.addAccountCredsTitle': 'Add account credentials',
    'fleet.accountId': 'Account ID',
    'fleet.label': 'Label',
    'fleet.oauthClientId': 'Desktop OAuth client ID',
    'fleet.oauthClientSecret': 'OAuth client secret (if required)',
    'fleet.refreshToken': 'Refresh token',
    'fleet.accessToken': 'Access token (optional with refresh token)',
    'fleet.accessTokenExpiry': 'Access token expiry (Unix milliseconds)',
    'fleet.cloudProject': 'Cloud project (optional)',
    'fleet.applyAccount': 'Apply account',
    'fleet.duplicateAccountId': 'That account ID already exists.',
    'fleet.tokenExpiryField': 'Token expiry',
    'fleet.maskedIdChangeError': 'Keep the account ID unchanged when using masked credentials.',
    'fleet.accountUpdatedStatus': 'Account updated. Save the model to keep these changes.',
    'fleet.cancelAccountEdit': 'Cancel account edit',
    'fleet.noGoogleAccounts': 'No Google accounts configured.',
    'fleet.removeAccount': 'Remove account',
    'fleet.accountRemovedStatus': 'Account removed. Save the model to keep these changes.',
    'fleet.editAccount': 'Edit account',
    'fleet.enableAccount': 'Enable account',
    'fleet.disableAccount': 'Disable account',
    'fleet.accountDisabledStatus': 'Account disabled. Save the model to keep these changes.',
    'fleet.accountEnabledStatus': 'Account enabled. Save the model to keep these changes.',
    'fleet.testAccount': 'Test account',
    'fleet.checkingAccountStatus': 'Checking account access and quota…',
    'fleet.prepareAccount': 'Prepare account',
    'fleet.operationInProgress': 'Wait for the current Google account operation or cancel it.',
    'fleet.preparingAccountStatus': 'Preparing account access and Cloud Code project…',
    'fleet.prepareWrongAccount': 'Account preparation did not return the selected account.',
    'fleet.accountPreparedStatus': 'Account prepared. Save the model to retain the project. Generation was not tested.',
    'fleet.addAccount': 'Add account',
    'fleet.poolStatusBtn': 'Pool status',
    'fleet.signInSummary': 'Sign in with Google',
    'fleet.signInMethod': 'Sign-in method',
    'fleet.authMethodAntigravity': 'Antigravity account',
    'fleet.authMethodCustom': 'My Desktop OAuth client',
    'fleet.accountLabel': 'Account label',
    'fleet.loginHelpAntigravity': 'Sign in through your browser using the installed Antigravity app’s OAuth client. This prepares your Cloud Code project and may activate the available free tier. A recognized Antigravity installation is required. Repeat for each account, then save the model. Generation must be tested separately.',
    'fleet.loginHelpCustom': 'Enter a Desktop OAuth client from your Google Cloud project. Your project and account must have access to the configured Cloud Code service. Repeat Sign in with Google for each account, then save the model.',
    'fleet.enterClientId': 'Enter your Desktop OAuth client ID.',
    'fleet.browserLoginAntigravity': 'Complete consent in your browser, then wait for account preparation. Browser login expires after two minutes.',
    'fleet.browserLoginCustom': 'Complete consent in your browser. This login expires after two minutes.',
    'fleet.loginNoAccount': 'Google login did not return an account.',
    'fleet.loginAuthorizedStatus': 'Account authorized. Save the model within 10 minutes to retain it; otherwise sign in again. Use Test account to check service access and quota, then Test generation to verify a model response.',
    'fleet.cancelLogin': 'Cancel Google login',
    'fleet.loginCancelled': 'Google login cancelled.',
    'fleet.importCredsSummary': 'Import account credentials',
    'fleet.importCredsDesc': 'Import your own authorized_user JSON, an account object, or an accounts array. Importing does not open a browser or make network requests.',
    'fleet.accountJson': 'Account JSON',
    'fleet.credentialJsonFile': 'Credential JSON file',
    'fleet.accountFileTooLarge': 'Account files must be smaller than 512 KB.',
    'fleet.readCredFileError': 'Could not read the credential file.',
    'fleet.importAccountsBtn': 'Import accounts',
    'fleet.invalidJsonCreds': 'Account credentials must be valid JSON.',
    'fleet.importRangeError': 'Import between 1 and 50 accounts.',
    'fleet.accountMustBeObject': 'Each account must be a JSON object.',
    'fleet.accountFieldString': 'Account field "{field}" must be a string.',
    'fleet.accountIdString': 'Account ID must be a non-empty string.',
    'fleet.expiryWholeNumber': 'Account token expiry must be a positive whole number in milliseconds.',
    'fleet.importedAccountDefaultLabel': 'Imported account',
    'fleet.importedNeedToken': 'An imported account must contain a refresh token or access token.',
    'fleet.importedRefreshNeedsClient': 'An imported refresh token requires its OAuth client ID.',
    'fleet.importedAccountsOne': 'Imported {count} account. Save the model to encrypt and retain it.',
    'fleet.importedAccountsMany': 'Imported {count} accounts. Save the model to encrypt and retain them.',
    'fleet.waitAccountChange': 'Wait for the current account change to finish.',
    'fleet.reconnectTitle': 'Reconnect Google account',
    'fleet.addGoogleAccountTitle': 'Add Google account',
    'fleet.browserSignInSaveTo': 'Complete Google sign-in in your browser. The account is saved to {model}.',
    'fleet.waitingSignIn': 'Waiting for Google sign-in…',
    'fleet.googleNoAccount': 'Google did not return an account.',
    'fleet.accountReconnectedNotice': 'Google account reconnected.',
    'fleet.accountAddedNotice': 'Google account added.',
    'fleet.connectError': 'Could not connect Google account.',
    'fleet.removeGoogleAccountTitle': 'Remove Google account',
    'fleet.removeGoogleAccountConfirm': 'Remove {account} from {model}? This model will be disabled if no enabled account remains. Other model pools and your IDE login are preserved.',
    'fleet.poolAutoDisabledModel': '{model} was disabled because no enabled Google accounts remain.',
    'fleet.accountRemovedPoolNotice': 'Google account removed from pool.',
    'fleet.accountChangeFailed': 'Account change failed.',
    'fleet.configUpdatedNotice': 'Google account configuration updated.',
    'fleet.poolAutoDisabled': 'Google model pool disabled because no enabled accounts remain.',
    'fleet.editAccountLabelTitle': 'Edit account label',
    'fleet.editAccountLabelDesc': "Update the label for {identity}. Use a model pool's account editor to change its credentials or project.",
    'fleet.saveAccountLabel': 'Save account label',
    'fleet.labelUpdatedNotice': 'Google account label updated.',
    'fleet.removeFromFleetTitle': 'Remove account from fleet',
    'fleet.removeFromFleetConfirmOne': 'Remove {identity} from {count} assigned model pool?',
    'fleet.removeFromFleetConfirmMany': 'Remove {identity} from {count} assigned model pools?',
    'fleet.removeFromFleetNote': 'Model definitions and other accounts are preserved. Pools without enabled accounts will be disabled.',
    'fleet.removeFromAllPools': 'Remove from all pools',
    'fleet.removedFleetPoolDisabled': 'Google account removed; a model pool with no enabled accounts was disabled.',
    'fleet.removedFleetNotice': 'Google account removed from fleet.',
    'fleet.resetDue': 'Reset due · refresh quota',
    'fleet.resetsInDays': 'Resets in {days}d {hours}h',
    'fleet.resetsInHours': 'Resets in {hours}h {minutes}m',
    'fleet.resetsInMinutes': 'Resets in {minutes}m',
    'fleet.loadingQuota': 'Loading quota…',
    'fleet.noBuckets': 'Quota unavailable — Google returned no buckets.',
    'fleet.reportedQuota': 'Reported quota',
    'fleet.bucketWeekly': 'Weekly limit',
    'fleet.bucketFiveHour': 'Five-hour limit',
    'fleet.bucketDaily': 'Daily limit',
    'fleet.remainingQuotaUnknown': 'Remaining quota unknown',
    'fleet.progressLabelWithGroup': '{group} {bucket}',
    'fleet.progressAria': '{label} remaining quota',
    'fleet.quotaCheckError': 'Could not check quota.',
    'fleet.headerCountOne': 'Google account fleet · {count} account',
    'fleet.headerCountMany': 'Google account fleet · {count} accounts',
    'fleet.poolSelectAria': 'Pool for new Google account',
    'fleet.refreshingQuotas': 'Refreshing quotas…',
    'fleet.refreshQuotas': 'Refresh quotas',
    'fleet.nativeFailover': 'Native Google request fallback',
    'fleet.somePoolsEnabled': 'Some pools enabled',
    'fleet.fallbackChangedNotice': 'Native Google request fallback {state}.',
    'fleet.fallbackStateEnabled': 'enabled',
    'fleet.fallbackStateDisabled': 'disabled',
    'fleet.fleetHelpDesc': 'Each model pool keeps its own credentials, project and reported quotas. Preferred accounts are used when eligible; unknown limits are not available credit.',
    'fleet.tableAria': 'Google account fleet',
    'fleet.memberCountOne': '{count} model pool',
    'fleet.memberCountMany': '{count} model pools',
    'fleet.partiallyEnabled': 'Partially enabled',
    'fleet.removeFromFleet': 'Remove from fleet',
    'fleet.accountDisabledNotice': 'Google account disabled.',
    'fleet.accountEnabledNotice': 'Google account enabled.',
    'fleet.editLabel': 'Edit label',
    'fleet.poolAria': '{model} account {id}',
    'fleet.poolAccountMeta': 'Account: {id}',
    'fleet.poolProjectMeta': 'Project: {project}',
    'fleet.preferred': 'Preferred',
    'fleet.automatic': 'Automatic',
    'fleet.usePreferred': 'Use preferred',
    'fleet.selectionResetAuto': 'Google account selection reset to automatic.',
    'fleet.preferredUpdated': 'Preferred Google account updated.',
    'fleet.remove': 'Remove',
    'fleet.reconnect': 'Reconnect',
    'fleet.checkingPoolQuotas': 'Checking each model pool’s quota…',
};
exports.viMessages = {
    // Common
    'common.close': 'Đóng',
    'common.cancel': 'Hủy',
    'common.save': 'Lưu',
    'common.enabled': 'Đang bật',
    'common.disabled': 'Đã tắt',
    'common.unavailable': 'Không khả dụng',
    'common.duplicate': 'Trùng lặp',
    'common.selected': 'Đã chọn',
    'common.use': 'Dùng',
    'common.hide': 'Ẩn',
    'common.unknown': 'không rõ',
    'common.yes': 'có',
    'common.no': 'không',
    'common.detected': 'phát hiện',
    'common.none': 'không có',
    'common.aboutField': 'Thông tin về {field}',
    'common.countModelsOne': '{count} mô hình',
    'common.countModelsMany': '{count} mô hình',
    'common.validationJsonObject': '{field} phải là một đối tượng JSON.',
    'common.validationMinInteger': '{field} phải là số nguyên tối thiểu {min}.',
    'common.validationInvalidUrl': 'Nhập đầy đủ URL API bắt đầu bằng http:// hoặc https://.',
    'common.validationUrlCredentials': 'Chỉ dùng URL HTTP hoặc HTTPS. Nhập thông tin xác thực vào ô khóa API.',
    'common.operationFailed': 'Không thể hoàn tất thao tác.',
    'common.joinComma': '{first}, {second}',
    'common.joinSpace': '{first} {second}',
    'common.joinNewline': '{first}\n{second}',
    'common.joinDot': '{first} · {second}',
    'common.colonPair': '{label}: {value}',
    'common.effortDefault': 'Mặc định',
    'common.effortNone': 'Không',
    'common.effortMinimal': 'Tối thiểu',
    'common.effortLow': 'Thấp',
    'common.effortMedium': 'Trung bình',
    'common.effortHigh': 'Cao',
    'common.effortXhigh': 'Rất cao',
    'common.effortMax': 'Tối đa',
    'common.effortUltra': 'Cực đại',
    'common.effortOff': 'Tắt',
    'common.effortProviderDefault': 'Mặc định nhà cung cấp',
    'common.effortDefaultWith': 'Mặc định ({effort})',
    'common.effortModelDefault': 'Mặc định mô hình',
    // Settings section & apply notice
    'settings.sectionAria': 'Mô hình tùy chỉnh',
    'settings.title': 'Mô hình tùy chỉnh',
    'settings.subtitle': 'Kết nối nhà cung cấp, mô hình cục bộ và gateway từ xa',
    'settings.restart': 'Khởi động lại',
    'settings.restarting': 'Đang khởi động lại…',
    'settings.restartEllipsis': 'Khởi động lại…',
    'settings.restartTooltip': 'Khởi chạy lại Antigravity (hoặc nạp lại proxy độc lập) để các thay đổi runtime, danh mục và vai trò có hiệu lực ngay',
    'settings.addModel': 'Thêm mô hình',
    'settings.addModelTooltip': 'Cấu hình mô hình nhà cung cấp mới hoặc tải danh sách mô hình từ endpoint',
    'settings.configToolsLabel': 'Công cụ cấu hình',
    'settings.configToolsDesc': 'Cập nhật, nhập/xuất và thao tác từng dòng',
    'settings.showDisabledLabel': 'Hiện mô hình đã tắt',
    'settings.showDisabledDesc': 'Hiển thị cấu hình đã tắt và nhóm nhà cung cấp không hoạt động',
    'settings.showDisabledHiddenDesc': 'Hiển thị cấu hình đã tắt và nhóm nhà cung cấp không hoạt động · đã ẩn {count}',
    'settings.languageLabel': 'Ngôn ngữ',
    'settings.languageDesc': 'Ngôn ngữ giao diện CustGrav (độc lập với host)',
    'settings.languageAuto': 'Tự động',
    'settings.searchModels': 'Tìm mô hình',
    'settings.searchPlaceholder': 'Lọc theo tên, ID hoặc nhà cung cấp',
    'settings.discoverLocal': 'Tìm máy chủ cục bộ',
    'settings.discoverLocalTooltip': 'Quét localhost để tìm máy chủ Ollama, LM Studio hoặc llama.cpp',
    'settings.import': 'Nhập',
    'settings.importTooltip': 'Nhập cấu hình mô hình tùy chỉnh từ JSON hoặc chuỗi base64',
    'settings.export': 'Xuất',
    'settings.exportTooltip': 'Xuất mô hình đã lưu dưới dạng JSON đã che thông tin xác thực',
    'settings.remoteGateway': 'Gateway từ xa',
    'settings.remoteGatewayTooltip': 'Kết nối tới @custgrav/hub hoặc gateway từ xa để dùng alias mô hình',
    'settings.rolesSwarm': 'Vai trò & Swarm',
    'settings.rolesSwarmTooltip': 'Cấu hình bộ chọn vai trò Orchestrator/Executor và gợi ý mô hình tùy chỉnh cho /swarm',
    'settings.diagnostics': 'Chẩn đoán',
    'settings.diagnosticsTooltip': 'Kiểm tra số liệu proxy, tỷ lệ trúng cache, định tuyến vai trò và bộ ngắt mạch',
    'settings.byokTitle': 'Khóa API Gemini cá nhân đang hoạt động (BYOK)',
    'settings.byokDetail': 'Các yêu cầu Gemini gốc đi thẳng tới generativelanguage.googleapis.com và bỏ qua ghi đè proxy CustGrav Cloud Code.',
    'settings.applyTitleRestart': 'Nên khởi động lại',
    'settings.applyTitleNewSession': 'Nên mở phiên mới',
    'settings.applyTitleNextRequest': 'Đã lưu thay đổi',
    'settings.applyGuidanceRestartStandalone': 'Nạp lại proxy cục bộ để các thay đổi danh mục, vai trò và nén ngữ cảnh có hiệu lực.',
    'settings.applyGuidanceRestartDesktop': 'Khởi động lại Antigravity hoặc mở phiên mới để thay đổi vai trò hoặc nén ngữ cảnh có hiệu lực.',
    'settings.applyGuidanceSessionStandalone': 'Nạp lại proxy cục bộ hoặc mở phiên mới để mô hình cập nhật hiển thị.',
    'settings.applyGuidanceSessionDesktop': 'Mở phiên mới hoặc khởi động lại Antigravity để siêu dữ liệu mô hình mới hiển thị.',
    'settings.applyGuidanceNextRequest': 'Thiết lập proxy áp dụng từ yêu cầu tiếp theo.',
    'settings.applyDetailWithReason': '{reason} {guidance}',
    'settings.dismiss': 'Bỏ qua',
    'settings.restartBlockedUpdating': 'Đang cập nhật. Vui lòng chờ hoàn tất trước khi khởi động lại.',
    'settings.confirmRestartTitle': 'Xác nhận khởi động lại',
    'settings.confirmRestartMessage': 'Khởi động lại ngay để áp dụng thay đổi runtime, danh mục và vai trò?',
    'settings.confirmRestartDetailStandalone': 'Proxy cục bộ sẽ nạp lại danh mục mô hình tùy chỉnh và đặt lại bộ ngắt mạch.',
    'settings.confirmRestartDetailDesktop': 'Antigravity sẽ đóng và khởi chạy lại ngay. Các luồng chat hoặc tác vụ nền đang chạy sẽ bị ngắt.',
    'settings.restartNow': 'Khởi động lại ngay',
    'settings.runtimeReloaded': 'Đã nạp lại runtime.',
    'settings.restartError': 'Không thể khởi động lại runtime.',
    // Updates
    'updates.diffCurrent': 'hiện tại',
    'updates.diffNew': 'mới',
    'updates.check': 'Kiểm tra cập nhật',
    'updates.checking': 'Đang kiểm tra…',
    'updates.checkTooltip': 'Kiểm tra commit mới của CustGrav trên GitHub mà không sửa tệp cục bộ',
    'updates.autoCheck': 'Tự động kiểm tra',
    'updates.autoCheckTooltip': 'Tự kiểm tra GitHub khi mở Cài đặt (lưu cache 6 giờ)',
    'updates.updateNow': 'Cập nhật ngay',
    'updates.updating': 'Đang cập nhật…',
    'updates.restarting': 'Đang khởi động lại…',
    'updates.built': 'Đã build',
    'updates.copyCommand': 'Sao chép lệnh',
    'updates.copied': 'Đã sao chép',
    'updates.copyFailed': 'Không thể sao chép tự động. Vui lòng tự sao chép lệnh ở trên.',
    'updates.copySuccess': 'Đã sao chép lệnh cập nhật vào clipboard.',
    'updates.standaloneReloadNote': 'Tải lại trang này sau khi proxy khởi động lại, hoặc chạy `custgrav proxy start --open` nếu phiên hết hạn.',
    'updates.applyFailed': 'Không thể tự động áp dụng bản cập nhật.',
    'updates.alreadyUpToDate': 'CustGrav đã là phiên bản mới nhất.',
    'updates.desktopStaged': 'Đã build và chuẩn bị bản cập nhật. Đang đóng Antigravity để vá và khởi chạy lại…',
    'updates.standaloneRestart': 'Đã build bản cập nhật. Đang khởi động lại proxy độc lập…',
    'updates.builtManualRestart': 'Đã build bản cập nhật. Khởi động lại CustGrav thủ công để áp dụng thay đổi.',
    'updates.updateFailed': 'Cập nhật thất bại.',
    'updates.toastAria': 'Có bản cập nhật CustGrav',
    'updates.toastTitle': 'Cập nhật CustGrav',
    'updates.toastDismissAria': 'Đóng thông báo cập nhật',
    'updates.toastDefaultMessage': 'Có commit mới trên nhánh main',
    'updates.aheadCommit': '+{count} commit',
    'updates.aheadCommits': '+{count} commit',
    'updates.skipVersion': 'Bỏ qua phiên bản',
    'updates.unskip': 'Bỏ bỏ qua',
    'updates.releaseNotes': 'Ghi chú phát hành',
    'updates.releaseNotesError': 'Không thể mở ghi chú phát hành.',
    'updates.manualCommandTooltip': '{reason} Nhấn để xem lệnh thủ công',
    'updates.autoApplyToastTooltip': 'Pull fast-forward, build lại và áp dụng commit CustGrav mới nhất',
    'updates.autoApplyBannerTooltip': 'Pull fast-forward từ main, build lại và áp dụng bản cập nhật',
    'updates.statusStaged': 'Đã chuẩn bị cập nhật',
    'updates.statusRestarting': 'Đang khởi động lại…',
    'updates.statusBuilt': 'Đã build bản cập nhật',
    'updates.statusUpToDate': 'Đã cập nhật mới nhất',
    'updates.statusSkipped': 'Đã bỏ qua bản cập nhật',
    'updates.statusAvailable': 'Có bản cập nhật mới',
    'updates.builtBannerMsg': 'Đã build bản cập nhật. Khởi động lại CustGrav thủ công để hoàn tất.',
    'updates.hintStaged': 'Antigravity sẽ tự động khởi chạy lại.',
    'updates.hintRestarting': 'Đang khởi động lại proxy.',
    'updates.hintBuilt': 'Cần khởi động lại để nạp bản build mới.',
    'updates.syncedWith': 'Đã đồng bộ với {repo}',
    'updates.openRepo': 'Mở kho mã',
    'updates.viewChanges': 'Xem thay đổi',
    'updates.checkError': 'Không thể kiểm tra cập nhật upstream.',
    // Picker
    'picker.searchPlaceholder': 'Tìm mô hình…',
    'picker.searchAria': 'Tìm mô hình',
    'picker.noMatchingModels': 'Không có mô hình khớp',
    'picker.thinkingEffort': 'Mức độ suy luận',
    'picker.thinkingEffortFor': 'Mức độ suy luận cho {model}: {effort}',
    'picker.thinkingEffortForTitle': 'Mức độ suy luận cho {model}',
    'picker.aboutThinkingEffort': 'Thông tin về mức độ suy luận',
    'picker.thinkingEffortTooltip': 'Mức độ suy luận cao hơn cho phép mô hình dành nhiều thời gian phân tích hơn trước khi trả lời. Mức cao có thể chậm hơn và tốn nhiều token hơn.',
    'picker.modelUnavailable': 'Mô hình đã chọn không khả dụng',
    'picker.saveEffortError': 'Không thể lưu mức độ suy luận. Vui lòng thử lại.',
    'picker.triggerEffortBadge': ' {effort}',
    'picker.syncedGatewaySummary': 'Đã đồng bộ alias gateway ({summary}).',
    'picker.syncedGateway': 'Đã đồng bộ alias gateway.',
    'picker.gatewayAdded': '+{count} thêm mới',
    'picker.gatewayUpdated': '~{count} cập nhật',
    'picker.gatewayRemoved': '-{count} đã xóa',
    // Model Manager & List
    'models.loadError': 'Không thể tải danh sách mô hình tùy chỉnh.',
    'models.deleteModalTitle': 'Xóa mô hình',
    'models.deleteModalPrompt': 'Xóa “{name}”?',
    'models.deleteModalDetail': 'Thao tác này xóa cấu hình mô hình đã lưu khỏi ứng dụng.',
    'models.deleteModalConfirm': 'Xóa mô hình',
    'models.deletingStatus': 'Đang xóa mô hình…',
    'models.deletedNotice': 'Đã xóa mô hình "{name}".',
    'models.hiddenDisabledOne': 'Đã ẩn {count} mô hình đang tắt.',
    'models.hiddenDisabledMany': 'Đã ẩn {count} mô hình đang tắt.',
    'models.showAllModels': 'Hiện tất cả mô hình',
    'models.noSearchMatch': 'Không có mô hình nào khớp tìm kiếm này.',
    'models.emptyHint': 'Thêm mô hình nhà cung cấp, tìm máy chủ cục bộ hoặc nhập cấu hình để bắt đầu.',
    'models.groupCount': '{enabled}/{total} đang bật',
    'models.groupCountFiltered': '{enabled}/{total} đang bật · hiển thị {shown}',
    'models.discoverModels': 'Tìm mô hình',
    'models.discoverModelsTooltip': 'Tải và thêm mô hình từ endpoint của nhà cung cấp này',
    'models.disableVisible': 'Tắt mục đang hiện',
    'models.enableVisible': 'Bật mục đang hiện',
    'models.disableGroup': 'Tắt cả nhóm',
    'models.enableGroup': 'Bật cả nhóm',
    'models.disableVisibleTip': 'Tắt các mô hình đang hiển thị trong nhóm này mà vẫn giữ thông tin xác thực',
    'models.enableVisibleTip': 'Bật các mô hình đang hiển thị trong nhóm nhà cung cấp này',
    'models.disableGroupTip': 'Tắt toàn bộ mô hình trong nhóm này mà vẫn giữ thông tin xác thực',
    'models.enableGroupTip': 'Bật toàn bộ mô hình trong nhóm nhà cung cấp này',
    'models.groupDisabledNotice': 'Đã tắt {count}.',
    'models.groupEnabledNotice': 'Đã bật {count}.',
    'models.partialGroupDisableError': 'Đã tắt {saved}/{total} trước khi gặp lỗi: {error}',
    'models.partialGroupEnableError': 'Đã bật {saved}/{total} trước khi gặp lỗi: {error}',
    'models.saveFailed': 'Lưu thất bại.',
    'models.effortPill': 'Mức suy luận: {effort}',
    'models.notInNativePicker': 'Hiện chưa có trong bộ chọn mô hình gốc. Vẫn có thể gọi trực tiếp qua API.',
    'models.enable': 'Bật',
    'models.disable': 'Tắt',
    'models.enableTip': 'Bật mô hình này trong bộ chọn Antigravity',
    'models.disableTip': 'Tắt mô hình này khỏi bộ chọn Antigravity nhưng vẫn giữ thiết lập',
    'models.enabledNotice': 'Đã bật {name}.',
    'models.disabledNotice': 'Đã tắt {name}.',
    'models.edit': 'Sửa',
    'models.editTip': 'Chỉnh sửa endpoint, xác thực, giới hạn và cài đặt nâng cao',
    'models.test': 'Kiểm tra',
    'models.testingStatus': 'Đang kiểm tra…',
    'models.connectionOk': 'Kết nối thành công.',
    'models.testTip': 'Xác minh xác thực endpoint và danh sách mô hình mà không chạy sinh văn bản',
    'models.testGeneration': 'Thử sinh chữ',
    'models.testingGenerationStatus': 'Đang gửi yêu cầu thử sinh chữ ngắn…',
    'models.generationOk': 'Sinh chữ thành công.',
    'models.testGenerationTip': 'Gửi một yêu cầu “Reply with OK.” với giới hạn 1024 token bằng cấu hình đã lưu. Nhà cung cấp có thể tính phí; không gửi nội dung hội thoại',
    'models.testTools': 'Thử công cụ',
    'models.testingToolsStatus': 'Đang kiểm tra gọi công cụ…',
    'models.toolsRoundTripOk': 'Đã xác minh gọi công cụ (khứ hồi OK).',
    'models.toolsRoundTripOkMs': 'Đã xác minh gọi công cụ (khứ hồi OK, {ms} ms).',
    'models.toolsOk': 'Gọi công cụ thành công.',
    'models.toolsOkMs': 'Gọi công cụ thành công ({ms} ms).',
    'models.testToolsTip': 'Gửi lời gọi công cụ ping_check tổng hợp không tác dụng phụ và xác minh khứ hồi 2 lượt. Nhà cung cấp có thể tính phí; không gửi nội dung hội thoại',
    'models.sync': 'Đồng bộ',
    'models.syncingMetadataStatus': 'Đang đồng bộ siêu dữ liệu mô hình…',
    'models.notListedByProvider': 'Nhà cung cấp không liệt kê mô hình "{id}"; giữ nguyên cấu hình hiện tại.',
    'models.syncedMetadataNotice': 'Đã đồng bộ siêu dữ liệu cho {id}.',
    'models.syncTip': 'Đồng bộ mức độ suy luận, hỗ trợ ảnh và giới hạn token từ nhà cung cấp',
    'models.roleOrchestrator': 'Orchestrator',
    'models.roleExecutor': 'Executor',
    'models.roleOrchestratorTip': 'Bật/tắt đưa vào bộ chọn vai trò Orchestrator gốc',
    'models.roleExecutorTip': 'Bật/tắt đưa vào bộ chọn vai trò Executor gốc',
    'models.roleUpdatedNotice': 'Đã cập nhật vai trò {role} cho {name}.',
    'models.swarm': 'Swarm',
    'models.swarmTip': 'Bật/tắt gợi ý Custom Swarm (chỉ gộp khi upstream đã có cờ gợi ý sẵn)',
    'models.swarmUpdatedNotice': 'Đã cập nhật gợi ý Swarm cho {name}.',
    'models.swarmToggleError': 'Không thể cập nhật gợi ý Swarm.',
    'models.swarmCorruptConfig': 'Tệp cấu hình Vai trò & Swarm không hợp lệ và đang dùng mặc định dự phòng. Mở Vai trò & Swarm và đặt lại cấu hình trước.',
    'models.swarmRevisionRequired': 'Bật/tắt Swarm nhanh cần hỗ trợ revision cấu hình. Mở Vai trò & Swarm để cấu hình gợi ý.',
    'models.duplicate': 'Nhân bản',
    'models.duplicateTip': 'Mở bản sao điền sẵn của mô hình này để tạo cấu hình khác',
    'models.delete': 'Xóa',
    'models.deleteTip': 'Xóa cấu hình mô hình đã lưu này',
    'models.effortVariants': 'Biến thể suy luận',
    'models.creatingVariantsStatus': 'Đang tạo các biến thể suy luận…',
    'models.createdVariantsNotice': 'Đã tạo {count} biến thể suy luận cho {name}.',
    'models.createdVariantsRow': 'Đã tạo {count} biến thể suy luận.',
    'models.effortVariantsDeclaredTip': 'Tạo tối đa ba bản sao theo các mức suy luận khai báo cho mô hình này. Mô hình và khóa xác thực hiện có được giữ nguyên',
    'models.effortVariantsDefaultTip': 'Tạo ba bản sao với mức suy luận low, medium và high. Với định dạng Google và Anthropic, ngân sách suy luận là 1.024 / 4.096 / 8.192 token; mô hình và khóa hiện có được giữ nguyên',
    // Add/Edit/Discover Model Modal
    'models.modalTitleDuplicate': 'Nhân bản mô hình',
    'models.modalTitleDiscover': 'Khám phá mô hình nhà cung cấp',
    'models.modalTitleEdit': 'Chỉnh sửa mô hình',
    'models.modalTitleAdd': 'Thêm mô hình tùy chỉnh',
    'models.modalSubtitleDiscover': 'Tải danh sách mô hình từ endpoint này và chọn các cấu hình cần thêm',
    'models.modalSubtitleDefault': 'Kết nối endpoint ngoài, đặt Model ID và chọn mức độ suy luận',
    'models.presetsUnavailable': 'Không lấy được danh sách nhà cung cấp mẫu. Đóng hộp thoại và thử lại.',
    'models.tabBasics': 'Cơ bản',
    'models.tabRouting': 'Định tuyến & giới hạn',
    'models.tabAdvanced': 'Nâng cao',
    'models.sectionEndpoint': 'Endpoint',
    'models.provider': 'Nhà cung cấp',
    'models.apiUrl': 'URL API',
    'models.workersHint': 'Cloudflare: thay ACCOUNT_ID bằng Account ID 32 ký tự và dùng token mẫu Workers AI API.',
    'models.apiKey': 'Khóa API',
    'models.apiKeyRequiredPlaceholder': 'Nhập khóa API của nhà cung cấp',
    'models.apiKeyOptionalPlaceholder': 'Không bắt buộc cho máy chủ cục bộ',
    'models.opencodeAuth': 'Xác thực OpenCode',
    'models.opencodeAuthKey': 'Khóa API',
    'models.opencodeAuthKeyless': 'Yêu cầu không khóa',
    'models.opencodeAuthInfo': 'OpenCode có thể giới hạn các mô hình miễn phí không khóa cho ứng dụng riêng. Hãy thêm khóa API nếu yêu cầu không khóa bị từ chối',
    'models.authentication': 'Xác thực',
    'models.authApiKey': 'Khóa API',
    'models.authCodexLocal': 'Codex CLI OAuth (chỉ đọc)',
    'models.authCodexInfo': 'Codex CLI OAuth đọc ~/.codex/auth.json ở chế độ chỉ đọc. Chạy `codex login` để đăng nhập hoặc làm mới',
    'models.sectionModel': 'Mô hình',
    'models.modelId': 'Model ID',
    'models.modelIdPlaceholder': 'vd. gpt-5.2 hoặc claude-sonnet-4-5',
    'models.displayName': 'Tên hiển thị',
    'models.duplicateCopyName': '{name} bản sao',
    'models.displayNamePlaceholder': 'Hiển thị trong bộ chọn mô hình',
    'models.thinkingEffort': 'Mức độ suy luận',
    'models.thinkingEffortInfo': 'Mức suy luận mặc định gửi cho mô hình này. Cũng có thể đổi từ mọi bộ chọn mô hình',
    'models.status': 'Trạng thái',
    'models.googleDefaultProject': 'Dự án Cloud Code mặc định (tùy chọn)',
    'models.poolStrategy': 'Chiến lược chọn tài khoản',
    'models.poolRoundRobin': 'Xoay vòng',
    'models.poolLeastLoaded': 'Ít tải nhất',
    'models.poolQuota': 'Hạn mức còn lại',
    'models.poolAdaptive': 'Thích ứng theo tải và độ ổn định',
    'models.poolConcurrency': 'Số yêu cầu tối đa mỗi tài khoản',
    'models.poolCooldown': 'Thời gian chờ hồi (ms)',
    'models.nativeFallback': 'Dự phòng yêu cầu gốc',
    'models.nativeFallbackOff': 'Tắt',
    'models.nativeFallbackOn': 'Dùng pool khi yêu cầu gốc lỗi',
    'models.nativeFallbackInfo': 'Chỉ dùng pool tài khoản Google này khi yêu cầu gốc cho đúng mô hình bị lỗi; không thay đổi đăng nhập IDE',
    'models.sectionProtocolRoles': 'Giao thức & vai trò',
    'models.apiFormat': 'Định dạng API',
    'models.apiFormatOpenAi': 'Tương thích OpenAI',
    'models.apiFormatResponses': 'OpenAI Responses (/v1/responses)',
    'models.apiFormatAnthropic': 'Anthropic Messages',
    'models.apiFormatGoogle': 'Google Gemini',
    'models.rolePickers': 'Bộ chọn vai trò',
    'models.rolePickersOff': 'Tắt (mặc định)',
    'models.rolePickersOrch': 'Chỉ Orchestrator',
    'models.rolePickersExec': 'Chỉ Executor',
    'models.rolePickersBoth': 'Cả Orchestrator và Executor',
    'models.rolePickersInfo': 'Hiển thị mô hình này trong menu Orchestrator và Executor gốc cho tài khoản CCPA và AICode Mendel (AICODE_ENDPOINT_URL được nối tự động qua custgrav up)',
    'models.rolePickersNote': 'Hỗ trợ menu CCPA và AICode Mendel (AICODE_ENDPOINT_URL nối qua custgrav up).',
    'models.fallbackModels': 'Mô hình dự phòng',
    'models.fallbackModelsPlaceholder': 'Tên cấu hình phân tách bởi dấu phẩy',
    'models.fallbackModelsInfo': 'Danh sách tên cấu hình dự phòng thử tự động theo thứ tự nếu endpoint này lỗi',
    'models.sectionCapabilities': 'Khả năng & giới hạn',
    'models.reasoningThinking': 'Suy luận / thinking',
    'models.imageInput': 'Đầu vào hình ảnh',
    'models.autoDetect': 'Tự nhận diện',
    'models.supported': 'Hỗ trợ',
    'models.unsupported': 'Không hỗ trợ',
    'models.contextWindow': 'Cửa sổ ngữ cảnh',
    'models.maxOutput': 'Đầu ra tối đa',
    'models.thinkingBudget': 'Ngân sách suy luận',
    'models.tokensPlaceholder': 'Token',
    'models.sectionIdentity': 'Định danh',
    'models.configId': 'Config ID',
    'models.configIdPlaceholder': 'Tự tạo nếu để trống',
    'models.configIdInfo': 'Định danh cấu hình nội bộ duy nhất (vd. models/openai/gpt-5.2)',
    'models.description': 'Mô tả',
    'models.descriptionPlaceholder': 'Ghi chú nội bộ tùy chọn',
    'models.sectionCompaction': 'Nén ngữ cảnh & mặc định',
    'models.defaultEffort': 'Mức suy luận mặc định',
    'models.compactionEffort': 'Mức suy luận khi nén',
    'models.compactionEffortInfo': 'Chỉ áp dụng cho tóm tắt tiếp nối IDE được nhận diện. Chọn Thấp để tóm tắt nhanh hơn hoặc Không nếu được hỗ trợ; khởi động lại IDE sau khi đổi',
    'models.compactionThreshold': 'Ngưỡng nén (%)',
    'models.compactionThresholdPlaceholder': '10–90 (mặc định)',
    'models.compactionThresholdInfo': 'Tùy chọn 10–90% cửa sổ ngữ cảnh thực tế từ mốc gần nhất (khuyên bắt đầu khoảng 50% khi dùng nhiều công cụ). Dự trữ đầu ra tối đa + 1.024 token; khởi động lại IDE sau khi đổi',
    'models.sectionSupportedEfforts': 'Mức suy luận được hỗ trợ',
    'models.sectionSupportedEffortsInfo': 'Giới hạn các lựa chọn hiển thị trong menu Mức độ suy luận của bộ chọn mô hình. Bỏ chọn tất cả để dùng mặc định nhà cung cấp',
    'models.uncheckedUsesDefaults': 'Bỏ chọn hết để dùng mặc định nhà cung cấp',
    'models.syncFromProvider': 'Đồng bộ từ nhà cung cấp',
    'models.enterModelIdBeforeSync': 'Nhập Model ID của nhà cung cấp trước khi đồng bộ siêu dữ liệu.',
    'models.customHeadersField': 'Header tùy chỉnh',
    'models.enterFreshCredentialsBeforeSync': 'Nhập thông tin xác thực mới khi thay đổi nhà cung cấp, URL API hoặc chế độ xác thực trước khi đồng bộ siêu dữ liệu.',
    'models.enterOpencodeKeyOrKeyless': 'Nhập khóa API cho xác thực OpenCode hoặc chuyển sang Yêu cầu không khóa.',
    'models.enterApiKey': 'Nhập khóa API cho nhà cung cấp này.',
    'models.enterFreshHeaderValue': 'Nhập giá trị mới cho header tùy chỉnh "{header}" trước khi đồng bộ siêu dữ liệu.',
    'models.syncedMetadataSaveHint': 'Đã đồng bộ siêu dữ liệu cho {id}. Lưu mô hình để áp dụng thay đổi.',
    'models.sectionNetwork': 'Mạng & giới hạn an toàn',
    'models.timeout': 'Thời gian chờ (ms)',
    'models.timeoutField': 'Thời gian chờ',
    'models.maxRetries': 'Số lần thử lại tối đa (0–5)',
    'models.maxRetriesField': 'Số lần thử lại tối đa',
    'models.endpointPath': 'Đường dẫn endpoint',
    'models.normalizeUrl': 'Chuẩn hóa theo nhà cung cấp',
    'models.exactUrl': 'Dùng URL nguyên vẹn',
    'models.tlsCertificates': 'Chứng chỉ TLS',
    'models.tlsVerify': 'Xác minh chứng chỉ',
    'models.tlsAllowSelfSigned': 'Cho phép tự ký',
    'models.shortPromptCap': 'Giới hạn suy luận prompt ngắn',
    'models.shortPromptCapOff': 'Tắt (mặc định)',
    'models.shortPromptCapLow': 'Giới hạn ở Thấp',
    'models.shortPromptCapMinimal': 'Giới hạn ở Tối thiểu',
    'models.shortPromptCapMedium': 'Giới hạn ở Trung bình',
    'models.shortPromptCapInfo': 'Giới hạn mức suy luận cho các yêu cầu OpenAI Responses ngắn không công cụ, không media (trừ nén ngữ cảnh và ủy quyền MCP)',
    'models.maxApproxTokens': 'Số token xấp xỉ tối đa',
    'models.shortTokensField': 'Số token tối đa cho văn bản ngắn',
    'models.sectionCircuitBreaker': 'Bộ ngắt mạch',
    'models.breakerState': 'Trạng thái',
    'models.failureThreshold': 'Ngưỡng lỗi',
    'models.cooldownMs': 'Thời gian chờ hồi (ms)',
    'models.cooldownField': 'Thời gian chờ hồi',
    'models.payloadsSummary': 'System prompt & payload JSON thô',
    'models.systemPrompt': 'System prompt',
    'models.systemPromptPlaceholder': 'Nối sau chỉ dẫn Antigravity (tùy chọn)',
    'models.customHeadersJson': 'Header tùy chỉnh (JSON)',
    'models.extraBodyJson': 'Trường yêu cầu bổ sung (JSON)',
    'models.extraBodyField': 'Trường yêu cầu bổ sung',
    'models.providerModelsTitle': 'Mô hình của nhà cung cấp',
    'models.searchFetchedModels': 'Tìm trong các mô hình đã tải',
    'models.discoverySearchPlaceholder': 'Tìm theo Model ID hoặc tên hiển thị',
    'models.clearModelSearch': 'Xóa từ khóa tìm mô hình',
    'models.workersInvalidAccountId': 'Thay ACCOUNT_ID trong URL Cloudflare API bằng Account ID 32 ký tự của bạn.',
    'models.workersRequireOpenAi': 'Cloudflare Workers AI yêu cầu định dạng API Tương thích OpenAI.',
    'models.workersRequireAuth': 'Nhập API token Cloudflare Workers AI hoặc header xác thực.',
    'models.poolConcurrencyField': 'Số yêu cầu đồng thời theo tài khoản',
    'models.poolCooldownField': 'Thời gian chờ hồi tài khoản',
    'models.requireGoogleAccount': 'Thêm và bật ít nhất một tài khoản Google.',
    'models.maxRetriesMax': 'Số lần thử lại tối đa không được vượt quá 5.',
    'models.compactionThresholdField': 'Ngưỡng nén IDE',
    'models.compactionThresholdMax': 'Ngưỡng nén IDE không được vượt quá 90%.',
    'models.compactionRequireContext': 'Thiết lập cửa sổ ngữ cảnh thực tế trước khi cấu hình ngưỡng nén IDE.',
    'models.headersMustBeStrings': 'Giá trị của header tùy chỉnh phải là chuỗi.',
    'models.shortTokensMax': 'Số token tối đa cho văn bản ngắn không được vượt quá 64000.',
    'models.enterValidModelId': 'Nhập Model ID không chứa khoảng trắng.',
    'models.maxOutputField': 'Đầu ra tối đa',
    'models.contextWindowField': 'Cửa sổ ngữ cảnh',
    'models.thinkingBudgetField': 'Ngân sách suy luận',
    'models.specVision': 'Thị giác',
    'models.specThinking': 'Suy luận',
    'models.showModelsCount': 'Hiện mô hình ({count})',
    'models.selectedStatus': 'Đã chọn {id}. Kiểm tra lại các trường rồi nhấn Lưu mô hình.',
    'models.previous': 'Trước',
    'models.previousPageAria': 'Trang trước',
    'models.next': 'Sau',
    'models.nextPageAria': 'Trang sau',
    'models.addSelected': 'Thêm mục đã chọn',
    'models.selectAtLeastOne': 'Chọn ít nhất một mô hình từ danh sách đã tải.',
    'models.savedPartialBeforeError': 'Đã lưu {saved}/{total} trước khi gặp lỗi: {error}',
    'models.savedCountNotice': 'Đã lưu {count}.',
    'models.discoveryZeroModels': '0 / {total} mô hình · đã chọn {selected}',
    'models.discoveryQueryPaged': 'Đang hiện {start}–{end} / {visible} khớp (tổng {total}) · đã chọn {selected}',
    'models.discoveryQueryShort': '{visible} / {total} khớp · đã chọn {selected}',
    'models.discoveryAllPaged': 'Đang hiện {start}–{end} / {total} mô hình · đã chọn {selected}',
    'models.discoveryAllShort': '{visible} / {total} mô hình · đã chọn {selected}',
    'models.selectFiltered': 'Chọn kết quả lọc',
    'models.selectAll': 'Chọn tất cả',
    'models.clearSelection': 'Bỏ chọn',
    'models.noFetchedMatch': 'Không có mô hình nhà cung cấp nào khớp tìm kiếm này.',
    'models.clearSearch': 'Xóa tìm kiếm',
    'models.selectForBatchAria': 'Chọn {id} để nhập hàng loạt',
    'models.pageOf': 'Trang {page} / {total}',
    'models.testConnection': 'Kiểm tra kết nối',
    'models.testConnectionTip': 'Xác minh xác thực endpoint và tải danh sách mô hình không tốn phí sinh chữ',
    'models.testGenerationModalTip': 'Gửi một prompt ngắn (có thể phát sinh phí nhà cung cấp)',
    'models.mayIncurChargesSuffix': ' (có thể phát sinh phí)',
    'models.testToolsModalTip': 'Gửi lời gọi công cụ ping_check tổng hợp khứ hồi (có thể phát sinh phí nhà cung cấp)',
    'models.fetchProviderModels': 'Tải danh sách mô hình',
    'models.fetchingModels': 'Đang tải danh sách mô hình…',
    'models.loadedModelsHint': 'Đã tải {count}. Nhấn một dòng để điền Model ID, hoặc đánh dấu nhiều dòng rồi chọn Thêm mục đã chọn.',
    'models.noModelsReturned': 'Nhà cung cấp không trả về mô hình nào. Bạn có thể tự nhập Model ID.',
    'models.modalFooterNote': 'Mở phiên mới hoặc khởi động lại Antigravity để cập nhật danh mục, vai trò hoặc nén ngữ cảnh',
    'models.saveModel': 'Lưu mô hình',
    'models.savedModelNotice': 'Đã lưu mô hình "{name}".',
    'models.openModalError': 'Không thể mở cài đặt mô hình.',
    // Import / Export & Local Discovery
    'models.exportTitle': 'Xuất mô hình',
    'models.importTitle': 'Nhập mô hình',
    'models.exportDesc': 'Thông tin xác thực được loại bỏ khỏi bản xuất này. Hãy nhập lại khóa API ở thiết bị đích.',
    'models.importDesc': 'Dán cấu hình mô hình dạng JSON hoặc chuỗi base64 đã xuất. Các cấu hình trùng tên sẽ được gộp.',
    'models.configurationField': 'Cấu hình',
    'models.exportError': 'Không thể xuất mô hình tùy chỉnh.',
    'models.copyJson': 'Sao chép JSON',
    'models.nothingToCopy': 'Chưa có nội dung để sao chép.',
    'models.configCopied': 'Đã sao chép cấu hình.',
    'models.chooseJsonFile': 'Hoặc chọn tệp JSON',
    'models.fileTooLarge2Mb': 'Tệp cấu hình phải nhỏ hơn 2 MB.',
    'models.readFileError': 'Không thể đọc tệp cấu hình.',
    'models.importConfigurationBtn': 'Nhập cấu hình',
    'models.importEmptyError': 'Dán cấu hình hoặc chọn tệp trước.',
    'models.importError': 'Không thể nhập cấu hình.',
    'models.importedNotice': 'Đã nhập {count}.',
    'models.importedStatus': 'Đã nhập {count}. Hãy thêm khóa API còn thiếu trước khi sử dụng.',
    'models.scanningLocal': 'Đang quét các máy chủ mô hình cục bộ trên máy này…',
    'models.discoverLocalError': 'Không thể tìm máy chủ mô hình cục bộ.',
    'models.noLocalServers': 'Không tìm thấy máy chủ mô hình cục bộ nào. Hãy khởi động máy chủ hoặc thêm URL thủ công.',
    'models.foundServersBusyOne': 'Tìm thấy {count} máy chủ mô hình cục bộ. Đóng hộp thoại hiện tại rồi chạy lại Tìm máy chủ cục bộ để cấu hình.',
    'models.foundServersBusyMany': 'Tìm thấy {count} máy chủ mô hình cục bộ. Đóng hộp thoại hiện tại rồi chạy lại Tìm máy chủ cục bộ để cấu hình.',
    'models.localServersTitle': 'Máy chủ mô hình cục bộ',
    'models.chooseServerStatus': 'Chọn một máy chủ để cấu hình mô hình.',
    'models.configure': 'Cấu hình',
    // Diagnostics
    'diagnostics.title': 'Chẩn đoán proxy',
    'diagnostics.subtitle': 'Số liệu trong bộ nhớ của tiến trình hiện tại (200 yêu cầu gần nhất; không bao giờ ghi prompt hay bí mật)',
    'diagnostics.filterLabel': 'Lọc theo mô hình hoặc nhà cung cấp',
    'diagnostics.filterPlaceholder': 'Tên mô hình hoặc nhà cung cấp',
    'diagnostics.exportAria': 'Siêu dữ liệu chẩn đoán đã xuất',
    'diagnostics.statCompleted': 'Hoàn tất',
    'diagnostics.statActive': 'Đang chạy',
    'diagnostics.statSucceeded': 'Thành công',
    'diagnostics.statFailed': 'Thất bại',
    'diagnostics.srSummary': '{requests} hoàn tất · {active} đang chạy · {succeeded} thành công · {failed} thất bại · {cancelled} đã hủy',
    'diagnostics.cacheCreate': ' · {count} tạo cache',
    'diagnostics.unknownCache': ' ({count} cache chưa rõ)',
    'diagnostics.tokensMeasured': 'Token: {input} đầu vào · {output} đầu ra · {cached} cache{cacheCreate}{unknownCache} ({measured}/{requests} đã đo)',
    'diagnostics.tokensUnknown': 'Sử dụng token: chưa rõ{unknownCache}',
    'diagnostics.avgTtft': 'TTFT TB {ms} ms',
    'diagnostics.avgLatency': 'Độ trễ TB {ms} ms',
    'diagnostics.cacheHitRate': 'Trúng cache {pct}%',
    'diagnostics.cancelledCount': '{count} đã hủy',
    'diagnostics.rolesCounts': '{orch} orchestrator, {exec} executor',
    'diagnostics.rolesCounters': 'ccpa={ccpa}, aicode={aicode}, synth={synth}, drift={drift}, warn={warn}',
    'diagnostics.rolesSummary': 'Vai trò Orchestrator / Mendel: {routeMode} · đã thấy :fetchConfig: {fetchConfigSeen} · seedDrift: {seedDrift}{counts}',
    'diagnostics.recent': 'Gần đây: {models}',
    'diagnostics.noMatchingRequests': 'Không có yêu cầu nào khớp bộ lọc.',
    'diagnostics.httpStatus': ' (HTTP {status})',
    'diagnostics.rowTop': '{outcome}{status} · {latencyMs} ms',
    'diagnostics.kindToolTest': 'thử công cụ',
    'diagnostics.kindGenTest': 'thử sinh chữ',
    'diagnostics.kindStreaming': 'luồng',
    'diagnostics.kindRequest': 'yêu cầu',
    'diagnostics.fallbackWithReason': 'Dự phòng ({reason})',
    'diagnostics.fallback': 'Dự phòng',
    'diagnostics.ttftMs': 'TTFT {ms} ms',
    'diagnostics.cacheUnknown': 'Cache ?',
    'diagnostics.cachedTokens': '{count} từ cache',
    'diagnostics.rowTokens': 'Token: {input} vào · {output} ra · {cache}{cacheCreate}',
    'diagnostics.loadError': 'Không thể tải dữ liệu chẩn đoán.',
    'diagnostics.refresh': 'Làm mới chẩn đoán',
    'diagnostics.export': 'Xuất chẩn đoán',
    'diagnostics.noSnapshot': 'Chưa có ảnh chụp chẩn đoán. Hãy làm mới chẩn đoán trước.',
    'diagnostics.resetCircuits': 'Đặt lại bộ ngắt mạch',
    'diagnostics.circuitsReset': 'Đã đặt lại bộ ngắt mạch (xóa {count}).',
    'diagnostics.clearHistory': 'Xóa lịch sử chẩn đoán',
    'diagnostics.clearConfirmTitle': 'Xóa lịch sử chẩn đoán',
    'diagnostics.clearConfirmMessage': 'Xóa toàn bộ nhật ký chẩn đoán proxy đã ghi trong phiên này?',
    'diagnostics.clearConfirmDetail': 'Nhật ký yêu cầu trong bộ nhớ và các bộ đếm tổng hợp sẽ được đặt lại.',
    'diagnostics.clearConfirmBtn': 'Xóa lịch sử',
    'diagnostics.clearError': 'Không thể xóa lịch sử chẩn đoán.',
    'diagnostics.clearedStatus': 'Đã xóa lịch sử chẩn đoán.',
    'diagnostics.refreshError': 'Không thể làm mới dữ liệu chẩn đoán.',
    // Gateway
    'gateway.title': 'Gateway từ xa',
    'gateway.subtitle': 'Kết nối tới proxy gateway để nhập alias mô hình và mở bảng điều khiển',
    'gateway.loadError': 'Không thể tải cấu hình gateway.',
    'gateway.url': 'URL Gateway',
    'gateway.token': 'Token Gateway',
    'gateway.dashboardUrl': 'URL Dashboard (tùy chọn)',
    'gateway.autoSync': 'Tự động đồng bộ alias khi chuyển lại về Antigravity',
    'gateway.autoSyncTooltip': 'Tải cập nhật alias từ Hub bằng ETag khi cửa sổ được focus hoặc mở bộ chọn; gỡ alias gateway cũ mà vẫn giữ nguyên mô hình thủ công và cấu hình cục bộ.',
    'gateway.test': 'Kiểm tra gateway',
    'gateway.connecting': 'Đang kết nối…',
    'gateway.reachable': 'Kết nối gateway thành công và xác thực được chấp nhận.',
    'gateway.importAliases': 'Nhập alias mô hình',
    'gateway.importedOne': 'Đã nhập {count} mô hình gateway.',
    'gateway.importedMany': 'Đã nhập {count} mô hình gateway.',
    'gateway.openDashboard': 'Mở dashboard',
    'gateway.saveConnection': 'Lưu kết nối',
    'gateway.saved': 'Đã lưu kết nối gateway.',
    // Roles & Swarm
    'roles.modalTitle': 'Vai trò & Swarm',
    'roles.modalSubtitle': 'Bộ chọn vai trò, gợi ý Swarm tự chọn, quy tắc gộp và xem trước hiệu lực trực tiếp',
    'roles.loadConfigError': 'Không thể tải cấu hình vai trò Orchestrator.',
    'roles.configUnavailable': 'Cấu hình vai trò Orchestrator không khả dụng.',
    'roles.tabModels': 'Mô hình',
    'roles.tabSwarm': 'Swarm',
    'roles.tabAdvanced': 'Nâng cao',
    'roles.tabPreview': 'Xem trước',
    'roles.modelsSectionTitle': 'Vai trò mô hình tùy chỉnh & đưa vào Swarm',
    'roles.modelsSectionTip': 'Bật/tắt gán vào bộ chọn Orchestrator/Executor gốc hoặc đưa vào gợi ý Custom Swarm',
    'roles.filterModels': 'Lọc mô hình',
    'roles.filterPlaceholder': 'Lọc theo tên, Model ID hoặc nhà cung cấp',
    'roles.allEnabled': 'Tất cả đang bật',
    'roles.clearSwarm': 'Xóa Swarm',
    'roles.readOnlyNote': 'Nút bật/tắt Orchestrator/Executor từng mô hình đang ở chế độ chỉ đọc vì runtime hiện tại không hỗ trợ ghi vai trò có bảo vệ hoặc revision cấu hình.',
    'roles.noSavedModels': 'Chưa có mô hình tùy chỉnh nào được lưu.',
    'roles.noMatchingModels': 'Không có mô hình nào khớp bộ lọc này.',
    'roles.modelsCounters': 'Đang hiện {visible}/{total} · {enabled} đang bật · Orch: {orch} · Exec: {exec} · Swarm: {swarm}',
    'roles.orchBtnTip': 'Đưa mô hình này vào bộ chọn Orchestrator gốc',
    'roles.execBtnTip': 'Đưa mô hình này vào bộ chọn Executor gốc',
    'roles.swarmBtnDisabledTip': 'Không thể đưa mô hình đang tắt vào gợi ý Swarm',
    'roles.swarmBtnTip': 'Bật/tắt đưa vào gợi ý Custom Swarm',
    'roles.mergePolicyTitle': 'Chính sách gộp',
    'roles.fallbackSynthesis': 'Tổng hợp khi thiếu cờ',
    'roles.fallbackAuto': 'Tự động tổng hợp (mặc định)',
    'roles.fallbackNever': 'Không bao giờ tổng hợp',
    'roles.mergeMode': 'Chế độ gộp',
    'roles.mergeWithNative': 'Gộp với seed gốc (mặc định)',
    'roles.replaceNative': 'Thay thế seed gốc',
    'roles.customPlacement': 'Vị trí chèn tùy chỉnh',
    'roles.placementAppend': 'Thêm sau danh sách gốc (mặc định)',
    'roles.placementPrepend': 'Chèn trước danh sách gốc',
    'roles.catalogFiltering': 'Lọc theo danh mục',
    'roles.filterByUpstream': 'Lọc theo danh mục upstream (mặc định)',
    'roles.keepAllSeeds': 'Giữ toàn bộ seed đã cấu hình',
    'roles.roleIdMatching': 'Khớp Role ID',
    'roles.roleIdExact': 'Khớp chính xác ID giữ chỗ (mặc định)',
    'roles.roleIdGroup': 'Khớp ID nhóm khả năng',
    'roles.roleIdBoth': 'Cả ID chính xác và ID nhóm',
    'roles.roleIdTip': 'Dùng nhóm hoặc cả hai khi ghép biến thể mức suy luận với vai trò Orchestrator và Executor riêng biệt',
    'roles.seedsSectionTitle': 'Ghi đè seed gốc',
    'roles.seedsSectionTip': 'Bật ghi đè để thay thế các seed gốc tích hợp (để trống để dùng danh sách rỗng)',
    'roles.overrideOrchSeeds': 'Ghi đè seed Orchestrator',
    'roles.overrideExecSeeds': 'Ghi đè seed Executor',
    'roles.orchSeeds': 'Seed Orchestrator',
    'roles.execSeeds': 'Seed Executor',
    'roles.seedsPlaceholder': 'Các ID phân tách bởi dấu phẩy hoặc xuống dòng',
    'roles.pinnedExcludedTitle': 'ID ghim & loại trừ',
    'roles.pinnedOrch': 'Ghim Orchestrator',
    'roles.pinnedExec': 'Ghim Executor',
    'roles.alwaysBeforeCustom': 'Luôn đứng trước mô hình tùy chỉnh',
    'roles.excludeOrch': 'Loại trừ khỏi Orchestrator',
    'roles.excludeExec': 'Loại trừ khỏi Executor',
    'roles.stripOrch': 'Loại khỏi Orchestrator',
    'roles.stripExec': 'Loại khỏi Executor',
    'roles.previewSectionTitle': 'Tóm tắt hiệu lực & JSON',
    'roles.statSource': 'Nguồn',
    'roles.statSwarmMode': 'Chế độ Swarm',
    'roles.statDefaultWorker': 'Worker mặc định',
    'roles.statRolesSwarm': 'Vai trò / Swarm',
    'roles.sourceDefault': 'Mặc định',
    'roles.sourceFile': 'Tệp cấu hình',
    'roles.sourceCorruptFallback': 'Dự phòng (lỗi tệp)',
    'roles.sourceDraftUnsaved': 'Nháp (chưa lưu)',
    'roles.workerInherit': 'Kế thừa',
    'roles.workerActive': 'Hoạt động',
    'roles.workerDisabled': 'Đã tắt',
    'roles.workerUnavailable': 'Không khả dụng',
    'roles.workerMissing': 'Không tìm thấy',
    'roles.previewNote': 'Lọc trước theo danh mục upstream (filterByUpstreamCatalog) chạy ở proxy runtime dựa trên danh mục upstream thực tế. Trên bản nháp chưa lưu hoặc fixture cục bộ chưa xác minh, trạng thái worker "Không tìm thấy" chỉ có nghĩa bản xem trước cục bộ chưa phân giải được; tóm tắt máy chủ đã lưu là chuẩn chính thức.',
    'roles.corruptLoadedStatus': 'Tệp cấu hình Vai trò & Swarm không hợp lệ và đang dùng mặc định dự phòng. Hãy đặt lại mặc định trước khi lưu.',
    'roles.resetDefaults': 'Đặt lại mặc định',
    'roles.resetConfirmTitle': 'Đặt lại vai trò Orchestrator',
    'roles.resetConfirmMessage': 'Đặt lại toàn bộ quy tắc vai trò và ghi đè Orchestrator về mặc định?',
    'roles.resetConfirmDetail': 'Các mục ghim, loại trừ, worker Swarm mặc định và ghi đè seed tùy chỉnh sẽ bị xóa.',
    'roles.resetError': 'Không thể đặt lại cấu hình vai trò Orchestrator.',
    'roles.resetNotice': 'Đã đặt lại cấu hình vai trò Orchestrator về mặc định.',
    'roles.resetSavedStatus': 'Đã đặt lại cấu hình vai trò Orchestrator về mặc định. Khởi động lại Antigravity hoặc mở phiên mới để thay đổi có hiệu lực.',
    'roles.corruptSaveBlocked': 'Tệp cấu hình Vai trò & Swarm không hợp lệ và đang dùng mặc định dự phòng. Hãy đặt lại cấu hình trước khi lưu.',
    'roles.updateRoleError': 'Không thể cập nhật vai trò cho {name}.',
    'roles.saveError': 'Không thể lưu cấu hình vai trò Orchestrator.',
    'roles.savedStatus': 'Đã lưu cấu hình vai trò Orchestrator. Khởi động lại Antigravity hoặc mở phiên mới để thay đổi có hiệu lực.',
    'roles.savedNotice': 'Đã lưu cấu hình vai trò Orchestrator.',
    'roles.partialSaveOne': ' (Đã lưu {count} thay đổi vai trò mô hình trước đó; hãy tải lại trước khi thử lại.)',
    'roles.partialSaveMany': ' (Đã lưu {count} thay đổi vai trò mô hình trước đó; hãy tải lại trước khi thử lại.)',
    'roles.errorWithPartial': '{error}{partial}',
    // Swarm
    'swarm.unavailableOrAmbiguous': 'Mô hình không khả dụng hoặc bị trùng tên.',
    'swarm.max64Enabled': 'Không thể chọn từ quá 64 mô hình đang bật.',
    'swarm.ambiguousDuplicates': 'Không thể chọn khi tồn tại tên mô hình bị trùng lặp.',
    'swarm.max64Selected': 'Không thể chọn quá 64 mô hình.',
    'swarm.calloutTitle': 'Hành vi & ranh giới của Swarm',
    'swarm.calloutLine1': 'Nút bật/tắt Orchestrator/Executor chỉ điều khiển bộ chọn vai trò gốc và không tự động gán worker /swarm.',
    'swarm.calloutLine2': 'Gợi ý tùy chỉnh chỉ gộp mô hình tùy chỉnh vào cờ native-swarm-suggested-models đã có từ upstream. Đây không phải danh sách cho phép toàn hệ thống; "Tắt" hoặc khi thiếu cờ upstream sẽ giữ nguyên gợi ý gốc, và tham số mô hình /swarm tường minh hay popup gốc không bao giờ bị sửa.',
    'swarm.customSuggestionsTitle': 'Gợi ý tùy chỉnh',
    'swarm.modeGroupAria': 'Chế độ gợi ý tùy chỉnh',
    'swarm.modeOff': 'Tắt',
    'swarm.modeSelected': 'Mô hình đã chọn',
    'swarm.modeAll': 'Tất cả đang bật',
    'swarm.statModeOff': 'Tắt',
    'swarm.statModeSelected': 'Đã chọn',
    'swarm.statModeAll': 'Tất cả',
    'swarm.defaultWorkerTitle': 'Mô hình worker Swarm mặc định',
    'swarm.inheritCoordinator': 'Kế thừa điều phối viên (tắt)',
    'swarm.unavailableOption': '{model} (không khả dụng)',
    'swarm.defaultWorkerInfo': 'Khi đặt, các lời gọi swarm{action:"add"} không chỉ định mô hình sẽ dùng mô hình tùy chỉnh đang bật này; lựa chọn mô hình tường minh luôn được giữ nguyên',
    'swarm.clearToInherit': 'Xóa để kế thừa',
    'swarm.offNote': 'Các mô hình tùy chỉnh không được thêm vào gợi ý Swarm của upstream.',
    'swarm.allNote': 'Tất cả mô hình tùy chỉnh đang bật có định danh đã xác minh ({count}) sẽ được gợi ý khi upstream cung cấp native-swarm-suggested-models.',
    'swarm.selectedEmptyNote': 'Chưa chọn mô hình nào. Lưu khi danh sách Mô hình đã chọn rỗng sẽ tự đưa Gợi ý tùy chỉnh về Tắt.',
    'swarm.tagMissing': 'không thấy',
    'swarm.tagDuplicate': 'trùng',
    'swarm.tagDisabled': 'đã tắt',
    'swarm.tagUnavailable': 'không khả dụng',
    'swarm.chipStatus': '{display} · {status}',
    'swarm.removeChipAria': 'Xóa {model} khỏi gợi ý Swarm',
    'swarm.allToSelectedLimitError': 'Không thể chuyển từ Tất cả đang bật sang Mô hình đã chọn khi có hơn 64 mô hình đang bật (giới hạn 64).',
    'swarm.allToSelectedDuplicateError': 'Không thể chuyển từ Tất cả đang bật sang Mô hình đã chọn khi vẫn còn tên mô hình trùng lặp.',
    // Google Fleet & Accounts
    'fleet.sectionAria': 'Đội tài khoản Google và hạn mức',
    'fleet.accountVerifiedNoQuota': 'Đã xác thực tài khoản. Chưa kiểm tra sinh chữ.',
    'fleet.accountVerifiedHeader': 'Đã xác thực tài khoản{identity}.',
    'fleet.noQuotaBuckets': 'Không có nhóm hạn mức nào được báo cáo.',
    'fleet.quotaFallbackLabel': 'Hạn mức',
    'fleet.pctRemaining': 'Còn {pct}%',
    'fleet.remainingUnknown': 'chưa rõ phần còn lại',
    'fleet.extraBuckets': ' (+{count} mục nữa)',
    'fleet.bucketListLine': '{items}{extra}.',
    'fleet.quotaRemainingScalar': 'Hạn mức còn lại: {remaining}.',
    'fleet.generationNotTested': 'Chưa kiểm tra sinh chữ.',
    'fleet.poolStatusRetrieved': 'Đã lấy trạng thái pool Google.',
    'fleet.poolStatusEmpty': 'Trạng thái pool Google: chưa theo dõi tài khoản hoạt động nào.',
    'fleet.accountUnknown': 'Tài khoản: không rõ',
    'fleet.accountFallbackName': 'Tài khoản',
    'fleet.statusReady': 'sẵn sàng',
    'fleet.inFlightCount': '{count} đang chạy',
    'fleet.requestsOk': '{ok}/{requests} thành công',
    'fleet.quotaExhausted': 'hết hạn mức',
    'fleet.poolStatusHeaderOne': 'Trạng thái pool Google ({count} tài khoản):',
    'fleet.poolStatusHeaderMany': 'Trạng thái pool Google ({count} tài khoản):',
    'fleet.googleAccountsSummary': 'Tài khoản Google',
    'fleet.googleAccountsDesc': 'Thêm tối đa 50 tài khoản bạn sở hữu bằng đăng nhập Antigravity, Desktop OAuth client riêng hoặc tệp thông tin xác thực. Lưu mô hình để giữ thay đổi. Bí mật cũ vẫn được che. Chuẩn bị tài khoản sẽ kiểm tra dự án Cloud Code và có thể kích hoạt gói miễn phí khả dụng.',
    'fleet.needIdAndToken': 'Tài khoản cần có ID và refresh token hoặc access token.',
    'fleet.refreshNeedsClientId': 'Cần OAuth client ID khi dùng refresh token.',
    'fleet.max50Accounts': 'Mỗi mô hình chỉ chứa tối đa 50 tài khoản Google.',
    'fleet.editAccountTitle': 'Sửa tài khoản',
    'fleet.addAccountCredsTitle': 'Thêm thông tin xác thực tài khoản',
    'fleet.accountId': 'ID tài khoản',
    'fleet.label': 'Nhãn',
    'fleet.oauthClientId': 'Desktop OAuth client ID',
    'fleet.oauthClientSecret': 'OAuth client secret (nếu yêu cầu)',
    'fleet.refreshToken': 'Refresh token',
    'fleet.accessToken': 'Access token (tùy chọn khi có refresh token)',
    'fleet.accessTokenExpiry': 'Hạn access token (Unix mili-giây)',
    'fleet.cloudProject': 'Dự án Cloud (tùy chọn)',
    'fleet.applyAccount': 'Áp dụng tài khoản',
    'fleet.duplicateAccountId': 'ID tài khoản này đã tồn tại.',
    'fleet.tokenExpiryField': 'Hạn token',
    'fleet.maskedIdChangeError': 'Giữ nguyên ID tài khoản khi đang dùng thông tin xác thực đã che.',
    'fleet.accountUpdatedStatus': 'Đã cập nhật tài khoản. Lưu mô hình để giữ thay đổi này.',
    'fleet.cancelAccountEdit': 'Hủy sửa tài khoản',
    'fleet.noGoogleAccounts': 'Chưa cấu hình tài khoản Google nào.',
    'fleet.removeAccount': 'Xóa tài khoản',
    'fleet.accountRemovedStatus': 'Đã xóa tài khoản. Lưu mô hình để giữ thay đổi này.',
    'fleet.editAccount': 'Sửa tài khoản',
    'fleet.enableAccount': 'Bật tài khoản',
    'fleet.disableAccount': 'Tắt tài khoản',
    'fleet.accountDisabledStatus': 'Đã tắt tài khoản. Lưu mô hình để giữ thay đổi này.',
    'fleet.accountEnabledStatus': 'Đã bật tài khoản. Lưu mô hình để giữ thay đổi này.',
    'fleet.testAccount': 'Kiểm tra tài khoản',
    'fleet.checkingAccountStatus': 'Đang kiểm tra quyền truy cập và hạn mức tài khoản…',
    'fleet.prepareAccount': 'Chuẩn bị tài khoản',
    'fleet.operationInProgress': 'Chờ thao tác tài khoản Google hiện tại hoàn tất hoặc hủy bỏ.',
    'fleet.preparingAccountStatus': 'Đang chuẩn bị quyền truy cập tài khoản và dự án Cloud Code…',
    'fleet.prepareWrongAccount': 'Kết quả chuẩn bị tài khoản không khớp tài khoản đã chọn.',
    'fleet.accountPreparedStatus': 'Đã chuẩn bị tài khoản. Lưu mô hình để giữ dự án. Chưa kiểm tra sinh chữ.',
    'fleet.addAccount': 'Thêm tài khoản',
    'fleet.poolStatusBtn': 'Trạng thái pool',
    'fleet.signInSummary': 'Đăng nhập bằng Google',
    'fleet.signInMethod': 'Phương thức đăng nhập',
    'fleet.authMethodAntigravity': 'Tài khoản Antigravity',
    'fleet.authMethodCustom': 'Desktop OAuth client riêng',
    'fleet.accountLabel': 'Nhãn tài khoản',
    'fleet.loginHelpAntigravity': 'Đăng nhập qua trình duyệt bằng OAuth client của ứng dụng Antigravity đã cài. Thao tác này chuẩn bị dự án Cloud Code và có thể kích hoạt gói miễn phí khả dụng. Cần nhận diện được bản cài Antigravity. Lặp lại cho từng tài khoản rồi lưu mô hình. Phải kiểm tra sinh chữ riêng.',
    'fleet.loginHelpCustom': 'Nhập Desktop OAuth client từ dự án Google Cloud của bạn. Dự án và tài khoản phải có quyền truy cập dịch vụ Cloud Code đã cấu hình. Lặp lại Đăng nhập bằng Google cho từng tài khoản rồi lưu mô hình.',
    'fleet.enterClientId': 'Nhập Desktop OAuth client ID của bạn.',
    'fleet.browserLoginAntigravity': 'Hoàn tất xác nhận trên trình duyệt rồi chờ chuẩn bị tài khoản. Phiên đăng nhập hết hạn sau hai phút.',
    'fleet.browserLoginCustom': 'Hoàn tất xác nhận trên trình duyệt. Phiên đăng nhập hết hạn sau hai phút.',
    'fleet.loginNoAccount': 'Đăng nhập Google không trả về tài khoản nào.',
    'fleet.loginAuthorizedStatus': 'Đã ủy quyền tài khoản. Lưu mô hình trong vòng 10 phút để giữ lại; nếu quá hạn hãy đăng nhập lại. Dùng Kiểm tra tài khoản để xem quyền và hạn mức, rồi Thử sinh chữ để xác minh phản hồi mô hình.',
    'fleet.cancelLogin': 'Hủy đăng nhập Google',
    'fleet.loginCancelled': 'Đã hủy đăng nhập Google.',
    'fleet.importCredsSummary': 'Nhập thông tin xác thực tài khoản',
    'fleet.importCredsDesc': 'Nhập JSON authorized_user của riêng bạn, một đối tượng tài khoản hoặc một mảng tài khoản. Việc nhập không mở trình duyệt hay gửi yêu cầu mạng.',
    'fleet.accountJson': 'JSON tài khoản',
    'fleet.credentialJsonFile': 'Tệp JSON thông tin xác thực',
    'fleet.accountFileTooLarge': 'Tệp tài khoản phải nhỏ hơn 512 KB.',
    'fleet.readCredFileError': 'Không thể đọc tệp thông tin xác thực.',
    'fleet.importAccountsBtn': 'Nhập tài khoản',
    'fleet.invalidJsonCreds': 'Thông tin xác thực tài khoản phải là JSON hợp lệ.',
    'fleet.importRangeError': 'Nhập từ 1 đến 50 tài khoản.',
    'fleet.accountMustBeObject': 'Mỗi tài khoản phải là một đối tượng JSON.',
    'fleet.accountFieldString': 'Trường tài khoản "{field}" phải là chuỗi.',
    'fleet.accountIdString': 'ID tài khoản phải là chuỗi không rỗng.',
    'fleet.expiryWholeNumber': 'Hạn token tài khoản phải là số nguyên dương theo mili-giây.',
    'fleet.importedAccountDefaultLabel': 'Tài khoản đã nhập',
    'fleet.importedNeedToken': 'Tài khoản nhập vào phải có refresh token hoặc access token.',
    'fleet.importedRefreshNeedsClient': 'Refresh token nhập vào bắt buộc phải có OAuth client ID tương ứng.',
    'fleet.importedAccountsOne': 'Đã nhập {count} tài khoản. Lưu mô hình để mã hóa và giữ lại.',
    'fleet.importedAccountsMany': 'Đã nhập {count} tài khoản. Lưu mô hình để mã hóa và giữ lại.',
    'fleet.waitAccountChange': 'Vui lòng chờ thay đổi tài khoản hiện tại hoàn tất.',
    'fleet.reconnectTitle': 'Kết nối lại tài khoản Google',
    'fleet.addGoogleAccountTitle': 'Thêm tài khoản Google',
    'fleet.browserSignInSaveTo': 'Hoàn tất đăng nhập Google trên trình duyệt. Tài khoản sẽ được lưu vào {model}.',
    'fleet.waitingSignIn': 'Đang chờ đăng nhập Google…',
    'fleet.googleNoAccount': 'Google không trả về tài khoản nào.',
    'fleet.accountReconnectedNotice': 'Đã kết nối lại tài khoản Google.',
    'fleet.accountAddedNotice': 'Đã thêm tài khoản Google.',
    'fleet.connectError': 'Không thể kết nối tài khoản Google.',
    'fleet.removeGoogleAccountTitle': 'Xóa tài khoản Google',
    'fleet.removeGoogleAccountConfirm': 'Xóa {account} khỏi {model}? Mô hình này sẽ bị tắt nếu không còn tài khoản nào đang bật. Các pool mô hình khác và đăng nhập IDE của bạn vẫn được giữ nguyên.',
    'fleet.poolAutoDisabledModel': '{model} đã bị tắt vì không còn tài khoản Google nào đang bật.',
    'fleet.accountRemovedPoolNotice': 'Đã xóa tài khoản Google khỏi pool.',
    'fleet.accountChangeFailed': 'Thay đổi tài khoản thất bại.',
    'fleet.configUpdatedNotice': 'Đã cập nhật cấu hình tài khoản Google.',
    'fleet.poolAutoDisabled': 'Pool mô hình Google đã bị tắt vì không còn tài khoản nào đang bật.',
    'fleet.editAccountLabelTitle': 'Sửa nhãn tài khoản',
    'fleet.editAccountLabelDesc': 'Cập nhật nhãn cho {identity}. Dùng trình sửa tài khoản của từng pool mô hình để đổi thông tin xác thực hoặc dự án.',
    'fleet.saveAccountLabel': 'Lưu nhãn tài khoản',
    'fleet.labelUpdatedNotice': 'Đã cập nhật nhãn tài khoản Google.',
    'fleet.removeFromFleetTitle': 'Xóa tài khoản khỏi đội tài khoản',
    'fleet.removeFromFleetConfirmOne': 'Xóa {identity} khỏi {count} pool mô hình đã gán?',
    'fleet.removeFromFleetConfirmMany': 'Xóa {identity} khỏi {count} pool mô hình đã gán?',
    'fleet.removeFromFleetNote': 'Định nghĩa mô hình và các tài khoản khác vẫn được giữ nguyên. Pool không còn tài khoản bật sẽ bị tắt.',
    'fleet.removeFromAllPools': 'Xóa khỏi mọi pool',
    'fleet.removedFleetPoolDisabled': 'Đã xóa tài khoản Google; một pool mô hình không còn tài khoản bật đã bị tắt.',
    'fleet.removedFleetNotice': 'Đã xóa tài khoản Google khỏi đội tài khoản.',
    'fleet.resetDue': 'Đã đến hạn đặt lại · làm mới hạn mức',
    'fleet.resetsInDays': 'Đặt lại sau {days} ngày {hours} giờ',
    'fleet.resetsInHours': 'Đặt lại sau {hours} giờ {minutes} phút',
    'fleet.resetsInMinutes': 'Đặt lại sau {minutes} phút',
    'fleet.loadingQuota': 'Đang tải hạn mức…',
    'fleet.noBuckets': 'Không có hạn mức — Google không trả về nhóm nào.',
    'fleet.reportedQuota': 'Hạn mức được báo cáo',
    'fleet.bucketWeekly': 'Giới hạn tuần',
    'fleet.bucketFiveHour': 'Giới hạn 5 giờ',
    'fleet.bucketDaily': 'Giới hạn ngày',
    'fleet.remainingQuotaUnknown': 'Chưa rõ hạn mức còn lại',
    'fleet.progressLabelWithGroup': '{group} {bucket}',
    'fleet.progressAria': 'Hạn mức còn lại của {label}',
    'fleet.quotaCheckError': 'Không thể kiểm tra hạn mức.',
    'fleet.headerCountOne': 'Đội tài khoản Google · {count} tài khoản',
    'fleet.headerCountMany': 'Đội tài khoản Google · {count} tài khoản',
    'fleet.poolSelectAria': 'Pool cho tài khoản Google mới',
    'fleet.refreshingQuotas': 'Đang làm mới hạn mức…',
    'fleet.refreshQuotas': 'Làm mới hạn mức',
    'fleet.nativeFailover': 'Dự phòng yêu cầu Google gốc',
    'fleet.somePoolsEnabled': 'Một số pool đang bật',
    'fleet.fallbackChangedNotice': 'Dự phòng yêu cầu Google gốc đã {state}.',
    'fleet.fallbackStateEnabled': 'bật',
    'fleet.fallbackStateDisabled': 'tắt',
    'fleet.fleetHelpDesc': 'Mỗi pool mô hình giữ thông tin xác thực, dự án và hạn mức báo cáo riêng. Tài khoản ưu tiên được dùng khi đủ điều kiện; hạn mức chưa rõ không được tính là số dư khả dụng.',
    'fleet.tableAria': 'Đội tài khoản Google',
    'fleet.memberCountOne': '{count} pool mô hình',
    'fleet.memberCountMany': '{count} pool mô hình',
    'fleet.partiallyEnabled': 'Bật một phần',
    'fleet.removeFromFleet': 'Xóa khỏi đội tài khoản',
    'fleet.accountDisabledNotice': 'Đã tắt tài khoản Google.',
    'fleet.accountEnabledNotice': 'Đã bật tài khoản Google.',
    'fleet.editLabel': 'Sửa nhãn',
    'fleet.poolAria': '{model} tài khoản {id}',
    'fleet.poolAccountMeta': 'Tài khoản: {id}',
    'fleet.poolProjectMeta': 'Dự án: {project}',
    'fleet.preferred': 'Ưu tiên',
    'fleet.automatic': 'Tự động',
    'fleet.usePreferred': 'Đặt làm ưu tiên',
    'fleet.selectionResetAuto': 'Đã đặt lại chọn tài khoản Google về tự động.',
    'fleet.preferredUpdated': 'Đã cập nhật tài khoản Google ưu tiên.',
    'fleet.remove': 'Gỡ',
    'fleet.reconnect': 'Kết nối lại',
    'fleet.checkingPoolQuotas': 'Đang kiểm tra hạn mức từng pool mô hình…',
};
  },
  './i18n': function (exports, module) {
Object.defineProperty(exports, "__esModule", { value: true });
exports.UiError = void 0;
exports.isUiError = isUiError;
exports.normalizeUiLanguage = normalizeUiLanguage;
exports.resolveUiLocale = resolveUiLocale;
exports.getUiLocale = getUiLocale;
exports.getUiLanguagePreference = getUiLanguagePreference;
exports.uiNumber = uiNumber;
exports.isUiMessage = isUiMessage;
exports.message = message;
exports.formatUiMessage = formatUiMessage;
exports.bindUiText = bindUiText;
exports.setUiElementText = setUiElementText;
exports.getBoundElementText = getBoundElementText;
exports.bindUiAttribute = bindUiAttribute;
exports.clearUiAttributeBinding = clearUiAttributeBinding;
exports.registerTooltipBinding = registerTooltipBinding;
exports.registerTooltipSyncHandler = registerTooltipSyncHandler;
exports.bindUiTimestamp = bindUiTimestamp;
exports.protectUiRoot = protectUiRoot;
exports.initUiLocale = initUiLocale;
exports.setUiLanguagePreference = setUiLanguagePreference;
exports.disposeUiLocale = disposeUiLocale;
/** Renderer-side CustGrav locale resolution, message formatting, and weak DOM bindings. */
const ui_messages_1 = __load("./ui-messages");
class UiError extends Error {
    constructor(uiMessage) {
        super(formatUiMessage(uiMessage));
        this.name = 'UiError';
        this.uiMessage = uiMessage;
        Object.setPrototypeOf(this, UiError.prototype);
    }
}
exports.UiError = UiError;
function isUiError(error) {
    return (error instanceof UiError ||
        Boolean(error &&
            typeof error === 'object' &&
            'uiMessage' in error &&
            isUiMessage(error.uiMessage)));
}
const BOUND_MARKER_ATTR = 'data-agy-i18n-bound';
const ROOT_MARKER_ATTR = 'data-agy-i18n-root';
const textBindings = new WeakMap();
const attrBindings = new WeakMap();
const tooltipBindings = new WeakMap();
const timestampBindings = new WeakMap();
const pendingParentlessTextRefs = new Set();
let currentPref = 'auto';
let currentLocale = 'en';
let disposed = false;
let langObserver;
let languageChangeBound = false;
let pageHideBound = false;
let tooltipSyncHandler;
function readHtmlLang() {
    try {
        if (typeof document === 'undefined' || !document?.documentElement)
            return '';
        return document.documentElement.getAttribute?.('lang') || document.documentElement.lang || '';
    }
    catch {
        return '';
    }
}
function readNavigatorLang() {
    try {
        if (typeof navigator === 'undefined')
            return '';
        return typeof navigator.language === 'string' ? navigator.language : '';
    }
    catch {
        return '';
    }
}
function parseValidPrimaryLang(raw) {
    if (typeof raw !== 'string')
        return null;
    const trimmed = raw.trim();
    if (!trimmed)
        return null;
    if (!/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i.test(trimmed))
        return null;
    const primary = trimmed.split('-', 1)[0].toLowerCase();
    if (primary === 'und')
        return null;
    if (typeof Intl !== 'undefined' && typeof Intl.getCanonicalLocales === 'function') {
        try {
            const canonical = Intl.getCanonicalLocales(trimmed);
            if (!canonical.length)
                return null;
        }
        catch {
            return null;
        }
    }
    return primary;
}
function normalizeUiLanguage(value) {
    if (value === 'vi' || value === 'en' || value === 'auto')
        return value;
    return 'auto';
}
function resolveUiLocale(pref, htmlLang, navigatorLang) {
    if (pref === 'vi')
        return 'vi';
    if (pref === 'en')
        return 'en';
    const primary = parseValidPrimaryLang(htmlLang) ?? parseValidPrimaryLang(navigatorLang);
    return primary === 'vi' ? 'vi' : 'en';
}
function getUiLocale() {
    return currentLocale;
}
function getUiLanguagePreference() {
    return currentPref;
}
function uiNumber(value) {
    return { number: value };
}
function formatLocaleNumber(value) {
    const bcp = currentLocale === 'vi' ? 'vi-VN' : 'en-US';
    try {
        return value.toLocaleString(bcp);
    }
    catch {
        return String(value);
    }
}
function isUiMessage(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const candidate = value;
    return typeof candidate.key === 'string' && Object.prototype.hasOwnProperty.call(ui_messages_1.enMessages, candidate.key);
}
function message(key, args) {
    return args ? { key, args } : { key };
}
function formatUiMessage(value) {
    if (typeof value === 'string')
        return value;
    const dict = currentLocale === 'vi' ? ui_messages_1.viMessages : ui_messages_1.enMessages;
    const template = Object.prototype.hasOwnProperty.call(dict, value.key)
        ? dict[value.key]
        : Object.prototype.hasOwnProperty.call(ui_messages_1.enMessages, value.key)
            ? ui_messages_1.enMessages[value.key]
            : undefined;
    if (typeof template !== 'string')
        return String(value.key);
    const args = value.args;
    if (!args)
        return template;
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token) => {
        if (!Object.prototype.hasOwnProperty.call(args, token))
            return match;
        const rawArg = args[token];
        if (rawArg === undefined || rawArg === null)
            return '';
        if (isUiMessage(rawArg))
            return formatUiMessage(rawArg);
        if (typeof rawArg === 'object' && 'number' in rawArg && typeof rawArg.number === 'number') {
            return formatLocaleNumber(rawArg.number);
        }
        return String(rawArg);
    });
}
function formatTimestampValue(timeMs, mode) {
    const bcp = currentLocale === 'vi' ? 'vi-VN' : 'en-US';
    try {
        const date = new Date(timeMs);
        return mode === 'time' ? date.toLocaleTimeString(bcp) : date.toLocaleString(bcp);
    }
    catch {
        return new Date(timeMs).toISOString();
    }
}
function hasAnyBoundData(el) {
    if (attrBindings.has(el) || tooltipBindings.has(el) || timestampBindings.has(el))
        return true;
    for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === 3 && textBindings.has(child))
            return true;
    }
    return false;
}
function syncBoundMarker(el) {
    if (!el)
        return;
    if (hasAnyBoundData(el)) {
        if (el.getAttribute(BOUND_MARKER_ATTR) !== '1')
            el.setAttribute(BOUND_MARKER_ATTR, '1');
    }
    else if (el.hasAttribute(BOUND_MARKER_ATTR)) {
        el.removeAttribute(BOUND_MARKER_ATTR);
    }
}
function bindUiText(node, value) {
    const formatted = formatUiMessage(value);
    if (node.data !== formatted)
        node.data = formatted;
    if (typeof value === 'string') {
        textBindings.delete(node);
        syncBoundMarker(node.parentElement);
        return;
    }
    textBindings.set(node, value);
    if (node.parentElement) {
        syncBoundMarker(node.parentElement);
    }
    else if (typeof WeakRef === 'function') {
        pendingParentlessTextRefs.add(new WeakRef(node));
    }
}
function applyUiElementText(el, value, preserveTimestamp) {
    if (!preserveTimestamp) {
        const existingTs = timestampBindings.get(el);
        if (existingTs && !existingTs.attr) {
            timestampBindings.delete(el);
        }
    }
    const formatted = formatUiMessage(value);
    let targetText;
    const extraTextNodes = [];
    for (const child of Array.from(el.childNodes)) {
        if (child.nodeType !== 3)
            continue;
        if (!targetText)
            targetText = child;
        else
            extraTextNodes.push(child);
    }
    for (const extra of extraTextNodes) {
        textBindings.delete(extra);
        extra.remove();
    }
    if (!targetText) {
        if (typeof value === 'string' && formatted === '') {
            syncBoundMarker(el);
            return;
        }
        targetText = el.ownerDocument.createTextNode('');
        el.append(targetText);
    }
    bindUiText(targetText, value);
}
function setUiElementText(el, value) {
    applyUiElementText(el, value, false);
}
function getBoundElementText(el) {
    for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === 3) {
            const bound = textBindings.get(child);
            if (bound)
                return bound;
        }
    }
    return el.textContent || undefined;
}
function setAttrEntry(entry, attribute, msg) {
    switch (attribute) {
        case 'aria-label':
            entry.ariaLabel = msg;
            break;
        case 'placeholder':
            entry.placeholder = msg;
            break;
        case 'title':
            entry.title = msg;
            break;
    }
    return Boolean(entry.ariaLabel || entry.placeholder || entry.title);
}
function bindUiAttribute(node, attribute, value) {
    if (attribute === 'title' && timestampBindings.get(node)?.attr === 'title') {
        timestampBindings.delete(node);
    }
    const formatted = formatUiMessage(value);
    if (node.getAttribute(attribute) !== formatted) {
        node.setAttribute(attribute, formatted);
    }
    if (typeof value === 'string') {
        const existing = attrBindings.get(node);
        if (existing && !setAttrEntry(existing, attribute, undefined)) {
            attrBindings.delete(node);
        }
        syncBoundMarker(node);
        return;
    }
    const entry = attrBindings.get(node) || {};
    setAttrEntry(entry, attribute, value);
    attrBindings.set(node, entry);
    syncBoundMarker(node);
}
function clearUiAttributeBinding(node, attribute) {
    if (attribute === 'title' && timestampBindings.get(node)?.attr === 'title') {
        timestampBindings.delete(node);
    }
    const existing = attrBindings.get(node);
    if (!existing)
        return;
    if (!setAttrEntry(existing, attribute, undefined)) {
        attrBindings.delete(node);
    }
    syncBoundMarker(node);
}
function registerTooltipBinding(node, value) {
    if (typeof value === 'string') {
        tooltipBindings.delete(node);
        syncBoundMarker(node);
        return;
    }
    tooltipBindings.set(node, value);
    syncBoundMarker(node);
}
function registerTooltipSyncHandler(handler) {
    tooltipSyncHandler = handler;
}
function bindUiTimestamp(node, timeMs, mode, attr) {
    const formatted = formatTimestampValue(timeMs, mode);
    if (attr === 'title') {
        const existingAttr = attrBindings.get(node);
        if (existingAttr && !setAttrEntry(existingAttr, 'title', undefined)) {
            attrBindings.delete(node);
        }
        if (node.getAttribute('title') !== formatted)
            node.setAttribute('title', formatted);
    }
    else {
        applyUiElementText(node, formatted, true);
    }
    timestampBindings.set(node, { timeMs, mode, attr });
    syncBoundMarker(node);
}
function protectUiRoot(node) {
    try {
        node.translate = false;
        node.setAttribute('translate', 'no');
        node.setAttribute('lang', currentLocale);
        node.setAttribute(ROOT_MARKER_ATTR, '1');
    }
    catch {
        /* ignore in minimal DOM shims */
    }
}
function refreshUiBindings() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function')
        return;
    for (const ref of Array.from(pendingParentlessTextRefs)) {
        const textNode = ref.deref();
        if (!textNode || !textBindings.has(textNode)) {
            pendingParentlessTextRefs.delete(ref);
            continue;
        }
        if (textNode.parentElement) {
            syncBoundMarker(textNode.parentElement);
            pendingParentlessTextRefs.delete(ref);
        }
        else if (textNode.isConnected) {
            const msg = textBindings.get(textNode);
            if (msg) {
                const next = formatUiMessage(msg);
                if (textNode.data !== next)
                    textNode.data = next;
            }
        }
    }
    for (const root of Array.from(document.querySelectorAll(`[${ROOT_MARKER_ATTR}]`))) {
        if (!root.isConnected)
            continue;
        if (root.getAttribute('lang') !== currentLocale) {
            root.setAttribute('lang', currentLocale);
        }
        if (root.getAttribute('translate') !== 'no') {
            root.translate = false;
            root.setAttribute('translate', 'no');
        }
    }
    for (const el of Array.from(document.querySelectorAll(`[${BOUND_MARKER_ATTR}]`))) {
        if (!el.isConnected)
            continue;
        for (const child of Array.from(el.childNodes)) {
            if (child.nodeType !== 3)
                continue;
            const msg = textBindings.get(child);
            if (!msg)
                continue;
            const next = formatUiMessage(msg);
            if (child.data !== next)
                child.data = next;
        }
        const attrs = attrBindings.get(el);
        if (attrs) {
            if (attrs.ariaLabel) {
                const next = formatUiMessage(attrs.ariaLabel);
                if (el.getAttribute('aria-label') !== next)
                    el.setAttribute('aria-label', next);
            }
            if (attrs.placeholder) {
                const next = formatUiMessage(attrs.placeholder);
                if (el.getAttribute('placeholder') !== next)
                    el.setAttribute('placeholder', next);
            }
            if (attrs.title) {
                const next = formatUiMessage(attrs.title);
                if (el.getAttribute('title') !== next)
                    el.setAttribute('title', next);
            }
        }
        const tipMsg = tooltipBindings.get(el);
        if (tipMsg) {
            const next = formatUiMessage(tipMsg);
            if (el.dataset.agyTooltip !== next)
                el.dataset.agyTooltip = next;
            if (el.getAttribute('aria-description') !== next)
                el.setAttribute('aria-description', next);
        }
        const ts = timestampBindings.get(el);
        if (ts) {
            const next = formatTimestampValue(ts.timeMs, ts.mode);
            if (ts.attr === 'title') {
                if (el.getAttribute('title') !== next)
                    el.setAttribute('title', next);
            }
            else {
                applyUiElementText(el, next, true);
            }
        }
        syncBoundMarker(el);
    }
    tooltipSyncHandler?.(currentLocale);
}
function applyAutoLocaleFromEnvironment() {
    if (disposed || currentPref !== 'auto')
        return;
    const nextLocale = resolveUiLocale('auto', readHtmlLang(), readNavigatorLang());
    if (nextLocale !== currentLocale) {
        currentLocale = nextLocale;
        refreshUiBindings();
    }
}
function onWindowLanguageChange() {
    applyAutoLocaleFromEnvironment();
}
function detachAutoLocaleWatchers() {
    if (langObserver) {
        langObserver.disconnect();
        langObserver = undefined;
    }
    if (languageChangeBound && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('languagechange', onWindowLanguageChange);
    }
    languageChangeBound = false;
}
function syncAutoLocaleWatchers() {
    if (disposed || currentPref !== 'auto') {
        detachAutoLocaleWatchers();
        return;
    }
    if (!langObserver &&
        typeof MutationObserver === 'function' &&
        typeof document !== 'undefined' &&
        document?.documentElement) {
        langObserver = new MutationObserver(() => {
            applyAutoLocaleFromEnvironment();
        });
        langObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['lang'],
        });
    }
    if (!languageChangeBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('languagechange', onWindowLanguageChange);
        languageChangeBound = true;
    }
}
function onPageHide() {
    disposeUiLocale();
}
function ensurePageHideCleanup() {
    if (pageHideBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function')
        return;
    pageHideBound = true;
    window.addEventListener('pagehide', onPageHide, { once: true });
}
function initUiLocale(pref) {
    disposed = false;
    currentPref = normalizeUiLanguage(pref);
    currentLocale = resolveUiLocale(currentPref, readHtmlLang(), readNavigatorLang());
    syncAutoLocaleWatchers();
    ensurePageHideCleanup();
    refreshUiBindings();
}
function setUiLanguagePreference(pref) {
    if (disposed)
        return;
    currentPref = normalizeUiLanguage(pref);
    const nextLocale = resolveUiLocale(currentPref, readHtmlLang(), readNavigatorLang());
    syncAutoLocaleWatchers();
    if (nextLocale !== currentLocale) {
        currentLocale = nextLocale;
        refreshUiBindings();
    }
}
function disposeUiLocale() {
    disposed = true;
    detachAutoLocaleWatchers();
    pendingParentlessTextRefs.clear();
    if (pageHideBound && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('pagehide', onPageHide);
    }
    pageHideBound = false;
}
  },
  './theme-and-dom': function (exports, module) {
Object.defineProperty(exports, "__esModule", { value: true });
exports.NATIVE_REFRESH_PATH = exports.NATIVE_SEARCH_PATH = exports.NATIVE_CHEVRON_RIGHT_PATH = exports.DEFAULT_UPDATE_CMD = exports.DEFAULT_UPSTREAM_REPO = void 0;
exports.formatProviderDisplayName = formatProviderDisplayName;
exports.sanitizeUpdateCommand = sanitizeUpdateCommand;
exports.readUiPrefs = readUiPrefs;
exports.writeUiPrefs = writeUiPrefs;
exports.syncConfigToolsVisibility = syncConfigToolsVisibility;
exports.nativeSwitchRow = nativeSwitchRow;
exports.isMaskedSecret = isMaskedSecret;
exports.resolveModelApiFormat = resolveModelApiFormat;
exports.isOpenRouterModel = isOpenRouterModel;
exports.reasoningEffortMessage = reasoningEffortMessage;
exports.reasoningEffortLabel = reasoningEffortLabel;
exports.reasoningEffortLevels = reasoningEffortLevels;
exports.reasoningUiOptions = reasoningUiOptions;
exports.reasoningOptions = reasoningOptions;
exports.savedEffortMessage = savedEffortMessage;
exports.savedEffortLabel = savedEffortLabel;
exports.renderReasoningLabel = renderReasoningLabel;
exports.createCustomModelIconSvg = createCustomModelIconSvg;
exports.createCustomModelIconWrap = createCustomModelIconWrap;
exports.mountCustomRowIcon = mountCustomRowIcon;
exports.createNativeSvg = createNativeSvg;
exports.hasNativeAntigravityTheme = hasNativeAntigravityTheme;
exports.isNativeMenuRowSelected = isNativeMenuRowSelected;
exports.isOwnedByMenu = isOwnedByMenu;
exports.findNativeEffortRow = findNativeEffortRow;
exports.cloneNativeSvg = cloneNativeSvg;
exports.createChevronIcon = createChevronIcon;
exports.createCheckIcon = createCheckIcon;
exports.findFirstTextLeafBefore = findFirstTextLeafBefore;
exports.sampleNativeMutedEffortStyle = sampleNativeMutedEffortStyle;
exports.readTextExcluding = readTextExcluding;
exports.rowOriginalText = rowOriginalText;
exports.sampleNativeMenuTokens = sampleNativeMenuTokens;
exports.createInfoIcon = createInfoIcon;
exports.projectPickerModel = projectPickerModel;
exports.readPickerModelCache = readPickerModelCache;
exports.writePickerModelCache = writePickerModelCache;
exports.syncPickerCache = syncPickerCache;
exports.element = element;
exports.setStatus = setStatus;
exports.statusNode = statusNode;
exports.supportsReasoningEffort = supportsReasoningEffort;
exports.setActionBusyGuard = setActionBusyGuard;
exports.button = button;
exports.field = field;
exports.selectField = selectField;
exports.jsonField = jsonField;
exports.textAreaField = textAreaField;
exports.attachFieldInfo = attachFieldInfo;
exports.createFormSection = createFormSection;
exports.createSegmentedTabs = createSegmentedTabs;
exports.readJson = readJson;
exports.readNumber = readNumber;
exports.validUrl = validUrl;
exports.installStyles = installStyles;
exports.hideUiTooltip = hideUiTooltip;
exports.attachTooltip = attachTooltip;
exports.openModal = openModal;
exports.openConfirmModal = openConfirmModal;
exports.isSettingsContent = isSettingsContent;
exports.findRefreshButton = findRefreshButton;
exports.captureScrollPosition = captureScrollPosition;
/** Native Antigravity theme sampling, SVG icon builders, picker cache, styles, and DOM/modal primitives. */
const types_1 = __load("./types");
const host_dom_labels_1 = __load("./host-dom-labels");
const i18n_1 = __load("./i18n");
function formatProviderDisplayName(provider) {
    const raw = String(provider || 'custom').trim();
    if (!raw)
        return 'Custom Endpoint';
    const known = types_1.PROVIDER_DISPLAY_LABELS[raw.toLowerCase()];
    if (known)
        return known;
    return raw
        .split(/[-_\s]+/)
        .filter(Boolean)
        .map((part) => (/^[A-Z0-9]{2,}$/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
        .join(' ');
}
exports.DEFAULT_UPSTREAM_REPO = 'Thanhh2615/CustGrav';
exports.DEFAULT_UPDATE_CMD = 'git pull --ff-only && npm run build && custgrav up';
const ALLOWED_UPDATE_COMMANDS = new Set([
    exports.DEFAULT_UPDATE_CMD,
    'git pull --ff-only && npm ci --ignore-scripts && npm run build && custgrav up',
    'npm ci --ignore-scripts && npm run build && custgrav up',
    'npm i -g custgrav@latest',
]);
function sanitizeUpdateCommand(raw) {
    if (typeof raw === 'string' && ALLOWED_UPDATE_COMMANDS.has(raw.trim()))
        return raw.trim();
    return exports.DEFAULT_UPDATE_CMD;
}
function isSafeGithubRepoUrl(raw) {
    if (typeof raw !== 'string')
        return false;
    try {
        const parsed = new URL(raw);
        const lowerPath = parsed.pathname.toLowerCase();
        return (parsed.origin === 'https://github.com' &&
            !parsed.username &&
            !parsed.password &&
            (lowerPath === '/thanhh2615/custgrav' || lowerPath.startsWith('/thanhh2615/custgrav/')));
    }
    catch {
        return false;
    }
}
function sanitizeCachedUpdateResult(raw) {
    if (!raw || typeof raw !== 'object')
        return undefined;
    const src = raw;
    if (src.success !== true)
        return undefined;
    const sha = (value, maxLen = 40) => typeof value === 'string' && /^[a-f0-9]{7,40}$/i.test(value.trim()) ? value.trim().slice(0, maxLen) : undefined;
    const text = (value, maxLen) => typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLen) : undefined;
    const latestCommit = sha(src.latestCommit, 12);
    const currentCommit = sha(src.currentCommit, 12);
    if (!latestCommit && !currentCommit)
        return undefined;
    const commits = Array.isArray(src.commits)
        ? src.commits
            .slice(0, 8)
            .map((item) => {
            if (!item || typeof item !== 'object')
                return null;
            const row = item;
            const rowSha = sha(row.sha, 12);
            const rowMsg = text(row.message, 200);
            if (!rowSha || !rowMsg)
                return null;
            const rowDate = text(row.date, 40);
            return { sha: rowSha, message: rowMsg, ...(rowDate ? { date: rowDate } : {}) };
        })
            .filter((item) => item !== null)
        : undefined;
    const autoUpdateMode = src.autoUpdateMode === 'desktop-staged' ||
        src.autoUpdateMode === 'standalone-reload' ||
        src.autoUpdateMode === 'manual'
        ? src.autoUpdateMode
        : undefined;
    return {
        success: true,
        repo: text(src.repo, 80) || 'Thanhh2615/CustGrav',
        branch: text(src.branch, 80) || 'main',
        ...(text(src.currentVersion, 32) ? { currentVersion: text(src.currentVersion, 32) } : {}),
        ...(currentCommit ? { currentCommit } : {}),
        ...(text(src.currentBranch, 80) ? { currentBranch: text(src.currentBranch, 80) } : {}),
        ...(latestCommit ? { latestCommit } : {}),
        ...(sha(src.latestCommitFull, 40) ? { latestCommitFull: sha(src.latestCommitFull, 40) } : {}),
        ...(text(src.latestMessage, 240) ? { latestMessage: text(src.latestMessage, 240) } : {}),
        ...(text(src.latestNotes, 600) ? { latestNotes: text(src.latestNotes, 600) } : {}),
        ...(text(src.latestDate, 40) ? { latestDate: text(src.latestDate, 40) } : {}),
        ...(typeof src.aheadBy === 'number' && Number.isFinite(src.aheadBy) && src.aheadBy >= 0
            ? { aheadBy: Math.floor(src.aheadBy) }
            : {}),
        ...(commits?.length ? { commits } : {}),
        ...(isSafeGithubRepoUrl(src.commitUrl) ? { commitUrl: src.commitUrl } : {}),
        ...(isSafeGithubRepoUrl(src.compareUrl) ? { compareUrl: src.compareUrl } : {}),
        ...(isSafeGithubRepoUrl(src.repoUrl) ? { repoUrl: src.repoUrl } : {}),
        upToDate: src.upToDate === true,
        ...(typeof src.canAutoUpdate === 'boolean' ? { canAutoUpdate: src.canAutoUpdate } : {}),
        ...(autoUpdateMode ? { autoUpdateMode } : {}),
        ...(text(src.autoUpdateReason, 240) ? { autoUpdateReason: text(src.autoUpdateReason, 240) } : {}),
        updateCommand: sanitizeUpdateCommand(src.updateCommand),
    };
}
function readUiPrefs() {
    const defaults = { showConfig: true, showDisabled: true, collapsedGroups: [], language: 'auto' };
    try {
        const raw = window.localStorage?.getItem(types_1.UI_PREFS_KEY);
        if (!raw)
            return defaults;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
            return defaults;
        const prefs = {
            showConfig: typeof parsed.showConfig === 'boolean' ? parsed.showConfig : true,
            showDisabled: typeof parsed.showDisabled === 'boolean' ? parsed.showDisabled : true,
            collapsedGroups: Array.isArray(parsed.collapsedGroups)
                ? parsed.collapsedGroups.filter((value) => typeof value === 'string')
                : [],
            language: (0, i18n_1.normalizeUiLanguage)(parsed.language),
        };
        if (typeof parsed.autoCheckUpdates === 'boolean')
            prefs.autoCheckUpdates = parsed.autoCheckUpdates;
        if (typeof parsed.skippedCommit === 'string' && /^[a-f0-9]{7,40}$/i.test(parsed.skippedCommit.trim())) {
            prefs.skippedCommit = parsed.skippedCommit.trim().slice(0, 7).toLowerCase();
        }
        if (typeof parsed.lastUpdateCheckAt === 'number' && Number.isFinite(parsed.lastUpdateCheckAt)) {
            prefs.lastUpdateCheckAt = parsed.lastUpdateCheckAt;
        }
        const sanitizedResult = sanitizeCachedUpdateResult(parsed.lastUpdateResult);
        if (sanitizedResult)
            prefs.lastUpdateResult = sanitizedResult;
        return prefs;
    }
    catch {
        return defaults;
    }
}
function writeUiPrefs(prefs) {
    try {
        window.localStorage?.setItem(types_1.UI_PREFS_KEY, JSON.stringify(prefs));
    }
    catch {
        /* ignore localStorage quota/privacy errors */
    }
}
function syncConfigToolsVisibility(section, showConfig) {
    section.dataset.configOpen = String(showConfig);
    const panel = document.getElementById('agy-config-tools-panel');
    if (panel)
        panel.hidden = !showConfig;
    for (const node of section.querySelectorAll('.agy-group-actions, .agy-row-secondary')) {
        node.hidden = !showConfig;
    }
}
function nativeSwitchRow(id, labelText, descriptionText, checked, onToggle) {
    const row = element('div', 'agy-control-row');
    row.id = `${id}-row`;
    const copy = element('div', 'agy-control-copy');
    const label = element('span', 'agy-control-label', labelText);
    label.id = `${id}-label`;
    const desc = element('span', 'agy-muted agy-control-desc', descriptionText);
    desc.id = `${id}-desc`;
    copy.append(label, desc);
    const toggle = element('button', 'agy-switch no-focus-ring');
    toggle.id = id;
    toggle.type = 'button';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-checked', String(checked));
    toggle.setAttribute('aria-labelledby', label.id);
    toggle.setAttribute('aria-describedby', desc.id);
    const thumb = element('span', 'agy-switch-thumb');
    thumb.setAttribute('aria-hidden', 'true');
    toggle.append(thumb);
    toggle.addEventListener('click', () => {
        const next = toggle.getAttribute('aria-checked') !== 'true';
        toggle.setAttribute('aria-checked', String(next));
        onToggle(next);
    });
    row.append(copy, toggle);
    return { row, button: toggle, desc };
}
const REASONING_EFFORT_KEYS = ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const EFFORT_MESSAGE_KEYS = new Map([
    ['', 'common.effortDefault'],
    ['none', 'common.effortNone'],
    ['minimal', 'common.effortMinimal'],
    ['low', 'common.effortLow'],
    ['medium', 'common.effortMedium'],
    ['high', 'common.effortHigh'],
    ['xhigh', 'common.effortXhigh'],
    ['max', 'common.effortMax'],
    ['ultra', 'common.effortUltra'],
]);
function isMaskedSecret(value) {
    return typeof value === 'string' && (value === '********' || /^\*{3,}$/.test(value));
}
function resolveModelApiFormat(model, presets) {
    const explicit = typeof model?.apiFormat === 'string' ? model.apiFormat.trim().toLowerCase() : '';
    if (explicit === 'openai' || explicit === 'openai-responses' || explicit === 'anthropic' || explicit === 'google')
        return explicit;
    const provider = typeof model?.provider === 'string' ? model.provider.trim().toLowerCase() : '';
    if (provider === 'openai-responses')
        return 'openai-responses';
    if (types_1.LEGACY_ANTHROPIC_PROVIDERS.has(provider))
        return 'anthropic';
    const presetFormat = presets
        ?.find((p) => p.id === provider)
        ?.apiFormat?.trim()
        .toLowerCase();
    if (presetFormat === 'openai' ||
        presetFormat === 'openai-responses' ||
        presetFormat === 'anthropic' ||
        presetFormat === 'google')
        return presetFormat;
    if (types_1.STATIC_ANTHROPIC_PROVIDERS.has(provider))
        return 'anthropic';
    if (types_1.STATIC_GOOGLE_PROVIDERS.has(provider))
        return 'google';
    return 'openai';
}
function isOpenRouterModel(model) {
    const provider = typeof model?.provider === 'string' ? model.provider.trim().toLowerCase() : '';
    if (provider === 'openrouter')
        return true;
    const url = typeof model?.apiUrl === 'string' ? model.apiUrl.trim() : '';
    return /^https:\/\/openrouter\.ai(?:\/|$)/i.test(url);
}
function reasoningEffortMessage(effort) {
    const value = typeof effort === 'string' ? effort.trim() : '';
    const key = EFFORT_MESSAGE_KEYS.get(value.toLowerCase());
    if (key)
        return (0, i18n_1.message)(key);
    return value || (0, i18n_1.message)('common.effortDefault');
}
function reasoningEffortLabel(effort) {
    return (0, i18n_1.formatUiMessage)(reasoningEffortMessage(effort));
}
function isAdaptiveAnthropicOverlayModel(model, presets) {
    if (!model || resolveModelApiFormat(model, presets) !== 'anthropic')
        return false;
    const rawTarget = ((typeof model.externalModelName === 'string' && model.externalModelName.trim()) ||
        (typeof model.name === 'string' && model.name.trim()) ||
        '')
        .trim()
        .replace(/^models\//i, '');
    if (!rawTarget || types_1.NO_THINK_PREFIX_PATTERN.test(rawTarget))
        return false;
    return types_1.ADAPTIVE_ANTHROPIC_PATTERN.test(rawTarget);
}
function reasoningEffortLevels(model, presets) {
    const declared = Array.isArray(model?.supportedReasoningEfforts) ? model.supportedReasoningEfforts : undefined;
    if (declared?.length) {
        return [...new Set(declared)].filter((value) => typeof value === 'string' && value.length > 0 && EFFORT_MESSAGE_KEYS.has(value));
    }
    const effective = Array.isArray(model?.effectiveReasoningEfforts) ? model.effectiveReasoningEfforts : undefined;
    if (effective?.length) {
        const levels = [...new Set(effective)].filter((value) => typeof value === 'string' && value.length > 0 && EFFORT_MESSAGE_KEYS.has(value));
        for (const saved of [model?.reasoningEffort, model?.defaultReasoningEffort]) {
            if (typeof saved === 'string' && saved && !levels.includes(saved) && EFFORT_MESSAGE_KEYS.has(saved)) {
                levels.push(saved);
            }
        }
        return levels;
    }
    const format = resolveModelApiFormat(model, presets);
    const allowMax = format === 'anthropic' || isOpenRouterModel(model);
    const adaptiveAnthropic = isAdaptiveAnthropicOverlayModel(model, presets);
    return REASONING_EFFORT_KEYS.filter((value) => value &&
        (!adaptiveAnthropic || (value !== 'minimal' && value !== 'xhigh')) &&
        (types_1.STANDARD_DEFAULT_EFFORTS.has(value) ||
            (allowMax && value === 'max') ||
            model?.reasoningEffort === value ||
            model?.defaultReasoningEffort === value));
}
function reasoningUiOptions(model, presets) {
    const declared = Array.isArray(model?.supportedReasoningEfforts) ? model.supportedReasoningEfforts : undefined;
    const levels = reasoningEffortLevels(model, presets);
    return [
        [
            '',
            model?.defaultReasoningEffort
                ? (0, i18n_1.message)('common.effortDefaultWith', { effort: reasoningEffortMessage(model.defaultReasoningEffort) })
                : (0, i18n_1.message)('common.effortProviderDefault'),
        ],
        ...levels.map((value) => [
            value,
            value === 'none' && declared?.length ? (0, i18n_1.message)('common.effortOff') : reasoningEffortMessage(value),
        ]),
    ];
}
function reasoningOptions(model, presets) {
    return reasoningUiOptions(model, presets).map(([value, caption]) => [value, (0, i18n_1.formatUiMessage)(caption)]);
}
function savedEffortMessage(model) {
    const current = model.reasoningEffort || model.defaultReasoningEffort;
    return current === 'none' && model.supportedReasoningEfforts?.length
        ? (0, i18n_1.message)('common.effortOff')
        : reasoningEffortMessage(current);
}
function savedEffortLabel(model) {
    return (0, i18n_1.formatUiMessage)(savedEffortMessage(model));
}
function renderReasoningLabel(value, trigger, model) {
    const effortMsg = savedEffortMessage(model);
    const label = (0, i18n_1.formatUiMessage)(effortMsg);
    if (value.dataset.effortLabel !== label) {
        value.dataset.effortLabel = label;
    }
    (0, i18n_1.setUiElementText)(value, effortMsg);
    if (trigger instanceof HTMLButtonElement) {
        (0, i18n_1.bindUiAttribute)(trigger, 'aria-label', (0, i18n_1.message)('picker.thinkingEffortFor', {
            model: model.displayName || model.name || '',
            effort: effortMsg,
        }));
    }
    else {
        (0, i18n_1.clearUiAttributeBinding)(trigger, 'aria-label');
        trigger.removeAttribute('aria-label');
    }
}
exports.NATIVE_CHEVRON_RIGHT_PATH = 'M517.85-480l-184-184L376-706.15L602.15-480L376-253.85L333.85-296l184-184Z';
exports.NATIVE_SEARCH_PATH = 'M784-120L532-372q-30,24-69,38t-83,14q-109,0-184.5-75.5T120-580t75.5-184.5T380-840t184.5,75.5T640-580q0,44-14,83t-38,69l252,252l-56,56ZM380-400q75,0 127.5-52.5T560-580t-52.5-127.5T380-760t-127.5,52.5T200-580t52.5,127.5T380-400Z';
exports.NATIVE_REFRESH_PATH = 'M480-160q-134,0-227-93t-93-227t93-227t227-93q69,0 132,28.5T720-690v-110h80v280H520v-80h168q-32-56-87.5-88T480-720q-100,0-170,70t-70,170t70,170t170,70q77,0 139-44t87-116h84q-28,106-114,173t-196,67Z';
const NATIVE_CHECK_PATH = 'M382-339.38L727.54-684.92q8.92-8.92 20.88-9.12t21.27,9.12T779-663.54t-9.31,21.38l-362.38,363Q396.46-268.31 382-268.31t-25.31-10.85l-167-167q-8.92-8.92-8.81-21.19t9.42-21.58t21.38-9.31t21.38,9.31L382-339.38Z';
const NATIVE_INFO_PATH = 'M450-290h60V-520H450v230Zm52.92-307.75q9.38-9.29 9.38-23.02t-9.29-23.02T480-653.07t-23.02,9.29t-9.29,23.02t9.38,23.02T480-588.46t22.92-9.29ZM480.07-100q-78.84,0-148.2-29.92T211.18-211.13T129.93-331.76T100-479.93t29.92-148.2t81.21-120.68t120.63-81.25T479.93-860t148.2,29.92t120.68,81.21t81.25,120.63T860-480.07t-29.92,148.2T748.87-211.18T628.24-129.93T480.07-100ZM480-160q134,0 227-93t93-227T707-707T480-800T253-707T160-480t93,227t227,93Zm0-320Z';
let customModelIconSeq = 0;
function createCustomModelIconSvg(size = 14) {
    const ns = 'http://www.w3.org/2000/svg';
    const gradId = `agy-custom-spark-${++customModelIconSeq}`;
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const defs = document.createElementNS(ns, 'defs');
    const grad = document.createElementNS(ns, 'linearGradient');
    grad.setAttribute('id', gradId);
    grad.setAttribute('x1', '3');
    grad.setAttribute('y1', '3');
    grad.setAttribute('x2', '21');
    grad.setAttribute('y2', '21');
    grad.setAttribute('gradientUnits', 'userSpaceOnUse');
    const stop1 = document.createElementNS(ns, 'stop');
    stop1.setAttribute('offset', '0%');
    stop1.setAttribute('stop-color', 'var(--agy-brand-start, #34D399)');
    const stop2 = document.createElementNS(ns, 'stop');
    stop2.setAttribute('offset', '100%');
    stop2.setAttribute('stop-color', 'var(--agy-brand-end, #22D3EE)');
    grad.append(stop1, stop2);
    defs.append(grad);
    svg.append(defs);
    const circles = [
        ['12', '12', '3.2'],
        ['12', '4.2', '2'],
        ['19.8', '12', '2'],
        ['12', '19.8', '2'],
        ['4.2', '12', '2'],
    ];
    for (const [cx, cy, r] of circles) {
        const circle = document.createElementNS(ns, 'circle');
        circle.setAttribute('cx', cx);
        circle.setAttribute('cy', cy);
        circle.setAttribute('r', r);
        circle.setAttribute('fill', `url(#${gradId})`);
        svg.append(circle);
    }
    const connectors = document.createElementNS(ns, 'path');
    connectors.setAttribute('d', 'M12 6.2V8.8M12 15.2V17.8M6.2 12H8.8M15.2 12H17.8');
    connectors.setAttribute('stroke', `url(#${gradId})`);
    connectors.setAttribute('stroke-width', '1.8');
    connectors.setAttribute('stroke-linecap', 'round');
    svg.append(connectors);
    return svg;
}
function createCustomModelIconWrap(extraClass = '') {
    const wrap = element('i', extraClass ? `agy-custom-model-icon ${extraClass}` : 'agy-custom-model-icon');
    wrap.setAttribute('aria-hidden', 'true');
    wrap.append(createCustomModelIconSvg(14));
    return wrap;
}
function mountCustomRowIcon(row) {
    const existing = row.querySelector('.agy-custom-model-icon');
    if (existing) {
        const existingSlot = existing.parentElement?.hasAttribute('data-agy-icon-slot') ? existing.parentElement : null;
        return () => {
            existing.remove();
            delete row.dataset.agyIconOverlay;
            if (existingSlot)
                delete existingSlot.dataset.agyIconSlot;
        };
    }
    const hasNativeLeadingMedia = Array.from(row.querySelectorAll('svg, img')).some((media) => !media.closest('.agy-custom-model-icon, .agy-reasoning-control, .agy-reasoning-panel, [data-agy-effort-accessory], .ml-auto'));
    if (hasNativeLeadingMedia)
        return () => { };
    const firstChild = Array.from(row.children).find((child) => child instanceof HTMLElement &&
        !child.classList.contains('agy-custom-model-icon') &&
        !child.classList.contains('agy-reasoning-control') &&
        !child.classList.contains('agy-reasoning-panel'));
    const isEmptySlot = Boolean(firstChild) &&
        !firstChild.textContent?.trim() &&
        !firstChild.querySelector('svg, img') &&
        !firstChild.classList.contains('ml-auto') &&
        !firstChild.hasAttribute('data-agy-effort-accessory');
    const wrap = createCustomModelIconWrap();
    let mountedSlot = null;
    if (isEmptySlot && firstChild) {
        firstChild.dataset.agyIconSlot = 'true';
        mountedSlot = firstChild;
        firstChild.append(wrap);
    }
    else if (parseFloat(window.getComputedStyle(row).paddingLeft) >= 24) {
        row.dataset.agyIconOverlay = 'true';
        wrap.dataset.overlay = 'true';
        row.prepend(wrap);
    }
    else {
        row.prepend(wrap);
    }
    return () => {
        wrap.remove();
        delete row.dataset.agyIconOverlay;
        if (mountedSlot)
            delete mountedSlot.dataset.agyIconSlot;
    };
}
function createNativeSvg(pathData, size = 14) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 -960 960 960');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathData);
    svg.append(path);
    return svg;
}
function hasNativeAntigravityTheme() {
    const rootStyle = window.getComputedStyle(document.documentElement);
    const bodyStyle = document.body ? window.getComputedStyle(document.body) : null;
    const secondaryFg = rootStyle.getPropertyValue('--secondary-foreground').trim() ||
        bodyStyle?.getPropertyValue('--secondary-foreground').trim() ||
        '';
    const foreground = rootStyle.getPropertyValue('--foreground').trim() || bodyStyle?.getPropertyValue('--foreground').trim() || '';
    return Boolean(secondaryFg && foreground);
}
function isNativeMenuRowSelected(row) {
    if (row.getAttribute('aria-checked') === 'true' || row.hasAttribute('data-checked'))
        return true;
    if (row.classList.contains('text-foreground'))
        return true;
    if (row.querySelector(':scope > .ml-auto.shrink-0 svg, [data-testid="menu-item-check"]'))
        return true;
    const trailingIconSpans = Array.from(row.querySelectorAll(':scope > span')).filter((span) => !span.textContent?.trim() && Boolean(span.querySelector('svg')));
    return trailingIconSpans.length >= 2;
}
function isOwnedByMenu(node, menu) {
    return node !== menu && node.closest('[role="menu"], [role="listbox"]') === menu;
}
function findNativeEffortRow(menu, requireUnselected = false) {
    const effortGroupRows = Array.from(menu.querySelectorAll('[data-testid="model-selector-effort-group"]'))
        .map((el) => el.closest('[role="menuitem"], [role="menuitemradio"]'))
        .filter((row) => Boolean(row && isOwnedByMenu(row, menu) && !row.closest('.agy-reasoning-control, .agy-reasoning-panel')));
    const unselectedGroupRow = effortGroupRows.find((row) => !isNativeMenuRowSelected(row));
    if (unselectedGroupRow)
        return unselectedGroupRow;
    const popupRows = Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')).filter((node) => isOwnedByMenu(node, menu) &&
        !node.closest('.agy-reasoning-control, .agy-reasoning-panel') &&
        node.getAttribute('aria-haspopup') === 'menu' &&
        !/^(?:Main\s+Agent|Orchestrator)$/i.test(rowOriginalText(node).trim()) &&
        !(0, host_dom_labels_1.matchesHostLabel)('viewUsage', rowOriginalText(node)));
    const unselectedPopupRow = popupRows.find((row) => !isNativeMenuRowSelected(row));
    if (unselectedPopupRow)
        return unselectedPopupRow;
    if (requireUnselected)
        return undefined;
    return effortGroupRows[0] || popupRows[0];
}
function cloneNativeSvg(source) {
    const svg = source.tagName.toLowerCase() === 'svg' ? source : source.querySelector('svg');
    if (!svg)
        return null;
    const clone = svg.cloneNode(true);
    clone.setAttribute('aria-hidden', 'true');
    clone.removeAttribute('id');
    clone.removeAttribute('data-testid');
    for (const descendant of clone.querySelectorAll('[id], [data-testid]')) {
        descendant.removeAttribute('id');
        descendant.removeAttribute('data-testid');
    }
    return clone;
}
function createChevronIcon(menu) {
    const nativeSubRow = findNativeEffortRow(menu) ||
        Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')).find((node) => isOwnedByMenu(node, menu) &&
            !node.closest('.agy-reasoning-control, .agy-reasoning-panel') &&
            (node.getAttribute('aria-haspopup') === 'menu' || (0, host_dom_labels_1.matchesHostLabel)('viewUsage', rowOriginalText(node))));
    const nativeSvgs = nativeSubRow ? Array.from(nativeSubRow.querySelectorAll('svg')) : [];
    const candidate = nativeSvgs[nativeSvgs.length - 1];
    const cloned = candidate ? cloneNativeSvg(candidate) : null;
    return cloned || createNativeSvg(exports.NATIVE_CHEVRON_RIGHT_PATH, 14);
}
function createCheckIcon(menu) {
    const testIdCheck = Array.from(menu.querySelectorAll('[data-testid="menu-item-check"]')).find((node) => isOwnedByMenu(node, menu) && !node.closest('.agy-reasoning-control, .agy-reasoning-panel'));
    const clonedTestId = testIdCheck ? cloneNativeSvg(testIdCheck) : null;
    if (clonedTestId)
        return clonedTestId;
    const accessoryCheck = Array.from(menu.querySelectorAll('[data-agy-effort-accessory] svg')).find((svg) => isOwnedByMenu(svg, menu) && !svg.closest('.agy-reasoning-control, .agy-reasoning-panel'));
    if (accessoryCheck) {
        const clonedAccessory = cloneNativeSvg(accessoryCheck);
        if (clonedAccessory)
            return clonedAccessory;
    }
    const nativeSelectedRow = Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')).find((node) => {
        if (!isOwnedByMenu(node, menu))
            return false;
        if (node.closest('.agy-reasoning-control, .agy-reasoning-panel'))
            return false;
        if (node.querySelector('.agy-reasoning-control'))
            return false;
        const hasPopup = node.getAttribute('aria-haspopup');
        if (hasPopup && hasPopup !== 'false')
            return false;
        const text = rowOriginalText(node).trim();
        if (/^Main\s+Agent$/i.test(text) || (0, host_dom_labels_1.matchesHostLabel)('viewUsage', text))
            return false;
        return Boolean(node.querySelector(':scope > .ml-auto.shrink-0 svg') || node.querySelector(':scope > svg:last-child'));
    });
    const nativeRowCheck = nativeSelectedRow?.querySelector(':scope > .ml-auto.shrink-0 svg') ||
        nativeSelectedRow?.querySelector(':scope > svg:last-child');
    if (nativeRowCheck) {
        const clonedRow = cloneNativeSvg(nativeRowCheck);
        if (clonedRow)
            return clonedRow;
    }
    const checkedRow = Array.from(menu.querySelectorAll('[aria-checked="true"]')).find((node) => isOwnedByMenu(node, menu) && !node.closest('.agy-reasoning-control, .agy-reasoning-panel'));
    const trailingWrap = checkedRow?.querySelector(':scope > .ml-auto.shrink-0');
    const trailingCheck = trailingWrap?.querySelector('svg');
    if (trailingCheck) {
        const clonedTrailing = cloneNativeSvg(trailingCheck);
        if (clonedTrailing)
            return clonedTrailing;
    }
    return createNativeSvg(NATIVE_CHECK_PATH, 14);
}
function findFirstTextLeafBefore(root, stopAt) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let current = walker.nextNode();
    while (current) {
        const el = current;
        if (el === stopAt)
            break;
        if (!el.children.length && (el.textContent || '').trim()) {
            return el;
        }
        current = walker.nextNode();
    }
    return null;
}
function sampleNativeMutedEffortStyle(menu) {
    const nativeSubRow = findNativeEffortRow(menu);
    if (!nativeSubRow)
        return {};
    const effortSpan = Array.from(nativeSubRow.querySelectorAll('span, div')).find((el) => !el.children.length &&
        /^(Minimal|Low|Medium|High|Extra High|Extra|XHigh|Max|Ultra|Off)$/i.test(el.textContent?.trim() || ''));
    if (!effortSpan)
        return {};
    const computed = window.getComputedStyle(effortSpan);
    const rowComputed = window.getComputedStyle(nativeSubRow);
    let effectiveOpacity = 1;
    for (let node = effortSpan; node && node !== nativeSubRow; node = node.parentElement) {
        const rawOpacity = Number(window.getComputedStyle(node).opacity);
        if (!Number.isNaN(rawOpacity)) {
            effectiveOpacity *= rawOpacity;
        }
    }
    const result = {};
    // Preserve color inheritance on custom rows unless the native effort label explicitly sets a distinct color.
    if (computed.color && rowComputed.color && computed.color !== rowComputed.color) {
        result.color = computed.color;
    }
    if (effectiveOpacity < 0.99) {
        result.opacity = String(Number(effectiveOpacity.toFixed(3)));
    }
    if (computed.fontSize)
        result.fontSize = computed.fontSize;
    if (computed.fontWeight)
        result.fontWeight = computed.fontWeight;
    if (computed.fontFamily)
        result.fontFamily = computed.fontFamily;
    if (computed.lineHeight)
        result.lineHeight = computed.lineHeight;
    if (computed.letterSpacing && computed.letterSpacing !== 'normal')
        result.letterSpacing = computed.letterSpacing;
    const nameLeaf = findFirstTextLeafBefore(nativeSubRow, effortSpan);
    if (nameLeaf) {
        const effortRect = effortSpan.getBoundingClientRect();
        const nameRect = nameLeaf.getBoundingClientRect();
        if (effortRect.width > 0 && nameRect.width > 0) {
            result.gapPx = Math.max(0, Math.min(20, Math.round(effortRect.left - nameRect.right)));
        }
    }
    return result;
}
function readTextExcluding(node, shouldSkip) {
    let text = '';
    for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
            text += child.textContent || '';
        }
        else if (child.nodeType === Node.ELEMENT_NODE) {
            const el = child;
            if (shouldSkip(el))
                continue;
            text += readTextExcluding(el, shouldSkip);
        }
    }
    return text;
}
function rowOriginalText(node) {
    return readTextExcluding(node, (el) => el.classList.contains('agy-custom-model-icon') ||
        el.classList.contains('agy-trigger-effort') ||
        el.classList.contains('agy-reasoning-control') ||
        el.classList.contains('agy-reasoning-panel'));
}
function sampleNativeMenuTokens(menu, headerEl) {
    const tokens = {};
    const menuStyle = window.getComputedStyle(menu);
    const allRows = Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')).filter((node) => isOwnedByMenu(node, menu) &&
        !node.closest('.agy-reasoning-control, .agy-reasoning-panel') &&
        !node.querySelector('.agy-reasoning-control') &&
        !/^Main\s+Agent$/i.test(rowOriginalText(node).trim()) &&
        !(0, host_dom_labels_1.matchesHostLabel)('viewUsage', rowOriginalText(node)));
    const unselectedRow = findNativeEffortRow(menu, true) ||
        allRows.find((node) => !isNativeMenuRowSelected(node) && node.getAttribute('aria-haspopup') === 'menu') ||
        allRows.find((node) => !isNativeMenuRowSelected(node));
    if (unselectedRow) {
        const rowStyle = window.getComputedStyle(unselectedRow);
        if (rowStyle.paddingTop && rowStyle.paddingTop !== '0px')
            tokens.itemPaddingTop = rowStyle.paddingTop;
        if (rowStyle.paddingRight && rowStyle.paddingRight !== '0px')
            tokens.itemPaddingRight = rowStyle.paddingRight;
        if (rowStyle.paddingBottom && rowStyle.paddingBottom !== '0px')
            tokens.itemPaddingBottom = rowStyle.paddingBottom;
        if (rowStyle.paddingLeft && rowStyle.paddingLeft !== '0px')
            tokens.itemPaddingLeft = rowStyle.paddingLeft;
        if (rowStyle.borderRadius && rowStyle.borderRadius !== '0px')
            tokens.itemBorderRadius = rowStyle.borderRadius;
        const firstLeaf = Array.from(unselectedRow.querySelectorAll('span, div')).find((el) => !el.children.length && (el.textContent || '').trim());
        const leafStyle = firstLeaf ? window.getComputedStyle(firstLeaf) : null;
        const rowHasOwnFontSize = Boolean(rowStyle.fontSize && rowStyle.fontSize !== menuStyle.fontSize);
        tokens.itemFontSize =
            (rowHasOwnFontSize ? rowStyle.fontSize : leafStyle?.fontSize || rowStyle.fontSize) || undefined;
        tokens.itemLineHeight =
            (rowHasOwnFontSize ? rowStyle.lineHeight : leafStyle?.lineHeight || rowStyle.lineHeight) || undefined;
        tokens.itemFontFamily = rowStyle.fontFamily || leafStyle?.fontFamily || undefined;
        tokens.itemFontWeight = rowStyle.fontWeight || leafStyle?.fontWeight || undefined;
        tokens.itemColor = rowStyle.color || leafStyle?.color || undefined;
    }
    const selectedRow = allRows.find((node) => isNativeMenuRowSelected(node));
    if (selectedRow) {
        const selStyle = window.getComputedStyle(selectedRow);
        const firstLeaf = Array.from(selectedRow.querySelectorAll('span, div')).find((el) => !el.children.length && (el.textContent || '').trim());
        const leafStyle = firstLeaf ? window.getComputedStyle(firstLeaf) : null;
        tokens.selectedColor = leafStyle?.color || selStyle.color || undefined;
    }
    if (headerEl) {
        const hStyle = window.getComputedStyle(headerEl);
        if (hStyle.fontSize)
            tokens.headerFontSize = hStyle.fontSize;
        if (hStyle.fontWeight)
            tokens.headerFontWeight = hStyle.fontWeight;
        if (hStyle.fontFamily)
            tokens.headerFontFamily = hStyle.fontFamily;
        if (hStyle.lineHeight)
            tokens.headerLineHeight = hStyle.lineHeight;
        if (hStyle.color)
            tokens.headerColor = hStyle.color;
        if (hStyle.opacity && hStyle.opacity !== '1')
            tokens.headerOpacity = hStyle.opacity;
    }
    return tokens;
}
function createInfoIcon(menu) {
    const allSvgs = Array.from(menu.querySelectorAll('svg')).filter((svg) => isOwnedByMenu(svg, menu) && !svg.closest('.agy-custom-model-icon, .agy-reasoning-control, .agy-reasoning-panel'));
    const nativeBadgeInfo = allSvgs.find((svg) => {
        if (svg.closest('[data-tooltip-id]'))
            return true;
        const parent = svg.parentElement;
        return Boolean(parent && /\bNew\b/i.test(parent.textContent || ''));
    });
    const nativeCircleSvg = nativeBadgeInfo || allSvgs.find((svg) => Boolean(svg.querySelector('circle')));
    const cloned = nativeCircleSvg ? cloneNativeSvg(nativeCircleSvg) : null;
    if (cloned) {
        // Let .agy-reasoning-info inherit native muted/hover CSS tokens rather than freezing inline color.
        cloned.style.removeProperty('color');
        return cloned;
    }
    return createNativeSvg(NATIVE_INFO_PATH, 14);
}
function projectPickerModel(model) {
    return {
        name: model.name,
        displayName: model.displayName,
        provider: model.provider,
        apiUrl: model.apiUrl,
        externalModelName: model.externalModelName,
        apiFormat: model.apiFormat,
        enabled: model.enabled,
        supportsThinking: model.supportsThinking,
        thinkingBudget: typeof model.thinkingBudget === 'number' ? model.thinkingBudget : undefined,
        reasoningEffort: model.reasoningEffort,
        defaultReasoningEffort: model.defaultReasoningEffort,
        supportedReasoningEfforts: Array.isArray(model.supportedReasoningEfforts)
            ? model.supportedReasoningEfforts.filter((value) => typeof value === 'string')
            : undefined,
        effectiveReasoningEfforts: Array.isArray(model.effectiveReasoningEfforts)
            ? model.effectiveReasoningEfforts.filter((value) => typeof value === 'string')
            : undefined,
        nativeCatalogId: model.nativeCatalogId,
        nativeModelId: model.nativeModelId,
        nativePickerAvailable: model.nativePickerAvailable,
    };
}
function readPickerModelCache() {
    try {
        const raw = window.sessionStorage?.getItem(types_1.PICKER_CACHE_KEY);
        if (!raw)
            return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed))
            return [];
        const valid = [];
        for (const item of parsed) {
            if (!item || typeof item !== 'object' || Array.isArray(item))
                continue;
            const record = item;
            if (typeof record.name !== 'string' || !record.name.trim())
                continue;
            if (typeof record.provider !== 'string' ||
                typeof record.apiUrl !== 'string' ||
                typeof record.externalModelName !== 'string')
                continue;
            valid.push({
                name: record.name,
                displayName: typeof record.displayName === 'string' ? record.displayName : undefined,
                provider: record.provider,
                apiKey: '',
                apiUrl: record.apiUrl,
                externalModelName: record.externalModelName,
                apiFormat: typeof record.apiFormat === 'string' ? record.apiFormat : undefined,
                enabled: typeof record.enabled === 'boolean' ? record.enabled : undefined,
                supportsThinking: typeof record.supportsThinking === 'boolean' ? record.supportsThinking : undefined,
                thinkingBudget: typeof record.thinkingBudget === 'number' ? record.thinkingBudget : undefined,
                reasoningEffort: typeof record.reasoningEffort === 'string' ? record.reasoningEffort : undefined,
                defaultReasoningEffort: typeof record.defaultReasoningEffort === 'string' ? record.defaultReasoningEffort : undefined,
                supportedReasoningEfforts: Array.isArray(record.supportedReasoningEfforts)
                    ? record.supportedReasoningEfforts.filter((value) => typeof value === 'string')
                    : undefined,
                effectiveReasoningEfforts: Array.isArray(record.effectiveReasoningEfforts)
                    ? record.effectiveReasoningEfforts.filter((value) => typeof value === 'string')
                    : undefined,
                nativeCatalogId: typeof record.nativeCatalogId === 'string' ? record.nativeCatalogId : undefined,
                nativeModelId: typeof record.nativeModelId === 'string' ? record.nativeModelId : undefined,
                nativePickerAvailable: typeof record.nativePickerAvailable === 'boolean' ? record.nativePickerAvailable : undefined,
            });
        }
        return valid;
    }
    catch {
        return [];
    }
}
function writePickerModelCache(models) {
    try {
        const projected = models
            .filter((entry) => entry && entry.enabled !== false)
            .map((entry) => projectPickerModel(entry));
        window.sessionStorage?.setItem(types_1.PICKER_CACHE_KEY, JSON.stringify(projected));
    }
    catch {
        /* ignore sessionStorage quota/privacy errors */
    }
}
function syncPickerCache(state, models) {
    const enabled = models.filter((entry) => entry && entry.enabled !== false);
    const byName = new Map(enabled.map((entry) => [entry.name, entry]));
    for (const [name, label] of state.customCatalogLabels) {
        const entry = byName.get(name);
        const baseLabel = entry ? String(entry.displayName || entry.name).trim() : '';
        if (!entry || (label !== baseLabel && !label.startsWith(`${baseLabel} (`))) {
            state.customCatalogLabels.delete(name);
        }
    }
    state.customModelsCache.models = enabled;
    state.customModelsCache.ts = Date.now();
    writePickerModelCache(enabled);
    state.onSyncModelTriggerEffort(enabled);
}
function element(tag, className = '', text = '') {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== '')
        (0, i18n_1.setUiElementText)(node, text);
    return node;
}
function setStatus(target, text, error = false) {
    (0, i18n_1.setUiElementText)(target, text);
    target.classList.add('agy-status');
    target.classList.toggle('agy-error', error);
}
function statusNode() {
    const node = element('div', 'agy-status');
    node.setAttribute('role', 'status');
    node.setAttribute('aria-live', 'polite');
    return node;
}
function supportsReasoningEffort(model, presets) {
    if (model.enabled === false || model.nativePickerAvailable === false || model.supportsThinking === false)
        return false;
    const extName = typeof model.externalModelName === 'string' ? model.externalModelName.trim() : '';
    const rawName = typeof model.name === 'string' ? model.name.trim().replace(/^models\//i, '') : '';
    if (types_1.NO_THINK_PREFIX_PATTERN.test(extName) || types_1.NO_THINK_PREFIX_PATTERN.test(rawName))
        return false;
    if (Array.isArray(model.effectiveReasoningEfforts) && model.effectiveReasoningEfforts.length === 0)
        return false;
    const format = resolveModelApiFormat(model, presets);
    return format === 'openai' || format === 'openai-responses' || format === 'anthropic' || format === 'google';
}
let isActionBusy = () => false;
function setActionBusyGuard(guard) {
    isActionBusy = guard;
}
function button(label, action, status, primary = false, size = 'sm', options) {
    const node = element('button', `agy-btn agy-button agy-button-${size}${primary ? ' agy-primary' : ''}`, label);
    node.type = 'button';
    if (options?.bypassBusyGuard)
        node.dataset.agyBypassBusy = 'true';
    node.addEventListener('click', async () => {
        // Fleet saves read and replace complete model records. Other settings
        // actions must not submit an older record while that transaction is pending.
        if (node.disabled || (!options?.bypassBusyGuard && isActionBusy()))
            return;
        node.disabled = true;
        node.dataset.agyBusy = 'true';
        try {
            await action();
        }
        catch (error) {
            const target = status || document.getElementById('agy-main-status');
            if (target)
                setStatus(target, (0, types_1.formatErrorMessage)(error, (0, i18n_1.message)('common.operationFailed')), true);
        }
        finally {
            delete node.dataset.agyBusy;
            if (node.dataset.agyLocked !== 'true' && !options?.keepDisabled?.()) {
                node.disabled = false;
            }
        }
    });
    return node;
}
function field(parent, title, id, value = '', type = 'text') {
    const label = element('label', 'agy-field');
    label.htmlFor = id;
    label.append(element('span', '', title));
    const input = element('input', 'no-focus-ring');
    input.id = id;
    input.type = type;
    input.value = value;
    input.autocomplete = 'off';
    label.append(input);
    parent.append(label);
    return input;
}
function selectField(parent, title, id, options, value) {
    const label = element('label', 'agy-field');
    label.htmlFor = id;
    label.append(element('span', '', title));
    const select = element('select', 'no-focus-ring');
    select.id = id;
    for (const [key, caption] of options) {
        const option = element('option', '', caption);
        option.value = key;
        select.append(option);
    }
    select.value = value;
    label.append(select);
    parent.append(label);
    return select;
}
function jsonField(parent, title, id, value) {
    const label = element('label', 'agy-field');
    label.htmlFor = id;
    label.append(element('span', '', title));
    const input = element('textarea', 'no-focus-ring');
    input.id = id;
    input.rows = 3;
    input.spellcheck = false;
    input.value = value ? JSON.stringify(value, null, 2) : '';
    input.placeholder = '{}';
    label.append(input);
    parent.append(label);
    return input;
}
function textAreaField(parent, title, id, value, placeholder) {
    const label = element('label', 'agy-field');
    label.htmlFor = id;
    label.append(element('span', '', title));
    const input = element('textarea', 'no-focus-ring');
    input.id = id;
    input.rows = 3;
    input.value = typeof value === 'string' ? value : '';
    (0, i18n_1.bindUiAttribute)(input, 'placeholder', placeholder);
    label.append(input);
    parent.append(label);
    return input;
}
function attachFieldInfo(control, tipText) {
    const label = control.closest('label.agy-field');
    const titleNode = label?.firstElementChild;
    if (!label || !titleNode)
        return;
    let head = label.querySelector(':scope > .agy-field-head');
    if (!head) {
        head = element('span', 'agy-field-head');
        label.insertBefore(head, titleNode);
        head.append(titleNode);
    }
    const existingInfo = head.querySelector(':scope > .agy-field-info');
    if (existingInfo) {
        attachTooltip(existingInfo, tipText);
        return;
    }
    const infoBtn = element('button', 'agy-field-info');
    infoBtn.type = 'button';
    const titleText = (0, i18n_1.getBoundElementText)(titleNode) ?? 'field';
    (0, i18n_1.bindUiAttribute)(infoBtn, 'aria-label', (0, i18n_1.message)('common.aboutField', { field: titleText }));
    infoBtn.append(createNativeSvg(NATIVE_INFO_PATH, 14));
    infoBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
    });
    attachTooltip(infoBtn, tipText);
    head.append(infoBtn);
}
function createFormSection(parent, title, tipText) {
    const section = element('section', 'agy-form-section');
    const head = element('div', 'agy-form-section-head');
    const heading = element('h3', 'agy-form-section-title', title);
    head.append(heading);
    if (tipText) {
        const infoBtn = element('button', 'agy-field-info');
        infoBtn.type = 'button';
        (0, i18n_1.bindUiAttribute)(infoBtn, 'aria-label', (0, i18n_1.message)('common.aboutField', { field: title }));
        infoBtn.append(createNativeSvg(NATIVE_INFO_PATH, 14));
        attachTooltip(infoBtn, tipText);
        head.append(infoBtn);
    }
    section.append(head);
    parent.append(section);
    return section;
}
function createSegmentedTabs(items, initialId) {
    const nav = element('div', 'agy-tabs');
    nav.setAttribute('role', 'tablist');
    const buttons = [];
    let current = items.some((item) => item.id === initialId) ? initialId : items[0]?.id || '';
    const apply = (id, moveFocus = false) => {
        current = id;
        for (const entry of buttons) {
            const active = entry.id === id;
            entry.btn.setAttribute('aria-selected', String(active));
            entry.btn.tabIndex = active ? 0 : -1;
            entry.panel.hidden = !active;
            if (active && moveFocus)
                entry.btn.focus();
        }
    };
    for (const item of items) {
        const tabId = `agy-tab-${item.id}`;
        const panelId = `agy-tabpanel-${item.id}`;
        const btn = element('button', 'agy-tab', item.label);
        btn.type = 'button';
        btn.id = tabId;
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-controls', panelId);
        item.panel.id = panelId;
        item.panel.setAttribute('role', 'tabpanel');
        item.panel.setAttribute('aria-labelledby', tabId);
        item.panel.classList.add('agy-tab-panel');
        btn.addEventListener('click', () => apply(item.id));
        btn.addEventListener('keydown', (event) => {
            const idx = buttons.findIndex((entry) => entry.id === item.id);
            if (idx < 0)
                return;
            if (event.key === 'ArrowRight') {
                event.preventDefault();
                apply(buttons[(idx + 1) % buttons.length].id, true);
            }
            else if (event.key === 'ArrowLeft') {
                event.preventDefault();
                apply(buttons[(idx - 1 + buttons.length) % buttons.length].id, true);
            }
            else if (event.key === 'Home') {
                event.preventDefault();
                apply(buttons[0].id, true);
            }
            else if (event.key === 'End') {
                event.preventDefault();
                apply(buttons[buttons.length - 1].id, true);
            }
        });
        nav.append(btn);
        buttons.push({ id: item.id, btn, panel: item.panel });
    }
    apply(current);
    return { nav, select: apply, activeId: () => current };
}
function readJson(input, title) {
    if (!input.value.trim())
        return undefined;
    try {
        const value = JSON.parse(input.value);
        if (!value || Array.isArray(value) || typeof value !== 'object')
            throw new Error();
        return value;
    }
    catch {
        throw new i18n_1.UiError((0, i18n_1.message)('common.validationJsonObject', { field: title }));
    }
}
function readNumber(input, title, minimum = 0) {
    if (input.validity?.badInput) {
        throw new i18n_1.UiError((0, i18n_1.message)('common.validationMinInteger', { field: title, min: minimum }));
    }
    if (!input.value.trim())
        return undefined;
    const value = Number(input.value);
    if (!Number.isSafeInteger(value) || value < minimum)
        throw new i18n_1.UiError((0, i18n_1.message)('common.validationMinInteger', { field: title, min: minimum }));
    return value;
}
function validUrl(value) {
    let url;
    try {
        url = new URL(value.trim());
    }
    catch {
        throw new i18n_1.UiError((0, i18n_1.message)('common.validationInvalidUrl'));
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        throw new i18n_1.UiError((0, i18n_1.message)('common.validationUrlCredentials'));
    return value.trim();
}
function installStyles() {
    if (document.getElementById('agy-manager-style'))
        return;
    const style = element('style');
    style.id = 'agy-manager-style';
    style.textContent = `
    :root{--agy-brand-start:#34D399;--agy-brand-end:#22D3EE;--agy-primary-fb:#2f71e3;--agy-primary-ink-fb:#4d8df6;--agy-muted-fb:#8b8c94;--agy-success-fb:#4cc38a;--agy-error-fb:#e5484d;--agy-warn-fb:#e5a93c;--agy-toast-shadow-fb:0 12px 32px rgb(0 0 0 / 0.44)}
    @media(prefers-color-scheme:light){:root{--agy-brand-start:#059669;--agy-brand-end:#0284c7;--agy-primary-fb:#1d4ed8;--agy-primary-ink-fb:#1d4ed8;--agy-muted-fb:#525252;--agy-success-fb:#16a34a;--agy-error-fb:#dc2626;--agy-warn-fb:#b45309;--agy-toast-shadow-fb:0 8px 24px rgb(0 0 0 / 0.12)}}
    #agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast{font-family:var(--font-sans,inherit);font-size:var(--text-base,14px);line-height:var(--text-base--line-height,1.428571);font-weight:var(--font-weight-normal,400);color:var(--foreground,#ededed);box-sizing:border-box}
    #agy-custom-models-section *,#agy-modal-overlay *,.agy-modal-overlay *,#agy-update-toast *{box-sizing:border-box}
    #agy-custom-models-section [hidden],#agy-modal-overlay [hidden],.agy-modal-overlay [hidden],#agy-update-toast[hidden],#agy-update-toast [hidden]{display:none!important}
    .agy-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
    #agy-custom-models-section{margin:16px 0 0;padding:0;border:none;border-radius:0;background:transparent;min-width:0;display:flex;flex-direction:column;gap:16px}
    .agy-section-header{display:flex;flex-direction:column;gap:4px}
    #agy-custom-models-section h2,#agy-custom-models-section h3{font-size:var(--text-base,14px);line-height:var(--text-base--line-height,1.428571);margin:0;color:var(--foreground,#ededed);font-weight:var(--font-weight-medium,500);letter-spacing:0}
    #agy-modal-overlay h2,.agy-modal-overlay h2{font-size:var(--text-lg,16px);line-height:var(--text-lg--line-height,1.5);margin:0;color:var(--foreground,#ededed);font-weight:var(--font-weight-medium,500);letter-spacing:0}
    .agy-toolbar,.agy-actions,.agy-group-heading,.agy-row,.agy-row-top{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
    .agy-toolbar{justify-content:space-between;margin:0}
    .agy-section-subtitle{margin:0;color:var(--muted-foreground,var(--agy-muted-fb));font-size:var(--text-sm,12px);line-height:1.333333;font-weight:var(--font-weight-normal,400)}
    .agy-actions{margin:0;gap:8px}
    #agy-custom-models-section>.agy-actions{margin:0}
    .agy-muted{margin:0;color:var(--muted-foreground,var(--agy-muted-fb));font-size:var(--text-sm,12px);line-height:1.4;font-weight:var(--font-weight-normal,400);overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
    .agy-controls-card,.agy-group-card,.agy-update-card,.agy-empty-card{border:1px solid var(--card-border,var(--border,rgb(255 255 255 / 0.08)));border-radius:var(--radius-xl,12px);background:color-mix(in srgb,var(--card,#161618) 65%,transparent);overflow:hidden}
    .agy-controls-card{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
    .agy-control-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 16px;border-left:1px solid var(--border,rgb(255 255 255 / 0.06))}
    .agy-controls-card>.agy-control-row:first-child{border-left:none}
    .agy-controls-card>.agy-control-row.agy-span-all{grid-column:1 / -1;border-left:none;border-top:1px solid var(--border,rgb(255 255 255 / 0.06))}
    #agy-custom-models-section #agy-ui-language{width:auto;min-width:150px;flex-shrink:0}
    .agy-control-copy{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 auto}
    .agy-control-label{font-size:var(--text-compact,13px);line-height:1.38;font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed)}
    .agy-control-desc{font-size:var(--text-sm,12px);line-height:1.333333}
    .agy-switch{appearance:none;position:relative;display:inline-flex;align-items:center;width:32px;height:18px;padding:0;border:none;border-radius:9999px;background-color:var(--secondary,rgb(255 255 255 / 0.14));cursor:pointer;flex-shrink:0;transition:background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-switch[aria-checked="true"]{background-color:var(--primary,var(--agy-primary-fb))}
    .agy-switch-thumb{display:inline-block;width:14px;height:14px;border-radius:9999px;background-color:var(--primary-foreground,#ffffff);box-shadow:0 1px 2px rgb(0 0 0 / 0.24);transform:translateX(2px);transition:transform 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-switch[aria-checked="true"] .agy-switch-thumb{transform:translateX(16px)}
    .agy-switch:focus-visible,.agy-group-toggle:focus-visible,.agy-tab:focus-visible,.agy-field-info:focus-visible{outline:2px solid var(--nux-focus-ring,var(--focus-ring-color,color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 50%,transparent)));outline-offset:2px}
    #agy-config-tools-panel{display:flex;flex-direction:column;gap:12px}
    .agy-tools-bar{display:flex;align-items:center;flex-wrap:wrap;gap:4px;padding:4px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);background:color-mix(in srgb,var(--card,#161618) 45%,transparent)}
    #agy-custom-models-section[data-config-open="false"] .agy-group-actions,#agy-custom-models-section[data-config-open="false"] .agy-row-secondary{display:none!important}
    #agy-custom-models-content{display:flex;flex-direction:column;gap:16px}
    .agy-group{display:flex;flex-direction:column;gap:8px;margin:0;border-top:none;padding-top:0}
    .agy-group-heading{justify-content:space-between;align-items:center;margin:0;gap:12px;padding:0 4px}
    .agy-group-header-info{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 220px}
    .agy-group-title-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .agy-group-toggle{appearance:none;display:inline-flex;align-items:center;gap:8px;padding:0;margin:0;border:none;border-radius:4px;background:transparent;color:var(--foreground,#ededed);cursor:pointer;text-align:left}
    .agy-group-chevron,.agy-fleet-chevron{color:var(--muted-foreground,var(--agy-muted-fb));transition:transform 140ms cubic-bezier(0.22,1,0.36,1);transform:rotate(90deg);flex-shrink:0}
    .agy-group-toggle[aria-expanded="false"] .agy-group-chevron,.agy-fleet-toggle[aria-expanded="false"] .agy-fleet-chevron{transform:rotate(0deg)}
    .agy-group-endpoint{padding-left:24px;font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:var(--text-xs,11px);letter-spacing:0.01em}
    .agy-badge{display:inline-flex;align-items:center;padding:0;border-radius:4px;border:none;background:transparent;color:var(--muted-foreground,var(--agy-muted-fb));font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:var(--text-xs,11px);line-height:1.3;font-weight:var(--font-weight-normal,400);font-variant-numeric:tabular-nums}
    .agy-group-count::before{content:"·";margin-right:8px;opacity:0.45}
    .agy-empty-card{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 16px;flex-wrap:wrap}
    #agy-custom-models-content .agy-row{flex-direction:column;align-items:stretch;gap:8px;border:none;border-top:1px solid var(--border,rgb(255 255 255 / 0.06));border-radius:0;padding:12px 16px;margin:0;background:transparent;transition:background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-update-card>.agy-row{justify-content:space-between;align-items:center;gap:8px 16px;border:none;border-radius:0;padding:12px 16px;margin:0;background:transparent}
    .agy-row-top{justify-content:space-between;align-items:center;gap:8px 16px}
    .agy-group-card>.agy-row:first-child{border-top:none}
    .agy-row:hover{background:color-mix(in srgb,var(--foreground,#ededed) 2.5%,transparent)}
    #agy-modal-overlay .agy-row,.agy-modal-overlay .agy-row{border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);padding:8px 12px;margin-top:8px;background:var(--muted,rgb(255 255 255 / 0.04))}
    .agy-diag-row-stack{flex-direction:column;align-items:stretch;gap:4px}
    .agy-row-info{flex:1 1 240px;min-width:160px;display:flex;flex-direction:column;gap:4px;overflow-wrap:anywhere}
    .agy-row-title{display:flex;align-items:center;gap:8px;font-size:var(--text-base,14px);font-weight:var(--font-weight-medium,500);line-height:1.35;color:var(--foreground,#ededed)}
    .agy-row-name{font-weight:var(--font-weight-medium,500);color:inherit}
    .agy-row[data-enabled="false"] .agy-row-title{color:var(--muted-foreground,var(--agy-muted-fb));font-weight:var(--font-weight-normal,400)}
    .agy-row[data-enabled="false"] .agy-row-name{font-weight:var(--font-weight-normal,400)}
    .agy-row-sub{display:flex;align-items:center;gap:0;flex-wrap:wrap;row-gap:4px}
    .agy-row-id{font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:var(--text-sm,12px);line-height:1.333333;margin:0;color:var(--muted-foreground,var(--agy-muted-fb))}
    .agy-row-meta{display:inline-flex;align-items:center;gap:0;flex-wrap:wrap;row-gap:4px}
    .agy-pill{display:inline-flex;align-items:center;gap:4px;padding:0;border:none;border-radius:0;background:transparent;font-size:var(--text-sm,12px);line-height:1.333333;font-weight:var(--font-weight-normal,400);color:var(--secondary-foreground,#bcbdc6);font-variant-numeric:tabular-nums}
    .agy-row-meta>.agy-pill::before{content:"·";margin:0 8px;color:var(--muted-foreground,var(--agy-muted-fb));opacity:0.45}
    .agy-pill-status[data-enabled="true"]{color:var(--success,var(--agy-success-fb))}
    .agy-pill-status[data-enabled="false"]{color:var(--muted-foreground,var(--agy-muted-fb))}
    .agy-pill-accent{color:var(--primary,var(--agy-primary-ink-fb));font-weight:var(--font-weight-medium,500)}
    .agy-row-primary{flex-shrink:0;gap:8px}
    .agy-row-secondary{display:flex;align-items:center;gap:4px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--border,rgb(255 255 255 / 0.06))}
    .agy-action-sep{width:1px;height:12px;margin:0 4px;background:var(--border,rgb(255 255 255 / 0.1));flex-shrink:0}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:4px;font-family:var(--font-sans,inherit);font-size:var(--text-compact,13px);font-weight:var(--font-weight-medium,500);line-height:1;height:28px;padding:0 12px;color:var(--secondary-foreground,#bcbdc6);background-color:var(--secondary,rgb(255 255 255 / 0.075));border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-md,6px);cursor:pointer;white-space:nowrap;user-select:none;transition:background-color 140ms cubic-bezier(0.22,1,0.36,1),border-color 140ms cubic-bezier(0.22,1,0.36,1),color 140ms cubic-bezier(0.22,1,0.36,1),opacity 140ms cubic-bezier(0.22,1,0.36,1),transform 120ms cubic-bezier(0.22,1,0.36,1)}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn svg{width:14px;height:14px;flex-shrink:0;opacity:0.78}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn:active:not(:disabled){transform:scale(0.98)}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn.agy-button-xs{height:24px;padding:0 8px;font-size:var(--text-sm,12px);gap:4px}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-ghost{background-color:transparent;border-color:transparent;color:var(--muted-foreground,var(--agy-muted-fb))}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-ghost:hover:not(:disabled){background-color:color-mix(in srgb,var(--foreground,#ededed) 8%,transparent);border-color:var(--border,rgb(255 255 255 / 0.08));color:var(--foreground,#ededed)}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-state-on{background-color:color-mix(in srgb,var(--success,var(--agy-success-fb)) 12%,transparent);border-color:color-mix(in srgb,var(--success,var(--agy-success-fb)) 26%,transparent);color:var(--success,var(--agy-success-fb))}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-role-on{color:var(--primary,var(--agy-primary-ink-fb));border-color:color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 34%,transparent);background-color:color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 12%,transparent)}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-link{background:transparent;border-color:transparent;color:var(--muted-foreground,var(--agy-muted-fb));padding:0 4px;font-weight:var(--font-weight-normal,400)}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-link:hover:not(:disabled){background:transparent;border-color:transparent;color:var(--foreground,#ededed)}
    .agy-ui-tooltip{box-sizing:border-box;position:fixed;inset:auto;z-index:1000002;max-width:280px;padding:8px 12px;border:1px solid var(--glass-border,var(--border,rgb(255 255 255 / 0.12)));border-radius:var(--radius-lg,8px);background-color:var(--glass,var(--card,#161618));color:var(--secondary-foreground,#bcbdc6);font-family:var(--font-sans,inherit);font-size:var(--text-sm,12px);line-height:1.45;font-weight:var(--font-weight-normal,400);box-shadow:inset 0 1px 0 var(--glass-highlight,rgb(255 255 255 / 0.08)),var(--glass-shadow,0 8px 20px rgb(0 0 0 / 0.36));pointer-events:none;white-space:normal}
    .agy-ui-tooltip[hidden]{display:none!important}
    .agy-row-secondary .agy-btn-danger{margin-left:auto}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn:hover:not(:disabled){color:var(--foreground,#ededed);background-color:color-mix(in srgb,var(--foreground,#ededed) 12%,transparent);border-color:color-mix(in srgb,var(--foreground,#ededed) 14%,transparent)}
    #agy-custom-models-section .agy-tools-bar .agy-btn.agy-button-xs{background-color:transparent;border-color:transparent;color:var(--secondary-foreground,#bcbdc6);height:28px;padding:0 12px;border-radius:4px}
    #agy-custom-models-section .agy-tools-bar .agy-btn.agy-button-xs:hover:not(:disabled){background-color:color-mix(in srgb,var(--foreground,#ededed) 8%,transparent);border-color:transparent;color:var(--foreground,#ededed)}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-state-on:hover:not(:disabled){background-color:color-mix(in srgb,var(--success,var(--agy-success-fb)) 20%,transparent);border-color:color-mix(in srgb,var(--success,var(--agy-success-fb)) 38%,transparent);color:var(--success,var(--agy-success-fb))}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-role-on:hover:not(:disabled){color:var(--primary,var(--agy-primary-ink-fb));border-color:color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 48%,transparent);background-color:color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 20%,transparent)}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-danger{color:var(--error,var(--agy-error-fb));border-color:color-mix(in srgb,var(--error,var(--agy-error-fb)) 22%,transparent);background-color:color-mix(in srgb,var(--error,var(--agy-error-fb)) 8%,transparent)}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-ghost.agy-btn-danger{background-color:transparent;border-color:transparent;color:var(--muted-foreground,var(--agy-muted-fb))}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-danger:hover:not(:disabled){color:var(--error,var(--agy-error-fb));border-color:color-mix(in srgb,var(--error,var(--agy-error-fb)) 32%,transparent);background-color:color-mix(in srgb,var(--error,var(--agy-error-fb)) 14%,transparent)}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-primary{background-color:var(--primary,var(--agy-primary-fb));border-color:color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 80%,#ffffff 20%);color:var(--primary-foreground,#ffffff);box-shadow:inset 0 1px 0 rgb(255 255 255 / 0.14)}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-primary:hover:not(:disabled){background-color:var(--primary,var(--agy-primary-fb));border-color:color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 80%,#ffffff 20%);color:var(--primary-foreground,#ffffff);opacity:0.92}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn-contrast{background-color:var(--foreground,#ededed);border-color:var(--foreground,#ededed);color:var(--card,#141415);box-shadow:inset 0 1px 0 rgb(255 255 255 / 0.25)}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn-contrast:hover:not(:disabled){background-color:var(--foreground,#ededed);border-color:var(--foreground,#ededed);color:var(--card,#141415);opacity:0.9}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn:disabled{opacity:0.48;cursor:not-allowed}
    :where(#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast) .agy-btn:disabled[data-agy-busy="true"]{cursor:wait}
    #agy-custom-models-section :focus-visible:not(.no-focus-ring),#agy-modal-overlay :focus-visible:not(.no-focus-ring),.agy-modal-overlay :focus-visible:not(.no-focus-ring),#agy-update-toast :focus-visible:not(.no-focus-ring){outline:2px solid var(--nux-focus-ring,var(--focus-ring-color,color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 50%,transparent)));outline-offset:2px}
    .agy-status{color:var(--success,var(--agy-success-fb));font-size:var(--text-sm,12px);line-height:1.4;margin-top:4px;white-space:pre-wrap;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.agy-status:empty{display:none;margin:0}.agy-error{color:var(--error,var(--agy-error-fb))}
    .agy-apply-notice{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:8px 12px;border:1px solid var(--border,rgb(255 255 255 / 0.1));border-left:2px solid var(--primary,var(--agy-primary-fb));border-radius:var(--radius-lg,8px);background:color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 5%,var(--card,#161618));font-size:var(--text-sm,12px);line-height:1.4}
    .agy-apply-notice[data-scope="restart-required"]{border-left-color:var(--agy-warn-fb);background:color-mix(in srgb,var(--agy-warn-fb) 6%,var(--card,#161618))}
    .agy-apply-notice[data-scope="next-request"]{border-left-color:var(--success,var(--agy-success-fb));background:color-mix(in srgb,var(--success,var(--agy-success-fb)) 5%,var(--card,#161618))}
    .agy-apply-notice-copy{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 260px;flex-wrap:wrap}
    .agy-apply-notice-dot{width:6px;height:6px;border-radius:9999px;flex-shrink:0;background:var(--primary,var(--agy-primary-fb))}
    .agy-apply-notice[data-scope="restart-required"] .agy-apply-notice-dot{background:var(--agy-warn-fb)}
    .agy-apply-notice[data-scope="next-request"] .agy-apply-notice-dot{background:var(--success,var(--agy-success-fb))}
    .agy-apply-notice-title{font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed)}
    .agy-apply-notice-actions{display:inline-flex;align-items:center;gap:8px;flex-shrink:0}
    .agy-update-card>.agy-row:first-child{border-top:none}
    .agy-update-auto{display:inline-flex;align-items:center;gap:8px;font-size:var(--text-sm,12px);color:var(--muted-foreground,var(--agy-muted-fb));cursor:pointer;user-select:none}
    .agy-update-auto input{width:auto!important;height:auto!important;margin:0;accent-color:var(--primary,var(--agy-primary-fb))}
    .agy-update-banner{display:flex;flex-direction:column;gap:0;margin:0;padding:0;border:none;border-top:1px solid var(--border,rgb(255 255 255 / 0.06));border-left:2px solid var(--success,var(--agy-success-fb));border-radius:0;background:color-mix(in srgb,var(--card,#161618) 80%,transparent);font-size:var(--text-sm,12px);line-height:1.4}
    .agy-update-banner:empty{display:none}
    .agy-update-banner[data-state="available"],.agy-update-banner[data-state="staged"],.agy-update-banner[data-state="restarting"]{border-left-color:var(--primary,var(--agy-primary-fb));background:color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 5%,transparent)}
    .agy-update-banner[data-state="built"]{border-left-color:var(--agy-warn-fb);background:color-mix(in srgb,var(--agy-warn-fb) 5%,transparent)}
    .agy-update-banner[data-state="skipped"]{border-left-color:var(--muted-foreground,var(--agy-muted-fb))}
    .agy-update-banner[data-state="error"]{border-left-color:var(--error,var(--agy-error-fb));background:color-mix(in srgb,var(--error,var(--agy-error-fb)) 6%,transparent);color:var(--error,var(--agy-error-fb))}
    .agy-update-body{display:flex;flex-direction:column;gap:8px;padding:12px 16px}
    .agy-update-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
    .agy-update-summary{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}
    .agy-update-label{font-size:var(--text-compact,13px);font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed)}
    .agy-update-banner[data-state="error"] .agy-update-label{color:var(--error,var(--agy-error-fb))}
    .agy-update-dot{width:6px;height:6px;border-radius:9999px;flex-shrink:0;background:var(--success,var(--agy-success-fb))}
    .agy-toast-dot,.agy-update-banner[data-state="available"] .agy-update-dot,.agy-update-banner[data-state="staged"] .agy-update-dot,.agy-update-banner[data-state="restarting"] .agy-update-dot{background:var(--primary,var(--agy-primary-fb))}
    .agy-update-banner[data-state="built"] .agy-update-dot{background:var(--agy-warn-fb)}
    .agy-update-banner[data-state="skipped"] .agy-update-dot{background:var(--muted-foreground,var(--agy-muted-fb))}
    .agy-update-banner[data-state="error"] .agy-update-dot{background:var(--error,var(--agy-error-fb))}
    .agy-update-sha{display:inline-flex;align-items:center;padding:2px 8px;border:1px solid var(--border,rgb(255 255 255 / 0.1));border-radius:4px;background:var(--muted,rgb(255 255 255 / 0.04));font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:var(--text-xs,11px);line-height:1.3;color:var(--secondary-foreground,#bcbdc6);font-variant-numeric:tabular-nums;white-space:nowrap}
    .agy-update-msg{margin:0;color:var(--secondary-foreground,#bcbdc6);font-size:var(--text-sm,12px);line-height:1.45;overflow-wrap:anywhere}
    .agy-update-manual{display:flex;flex-direction:column;gap:4px}
    .agy-update-notes{display:flex;flex-direction:column;gap:4px;padding:8px 12px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-md,6px);background:var(--muted,rgb(255 255 255 / 0.03));max-height:160px;overflow-y:auto}
    .agy-update-notes-body{white-space:pre-wrap;margin-bottom:4px}
    .agy-update-commit{display:grid;grid-template-columns:64px minmax(0,1fr);gap:8px;align-items:baseline;font-size:var(--text-xs,11px);line-height:1.4}
    .agy-update-commit-sha{font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);color:var(--muted-foreground,var(--agy-muted-fb));font-variant-numeric:tabular-nums}
    .agy-update-cmd{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-md,6px);background:color-mix(in srgb,var(--foreground,#ededed) 3%,var(--card,#161618));flex-wrap:wrap}
    .agy-update-cmd code{font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:var(--text-xs,11px);color:var(--foreground,#ededed);overflow-wrap:anywhere}
    .agy-update-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:8px 16px;border-top:1px solid var(--border,rgb(255 255 255 / 0.06));background:color-mix(in srgb,var(--foreground,#ededed) 2%,transparent)}
    .agy-update-foot-group{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap}
    #agy-update-toast{position:fixed;right:16px;bottom:16px;z-index:999990;width:408px;max-width:calc(100vw - 32px);border:1px solid var(--border,rgb(255 255 255 / 0.12));border-left:2px solid var(--primary,var(--agy-primary-fb));border-radius:var(--radius-lg,10px);background:var(--card,#161618);box-shadow:var(--shadow-lg,var(--agy-toast-shadow-fb));overflow:hidden;opacity:1;transform:translateY(0);transition:opacity 180ms cubic-bezier(0.22,1,0.36,1),transform 180ms cubic-bezier(0.22,1,0.36,1)}
    #agy-update-toast[data-entering="true"]{opacity:0;transform:translateY(8px)}
    .agy-toast-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 12px 8px 16px;border-bottom:1px solid var(--border,rgb(255 255 255 / 0.06))}
    .agy-toast-title{font-size:var(--text-compact,13px);font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed);display:inline-flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
    .agy-toast-close{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:none;border-radius:4px;background:transparent;color:var(--muted-foreground,var(--agy-muted-fb));cursor:pointer;font-size:var(--text-lg,16px);line-height:1;flex-shrink:0}
    .agy-toast-close:hover{background:color-mix(in srgb,var(--foreground,#ededed) 8%,transparent);color:var(--foreground,#ededed)}
    .agy-toast-body{padding:12px 16px;display:flex;flex-direction:column;gap:8px}
    .agy-toast-msg{margin:0;font-size:var(--text-sm,12px);line-height:1.45;color:var(--secondary-foreground,#bcbdc6);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    .agy-toast-status{margin-top:0}
    .agy-toast-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px 8px 16px;border-top:1px solid var(--border,rgb(255 255 255 / 0.06));background:color-mix(in srgb,var(--foreground,#ededed) 2.5%,transparent)}
    #agy-custom-models-section label.agy-field,#agy-modal-overlay label.agy-field,.agy-modal-overlay label.agy-field{display:flex;flex-direction:column;gap:4px;margin-bottom:0;min-width:0;color:var(--secondary-foreground,#bcbdc6);font-size:var(--text-sm,12px);font-weight:var(--font-weight-medium,500);border-radius:0}
    #agy-modal-overlay label.agy-field,.agy-modal-overlay label.agy-field{margin-bottom:12px}
    .agy-field-head{display:inline-flex;align-items:center;gap:4px;min-width:0}
    .agy-field-info{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;padding:0;margin:0;border:none;border-radius:4px;background:transparent;color:var(--muted-foreground,var(--agy-muted-fb));cursor:help;flex-shrink:0;transition:color 140ms cubic-bezier(0.22,1,0.36,1),background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-field-info:hover{color:var(--foreground,#ededed);background:color-mix(in srgb,var(--foreground,#ededed) 8%,transparent)}
    .agy-field-info svg{width:14px;height:14px;display:block}
    #agy-custom-models-section input,#agy-custom-models-section select,#agy-custom-models-section textarea,#agy-modal-overlay input,#agy-modal-overlay select,#agy-modal-overlay textarea,.agy-modal-overlay input,.agy-modal-overlay select,.agy-modal-overlay textarea{font-family:var(--font-sans,inherit);font-size:var(--text-compact,13px);line-height:1.35;font-weight:var(--font-weight-normal,400);width:100%;height:32px;background-color:transparent;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);color:var(--foreground,#ededed);padding:0 12px;min-width:0;transition:border-color 140ms cubic-bezier(0.22,1,0.36,1)}
    #agy-custom-models-section input:not([type=checkbox]):focus,#agy-custom-models-section select:focus,#agy-custom-models-section textarea:focus,#agy-modal-overlay input:not([type=checkbox]):focus,#agy-modal-overlay select:focus,#agy-modal-overlay textarea:focus,.agy-modal-overlay input:not([type=checkbox]):focus,.agy-modal-overlay select:focus,.agy-modal-overlay textarea:focus{outline:none;border-color:var(--primary,var(--agy-primary-fb));box-shadow:0 0 0 1px var(--focus-ring-color,color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 38%,transparent))}
    #agy-custom-models-section input[type=checkbox]:focus-visible,#agy-modal-overlay input[type=checkbox]:focus-visible,.agy-modal-overlay input[type=checkbox]:focus-visible{outline:2px solid var(--nux-focus-ring,var(--focus-ring-color,color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 55%,transparent)));outline-offset:2px;box-shadow:none}
    #agy-custom-models-section input::placeholder,#agy-modal-overlay input::placeholder,#agy-modal-overlay textarea::placeholder,.agy-modal-overlay input::placeholder,.agy-modal-overlay textarea::placeholder{color:var(--placeholder,var(--muted-foreground,var(--agy-muted-fb)))}
    #agy-modal-overlay input,#agy-modal-overlay select,#agy-modal-overlay textarea,.agy-modal-overlay input,.agy-modal-overlay select,.agy-modal-overlay textarea{color:var(--foreground,#ededed);background-color:var(--muted,rgb(255 255 255 / 0.04));border-color:var(--border,rgb(255 255 255 / 0.08))}
    #agy-custom-models-section select option,#agy-modal-overlay select option,.agy-modal-overlay select option{background-color:var(--card,#161618);color:var(--foreground,#ededed)}
    #agy-modal-overlay textarea,.agy-modal-overlay textarea{height:auto;padding:8px 12px;font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:var(--text-sm,12px);line-height:1.45;resize:vertical}
    #agy-modal-overlay input[type=checkbox],.agy-modal-overlay input[type=checkbox]{width:auto;height:auto;accent-color:var(--primary,var(--agy-primary-fb))}
    #agy-modal-overlay,.agy-modal-overlay{position:fixed;inset:0;z-index:999999;background:var(--scrim,rgb(0 0 0 / 0.66));backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:24px;color:var(--foreground,#ededed)}
    .agy-modal-overlay.agy-modal-stacked{z-index:1000000}
    :where(#agy-modal-card,.agy-modal-overlay>.agy-modal-card){width:680px;max-width:100%;max-height:min(88vh,780px);display:flex;flex-direction:column;overflow:hidden;background-color:var(--card,#161618);border:1px solid var(--border,rgb(255 255 255 / 0.1));border-radius:var(--radius-xl,16px);padding:0;box-shadow:var(--shadow-lg,0 16px 40px rgb(0 0 0 / 0.45))}
    :where(#agy-modal-card,.agy-modal-overlay>.agy-modal-card)[data-size="sm"]{width:480px}
    :where(#agy-modal-card,.agy-modal-overlay>.agy-modal-card)[data-size="lg"]{width:760px}
    .agy-modal-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:16px 20px;border-bottom:1px solid var(--border,rgb(255 255 255 / 0.08));flex-shrink:0}
    .agy-modal-head-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
    .agy-modal-subtitle{margin:0;font-size:var(--text-sm,12px);line-height:1.35;color:var(--muted-foreground,var(--agy-muted-fb))}
    .agy-modal-subtitle:empty{display:none}
    .agy-modal-body{padding:16px 20px;overflow-y:auto;flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:0;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--foreground,#ededed) 20%,transparent) transparent}
    .agy-modal-body>p{margin:0 0 12px}
    #agy-diagnostics-summary{display:flex;flex-direction:column;gap:4px;margin-bottom:12px}
    #agy-diagnostics-summary .agy-stat-grid{margin:0 0 8px}
    .agy-modal-status{padding:8px 20px 12px;margin:0!important;flex-shrink:0;border-top:1px solid var(--border,rgb(255 255 255 / 0.06))}
    .agy-modal-status:empty{display:none!important;padding:0;border-top:none}
    .agy-modal-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:12px 20px;border-top:1px solid var(--border,rgb(255 255 255 / 0.08));background:color-mix(in srgb,var(--foreground,#ededed) 2%,transparent);flex-shrink:0}
    .agy-modal-foot:empty{display:none}
    .agy-modal-foot-note{margin:0;font-size:var(--text-xs,11px);line-height:1.4;color:var(--muted-foreground,var(--agy-muted-fb));flex:1 1 200px}
    .agy-tabs{display:flex;align-items:center;gap:4px;margin:0 0 16px;border-bottom:1px solid var(--border,rgb(255 255 255 / 0.08))}
    .agy-tab{appearance:none;position:relative;padding:8px 12px;margin:0;border:none;border-radius:6px 6px 0 0;background:transparent;color:var(--muted-foreground,var(--agy-muted-fb));font-family:var(--font-sans,inherit);font-size:var(--text-compact,13px);font-weight:var(--font-weight-medium,500);cursor:pointer;transition:color 140ms cubic-bezier(0.22,1,0.36,1),background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-tab:hover{color:var(--foreground,#ededed);background:color-mix(in srgb,var(--foreground,#ededed) 4%,transparent)}
    .agy-tab[aria-selected="true"]{color:var(--foreground,#ededed)}
    .agy-tab[aria-selected="true"]::after{content:"";position:absolute;left:8px;right:8px;bottom:-1px;height:2px;border-radius:2px 2px 0 0;background:var(--primary,var(--agy-primary-fb))}
    .agy-tab-panel{display:flex;flex-direction:column;gap:16px}
    .agy-form-section{display:flex;flex-direction:column;gap:0}
    .agy-form-section-head{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-bottom:12px;padding-bottom:8px;border-bottom:1px solid var(--border,rgb(255 255 255 / 0.06))}
    .agy-form-section-actions{display:inline-flex;align-items:center;gap:8px;margin-left:auto}
    .agy-form-section-title{margin:0;font-size:var(--text-sm,12px);line-height:1.333333;font-weight:var(--font-weight-medium,500);color:var(--secondary-foreground,#bcbdc6);letter-spacing:0}
    .agy-inline-note{margin:-4px 0 12px;font-size:var(--text-sm,12px);line-height:1.4;color:var(--muted-foreground,var(--agy-muted-fb))}
    .agy-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}
    .agy-grid-3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 12px}
    .agy-span-all{grid-column:1 / -1}
    @keyframes agy-discovery-enter{from{opacity:0;transform:translateY(-2px)}to{opacity:1;transform:translateY(0)}}
    .agy-discovery-panel{display:flex;flex-direction:column;gap:8px;margin:0 0 12px;padding:12px;border:1px solid var(--border,rgb(255 255 255 / 0.1));border-radius:var(--radius-lg,8px);background:var(--muted,rgb(255 255 255 / 0.025));animation:agy-discovery-enter 160ms cubic-bezier(0.22,1,0.36,1)}
    .agy-discovery-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
    .agy-discovery-title{display:inline-flex;align-items:baseline;gap:8px;font-size:var(--text-sm,12px);font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed)}
    .agy-discovery-total{font-size:var(--text-xs,11px);font-weight:var(--font-weight-normal,400);color:var(--muted-foreground,var(--agy-muted-fb));font-variant-numeric:tabular-nums}
    .agy-discovery-search-wrap{position:relative;display:flex;align-items:center}
    #agy-modal-overlay .agy-discovery-search-wrap input{height:32px;padding:0 28px 0 32px;border-radius:var(--radius-md,4px);background-color:var(--card,#161618)}
    #agy-discovery-search::-webkit-search-cancel-button{-webkit-appearance:none;appearance:none}
    .agy-discovery-search-icon{position:absolute;left:8px;display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;color:var(--muted-foreground,var(--agy-muted-fb));pointer-events:none;opacity:0.78}
    .agy-discovery-search-icon svg{width:14px;height:14px;display:block}
    .agy-discovery-search-clear{appearance:none;position:absolute;right:4px;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:none;border-radius:4px;background:transparent;color:var(--muted-foreground,var(--agy-muted-fb));font-size:var(--text-base,14px);line-height:1;cursor:pointer;transition:color 140ms cubic-bezier(0.22,1,0.36,1),background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-discovery-search-clear:hover{color:var(--foreground,#ededed);background:color-mix(in srgb,var(--foreground,#ededed) 8%,transparent)}
    .agy-discovery{display:flex;flex-direction:column;gap:8px;margin:0;min-width:0}
    .agy-discovery-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:0}
    .agy-discovery-summary{font-size:var(--text-xs,11px);color:var(--muted-foreground,var(--agy-muted-fb));font-variant-numeric:tabular-nums}
    .agy-discovery-list{display:flex;flex-direction:column;gap:2px;max-height:176px;overflow-y:auto;padding:2px;margin:0;border:1px solid var(--border,rgb(255 255 255 / 0.06));border-radius:var(--radius-md,4px);background:color-mix(in srgb,var(--card,#161618) 65%,transparent);scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--foreground,#ededed) 20%,transparent) transparent}
    .agy-discovery-empty{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:12px;color:var(--muted-foreground,var(--agy-muted-fb));font-size:var(--text-sm,12px)}
    .agy-discovery-empty p{margin:0}
    .agy-choice{display:flex;align-items:center;gap:8px;padding:0 4px 0 8px;border:1px solid transparent;border-radius:4px;min-width:0;transition:background-color 140ms cubic-bezier(0.22,1,0.36,1),border-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-choice:hover{background:color-mix(in srgb,var(--foreground,#ededed) 5%,transparent)}
    .agy-choice[data-picked="true"]{background:color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 10%,transparent);border-color:color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 30%,transparent)}
    .agy-choice-check{flex-shrink:0;margin:0;cursor:pointer}
    .agy-choice-pick{appearance:none;flex:1 1 auto;min-width:0;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:4px 8px;border:none;border-radius:4px;background:transparent;color:var(--foreground,#ededed);font-family:var(--font-sans,inherit);font-size:var(--text-sm,12px);line-height:1.3;text-align:left;cursor:pointer}
    .agy-choice-main{display:flex;align-items:baseline;gap:8px;min-width:0;flex:1 1 auto;overflow:hidden}
    .agy-choice-name{font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex-shrink:0;max-width:48%}
    .agy-choice-id{font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:var(--text-xs,11px);color:var(--muted-foreground,var(--agy-muted-fb));white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
    .agy-choice-id-only{font-size:var(--text-sm,12px);color:var(--foreground,#ededed)}
    .agy-choice-meta{display:inline-flex;align-items:center;gap:8px;flex-shrink:0;font-size:var(--text-xs,11px);color:var(--muted-foreground,var(--agy-muted-fb));font-variant-numeric:tabular-nums;white-space:nowrap}
    .agy-choice-cue{font-size:var(--text-xs,11px);font-weight:var(--font-weight-medium,500);color:var(--muted-foreground,var(--agy-muted-fb));opacity:0;min-width:48px;text-align:right;transition:opacity 140ms cubic-bezier(0.22,1,0.36,1),color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-choice:hover .agy-choice-cue,.agy-choice-pick:focus-visible .agy-choice-cue{opacity:1;color:var(--foreground,#ededed)}
    .agy-choice[data-picked="true"] .agy-choice-cue{opacity:1;color:var(--primary,var(--agy-primary-ink-fb))}
    .agy-discovery-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--border,rgb(255 255 255 / 0.06))}
    .agy-discovery-pager{display:inline-flex;align-items:center;gap:4px}
    .agy-discovery-page-info{font-size:var(--text-xs,11px);color:var(--muted-foreground,var(--agy-muted-fb));padding:0 8px;font-variant-numeric:tabular-nums;white-space:nowrap}
    .agy-discovery-foot-actions{display:inline-flex;align-items:center;gap:8px;margin-left:auto}
    :where(#agy-modal-overlay,.agy-modal-overlay) .agy-btn.agy-discovery-static-disabled:disabled{cursor:default}
    .agy-effort-field{display:flex;flex-direction:column;gap:8px;margin-bottom:12px;color:var(--secondary-foreground,#bcbdc6);font-size:var(--text-sm,12px);font-weight:var(--font-weight-medium,500)}
    .agy-effort-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
    .agy-effort-checks{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
    .agy-effort-check{display:inline-flex;align-items:center;gap:8px;padding:8px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-md,6px);background:var(--muted,rgb(255 255 255 / 0.03));color:var(--foreground,#ededed);font-size:var(--text-sm,12px);font-weight:var(--font-weight-normal,400);cursor:pointer;transition:border-color 140ms cubic-bezier(0.22,1,0.36,1),background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-effort-check:hover{border-color:color-mix(in srgb,var(--foreground,#ededed) 18%,transparent);background:color-mix(in srgb,var(--foreground,#ededed) 6%,transparent)}
    .agy-check-row{display:flex;align-items:center;gap:8px;padding:8px 12px;margin-bottom:8px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-md,6px);background:var(--muted,rgb(255 255 255 / 0.03));color:var(--foreground,#ededed);font-size:var(--text-sm,12px);cursor:pointer}
    .agy-stat-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:12px 0}
    .agy-stat-card{display:flex;flex-direction:column;gap:2px;padding:8px 12px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);background:var(--muted,rgb(255 255 255 / 0.03))}
    .agy-stat-label{font-size:var(--text-xs,11px);color:var(--muted-foreground,var(--agy-muted-fb))}
    .agy-stat-value{font-size:var(--text-lg,16px);font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed);font-variant-numeric:tabular-nums}
    .agy-code-preview{margin:4px 0 0;padding:12px;max-height:280px;overflow:auto;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);background:color-mix(in srgb,var(--foreground,#ededed) 4%,var(--card,#161618));font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:var(--text-xs,11px);line-height:1.5;color:var(--secondary-foreground,#bcbdc6);white-space:pre-wrap;word-break:break-word}
    #agy-modal-overlay details,.agy-modal-overlay details{border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);margin:0;padding:12px;background:var(--muted,rgb(255 255 255 / 0.02))}
    #agy-modal-overlay summary,.agy-modal-overlay summary{cursor:pointer;font-size:var(--text-compact,13px);font-weight:var(--font-weight-medium,500);color:var(--secondary-foreground,#bcbdc6);user-select:none}
    #agy-modal-overlay details[open]>summary,.agy-modal-overlay details[open]>summary{margin-bottom:12px;color:var(--foreground,#ededed)}
    .agy-subcard{padding:12px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);background:var(--muted,rgb(255 255 255 / 0.025));margin-bottom:12px}
    .agy-fleet{margin:0;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-xl,12px);padding:12px 16px;background:color-mix(in srgb,var(--card,#161618) 55%,transparent);min-width:0}.agy-fleet-table{width:100%;border-collapse:separate;border-spacing:0 8px;text-align:left;table-layout:fixed}.agy-fleet-table td{padding:0}.agy-fleet-card{background:transparent;border:none;border-top:1px solid var(--border,rgb(255 255 255 / 0.06));border-radius:0;padding:12px 0 0;min-width:0}.agy-fleet-card-header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.agy-fleet-card-header .agy-actions{margin:0}.agy-fleet-label{font-size:var(--text-base,14px);font-weight:var(--font-weight-medium,500);overflow-wrap:anywhere}.agy-fleet-pools{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:8px;margin-top:8px}.agy-fleet-pool{border:1px solid var(--border,rgb(255 255 255 / 0.06));border-radius:var(--radius-lg,8px);padding:12px;background:var(--muted,rgb(255 255 255 / 0.02));min-width:0}.agy-fleet-pool .agy-actions{margin-bottom:0}.agy-fleet-account-state{margin-top:4px}.agy-pool-badge{display:inline-block;padding:2px 8px;border-radius:4px;background:var(--secondary,rgb(255 255 255 / 0.075));color:var(--secondary-foreground,#bcbdc6);font-size:var(--text-xs,11px);font-weight:var(--font-weight-medium,500)}.agy-pool-preferred,.agy-plan-pro{color:var(--success,var(--agy-success-fb))}.agy-pool-disabled{color:var(--error,var(--agy-error-fb))}.agy-fleet-quotas{display:grid;gap:8px;margin:8px 0}.agy-quota-group{display:grid;gap:4px}.agy-quota-group-title{font-size:var(--text-xs,11px);font-weight:var(--font-weight-medium,500);color:var(--secondary-foreground,#bcbdc6)}.agy-quota-bucket{min-width:0}.agy-quota-heading{display:flex;justify-content:space-between;gap:8px;font-size:var(--text-sm,12px);flex-wrap:wrap;font-variant-numeric:tabular-nums}.agy-quota-bucket progress{display:block;width:100%;height:6px;margin:4px 0;accent-color:var(--success,var(--agy-success-fb))}.agy-quota-bucket[data-exhausted="true"] progress{accent-color:var(--error,var(--agy-error-fb))}.agy-quota-bucket[data-exhausted="true"] .agy-quota-value{color:var(--error,var(--agy-error-fb))}.agy-quota-reset{font-size:var(--text-xs,11px);color:var(--muted-foreground,var(--agy-muted-fb));font-variant-numeric:tabular-nums}.agy-fleet-fallback{display:flex;align-items:center;gap:8px;font-size:var(--text-sm,12px)}.agy-fleet-fallback input{width:auto!important;accent-color:var(--success,var(--agy-success-fb))}.agy-fleet-details[hidden]{display:none}
    #agy-fleet-target-pool{font:inherit;color:inherit;background:var(--muted,rgb(255 255 255 / 0.04));border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);padding:4px 8px;max-width:240px}#agy-fleet-target-pool option{background:var(--card,#161618);color:var(--foreground,#ededed)}
    .agy-model-search-box{padding:4px 4px 8px}
    .agy-model-search-input{box-sizing:border-box;width:100%;font-family:var(--font-sans,inherit);font-size:var(--text-compact,13px);line-height:var(--text-compact--line-height,1.428571);color:var(--foreground,inherit);background:var(--muted,rgb(255 255 255 / 0.04));border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);padding:8px 12px;outline:none;box-shadow:none;transition:border-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-model-search-input::placeholder{color:var(--placeholder,var(--muted-foreground,var(--agy-muted-fb)))}
    .agy-model-search-input:focus{outline:none;border-color:var(--primary,var(--agy-primary-fb));box-shadow:0 0 0 1px var(--focus-ring-color,color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 38%,transparent))}
    .agy-model-search-input:focus-visible{outline:2px solid var(--nux-focus-ring,var(--focus-ring-color,color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 50%,transparent)));outline-offset:1px}
    .agy-model-no-results{padding:8px;color:var(--muted-foreground,var(--agy-muted-fb));font-size:var(--text-sm,12px)}
    .agy-trigger-effort{opacity:0.7;font-weight:inherit;flex-shrink:0;white-space:nowrap}
    .opacity-70>.agy-trigger-effort{opacity:1}
    .agy-custom-model-icon{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;flex:none;pointer-events:none;vertical-align:middle}
    .agy-custom-model-icon svg{width:14px;height:14px;display:block}
    [data-agy-icon-slot="true"]{display:inline-flex!important;align-items:center;justify-content:center;flex:none!important;line-height:0}
    [data-agy-icon-overlay="true"]{position:relative}
    .agy-custom-model-icon[data-overlay="true"]{position:absolute;left:8px;top:50%;transform:translateY(-50%)}
    .agy-custom-model-icon.agy-trigger-icon{margin-right:4px}
    .agy-reasoning-control{display:inline-flex;align-items:center;flex:1 1 auto;min-width:0;margin-left:0;gap:8px;pointer-events:none}
    .agy-reasoning-value{flex:none;margin-left:0;font-size:var(--text-sm,12px);font-weight:var(--font-weight-normal,400);line-height:var(--text-sm--line-height,1.333333);color:inherit;opacity:0.7;white-space:nowrap;pointer-events:none}
    [data-testid="orchestrator-picker-row"] .agy-reasoning-value{font-size:inherit;line-height:inherit}
    .flex[data-agy-reasoning-row]>:first-child:not(.agy-custom-model-icon):not([data-agy-icon-slot="true"]),.flex[data-agy-reasoning-row]>.agy-custom-model-icon+*,.flex[data-agy-reasoning-row]>[data-agy-icon-slot="true"]+*{flex:0 1 auto;min-width:0;overflow:hidden}
    .flex[data-agy-reasoning-row]>.agy-reasoning-control{display:contents}
    .flex[data-agy-reasoning-row]>[data-agy-effort-accessory]{order:2;margin-inline-start:auto;display:inline-flex;align-items:center;justify-content:center}
    .flex[data-agy-reasoning-row]>.agy-reasoning-control>.agy-reasoning-trigger{order:2;margin-inline-start:auto}
    [data-agy-effort-selected="true"]>.agy-reasoning-control>.agy-reasoning-trigger{display:none}
    [data-agy-effort-selected="true"]:is(:hover,:focus,:focus-visible,:focus-within,[data-highlighted],[data-agy-effort-open="true"])>[data-agy-effort-accessory]{display:none!important}
    [data-agy-effort-selected="true"]:is(:hover,:focus,:focus-visible,:focus-within,[data-highlighted],[data-agy-effort-open="true"])>.agy-reasoning-control>.agy-reasoning-trigger{display:inline-flex!important}
    .agy-reasoning-trigger{appearance:none;display:inline-flex;align-items:center;justify-content:center;margin-left:auto;padding:0 0 0 4px;width:auto;height:14px;border:none;border-radius:4px;background:transparent;color:inherit;opacity:0.5;cursor:pointer;flex-shrink:0;pointer-events:auto;outline:none;transition:opacity 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-reasoning-trigger:hover,.agy-reasoning-trigger[aria-expanded="true"],.agy-reasoning-trigger[data-expanded="true"],.agy-reasoning-trigger:focus-visible{opacity:0.9}
    .agy-reasoning-trigger:focus-visible{outline:2px solid var(--nux-focus-ring,var(--focus-ring-color,color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 50%,transparent)));outline-offset:2px}
    .agy-reasoning-trigger[aria-disabled="true"],.agy-reasoning-trigger[data-disabled="true"],.agy-reasoning-trigger:disabled,.agy-reasoning-option:disabled{opacity:.45;cursor:wait}
    .agy-reasoning-panel{box-sizing:border-box;position:fixed;inset:auto;margin:0;z-index:6000;display:flex;flex-direction:column;gap:2px;min-width:160px;max-width:224px;padding:4px;border:1px solid var(--glass-border,var(--border,rgb(255 255 255 / 0.085)));border-radius:var(--radius-lg,10px);background-color:var(--glass,var(--card,#161618));color:var(--foreground,inherit);font-family:var(--font-sans,inherit);font-size:var(--text-compact,13px);line-height:var(--text-compact--line-height,1.428571);font-weight:var(--font-weight-normal,400);box-shadow:inset 0 1px 0 var(--glass-highlight,rgb(255 255 255 / 0.085)),var(--glass-shadow,0 4px 6px -1px rgb(0 0 0 / 0.25));outline:none;overflow:visible;opacity:1;transform:translateX(0) scaleX(1);transition:opacity 150ms cubic-bezier(0.22,1,0.36,1),transform 150ms cubic-bezier(0.22,1,0.36,1)}
    .agy-reasoning-panel[data-side="right"]{transform-origin:left top}
    .agy-reasoning-panel[data-side="left"]{transform-origin:right top}
    .agy-reasoning-panel[data-starting-style]{opacity:0;transform:translateY(-8px) scaleY(0.95)}
    .agy-reasoning-panel[data-side="right"][data-starting-style]{transform:translateX(-8px) scaleX(0.95)}
    .agy-reasoning-panel[data-side="left"][data-starting-style]{transform:translateX(8px) scaleX(0.95)}
    .agy-reasoning-panel[data-instant]{transition:none!important}
    .agy-reasoning-panel::before{content:"";position:absolute;top:0;bottom:0;width:12px}
    .agy-reasoning-panel[data-side="right"]::before{left:-12px}
    .agy-reasoning-panel[data-side="left"]::before{right:-12px}
    .agy-reasoning-header{position:relative;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;padding:4px 8px;font-size:var(--text-sm,12px);font-weight:var(--font-weight-medium,500);line-height:var(--text-sm--line-height,1.333333);color:var(--muted-foreground,var(--agy-muted-fb));user-select:none}
    .agy-reasoning-info{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;margin:0;border:none;border-radius:4px;background:transparent;flex-shrink:0;color:var(--muted-foreground,var(--agy-muted-fb));cursor:pointer;outline:none;transition:color 140ms cubic-bezier(0.22,1,0.36,1),background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-reasoning-info:hover,.agy-reasoning-info:focus-visible,.agy-reasoning-info[aria-expanded="true"]{color:var(--foreground,#ededed);background-color:var(--secondary,rgb(255 255 255 / 0.075))}
    .agy-reasoning-info:focus-visible{outline:2px solid var(--nux-focus-ring,var(--focus-ring-color,color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 50%,transparent)));outline-offset:1px}
    .agy-reasoning-tooltip{position:absolute;bottom:calc(100% + 8px);right:0;z-index:6010;width:max-content;max-width:min(224px,calc(100vw - 16px));padding:8px 12px;border:1px solid var(--glass-border,var(--border,rgb(255 255 255 / 0.085)));border-radius:var(--radius-lg,8px);background-color:var(--glass,var(--card,#161618));color:var(--secondary-foreground,#bcbdc6);font-family:var(--font-sans,inherit);font-size:var(--text-sm,12px);line-height:1.4;font-weight:var(--font-weight-normal,400);box-shadow:inset 0 1px 0 var(--glass-highlight,rgb(255 255 255 / 0.085)),var(--glass-shadow,0 4px 6px -1px rgb(0 0 0 / 0.25));white-space:normal;text-align:left;user-select:text;pointer-events:auto}
    .agy-reasoning-panel[data-side="right"] .agy-reasoning-tooltip{left:0;right:auto}
    .agy-reasoning-tooltip[data-placement="bottom"]{top:calc(100% + 4px);bottom:auto}
    .agy-reasoning-tooltip[hidden]{display:none!important}
    .agy-reasoning-options{display:flex;flex-direction:column;gap:2px;overflow-y:auto;min-height:0}
    .agy-reasoning-option{appearance:none;display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;box-sizing:border-box;font-family:inherit;font-size:var(--text-compact,13px);font-weight:var(--font-weight-normal,400);line-height:var(--text-compact--line-height,1.428571);color:var(--secondary-foreground,#bcbdc6);background:transparent;border:none;border-radius:var(--radius-md,6px);padding:4px 8px;cursor:pointer;text-align:left;white-space:nowrap;user-select:none;outline:none;transition:background-color 140ms cubic-bezier(0.22,1,0.36,1),color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-reasoning-option:hover,.agy-reasoning-option:focus-visible{background-color:var(--secondary,rgb(255 255 255 / 0.075));color:var(--foreground,#ededed)}
    .agy-reasoning-option:focus-visible{outline:2px solid var(--nux-focus-ring,var(--focus-ring-color,color-mix(in srgb,var(--primary,var(--agy-primary-fb)) 50%,transparent)));outline-offset:-2px}
    .agy-reasoning-option[aria-checked="true"]{color:var(--foreground,#ededed)}
    .agy-reasoning-check{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;margin-left:16px;flex-shrink:0;color:inherit;opacity:0}
    .agy-reasoning-check[data-selected="true"]{opacity:1}
    .agy-reasoning-error{flex-shrink:0;padding:4px 8px 2px;font-size:var(--text-sm,12px);color:var(--error,var(--agy-error-fb));overflow-wrap:anywhere}.agy-reasoning-error:empty{display:none}
    .agy-pill-swarm{color:var(--agy-brand-start,#34d399);font-weight:var(--font-weight-medium,500)}
    .agy-role-list{display:flex;flex-direction:column;gap:8px;max-height:320px;overflow-y:auto}
    .agy-role-counters{font-variant-numeric:tabular-nums}
    .agy-role-meta{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
    .agy-role-badge{font-size:var(--text-xs,11px)}
    .agy-role-actions{flex-shrink:0}
    .agy-swarm-callout{display:flex;flex-direction:column;gap:6px}
    .agy-swarm-radiogroup{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px}
    .agy-swarm-radio{min-width:96px}
    .agy-swarm-chips{display:flex;flex-direction:column;gap:8px;margin-top:8px}
    .agy-swarm-default-row{margin-top:4px}
    .agy-chip{display:inline-flex;align-items:center;gap:4px;padding:2px 6px 2px 10px;border:1px solid var(--border,rgb(255 255 255 / 0.12));border-radius:9999px;background:var(--muted,rgb(255 255 255 / 0.04));color:var(--secondary-foreground,#bcbdc6);font-size:var(--text-xs,11px)}
    .agy-chip-label{white-space:nowrap}
    .agy-chip-status{color:var(--agy-warn-fb,#e5a93c)}
    .agy-btn.agy-button-xs.agy-chip-remove{width:18px;height:18px;padding:0;border-radius:9999px}
    .agy-preview-cards{margin:4px 0 8px}
    .agy-preview-note{margin:0 0 8px}
    @media(max-width:680px){.agy-controls-card{grid-template-columns:1fr}.agy-control-row{border-left:none;border-top:1px solid var(--border,rgb(255 255 255 / 0.06))}.agy-controls-card>.agy-control-row:first-child{border-top:none}.agy-grid,.agy-grid-3{grid-template-columns:1fr}.agy-effort-checks,.agy-stat-grid,.agy-preview-cards{grid-template-columns:repeat(2,minmax(0,1fr))}.agy-modal-head,.agy-modal-body,.agy-modal-foot{padding-left:16px;padding-right:16px}.agy-row .agy-actions,.agy-role-row .agy-role-actions{width:100%}.agy-swarm-radiogroup{gap:6px}.agy-choice-specs{display:none}}
    @media(prefers-reduced-motion:reduce){#agy-custom-models-section *,#agy-apply-notice,#agy-modal-overlay *,.agy-modal-overlay *,#agy-update-toast,#agy-update-toast *,.agy-reasoning-panel,.agy-reasoning-panel *,.agy-reasoning-trigger,.agy-model-search-input,.agy-chip,.agy-chip-remove,.agy-swarm-radio,.agy-role-row{transition:none!important;animation:none!important}}
  `;
    document.head.append(style);
}
let tooltipGlobalListenersInstalled = false;
let activeTooltipOwner;
function hideUiTooltip() {
    activeTooltipOwner = undefined;
    const tip = document.getElementById('agy-ui-tooltip');
    if (tip)
        tip.hidden = true;
}
function ensureUiTooltip() {
    let tip = document.getElementById('agy-ui-tooltip');
    if (!tip) {
        tip = element('div', 'agy-ui-tooltip');
        tip.id = 'agy-ui-tooltip';
        tip.setAttribute('role', 'tooltip');
        tip.hidden = true;
        (0, i18n_1.protectUiRoot)(tip);
        document.body.append(tip);
    }
    if (!tooltipGlobalListenersInstalled) {
        tooltipGlobalListenersInstalled = true;
        (0, i18n_1.registerTooltipSyncHandler)(() => {
            const openTip = document.getElementById('agy-ui-tooltip');
            if (!openTip || openTip.hidden || !activeTooltipOwner)
                return;
            if (!activeTooltipOwner.isConnected) {
                activeTooltipOwner = undefined;
                openTip.hidden = true;
                return;
            }
            (0, i18n_1.protectUiRoot)(openTip);
            (0, i18n_1.setUiElementText)(openTip, activeTooltipOwner.dataset.agyTooltip || '');
        });
        window.addEventListener('scroll', hideUiTooltip, true);
        window.addEventListener('pointerdown', hideUiTooltip, true);
        window.addEventListener('keydown', (event) => {
            if (event.key === 'Escape')
                hideUiTooltip();
        });
        window.addEventListener('pagehide', hideUiTooltip);
    }
    return tip;
}
function attachTooltip(node, text) {
    const formatted = (0, i18n_1.formatUiMessage)(text);
    node.dataset.agyTooltip = formatted;
    node.setAttribute('aria-description', formatted);
    (0, i18n_1.registerTooltipBinding)(node, text);
    if (activeTooltipOwner === node) {
        const openTip = document.getElementById('agy-ui-tooltip');
        if (openTip && !openTip.hidden) {
            (0, i18n_1.protectUiRoot)(openTip);
            (0, i18n_1.setUiElementText)(openTip, formatted);
        }
    }
    if (node.dataset.agyTooltipBound === '1')
        return node;
    node.dataset.agyTooltipBound = '1';
    const show = () => {
        const content = node.dataset.agyTooltip;
        if (!content || !node.isConnected)
            return;
        const tip = ensureUiTooltip();
        activeTooltipOwner = node;
        (0, i18n_1.protectUiRoot)(tip);
        (0, i18n_1.setUiElementText)(tip, content);
        tip.style.left = '0px';
        tip.style.top = '0px';
        tip.hidden = false;
        const rect = node.getBoundingClientRect();
        const tipRect = tip.getBoundingClientRect();
        const width = tipRect.width || 220;
        const height = tipRect.height || 36;
        const viewportH = window.innerHeight || 768;
        const rawTop = rect.top >= height + 16 ? rect.top - height - 8 : rect.bottom + 8;
        const maxTop = Math.max(8, viewportH - height - 8);
        const top = Math.max(8, Math.min(rawTop, maxTop));
        const rawLeft = rect.left + rect.width / 2 - width / 2;
        const maxLeft = Math.max(8, (window.innerWidth || 1024) - width - 8);
        const left = Math.max(8, Math.min(rawLeft, maxLeft));
        tip.style.top = `${Math.round(top)}px`;
        tip.style.left = `${Math.round(left)}px`;
    };
    node.addEventListener('mouseenter', show);
    node.addEventListener('focus', show);
    node.addEventListener('mouseleave', hideUiTooltip);
    node.addEventListener('blur', hideUiTooltip);
    return node;
}
const activeModals = [];
let modalKeyListenerInstalled = false;
let modalStackSeq = 0;
function pruneDisconnectedModals() {
    for (let i = activeModals.length - 1; i >= 0; i--) {
        if (!activeModals[i].overlay.isConnected)
            activeModals.splice(i, 1);
    }
}
function syncModalKeyListener() {
    pruneDisconnectedModals();
    if (activeModals.length > 0 && !modalKeyListenerInstalled) {
        document.addEventListener('keydown', onModalDocumentKeyDown);
        modalKeyListenerInstalled = true;
    }
    else if (activeModals.length === 0 && modalKeyListenerInstalled) {
        document.removeEventListener('keydown', onModalDocumentKeyDown);
        modalKeyListenerInstalled = false;
    }
}
function onModalDocumentKeyDown(event) {
    pruneDisconnectedModals();
    const top = activeModals[activeModals.length - 1];
    if (!top) {
        syncModalKeyListener();
        return;
    }
    if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        top.close();
        return;
    }
    if (event.key !== 'Tab')
        return;
    const controls = Array.from(top.card.querySelectorAll('a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex]:not([tabindex="-1"]),[contenteditable="true"]')).filter((node) => !node.closest('[hidden]') &&
        node.tabIndex !== -1 &&
        (!node.closest('details:not([open])') || Boolean(node.closest('summary'))));
    if (controls.length === 0) {
        event.preventDefault();
        top.card.tabIndex = -1;
        top.card.focus();
        return;
    }
    const first = controls[0];
    const last = controls[controls.length - 1];
    const active = document.activeElement;
    if (!active || !top.card.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
    }
    else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
    }
    else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
    }
}
function openModal(state, title, options) {
    hideUiTooltip();
    pruneDisconnectedModals();
    const stacked = options?.stacked === true && activeModals.length > 0;
    let previousFocus = document.activeElement;
    if (!stacked) {
        state.cancelModalOperation?.();
        state.cancelModalOperation = undefined;
        for (const existing of [...activeModals]) {
            if (existing.overlay.contains(previousFocus))
                previousFocus = null;
            existing.overlay.remove();
        }
        activeModals.length = 0;
        document.getElementById('agy-modal-overlay')?.remove();
    }
    const stackId = ++modalStackSeq;
    const overlay = element('div', stacked ? 'agy-modal-overlay agy-modal-stacked' : 'agy-modal-overlay');
    if (!stacked)
        overlay.id = 'agy-modal-overlay';
    (0, i18n_1.protectUiRoot)(overlay);
    const card = element('div', 'agy-modal-card agy-dialog');
    if (!stacked)
        card.id = 'agy-modal-card';
    if (options?.size && options.size !== 'md')
        card.dataset.size = options.size;
    const titleId = stacked ? `agy-modal-title-${stackId}` : 'agy-modal-title';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', titleId);
    const header = element('div', 'agy-modal-head agy-toolbar');
    const headCopy = element('div', 'agy-modal-head-copy');
    const heading = element('h2', '', title);
    heading.id = titleId;
    const subtitle = element('p', 'agy-modal-subtitle', options?.subtitle || '');
    headCopy.append(heading, subtitle);
    const entry = {
        overlay,
        card,
        close: () => {
            if (!overlay.isConnected)
                return;
            hideUiTooltip();
            if (!stacked) {
                state.cancelModalOperation?.();
                state.cancelModalOperation = undefined;
            }
            const idx = activeModals.indexOf(entry);
            if (idx >= 0)
                activeModals.splice(idx, 1);
            overlay.remove();
            syncModalKeyListener();
            if (previousFocus?.isConnected) {
                previousFocus.focus({ preventScroll: true });
            }
            else {
                const parent = activeModals[activeModals.length - 1];
                parent?.card.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
            }
        },
    };
    const close = entry.close;
    const closeBtn = button((0, i18n_1.message)('common.close'), close, undefined, false, 'xs', { bypassBusyGuard: true });
    closeBtn.classList.add('agy-btn-ghost');
    header.append(headCopy, closeBtn);
    const body = element('div', 'agy-modal-body');
    const status = statusNode();
    status.classList.add('agy-modal-status');
    const footer = element('div', 'agy-modal-foot');
    card.append(header, body, status, footer);
    overlay.append(card);
    let pointerDownInsideCard = false;
    overlay.addEventListener('mousedown', (event) => {
        pointerDownInsideCard = event.target !== overlay;
    });
    overlay.addEventListener('click', (event) => {
        const blocked = pointerDownInsideCard;
        pointerDownInsideCard = false;
        if (event.target === overlay && !blocked)
            close();
    });
    activeModals.push(entry);
    document.body.append(overlay);
    syncModalKeyListener();
    closeBtn.focus();
    return {
        body,
        status,
        footer,
        close,
        setSubtitle: (text) => {
            (0, i18n_1.setUiElementText)(subtitle, text);
        },
    };
}
function openConfirmModal(state, options) {
    const { body, status, footer, close } = openModal(state, options.title, {
        subtitle: options.subtitle,
        size: options.size ?? 'sm',
        stacked: options.stacked,
    });
    body.append(element('p', '', options.message));
    if (options.detail)
        body.append(element('p', 'agy-muted', options.detail));
    const cancelBtn = button(options.cancelLabel ?? (0, i18n_1.message)('common.cancel'), close, undefined, false, 'sm', {
        bypassBusyGuard: true,
    });
    const confirmBtn = button(options.confirmLabel, async () => {
        await options.onConfirm(status, close);
    }, status, options.tone === 'primary', 'sm');
    if (options.tone === 'danger')
        confirmBtn.classList.add('agy-btn-danger');
    const actions = element('div', 'agy-actions');
    actions.append(cancelBtn, confirmBtn);
    footer.append(element('span'), actions);
    confirmBtn.focus();
    return { close };
}
const nonSettingsContent = '#agy-custom-models-section,#agy-modal-overlay,.agy-modal-overlay,#agy-update-toast,#agy-ui-tooltip,.agy-reasoning-panel,' +
    'button,nav,[role="tablist"],article,[role="article"],pre,code,' +
    '[data-testid="conversation-view"],[data-testid="autoscroll-viewport"],[role="log"]';
function isSettingsContent(node) {
    if (node.closest(nonSettingsContent))
        return false;
    for (let ancestor = node; ancestor; ancestor = ancestor.parentElement) {
        if (ancestor.hidden || ancestor.getAttribute('aria-hidden') === 'true')
            return false;
        const style = window.getComputedStyle(ancestor);
        if (style.display === 'none' || style.visibility === 'hidden')
            return false;
    }
    return true;
}
function isVisibleActionButton(node) {
    if (node.hidden || node.getAttribute('aria-hidden') === 'true')
        return false;
    const style = window.getComputedStyle(node);
    return style.display !== 'none' && style.visibility !== 'hidden';
}
function findRefreshButton(root) {
    return (Array.from(root.querySelectorAll('button')).find((node) => !node.closest('#agy-custom-models-section') &&
        isVisibleActionButton(node) &&
        isSettingsContent(node.parentElement || node) &&
        ((0, host_dom_labels_1.matchesHostLabel)('refresh', node.textContent) ||
            (0, host_dom_labels_1.matchesHostLabel)('refreshQuota', node.textContent) ||
            (0, host_dom_labels_1.matchesHostLabel)('refresh', node.getAttribute('aria-label')) ||
            (0, host_dom_labels_1.matchesHostLabelPrefix)('refreshQuota', node.getAttribute('aria-label')) ||
            (0, host_dom_labels_1.matchesHostLabel)('refresh', node.title) ||
            (0, host_dom_labels_1.matchesHostLabelPrefix)('refreshQuota', node.title))) || null);
}
function captureScrollPosition(node) {
    const positions = new Map();
    for (let parent = node; parent; parent = parent.parentElement)
        positions.set(parent, { top: parent.scrollTop, left: parent.scrollLeft });
    const scrollingElement = document.scrollingElement;
    if (scrollingElement && !positions.has(scrollingElement))
        positions.set(scrollingElement, { top: scrollingElement.scrollTop, left: scrollingElement.scrollLeft });
    return () => {
        for (const [element, position] of positions) {
            if (!element.isConnected)
                continue;
            element.scrollTop = position.top;
            element.scrollLeft = position.left;
        }
    };
}
  },
  './roles-swarm-modal': function (exports, module) {
Object.defineProperty(exports, "__esModule", { value: true });
exports.getSwarmSuggestedMode = getSwarmSuggestedMode;
exports.isModelInSwarm = isModelInSwarm;
exports.computeNextSwarmConfigForToggle = computeNextSwarmConfigForToggle;
exports.computeOverlayEffectiveRoles = computeOverlayEffectiveRoles;
exports.computeOverlayEffectiveSwarm = computeOverlayEffectiveSwarm;
exports.beginRolesConfigGeneration = beginRolesConfigGeneration;
exports.publishRolesConfigIfCurrent = publishRolesConfigIfCurrent;
exports.openRolesSwarmModal = openRolesSwarmModal;
const types_1 = __load("./types");
const theme_and_dom_1 = __load("./theme-and-dom");
const i18n_1 = __load("./i18n");
function getSwarmSuggestedMode(config) {
    if (config?.includeCustomInSwarmSuggestedModels !== true)
        return 'off';
    if (config.swarmSuggestedModels === undefined)
        return 'all';
    return config.swarmSuggestedModels.length ? 'selected' : 'off';
}
function isModelInSwarm(model, config) {
    if (model.enabled === false)
        return false;
    const mode = getSwarmSuggestedMode(config);
    return mode === 'all' || (mode === 'selected' && Boolean(config?.swarmSuggestedModels?.includes(model.name)));
}
function computeNextSwarmConfigForToggle(baseConfig, models, targetModelName) {
    const matches = models.filter((model) => model.name === targetModelName);
    if (matches.length !== 1 || matches[0].enabled === false) {
        throw new i18n_1.UiError((0, i18n_1.message)('swarm.unavailableOrAmbiguous'));
    }
    const mode = getSwarmSuggestedMode(baseConfig);
    let selected;
    if (mode === 'all') {
        const enabled = models.filter((model) => model.enabled !== false);
        if (enabled.length > 64)
            throw new i18n_1.UiError((0, i18n_1.message)('swarm.max64Enabled'));
        if (enabled.some((model) => model.name !== targetModelName && models.filter((item) => item.name === model.name).length !== 1)) {
            throw new i18n_1.UiError((0, i18n_1.message)('swarm.ambiguousDuplicates'));
        }
        selected = [...new Set(enabled.map((model) => model.name))].filter((name) => name !== targetModelName);
    }
    else if (mode === 'selected') {
        const current = baseConfig.swarmSuggestedModels ?? [];
        selected = current.includes(targetModelName)
            ? current.filter((name) => name !== targetModelName)
            : [...current, targetModelName];
        if (selected.length > 64)
            throw new i18n_1.UiError((0, i18n_1.message)('swarm.max64Selected'));
    }
    else {
        selected = [targetModelName];
    }
    const next = { ...baseConfig };
    delete next.includeCustomInSwarmSuggestedModels;
    delete next.swarmSuggestedModels;
    if (selected.length) {
        next.includeCustomInSwarmSuggestedModels = true;
        next.swarmSuggestedModels = selected;
    }
    return next;
}
const defaultRoles = {
    orchestrators: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'claude-opus-5-5'],
    executors: ['gemini-4-hydrogen', 'claude-sonnet-5-5'],
};
function verifiedIdentity(model) {
    return model.nativePickerAvailable !== false && Boolean(model.nativeModelId?.trim() && model.nativeCatalogId?.trim());
}
function computeOverlayEffectiveRoles(models, config) {
    const eligible = models.filter((model) => model.enabled !== false && verifiedIdentity(model));
    const groups = new Map();
    const parseGroup = (value) => value.match(/^(.+)-(minimal|low|medium|high|xhigh|max|ultra)$/);
    for (const model of eligible) {
        const match = parseGroup(model.nativeCatalogId ?? '');
        if (!match)
            continue;
        const suffixes = groups.get(match[1]) ?? new Set();
        suffixes.add(match[2]);
        groups.set(match[1], suffixes);
    }
    const calculate = (role, singular) => {
        const custom = [];
        for (const model of eligible) {
            if (!model.nativeRoles?.includes(singular) || !model.nativeCatalogId)
                continue;
            const id = model.nativeCatalogId;
            const match = parseGroup(id);
            const group = match && (groups.get(match[1])?.size ?? 0) >= 2 ? match[1] : undefined;
            if (config.roleIdMode !== 'group' || !group)
                custom.push(id);
            if (config.roleIdMode !== 'exact' && group)
                custom.push(group);
        }
        const excluded = new Set(config.exclude?.[role] ?? []);
        const seed = config.mode === 'replace'
            ? []
            : (config.nativeSeeds?.[role] ?? defaultRoles[role]).filter((id) => !excluded.has(id));
        const added = [...(config.pinned?.[role] ?? []), ...custom];
        return [...new Set(config.customPlacement === 'prepend' ? [...added, ...seed] : [...seed, ...added])];
    };
    return { orchestrators: calculate('orchestrators', 'orchestrator'), executors: calculate('executors', 'executor') };
}
function computeOverlayEffectiveSwarm(models, config, serverSummary) {
    if (serverSummary)
        return serverSummary;
    const mode = getSwarmSuggestedMode(config);
    const worker = config.swarmDefaultWorkerModel?.trim();
    const alias = worker?.replace(/^models\//, '') ?? '';
    const tail = (value) => value.slice(value.lastIndexOf('/') + 1);
    const tiers = worker
        ? [
            models.filter((model) => model.name === worker),
            ...(alias.trim()
                ? [
                    models.filter((model) => typeof model.nativeCatalogId === 'string' && model.nativeCatalogId.trim() === alias),
                    models.filter((model) => model.name === `models/${alias}` ||
                        [model.displayName, model.externalModelName].some((value) => value === worker || value === alias)),
                    ...(tail(alias).length > 0
                        ? [
                            models.filter((model) => [model.name, model.externalModelName].some((value) => typeof value === 'string' && tail(value) === tail(alias))),
                        ]
                        : []),
                ]
                : []),
        ]
        : [];
    const matches = tiers.find((tier) => tier.length > 0) ?? [];
    const resolved = matches.length === 1 ? matches[0] : undefined;
    const defaultWorkerStatus = !worker
        ? 'inherit'
        : !resolved
            ? 'missing'
            : resolved.enabled === false
                ? 'disabled'
                : verifiedIdentity(resolved)
                    ? 'active'
                    : 'unavailable';
    const suggestedModels = [];
    const suggestedCatalogIds = [];
    const unavailableModels = [];
    const names = mode === 'selected'
        ? (config.swarmSuggestedModels ?? [])
        : mode === 'all'
            ? models.filter((model) => model.enabled !== false).map((model) => model.name)
            : [];
    for (const name of new Set(names)) {
        const candidates = models.filter((model) => model.name === name);
        const candidate = mode === 'selected'
            ? candidates.length === 1
                ? candidates[0]
                : undefined
            : candidates.find((model) => model.enabled !== false);
        if (!candidate || candidate.enabled === false || !verifiedIdentity(candidate) || !candidate.nativeCatalogId) {
            unavailableModels.push(name);
            continue;
        }
        suggestedModels.push(name);
        const id = candidate.nativeCatalogId.trim();
        if (!suggestedCatalogIds.includes(id))
            suggestedCatalogIds.push(id);
    }
    return {
        mode,
        ...(worker ? { defaultWorkerModel: worker } : {}),
        ...(resolved && resolved.enabled !== false ? { defaultWorkerResolvedName: resolved.name } : {}),
        defaultWorkerStatus,
        suggestedModels,
        suggestedCatalogIds,
        unavailableModels,
    };
}
const CANONICAL_ROLES = ['orchestrator', 'executor'];
function readErrorMessage(error, fallback) {
    if ((0, i18n_1.isUiError)(error))
        return error.uiMessage;
    if (error && typeof error === 'object' && 'message' in error) {
        const rawMsg = error.message;
        if (typeof rawMsg === 'string') {
            const cleaned = rawMsg.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
            return cleaned || fallback;
        }
    }
    return (0, types_1.formatErrorMessage)(error, '') || fallback;
}
const CONFIG_SOURCE_MESSAGES = new Map([
    ['default', 'roles.sourceDefault'],
    ['file', 'roles.sourceFile'],
    ['corrupt-fallback', 'roles.sourceCorruptFallback'],
]);
const SWARM_MODE_MESSAGES = new Map([
    ['off', 'swarm.statModeOff'],
    ['selected', 'swarm.statModeSelected'],
    ['all', 'swarm.statModeAll'],
]);
const WORKER_STATUS_MESSAGES = new Map([
    ['inherit', 'roles.workerInherit'],
    ['active', 'roles.workerActive'],
    ['disabled', 'roles.workerDisabled'],
    ['unavailable', 'roles.workerUnavailable'],
    ['missing', 'roles.workerMissing'],
]);
function normalizeRoleList(roles) {
    if (!Array.isArray(roles))
        return [];
    const next = [];
    for (const role of CANONICAL_ROLES) {
        if (roles.includes(role))
            next.push(role);
    }
    return next;
}
function sameRoleSet(a, b) {
    const normA = normalizeRoleList(a);
    const normB = normalizeRoleList(b);
    return normA.length === normB.length && normA.every((item, idx) => item === normB[idx]);
}
function sameStringArray(a, b) {
    const listA = Array.isArray(a) ? a : [];
    const listB = Array.isArray(b) ? b : [];
    return listA.length === listB.length && listA.every((item, idx) => item === listB[idx]);
}
function sameRolePair(a, b) {
    if (!a && !b)
        return true;
    if (!a || !b)
        return false;
    const hasAOrch = a.orchestrators !== undefined;
    const hasBOrch = b.orchestrators !== undefined;
    const hasAExec = a.executors !== undefined;
    const hasBExec = b.executors !== undefined;
    if (hasAOrch !== hasBOrch || hasAExec !== hasBExec)
        return false;
    return ((!hasAOrch || sameStringArray(a.orchestrators, b.orchestrators)) &&
        (!hasAExec || sameStringArray(a.executors, b.executors)));
}
function configsEqual(a, b) {
    return (a.fallbackSynthesis === b.fallbackSynthesis &&
        a.mode === b.mode &&
        a.customPlacement === b.customPlacement &&
        a.filterByUpstreamCatalog === b.filterByUpstreamCatalog &&
        a.roleIdMode === b.roleIdMode &&
        sameRolePair(a.nativeSeeds, b.nativeSeeds) &&
        sameRolePair(a.pinned, b.pinned) &&
        sameRolePair(a.exclude, b.exclude) &&
        (a.swarmDefaultWorkerModel || undefined) === (b.swarmDefaultWorkerModel || undefined) &&
        (a.includeCustomInSwarmSuggestedModels === true) === (b.includeCustomInSwarmSuggestedModels === true) &&
        sameStringArray(a.swarmSuggestedModels, b.swarmSuggestedModels));
}
function countModelNames(models) {
    const counts = new Map();
    for (const model of models) {
        if (typeof model.name === 'string' && model.name) {
            counts.set(model.name, (counts.get(model.name) ?? 0) + 1);
        }
    }
    return counts;
}
const rolesConfigGeneration = new WeakMap();
function beginRolesConfigGeneration(state) {
    const next = (rolesConfigGeneration.get(state) ?? 0) + 1;
    rolesConfigGeneration.set(state, next);
    return next;
}
function publishRolesConfigIfCurrent(state, generation, payload) {
    if (rolesConfigGeneration.get(state) !== generation)
        return false;
    state.orchestratorRolesConfig = payload;
    return true;
}
async function openRolesSwarmModal(deps) {
    const { state, modelsChanged } = deps;
    const loadGen = beginRolesConfigGeneration(state);
    const { body, status, footer } = (0, theme_and_dom_1.openModal)(state, (0, i18n_1.message)('roles.modalTitle'), {
        subtitle: (0, i18n_1.message)('roles.modalSubtitle'),
        size: 'lg',
    });
    try {
        let current = (0, types_1.assertIpcValue)(await types_1.storageAPI.getOrchestratorRolesConfig(), (0, i18n_1.message)('roles.loadConfigError'));
        if (!current || typeof current !== 'object' || !current.config || typeof current.config !== 'object') {
            throw new i18n_1.UiError((0, i18n_1.message)('roles.loadConfigError'));
        }
        if (!body.isConnected)
            return;
        const savedModels = (0, types_1.assertIpcArray)(await types_1.storageAPI.getCustomModels(), (0, i18n_1.message)('models.loadError'));
        if (!body.isConnected)
            return;
        publishRolesConfigIfCurrent(state, loadGen, current);
        const nameCounts = countModelNames(savedModels);
        const committedRolesByName = new Map();
        const draftRolesByName = new Map();
        const resetDraftRolesFromCommitted = () => {
            draftRolesByName.clear();
            for (const [name, roles] of committedRolesByName) {
                draftRolesByName.set(name, [...roles]);
            }
        };
        for (const model of savedModels) {
            if ((nameCounts.get(model.name) ?? 0) === 1 && !committedRolesByName.has(model.name)) {
                const normalized = normalizeRoleList(model.nativeRoles);
                committedRolesByName.set(model.name, normalized);
                draftRolesByName.set(model.name, [...normalized]);
            }
        }
        const canEditRoles = () => typeof types_1.storageAPI.setNativeRoles === 'function' && Boolean(current.revision);
        let roleMutationSeq = 0;
        let mutating = false;
        let draftSwarmMode = getSwarmSuggestedMode(current.config);
        let draftSwarmSelected = Array.isArray(current.config.swarmSuggestedModels)
            ? [...current.config.swarmSuggestedModels]
            : [];
        const modelsTab = (0, theme_and_dom_1.element)('div');
        const swarmTab = (0, theme_and_dom_1.element)('div');
        const advancedTab = (0, theme_and_dom_1.element)('div');
        const previewTab = (0, theme_and_dom_1.element)('div');
        const tabs = (0, theme_and_dom_1.createSegmentedTabs)([
            { id: 'orch-models', label: (0, i18n_1.message)('roles.tabModels'), panel: modelsTab },
            { id: 'orch-swarm', label: (0, i18n_1.message)('roles.tabSwarm'), panel: swarmTab },
            { id: 'orch-advanced', label: (0, i18n_1.message)('roles.tabAdvanced'), panel: advancedTab },
            { id: 'orch-preview-tab', label: (0, i18n_1.message)('roles.tabPreview'), panel: previewTab },
        ], 'orch-models');
        body.append(tabs.nav, modelsTab, swarmTab, advancedTab, previewTab);
        // --- Tab 1: Models ---
        const modelsSection = (0, theme_and_dom_1.createFormSection)(modelsTab, (0, i18n_1.message)('roles.modelsSectionTitle'), (0, i18n_1.message)('roles.modelsSectionTip'));
        const searchInput = (0, theme_and_dom_1.field)(modelsSection, (0, i18n_1.message)('roles.filterModels'), 'agy-roles-model-search', '', 'search');
        (0, i18n_1.bindUiAttribute)(searchInput, 'placeholder', (0, i18n_1.message)('roles.filterPlaceholder'));
        const modelsToolbar = (0, theme_and_dom_1.element)('div', 'agy-toolbar');
        const modelsCounters = (0, theme_and_dom_1.element)('div', 'agy-muted agy-role-counters');
        modelsCounters.id = 'agy-roles-models-counters';
        const quickActions = (0, theme_and_dom_1.element)('div', 'agy-actions');
        const allEnabledBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs', (0, i18n_1.message)('roles.allEnabled'));
        allEnabledBtn.type = 'button';
        const clearSwarmBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs', (0, i18n_1.message)('roles.clearSwarm'));
        clearSwarmBtn.type = 'button';
        quickActions.append(allEnabledBtn, clearSwarmBtn);
        modelsToolbar.append(modelsCounters, quickActions);
        modelsSection.append(modelsToolbar);
        const readOnlyRolesNote = (0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('roles.readOnlyNote'));
        readOnlyRolesNote.hidden = canEditRoles();
        modelsSection.append(readOnlyRolesNote);
        const modelsList = (0, theme_and_dom_1.element)('div', 'agy-role-list');
        modelsList.id = 'agy-roles-models-list';
        modelsSection.append(modelsList);
        // --- Tab 2: Swarm ---
        const swarmCalloutSection = (0, theme_and_dom_1.createFormSection)(swarmTab, (0, i18n_1.message)('swarm.calloutTitle'));
        swarmCalloutSection.classList.add('agy-swarm-callout');
        swarmCalloutSection.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('swarm.calloutLine1')), (0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('swarm.calloutLine2')));
        const swarmSection = (0, theme_and_dom_1.createFormSection)(swarmTab, (0, i18n_1.message)('swarm.customSuggestionsTitle'));
        const swarmModeGroup = (0, theme_and_dom_1.element)('div', 'agy-actions agy-swarm-radiogroup');
        swarmModeGroup.id = 'agy-orch-swarm-mode';
        swarmModeGroup.setAttribute('role', 'radiogroup');
        (0, i18n_1.bindUiAttribute)(swarmModeGroup, 'aria-label', (0, i18n_1.message)('swarm.modeGroupAria'));
        const swarmModeOptions = [
            { mode: 'off', label: (0, i18n_1.message)('swarm.modeOff') },
            { mode: 'selected', label: (0, i18n_1.message)('swarm.modeSelected') },
            { mode: 'all', label: (0, i18n_1.message)('swarm.modeAll') },
        ];
        const radioButtons = [];
        const swarmChips = (0, theme_and_dom_1.element)('div', 'agy-swarm-chips');
        swarmChips.id = 'agy-orch-swarm-chips';
        swarmSection.append(swarmModeGroup, swarmChips);
        const workerSection = (0, theme_and_dom_1.createFormSection)(swarmTab, (0, i18n_1.message)('swarm.defaultWorkerTitle'));
        const swarmModelOptions = [['', (0, i18n_1.message)('swarm.inheritCoordinator')]];
        const seenSwarmModelNames = new Set(['']);
        for (const model of savedModels) {
            if (!model || model.enabled === false || typeof model.name !== 'string' || !model.name)
                continue;
            if ((nameCounts.get(model.name) ?? 0) !== 1)
                continue;
            if (seenSwarmModelNames.has(model.name))
                continue;
            seenSwarmModelNames.add(model.name);
            const label = typeof model.displayName === 'string' && model.displayName.trim()
                ? `${model.displayName.trim()} (${model.name})`
                : model.name;
            swarmModelOptions.push([model.name, label]);
        }
        const ensureSwarmOption = (selectEl, modelName) => {
            if (!modelName || Array.from(selectEl.options).some((opt) => opt.value === modelName))
                return;
            const fallbackOpt = (0, theme_and_dom_1.element)('option', '', (0, i18n_1.message)('swarm.unavailableOption', { model: modelName }));
            fallbackOpt.value = modelName;
            selectEl.append(fallbackOpt);
        };
        const initialDefault = current.config.swarmDefaultWorkerModel ?? '';
        const swarmDefaultWorkerModel = (0, theme_and_dom_1.selectField)(workerSection, (0, i18n_1.message)('swarm.defaultWorkerTitle'), 'agy-orch-swarm-default-model', swarmModelOptions, initialDefault);
        ensureSwarmOption(swarmDefaultWorkerModel, initialDefault);
        swarmDefaultWorkerModel.value = initialDefault;
        (0, theme_and_dom_1.attachFieldInfo)(swarmDefaultWorkerModel, (0, i18n_1.message)('swarm.defaultWorkerInfo'));
        const defaultActions = (0, theme_and_dom_1.element)('div', 'agy-actions agy-swarm-default-row');
        const clearDefaultBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs agy-btn-ghost', (0, i18n_1.message)('swarm.clearToInherit'));
        clearDefaultBtn.type = 'button';
        clearDefaultBtn.id = 'agy-orch-swarm-default-clear';
        defaultActions.append(clearDefaultBtn);
        workerSection.append(defaultActions);
        // --- Tab 3: Advanced ---
        const policySection = (0, theme_and_dom_1.createFormSection)(advancedTab, (0, i18n_1.message)('roles.mergePolicyTitle'));
        const grid = (0, theme_and_dom_1.element)('div', 'agy-grid');
        const fallbackSynthesis = (0, theme_and_dom_1.selectField)(grid, (0, i18n_1.message)('roles.fallbackSynthesis'), 'agy-orch-fallback', [
            ['auto', (0, i18n_1.message)('roles.fallbackAuto')],
            ['never', (0, i18n_1.message)('roles.fallbackNever')],
        ], current.config.fallbackSynthesis);
        const mode = (0, theme_and_dom_1.selectField)(grid, (0, i18n_1.message)('roles.mergeMode'), 'agy-orch-mode', [
            ['merge', (0, i18n_1.message)('roles.mergeWithNative')],
            ['replace', (0, i18n_1.message)('roles.replaceNative')],
        ], current.config.mode);
        const customPlacement = (0, theme_and_dom_1.selectField)(grid, (0, i18n_1.message)('roles.customPlacement'), 'agy-orch-placement', [
            ['append', (0, i18n_1.message)('roles.placementAppend')],
            ['prepend', (0, i18n_1.message)('roles.placementPrepend')],
        ], current.config.customPlacement);
        const filterByUpstreamCatalog = (0, theme_and_dom_1.selectField)(grid, (0, i18n_1.message)('roles.catalogFiltering'), 'agy-orch-filter', [
            ['true', (0, i18n_1.message)('roles.filterByUpstream')],
            ['false', (0, i18n_1.message)('roles.keepAllSeeds')],
        ], String(current.config.filterByUpstreamCatalog));
        policySection.append(grid);
        const roleIdMode = (0, theme_and_dom_1.selectField)(policySection, (0, i18n_1.message)('roles.roleIdMatching'), 'agy-orch-role-id-mode', [
            ['exact', (0, i18n_1.message)('roles.roleIdExact')],
            ['group', (0, i18n_1.message)('roles.roleIdGroup')],
            ['both', (0, i18n_1.message)('roles.roleIdBoth')],
        ], current.config.roleIdMode);
        (0, theme_and_dom_1.attachFieldInfo)(roleIdMode, (0, i18n_1.message)('roles.roleIdTip'));
        const formatList = (list) => (Array.isArray(list) ? list.join(', ') : '');
        const parseList = (raw) => [
            ...new Set(raw
                .split(/[\r\n,]+/)
                .map((item) => item.trim())
                .filter(Boolean)),
        ];
        const seedsSection = (0, theme_and_dom_1.createFormSection)(advancedTab, (0, i18n_1.message)('roles.seedsSectionTitle'), (0, i18n_1.message)('roles.seedsSectionTip'));
        const checksGrid = (0, theme_and_dom_1.element)('div', 'agy-grid');
        const orchSeedsRow = (0, theme_and_dom_1.element)('label', 'agy-check-row');
        const overrideOrchSeeds = (0, theme_and_dom_1.element)('input', 'no-focus-ring');
        overrideOrchSeeds.type = 'checkbox';
        overrideOrchSeeds.id = 'agy-orch-override-seeds-orch';
        overrideOrchSeeds.checked = current.config.nativeSeeds?.orchestrators !== undefined;
        orchSeedsRow.append(overrideOrchSeeds, (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('roles.overrideOrchSeeds')));
        const execSeedsRow = (0, theme_and_dom_1.element)('label', 'agy-check-row');
        const overrideExecSeeds = (0, theme_and_dom_1.element)('input', 'no-focus-ring');
        overrideExecSeeds.type = 'checkbox';
        overrideExecSeeds.id = 'agy-orch-override-seeds-exec';
        overrideExecSeeds.checked = current.config.nativeSeeds?.executors !== undefined;
        execSeedsRow.append(overrideExecSeeds, (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('roles.overrideExecSeeds')));
        checksGrid.append(orchSeedsRow, execSeedsRow);
        const seedsGrid = (0, theme_and_dom_1.element)('div', 'agy-grid');
        const seedsOrch = (0, theme_and_dom_1.textAreaField)(seedsGrid, (0, i18n_1.message)('roles.orchSeeds'), 'agy-orch-seeds-orch', formatList(current.config.nativeSeeds?.orchestrators), (0, i18n_1.message)('roles.seedsPlaceholder'));
        const seedsExec = (0, theme_and_dom_1.textAreaField)(seedsGrid, (0, i18n_1.message)('roles.execSeeds'), 'agy-orch-seeds-exec', formatList(current.config.nativeSeeds?.executors), (0, i18n_1.message)('roles.seedsPlaceholder'));
        seedsSection.append(checksGrid, seedsGrid);
        const pinSection = (0, theme_and_dom_1.createFormSection)(advancedTab, (0, i18n_1.message)('roles.pinnedExcludedTitle'));
        const pinGrid = (0, theme_and_dom_1.element)('div', 'agy-grid');
        const pinnedOrch = (0, theme_and_dom_1.textAreaField)(pinGrid, (0, i18n_1.message)('roles.pinnedOrch'), 'agy-orch-pinned-orch', formatList(current.config.pinned?.orchestrators), (0, i18n_1.message)('roles.alwaysBeforeCustom'));
        const pinnedExec = (0, theme_and_dom_1.textAreaField)(pinGrid, (0, i18n_1.message)('roles.pinnedExec'), 'agy-orch-pinned-exec', formatList(current.config.pinned?.executors), (0, i18n_1.message)('roles.alwaysBeforeCustom'));
        const excludeOrch = (0, theme_and_dom_1.textAreaField)(pinGrid, (0, i18n_1.message)('roles.excludeOrch'), 'agy-orch-exclude-orch', formatList(current.config.exclude?.orchestrators), (0, i18n_1.message)('roles.stripOrch'));
        const excludeExec = (0, theme_and_dom_1.textAreaField)(pinGrid, (0, i18n_1.message)('roles.excludeExec'), 'agy-orch-exclude-exec', formatList(current.config.exclude?.executors), (0, i18n_1.message)('roles.stripExec'));
        pinSection.append(pinGrid);
        // --- Tab 4: Preview ---
        const previewSection = (0, theme_and_dom_1.createFormSection)(previewTab, (0, i18n_1.message)('roles.previewSectionTitle'));
        const statGrid = (0, theme_and_dom_1.element)('div', 'agy-stat-grid agy-preview-cards');
        const createStatCard = (labelText) => {
            const card = (0, theme_and_dom_1.element)('div', 'agy-stat-card');
            const label = (0, theme_and_dom_1.element)('span', 'agy-stat-label', labelText);
            const value = (0, theme_and_dom_1.element)('span', 'agy-stat-value', '-');
            card.append(label, value);
            statGrid.append(card);
            return value;
        };
        const statSource = createStatCard((0, i18n_1.message)('roles.statSource'));
        const statSwarmMode = createStatCard((0, i18n_1.message)('roles.statSwarmMode'));
        const statDefaultWorker = createStatCard((0, i18n_1.message)('roles.statDefaultWorker'));
        const statCounts = createStatCard((0, i18n_1.message)('roles.statRolesSwarm'));
        const previewNote = (0, theme_and_dom_1.element)('p', 'agy-muted agy-preview-note', (0, i18n_1.message)('roles.previewNote'));
        const preview = (0, theme_and_dom_1.element)('pre', 'agy-code-preview');
        preview.id = 'agy-orch-preview';
        previewSection.append(statGrid, previewNote, preview);
        // --- Config assembly & dirty detection ---
        const buildConfig = () => {
            const pinnedO = parseList(pinnedOrch.value);
            const pinnedE = parseList(pinnedExec.value);
            const excludeO = parseList(excludeOrch.value);
            const excludeE = parseList(excludeExec.value);
            const seedsO = parseList(seedsOrch.value);
            const seedsE = parseList(seedsExec.value);
            const includeOrchSeeds = overrideOrchSeeds.checked;
            const includeExecSeeds = overrideExecSeeds.checked;
            const defaultWorker = swarmDefaultWorkerModel.value.trim();
            const normalizedSelected = [...new Set(draftSwarmSelected.map((name) => name.trim()).filter(Boolean))];
            const cfg = {
                schemaVersion: 1,
                fallbackSynthesis: fallbackSynthesis.value === 'never' ? 'never' : 'auto',
                mode: mode.value === 'replace' ? 'replace' : 'merge',
                customPlacement: customPlacement.value === 'prepend' ? 'prepend' : 'append',
                filterByUpstreamCatalog: filterByUpstreamCatalog.value !== 'false',
                roleIdMode: roleIdMode.value === 'group' || roleIdMode.value === 'both' ? roleIdMode.value : 'exact',
                ...(defaultWorker ? { swarmDefaultWorkerModel: defaultWorker } : {}),
            };
            if (draftSwarmMode === 'all') {
                cfg.includeCustomInSwarmSuggestedModels = true;
            }
            else if (draftSwarmMode === 'selected' && normalizedSelected.length > 0) {
                cfg.includeCustomInSwarmSuggestedModels = true;
                cfg.swarmSuggestedModels = normalizedSelected;
            }
            if (includeOrchSeeds || includeExecSeeds) {
                cfg.nativeSeeds = {
                    ...(includeOrchSeeds ? { orchestrators: seedsO } : {}),
                    ...(includeExecSeeds ? { executors: seedsE } : {}),
                };
            }
            if (pinnedO.length || pinnedE.length) {
                cfg.pinned = {
                    ...(pinnedO.length ? { orchestrators: pinnedO } : {}),
                    ...(pinnedE.length ? { executors: pinnedE } : {}),
                };
            }
            if (excludeO.length || excludeE.length) {
                cfg.exclude = {
                    ...(excludeO.length ? { orchestrators: excludeO } : {}),
                    ...(excludeE.length ? { executors: excludeE } : {}),
                };
            }
            return cfg;
        };
        const getDraftSwarmViewConfig = () => {
            const cfg = buildConfig();
            if (draftSwarmMode === 'selected') {
                cfg.includeCustomInSwarmSuggestedModels = true;
                cfg.swarmSuggestedModels = [...draftSwarmSelected];
            }
            return cfg;
        };
        const getDraftModelsSnapshot = () => savedModels.map((model) => {
            if ((nameCounts.get(model.name) ?? 0) !== 1)
                return model;
            const draftRoles = draftRolesByName.get(model.name) ?? normalizeRoleList(model.nativeRoles);
            return draftRoles.length > 0
                ? { ...model, nativeRoles: [...draftRoles] }
                : { ...model, nativeRoles: undefined };
        });
        const isDraftDirty = (draftCfg) => {
            for (const [name, committed] of committedRolesByName) {
                if (!sameRoleSet(draftRolesByName.get(name), committed))
                    return true;
            }
            if (draftSwarmMode !== getSwarmSuggestedMode(current.config))
                return true;
            if (draftSwarmMode === 'selected' && !sameStringArray(draftSwarmSelected, current.config.swarmSuggestedModels)) {
                return true;
            }
            return !configsEqual(draftCfg, current.config);
        };
        const renderPreviewTab = () => {
            const draftCfg = buildConfig();
            const dirty = isDraftDirty(draftCfg);
            const sourceText = (source) => {
                const key = CONFIG_SOURCE_MESSAGES.get(source);
                return key ? (0, i18n_1.message)(key) : source;
            };
            const swarmModeText = (swarmMode) => {
                const key = SWARM_MODE_MESSAGES.get(swarmMode);
                return key ? (0, i18n_1.message)(key) : swarmMode;
            };
            const workerStatusText = (workerStatus) => {
                const key = WORKER_STATUS_MESSAGES.get(workerStatus);
                return key ? (0, i18n_1.message)(key) : workerStatus;
            };
            if (!dirty) {
                const serverSwarm = computeOverlayEffectiveSwarm(savedModels, current.config, current.effectiveSwarm);
                (0, i18n_1.setUiElementText)(statSource, sourceText(current.configSource));
                (0, i18n_1.setUiElementText)(statSwarmMode, swarmModeText(serverSwarm.mode));
                (0, i18n_1.setUiElementText)(statDefaultWorker, workerStatusText(serverSwarm.defaultWorkerStatus));
                statCounts.textContent = `${current.effectiveRoles.orchestrators.length} / ${current.effectiveRoles.executors.length} · ${serverSwarm.suggestedModels.length}`;
                preview.textContent = JSON.stringify({
                    previewOrigin: 'server',
                    configSource: current.configSource,
                    ...(current.revision ? { revision: current.revision } : {}),
                    effectiveRoles: current.effectiveRoles,
                    effectiveSwarm: serverSwarm,
                }, null, 2);
                return;
            }
            const draftModels = getDraftModelsSnapshot();
            const draftRoles = computeOverlayEffectiveRoles(draftModels, draftCfg);
            const draftSwarm = computeOverlayEffectiveSwarm(draftModels, draftCfg);
            (0, i18n_1.setUiElementText)(statSource, (0, i18n_1.message)('roles.sourceDraftUnsaved'));
            (0, i18n_1.setUiElementText)(statSwarmMode, swarmModeText(draftSwarm.mode));
            (0, i18n_1.setUiElementText)(statDefaultWorker, workerStatusText(draftSwarm.defaultWorkerStatus));
            statCounts.textContent = `${draftRoles.orchestrators.length} / ${draftRoles.executors.length} · ${draftSwarm.suggestedModels.length}`;
            preview.textContent = JSON.stringify({
                previewOrigin: 'local-draft',
                configSource: current.configSource,
                ...(current.revision ? { baseRevision: current.revision } : {}),
                effectiveRoles: draftRoles,
                effectiveSwarm: draftSwarm,
            }, null, 2);
        };
        const renderSwarmChips = () => {
            swarmChips.replaceChildren();
            if (draftSwarmMode === 'off') {
                swarmChips.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('swarm.offNote')));
                return;
            }
            if (draftSwarmMode === 'all') {
                const activeCount = savedModels.filter((model) => model.enabled !== false && verifiedIdentity(model)).length;
                swarmChips.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('swarm.allNote', { count: activeCount })));
                return;
            }
            if (draftSwarmSelected.length === 0) {
                swarmChips.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('swarm.selectedEmptyNote')));
                return;
            }
            const chipRow = (0, theme_and_dom_1.element)('div', 'agy-actions');
            for (const selectedName of draftSwarmSelected) {
                const matches = savedModels.filter((m) => m.name === selectedName);
                let statusTagKey;
                if (matches.length === 0)
                    statusTagKey = 'swarm.tagMissing';
                else if (matches.length > 1)
                    statusTagKey = 'swarm.tagDuplicate';
                else if (matches[0].enabled === false)
                    statusTagKey = 'swarm.tagDisabled';
                else if (!verifiedIdentity(matches[0]))
                    statusTagKey = 'swarm.tagUnavailable';
                const chip = (0, theme_and_dom_1.element)('span', 'agy-badge agy-chip');
                const display = matches.length === 1 && typeof matches[0].displayName === 'string' && matches[0].displayName.trim()
                    ? `${matches[0].displayName.trim()} (${selectedName})`
                    : selectedName;
                chip.append((0, theme_and_dom_1.element)('span', statusTagKey ? 'agy-chip-label agy-chip-status' : 'agy-chip-label', statusTagKey ? (0, i18n_1.message)('swarm.chipStatus', { display, status: (0, i18n_1.message)(statusTagKey) }) : display));
                const removeBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-btn-ghost agy-button-xs agy-chip-remove', '×');
                removeBtn.type = 'button';
                removeBtn.disabled = mutating;
                removeBtn.dataset.removeSwarm = selectedName;
                (0, i18n_1.bindUiAttribute)(removeBtn, 'aria-label', (0, i18n_1.message)('swarm.removeChipAria', { model: selectedName }));
                removeBtn.addEventListener('click', () => {
                    if (mutating)
                        return;
                    draftSwarmSelected = draftSwarmSelected.filter((name) => name !== selectedName);
                    syncAllViews();
                    const nextFocus = swarmChips.querySelector('[data-remove-swarm]') ??
                        radioButtons.find((entry) => entry.mode === draftSwarmMode)?.btn;
                    nextFocus?.focus();
                });
                chip.append(removeBtn);
                chipRow.append(chip);
            }
            swarmChips.append(chipRow);
        };
        const syncSwarmModeButtons = () => {
            for (const entry of radioButtons) {
                const active = entry.mode === draftSwarmMode;
                entry.btn.setAttribute('aria-checked', String(active));
                entry.btn.tabIndex = active ? 0 : -1;
                entry.btn.classList.toggle('agy-primary', active);
                entry.btn.disabled = mutating;
            }
            clearDefaultBtn.disabled = mutating || !swarmDefaultWorkerModel.value.trim();
            renderSwarmChips();
        };
        const rowControls = [];
        const syncModelsTabState = () => {
            const rolesAllowed = canEditRoles();
            readOnlyRolesNote.hidden = rolesAllowed;
            const swarmView = getDraftSwarmViewConfig();
            let orchCount = 0;
            let execCount = 0;
            let swarmCount = 0;
            let enabledCount = 0;
            const countedNames = new Set();
            for (const model of savedModels) {
                const roles = (nameCounts.get(model.name) ?? 0) === 1
                    ? (draftRolesByName.get(model.name) ?? [])
                    : normalizeRoleList(model.nativeRoles);
                if (model.enabled !== false) {
                    enabledCount++;
                    if (roles.includes('orchestrator'))
                        orchCount++;
                    if (roles.includes('executor'))
                        execCount++;
                    if (!countedNames.has(model.name)) {
                        countedNames.add(model.name);
                        if (isModelInSwarm(model, swarmView))
                            swarmCount++;
                    }
                }
            }
            const visibleCount = rowControls.length;
            (0, i18n_1.setUiElementText)(modelsCounters, (0, i18n_1.message)('roles.modelsCounters', {
                visible: visibleCount,
                total: savedModels.length,
                enabled: enabledCount,
                orch: orchCount,
                exec: execCount,
                swarm: swarmCount,
            }));
            for (const row of rowControls) {
                const roles = !row.isDuplicate
                    ? (draftRolesByName.get(row.model.name) ?? [])
                    : normalizeRoleList(row.model.nativeRoles);
                const isOrch = roles.includes('orchestrator');
                const isExec = roles.includes('executor');
                const inSwarm = isModelInSwarm(row.model, swarmView);
                row.orchBtn.setAttribute('aria-pressed', String(isOrch));
                row.orchBtn.classList.toggle('agy-btn-role-on', isOrch);
                row.orchBtn.disabled = mutating || !rolesAllowed || row.isDuplicate;
                row.execBtn.setAttribute('aria-pressed', String(isExec));
                row.execBtn.classList.toggle('agy-btn-role-on', isExec);
                row.execBtn.disabled = mutating || !rolesAllowed || row.isDuplicate;
                row.swarmBtn.setAttribute('aria-pressed', String(inSwarm));
                row.swarmBtn.classList.toggle('agy-btn-state-on', inSwarm);
                row.swarmBtn.disabled = mutating || row.model.enabled === false || row.isDuplicate;
            }
        };
        const syncAllViews = () => {
            syncSwarmModeButtons();
            syncModelsTabState();
            renderPreviewTab();
        };
        const renderModelsList = () => {
            rowControls.length = 0;
            modelsList.replaceChildren();
            const query = searchInput.value.trim().toLowerCase();
            if (savedModels.length === 0) {
                modelsList.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('roles.noSavedModels')));
                syncModelsTabState();
                return;
            }
            const filtered = savedModels.filter((model) => {
                if (!query)
                    return true;
                return `${model.displayName || ''} ${model.name} ${model.externalModelName} ${model.provider} ${model.nativeCatalogId || ''}`
                    .toLowerCase()
                    .includes(query);
            });
            if (filtered.length === 0) {
                modelsList.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('roles.noMatchingModels')));
                syncModelsTabState();
                return;
            }
            for (const model of filtered) {
                const isDuplicate = (nameCounts.get(model.name) ?? 0) !== 1;
                const row = (0, theme_and_dom_1.element)('div', 'agy-row agy-role-row');
                row.dataset.modelName = model.name;
                const rowTop = (0, theme_and_dom_1.element)('div', 'agy-row-top');
                const info = (0, theme_and_dom_1.element)('div', 'agy-row-info');
                const titleLine = (0, theme_and_dom_1.element)('div', 'agy-row-title');
                titleLine.append((0, theme_and_dom_1.element)('span', 'agy-row-name', model.displayName || model.name));
                const subLine = (0, theme_and_dom_1.element)('div', 'agy-row-sub');
                subLine.append((0, theme_and_dom_1.element)('span', 'agy-muted agy-row-id', `${model.name} · ${model.provider} · ${model.externalModelName}`));
                const meta = (0, theme_and_dom_1.element)('span', 'agy-row-meta agy-role-meta');
                meta.append((0, theme_and_dom_1.element)('span', 'agy-pill agy-pill-status agy-role-badge', model.enabled !== false ? (0, i18n_1.message)('common.enabled') : (0, i18n_1.message)('common.disabled')));
                if (model.enabled !== false && !verifiedIdentity(model)) {
                    meta.append((0, theme_and_dom_1.element)('span', 'agy-pill agy-role-badge', (0, i18n_1.message)('common.unavailable')));
                }
                if (isDuplicate) {
                    meta.append((0, theme_and_dom_1.element)('span', 'agy-pill agy-role-badge', (0, i18n_1.message)('common.duplicate')));
                }
                subLine.append(meta);
                info.append(titleLine, subLine);
                const actions = (0, theme_and_dom_1.element)('div', 'agy-actions agy-role-actions');
                const toggleRole = (role) => {
                    if (mutating || !canEditRoles() || isDuplicate)
                        return;
                    const currentRoles = draftRolesByName.get(model.name) ?? [];
                    const nextRoles = currentRoles.includes(role)
                        ? currentRoles.filter((r) => r !== role)
                        : normalizeRoleList([...currentRoles, role]);
                    draftRolesByName.set(model.name, nextRoles);
                    syncAllViews();
                };
                const orchBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs', (0, i18n_1.message)('models.roleOrchestrator'));
                orchBtn.type = 'button';
                orchBtn.dataset.roleAction = 'orchestrator';
                orchBtn.addEventListener('click', () => toggleRole('orchestrator'));
                (0, theme_and_dom_1.attachTooltip)(orchBtn, (0, i18n_1.message)('roles.orchBtnTip'));
                const execBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs', (0, i18n_1.message)('models.roleExecutor'));
                execBtn.type = 'button';
                execBtn.dataset.roleAction = 'executor';
                execBtn.addEventListener('click', () => toggleRole('executor'));
                (0, theme_and_dom_1.attachTooltip)(execBtn, (0, i18n_1.message)('roles.execBtnTip'));
                const swarmBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs', (0, i18n_1.message)('models.swarm'));
                swarmBtn.type = 'button';
                swarmBtn.dataset.roleAction = 'swarm';
                swarmBtn.addEventListener('click', () => {
                    if (mutating)
                        return;
                    try {
                        const nextCfg = computeNextSwarmConfigForToggle(getDraftSwarmViewConfig(), savedModels, model.name);
                        draftSwarmMode = getSwarmSuggestedMode(nextCfg);
                        draftSwarmSelected = Array.isArray(nextCfg.swarmSuggestedModels) ? [...nextCfg.swarmSuggestedModels] : [];
                        (0, theme_and_dom_1.setStatus)(status, '');
                        syncAllViews();
                    }
                    catch (error) {
                        (0, theme_and_dom_1.setStatus)(status, readErrorMessage(error, (0, i18n_1.message)('models.swarmToggleError')), true);
                    }
                });
                (0, theme_and_dom_1.attachTooltip)(swarmBtn, model.enabled === false ? (0, i18n_1.message)('roles.swarmBtnDisabledTip') : (0, i18n_1.message)('roles.swarmBtnTip'));
                actions.append(orchBtn, execBtn, swarmBtn);
                rowTop.append(info, actions);
                row.append(rowTop);
                modelsList.append(row);
                rowControls.push({ model, isDuplicate, orchBtn, execBtn, swarmBtn });
            }
            syncModelsTabState();
        };
        const switchSwarmMode = (targetMode, moveFocus = false) => {
            if (mutating)
                return;
            if (targetMode === draftSwarmMode) {
                if (moveFocus)
                    radioButtons.find((entry) => entry.mode === targetMode)?.btn.focus();
                return;
            }
            if (targetMode === 'off') {
                draftSwarmMode = 'off';
                draftSwarmSelected = [];
                (0, theme_and_dom_1.setStatus)(status, '');
            }
            else if (targetMode === 'all') {
                draftSwarmMode = 'all';
                draftSwarmSelected = [];
                (0, theme_and_dom_1.setStatus)(status, '');
            }
            else if (draftSwarmMode === 'all') {
                const enabledModels = savedModels.filter((m) => m.enabled !== false && typeof m.name === 'string' && m.name);
                if (enabledModels.length > 64) {
                    (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('swarm.allToSelectedLimitError'), true);
                    syncSwarmModeButtons();
                    return;
                }
                if (enabledModels.some((m) => (nameCounts.get(m.name) ?? 0) !== 1)) {
                    (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('swarm.allToSelectedDuplicateError'), true);
                    syncSwarmModeButtons();
                    return;
                }
                draftSwarmMode = 'selected';
                draftSwarmSelected = [...new Set(enabledModels.map((m) => m.name))];
                (0, theme_and_dom_1.setStatus)(status, '');
            }
            else {
                draftSwarmMode = 'selected';
                (0, theme_and_dom_1.setStatus)(status, '');
            }
            syncAllViews();
            if (moveFocus) {
                radioButtons.find((entry) => entry.mode === draftSwarmMode)?.btn.focus();
            }
        };
        for (let idx = 0; idx < swarmModeOptions.length; idx++) {
            const item = swarmModeOptions[idx];
            const radioBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-sm agy-swarm-radio', item.label);
            radioBtn.type = 'button';
            radioBtn.setAttribute('role', 'radio');
            radioBtn.dataset.swarmMode = item.mode;
            radioBtn.addEventListener('click', () => switchSwarmMode(item.mode));
            radioBtn.addEventListener('keydown', (event) => {
                if (mutating)
                    return;
                let nextIdx = -1;
                if (event.key === 'ArrowRight' || event.key === 'ArrowDown')
                    nextIdx = (idx + 1) % swarmModeOptions.length;
                else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
                    nextIdx = (idx - 1 + swarmModeOptions.length) % swarmModeOptions.length;
                else if (event.key === 'Home')
                    nextIdx = 0;
                else if (event.key === 'End')
                    nextIdx = swarmModeOptions.length - 1;
                if (nextIdx >= 0) {
                    event.preventDefault();
                    switchSwarmMode(swarmModeOptions[nextIdx].mode, true);
                }
            });
            swarmModeGroup.append(radioBtn);
            radioButtons.push({ mode: item.mode, btn: radioBtn });
        }
        allEnabledBtn.addEventListener('click', () => switchSwarmMode('all'));
        clearSwarmBtn.addEventListener('click', () => switchSwarmMode('off'));
        clearDefaultBtn.addEventListener('click', () => {
            if (mutating)
                return;
            swarmDefaultWorkerModel.value = '';
            syncAllViews();
        });
        searchInput.addEventListener('input', () => {
            if (mutating)
                return;
            renderModelsList();
        });
        for (const control of [
            swarmDefaultWorkerModel,
            fallbackSynthesis,
            mode,
            customPlacement,
            filterByUpstreamCatalog,
            roleIdMode,
            overrideOrchSeeds,
            overrideExecSeeds,
            seedsOrch,
            seedsExec,
            pinnedOrch,
            pinnedExec,
            excludeOrch,
            excludeExec,
        ]) {
            control.addEventListener('input', () => renderPreviewTab());
            control.addEventListener('change', () => {
                clearDefaultBtn.disabled = mutating || !swarmDefaultWorkerModel.value.trim();
                renderPreviewTab();
            });
        }
        tabs.nav.addEventListener('click', () => renderPreviewTab());
        tabs.nav.addEventListener('keydown', () => renderPreviewTab());
        const syncFormFromPayload = (payload, options) => {
            current = payload;
            fallbackSynthesis.value = payload.config.fallbackSynthesis;
            mode.value = payload.config.mode;
            customPlacement.value = payload.config.customPlacement;
            filterByUpstreamCatalog.value = String(payload.config.filterByUpstreamCatalog);
            roleIdMode.value = payload.config.roleIdMode;
            const nextSwarmDefault = payload.config.swarmDefaultWorkerModel ?? '';
            ensureSwarmOption(swarmDefaultWorkerModel, nextSwarmDefault);
            swarmDefaultWorkerModel.value = nextSwarmDefault;
            overrideOrchSeeds.checked = payload.config.nativeSeeds?.orchestrators !== undefined;
            overrideExecSeeds.checked = payload.config.nativeSeeds?.executors !== undefined;
            seedsOrch.value = formatList(payload.config.nativeSeeds?.orchestrators);
            seedsExec.value = formatList(payload.config.nativeSeeds?.executors);
            pinnedOrch.value = formatList(payload.config.pinned?.orchestrators);
            pinnedExec.value = formatList(payload.config.pinned?.executors);
            excludeOrch.value = formatList(payload.config.exclude?.orchestrators);
            excludeExec.value = formatList(payload.config.exclude?.executors);
            if (options?.resetDraft) {
                draftSwarmMode = getSwarmSuggestedMode(payload.config);
                draftSwarmSelected = Array.isArray(payload.config.swarmSuggestedModels)
                    ? [...payload.config.swarmSuggestedModels]
                    : [];
                resetDraftRolesFromCommitted();
            }
            renderModelsList();
            syncAllViews();
        };
        syncFormFromPayload(current, { resetDraft: true });
        if (current.configSource === 'corrupt-fallback') {
            (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('roles.corruptLoadedStatus'), true);
        }
        let saveBtn;
        let resetBtn;
        const draftInputs = [
            searchInput,
            allEnabledBtn,
            clearSwarmBtn,
            swarmDefaultWorkerModel,
            fallbackSynthesis,
            mode,
            customPlacement,
            filterByUpstreamCatalog,
            roleIdMode,
            overrideOrchSeeds,
            overrideExecSeeds,
            seedsOrch,
            seedsExec,
            pinnedOrch,
            pinnedExec,
            excludeOrch,
            excludeExec,
        ];
        const setMutating = (busy) => {
            mutating = busy;
            saveBtn.disabled = busy;
            resetBtn.disabled = busy;
            for (const control of draftInputs)
                control.disabled = busy;
            syncSwarmModeButtons();
            syncModelsTabState();
        };
        resetBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('roles.resetDefaults'), () => {
            if (mutating || !body.isConnected)
                return;
            (0, theme_and_dom_1.openConfirmModal)(state, {
                title: (0, i18n_1.message)('roles.resetConfirmTitle'),
                message: (0, i18n_1.message)('roles.resetConfirmMessage'),
                detail: (0, i18n_1.message)('roles.resetConfirmDetail'),
                confirmLabel: (0, i18n_1.message)('roles.resetDefaults'),
                tone: 'danger',
                stacked: true,
                onConfirm: async (_confirmStatus, closeConfirm) => {
                    if (mutating || !body.isConnected) {
                        closeConfirm();
                        return;
                    }
                    const seq = ++roleMutationSeq;
                    const opGen = beginRolesConfigGeneration(state);
                    setMutating(true);
                    try {
                        const reset = (0, types_1.requireSuccess)((0, types_1.assertIpcValue)(await types_1.storageAPI.resetOrchestratorRolesConfig(current.revision), (0, i18n_1.message)('roles.resetError')), (0, i18n_1.message)('roles.resetError'));
                        current = reset;
                        if (body.isConnected) {
                            publishRolesConfigIfCurrent(state, opGen, reset);
                        }
                        state.onNotifyConfigChange('restart-required', (0, i18n_1.message)('roles.resetNotice'));
                        try {
                            await modelsChanged();
                        }
                        catch {
                            // Best-effort refresh after disk reset
                        }
                        closeConfirm();
                        if (seq === roleMutationSeq && body.isConnected) {
                            syncFormFromPayload(reset, { resetDraft: true });
                            (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('roles.resetSavedStatus'));
                        }
                    }
                    catch (error) {
                        closeConfirm();
                        if (seq === roleMutationSeq && body.isConnected) {
                            (0, theme_and_dom_1.setStatus)(status, readErrorMessage(error, (0, i18n_1.message)('roles.resetError')), true);
                        }
                    }
                    finally {
                        if (seq === roleMutationSeq && body.isConnected) {
                            setMutating(false);
                        }
                    }
                },
            });
        }, status, false, 'xs', { keepDisabled: () => mutating });
        resetBtn.classList.add('agy-btn-ghost');
        saveBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('common.save'), async () => {
            if (mutating || !body.isConnected)
                return;
            if (current.configSource === 'corrupt-fallback') {
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('roles.corruptSaveBlocked'), true);
                return;
            }
            const seq = ++roleMutationSeq;
            const opGen = beginRolesConfigGeneration(state);
            const targetConfig = buildConfig();
            const roleChanges = [];
            if (canEditRoles()) {
                for (const model of savedModels) {
                    if ((nameCounts.get(model.name) ?? 0) !== 1)
                        continue;
                    const committed = committedRolesByName.get(model.name) ?? [];
                    const draft = draftRolesByName.get(model.name) ?? [];
                    if (!sameRoleSet(draft, committed)) {
                        roleChanges.push({ name: model.name, nextRoles: [...draft] });
                    }
                }
            }
            setMutating(true);
            let anyWriteSucceeded = false;
            let roleCountSaved = 0;
            try {
                for (const change of roleChanges) {
                    if (!body.isConnected)
                        return;
                    const expectedBaseline = [...(committedRolesByName.get(change.name) ?? [])];
                    const updateRoleErr = (0, i18n_1.message)('roles.updateRoleError', { name: change.name });
                    (0, types_1.requireSuccess)((0, types_1.assertIpcValue)(await types_1.storageAPI.setNativeRoles(change.name, change.nextRoles, expectedBaseline), updateRoleErr), updateRoleErr);
                    anyWriteSucceeded = true;
                    roleCountSaved++;
                    committedRolesByName.set(change.name, [...change.nextRoles]);
                    for (const entry of savedModels) {
                        if (entry.name === change.name) {
                            if (change.nextRoles.length > 0)
                                entry.nativeRoles = [...change.nextRoles];
                            else
                                delete entry.nativeRoles;
                        }
                    }
                }
                if (!body.isConnected)
                    return;
                const saved = (0, types_1.requireSuccess)((0, types_1.assertIpcValue)(await types_1.storageAPI.saveOrchestratorRolesConfig(targetConfig, current.revision), (0, i18n_1.message)('roles.saveError')), (0, i18n_1.message)('roles.saveError'));
                anyWriteSucceeded = true;
                current = saved;
                if (body.isConnected) {
                    publishRolesConfigIfCurrent(state, opGen, saved);
                }
                if (seq === roleMutationSeq && body.isConnected) {
                    syncFormFromPayload(saved, { resetDraft: true });
                    (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('roles.savedStatus'));
                }
            }
            catch (error) {
                if (seq === roleMutationSeq && body.isConnected) {
                    renderModelsList();
                    syncAllViews();
                    const errMsg = readErrorMessage(error, (0, i18n_1.message)('roles.saveError'));
                    if (roleCountSaved > 0) {
                        (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('roles.errorWithPartial', {
                            error: errMsg,
                            partial: (0, i18n_1.message)(roleCountSaved === 1 ? 'roles.partialSaveOne' : 'roles.partialSaveMany', {
                                count: roleCountSaved,
                            }),
                        }), true);
                    }
                    else {
                        (0, theme_and_dom_1.setStatus)(status, errMsg, true);
                    }
                }
            }
            finally {
                if (anyWriteSucceeded) {
                    state.onNotifyConfigChange('restart-required', (0, i18n_1.message)('roles.savedNotice'));
                    try {
                        await modelsChanged();
                    }
                    catch {
                        // Best-effort refresh after disk mutation
                    }
                }
                if (seq === roleMutationSeq && body.isConnected) {
                    setMutating(false);
                }
            }
        }, status, true, 'sm', { keepDisabled: () => mutating });
        footer.append(resetBtn, saveBtn);
    }
    catch (error) {
        if (body.isConnected) {
            (0, theme_and_dom_1.setStatus)(status, readErrorMessage(error, (0, i18n_1.message)('roles.loadConfigError')), true);
        }
    }
}
  },
  './google-fleet-panel': function (exports, module) {
Object.defineProperty(exports, "__esModule", { value: true });
exports.createGoogleAccountPanel = createGoogleAccountPanel;
exports.createGoogleFleetPanel = createGoogleFleetPanel;
/** Google Cloud Code account manager panel and multi-account quota fleet view. */
const electron_1 = __electron;
const types_1 = __load("./types");
const theme_and_dom_1 = __load("./theme-and-dom");
const i18n_1 = __load("./i18n");
const FLEET_BUCKET_LABELS = new Map([
    ['weekly', 'fleet.bucketWeekly'],
    ['five_hour', 'fleet.bucketFiveHour'],
    ['daily', 'fleet.bucketDaily'],
]);
function joinUiTexts(items, joinKey) {
    if (!items.length)
        return '';
    return items.slice(1).reduce((acc, item) => (0, i18n_1.message)(joinKey, { first: acc, second: item }), items[0]);
}
function formatAccountQuotaSummary(quota) {
    if (!quota || typeof quota !== 'object' || Array.isArray(quota)) {
        return (0, i18n_1.message)('fleet.accountVerifiedNoQuota');
    }
    const record = quota;
    const identityParts = [
        typeof record.email === 'string' && record.email.trim() ? record.email.trim() : '',
        typeof record.planTier === 'string' && record.planTier.trim() ? record.planTier.trim() : '',
    ].filter(Boolean);
    const header = (0, i18n_1.message)('fleet.accountVerifiedHeader', {
        identity: identityParts.length ? ` (${identityParts.join(' · ')})` : '',
    });
    const parts = [header];
    if (Array.isArray(record.buckets)) {
        if (!record.buckets.length) {
            parts.push((0, i18n_1.message)('fleet.noQuotaBuckets'));
        }
        else {
            const summaries = record.buckets.slice(0, 4).map((raw) => {
                const bucket = raw && typeof raw === 'object' ? raw : {};
                const name = bucket.displayName || bucket.id || (0, i18n_1.message)('fleet.quotaFallbackLabel');
                const remaining = typeof bucket.remainingFraction === 'number' && Number.isFinite(bucket.remainingFraction)
                    ? (0, i18n_1.message)('fleet.pctRemaining', {
                        pct: Math.round(Math.max(0, Math.min(1, bucket.remainingFraction)) * 100),
                    })
                    : (0, i18n_1.message)('fleet.remainingUnknown');
                return (0, i18n_1.message)('common.colonPair', { label: name, value: remaining });
            });
            const extra = record.buckets.length > 4 ? (0, i18n_1.message)('fleet.extraBuckets', { count: record.buckets.length - 4 }) : '';
            parts.push((0, i18n_1.message)('fleet.bucketListLine', { items: joinUiTexts(summaries, 'common.joinComma'), extra }));
        }
    }
    else if (typeof record.remaining === 'number' && Number.isFinite(record.remaining)) {
        parts.push((0, i18n_1.message)('fleet.quotaRemainingScalar', { remaining: record.remaining }));
    }
    parts.push((0, i18n_1.message)('fleet.generationNotTested'));
    return joinUiTexts(parts, 'common.joinSpace');
}
function formatPoolStatusSummary(result) {
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
        return (0, i18n_1.message)('fleet.poolStatusRetrieved');
    }
    const record = result;
    if (Array.isArray(record.accounts)) {
        if (!record.accounts.length)
            return (0, i18n_1.message)('fleet.poolStatusEmpty');
        const lines = record.accounts.map((raw) => {
            if (!raw || typeof raw !== 'object')
                return (0, i18n_1.message)('fleet.accountUnknown');
            const entry = raw;
            const id = typeof entry.id === 'string' ? entry.id.trim() : '';
            const label = typeof entry.label === 'string' ? entry.label.trim() : '';
            const name = label && id && label !== id ? `${label} (${id})` : label || id || (0, i18n_1.message)('fleet.accountFallbackName');
            const state = typeof entry.status === 'string' && entry.status.trim() ? entry.status.trim() : (0, i18n_1.message)('fleet.statusReady');
            const segments = [(0, i18n_1.message)('common.colonPair', { label: name, value: state })];
            if (typeof entry.inFlight === 'number' && Number.isFinite(entry.inFlight)) {
                segments.push((0, i18n_1.message)('fleet.inFlightCount', { count: entry.inFlight }));
            }
            if (typeof entry.requests === 'number' && Number.isFinite(entry.requests)) {
                const ok = typeof entry.succeeded === 'number' && Number.isFinite(entry.succeeded) ? entry.succeeded : 0;
                segments.push((0, i18n_1.message)('fleet.requestsOk', { ok, requests: entry.requests }));
            }
            if (typeof entry.lastError === 'string' && entry.lastError.trim()) {
                segments.push(entry.lastError.trim());
            }
            else if (entry.quotaExhausted === true) {
                segments.push((0, i18n_1.message)('fleet.quotaExhausted'));
            }
            return joinUiTexts(segments, 'common.joinDot');
        });
        const header = (0, i18n_1.message)(record.accounts.length === 1 ? 'fleet.poolStatusHeaderOne' : 'fleet.poolStatusHeaderMany', {
            count: record.accounts.length,
        });
        return joinUiTexts([header, ...lines], 'common.joinNewline');
    }
    if (typeof record.message === 'string' && record.message.trim())
        return record.message.trim();
    return (0, i18n_1.message)('fleet.poolStatusRetrieved');
}
function createGoogleAccountPanel(state, parent, initialAccounts, modelName) {
    let accounts = initialAccounts.map((account) => ({ ...account }));
    const locallyEdited = new Set();
    let accountOperationAttempt = 0;
    let accountOperationPending = false;
    let editingAccountId;
    const panel = (0, theme_and_dom_1.element)('details');
    panel.open = true;
    panel.append((0, theme_and_dom_1.element)('summary', '', (0, i18n_1.message)('fleet.googleAccountsSummary')));
    panel.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('fleet.googleAccountsDesc')));
    const list = (0, theme_and_dom_1.element)('div');
    list.id = 'agy-google-accounts-list';
    const editor = (0, theme_and_dom_1.element)('div');
    const status = (0, theme_and_dom_1.statusNode)();
    const randomId = () => `account-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const addAccount = (account, replaceId) => {
        if (!account.id || (!account.refreshToken && !account.accessToken))
            throw new i18n_1.UiError((0, i18n_1.message)('fleet.needIdAndToken'));
        if (account.refreshToken && !account.clientId)
            throw new i18n_1.UiError((0, i18n_1.message)('fleet.refreshNeedsClientId'));
        const replaceIndex = replaceId && replaceId !== account.id ? accounts.findIndex((value) => value.id === replaceId) : -1;
        const index = accounts.findIndex((value) => value.id === account.id);
        if (index < 0) {
            if (replaceIndex >= 0 && replaceId) {
                accounts[replaceIndex] = account;
                locallyEdited.delete(replaceId);
            }
            else {
                if (accounts.length >= 50)
                    throw new i18n_1.UiError((0, i18n_1.message)('fleet.max50Accounts'));
                accounts.push(account);
            }
        }
        else {
            accounts[index] = account;
            if (replaceId && replaceId !== account.id) {
                accounts = accounts.filter((value) => value.id !== replaceId);
                locallyEdited.delete(replaceId);
            }
        }
        locallyEdited.add(account.id);
        renderAccounts();
    };
    function editAccount(account) {
        editingAccountId = account?.id;
        editor.replaceChildren();
        editor.append((0, theme_and_dom_1.element)('h3', '', account ? (0, i18n_1.message)('fleet.editAccountTitle') : (0, i18n_1.message)('fleet.addAccountCredsTitle')));
        const accountGrid = (0, theme_and_dom_1.element)('div', 'agy-grid');
        const id = (0, theme_and_dom_1.field)(accountGrid, (0, i18n_1.message)('fleet.accountId'), 'agy-account-id', account?.id || randomId());
        const label = (0, theme_and_dom_1.field)(accountGrid, (0, i18n_1.message)('fleet.label'), 'agy-account-label', account?.label || '');
        const clientId = (0, theme_and_dom_1.field)(accountGrid, (0, i18n_1.message)('fleet.oauthClientId'), 'agy-account-client-id', account?.clientId || '');
        const clientSecret = (0, theme_and_dom_1.field)(accountGrid, (0, i18n_1.message)('fleet.oauthClientSecret'), 'agy-account-client-secret', account?.clientSecret || '', 'password');
        const refresh = (0, theme_and_dom_1.field)(accountGrid, (0, i18n_1.message)('fleet.refreshToken'), 'agy-account-refresh-token', account?.refreshToken || '', 'password');
        const access = (0, theme_and_dom_1.field)(accountGrid, (0, i18n_1.message)('fleet.accessToken'), 'agy-account-access-token', account?.accessToken || '', 'password');
        const expires = (0, theme_and_dom_1.field)(accountGrid, (0, i18n_1.message)('fleet.accessTokenExpiry'), 'agy-account-expires-at', account?.expiresAt != null ? String(account.expiresAt) : '', 'number');
        const project = (0, theme_and_dom_1.field)(accountGrid, (0, i18n_1.message)('fleet.cloudProject'), 'agy-account-project', account?.project || '');
        editor.append(accountGrid);
        const actions = (0, theme_and_dom_1.element)('div', 'agy-actions');
        actions.append((0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.applyAccount'), () => {
            const accountId = id.value.trim();
            if (account && accountId !== account.id && accounts.some((value) => value.id === accountId))
                throw new i18n_1.UiError((0, i18n_1.message)('fleet.duplicateAccountId'));
            const updated = {
                id: accountId,
                label: label.value.trim(),
                email: account?.email,
                clientId: clientId.value.trim(),
                clientSecret: clientSecret.value.trim(),
                refreshToken: refresh.value.trim(),
                accessToken: access.value.trim(),
                expiresAt: (0, theme_and_dom_1.readNumber)(expires, (0, i18n_1.message)('fleet.tokenExpiryField'), 1),
                project: project.value.trim(),
                authMode: account?.authMode,
                cloudCodeEndpoint: account?.cloudCodeEndpoint,
                enabled: account?.enabled !== false,
            };
            // IDs bind masked secrets to their stored record, so changing an existing ID requires fresh credentials.
            if (account &&
                accountId !== account.id &&
                [updated.refreshToken, updated.accessToken, updated.clientSecret].some(theme_and_dom_1.isMaskedSecret))
                throw new i18n_1.UiError((0, i18n_1.message)('fleet.maskedIdChangeError'));
            addAccount(updated, account?.id);
            editingAccountId = undefined;
            editor.replaceChildren();
            renderAccounts();
            (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('fleet.accountUpdatedStatus'));
        }, status), (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.cancelAccountEdit'), () => {
            editingAccountId = undefined;
            editor.replaceChildren();
        }, status));
        editor.append(actions);
    }
    function renderAccounts() {
        list.replaceChildren();
        if (!accounts.length)
            list.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('fleet.noGoogleAccounts')));
        for (const account of accounts) {
            const row = (0, theme_and_dom_1.element)('div', 'agy-row');
            const info = (0, theme_and_dom_1.element)('div', 'agy-row-info');
            const meta = (0, theme_and_dom_1.element)('div', 'agy-muted');
            meta.append(document.createTextNode(`${account.id} · `), (0, theme_and_dom_1.element)('span', '', account.enabled === false ? (0, i18n_1.message)('common.disabled') : (0, i18n_1.message)('common.enabled')));
            if (account.project)
                meta.append(document.createTextNode(` · ${account.project}`));
            info.append((0, theme_and_dom_1.element)('strong', '', account.label || account.id), meta);
            const actions = (0, theme_and_dom_1.element)('div', 'agy-actions');
            const removeAccountBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.removeAccount'), () => {
                accounts = accounts.filter((value) => value.id !== account.id);
                locallyEdited.delete(account.id);
                if (editingAccountId === account.id) {
                    editingAccountId = undefined;
                    editor.replaceChildren();
                }
                renderAccounts();
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('fleet.accountRemovedStatus'));
            }, status);
            removeAccountBtn.classList.add('agy-btn-danger');
            actions.append((0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.editAccount'), () => editAccount(account), status), (0, theme_and_dom_1.button)(account.enabled === false ? (0, i18n_1.message)('fleet.enableAccount') : (0, i18n_1.message)('fleet.disableAccount'), () => {
                account.enabled = account.enabled === false;
                renderAccounts();
                (0, theme_and_dom_1.setStatus)(status, account.enabled === false
                    ? (0, i18n_1.message)('fleet.accountDisabledStatus')
                    : (0, i18n_1.message)('fleet.accountEnabledStatus'));
            }, status), (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.testAccount'), async () => {
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('fleet.checkingAccountStatus'));
                const result = await electron_1.ipcRenderer.invoke('storage:google-test-account', modelName && !locallyEdited.has(account.id)
                    ? { modelName, accountId: account.id }
                    : { account, ...(modelName ? { modelName } : {}) });
                (0, types_1.requireSuccess)(result, (0, i18n_1.message)('fleet.quotaCheckError'));
                (0, theme_and_dom_1.setStatus)(status, (0, types_1.nonBlankText)(result.message) || formatAccountQuotaSummary(result.quota));
            }, status), (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.prepareAccount'), async () => {
                if (accountOperationPending)
                    throw new i18n_1.UiError((0, i18n_1.message)('fleet.operationInProgress'));
                accountOperationPending = true;
                const attempt = ++accountOperationAttempt;
                const cancel = () => {
                    accountOperationAttempt++;
                    void electron_1.ipcRenderer.invoke('storage:google-login-cancel').catch(() => { });
                };
                state.cancelModalOperation = cancel;
                try {
                    (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('fleet.preparingAccountStatus'));
                    const result = await electron_1.ipcRenderer.invoke('storage:google-account-prepare', {
                        ...(modelName && !locallyEdited.has(account.id)
                            ? { modelName, accountId: account.id }
                            : { account, ...(modelName ? { modelName } : {}) }),
                        allowOnboard: true,
                    });
                    if (!panel.isConnected || accountOperationAttempt !== attempt)
                        return;
                    (0, types_1.requireSuccess)(result, (0, i18n_1.message)('fleet.accountChangeFailed'));
                    if (!accounts.some((value) => value.id === account.id))
                        return;
                    if (!result.account || result.account.id !== account.id)
                        throw new i18n_1.UiError((0, i18n_1.message)('fleet.prepareWrongAccount'));
                    addAccount({ ...account, ...result.account });
                    (0, theme_and_dom_1.setStatus)(status, (0, types_1.nonBlankText)(result.message) || (0, i18n_1.message)('fleet.accountPreparedStatus'));
                }
                finally {
                    accountOperationPending = false;
                    if (state.cancelModalOperation === cancel)
                        state.cancelModalOperation = undefined;
                }
            }, status), removeAccountBtn);
            row.append(info, actions);
            list.append(row);
        }
    }
    const actions = (0, theme_and_dom_1.element)('div', 'agy-actions');
    actions.append((0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.addAccount'), () => editAccount(), status), (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.poolStatusBtn'), async () => {
        const result = await electron_1.ipcRenderer.invoke('storage:google-pool-status');
        if (result?.success === false)
            (0, types_1.requireSuccess)(result);
        (0, theme_and_dom_1.setStatus)(status, formatPoolStatusSummary(result));
    }, status));
    const login = (0, theme_and_dom_1.element)('details');
    login.append((0, theme_and_dom_1.element)('summary', '', (0, i18n_1.message)('fleet.signInSummary')));
    const loginMode = (0, theme_and_dom_1.selectField)(login, (0, i18n_1.message)('fleet.signInMethod'), 'agy-google-login-auth-mode', [
        ['antigravity', (0, i18n_1.message)('fleet.authMethodAntigravity')],
        ['custom', (0, i18n_1.message)('fleet.authMethodCustom')],
    ], 'antigravity');
    const loginHelp = (0, theme_and_dom_1.element)('p', 'agy-muted');
    login.append(loginHelp);
    const loginLabel = (0, theme_and_dom_1.field)(login, (0, i18n_1.message)('fleet.accountLabel'), 'agy-google-login-label');
    const loginClient = (0, theme_and_dom_1.field)(login, (0, i18n_1.message)('fleet.oauthClientId'), 'agy-google-login-client-id');
    const loginSecret = (0, theme_and_dom_1.field)(login, (0, i18n_1.message)('fleet.oauthClientSecret'), 'agy-google-login-client-secret', '', 'password');
    const updateLoginMode = () => {
        const native = loginMode.value === 'antigravity';
        loginClient.closest('label').hidden = native;
        loginSecret.closest('label').hidden = native;
        (0, i18n_1.setUiElementText)(loginHelp, native ? (0, i18n_1.message)('fleet.loginHelpAntigravity') : (0, i18n_1.message)('fleet.loginHelpCustom'));
    };
    loginMode.addEventListener('change', updateLoginMode);
    updateLoginMode();
    const loginActions = (0, theme_and_dom_1.element)('div', 'agy-actions');
    loginActions.append((0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.signInSummary'), async () => {
        const authMode = loginMode.value === 'custom' ? 'custom' : 'antigravity';
        if (authMode === 'custom' && !loginClient.value.trim())
            throw new i18n_1.UiError((0, i18n_1.message)('fleet.enterClientId'));
        if (accountOperationPending)
            throw new i18n_1.UiError((0, i18n_1.message)('fleet.operationInProgress'));
        accountOperationPending = true;
        const attempt = ++accountOperationAttempt;
        const cancel = () => {
            accountOperationAttempt++;
            void electron_1.ipcRenderer.invoke('storage:google-login-cancel').catch(() => { });
        };
        state.cancelModalOperation = cancel;
        for (const input of [loginMode, loginLabel, loginClient, loginSecret])
            input.disabled = true;
        (0, theme_and_dom_1.setStatus)(status, authMode === 'antigravity' ? (0, i18n_1.message)('fleet.browserLoginAntigravity') : (0, i18n_1.message)('fleet.browserLoginCustom'));
        try {
            const result = await electron_1.ipcRenderer.invoke('storage:google-login', {
                authMode,
                ...(authMode === 'custom'
                    ? { clientId: loginClient.value.trim(), clientSecret: loginSecret.value.trim() || undefined }
                    : {}),
                label: loginLabel.value.trim() || undefined,
            });
            if (!panel.isConnected || accountOperationAttempt !== attempt)
                return;
            (0, types_1.requireSuccess)(result, (0, i18n_1.message)('fleet.connectError'));
            if (!result.account)
                throw new i18n_1.UiError((0, i18n_1.message)('fleet.loginNoAccount'));
            addAccount(result.account);
            loginSecret.value = '';
            (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('fleet.loginAuthorizedStatus'));
        }
        finally {
            accountOperationPending = false;
            for (const input of [loginMode, loginLabel, loginClient, loginSecret])
                input.disabled = false;
            if (state.cancelModalOperation === cancel)
                state.cancelModalOperation = undefined;
        }
    }, status), (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.cancelLogin'), async () => {
        accountOperationAttempt++;
        (0, types_1.requireSuccess)(await electron_1.ipcRenderer.invoke('storage:google-login-cancel'));
        state.cancelModalOperation = undefined;
        (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('fleet.loginCancelled'));
    }, status));
    login.append(loginActions);
    const importer = (0, theme_and_dom_1.element)('details');
    importer.append((0, theme_and_dom_1.element)('summary', '', (0, i18n_1.message)('fleet.importCredsSummary')));
    importer.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('fleet.importCredsDesc')));
    const accountJson = (0, theme_and_dom_1.jsonField)(importer, (0, i18n_1.message)('fleet.accountJson'), 'agy-google-account-json', undefined);
    const file = (0, theme_and_dom_1.field)(importer, (0, i18n_1.message)('fleet.credentialJsonFile'), 'agy-google-account-file', '', 'file');
    file.accept = '.json,application/json';
    file.addEventListener('change', async () => {
        try {
            const selected = file.files?.[0];
            if (!selected)
                return;
            if (selected.size > 512 * 1024)
                throw new i18n_1.UiError((0, i18n_1.message)('fleet.accountFileTooLarge'));
            accountJson.value = await selected.text();
        }
        catch (error) {
            (0, theme_and_dom_1.setStatus)(status, (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('fleet.readCredFileError'), true);
        }
    });
    importer.append((0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.importAccountsBtn'), () => {
        let data;
        try {
            data = JSON.parse(accountJson.value);
        }
        catch {
            throw new i18n_1.UiError((0, i18n_1.message)('fleet.invalidJsonCreds'));
        }
        const root = data && typeof data === 'object' && !Array.isArray(data)
            ? data
            : undefined;
        const values = Array.isArray(data)
            ? data
            : root && 'accounts' in root
                ? root.accounts
                : root && 'googleAccounts' in root
                    ? root.googleAccounts
                    : [data];
        if (!Array.isArray(values) || !values.length)
            throw new i18n_1.UiError((0, i18n_1.message)('fleet.importRangeError'));
        const incoming = values.map((value) => {
            if (!value || typeof value !== 'object' || Array.isArray(value))
                throw new i18n_1.UiError((0, i18n_1.message)('fleet.accountMustBeObject'));
            const entry = value;
            const text = (key, alternate) => {
                const keys = alternate ? [key, alternate] : [key];
                for (const candidate of keys) {
                    if (!(candidate in entry) || entry[candidate] === undefined || entry[candidate] === null)
                        continue;
                    const raw = entry[candidate];
                    if (typeof raw !== 'string')
                        throw new i18n_1.UiError((0, i18n_1.message)('fleet.accountFieldString', { field: candidate }));
                    const trimmed = raw.trim();
                    if (trimmed)
                        return trimmed;
                }
                return '';
            };
            const resolveId = () => {
                if (!('id' in entry) || entry.id === undefined || entry.id === null)
                    return randomId();
                if (typeof entry.id !== 'string' || !entry.id.trim()) {
                    throw new i18n_1.UiError((0, i18n_1.message)('fleet.accountIdString'));
                }
                return entry.id.trim();
            };
            const parseExpiresAt = () => {
                const raw = entry.expiresAt;
                if (raw === undefined || raw === null)
                    return undefined;
                if (typeof raw === 'string' && !raw.trim())
                    return undefined;
                if (typeof raw !== 'number' && typeof raw !== 'string') {
                    throw new i18n_1.UiError((0, i18n_1.message)('fleet.expiryWholeNumber'));
                }
                const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
                if (!Number.isSafeInteger(parsed) || parsed <= 0) {
                    throw new i18n_1.UiError((0, i18n_1.message)('fleet.expiryWholeNumber'));
                }
                return parsed;
            };
            const rawEndpoint = text('cloudCodeEndpoint');
            const cloudCodeEndpoint = rawEndpoint ? (0, theme_and_dom_1.validUrl)(rawEndpoint) : undefined;
            const email = text('email');
            const expiresAt = parseExpiresAt();
            const account = {
                id: resolveId(),
                label: text('label', 'accountEmail') || (0, i18n_1.formatUiMessage)((0, i18n_1.message)('fleet.importedAccountDefaultLabel')),
                ...(email ? { email } : {}),
                refreshToken: text('refreshToken', 'refresh_token'),
                accessToken: text('accessToken', 'access_token'),
                clientId: text('clientId', 'client_id'),
                clientSecret: text('clientSecret', 'client_secret'),
                project: text('project', 'quota_project_id'),
                ...(entry.authMode === 'custom' || entry.authMode === 'antigravity' ? { authMode: entry.authMode } : {}),
                ...(cloudCodeEndpoint ? { cloudCodeEndpoint } : {}),
                enabled: entry.enabled !== false,
                ...(expiresAt !== undefined ? { expiresAt } : {}),
            };
            if (!account.refreshToken && !account.accessToken)
                throw new i18n_1.UiError((0, i18n_1.message)('fleet.importedNeedToken'));
            if (account.refreshToken && !account.clientId)
                throw new i18n_1.UiError((0, i18n_1.message)('fleet.importedRefreshNeedsClient'));
            return account;
        });
        const mergedIds = new Set(accounts.map((existing) => existing.id));
        for (const account of incoming)
            mergedIds.add(account.id);
        if (mergedIds.size > 50)
            throw new i18n_1.UiError((0, i18n_1.message)('fleet.max50Accounts'));
        for (const account of incoming)
            addAccount(account);
        accountJson.value = '';
        file.value = '';
        (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)(incoming.length === 1 ? 'fleet.importedAccountsOne' : 'fleet.importedAccountsMany', {
            count: incoming.length,
        }));
    }, status));
    panel.append(list, actions, editor, login, importer, status);
    parent.append(panel);
    renderAccounts();
    return () => accounts.map((account) => ({ ...account }));
}
function createGoogleFleetPanel(state) {
    const quotaCache = new Map();
    let fleetEpoch = 0;
    let fleetError = '';
    let fleetCollapsed = false;
    let fleetTargetPool = '';
    try {
        fleetCollapsed = localStorage.getItem('agy_google_fleet_collapsed') === 'true';
    }
    catch { }
    let fleetRefreshing = false;
    function fleetMembers(models) {
        const members = [];
        for (const model of models) {
            if (model.provider !== 'google-cloudcode' || !Array.isArray(model.googleAccounts))
                continue;
            for (const account of model.googleAccounts) {
                if (!account?.id)
                    continue;
                members.push({ account, owner: model });
            }
        }
        return members;
    }
    function fleetAccounts(models) {
        const rows = new Map();
        for (const member of fleetMembers(models)) {
            const { owner, account } = member;
            const email = (account.email || quotaCache.get(quotaKey(owner, account))?.quota?.email)?.trim();
            // Only a known email identifies a shared account. Unknown memberships stay
            // separate, and grouping never replaces the original owner/account used by actions.
            const key = email ? `email:${email.toLowerCase()}` : `member:${owner.name}:${account.id}`;
            const row = rows.get(key);
            if (row)
                row.members.push(member);
            else
                rows.set(key, { identity: email || account.label || account.id, members: [member] });
        }
        return [...rows.values()];
    }
    function quotaKey(model, account) {
        return JSON.stringify([
            model.name,
            model.apiUrl,
            model.externalModelName,
            account.id,
            account.email,
            account.clientId,
            account.project,
            account.authMode,
            account.cloudCodeEndpoint,
        ]);
    }
    async function connectFleetAccount(modelName, replaceAccountId) {
        if (state.fleetBusy)
            throw new i18n_1.UiError((0, i18n_1.message)('fleet.waitAccountChange'));
        const { body, status, footer, close } = (0, theme_and_dom_1.openModal)(state, (0, i18n_1.message)(replaceAccountId ? 'fleet.reconnectTitle' : 'fleet.addGoogleAccountTitle'));
        body.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('fleet.browserSignInSaveTo', { model: modelName })));
        const footerActions = (0, theme_and_dom_1.element)('div', 'agy-actions');
        footerActions.append((0, theme_and_dom_1.button)((0, i18n_1.message)('common.cancel'), close, undefined, false, 'sm', { bypassBusyGuard: true }));
        footer.append((0, theme_and_dom_1.element)('span'), footerActions);
        const cancelLogin = () => {
            void electron_1.ipcRenderer.invoke('storage:google-login-cancel').catch(() => { });
        };
        state.cancelModalOperation = cancelLogin;
        (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('fleet.waitingSignIn'));
        try {
            await runFleetAction(async () => {
                const result = (await electron_1.ipcRenderer.invoke('storage:google-login', {
                    authMode: 'antigravity',
                }));
                if (!body.isConnected)
                    return;
                (0, types_1.requireSuccess)(result, (0, i18n_1.message)('fleet.connectError'));
                if (!result.account)
                    throw new i18n_1.UiError((0, i18n_1.message)('fleet.googleNoAccount'));
                (0, types_1.requireSuccess)(await electron_1.ipcRenderer.invoke('storage:google-link-account', {
                    modelName,
                    accountId: result.account.id,
                    ...(replaceAccountId ? { replaceAccountId } : {}),
                }), (0, i18n_1.message)('fleet.connectError'));
                quotaCache.clear();
                state.onNotifyConfigChange('next-request', (0, i18n_1.message)(replaceAccountId ? 'fleet.accountReconnectedNotice' : 'fleet.accountAddedNotice'));
                if (!body.isConnected)
                    return;
                close();
            }, { showFleetError: false });
        }
        catch (error) {
            if (body.isConnected)
                (0, theme_and_dom_1.setStatus)(status, (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('fleet.connectError'), true);
        }
        finally {
            if (state.cancelModalOperation === cancelLogin)
                state.cancelModalOperation = undefined;
        }
    }
    function removeFleetAccount(account, modelName) {
        const { body, status, close } = (0, theme_and_dom_1.openModal)(state, (0, i18n_1.message)('fleet.removeGoogleAccountTitle'));
        body.append((0, theme_and_dom_1.element)('p', '', (0, i18n_1.message)('fleet.removeGoogleAccountConfirm', {
            account: account.email || account.label || account.id,
            model: modelName,
        })));
        const removeBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.removeAccount'), async () => {
            await runFleetAction(async () => {
                const owner = state.modelList.find((model) => model.name === modelName);
                const remainingEnabled = Array.isArray(owner?.googleAccounts)
                    ? owner.googleAccounts.some((item) => item.id !== account.id && item.enabled !== false)
                    : false;
                const autoDisabledPool = Boolean(owner && owner.enabled !== false && !remainingEnabled);
                (0, types_1.requireSuccess)(await electron_1.ipcRenderer.invoke('storage:google-remove-account', { modelName, accountId: account.id }), (0, i18n_1.message)('fleet.accountChangeFailed'));
                quotaCache.clear();
                state.onNotifyConfigChange(autoDisabledPool ? 'new-session' : 'next-request', autoDisabledPool
                    ? (0, i18n_1.message)('fleet.poolAutoDisabledModel', { model: modelName })
                    : (0, i18n_1.message)('fleet.accountRemovedPoolNotice'));
            }, { showFleetError: false });
            close();
        }, status);
        removeBtn.classList.add('agy-btn-danger');
        body.append(removeBtn, (0, theme_and_dom_1.button)((0, i18n_1.message)('common.cancel'), close, undefined, false, 'sm', { bypassBusyGuard: true }));
    }
    async function runFleetAction(action, options) {
        if (state.fleetBusy)
            throw new i18n_1.UiError((0, i18n_1.message)('fleet.waitAccountChange'));
        const showFleetError = options?.showFleetError !== false;
        state.fleetBusy = true;
        fleetError = '';
        renderGoogleFleet();
        const disabledControls = [];
        const roots = document.querySelectorAll('#agy-custom-models-section, #agy-modal-overlay, .agy-modal-overlay');
        for (const root of roots) {
            for (const control of root.querySelectorAll('button,input,select,textarea')) {
                if (control.dataset.agyBypassBusy === 'true' || control.disabled)
                    continue;
                control.dataset.agyFleetDisabled = '1';
                control.disabled = true;
                disabledControls.push(control);
            }
        }
        try {
            await action();
        }
        catch (error) {
            if (showFleetError)
                fleetError = (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('fleet.accountChangeFailed');
            throw error;
        }
        finally {
            // Keep the lock until fresh records replace the old model/group closures.
            // The button helper also guards controls created during an async rerender.
            try {
                await state.onModelsChanged();
            }
            finally {
                state.fleetBusy = false;
                for (const control of disabledControls) {
                    if (control.dataset.agyFleetDisabled !== '1')
                        continue;
                    delete control.dataset.agyFleetDisabled;
                    if (control.isConnected && control.dataset.agyLocked !== 'true' && control.dataset.agyBusy !== 'true') {
                        control.disabled = false;
                    }
                }
                renderGoogleFleet();
                void refreshFleetQuotas();
            }
        }
    }
    async function updateFleetAccounts(members, update, updateAvailability = false, changeReason = (0, i18n_1.message)('fleet.configUpdatedNotice')) {
        // Read current records and save each owner once. A card is a display grouping;
        // its members retain their original IDs, credentials, projects and endpoints.
        const current = (0, types_1.assertIpcArray)(await types_1.storageAPI.getCustomModels(), (0, i18n_1.message)('models.loadError'));
        let poolAutoDisabled = false;
        let updatedAny = false;
        for (const owner of current) {
            const selected = new Set(members.filter((m) => m.owner.name === owner.name).map((m) => m.account.id));
            if (!selected.size || !Array.isArray(owner.googleAccounts))
                continue;
            const accounts = owner.googleAccounts;
            const updated = accounts.map((account) => (selected.has(account.id) ? update(account) : account));
            const hadEnabled = accounts.some((account) => account.enabled !== false);
            const hasEnabled = updated.some((account) => account.enabled !== false);
            if (updateAvailability && owner.enabled !== false && !hasEnabled)
                poolAutoDisabled = true;
            (0, types_1.requireSuccess)(await types_1.storageAPI.saveCustomModel({
                ...owner,
                googleAccounts: updated,
                ...(updateAvailability ? { enabled: hasEnabled ? (hadEnabled ? owner.enabled : true) : false } : {}),
            }), (0, i18n_1.message)('fleet.accountChangeFailed'));
            updatedAny = true;
        }
        if (updatedAny) {
            state.onNotifyConfigChange(poolAutoDisabled ? 'new-session' : 'next-request', poolAutoDisabled ? (0, i18n_1.message)('fleet.poolAutoDisabled') : changeReason);
        }
    }
    function editFleetLabel(identity, members) {
        const { body, status, close } = (0, theme_and_dom_1.openModal)(state, (0, i18n_1.message)('fleet.editAccountLabelTitle'));
        body.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('fleet.editAccountLabelDesc', { identity })));
        const label = (0, theme_and_dom_1.field)(body, (0, i18n_1.message)('fleet.accountLabel'), 'agy-fleet-account-label', members[0]?.account.label || '');
        body.append((0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.saveAccountLabel'), async () => {
            await runFleetAction(() => updateFleetAccounts(members, (account) => ({ ...account, label: label.value.trim() }), false, (0, i18n_1.message)('fleet.labelUpdatedNotice')), { showFleetError: false });
            close();
        }, status, true), (0, theme_and_dom_1.button)((0, i18n_1.message)('common.cancel'), close, undefined, false, 'sm', { bypassBusyGuard: true }));
    }
    function removeFleetMemberships(identity, members) {
        const { body, status, close } = (0, theme_and_dom_1.openModal)(state, (0, i18n_1.message)('fleet.removeFromFleetTitle'));
        body.append((0, theme_and_dom_1.element)('p', '', (0, i18n_1.message)(members.length === 1 ? 'fleet.removeFromFleetConfirmOne' : 'fleet.removeFromFleetConfirmMany', {
            identity,
            count: members.length,
        })), (0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('fleet.removeFromFleetNote')));
        const removeAllBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.removeFromAllPools'), async () => {
            await runFleetAction(async () => {
                const removedByModel = new Map();
                for (const { owner, account } of members) {
                    (0, types_1.requireSuccess)(await electron_1.ipcRenderer.invoke('storage:google-remove-account', {
                        modelName: owner.name,
                        accountId: account.id,
                    }), (0, i18n_1.message)('fleet.accountChangeFailed'));
                    let ids = removedByModel.get(owner.name);
                    if (!ids) {
                        ids = new Set();
                        removedByModel.set(owner.name, ids);
                    }
                    ids.add(account.id);
                }
                let autoDisabledPool = false;
                for (const [ownerName, removedIds] of removedByModel) {
                    const owner = state.modelList.find((model) => model.name === ownerName);
                    if (!owner || owner.enabled === false)
                        continue;
                    const remainingEnabled = Array.isArray(owner.googleAccounts)
                        ? owner.googleAccounts.some((item) => !removedIds.has(item.id) && item.enabled !== false)
                        : false;
                    if (!remainingEnabled) {
                        autoDisabledPool = true;
                        break;
                    }
                }
                if (removedByModel.size > 0) {
                    state.onNotifyConfigChange(autoDisabledPool ? 'new-session' : 'next-request', autoDisabledPool ? (0, i18n_1.message)('fleet.removedFleetPoolDisabled') : (0, i18n_1.message)('fleet.removedFleetNotice'));
                }
            }, { showFleetError: false });
            close();
        }, status);
        removeAllBtn.classList.add('agy-btn-danger');
        body.append(removeAllBtn, (0, theme_and_dom_1.button)((0, i18n_1.message)('common.cancel'), close, undefined, false, 'sm', { bypassBusyGuard: true }));
    }
    function relativeQuotaReset(value) {
        const diff = Date.parse(value) - Date.now();
        if (!Number.isFinite(diff))
            return '';
        if (diff <= 0)
            return (0, i18n_1.message)('fleet.resetDue');
        const minutes = Math.ceil(diff / 60000);
        if (minutes >= 1440) {
            return (0, i18n_1.message)('fleet.resetsInDays', {
                days: Math.floor(minutes / 1440),
                hours: Math.floor((minutes % 1440) / 60),
            });
        }
        if (minutes >= 60) {
            return (0, i18n_1.message)('fleet.resetsInHours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
        }
        return (0, i18n_1.message)('fleet.resetsInMinutes', { minutes });
    }
    function renderPoolQuota(quota, cached) {
        if (cached?.quota?.planTier) {
            const tier = cached.quota.planTier;
            quota.append((0, theme_and_dom_1.element)('span', `agy-pool-badge${/\bpro\b/i.test(tier) ? ' agy-plan-pro' : ''}`, tier));
        }
        if (cached?.error) {
            quota.append((0, theme_and_dom_1.element)('div', 'agy-status agy-error', cached.error));
            return;
        }
        if (!cached) {
            quota.append((0, theme_and_dom_1.element)('span', 'agy-muted', (0, i18n_1.message)('fleet.loadingQuota')));
            return;
        }
        // The flat snapshot contains every parsed bucket, including groups. Never
        // deduplicate across projects, model pools, or distinct model buckets.
        const buckets = cached.quota?.buckets || [];
        if (!buckets.length) {
            quota.append((0, theme_and_dom_1.element)('span', 'agy-muted', (0, i18n_1.message)('fleet.noBuckets')));
            return;
        }
        const groups = new Map();
        for (const bucket of buckets) {
            const title = bucket.groupName || '';
            groups.set(title, [...(groups.get(title) || []), bucket]);
        }
        for (const [groupTitle, groupBuckets] of groups) {
            const group = (0, theme_and_dom_1.element)('div', 'agy-quota-group');
            group.append((0, theme_and_dom_1.element)('div', 'agy-quota-group-title', groupTitle || (0, i18n_1.message)('fleet.reportedQuota')));
            for (const bucket of groupBuckets) {
                const block = (0, theme_and_dom_1.element)('div', 'agy-quota-bucket');
                const fraction = bucket.remainingFraction;
                const known = typeof fraction === 'number' && Number.isFinite(fraction);
                block.dataset.exhausted = String(known && fraction <= 0);
                const mappedKey = FLEET_BUCKET_LABELS.get(bucket.id);
                const bucketTitle = bucket.displayName || (mappedKey ? (0, i18n_1.message)(mappedKey) : bucket.id);
                const heading = (0, theme_and_dom_1.element)('div', 'agy-quota-heading');
                heading.append((0, theme_and_dom_1.element)('span', 'agy-muted', bucketTitle), (0, theme_and_dom_1.element)('span', 'agy-quota-value', known
                    ? (0, i18n_1.message)('fleet.pctRemaining', { pct: Math.round(Math.max(0, Math.min(1, fraction)) * 100) })
                    : (0, i18n_1.message)('fleet.remainingQuotaUnknown')));
                block.append(heading);
                if (known) {
                    const progress = (0, theme_and_dom_1.element)('progress');
                    progress.max = 1;
                    progress.value = Math.max(0, Math.min(1, fraction));
                    const progressLabel = groupTitle
                        ? (0, i18n_1.message)('fleet.progressLabelWithGroup', { group: groupTitle, bucket: bucketTitle })
                        : bucketTitle;
                    (0, i18n_1.bindUiAttribute)(progress, 'aria-label', (0, i18n_1.message)('fleet.progressAria', { label: progressLabel }));
                    block.append(progress);
                }
                if (bucket.resetTime) {
                    const text = relativeQuotaReset(bucket.resetTime);
                    if (text) {
                        const reset = (0, theme_and_dom_1.element)('div', 'agy-quota-reset', text);
                        const resetMs = Date.parse(bucket.resetTime);
                        if (Number.isFinite(resetMs))
                            (0, i18n_1.bindUiTimestamp)(reset, resetMs, 'datetime', 'title');
                        block.append(reset);
                    }
                }
                group.append(block);
            }
            quota.append(group);
        }
    }
    async function refreshFleetQuotas(force = false) {
        if (fleetRefreshing || state.fleetBusy)
            return;
        const container = document.getElementById('agy-google-account-pool-section');
        if (!container?.isConnected || container.hidden)
            return;
        if (fleetCollapsed && !force)
            return;
        const members = fleetMembers(state.modelList).filter(({ owner, account }) => force || Date.now() - (quotaCache.get(quotaKey(owner, account))?.at || 0) >= 120000);
        if (!members.length)
            return;
        const epoch = fleetEpoch;
        fleetRefreshing = true;
        renderGoogleFleet();
        try {
            // A small sequential queue avoids a login or quota request burst on large fleets.
            for (const { account, owner } of members) {
                if (!container.isConnected || fleetEpoch !== epoch || state.fleetBusy)
                    break;
                const key = quotaKey(owner, account);
                if (!force && Date.now() - (quotaCache.get(key)?.at || 0) < 120000)
                    continue;
                try {
                    const result = (await electron_1.ipcRenderer.invoke('storage:google-test-account', {
                        modelName: owner.name,
                        accountId: account.id,
                    }));
                    (0, types_1.requireSuccess)(result, (0, i18n_1.message)('fleet.quotaCheckError'));
                    if (fleetEpoch === epoch)
                        quotaCache.set(key, { quota: result.quota, at: Date.now() });
                }
                catch (error) {
                    if (fleetEpoch === epoch) {
                        quotaCache.set(key, {
                            error: (0, types_1.formatErrorMessage)(error, (0, i18n_1.message)('fleet.quotaCheckError')) || (0, i18n_1.message)('fleet.quotaCheckError'),
                            at: Date.now(),
                        });
                    }
                }
            }
        }
        finally {
            fleetRefreshing = false;
            if (container.isConnected)
                renderGoogleFleet();
            if (fleetEpoch !== epoch)
                void refreshFleetQuotas();
        }
    }
    function renderGoogleFleet() {
        const container = document.getElementById('agy-google-account-pool-section');
        if (!container)
            return;
        const restoreScroll = (0, theme_and_dom_1.captureScrollPosition)(container);
        const rows = fleetAccounts(state.modelList);
        const hasGoogleModels = state.modelList.some((model) => model.provider === 'google-cloudcode');
        container.hidden = !hasGoogleModels;
        if (!hasGoogleModels) {
            container.replaceChildren();
            restoreScroll();
            return;
        }
        const keys = new Set(fleetMembers(state.modelList).map(({ account, owner }) => quotaKey(owner, account)));
        for (const key of quotaCache.keys())
            if (!keys.has(key))
                quotaCache.delete(key);
        const header = (0, theme_and_dom_1.element)('div', 'agy-toolbar');
        const collapse = (0, theme_and_dom_1.button)('', () => {
            fleetCollapsed = !fleetCollapsed;
            try {
                localStorage.setItem('agy_google_fleet_collapsed', String(fleetCollapsed));
            }
            catch { }
            renderGoogleFleet();
            document.getElementById('agy-fleet-collapse')?.focus({ preventScroll: true });
            if (!fleetCollapsed)
                void refreshFleetQuotas();
        });
        collapse.classList.add('agy-fleet-toggle');
        collapse.id = 'agy-fleet-collapse';
        collapse.setAttribute('aria-expanded', String(!fleetCollapsed));
        collapse.setAttribute('aria-controls', 'agy-fleet-details');
        const chevron = (0, theme_and_dom_1.createNativeSvg)(theme_and_dom_1.NATIVE_CHEVRON_RIGHT_PATH, 14);
        chevron.classList.add('agy-fleet-chevron');
        collapse.append(chevron, (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)(rows.length === 1 ? 'fleet.headerCountOne' : 'fleet.headerCountMany', { count: rows.length })));
        header.append(collapse);
        const actions = (0, theme_and_dom_1.element)('div', 'agy-actions');
        const targetPool = (0, theme_and_dom_1.element)('select', 'no-focus-ring');
        targetPool.id = 'agy-fleet-target-pool';
        (0, i18n_1.bindUiAttribute)(targetPool, 'aria-label', (0, i18n_1.message)('fleet.poolSelectAria'));
        for (const model of state.modelList.filter((model) => model.provider === 'google-cloudcode')) {
            const option = (0, theme_and_dom_1.element)('option', '', model.displayName || model.name);
            option.value = model.name;
            targetPool.append(option);
        }
        if (Array.from(targetPool.options).some((option) => option.value === fleetTargetPool))
            targetPool.value = fleetTargetPool;
        targetPool.onchange = () => {
            fleetTargetPool = targetPool.value;
        };
        actions.append(targetPool);
        const add = (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.addAccount'), () => connectFleetAccount(targetPool.value));
        add.id = 'agy-pool-add-account-btn';
        const refresh = (0, theme_and_dom_1.button)(fleetRefreshing ? (0, i18n_1.message)('fleet.refreshingQuotas') : (0, i18n_1.message)('fleet.refreshQuotas'), () => refreshFleetQuotas(true));
        refresh.id = 'agy-fleet-refresh';
        refresh.disabled = fleetRefreshing;
        actions.append(add, refresh);
        header.append(actions);
        const wrap = (0, theme_and_dom_1.element)('div', 'agy-fleet-details');
        wrap.id = 'agy-fleet-details';
        wrap.hidden = fleetCollapsed;
        const fallback = (0, theme_and_dom_1.element)('label', 'agy-fleet-fallback');
        const fallbackInput = (0, theme_and_dom_1.element)('input', 'no-focus-ring');
        fallbackInput.type = 'checkbox';
        fallbackInput.id = 'agy-fleet-native-failover';
        const googleModels = state.modelList.filter((model) => model.provider === 'google-cloudcode');
        const enabledFallbacks = googleModels.filter((model) => model.googlePool?.nativeFailoverEnabled === true).length;
        fallbackInput.checked = enabledFallbacks > 0;
        fallbackInput.indeterminate = enabledFallbacks > 0 && enabledFallbacks < googleModels.length;
        fallback.append(fallbackInput, (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('fleet.nativeFailover')), (0, theme_and_dom_1.element)('span', 'agy-muted', fallbackInput.indeterminate
            ? (0, i18n_1.message)('fleet.somePoolsEnabled')
            : fallbackInput.checked
                ? (0, i18n_1.message)('common.enabled')
                : (0, i18n_1.message)('common.disabled')));
        fallbackInput.addEventListener('change', async () => {
            const enabled = fallbackInput.checked;
            try {
                await runFleetAction(async () => {
                    const models = (0, types_1.assertIpcArray)(await types_1.storageAPI.getCustomModels(), (0, i18n_1.message)('models.loadError'));
                    let savedAny = false;
                    for (const model of models) {
                        if (model.provider !== 'google-cloudcode')
                            continue;
                        (0, types_1.requireSuccess)(await types_1.storageAPI.saveCustomModel({
                            ...model,
                            googlePool: { ...(model.googlePool || {}), nativeFailoverEnabled: enabled },
                        }), (0, i18n_1.message)('fleet.accountChangeFailed'));
                        savedAny = true;
                    }
                    if (savedAny) {
                        state.onNotifyConfigChange('next-request', (0, i18n_1.message)('fleet.fallbackChangedNotice', {
                            state: (0, i18n_1.message)(enabled ? 'fleet.fallbackStateEnabled' : 'fleet.fallbackStateDisabled'),
                        }));
                    }
                });
            }
            catch {
                /* runFleetAction displays the persisted result and error. */
            }
        });
        wrap.append(fallback, (0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('fleet.fleetHelpDesc')));
        const table = (0, theme_and_dom_1.element)('table', 'agy-fleet-table');
        (0, i18n_1.bindUiAttribute)(table, 'aria-label', (0, i18n_1.message)('fleet.tableAria'));
        const tbody = (0, theme_and_dom_1.element)('tbody');
        for (const { identity: accountIdentity, members } of rows) {
            const row = (0, theme_and_dom_1.element)('tr');
            row.dataset.accountIdentity = accountIdentity;
            const cell = (0, theme_and_dom_1.element)('td');
            const card = (0, theme_and_dom_1.element)('article', 'agy-fleet-card');
            const cardHeader = (0, theme_and_dom_1.element)('div', 'agy-fleet-card-header');
            const identity = (0, theme_and_dom_1.element)('div');
            identity.append((0, theme_and_dom_1.element)('div', 'agy-fleet-label', accountIdentity), (0, theme_and_dom_1.element)('div', 'agy-muted', (0, i18n_1.message)(members.length === 1 ? 'fleet.memberCountOne' : 'fleet.memberCountMany', { count: members.length })));
            const labels = [
                ...new Set(members
                    .map(({ account }) => account.label?.trim())
                    .filter((label) => !!label && label !== accountIdentity)),
            ];
            if (labels.length)
                identity.append((0, theme_and_dom_1.element)('div', 'agy-muted', labels.join(' · ')));
            const activeCount = members.filter(({ account }) => account.enabled !== false).length;
            identity.append((0, theme_and_dom_1.element)('span', `agy-fleet-account-state agy-pool-badge${activeCount === 0 ? ' agy-pool-disabled' : ''}`, activeCount === 0
                ? (0, i18n_1.message)('common.disabled')
                : activeCount === members.length
                    ? (0, i18n_1.message)('common.enabled')
                    : (0, i18n_1.message)('fleet.partiallyEnabled')));
            const accountActions = (0, theme_and_dom_1.element)('div', 'agy-actions agy-fleet-account-actions');
            const removeFromFleetBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.removeFromFleet'), () => removeFleetMemberships(accountIdentity, members));
            removeFromFleetBtn.classList.add('agy-btn-danger');
            accountActions.append((0, theme_and_dom_1.button)(activeCount ? (0, i18n_1.message)('fleet.disableAccount') : (0, i18n_1.message)('fleet.enableAccount'), async () => {
                try {
                    await runFleetAction(() => updateFleetAccounts(members, (account) => ({ ...account, enabled: activeCount === 0 }), true, (0, i18n_1.message)(activeCount ? 'fleet.accountDisabledNotice' : 'fleet.accountEnabledNotice')));
                }
                catch {
                    /* runFleetAction displays the persisted error in fleet status. */
                }
            }), (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.editLabel'), () => editFleetLabel(accountIdentity, members)), removeFromFleetBtn);
            cardHeader.append(identity, accountActions);
            card.append(cardHeader);
            const pools = (0, theme_and_dom_1.element)('div', 'agy-fleet-pools');
            for (const { account, owner } of members) {
                const cached = quotaCache.get(quotaKey(owner, account));
                const pool = (0, theme_and_dom_1.element)('section', 'agy-fleet-pool');
                pool.setAttribute('role', 'group');
                (0, i18n_1.bindUiAttribute)(pool, 'aria-label', (0, i18n_1.message)('fleet.poolAria', { model: owner.displayName || owner.name, id: account.id }));
                pool.dataset.modelName = owner.name;
                pool.dataset.accountId = account.id;
                const poolHeading = (0, theme_and_dom_1.element)('div', 'agy-group-heading');
                const poolIdentity = (0, theme_and_dom_1.element)('div');
                const poolMeta = (0, theme_and_dom_1.element)('div', 'agy-muted');
                poolMeta.append(document.createTextNode(`${owner.name} · `), (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('fleet.poolAccountMeta', { id: account.id })));
                if (account.project) {
                    poolMeta.append(document.createTextNode(' · '), (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('fleet.poolProjectMeta', { project: account.project })));
                }
                poolIdentity.append((0, theme_and_dom_1.element)('h3', '', owner.displayName || owner.name), poolMeta);
                const preferred = owner.googlePool?.preferredAccountId === account.id;
                const enabled = owner.enabled !== false && account.enabled !== false;
                poolHeading.append(poolIdentity, (0, theme_and_dom_1.element)('span', `agy-pool-badge${preferred ? ' agy-pool-preferred' : ''}`, !enabled ? (0, i18n_1.message)('common.disabled') : preferred ? (0, i18n_1.message)('fleet.preferred') : (0, i18n_1.message)('fleet.automatic')));
                pool.append(poolHeading);
                const quota = (0, theme_and_dom_1.element)('div', 'agy-fleet-quotas');
                renderPoolQuota(quota, cached);
                const rowActions = (0, theme_and_dom_1.element)('div', 'agy-actions');
                const choose = (0, theme_and_dom_1.button)(preferred ? (0, i18n_1.message)('fleet.automatic') : (0, i18n_1.message)('fleet.usePreferred'), async () => {
                    try {
                        await runFleetAction(async () => {
                            (0, types_1.requireSuccess)(await electron_1.ipcRenderer.invoke('storage:google-select-account', {
                                modelName: owner.name,
                                ...(preferred ? {} : { accountId: account.id }),
                            }), (0, i18n_1.message)('fleet.accountChangeFailed'));
                            state.onNotifyConfigChange('next-request', (0, i18n_1.message)(preferred ? 'fleet.selectionResetAuto' : 'fleet.preferredUpdated'));
                        });
                    }
                    catch {
                        /* runFleetAction displays the persisted error in fleet status. */
                    }
                });
                choose.disabled = !enabled;
                const removePoolBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.remove'), () => removeFleetAccount(account, owner.name));
                removePoolBtn.classList.add('agy-btn-danger');
                rowActions.append(choose, account.authMode === 'antigravity'
                    ? (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.reconnect'), () => connectFleetAccount(owner.name, account.id))
                    : (0, theme_and_dom_1.button)((0, i18n_1.message)('fleet.editAccount'), () => state.onOpenModelModal(owner)), removePoolBtn);
                pool.append(quota, rowActions);
                pools.append(pool);
            }
            card.append(pools);
            cell.append(card);
            row.append(cell);
            tbody.append(row);
        }
        table.append(tbody);
        wrap.append(table);
        const status = (0, theme_and_dom_1.statusNode)();
        (0, theme_and_dom_1.setStatus)(status, fleetError || (fleetRefreshing ? (0, i18n_1.message)('fleet.checkingPoolQuotas') : ''), !!fleetError);
        container.setAttribute('aria-busy', String(state.fleetBusy || fleetRefreshing));
        container.replaceChildren(header, status, wrap);
        if (state.fleetBusy) {
            for (const control of container.querySelectorAll('button,input,select')) {
                if (control !== collapse && control.dataset.agyBypassBusy !== 'true' && !control.disabled) {
                    control.dataset.agyFleetDisabled = '1';
                    control.disabled = true;
                }
            }
        }
        restoreScroll();
    }
    return {
        invalidateQuotas: () => {
            fleetEpoch++;
            quotaCache.clear();
        },
        refreshFleetQuotas,
        renderGoogleFleet,
    };
}
  },
  './model-manager-panel': function (exports, module) {
Object.defineProperty(exports, "__esModule", { value: true });
exports.createModelManagerPanel = createModelManagerPanel;
/** Settings model list, Add/Edit model modal, discovery, import/export, probes, diagnostics, and gateway modals. */
const electron_1 = __electron;
const types_1 = __load("./types");
const theme_and_dom_1 = __load("./theme-and-dom");
const i18n_1 = __load("./i18n");
const google_fleet_panel_1 = __load("./google-fleet-panel");
const roles_swarm_modal_1 = __load("./roles-swarm-modal");
function pluralModelsMessage(count) {
    return (0, i18n_1.message)(count === 1 ? 'common.countModelsOne' : 'common.countModelsMany', { count });
}
function hasRolesOrCompaction(entry) {
    return ((Array.isArray(entry.nativeRoles) && entry.nativeRoles.length > 0) ||
        entry.compactionThresholdPercent !== undefined ||
        Boolean(entry.compactionReasoningEffort));
}
function sameStringArray(a, b) {
    const listA = Array.isArray(a) ? a.filter((v) => typeof v === 'string') : [];
    const listB = Array.isArray(b) ? b.filter((v) => typeof v === 'string') : [];
    return listA.length === listB.length && listA.every((v, i) => v === listB[i]);
}
function classifyModelSaveScope(saved, existing, mode) {
    if (mode !== 'edit' || !existing) {
        return hasRolesOrCompaction(saved) ? 'restart-required' : 'new-session';
    }
    const restartFieldChanged = (saved.compactionThresholdPercent ?? undefined) !== (existing.compactionThresholdPercent ?? undefined) ||
        (saved.compactionReasoningEffort || undefined) !== (existing.compactionReasoningEffort || undefined) ||
        !sameStringArray(saved.nativeRoles, existing.nativeRoles);
    if (restartFieldChanged)
        return 'restart-required';
    const catalogFieldChanged = saved.name !== existing.name ||
        (saved.displayName || '') !== (existing.displayName || '') ||
        (saved.description || '') !== (existing.description || '') ||
        (saved.enabled !== false) !== (existing.enabled !== false) ||
        (saved.contextWindow ?? undefined) !== (existing.contextWindow ?? undefined) ||
        (saved.maxOutputTokens ?? undefined) !== (existing.maxOutputTokens ?? undefined) ||
        (saved.supportsThinking ?? undefined) !== (existing.supportsThinking ?? undefined) ||
        (saved.supportsVision ?? undefined) !== (existing.supportsVision ?? undefined) ||
        !sameStringArray(saved.supportedReasoningEfforts, existing.supportedReasoningEfforts) ||
        (saved.thinkingBudget ?? undefined) !== (existing.thinkingBudget ?? undefined);
    return catalogFieldChanged ? 'new-session' : 'next-request';
}
function createModelManagerPanel(state, googleFleet) {
    let renderVersion = 0;
    let swarmToggleQueue = Promise.resolve();
    function readActionError(error, fallback) {
        if ((0, i18n_1.isUiError)(error))
            return error.uiMessage;
        if (error && typeof error === 'object' && 'message' in error) {
            const msg = error.message;
            if (typeof msg === 'string') {
                const cleaned = msg.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
                return cleaned || fallback;
            }
        }
        return (0, types_1.formatErrorMessage)(error, '') || fallback;
    }
    function stripTransientNativeFields(entry) {
        const copy = { ...entry };
        delete copy.originalName;
        delete copy.copyFrom;
        delete copy.nativeCatalogId;
        delete copy.nativeModelId;
        delete copy.nativePickerAvailable;
        delete copy.nativePickerError;
        delete copy.nativeContextWindow;
        delete copy.nativeMaxOutputTokens;
        delete copy.nativeModelExperiments;
        delete copy.effectiveReasoningEfforts;
        return copy;
    }
    function setRowStatusAfterRender(modelName, statusText, error = false) {
        const rows = Array.from(document.querySelectorAll('#agy-custom-models-content [data-model-name]'));
        const row = rows.find((item) => item.dataset.modelName === modelName);
        const target = row?.querySelector('.agy-status');
        if (!target)
            return false;
        (0, theme_and_dom_1.setStatus)(target, statusText, error);
        return true;
    }
    function enqueueSwarmToggle(modelName, rowStatus) {
        const reportRowFailure = (errText) => {
            if (rowStatus.isConnected) {
                (0, theme_and_dom_1.setStatus)(rowStatus, errText, true);
            }
            else if (!setRowStatusAfterRender(modelName, errText, true)) {
                const mainStatus = document.getElementById('agy-main-status');
                if (mainStatus)
                    (0, theme_and_dom_1.setStatus)(mainStatus, errText, true);
            }
        };
        const run = swarmToggleQueue.then(async () => {
            const opGen = (0, roles_swarm_modal_1.beginRolesConfigGeneration)(state);
            try {
                const [rolesRaw, modelsRaw] = await Promise.all([
                    types_1.storageAPI.getOrchestratorRolesConfig(),
                    types_1.storageAPI.getCustomModels(),
                ]);
                const payload = (0, types_1.assertIpcValue)(rolesRaw, (0, i18n_1.message)('roles.loadConfigError'));
                const freshModels = (0, types_1.assertIpcArray)(modelsRaw, (0, i18n_1.message)('models.loadError'));
                if (!payload || typeof payload !== 'object' || !payload.config || typeof payload.config !== 'object') {
                    throw new i18n_1.UiError((0, i18n_1.message)('roles.configUnavailable'));
                }
                if (payload.configSource === 'corrupt-fallback') {
                    throw new i18n_1.UiError((0, i18n_1.message)('models.swarmCorruptConfig'));
                }
                if (typeof payload.revision !== 'string' || !payload.revision.trim()) {
                    throw new i18n_1.UiError((0, i18n_1.message)('models.swarmRevisionRequired'));
                }
                const nextConfig = (0, roles_swarm_modal_1.computeNextSwarmConfigForToggle)(payload.config, freshModels, modelName);
                const saved = (0, types_1.requireSuccess)((0, types_1.assertIpcValue)(await types_1.storageAPI.saveOrchestratorRolesConfig(nextConfig, payload.revision), (0, i18n_1.message)('models.swarmToggleError')), (0, i18n_1.message)('models.swarmToggleError'));
                (0, roles_swarm_modal_1.publishRolesConfigIfCurrent)(state, opGen, saved);
                state.onNotifyConfigChange('restart-required', (0, i18n_1.message)('models.swarmUpdatedNotice', { name: modelName }));
                await modelsChanged();
            }
            catch (error) {
                reportRowFailure(readActionError(error, (0, i18n_1.message)('models.swarmToggleError')));
            }
        });
        swarmToggleQueue = run.then(() => undefined, () => undefined);
        return run;
    }
    async function modelsChanged() {
        const restore = (0, theme_and_dom_1.captureScrollPosition)(document.getElementById('agy-custom-models-section') || document.body);
        googleFleet.invalidateQuotas();
        await renderCustomModelsList();
        const mount = state.onFindSettingsMount();
        if (mount)
            (0, theme_and_dom_1.findRefreshButton)(mount)?.click();
        restore();
    }
    function uniqueName(base) {
        let name = base, index = 2;
        while (state.modelList.some((model) => model.name === name))
            name = `${base}-${index++}`;
        return name;
    }
    function openDeleteModelModal(model) {
        const { body, status, close } = (0, theme_and_dom_1.openModal)(state, (0, i18n_1.message)('models.deleteModalTitle'));
        body.append((0, theme_and_dom_1.element)('p', '', (0, i18n_1.message)('models.deleteModalPrompt', { name: model.displayName || model.name })), (0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('models.deleteModalDetail')));
        const actions = (0, theme_and_dom_1.element)('div', 'agy-actions');
        const confirmDeleteBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.deleteModalConfirm'), async () => {
            const visibleRows = Array.from(document.querySelectorAll('#agy-custom-models-content [data-model-name]'));
            const deletedIndex = visibleRows.findIndex((row) => row.dataset.modelName === model.name);
            const adjacentNames = [
                ...visibleRows.slice(deletedIndex + 1),
                ...visibleRows.slice(0, deletedIndex).reverse(),
            ].map((row) => row.dataset.modelName);
            (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.deletingStatus'));
            (0, types_1.requireSuccess)(await types_1.storageAPI.deleteCustomModel(model.name));
            state.onNotifyConfigChange('new-session', (0, i18n_1.message)('models.deletedNotice', { name: model.displayName || model.name }));
            // The user may have closed this dialog while storage was updating.
            const dialogStillOpen = body.isConnected;
            if (dialogStillOpen)
                close();
            const focusAfterClose = document.activeElement;
            await modelsChanged();
            if (dialogStillOpen &&
                !document.getElementById('agy-modal-overlay') &&
                (document.activeElement === document.body || document.activeElement === focusAfterClose)) {
                const remainingRows = Array.from(document.querySelectorAll('#agy-custom-models-content [data-model-name]'));
                const adjacentRow = adjacentNames
                    .map((name) => remainingRows.find((row) => row.dataset.modelName === name))
                    .find(Boolean);
                const nextFocus = adjacentRow?.querySelector('button[data-custgrav-action="delete-model"]') ||
                    document.getElementById('agy-add-model');
                nextFocus?.focus({ preventScroll: true });
            }
        }, status, false);
        confirmDeleteBtn.classList.add('agy-btn-danger');
        actions.append((0, theme_and_dom_1.button)((0, i18n_1.message)('common.cancel'), close, undefined, false, 'sm', { bypassBusyGuard: true }), confirmDeleteBtn);
        body.append(actions);
    }
    async function renderCustomModelsList() {
        (0, theme_and_dom_1.hideUiTooltip)();
        const target = document.getElementById('agy-custom-models-content');
        if (!target)
            return;
        const version = ++renderVersion;
        const loadGen = (0, roles_swarm_modal_1.beginRolesConfigGeneration)(state);
        try {
            const [modelsRaw, rolesConfig] = await Promise.all([
                types_1.storageAPI.getCustomModels(),
                types_1.storageAPI
                    .getOrchestratorRolesConfig()
                    .then((raw) => {
                    const parsed = (0, types_1.assertIpcValue)(raw, (0, i18n_1.message)('roles.loadConfigError'));
                    return parsed && typeof parsed === 'object' && parsed.config && typeof parsed.config === 'object'
                        ? parsed
                        : null;
                })
                    .catch(() => null),
            ]);
            const models = (0, types_1.assertIpcArray)(modelsRaw, (0, i18n_1.message)('models.loadError'));
            if (version !== renderVersion || !target.isConnected)
                return;
            const restoreScroll = (0, theme_and_dom_1.captureScrollPosition)(target);
            state.modelList = models;
            (0, roles_swarm_modal_1.publishRolesConfigIfCurrent)(state, loadGen, rolesConfig);
            (0, theme_and_dom_1.syncPickerCache)(state, models);
            googleFleet.renderGoogleFleet();
            void googleFleet.refreshFleetQuotas();
            const prefs = (0, theme_and_dom_1.readUiPrefs)();
            const sectionEl = document.getElementById('agy-custom-models-section');
            if (sectionEl)
                sectionEl.dataset.configOpen = String(prefs.showConfig);
            const content = document.createDocumentFragment();
            const totalByGroup = new Map();
            const groups = new Map();
            let hiddenDisabledCount = 0;
            let matchingCount = 0;
            for (const model of models) {
                const key = `${model.provider}\n${model.apiUrl}`;
                totalByGroup.set(key, [...(totalByGroup.get(key) || []), model]);
                if (state.searchTerm &&
                    !`${model.displayName} ${model.name} ${model.externalModelName} ${model.provider}`
                        .toLowerCase()
                        .includes(state.searchTerm))
                    continue;
                matchingCount++;
                if (!prefs.showDisabled && model.enabled === false) {
                    hiddenDisabledCount++;
                    continue;
                }
                groups.set(key, [...(groups.get(key) || []), model]);
            }
            const disabledDesc = document.getElementById('agy-toggle-disabled-desc');
            if (disabledDesc) {
                (0, i18n_1.setUiElementText)(disabledDesc, !prefs.showDisabled && hiddenDisabledCount > 0
                    ? (0, i18n_1.message)('settings.showDisabledHiddenDesc', { count: hiddenDisabledCount })
                    : (0, i18n_1.message)('settings.showDisabledDesc'));
            }
            if (!groups.size) {
                if (!prefs.showDisabled && hiddenDisabledCount > 0) {
                    const emptyCard = (0, theme_and_dom_1.element)('div', 'agy-card agy-empty-card');
                    emptyCard.id = 'agy-disabled-empty-state';
                    emptyCard.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)(hiddenDisabledCount === 1 ? 'models.hiddenDisabledOne' : 'models.hiddenDisabledMany', {
                        count: hiddenDisabledCount,
                    })), (0, theme_and_dom_1.button)((0, i18n_1.message)('models.showAllModels'), () => {
                        const nextPrefs = { ...(0, theme_and_dom_1.readUiPrefs)(), showDisabled: true };
                        (0, theme_and_dom_1.writeUiPrefs)(nextPrefs);
                        const disabledBtn = document.getElementById('agy-toggle-disabled');
                        disabledBtn?.setAttribute('aria-checked', 'true');
                        void renderCustomModelsList();
                    }, undefined, false, 'xs'));
                    content.append(emptyCard);
                }
                else {
                    content.append((0, theme_and_dom_1.element)('p', 'agy-muted', matchingCount || models.length ? (0, i18n_1.message)('models.noSearchMatch') : (0, i18n_1.message)('models.emptyHint')));
                }
            }
            const orderedGroups = [...groups.entries()].sort(([, a], [, b]) => {
                const aHasEnabled = a.some((entry) => entry.enabled !== false) ? 0 : 1;
                const bHasEnabled = b.some((entry) => entry.enabled !== false) ? 0 : 1;
                return aHasEnabled - bHasEnabled;
            });
            let groupIndex = 0;
            for (const [groupKey, groupModels] of orderedGroups) {
                const first = groupModels[0];
                const groupCardId = `agy-group-card-${groupIndex++}`;
                const group = (0, theme_and_dom_1.element)('section', 'agy-group');
                group.dataset.groupKey = groupKey;
                const header = (0, theme_and_dom_1.element)('div', 'agy-group-heading');
                const heading = (0, theme_and_dom_1.element)('div', 'agy-group-header-info');
                const totalGroupModels = totalByGroup.get(groupKey) || groupModels;
                const enabledCount = totalGroupModels.filter((model) => model.enabled !== false).length;
                const isGroupFiltered = groupModels.length < totalGroupModels.length;
                const isCollapsed = prefs.collapsedGroups.includes(groupKey);
                const titleLine = (0, theme_and_dom_1.element)('div', 'agy-group-title-line');
                const toggleBtn = (0, theme_and_dom_1.element)('button', 'agy-group-toggle no-focus-ring');
                toggleBtn.type = 'button';
                toggleBtn.setAttribute('aria-expanded', String(!isCollapsed));
                toggleBtn.setAttribute('aria-controls', groupCardId);
                const chevron = (0, theme_and_dom_1.createNativeSvg)(theme_and_dom_1.NATIVE_CHEVRON_RIGHT_PATH, 16);
                chevron.classList.add('agy-group-chevron');
                const groupTitle = (0, theme_and_dom_1.element)('h3', 'agy-group-name', (0, theme_and_dom_1.formatProviderDisplayName)(first.provider));
                const groupCount = (0, theme_and_dom_1.element)('span', 'agy-badge agy-group-count', isGroupFiltered
                    ? (0, i18n_1.message)('models.groupCountFiltered', {
                        enabled: enabledCount,
                        total: totalGroupModels.length,
                        shown: groupModels.length,
                    })
                    : (0, i18n_1.message)('models.groupCount', { enabled: enabledCount, total: totalGroupModels.length }));
                toggleBtn.append(chevron, groupTitle, groupCount);
                titleLine.append(toggleBtn);
                heading.append(titleLine, (0, theme_and_dom_1.element)('div', 'agy-muted agy-group-endpoint', first.apiUrl));
                const groupStatus = (0, theme_and_dom_1.statusNode)();
                const actions = (0, theme_and_dom_1.element)('div', 'agy-actions agy-group-actions');
                actions.hidden = !prefs.showConfig;
                actions.append((0, theme_and_dom_1.attachTooltip)((0, theme_and_dom_1.button)((0, i18n_1.message)('models.discoverModels'), () => openModelModal(first, 'discover'), groupStatus, false, 'xs'), (0, i18n_1.message)('models.discoverModelsTooltip')));
                const allEnabled = groupModels.every((model) => model.enabled !== false);
                const toggleGroupLabel = isGroupFiltered
                    ? allEnabled
                        ? (0, i18n_1.message)('models.disableVisible')
                        : (0, i18n_1.message)('models.enableVisible')
                    : allEnabled
                        ? (0, i18n_1.message)('models.disableGroup')
                        : (0, i18n_1.message)('models.enableGroup');
                const toggleGroupTip = isGroupFiltered
                    ? allEnabled
                        ? (0, i18n_1.message)('models.disableVisibleTip')
                        : (0, i18n_1.message)('models.enableVisibleTip')
                    : allEnabled
                        ? (0, i18n_1.message)('models.disableGroupTip')
                        : (0, i18n_1.message)('models.enableGroupTip');
                actions.append((0, theme_and_dom_1.attachTooltip)((0, theme_and_dom_1.button)(toggleGroupLabel, async () => {
                    let savedCount = 0;
                    let failure;
                    try {
                        for (const model of groupModels) {
                            const latest = state.modelList.find((entry) => entry.name === model.name) || model;
                            (0, types_1.requireSuccess)(await types_1.storageAPI.saveCustomModel({ ...latest, enabled: !allEnabled }), (0, i18n_1.message)('models.saveFailed'));
                            savedCount++;
                        }
                    }
                    catch (error) {
                        failure = error;
                    }
                    finally {
                        if (savedCount > 0) {
                            await modelsChanged();
                            state.onNotifyConfigChange('new-session', (0, i18n_1.message)(allEnabled ? 'models.groupDisabledNotice' : 'models.groupEnabledNotice', {
                                count: pluralModelsMessage(savedCount),
                            }));
                        }
                    }
                    if (failure !== undefined) {
                        const errDetail = (0, types_1.formatErrorMessage)(failure, '') || (0, i18n_1.message)('models.saveFailed');
                        const msg = savedCount > 0
                            ? (0, i18n_1.message)(allEnabled ? 'models.partialGroupDisableError' : 'models.partialGroupEnableError', {
                                saved: savedCount,
                                total: pluralModelsMessage(groupModels.length),
                                error: errDetail,
                            })
                            : errDetail;
                        if (savedCount > 0) {
                            const liveGroup = Array.from(document.querySelectorAll('#agy-custom-models-content .agy-group')).find((el) => el.dataset.groupKey === groupKey);
                            const liveStatus = liveGroup?.querySelector(':scope > .agy-status') ||
                                document.getElementById('agy-main-status');
                            if (liveStatus) {
                                (0, theme_and_dom_1.setStatus)(liveStatus, msg, true);
                                return;
                            }
                        }
                        if ((0, i18n_1.isUiMessage)(msg))
                            throw new i18n_1.UiError(msg);
                        throw new Error(msg);
                    }
                }, groupStatus, false, 'xs'), toggleGroupTip));
                header.append(heading, actions);
                const card = (0, theme_and_dom_1.element)('div', 'agy-card agy-group-card');
                card.id = groupCardId;
                card.hidden = isCollapsed;
                toggleBtn.addEventListener('click', () => {
                    const current = (0, theme_and_dom_1.readUiPrefs)();
                    const set = new Set(current.collapsedGroups);
                    const nextCollapsed = !set.has(groupKey);
                    if (nextCollapsed)
                        set.add(groupKey);
                    else
                        set.delete(groupKey);
                    (0, theme_and_dom_1.writeUiPrefs)({ ...current, collapsedGroups: [...set] });
                    card.hidden = nextCollapsed;
                    toggleBtn.setAttribute('aria-expanded', String(!nextCollapsed));
                    toggleBtn.focus({ preventScroll: true });
                });
                group.append(header, groupStatus, card);
                for (const model of groupModels) {
                    const isEnabled = model.enabled !== false;
                    const row = (0, theme_and_dom_1.element)('div', 'agy-row');
                    row.dataset.modelName = model.name;
                    row.dataset.enabled = String(isEnabled);
                    const rowTop = (0, theme_and_dom_1.element)('div', 'agy-row-top');
                    const info = (0, theme_and_dom_1.element)('div', 'agy-row-info');
                    const titleRow = (0, theme_and_dom_1.element)('div', 'agy-row-title');
                    titleRow.append((0, theme_and_dom_1.element)('span', 'agy-row-name', model.displayName || model.name));
                    const subRow = (0, theme_and_dom_1.element)('div', 'agy-row-sub');
                    subRow.append((0, theme_and_dom_1.element)('span', 'agy-muted agy-row-id', model.externalModelName));
                    const metaRow = (0, theme_and_dom_1.element)('span', 'agy-row-meta');
                    const statePill = (0, theme_and_dom_1.element)('span', 'agy-pill agy-pill-status', isEnabled ? (0, i18n_1.message)('common.enabled') : (0, i18n_1.message)('common.disabled'));
                    statePill.dataset.enabled = String(isEnabled);
                    metaRow.append(statePill);
                    if (model.reasoningEffort || model.defaultReasoningEffort) {
                        const effortPill = (0, theme_and_dom_1.element)('span', 'agy-pill', (0, i18n_1.message)('models.effortPill', { effort: (0, theme_and_dom_1.savedEffortMessage)(model) }));
                        effortPill.dataset.custgravRole = 'effort-pill';
                        metaRow.append(effortPill);
                    }
                    if (Array.isArray(model.nativeRoles)) {
                        if (model.nativeRoles.includes('orchestrator')) {
                            metaRow.append((0, theme_and_dom_1.element)('span', 'agy-pill agy-pill-accent', (0, i18n_1.message)('models.roleOrchestrator')));
                        }
                        if (model.nativeRoles.includes('executor')) {
                            metaRow.append((0, theme_and_dom_1.element)('span', 'agy-pill agy-pill-accent', (0, i18n_1.message)('models.roleExecutor')));
                        }
                    }
                    if ((0, roles_swarm_modal_1.isModelInSwarm)(model, state.orchestratorRolesConfig?.config)) {
                        metaRow.append((0, theme_and_dom_1.element)('span', 'agy-pill agy-pill-swarm', (0, i18n_1.message)('models.swarm')));
                    }
                    subRow.append(metaRow);
                    info.append(titleRow, subRow);
                    if (model.nativePickerAvailable === false)
                        info.append((0, theme_and_dom_1.element)('div', 'agy-muted', (0, types_1.nonBlankText)(model.nativePickerError) ?? (0, i18n_1.message)('models.notInNativePicker')));
                    const rowStatus = (0, theme_and_dom_1.statusNode)();
                    info.append(rowStatus);
                    const primaryActions = (0, theme_and_dom_1.element)('div', 'agy-actions agy-row-primary');
                    const toggleEnabledBtn = (0, theme_and_dom_1.button)(isEnabled ? (0, i18n_1.message)('models.disable') : (0, i18n_1.message)('models.enable'), async () => {
                        const latest = state.modelList.find((entry) => entry.name === model.name) || model;
                        const nextEnabled = latest.enabled === false;
                        (0, types_1.requireSuccess)(await types_1.storageAPI.saveCustomModel({ ...latest, enabled: nextEnabled }), (0, i18n_1.message)('models.saveFailed'));
                        state.onNotifyConfigChange('new-session', (0, i18n_1.message)(nextEnabled ? 'models.enabledNotice' : 'models.disabledNotice', {
                            name: latest.displayName || latest.name,
                        }));
                        await modelsChanged();
                    }, rowStatus, false, 'xs');
                    toggleEnabledBtn.setAttribute('aria-pressed', String(isEnabled));
                    if (isEnabled)
                        toggleEnabledBtn.classList.add('agy-btn-state-on');
                    (0, theme_and_dom_1.attachTooltip)(toggleEnabledBtn, isEnabled ? (0, i18n_1.message)('models.disableTip') : (0, i18n_1.message)('models.enableTip'));
                    const editBtn = (0, theme_and_dom_1.attachTooltip)((0, theme_and_dom_1.button)((0, i18n_1.message)('models.edit'), () => openModelModal(model, 'edit'), rowStatus, false, 'xs'), (0, i18n_1.message)('models.editTip'));
                    primaryActions.append(toggleEnabledBtn, editBtn);
                    rowTop.append(info, primaryActions);
                    const secondaryActions = (0, theme_and_dom_1.element)('div', 'agy-actions agy-row-secondary');
                    secondaryActions.hidden = !prefs.showConfig;
                    let rowProbeSeq = 0;
                    const runGuardedRowProbe = async (fn) => {
                        const seq = ++rowProbeSeq;
                        try {
                            const result = await fn();
                            if (seq !== rowProbeSeq || !row.isConnected || !rowStatus.isConnected)
                                return undefined;
                            return result;
                        }
                        catch (error) {
                            if (seq !== rowProbeSeq || !row.isConnected || !rowStatus.isConnected)
                                return undefined;
                            throw error;
                        }
                    };
                    const testBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.test'), async () => {
                        const latest = state.modelList.find((entry) => entry.name === model.name) || model;
                        (0, theme_and_dom_1.setStatus)(rowStatus, (0, i18n_1.message)('models.testingStatus'));
                        const raw = await runGuardedRowProbe(() => types_1.storageAPI.testModelConnection(latest));
                        if (!raw)
                            return;
                        const result = (0, types_1.requireSuccess)(raw);
                        (0, theme_and_dom_1.setStatus)(rowStatus, (0, types_1.nonBlankText)(result.message) || (0, i18n_1.message)('models.connectionOk'));
                    }, rowStatus, false, 'xs');
                    testBtn.classList.add('agy-btn-ghost');
                    (0, theme_and_dom_1.attachTooltip)(testBtn, (0, i18n_1.message)('models.testTip'));
                    const testGenBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.testGeneration'), async () => {
                        const latest = state.modelList.find((entry) => entry.name === model.name) || model;
                        (0, theme_and_dom_1.setStatus)(rowStatus, (0, i18n_1.message)('models.testingGenerationStatus'));
                        const raw = await runGuardedRowProbe(() => types_1.storageAPI.testModelGeneration(latest));
                        if (!raw)
                            return;
                        const result = (0, types_1.requireSuccess)(raw);
                        (0, theme_and_dom_1.setStatus)(rowStatus, (0, types_1.nonBlankText)(result.message) || (0, i18n_1.message)('models.generationOk'));
                    }, rowStatus, false, 'xs');
                    testGenBtn.classList.add('agy-btn-ghost');
                    (0, theme_and_dom_1.attachTooltip)(testGenBtn, (0, i18n_1.message)('models.testGenerationTip'));
                    const testToolsBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.testTools'), async () => {
                        const latest = state.modelList.find((entry) => entry.name === model.name) || model;
                        (0, theme_and_dom_1.setStatus)(rowStatus, (0, i18n_1.message)('models.testingToolsStatus'));
                        const result = await runGuardedRowProbe(() => types_1.storageAPI.testModelTools(latest));
                        if (!result)
                            return;
                        (0, types_1.requireSuccess)(result);
                        const fallbackSummary = typeof result.latencyMs === 'number'
                            ? (0, i18n_1.message)(result.roundTripVerified ? 'models.toolsRoundTripOkMs' : 'models.toolsOkMs', {
                                ms: result.latencyMs,
                            })
                            : (0, i18n_1.message)(result.roundTripVerified ? 'models.toolsRoundTripOk' : 'models.toolsOk');
                        (0, theme_and_dom_1.setStatus)(rowStatus, (0, types_1.nonBlankText)(result.message) || fallbackSummary);
                    }, rowStatus, false, 'xs');
                    testToolsBtn.classList.add('agy-btn-ghost');
                    (0, theme_and_dom_1.attachTooltip)(testToolsBtn, (0, i18n_1.message)('models.testToolsTip'));
                    const syncBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.sync'), async () => {
                        (0, theme_and_dom_1.setStatus)(rowStatus, (0, i18n_1.message)('models.syncingMetadataStatus'));
                        const rawRefreshed = await runGuardedRowProbe(() => types_1.storageAPI.refreshModelMetadata(model.name));
                        if (!rawRefreshed)
                            return;
                        const refreshed = (0, types_1.requireSuccess)(rawRefreshed);
                        const latest = state.modelList.find((entry) => entry.name === model.name);
                        if (!row.isConnected || !latest)
                            return;
                        if (!refreshed.found) {
                            (0, theme_and_dom_1.setStatus)(rowStatus, (0, i18n_1.message)('models.notListedByProvider', { id: model.externalModelName }));
                            return;
                        }
                        const updated = stripTransientNativeFields(latest);
                        if (refreshed.supportsThinking !== undefined)
                            updated.supportsThinking = refreshed.supportsThinking;
                        if (Array.isArray(refreshed.supportedReasoningEfforts)) {
                            if (refreshed.supportedReasoningEfforts.length > 0) {
                                updated.supportedReasoningEfforts = [...refreshed.supportedReasoningEfforts];
                            }
                            else {
                                delete updated.supportedReasoningEfforts;
                            }
                        }
                        else if (refreshed.supportsThinking === false) {
                            delete updated.supportedReasoningEfforts;
                        }
                        const allowedEfforts = Array.isArray(updated.supportedReasoningEfforts) && updated.supportedReasoningEfforts.length > 0
                            ? updated.supportedReasoningEfforts
                            : undefined;
                        if (updated.supportsThinking === false) {
                            delete updated.defaultReasoningEffort;
                            delete updated.reasoningEffort;
                        }
                        else {
                            if (refreshed.defaultReasoningEffort &&
                                (!allowedEfforts || allowedEfforts.includes(refreshed.defaultReasoningEffort))) {
                                updated.defaultReasoningEffort = refreshed.defaultReasoningEffort;
                            }
                            else if (allowedEfforts &&
                                updated.defaultReasoningEffort &&
                                !allowedEfforts.includes(updated.defaultReasoningEffort)) {
                                delete updated.defaultReasoningEffort;
                            }
                            if (allowedEfforts && updated.reasoningEffort && !allowedEfforts.includes(updated.reasoningEffort)) {
                                delete updated.reasoningEffort;
                            }
                        }
                        if (refreshed.supportsVision !== undefined)
                            updated.supportsVision = refreshed.supportsVision;
                        if (updated.contextWindow == null &&
                            typeof refreshed.contextWindow === 'number' &&
                            (typeof updated.maxOutputTokens !== 'number' || refreshed.contextWindow > updated.maxOutputTokens)) {
                            updated.contextWindow = refreshed.contextWindow;
                        }
                        if (updated.maxOutputTokens == null &&
                            typeof refreshed.maxOutputTokens === 'number' &&
                            (typeof updated.contextWindow !== 'number' || refreshed.maxOutputTokens < updated.contextWindow)) {
                            updated.maxOutputTokens = refreshed.maxOutputTokens;
                        }
                        (0, types_1.requireSuccess)(await types_1.storageAPI.saveCustomModel(updated), (0, i18n_1.message)('models.saveFailed'));
                        state.onNotifyConfigChange('new-session', (0, i18n_1.message)('models.syncedMetadataNotice', { id: refreshed.externalModelName || model.externalModelName }));
                        await modelsChanged();
                        setRowStatusAfterRender(model.name, (0, i18n_1.message)('models.syncedMetadataNotice', { id: refreshed.externalModelName || model.externalModelName }));
                    }, rowStatus, false, 'xs');
                    syncBtn.classList.add('agy-btn-ghost');
                    (0, theme_and_dom_1.attachTooltip)(syncBtn, (0, i18n_1.message)('models.syncTip'));
                    const roleToggleButton = (role, label, tip) => {
                        const active = Array.isArray(model.nativeRoles) && model.nativeRoles.includes(role);
                        const roleBtn = (0, theme_and_dom_1.button)(label, async () => {
                            const latest = state.modelList.find((entry) => entry.name === model.name) || model;
                            const currentSet = new Set(Array.isArray(latest.nativeRoles) ? latest.nativeRoles : []);
                            if (currentSet.has(role))
                                currentSet.delete(role);
                            else
                                currentSet.add(role);
                            const ordered = ['orchestrator', 'executor'].filter((candidate) => currentSet.has(candidate));
                            const payload = stripTransientNativeFields(latest);
                            if (ordered.length > 0)
                                payload.nativeRoles = ordered;
                            else
                                delete payload.nativeRoles;
                            (0, types_1.requireSuccess)(await types_1.storageAPI.saveCustomModel(payload), (0, i18n_1.message)('models.saveFailed'));
                            state.onNotifyConfigChange('restart-required', (0, i18n_1.message)('models.roleUpdatedNotice', {
                                role: (0, i18n_1.message)(role === 'orchestrator' ? 'models.roleOrchestrator' : 'models.roleExecutor'),
                                name: latest.displayName || latest.name,
                            }));
                            await modelsChanged();
                        }, rowStatus, false, 'xs');
                        roleBtn.classList.add('agy-btn-ghost');
                        if (active)
                            roleBtn.classList.add('agy-btn-role-on');
                        roleBtn.setAttribute('aria-pressed', String(active));
                        (0, theme_and_dom_1.attachTooltip)(roleBtn, tip);
                        return roleBtn;
                    };
                    const orchBtn = roleToggleButton('orchestrator', (0, i18n_1.message)('models.roleOrchestrator'), (0, i18n_1.message)('models.roleOrchestratorTip'));
                    const execBtn = roleToggleButton('executor', (0, i18n_1.message)('models.roleExecutor'), (0, i18n_1.message)('models.roleExecutorTip'));
                    const swarmActive = (0, roles_swarm_modal_1.isModelInSwarm)(model, state.orchestratorRolesConfig?.config);
                    const swarmBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.swarm'), () => enqueueSwarmToggle(model.name, rowStatus), rowStatus, false, 'xs');
                    swarmBtn.classList.add('agy-btn-ghost');
                    if (swarmActive)
                        swarmBtn.classList.add('agy-btn-state-on');
                    swarmBtn.setAttribute('aria-pressed', String(swarmActive));
                    (0, theme_and_dom_1.attachTooltip)(swarmBtn, (0, i18n_1.message)('models.swarmTip'));
                    const dupBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.duplicate'), () => openModelModal(model, 'duplicate'), rowStatus, false, 'xs');
                    dupBtn.classList.add('agy-btn-ghost');
                    (0, theme_and_dom_1.attachTooltip)(dupBtn, (0, i18n_1.message)('models.duplicateTip'));
                    const deleteBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.delete'), () => openDeleteModelModal(model), rowStatus, false, 'xs');
                    deleteBtn.dataset.custgravAction = 'delete-model';
                    deleteBtn.classList.add('agy-btn-ghost', 'agy-btn-danger');
                    (0, theme_and_dom_1.attachTooltip)(deleteBtn, (0, i18n_1.message)('models.deleteTip'));
                    const effortButtons = model.supportsThinking === false
                        ? []
                        : [
                            (() => {
                                const resolvedFormat = (0, theme_and_dom_1.resolveModelApiFormat)(model);
                                const declaredOpenAi = (resolvedFormat === 'openai' || resolvedFormat === 'openai-responses') &&
                                    (0, theme_and_dom_1.supportsReasoningEffort)(model, state.providersCache) &&
                                    !!model.supportedReasoningEfforts?.length;
                                const effortBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.effortVariants'), async () => {
                                    (0, theme_and_dom_1.setStatus)(rowStatus, (0, i18n_1.message)('models.creatingVariantsStatus'));
                                    const result = (0, types_1.requireSuccess)(await electron_1.ipcRenderer.invoke('storage:create-effort-variants', model.name));
                                    state.onNotifyConfigChange('new-session', (0, i18n_1.message)('models.createdVariantsNotice', {
                                        count: result.count ?? 3,
                                        name: model.displayName || model.name,
                                    }));
                                    await modelsChanged();
                                    setRowStatusAfterRender(model.name, (0, i18n_1.message)('models.createdVariantsRow', { count: result.count ?? 3 }));
                                }, rowStatus, false, 'xs');
                                effortBtn.classList.add('agy-btn-ghost');
                                (0, theme_and_dom_1.attachTooltip)(effortBtn, declaredOpenAi
                                    ? (0, i18n_1.message)('models.effortVariantsDeclaredTip')
                                    : (0, i18n_1.message)('models.effortVariantsDefaultTip'));
                                return effortBtn;
                            })(),
                        ];
                    const actionSep = () => {
                        const sep = (0, theme_and_dom_1.element)('span', 'agy-action-sep');
                        sep.setAttribute('aria-hidden', 'true');
                        return sep;
                    };
                    secondaryActions.append(testBtn, testGenBtn, testToolsBtn, actionSep(), syncBtn, orchBtn, execBtn, swarmBtn, actionSep(), dupBtn, ...effortButtons, deleteBtn);
                    row.append(rowTop, secondaryActions);
                    card.append(row);
                }
                content.append(group);
            }
            if (groups.size > 0 && !prefs.showDisabled && hiddenDisabledCount > 0) {
                content.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)(hiddenDisabledCount === 1 ? 'models.hiddenDisabledOne' : 'models.hiddenDisabledMany', {
                    count: hiddenDisabledCount,
                })));
            }
            target.replaceChildren(content);
            restoreScroll();
        }
        catch (error) {
            if (version !== renderVersion || !target.isConnected)
                return;
            const errNode = (0, theme_and_dom_1.element)('div', 'agy-status agy-error', (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('models.loadError'));
            errNode.setAttribute('role', 'status');
            target.replaceChildren(errNode);
        }
    }
    async function openModelModal(existing, mode = 'edit') {
        const modalTitle = mode === 'duplicate'
            ? (0, i18n_1.message)('models.modalTitleDuplicate')
            : mode === 'discover'
                ? (0, i18n_1.message)('models.modalTitleDiscover')
                : existing
                    ? (0, i18n_1.message)('models.modalTitleEdit')
                    : (0, i18n_1.message)('models.modalTitleAdd');
        const modalSubtitle = mode === 'discover'
            ? (0, i18n_1.message)('models.modalSubtitleDiscover')
            : existing && mode === 'edit'
                ? existing.externalModelName || existing.name
                : (0, i18n_1.message)('models.modalSubtitleDefault');
        const { body, status, footer, close } = (0, theme_and_dom_1.openModal)(state, modalTitle, { subtitle: modalSubtitle, size: 'lg' });
        try {
            const presets = (0, types_1.assertIpcArray)(await types_1.storageAPI.getPresets(), (0, i18n_1.message)('models.presetsUnavailable'));
            if (!body.isConnected)
                return;
            state.providersCache = [...presets];
            const providers = [...presets];
            if (existing && !providers.some((preset) => preset.id === existing.provider))
                providers.push({
                    id: existing.provider,
                    label: existing.provider,
                    defaultUrl: existing.apiUrl,
                    apiFormat: (0, theme_and_dom_1.resolveModelApiFormat)(existing, presets),
                    keyRequired: false,
                });
            if (!providers.length)
                throw new i18n_1.UiError((0, i18n_1.message)('models.presetsUnavailable'));
            const seedModel = mode === 'discover' ? undefined : existing;
            // All three panels remain mounted in the DOM (inactive panels use `hidden`)
            // so form state, validation, and external selectors stay accessible without tab switching.
            const basicsPanel = (0, theme_and_dom_1.element)('div');
            const routingPanel = (0, theme_and_dom_1.element)('div');
            const advancedPanel = (0, theme_and_dom_1.element)('div');
            const tabs = (0, theme_and_dom_1.createSegmentedTabs)([
                { id: 'model-basics', label: (0, i18n_1.message)('models.tabBasics'), panel: basicsPanel },
                { id: 'model-routing', label: (0, i18n_1.message)('models.tabRouting'), panel: routingPanel },
                { id: 'model-advanced', label: (0, i18n_1.message)('models.tabAdvanced'), panel: advancedPanel },
            ], 'model-basics');
            body.append(tabs.nav, basicsPanel, routingPanel, advancedPanel);
            function focusModalControl(control) {
                const panel = control.closest('[role="tabpanel"]');
                if (panel?.hidden && panel.id.startsWith('agy-tabpanel-')) {
                    tabs.select(panel.id.slice('agy-tabpanel-'.length));
                }
                const details = control.closest('details');
                if (details && !details.open)
                    details.open = true;
                if (!control.closest('[hidden]')) {
                    control.focus({ preventScroll: true });
                }
            }
            function readUrlField(input) {
                try {
                    return (0, theme_and_dom_1.validUrl)(input.value);
                }
                catch (error) {
                    focusModalControl(input);
                    throw error;
                }
            }
            function readNumberField(input, title, minimum = 0) {
                try {
                    return (0, theme_and_dom_1.readNumber)(input, title, minimum);
                }
                catch (error) {
                    focusModalControl(input);
                    throw error;
                }
            }
            function readJsonField(input, title) {
                try {
                    return (0, theme_and_dom_1.readJson)(input, title);
                }
                catch (error) {
                    focusModalControl(input);
                    throw error;
                }
            }
            function failField(control, errMsg) {
                focusModalControl(control);
                if ((0, i18n_1.isUiMessage)(errMsg))
                    throw new i18n_1.UiError(errMsg);
                throw new Error(errMsg);
            }
            let modalProbeSeq = 0;
            const endpointSection = (0, theme_and_dom_1.createFormSection)(basicsPanel, (0, i18n_1.message)('models.sectionEndpoint'));
            const endpointGrid = (0, theme_and_dom_1.element)('div', 'agy-grid');
            const provider = (0, theme_and_dom_1.selectField)(endpointGrid, (0, i18n_1.message)('models.provider'), 'agy-provider', providers.map((preset) => [preset.id, preset.label]), existing?.provider || providers[0].id);
            const preset = () => providers.find((value) => value.id === provider.value) || providers[0];
            const apiUrl = (0, theme_and_dom_1.field)(endpointGrid, (0, i18n_1.message)('models.apiUrl'), 'agy-api-url', existing?.apiUrl || preset().defaultUrl, 'url');
            endpointSection.append(endpointGrid);
            const workersHint = (0, theme_and_dom_1.element)('p', 'agy-inline-note', (0, i18n_1.message)('models.workersHint'));
            endpointSection.append(workersHint);
            function workersConnection() {
                if (provider.value === 'workers-ai')
                    return true;
                try {
                    const url = new URL(apiUrl.value);
                    return url.origin === 'https://api.cloudflare.com' && /^\/client\/v4\/accounts\//.test(url.pathname);
                }
                catch {
                    return false;
                }
            }
            const updateWorkersHint = () => {
                workersHint.hidden = !workersConnection();
            };
            apiUrl.addEventListener('input', updateWorkersHint);
            updateWorkersHint();
            const authRow = (0, theme_and_dom_1.element)('div', 'agy-grid');
            const apiKey = (0, theme_and_dom_1.field)(authRow, (0, i18n_1.message)('models.apiKey'), 'agy-api-key', existing?.apiKey === 'none' ? '' : existing?.apiKey || '', 'password');
            (0, i18n_1.bindUiAttribute)(apiKey, 'placeholder', preset().keyRequired
                ? (0, i18n_1.message)('models.apiKeyRequiredPlaceholder')
                : (0, i18n_1.message)('models.apiKeyOptionalPlaceholder'));
            const opencodeAuth = (0, theme_and_dom_1.selectField)(authRow, (0, i18n_1.message)('models.opencodeAuth'), 'agy-opencode-auth', [
                ['auth', (0, i18n_1.message)('models.opencodeAuthKey')],
                ['noAuth', (0, i18n_1.message)('models.opencodeAuthKeyless')],
            ], existing?.apiKey && existing.apiKey !== 'none' ? 'auth' : 'noAuth');
            (0, theme_and_dom_1.attachFieldInfo)(opencodeAuth, (0, i18n_1.message)('models.opencodeAuthInfo'));
            const authMode = (0, theme_and_dom_1.selectField)(authRow, (0, i18n_1.message)('models.authentication'), 'agy-auth-mode', [
                ['api-key', (0, i18n_1.message)('models.authApiKey')],
                ['codex-local', (0, i18n_1.message)('models.authCodexLocal')],
            ], seedModel?.authMode === 'codex-local' ||
                (seedModel?.authMode === undefined && (seedModel?.provider || provider.value) === 'openai-codex')
                ? 'codex-local'
                : 'api-key');
            (0, theme_and_dom_1.attachFieldInfo)(authMode, (0, i18n_1.message)('models.authCodexInfo'));
            endpointSection.append(authRow);
            const isOpencode = () => ['opencode', 'zen'].includes(provider.value) ||
                (() => {
                    try {
                        const url = new URL(apiUrl.value);
                        return url.origin === 'https://opencode.ai' && !/\/(?:zen|inference)\/go\//.test(url.pathname);
                    }
                    catch {
                        return false;
                    }
                })();
            const isCodexAuthSelected = () => provider.value === 'openai-codex' ||
                (apiFormat.value === 'openai-responses' && authMode.value === 'codex-local');
            const keylessOpencode = () => isOpencode() && opencodeAuth.value === 'noAuth';
            let syncCodexAuthControls = () => { };
            const syncAuthRowSpan = () => {
                const labels = [apiKey.closest('label'), opencodeAuth.closest('label'), authMode.closest('label')].filter((node) => Boolean(node));
                const visible = labels.filter((node) => !node.hidden);
                for (const node of labels) {
                    node.classList.toggle('agy-span-all', visible.length === 1 && node === visible[0]);
                }
            };
            const updateOpencodeAuth = () => {
                opencodeAuth.closest('label').hidden = !isOpencode();
                apiKey.closest('label').hidden =
                    provider.value === 'google-cloudcode' || keylessOpencode() || isCodexAuthSelected();
                syncAuthRowSpan();
            };
            opencodeAuth.addEventListener('change', updateOpencodeAuth);
            apiUrl.addEventListener('input', updateOpencodeAuth);
            const DISCOVERY_PAGE_SIZE = 24;
            const modelSection = (0, theme_and_dom_1.createFormSection)(basicsPanel, (0, i18n_1.message)('models.sectionModel'));
            const modelSectionActions = (0, theme_and_dom_1.element)('div', 'agy-form-section-actions');
            modelSection.querySelector(':scope > .agy-form-section-head')?.append(modelSectionActions);
            const modelIdentityGrid = (0, theme_and_dom_1.element)('div', 'agy-grid');
            const modelId = (0, theme_and_dom_1.field)(modelIdentityGrid, (0, i18n_1.message)('models.modelId'), 'agy-model-id', seedModel?.externalModelName || '');
            (0, i18n_1.bindUiAttribute)(modelId, 'placeholder', (0, i18n_1.message)('models.modelIdPlaceholder'));
            const displayName = (0, theme_and_dom_1.field)(modelIdentityGrid, (0, i18n_1.message)('models.displayName'), 'agy-display-name', mode === 'duplicate'
                ? (0, i18n_1.formatUiMessage)((0, i18n_1.message)('models.duplicateCopyName', {
                    name: existing?.displayName || existing?.externalModelName || '',
                }))
                : seedModel?.displayName || '');
            (0, i18n_1.bindUiAttribute)(displayName, 'placeholder', (0, i18n_1.message)('models.displayNamePlaceholder'));
            const discoveryPanel = (0, theme_and_dom_1.element)('div', 'agy-discovery-panel');
            discoveryPanel.id = 'agy-discovery-panel';
            discoveryPanel.hidden = true;
            const modelOptionsGrid = (0, theme_and_dom_1.element)('div', 'agy-grid');
            const initialResolvedFormat = existing ? (0, theme_and_dom_1.resolveModelApiFormat)(existing, providers) : preset().apiFormat;
            const effort = (0, theme_and_dom_1.selectField)(modelOptionsGrid, (0, i18n_1.message)('models.thinkingEffort'), 'agy-reasoning-effort', (0, theme_and_dom_1.reasoningUiOptions)(seedModel || { provider: provider.value, apiUrl: apiUrl.value.trim(), apiFormat: initialResolvedFormat }, providers), String(seedModel?.reasoningEffort || ''));
            (0, theme_and_dom_1.attachFieldInfo)(effort, (0, i18n_1.message)('models.thinkingEffortInfo'));
            const enabled = (0, theme_and_dom_1.selectField)(modelOptionsGrid, (0, i18n_1.message)('models.status'), 'agy-enabled', [
                ['true', (0, i18n_1.message)('common.enabled')],
                ['false', (0, i18n_1.message)('common.disabled')],
            ], String(seedModel?.enabled !== false));
            modelSection.append(modelIdentityGrid, discoveryPanel, modelOptionsGrid);
            const googleConfig = (0, theme_and_dom_1.element)('div', 'agy-subcard');
            googleConfig.id = 'agy-google-account-config';
            const googleProject = (0, theme_and_dom_1.field)(googleConfig, (0, i18n_1.message)('models.googleDefaultProject'), 'agy-google-project', String(existing?.googleProject || ''));
            const initialPool = existing?.googlePool;
            const poolGrid = (0, theme_and_dom_1.element)('div', 'agy-grid');
            const poolStrategy = (0, theme_and_dom_1.selectField)(poolGrid, (0, i18n_1.message)('models.poolStrategy'), 'agy-google-pool-strategy', [
                ['round-robin', (0, i18n_1.message)('models.poolRoundRobin')],
                ['least-loaded', (0, i18n_1.message)('models.poolLeastLoaded')],
                ['quota', (0, i18n_1.message)('models.poolQuota')],
                ['adaptive', (0, i18n_1.message)('models.poolAdaptive')],
            ], initialPool?.strategy || 'least-loaded');
            const poolConcurrency = (0, theme_and_dom_1.field)(poolGrid, (0, i18n_1.message)('models.poolConcurrency'), 'agy-google-pool-concurrency', String(initialPool?.maxConcurrency || 2), 'number');
            const poolCooldown = (0, theme_and_dom_1.field)(poolGrid, (0, i18n_1.message)('models.poolCooldown'), 'agy-google-pool-cooldown', String(initialPool?.cooldownMs || 60000), 'number');
            const nativeFailover = (0, theme_and_dom_1.selectField)(poolGrid, (0, i18n_1.message)('models.nativeFallback'), 'agy-google-native-failover', [
                ['false', (0, i18n_1.message)('models.nativeFallbackOff')],
                ['true', (0, i18n_1.message)('models.nativeFallbackOn')],
            ], String(initialPool?.nativeFailoverEnabled === true));
            (0, theme_and_dom_1.attachFieldInfo)(nativeFailover, (0, i18n_1.message)('models.nativeFallbackInfo'));
            googleConfig.append(poolGrid);
            const readAccounts = (0, google_fleet_panel_1.createGoogleAccountPanel)(state, googleConfig, Array.isArray(existing?.googleAccounts) ? existing.googleAccounts : [], mode === 'edit' ? existing?.name : undefined);
            basicsPanel.append(googleConfig);
            // Tab 2: Routing & limits
            const protocolSection = (0, theme_and_dom_1.createFormSection)(routingPanel, (0, i18n_1.message)('models.sectionProtocolRoles'));
            const protocolGrid = (0, theme_and_dom_1.element)('div', 'agy-grid');
            const apiFormat = (0, theme_and_dom_1.selectField)(protocolGrid, (0, i18n_1.message)('models.apiFormat'), 'agy-api-format', [
                ['openai', (0, i18n_1.message)('models.apiFormatOpenAi')],
                ['openai-responses', (0, i18n_1.message)('models.apiFormatResponses')],
                ['anthropic', (0, i18n_1.message)('models.apiFormatAnthropic')],
                ['google', (0, i18n_1.message)('models.apiFormatGoogle')],
            ], initialResolvedFormat);
            const initialNativeRoles = Array.isArray(seedModel?.nativeRoles) ? seedModel.nativeRoles : [];
            const initialHasOrch = initialNativeRoles.includes('orchestrator');
            const initialHasExec = initialNativeRoles.includes('executor');
            const nativeRoles = (0, theme_and_dom_1.selectField)(protocolGrid, (0, i18n_1.message)('models.rolePickers'), 'agy-native-roles', [
                ['', (0, i18n_1.message)('models.rolePickersOff')],
                ['orchestrator', (0, i18n_1.message)('models.rolePickersOrch')],
                ['executor', (0, i18n_1.message)('models.rolePickersExec')],
                ['orchestrator,executor', (0, i18n_1.message)('models.rolePickersBoth')],
            ], initialHasOrch && initialHasExec
                ? 'orchestrator,executor'
                : initialHasOrch
                    ? 'orchestrator'
                    : initialHasExec
                        ? 'executor'
                        : '');
            (0, theme_and_dom_1.attachFieldInfo)(nativeRoles, (0, i18n_1.message)('models.rolePickersInfo'));
            protocolSection.append(protocolGrid, (0, theme_and_dom_1.element)('p', 'agy-inline-note', (0, i18n_1.message)('models.rolePickersNote')));
            const fallbacks = (0, theme_and_dom_1.field)(protocolSection, (0, i18n_1.message)('models.fallbackModels'), 'agy-fallback-models', Array.isArray(seedModel?.fallbackModels) ? seedModel.fallbackModels.join(', ') : '');
            (0, i18n_1.bindUiAttribute)(fallbacks, 'placeholder', (0, i18n_1.message)('models.fallbackModelsPlaceholder'));
            (0, theme_and_dom_1.attachFieldInfo)(fallbacks, (0, i18n_1.message)('models.fallbackModelsInfo'));
            const capSection = (0, theme_and_dom_1.createFormSection)(routingPanel, (0, i18n_1.message)('models.sectionCapabilities'));
            const capGrid = (0, theme_and_dom_1.element)('div', 'agy-grid');
            const thinkingSupport = (0, theme_and_dom_1.selectField)(capGrid, (0, i18n_1.message)('models.reasoningThinking'), 'agy-supports-thinking', [
                ['', (0, i18n_1.message)('models.autoDetect')],
                ['true', (0, i18n_1.message)('models.supported')],
                ['false', (0, i18n_1.message)('models.unsupported')],
            ], seedModel?.supportsThinking == null ? '' : String(seedModel.supportsThinking));
            const vision = (0, theme_and_dom_1.selectField)(capGrid, (0, i18n_1.message)('models.imageInput'), 'agy-vision', [
                ['', (0, i18n_1.message)('models.autoDetect')],
                ['true', (0, i18n_1.message)('models.supported')],
                ['false', (0, i18n_1.message)('models.unsupported')],
            ], seedModel?.supportsVision == null ? '' : String(seedModel.supportsVision));
            capSection.append(capGrid);
            const limitsGrid = (0, theme_and_dom_1.element)('div', 'agy-grid-3');
            const context = (0, theme_and_dom_1.field)(limitsGrid, (0, i18n_1.message)('models.contextWindow'), 'agy-context-window', seedModel?.contextWindow != null ? String(seedModel.contextWindow) : '', 'number');
            (0, i18n_1.bindUiAttribute)(context, 'placeholder', (0, i18n_1.message)('models.tokensPlaceholder'));
            const maxOutput = (0, theme_and_dom_1.field)(limitsGrid, (0, i18n_1.message)('models.maxOutput'), 'agy-max-output', seedModel?.maxOutputTokens != null ? String(seedModel.maxOutputTokens) : '', 'number');
            (0, i18n_1.bindUiAttribute)(maxOutput, 'placeholder', (0, i18n_1.message)('models.tokensPlaceholder'));
            const thinking = (0, theme_and_dom_1.field)(limitsGrid, (0, i18n_1.message)('models.thinkingBudget'), 'agy-thinking-budget', seedModel?.thinkingBudget != null ? String(seedModel.thinkingBudget) : '', 'number');
            (0, i18n_1.bindUiAttribute)(thinking, 'placeholder', (0, i18n_1.message)('models.tokensPlaceholder'));
            capSection.append(limitsGrid);
            const updateGoogleVisibility = () => {
                const isGoogle = provider.value === 'google-cloudcode';
                googleConfig.hidden = !isGoogle;
                updateOpencodeAuth();
                apiFormat.closest('label').hidden = isGoogle;
            };
            updateGoogleVisibility();
            updateOpencodeAuth();
            // Tab 3: Advanced (identity & defaults declared before syncMetadataButton snapshot)
            const identitySection = (0, theme_and_dom_1.createFormSection)(advancedPanel, (0, i18n_1.message)('models.sectionIdentity'));
            const identityGrid = (0, theme_and_dom_1.element)('div', 'agy-grid');
            const name = (0, theme_and_dom_1.field)(identityGrid, (0, i18n_1.message)('models.configId'), 'agy-model-name', mode === 'duplicate' ? uniqueName(`${existing?.name}-copy`) : seedModel?.name || '');
            (0, i18n_1.bindUiAttribute)(name, 'placeholder', (0, i18n_1.message)('models.configIdPlaceholder'));
            (0, theme_and_dom_1.attachFieldInfo)(name, (0, i18n_1.message)('models.configIdInfo'));
            const description = (0, theme_and_dom_1.field)(identityGrid, (0, i18n_1.message)('models.description'), 'agy-description', String(seedModel?.description || ''));
            (0, i18n_1.bindUiAttribute)(description, 'placeholder', (0, i18n_1.message)('models.descriptionPlaceholder'));
            identitySection.append(identityGrid);
            const compactionSection = (0, theme_and_dom_1.createFormSection)(advancedPanel, (0, i18n_1.message)('models.sectionCompaction'));
            const compactionGrid = (0, theme_and_dom_1.element)('div', 'agy-grid-3');
            const defaultEffort = (0, theme_and_dom_1.selectField)(compactionGrid, (0, i18n_1.message)('models.defaultEffort'), 'agy-default-reasoning-effort', [
                ['', (0, i18n_1.message)('common.effortProviderDefault')],
                ...(0, theme_and_dom_1.reasoningEffortLevels)(seedModel || { provider: provider.value, apiUrl: apiUrl.value.trim(), apiFormat: apiFormat.value }, providers).map((value) => [value, (0, theme_and_dom_1.reasoningEffortMessage)(value)]),
            ], String(seedModel?.defaultReasoningEffort || ''));
            const compactionEffort = (0, theme_and_dom_1.selectField)(compactionGrid, (0, i18n_1.message)('models.compactionEffort'), 'agy-compaction-effort', ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'].map((value) => [
                value,
                value ? (0, theme_and_dom_1.reasoningEffortMessage)(value) : (0, i18n_1.message)('common.effortModelDefault'),
            ]), String(seedModel?.compactionReasoningEffort || ''));
            (0, theme_and_dom_1.attachFieldInfo)(compactionEffort, (0, i18n_1.message)('models.compactionEffortInfo'));
            const compactionThreshold = (0, theme_and_dom_1.field)(compactionGrid, (0, i18n_1.message)('models.compactionThreshold'), 'agy-compaction-threshold', seedModel?.compactionThresholdPercent != null ? String(seedModel.compactionThresholdPercent) : '', 'number');
            compactionThreshold.min = '10';
            compactionThreshold.max = '90';
            (0, i18n_1.bindUiAttribute)(compactionThreshold, 'placeholder', (0, i18n_1.message)('models.compactionThresholdPlaceholder'));
            (0, theme_and_dom_1.attachFieldInfo)(compactionThreshold, (0, i18n_1.message)('models.compactionThresholdInfo'));
            compactionSection.append(compactionGrid);
            const supportedEffortsSection = (0, theme_and_dom_1.createFormSection)(routingPanel, (0, i18n_1.message)('models.sectionSupportedEfforts'), (0, i18n_1.message)('models.sectionSupportedEffortsInfo'));
            const supportedEffortsField = (0, theme_and_dom_1.element)('div', 'agy-effort-field');
            const supportedEffortsLabel = (0, theme_and_dom_1.element)('span', 'agy-muted', (0, i18n_1.message)('models.uncheckedUsesDefaults'));
            supportedEffortsLabel.id = 'agy-supported-reasoning-efforts-label';
            const supportedEffortsBox = (0, theme_and_dom_1.element)('div', 'agy-effort-checks');
            supportedEffortsBox.id = 'agy-supported-reasoning-efforts';
            supportedEffortsBox.setAttribute('role', 'group');
            supportedEffortsBox.setAttribute('aria-labelledby', supportedEffortsLabel.id);
            const initialSupported = new Set(Array.isArray(seedModel?.supportedReasoningEfforts) ? seedModel.supportedReasoningEfforts : []);
            const supportedCheckboxes = [];
            for (const level of types_1.NORMAL_REASONING_EFFORTS) {
                const choice = (0, theme_and_dom_1.element)('label', 'agy-effort-check');
                const checkbox = (0, theme_and_dom_1.element)('input', 'no-focus-ring');
                checkbox.type = 'checkbox';
                checkbox.id = `agy-supported-effort-${level}`;
                checkbox.value = level;
                checkbox.checked = initialSupported.has(level);
                choice.append(checkbox, (0, theme_and_dom_1.element)('span', '', (0, theme_and_dom_1.reasoningEffortMessage)(level)));
                supportedEffortsBox.append(choice);
                supportedCheckboxes.push(checkbox);
            }
            const readSupportedEfforts = () => {
                const checked = supportedCheckboxes.filter((box) => box.checked).map((box) => box.value);
                if (!checked.length)
                    return undefined;
                if (Array.isArray(seedModel?.supportedReasoningEfforts)) {
                    const seedSet = new Set(seedModel.supportedReasoningEfforts);
                    if (checked.length === seedSet.size && checked.every((value) => seedSet.has(value))) {
                        return seedModel.supportedReasoningEfforts.filter((value) => typeof value === 'string');
                    }
                }
                return checked;
            };
            let syncedFromProvider = false;
            const currentSyncSnapshot = () => JSON.stringify([
                modelId.value.trim().replace(/^models\//, ''),
                provider.value,
                apiUrl.value.trim(),
                apiFormat.value,
                isCodexAuthSelected() ? 'codex-local' : 'api-key',
                keylessOpencode(),
                apiKey.value.trim(),
                tls.value,
                rawUrl.value,
                headers.value.trim(),
                provider.value === 'google-cloudcode' ? googleProject.value.trim() : '',
                provider.value === 'google-cloudcode' ? readAccounts() : [],
            ]);
            const syncMetadataButton = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.syncFromProvider'), async () => {
                const rawId = modelId.value.trim().replace(/^models\//, '');
                if (!rawId)
                    failField(modelId, (0, i18n_1.message)('models.enterModelIdBeforeSync'));
                modalProbeSeq++;
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.syncingMetadataStatus'));
                let synced;
                const existingResolvedFormat = existing ? (0, theme_and_dom_1.resolveModelApiFormat)(existing, providers) : '';
                const existingAuthMode = existing &&
                    (existing.authMode === 'codex-local' ||
                        (existing.authMode === undefined && existing.provider === 'openai-codex'))
                    ? 'codex-local'
                    : 'api-key';
                const draftAuthMode = isCodexAuthSelected() ? 'codex-local' : 'api-key';
                const sortEntries = (record) => Object.entries(record || {}).sort(([a], [b]) => a.localeCompare(b));
                const draftHeaders = readJsonField(headers, (0, i18n_1.message)('models.customHeadersField'));
                const existingHeaders = existing?.customHeaders &&
                    typeof existing.customHeaders === 'object' &&
                    !Array.isArray(existing.customHeaders)
                    ? existing.customHeaders
                    : undefined;
                const headersMatch = JSON.stringify(sortEntries(draftHeaders)) === JSON.stringify(sortEntries(existingHeaders));
                const googleMatches = provider.value !== 'google-cloudcode' ||
                    (existing &&
                        googleProject.value.trim() === String(existing.googleProject || '') &&
                        JSON.stringify(readAccounts()) ===
                            JSON.stringify(Array.isArray(existing.googleAccounts) ? existing.googleAccounts : []));
                const existingHasStoredKey = Boolean(existing?.apiKey && existing.apiKey !== 'none');
                const draftIsKeyless = keylessOpencode();
                const trimmedKey = apiKey.value.trim();
                const draftKeyRaw = isCodexAuthSelected() ? '' : draftIsKeyless ? 'none' : trimmedKey || 'none';
                const keyUnchanged = draftAuthMode === 'codex-local' || provider.value === 'google-cloudcode'
                    ? true
                    : draftIsKeyless
                        ? !existingHasStoredKey && (existing?.apiKey === 'none' || !existing?.apiKey)
                        : existingHasStoredKey
                            ? (0, theme_and_dom_1.isMaskedSecret)(trimmedKey)
                            : !isOpencode() && (draftKeyRaw === 'none' || draftKeyRaw === existing?.apiKey);
                const canUseSavedRefresh = mode === 'edit' &&
                    !!existing &&
                    provider.value === existing.provider &&
                    apiUrl.value.trim() === existing.apiUrl &&
                    apiFormat.value === existingResolvedFormat &&
                    draftAuthMode === existingAuthMode &&
                    keyUnchanged &&
                    tls.value === String(existing.allowUnauthorized === true) &&
                    rawUrl.value === String(existing.rawUrl === true) &&
                    headersMatch &&
                    Boolean(googleMatches);
                const syncSnapshot = currentSyncSnapshot();
                const isStaleSync = () => !body.isConnected || currentSyncSnapshot() !== syncSnapshot;
                if (canUseSavedRefresh && existing) {
                    try {
                        const rawRefreshed = await types_1.storageAPI.refreshModelMetadata(existing.name, rawId);
                        if (isStaleSync())
                            return;
                        const refreshed = (0, types_1.requireSuccess)(rawRefreshed);
                        if (refreshed.found)
                            synced = refreshed;
                    }
                    catch (error) {
                        if (isStaleSync())
                            return;
                        throw error;
                    }
                }
                else {
                    const targetRouteChanged = mode === 'edit' &&
                        !!existing &&
                        (provider.value !== existing.provider ||
                            apiUrl.value.trim() !== existing.apiUrl ||
                            draftAuthMode !== existingAuthMode);
                    if (targetRouteChanged &&
                        provider.value !== 'google-cloudcode' &&
                        draftAuthMode === 'api-key' &&
                        !draftIsKeyless &&
                        existingHasStoredKey &&
                        (!trimmedKey || (0, theme_and_dom_1.isMaskedSecret)(trimmedKey))) {
                        failField(apiKey, (0, i18n_1.message)('models.enterFreshCredentialsBeforeSync'));
                    }
                    if (provider.value !== 'google-cloudcode' &&
                        draftAuthMode === 'api-key' &&
                        isOpencode() &&
                        !draftIsKeyless &&
                        (!trimmedKey || trimmedKey === 'none' || ((0, theme_and_dom_1.isMaskedSecret)(trimmedKey) && !existingHasStoredKey))) {
                        failField(opencodeAuth, (0, i18n_1.message)('models.enterOpencodeKeyOrKeyless'));
                    }
                    if (provider.value !== 'google-cloudcode' &&
                        draftAuthMode === 'api-key' &&
                        !draftIsKeyless &&
                        preset().keyRequired &&
                        !trimmedKey &&
                        !workersConnection()) {
                        failField(apiKey, (0, i18n_1.message)('models.enterApiKey'));
                    }
                    if (draftHeaders) {
                        for (const [hKey, hVal] of Object.entries(draftHeaders)) {
                            const storedMatches = existingHeaders && Object.prototype.hasOwnProperty.call(existingHeaders, hKey)
                                ? existingHeaders[hKey] === hVal
                                : false;
                            if ((0, theme_and_dom_1.isMaskedSecret)(hVal) && (targetRouteChanged || mode !== 'edit' || !storedMatches)) {
                                failField(headers, (0, i18n_1.message)('models.enterFreshHeaderValue', { header: hKey }));
                            }
                        }
                    }
                    try {
                        const rawDiscovered = await types_1.storageAPI.discoverModels(connection());
                        if (isStaleSync())
                            return;
                        const discovered = (0, types_1.requireSuccess)(rawDiscovered);
                        const stripModels = (value) => value.trim().replace(/^models\//, '');
                        const lowerTarget = rawId.toLowerCase();
                        const list = discovered.models || [];
                        synced =
                            list.find((item) => stripModels(item.id) === rawId) ??
                                list.find((item) => stripModels(item.id).toLowerCase() === lowerTarget);
                    }
                    catch (error) {
                        if (isStaleSync())
                            return;
                        throw error;
                    }
                }
                if (isStaleSync())
                    return;
                if (!synced) {
                    (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.notListedByProvider', { id: rawId }));
                    return;
                }
                applyDiscoveredMetadata(synced, false);
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.syncedMetadataSaveHint', { id: rawId }));
            }, status, false, 'xs');
            let lastAutoDisplayName = '';
            let lastAutoContext = '';
            let lastAutoMaxOutput = '';
            displayName.addEventListener('input', () => {
                if (displayName.value !== lastAutoDisplayName)
                    lastAutoDisplayName = '';
            });
            context.addEventListener('input', () => {
                if (context.value !== lastAutoContext)
                    lastAutoContext = '';
            });
            maxOutput.addEventListener('input', () => {
                if (maxOutput.value !== lastAutoMaxOutput)
                    lastAutoMaxOutput = '';
            });
            function applyDiscoveredMetadata(meta, replaceAutoLimits) {
                if (meta.supportsThinking !== undefined) {
                    thinkingSupport.value = String(meta.supportsThinking);
                }
                else if (replaceAutoLimits) {
                    thinkingSupport.value = '';
                }
                if (Array.isArray(meta.supportedReasoningEfforts)) {
                    const nextSet = new Set(meta.supportedReasoningEfforts);
                    for (const box of supportedCheckboxes)
                        box.checked = nextSet.has(box.value);
                }
                else if (meta.supportsThinking === false || replaceAutoLimits) {
                    for (const box of supportedCheckboxes)
                        box.checked = false;
                }
                const syncedDeclared = readSupportedEfforts();
                const validSyncedDefault = meta.defaultReasoningEffort && (!syncedDeclared || syncedDeclared.includes(meta.defaultReasoningEffort))
                    ? meta.defaultReasoningEffort
                    : undefined;
                syncedFromProvider = true;
                updateEffortOptions(validSyncedDefault);
                if (validSyncedDefault) {
                    const hasOption = Array.from(defaultEffort.options).some((option) => option.value === validSyncedDefault);
                    if (hasOption)
                        defaultEffort.value = validSyncedDefault;
                }
                else if (meta.supportsThinking === false ||
                    (syncedDeclared && meta.defaultReasoningEffort) ||
                    replaceAutoLimits) {
                    defaultEffort.value = '';
                }
                updateEffortOptions();
                if (meta.supportsVision !== undefined) {
                    vision.value = String(meta.supportsVision);
                }
                else if (replaceAutoLimits) {
                    vision.value = '';
                }
                const canUpdateContext = !context.value.trim() || (replaceAutoLimits && lastAutoContext !== '' && context.value === lastAutoContext);
                if (canUpdateContext) {
                    if (typeof meta.contextWindow === 'number') {
                        const nextVal = String(meta.contextWindow);
                        context.value = nextVal;
                        if (replaceAutoLimits)
                            lastAutoContext = nextVal;
                    }
                    else if (replaceAutoLimits && lastAutoContext !== '' && context.value === lastAutoContext) {
                        context.value = '';
                        lastAutoContext = '';
                    }
                }
                const parsedContext = context.value.trim() ? Number(context.value.trim()) : undefined;
                const effectiveContext = typeof parsedContext === 'number' && Number.isSafeInteger(parsedContext) && parsedContext > 0
                    ? parsedContext
                    : undefined;
                let nextMaxOutput = meta.maxOutputTokens;
                if (typeof nextMaxOutput === 'number' &&
                    typeof effectiveContext === 'number' &&
                    nextMaxOutput >= effectiveContext) {
                    nextMaxOutput = effectiveContext > 1 ? effectiveContext - 1 : undefined;
                }
                const canUpdateMaxOutput = !maxOutput.value.trim() ||
                    (replaceAutoLimits && lastAutoMaxOutput !== '' && maxOutput.value === lastAutoMaxOutput);
                if (canUpdateMaxOutput) {
                    if (typeof nextMaxOutput === 'number') {
                        const nextVal = String(nextMaxOutput);
                        maxOutput.value = nextVal;
                        if (replaceAutoLimits)
                            lastAutoMaxOutput = nextVal;
                    }
                    else if (replaceAutoLimits && lastAutoMaxOutput !== '' && maxOutput.value === lastAutoMaxOutput) {
                        maxOutput.value = '';
                        lastAutoMaxOutput = '';
                    }
                }
            }
            const supportedEffortsHeader = (0, theme_and_dom_1.element)('div', 'agy-effort-head');
            supportedEffortsHeader.append(supportedEffortsLabel, syncMetadataButton);
            supportedEffortsField.append(supportedEffortsHeader, supportedEffortsBox);
            supportedEffortsSection.append(supportedEffortsField);
            const isExistingTarget = (id) => !!seedModel &&
                provider.value === seedModel.provider &&
                apiUrl.value.trim() === seedModel.apiUrl &&
                apiFormat.value === (0, theme_and_dom_1.resolveModelApiFormat)(seedModel, providers) &&
                id.trim() === seedModel.externalModelName;
            const updateEffortOptions = (overrideDefault) => {
                const resolvedOverrideDefault = typeof overrideDefault === 'string' ? overrideDefault : undefined;
                const declared = readSupportedEfforts();
                const keepSavedTarget = !syncedFromProvider && isExistingTarget(modelId.value);
                const currentTarget = {
                    provider: provider.value,
                    apiUrl: apiUrl.value.trim(),
                    apiFormat: apiFormat.value,
                    externalModelName: modelId.value.trim(),
                    supportsThinking: thinkingSupport.value === '' ? undefined : thinkingSupport.value === 'true',
                    supportedReasoningEfforts: declared,
                    effectiveReasoningEfforts: keepSavedTarget ? seedModel?.effectiveReasoningEfforts : undefined,
                    defaultReasoningEffort: resolvedOverrideDefault ?? (defaultEffort.value || undefined),
                    reasoningEffort: isExistingTarget(modelId.value) ? seedModel?.reasoningEffort : undefined,
                };
                const levels = (0, theme_and_dom_1.reasoningEffortLevels)(currentTarget, providers);
                const defaultChoices = [
                    ['', (0, i18n_1.message)('common.effortProviderDefault')],
                    ...levels.map((value) => [
                        value,
                        value === 'none' && declared?.length ? (0, i18n_1.message)('common.effortOff') : (0, theme_and_dom_1.reasoningEffortMessage)(value),
                    ]),
                ];
                const previousDefault = defaultEffort.value;
                defaultEffort.replaceChildren(...defaultChoices.map(([value, caption]) => {
                    const option = (0, theme_and_dom_1.element)('option', '', caption);
                    option.value = value;
                    return option;
                }));
                defaultEffort.value = defaultChoices.some(([value]) => value === previousDefault) ? previousDefault : '';
                const previousEffort = effort.value;
                const effortChoices = (0, theme_and_dom_1.reasoningUiOptions)({ ...currentTarget, defaultReasoningEffort: defaultEffort.value || undefined }, providers);
                effort.replaceChildren(...effortChoices.map(([value, caption]) => {
                    const option = (0, theme_and_dom_1.element)('option', '', caption);
                    option.value = value;
                    return option;
                }));
                effort.value = effortChoices.some(([value]) => value === previousEffort) ? previousEffort : '';
            };
            updateEffortOptions();
            for (const controlInput of [apiUrl, apiFormat, modelId, defaultEffort, thinkingSupport, ...supportedCheckboxes]) {
                controlInput.addEventListener('input', () => updateEffortOptions());
                controlInput.addEventListener('change', () => updateEffortOptions());
            }
            const networkSection = (0, theme_and_dom_1.createFormSection)(advancedPanel, (0, i18n_1.message)('models.sectionNetwork'));
            const networkGrid = (0, theme_and_dom_1.element)('div', 'agy-grid');
            const timeout = (0, theme_and_dom_1.field)(networkGrid, (0, i18n_1.message)('models.timeout'), 'agy-timeout', seedModel?.timeout != null ? String(seedModel.timeout) : '', 'number');
            const retries = (0, theme_and_dom_1.field)(networkGrid, (0, i18n_1.message)('models.maxRetries'), 'agy-max-retries', seedModel?.maxRetries != null ? String(seedModel.maxRetries) : '', 'number');
            retries.min = '0';
            retries.max = '5';
            const rawUrl = (0, theme_and_dom_1.selectField)(networkGrid, (0, i18n_1.message)('models.endpointPath'), 'agy-raw-url', [
                ['false', (0, i18n_1.message)('models.normalizeUrl')],
                ['true', (0, i18n_1.message)('models.exactUrl')],
            ], String(existing?.rawUrl === true));
            const tls = (0, theme_and_dom_1.selectField)(networkGrid, (0, i18n_1.message)('models.tlsCertificates'), 'agy-tls', [
                ['false', (0, i18n_1.message)('models.tlsVerify')],
                ['true', (0, i18n_1.message)('models.tlsAllowSelfSigned')],
            ], String(existing?.allowUnauthorized === true));
            const initialBackgroundGuard = seedModel?.backgroundGuard;
            const backgroundGuardEffort = (0, theme_and_dom_1.selectField)(networkGrid, (0, i18n_1.message)('models.shortPromptCap'), 'agy-background-guard', [
                ['', (0, i18n_1.message)('models.shortPromptCapOff')],
                ['low', (0, i18n_1.message)('models.shortPromptCapLow')],
                ['minimal', (0, i18n_1.message)('models.shortPromptCapMinimal')],
                ['medium', (0, i18n_1.message)('models.shortPromptCapMedium')],
            ], initialBackgroundGuard?.enabled &&
                ['minimal', 'low', 'medium'].includes(String(initialBackgroundGuard.effort || 'low'))
                ? initialBackgroundGuard.effort || 'low'
                : '');
            (0, theme_and_dom_1.attachFieldInfo)(backgroundGuardEffort, (0, i18n_1.message)('models.shortPromptCapInfo'));
            const backgroundGuardMaxTokens = (0, theme_and_dom_1.field)(networkGrid, (0, i18n_1.message)('models.maxApproxTokens'), 'agy-background-guard-max-tokens', initialBackgroundGuard?.maxApproxTokens != null ? String(initialBackgroundGuard.maxApproxTokens) : '', 'number');
            backgroundGuardMaxTokens.min = '64';
            backgroundGuardMaxTokens.max = '64000';
            backgroundGuardMaxTokens.placeholder = '4000';
            networkSection.append(networkGrid);
            const syncBackgroundGuardFields = () => {
                const isResponses = apiFormat.value === 'openai-responses';
                backgroundGuardEffort.closest('label').hidden = !isResponses;
                backgroundGuardMaxTokens.closest('label').hidden = !isResponses || !backgroundGuardEffort.value;
            };
            syncCodexAuthControls = () => {
                const isCodexPreset = provider.value === 'openai-codex';
                if (isCodexPreset) {
                    authMode.value = 'codex-local';
                    apiFormat.value = 'openai-responses';
                }
                const showAuthSelect = isCodexPreset || apiFormat.value === 'openai-responses';
                authMode.closest('label').hidden = !showAuthSelect;
                authMode.disabled = isCodexPreset;
                const codexActive = isCodexAuthSelected();
                apiFormat.disabled = isCodexPreset;
                if (codexActive) {
                    if (!apiUrl.value.trim() || apiUrl.value.trim() === 'https://api.openai.com/v1/responses') {
                        apiUrl.value = 'https://chatgpt.com/backend-api/codex/responses';
                    }
                    tls.value = 'false';
                    tls.disabled = true;
                }
                else {
                    tls.disabled = false;
                }
                updateOpencodeAuth();
            };
            authMode.addEventListener('change', () => {
                if (authMode.value === 'codex-local') {
                    apiUrl.value = 'https://chatgpt.com/backend-api/codex/responses';
                }
                else if (apiUrl.value.trim() === 'https://chatgpt.com/backend-api/codex/responses') {
                    apiUrl.value = preset().defaultUrl;
                }
                syncCodexAuthControls();
            });
            backgroundGuardEffort.addEventListener('change', syncBackgroundGuardFields);
            apiFormat.addEventListener('change', () => {
                syncBackgroundGuardFields();
                syncCodexAuthControls();
            });
            syncBackgroundGuardFields();
            syncCodexAuthControls();
            const breaker = seedModel?.circuitBreaker;
            const breakerSection = (0, theme_and_dom_1.createFormSection)(advancedPanel, (0, i18n_1.message)('models.sectionCircuitBreaker'));
            const breakerGrid = (0, theme_and_dom_1.element)('div', 'agy-grid-3');
            const breakerEnabled = (0, theme_and_dom_1.selectField)(breakerGrid, (0, i18n_1.message)('models.breakerState'), 'agy-breaker-enabled', [
                ['', (0, i18n_1.message)('common.effortDefault')],
                ['true', (0, i18n_1.message)('common.enabled')],
                ['false', (0, i18n_1.message)('common.disabled')],
            ], breaker?.enabled == null ? '' : String(breaker.enabled));
            const breakerThreshold = (0, theme_and_dom_1.field)(breakerGrid, (0, i18n_1.message)('models.failureThreshold'), 'agy-breaker-threshold', breaker?.failureThreshold != null ? String(breaker.failureThreshold) : '', 'number');
            const breakerCooldown = (0, theme_and_dom_1.field)(breakerGrid, (0, i18n_1.message)('models.cooldownMs'), 'agy-breaker-cooldown', breaker?.cooldownMs != null ? String(breaker.cooldownMs) : '', 'number');
            breakerSection.append(breakerGrid);
            const payloadsDetails = (0, theme_and_dom_1.element)('details');
            payloadsDetails.open = Boolean(existing?.customHeaders || seedModel?.extraBody || seedModel?.systemPrompt);
            payloadsDetails.append((0, theme_and_dom_1.element)('summary', '', (0, i18n_1.message)('models.payloadsSummary')));
            const systemPrompt = (0, theme_and_dom_1.textAreaField)(payloadsDetails, (0, i18n_1.message)('models.systemPrompt'), 'agy-system-prompt', seedModel?.systemPrompt, (0, i18n_1.message)('models.systemPromptPlaceholder'));
            const headers = (0, theme_and_dom_1.jsonField)(payloadsDetails, (0, i18n_1.message)('models.customHeadersJson'), 'agy-custom-headers', existing?.customHeaders);
            const extraBody = (0, theme_and_dom_1.jsonField)(payloadsDetails, (0, i18n_1.message)('models.extraBodyJson'), 'agy-extra-body', seedModel?.extraBody);
            advancedPanel.append(payloadsDetails);
            const discoveryHead = (0, theme_and_dom_1.element)('div', 'agy-discovery-head');
            const discoveryTitle = (0, theme_and_dom_1.element)('span', 'agy-discovery-title', (0, i18n_1.message)('models.providerModelsTitle'));
            const discoveryTotal = (0, theme_and_dom_1.element)('span', 'agy-discovery-total');
            discoveryTitle.append(discoveryTotal);
            const hideDiscoveryBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs agy-btn-ghost', (0, i18n_1.message)('common.hide'));
            hideDiscoveryBtn.type = 'button';
            discoveryHead.append(discoveryTitle, hideDiscoveryBtn);
            const discovery = (0, theme_and_dom_1.element)('div', 'agy-discovery');
            const discoveryFilter = (0, theme_and_dom_1.element)('div', 'agy-discovery-search-wrap');
            discoveryFilter.hidden = true;
            const discoverySearchLabel = (0, theme_and_dom_1.element)('label', 'agy-sr-only', (0, i18n_1.message)('models.searchFetchedModels'));
            discoverySearchLabel.htmlFor = 'agy-discovery-search';
            const discoverySearchIcon = (0, theme_and_dom_1.element)('span', 'agy-discovery-search-icon');
            discoverySearchIcon.setAttribute('aria-hidden', 'true');
            discoverySearchIcon.append((0, theme_and_dom_1.createNativeSvg)(theme_and_dom_1.NATIVE_SEARCH_PATH, 14));
            const discoverySearch = (0, theme_and_dom_1.element)('input', 'no-focus-ring');
            discoverySearch.id = 'agy-discovery-search';
            discoverySearch.type = 'search';
            discoverySearch.autocomplete = 'off';
            (0, i18n_1.bindUiAttribute)(discoverySearch, 'placeholder', (0, i18n_1.message)('models.discoverySearchPlaceholder'));
            const discoverySearchClear = (0, theme_and_dom_1.element)('button', 'agy-discovery-search-clear', '×');
            discoverySearchClear.type = 'button';
            discoverySearchClear.hidden = true;
            (0, i18n_1.bindUiAttribute)(discoverySearchClear, 'aria-label', (0, i18n_1.message)('models.clearModelSearch'));
            discoveryFilter.append(discoverySearchLabel, discoverySearchIcon, discoverySearch, discoverySearchClear);
            let choices = [];
            const selected = new Set();
            let currentPage = 1;
            let discoveryCollapsed = false;
            let fetchSeq = 0;
            const toggleDiscoveryBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs agy-btn-ghost');
            toggleDiscoveryBtn.type = 'button';
            toggleDiscoveryBtn.hidden = true;
            discoverySearch.addEventListener('input', () => {
                currentPage = 1;
                showChoices();
            });
            discoverySearch.addEventListener('keydown', (event) => {
                if (event.key === 'Escape' && discoverySearch.value) {
                    event.preventDefault();
                    event.stopPropagation();
                    discoverySearch.value = '';
                    currentPage = 1;
                    showChoices();
                }
            });
            discoverySearchClear.addEventListener('click', () => {
                discoverySearch.value = '';
                currentPage = 1;
                showChoices();
                discoverySearch.focus({ preventScroll: true });
            });
            hideDiscoveryBtn.addEventListener('click', () => {
                discoveryCollapsed = true;
                syncDiscoveryVisibility();
            });
            toggleDiscoveryBtn.addEventListener('click', () => {
                discoveryCollapsed = false;
                syncDiscoveryVisibility();
            });
            function hasWorkersAuthentication(customHeaders) {
                const authentication = Object.fromEntries(Object.entries(customHeaders || {}).map(([key, value]) => [
                    key.toLowerCase(),
                    typeof value === 'string' ? value.trim() : '',
                ]));
                return !!((apiKey.value.trim() && apiKey.value.trim() !== 'none') ||
                    authentication.authorization ||
                    (authentication['x-auth-key'] && authentication['x-auth-email']));
            }
            function connection() {
                const endpoint = readUrlField(apiUrl);
                const customHeaders = readJsonField(headers, (0, i18n_1.message)('models.customHeadersField'));
                if (workersConnection()) {
                    if (!/^\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/v1(?:\/chat\/completions)?\/?$/i.test(new URL(endpoint).pathname))
                        failField(apiUrl, (0, i18n_1.message)('models.workersInvalidAccountId'));
                    if (apiFormat.value !== 'openai')
                        failField(apiFormat, (0, i18n_1.message)('models.workersRequireOpenAi'));
                    if (!hasWorkersAuthentication(customHeaders))
                        failField(apiKey, (0, i18n_1.message)('models.workersRequireAuth'));
                }
                const codexActive = isCodexAuthSelected();
                return {
                    provider: provider.value,
                    apiUrl: endpoint,
                    apiKey: codexActive ? '' : keylessOpencode() ? 'none' : apiKey.value.trim() || 'none',
                    apiFormat: apiFormat.value,
                    ...(codexActive
                        ? { authMode: 'codex-local' }
                        : existing?.authMode === 'codex-local'
                            ? { authMode: 'api-key' }
                            : {}),
                    name: existing?.name,
                    allowUnauthorized: codexActive ? false : tls.value === 'true',
                    externalModelName: modelId.value.trim(),
                    customHeaders,
                    rawUrl: rawUrl.value === 'true',
                    ...(provider.value === 'google-cloudcode'
                        ? {
                            googleAccounts: readAccounts(),
                            googleProject: googleProject.value.trim(),
                            googlePool: {
                                ...initialPool,
                                preferredAccountId: readAccounts().some((account) => account.id === initialPool?.preferredAccountId)
                                    ? initialPool?.preferredAccountId
                                    : undefined,
                                strategy: poolStrategy.value,
                                nativeFailoverEnabled: nativeFailover.value === 'true',
                                maxConcurrency: readNumberField(poolConcurrency, (0, i18n_1.message)('models.poolConcurrencyField'), 1),
                                cooldownMs: readNumberField(poolCooldown, (0, i18n_1.message)('models.poolCooldownField'), 1),
                            },
                        }
                        : {}),
                };
            }
            function validateModelFormInputs() {
                if (preset().keyRequired &&
                    !keylessOpencode() &&
                    !isCodexAuthSelected() &&
                    !apiKey.value.trim() &&
                    !workersConnection())
                    failField(isOpencode() ? opencodeAuth : apiKey, (0, i18n_1.message)('models.enterApiKey'));
                if (provider.value === 'google-cloudcode' &&
                    enabled.value !== 'false' &&
                    !readAccounts().some((account) => account.enabled !== false))
                    failField(googleConfig.querySelector('button') || googleProject, (0, i18n_1.message)('models.requireGoogleAccount'));
                const maxRetries = readNumberField(retries, (0, i18n_1.message)('models.maxRetriesField'));
                if (maxRetries != null && maxRetries > 5)
                    failField(retries, (0, i18n_1.message)('models.maxRetriesMax'));
                const compactionThresholdPercent = readNumberField(compactionThreshold, (0, i18n_1.message)('models.compactionThresholdField'), 10);
                if (compactionThresholdPercent != null && compactionThresholdPercent > 90)
                    failField(compactionThreshold, (0, i18n_1.message)('models.compactionThresholdMax'));
                if (compactionThresholdPercent != null && !context.value.trim())
                    failField(context, (0, i18n_1.message)('models.compactionRequireContext'));
                const customHeaders = readJsonField(headers, (0, i18n_1.message)('models.customHeadersField'));
                if (customHeaders && Object.values(customHeaders).some((value) => typeof value !== 'string'))
                    failField(headers, (0, i18n_1.message)('models.headersMustBeStrings'));
                const backgroundGuardMaxTokensNum = apiFormat.value === 'openai-responses' && backgroundGuardEffort.value
                    ? readNumberField(backgroundGuardMaxTokens, (0, i18n_1.message)('models.shortTokensField'), 64)
                    : undefined;
                if (backgroundGuardMaxTokensNum != null && backgroundGuardMaxTokensNum > 64000)
                    failField(backgroundGuardMaxTokens, (0, i18n_1.message)('models.shortTokensMax'));
                return { maxRetries, compactionThresholdPercent, customHeaders, backgroundGuardMaxTokensNum };
            }
            function modelConfig(id, title, localName) {
                const trimmedId = id.trim();
                if (!trimmedId || /\s/.test(trimmedId))
                    failField(modelId, (0, i18n_1.message)('models.enterValidModelId'));
                const { maxRetries, compactionThresholdPercent, customHeaders, backgroundGuardMaxTokensNum } = validateModelFormInputs();
                const preservedHidden = mode === 'edit' && existing
                    ? stripTransientNativeFields(existing)
                    : mode === 'duplicate' && existing
                        ? {
                            ...(existing.idleTimeout !== undefined ? { idleTimeout: existing.idleTimeout } : {}),
                            ...(existing.retryBudgetMs !== undefined ? { retryBudgetMs: existing.retryBudgetMs } : {}),
                            ...(existing.gateway !== undefined ? { gateway: existing.gateway } : {}),
                        }
                        : {};
                const codexActive = isCodexAuthSelected();
                return {
                    ...preservedHidden,
                    ...connection(),
                    name: localName || name.value.trim() || uniqueName(`models/${provider.value}/${trimmedId}`),
                    provider: provider.value,
                    apiUrl: apiUrl.value.trim(),
                    apiKey: codexActive ? '' : keylessOpencode() ? 'none' : apiKey.value.trim() || 'none',
                    ...(codexActive
                        ? { authMode: 'codex-local' }
                        : existing?.authMode === 'codex-local'
                            ? { authMode: 'api-key' }
                            : {}),
                    externalModelName: trimmedId,
                    displayName: title || trimmedId,
                    description: description.value.trim(),
                    enabled: enabled.value === 'true',
                    nativeRoles: nativeRoles.value
                        ? nativeRoles.value.split(',')
                        : undefined,
                    apiFormat: apiFormat.value,
                    googleAccounts: provider.value === 'google-cloudcode' ? readAccounts() : undefined,
                    googleProject: provider.value === 'google-cloudcode' ? googleProject.value.trim() || undefined : undefined,
                    googlePool: provider.value === 'google-cloudcode'
                        ? {
                            ...initialPool,
                            preferredAccountId: readAccounts().some((account) => account.id === initialPool?.preferredAccountId)
                                ? initialPool?.preferredAccountId
                                : undefined,
                            strategy: poolStrategy.value,
                            nativeFailoverEnabled: nativeFailover.value === 'true',
                            maxConcurrency: readNumberField(poolConcurrency, (0, i18n_1.message)('models.poolConcurrencyField'), 1),
                            cooldownMs: readNumberField(poolCooldown, (0, i18n_1.message)('models.poolCooldownField'), 1),
                        }
                        : undefined,
                    supportsThinking: thinkingSupport.value === '' ? undefined : thinkingSupport.value === 'true',
                    reasoningEffort: effort.value || undefined,
                    supportedReasoningEfforts: readSupportedEfforts(),
                    defaultReasoningEffort: defaultEffort.value || undefined,
                    pricing: isExistingTarget(trimmedId) ? existing?.pricing : undefined,
                    compactionReasoningEffort: compactionEffort.value || undefined,
                    compactionThresholdPercent,
                    backgroundGuard: apiFormat.value === 'openai-responses' && backgroundGuardEffort.value
                        ? {
                            enabled: true,
                            effort: backgroundGuardEffort.value,
                            ...(backgroundGuardMaxTokensNum !== undefined
                                ? { maxApproxTokens: backgroundGuardMaxTokensNum }
                                : {}),
                        }
                        : undefined,
                    thinkingBudget: readNumberField(thinking, (0, i18n_1.message)('models.thinkingBudgetField')),
                    maxOutputTokens: readNumberField(maxOutput, (0, i18n_1.message)('models.maxOutputField'), 1),
                    contextWindow: readNumberField(context, (0, i18n_1.message)('models.contextWindowField'), 1),
                    timeout: readNumberField(timeout, (0, i18n_1.message)('models.timeoutField'), 1),
                    maxRetries,
                    fallbackModels: fallbacks.value
                        .split(',')
                        .map((value) => value.trim())
                        .filter(Boolean),
                    customHeaders,
                    extraBody: readJsonField(extraBody, (0, i18n_1.message)('models.extraBodyField')),
                    systemPrompt: systemPrompt.value.trim() || undefined,
                    supportsVision: vision.value === '' ? undefined : vision.value === 'true',
                    rawUrl: rawUrl.value === 'true',
                    allowUnauthorized: codexActive ? false : tls.value === 'true',
                    circuitBreaker: breakerEnabled.value || breakerThreshold.value || breakerCooldown.value
                        ? {
                            enabled: breakerEnabled.value !== 'false',
                            failureThreshold: readNumberField(breakerThreshold, (0, i18n_1.message)('models.failureThreshold'), 1),
                            cooldownMs: readNumberField(breakerCooldown, (0, i18n_1.message)('models.cooldownField'), 1),
                        }
                        : undefined,
                    ...(existing?.name && mode === 'edit'
                        ? { originalName: existing.name }
                        : existing?.name
                            ? { copyFrom: existing.name }
                            : {}),
                };
            }
            function selectedChoiceConfig(choice, prior, snapshot) {
                const trimmedId = choice.id.trim();
                if (!trimmedId || /\s/.test(trimmedId))
                    throw new i18n_1.UiError((0, i18n_1.message)('models.enterValidModelId'));
                const useProvider = snapshot?.provider ?? provider.value;
                const useApiUrl = snapshot?.apiUrl ?? apiUrl.value.trim();
                const useApiFormat = snapshot?.apiFormat ?? apiFormat.value;
                const useCodex = snapshot?.codexActive ?? isCodexAuthSelected();
                const localName = prior?.name || uniqueName(`models/${useProvider}/${trimmedId}`);
                if (prior && mode === 'edit' && existing && prior.name === existing.name) {
                    const edited = modelConfig(trimmedId, choice.displayName || trimmedId, prior.name);
                    if (snapshot) {
                        edited.provider = useProvider;
                        edited.apiUrl = useApiUrl;
                        edited.apiFormat = useApiFormat;
                        edited.apiKey = snapshot.conn.apiKey ?? edited.apiKey;
                        edited.allowUnauthorized = snapshot.conn.allowUnauthorized;
                        if (useCodex)
                            edited.authMode = 'codex-local';
                        else if (existing.authMode === 'codex-local')
                            edited.authMode = 'api-key';
                        else
                            delete edited.authMode;
                    }
                    return edited;
                }
                const conn = snapshot
                    ? { ...snapshot.conn }
                    : (() => {
                        const currentConn = connection();
                        delete currentConn.name;
                        return currentConn;
                    })();
                const base = prior ? stripTransientNativeFields(prior) : {};
                const formValues = mode === 'discover'
                    ? snapshot?.formTemplate
                        ? {
                            ...snapshot.formTemplate,
                            name: localName,
                            provider: useProvider,
                            apiUrl: useApiUrl,
                            apiFormat: useApiFormat,
                            externalModelName: trimmedId,
                            displayName: choice.displayName || trimmedId,
                            pricing: undefined,
                        }
                        : modelConfig(trimmedId, choice.displayName || trimmedId, localName)
                    : undefined;
                const config = {
                    ...base,
                    ...conn,
                    ...(formValues || {}),
                    name: localName,
                    provider: useProvider,
                    apiUrl: useApiUrl,
                    apiKey: snapshot?.conn.apiKey !== undefined
                        ? snapshot.conn.apiKey
                        : useCodex
                            ? ''
                            : keylessOpencode()
                                ? 'none'
                                : apiKey.value.trim() || 'none',
                    apiFormat: useApiFormat,
                    externalModelName: trimmedId,
                    displayName: choice.displayName || trimmedId,
                    enabled: formValues ? formValues.enabled : prior ? prior.enabled !== false : true,
                };
                if (useCodex) {
                    config.authMode = 'codex-local';
                }
                else if (prior?.authMode === 'codex-local' || existing?.authMode === 'codex-local') {
                    config.authMode = 'api-key';
                }
                else {
                    delete config.authMode;
                }
                if (config.supportedReasoningEfforts === undefined && Array.isArray(choice.supportedReasoningEfforts))
                    config.supportedReasoningEfforts = choice.supportedReasoningEfforts;
                if (config.defaultReasoningEffort === undefined && choice.defaultReasoningEffort !== undefined)
                    config.defaultReasoningEffort = choice.defaultReasoningEffort;
                if (config.contextWindow === undefined && choice.contextWindow !== undefined)
                    config.contextWindow = choice.contextWindow;
                if (config.maxOutputTokens === undefined && choice.maxOutputTokens !== undefined)
                    config.maxOutputTokens = choice.maxOutputTokens;
                if (config.supportsVision === undefined && choice.supportsVision !== undefined)
                    config.supportsVision = choice.supportsVision;
                if (config.supportsThinking === undefined && choice.supportsThinking !== undefined)
                    config.supportsThinking = choice.supportsThinking;
                if (config.pricing === undefined) {
                    if (prior?.pricing !== undefined)
                        config.pricing = prior.pricing;
                    else if (choice.pricing !== undefined)
                        config.pricing = choice.pricing;
                }
                if (typeof config.contextWindow === 'number' &&
                    typeof config.maxOutputTokens === 'number' &&
                    config.maxOutputTokens >= config.contextWindow &&
                    (mode !== 'discover' || !maxOutput.value.trim())) {
                    config.maxOutputTokens = config.contextWindow > 1 ? config.contextWindow - 1 : undefined;
                }
                delete config.originalName;
                delete config.copyFrom;
                if (prior)
                    config.originalName = prior.name;
                else if (existing?.name)
                    config.copyFrom = existing.name;
                return config;
            }
            function formatCompactTokens(tokens) {
                if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0)
                    return '';
                if (tokens >= 1000000) {
                    const scaled = tokens / 1000000;
                    return `${Number(scaled.toFixed(tokens % 1000000 === 0 ? 0 : 1))}M`;
                }
                if (tokens >= 1000)
                    return `${Math.round(tokens / 1000)}k`;
                return String(tokens);
            }
            function appendChoiceSpecs(target, choice) {
                const specs = [];
                const ctxLabel = formatCompactTokens(choice.contextWindow);
                if (ctxLabel)
                    specs.push(ctxLabel);
                if (choice.supportsVision)
                    specs.push((0, i18n_1.message)('models.specVision'));
                if (choice.supportsThinking)
                    specs.push((0, i18n_1.message)('models.specThinking'));
                for (let i = 0; i < specs.length; i++) {
                    if (i > 0)
                        target.append(document.createTextNode(' · '));
                    const part = specs[i];
                    if (typeof part === 'string')
                        target.append(document.createTextNode(part));
                    else
                        target.append((0, theme_and_dom_1.element)('span', '', part));
                }
            }
            function syncDiscoveryVisibility() {
                const hasChoices = choices.length > 0;
                discoveryFilter.hidden = !hasChoices;
                discoveryPanel.hidden = !hasChoices || discoveryCollapsed;
                toggleDiscoveryBtn.hidden = !hasChoices || !discoveryCollapsed;
                (0, i18n_1.setUiElementText)(toggleDiscoveryBtn, hasChoices ? (0, i18n_1.message)('models.showModelsCount', { count: choices.length }) : '');
                discoveryTotal.textContent = hasChoices ? String(choices.length) : '';
            }
            function syncPickedHighlight() {
                const currentId = modelId.value.trim();
                for (const row of discovery.querySelectorAll('.agy-choice')) {
                    const picked = currentId !== '' && row.dataset.modelId === currentId;
                    row.dataset.picked = picked ? 'true' : 'false';
                    const pickBtn = row.querySelector('.agy-choice-pick');
                    if (pickBtn)
                        pickBtn.setAttribute('aria-pressed', String(picked));
                    const cue = row.querySelector('.agy-choice-cue');
                    if (cue)
                        (0, i18n_1.setUiElementText)(cue, (0, i18n_1.message)(picked ? 'common.selected' : 'common.use'));
                }
            }
            modelId.addEventListener('input', syncPickedHighlight);
            function pickChoice(model) {
                const trimmedId = model.id.trim();
                modelId.value = trimmedId;
                const nextDisplayName = (model.displayName || trimmedId).trim();
                if (!displayName.value.trim() || (lastAutoDisplayName !== '' && displayName.value === lastAutoDisplayName)) {
                    displayName.value = nextDisplayName;
                    lastAutoDisplayName = nextDisplayName;
                }
                applyDiscoveredMetadata(model, true);
                syncPickedHighlight();
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.selectedStatus', { id: trimmedId }));
            }
            const discoveryPager = (0, theme_and_dom_1.element)('div', 'agy-discovery-pager');
            discoveryPager.hidden = true;
            const prevPageBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs agy-btn-ghost agy-discovery-static-disabled', (0, i18n_1.message)('models.previous'));
            prevPageBtn.type = 'button';
            (0, i18n_1.bindUiAttribute)(prevPageBtn, 'aria-label', (0, i18n_1.message)('models.previousPageAria'));
            const pageInfo = (0, theme_and_dom_1.element)('span', 'agy-discovery-page-info');
            const nextPageBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs agy-btn-ghost agy-discovery-static-disabled', (0, i18n_1.message)('models.next'));
            nextPageBtn.type = 'button';
            (0, i18n_1.bindUiAttribute)(nextPageBtn, 'aria-label', (0, i18n_1.message)('models.nextPageAria'));
            discoveryPager.append(prevPageBtn, pageInfo, nextPageBtn);
            const addSelectedBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.addSelected'), async () => {
                if (!selected.size)
                    throw new i18n_1.UiError((0, i18n_1.message)('models.selectAtLeastOne'));
                if (mode !== 'discover')
                    validateModelFormInputs();
                const connSnapshot = connection();
                delete connSnapshot.name;
                const endpointSnapshot = {
                    provider: provider.value,
                    apiUrl: apiUrl.value.trim(),
                    apiFormat: apiFormat.value,
                    codexActive: isCodexAuthSelected(),
                    conn: connSnapshot,
                    formTemplate: mode === 'discover' ? modelConfig('placeholder', 'placeholder', 'placeholder') : undefined,
                };
                const toSave = choices.filter((model) => selected.has(model.id));
                let savedCount = 0;
                const savedConfigs = [];
                try {
                    for (const choice of toSave) {
                        const trimmedChoiceId = choice.id.trim();
                        const prior = state.modelList.find((model) => model.provider === endpointSnapshot.provider &&
                            model.apiUrl === endpointSnapshot.apiUrl &&
                            model.externalModelName === trimmedChoiceId);
                        const config = selectedChoiceConfig(choice, prior, endpointSnapshot);
                        (0, types_1.requireSuccess)(await types_1.storageAPI.saveCustomModel(config), (0, i18n_1.message)('models.saveFailed'));
                        selected.delete(choice.id);
                        savedConfigs.push(config);
                        savedCount++;
                    }
                }
                catch (error) {
                    if (savedCount > 0) {
                        if (body.isConnected)
                            showChoices();
                        throw new i18n_1.UiError((0, i18n_1.message)('models.savedPartialBeforeError', {
                            saved: savedCount,
                            total: pluralModelsMessage(toSave.length),
                            error: (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('models.saveFailed'),
                        }));
                    }
                    throw error;
                }
                finally {
                    if (savedCount > 0) {
                        await modelsChanged();
                        const needsRestart = savedConfigs.some(hasRolesOrCompaction);
                        state.onNotifyConfigChange(needsRestart ? 'restart-required' : 'new-session', (0, i18n_1.message)('models.savedCountNotice', { count: pluralModelsMessage(savedCount) }));
                    }
                }
                if (body.isConnected) {
                    showChoices();
                    (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.savedCountNotice', { count: pluralModelsMessage(savedCount) }));
                }
            }, status, false, 'xs');
            prevPageBtn.addEventListener('click', () => {
                if (currentPage <= 1)
                    return;
                currentPage--;
                showChoices(true);
            });
            nextPageBtn.addEventListener('click', () => {
                currentPage++;
                showChoices(true);
            });
            function showChoices(resetScroll = false) {
                discovery.replaceChildren();
                discoverySearchClear.hidden = !discoverySearch.value;
                syncDiscoveryVisibility();
                if (!choices.length) {
                    discoveryPager.hidden = true;
                    addSelectedBtn.classList.remove('agy-btn-role-on');
                    return;
                }
                const tokens = discoverySearch.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
                const hasQuery = tokens.length > 0;
                const visible = hasQuery
                    ? choices.filter((model) => {
                        const haystack = `${model.displayName || ''} ${model.id}`.toLowerCase();
                        return tokens.every((token) => haystack.includes(token));
                    })
                    : choices;
                const totalPages = Math.max(1, Math.ceil(visible.length / DISCOVERY_PAGE_SIZE));
                if (currentPage > totalPages)
                    currentPage = totalPages;
                if (currentPage < 1)
                    currentPage = 1;
                const start = (currentPage - 1) * DISCOVERY_PAGE_SIZE;
                const pageItems = visible.slice(start, start + DISCOVERY_PAGE_SIZE);
                const end = start + pageItems.length;
                const summaryMessage = () => {
                    if (!visible.length) {
                        return (0, i18n_1.message)('models.discoveryZeroModels', { total: choices.length, selected: selected.size });
                    }
                    if (hasQuery) {
                        return totalPages > 1
                            ? (0, i18n_1.message)('models.discoveryQueryPaged', {
                                start: start + 1,
                                end,
                                visible: visible.length,
                                total: choices.length,
                                selected: selected.size,
                            })
                            : (0, i18n_1.message)('models.discoveryQueryShort', {
                                visible: visible.length,
                                total: choices.length,
                                selected: selected.size,
                            });
                    }
                    return totalPages > 1
                        ? (0, i18n_1.message)('models.discoveryAllPaged', {
                            start: start + 1,
                            end,
                            total: choices.length,
                            selected: selected.size,
                        })
                        : (0, i18n_1.message)('models.discoveryAllShort', {
                            visible: visible.length,
                            total: choices.length,
                            selected: selected.size,
                        });
                };
                const toolbar = (0, theme_and_dom_1.element)('div', 'agy-discovery-toolbar');
                const count = (0, theme_and_dom_1.element)('span', 'agy-discovery-summary', summaryMessage());
                const selectVisibleBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs agy-btn-ghost agy-discovery-static-disabled', hasQuery ? (0, i18n_1.message)('models.selectFiltered') : (0, i18n_1.message)('models.selectAll'));
                selectVisibleBtn.type = 'button';
                selectVisibleBtn.disabled = visible.length === 0;
                selectVisibleBtn.addEventListener('click', () => {
                    for (const model of visible)
                        selected.add(model.id);
                    showChoices();
                });
                const clearSelectionBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs agy-btn-ghost agy-discovery-static-disabled', (0, i18n_1.message)('models.clearSelection'));
                clearSelectionBtn.type = 'button';
                clearSelectionBtn.disabled = selected.size === 0;
                clearSelectionBtn.addEventListener('click', () => {
                    selected.clear();
                    showChoices();
                });
                const pickActions = (0, theme_and_dom_1.element)('div', 'agy-actions');
                pickActions.append(selectVisibleBtn, clearSelectionBtn);
                toolbar.append(count, pickActions);
                discovery.append(toolbar);
                const list = (0, theme_and_dom_1.element)('div', 'agy-discovery-list');
                if (!pageItems.length) {
                    const empty = (0, theme_and_dom_1.element)('div', 'agy-discovery-empty');
                    empty.append((0, theme_and_dom_1.element)('p', '', (0, i18n_1.message)('models.noFetchedMatch')));
                    if (hasQuery) {
                        const clearSearchBtn = (0, theme_and_dom_1.element)('button', 'agy-btn agy-button agy-button-xs', (0, i18n_1.message)('models.clearSearch'));
                        clearSearchBtn.type = 'button';
                        clearSearchBtn.addEventListener('click', () => {
                            discoverySearch.value = '';
                            currentPage = 1;
                            showChoices();
                            discoverySearch.focus({ preventScroll: true });
                        });
                        empty.append(clearSearchBtn);
                    }
                    list.append(empty);
                }
                else {
                    const activeId = modelId.value.trim();
                    for (const model of pageItems) {
                        const trimmedId = model.id.trim();
                        const isPicked = activeId !== '' && trimmedId === activeId;
                        const row = (0, theme_and_dom_1.element)('div', 'agy-choice');
                        row.dataset.modelId = trimmedId;
                        row.dataset.picked = isPicked ? 'true' : 'false';
                        const checkbox = (0, theme_and_dom_1.element)('input', 'no-focus-ring agy-choice-check');
                        checkbox.type = 'checkbox';
                        checkbox.checked = selected.has(model.id);
                        (0, i18n_1.bindUiAttribute)(checkbox, 'aria-label', (0, i18n_1.message)('models.selectForBatchAria', { id: trimmedId }));
                        checkbox.addEventListener('change', () => {
                            if (checkbox.checked)
                                selected.add(model.id);
                            else
                                selected.delete(model.id);
                            (0, i18n_1.setUiElementText)(count, summaryMessage());
                            clearSelectionBtn.disabled = selected.size === 0;
                            addSelectedBtn.classList.toggle('agy-btn-role-on', selected.size > 0);
                        });
                        const pickBtn = (0, theme_and_dom_1.element)('button', 'agy-choice-pick');
                        pickBtn.type = 'button';
                        pickBtn.setAttribute('aria-pressed', String(isPicked));
                        const main = (0, theme_and_dom_1.element)('span', 'agy-choice-main');
                        if (model.displayName && model.displayName !== model.id) {
                            main.append((0, theme_and_dom_1.element)('span', 'agy-choice-name', model.displayName), (0, theme_and_dom_1.element)('span', 'agy-choice-id', model.id));
                        }
                        else {
                            main.append((0, theme_and_dom_1.element)('span', 'agy-choice-id agy-choice-id-only', model.id));
                        }
                        const meta = (0, theme_and_dom_1.element)('span', 'agy-choice-meta');
                        const specsSpan = (0, theme_and_dom_1.element)('span', 'agy-choice-specs');
                        appendChoiceSpecs(specsSpan, model);
                        if (specsSpan.childNodes.length > 0)
                            meta.append(specsSpan);
                        meta.append((0, theme_and_dom_1.element)('span', 'agy-choice-cue', (0, i18n_1.message)(isPicked ? 'common.selected' : 'common.use')));
                        pickBtn.append(main, meta);
                        pickBtn.addEventListener('click', () => pickChoice(model));
                        row.append(checkbox, pickBtn);
                        list.append(row);
                    }
                }
                discovery.append(list);
                if (resetScroll)
                    list.scrollTop = 0;
                discoveryPager.hidden = totalPages <= 1;
                prevPageBtn.disabled = currentPage <= 1;
                nextPageBtn.disabled = currentPage >= totalPages;
                (0, i18n_1.setUiElementText)(pageInfo, (0, i18n_1.message)('models.pageOf', { page: currentPage, total: totalPages }));
                addSelectedBtn.classList.toggle('agy-btn-role-on', selected.size > 0);
            }
            const discoveryFoot = (0, theme_and_dom_1.element)('div', 'agy-discovery-foot');
            const discoveryFootActions = (0, theme_and_dom_1.element)('div', 'agy-discovery-foot-actions');
            discoveryFootActions.append(addSelectedBtn);
            discoveryFoot.append(discoveryPager, discoveryFootActions);
            discoveryPanel.append(discoveryHead, discoveryFilter, discovery, discoveryFoot);
            const runGuardedModalProbe = async (fn) => {
                const seq = ++modalProbeSeq;
                try {
                    const result = await fn();
                    if (seq !== modalProbeSeq || !body.isConnected || !status.isConnected)
                        return undefined;
                    return result;
                }
                catch (error) {
                    if (seq !== modalProbeSeq || !body.isConnected || !status.isConnected)
                        return undefined;
                    throw error;
                }
            };
            const testConnBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.testConnection'), async () => {
                modalProbeSeq++;
                const payload = connection();
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.testingStatus'));
                const raw = await runGuardedModalProbe(() => types_1.storageAPI.testModelConnection(payload));
                if (!raw)
                    return;
                const result = (0, types_1.requireSuccess)(raw);
                (0, theme_and_dom_1.setStatus)(status, (0, types_1.nonBlankText)(result.message) || (0, i18n_1.message)('models.connectionOk'));
            }, status, false, 'xs');
            testConnBtn.classList.add('agy-btn-ghost');
            (0, theme_and_dom_1.attachTooltip)(testConnBtn, (0, i18n_1.message)('models.testConnectionTip'));
            const testGenModalBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.testGeneration'), async () => {
                modalProbeSeq++;
                const payload = connection();
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.testingGenerationStatus'));
                const raw = await runGuardedModalProbe(() => types_1.storageAPI.testModelGeneration(payload));
                if (!raw)
                    return;
                const result = (0, types_1.requireSuccess)(raw);
                (0, theme_and_dom_1.setStatus)(status, (0, types_1.nonBlankText)(result.message) || (0, i18n_1.message)('models.generationOk'));
            }, status, false, 'xs');
            testGenModalBtn.classList.add('agy-btn-ghost');
            (0, theme_and_dom_1.attachTooltip)(testGenModalBtn, (0, i18n_1.message)('models.testGenerationModalTip'));
            const testToolsModalBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.testTools'), async () => {
                modalProbeSeq++;
                const payload = connection();
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.testingToolsStatus'));
                const raw = await runGuardedModalProbe(() => types_1.storageAPI.testModelTools(payload));
                if (!raw)
                    return;
                const result = (0, types_1.requireSuccess)(raw);
                (0, theme_and_dom_1.setStatus)(status, (0, types_1.nonBlankText)(result.message) || (0, i18n_1.message)('models.toolsOk'));
            }, status, false, 'xs');
            testToolsModalBtn.classList.add('agy-btn-ghost');
            testToolsModalBtn.append((0, theme_and_dom_1.element)('span', 'agy-sr-only', (0, i18n_1.message)('models.mayIncurChargesSuffix')));
            (0, theme_and_dom_1.attachTooltip)(testToolsModalBtn, (0, i18n_1.message)('models.testToolsModalTip'));
            let lastDiscoveryApiUrl = apiUrl.value;
            function resetDiscoveryState() {
                fetchSeq++;
                choices = [];
                selected.clear();
                discoverySearch.value = '';
                currentPage = 1;
                discoveryCollapsed = false;
                lastAutoDisplayName = '';
                lastAutoContext = '';
                lastAutoMaxOutput = '';
                lastDiscoveryApiUrl = apiUrl.value;
                showChoices();
            }
            const fetchModelsBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.fetchProviderModels'), async () => {
                modalProbeSeq++;
                const seq = ++fetchSeq;
                const payload = connection();
                lastDiscoveryApiUrl = apiUrl.value;
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.fetchingModels'));
                let result;
                try {
                    result = await types_1.storageAPI.discoverModels(payload);
                }
                catch (error) {
                    if (seq !== fetchSeq || !body.isConnected)
                        return;
                    throw error;
                }
                if (seq !== fetchSeq || !body.isConnected)
                    return;
                (0, types_1.requireSuccess)(result);
                choices = result.models || [];
                discoverySearch.value = '';
                selected.clear();
                currentPage = 1;
                discoveryCollapsed = false;
                showChoices(true);
                if (choices.length) {
                    tabs.select('model-basics');
                    discoveryPanel.scrollIntoView?.({ block: 'nearest' });
                }
                (0, theme_and_dom_1.setStatus)(status, choices.length
                    ? (0, i18n_1.message)('models.loadedModelsHint', { count: pluralModelsMessage(choices.length) })
                    : (0, i18n_1.message)('models.noModelsReturned'));
            }, status, false, 'xs');
            fetchModelsBtn.prepend((0, theme_and_dom_1.createNativeSvg)(theme_and_dom_1.NATIVE_REFRESH_PATH, 14));
            modelSectionActions.append(toggleDiscoveryBtn, fetchModelsBtn);
            const footerLeft = (0, theme_and_dom_1.element)('div', 'agy-actions');
            footerLeft.append(testConnBtn, testGenModalBtn, testToolsModalBtn);
            const footerNote = (0, theme_and_dom_1.element)('p', 'agy-modal-foot-note', (0, i18n_1.message)('models.modalFooterNote'));
            const saveModelBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('models.saveModel'), async () => {
                const payload = modelConfig(modelId.value, displayName.value.trim());
                (0, types_1.requireSuccess)(await types_1.storageAPI.saveCustomModel(payload), (0, i18n_1.message)('models.saveFailed'));
                const changeScope = classifyModelSaveScope(payload, existing, mode);
                state.onNotifyConfigChange(changeScope, (0, i18n_1.message)('models.savedModelNotice', { name: payload.displayName || payload.name }));
                await modelsChanged();
                close();
            }, status, true);
            footer.append(footerLeft, footerNote, saveModelBtn);
            provider.addEventListener('change', () => {
                syncedFromProvider = false;
                apiUrl.value = preset().defaultUrl;
                apiFormat.value = preset().apiFormat;
                if (provider.value === 'openai-codex') {
                    authMode.value = 'codex-local';
                }
                else if (authMode.value === 'codex-local' && existing?.authMode !== 'codex-local') {
                    authMode.value = 'api-key';
                }
                updateEffortOptions();
                apiKey.value = '';
                (0, i18n_1.bindUiAttribute)(apiKey, 'placeholder', preset().keyRequired
                    ? (0, i18n_1.message)('models.apiKeyRequiredPlaceholder')
                    : (0, i18n_1.message)('models.apiKeyOptionalPlaceholder'));
                updateWorkersHint();
                updateGoogleVisibility();
                syncBackgroundGuardFields();
                syncCodexAuthControls();
                resetDiscoveryState();
            });
            apiUrl.addEventListener('input', () => {
                if (apiUrl.value !== lastDiscoveryApiUrl)
                    resetDiscoveryState();
            });
            apiUrl.addEventListener('change', () => {
                if (apiUrl.value !== lastDiscoveryApiUrl)
                    resetDiscoveryState();
            });
            apiFormat.addEventListener('change', resetDiscoveryState);
            authMode.addEventListener('change', resetDiscoveryState);
        }
        catch (error) {
            (0, theme_and_dom_1.setStatus)(status, (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('models.openModalError'), true);
        }
    }
    async function openImportExport(kind) {
        const { body, status } = (0, theme_and_dom_1.openModal)(state, (0, i18n_1.message)(kind === 'export' ? 'models.exportTitle' : 'models.importTitle'));
        body.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)(kind === 'export' ? 'models.exportDesc' : 'models.importDesc')));
        const input = (0, theme_and_dom_1.jsonField)(body, (0, i18n_1.message)('models.configurationField'), 'agy-config-json', undefined);
        input.rows = 14;
        if (kind === 'export') {
            input.readOnly = true;
            try {
                const exported = (0, types_1.assertIpcValue)(await electron_1.ipcRenderer.invoke('storage:export-custom-models'), (0, i18n_1.message)('models.exportError'));
                if (!body.isConnected)
                    return;
                input.value = JSON.stringify(exported, null, 2);
            }
            catch (error) {
                if (!body.isConnected)
                    return;
                (0, theme_and_dom_1.setStatus)(status, (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('models.exportError'), true);
            }
            const actions = (0, theme_and_dom_1.element)('div', 'agy-actions');
            actions.append((0, theme_and_dom_1.button)((0, i18n_1.message)('models.selectAll'), () => {
                input.focus();
                input.select();
            }, status), (0, theme_and_dom_1.button)((0, i18n_1.message)('models.copyJson'), async () => {
                if (!input.value.trim())
                    throw new i18n_1.UiError((0, i18n_1.message)('models.nothingToCopy'));
                await navigator.clipboard.writeText(input.value);
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.configCopied'));
            }, status));
            body.append(actions);
        }
        else {
            const file = (0, theme_and_dom_1.field)(body, (0, i18n_1.message)('models.chooseJsonFile'), 'agy-import-file', '', 'file');
            file.accept = '.json,application/json';
            file.addEventListener('change', async () => {
                try {
                    const selected = file.files?.[0];
                    if (!selected)
                        return;
                    if (selected.size > 2 * 1024 * 1024)
                        throw new i18n_1.UiError((0, i18n_1.message)('models.fileTooLarge2Mb'));
                    input.value = await selected.text();
                }
                catch (error) {
                    (0, theme_and_dom_1.setStatus)(status, (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('models.readFileError'), true);
                }
            });
            body.append((0, theme_and_dom_1.button)((0, i18n_1.message)('models.importConfigurationBtn'), async () => {
                if (!input.value.trim())
                    throw new i18n_1.UiError((0, i18n_1.message)('models.importEmptyError'));
                const previousModels = new Map(state.modelList.map((entry) => [entry.name, entry]));
                const result = (0, types_1.requireSuccess)((0, types_1.assertIpcValue)(await electron_1.ipcRenderer.invoke('storage:import-custom-models', input.value.trim()), (0, i18n_1.message)('models.importError')), (0, i18n_1.message)('models.importError'));
                await modelsChanged();
                const importedCount = result.count ?? 0;
                if (result.count !== 0) {
                    const needsRestart = state.modelList.some((entry) => {
                        const prev = previousModels.get(entry.name);
                        if (!prev)
                            return hasRolesOrCompaction(entry);
                        const rolesOrCompactionChanged = !sameStringArray(entry.nativeRoles, prev.nativeRoles) ||
                            (entry.compactionThresholdPercent ?? undefined) !== (prev.compactionThresholdPercent ?? undefined) ||
                            (entry.compactionReasoningEffort || undefined) !== (prev.compactionReasoningEffort || undefined);
                        return rolesOrCompactionChanged && (hasRolesOrCompaction(entry) || hasRolesOrCompaction(prev));
                    });
                    state.onNotifyConfigChange(needsRestart ? 'restart-required' : 'new-session', (0, i18n_1.message)('models.importedNotice', { count: pluralModelsMessage(importedCount) }));
                }
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.importedStatus', { count: pluralModelsMessage(importedCount) }));
            }, status, true));
        }
    }
    async function discoverLocal() {
        const mainStatus = document.getElementById('agy-main-status');
        if (mainStatus)
            (0, theme_and_dom_1.setStatus)(mainStatus, (0, i18n_1.message)('models.scanningLocal'));
        try {
            const result = (0, types_1.requireSuccess)((0, types_1.assertIpcValue)(await electron_1.ipcRenderer.invoke('storage:discover-local'), (0, i18n_1.message)('models.discoverLocalError')), (0, i18n_1.message)('models.discoverLocalError'));
            const servers = Array.isArray(result.servers) ? result.servers : [];
            const liveMainStatus = mainStatus?.isConnected ? mainStatus : document.getElementById('agy-main-status');
            if (!servers.length) {
                if (liveMainStatus?.isConnected) {
                    (0, theme_and_dom_1.setStatus)(liveMainStatus, (0, i18n_1.message)('models.noLocalServers'));
                }
                return;
            }
            if (document.getElementById('agy-modal-overlay')) {
                if (liveMainStatus?.isConnected) {
                    (0, theme_and_dom_1.setStatus)(liveMainStatus, (0, i18n_1.message)(servers.length === 1 ? 'models.foundServersBusyOne' : 'models.foundServersBusyMany', {
                        count: servers.length,
                    }));
                }
                return;
            }
            if (liveMainStatus?.isConnected)
                (0, theme_and_dom_1.setStatus)(liveMainStatus, '');
            const { body, status } = (0, theme_and_dom_1.openModal)(state, (0, i18n_1.message)('models.localServersTitle'));
            if (!body.isConnected)
                return;
            (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('models.chooseServerStatus'));
            for (const server of servers) {
                const row = (0, theme_and_dom_1.element)('div', 'agy-row');
                const labelSpan = (0, theme_and_dom_1.element)('span', '');
                labelSpan.append(document.createTextNode(`${(0, theme_and_dom_1.formatProviderDisplayName)(server.provider)} · `), (0, theme_and_dom_1.element)('span', '', pluralModelsMessage(server.models.length)));
                row.append(labelSpan, (0, theme_and_dom_1.element)('div', 'agy-muted', server.apiUrl), (0, theme_and_dom_1.button)((0, i18n_1.message)('models.configure'), () => openModelModal({
                    name: '',
                    provider: server.provider,
                    apiUrl: server.apiUrl,
                    apiFormat: 'openai',
                    apiKey: 'none',
                    externalModelName: '',
                }, 'discover'), status));
                body.append(row);
            }
        }
        catch (error) {
            const errMsg = (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('models.discoverLocalError');
            const liveMainStatus = mainStatus?.isConnected ? mainStatus : document.getElementById('agy-main-status');
            if (liveMainStatus?.isConnected)
                (0, theme_and_dom_1.setStatus)(liveMainStatus, errMsg, true);
        }
    }
    async function openDiagnostics() {
        const { body, status, footer } = (0, theme_and_dom_1.openModal)(state, (0, i18n_1.message)('diagnostics.title'), {
            subtitle: (0, i18n_1.message)('diagnostics.subtitle'),
            size: 'lg',
        });
        const summary = (0, theme_and_dom_1.element)('div');
        summary.id = 'agy-diagnostics-summary';
        const search = (0, theme_and_dom_1.field)(body, (0, i18n_1.message)('diagnostics.filterLabel'), 'agy-diagnostics-search');
        (0, i18n_1.bindUiAttribute)(search, 'placeholder', (0, i18n_1.message)('diagnostics.filterPlaceholder'));
        const recent = (0, theme_and_dom_1.element)('div');
        const list = (0, theme_and_dom_1.element)('div');
        list.id = 'agy-diagnostics-requests';
        const output = (0, theme_and_dom_1.element)('textarea', 'no-focus-ring');
        output.id = 'agy-diagnostics-export';
        output.readOnly = true;
        output.rows = 8;
        output.hidden = true;
        (0, i18n_1.bindUiAttribute)(output, 'aria-label', (0, i18n_1.message)('diagnostics.exportAria'));
        let snapshot;
        const tokenArg = (value) => typeof value === 'number' ? (0, i18n_1.uiNumber)(value) : (0, i18n_1.message)('common.unknown');
        const render = () => {
            if (!snapshot)
                return;
            const s = snapshot.summary;
            const statGrid = (0, theme_and_dom_1.element)('div', 'agy-stat-grid');
            const addStat = (label, val) => {
                const card = (0, theme_and_dom_1.element)('div', 'agy-stat-card');
                card.append((0, theme_and_dom_1.element)('span', 'agy-stat-label', label), (0, theme_and_dom_1.element)('span', 'agy-stat-value', val));
                statGrid.append(card);
            };
            addStat((0, i18n_1.message)('diagnostics.statCompleted'), String(s.requests));
            addStat((0, i18n_1.message)('diagnostics.statActive'), String(snapshot.active));
            addStat((0, i18n_1.message)('diagnostics.statSucceeded'), String(s.succeeded));
            addStat((0, i18n_1.message)('diagnostics.statFailed'), String(s.failed));
            summary.replaceChildren(statGrid, (0, theme_and_dom_1.element)('p', 'agy-muted agy-sr-only', (0, i18n_1.message)('diagnostics.srSummary', {
                requests: s.requests,
                active: snapshot.active,
                succeeded: s.succeeded,
                failed: s.failed,
                cancelled: s.cancelled,
            })));
            const cacheCreateSummary = (s.measuredCacheCreateRequests ?? 0) > 0
                ? (0, i18n_1.message)('diagnostics.cacheCreate', { count: tokenArg(s.cacheCreateTokens) })
                : '';
            const unknownCacheSummary = (s.cacheUnknownRequests ?? 0) > 0
                ? (0, i18n_1.message)('diagnostics.unknownCache', { count: s.cacheUnknownRequests ?? 0 })
                : '';
            summary.append((0, theme_and_dom_1.element)('p', 'agy-muted', s.measuredRequests
                ? (0, i18n_1.message)('diagnostics.tokensMeasured', {
                    input: tokenArg(s.measuredInputRequests ? s.inputTokens : undefined),
                    output: tokenArg(s.measuredOutputRequests ? s.outputTokens : undefined),
                    cached: tokenArg(s.measuredCachedRequests ? s.cachedTokens : undefined),
                    cacheCreate: cacheCreateSummary,
                    unknownCache: unknownCacheSummary,
                    measured: s.measuredRequests,
                    requests: s.requests,
                })
                : (0, i18n_1.message)('diagnostics.tokensUnknown', { unknownCache: unknownCacheSummary })));
            const analyticsParts = [];
            if (typeof s.avgTtftMs === 'number')
                analyticsParts.push((0, i18n_1.message)('diagnostics.avgTtft', { ms: s.avgTtftMs }));
            if (typeof s.avgLatencyMs === 'number')
                analyticsParts.push((0, i18n_1.message)('diagnostics.avgLatency', { ms: s.avgLatencyMs }));
            if (typeof s.cacheHitRatePct === 'number')
                analyticsParts.push((0, i18n_1.message)('diagnostics.cacheHitRate', { pct: s.cacheHitRatePct }));
            if (s.cancelled > 0)
                analyticsParts.push((0, i18n_1.message)('diagnostics.cancelledCount', { count: s.cancelled }));
            if (analyticsParts.length) {
                const analyticsLine = (0, theme_and_dom_1.element)('p', 'agy-muted');
                for (let i = 0; i < analyticsParts.length; i++) {
                    if (i > 0)
                        analyticsLine.append(document.createTextNode(' · '));
                    analyticsLine.append((0, theme_and_dom_1.element)('span', '', analyticsParts[i]));
                }
                summary.append(analyticsLine);
            }
            if (snapshot.orchestratorRoles) {
                const roles = snapshot.orchestratorRoles;
                const routeMode = roles.aicodeMendelActive ? 'AICode Mendel' : 'CCPA';
                const fetchConfigSeen = (0, i18n_1.message)(roles.aicodeFetchConfigSeen ? 'common.yes' : 'common.no');
                const seedDrift = (0, i18n_1.message)(roles.seedDrift ? 'common.detected' : 'common.none');
                const rolesSummary = (0, theme_and_dom_1.element)('p', 'agy-muted');
                rolesSummary.id = 'agy-diagnostics-roles';
                rolesSummary.append((0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('diagnostics.rolesSummary', {
                    routeMode,
                    fetchConfigSeen,
                    seedDrift,
                    counts: '',
                })));
                if (typeof roles.orchestratorCount === 'number' || typeof roles.executorCount === 'number') {
                    rolesSummary.append(document.createTextNode(' · '), (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('diagnostics.rolesCounts', {
                        orch: roles.orchestratorCount ?? 0,
                        exec: roles.executorCount ?? 0,
                    })));
                }
                if (roles.counters) {
                    rolesSummary.append(document.createTextNode(' · '), (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('diagnostics.rolesCounters', {
                        ccpa: roles.counters.cloudCodeMerged,
                        aicode: roles.counters.aicodeMerged,
                        synth: roles.counters.synthesized,
                        drift: roles.counters.seedDrift,
                        warn: roles.counters.parseWarnings,
                    })));
                }
                summary.append(rolesSummary);
            }
            recent.replaceChildren();
            if (snapshot.recentModels.length) {
                recent.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('diagnostics.recent', { models: snapshot.recentModels.join(' · ') })));
            }
            list.replaceChildren();
            const query = search.value.trim().toLowerCase();
            const rows = snapshot.requests.filter((r) => `${r.model} ${r.provider}`.toLowerCase().includes(query));
            if (!rows.length)
                list.append((0, theme_and_dom_1.element)('p', 'agy-muted', (0, i18n_1.message)('diagnostics.noMatchingRequests')));
            for (const r of rows) {
                const row = (0, theme_and_dom_1.element)('div', 'agy-row agy-diag-row-stack');
                const top = (0, theme_and_dom_1.element)('div', 'agy-toolbar');
                top.append((0, theme_and_dom_1.element)('span', 'agy-row-name', `${r.model} · ${r.provider}`), (0, theme_and_dom_1.element)('span', 'agy-muted', (0, i18n_1.message)('diagnostics.rowTop', {
                    outcome: r.outcome,
                    status: r.status ? (0, i18n_1.message)('diagnostics.httpStatus', { status: r.status }) : '',
                    latencyMs: r.latencyMs,
                })));
                row.append(top);
                const kindLabel = r.kind === 'tool-test'
                    ? (0, i18n_1.message)('diagnostics.kindToolTest')
                    : r.kind === 'generation-test'
                        ? (0, i18n_1.message)('diagnostics.kindGenTest')
                        : r.stream
                            ? (0, i18n_1.message)('diagnostics.kindStreaming')
                            : (0, i18n_1.message)('diagnostics.kindRequest');
                const routeReason = typeof r.routeReason === 'string' ? r.routeReason.trim() : '';
                const routeMeta = r.fallbackUsed === true
                    ? [
                        routeReason && routeReason !== 'fallback'
                            ? (0, i18n_1.message)('diagnostics.fallbackWithReason', { reason: routeReason })
                            : (0, i18n_1.message)('diagnostics.fallback'),
                    ]
                    : routeReason && routeReason !== r.kind
                        ? [routeReason]
                        : [];
                const timeEl = (0, theme_and_dom_1.element)('span');
                (0, i18n_1.bindUiTimestamp)(timeEl, r.timestamp, 'time');
                const detail = (0, theme_and_dom_1.element)('div', 'agy-muted');
                detail.append(timeEl);
                const metaParts = [
                    ...(typeof r.ttftMs === 'number' ? [(0, i18n_1.message)('diagnostics.ttftMs', { ms: r.ttftMs })] : []),
                    kindLabel,
                    ...routeMeta,
                ];
                for (const part of metaParts) {
                    detail.append(document.createTextNode(' · '));
                    if (typeof part === 'string')
                        detail.append(document.createTextNode(part));
                    else
                        detail.append((0, theme_and_dom_1.element)('span', '', part));
                }
                const cacheSegment = r.cacheUnknown === true && typeof r.cachedTokens !== 'number'
                    ? (0, i18n_1.message)('diagnostics.cacheUnknown')
                    : (0, i18n_1.message)('diagnostics.cachedTokens', { count: tokenArg(r.cachedTokens) });
                const cacheCreateSegment = typeof r.cacheCreateTokens === 'number' && r.cacheCreateTokens > 0
                    ? (0, i18n_1.message)('diagnostics.cacheCreate', { count: (0, i18n_1.uiNumber)(r.cacheCreateTokens) })
                    : '';
                detail.append(document.createTextNode(' · '), (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('diagnostics.rowTokens', {
                    input: tokenArg(r.inputTokens),
                    output: tokenArg(r.outputTokens),
                    cache: cacheSegment,
                    cacheCreate: cacheCreateSegment,
                })));
                row.append(detail);
                list.append(row);
            }
        };
        let diagSeq = 0;
        const refresh = async () => {
            const seq = ++diagSeq;
            const next = (0, types_1.requireSuccess)((0, types_1.assertIpcValue)(await electron_1.ipcRenderer.invoke('storage:get-diagnostics'), (0, i18n_1.message)('diagnostics.loadError')), (0, i18n_1.message)('diagnostics.loadError'));
            if (seq !== diagSeq || !body.isConnected)
                return false;
            snapshot = next;
            render();
            return true;
        };
        search.addEventListener('input', render);
        const leftActions = (0, theme_and_dom_1.element)('div', 'agy-actions');
        leftActions.append((0, theme_and_dom_1.button)((0, i18n_1.message)('diagnostics.refresh'), async () => {
            if (await refresh())
                (0, theme_and_dom_1.setStatus)(status, '');
        }, status, false, 'xs'), (0, theme_and_dom_1.button)((0, i18n_1.message)('diagnostics.export'), () => {
            if (!snapshot)
                throw new i18n_1.UiError((0, i18n_1.message)('diagnostics.noSnapshot'));
            output.value = JSON.stringify(snapshot, null, 2);
            output.hidden = false;
            output.focus();
            output.select();
        }, status, false, 'xs'), (0, theme_and_dom_1.button)((0, i18n_1.message)('diagnostics.resetCircuits'), async () => {
            const result = (await electron_1.ipcRenderer.invoke('storage:reset-circuits'));
            (0, types_1.requireSuccess)(result);
            (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('diagnostics.circuitsReset', { count: result.reset ?? 0 }));
        }, status, false, 'xs'));
        const clearBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('diagnostics.clearHistory'), () => {
            (0, theme_and_dom_1.openConfirmModal)(state, {
                title: (0, i18n_1.message)('diagnostics.clearConfirmTitle'),
                message: (0, i18n_1.message)('diagnostics.clearConfirmMessage'),
                detail: (0, i18n_1.message)('diagnostics.clearConfirmDetail'),
                confirmLabel: (0, i18n_1.message)('diagnostics.clearConfirmBtn'),
                tone: 'danger',
                stacked: true,
                onConfirm: async (_confirmStatus, closeConfirm) => {
                    const seq = ++diagSeq;
                    (0, types_1.requireSuccess)((0, types_1.assertIpcValue)(await electron_1.ipcRenderer.invoke('storage:clear-diagnostics'), (0, i18n_1.message)('diagnostics.clearError')), (0, i18n_1.message)('diagnostics.clearError'));
                    if (seq !== diagSeq || !body.isConnected) {
                        closeConfirm();
                        return;
                    }
                    output.value = '';
                    output.hidden = true;
                    closeConfirm();
                    try {
                        const refreshed = await refresh();
                        if (refreshed && status.isConnected) {
                            (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('diagnostics.clearedStatus'));
                        }
                    }
                    catch (error) {
                        if (status.isConnected) {
                            (0, theme_and_dom_1.setStatus)(status, (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('diagnostics.refreshError'), true);
                        }
                    }
                },
            });
        }, status, false, 'xs');
        clearBtn.classList.add('agy-btn-ghost', 'agy-btn-danger');
        footer.append(leftActions, clearBtn);
        body.prepend(summary, recent);
        body.append(output, list);
        try {
            await refresh();
        }
        catch (error) {
            if (body.isConnected) {
                (0, theme_and_dom_1.setStatus)(status, (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('diagnostics.loadError'), true);
            }
        }
    }
    async function openGateway() {
        const { body, status, footer } = (0, theme_and_dom_1.openModal)(state, (0, i18n_1.message)('gateway.title'), {
            subtitle: (0, i18n_1.message)('gateway.subtitle'),
        });
        try {
            const saved = (0, types_1.assertIpcValue)(await electron_1.ipcRenderer.invoke('storage:get-gateway'), (0, i18n_1.message)('gateway.loadError'));
            if (Array.isArray(saved)) {
                throw new i18n_1.UiError((0, i18n_1.message)('gateway.loadError'));
            }
            if (!body.isConnected)
                return;
            const url = (0, theme_and_dom_1.field)(body, (0, i18n_1.message)('gateway.url'), 'agy-gateway-url', saved?.url || '', 'url');
            const token = (0, theme_and_dom_1.field)(body, (0, i18n_1.message)('gateway.token'), 'agy-gateway-token', saved?.token || '', 'password');
            const dashboard = (0, theme_and_dom_1.field)(body, (0, i18n_1.message)('gateway.dashboardUrl'), 'agy-dashboard-url', saved?.dashboardUrl || '', 'url');
            let persistedAutoSync = typeof saved?.autoSync === 'boolean' ? saved.autoSync : undefined;
            let autoSyncTouched = false;
            const autoSyncRow = (0, theme_and_dom_1.element)('label', 'agy-check-row');
            const autoSyncInput = (0, theme_and_dom_1.element)('input', 'no-focus-ring');
            autoSyncInput.type = 'checkbox';
            autoSyncInput.id = 'agy-gateway-auto-sync';
            autoSyncInput.checked = persistedAutoSync === true;
            autoSyncInput.addEventListener('change', () => {
                autoSyncTouched = true;
            });
            autoSyncRow.append(autoSyncInput, (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('gateway.autoSync')));
            (0, theme_and_dom_1.attachTooltip)(autoSyncRow, (0, i18n_1.message)('gateway.autoSyncTooltip'));
            body.append(autoSyncRow);
            const config = () => ({
                url: (0, theme_and_dom_1.validUrl)(url.value),
                token: token.value.trim(),
                dashboardUrl: dashboard.value.trim() ? (0, theme_and_dom_1.validUrl)(dashboard.value) : '',
                ...(autoSyncTouched || typeof persistedAutoSync === 'boolean' ? { autoSync: autoSyncInput.checked } : {}),
            });
            const save = async () => {
                const nextConfig = config();
                (0, types_1.requireSuccess)(await electron_1.ipcRenderer.invoke('storage:save-gateway', nextConfig));
                if (typeof nextConfig.autoSync === 'boolean') {
                    persistedAutoSync = nextConfig.autoSync;
                    autoSyncTouched = false;
                }
            };
            const left = (0, theme_and_dom_1.element)('div', 'agy-actions');
            left.append((0, theme_and_dom_1.button)((0, i18n_1.message)('gateway.test'), async () => {
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('gateway.connecting'));
                const result = (0, types_1.requireSuccess)(await electron_1.ipcRenderer.invoke('storage:test-gateway', config()));
                (0, theme_and_dom_1.setStatus)(status, (0, types_1.nonBlankText)(result.message) || (0, i18n_1.message)('gateway.reachable'));
            }, status, false, 'xs'), (0, theme_and_dom_1.button)((0, i18n_1.message)('gateway.importAliases'), async () => {
                await save();
                const result = (0, types_1.requireSuccess)(await electron_1.ipcRenderer.invoke('storage:import-gateway-models'));
                if (!autoSyncTouched && persistedAutoSync === undefined) {
                    persistedAutoSync = true;
                    autoSyncInput.checked = true;
                }
                await modelsChanged();
                const importedCount = result.count ?? 0;
                const importedMsg = (0, i18n_1.message)(importedCount === 1 ? 'gateway.importedOne' : 'gateway.importedMany', {
                    count: importedCount,
                });
                state.onNotifyConfigChange('new-session', importedMsg);
                (0, theme_and_dom_1.setStatus)(status, importedMsg);
            }, status, false, 'xs'), (0, theme_and_dom_1.button)((0, i18n_1.message)('gateway.openDashboard'), async () => {
                await save();
                (0, types_1.requireSuccess)(await electron_1.ipcRenderer.invoke('storage:open-gateway-dashboard'));
            }, status, false, 'xs'));
            footer.append(left, (0, theme_and_dom_1.button)((0, i18n_1.message)('gateway.saveConnection'), async () => {
                await save();
                (0, theme_and_dom_1.setStatus)(status, (0, i18n_1.message)('gateway.saved'));
            }, status, true));
        }
        catch (error) {
            if (body.isConnected) {
                (0, theme_and_dom_1.setStatus)(status, (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('gateway.loadError'), true);
            }
        }
    }
    async function openOrchestratorRoles() {
        await (0, roles_swarm_modal_1.openRolesSwarmModal)({ state, modelsChanged });
    }
    return {
        modelsChanged,
        renderCustomModelsList,
        openModelModal,
        openImportExport,
        discoverLocal,
        openDiagnostics,
        openGateway,
        openOrchestratorRoles,
    };
}
  },
  './picker-observer': function (exports, module) {
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPickerObserver = createPickerObserver;
/** Settings section mount, model picker search/reasoning-effort overlay, trigger badge sync, and MutationObserver. */
const types_1 = __load("./types");
const theme_and_dom_1 = __load("./theme-and-dom");
const host_dom_labels_1 = __load("./host-dom-labels");
const i18n_1 = __load("./i18n");
const APPLY_SCOPE_RANK = {
    'next-request': 1,
    'new-session': 2,
    'restart-required': 3,
};
const APPLY_NOTICE_TITLE = {
    'restart-required': (0, i18n_1.message)('settings.applyTitleRestart'),
    'new-session': (0, i18n_1.message)('settings.applyTitleNewSession'),
    'next-request': (0, i18n_1.message)('settings.applyTitleNextRequest'),
};
function appendMetaParts(container, parts) {
    const nonEmpty = parts.filter((part) => part !== '');
    for (let i = 0; i < nonEmpty.length; i++) {
        if (i > 0)
            container.append(document.createTextNode(' · '));
        const part = nonEmpty[i];
        if (typeof part === 'string') {
            container.append(document.createTextNode(part));
        }
        else {
            container.append((0, theme_and_dom_1.element)('span', '', part));
        }
    }
}
function createPickerObserver(state) {
    let autoUpdateTimer;
    let dismissedUpdateCommit;
    let toastPreviousFocus = null;
    let restartPhase = 'idle';
    let activeCheckManual = false;
    let manualSlotsExpanded = false;
    let teardownInjectionObserver;
    const activeCopyTimers = new Set();
    const buttonCopyTimer = new WeakMap();
    const updateState = {
        phase: 'idle',
        checkSeq: 0,
    };
    const AUTO_UPDATE_DELAY_MS = 2500;
    const AUTO_UPDATE_TTL_MS = 6 * 60 * 60 * 1000;
    const DEFAULT_UPSTREAM_REPO_URL = `https://github.com/${theme_and_dom_1.DEFAULT_UPSTREAM_REPO}`;
    function matchesSettingsDialogLabel(dialog) {
        const ariaLabel = dialog.getAttribute('aria-label');
        if (ariaLabel && ariaLabel.trim()) {
            return (0, host_dom_labels_1.matchesHostLabel)('settings', ariaLabel);
        }
        const labelledBy = dialog.getAttribute('aria-labelledby')?.trim();
        if (labelledBy) {
            for (const id of labelledBy.split(/\s+/)) {
                const labelEl = id ? document.getElementById(id) : null;
                if (labelEl && (0, host_dom_labels_1.matchesHostLabel)('settings', labelEl.textContent))
                    return true;
            }
        }
        return false;
    }
    function findSettingsRoot() {
        // Desktop settings are a modal over /c/...; older layouts use a settings route.
        // A chat span saying "MCP" is not evidence that the settings page is open.
        const containerRoot = Array.from(document.querySelectorAll('.settings-modal-container,[data-testid="settings-view"],[data-testid="settings-panel"]')).find(theme_and_dom_1.isSettingsContent);
        if (containerRoot)
            return containerRoot;
        const dialogRoot = Array.from(document.querySelectorAll('[role="dialog"]')).find((dialog) => (0, theme_and_dom_1.isSettingsContent)(dialog) && matchesSettingsDialogLabel(dialog));
        if (dialogRoot)
            return dialogRoot;
        const settingsRoute = /^\/settings(?:\/|$)/i.test(window.location.pathname) || /^#\/?settings(?:\/|\?|$)/i.test(window.location.hash);
        return settingsRoute ? document.body : null;
    }
    function findSettingsMount() {
        const root = findSettingsRoot();
        if (!root)
            return null;
        const isVisibleSettingsHeading = (node) => {
            if (node.children.length !== 0)
                return false;
            const text = node.textContent?.trim() || '';
            if (!text)
                return false;
            return ((0, host_dom_labels_1.matchesHostLabel)('modelsUsage', text) || (0, host_dom_labels_1.matchesHostLabel)('mcpServers', text)) && (0, theme_and_dom_1.isSettingsContent)(node);
        };
        const heading = Array.from(root.querySelectorAll('h1,h2,h3,h4,[role="heading"]')).find(isVisibleSettingsHeading) ||
            Array.from(root.querySelectorAll('div,span')).find(isVisibleSettingsHeading);
        if (heading) {
            const section = heading.closest('section');
            if (section && root.contains(section))
                return section;
            const panel = heading.closest('[role="tabpanel"]');
            if (panel && root.contains(panel))
                return panel;
            let content = heading;
            while (content.parentElement && content.parentElement !== root) {
                if (content.parentElement.classList.contains('overflow-y-auto'))
                    return content;
                content = content.parentElement;
            }
            const fallback = heading.parentElement?.parentElement || heading.parentElement;
            return fallback && root.contains(fallback) ? fallback : root;
        }
        const refresh = (0, theme_and_dom_1.findRefreshButton)(root);
        const legacy = refresh?.parentElement?.parentElement?.parentElement;
        if (legacy && root.contains(legacy) && (0, theme_and_dom_1.isSettingsContent)(legacy) && (0, host_dom_labels_1.hasHostMcpEvidence)(legacy.textContent))
            return legacy;
        return null;
    }
    function formatUpdateDate(iso) {
        if (!iso)
            return '';
        const parsed = new Date(iso);
        if (Number.isNaN(parsed.getTime()))
            return '';
        return parsed.toISOString().slice(0, 10);
    }
    async function copyTextToClipboard(text) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            try {
                await navigator.clipboard.writeText(text);
                return true;
            }
            catch {
                /* fall through to execCommand fallback */
            }
        }
        const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const area = (0, theme_and_dom_1.element)('textarea', 'agy-clipboard-proxy');
        area.value = text;
        area.setAttribute('readonly', 'true');
        area.setAttribute('aria-hidden', 'true');
        area.tabIndex = -1;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.append(area);
        let copied = false;
        try {
            area.select();
            copied = typeof document.execCommand === 'function' ? Boolean(document.execCommand('copy')) : false;
        }
        catch {
            copied = false;
        }
        finally {
            area.remove();
            if (previousFocus?.isConnected) {
                previousFocus.focus({ preventScroll: true });
            }
        }
        return copied;
    }
    function shortCommit(sha) {
        return (sha || '').trim().slice(0, 7).toLowerCase();
    }
    function isBusyUpdatePhase(phase = updateState.phase) {
        return phase === 'applying' || phase === 'staged' || phase === 'restarting';
    }
    function isApplyActionLocked(phase = updateState.phase) {
        return isBusyUpdatePhase(phase) || phase === 'built';
    }
    function clearCachedUpdateCheckPrefs() {
        const prefs = (0, theme_and_dom_1.readUiPrefs)();
        delete prefs.lastUpdateResult;
        delete prefs.lastUpdateCheckAt;
        (0, theme_and_dom_1.writeUiPrefs)(prefs);
    }
    function formatUpdateDiffChip(result) {
        const ver = result.currentVersion ? `v${result.currentVersion}` : '';
        const current = shortCommit(result.currentCommit) || result.currentCommit || '';
        const latest = shortCommit(result.latestCommit) || result.latestCommit || current;
        if (result.upToDate) {
            return [ver, latest].filter(Boolean).join(' · ') || (0, i18n_1.message)('updates.diffCurrent');
        }
        const shaRange = current && latest && current !== latest ? `${current} → ${latest}` : latest || current;
        return [ver, shaRange].filter(Boolean).join(' · ') || (0, i18n_1.message)('updates.diffNew');
    }
    function isCommitSkipped(result) {
        if (result.upToDate)
            return false;
        const skipped = shortCommit((0, theme_and_dom_1.readUiPrefs)().skippedCommit);
        const latest = shortCommit(result.latestCommit);
        return Boolean(skipped && latest && latest.startsWith(skipped));
    }
    function dismissUpdateToast(commit) {
        const normalized = shortCommit(commit);
        if (normalized)
            dismissedUpdateCommit = normalized;
        (0, theme_and_dom_1.hideUiTooltip)();
        const toast = document.getElementById('agy-update-toast');
        if (!toast)
            return;
        const hadFocus = Boolean(document.activeElement && toast.contains(document.activeElement));
        toast.remove();
        if (hadFocus) {
            const target = (toastPreviousFocus?.isConnected ? toastPreviousFocus : null) ||
                document.getElementById('agy-check-update') ||
                document.getElementById('agy-restart-runtime');
            toastPreviousFocus = null;
            if (target instanceof HTMLElement && target.isConnected) {
                target.focus({ preventScroll: true });
            }
        }
        else {
            toastPreviousFocus = null;
        }
    }
    function setButtonLockState(btn, options) {
        (0, i18n_1.setUiElementText)(btn, options.text);
        btn.disabled = options.locked;
        if (options.locked)
            btn.dataset.agyLocked = 'true';
        else
            delete btn.dataset.agyLocked;
        if (options.busy) {
            btn.dataset.agyBusy = 'true';
            btn.setAttribute('aria-busy', 'true');
        }
        else {
            delete btn.dataset.agyBusy;
            btn.removeAttribute('aria-busy');
        }
    }
    function syncRestartButton() {
        const restartBtn = document.getElementById('agy-restart-runtime');
        if (!(restartBtn instanceof HTMLButtonElement))
            return;
        if (restartPhase !== 'idle') {
            setButtonLockState(restartBtn, { text: (0, i18n_1.message)('settings.restarting'), locked: true, busy: true });
        }
        else {
            setButtonLockState(restartBtn, { text: (0, i18n_1.message)('settings.restart'), locked: false, busy: false });
        }
    }
    function syncUpdateControls() {
        const checkBtn = document.getElementById('agy-check-update');
        if (checkBtn instanceof HTMLButtonElement) {
            if (updateState.phase === 'checking') {
                setButtonLockState(checkBtn, { text: (0, i18n_1.message)('updates.checking'), locked: true, busy: true });
            }
            else if (isBusyUpdatePhase()) {
                setButtonLockState(checkBtn, { text: (0, i18n_1.message)('updates.check'), locked: true, busy: false });
            }
            else {
                setButtonLockState(checkBtn, { text: (0, i18n_1.message)('updates.check'), locked: false, busy: false });
            }
        }
        const applyButtons = Array.from(document.querySelectorAll('#agy-update-status [data-agy-update-action="apply"], #agy-update-toast [data-agy-update-action="apply"]'));
        for (const btn of applyButtons) {
            if (updateState.phase === 'applying') {
                setButtonLockState(btn, { text: (0, i18n_1.message)('updates.updating'), locked: true, busy: true });
            }
            else if (updateState.phase === 'staged' || updateState.phase === 'restarting') {
                setButtonLockState(btn, { text: (0, i18n_1.message)('updates.restarting'), locked: true, busy: true });
            }
            else if (updateState.phase === 'built') {
                setButtonLockState(btn, { text: (0, i18n_1.message)('updates.built'), locked: true, busy: false });
            }
            else {
                setButtonLockState(btn, { text: (0, i18n_1.message)('updates.updateNow'), locked: false, busy: false });
            }
        }
        const skipButtons = Array.from(document.querySelectorAll('#agy-update-status [data-agy-update-action="skip"], #agy-update-toast [data-agy-update-action="skip"]'));
        const lockSkip = isApplyActionLocked();
        for (const btn of skipButtons) {
            if (lockSkip) {
                btn.disabled = true;
                btn.dataset.agyLocked = 'true';
            }
            else {
                delete btn.dataset.agyLocked;
                btn.disabled = false;
            }
        }
        syncRestartButton();
    }
    function skipUpdateVersion(result) {
        const sha = shortCommit(result.latestCommit);
        if (!sha)
            return;
        manualSlotsExpanded = false;
        (0, theme_and_dom_1.writeUiPrefs)({ ...(0, theme_and_dom_1.readUiPrefs)(), skippedCommit: sha });
        dismissUpdateToast(sha);
        const liveBanner = document.getElementById('agy-update-status');
        if (liveBanner?.isConnected)
            renderUpdateBanner(liveBanner, result);
    }
    function unskipUpdateVersion(result) {
        manualSlotsExpanded = false;
        const prefs = (0, theme_and_dom_1.readUiPrefs)();
        delete prefs.skippedCommit;
        (0, theme_and_dom_1.writeUiPrefs)(prefs);
        dismissedUpdateCommit = undefined;
        const liveBanner = document.getElementById('agy-update-status');
        if (liveBanner?.isConnected)
            renderUpdateBanner(liveBanner, result);
    }
    function buildManualCommandRow(command, reason, getStatusTarget) {
        const safeCommand = (0, theme_and_dom_1.sanitizeUpdateCommand)(command);
        const wrap = (0, theme_and_dom_1.element)('div', 'agy-update-manual');
        if (reason)
            wrap.append((0, theme_and_dom_1.element)('div', 'agy-muted', reason));
        const cmdBar = (0, theme_and_dom_1.element)('div', 'agy-update-cmd');
        cmdBar.append((0, theme_and_dom_1.element)('code', '', safeCommand));
        const baseCopyLabel = (0, i18n_1.message)('updates.copyCommand');
        const copyBtn = (0, theme_and_dom_1.button)(baseCopyLabel, async () => {
            const statusTarget = getStatusTarget?.();
            const copied = await copyTextToClipboard(safeCommand);
            if (!copied) {
                if (statusTarget)
                    (0, theme_and_dom_1.setStatus)(statusTarget, (0, i18n_1.message)('updates.copyFailed'), true);
                return;
            }
            (0, i18n_1.setUiElementText)(copyBtn, (0, i18n_1.message)('updates.copied'));
            if (statusTarget)
                (0, theme_and_dom_1.setStatus)(statusTarget, (0, i18n_1.message)('updates.copySuccess'));
            const prevTimer = buttonCopyTimer.get(copyBtn);
            if (prevTimer !== undefined) {
                clearTimeout(prevTimer);
                activeCopyTimers.delete(prevTimer);
            }
            const timer = setTimeout(() => {
                activeCopyTimers.delete(timer);
                if (buttonCopyTimer.get(copyBtn) === timer)
                    buttonCopyTimer.delete(copyBtn);
                if (copyBtn.isConnected)
                    (0, i18n_1.setUiElementText)(copyBtn, baseCopyLabel);
            }, 1500);
            buttonCopyTimer.set(copyBtn, timer);
            activeCopyTimers.add(timer);
        }, undefined, false, 'xs');
        copyBtn.classList.add('agy-btn-ghost');
        cmdBar.append(copyBtn);
        wrap.append(cmdBar);
        return wrap;
    }
    function syncManualFallbackSlots(mode, command, reason) {
        const slots = Array.from(document.querySelectorAll('#agy-update-status [data-agy-manual-slot="true"], #agy-update-toast [data-agy-manual-slot="true"]'));
        const currentlyOpen = slots.some((slot) => !slot.hidden && slot.childElementCount > 0);
        const nextVisible = mode === 'toggle' ? !currentlyOpen : mode === 'show';
        manualSlotsExpanded = nextVisible;
        for (const slot of slots) {
            if (!nextVisible) {
                slot.hidden = true;
                continue;
            }
            const toastHost = slot.closest('#agy-update-toast');
            const getStatusTarget = () => document.getElementById('agy-main-status') ||
                toastHost?.querySelector('.agy-toast-status') ||
                undefined;
            slot.replaceChildren(buildManualCommandRow(command || theme_and_dom_1.DEFAULT_UPDATE_CMD, reason, getStatusTarget));
            slot.hidden = false;
        }
    }
    function updateToastTerminalState(mode, result, statusText, manualCommand) {
        const toast = document.getElementById('agy-update-toast');
        if (!toast)
            return;
        const shaEl = toast.querySelector('.agy-update-sha');
        if (shaEl)
            (0, i18n_1.setUiElementText)(shaEl, formatUpdateDiffChip(result));
        const msgEl = toast.querySelector('.agy-toast-msg');
        if (msgEl)
            (0, i18n_1.setUiElementText)(msgEl, statusText);
        const body = toast.querySelector('.agy-toast-body');
        const manualSlot = toast.querySelector('[data-agy-manual-slot="true"]');
        const toastStatus = toast.querySelector('.agy-toast-status');
        const foot = toast.querySelector('.agy-toast-foot');
        if (toastStatus)
            (0, theme_and_dom_1.setStatus)(toastStatus, '');
        body?.querySelector('[data-agy-restart-note="true"]')?.remove();
        const getToastStatus = () => document.getElementById('agy-main-status') || toast.querySelector('.agy-toast-status') || undefined;
        if (mode === 'standalone-restart' && body) {
            const note = (0, theme_and_dom_1.element)('div', 'agy-muted', (0, i18n_1.message)('updates.standaloneReloadNote'));
            note.dataset.agyRestartNote = 'true';
            if (manualSlot)
                manualSlot.before(note);
            else
                body.append(note);
        }
        if (manualSlot) {
            if (mode === 'built') {
                manualSlot.replaceChildren(buildManualCommandRow(manualCommand || result.updateCommand || theme_and_dom_1.DEFAULT_UPDATE_CMD, undefined, getToastStatus));
                manualSlot.hidden = false;
            }
            else {
                manualSlot.replaceChildren();
                manualSlot.hidden = true;
            }
        }
        if (!foot)
            return;
        const dismissCommit = updateState.appliedCommit || result.latestCommit;
        if (mode === 'up-to-date') {
            const closeBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('common.close'), () => dismissUpdateToast(dismissCommit), undefined, false, 'xs', {
                bypassBusyGuard: true,
            });
            foot.replaceChildren((0, theme_and_dom_1.element)('span'), closeBtn);
            return;
        }
        const leftSlot = mode === 'built'
            ? (() => {
                const closeLink = (0, theme_and_dom_1.button)((0, i18n_1.message)('common.close'), () => dismissUpdateToast(dismissCommit), undefined, false, 'xs', {
                    bypassBusyGuard: true,
                });
                closeLink.classList.add('agy-btn-link');
                return closeLink;
            })()
            : (0, theme_and_dom_1.element)('span');
        const statusBtn = (0, theme_and_dom_1.button)(mode === 'built' ? (0, i18n_1.message)('updates.built') : (0, i18n_1.message)('updates.restarting'), () => { }, undefined, false, 'xs', {
            keepDisabled: () => isApplyActionLocked(),
        });
        statusBtn.classList.add('agy-btn-contrast');
        statusBtn.dataset.agyUpdateAction = 'apply';
        foot.replaceChildren(leftSlot, statusBtn);
        syncUpdateControls();
    }
    async function runApplyUpdateAction(result) {
        if (isBusyUpdatePhase())
            return;
        if (updateState.inFlightApply)
            return updateState.inFlightApply;
        const fallbackCmd = result.updateCommand || theme_and_dom_1.DEFAULT_UPDATE_CMD;
        if (result.canAutoUpdate === false) {
            updateState.manualCommand = fallbackCmd;
            updateState.manualReason = result.autoUpdateReason;
            syncManualFallbackSlots('toggle', fallbackCmd, result.autoUpdateReason);
            const mainStatus = document.getElementById('agy-main-status');
            if (mainStatus && !manualSlotsExpanded && result.autoUpdateReason) {
                (0, theme_and_dom_1.setStatus)(mainStatus, result.autoUpdateReason);
            }
            return;
        }
        updateState.phase = 'applying';
        updateState.checkSeq++;
        updateState.result = result;
        updateState.statusMessage = undefined;
        updateState.manualCommand = undefined;
        updateState.manualReason = undefined;
        manualSlotsExpanded = false;
        syncManualFallbackSlots('hide');
        syncUpdateControls();
        const task = (async () => {
            try {
                const outcome = await types_1.storageAPI.applyUpstreamUpdate();
                if (!outcome?.success) {
                    const msg = (0, types_1.nonBlankText)(outcome?.error) || (0, i18n_1.message)('updates.applyFailed');
                    const cmd = outcome?.updateCommand || fallbackCmd;
                    updateState.phase = 'error';
                    updateState.statusMessage = msg;
                    updateState.manualCommand = cmd;
                    updateState.manualReason = msg;
                    syncUpdateControls();
                    syncManualFallbackSlots('show', cmd, msg);
                    const statusTarget = document.getElementById('agy-main-status') ||
                        document.querySelector('#agy-update-toast .agy-toast-status');
                    if (statusTarget)
                        (0, theme_and_dom_1.setStatus)(statusTarget, msg, true);
                    return;
                }
                const toSha = shortCommit(outcome.toCommit || result.latestCommit);
                const latestSha = shortCommit(result.latestCommit);
                dismissedUpdateCommit = toSha || latestSha || undefined;
                updateState.appliedCommit = toSha || latestSha || undefined;
                (0, theme_and_dom_1.hideUiTooltip)();
                const mainStatus = document.getElementById('agy-main-status');
                const liveBanner = document.getElementById('agy-update-status');
                const mainStatusConnected = Boolean(mainStatus?.isConnected);
                if (outcome.mode === 'up-to-date') {
                    const currentResult = {
                        ...result,
                        upToDate: true,
                        currentCommit: outcome.toCommit || result.latestCommit,
                        latestCommit: outcome.toCommit || result.latestCommit,
                    };
                    const msg = (0, types_1.nonBlankText)(outcome.message) || (0, i18n_1.message)('updates.alreadyUpToDate');
                    updateState.phase = 'up-to-date';
                    updateState.result = currentResult;
                    updateState.statusMessage = msg;
                    (0, theme_and_dom_1.writeUiPrefs)({ ...(0, theme_and_dom_1.readUiPrefs)(), lastUpdateCheckAt: Date.now(), lastUpdateResult: currentResult });
                    if (liveBanner?.isConnected)
                        renderUpdateBanner(liveBanner, currentResult);
                    if (mainStatusConnected && mainStatus) {
                        dismissUpdateToast(dismissedUpdateCommit);
                        (0, theme_and_dom_1.setStatus)(mainStatus, msg);
                    }
                    else {
                        updateToastTerminalState('up-to-date', currentResult, msg);
                    }
                    return;
                }
                clearCachedUpdateCheckPrefs();
                if (outcome.mode === 'desktop-staged') {
                    const msg = (0, types_1.nonBlankText)(outcome.message) || (0, i18n_1.message)('updates.desktopStaged');
                    updateState.phase = 'staged';
                    updateState.statusMessage = msg;
                    if (liveBanner?.isConnected)
                        renderUpdateBanner(liveBanner, result);
                    if (mainStatusConnected && mainStatus) {
                        dismissUpdateToast(dismissedUpdateCommit);
                        (0, theme_and_dom_1.setStatus)(mainStatus, msg);
                    }
                    else {
                        updateToastTerminalState('desktop-staged', result, msg);
                    }
                    return;
                }
                if (outcome.mode === 'standalone-restart') {
                    const msg = (0, types_1.nonBlankText)(outcome.message) || (0, i18n_1.message)('updates.standaloneRestart');
                    updateState.phase = 'restarting';
                    updateState.statusMessage = msg;
                    if (liveBanner?.isConnected)
                        renderUpdateBanner(liveBanner, result);
                    if (mainStatusConnected && mainStatus) {
                        dismissUpdateToast(dismissedUpdateCommit);
                        (0, theme_and_dom_1.setStatus)(mainStatus, msg);
                    }
                    else {
                        updateToastTerminalState('standalone-restart', result, msg);
                    }
                    return;
                }
                const cmd = outcome.updateCommand || fallbackCmd;
                const msg = (0, types_1.nonBlankText)(outcome.message) || (0, i18n_1.message)('updates.builtManualRestart');
                updateState.phase = 'built';
                updateState.statusMessage = msg;
                updateState.manualCommand = cmd;
                if (liveBanner?.isConnected)
                    renderUpdateBanner(liveBanner, result);
                if (mainStatusConnected && mainStatus) {
                    dismissUpdateToast(dismissedUpdateCommit);
                    (0, theme_and_dom_1.setStatus)(mainStatus, msg);
                }
                else {
                    updateToastTerminalState('built', result, msg, cmd);
                }
            }
            catch (error) {
                const msg = (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('updates.updateFailed');
                updateState.phase = 'error';
                updateState.statusMessage = msg;
                updateState.manualCommand = fallbackCmd;
                updateState.manualReason = msg;
                syncUpdateControls();
                syncManualFallbackSlots('show', fallbackCmd, msg);
                const statusTarget = document.getElementById('agy-main-status') ||
                    document.querySelector('#agy-update-toast .agy-toast-status');
                if (statusTarget)
                    (0, theme_and_dom_1.setStatus)(statusTarget, msg, true);
            }
            finally {
                if (updateState.inFlightApply === task) {
                    updateState.inFlightApply = undefined;
                }
                syncUpdateControls();
            }
        })();
        updateState.inFlightApply = task;
        return task;
    }
    function renderUpdateToast(result) {
        if (isBusyUpdatePhase() || updateState.phase === 'built')
            return;
        if (result.upToDate || isCommitSkipped(result)) {
            dismissUpdateToast();
            return;
        }
        const latestLower = shortCommit(result.latestCommit);
        if (latestLower && dismissedUpdateCommit === latestLower)
            return;
        const currentFocus = document.activeElement;
        if (!document.getElementById('agy-update-toast') &&
            currentFocus instanceof HTMLElement &&
            currentFocus !== document.body &&
            !currentFocus.closest('#agy-update-toast')) {
            toastPreviousFocus = currentFocus;
        }
        document.getElementById('agy-update-toast')?.remove();
        (0, theme_and_dom_1.installStyles)();
        const toast = (0, theme_and_dom_1.element)('aside');
        toast.id = 'agy-update-toast';
        toast.setAttribute('role', 'status');
        toast.setAttribute('aria-live', 'polite');
        (0, i18n_1.bindUiAttribute)(toast, 'aria-label', (0, i18n_1.message)('updates.toastAria'));
        (0, i18n_1.protectUiRoot)(toast);
        toast.dataset.entering = 'true';
        toast.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape')
                return;
            if (document.querySelector('#agy-modal-overlay, .agy-modal-overlay'))
                return;
            event.preventDefault();
            event.stopPropagation();
            dismissUpdateToast(updateState.appliedCommit || updateState.result?.latestCommit || result.latestCommit);
        });
        const head = (0, theme_and_dom_1.element)('div', 'agy-toast-head');
        const title = (0, theme_and_dom_1.element)('div', 'agy-toast-title');
        const dot = (0, theme_and_dom_1.element)('span', 'agy-update-dot agy-toast-dot');
        dot.setAttribute('aria-hidden', 'true');
        title.append(dot, (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('updates.toastTitle')), (0, theme_and_dom_1.element)('span', 'agy-update-sha', formatUpdateDiffChip(result)));
        const closeBtn = (0, theme_and_dom_1.element)('button', 'agy-toast-close');
        closeBtn.type = 'button';
        closeBtn.textContent = '×';
        (0, i18n_1.bindUiAttribute)(closeBtn, 'aria-label', (0, i18n_1.message)('updates.toastDismissAria'));
        closeBtn.addEventListener('click', () => dismissUpdateToast(updateState.appliedCommit || updateState.result?.latestCommit || result.latestCommit));
        head.append(title, closeBtn);
        const body = (0, theme_and_dom_1.element)('div', 'agy-toast-body');
        const msg = (0, theme_and_dom_1.element)('p', 'agy-toast-msg', result.latestMessage || (0, i18n_1.message)('updates.toastDefaultMessage'));
        const dateLabel = formatUpdateDate(result.latestDate);
        const aheadPart = typeof result.aheadBy === 'number' && result.aheadBy > 0
            ? (0, i18n_1.message)(result.aheadBy === 1 ? 'updates.aheadCommit' : 'updates.aheadCommits', { count: result.aheadBy })
            : '';
        const metaParts = [
            aheadPart,
            dateLabel,
            `${result.repo || theme_and_dom_1.DEFAULT_UPSTREAM_REPO}@${result.branch || 'main'}`,
        ];
        body.append(msg);
        if (metaParts.some((item) => item !== '')) {
            const metaEl = (0, theme_and_dom_1.element)('div', 'agy-muted');
            appendMetaParts(metaEl, metaParts);
            body.append(metaEl);
        }
        const manualSlot = (0, theme_and_dom_1.element)('div');
        manualSlot.dataset.agyManualSlot = 'true';
        manualSlot.hidden = true;
        const toastStatus = (0, theme_and_dom_1.statusNode)();
        toastStatus.classList.add('agy-toast-status');
        body.append(manualSlot, toastStatus);
        const foot = (0, theme_and_dom_1.element)('div', 'agy-toast-foot');
        let skipBtn;
        if (latestLower) {
            skipBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('updates.skipVersion'), () => skipUpdateVersion(result), undefined, false, 'xs', {
                keepDisabled: () => isApplyActionLocked(),
            });
            skipBtn.classList.add('agy-btn-link');
            skipBtn.dataset.agyUpdateAction = 'skip';
        }
        const rightGroup = (0, theme_and_dom_1.element)('div', 'agy-update-foot-group');
        const notesUrl = result.compareUrl || result.commitUrl || result.repoUrl || DEFAULT_UPSTREAM_REPO_URL;
        const notesBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('updates.releaseNotes'), async () => {
            try {
                (0, types_1.requireSuccess)(await types_1.storageAPI.openUpstreamUrl(notesUrl), (0, i18n_1.message)('updates.releaseNotesError'));
            }
            catch (error) {
                const statusTarget = document.getElementById('agy-main-status') ||
                    toast.querySelector('.agy-toast-status') ||
                    toastStatus;
                (0, theme_and_dom_1.setStatus)(statusTarget, (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('updates.releaseNotesError'), true);
            }
        }, toastStatus, false, 'xs');
        const updateNowBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('updates.updateNow'), () => runApplyUpdateAction(result), toastStatus, false, 'xs', {
            keepDisabled: () => isApplyActionLocked(),
        });
        updateNowBtn.classList.add('agy-btn-contrast');
        updateNowBtn.dataset.agyUpdateAction = 'apply';
        if (result.canAutoUpdate === false && result.autoUpdateReason) {
            (0, theme_and_dom_1.attachTooltip)(updateNowBtn, (0, i18n_1.message)('updates.manualCommandTooltip', { reason: result.autoUpdateReason }));
        }
        else {
            (0, theme_and_dom_1.attachTooltip)(updateNowBtn, (0, i18n_1.message)('updates.autoApplyToastTooltip'));
        }
        rightGroup.append(notesBtn, updateNowBtn);
        foot.append(skipBtn || (0, theme_and_dom_1.element)('span'), rightGroup);
        toast.append(head, body, foot);
        document.body.append(toast);
        if (manualSlotsExpanded && updateState.manualCommand) {
            syncManualFallbackSlots('show', updateState.manualCommand, updateState.manualReason);
        }
        syncUpdateControls();
        if (typeof window.requestAnimationFrame === 'function') {
            window.requestAnimationFrame(() => {
                if (toast.isConnected)
                    delete toast.dataset.entering;
            });
        }
        else {
            delete toast.dataset.entering;
        }
    }
    function renderUpdateBanner(banner, result) {
        if (result.currentVersion) {
            const titleHost = banner
                .closest('.agy-update-card')
                ?.querySelector('.agy-update-row .agy-row-title');
            if (titleHost) {
                let verTag = titleHost.querySelector('#agy-update-current-version');
                if (!verTag) {
                    verTag = (0, theme_and_dom_1.element)('span', 'agy-update-sha', `v${result.currentVersion}`);
                    verTag.id = 'agy-update-current-version';
                    titleHost.append(verTag);
                }
                else {
                    verTag.textContent = `v${result.currentVersion}`;
                }
            }
        }
        banner.replaceChildren();
        const terminalPhase = updateState.phase === 'staged' || updateState.phase === 'restarting' || updateState.phase === 'built'
            ? updateState.phase
            : null;
        const skipped = !terminalPhase && isCommitSkipped(result);
        banner.dataset.state = terminalPhase || (result.upToDate ? 'current' : skipped ? 'skipped' : 'available');
        const body = (0, theme_and_dom_1.element)('div', 'agy-update-body');
        const head = (0, theme_and_dom_1.element)('div', 'agy-update-head');
        const summary = (0, theme_and_dom_1.element)('div', 'agy-update-summary');
        const dot = (0, theme_and_dom_1.element)('span', 'agy-update-dot');
        dot.setAttribute('aria-hidden', 'true');
        const statusLabel = terminalPhase === 'staged'
            ? (0, i18n_1.message)('updates.statusStaged')
            : terminalPhase === 'restarting'
                ? (0, i18n_1.message)('updates.statusRestarting')
                : terminalPhase === 'built'
                    ? (0, i18n_1.message)('updates.statusBuilt')
                    : result.upToDate
                        ? (0, i18n_1.message)('updates.statusUpToDate')
                        : skipped
                            ? (0, i18n_1.message)('updates.statusSkipped')
                            : (0, i18n_1.message)('updates.statusAvailable');
        summary.append(dot, (0, theme_and_dom_1.element)('span', 'agy-update-label', statusLabel), (0, theme_and_dom_1.element)('span', 'agy-update-sha', formatUpdateDiffChip(result)));
        const repoRef = `${result.repo || theme_and_dom_1.DEFAULT_UPSTREAM_REPO}@${result.branch || 'main'}`;
        const dateLabel = formatUpdateDate(result.latestDate);
        const aheadPart = !terminalPhase && !result.upToDate && typeof result.aheadBy === 'number' && result.aheadBy > 0
            ? (0, i18n_1.message)(result.aheadBy === 1 ? 'updates.aheadCommit' : 'updates.aheadCommits', { count: result.aheadBy })
            : '';
        const rightMetaEl = (0, theme_and_dom_1.element)('span', 'agy-muted');
        appendMetaParts(rightMetaEl, [aheadPart, dateLabel, repoRef]);
        head.append(summary, rightMetaEl);
        body.append(head);
        if (terminalPhase) {
            const terminalMsg = updateState.statusMessage ||
                (terminalPhase === 'staged'
                    ? (0, i18n_1.message)('updates.desktopStaged')
                    : terminalPhase === 'restarting'
                        ? (0, i18n_1.message)('updates.standaloneRestart')
                        : (0, i18n_1.message)('updates.builtBannerMsg'));
            body.append((0, theme_and_dom_1.element)('p', 'agy-update-msg', terminalMsg));
            if (terminalPhase === 'restarting') {
                body.append((0, theme_and_dom_1.element)('div', 'agy-muted', (0, i18n_1.message)('updates.standaloneReloadNote')));
            }
            if (terminalPhase === 'built') {
                const manualSlot = (0, theme_and_dom_1.element)('div');
                manualSlot.dataset.agyManualSlot = 'true';
                manualSlot.append(buildManualCommandRow(updateState.manualCommand || result.updateCommand || theme_and_dom_1.DEFAULT_UPDATE_CMD, undefined, () => document.getElementById('agy-main-status') || undefined));
                body.append(manualSlot);
            }
            const foot = (0, theme_and_dom_1.element)('div', 'agy-update-foot');
            const leftHint = terminalPhase === 'staged'
                ? (0, i18n_1.message)('updates.hintStaged')
                : terminalPhase === 'restarting'
                    ? (0, i18n_1.message)('updates.hintRestarting')
                    : (0, i18n_1.message)('updates.hintBuilt');
            const stateBtn = (0, theme_and_dom_1.button)(terminalPhase === 'built' ? (0, i18n_1.message)('updates.built') : (0, i18n_1.message)('updates.restarting'), () => { }, undefined, false, 'xs', {
                keepDisabled: () => isApplyActionLocked(),
            });
            stateBtn.classList.add('agy-btn-contrast');
            stateBtn.dataset.agyUpdateAction = 'apply';
            foot.append((0, theme_and_dom_1.element)('span', 'agy-muted', leftHint), stateBtn);
            banner.append(body, foot);
            syncUpdateControls();
            return;
        }
        const hasInlineNotes = Boolean(result.latestNotes || (Array.isArray(result.commits) && result.commits.length > 0));
        const notesDrawer = (0, theme_and_dom_1.element)('div', 'agy-update-notes');
        notesDrawer.hidden = true;
        const manualSlot = (0, theme_and_dom_1.element)('div');
        manualSlot.dataset.agyManualSlot = 'true';
        manualSlot.hidden = true;
        if (!result.upToDate) {
            if (result.latestMessage) {
                body.append((0, theme_and_dom_1.element)('p', 'agy-update-msg', result.latestMessage));
            }
            if (hasInlineNotes) {
                if (typeof result.latestNotes === 'string' && result.latestNotes.trim()) {
                    notesDrawer.append((0, theme_and_dom_1.element)('div', 'agy-muted agy-update-notes-body', result.latestNotes));
                }
                if (Array.isArray(result.commits) && result.commits.length > 0) {
                    for (const commit of result.commits) {
                        if (!commit || typeof commit.sha !== 'string' || typeof commit.message !== 'string')
                            continue;
                        const row = (0, theme_and_dom_1.element)('div', 'agy-update-commit');
                        row.append((0, theme_and_dom_1.element)('span', 'agy-update-commit-sha', commit.sha), (0, theme_and_dom_1.element)('span', '', commit.message));
                        notesDrawer.append(row);
                    }
                }
                body.append(notesDrawer);
            }
            body.append(manualSlot);
        }
        const getMainStatus = () => document.getElementById('agy-main-status') || undefined;
        const foot = (0, theme_and_dom_1.element)('div', 'agy-update-foot');
        const leftGroup = (0, theme_and_dom_1.element)('div', 'agy-update-foot-group');
        const rightGroup = (0, theme_and_dom_1.element)('div', 'agy-update-foot-group');
        const compareUrl = result.compareUrl;
        const repoLink = result.repoUrl || DEFAULT_UPSTREAM_REPO_URL;
        if (result.upToDate) {
            leftGroup.append((0, theme_and_dom_1.element)('span', 'agy-muted', result.latestMessage || (0, i18n_1.message)('updates.syncedWith', { repo: repoRef })));
            rightGroup.append((0, theme_and_dom_1.button)((0, i18n_1.message)('updates.openRepo'), async () => {
                (0, types_1.requireSuccess)(await types_1.storageAPI.openUpstreamUrl(repoLink));
            }, getMainStatus(), false, 'xs'));
        }
        else {
            const hasSkipTarget = Boolean(shortCommit(result.latestCommit));
            if (hasSkipTarget) {
                const skipBtn = (0, theme_and_dom_1.button)(skipped ? (0, i18n_1.message)('updates.unskip') : (0, i18n_1.message)('updates.skipVersion'), () => (skipped ? unskipUpdateVersion(result) : skipUpdateVersion(result)), undefined, false, 'xs', { keepDisabled: () => isApplyActionLocked() });
                skipBtn.classList.add('agy-btn-link');
                skipBtn.dataset.agyUpdateAction = 'skip';
                leftGroup.append(skipBtn);
            }
            if (hasInlineNotes) {
                const notesToggle = (0, theme_and_dom_1.button)((0, i18n_1.message)('updates.releaseNotes'), () => {
                    notesDrawer.hidden = !notesDrawer.hidden;
                    notesToggle.setAttribute('aria-expanded', String(!notesDrawer.hidden));
                }, undefined, false, 'xs');
                notesToggle.classList.add('agy-btn-link');
                notesToggle.setAttribute('aria-expanded', 'false');
                leftGroup.append(notesToggle);
            }
            else if (result.commitUrl) {
                const notesLink = (0, theme_and_dom_1.button)((0, i18n_1.message)('updates.releaseNotes'), async () => {
                    (0, types_1.requireSuccess)(await types_1.storageAPI.openUpstreamUrl(result.commitUrl || repoLink));
                }, getMainStatus(), false, 'xs');
                notesLink.classList.add('agy-btn-link');
                leftGroup.append(notesLink);
            }
            if (compareUrl) {
                rightGroup.append((0, theme_and_dom_1.button)((0, i18n_1.message)('updates.viewChanges'), async () => {
                    (0, types_1.requireSuccess)(await types_1.storageAPI.openUpstreamUrl(compareUrl));
                }, getMainStatus(), false, 'xs'));
            }
            const updateBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('updates.updateNow'), () => runApplyUpdateAction(result), getMainStatus(), false, 'xs', {
                keepDisabled: () => isApplyActionLocked(),
            });
            updateBtn.classList.add('agy-btn-contrast');
            updateBtn.dataset.agyUpdateAction = 'apply';
            if (result.canAutoUpdate === false && result.autoUpdateReason) {
                (0, theme_and_dom_1.attachTooltip)(updateBtn, (0, i18n_1.message)('updates.manualCommandTooltip', { reason: result.autoUpdateReason }));
            }
            else {
                (0, theme_and_dom_1.attachTooltip)(updateBtn, (0, i18n_1.message)('updates.autoApplyBannerTooltip'));
            }
            rightGroup.append(updateBtn);
        }
        foot.append(leftGroup, rightGroup);
        banner.append(body, foot);
        if (!result.upToDate && manualSlotsExpanded && updateState.manualCommand) {
            manualSlot.replaceChildren(buildManualCommandRow(updateState.manualCommand, updateState.manualReason, getMainStatus));
            manualSlot.hidden = false;
        }
        syncUpdateControls();
    }
    function renderUpdateError(banner, errorText) {
        banner.replaceChildren();
        banner.dataset.state = 'error';
        const body = (0, theme_and_dom_1.element)('div', 'agy-update-body');
        const summary = (0, theme_and_dom_1.element)('div', 'agy-update-summary');
        const dot = (0, theme_and_dom_1.element)('span', 'agy-update-dot');
        dot.setAttribute('aria-hidden', 'true');
        summary.append(dot, (0, theme_and_dom_1.element)('span', 'agy-update-label', errorText));
        body.append(summary);
        banner.append(body);
    }
    async function checkUpstreamUpdate(manual) {
        if (isBusyUpdatePhase())
            return;
        if (manual)
            activeCheckManual = true;
        if (updateState.inFlightCheck) {
            if (manual) {
                if (!isBusyUpdatePhase())
                    updateState.phase = 'checking';
                syncUpdateControls();
            }
            return updateState.inFlightCheck;
        }
        activeCheckManual = manual;
        const seq = ++updateState.checkSeq;
        if (manual) {
            updateState.phase = 'checking';
            syncUpdateControls();
        }
        const task = (async () => {
            try {
                const result = await types_1.storageAPI.checkUpstreamUpdate();
                if (seq !== updateState.checkSeq || isBusyUpdatePhase())
                    return;
                if (!result?.success) {
                    if (activeCheckManual) {
                        const msg = (0, types_1.nonBlankText)(result?.error) || (0, i18n_1.message)('updates.checkError');
                        updateState.phase = 'error';
                        updateState.statusMessage = msg;
                        const liveBanner = document.getElementById('agy-update-status');
                        if (liveBanner?.isConnected)
                            renderUpdateError(liveBanner, msg);
                    }
                    return;
                }
                updateState.result = result;
                updateState.statusMessage = undefined;
                updateState.manualCommand = undefined;
                updateState.manualReason = undefined;
                manualSlotsExpanded = false;
                updateState.phase = result.upToDate ? 'up-to-date' : 'idle';
                (0, theme_and_dom_1.writeUiPrefs)({ ...(0, theme_and_dom_1.readUiPrefs)(), lastUpdateCheckAt: Date.now(), lastUpdateResult: result });
                const liveBanner = document.getElementById('agy-update-status');
                if (liveBanner?.isConnected)
                    renderUpdateBanner(liveBanner, result);
                if (!result.upToDate && !isCommitSkipped(result)) {
                    if (activeCheckManual)
                        dismissedUpdateCommit = undefined;
                    renderUpdateToast(result);
                }
                else {
                    dismissUpdateToast();
                }
            }
            catch (error) {
                if (seq !== updateState.checkSeq || isBusyUpdatePhase())
                    return;
                if (activeCheckManual) {
                    const msg = (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('updates.checkError');
                    updateState.phase = 'error';
                    updateState.statusMessage = msg;
                    const liveBanner = document.getElementById('agy-update-status');
                    if (liveBanner?.isConnected)
                        renderUpdateError(liveBanner, msg);
                }
            }
            finally {
                if (updateState.inFlightCheck === task) {
                    updateState.inFlightCheck = undefined;
                    activeCheckManual = false;
                }
                if (updateState.phase === 'checking' && seq === updateState.checkSeq) {
                    updateState.phase = updateState.result ? (updateState.result.upToDate ? 'up-to-date' : 'idle') : 'idle';
                }
                syncUpdateControls();
            }
        })();
        updateState.inFlightCheck = task;
        return task;
    }
    function scheduleAutoUpdateCheck(updateBanner) {
        if (autoUpdateTimer !== undefined) {
            clearTimeout(autoUpdateTimer);
            autoUpdateTimer = undefined;
        }
        if (isApplyActionLocked())
            return;
        const prefs = (0, theme_and_dom_1.readUiPrefs)();
        if (prefs.autoCheckUpdates !== true)
            return;
        const now = Date.now();
        if (prefs.lastUpdateResult && prefs.lastUpdateCheckAt && now - prefs.lastUpdateCheckAt < AUTO_UPDATE_TTL_MS) {
            if (updateState.phase === 'idle' || updateState.phase === 'up-to-date') {
                updateState.result = prefs.lastUpdateResult;
            }
            if (updateBanner.isConnected)
                renderUpdateBanner(updateBanner, prefs.lastUpdateResult);
            if (!prefs.lastUpdateResult.upToDate && !isCommitSkipped(prefs.lastUpdateResult)) {
                renderUpdateToast(prefs.lastUpdateResult);
            }
            return;
        }
        autoUpdateTimer = setTimeout(() => {
            autoUpdateTimer = undefined;
            if (!document.getElementById('agy-update-status')?.isConnected || (0, theme_and_dom_1.readUiPrefs)().autoCheckUpdates !== true) {
                return;
            }
            void checkUpstreamUpdate(false);
        }, AUTO_UPDATE_DELAY_MS);
    }
    function renderApplyNotice() {
        const notice = document.getElementById('agy-apply-notice');
        if (!notice)
            return;
        const pending = state.pendingApplyNotice;
        if (!pending) {
            notice.hidden = true;
            delete notice.dataset.scope;
            notice.replaceChildren();
            return;
        }
        const section = document.getElementById('agy-custom-models-section');
        const mount = section?.parentElement || findSettingsMount();
        const isStandalone = Boolean(document.getElementById('connection-status')) || !mount || !(0, theme_and_dom_1.findRefreshButton)(mount);
        notice.dataset.scope = pending.scope;
        notice.hidden = false;
        const copy = (0, theme_and_dom_1.element)('div', 'agy-apply-notice-copy');
        const dot = (0, theme_and_dom_1.element)('span', 'agy-apply-notice-dot');
        dot.setAttribute('aria-hidden', 'true');
        const title = (0, theme_and_dom_1.element)('span', 'agy-apply-notice-title', APPLY_NOTICE_TITLE[pending.scope]);
        let guidance;
        if (pending.scope === 'restart-required') {
            guidance = isStandalone
                ? (0, i18n_1.message)('settings.applyGuidanceRestartStandalone')
                : (0, i18n_1.message)('settings.applyGuidanceRestartDesktop');
        }
        else if (pending.scope === 'new-session') {
            guidance = isStandalone
                ? (0, i18n_1.message)('settings.applyGuidanceSessionStandalone')
                : (0, i18n_1.message)('settings.applyGuidanceSessionDesktop');
        }
        else {
            guidance = (0, i18n_1.message)('settings.applyGuidanceNextRequest');
        }
        const reasonText = pending.reasonMessage ?? (pending.reason || undefined);
        const detailMsg = reasonText
            ? (0, i18n_1.message)('settings.applyDetailWithReason', { reason: reasonText, guidance })
            : guidance;
        copy.append(dot, title, (0, theme_and_dom_1.element)('span', 'agy-muted', detailMsg));
        const actions = (0, theme_and_dom_1.element)('div', 'agy-apply-notice-actions');
        const dismissBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('settings.dismiss'), () => {
            state.pendingApplyNotice = undefined;
            renderApplyNotice();
        }, undefined, false, 'xs', { bypassBusyGuard: true });
        dismissBtn.classList.add('agy-btn-link');
        const restartActionBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('settings.restartEllipsis'), () => requestRestart(), undefined, false, 'xs');
        actions.append(dismissBtn, restartActionBtn);
        notice.replaceChildren(copy, actions);
    }
    function notifyConfigChange(scope, reason) {
        const current = state.pendingApplyNotice;
        if (current && APPLY_SCOPE_RANK[current.scope] > APPLY_SCOPE_RANK[scope]) {
            return;
        }
        const formatted = (0, i18n_1.formatUiMessage)(reason).trim();
        state.pendingApplyNotice =
            typeof reason === 'string' ? { scope, reason: formatted } : { scope, reason: formatted, reasonMessage: reason };
        renderApplyNotice();
    }
    function requestRestart() {
        const mainStatus = document.getElementById('agy-main-status');
        if (updateState.phase === 'applying') {
            if (mainStatus) {
                (0, theme_and_dom_1.setStatus)(mainStatus, (0, i18n_1.message)('settings.restartBlockedUpdating'), true);
            }
            return;
        }
        if (restartPhase !== 'idle')
            return;
        const isStandalone = Boolean(document.getElementById('connection-status'));
        (0, theme_and_dom_1.openConfirmModal)(state, {
            title: (0, i18n_1.message)('settings.confirmRestartTitle'),
            message: (0, i18n_1.message)('settings.confirmRestartMessage'),
            detail: isStandalone
                ? (0, i18n_1.message)('settings.confirmRestartDetailStandalone')
                : (0, i18n_1.message)('settings.confirmRestartDetailDesktop'),
            confirmLabel: (0, i18n_1.message)('settings.restartNow'),
            cancelLabel: (0, i18n_1.message)('common.cancel'),
            tone: 'danger',
            onConfirm: async (modalStatus, close) => {
                if (updateState.phase === 'applying') {
                    (0, theme_and_dom_1.setStatus)(modalStatus, (0, i18n_1.message)('settings.restartBlockedUpdating'), true);
                    return;
                }
                restartPhase = 'restarting';
                syncRestartButton();
                try {
                    const result = (0, types_1.requireSuccess)(await types_1.storageAPI.restartRuntime(), (0, i18n_1.message)('settings.restartError'));
                    state.pendingApplyNotice = undefined;
                    renderApplyNotice();
                    close();
                    const liveStatus = document.getElementById('agy-main-status');
                    if (liveStatus)
                        (0, theme_and_dom_1.setStatus)(liveStatus, (0, types_1.nonBlankText)(result.message) || (0, i18n_1.message)('settings.runtimeReloaded'));
                    if (result.mode === 'app-relaunch') {
                        restartPhase = 'relaunching';
                        syncRestartButton();
                    }
                    else {
                        restartPhase = 'idle';
                        syncRestartButton();
                        await state.onModelsChanged();
                    }
                }
                catch (error) {
                    restartPhase = 'idle';
                    syncRestartButton();
                    (0, theme_and_dom_1.setStatus)(modalStatus, (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('settings.restartError'), true);
                }
            },
        });
    }
    function isByokGeminiKeyActive() {
        const settingsRoot = findSettingsRoot();
        if (!settingsRoot)
            return false;
        const badges = settingsRoot.querySelectorAll('[data-testid="api-keys-section"] [data-testid="api-keys-status-badge"]');
        for (const badge of Array.from(badges)) {
            if ((0, host_dom_labels_1.isHostByokBadgeActive)(badge.textContent)) {
                return true;
            }
        }
        return false;
    }
    function syncByokNotice() {
        const notice = document.getElementById('agy-byok-notice');
        if (!notice)
            return;
        if (!isByokGeminiKeyActive()) {
            if (notice.hidden && notice.childElementCount === 0 && !notice.dataset.state)
                return;
            notice.hidden = true;
            delete notice.dataset.state;
            notice.replaceChildren();
            return;
        }
        notice.dataset.state = 'active';
        notice.hidden = false;
        if (notice.childElementCount > 0)
            return;
        const copy = (0, theme_and_dom_1.element)('div', 'agy-apply-notice-copy');
        const dot = (0, theme_and_dom_1.element)('span', 'agy-apply-notice-dot');
        dot.setAttribute('aria-hidden', 'true');
        const title = (0, theme_and_dom_1.element)('span', 'agy-apply-notice-title', (0, i18n_1.message)('settings.byokTitle'));
        const detail = (0, theme_and_dom_1.element)('span', 'agy-muted', (0, i18n_1.message)('settings.byokDetail'));
        copy.append(dot, title, detail);
        notice.replaceChildren(copy);
    }
    function injectCustomModelsSection() {
        const mount = findSettingsMount();
        const existing = document.getElementById('agy-custom-models-section');
        if (existing && mount && existing.parentElement === mount) {
            syncByokNotice();
            return;
        }
        existing?.remove();
        if (!mount)
            return;
        (0, theme_and_dom_1.installStyles)();
        const uiPrefs = (0, theme_and_dom_1.readUiPrefs)();
        const section = (0, theme_and_dom_1.element)('section');
        section.id = 'agy-custom-models-section';
        (0, i18n_1.bindUiAttribute)(section, 'aria-label', (0, i18n_1.message)('settings.sectionAria'));
        (0, i18n_1.protectUiRoot)(section);
        section.dataset.configOpen = String(uiPrefs.showConfig);
        const byokNotice = (0, theme_and_dom_1.element)('div', 'agy-apply-notice agy-byok-notice');
        byokNotice.id = 'agy-byok-notice';
        byokNotice.setAttribute('role', 'status');
        byokNotice.setAttribute('aria-live', 'polite');
        byokNotice.hidden = true;
        const applyNotice = (0, theme_and_dom_1.element)('div', 'agy-apply-notice');
        applyNotice.id = 'agy-apply-notice';
        applyNotice.setAttribute('role', 'status');
        applyNotice.setAttribute('aria-live', 'polite');
        applyNotice.hidden = true;
        const status = (0, theme_and_dom_1.statusNode)();
        status.id = 'agy-main-status';
        const header = (0, theme_and_dom_1.element)('div', 'agy-toolbar');
        const restartBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('settings.restart'), () => requestRestart(), status, false, 'sm', {
            keepDisabled: () => restartPhase !== 'idle',
        });
        restartBtn.id = 'agy-restart-runtime';
        (0, theme_and_dom_1.attachTooltip)(restartBtn, (0, i18n_1.message)('settings.restartTooltip'));
        const addModel = (0, theme_and_dom_1.button)((0, i18n_1.message)('settings.addModel'), () => state.onOpenModelModal(), undefined, true);
        addModel.id = 'agy-add-model';
        (0, theme_and_dom_1.attachTooltip)(addModel, (0, i18n_1.message)('settings.addModelTooltip'));
        const headerActions = (0, theme_and_dom_1.element)('div', 'agy-actions');
        headerActions.append(restartBtn, addModel);
        header.append((0, theme_and_dom_1.element)('h2', '', (0, i18n_1.message)('settings.title')), headerActions);
        const sectionHeader = (0, theme_and_dom_1.element)('div', 'agy-section-header');
        sectionHeader.append(header, (0, theme_and_dom_1.element)('p', 'agy-section-subtitle', (0, i18n_1.message)('settings.subtitle')));
        const controlsCard = (0, theme_and_dom_1.element)('div', 'agy-card agy-controls-card');
        controlsCard.id = 'agy-controls-card';
        const configSwitch = (0, theme_and_dom_1.nativeSwitchRow)('agy-toggle-config', (0, i18n_1.message)('settings.configToolsLabel'), (0, i18n_1.message)('settings.configToolsDesc'), uiPrefs.showConfig, (next) => {
            const updated = { ...(0, theme_and_dom_1.readUiPrefs)(), showConfig: next };
            (0, theme_and_dom_1.writeUiPrefs)(updated);
            (0, theme_and_dom_1.syncConfigToolsVisibility)(section, next);
        });
        const disabledSwitch = (0, theme_and_dom_1.nativeSwitchRow)('agy-toggle-disabled', (0, i18n_1.message)('settings.showDisabledLabel'), (0, i18n_1.message)('settings.showDisabledDesc'), uiPrefs.showDisabled, (next) => {
            const updated = { ...(0, theme_and_dom_1.readUiPrefs)(), showDisabled: next };
            (0, theme_and_dom_1.writeUiPrefs)(updated);
            void state.onRenderCustomModelsList();
        });
        const langRow = (0, theme_and_dom_1.element)('div', 'agy-control-row agy-span-all');
        langRow.id = 'agy-ui-language-row';
        const langCopy = (0, theme_and_dom_1.element)('label', 'agy-control-copy');
        langCopy.htmlFor = 'agy-ui-language';
        const langLabel = (0, theme_and_dom_1.element)('span', 'agy-control-label', (0, i18n_1.message)('settings.languageLabel'));
        langLabel.id = 'agy-ui-language-label';
        const langDesc = (0, theme_and_dom_1.element)('span', 'agy-muted agy-control-desc', (0, i18n_1.message)('settings.languageDesc'));
        langDesc.id = 'agy-ui-language-desc';
        langCopy.append(langLabel, langDesc);
        const langSelect = (0, theme_and_dom_1.element)('select', 'no-focus-ring');
        langSelect.id = 'agy-ui-language';
        langSelect.dataset.agyBypassBusy = 'true';
        langSelect.setAttribute('aria-labelledby', langLabel.id);
        langSelect.setAttribute('aria-describedby', langDesc.id);
        const langChoices = [
            ['auto', (0, i18n_1.message)('settings.languageAuto')],
            ['vi', 'Tiếng Việt'],
            ['en', 'English'],
        ];
        for (const [optVal, optLabel] of langChoices) {
            const option = (0, theme_and_dom_1.element)('option', '', optLabel);
            option.value = optVal;
            langSelect.append(option);
        }
        langSelect.value = (0, i18n_1.getUiLanguagePreference)();
        langSelect.addEventListener('change', () => {
            const nextLang = (0, i18n_1.normalizeUiLanguage)(langSelect.value);
            langSelect.value = nextLang;
            (0, theme_and_dom_1.writeUiPrefs)({ ...(0, theme_and_dom_1.readUiPrefs)(), language: nextLang });
            (0, i18n_1.setUiLanguagePreference)(nextLang);
        });
        langRow.append(langCopy, langSelect);
        controlsCard.append(configSwitch.row, disabledSwitch.row, langRow);
        const updateBanner = (0, theme_and_dom_1.element)('div', 'agy-update-banner');
        updateBanner.id = 'agy-update-status';
        updateBanner.setAttribute('role', 'status');
        updateBanner.setAttribute('aria-live', 'polite');
        const checkUpdateBtn = (0, theme_and_dom_1.button)((0, i18n_1.message)('updates.check'), () => checkUpstreamUpdate(true), undefined, false, 'sm', {
            keepDisabled: () => updateState.phase === 'checking' || isBusyUpdatePhase(),
        });
        checkUpdateBtn.id = 'agy-check-update';
        (0, theme_and_dom_1.attachTooltip)(checkUpdateBtn, (0, i18n_1.message)('updates.checkTooltip'));
        const autoCheckLabel = (0, theme_and_dom_1.element)('label', 'agy-update-auto');
        const autoCheckInput = (0, theme_and_dom_1.element)('input', 'no-focus-ring');
        autoCheckInput.id = 'agy-toggle-auto-update';
        autoCheckInput.type = 'checkbox';
        autoCheckInput.checked = uiPrefs.autoCheckUpdates === true;
        autoCheckInput.addEventListener('change', () => {
            const next = autoCheckInput.checked;
            (0, theme_and_dom_1.writeUiPrefs)({ ...(0, theme_and_dom_1.readUiPrefs)(), autoCheckUpdates: next });
            if (next)
                scheduleAutoUpdateCheck(updateBanner);
            else if (autoUpdateTimer !== undefined) {
                clearTimeout(autoUpdateTimer);
                autoUpdateTimer = undefined;
            }
        });
        autoCheckLabel.append(autoCheckInput, (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('updates.autoCheck')));
        (0, theme_and_dom_1.attachTooltip)(autoCheckLabel, (0, i18n_1.message)('updates.autoCheckTooltip'));
        const updateCard = (0, theme_and_dom_1.element)('div', 'agy-card agy-update-card');
        const updateRow = (0, theme_and_dom_1.element)('div', 'agy-row agy-update-row');
        const updateInfo = (0, theme_and_dom_1.element)('div', 'agy-row-info');
        const updateTitle = (0, theme_and_dom_1.element)('div', 'agy-row-title');
        updateTitle.append((0, theme_and_dom_1.element)('span', 'agy-row-name', 'CustGrav'));
        const headerVersion = updateState.result?.currentVersion || uiPrefs.lastUpdateResult?.currentVersion;
        if (headerVersion) {
            const verTag = (0, theme_and_dom_1.element)('span', 'agy-update-sha', `v${headerVersion}`);
            verTag.id = 'agy-update-current-version';
            updateTitle.append(verTag);
        }
        updateInfo.append(updateTitle, (0, theme_and_dom_1.element)('div', 'agy-row-id', `${theme_and_dom_1.DEFAULT_UPSTREAM_REPO} · main`));
        const updateActions = (0, theme_and_dom_1.element)('div', 'agy-actions');
        updateActions.append(autoCheckLabel, checkUpdateBtn);
        updateRow.append(updateInfo, updateActions);
        updateCard.append(updateRow, updateBanner);
        const actions = (0, theme_and_dom_1.element)('div', 'agy-actions agy-tools-bar');
        actions.append((0, theme_and_dom_1.attachTooltip)((0, theme_and_dom_1.button)((0, i18n_1.message)('settings.discoverLocal'), () => state.onDiscoverLocal(), status, false, 'xs'), (0, i18n_1.message)('settings.discoverLocalTooltip')), (0, theme_and_dom_1.attachTooltip)((0, theme_and_dom_1.button)((0, i18n_1.message)('settings.import'), () => state.onOpenImportExport('import'), undefined, false, 'xs'), (0, i18n_1.message)('settings.importTooltip')), (0, theme_and_dom_1.attachTooltip)((0, theme_and_dom_1.button)((0, i18n_1.message)('settings.export'), () => state.onOpenImportExport('export'), undefined, false, 'xs'), (0, i18n_1.message)('settings.exportTooltip')), (0, theme_and_dom_1.attachTooltip)((0, theme_and_dom_1.button)((0, i18n_1.message)('settings.remoteGateway'), () => state.onOpenGateway(), undefined, false, 'xs'), (0, i18n_1.message)('settings.remoteGatewayTooltip')), (0, theme_and_dom_1.attachTooltip)((0, theme_and_dom_1.button)((0, i18n_1.message)('settings.rolesSwarm'), () => state.onOpenOrchestratorRoles(), undefined, false, 'xs'), (0, i18n_1.message)('settings.rolesSwarmTooltip')), (0, theme_and_dom_1.attachTooltip)((0, theme_and_dom_1.button)((0, i18n_1.message)('settings.diagnostics'), () => state.onOpenDiagnostics(), undefined, false, 'xs'), (0, i18n_1.message)('settings.diagnosticsTooltip')));
        const configPanel = (0, theme_and_dom_1.element)('div');
        configPanel.id = 'agy-config-tools-panel';
        configPanel.hidden = !uiPrefs.showConfig;
        configPanel.append(updateCard, actions);
        const search = (0, theme_and_dom_1.field)(section, (0, i18n_1.message)('settings.searchModels'), 'agy-model-search', state.searchTerm, 'search');
        (0, i18n_1.bindUiAttribute)(search, 'placeholder', (0, i18n_1.message)('settings.searchPlaceholder'));
        search.addEventListener('input', () => {
            state.searchTerm = search.value.trim().toLowerCase();
            void state.onRenderCustomModelsList();
        });
        const content = (0, theme_and_dom_1.element)('div');
        content.id = 'agy-custom-models-content';
        const fleet = (0, theme_and_dom_1.element)('div', 'agy-fleet');
        fleet.id = 'agy-google-account-pool-section';
        (0, i18n_1.bindUiAttribute)(fleet, 'aria-label', (0, i18n_1.message)('fleet.sectionAria'));
        fleet.hidden = true;
        section.prepend(sectionHeader, controlsCard, configPanel);
        section.append(byokNotice, applyNotice, status, fleet, content);
        mount.append(section);
        syncByokNotice();
        renderApplyNotice();
        syncRestartButton();
        if (isApplyActionLocked() || updateState.phase === 'applying') {
            try {
                renderUpdateBanner(updateBanner, updateState.result || { success: true });
            }
            catch {
                updateBanner.replaceChildren();
            }
        }
        else if (updateState.phase === 'error' && updateState.statusMessage && !updateState.manualCommand) {
            renderUpdateError(updateBanner, updateState.statusMessage);
        }
        else if (updateState.result) {
            try {
                renderUpdateBanner(updateBanner, updateState.result);
            }
            catch {
                updateBanner.replaceChildren();
            }
        }
        else if (uiPrefs.lastUpdateResult) {
            updateState.result = uiPrefs.lastUpdateResult;
            try {
                renderUpdateBanner(updateBanner, uiPrefs.lastUpdateResult);
            }
            catch {
                updateBanner.replaceChildren();
            }
        }
        syncUpdateControls();
        scheduleAutoUpdateCheck(updateBanner);
        void state.onRenderCustomModelsList();
    }
    const NATIVE_EFFORT_WORD_RE = /^(?:Minimal|Low|Medium|High|Extra\s+High|Extra|XHigh|Max|Ultra|Off)$/i;
    const ROLE_SUBMENU_LABEL_RE = /^(?:Orchestrator|Executor|Main\s+Agent|Subagent)$/i;
    const ROLE_SUBMENU_PREFIX_RE = /^(?:[Oo]rchestrator|[Ee]xecutor|[Mm]ain\s+[Aa]gent|[Ss]ubagent)(?:\b|[A-Z0-9])/;
    const MAX_ROW_LEAF_DEPTH = 16;
    const HOVER_OPEN_DELAY_MS = 100;
    let pickerSearch;
    const secondaryPickers = new Map();
    let pickerSessionSeq = 0;
    let savingReasoning = false;
    let reasoningSaveSeq = 0;
    let modelsCacheEpoch = 0;
    let inFlightModelsFetch;
    const GATEWAY_SYNC_COOLDOWN_MS = 15000;
    let lastGatewaySyncAttemptAt = 0;
    let inFlightGatewaySync;
    let pageDisposed = false;
    async function maybeSyncGatewayModels() {
        if (pageDisposed || document.hidden)
            return;
        if (inFlightGatewaySync)
            return inFlightGatewaySync;
        const now = Date.now();
        if (lastGatewaySyncAttemptAt > 0 && now - lastGatewaySyncAttemptAt < GATEWAY_SYNC_COOLDOWN_MS)
            return;
        lastGatewaySyncAttemptAt = now;
        const task = (async () => {
            try {
                const result = await types_1.storageAPI.syncGatewayModels({ minIntervalMs: GATEWAY_SYNC_COOLDOWN_MS });
                if (pageDisposed || !result?.changed)
                    return;
                state.customModelsCache.ts = 0;
                modelsCacheEpoch++;
                inFlightModelsFetch = undefined;
                await state.onModelsChanged();
                if (pageDisposed)
                    return;
                const fresh = await getCustomModelsForInjection();
                if (pageDisposed)
                    return;
                syncModelTriggerEffort(fresh);
                broadcastPickerModels(fresh);
                checkModelPickerSearch();
                const summaryParts = [];
                if (result.added > 0)
                    summaryParts.push((0, i18n_1.message)('picker.gatewayAdded', { count: result.added }));
                if (result.updated > 0)
                    summaryParts.push((0, i18n_1.message)('picker.gatewayUpdated', { count: result.updated }));
                if (result.removed > 0)
                    summaryParts.push((0, i18n_1.message)('picker.gatewayRemoved', { count: result.removed }));
                let joinedSummary;
                for (const part of summaryParts) {
                    joinedSummary = joinedSummary ? (0, i18n_1.message)('common.joinComma', { first: joinedSummary, second: part }) : part;
                }
                const summary = joinedSummary
                    ? (0, i18n_1.message)('picker.syncedGatewaySummary', { summary: joinedSummary })
                    : (0, i18n_1.message)('picker.syncedGateway');
                notifyConfigChange('new-session', summary);
            }
            catch {
                /* fail-soft when hub or IPC is unavailable */
            }
        })();
        inFlightGatewaySync = task;
        try {
            await task;
        }
        finally {
            if (inFlightGatewaySync === task) {
                inFlightGatewaySync = undefined;
            }
        }
    }
    function allActivePickers() {
        return [...(pickerSearch ? [pickerSearch] : []), ...secondaryPickers.values()];
    }
    function closeAllReasoningPanels(exceptMenu) {
        if (savingReasoning)
            return;
        for (const controller of allActivePickers()) {
            if (controller.menu !== exceptMenu)
                controller.closePanel(false);
        }
    }
    function broadcastPickerModels(models) {
        for (const controller of allActivePickers()) {
            controller.setModels(models);
        }
    }
    function cleanupAllPickers() {
        savingReasoning = false;
        reasoningSaveSeq++;
        pickerSearch?.cleanup();
        pickerSearch = undefined;
        for (const controller of Array.from(secondaryPickers.values())) {
            controller.cleanup();
        }
        secondaryPickers.clear();
        document.querySelectorAll('.agy-reasoning-panel').forEach((node) => node.remove());
    }
    function currentCachedEnabledModels() {
        return state.customModelsCache.models.length
            ? state.customModelsCache.models.filter((entry) => entry && entry.enabled !== false)
            : (0, theme_and_dom_1.readPickerModelCache)();
    }
    function pickerVisible(menu) {
        if (!menu.isConnected)
            return false;
        for (let node = menu; node; node = node.parentElement) {
            if (node.hidden ||
                node.getAttribute('aria-hidden') === 'true' ||
                node.getAttribute('data-state') === 'closed' ||
                node.hasAttribute('data-closed'))
                return false;
            const style = window.getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden')
                return false;
        }
        return true;
    }
    function legacyModelSlug(model) {
        return ('custom-' +
            String(model.externalModelName || model.name || '')
                .replace(/^models\//, '')
                .replace(/[^a-zA-Z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '')
                .toLowerCase());
    }
    function isIgnoredRowChild(el) {
        return (el.tagName.toLowerCase() === 'svg' ||
            el.classList.contains('agy-custom-model-icon') ||
            el.classList.contains('agy-trigger-effort') ||
            el.classList.contains('agy-reasoning-control') ||
            el.classList.contains('agy-reasoning-panel'));
    }
    function rowLeafLabel(row) {
        const leaves = [];
        const visit = (container, depth) => {
            if (depth > MAX_ROW_LEAF_DEPTH)
                return false;
            let pendingText = '';
            const flushText = () => {
                const trimmed = pendingText.trim();
                pendingText = '';
                if (!trimmed)
                    return true;
                leaves.push(trimmed);
                return leaves.length <= 1;
            };
            for (const child of Array.from(container.childNodes)) {
                if (child.nodeType === Node.TEXT_NODE) {
                    pendingText += child.textContent || '';
                }
                else if (child instanceof Element) {
                    if (isIgnoredRowChild(child))
                        continue;
                    if (!flushText())
                        return false;
                    if (!visit(child, depth + 1))
                        return false;
                }
            }
            return flushText();
        };
        if (!visit(row, 0))
            return null;
        return leaves.length === 1 ? leaves[0] : null;
    }
    function rowNativeIdentifier(row) {
        for (const attr of ['data-model', 'data-model-id', 'data-catalog-id', 'data-item-id', 'data-value']) {
            const value = row.getAttribute(attr)?.trim();
            if (value)
                return value;
        }
        return null;
    }
    function isRowEligibleForReasoning(row, menu) {
        if (row.closest('.agy-model-search-box, .agy-reasoning-control, .agy-reasoning-panel'))
            return false;
        if (!(0, theme_and_dom_1.isOwnedByMenu)(row, menu))
            return false;
        if (row.getAttribute('aria-disabled') === 'true' ||
            row.hasAttribute('disabled') ||
            row.disabled ||
            row.getAttribute('data-disabled') === '' ||
            row.getAttribute('data-disabled') === 'true') {
            return false;
        }
        const hasPopup = row.getAttribute('aria-haspopup');
        if ((hasPopup && hasPopup !== 'false') || row.hasAttribute('aria-expanded'))
            return false;
        return !(0, host_dom_labels_1.matchesHostLabel)('viewUsage', (0, theme_and_dom_1.rowOriginalText)(row));
    }
    function buildUniqueCustomIdMap(enabledModels) {
        const idCandidates = new Map();
        const addIdCandidate = (key, entry) => {
            if (typeof key !== 'string' || !key.trim())
                return;
            const trimmed = key.trim();
            const list = idCandidates.get(trimmed) || [];
            if (!list.includes(entry))
                list.push(entry);
            idCandidates.set(trimmed, list);
        };
        for (const entry of enabledModels) {
            addIdCandidate(entry.name, entry);
            addIdCandidate(entry.nativeCatalogId, entry);
            addIdCandidate(entry.nativeModelId, entry);
            addIdCandidate(legacyModelSlug(entry), entry);
        }
        const uniqueById = new Map();
        for (const [id, list] of idCandidates) {
            if (list.length === 1)
                uniqueById.set(id, list[0]);
        }
        return uniqueById;
    }
    function parseNumberedDisambig(label, baseLabel, shortName) {
        const prefix = `${baseLabel} (${shortName} #`;
        if (!label.startsWith(prefix) || !label.endsWith(')'))
            return null;
        const raw = label.slice(prefix.length, -1);
        if (!/^[1-9]\d*$/.test(raw))
            return null;
        const index = Number(raw);
        return Number.isSafeInteger(index) && index >= 2 ? index : null;
    }
    function matchUniqueNumberedDisambig(label, enabledModels) {
        if (!label || state.knownNativeLabels.has(label))
            return undefined;
        let found;
        for (const entry of enabledModels) {
            if (state.ambiguousCustomModels.has(entry.name))
                continue;
            const baseLabel = String(entry.displayName || entry.name).trim();
            const shortName = String(entry.name).replace(/^models\//, '');
            const confirmed = (typeof entry.catalogDisplayName === 'string' && entry.catalogDisplayName.trim()) ||
                state.customCatalogLabels.get(entry.name);
            if (!confirmed || confirmed !== label)
                continue;
            if (parseNumberedDisambig(label, baseLabel, shortName) !== null) {
                if (found)
                    return undefined;
                found = entry;
            }
        }
        return found;
    }
    function matchPickerRows(rows, enabledModels, menu, options = {}) {
        const readOnly = options.readOnly === true;
        const includeNonReasoning = options.includeNonReasoning === true;
        const uniqueById = buildUniqueCustomIdMap(enabledModels);
        let learnedNativeLabel = false;
        let learnedCatalogLabel = false;
        const recordNativeLabel = (label) => {
            if (readOnly)
                return;
            const clean = label?.trim();
            if (clean && !state.knownNativeLabels.has(clean)) {
                state.knownNativeLabels.add(clean);
                learnedNativeLabel = true;
            }
        };
        const recordCatalogLabel = (modelName, label) => {
            if (readOnly)
                return;
            if (state.customCatalogLabels.get(modelName) !== label) {
                state.customCatalogLabels.set(modelName, label);
                learnedCatalogLabel = true;
            }
        };
        for (const row of rows) {
            if (row.closest('.agy-model-search-box, .agy-reasoning-control, .agy-reasoning-panel'))
                continue;
            if (!(0, theme_and_dom_1.isOwnedByMenu)(row, menu))
                continue;
            const effortGroup = row.querySelector('[data-testid="model-selector-effort-group"]');
            if (effortGroup) {
                recordNativeLabel(effortGroup.textContent);
                continue;
            }
            const hasPopup = row.getAttribute('aria-haspopup');
            if (hasPopup && hasPopup !== 'false') {
                const label = rowLeafLabel(row);
                if (label && !(0, host_dom_labels_1.matchesHostLabel)('viewUsage', label))
                    recordNativeLabel(label);
            }
        }
        const baseLabelCounts = new Map();
        const disambigCounts = new Map();
        for (const entry of enabledModels) {
            const baseLabel = String(entry.displayName || entry.name).trim();
            if (baseLabel)
                baseLabelCounts.set(baseLabel, (baseLabelCounts.get(baseLabel) || 0) + 1);
            const disambig = `${baseLabel} (${String(entry.name).replace(/^models\//, '')})`;
            disambigCounts.set(disambig, (disambigCounts.get(disambig) || 0) + 1);
        }
        const candidates = [];
        const rowCounts = new Map();
        const matchedEntries = new Set();
        const unlabeledRows = [];
        for (const row of rows) {
            if (!isRowEligibleForReasoning(row, menu))
                continue;
            const nativeId = rowNativeIdentifier(row);
            if (nativeId) {
                const matched = uniqueById.get(nativeId);
                if (matched) {
                    candidates.push([row, matched]);
                    rowCounts.set(matched.name, (rowCounts.get(matched.name) || 0) + 1);
                    matchedEntries.add(matched.name);
                    if (!readOnly)
                        state.ambiguousCustomModels.delete(matched.name);
                    const leaf = rowLeafLabel(row);
                    if (leaf)
                        recordCatalogLabel(matched.name, leaf);
                }
                else {
                    recordNativeLabel(rowLeafLabel(row));
                }
                continue;
            }
            const label = rowLeafLabel(row);
            if (label)
                unlabeledRows.push([row, label]);
        }
        const unlabeledLabelSet = new Set(unlabeledRows.map(([, label]) => label));
        const consumedRows = new Set();
        for (const entry of enabledModels) {
            if (matchedEntries.has(entry.name))
                continue;
            const baseLabel = String(entry.displayName || entry.name).trim();
            const shortName = String(entry.name).replace(/^models\//, '');
            const disambig = `${baseLabel} (${shortName})`;
            if (disambigCounts.get(disambig) !== 1)
                continue;
            const confirmedLabel = (typeof entry.catalogDisplayName === 'string' && entry.catalogDisplayName.trim()) ||
                state.customCatalogLabels.get(entry.name) ||
                '';
            const numberedMatches = [];
            for (const [row, label] of unlabeledRows) {
                if (consumedRows.has(row) || baseLabelCounts.has(label) || state.knownNativeLabels.has(label))
                    continue;
                const suffix = parseNumberedDisambig(label, baseLabel, shortName);
                if (suffix === null)
                    continue;
                numberedMatches.push({ row, label, suffix });
            }
            if (!numberedMatches.length)
                continue;
            const confirmedItem = confirmedLabel ? numberedMatches.find((item) => item.label === confirmedLabel) : undefined;
            // When multiple #N candidates exist without native IDs or a confirmed catalog label
            // (for example native #3 alongside catalog-assigned #2), identity is ambiguous: fail closed.
            const singleUnambiguous = !confirmedItem &&
                numberedMatches.length === 1 &&
                (unlabeledLabelSet.has(disambig) || state.knownNativeLabels.has(disambig))
                ? numberedMatches[0]
                : undefined;
            const winner = confirmedItem || singleUnambiguous;
            if (!winner) {
                for (const item of numberedMatches) {
                    consumedRows.add(item.row);
                }
                matchedEntries.add(entry.name);
                if (!readOnly) {
                    if (!state.ambiguousCustomModels.has(entry.name)) {
                        state.ambiguousCustomModels.add(entry.name);
                        learnedCatalogLabel = true;
                    }
                    state.customCatalogLabels.delete(entry.name);
                }
                if (baseLabel)
                    recordNativeLabel(baseLabel);
                recordNativeLabel(disambig);
                continue;
            }
            if (!readOnly)
                state.ambiguousCustomModels.delete(entry.name);
            for (const item of numberedMatches) {
                consumedRows.add(item.row);
                if (item.row === winner.row) {
                    candidates.push([item.row, entry]);
                    rowCounts.set(entry.name, (rowCounts.get(entry.name) || 0) + 1);
                    matchedEntries.add(entry.name);
                }
                else {
                    recordNativeLabel(item.label);
                }
            }
            recordCatalogLabel(entry.name, winner.label);
            if (baseLabel)
                recordNativeLabel(baseLabel);
            recordNativeLabel(disambig);
        }
        const uniqueBaseByLabel = new Map();
        const uniqueDisambigByLabel = new Map();
        for (const entry of enabledModels) {
            if (matchedEntries.has(entry.name))
                continue;
            const baseLabel = String(entry.displayName || entry.name).trim();
            const disambig = `${baseLabel} (${String(entry.name).replace(/^models\//, '')})`;
            const catalogLabel = state.customCatalogLabels.get(entry.name);
            if (disambigCounts.get(disambig) === 1 &&
                !baseLabelCounts.has(disambig) &&
                !state.knownNativeLabels.has(disambig) &&
                (!catalogLabel || catalogLabel === disambig)) {
                uniqueDisambigByLabel.set(disambig, entry);
            }
            if (catalogLabel && catalogLabel !== baseLabel && !state.knownNativeLabels.has(catalogLabel)) {
                uniqueDisambigByLabel.set(catalogLabel, entry);
            }
            else if (baseLabel && baseLabelCounts.get(baseLabel) === 1 && (!catalogLabel || catalogLabel === baseLabel)) {
                uniqueBaseByLabel.set(baseLabel, entry);
            }
        }
        const pendingPlainRows = [];
        for (const [row, label] of unlabeledRows) {
            if (consumedRows.has(row) || state.knownNativeLabels.has(label))
                continue;
            const disambigMatched = uniqueDisambigByLabel.get(label);
            if (disambigMatched) {
                candidates.push([row, disambigMatched]);
                rowCounts.set(disambigMatched.name, (rowCounts.get(disambigMatched.name) || 0) + 1);
                matchedEntries.add(disambigMatched.name);
                const baseLabel = String(disambigMatched.displayName || disambigMatched.name).trim();
                if (baseLabel && label !== baseLabel) {
                    recordCatalogLabel(disambigMatched.name, label);
                    recordNativeLabel(baseLabel);
                }
                continue;
            }
            pendingPlainRows.push([row, label]);
        }
        for (const [row, label] of pendingPlainRows) {
            if (state.knownNativeLabels.has(label))
                continue;
            const matched = uniqueBaseByLabel.get(label);
            if (!matched || matchedEntries.has(matched.name)) {
                if (matched)
                    recordNativeLabel(label);
                continue;
            }
            candidates.push([row, matched]);
            rowCounts.set(matched.name, (rowCounts.get(matched.name) || 0) + 1);
        }
        if (!readOnly && (learnedNativeLabel || learnedCatalogLabel))
            syncModelTriggerEffort(enabledModels);
        const result = new Map();
        for (const [row, entry] of candidates) {
            if (rowCounts.get(entry.name) === 1 &&
                (includeNonReasoning || (0, theme_and_dom_1.supportsReasoningEffort)(entry, state.providersCache))) {
                result.set(row, entry);
            }
        }
        return result;
    }
    function findMenuTrigger(candidate) {
        const labelledBy = candidate.getAttribute('aria-labelledby')?.trim();
        if (labelledBy) {
            for (const id of labelledBy.split(/\s+/)) {
                const el = id ? document.getElementById(id) : null;
                if (el)
                    return el;
            }
        }
        const menuId = candidate.id?.trim();
        if (!menuId)
            return null;
        for (const el of Array.from(document.querySelectorAll('[aria-controls]'))) {
            const controls = el.getAttribute('aria-controls')?.trim();
            if (controls && controls.split(/\s+/).includes(menuId))
                return el;
        }
        return null;
    }
    function findFirstMenuLeafText(container) {
        const ownerMenu = container.matches('[role="menu"], [role="listbox"]')
            ? container
            : container.closest('[role="menu"], [role="listbox"]');
        for (const node of Array.from(container.querySelectorAll('*'))) {
            if (ownerMenu && !(0, theme_and_dom_1.isOwnedByMenu)(node, ownerMenu))
                continue;
            if (node.closest('.agy-model-search-box, .agy-reasoning-control, .agy-reasoning-panel'))
                continue;
            if (node.tagName.toLowerCase() === 'svg' || node.children.length > 0)
                continue;
            const text = (node.textContent || '').trim();
            if (text)
                return text;
        }
        return '';
    }
    function menuItemRows(menu) {
        return Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], button')).filter((node) => (0, theme_and_dom_1.isOwnedByMenu)(node, menu) &&
            !node.parentElement?.closest('[role="menuitem"], [role="menuitemradio"], [role="option"]') &&
            !node.closest('.agy-model-search-box, .agy-reasoning-control, .agy-reasoning-panel, [data-testid="model-selector-view-usage"]') &&
            !(0, host_dom_labels_1.matchesHostLabel)('viewUsage', (0, theme_and_dom_1.rowOriginalText)(node)));
    }
    function isRoleSelectorTrigger(node) {
        if (node.closest('#agy-modal-overlay, #agy-custom-models-section, [role="menu"], [role="listbox"]'))
            return false;
        if (node.matches('[data-testid*="orchestrator"][data-testid*="model"], [data-testid*="executor"][data-testid*="model"]') ||
            Boolean(node.closest('[data-testid="orchestrator-model"], [data-testid="orchestrator-executor-model"]') &&
                (node.matches('button[aria-haspopup]:not([aria-haspopup="false"])') ||
                    node.getAttribute('role') === 'combobox'))) {
            return true;
        }
        const ariaLabel = (node.getAttribute('aria-label') || '').trim();
        if ((0, host_dom_labels_1.matchesHostLabelPrefix)('orchestratorModel', ariaLabel) || (0, host_dom_labels_1.matchesHostLabelPrefix)('executorModel', ariaLabel))
            return true;
        const labelledBy = node.getAttribute('aria-labelledby')?.trim();
        if (labelledBy) {
            for (const id of labelledBy.split(/\s+/)) {
                const labelEl = id ? document.getElementById(id) : null;
                if (labelEl &&
                    ((0, host_dom_labels_1.matchesHostLabelPrefix)('orchestratorModel', labelEl.textContent) ||
                        (0, host_dom_labels_1.matchesHostLabelPrefix)('executorModel', labelEl.textContent)))
                    return true;
            }
        }
        const settingsRoot = findSettingsRoot();
        if (!settingsRoot || !settingsRoot.contains(node) || !(0, theme_and_dom_1.isSettingsContent)(node.parentElement || node))
            return false;
        const hasPopup = node.getAttribute('aria-haspopup');
        if ((!hasPopup || hasPopup === 'false') && node.getAttribute('role') !== 'combobox')
            return false;
        let ancestor = node.parentElement;
        for (let depth = 0; depth < 4 && ancestor && settingsRoot.contains(ancestor); depth++) {
            if (ancestor.id === 'agy-custom-models-section')
                return false;
            const selectorCount = ancestor.querySelectorAll('button[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"]').length;
            if (selectorCount !== 1)
                break;
            const hasRoleLabel = Array.from(ancestor.querySelectorAll('*')).some((el) => !el.children.length &&
                !node.contains(el) &&
                ((0, host_dom_labels_1.matchesHostLabel)('orchestratorModel', el.textContent) || (0, host_dom_labels_1.matchesHostLabel)('executorModel', el.textContent)));
            if (hasRoleLabel)
                return true;
            if (ancestor === settingsRoot)
                break;
            ancestor = ancestor.parentElement;
        }
        return false;
    }
    function findRoleSelectorTriggers() {
        const found = new Set();
        for (const node of Array.from(document.querySelectorAll('[data-testid*="orchestrator"][data-testid*="model"], [data-testid*="executor"][data-testid*="model"], [data-testid="orchestrator-model"] button[aria-haspopup]:not([aria-haspopup="false"]), [data-testid="orchestrator-executor-model"] button[aria-haspopup]:not([aria-haspopup="false"])'))) {
            if (!node.matches('[data-testid="model-selector-trigger"]') && isRoleSelectorTrigger(node))
                found.add(node);
        }
        const settingsRoot = findSettingsRoot();
        if (settingsRoot) {
            for (const node of Array.from(settingsRoot.querySelectorAll('button[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"]'))) {
                if (!node.matches('[data-testid="model-selector-trigger"]') && isRoleSelectorTrigger(node))
                    found.add(node);
            }
        }
        return Array.from(found);
    }
    function isExcludedMenu(candidate) {
        if (!pickerVisible(candidate) ||
            candidate.classList.contains('agy-reasoning-panel') ||
            Boolean(candidate.closest('#agy-modal-overlay, #agy-custom-models-section, .agy-reasoning-panel'))) {
            return true;
        }
        const ariaLabel = (candidate.getAttribute('aria-label') || '').trim();
        if ((0, host_dom_labels_1.matchesHostLabelPrefix)('thinkingEffort', ariaLabel) ||
            (0, host_dom_labels_1.matchesHostLabelPrefix)('viewUsage', ariaLabel) ||
            (0, host_dom_labels_1.matchesHostLabelPrefix)('modelUsage', ariaLabel))
            return true;
        const trigger = findMenuTrigger(candidate);
        if (trigger?.matches('[data-testid="model-selector-view-usage"]'))
            return true;
        if (trigger && isRowNativeEffortTrigger(trigger))
            return true;
        const triggerText = trigger ? (0, theme_and_dom_1.rowOriginalText)(trigger).trim() : '';
        if ((0, host_dom_labels_1.matchesHostLabelPrefix)('viewUsage', triggerText) || (0, host_dom_labels_1.matchesHostLabelPrefix)('thinkingEffort', triggerText))
            return true;
        const hasNativeEffortMarker = Array.from(candidate.querySelectorAll('[data-testid="orchestrator-picker-effort"], [data-testid="model-selector-effort-option"], [data-testid="model-selector-effort-header"]')).some((node) => (0, theme_and_dom_1.isOwnedByMenu)(node, candidate));
        if (hasNativeEffortMarker)
            return true;
        const firstLeaf = findFirstMenuLeafText(candidate);
        return ((0, host_dom_labels_1.matchesHostLabel)('thinkingEffort', firstLeaf) ||
            (0, host_dom_labels_1.matchesHostLabel)('modelUsage', firstLeaf) ||
            (0, host_dom_labels_1.matchesHostLabel)('viewUsage', firstLeaf));
    }
    function isPrimaryModelMenu(candidate) {
        if (candidate.matches('[data-radix-menu-sub-content], [data-radix-dropdown-menu-sub-content]') ||
            candidate.hasAttribute('data-nested') ||
            Boolean(candidate.parentElement?.closest('[role="menu"], [role="listbox"]'))) {
            return false;
        }
        const trigger = findMenuTrigger(candidate);
        if (trigger?.closest('[role="menuitem"], [role="menuitemradio"]'))
            return false;
        if (trigger?.matches('[data-testid="model-selector-trigger"][aria-expanded="true"]') &&
            candidate.id &&
            trigger.getAttribute('aria-controls') === candidate.id) {
            return true;
        }
        const leaves = Array.from(candidate.querySelectorAll('*')).filter((node) => (0, theme_and_dom_1.isOwnedByMenu)(node, candidate) && !node.children.length);
        const labels = leaves.map((node) => node.textContent?.trim() || '').filter(Boolean);
        return (labels.slice(0, 2).some((label) => (0, host_dom_labels_1.matchesHostLabel)('model', label)) &&
            labels.some((label) => (0, host_dom_labels_1.matchesHostLabel)('viewUsage', label)));
    }
    function isRowNativeEffortTrigger(row) {
        if (row.closest('.agy-reasoning-control, .agy-reasoning-panel'))
            return false;
        if (!row.matches('[role="menuitem"], [role="menuitemradio"], [role="option"]'))
            return false;
        if (row.matches('[data-testid="model-selector-orchestrator"]'))
            return false;
        const effortGroup = row.querySelector('[data-testid="model-selector-effort-group"]');
        if (effortGroup && !effortGroup.closest('.agy-reasoning-control, .agy-reasoning-panel'))
            return true;
        if (row.getAttribute('aria-haspopup') !== 'menu')
            return false;
        const firstLeaf = findFirstMenuLeafText(row);
        if ((0, host_dom_labels_1.matchesHostLabel)('viewUsage', firstLeaf) || ROLE_SUBMENU_LABEL_RE.test(firstLeaf))
            return false;
        const text = (0, theme_and_dom_1.rowOriginalText)(row).trim();
        if ((0, host_dom_labels_1.matchesHostLabel)('viewUsage', text) || ROLE_SUBMENU_LABEL_RE.test(text))
            return false;
        return Array.from(row.querySelectorAll('span, div')).some((el) => !el.children.length &&
            !el.classList.contains('agy-trigger-effort') &&
            NATIVE_EFFORT_WORD_RE.test((el.textContent || '').trim()));
    }
    function hasNativeModelEffortRow(menu) {
        const hasEffortGroup = Array.from(menu.querySelectorAll('[data-testid="model-selector-effort-group"]')).some((el) => (0, theme_and_dom_1.isOwnedByMenu)(el, menu) && !el.closest('.agy-reasoning-control, .agy-reasoning-panel'));
        if (hasEffortGroup)
            return true;
        for (const row of Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"]'))) {
            if ((0, theme_and_dom_1.isOwnedByMenu)(row, menu) && isRowNativeEffortTrigger(row))
                return true;
        }
        return false;
    }
    function isSecondaryModelMenu(candidate, enabledModels) {
        const rows = menuItemRows(candidate);
        if (!rows.length)
            return false;
        const trigger = findMenuTrigger(candidate);
        if (trigger) {
            if (trigger.matches('[data-testid="agent-selector-submenu"]'))
                return false;
            if (trigger.matches('[data-testid="model-selector-orchestrator"]'))
                return true;
            if (trigger.matches('[role="menuitem"], [role="menuitemradio"]') &&
                (ROLE_SUBMENU_LABEL_RE.test(findFirstMenuLeafText(trigger)) ||
                    ROLE_SUBMENU_PREFIX_RE.test((0, theme_and_dom_1.rowOriginalText)(trigger).trim()))) {
                return true;
            }
            if (trigger.matches('[data-testid*="model-selector"]') || isRoleSelectorTrigger(trigger))
                return true;
        }
        if (rows.some((row) => row.matches('[data-testid="orchestrator-picker-row"]')))
            return true;
        if (hasNativeModelEffortRow(candidate))
            return true;
        if (!enabledModels.length)
            return false;
        const inPortalOrPickerContext = candidate.matches('[data-radix-menu-sub-content], [data-radix-dropdown-menu-sub-content], [data-radix-select-content]') ||
            candidate.hasAttribute('data-nested') ||
            Boolean(candidate.parentElement?.closest('[role="menu"], [role="listbox"]')) ||
            Boolean(candidate.closest('[data-radix-popper-content-wrapper]')) ||
            Boolean(pickerSearch) ||
            Boolean(findSettingsRoot());
        if (!inPortalOrPickerContext)
            return false;
        const eligibleRows = rows.filter((row) => isRowEligibleForReasoning(row, candidate));
        if (!eligibleRows.length)
            return false;
        const uniqueById = buildUniqueCustomIdMap(enabledModels);
        if (eligibleRows.some((row) => {
            const id = rowNativeIdentifier(row);
            return Boolean(id && uniqueById.has(id));
        })) {
            return true;
        }
        const matched = matchPickerRows(rows, enabledModels, candidate, { readOnly: true, includeNonReasoning: true });
        return matched.size > 0 && matched.size === eligibleRows.length;
    }
    function mountPickerMenuController(menu, includeSearch) {
        (0, theme_and_dom_1.installStyles)();
        const sessionId = ++pickerSessionSeq;
        let disposed = false;
        const fallbackStyleMenu = () => pickerSearch && pickerSearch.menu !== menu && pickerVisible(pickerSearch.menu) ? pickerSearch.menu : undefined;
        const header = Array.from(menu.querySelectorAll('*')).find((node) => (0, theme_and_dom_1.isOwnedByMenu)(node, menu) &&
            !node.children.length &&
            !node.closest('[role="menuitem"], [role="menuitemradio"], [role="option"]') &&
            (0, host_dom_labels_1.matchesHostLabel)('model', node.textContent));
        let box;
        let input;
        let empty;
        if (includeSearch) {
            box = (0, theme_and_dom_1.element)('div', 'agy-model-search-box');
            (0, i18n_1.protectUiRoot)(box);
            input = (0, theme_and_dom_1.element)('input', 'agy-model-search-input no-focus-ring');
            input.type = 'search';
            (0, i18n_1.bindUiAttribute)(input, 'placeholder', (0, i18n_1.message)('picker.searchPlaceholder'));
            (0, i18n_1.bindUiAttribute)(input, 'aria-label', (0, i18n_1.message)('picker.searchAria'));
            empty = (0, theme_and_dom_1.element)('div', 'agy-model-no-results', (0, i18n_1.message)('picker.noMatchingModels'));
            (0, i18n_1.protectUiRoot)(empty);
            empty.hidden = true;
            box.append(input);
            (header || menu).insertAdjacentElement(header ? 'afterend' : 'afterbegin', box);
            box.after(empty);
        }
        const displays = new Map();
        const items = () => menuItemRows(menu);
        const restore = (node) => {
            const old = displays.get(node);
            if (!old)
                return;
            if (old.value)
                node.style.setProperty('display', old.value, old.priority);
            else
                node.style.removeProperty('display');
            displays.delete(node);
        };
        const cachedModels = currentCachedEnabledModels();
        let pickerModels = cachedModels.length ? cachedModels : null;
        let activePanel = null;
        let hoverOpenTimer;
        let hoverOpenRow;
        let hoverCloseTimer;
        let enterFrameOuter;
        let enterFrameInner;
        const rowDisposers = new Map();
        const setTriggerDisabled = (trigger, disabled) => {
            if (trigger instanceof HTMLButtonElement) {
                trigger.disabled = disabled;
            }
            else if (disabled) {
                trigger.dataset.disabled = 'true';
            }
            else {
                delete trigger.dataset.disabled;
            }
        };
        const setTriggerExpanded = (trigger, expanded) => {
            if (trigger instanceof HTMLButtonElement) {
                trigger.setAttribute('aria-expanded', String(expanded));
            }
            else if (expanded) {
                trigger.dataset.expanded = 'true';
            }
            else {
                delete trigger.dataset.expanded;
            }
        };
        const ensureBodyPanelZIndex = (panel) => {
            let maxZ = 0;
            for (let node = menu; node && node !== document.body; node = node.parentElement) {
                const z = Number(window.getComputedStyle(node).zIndex);
                if (Number.isFinite(z) && z > maxZ)
                    maxZ = z;
            }
            if (maxZ >= 6000)
                panel.style.zIndex = String(maxZ + 1);
        };
        const cancelHoverOpen = () => {
            if (hoverOpenTimer !== undefined) {
                clearTimeout(hoverOpenTimer);
                hoverOpenTimer = undefined;
            }
            hoverOpenRow = undefined;
        };
        const cancelHoverClose = () => {
            if (hoverCloseTimer) {
                clearTimeout(hoverCloseTimer);
                hoverCloseTimer = undefined;
            }
        };
        const cancelEnterAnimation = () => {
            if (enterFrameOuter !== undefined && typeof window.cancelAnimationFrame === 'function') {
                window.cancelAnimationFrame(enterFrameOuter);
            }
            if (enterFrameInner !== undefined && typeof window.cancelAnimationFrame === 'function') {
                window.cancelAnimationFrame(enterFrameInner);
            }
            enterFrameOuter = undefined;
            enterFrameInner = undefined;
        };
        const applyPanelTheme = (panel, panelHeader, optionButtons) => {
            if ((0, theme_and_dom_1.hasNativeAntigravityTheme)()) {
                // Real Antigravity already provides authoritative CSS custom properties
                // (--glass, --glass-border, --secondary-foreground, --foreground, --muted-foreground,
                // --font-weight-normal/medium) and .agy-overlay/.surface-glass/.agy-overlay-item rules.
                // Avoid inline color/fontWeight overrides that would freeze unselected colors or break :hover.
                return;
            }
            let current = menu;
            while (current) {
                const bg = window.getComputedStyle(current).backgroundColor;
                if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') {
                    panel.style.backgroundColor = bg;
                    break;
                }
                current = current.parentElement;
            }
            const tokenSource = hasNativeModelEffortRow(menu) ? menu : fallbackStyleMenu() || menu;
            const menuStyle = window.getComputedStyle(menu);
            const tokens = (0, theme_and_dom_1.sampleNativeMenuTokens)(tokenSource, header);
            if (menuStyle.color)
                panel.style.color = menuStyle.color;
            panel.style.fontFamily = tokens.itemFontFamily || menuStyle.fontFamily || '';
            panel.style.fontSize = tokens.itemFontSize || '13px';
            if (tokens.itemLineHeight)
                panel.style.lineHeight = tokens.itemLineHeight;
            if (menuStyle.padding && menuStyle.padding !== '0px') {
                panel.style.padding = menuStyle.padding;
            }
            if (menuStyle.borderRadius && menuStyle.borderRadius !== '0px') {
                panel.style.borderRadius = menuStyle.borderRadius;
            }
            if (menuStyle.borderColor &&
                menuStyle.borderColor !== 'transparent' &&
                menuStyle.borderColor !== 'rgba(0, 0, 0, 0)') {
                panel.style.borderColor = menuStyle.borderColor;
            }
            if (menuStyle.boxShadow && menuStyle.boxShadow !== 'none') {
                panel.style.boxShadow = menuStyle.boxShadow;
            }
            if (tokens.headerFontSize)
                panelHeader.style.fontSize = tokens.headerFontSize;
            if (tokens.headerFontWeight)
                panelHeader.style.fontWeight = tokens.headerFontWeight;
            if (tokens.headerFontFamily)
                panelHeader.style.fontFamily = tokens.headerFontFamily;
            if (tokens.headerLineHeight)
                panelHeader.style.lineHeight = tokens.headerLineHeight;
            if (tokens.headerColor)
                panelHeader.style.color = tokens.headerColor;
            if (tokens.headerOpacity)
                panelHeader.style.opacity = tokens.headerOpacity;
            if (tokens.itemPaddingLeft)
                panelHeader.style.paddingLeft = tokens.itemPaddingLeft;
            if (tokens.itemPaddingRight)
                panelHeader.style.paddingRight = tokens.itemPaddingRight;
            for (const optionButton of optionButtons) {
                if (tokens.itemPaddingTop)
                    optionButton.style.paddingTop = tokens.itemPaddingTop;
                if (tokens.itemPaddingRight)
                    optionButton.style.paddingRight = tokens.itemPaddingRight;
                if (tokens.itemPaddingBottom)
                    optionButton.style.paddingBottom = tokens.itemPaddingBottom;
                if (tokens.itemPaddingLeft)
                    optionButton.style.paddingLeft = tokens.itemPaddingLeft;
                if (tokens.itemBorderRadius)
                    optionButton.style.borderRadius = tokens.itemBorderRadius;
                if (tokens.itemLineHeight)
                    optionButton.style.lineHeight = tokens.itemLineHeight;
                if (optionButton.getAttribute('aria-checked') === 'true') {
                    if (tokens.selectedColor)
                        optionButton.style.color = tokens.selectedColor;
                }
                else {
                    if (tokens.itemColor)
                        optionButton.style.color = tokens.itemColor;
                    if (tokens.itemFontWeight)
                        optionButton.style.fontWeight = tokens.itemFontWeight;
                }
            }
        };
        const positionReasoningPanel = (panel, row) => {
            const margin = 8;
            const gap = 0;
            const menuRect = menu.getBoundingClientRect();
            const rowRect = row.getBoundingClientRect();
            const panelRect = panel.getBoundingClientRect();
            const panelWidth = panel.offsetWidth > 0 ? panel.offsetWidth : panelRect.width > 0 ? panelRect.width : 176;
            const panelHeight = panel.offsetHeight > 0 ? panel.offsetHeight : panelRect.height > 0 ? panelRect.height : 240;
            const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1024;
            const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 768;
            const rightX = menuRect.right + gap;
            const leftX = menuRect.left - gap - panelWidth;
            let side = 'right';
            let left = rightX;
            if (rightX + panelWidth <= viewportWidth - margin) {
                side = 'right';
                left = rightX;
            }
            else if (leftX >= margin) {
                side = 'left';
                left = leftX;
            }
            else {
                side = viewportWidth - menuRect.right >= menuRect.left ? 'right' : 'left';
                left = Math.max(margin, Math.min(viewportWidth - margin - panelWidth, side === 'right' ? rightX : leftX));
            }
            const maxHeight = Math.max(120, viewportHeight - margin * 2);
            const effectiveHeight = Math.min(panelHeight, maxHeight);
            const top = Math.max(margin, Math.min(viewportHeight - margin - effectiveHeight, rowRect.top - 5));
            const nextLeft = `${Math.round(left)}px`;
            const nextTop = `${Math.round(top)}px`;
            const nextMaxHeight = `${Math.round(maxHeight)}px`;
            if (panel.dataset.side !== side)
                panel.dataset.side = side;
            if (panel.style.left !== nextLeft)
                panel.style.left = nextLeft;
            if (panel.style.top !== nextTop)
                panel.style.top = nextTop;
            if (panel.style.maxHeight !== nextMaxHeight)
                panel.style.maxHeight = nextMaxHeight;
        };
        const closeReasoningPanel = (restoreFocus = false) => {
            cancelHoverOpen();
            cancelHoverClose();
            cancelEnterAnimation();
            if (!activePanel)
                return;
            const { row, trigger, panel, returnFocusTarget } = activePanel;
            activePanel = null;
            delete row.dataset.agyEffortOpen;
            const popoverPanel = panel;
            if (typeof popoverPanel.hidePopover === 'function') {
                try {
                    popoverPanel.hidePopover();
                }
                catch {
                    // Ignore if popover was already closed or disconnected.
                }
            }
            panel.remove();
            setTriggerExpanded(trigger, false);
            if (restoreFocus && returnFocusTarget.isConnected)
                returnFocusTarget.focus({ preventScroll: true });
        };
        const scheduleHoverClose = (relatedTarget) => {
            cancelHoverClose();
            if (!activePanel || savingReasoning)
                return;
            const nextNode = relatedTarget instanceof Node ? relatedTarget : null;
            if (nextNode && (activePanel.panel.contains(nextNode) || activePanel.row.contains(nextNode)))
                return;
            hoverCloseTimer = setTimeout(() => {
                hoverCloseTimer = undefined;
                if (!activePanel || savingReasoning)
                    return;
                if (document.activeElement && activePanel.panel.contains(document.activeElement))
                    return;
                closeReasoningPanel(false);
            }, 160);
        };
        const saveReasoningEffort = async (modelName, effortValue, row, valueNode, trigger, panel, errorNode) => {
            if (savingReasoning)
                return;
            cancelHoverOpen();
            savingReasoning = true;
            const saveSeq = ++reasoningSaveSeq;
            const optionButtons = Array.from(panel.querySelectorAll('.agy-reasoning-option'));
            for (const optionButton of optionButtons)
                optionButton.disabled = true;
            setTriggerDisabled(trigger, true);
            panel.setAttribute('aria-busy', 'true');
            errorNode.textContent = '';
            let missingModel = false;
            try {
                const model = state.customModelsCache.models.find((entry) => entry.name === modelName) ||
                    pickerModels?.find((entry) => entry.name === modelName);
                if (!model) {
                    missingModel = true;
                    throw new i18n_1.UiError((0, i18n_1.message)('picker.modelUnavailable'));
                }
                const nextEffort = effortValue || undefined;
                (0, types_1.requireSuccess)(await types_1.storageAPI.setReasoningEffort(model, nextEffort), (0, i18n_1.message)('picker.saveEffortError'));
                modelsCacheEpoch++;
                inFlightModelsFetch = undefined;
                const updated = { ...model, reasoningEffort: nextEffort };
                const updateModel = (entry) => entry.name === modelName ? { ...entry, reasoningEffort: nextEffort } : entry;
                state.modelList = state.modelList.map(updateModel);
                const authoritativeBase = state.customModelsCache.models.length
                    ? state.customModelsCache.models
                    : pickerModels || [];
                const mergedModels = authoritativeBase.map(updateModel);
                const mergedEnabled = mergedModels.filter((entry) => entry && entry.enabled !== false);
                if (state.customModelsCache.models.length) {
                    (0, theme_and_dom_1.syncPickerCache)(state, mergedModels);
                }
                else {
                    (0, theme_and_dom_1.writePickerModelCache)(mergedEnabled);
                    syncModelTriggerEffort(mergedEnabled);
                }
                const broadcastSource = state.customModelsCache.models.length ? state.customModelsCache.models : mergedEnabled;
                if (!disposed)
                    pickerModels = broadcastSource;
                broadcastPickerModels(broadcastSource);
                syncSettingsCardEffortPill(updated);
                if (disposed) {
                    if (allActivePickers().length > 0) {
                        state.customModelsCache.ts = 0;
                        modelsCacheEpoch++;
                        inFlightModelsFetch = undefined;
                        void getCustomModelsForInjection().then((fresh) => {
                            if (saveSeq === reasoningSaveSeq) {
                                broadcastPickerModels(fresh.filter((entry) => entry && entry.enabled !== false));
                            }
                        });
                    }
                }
                else {
                    if (trigger.isConnected)
                        (0, theme_and_dom_1.renderReasoningLabel)(valueNode, trigger, updated);
                    const isSameActivePanel = activePanel?.panel === panel;
                    if (isSameActivePanel) {
                        closeReasoningPanel(false);
                        if (pickerVisible(menu) && row.isConnected && pickerVisible(row)) {
                            row.click();
                        }
                    }
                }
            }
            catch (error) {
                const errMsg = (0, types_1.formatErrorMessage)(error, '') || (0, i18n_1.message)('picker.saveEffortError');
                const errText = (0, i18n_1.formatUiMessage)(errMsg);
                if (!disposed && errorNode.isConnected) {
                    (0, i18n_1.setUiElementText)(errorNode, errMsg);
                }
                if (missingModel ||
                    /changed|unavailable|not found|no longer exists|stale|không(?: còn)? khả dụng/i.test(errText)) {
                    state.customModelsCache.ts = 0;
                    modelsCacheEpoch++;
                    inFlightModelsFetch = undefined;
                    if (!disposed) {
                        void refresh();
                    }
                }
            }
            finally {
                if (saveSeq === reasoningSaveSeq)
                    savingReasoning = false;
                if (disposed && panel.isConnected) {
                    panel.remove();
                }
                else if (panel.isConnected) {
                    panel.removeAttribute('aria-busy');
                    for (const optionButton of optionButtons)
                        optionButton.disabled = false;
                }
                if (trigger.isConnected)
                    setTriggerDisabled(trigger, false);
            }
        };
        const openReasoningPanel = (row, valueNode, trigger, modelName, focusOption, returnFocusTarget) => {
            if (savingReasoning)
                return;
            cancelHoverOpen();
            cancelHoverClose();
            if (activePanel?.row === row) {
                activePanel.returnFocusTarget = returnFocusTarget;
                if (focusOption) {
                    const currentButtons = Array.from(activePanel.panel.querySelectorAll('.agy-reasoning-option'));
                    const target = currentButtons.find((btn) => btn.getAttribute('aria-checked') === 'true') || currentButtons[0];
                    target?.focus({ preventScroll: true });
                }
                return;
            }
            closeAllReasoningPanels(menu);
            closeReasoningPanel(false);
            const entry = pickerModels?.find((item) => item.name === modelName);
            if (!entry)
                return;
            const currentEffort = typeof entry.reasoningEffort === 'string' ? entry.reasoningEffort.trim() : '';
            const panel = (0, theme_and_dom_1.element)('div', 'agy-overlay surface-glass animate-slideIn agy-reasoning-panel');
            (0, i18n_1.protectUiRoot)(panel);
            panel.style.position = 'fixed';
            panel.setAttribute('role', 'menu');
            panel.setAttribute('data-open', '');
            (0, i18n_1.bindUiAttribute)(panel, 'aria-label', (0, i18n_1.message)('picker.thinkingEffortForTitle', { model: entry.displayName || entry.name }));
            const prefersReducedMotion = Boolean(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
            if (prefersReducedMotion) {
                panel.setAttribute('data-instant', '');
            }
            else {
                panel.setAttribute('data-starting-style', '');
            }
            const popoverPanel = panel;
            const showPopover = typeof popoverPanel.showPopover === 'function' ? popoverPanel.showPopover.bind(popoverPanel) : undefined;
            if (showPopover) {
                panel.setAttribute('popover', 'manual');
            }
            for (const evt of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
                panel.addEventListener(evt, (e) => e.stopPropagation());
            }
            panel.addEventListener('mouseenter', cancelHoverClose);
            panel.addEventListener('mouseleave', (e) => scheduleHoverClose(e.relatedTarget));
            const panelHeader = (0, theme_and_dom_1.element)('div', 'agy-reasoning-header');
            const headerTitle = (0, theme_and_dom_1.element)('span', '', (0, i18n_1.message)('picker.thinkingEffort'));
            const tooltipId = `agy-reasoning-tooltip-${sessionId}`;
            const infoIcon = (0, theme_and_dom_1.element)('button', 'agy-reasoning-info no-focus-ring');
            infoIcon.type = 'button';
            (0, i18n_1.bindUiAttribute)(infoIcon, 'aria-label', (0, i18n_1.message)('picker.aboutThinkingEffort'));
            infoIcon.setAttribute('aria-expanded', 'false');
            infoIcon.setAttribute('aria-describedby', tooltipId);
            const iconSource = hasNativeModelEffortRow(menu) ? menu : fallbackStyleMenu() || menu;
            infoIcon.append((0, theme_and_dom_1.createInfoIcon)(iconSource));
            const infoTooltip = (0, theme_and_dom_1.element)('div', 'agy-overlay surface-glass agy-reasoning-tooltip', (0, i18n_1.message)('picker.thinkingEffortTooltip'));
            infoTooltip.id = tooltipId;
            infoTooltip.setAttribute('role', 'tooltip');
            infoTooltip.hidden = true;
            let tooltipPinned = false;
            const setTooltipVisible = (visible) => {
                if (visible) {
                    const headerTop = panelHeader.getBoundingClientRect().top;
                    infoTooltip.dataset.placement = headerTop > 0 && headerTop < 88 ? 'bottom' : 'top';
                }
                infoTooltip.hidden = !visible;
                infoIcon.setAttribute('aria-expanded', String(visible));
            };
            infoIcon.addEventListener('mouseenter', () => setTooltipVisible(true));
            infoIcon.addEventListener('mouseleave', (e) => {
                const next = e.relatedTarget instanceof Node ? e.relatedTarget : null;
                if (tooltipPinned || (next && infoTooltip.contains(next)))
                    return;
                setTooltipVisible(false);
            });
            infoIcon.addEventListener('focus', () => setTooltipVisible(true));
            infoIcon.addEventListener('blur', () => {
                if (!tooltipPinned)
                    setTooltipVisible(false);
            });
            infoIcon.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                tooltipPinned = !tooltipPinned;
                setTooltipVisible(tooltipPinned);
            });
            infoTooltip.addEventListener('mouseleave', (e) => {
                const next = e.relatedTarget instanceof Node ? e.relatedTarget : null;
                if (tooltipPinned || (next && infoIcon.contains(next)))
                    return;
                setTooltipVisible(false);
            });
            panel.addEventListener('click', (e) => {
                const target = e.target instanceof Node ? e.target : null;
                if (tooltipPinned && target && !infoIcon.contains(target) && !infoTooltip.contains(target)) {
                    tooltipPinned = false;
                    setTooltipVisible(false);
                }
            });
            panelHeader.append(headerTitle, infoIcon, infoTooltip);
            const optionsWrap = (0, theme_and_dom_1.element)('div', 'agy-reasoning-options');
            const errorNode = (0, theme_and_dom_1.element)('div', 'agy-reasoning-error');
            errorNode.setAttribute('role', 'status');
            errorNode.setAttribute('aria-live', 'polite');
            const optionButtons = [];
            for (const [value, caption] of (0, theme_and_dom_1.reasoningUiOptions)(entry, state.providersCache)) {
                const isSelected = currentEffort === value;
                const optionButton = (0, theme_and_dom_1.element)('button', 'agy-overlay-item agy-reasoning-option no-focus-ring');
                optionButton.type = 'button';
                optionButton.setAttribute('role', 'menuitemradio');
                optionButton.dataset.effort = value;
                optionButton.setAttribute('aria-checked', String(isSelected));
                const optionLabel = value || entry.defaultReasoningEffort ? caption : (0, i18n_1.message)('common.effortDefault');
                const labelSpan = (0, theme_and_dom_1.element)('span', 'agy-reasoning-option-label', optionLabel);
                const checkSpan = (0, theme_and_dom_1.element)('span', 'agy-reasoning-check');
                checkSpan.setAttribute('aria-hidden', 'true');
                checkSpan.dataset.selected = String(isSelected);
                if (isSelected)
                    checkSpan.append((0, theme_and_dom_1.createCheckIcon)(iconSource));
                optionButton.append(labelSpan, checkSpan);
                const activate = (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void saveReasoningEffort(modelName, value, row, valueNode, trigger, panel, errorNode);
                };
                optionButton.addEventListener('click', activate);
                optionButton.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ')
                        activate(e);
                });
                optionButtons.push(optionButton);
                optionsWrap.append(optionButton);
            }
            panel.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && tooltipPinned) {
                    e.preventDefault();
                    e.stopPropagation();
                    tooltipPinned = false;
                    setTooltipVisible(false);
                    return;
                }
                if (e.key === 'Escape' || e.key === 'ArrowLeft') {
                    e.preventDefault();
                    e.stopPropagation();
                    tooltipPinned = false;
                    setTooltipVisible(false);
                    closeReasoningPanel(true);
                    return;
                }
                if ((e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') &&
                    optionButtons.length) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.key === 'Home') {
                        optionButtons[0]?.focus({ preventScroll: true });
                        return;
                    }
                    if (e.key === 'End') {
                        optionButtons[optionButtons.length - 1]?.focus({ preventScroll: true });
                        return;
                    }
                    const currentIndex = optionButtons.indexOf(document.activeElement);
                    const delta = e.key === 'ArrowDown' ? 1 : -1;
                    const nextIndex = currentIndex < 0 ? 0 : (currentIndex + delta + optionButtons.length) % optionButtons.length;
                    optionButtons[nextIndex]?.focus({ preventScroll: true });
                }
            });
            panel.append(panelHeader, optionsWrap, errorNode);
            if (showPopover) {
                menu.append(panel);
            }
            else {
                (document.body || menu).append(panel);
            }
            applyPanelTheme(panel, panelHeader, optionButtons);
            if (showPopover) {
                try {
                    showPopover();
                }
                catch {
                    // Remove popover attribute so UA `[popover]:not(:popover-open)` never hides the fixed fallback,
                    // and move to document.body so transformed or overflow-clipped menus cannot clip it.
                    panel.removeAttribute('popover');
                    if (document.body && panel.parentElement !== document.body) {
                        document.body.append(panel);
                    }
                }
            }
            if (panel.parentElement === document.body) {
                ensureBodyPanelZIndex(panel);
            }
            positionReasoningPanel(panel, row);
            setTriggerExpanded(trigger, true);
            row.dataset.agyEffortOpen = 'true';
            activePanel = { row, valueNode, trigger, panel, modelName, returnFocusTarget };
            if (!prefersReducedMotion) {
                void panel.offsetWidth;
                if (typeof window.requestAnimationFrame === 'function') {
                    cancelEnterAnimation();
                    enterFrameOuter = window.requestAnimationFrame(() => {
                        enterFrameOuter = undefined;
                        if (disposed || activePanel?.panel !== panel || !panel.isConnected)
                            return;
                        enterFrameInner = window.requestAnimationFrame(() => {
                            enterFrameInner = undefined;
                            if (disposed || activePanel?.panel !== panel || !panel.isConnected)
                                return;
                            panel.removeAttribute('data-starting-style');
                        });
                    });
                }
                else {
                    panel.removeAttribute('data-starting-style');
                }
            }
            if (focusOption) {
                const initialFocus = optionButtons.find((btn) => btn.getAttribute('aria-checked') === 'true') || optionButtons[0];
                initialFocus?.focus({ preventScroll: true });
            }
        };
        const toggleReasoningPanel = (row, valueNode, trigger, modelName, returnFocusTarget) => {
            cancelHoverOpen();
            if (activePanel?.row === row) {
                activePanel.returnFocusTarget = returnFocusTarget;
                closeReasoningPanel(true);
                return;
            }
            openReasoningPanel(row, valueNode, trigger, modelName, true, returnFocusTarget);
        };
        const sampleStyle = () => {
            const own = (0, theme_and_dom_1.sampleNativeMutedEffortStyle)(menu);
            if (Object.keys(own).length)
                return own;
            const fallback = fallbackStyleMenu();
            return fallback ? (0, theme_and_dom_1.sampleNativeMutedEffortStyle)(fallback) : {};
        };
        let nativeEffortStyle = sampleStyle();
        let sampledRowColGap;
        const applyEffortValueStyle = (valueNode, row) => {
            if (!(0, theme_and_dom_1.hasNativeAntigravityTheme)()) {
                if (nativeEffortStyle.color && valueNode.style.color !== nativeEffortStyle.color)
                    valueNode.style.color = nativeEffortStyle.color;
                if (nativeEffortStyle.opacity && valueNode.style.opacity !== nativeEffortStyle.opacity)
                    valueNode.style.opacity = nativeEffortStyle.opacity;
                if (nativeEffortStyle.fontSize && valueNode.style.fontSize !== nativeEffortStyle.fontSize)
                    valueNode.style.fontSize = nativeEffortStyle.fontSize;
                if (nativeEffortStyle.fontWeight && valueNode.style.fontWeight !== nativeEffortStyle.fontWeight)
                    valueNode.style.fontWeight = nativeEffortStyle.fontWeight;
                if (nativeEffortStyle.fontFamily && valueNode.style.fontFamily !== nativeEffortStyle.fontFamily)
                    valueNode.style.fontFamily = nativeEffortStyle.fontFamily;
                if (nativeEffortStyle.lineHeight && valueNode.style.lineHeight !== nativeEffortStyle.lineHeight)
                    valueNode.style.lineHeight = nativeEffortStyle.lineHeight;
                if (nativeEffortStyle.letterSpacing && valueNode.style.letterSpacing !== nativeEffortStyle.letterSpacing)
                    valueNode.style.letterSpacing = nativeEffortStyle.letterSpacing;
            }
            if (typeof nativeEffortStyle.gapPx === 'number') {
                if (sampledRowColGap === undefined) {
                    sampledRowColGap = parseFloat(window.getComputedStyle(row).columnGap) || 0;
                }
                const nextMarginLeft = `${Math.max(0, nativeEffortStyle.gapPx - sampledRowColGap)}px`;
                if (valueNode.style.marginLeft !== nextMarginLeft)
                    valueNode.style.marginLeft = nextMarginLeft;
            }
        };
        const accessoryDisposers = new Map();
        const pruneDetachedAccessories = () => {
            for (const [node, dispose] of accessoryDisposers) {
                if (!node.isConnected) {
                    dispose();
                    accessoryDisposers.delete(node);
                }
            }
        };
        const disposeRowAccessories = (row) => {
            row.querySelectorAll(':scope > [data-agy-effort-accessory]').forEach((node) => {
                accessoryDisposers.get(node)?.();
                accessoryDisposers.delete(node);
            });
        };
        const hasPrecedingVisibleText = (row, target) => {
            for (const child of Array.from(row.childNodes)) {
                if (child === target)
                    return false;
                if (child.nodeType === Node.TEXT_NODE && (child.textContent || '').trim())
                    return true;
                if (child instanceof Element && !isIgnoredRowChild(child) && (0, theme_and_dom_1.rowOriginalText)(child).trim().length > 0) {
                    return true;
                }
            }
            return false;
        };
        const syncSelectedAccessory = (row) => {
            let accessory = row.querySelector(':scope > .ml-auto.shrink-0') ||
                row.querySelector(':scope > [data-testid="menu-item-check"]');
            if (!accessory &&
                (row.getAttribute('aria-checked') === 'true' ||
                    row.getAttribute('aria-selected') === 'true' ||
                    row.getAttribute('data-state') === 'checked')) {
                const directChildren = Array.from(row.children).filter((child) => child instanceof HTMLElement &&
                    !child.classList.contains('agy-custom-model-icon') &&
                    !child.classList.contains('agy-reasoning-control') &&
                    !child.classList.contains('agy-reasoning-panel'));
                const lastChild = directChildren.length ? directChildren[directChildren.length - 1] : undefined;
                if (lastChild &&
                    !lastChild.textContent?.trim() &&
                    lastChild.querySelector('svg') &&
                    hasPrecedingVisibleText(row, lastChild)) {
                    accessory = lastChild;
                }
            }
            const hasNativeCheck = !!accessory && !accessory.textContent?.trim() && !!accessory.querySelector('svg');
            if (hasNativeCheck && accessory) {
                row.querySelectorAll(':scope > [data-agy-effort-accessory]').forEach((node) => {
                    if (node !== accessory) {
                        accessoryDisposers.get(node)?.();
                        accessoryDisposers.delete(node);
                    }
                });
                accessory.setAttribute('data-agy-effort-accessory', '');
                row.dataset.agyEffortSelected = 'true';
                return accessory;
            }
            disposeRowAccessories(row);
            delete row.dataset.agyEffortSelected;
            return null;
        };
        const bindAccessoryToggle = (accessory, row, valueNode, trigger, modelName) => {
            if (!accessory || accessoryDisposers.has(accessory))
                return;
            const onAccessoryClick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!savingReasoning)
                    toggleReasoningPanel(row, valueNode, trigger, modelName, row);
            };
            const stopAccessoryPointer = (e) => e.stopPropagation();
            for (const evt of ['pointerdown', 'mousedown', 'mouseup']) {
                accessory.addEventListener(evt, stopAccessoryPointer);
            }
            accessory.addEventListener('click', onAccessoryClick);
            accessoryDisposers.set(accessory, () => {
                for (const evt of ['pointerdown', 'mousedown', 'mouseup']) {
                    accessory.removeEventListener(evt, stopAccessoryPointer);
                }
                accessory.removeEventListener('click', onAccessoryClick);
                accessory.removeAttribute('data-agy-effort-accessory');
            });
        };
        const syncReasoningControls = (forceLabels = false) => {
            if (!pickerModels || !pickerVisible(menu))
                return;
            pruneDetachedAccessories();
            if (!Object.keys(nativeEffortStyle).length) {
                nativeEffortStyle = sampleStyle();
            }
            const matched = matchPickerRows(items(), pickerModels, menu);
            for (const [row, dispose] of rowDisposers) {
                const entry = matched.get(row);
                if (entry &&
                    row.querySelector(':scope > .agy-reasoning-control')?.getAttribute('data-model-name') === entry.name)
                    continue;
                if (activePanel?.row === row)
                    closeReasoningPanel();
                dispose();
                rowDisposers.delete(row);
            }
            for (const [row, entry] of matched) {
                if (row.getAttribute('data-agy-reasoning-row') !== '1')
                    row.setAttribute('data-agy-reasoning-row', '1');
                const selectedAccessory = syncSelectedAccessory(row);
                const existingControl = row.querySelector(':scope > .agy-reasoning-control');
                if (existingControl && existingControl.dataset.modelName === entry.name) {
                    const valueNode = existingControl.querySelector('.agy-reasoning-value');
                    const trigger = existingControl.querySelector('.agy-reasoning-trigger');
                    if (valueNode && trigger) {
                        bindAccessoryToggle(selectedAccessory, row, valueNode, trigger, entry.name);
                        if (forceLabels || !savingReasoning) {
                            applyEffortValueStyle(valueNode, row);
                            (0, theme_and_dom_1.renderReasoningLabel)(valueNode, trigger, entry);
                        }
                    }
                    continue;
                }
                const control = (0, theme_and_dom_1.element)('span', 'agy-reasoning-control');
                (0, i18n_1.protectUiRoot)(control);
                control.dataset.modelName = entry.name;
                const valueNode = (0, theme_and_dom_1.element)('span', 'agy-reasoning-value');
                applyEffortValueStyle(valueNode, row);
                const insideNativeButton = row.tagName === 'BUTTON' || Boolean(row.closest('button'));
                const trigger = insideNativeButton
                    ? (0, theme_and_dom_1.element)('span', 'agy-reasoning-trigger no-focus-ring')
                    : (0, theme_and_dom_1.element)('button', 'agy-reasoning-trigger no-focus-ring');
                const returnFocusTarget = insideNativeButton ? row : trigger;
                if (trigger instanceof HTMLButtonElement) {
                    trigger.type = 'button';
                    trigger.setAttribute('aria-haspopup', 'menu');
                    trigger.setAttribute('aria-expanded', 'false');
                }
                else {
                    // Never nest interactive role="button" / tabindex inside a native <button>;
                    // mouse clicks still hit this trigger while the outer <button> owns keyboard focus (ArrowRight).
                    trigger.setAttribute('aria-hidden', 'true');
                }
                (0, theme_and_dom_1.renderReasoningLabel)(valueNode, trigger, entry);
                const chevronSource = hasNativeModelEffortRow(menu) ? menu : fallbackStyleMenu() || menu;
                trigger.append((0, theme_and_dom_1.createChevronIcon)(chevronSource));
                for (const evt of ['pointerdown', 'mousedown', 'mouseup']) {
                    trigger.addEventListener(evt, (e) => e.stopPropagation());
                }
                trigger.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!savingReasoning)
                        toggleReasoningPanel(row, valueNode, trigger, entry.name, returnFocusTarget);
                });
                bindAccessoryToggle(selectedAccessory, row, valueNode, trigger, entry.name);
                trigger.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!savingReasoning)
                            toggleReasoningPanel(row, valueNode, trigger, entry.name, returnFocusTarget);
                    }
                    else if (e.key === 'ArrowRight') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!savingReasoning)
                            openReasoningPanel(row, valueNode, trigger, entry.name, true, returnFocusTarget);
                    }
                    else if ((e.key === 'Escape' || e.key === 'ArrowLeft') && activePanel?.row === row) {
                        e.preventDefault();
                        e.stopPropagation();
                        closeReasoningPanel(true);
                    }
                });
                const disposeRowIcon = (0, theme_and_dom_1.mountCustomRowIcon)(row);
                const onRowMouseEnter = () => {
                    cancelHoverClose();
                    if (savingReasoning)
                        return;
                    if (activePanel?.row === row) {
                        cancelHoverOpen();
                        return;
                    }
                    if (hoverOpenRow === row && hoverOpenTimer !== undefined)
                        return;
                    cancelHoverOpen();
                    hoverOpenRow = row;
                    hoverOpenTimer = setTimeout(() => {
                        hoverOpenTimer = undefined;
                        hoverOpenRow = undefined;
                        if (disposed || savingReasoning || !row.isConnected || !pickerVisible(menu) || !pickerVisible(row))
                            return;
                        openReasoningPanel(row, valueNode, trigger, entry.name, false, row);
                    }, HOVER_OPEN_DELAY_MS);
                };
                const onRowMouseLeave = (e) => {
                    if (hoverOpenRow === row)
                        cancelHoverOpen();
                    if (!savingReasoning && activePanel?.row === row)
                        scheduleHoverClose(e.relatedTarget);
                };
                const onRowKeyDown = (e) => {
                    if (e.key === 'ArrowRight' && !savingReasoning) {
                        e.preventDefault();
                        e.stopPropagation();
                        openReasoningPanel(row, valueNode, trigger, entry.name, true, row);
                    }
                };
                row.addEventListener('mouseenter', onRowMouseEnter);
                row.addEventListener('mouseleave', onRowMouseLeave);
                row.addEventListener('keydown', onRowKeyDown);
                rowDisposers.set(row, () => {
                    if (hoverOpenRow === row)
                        cancelHoverOpen();
                    row.removeEventListener('mouseenter', onRowMouseEnter);
                    row.removeEventListener('mouseleave', onRowMouseLeave);
                    row.removeEventListener('keydown', onRowKeyDown);
                    disposeRowAccessories(row);
                    disposeRowIcon();
                    row.removeAttribute('data-agy-reasoning-row');
                    delete row.dataset.agyEffortSelected;
                    delete row.dataset.agyEffortOpen;
                    control.remove();
                });
                control.append(valueNode, trigger);
                row.append(control);
            }
        };
        const onMenuMouseOver = (e) => {
            if (savingReasoning)
                return;
            const target = e.target instanceof HTMLElement ? e.target : null;
            if (!target)
                return;
            const otherItem = target.closest('[role="menuitem"], [role="menuitemradio"], [role="option"]');
            if (hoverOpenRow && otherItem && otherItem !== hoverOpenRow && !hoverOpenRow.contains(target)) {
                cancelHoverOpen();
            }
            if (!activePanel || activePanel.panel.contains(target) || activePanel.row.contains(target))
                return;
            if (otherItem && otherItem !== activePanel.row)
                closeReasoningPanel(false);
        };
        const onDocumentPointerDown = (e) => {
            if (savingReasoning)
                return;
            const target = e.target instanceof Node ? e.target : null;
            if (hoverOpenRow && (!target || !hoverOpenRow.contains(target)))
                cancelHoverOpen();
            if (!activePanel)
                return;
            if (target && (activePanel.panel.contains(target) || activePanel.row.contains(target)))
                return;
            closeReasoningPanel(false);
        };
        const onViewportChange = () => {
            if (!activePanel)
                return;
            if (!activePanel.row.isConnected || !pickerVisible(activePanel.row) || !pickerVisible(menu)) {
                closeReasoningPanel(false);
                return;
            }
            positionReasoningPanel(activePanel.panel, activePanel.row);
        };
        menu.addEventListener('mouseover', onMenuMouseOver);
        document.addEventListener('pointerdown', onDocumentPointerDown);
        window.addEventListener('resize', onViewportChange);
        window.addEventListener('scroll', onViewportChange, true);
        const update = () => {
            if (disposed)
                return;
            for (const node of Array.from(displays.keys())) {
                if (!node.isConnected)
                    displays.delete(node);
            }
            if (input && empty) {
                const query = input.value.trim().toLowerCase();
                let matches = 0;
                for (const node of items()) {
                    const matched = !query || (0, theme_and_dom_1.rowOriginalText)(node).toLowerCase().includes(query);
                    if (matched) {
                        if (displays.has(node))
                            restore(node);
                        if (pickerVisible(node))
                            matches++;
                    }
                    else if (!displays.has(node)) {
                        displays.set(node, {
                            value: node.style.getPropertyValue('display'),
                            priority: node.style.getPropertyPriority('display'),
                        });
                        node.style.setProperty('display', 'none', 'important');
                    }
                }
                const hidden = !query || matches > 0;
                if (empty.hidden !== hidden)
                    empty.hidden = hidden;
            }
            if (hoverOpenRow && (!hoverOpenRow.isConnected || !pickerVisible(hoverOpenRow))) {
                cancelHoverOpen();
            }
            if (activePanel && (!activePanel.row.isConnected || !pickerVisible(activePanel.row))) {
                closeReasoningPanel(false);
            }
            syncReasoningControls();
            if (includeSearch && pickerModels)
                syncOrchestratorSummaryRow(menu, pickerModels);
            if (activePanel)
                positionReasoningPanel(activePanel.panel, activePanel.row);
        };
        if (box && input) {
            const searchInput = input;
            for (const event of ['pointerdown', 'mousedown', 'click'])
                box.addEventListener(event, (e) => e.stopPropagation());
            searchInput.addEventListener('input', update);
            searchInput.addEventListener('keydown', (event) => {
                if (event.key === 'Escape' && !searchInput.value)
                    return;
                event.stopPropagation();
                if (event.key === 'Escape') {
                    event.preventDefault();
                    searchInput.value = '';
                    update();
                }
                else if (event.key === 'Enter' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    const first = items().find((node) => pickerVisible(node) &&
                        node.getAttribute('aria-disabled') !== 'true' &&
                        !node.disabled);
                    if (event.key === 'Enter')
                        first?.click();
                    else
                        first?.focus();
                }
            });
        }
        const setModels = (models) => {
            if (disposed || !pickerVisible(menu))
                return;
            pickerModels = models.filter((entry) => entry && entry.enabled !== false);
            syncReasoningControls(true);
            if (includeSearch)
                syncOrchestratorSummaryRow(menu, pickerModels);
        };
        const refresh = async () => {
            const models = await getCustomModelsForInjection();
            if (disposed || !pickerVisible(menu))
                return;
            setModels(models);
        };
        let focusTimer;
        const controller = {
            menu,
            includeSearch,
            update,
            setModels,
            refresh,
            closePanel: closeReasoningPanel,
            cleanup: () => {
                disposed = true;
                if (focusTimer) {
                    clearTimeout(focusTimer);
                    focusTimer = undefined;
                }
                closeReasoningPanel(false);
                menu.removeEventListener('mouseover', onMenuMouseOver);
                document.removeEventListener('pointerdown', onDocumentPointerDown);
                window.removeEventListener('resize', onViewportChange);
                window.removeEventListener('scroll', onViewportChange, true);
                for (const dispose of rowDisposers.values())
                    dispose();
                rowDisposers.clear();
                for (const dispose of accessoryDisposers.values())
                    dispose();
                accessoryDisposers.clear();
                for (const node of Array.from(displays.keys())) {
                    if (node.isConnected)
                        restore(node);
                    else
                        displays.delete(node);
                }
                displays.clear();
                if (includeSearch) {
                    menu.querySelectorAll('.agy-trigger-effort').forEach((node) => node.remove());
                }
                box?.remove();
                empty?.remove();
            },
        };
        // Mount reasoning controls synchronously from warm cache to eliminate visible pop-in flicker.
        if (pickerModels) {
            syncReasoningControls();
            if (includeSearch)
                syncOrchestratorSummaryRow(menu, pickerModels);
        }
        if (!state.customModelsCache.ts || Date.now() - state.customModelsCache.ts >= 30000) {
            void refresh();
        }
        if (includeSearch && box && input) {
            const searchBox = box;
            const searchInput = input;
            focusTimer = setTimeout(() => {
                focusTimer = undefined;
                if (!disposed &&
                    searchBox.isConnected &&
                    pickerVisible(menu) &&
                    !activePanel &&
                    !document.activeElement?.closest('.agy-reasoning-control, .agy-reasoning-panel')) {
                    searchInput.focus();
                }
            }, 0);
        }
        return controller;
    }
    function checkModelPickerSearch() {
        if (pickerSearch) {
            if (pickerVisible(pickerSearch.menu) && !isExcludedMenu(pickerSearch.menu)) {
                pickerSearch.update();
            }
            else {
                pickerSearch.cleanup();
                pickerSearch = undefined;
            }
        }
        for (const [subMenu, controller] of Array.from(secondaryPickers.entries())) {
            if (subMenu !== pickerSearch?.menu && pickerVisible(subMenu) && !isExcludedMenu(subMenu)) {
                controller.update();
            }
            else {
                controller.cleanup();
                secondaryPickers.delete(subMenu);
            }
        }
        const menus = Array.from(document.querySelectorAll('[role="menu"], [role="listbox"]'));
        if (!pickerSearch) {
            const primary = menus.find((candidate) => !secondaryPickers.has(candidate) && !isExcludedMenu(candidate) && isPrimaryModelMenu(candidate));
            if (primary) {
                pickerSearch = mountPickerMenuController(primary, true);
            }
        }
        const enabledModels = currentCachedEnabledModels();
        for (const candidate of menus) {
            if (candidate === pickerSearch?.menu || secondaryPickers.has(candidate))
                continue;
            if (isExcludedMenu(candidate) || isPrimaryModelMenu(candidate))
                continue;
            if (isSecondaryModelMenu(candidate, enabledModels)) {
                secondaryPickers.set(candidate, mountPickerMenuController(candidate, false));
            }
        }
    }
    function buildUniqueCustomLabelMap(enabledModels) {
        const baseLabelCounts = new Map();
        const disambigCounts = new Map();
        for (const entry of enabledModels) {
            const baseLabel = String(entry.displayName || entry.name).trim();
            if (baseLabel)
                baseLabelCounts.set(baseLabel, (baseLabelCounts.get(baseLabel) || 0) + 1);
            const disambig = `${baseLabel} (${String(entry.name).replace(/^models\//, '')})`;
            disambigCounts.set(disambig, (disambigCounts.get(disambig) || 0) + 1);
        }
        const uniqueByLabel = new Map();
        for (const entry of enabledModels) {
            if (state.ambiguousCustomModels.has(entry.name))
                continue;
            const baseLabel = String(entry.displayName || entry.name).trim();
            const resolved = (typeof entry.catalogDisplayName === 'string' && entry.catalogDisplayName.trim()) ||
                state.customCatalogLabels.get(entry.name);
            if (baseLabel &&
                baseLabelCounts.get(baseLabel) === 1 &&
                !state.knownNativeLabels.has(baseLabel) &&
                (!resolved || resolved === baseLabel)) {
                uniqueByLabel.set(baseLabel, entry);
            }
        }
        for (const entry of enabledModels) {
            if (state.ambiguousCustomModels.has(entry.name))
                continue;
            const baseLabel = String(entry.displayName || entry.name).trim();
            const disambig = `${baseLabel} (${String(entry.name).replace(/^models\//, '')})`;
            const resolved = (typeof entry.catalogDisplayName === 'string' && entry.catalogDisplayName.trim()) ||
                state.customCatalogLabels.get(entry.name);
            if (disambigCounts.get(disambig) === 1 &&
                !baseLabelCounts.has(disambig) &&
                !state.knownNativeLabels.has(disambig) &&
                (!resolved || resolved === disambig)) {
                uniqueByLabel.set(disambig, entry);
            }
            if (resolved &&
                resolved !== baseLabel &&
                !state.knownNativeLabels.has(resolved) &&
                !uniqueByLabel.has(resolved)) {
                uniqueByLabel.set(resolved, entry);
            }
        }
        return uniqueByLabel;
    }
    function triggerOriginalText(node) {
        return (0, theme_and_dom_1.readTextExcluding)(node, (el) => el.classList.contains('agy-trigger-effort'));
    }
    function resolveCustomModelByLabel(rawLabel, uniqueByLabel, enabledModels) {
        const label = rawLabel.trim();
        if (!label || state.knownNativeLabels.has(label))
            return undefined;
        return uniqueByLabel.get(label) || matchUniqueNumberedDisambig(label, enabledModels);
    }
    function mountTriggerEffortBadge(container, host, matched) {
        const existingAll = Array.from(container.querySelectorAll('.agy-trigger-effort'));
        if (!(0, theme_and_dom_1.supportsReasoningEffort)(matched, state.providersCache)) {
            for (const el of existingAll)
                el.remove();
            return;
        }
        const effortMsg = (0, i18n_1.message)('picker.triggerEffortBadge', { effort: (0, theme_and_dom_1.savedEffortMessage)(matched) });
        const reusable = existingAll.find((el) => el.parentElement === host);
        const effortEl = reusable || (0, theme_and_dom_1.element)('span', 'opacity-70 agy-trigger-effort');
        (0, i18n_1.protectUiRoot)(effortEl);
        for (const el of existingAll) {
            if (el !== effortEl)
                el.remove();
        }
        (0, i18n_1.setUiElementText)(effortEl, effortMsg);
        if (effortEl.parentElement !== host)
            host.append(effortEl);
    }
    function syncSettingsCardEffortPill(updated) {
        const cardRow = Array.from(document.querySelectorAll('#agy-custom-models-content [data-model-name]')).find((item) => item.dataset.modelName === updated.name);
        const metaRow = cardRow?.querySelector('.agy-row-meta');
        if (!metaRow)
            return;
        const existingPill = metaRow.querySelector('.agy-pill[data-custgrav-role="effort-pill"]') ||
            Array.from(metaRow.querySelectorAll('.agy-pill')).find((pill) => /^(?:Effort|Mức suy luận):\s/i.test((pill.textContent || '').trim()));
        if (updated.reasoningEffort || updated.defaultReasoningEffort) {
            const nextMsg = (0, i18n_1.message)('models.effortPill', { effort: (0, theme_and_dom_1.savedEffortMessage)(updated) });
            if (existingPill) {
                existingPill.dataset.custgravRole = 'effort-pill';
                (0, i18n_1.setUiElementText)(existingPill, nextMsg);
            }
            else {
                const nextPill = (0, theme_and_dom_1.element)('span', 'agy-pill', nextMsg);
                nextPill.dataset.custgravRole = 'effort-pill';
                const statusPill = metaRow.querySelector('.agy-pill-status');
                if (statusPill)
                    statusPill.after(nextPill);
                else
                    metaRow.prepend(nextPill);
            }
        }
        else {
            existingPill?.remove();
        }
    }
    function syncOrchestratorCompositeHost(container, uniqueByLabel, enabledModels) {
        const leafNodes = Array.from(container.querySelectorAll('span, div')).filter((el) => !el.classList.contains('agy-trigger-effort') &&
            !el.classList.contains('agy-custom-model-icon') &&
            Array.from(el.children).every((child) => child.classList.contains('agy-trigger-effort') || child.tagName.toLowerCase() === 'svg') &&
            Boolean(triggerOriginalText(el).trim()));
        const hasLeadingOrchestratorLeaf = leafNodes.length >= 2 && /^Orchestrator$/i.test(triggerOriginalText(leafNodes[0]).trim());
        const fullText = triggerOriginalText(container).trim();
        if (!hasLeadingOrchestratorLeaf && !/^Orchestrator\s+\S/i.test(fullText))
            return false;
        let targetHost;
        let matched;
        for (let i = hasLeadingOrchestratorLeaf ? 1 : 0; i < leafNodes.length; i++) {
            const candidate = leafNodes[i];
            const text = triggerOriginalText(candidate).trim();
            if (!text || /^Orchestrator$/i.test(text))
                continue;
            const found = resolveCustomModelByLabel(text, uniqueByLabel, enabledModels);
            if (!found)
                continue;
            const trailing = leafNodes.slice(i + 1);
            const hasTrailingEffort = trailing.some((el) => NATIVE_EFFORT_WORD_RE.test(triggerOriginalText(el).trim()));
            if (hasTrailingEffort)
                return false;
            targetHost = candidate;
            matched = found;
            break;
        }
        if (!matched || !targetHost) {
            const flatMatch = /^Orchestrator\s+(.+)$/i.exec(fullText);
            const remainder = flatMatch ? flatMatch[1].trim() : '';
            const found = remainder ? resolveCustomModelByLabel(remainder, uniqueByLabel, enabledModels) : undefined;
            if (!found)
                return false;
            matched = found;
            const textBearingChildSpan = Array.from(container.querySelectorAll(':scope > span:not([data-icon]):not(.google-symbols):not(.agy-custom-model-icon)')).find((span) => Boolean(triggerOriginalText(span).trim()));
            const whitespaceSpan = container.querySelector(':scope > span.whitespace-nowrap');
            targetHost =
                (whitespaceSpan && triggerOriginalText(whitespaceSpan).trim() ? whitespaceSpan : undefined) ||
                    textBearingChildSpan ||
                    container;
        }
        (0, theme_and_dom_1.installStyles)();
        container.querySelector('.agy-trigger-icon')?.remove();
        mountTriggerEffortBadge(container, targetHost, matched);
        return true;
    }
    function syncOrchestratorSummaryRow(menu, enabledModels) {
        const uniqueByLabel = buildUniqueCustomLabelMap(enabledModels);
        for (const row of Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]'))) {
            if (!(0, theme_and_dom_1.isOwnedByMenu)(row, menu))
                continue;
            if (row.closest('.agy-reasoning-control, .agy-reasoning-panel'))
                continue;
            if (row.getAttribute('aria-haspopup') !== 'menu')
                continue;
            const text = triggerOriginalText(row).trim();
            if (!/^Orchestrator/i.test(text))
                continue;
            if (!syncOrchestratorCompositeHost(row, uniqueByLabel, enabledModels)) {
                row.querySelectorAll('.agy-trigger-effort').forEach((el) => el.remove());
            }
        }
    }
    function syncModelTriggerEffort(sourceModels) {
        if (sourceModels !== undefined) {
            modelsCacheEpoch++;
            inFlightModelsFetch = undefined;
        }
        const composerTriggers = Array.from(document.querySelectorAll('[data-testid="model-selector-trigger"]')).filter((node) => !node.closest('#agy-modal-overlay, #agy-custom-models-section'));
        const roleTriggers = findRoleSelectorTriggers();
        const triggers = [...composerTriggers, ...roleTriggers];
        const rawModels = sourceModels ?? (state.customModelsCache.models.length ? state.customModelsCache.models : (0, theme_and_dom_1.readPickerModelCache)());
        const enabledModels = rawModels.filter((entry) => entry && entry.enabled !== false);
        if (!enabledModels.length && !state.customModelsCache.ts && !sourceModels)
            return;
        if (pickerSearch && pickerVisible(pickerSearch.menu)) {
            syncOrchestratorSummaryRow(pickerSearch.menu, enabledModels);
        }
        if (!triggers.length)
            return;
        const uniqueById = buildUniqueCustomIdMap(enabledModels);
        const uniqueByLabel = buildUniqueCustomLabelMap(enabledModels);
        for (const trigger of triggers) {
            if (syncOrchestratorCompositeHost(trigger, uniqueByLabel, enabledModels))
                continue;
            const labelHost = trigger.querySelector(':scope > span.whitespace-nowrap') ||
                trigger.querySelector(':scope > span:not([data-icon]):not(.google-symbols):not(.agy-custom-model-icon)') ||
                trigger.querySelector(':scope > span:not(.agy-custom-model-icon)') ||
                trigger;
            const existingEffort = trigger.querySelector('.agy-trigger-effort');
            const existingIcon = trigger.querySelector('.agy-trigger-icon');
            const hasNativeEffort = Array.from(labelHost.querySelectorAll('.opacity-70')).some((el) => !el.classList.contains('agy-trigger-effort'));
            if (hasNativeEffort) {
                existingEffort?.remove();
                existingIcon?.remove();
                continue;
            }
            const triggerNativeId = rowNativeIdentifier(trigger);
            const attrLabel = trigger.getAttribute('data-model-label')?.trim() || '';
            const textLabel = triggerOriginalText(labelHost).trim();
            let matched;
            if (triggerNativeId) {
                matched = uniqueById.get(triggerNativeId);
            }
            else if (!(attrLabel && state.knownNativeLabels.has(attrLabel)) &&
                !(textLabel && state.knownNativeLabels.has(textLabel))) {
                matched =
                    (attrLabel ? uniqueByLabel.get(attrLabel) : undefined) ||
                        (textLabel ? uniqueByLabel.get(textLabel) : undefined) ||
                        (attrLabel ? matchUniqueNumberedDisambig(attrLabel, enabledModels) : undefined) ||
                        (textLabel ? matchUniqueNumberedDisambig(textLabel, enabledModels) : undefined);
            }
            if (!matched) {
                existingEffort?.remove();
                existingIcon?.remove();
                continue;
            }
            (0, theme_and_dom_1.installStyles)();
            const hasNativeLeadingIcon = Array.from(trigger.children).some((child) => child !== labelHost &&
                child !== existingIcon &&
                (child.compareDocumentPosition(labelHost) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
                Boolean(child.querySelector('svg') || child.tagName.toLowerCase() === 'svg'));
            if (!hasNativeLeadingIcon && !existingIcon) {
                const iconWrap = (0, theme_and_dom_1.createCustomModelIconWrap)('agy-trigger-icon');
                if (labelHost !== trigger && labelHost.parentElement === trigger) {
                    trigger.insertBefore(iconWrap, labelHost);
                }
                else {
                    trigger.prepend(iconWrap);
                }
            }
            mountTriggerEffortBadge(trigger, labelHost, matched);
        }
    }
    const IGNORED_MUTATION_SELECTOR = '[data-agy-powertools-root], .pt-tip-pop, [data-markdown-root], [data-testid="planner-response-text"], ' +
        '[contenteditable="true"], #agy-byok-notice, #agy-modal-overlay, .agy-modal-overlay, #agy-update-toast, #agy-ui-tooltip, .agy-ui-tooltip, .agy-clipboard-proxy, .agy-custom-model-icon, .agy-trigger-effort, .agy-reasoning-control, .agy-reasoning-panel, .agy-model-search-box, .agy-model-no-results';
    function mutationTargetElement(record) {
        return record.target instanceof HTMLElement
            ? record.target
            : record.target instanceof Node
                ? record.target.parentElement
                : null;
    }
    function isOnlyTriggerEffortMutation(record) {
        if (record.type !== 'childList')
            return false;
        const added = Array.from(record.addedNodes);
        const removed = Array.from(record.removedNodes);
        if (!added.length && !removed.length)
            return false;
        return [...added, ...removed].every((node) => node instanceof HTMLElement &&
            (node.classList.contains('agy-trigger-effort') || node.classList.contains('agy-custom-model-icon')));
    }
    function isIgnoredMutationRecord(record) {
        if (isOnlyTriggerEffortMutation(record))
            return true;
        const target = mutationTargetElement(record);
        if (!target || target.closest(IGNORED_MUTATION_SELECTOR) || target.closest('#agy-custom-models-section'))
            return true;
        if (record.type === 'childList') {
            const nodes = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
            if (nodes.length > 0 &&
                nodes.every((node) => node instanceof HTMLElement && Boolean(node.closest(IGNORED_MUTATION_SELECTOR)))) {
                return true;
            }
        }
        return false;
    }
    function mutationTouchesTrigger(mutations) {
        const settingsRoot = findSettingsRoot();
        for (const record of mutations) {
            const target = mutationTargetElement(record);
            if (target?.closest('[data-testid="model-selector-trigger"]'))
                return true;
            if (settingsRoot &&
                target &&
                settingsRoot.contains(target) &&
                target.closest('button[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"]')) {
                return true;
            }
            if (record.type === 'childList') {
                for (const node of Array.from(record.addedNodes)) {
                    if (!(node instanceof HTMLElement) ||
                        node.classList.contains('agy-trigger-effort') ||
                        node.classList.contains('agy-custom-model-icon')) {
                        continue;
                    }
                    if (node.matches('[data-testid="model-selector-trigger"]') ||
                        node.querySelector('[data-testid="model-selector-trigger"]')) {
                        return true;
                    }
                    if (settingsRoot &&
                        settingsRoot.contains(node) &&
                        (node.matches('button[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"]') ||
                            node.querySelector('button[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"]'))) {
                        return true;
                    }
                }
            }
        }
        return false;
    }
    function mutationTouchesPicker(mutations) {
        const trackedMenus = allActivePickers().map((controller) => controller.menu);
        for (const tracked of trackedMenus) {
            if (!tracked.isConnected)
                return true;
        }
        for (const record of mutations) {
            const target = mutationTargetElement(record);
            for (const tracked of trackedMenus) {
                if (target && (tracked.contains(target) || target.contains(tracked)))
                    return true;
                if (record.type === 'childList') {
                    for (const node of Array.from(record.removedNodes)) {
                        if (node === tracked || (node instanceof HTMLElement && node.contains(tracked)))
                            return true;
                    }
                }
            }
            if (target?.closest('[role="menu"], [role="listbox"]'))
                return true;
            if (record.type === 'attributes') {
                if (target?.matches('[role="menu"], [role="listbox"]'))
                    return true;
                if ((record.attributeName === 'hidden' ||
                    record.attributeName === 'aria-hidden' ||
                    record.attributeName === 'data-state' ||
                    record.attributeName === 'data-open' ||
                    record.attributeName === 'data-closed') &&
                    target?.querySelector('[role="menu"], [role="listbox"]')) {
                    return true;
                }
            }
            else if (record.type === 'childList') {
                for (const node of Array.from(record.addedNodes)) {
                    if (!(node instanceof HTMLElement) || node.classList.contains('agy-reasoning-panel'))
                        continue;
                    if (node.matches('[role="menu"], [role="listbox"]') ||
                        node.querySelector('[role="menu"], [role="listbox"]')) {
                        return true;
                    }
                }
            }
        }
        return false;
    }
    function setupInjectionObserver() {
        teardownInjectionObserver?.();
        teardownInjectionObserver = undefined;
        pageDisposed = false;
        injectCustomModelsSection();
        if (!document.body)
            return;
        syncModelTriggerEffort();
        if (!state.customModelsCache.ts && !document.getElementById('agy-custom-models-section')) {
            void getCustomModelsForInjection();
        }
        checkModelPickerSearch();
        let pending;
        let fleetTimer;
        let dirtyTrigger = false;
        let dirtyPicker = false;
        let pendingSectionCatchUp = false;
        let fleetRefreshDeferred = false;
        let fastSyncFrame;
        let fastSyncTimer;
        const observedStyleTargets = new Set();
        const scheduleSectionCheck = () => {
            if (document.hidden) {
                pendingSectionCatchUp = true;
                return;
            }
            if (pending)
                clearTimeout(pending);
            pending = setTimeout(() => {
                pending = undefined;
                if (document.hidden) {
                    pendingSectionCatchUp = true;
                    return;
                }
                injectCustomModelsSection();
                syncSettingsStyleWatchers();
                syncModelTriggerEffort();
                checkModelPickerSearch();
            }, 150);
        };
        const settingsScopedObserver = new MutationObserver((mutations) => {
            const relevant = mutations.filter((record) => !isIgnoredMutationRecord(record));
            if (!relevant.length)
                return;
            scheduleSectionCheck();
        });
        const syncSettingsStyleWatchers = () => {
            const settingsRoot = findSettingsRoot();
            const section = document.getElementById('agy-custom-models-section');
            const dialog = section?.closest('[role="dialog"]');
            const mount = settingsRoot === document.body ? findSettingsMount() : null;
            const candidates = [settingsRoot, dialog, mount].filter((node) => Boolean(node && node !== document.body));
            for (const target of candidates) {
                if (!observedStyleTargets.has(target)) {
                    observedStyleTargets.add(target);
                    settingsScopedObserver.observe(target, {
                        subtree: true,
                        childList: true,
                        characterData: true,
                        attributes: true,
                        attributeFilter: ['style', 'hidden', 'aria-hidden', 'aria-label'],
                    });
                }
            }
            for (const node of Array.from(observedStyleTargets)) {
                if (!node.isConnected)
                    observedStyleTargets.delete(node);
            }
        };
        syncSettingsStyleWatchers();
        const flushFastSync = () => {
            fastSyncFrame = undefined;
            fastSyncTimer = undefined;
            if (document.hidden)
                return;
            const runTrigger = dirtyTrigger;
            const runPicker = dirtyPicker;
            dirtyTrigger = false;
            dirtyPicker = false;
            if (runTrigger)
                syncModelTriggerEffort();
            if (runPicker)
                checkModelPickerSearch();
        };
        const scheduleFastSync = (touchTrigger, touchPicker) => {
            if (touchTrigger)
                dirtyTrigger = true;
            if (touchPicker)
                dirtyPicker = true;
            if ((!dirtyTrigger && !dirtyPicker) ||
                document.hidden ||
                fastSyncFrame !== undefined ||
                fastSyncTimer !== undefined) {
                return;
            }
            if (typeof window.requestAnimationFrame === 'function') {
                fastSyncFrame = window.requestAnimationFrame(() => flushFastSync());
            }
            else {
                fastSyncTimer = setTimeout(() => flushFastSync(), 16);
            }
        };
        fleetTimer = setInterval(() => {
            if (document.hidden) {
                fleetRefreshDeferred = true;
                return;
            }
            void state.onRefreshFleetQuotas();
        }, 30000);
        const observer = new MutationObserver((mutations) => {
            const relevant = mutations.filter((record) => !isIgnoredMutationRecord(record));
            if (!relevant.length)
                return;
            if (document.hidden) {
                dirtyTrigger = true;
                dirtyPicker = true;
                pendingSectionCatchUp = true;
                return;
            }
            const touchTrigger = mutationTouchesTrigger(relevant);
            const touchPicker = mutationTouchesPicker(relevant);
            if (touchTrigger || touchPicker) {
                scheduleFastSync(touchTrigger, touchPicker);
            }
            scheduleSectionCheck();
        });
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: [
                'hidden',
                'aria-hidden',
                'aria-label',
                'data-state',
                'data-open',
                'data-closed',
                'data-model-label',
            ],
        });
        const onVisibilityChange = () => {
            if (document.hidden)
                return;
            if (pendingSectionCatchUp) {
                pendingSectionCatchUp = false;
                injectCustomModelsSection();
                syncSettingsStyleWatchers();
            }
            if (dirtyTrigger || dirtyPicker)
                flushFastSync();
            if (fleetRefreshDeferred) {
                fleetRefreshDeferred = false;
                void state.onRefreshFleetQuotas();
            }
            void maybeSyncGatewayModels();
        };
        const onWindowFocus = () => {
            if (document.hidden)
                return;
            void maybeSyncGatewayModels();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('focus', onWindowFocus);
        const cleanupObserverBindings = () => {
            observer.disconnect();
            settingsScopedObserver.disconnect();
            observedStyleTargets.clear();
            document.removeEventListener('visibilitychange', onVisibilityChange);
            window.removeEventListener('focus', onWindowFocus);
            window.removeEventListener('pagehide', onPageHide);
            if (fastSyncFrame !== undefined && typeof window.cancelAnimationFrame === 'function') {
                window.cancelAnimationFrame(fastSyncFrame);
                fastSyncFrame = undefined;
            }
            if (fastSyncTimer !== undefined) {
                clearTimeout(fastSyncTimer);
                fastSyncTimer = undefined;
            }
            if (pending !== undefined) {
                clearTimeout(pending);
                pending = undefined;
            }
            if (fleetTimer !== undefined) {
                clearInterval(fleetTimer);
                fleetTimer = undefined;
            }
        };
        const onPageHide = () => {
            pageDisposed = true;
            (0, i18n_1.disposeUiLocale)();
            if (teardownInjectionObserver === cleanupObserverBindings) {
                teardownInjectionObserver = undefined;
            }
            cleanupObserverBindings();
            if (autoUpdateTimer !== undefined) {
                clearTimeout(autoUpdateTimer);
                autoUpdateTimer = undefined;
            }
            for (const timer of activeCopyTimers) {
                clearTimeout(timer);
            }
            activeCopyTimers.clear();
            dismissUpdateToast();
            cleanupAllPickers();
        };
        teardownInjectionObserver = cleanupObserverBindings;
        window.addEventListener('pagehide', onPageHide, { once: true });
    }
    // --- Cached Custom Models for Picker Observer -------------------------
    // Catalog injection happens authoritatively in src/proxy.ts; under Electron
    // contextIsolation: true the preload never monkey-patches window.fetch or XHR.
    async function getCustomModelsForInjection() {
        if (Date.now() - state.customModelsCache.ts < 30000)
            return state.customModelsCache.models;
        if (document.hidden && state.customModelsCache.models.length > 0)
            return state.customModelsCache.models;
        if (inFlightModelsFetch)
            return inFlightModelsFetch;
        const epoch = ++modelsCacheEpoch;
        const task = (async () => {
            try {
                if (!state.providersCache.length) {
                    try {
                        const presets = (0, types_1.assertIpcArray)(await types_1.storageAPI.getPresets(), (0, i18n_1.message)('models.presetsUnavailable'));
                        if (presets.length)
                            state.providersCache = presets;
                    }
                    catch {
                        /* ignore preset cache load failure */
                    }
                }
                const models = (0, types_1.assertIpcArray)(await types_1.storageAPI.getCustomModels(), (0, i18n_1.message)('models.loadError'));
                if (epoch === modelsCacheEpoch) {
                    (0, theme_and_dom_1.syncPickerCache)(state, models);
                    void maybeSyncGatewayModels();
                }
            }
            catch {
                /* ignore */
            }
            finally {
                if (inFlightModelsFetch === task) {
                    inFlightModelsFetch = undefined;
                }
            }
            return state.customModelsCache.models;
        })();
        inFlightModelsFetch = task;
        return task;
    }
    return {
        findSettingsMount,
        injectCustomModelsSection,
        checkModelPickerSearch,
        syncModelTriggerEffort,
        setupInjectionObserver,
        getCustomModelsForInjection,
        notifyConfigChange,
        requestRestart,
    };
}
  },
  './index': function (exports, module) {
Object.defineProperty(exports, "__esModule", { value: true });
/** Entry point for the sandboxed custom-model renderer preload. */
const types_1 = __load("./types");
const i18n_1 = __load("./i18n");
const theme_and_dom_1 = __load("./theme-and-dom");
const google_fleet_panel_1 = __load("./google-fleet-panel");
const model_manager_panel_1 = __load("./model-manager-panel");
const picker_observer_1 = __load("./picker-observer");
window.addEventListener('DOMContentLoaded', () => {
    (0, i18n_1.initUiLocale)((0, theme_and_dom_1.readUiPrefs)().language ?? 'auto');
    const state = (0, types_1.createPreloadState)();
    (0, theme_and_dom_1.setActionBusyGuard)(() => state.fleetBusy);
    const googleFleet = (0, google_fleet_panel_1.createGoogleFleetPanel)(state);
    const modelManager = (0, model_manager_panel_1.createModelManagerPanel)(state, googleFleet);
    const pickerObserver = (0, picker_observer_1.createPickerObserver)(state);
    state.onRenderGoogleFleet = googleFleet.renderGoogleFleet;
    state.onRefreshFleetQuotas = googleFleet.refreshFleetQuotas;
    state.onModelsChanged = modelManager.modelsChanged;
    state.onRenderCustomModelsList = modelManager.renderCustomModelsList;
    state.onOpenModelModal = modelManager.openModelModal;
    state.onOpenImportExport = modelManager.openImportExport;
    state.onDiscoverLocal = modelManager.discoverLocal;
    state.onOpenGateway = modelManager.openGateway;
    state.onOpenDiagnostics = modelManager.openDiagnostics;
    state.onOpenOrchestratorRoles = modelManager.openOrchestratorRoles;
    state.onFindSettingsMount = pickerObserver.findSettingsMount;
    state.onSyncModelTriggerEffort = pickerObserver.syncModelTriggerEffort;
    state.onNotifyConfigChange = pickerObserver.notifyConfigChange;
    state.onRequestRestart = pickerObserver.requestRestart;
    pickerObserver.setupInjectionObserver();
});
  },
};
const __cache = Object.create(null);
function __load(id) {
  if (Object.prototype.hasOwnProperty.call(__cache, id)) return __cache[id].exports;
  const factory = __modules[id];
  if (!factory) throw new Error('Unknown preload module: ' + id);
  const mod = { exports: {} };
  __cache[id] = mod;
  try {
    factory(mod.exports, mod);
  } catch (err) {
    delete __cache[id];
    throw err;
  }
  return mod.exports;
}
__load('./index');
