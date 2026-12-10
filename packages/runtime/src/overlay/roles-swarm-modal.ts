import {
  assertIpcArray,
  assertIpcValue,
  formatErrorMessage,
  requireSuccess,
  storageAPI,
  type ActionResult,
  type CustomModelEntry,
  type EffectiveSwarmSummary,
  type OrchestratorRolesConfigEntry,
  type OrchestratorRolesPayload,
  type PreloadState,
  type SwarmSuggestedMode,
} from './types';
import {
  attachFieldInfo,
  attachTooltip,
  button,
  createFormSection,
  createSegmentedTabs,
  element,
  field,
  openConfirmModal,
  openModal,
  selectField,
  setStatus,
  textAreaField,
} from './theme-and-dom';
import { UiError, UiText, bindUiAttribute, isUiError, message, setUiElementText } from './i18n';
import type { UiMessageKey } from './ui-messages';

export function getSwarmSuggestedMode(config?: OrchestratorRolesConfigEntry | null): SwarmSuggestedMode {
  if (config?.includeCustomInSwarmSuggestedModels !== true) return 'off';
  if (config.swarmSuggestedModels === undefined) return 'all';
  return config.swarmSuggestedModels.length ? 'selected' : 'off';
}

export function isModelInSwarm(
  model: Pick<CustomModelEntry, 'name' | 'enabled'>,
  config?: OrchestratorRolesConfigEntry | null,
): boolean {
  if (model.enabled === false) return false;
  const mode = getSwarmSuggestedMode(config);
  return mode === 'all' || (mode === 'selected' && Boolean(config?.swarmSuggestedModels?.includes(model.name)));
}

export function computeNextSwarmConfigForToggle(
  baseConfig: OrchestratorRolesConfigEntry,
  models: readonly CustomModelEntry[],
  targetModelName: string,
): OrchestratorRolesConfigEntry {
  const matches = models.filter((model) => model.name === targetModelName);
  if (matches.length !== 1 || matches[0].enabled === false) {
    throw new UiError(message('swarm.unavailableOrAmbiguous'));
  }
  const mode = getSwarmSuggestedMode(baseConfig);
  let selected: string[];
  if (mode === 'all') {
    const enabled = models.filter((model) => model.enabled !== false);
    if (enabled.length > 64) throw new UiError(message('swarm.max64Enabled'));
    if (
      enabled.some(
        (model) => model.name !== targetModelName && models.filter((item) => item.name === model.name).length !== 1,
      )
    ) {
      throw new UiError(message('swarm.ambiguousDuplicates'));
    }
    selected = [...new Set(enabled.map((model) => model.name))].filter((name) => name !== targetModelName);
  } else if (mode === 'selected') {
    const current = baseConfig.swarmSuggestedModels ?? [];
    selected = current.includes(targetModelName)
      ? current.filter((name) => name !== targetModelName)
      : [...current, targetModelName];
    if (selected.length > 64) throw new UiError(message('swarm.max64Selected'));
  } else {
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

function verifiedIdentity(model: CustomModelEntry): boolean {
  return model.nativePickerAvailable !== false && Boolean(model.nativeModelId?.trim() && model.nativeCatalogId?.trim());
}

export function computeOverlayEffectiveRoles(
  models: readonly CustomModelEntry[],
  config: OrchestratorRolesConfigEntry,
): { orchestrators: string[]; executors: string[] } {
  const eligible = models.filter((model) => model.enabled !== false && verifiedIdentity(model));
  const groups = new Map<string, Set<string>>();
  const parseGroup = (value: string) => value.match(/^(.+)-(minimal|low|medium|high|xhigh|max|ultra)$/);
  for (const model of eligible) {
    const match = parseGroup(model.nativeCatalogId ?? '');
    if (!match) continue;
    const suffixes = groups.get(match[1]) ?? new Set<string>();
    suffixes.add(match[2]);
    groups.set(match[1], suffixes);
  }
  const calculate = (role: 'orchestrators' | 'executors', singular: 'orchestrator' | 'executor'): string[] => {
    const custom: string[] = [];
    for (const model of eligible) {
      if (!model.nativeRoles?.includes(singular) || !model.nativeCatalogId) continue;
      const id = model.nativeCatalogId;
      const match = parseGroup(id);
      const group = match && (groups.get(match[1])?.size ?? 0) >= 2 ? match[1] : undefined;
      if (config.roleIdMode !== 'group' || !group) custom.push(id);
      if (config.roleIdMode !== 'exact' && group) custom.push(group);
    }
    const excluded = new Set(config.exclude?.[role] ?? []);
    const seed =
      config.mode === 'replace'
        ? []
        : (config.nativeSeeds?.[role] ?? defaultRoles[role]).filter((id) => !excluded.has(id));
    const added = [...(config.pinned?.[role] ?? []), ...custom];
    return [...new Set(config.customPlacement === 'prepend' ? [...added, ...seed] : [...seed, ...added])];
  };
  return { orchestrators: calculate('orchestrators', 'orchestrator'), executors: calculate('executors', 'executor') };
}

export function computeOverlayEffectiveSwarm(
  models: readonly CustomModelEntry[],
  config: OrchestratorRolesConfigEntry,
  serverSummary?: EffectiveSwarmSummary,
): EffectiveSwarmSummary {
  if (serverSummary) return serverSummary;
  const mode = getSwarmSuggestedMode(config);
  const worker = config.swarmDefaultWorkerModel?.trim();
  const alias = worker?.replace(/^models\//, '') ?? '';
  const tail = (value: string) => value.slice(value.lastIndexOf('/') + 1);
  const tiers = worker
    ? [
        models.filter((model) => model.name === worker),
        ...(alias.trim()
          ? [
              models.filter(
                (model) => typeof model.nativeCatalogId === 'string' && model.nativeCatalogId.trim() === alias,
              ),
              models.filter(
                (model) =>
                  model.name === `models/${alias}` ||
                  [model.displayName, model.externalModelName].some((value) => value === worker || value === alias),
              ),
              ...(tail(alias).length > 0
                ? [
                    models.filter((model) =>
                      [model.name, model.externalModelName].some(
                        (value) => typeof value === 'string' && tail(value) === tail(alias),
                      ),
                    ),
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
  const suggestedModels: string[] = [];
  const suggestedCatalogIds: string[] = [];
  const unavailableModels: string[] = [];
  const names =
    mode === 'selected'
      ? (config.swarmSuggestedModels ?? [])
      : mode === 'all'
        ? models.filter((model) => model.enabled !== false).map((model) => model.name)
        : [];
  for (const name of new Set(names)) {
    const candidates = models.filter((model) => model.name === name);
    const candidate =
      mode === 'selected'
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
    if (!suggestedCatalogIds.includes(id)) suggestedCatalogIds.push(id);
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

type RoleName = 'orchestrator' | 'executor';

const CANONICAL_ROLES: readonly RoleName[] = ['orchestrator', 'executor'];

function readErrorMessage(error: unknown, fallback: UiText): UiText {
  if (isUiError(error)) return error.uiMessage;
  if (error && typeof error === 'object' && 'message' in error) {
    const rawMsg = (error as { message?: unknown }).message;
    if (typeof rawMsg === 'string') {
      const cleaned = rawMsg.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
      return cleaned || fallback;
    }
  }
  return formatErrorMessage(error, '') || fallback;
}

const CONFIG_SOURCE_MESSAGES = new Map<string, UiMessageKey>([
  ['default', 'roles.sourceDefault'],
  ['file', 'roles.sourceFile'],
  ['corrupt-fallback', 'roles.sourceCorruptFallback'],
]);

const SWARM_MODE_MESSAGES = new Map<SwarmSuggestedMode, UiMessageKey>([
  ['off', 'swarm.statModeOff'],
  ['selected', 'swarm.statModeSelected'],
  ['all', 'swarm.statModeAll'],
]);

const WORKER_STATUS_MESSAGES = new Map<string, UiMessageKey>([
  ['inherit', 'roles.workerInherit'],
  ['active', 'roles.workerActive'],
  ['disabled', 'roles.workerDisabled'],
  ['unavailable', 'roles.workerUnavailable'],
  ['missing', 'roles.workerMissing'],
]);

function normalizeRoleList(roles?: readonly string[]): RoleName[] {
  if (!Array.isArray(roles)) return [];
  const next: RoleName[] = [];
  for (const role of CANONICAL_ROLES) {
    if (roles.includes(role)) next.push(role);
  }
  return next;
}

function sameRoleSet(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const normA = normalizeRoleList(a);
  const normB = normalizeRoleList(b);
  return normA.length === normB.length && normA.every((item, idx) => item === normB[idx]);
}

function sameStringArray(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const listA = Array.isArray(a) ? a : [];
  const listB = Array.isArray(b) ? b : [];
  return listA.length === listB.length && listA.every((item, idx) => item === listB[idx]);
}

function sameRolePair(
  a?: OrchestratorRolesConfigEntry['nativeSeeds'],
  b?: OrchestratorRolesConfigEntry['nativeSeeds'],
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const hasAOrch = a.orchestrators !== undefined;
  const hasBOrch = b.orchestrators !== undefined;
  const hasAExec = a.executors !== undefined;
  const hasBExec = b.executors !== undefined;
  if (hasAOrch !== hasBOrch || hasAExec !== hasBExec) return false;
  return (
    (!hasAOrch || sameStringArray(a.orchestrators, b.orchestrators)) &&
    (!hasAExec || sameStringArray(a.executors, b.executors))
  );
}

function configsEqual(a: OrchestratorRolesConfigEntry, b: OrchestratorRolesConfigEntry): boolean {
  return (
    a.fallbackSynthesis === b.fallbackSynthesis &&
    a.mode === b.mode &&
    a.customPlacement === b.customPlacement &&
    a.filterByUpstreamCatalog === b.filterByUpstreamCatalog &&
    a.roleIdMode === b.roleIdMode &&
    sameRolePair(a.nativeSeeds, b.nativeSeeds) &&
    sameRolePair(a.pinned, b.pinned) &&
    sameRolePair(a.exclude, b.exclude) &&
    (a.swarmDefaultWorkerModel || undefined) === (b.swarmDefaultWorkerModel || undefined) &&
    (a.includeCustomInSwarmSuggestedModels === true) === (b.includeCustomInSwarmSuggestedModels === true) &&
    sameStringArray(a.swarmSuggestedModels, b.swarmSuggestedModels)
  );
}

function countModelNames(models: readonly CustomModelEntry[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const model of models) {
    if (typeof model.name === 'string' && model.name) {
      counts.set(model.name, (counts.get(model.name) ?? 0) + 1);
    }
  }
  return counts;
}

const rolesConfigGeneration = new WeakMap<PreloadState, number>();

export function beginRolesConfigGeneration(state: PreloadState): number {
  const next = (rolesConfigGeneration.get(state) ?? 0) + 1;
  rolesConfigGeneration.set(state, next);
  return next;
}

export function publishRolesConfigIfCurrent(
  state: PreloadState,
  generation: number,
  payload: OrchestratorRolesPayload | null,
): boolean {
  if (rolesConfigGeneration.get(state) !== generation) return false;
  state.orchestratorRolesConfig = payload;
  return true;
}

export async function openRolesSwarmModal(deps: {
  state: PreloadState;
  modelsChanged: () => Promise<void>;
}): Promise<void> {
  const { state, modelsChanged } = deps;
  const loadGen = beginRolesConfigGeneration(state);
  const { body, status, footer } = openModal(state, message('roles.modalTitle'), {
    subtitle: message('roles.modalSubtitle'),
    size: 'lg',
  });
  try {
    let current = assertIpcValue<OrchestratorRolesPayload>(
      await storageAPI.getOrchestratorRolesConfig(),
      message('roles.loadConfigError'),
    );
    if (!current || typeof current !== 'object' || !current.config || typeof current.config !== 'object') {
      throw new UiError(message('roles.loadConfigError'));
    }
    if (!body.isConnected) return;
    const savedModels = assertIpcArray<CustomModelEntry>(
      await storageAPI.getCustomModels(),
      message('models.loadError'),
    );
    if (!body.isConnected) return;
    publishRolesConfigIfCurrent(state, loadGen, current);

    const nameCounts = countModelNames(savedModels);
    const committedRolesByName = new Map<string, RoleName[]>();
    const draftRolesByName = new Map<string, RoleName[]>();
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

    const canEditRoles = (): boolean => typeof storageAPI.setNativeRoles === 'function' && Boolean(current.revision);
    let roleMutationSeq = 0;
    let mutating = false;

    let draftSwarmMode: SwarmSuggestedMode = getSwarmSuggestedMode(current.config);
    let draftSwarmSelected: string[] = Array.isArray(current.config.swarmSuggestedModels)
      ? [...current.config.swarmSuggestedModels]
      : [];

    const modelsTab = element('div');
    const swarmTab = element('div');
    const advancedTab = element('div');
    const previewTab = element('div');
    const tabs = createSegmentedTabs(
      [
        { id: 'orch-models', label: message('roles.tabModels'), panel: modelsTab },
        { id: 'orch-swarm', label: message('roles.tabSwarm'), panel: swarmTab },
        { id: 'orch-advanced', label: message('roles.tabAdvanced'), panel: advancedTab },
        { id: 'orch-preview-tab', label: message('roles.tabPreview'), panel: previewTab },
      ],
      'orch-models',
    );
    body.append(tabs.nav, modelsTab, swarmTab, advancedTab, previewTab);

    // --- Tab 1: Models ---
    const modelsSection = createFormSection(
      modelsTab,
      message('roles.modelsSectionTitle'),
      message('roles.modelsSectionTip'),
    );
    const searchInput = field(modelsSection, message('roles.filterModels'), 'agy-roles-model-search', '', 'search');
    bindUiAttribute(searchInput, 'placeholder', message('roles.filterPlaceholder'));
    const modelsToolbar = element('div', 'agy-toolbar');
    const modelsCounters = element('div', 'agy-muted agy-role-counters');
    modelsCounters.id = 'agy-roles-models-counters';
    const quickActions = element('div', 'agy-actions');
    const allEnabledBtn = element(
      'button',
      'agy-btn agy-button agy-button-xs',
      message('roles.allEnabled'),
    ) as HTMLButtonElement;
    allEnabledBtn.type = 'button';
    const clearSwarmBtn = element(
      'button',
      'agy-btn agy-button agy-button-xs',
      message('roles.clearSwarm'),
    ) as HTMLButtonElement;
    clearSwarmBtn.type = 'button';
    quickActions.append(allEnabledBtn, clearSwarmBtn);
    modelsToolbar.append(modelsCounters, quickActions);
    modelsSection.append(modelsToolbar);
    const readOnlyRolesNote = element('p', 'agy-muted', message('roles.readOnlyNote'));
    readOnlyRolesNote.hidden = canEditRoles();
    modelsSection.append(readOnlyRolesNote);
    const modelsList = element('div', 'agy-role-list');
    modelsList.id = 'agy-roles-models-list';
    modelsSection.append(modelsList);

    // --- Tab 2: Swarm ---
    const swarmCalloutSection = createFormSection(swarmTab, message('swarm.calloutTitle'));
    swarmCalloutSection.classList.add('agy-swarm-callout');
    swarmCalloutSection.append(
      element('p', 'agy-muted', message('swarm.calloutLine1')),
      element('p', 'agy-muted', message('swarm.calloutLine2')),
    );

    const swarmSection = createFormSection(swarmTab, message('swarm.customSuggestionsTitle'));
    const swarmModeGroup = element('div', 'agy-actions agy-swarm-radiogroup');
    swarmModeGroup.id = 'agy-orch-swarm-mode';
    swarmModeGroup.setAttribute('role', 'radiogroup');
    bindUiAttribute(swarmModeGroup, 'aria-label', message('swarm.modeGroupAria'));
    const swarmModeOptions: { mode: SwarmSuggestedMode; label: UiText }[] = [
      { mode: 'off', label: message('swarm.modeOff') },
      { mode: 'selected', label: message('swarm.modeSelected') },
      { mode: 'all', label: message('swarm.modeAll') },
    ];
    const radioButtons: { mode: SwarmSuggestedMode; btn: HTMLButtonElement }[] = [];
    const swarmChips = element('div', 'agy-swarm-chips');
    swarmChips.id = 'agy-orch-swarm-chips';
    swarmSection.append(swarmModeGroup, swarmChips);

    const workerSection = createFormSection(swarmTab, message('swarm.defaultWorkerTitle'));
    const swarmModelOptions: [string, UiText][] = [['', message('swarm.inheritCoordinator')]];
    const seenSwarmModelNames = new Set<string>(['']);
    for (const model of savedModels) {
      if (!model || model.enabled === false || typeof model.name !== 'string' || !model.name) continue;
      if ((nameCounts.get(model.name) ?? 0) !== 1) continue;
      if (seenSwarmModelNames.has(model.name)) continue;
      seenSwarmModelNames.add(model.name);
      const label =
        typeof model.displayName === 'string' && model.displayName.trim()
          ? `${model.displayName.trim()} (${model.name})`
          : model.name;
      swarmModelOptions.push([model.name, label]);
    }
    const ensureSwarmOption = (selectEl: HTMLSelectElement, modelName: string) => {
      if (!modelName || Array.from(selectEl.options).some((opt) => opt.value === modelName)) return;
      const fallbackOpt = element('option', '', message('swarm.unavailableOption', { model: modelName }));
      fallbackOpt.value = modelName;
      selectEl.append(fallbackOpt);
    };
    const initialDefault = current.config.swarmDefaultWorkerModel ?? '';
    const swarmDefaultWorkerModel = selectField(
      workerSection,
      message('swarm.defaultWorkerTitle'),
      'agy-orch-swarm-default-model',
      swarmModelOptions,
      initialDefault,
    );
    ensureSwarmOption(swarmDefaultWorkerModel, initialDefault);
    swarmDefaultWorkerModel.value = initialDefault;
    attachFieldInfo(swarmDefaultWorkerModel, message('swarm.defaultWorkerInfo'));
    const defaultActions = element('div', 'agy-actions agy-swarm-default-row');
    const clearDefaultBtn = element(
      'button',
      'agy-btn agy-button agy-button-xs agy-btn-ghost',
      message('swarm.clearToInherit'),
    ) as HTMLButtonElement;
    clearDefaultBtn.type = 'button';
    clearDefaultBtn.id = 'agy-orch-swarm-default-clear';
    defaultActions.append(clearDefaultBtn);
    workerSection.append(defaultActions);

    // --- Tab 3: Advanced ---
    const policySection = createFormSection(advancedTab, message('roles.mergePolicyTitle'));
    const grid = element('div', 'agy-grid');
    const fallbackSynthesis = selectField(
      grid,
      message('roles.fallbackSynthesis'),
      'agy-orch-fallback',
      [
        ['auto', message('roles.fallbackAuto')],
        ['never', message('roles.fallbackNever')],
      ],
      current.config.fallbackSynthesis,
    );
    const mode = selectField(
      grid,
      message('roles.mergeMode'),
      'agy-orch-mode',
      [
        ['merge', message('roles.mergeWithNative')],
        ['replace', message('roles.replaceNative')],
      ],
      current.config.mode,
    );
    const customPlacement = selectField(
      grid,
      message('roles.customPlacement'),
      'agy-orch-placement',
      [
        ['append', message('roles.placementAppend')],
        ['prepend', message('roles.placementPrepend')],
      ],
      current.config.customPlacement,
    );
    const filterByUpstreamCatalog = selectField(
      grid,
      message('roles.catalogFiltering'),
      'agy-orch-filter',
      [
        ['true', message('roles.filterByUpstream')],
        ['false', message('roles.keepAllSeeds')],
      ],
      String(current.config.filterByUpstreamCatalog),
    );
    policySection.append(grid);
    const roleIdMode = selectField(
      policySection,
      message('roles.roleIdMatching'),
      'agy-orch-role-id-mode',
      [
        ['exact', message('roles.roleIdExact')],
        ['group', message('roles.roleIdGroup')],
        ['both', message('roles.roleIdBoth')],
      ],
      current.config.roleIdMode,
    );
    attachFieldInfo(roleIdMode, message('roles.roleIdTip'));

    const formatList = (list?: string[]) => (Array.isArray(list) ? list.join(', ') : '');
    const parseList = (raw: string): string[] => [
      ...new Set(
        raw
          .split(/[\r\n,]+/)
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    ];

    const seedsSection = createFormSection(
      advancedTab,
      message('roles.seedsSectionTitle'),
      message('roles.seedsSectionTip'),
    );
    const checksGrid = element('div', 'agy-grid');
    const orchSeedsRow = element('label', 'agy-check-row');
    const overrideOrchSeeds = element('input', 'no-focus-ring');
    overrideOrchSeeds.type = 'checkbox';
    overrideOrchSeeds.id = 'agy-orch-override-seeds-orch';
    overrideOrchSeeds.checked = current.config.nativeSeeds?.orchestrators !== undefined;
    orchSeedsRow.append(overrideOrchSeeds, element('span', '', message('roles.overrideOrchSeeds')));
    const execSeedsRow = element('label', 'agy-check-row');
    const overrideExecSeeds = element('input', 'no-focus-ring');
    overrideExecSeeds.type = 'checkbox';
    overrideExecSeeds.id = 'agy-orch-override-seeds-exec';
    overrideExecSeeds.checked = current.config.nativeSeeds?.executors !== undefined;
    execSeedsRow.append(overrideExecSeeds, element('span', '', message('roles.overrideExecSeeds')));
    checksGrid.append(orchSeedsRow, execSeedsRow);
    const seedsGrid = element('div', 'agy-grid');
    const seedsOrch = textAreaField(
      seedsGrid,
      message('roles.orchSeeds'),
      'agy-orch-seeds-orch',
      formatList(current.config.nativeSeeds?.orchestrators),
      message('roles.seedsPlaceholder'),
    );
    const seedsExec = textAreaField(
      seedsGrid,
      message('roles.execSeeds'),
      'agy-orch-seeds-exec',
      formatList(current.config.nativeSeeds?.executors),
      message('roles.seedsPlaceholder'),
    );
    seedsSection.append(checksGrid, seedsGrid);

    const pinSection = createFormSection(advancedTab, message('roles.pinnedExcludedTitle'));
    const pinGrid = element('div', 'agy-grid');
    const pinnedOrch = textAreaField(
      pinGrid,
      message('roles.pinnedOrch'),
      'agy-orch-pinned-orch',
      formatList(current.config.pinned?.orchestrators),
      message('roles.alwaysBeforeCustom'),
    );
    const pinnedExec = textAreaField(
      pinGrid,
      message('roles.pinnedExec'),
      'agy-orch-pinned-exec',
      formatList(current.config.pinned?.executors),
      message('roles.alwaysBeforeCustom'),
    );
    const excludeOrch = textAreaField(
      pinGrid,
      message('roles.excludeOrch'),
      'agy-orch-exclude-orch',
      formatList(current.config.exclude?.orchestrators),
      message('roles.stripOrch'),
    );
    const excludeExec = textAreaField(
      pinGrid,
      message('roles.excludeExec'),
      'agy-orch-exclude-exec',
      formatList(current.config.exclude?.executors),
      message('roles.stripExec'),
    );
    pinSection.append(pinGrid);

    // --- Tab 4: Preview ---
    const previewSection = createFormSection(previewTab, message('roles.previewSectionTitle'));
    const statGrid = element('div', 'agy-stat-grid agy-preview-cards');
    const createStatCard = (labelText: UiText) => {
      const card = element('div', 'agy-stat-card');
      const label = element('span', 'agy-stat-label', labelText);
      const value = element('span', 'agy-stat-value', '-');
      card.append(label, value);
      statGrid.append(card);
      return value;
    };
    const statSource = createStatCard(message('roles.statSource'));
    const statSwarmMode = createStatCard(message('roles.statSwarmMode'));
    const statDefaultWorker = createStatCard(message('roles.statDefaultWorker'));
    const statCounts = createStatCard(message('roles.statRolesSwarm'));
    const previewNote = element('p', 'agy-muted agy-preview-note', message('roles.previewNote'));
    const preview = element('pre', 'agy-code-preview');
    preview.id = 'agy-orch-preview';
    previewSection.append(statGrid, previewNote, preview);

    // --- Config assembly & dirty detection ---
    const buildConfig = (): OrchestratorRolesConfigEntry => {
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
      const cfg: OrchestratorRolesConfigEntry = {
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
      } else if (draftSwarmMode === 'selected' && normalizedSelected.length > 0) {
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

    const getDraftSwarmViewConfig = (): OrchestratorRolesConfigEntry => {
      const cfg = buildConfig();
      if (draftSwarmMode === 'selected') {
        cfg.includeCustomInSwarmSuggestedModels = true;
        cfg.swarmSuggestedModels = [...draftSwarmSelected];
      }
      return cfg;
    };

    const getDraftModelsSnapshot = (): CustomModelEntry[] =>
      savedModels.map((model) => {
        if ((nameCounts.get(model.name) ?? 0) !== 1) return model;
        const draftRoles = draftRolesByName.get(model.name) ?? normalizeRoleList(model.nativeRoles);
        return draftRoles.length > 0
          ? { ...model, nativeRoles: [...draftRoles] }
          : { ...model, nativeRoles: undefined };
      });

    const isDraftDirty = (draftCfg: OrchestratorRolesConfigEntry): boolean => {
      for (const [name, committed] of committedRolesByName) {
        if (!sameRoleSet(draftRolesByName.get(name), committed)) return true;
      }
      if (draftSwarmMode !== getSwarmSuggestedMode(current.config)) return true;
      if (draftSwarmMode === 'selected' && !sameStringArray(draftSwarmSelected, current.config.swarmSuggestedModels)) {
        return true;
      }
      return !configsEqual(draftCfg, current.config);
    };

    const renderPreviewTab = () => {
      const draftCfg = buildConfig();
      const dirty = isDraftDirty(draftCfg);
      const sourceText = (source: string): UiText => {
        const key = CONFIG_SOURCE_MESSAGES.get(source);
        return key ? message(key) : source;
      };
      const swarmModeText = (swarmMode: SwarmSuggestedMode): UiText => {
        const key = SWARM_MODE_MESSAGES.get(swarmMode);
        return key ? message(key) : swarmMode;
      };
      const workerStatusText = (workerStatus: string): UiText => {
        const key = WORKER_STATUS_MESSAGES.get(workerStatus);
        return key ? message(key) : workerStatus;
      };
      if (!dirty) {
        const serverSwarm = computeOverlayEffectiveSwarm(savedModels, current.config, current.effectiveSwarm);
        setUiElementText(statSource, sourceText(current.configSource));
        setUiElementText(statSwarmMode, swarmModeText(serverSwarm.mode));
        setUiElementText(statDefaultWorker, workerStatusText(serverSwarm.defaultWorkerStatus));
        statCounts.textContent = `${current.effectiveRoles.orchestrators.length} / ${current.effectiveRoles.executors.length} · ${serverSwarm.suggestedModels.length}`;
        preview.textContent = JSON.stringify(
          {
            previewOrigin: 'server',
            configSource: current.configSource,
            ...(current.revision ? { revision: current.revision } : {}),
            effectiveRoles: current.effectiveRoles,
            effectiveSwarm: serverSwarm,
          },
          null,
          2,
        );
        return;
      }
      const draftModels = getDraftModelsSnapshot();
      const draftRoles = computeOverlayEffectiveRoles(draftModels, draftCfg);
      const draftSwarm = computeOverlayEffectiveSwarm(draftModels, draftCfg);
      setUiElementText(statSource, message('roles.sourceDraftUnsaved'));
      setUiElementText(statSwarmMode, swarmModeText(draftSwarm.mode));
      setUiElementText(statDefaultWorker, workerStatusText(draftSwarm.defaultWorkerStatus));
      statCounts.textContent = `${draftRoles.orchestrators.length} / ${draftRoles.executors.length} · ${draftSwarm.suggestedModels.length}`;
      preview.textContent = JSON.stringify(
        {
          previewOrigin: 'local-draft',
          configSource: current.configSource,
          ...(current.revision ? { baseRevision: current.revision } : {}),
          effectiveRoles: draftRoles,
          effectiveSwarm: draftSwarm,
        },
        null,
        2,
      );
    };

    const renderSwarmChips = () => {
      swarmChips.replaceChildren();
      if (draftSwarmMode === 'off') {
        swarmChips.append(element('p', 'agy-muted', message('swarm.offNote')));
        return;
      }
      if (draftSwarmMode === 'all') {
        const activeCount = savedModels.filter((model) => model.enabled !== false && verifiedIdentity(model)).length;
        swarmChips.append(element('p', 'agy-muted', message('swarm.allNote', { count: activeCount })));
        return;
      }
      if (draftSwarmSelected.length === 0) {
        swarmChips.append(element('p', 'agy-muted', message('swarm.selectedEmptyNote')));
        return;
      }
      const chipRow = element('div', 'agy-actions');
      for (const selectedName of draftSwarmSelected) {
        const matches = savedModels.filter((m) => m.name === selectedName);
        let statusTagKey: UiMessageKey | undefined;
        if (matches.length === 0) statusTagKey = 'swarm.tagMissing';
        else if (matches.length > 1) statusTagKey = 'swarm.tagDuplicate';
        else if (matches[0].enabled === false) statusTagKey = 'swarm.tagDisabled';
        else if (!verifiedIdentity(matches[0])) statusTagKey = 'swarm.tagUnavailable';

        const chip = element('span', 'agy-badge agy-chip');
        const display =
          matches.length === 1 && typeof matches[0].displayName === 'string' && matches[0].displayName.trim()
            ? `${matches[0].displayName.trim()} (${selectedName})`
            : selectedName;
        chip.append(
          element(
            'span',
            statusTagKey ? 'agy-chip-label agy-chip-status' : 'agy-chip-label',
            statusTagKey ? message('swarm.chipStatus', { display, status: message(statusTagKey) }) : display,
          ),
        );
        const removeBtn = element(
          'button',
          'agy-btn agy-btn-ghost agy-button-xs agy-chip-remove',
          '×',
        ) as HTMLButtonElement;
        removeBtn.type = 'button';
        removeBtn.disabled = mutating;
        removeBtn.dataset.removeSwarm = selectedName;
        bindUiAttribute(removeBtn, 'aria-label', message('swarm.removeChipAria', { model: selectedName }));
        removeBtn.addEventListener('click', () => {
          if (mutating) return;
          draftSwarmSelected = draftSwarmSelected.filter((name) => name !== selectedName);
          syncAllViews();
          const nextFocus =
            swarmChips.querySelector<HTMLButtonElement>('[data-remove-swarm]') ??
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

    const rowControls: {
      model: CustomModelEntry;
      isDuplicate: boolean;
      orchBtn: HTMLButtonElement;
      execBtn: HTMLButtonElement;
      swarmBtn: HTMLButtonElement;
    }[] = [];

    const syncModelsTabState = () => {
      const rolesAllowed = canEditRoles();
      readOnlyRolesNote.hidden = rolesAllowed;
      const swarmView = getDraftSwarmViewConfig();
      let orchCount = 0;
      let execCount = 0;
      let swarmCount = 0;
      let enabledCount = 0;
      const countedNames = new Set<string>();
      for (const model of savedModels) {
        const roles =
          (nameCounts.get(model.name) ?? 0) === 1
            ? (draftRolesByName.get(model.name) ?? [])
            : normalizeRoleList(model.nativeRoles);
        if (model.enabled !== false) {
          enabledCount++;
          if (roles.includes('orchestrator')) orchCount++;
          if (roles.includes('executor')) execCount++;
          if (!countedNames.has(model.name)) {
            countedNames.add(model.name);
            if (isModelInSwarm(model, swarmView)) swarmCount++;
          }
        }
      }
      const visibleCount = rowControls.length;
      setUiElementText(
        modelsCounters,
        message('roles.modelsCounters', {
          visible: visibleCount,
          total: savedModels.length,
          enabled: enabledCount,
          orch: orchCount,
          exec: execCount,
          swarm: swarmCount,
        }),
      );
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
        modelsList.append(element('p', 'agy-muted', message('roles.noSavedModels')));
        syncModelsTabState();
        return;
      }
      const filtered = savedModels.filter((model) => {
        if (!query) return true;
        return `${model.displayName || ''} ${model.name} ${model.externalModelName} ${model.provider} ${model.nativeCatalogId || ''}`
          .toLowerCase()
          .includes(query);
      });
      if (filtered.length === 0) {
        modelsList.append(element('p', 'agy-muted', message('roles.noMatchingModels')));
        syncModelsTabState();
        return;
      }
      for (const model of filtered) {
        const isDuplicate = (nameCounts.get(model.name) ?? 0) !== 1;
        const row = element('div', 'agy-row agy-role-row');
        row.dataset.modelName = model.name;
        const rowTop = element('div', 'agy-row-top');
        const info = element('div', 'agy-row-info');
        const titleLine = element('div', 'agy-row-title');
        titleLine.append(element('span', 'agy-row-name', model.displayName || model.name));
        const subLine = element('div', 'agy-row-sub');
        subLine.append(
          element('span', 'agy-muted agy-row-id', `${model.name} · ${model.provider} · ${model.externalModelName}`),
        );
        const meta = element('span', 'agy-row-meta agy-role-meta');
        meta.append(
          element(
            'span',
            'agy-pill agy-pill-status agy-role-badge',
            model.enabled !== false ? message('common.enabled') : message('common.disabled'),
          ),
        );
        if (model.enabled !== false && !verifiedIdentity(model)) {
          meta.append(element('span', 'agy-pill agy-role-badge', message('common.unavailable')));
        }
        if (isDuplicate) {
          meta.append(element('span', 'agy-pill agy-role-badge', message('common.duplicate')));
        }
        subLine.append(meta);
        info.append(titleLine, subLine);

        const actions = element('div', 'agy-actions agy-role-actions');
        const toggleRole = (role: RoleName) => {
          if (mutating || !canEditRoles() || isDuplicate) return;
          const currentRoles = draftRolesByName.get(model.name) ?? [];
          const nextRoles = currentRoles.includes(role)
            ? currentRoles.filter((r) => r !== role)
            : normalizeRoleList([...currentRoles, role]);
          draftRolesByName.set(model.name, nextRoles);
          syncAllViews();
        };

        const orchBtn = element(
          'button',
          'agy-btn agy-button agy-button-xs',
          message('models.roleOrchestrator'),
        ) as HTMLButtonElement;
        orchBtn.type = 'button';
        orchBtn.dataset.roleAction = 'orchestrator';
        orchBtn.addEventListener('click', () => toggleRole('orchestrator'));
        attachTooltip(orchBtn, message('roles.orchBtnTip'));

        const execBtn = element(
          'button',
          'agy-btn agy-button agy-button-xs',
          message('models.roleExecutor'),
        ) as HTMLButtonElement;
        execBtn.type = 'button';
        execBtn.dataset.roleAction = 'executor';
        execBtn.addEventListener('click', () => toggleRole('executor'));
        attachTooltip(execBtn, message('roles.execBtnTip'));

        const swarmBtn = element(
          'button',
          'agy-btn agy-button agy-button-xs',
          message('models.swarm'),
        ) as HTMLButtonElement;
        swarmBtn.type = 'button';
        swarmBtn.dataset.roleAction = 'swarm';
        swarmBtn.addEventListener('click', () => {
          if (mutating) return;
          try {
            const nextCfg = computeNextSwarmConfigForToggle(getDraftSwarmViewConfig(), savedModels, model.name);
            draftSwarmMode = getSwarmSuggestedMode(nextCfg);
            draftSwarmSelected = Array.isArray(nextCfg.swarmSuggestedModels) ? [...nextCfg.swarmSuggestedModels] : [];
            setStatus(status, '');
            syncAllViews();
          } catch (error) {
            setStatus(status, readErrorMessage(error, message('models.swarmToggleError')), true);
          }
        });
        attachTooltip(
          swarmBtn,
          model.enabled === false ? message('roles.swarmBtnDisabledTip') : message('roles.swarmBtnTip'),
        );

        actions.append(orchBtn, execBtn, swarmBtn);
        rowTop.append(info, actions);
        row.append(rowTop);
        modelsList.append(row);
        rowControls.push({ model, isDuplicate, orchBtn, execBtn, swarmBtn });
      }
      syncModelsTabState();
    };

    const switchSwarmMode = (targetMode: SwarmSuggestedMode, moveFocus = false) => {
      if (mutating) return;
      if (targetMode === draftSwarmMode) {
        if (moveFocus) radioButtons.find((entry) => entry.mode === targetMode)?.btn.focus();
        return;
      }
      if (targetMode === 'off') {
        draftSwarmMode = 'off';
        draftSwarmSelected = [];
        setStatus(status, '');
      } else if (targetMode === 'all') {
        draftSwarmMode = 'all';
        draftSwarmSelected = [];
        setStatus(status, '');
      } else if (draftSwarmMode === 'all') {
        const enabledModels = savedModels.filter((m) => m.enabled !== false && typeof m.name === 'string' && m.name);
        if (enabledModels.length > 64) {
          setStatus(status, message('swarm.allToSelectedLimitError'), true);
          syncSwarmModeButtons();
          return;
        }
        if (enabledModels.some((m) => (nameCounts.get(m.name) ?? 0) !== 1)) {
          setStatus(status, message('swarm.allToSelectedDuplicateError'), true);
          syncSwarmModeButtons();
          return;
        }
        draftSwarmMode = 'selected';
        draftSwarmSelected = [...new Set(enabledModels.map((m) => m.name))];
        setStatus(status, '');
      } else {
        draftSwarmMode = 'selected';
        setStatus(status, '');
      }
      syncAllViews();
      if (moveFocus) {
        radioButtons.find((entry) => entry.mode === draftSwarmMode)?.btn.focus();
      }
    };

    for (let idx = 0; idx < swarmModeOptions.length; idx++) {
      const item = swarmModeOptions[idx];
      const radioBtn = element(
        'button',
        'agy-btn agy-button agy-button-sm agy-swarm-radio',
        item.label,
      ) as HTMLButtonElement;
      radioBtn.type = 'button';
      radioBtn.setAttribute('role', 'radio');
      radioBtn.dataset.swarmMode = item.mode;
      radioBtn.addEventListener('click', () => switchSwarmMode(item.mode));
      radioBtn.addEventListener('keydown', (event) => {
        if (mutating) return;
        let nextIdx = -1;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIdx = (idx + 1) % swarmModeOptions.length;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
          nextIdx = (idx - 1 + swarmModeOptions.length) % swarmModeOptions.length;
        else if (event.key === 'Home') nextIdx = 0;
        else if (event.key === 'End') nextIdx = swarmModeOptions.length - 1;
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
      if (mutating) return;
      swarmDefaultWorkerModel.value = '';
      syncAllViews();
    });
    searchInput.addEventListener('input', () => {
      if (mutating) return;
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

    const syncFormFromPayload = (payload: OrchestratorRolesPayload, options?: { resetDraft?: boolean }) => {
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
      setStatus(status, message('roles.corruptLoadedStatus'), true);
    }

    let saveBtn!: HTMLButtonElement;
    let resetBtn!: HTMLButtonElement;
    const draftInputs: Array<HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement> = [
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
    const setMutating = (busy: boolean) => {
      mutating = busy;
      saveBtn.disabled = busy;
      resetBtn.disabled = busy;
      for (const control of draftInputs) control.disabled = busy;
      syncSwarmModeButtons();
      syncModelsTabState();
    };

    resetBtn = button(
      message('roles.resetDefaults'),
      () => {
        if (mutating || !body.isConnected) return;
        openConfirmModal(state, {
          title: message('roles.resetConfirmTitle'),
          message: message('roles.resetConfirmMessage'),
          detail: message('roles.resetConfirmDetail'),
          confirmLabel: message('roles.resetDefaults'),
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
              const reset = requireSuccess(
                assertIpcValue<ActionResult & OrchestratorRolesPayload>(
                  await storageAPI.resetOrchestratorRolesConfig(current.revision),
                  message('roles.resetError'),
                ),
                message('roles.resetError'),
              );
              current = reset;
              if (body.isConnected) {
                publishRolesConfigIfCurrent(state, opGen, reset);
              }
              state.onNotifyConfigChange('restart-required', message('roles.resetNotice'));
              try {
                await modelsChanged();
              } catch {
                // Best-effort refresh after disk reset
              }
              closeConfirm();
              if (seq === roleMutationSeq && body.isConnected) {
                syncFormFromPayload(reset, { resetDraft: true });
                setStatus(status, message('roles.resetSavedStatus'));
              }
            } catch (error) {
              closeConfirm();
              if (seq === roleMutationSeq && body.isConnected) {
                setStatus(status, readErrorMessage(error, message('roles.resetError')), true);
              }
            } finally {
              if (seq === roleMutationSeq && body.isConnected) {
                setMutating(false);
              }
            }
          },
        });
      },
      status,
      false,
      'xs',
      { keepDisabled: () => mutating },
    );
    resetBtn.classList.add('agy-btn-ghost');

    saveBtn = button(
      message('common.save'),
      async () => {
        if (mutating || !body.isConnected) return;
        if (current.configSource === 'corrupt-fallback') {
          setStatus(status, message('roles.corruptSaveBlocked'), true);
          return;
        }
        const seq = ++roleMutationSeq;
        const opGen = beginRolesConfigGeneration(state);
        const targetConfig = buildConfig();
        const roleChanges: { name: string; nextRoles: RoleName[] }[] = [];
        if (canEditRoles()) {
          for (const model of savedModels) {
            if ((nameCounts.get(model.name) ?? 0) !== 1) continue;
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
            if (!body.isConnected) return;
            const expectedBaseline = [...(committedRolesByName.get(change.name) ?? [])];
            const updateRoleErr = message('roles.updateRoleError', { name: change.name });
            requireSuccess(
              assertIpcValue<ActionResult>(
                await storageAPI.setNativeRoles(change.name, change.nextRoles, expectedBaseline),
                updateRoleErr,
              ),
              updateRoleErr,
            );
            anyWriteSucceeded = true;
            roleCountSaved++;
            committedRolesByName.set(change.name, [...change.nextRoles]);
            for (const entry of savedModels) {
              if (entry.name === change.name) {
                if (change.nextRoles.length > 0) entry.nativeRoles = [...change.nextRoles];
                else delete entry.nativeRoles;
              }
            }
          }

          if (!body.isConnected) return;
          const saved = requireSuccess(
            assertIpcValue<ActionResult & OrchestratorRolesPayload>(
              await storageAPI.saveOrchestratorRolesConfig(targetConfig, current.revision),
              message('roles.saveError'),
            ),
            message('roles.saveError'),
          );
          anyWriteSucceeded = true;
          current = saved;
          if (body.isConnected) {
            publishRolesConfigIfCurrent(state, opGen, saved);
          }
          if (seq === roleMutationSeq && body.isConnected) {
            syncFormFromPayload(saved, { resetDraft: true });
            setStatus(status, message('roles.savedStatus'));
          }
        } catch (error) {
          if (seq === roleMutationSeq && body.isConnected) {
            renderModelsList();
            syncAllViews();
            const errMsg = readErrorMessage(error, message('roles.saveError'));
            if (roleCountSaved > 0) {
              setStatus(
                status,
                message('roles.errorWithPartial', {
                  error: errMsg,
                  partial: message(roleCountSaved === 1 ? 'roles.partialSaveOne' : 'roles.partialSaveMany', {
                    count: roleCountSaved,
                  }),
                }),
                true,
              );
            } else {
              setStatus(status, errMsg, true);
            }
          }
        } finally {
          if (anyWriteSucceeded) {
            state.onNotifyConfigChange('restart-required', message('roles.savedNotice'));
            try {
              await modelsChanged();
            } catch {
              // Best-effort refresh after disk mutation
            }
          }
          if (seq === roleMutationSeq && body.isConnected) {
            setMutating(false);
          }
        }
      },
      status,
      true,
      'sm',
      { keepDisabled: () => mutating },
    );

    footer.append(resetBtn, saveBtn);
  } catch (error) {
    if (body.isConnected) {
      setStatus(status, readErrorMessage(error, message('roles.loadConfigError')), true);
    }
  }
}
