/** Settings model list, Add/Edit model modal, discovery, import/export, probes, diagnostics, and gateway modals. */
import { ipcRenderer } from 'electron';
import {
  ActionResult,
  CustomModelEntry,
  DiagnosticsSnapshot,
  DiscoveryResult,
  GatewayConfig,
  GoogleAccountEntry,
  GoogleFleetPanel,
  ModelChoice,
  ModelManagerPanel,
  ModelMetadataRefreshResult,
  NORMAL_REASONING_EFFORTS,
  OrchestratorRolesPayload,
  PendingApplyScope,
  PreloadState,
  ProviderPreset,
  assertIpcArray,
  assertIpcValue,
  formatErrorMessage,
  nonBlankText,
  requireSuccess,
  storageAPI,
} from './types';
import {
  NATIVE_CHEVRON_RIGHT_PATH,
  NATIVE_REFRESH_PATH,
  NATIVE_SEARCH_PATH,
  attachFieldInfo,
  attachTooltip,
  button,
  captureScrollPosition,
  createFormSection,
  createNativeSvg,
  createSegmentedTabs,
  element,
  field,
  findRefreshButton,
  formatProviderDisplayName,
  hideUiTooltip,
  isMaskedSecret,
  jsonField,
  openConfirmModal,
  openModal,
  readJson,
  readNumber,
  readUiPrefs,
  reasoningEffortLevels,
  reasoningEffortMessage,
  reasoningUiOptions,
  resolveModelApiFormat,
  savedEffortMessage,
  selectField,
  setStatus,
  statusNode,
  supportsReasoningEffort,
  syncPickerCache,
  textAreaField,
  validUrl,
  writeUiPrefs,
} from './theme-and-dom';
import {
  UiError,
  UiFormattedNumber,
  UiMessage,
  UiText,
  bindUiAttribute,
  bindUiTimestamp,
  formatUiMessage,
  isUiError,
  isUiMessage,
  message,
  setUiElementText,
  uiNumber,
} from './i18n';
import { createGoogleAccountPanel } from './google-fleet-panel';
import {
  beginRolesConfigGeneration,
  computeNextSwarmConfigForToggle,
  isModelInSwarm,
  openRolesSwarmModal,
  publishRolesConfigIfCurrent,
} from './roles-swarm-modal';

function pluralModelsMessage(count: number): UiMessage {
  return message(count === 1 ? 'common.countModelsOne' : 'common.countModelsMany', { count });
}

function hasRolesOrCompaction(entry: Partial<CustomModelEntry>): boolean {
  return (
    (Array.isArray(entry.nativeRoles) && entry.nativeRoles.length > 0) ||
    entry.compactionThresholdPercent !== undefined ||
    Boolean(entry.compactionReasoningEffort)
  );
}

function sameStringArray(a: unknown, b: unknown): boolean {
  const listA = Array.isArray(a) ? a.filter((v): v is string => typeof v === 'string') : [];
  const listB = Array.isArray(b) ? b.filter((v): v is string => typeof v === 'string') : [];
  return listA.length === listB.length && listA.every((v, i) => v === listB[i]);
}

function classifyModelSaveScope(
  saved: CustomModelEntry,
  existing: CustomModelEntry | undefined,
  mode: 'edit' | 'duplicate' | 'discover',
): PendingApplyScope {
  if (mode !== 'edit' || !existing) {
    return hasRolesOrCompaction(saved) ? 'restart-required' : 'new-session';
  }
  const restartFieldChanged =
    (saved.compactionThresholdPercent ?? undefined) !== (existing.compactionThresholdPercent ?? undefined) ||
    (saved.compactionReasoningEffort || undefined) !== (existing.compactionReasoningEffort || undefined) ||
    !sameStringArray(saved.nativeRoles, existing.nativeRoles);
  if (restartFieldChanged) return 'restart-required';

  const catalogFieldChanged =
    saved.name !== existing.name ||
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

export function createModelManagerPanel(state: PreloadState, googleFleet: GoogleFleetPanel): ModelManagerPanel {
  let renderVersion = 0;
  let swarmToggleQueue: Promise<void> = Promise.resolve();

  function readActionError(error: unknown, fallback: UiText): UiText {
    if (isUiError(error)) return error.uiMessage;
    if (error && typeof error === 'object' && 'message' in error) {
      const msg = (error as { message?: unknown }).message;
      if (typeof msg === 'string') {
        const cleaned = msg.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
        return cleaned || fallback;
      }
    }
    return formatErrorMessage(error, '') || fallback;
  }

  function stripTransientNativeFields(entry: Partial<CustomModelEntry>): Record<string, unknown> {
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

  function setRowStatusAfterRender(modelName: string, statusText: UiText, error = false): boolean {
    const rows = Array.from(document.querySelectorAll<HTMLElement>('#agy-custom-models-content [data-model-name]'));
    const row = rows.find((item) => item.dataset.modelName === modelName);
    const target = row?.querySelector<HTMLElement>('.agy-status');
    if (!target) return false;
    setStatus(target, statusText, error);
    return true;
  }

  function enqueueSwarmToggle(modelName: string, rowStatus: HTMLElement): Promise<void> {
    const reportRowFailure = (errText: UiText) => {
      if (rowStatus.isConnected) {
        setStatus(rowStatus, errText, true);
      } else if (!setRowStatusAfterRender(modelName, errText, true)) {
        const mainStatus = document.getElementById('agy-main-status');
        if (mainStatus) setStatus(mainStatus, errText, true);
      }
    };
    const run = swarmToggleQueue.then(async () => {
      const opGen = beginRolesConfigGeneration(state);
      try {
        const [rolesRaw, modelsRaw] = await Promise.all([
          storageAPI.getOrchestratorRolesConfig(),
          storageAPI.getCustomModels(),
        ]);
        const payload = assertIpcValue<OrchestratorRolesPayload>(rolesRaw, message('roles.loadConfigError'));
        const freshModels = assertIpcArray<CustomModelEntry>(modelsRaw, message('models.loadError'));
        if (!payload || typeof payload !== 'object' || !payload.config || typeof payload.config !== 'object') {
          throw new UiError(message('roles.configUnavailable'));
        }
        if (payload.configSource === 'corrupt-fallback') {
          throw new UiError(message('models.swarmCorruptConfig'));
        }
        if (typeof payload.revision !== 'string' || !payload.revision.trim()) {
          throw new UiError(message('models.swarmRevisionRequired'));
        }
        const nextConfig = computeNextSwarmConfigForToggle(payload.config, freshModels, modelName);
        const saved = requireSuccess(
          assertIpcValue<ActionResult & OrchestratorRolesPayload>(
            await storageAPI.saveOrchestratorRolesConfig(nextConfig, payload.revision),
            message('models.swarmToggleError'),
          ),
          message('models.swarmToggleError'),
        );
        publishRolesConfigIfCurrent(state, opGen, saved);
        state.onNotifyConfigChange('restart-required', message('models.swarmUpdatedNotice', { name: modelName }));
        await modelsChanged();
      } catch (error) {
        reportRowFailure(readActionError(error, message('models.swarmToggleError')));
      }
    });
    swarmToggleQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function modelsChanged(): Promise<void> {
    const restore = captureScrollPosition(document.getElementById('agy-custom-models-section') || document.body);
    googleFleet.invalidateQuotas();
    await renderCustomModelsList();
    const mount = state.onFindSettingsMount();
    if (mount) findRefreshButton(mount)?.click();
    restore();
  }
  function uniqueName(base: string): string {
    let name = base,
      index = 2;
    while (state.modelList.some((model) => model.name === name)) name = `${base}-${index++}`;
    return name;
  }
  function openDeleteModelModal(model: CustomModelEntry): void {
    const { body, status, close } = openModal(state, message('models.deleteModalTitle'));
    body.append(
      element('p', '', message('models.deleteModalPrompt', { name: model.displayName || model.name })),
      element('p', 'agy-muted', message('models.deleteModalDetail')),
    );
    const actions = element('div', 'agy-actions');
    const confirmDeleteBtn = button(
      message('models.deleteModalConfirm'),
      async () => {
        const visibleRows = Array.from(
          document.querySelectorAll<HTMLElement>('#agy-custom-models-content [data-model-name]'),
        );
        const deletedIndex = visibleRows.findIndex((row) => row.dataset.modelName === model.name);
        const adjacentNames = [
          ...visibleRows.slice(deletedIndex + 1),
          ...visibleRows.slice(0, deletedIndex).reverse(),
        ].map((row) => row.dataset.modelName);
        setStatus(status, message('models.deletingStatus'));
        requireSuccess(await storageAPI.deleteCustomModel(model.name));
        state.onNotifyConfigChange(
          'new-session',
          message('models.deletedNotice', { name: model.displayName || model.name }),
        );
        // The user may have closed this dialog while storage was updating.
        const dialogStillOpen = body.isConnected;
        if (dialogStillOpen) close();
        const focusAfterClose = document.activeElement;
        await modelsChanged();
        if (
          dialogStillOpen &&
          !document.getElementById('agy-modal-overlay') &&
          (document.activeElement === document.body || document.activeElement === focusAfterClose)
        ) {
          const remainingRows = Array.from(
            document.querySelectorAll<HTMLElement>('#agy-custom-models-content [data-model-name]'),
          );
          const adjacentRow = adjacentNames
            .map((name) => remainingRows.find((row) => row.dataset.modelName === name))
            .find(Boolean);
          const nextFocus =
            adjacentRow?.querySelector<HTMLButtonElement>('button[data-custgrav-action="delete-model"]') ||
            document.getElementById('agy-add-model');
          nextFocus?.focus({ preventScroll: true });
        }
      },
      status,
      false,
    );
    confirmDeleteBtn.classList.add('agy-btn-danger');
    actions.append(
      button(message('common.cancel'), close, undefined, false, 'sm', { bypassBusyGuard: true }),
      confirmDeleteBtn,
    );
    body.append(actions);
  }

  async function renderCustomModelsList(): Promise<void> {
    hideUiTooltip();
    const target = document.getElementById('agy-custom-models-content');
    if (!target) return;
    const version = ++renderVersion;
    const loadGen = beginRolesConfigGeneration(state);
    try {
      const [modelsRaw, rolesConfig] = await Promise.all([
        storageAPI.getCustomModels(),
        storageAPI
          .getOrchestratorRolesConfig()
          .then((raw) => {
            const parsed = assertIpcValue<OrchestratorRolesPayload>(raw, message('roles.loadConfigError'));
            return parsed && typeof parsed === 'object' && parsed.config && typeof parsed.config === 'object'
              ? parsed
              : null;
          })
          .catch(() => null),
      ]);
      const models = assertIpcArray<CustomModelEntry>(modelsRaw, message('models.loadError'));
      if (version !== renderVersion || !target.isConnected) return;
      const restoreScroll = captureScrollPosition(target);
      state.modelList = models;
      publishRolesConfigIfCurrent(state, loadGen, rolesConfig);
      syncPickerCache(state, models);
      googleFleet.renderGoogleFleet();
      void googleFleet.refreshFleetQuotas();
      const prefs = readUiPrefs();
      const sectionEl = document.getElementById('agy-custom-models-section');
      if (sectionEl) sectionEl.dataset.configOpen = String(prefs.showConfig);

      const content = document.createDocumentFragment();
      const totalByGroup = new Map<string, CustomModelEntry[]>();
      const groups = new Map<string, CustomModelEntry[]>();
      let hiddenDisabledCount = 0;
      let matchingCount = 0;
      for (const model of models) {
        const key = `${model.provider}\n${model.apiUrl}`;
        totalByGroup.set(key, [...(totalByGroup.get(key) || []), model]);
        if (
          state.searchTerm &&
          !`${model.displayName} ${model.name} ${model.externalModelName} ${model.provider}`
            .toLowerCase()
            .includes(state.searchTerm)
        )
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
        setUiElementText(
          disabledDesc,
          !prefs.showDisabled && hiddenDisabledCount > 0
            ? message('settings.showDisabledHiddenDesc', { count: hiddenDisabledCount })
            : message('settings.showDisabledDesc'),
        );
      }

      if (!groups.size) {
        if (!prefs.showDisabled && hiddenDisabledCount > 0) {
          const emptyCard = element('div', 'agy-card agy-empty-card');
          emptyCard.id = 'agy-disabled-empty-state';
          emptyCard.append(
            element(
              'p',
              'agy-muted',
              message(hiddenDisabledCount === 1 ? 'models.hiddenDisabledOne' : 'models.hiddenDisabledMany', {
                count: hiddenDisabledCount,
              }),
            ),
            button(
              message('models.showAllModels'),
              () => {
                const nextPrefs = { ...readUiPrefs(), showDisabled: true };
                writeUiPrefs(nextPrefs);
                const disabledBtn = document.getElementById('agy-toggle-disabled');
                disabledBtn?.setAttribute('aria-checked', 'true');
                void renderCustomModelsList();
              },
              undefined,
              false,
              'xs',
            ),
          );
          content.append(emptyCard);
        } else {
          content.append(
            element(
              'p',
              'agy-muted',
              matchingCount || models.length ? message('models.noSearchMatch') : message('models.emptyHint'),
            ),
          );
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
        const group = element('section', 'agy-group');
        group.dataset.groupKey = groupKey;
        const header = element('div', 'agy-group-heading');
        const heading = element('div', 'agy-group-header-info');
        const totalGroupModels = totalByGroup.get(groupKey) || groupModels;
        const enabledCount = totalGroupModels.filter((model) => model.enabled !== false).length;
        const isGroupFiltered = groupModels.length < totalGroupModels.length;
        const isCollapsed = prefs.collapsedGroups.includes(groupKey);
        const titleLine = element('div', 'agy-group-title-line');
        const toggleBtn = element('button', 'agy-group-toggle no-focus-ring') as HTMLButtonElement;
        toggleBtn.type = 'button';
        toggleBtn.setAttribute('aria-expanded', String(!isCollapsed));
        toggleBtn.setAttribute('aria-controls', groupCardId);
        const chevron = createNativeSvg(NATIVE_CHEVRON_RIGHT_PATH, 16);
        chevron.classList.add('agy-group-chevron');
        const groupTitle = element('h3', 'agy-group-name', formatProviderDisplayName(first.provider));
        const groupCount = element(
          'span',
          'agy-badge agy-group-count',
          isGroupFiltered
            ? message('models.groupCountFiltered', {
                enabled: enabledCount,
                total: totalGroupModels.length,
                shown: groupModels.length,
              })
            : message('models.groupCount', { enabled: enabledCount, total: totalGroupModels.length }),
        );
        toggleBtn.append(chevron, groupTitle, groupCount);
        titleLine.append(toggleBtn);
        heading.append(titleLine, element('div', 'agy-muted agy-group-endpoint', first.apiUrl));

        const groupStatus = statusNode();
        const actions = element('div', 'agy-actions agy-group-actions');
        actions.hidden = !prefs.showConfig;
        actions.append(
          attachTooltip(
            button(message('models.discoverModels'), () => openModelModal(first, 'discover'), groupStatus, false, 'xs'),
            message('models.discoverModelsTooltip'),
          ),
        );
        const allEnabled = groupModels.every((model) => model.enabled !== false);
        const toggleGroupLabel = isGroupFiltered
          ? allEnabled
            ? message('models.disableVisible')
            : message('models.enableVisible')
          : allEnabled
            ? message('models.disableGroup')
            : message('models.enableGroup');
        const toggleGroupTip = isGroupFiltered
          ? allEnabled
            ? message('models.disableVisibleTip')
            : message('models.enableVisibleTip')
          : allEnabled
            ? message('models.disableGroupTip')
            : message('models.enableGroupTip');
        actions.append(
          attachTooltip(
            button(
              toggleGroupLabel,
              async () => {
                let savedCount = 0;
                let failure: unknown;
                try {
                  for (const model of groupModels) {
                    const latest = state.modelList.find((entry) => entry.name === model.name) || model;
                    requireSuccess(
                      await storageAPI.saveCustomModel({ ...latest, enabled: !allEnabled }),
                      message('models.saveFailed'),
                    );
                    savedCount++;
                  }
                } catch (error) {
                  failure = error;
                } finally {
                  if (savedCount > 0) {
                    await modelsChanged();
                    state.onNotifyConfigChange(
                      'new-session',
                      message(allEnabled ? 'models.groupDisabledNotice' : 'models.groupEnabledNotice', {
                        count: pluralModelsMessage(savedCount),
                      }),
                    );
                  }
                }
                if (failure !== undefined) {
                  const errDetail: UiText = formatErrorMessage(failure, '') || message('models.saveFailed');
                  const msg: UiText =
                    savedCount > 0
                      ? message(allEnabled ? 'models.partialGroupDisableError' : 'models.partialGroupEnableError', {
                          saved: savedCount,
                          total: pluralModelsMessage(groupModels.length),
                          error: errDetail,
                        })
                      : errDetail;
                  if (savedCount > 0) {
                    const liveGroup = Array.from(
                      document.querySelectorAll<HTMLElement>('#agy-custom-models-content .agy-group'),
                    ).find((el) => el.dataset.groupKey === groupKey);
                    const liveStatus =
                      liveGroup?.querySelector<HTMLElement>(':scope > .agy-status') ||
                      document.getElementById('agy-main-status');
                    if (liveStatus) {
                      setStatus(liveStatus, msg, true);
                      return;
                    }
                  }
                  if (isUiMessage(msg)) throw new UiError(msg);
                  throw new Error(msg);
                }
              },
              groupStatus,
              false,
              'xs',
            ),
            toggleGroupTip,
          ),
        );
        header.append(heading, actions);
        const card = element('div', 'agy-card agy-group-card');
        card.id = groupCardId;
        card.hidden = isCollapsed;
        toggleBtn.addEventListener('click', () => {
          const current = readUiPrefs();
          const set = new Set(current.collapsedGroups);
          const nextCollapsed = !set.has(groupKey);
          if (nextCollapsed) set.add(groupKey);
          else set.delete(groupKey);
          writeUiPrefs({ ...current, collapsedGroups: [...set] });
          card.hidden = nextCollapsed;
          toggleBtn.setAttribute('aria-expanded', String(!nextCollapsed));
          toggleBtn.focus({ preventScroll: true });
        });
        group.append(header, groupStatus, card);
        for (const model of groupModels) {
          const isEnabled = model.enabled !== false;
          const row = element('div', 'agy-row');
          row.dataset.modelName = model.name;
          row.dataset.enabled = String(isEnabled);
          const rowTop = element('div', 'agy-row-top');
          const info = element('div', 'agy-row-info');
          const titleRow = element('div', 'agy-row-title');
          titleRow.append(element('span', 'agy-row-name', model.displayName || model.name));
          const subRow = element('div', 'agy-row-sub');
          subRow.append(element('span', 'agy-muted agy-row-id', model.externalModelName));
          const metaRow = element('span', 'agy-row-meta');
          const statePill = element(
            'span',
            'agy-pill agy-pill-status',
            isEnabled ? message('common.enabled') : message('common.disabled'),
          );
          statePill.dataset.enabled = String(isEnabled);
          metaRow.append(statePill);
          if (model.reasoningEffort || model.defaultReasoningEffort) {
            const effortPill = element(
              'span',
              'agy-pill',
              message('models.effortPill', { effort: savedEffortMessage(model) }),
            );
            effortPill.dataset.custgravRole = 'effort-pill';
            metaRow.append(effortPill);
          }
          if (Array.isArray(model.nativeRoles)) {
            if (model.nativeRoles.includes('orchestrator')) {
              metaRow.append(element('span', 'agy-pill agy-pill-accent', message('models.roleOrchestrator')));
            }
            if (model.nativeRoles.includes('executor')) {
              metaRow.append(element('span', 'agy-pill agy-pill-accent', message('models.roleExecutor')));
            }
          }
          if (isModelInSwarm(model, state.orchestratorRolesConfig?.config)) {
            metaRow.append(element('span', 'agy-pill agy-pill-swarm', message('models.swarm')));
          }
          subRow.append(metaRow);
          info.append(titleRow, subRow);
          if (model.nativePickerAvailable === false)
            info.append(
              element('div', 'agy-muted', nonBlankText(model.nativePickerError) ?? message('models.notInNativePicker')),
            );
          const rowStatus = statusNode();
          info.append(rowStatus);
          const primaryActions = element('div', 'agy-actions agy-row-primary');
          const toggleEnabledBtn = button(
            isEnabled ? message('models.disable') : message('models.enable'),
            async () => {
              const latest = state.modelList.find((entry) => entry.name === model.name) || model;
              const nextEnabled = latest.enabled === false;
              requireSuccess(
                await storageAPI.saveCustomModel({ ...latest, enabled: nextEnabled }),
                message('models.saveFailed'),
              );
              state.onNotifyConfigChange(
                'new-session',
                message(nextEnabled ? 'models.enabledNotice' : 'models.disabledNotice', {
                  name: latest.displayName || latest.name,
                }),
              );
              await modelsChanged();
            },
            rowStatus,
            false,
            'xs',
          );
          toggleEnabledBtn.setAttribute('aria-pressed', String(isEnabled));
          if (isEnabled) toggleEnabledBtn.classList.add('agy-btn-state-on');
          attachTooltip(toggleEnabledBtn, isEnabled ? message('models.disableTip') : message('models.enableTip'));
          const editBtn = attachTooltip(
            button(message('models.edit'), () => openModelModal(model, 'edit'), rowStatus, false, 'xs'),
            message('models.editTip'),
          );
          primaryActions.append(toggleEnabledBtn, editBtn);
          rowTop.append(info, primaryActions);

          const secondaryActions = element('div', 'agy-actions agy-row-secondary');
          secondaryActions.hidden = !prefs.showConfig;
          let rowProbeSeq = 0;
          const runGuardedRowProbe = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
            const seq = ++rowProbeSeq;
            try {
              const result = await fn();
              if (seq !== rowProbeSeq || !row.isConnected || !rowStatus.isConnected) return undefined;
              return result;
            } catch (error) {
              if (seq !== rowProbeSeq || !row.isConnected || !rowStatus.isConnected) return undefined;
              throw error;
            }
          };
          const testBtn = button(
            message('models.test'),
            async () => {
              const latest = state.modelList.find((entry) => entry.name === model.name) || model;
              setStatus(rowStatus, message('models.testingStatus'));
              const raw = await runGuardedRowProbe(() => storageAPI.testModelConnection(latest));
              if (!raw) return;
              const result = requireSuccess(raw);
              setStatus(rowStatus, nonBlankText(result.message) || message('models.connectionOk'));
            },
            rowStatus,
            false,
            'xs',
          );
          testBtn.classList.add('agy-btn-ghost');
          attachTooltip(testBtn, message('models.testTip'));

          const testGenBtn = button(
            message('models.testGeneration'),
            async () => {
              const latest = state.modelList.find((entry) => entry.name === model.name) || model;
              setStatus(rowStatus, message('models.testingGenerationStatus'));
              const raw = await runGuardedRowProbe(() => storageAPI.testModelGeneration(latest));
              if (!raw) return;
              const result = requireSuccess(raw);
              setStatus(rowStatus, nonBlankText(result.message) || message('models.generationOk'));
            },
            rowStatus,
            false,
            'xs',
          );
          testGenBtn.classList.add('agy-btn-ghost');
          attachTooltip(testGenBtn, message('models.testGenerationTip'));

          const testToolsBtn = button(
            message('models.testTools'),
            async () => {
              const latest = state.modelList.find((entry) => entry.name === model.name) || model;
              setStatus(rowStatus, message('models.testingToolsStatus'));
              const result = await runGuardedRowProbe(() => storageAPI.testModelTools(latest));
              if (!result) return;
              requireSuccess(result);
              const fallbackSummary: UiText =
                typeof result.latencyMs === 'number'
                  ? message(result.roundTripVerified ? 'models.toolsRoundTripOkMs' : 'models.toolsOkMs', {
                      ms: result.latencyMs,
                    })
                  : message(result.roundTripVerified ? 'models.toolsRoundTripOk' : 'models.toolsOk');
              setStatus(rowStatus, nonBlankText(result.message) || fallbackSummary);
            },
            rowStatus,
            false,
            'xs',
          );
          testToolsBtn.classList.add('agy-btn-ghost');
          attachTooltip(testToolsBtn, message('models.testToolsTip'));

          const syncBtn = button(
            message('models.sync'),
            async () => {
              setStatus(rowStatus, message('models.syncingMetadataStatus'));
              const rawRefreshed = await runGuardedRowProbe(() => storageAPI.refreshModelMetadata(model.name));
              if (!rawRefreshed) return;
              const refreshed = requireSuccess(rawRefreshed) as ModelMetadataRefreshResult;
              const latest = state.modelList.find((entry) => entry.name === model.name);
              if (!row.isConnected || !latest) return;
              if (!refreshed.found) {
                setStatus(rowStatus, message('models.notListedByProvider', { id: model.externalModelName }));
                return;
              }
              const updated = stripTransientNativeFields(latest) as CustomModelEntry;
              if (refreshed.supportsThinking !== undefined) updated.supportsThinking = refreshed.supportsThinking;
              if (Array.isArray(refreshed.supportedReasoningEfforts)) {
                if (refreshed.supportedReasoningEfforts.length > 0) {
                  updated.supportedReasoningEfforts = [...refreshed.supportedReasoningEfforts];
                } else {
                  delete updated.supportedReasoningEfforts;
                }
              } else if (refreshed.supportsThinking === false) {
                delete updated.supportedReasoningEfforts;
              }
              const allowedEfforts =
                Array.isArray(updated.supportedReasoningEfforts) && updated.supportedReasoningEfforts.length > 0
                  ? updated.supportedReasoningEfforts
                  : undefined;
              if (updated.supportsThinking === false) {
                delete updated.defaultReasoningEffort;
                delete updated.reasoningEffort;
              } else {
                if (
                  refreshed.defaultReasoningEffort &&
                  (!allowedEfforts || allowedEfforts.includes(refreshed.defaultReasoningEffort))
                ) {
                  updated.defaultReasoningEffort = refreshed.defaultReasoningEffort;
                } else if (
                  allowedEfforts &&
                  updated.defaultReasoningEffort &&
                  !allowedEfforts.includes(updated.defaultReasoningEffort)
                ) {
                  delete updated.defaultReasoningEffort;
                }
                if (allowedEfforts && updated.reasoningEffort && !allowedEfforts.includes(updated.reasoningEffort)) {
                  delete updated.reasoningEffort;
                }
              }
              if (refreshed.supportsVision !== undefined) updated.supportsVision = refreshed.supportsVision;
              if (
                updated.contextWindow == null &&
                typeof refreshed.contextWindow === 'number' &&
                (typeof updated.maxOutputTokens !== 'number' || refreshed.contextWindow > updated.maxOutputTokens)
              ) {
                updated.contextWindow = refreshed.contextWindow;
              }
              if (
                updated.maxOutputTokens == null &&
                typeof refreshed.maxOutputTokens === 'number' &&
                (typeof updated.contextWindow !== 'number' || refreshed.maxOutputTokens < updated.contextWindow)
              ) {
                updated.maxOutputTokens = refreshed.maxOutputTokens;
              }
              requireSuccess(await storageAPI.saveCustomModel(updated), message('models.saveFailed'));
              state.onNotifyConfigChange(
                'new-session',
                message('models.syncedMetadataNotice', { id: refreshed.externalModelName || model.externalModelName }),
              );
              await modelsChanged();
              setRowStatusAfterRender(
                model.name,
                message('models.syncedMetadataNotice', { id: refreshed.externalModelName || model.externalModelName }),
              );
            },
            rowStatus,
            false,
            'xs',
          );
          syncBtn.classList.add('agy-btn-ghost');
          attachTooltip(syncBtn, message('models.syncTip'));

          const roleToggleButton = (role: 'orchestrator' | 'executor', label: UiText, tip: UiText) => {
            const active = Array.isArray(model.nativeRoles) && model.nativeRoles.includes(role);
            const roleBtn = button(
              label,
              async () => {
                const latest = state.modelList.find((entry) => entry.name === model.name) || model;
                const currentSet = new Set(Array.isArray(latest.nativeRoles) ? latest.nativeRoles : []);
                if (currentSet.has(role)) currentSet.delete(role);
                else currentSet.add(role);
                const ordered = (['orchestrator', 'executor'] as const).filter((candidate) =>
                  currentSet.has(candidate),
                );
                const payload = stripTransientNativeFields(latest) as CustomModelEntry;
                if (ordered.length > 0) payload.nativeRoles = ordered;
                else delete payload.nativeRoles;
                requireSuccess(await storageAPI.saveCustomModel(payload), message('models.saveFailed'));
                state.onNotifyConfigChange(
                  'restart-required',
                  message('models.roleUpdatedNotice', {
                    role: message(role === 'orchestrator' ? 'models.roleOrchestrator' : 'models.roleExecutor'),
                    name: latest.displayName || latest.name,
                  }),
                );
                await modelsChanged();
              },
              rowStatus,
              false,
              'xs',
            );
            roleBtn.classList.add('agy-btn-ghost');
            if (active) roleBtn.classList.add('agy-btn-role-on');
            roleBtn.setAttribute('aria-pressed', String(active));
            attachTooltip(roleBtn, tip);
            return roleBtn;
          };
          const orchBtn = roleToggleButton(
            'orchestrator',
            message('models.roleOrchestrator'),
            message('models.roleOrchestratorTip'),
          );
          const execBtn = roleToggleButton(
            'executor',
            message('models.roleExecutor'),
            message('models.roleExecutorTip'),
          );
          const swarmActive = isModelInSwarm(model, state.orchestratorRolesConfig?.config);
          const swarmBtn = button(
            message('models.swarm'),
            () => enqueueSwarmToggle(model.name, rowStatus),
            rowStatus,
            false,
            'xs',
          );
          swarmBtn.classList.add('agy-btn-ghost');
          if (swarmActive) swarmBtn.classList.add('agy-btn-state-on');
          swarmBtn.setAttribute('aria-pressed', String(swarmActive));
          attachTooltip(swarmBtn, message('models.swarmTip'));

          const dupBtn = button(
            message('models.duplicate'),
            () => openModelModal(model, 'duplicate'),
            rowStatus,
            false,
            'xs',
          );
          dupBtn.classList.add('agy-btn-ghost');
          attachTooltip(dupBtn, message('models.duplicateTip'));
          const deleteBtn = button(message('models.delete'), () => openDeleteModelModal(model), rowStatus, false, 'xs');
          deleteBtn.dataset.custgravAction = 'delete-model';
          deleteBtn.classList.add('agy-btn-ghost', 'agy-btn-danger');
          attachTooltip(deleteBtn, message('models.deleteTip'));
          const effortButtons =
            model.supportsThinking === false
              ? []
              : [
                  (() => {
                    const resolvedFormat = resolveModelApiFormat(model);
                    const declaredOpenAi =
                      (resolvedFormat === 'openai' || resolvedFormat === 'openai-responses') &&
                      supportsReasoningEffort(model, state.providersCache) &&
                      !!model.supportedReasoningEfforts?.length;
                    const effortBtn = button(
                      message('models.effortVariants'),
                      async () => {
                        setStatus(rowStatus, message('models.creatingVariantsStatus'));
                        const result = requireSuccess(
                          await ipcRenderer.invoke('storage:create-effort-variants', model.name),
                        );
                        state.onNotifyConfigChange(
                          'new-session',
                          message('models.createdVariantsNotice', {
                            count: result.count ?? 3,
                            name: model.displayName || model.name,
                          }),
                        );
                        await modelsChanged();
                        setRowStatusAfterRender(
                          model.name,
                          message('models.createdVariantsRow', { count: result.count ?? 3 }),
                        );
                      },
                      rowStatus,
                      false,
                      'xs',
                    );
                    effortBtn.classList.add('agy-btn-ghost');
                    attachTooltip(
                      effortBtn,
                      declaredOpenAi
                        ? message('models.effortVariantsDeclaredTip')
                        : message('models.effortVariantsDefaultTip'),
                    );
                    return effortBtn;
                  })(),
                ];
          const actionSep = () => {
            const sep = element('span', 'agy-action-sep');
            sep.setAttribute('aria-hidden', 'true');
            return sep;
          };
          secondaryActions.append(
            testBtn,
            testGenBtn,
            testToolsBtn,
            actionSep(),
            syncBtn,
            orchBtn,
            execBtn,
            swarmBtn,
            actionSep(),
            dupBtn,
            ...effortButtons,
            deleteBtn,
          );
          row.append(rowTop, secondaryActions);
          card.append(row);
        }
        content.append(group);
      }
      if (groups.size > 0 && !prefs.showDisabled && hiddenDisabledCount > 0) {
        content.append(
          element(
            'p',
            'agy-muted',
            message(hiddenDisabledCount === 1 ? 'models.hiddenDisabledOne' : 'models.hiddenDisabledMany', {
              count: hiddenDisabledCount,
            }),
          ),
        );
      }
      target.replaceChildren(content);
      restoreScroll();
    } catch (error) {
      if (version !== renderVersion || !target.isConnected) return;
      const errNode = element(
        'div',
        'agy-status agy-error',
        formatErrorMessage(error, '') || message('models.loadError'),
      );
      errNode.setAttribute('role', 'status');
      target.replaceChildren(errNode);
    }
  }

  async function openModelModal(
    existing?: CustomModelEntry,
    mode: 'edit' | 'duplicate' | 'discover' = 'edit',
  ): Promise<void> {
    const modalTitle: UiText =
      mode === 'duplicate'
        ? message('models.modalTitleDuplicate')
        : mode === 'discover'
          ? message('models.modalTitleDiscover')
          : existing
            ? message('models.modalTitleEdit')
            : message('models.modalTitleAdd');
    const modalSubtitle: UiText =
      mode === 'discover'
        ? message('models.modalSubtitleDiscover')
        : existing && mode === 'edit'
          ? existing.externalModelName || existing.name
          : message('models.modalSubtitleDefault');
    const { body, status, footer, close } = openModal(state, modalTitle, { subtitle: modalSubtitle, size: 'lg' });
    try {
      const presets = assertIpcArray<ProviderPreset>(
        await storageAPI.getPresets(),
        message('models.presetsUnavailable'),
      );
      if (!body.isConnected) return;
      state.providersCache = [...presets];
      const providers = [...presets];
      if (existing && !providers.some((preset) => preset.id === existing.provider))
        providers.push({
          id: existing.provider,
          label: existing.provider,
          defaultUrl: existing.apiUrl,
          apiFormat: resolveModelApiFormat(existing, presets),
          keyRequired: false,
        });
      if (!providers.length) throw new UiError(message('models.presetsUnavailable'));
      const seedModel = mode === 'discover' ? undefined : existing;

      // All three panels remain mounted in the DOM (inactive panels use `hidden`)
      // so form state, validation, and external selectors stay accessible without tab switching.
      const basicsPanel = element('div');
      const routingPanel = element('div');
      const advancedPanel = element('div');
      const tabs = createSegmentedTabs(
        [
          { id: 'model-basics', label: message('models.tabBasics'), panel: basicsPanel },
          { id: 'model-routing', label: message('models.tabRouting'), panel: routingPanel },
          { id: 'model-advanced', label: message('models.tabAdvanced'), panel: advancedPanel },
        ],
        'model-basics',
      );
      body.append(tabs.nav, basicsPanel, routingPanel, advancedPanel);

      function focusModalControl(control: HTMLElement): void {
        const panel = control.closest<HTMLElement>('[role="tabpanel"]');
        if (panel?.hidden && panel.id.startsWith('agy-tabpanel-')) {
          tabs.select(panel.id.slice('agy-tabpanel-'.length));
        }
        const details = control.closest('details');
        if (details && !details.open) details.open = true;
        if (!control.closest('[hidden]')) {
          control.focus({ preventScroll: true });
        }
      }
      function readUrlField(input: HTMLInputElement): string {
        try {
          return validUrl(input.value);
        } catch (error) {
          focusModalControl(input);
          throw error;
        }
      }
      function readNumberField(input: HTMLInputElement, title: UiText, minimum = 0): number | undefined {
        try {
          return readNumber(input, title, minimum);
        } catch (error) {
          focusModalControl(input);
          throw error;
        }
      }
      function readJsonField(input: HTMLTextAreaElement, title: UiText): Record<string, unknown> | undefined {
        try {
          return readJson(input, title);
        } catch (error) {
          focusModalControl(input);
          throw error;
        }
      }
      function failField(control: HTMLElement, errMsg: UiText): never {
        focusModalControl(control);
        if (isUiMessage(errMsg)) throw new UiError(errMsg);
        throw new Error(errMsg);
      }
      let modalProbeSeq = 0;

      const endpointSection = createFormSection(basicsPanel, message('models.sectionEndpoint'));
      const endpointGrid = element('div', 'agy-grid');
      const provider = selectField(
        endpointGrid,
        message('models.provider'),
        'agy-provider',
        providers.map((preset) => [preset.id, preset.label]),
        existing?.provider || providers[0].id,
      );
      const preset = () => providers.find((value) => value.id === provider.value) || providers[0];
      const apiUrl = field(
        endpointGrid,
        message('models.apiUrl'),
        'agy-api-url',
        existing?.apiUrl || preset().defaultUrl,
        'url',
      );
      endpointSection.append(endpointGrid);
      const workersHint = element('p', 'agy-inline-note', message('models.workersHint'));
      endpointSection.append(workersHint);
      function workersConnection(): boolean {
        if (provider.value === 'workers-ai') return true;
        try {
          const url = new URL(apiUrl.value);
          return url.origin === 'https://api.cloudflare.com' && /^\/client\/v4\/accounts\//.test(url.pathname);
        } catch {
          return false;
        }
      }
      const updateWorkersHint = () => {
        workersHint.hidden = !workersConnection();
      };
      apiUrl.addEventListener('input', updateWorkersHint);
      updateWorkersHint();

      const authRow = element('div', 'agy-grid');
      const apiKey = field(
        authRow,
        message('models.apiKey'),
        'agy-api-key',
        existing?.apiKey === 'none' ? '' : existing?.apiKey || '',
        'password',
      );
      bindUiAttribute(
        apiKey,
        'placeholder',
        preset().keyRequired
          ? message('models.apiKeyRequiredPlaceholder')
          : message('models.apiKeyOptionalPlaceholder'),
      );
      const opencodeAuth = selectField(
        authRow,
        message('models.opencodeAuth'),
        'agy-opencode-auth',
        [
          ['auth', message('models.opencodeAuthKey')],
          ['noAuth', message('models.opencodeAuthKeyless')],
        ],
        existing?.apiKey && existing.apiKey !== 'none' ? 'auth' : 'noAuth',
      );
      attachFieldInfo(opencodeAuth, message('models.opencodeAuthInfo'));
      const authMode = selectField(
        authRow,
        message('models.authentication'),
        'agy-auth-mode',
        [
          ['api-key', message('models.authApiKey')],
          ['codex-local', message('models.authCodexLocal')],
        ],
        seedModel?.authMode === 'codex-local' ||
          (seedModel?.authMode === undefined && (seedModel?.provider || provider.value) === 'openai-codex')
          ? 'codex-local'
          : 'api-key',
      );
      attachFieldInfo(authMode, message('models.authCodexInfo'));
      endpointSection.append(authRow);

      const isOpencode = () =>
        ['opencode', 'zen'].includes(provider.value) ||
        (() => {
          try {
            const url = new URL(apiUrl.value);
            return url.origin === 'https://opencode.ai' && !/\/(?:zen|inference)\/go\//.test(url.pathname);
          } catch {
            return false;
          }
        })();
      const isCodexAuthSelected = (): boolean =>
        provider.value === 'openai-codex' ||
        (apiFormat.value === 'openai-responses' && authMode.value === 'codex-local');
      const keylessOpencode = () => isOpencode() && opencodeAuth.value === 'noAuth';
      let syncCodexAuthControls = () => {};
      const syncAuthRowSpan = () => {
        const labels = [apiKey.closest('label'), opencodeAuth.closest('label'), authMode.closest('label')].filter(
          (node): node is HTMLLabelElement => Boolean(node),
        );
        const visible = labels.filter((node) => !node.hidden);
        for (const node of labels) {
          node.classList.toggle('agy-span-all', visible.length === 1 && node === visible[0]);
        }
      };
      const updateOpencodeAuth = () => {
        opencodeAuth.closest('label')!.hidden = !isOpencode();
        apiKey.closest('label')!.hidden =
          provider.value === 'google-cloudcode' || keylessOpencode() || isCodexAuthSelected();
        syncAuthRowSpan();
      };
      opencodeAuth.addEventListener('change', updateOpencodeAuth);
      apiUrl.addEventListener('input', updateOpencodeAuth);

      const DISCOVERY_PAGE_SIZE = 24;
      const modelSection = createFormSection(basicsPanel, message('models.sectionModel'));
      const modelSectionActions = element('div', 'agy-form-section-actions');
      modelSection.querySelector<HTMLElement>(':scope > .agy-form-section-head')?.append(modelSectionActions);
      const modelIdentityGrid = element('div', 'agy-grid');
      const modelId = field(
        modelIdentityGrid,
        message('models.modelId'),
        'agy-model-id',
        seedModel?.externalModelName || '',
      );
      bindUiAttribute(modelId, 'placeholder', message('models.modelIdPlaceholder'));
      const displayName = field(
        modelIdentityGrid,
        message('models.displayName'),
        'agy-display-name',
        mode === 'duplicate'
          ? formatUiMessage(
              message('models.duplicateCopyName', {
                name: existing?.displayName || existing?.externalModelName || '',
              }),
            )
          : seedModel?.displayName || '',
      );
      bindUiAttribute(displayName, 'placeholder', message('models.displayNamePlaceholder'));
      const discoveryPanel = element('div', 'agy-discovery-panel');
      discoveryPanel.id = 'agy-discovery-panel';
      discoveryPanel.hidden = true;
      const modelOptionsGrid = element('div', 'agy-grid');
      const initialResolvedFormat = existing ? resolveModelApiFormat(existing, providers) : preset().apiFormat;
      const effort = selectField(
        modelOptionsGrid,
        message('models.thinkingEffort'),
        'agy-reasoning-effort',
        reasoningUiOptions(
          seedModel || { provider: provider.value, apiUrl: apiUrl.value.trim(), apiFormat: initialResolvedFormat },
          providers,
        ),
        String(seedModel?.reasoningEffort || ''),
      );
      attachFieldInfo(effort, message('models.thinkingEffortInfo'));
      const enabled = selectField(
        modelOptionsGrid,
        message('models.status'),
        'agy-enabled',
        [
          ['true', message('common.enabled')],
          ['false', message('common.disabled')],
        ],
        String(seedModel?.enabled !== false),
      );
      modelSection.append(modelIdentityGrid, discoveryPanel, modelOptionsGrid);

      const googleConfig = element('div', 'agy-subcard');
      googleConfig.id = 'agy-google-account-config';
      const googleProject = field(
        googleConfig,
        message('models.googleDefaultProject'),
        'agy-google-project',
        String(existing?.googleProject || ''),
      );
      const initialPool = existing?.googlePool as
        | {
            strategy?: string;
            maxConcurrency?: number;
            cooldownMs?: number;
            preferredAccountId?: string;
            nativeFailoverEnabled?: boolean;
          }
        | undefined;
      const poolGrid = element('div', 'agy-grid');
      const poolStrategy = selectField(
        poolGrid,
        message('models.poolStrategy'),
        'agy-google-pool-strategy',
        [
          ['round-robin', message('models.poolRoundRobin')],
          ['least-loaded', message('models.poolLeastLoaded')],
          ['quota', message('models.poolQuota')],
          ['adaptive', message('models.poolAdaptive')],
        ],
        initialPool?.strategy || 'least-loaded',
      );
      const poolConcurrency = field(
        poolGrid,
        message('models.poolConcurrency'),
        'agy-google-pool-concurrency',
        String(initialPool?.maxConcurrency || 2),
        'number',
      );
      const poolCooldown = field(
        poolGrid,
        message('models.poolCooldown'),
        'agy-google-pool-cooldown',
        String(initialPool?.cooldownMs || 60000),
        'number',
      );
      const nativeFailover = selectField(
        poolGrid,
        message('models.nativeFallback'),
        'agy-google-native-failover',
        [
          ['false', message('models.nativeFallbackOff')],
          ['true', message('models.nativeFallbackOn')],
        ],
        String(initialPool?.nativeFailoverEnabled === true),
      );
      attachFieldInfo(nativeFailover, message('models.nativeFallbackInfo'));
      googleConfig.append(poolGrid);
      const readAccounts = createGoogleAccountPanel(
        state,
        googleConfig,
        Array.isArray(existing?.googleAccounts) ? (existing.googleAccounts as GoogleAccountEntry[]) : [],
        mode === 'edit' ? existing?.name : undefined,
      );
      basicsPanel.append(googleConfig);

      // Tab 2: Routing & limits
      const protocolSection = createFormSection(routingPanel, message('models.sectionProtocolRoles'));
      const protocolGrid = element('div', 'agy-grid');
      const apiFormat = selectField(
        protocolGrid,
        message('models.apiFormat'),
        'agy-api-format',
        [
          ['openai', message('models.apiFormatOpenAi')],
          ['openai-responses', message('models.apiFormatResponses')],
          ['anthropic', message('models.apiFormatAnthropic')],
          ['google', message('models.apiFormatGoogle')],
        ],
        initialResolvedFormat,
      );
      const initialNativeRoles = Array.isArray(seedModel?.nativeRoles) ? seedModel.nativeRoles : [];
      const initialHasOrch = initialNativeRoles.includes('orchestrator');
      const initialHasExec = initialNativeRoles.includes('executor');
      const nativeRoles = selectField(
        protocolGrid,
        message('models.rolePickers'),
        'agy-native-roles',
        [
          ['', message('models.rolePickersOff')],
          ['orchestrator', message('models.rolePickersOrch')],
          ['executor', message('models.rolePickersExec')],
          ['orchestrator,executor', message('models.rolePickersBoth')],
        ],
        initialHasOrch && initialHasExec
          ? 'orchestrator,executor'
          : initialHasOrch
            ? 'orchestrator'
            : initialHasExec
              ? 'executor'
              : '',
      );
      attachFieldInfo(nativeRoles, message('models.rolePickersInfo'));
      protocolSection.append(protocolGrid, element('p', 'agy-inline-note', message('models.rolePickersNote')));
      const fallbacks = field(
        protocolSection,
        message('models.fallbackModels'),
        'agy-fallback-models',
        Array.isArray(seedModel?.fallbackModels) ? seedModel.fallbackModels.join(', ') : '',
      );
      bindUiAttribute(fallbacks, 'placeholder', message('models.fallbackModelsPlaceholder'));
      attachFieldInfo(fallbacks, message('models.fallbackModelsInfo'));

      const capSection = createFormSection(routingPanel, message('models.sectionCapabilities'));
      const capGrid = element('div', 'agy-grid');
      const thinkingSupport = selectField(
        capGrid,
        message('models.reasoningThinking'),
        'agy-supports-thinking',
        [
          ['', message('models.autoDetect')],
          ['true', message('models.supported')],
          ['false', message('models.unsupported')],
        ],
        seedModel?.supportsThinking == null ? '' : String(seedModel.supportsThinking),
      );
      const vision = selectField(
        capGrid,
        message('models.imageInput'),
        'agy-vision',
        [
          ['', message('models.autoDetect')],
          ['true', message('models.supported')],
          ['false', message('models.unsupported')],
        ],
        seedModel?.supportsVision == null ? '' : String(seedModel.supportsVision),
      );
      capSection.append(capGrid);

      const limitsGrid = element('div', 'agy-grid-3');
      const context = field(
        limitsGrid,
        message('models.contextWindow'),
        'agy-context-window',
        seedModel?.contextWindow != null ? String(seedModel.contextWindow) : '',
        'number',
      );
      bindUiAttribute(context, 'placeholder', message('models.tokensPlaceholder'));
      const maxOutput = field(
        limitsGrid,
        message('models.maxOutput'),
        'agy-max-output',
        seedModel?.maxOutputTokens != null ? String(seedModel.maxOutputTokens) : '',
        'number',
      );
      bindUiAttribute(maxOutput, 'placeholder', message('models.tokensPlaceholder'));
      const thinking = field(
        limitsGrid,
        message('models.thinkingBudget'),
        'agy-thinking-budget',
        seedModel?.thinkingBudget != null ? String(seedModel.thinkingBudget) : '',
        'number',
      );
      bindUiAttribute(thinking, 'placeholder', message('models.tokensPlaceholder'));
      capSection.append(limitsGrid);

      const updateGoogleVisibility = () => {
        const isGoogle = provider.value === 'google-cloudcode';
        googleConfig.hidden = !isGoogle;
        updateOpencodeAuth();
        apiFormat.closest('label')!.hidden = isGoogle;
      };
      updateGoogleVisibility();
      updateOpencodeAuth();

      // Tab 3: Advanced (identity & defaults declared before syncMetadataButton snapshot)
      const identitySection = createFormSection(advancedPanel, message('models.sectionIdentity'));
      const identityGrid = element('div', 'agy-grid');
      const name = field(
        identityGrid,
        message('models.configId'),
        'agy-model-name',
        mode === 'duplicate' ? uniqueName(`${existing?.name}-copy`) : seedModel?.name || '',
      );
      bindUiAttribute(name, 'placeholder', message('models.configIdPlaceholder'));
      attachFieldInfo(name, message('models.configIdInfo'));
      const description = field(
        identityGrid,
        message('models.description'),
        'agy-description',
        String(seedModel?.description || ''),
      );
      bindUiAttribute(description, 'placeholder', message('models.descriptionPlaceholder'));
      identitySection.append(identityGrid);

      const compactionSection = createFormSection(advancedPanel, message('models.sectionCompaction'));
      const compactionGrid = element('div', 'agy-grid-3');
      const defaultEffort = selectField(
        compactionGrid,
        message('models.defaultEffort'),
        'agy-default-reasoning-effort',
        [
          ['', message('common.effortProviderDefault')],
          ...reasoningEffortLevels(
            seedModel || { provider: provider.value, apiUrl: apiUrl.value.trim(), apiFormat: apiFormat.value },
            providers,
          ).map((value): [string, UiText] => [value, reasoningEffortMessage(value)]),
        ],
        String(seedModel?.defaultReasoningEffort || ''),
      );
      const compactionEffort = selectField(
        compactionGrid,
        message('models.compactionEffort'),
        'agy-compaction-effort',
        ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'].map((value): [string, UiText] => [
          value,
          value ? reasoningEffortMessage(value) : message('common.effortModelDefault'),
        ]),
        String(seedModel?.compactionReasoningEffort || ''),
      );
      attachFieldInfo(compactionEffort, message('models.compactionEffortInfo'));
      const compactionThreshold = field(
        compactionGrid,
        message('models.compactionThreshold'),
        'agy-compaction-threshold',
        seedModel?.compactionThresholdPercent != null ? String(seedModel.compactionThresholdPercent) : '',
        'number',
      );
      compactionThreshold.min = '10';
      compactionThreshold.max = '90';
      bindUiAttribute(compactionThreshold, 'placeholder', message('models.compactionThresholdPlaceholder'));
      attachFieldInfo(compactionThreshold, message('models.compactionThresholdInfo'));
      compactionSection.append(compactionGrid);

      const supportedEffortsSection = createFormSection(
        routingPanel,
        message('models.sectionSupportedEfforts'),
        message('models.sectionSupportedEffortsInfo'),
      );
      const supportedEffortsField = element('div', 'agy-effort-field');
      const supportedEffortsLabel = element('span', 'agy-muted', message('models.uncheckedUsesDefaults'));
      supportedEffortsLabel.id = 'agy-supported-reasoning-efforts-label';
      const supportedEffortsBox = element('div', 'agy-effort-checks');
      supportedEffortsBox.id = 'agy-supported-reasoning-efforts';
      supportedEffortsBox.setAttribute('role', 'group');
      supportedEffortsBox.setAttribute('aria-labelledby', supportedEffortsLabel.id);
      const initialSupported = new Set(
        Array.isArray(seedModel?.supportedReasoningEfforts) ? seedModel.supportedReasoningEfforts : [],
      );
      const supportedCheckboxes: HTMLInputElement[] = [];
      for (const level of NORMAL_REASONING_EFFORTS) {
        const choice = element('label', 'agy-effort-check');
        const checkbox = element('input', 'no-focus-ring');
        checkbox.type = 'checkbox';
        checkbox.id = `agy-supported-effort-${level}`;
        checkbox.value = level;
        checkbox.checked = initialSupported.has(level);
        choice.append(checkbox, element('span', '', reasoningEffortMessage(level)));
        supportedEffortsBox.append(choice);
        supportedCheckboxes.push(checkbox);
      }
      const readSupportedEfforts = (): string[] | undefined => {
        const checked = supportedCheckboxes.filter((box) => box.checked).map((box) => box.value);
        if (!checked.length) return undefined;
        if (Array.isArray(seedModel?.supportedReasoningEfforts)) {
          const seedSet = new Set(seedModel.supportedReasoningEfforts);
          if (checked.length === seedSet.size && checked.every((value) => seedSet.has(value))) {
            return seedModel.supportedReasoningEfforts.filter((value): value is string => typeof value === 'string');
          }
        }
        return checked;
      };
      let syncedFromProvider = false;
      const currentSyncSnapshot = (): string =>
        JSON.stringify([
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
      const syncMetadataButton = button(
        message('models.syncFromProvider'),
        async () => {
          const rawId = modelId.value.trim().replace(/^models\//, '');
          if (!rawId) failField(modelId, message('models.enterModelIdBeforeSync'));
          modalProbeSeq++;
          setStatus(status, message('models.syncingMetadataStatus'));
          let synced: ModelChoice | ModelMetadataRefreshResult | undefined;
          const existingResolvedFormat = existing ? resolveModelApiFormat(existing, providers) : '';
          const existingAuthMode =
            existing &&
            (existing.authMode === 'codex-local' ||
              (existing.authMode === undefined && existing.provider === 'openai-codex'))
              ? 'codex-local'
              : 'api-key';
          const draftAuthMode = isCodexAuthSelected() ? 'codex-local' : 'api-key';
          const sortEntries = (record: Record<string, unknown> | undefined): [string, unknown][] =>
            Object.entries(record || {}).sort(([a], [b]) => a.localeCompare(b));
          const draftHeaders = readJsonField(headers, message('models.customHeadersField'));
          const existingHeaders =
            existing?.customHeaders &&
            typeof existing.customHeaders === 'object' &&
            !Array.isArray(existing.customHeaders)
              ? (existing.customHeaders as Record<string, unknown>)
              : undefined;
          const headersMatch =
            JSON.stringify(sortEntries(draftHeaders)) === JSON.stringify(sortEntries(existingHeaders));
          const googleMatches =
            provider.value !== 'google-cloudcode' ||
            (existing &&
              googleProject.value.trim() === String(existing.googleProject || '') &&
              JSON.stringify(readAccounts()) ===
                JSON.stringify(Array.isArray(existing.googleAccounts) ? existing.googleAccounts : []));
          const existingHasStoredKey = Boolean(existing?.apiKey && existing.apiKey !== 'none');
          const draftIsKeyless = keylessOpencode();
          const trimmedKey = apiKey.value.trim();
          const draftKeyRaw = isCodexAuthSelected() ? '' : draftIsKeyless ? 'none' : trimmedKey || 'none';
          const keyUnchanged =
            draftAuthMode === 'codex-local' || provider.value === 'google-cloudcode'
              ? true
              : draftIsKeyless
                ? !existingHasStoredKey && (existing?.apiKey === 'none' || !existing?.apiKey)
                : existingHasStoredKey
                  ? isMaskedSecret(trimmedKey)
                  : !isOpencode() && (draftKeyRaw === 'none' || draftKeyRaw === existing?.apiKey);
          const canUseSavedRefresh =
            mode === 'edit' &&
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
              const rawRefreshed = await storageAPI.refreshModelMetadata(existing.name, rawId);
              if (isStaleSync()) return;
              const refreshed = requireSuccess(rawRefreshed) as ModelMetadataRefreshResult;
              if (refreshed.found) synced = refreshed;
            } catch (error) {
              if (isStaleSync()) return;
              throw error;
            }
          } else {
            const targetRouteChanged =
              mode === 'edit' &&
              !!existing &&
              (provider.value !== existing.provider ||
                apiUrl.value.trim() !== existing.apiUrl ||
                draftAuthMode !== existingAuthMode);
            if (
              targetRouteChanged &&
              provider.value !== 'google-cloudcode' &&
              draftAuthMode === 'api-key' &&
              !draftIsKeyless &&
              existingHasStoredKey &&
              (!trimmedKey || isMaskedSecret(trimmedKey))
            ) {
              failField(apiKey, message('models.enterFreshCredentialsBeforeSync'));
            }
            if (
              provider.value !== 'google-cloudcode' &&
              draftAuthMode === 'api-key' &&
              isOpencode() &&
              !draftIsKeyless &&
              (!trimmedKey || trimmedKey === 'none' || (isMaskedSecret(trimmedKey) && !existingHasStoredKey))
            ) {
              failField(opencodeAuth, message('models.enterOpencodeKeyOrKeyless'));
            }
            if (
              provider.value !== 'google-cloudcode' &&
              draftAuthMode === 'api-key' &&
              !draftIsKeyless &&
              preset().keyRequired &&
              !trimmedKey &&
              !workersConnection()
            ) {
              failField(apiKey, message('models.enterApiKey'));
            }
            if (draftHeaders) {
              for (const [hKey, hVal] of Object.entries(draftHeaders)) {
                const storedMatches =
                  existingHeaders && Object.prototype.hasOwnProperty.call(existingHeaders, hKey)
                    ? existingHeaders[hKey] === hVal
                    : false;
                if (isMaskedSecret(hVal) && (targetRouteChanged || mode !== 'edit' || !storedMatches)) {
                  failField(headers, message('models.enterFreshHeaderValue', { header: hKey }));
                }
              }
            }
            try {
              const rawDiscovered = await storageAPI.discoverModels(connection());
              if (isStaleSync()) return;
              const discovered = requireSuccess(rawDiscovered) as DiscoveryResult;
              const stripModels = (value: string) => value.trim().replace(/^models\//, '');
              const lowerTarget = rawId.toLowerCase();
              const list = discovered.models || [];
              synced =
                list.find((item) => stripModels(item.id) === rawId) ??
                list.find((item) => stripModels(item.id).toLowerCase() === lowerTarget);
            } catch (error) {
              if (isStaleSync()) return;
              throw error;
            }
          }
          if (isStaleSync()) return;
          if (!synced) {
            setStatus(status, message('models.notListedByProvider', { id: rawId }));
            return;
          }
          applyDiscoveredMetadata(synced, false);
          setStatus(status, message('models.syncedMetadataSaveHint', { id: rawId }));
        },
        status,
        false,
        'xs',
      );
      let lastAutoDisplayName = '';
      let lastAutoContext = '';
      let lastAutoMaxOutput = '';
      displayName.addEventListener('input', () => {
        if (displayName.value !== lastAutoDisplayName) lastAutoDisplayName = '';
      });
      context.addEventListener('input', () => {
        if (context.value !== lastAutoContext) lastAutoContext = '';
      });
      maxOutput.addEventListener('input', () => {
        if (maxOutput.value !== lastAutoMaxOutput) lastAutoMaxOutput = '';
      });
      function applyDiscoveredMetadata(
        meta: Pick<
          ModelChoice,
          | 'supportsThinking'
          | 'supportedReasoningEfforts'
          | 'defaultReasoningEffort'
          | 'supportsVision'
          | 'contextWindow'
          | 'maxOutputTokens'
        >,
        replaceAutoLimits: boolean,
      ): void {
        if (meta.supportsThinking !== undefined) {
          thinkingSupport.value = String(meta.supportsThinking);
        } else if (replaceAutoLimits) {
          thinkingSupport.value = '';
        }
        if (Array.isArray(meta.supportedReasoningEfforts)) {
          const nextSet = new Set(meta.supportedReasoningEfforts);
          for (const box of supportedCheckboxes) box.checked = nextSet.has(box.value);
        } else if (meta.supportsThinking === false || replaceAutoLimits) {
          for (const box of supportedCheckboxes) box.checked = false;
        }
        const syncedDeclared = readSupportedEfforts();
        const validSyncedDefault =
          meta.defaultReasoningEffort && (!syncedDeclared || syncedDeclared.includes(meta.defaultReasoningEffort))
            ? meta.defaultReasoningEffort
            : undefined;
        syncedFromProvider = true;
        updateEffortOptions(validSyncedDefault);
        if (validSyncedDefault) {
          const hasOption = Array.from(defaultEffort.options).some((option) => option.value === validSyncedDefault);
          if (hasOption) defaultEffort.value = validSyncedDefault;
        } else if (
          meta.supportsThinking === false ||
          (syncedDeclared && meta.defaultReasoningEffort) ||
          replaceAutoLimits
        ) {
          defaultEffort.value = '';
        }
        updateEffortOptions();
        if (meta.supportsVision !== undefined) {
          vision.value = String(meta.supportsVision);
        } else if (replaceAutoLimits) {
          vision.value = '';
        }
        const canUpdateContext =
          !context.value.trim() || (replaceAutoLimits && lastAutoContext !== '' && context.value === lastAutoContext);
        if (canUpdateContext) {
          if (typeof meta.contextWindow === 'number') {
            const nextVal = String(meta.contextWindow);
            context.value = nextVal;
            if (replaceAutoLimits) lastAutoContext = nextVal;
          } else if (replaceAutoLimits && lastAutoContext !== '' && context.value === lastAutoContext) {
            context.value = '';
            lastAutoContext = '';
          }
        }
        const parsedContext = context.value.trim() ? Number(context.value.trim()) : undefined;
        const effectiveContext =
          typeof parsedContext === 'number' && Number.isSafeInteger(parsedContext) && parsedContext > 0
            ? parsedContext
            : undefined;
        let nextMaxOutput = meta.maxOutputTokens;
        if (
          typeof nextMaxOutput === 'number' &&
          typeof effectiveContext === 'number' &&
          nextMaxOutput >= effectiveContext
        ) {
          nextMaxOutput = effectiveContext > 1 ? effectiveContext - 1 : undefined;
        }
        const canUpdateMaxOutput =
          !maxOutput.value.trim() ||
          (replaceAutoLimits && lastAutoMaxOutput !== '' && maxOutput.value === lastAutoMaxOutput);
        if (canUpdateMaxOutput) {
          if (typeof nextMaxOutput === 'number') {
            const nextVal = String(nextMaxOutput);
            maxOutput.value = nextVal;
            if (replaceAutoLimits) lastAutoMaxOutput = nextVal;
          } else if (replaceAutoLimits && lastAutoMaxOutput !== '' && maxOutput.value === lastAutoMaxOutput) {
            maxOutput.value = '';
            lastAutoMaxOutput = '';
          }
        }
      }
      const supportedEffortsHeader = element('div', 'agy-effort-head');
      supportedEffortsHeader.append(supportedEffortsLabel, syncMetadataButton);
      supportedEffortsField.append(supportedEffortsHeader, supportedEffortsBox);
      supportedEffortsSection.append(supportedEffortsField);
      const isExistingTarget = (id: string): boolean =>
        !!seedModel &&
        provider.value === seedModel.provider &&
        apiUrl.value.trim() === seedModel.apiUrl &&
        apiFormat.value === resolveModelApiFormat(seedModel, providers) &&
        id.trim() === seedModel.externalModelName;
      const updateEffortOptions = (overrideDefault?: string): void => {
        const resolvedOverrideDefault = typeof overrideDefault === 'string' ? overrideDefault : undefined;
        const declared = readSupportedEfforts();
        const keepSavedTarget = !syncedFromProvider && isExistingTarget(modelId.value);
        const currentTarget: Partial<CustomModelEntry> = {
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
        const levels = reasoningEffortLevels(currentTarget, providers);
        const defaultChoices: [string, UiText][] = [
          ['', message('common.effortProviderDefault')],
          ...levels.map((value): [string, UiText] => [
            value,
            value === 'none' && declared?.length ? message('common.effortOff') : reasoningEffortMessage(value),
          ]),
        ];
        const previousDefault = defaultEffort.value;
        defaultEffort.replaceChildren(
          ...defaultChoices.map(([value, caption]) => {
            const option = element('option', '', caption);
            option.value = value;
            return option;
          }),
        );
        defaultEffort.value = defaultChoices.some(([value]) => value === previousDefault) ? previousDefault : '';

        const previousEffort = effort.value;
        const effortChoices = reasoningUiOptions(
          { ...currentTarget, defaultReasoningEffort: defaultEffort.value || undefined },
          providers,
        );
        effort.replaceChildren(
          ...effortChoices.map(([value, caption]) => {
            const option = element('option', '', caption);
            option.value = value;
            return option;
          }),
        );
        effort.value = effortChoices.some(([value]) => value === previousEffort) ? previousEffort : '';
      };
      updateEffortOptions();
      for (const controlInput of [apiUrl, apiFormat, modelId, defaultEffort, thinkingSupport, ...supportedCheckboxes]) {
        controlInput.addEventListener('input', () => updateEffortOptions());
        controlInput.addEventListener('change', () => updateEffortOptions());
      }
      const networkSection = createFormSection(advancedPanel, message('models.sectionNetwork'));
      const networkGrid = element('div', 'agy-grid');
      const timeout = field(
        networkGrid,
        message('models.timeout'),
        'agy-timeout',
        seedModel?.timeout != null ? String(seedModel.timeout) : '',
        'number',
      );
      const retries = field(
        networkGrid,
        message('models.maxRetries'),
        'agy-max-retries',
        seedModel?.maxRetries != null ? String(seedModel.maxRetries) : '',
        'number',
      );
      retries.min = '0';
      retries.max = '5';
      const rawUrl = selectField(
        networkGrid,
        message('models.endpointPath'),
        'agy-raw-url',
        [
          ['false', message('models.normalizeUrl')],
          ['true', message('models.exactUrl')],
        ],
        String(existing?.rawUrl === true),
      );
      const tls = selectField(
        networkGrid,
        message('models.tlsCertificates'),
        'agy-tls',
        [
          ['false', message('models.tlsVerify')],
          ['true', message('models.tlsAllowSelfSigned')],
        ],
        String(existing?.allowUnauthorized === true),
      );
      const initialBackgroundGuard = seedModel?.backgroundGuard as
        { enabled?: boolean; effort?: string; maxApproxTokens?: number } | undefined;
      const backgroundGuardEffort = selectField(
        networkGrid,
        message('models.shortPromptCap'),
        'agy-background-guard',
        [
          ['', message('models.shortPromptCapOff')],
          ['low', message('models.shortPromptCapLow')],
          ['minimal', message('models.shortPromptCapMinimal')],
          ['medium', message('models.shortPromptCapMedium')],
        ],
        initialBackgroundGuard?.enabled &&
          ['minimal', 'low', 'medium'].includes(String(initialBackgroundGuard.effort || 'low'))
          ? (initialBackgroundGuard.effort as string) || 'low'
          : '',
      );
      attachFieldInfo(backgroundGuardEffort, message('models.shortPromptCapInfo'));
      const backgroundGuardMaxTokens = field(
        networkGrid,
        message('models.maxApproxTokens'),
        'agy-background-guard-max-tokens',
        initialBackgroundGuard?.maxApproxTokens != null ? String(initialBackgroundGuard.maxApproxTokens) : '',
        'number',
      );
      backgroundGuardMaxTokens.min = '64';
      backgroundGuardMaxTokens.max = '64000';
      backgroundGuardMaxTokens.placeholder = '4000';
      networkSection.append(networkGrid);
      const syncBackgroundGuardFields = () => {
        const isResponses = apiFormat.value === 'openai-responses';
        backgroundGuardEffort.closest('label')!.hidden = !isResponses;
        backgroundGuardMaxTokens.closest('label')!.hidden = !isResponses || !backgroundGuardEffort.value;
      };
      syncCodexAuthControls = () => {
        const isCodexPreset = provider.value === 'openai-codex';
        if (isCodexPreset) {
          authMode.value = 'codex-local';
          apiFormat.value = 'openai-responses';
        }
        const showAuthSelect = isCodexPreset || apiFormat.value === 'openai-responses';
        authMode.closest('label')!.hidden = !showAuthSelect;
        authMode.disabled = isCodexPreset;
        const codexActive = isCodexAuthSelected();
        apiFormat.disabled = isCodexPreset;
        if (codexActive) {
          if (!apiUrl.value.trim() || apiUrl.value.trim() === 'https://api.openai.com/v1/responses') {
            apiUrl.value = 'https://chatgpt.com/backend-api/codex/responses';
          }
          tls.value = 'false';
          tls.disabled = true;
        } else {
          tls.disabled = false;
        }
        updateOpencodeAuth();
      };
      authMode.addEventListener('change', () => {
        if (authMode.value === 'codex-local') {
          apiUrl.value = 'https://chatgpt.com/backend-api/codex/responses';
        } else if (apiUrl.value.trim() === 'https://chatgpt.com/backend-api/codex/responses') {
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

      const breaker = seedModel?.circuitBreaker as
        { enabled?: boolean; failureThreshold?: number; cooldownMs?: number } | undefined;
      const breakerSection = createFormSection(advancedPanel, message('models.sectionCircuitBreaker'));
      const breakerGrid = element('div', 'agy-grid-3');
      const breakerEnabled = selectField(
        breakerGrid,
        message('models.breakerState'),
        'agy-breaker-enabled',
        [
          ['', message('common.effortDefault')],
          ['true', message('common.enabled')],
          ['false', message('common.disabled')],
        ],
        breaker?.enabled == null ? '' : String(breaker.enabled),
      );
      const breakerThreshold = field(
        breakerGrid,
        message('models.failureThreshold'),
        'agy-breaker-threshold',
        breaker?.failureThreshold != null ? String(breaker.failureThreshold) : '',
        'number',
      );
      const breakerCooldown = field(
        breakerGrid,
        message('models.cooldownMs'),
        'agy-breaker-cooldown',
        breaker?.cooldownMs != null ? String(breaker.cooldownMs) : '',
        'number',
      );
      breakerSection.append(breakerGrid);

      const payloadsDetails = element('details');
      payloadsDetails.open = Boolean(existing?.customHeaders || seedModel?.extraBody || seedModel?.systemPrompt);
      payloadsDetails.append(element('summary', '', message('models.payloadsSummary')));
      const systemPrompt = textAreaField(
        payloadsDetails,
        message('models.systemPrompt'),
        'agy-system-prompt',
        seedModel?.systemPrompt,
        message('models.systemPromptPlaceholder'),
      );
      const headers = jsonField(
        payloadsDetails,
        message('models.customHeadersJson'),
        'agy-custom-headers',
        existing?.customHeaders,
      );
      const extraBody = jsonField(
        payloadsDetails,
        message('models.extraBodyJson'),
        'agy-extra-body',
        seedModel?.extraBody,
      );
      advancedPanel.append(payloadsDetails);

      const discoveryHead = element('div', 'agy-discovery-head');
      const discoveryTitle = element('span', 'agy-discovery-title', message('models.providerModelsTitle'));
      const discoveryTotal = element('span', 'agy-discovery-total');
      discoveryTitle.append(discoveryTotal);
      const hideDiscoveryBtn = element(
        'button',
        'agy-btn agy-button agy-button-xs agy-btn-ghost',
        message('common.hide'),
      );
      hideDiscoveryBtn.type = 'button';
      discoveryHead.append(discoveryTitle, hideDiscoveryBtn);
      const discovery = element('div', 'agy-discovery');
      const discoveryFilter = element('div', 'agy-discovery-search-wrap');
      discoveryFilter.hidden = true;
      const discoverySearchLabel = element('label', 'agy-sr-only', message('models.searchFetchedModels'));
      discoverySearchLabel.htmlFor = 'agy-discovery-search';
      const discoverySearchIcon = element('span', 'agy-discovery-search-icon');
      discoverySearchIcon.setAttribute('aria-hidden', 'true');
      discoverySearchIcon.append(createNativeSvg(NATIVE_SEARCH_PATH, 14));
      const discoverySearch = element('input', 'no-focus-ring');
      discoverySearch.id = 'agy-discovery-search';
      discoverySearch.type = 'search';
      discoverySearch.autocomplete = 'off';
      bindUiAttribute(discoverySearch, 'placeholder', message('models.discoverySearchPlaceholder'));
      const discoverySearchClear = element('button', 'agy-discovery-search-clear', '×');
      discoverySearchClear.type = 'button';
      discoverySearchClear.hidden = true;
      bindUiAttribute(discoverySearchClear, 'aria-label', message('models.clearModelSearch'));
      discoveryFilter.append(discoverySearchLabel, discoverySearchIcon, discoverySearch, discoverySearchClear);
      let choices: ModelChoice[] = [];
      const selected = new Set<string>();
      let currentPage = 1;
      let discoveryCollapsed = false;
      let fetchSeq = 0;
      const toggleDiscoveryBtn = element('button', 'agy-btn agy-button agy-button-xs agy-btn-ghost');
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
      function hasWorkersAuthentication(customHeaders?: Record<string, unknown>): boolean {
        const authentication = Object.fromEntries(
          Object.entries(customHeaders || {}).map(([key, value]) => [
            key.toLowerCase(),
            typeof value === 'string' ? value.trim() : '',
          ]),
        );
        return !!(
          (apiKey.value.trim() && apiKey.value.trim() !== 'none') ||
          authentication.authorization ||
          (authentication['x-auth-key'] && authentication['x-auth-email'])
        );
      }
      function connection(): Partial<CustomModelEntry> {
        const endpoint = readUrlField(apiUrl);
        const customHeaders = readJsonField(headers, message('models.customHeadersField'));
        if (workersConnection()) {
          if (
            !/^\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/v1(?:\/chat\/completions)?\/?$/i.test(
              new URL(endpoint).pathname,
            )
          )
            failField(apiUrl, message('models.workersInvalidAccountId'));
          if (apiFormat.value !== 'openai') failField(apiFormat, message('models.workersRequireOpenAi'));
          if (!hasWorkersAuthentication(customHeaders)) failField(apiKey, message('models.workersRequireAuth'));
        }
        const codexActive = isCodexAuthSelected();
        return {
          provider: provider.value,
          apiUrl: endpoint,
          apiKey: codexActive ? '' : keylessOpencode() ? 'none' : apiKey.value.trim() || 'none',
          apiFormat: apiFormat.value,
          ...(codexActive
            ? { authMode: 'codex-local' as const }
            : existing?.authMode === 'codex-local'
              ? { authMode: 'api-key' as const }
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
                  maxConcurrency: readNumberField(poolConcurrency, message('models.poolConcurrencyField'), 1),
                  cooldownMs: readNumberField(poolCooldown, message('models.poolCooldownField'), 1),
                },
              }
            : {}),
        };
      }
      function validateModelFormInputs() {
        if (
          preset().keyRequired &&
          !keylessOpencode() &&
          !isCodexAuthSelected() &&
          !apiKey.value.trim() &&
          !workersConnection()
        )
          failField(isOpencode() ? opencodeAuth : apiKey, message('models.enterApiKey'));
        if (
          provider.value === 'google-cloudcode' &&
          enabled.value !== 'false' &&
          !readAccounts().some((account) => account.enabled !== false)
        )
          failField(googleConfig.querySelector('button') || googleProject, message('models.requireGoogleAccount'));
        const maxRetries = readNumberField(retries, message('models.maxRetriesField'));
        if (maxRetries != null && maxRetries > 5) failField(retries, message('models.maxRetriesMax'));
        const compactionThresholdPercent = readNumberField(
          compactionThreshold,
          message('models.compactionThresholdField'),
          10,
        );
        if (compactionThresholdPercent != null && compactionThresholdPercent > 90)
          failField(compactionThreshold, message('models.compactionThresholdMax'));
        if (compactionThresholdPercent != null && !context.value.trim())
          failField(context, message('models.compactionRequireContext'));
        const customHeaders = readJsonField(headers, message('models.customHeadersField'));
        if (customHeaders && Object.values(customHeaders).some((value) => typeof value !== 'string'))
          failField(headers, message('models.headersMustBeStrings'));
        const backgroundGuardMaxTokensNum =
          apiFormat.value === 'openai-responses' && backgroundGuardEffort.value
            ? readNumberField(backgroundGuardMaxTokens, message('models.shortTokensField'), 64)
            : undefined;
        if (backgroundGuardMaxTokensNum != null && backgroundGuardMaxTokensNum > 64_000)
          failField(backgroundGuardMaxTokens, message('models.shortTokensMax'));
        return { maxRetries, compactionThresholdPercent, customHeaders, backgroundGuardMaxTokensNum };
      }
      function modelConfig(id: string, title: string, localName?: string): CustomModelEntry {
        const trimmedId = id.trim();
        if (!trimmedId || /\s/.test(trimmedId)) failField(modelId, message('models.enterValidModelId'));
        const { maxRetries, compactionThresholdPercent, customHeaders, backgroundGuardMaxTokensNum } =
          validateModelFormInputs();
        const preservedHidden =
          mode === 'edit' && existing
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
            ? { authMode: 'codex-local' as const }
            : existing?.authMode === 'codex-local'
              ? { authMode: 'api-key' as const }
              : {}),
          externalModelName: trimmedId,
          displayName: title || trimmedId,
          description: description.value.trim(),
          enabled: enabled.value === 'true',
          nativeRoles: nativeRoles.value
            ? (nativeRoles.value.split(',') as ('orchestrator' | 'executor')[])
            : undefined,
          apiFormat: apiFormat.value,
          googleAccounts: provider.value === 'google-cloudcode' ? readAccounts() : undefined,
          googleProject: provider.value === 'google-cloudcode' ? googleProject.value.trim() || undefined : undefined,
          googlePool:
            provider.value === 'google-cloudcode'
              ? {
                  ...initialPool,
                  preferredAccountId: readAccounts().some((account) => account.id === initialPool?.preferredAccountId)
                    ? initialPool?.preferredAccountId
                    : undefined,
                  strategy: poolStrategy.value,
                  nativeFailoverEnabled: nativeFailover.value === 'true',
                  maxConcurrency: readNumberField(poolConcurrency, message('models.poolConcurrencyField'), 1),
                  cooldownMs: readNumberField(poolCooldown, message('models.poolCooldownField'), 1),
                }
              : undefined,
          supportsThinking: thinkingSupport.value === '' ? undefined : thinkingSupport.value === 'true',
          reasoningEffort: effort.value || undefined,
          supportedReasoningEfforts: readSupportedEfforts(),
          defaultReasoningEffort: defaultEffort.value || undefined,
          pricing: isExistingTarget(trimmedId) ? existing?.pricing : undefined,
          compactionReasoningEffort: compactionEffort.value || undefined,
          compactionThresholdPercent,
          backgroundGuard:
            apiFormat.value === 'openai-responses' && backgroundGuardEffort.value
              ? {
                  enabled: true,
                  effort: backgroundGuardEffort.value as 'minimal' | 'low' | 'medium',
                  ...(backgroundGuardMaxTokensNum !== undefined
                    ? { maxApproxTokens: backgroundGuardMaxTokensNum }
                    : {}),
                }
              : undefined,
          thinkingBudget: readNumberField(thinking, message('models.thinkingBudgetField')),
          maxOutputTokens: readNumberField(maxOutput, message('models.maxOutputField'), 1),
          contextWindow: readNumberField(context, message('models.contextWindowField'), 1),
          timeout: readNumberField(timeout, message('models.timeoutField'), 1),
          maxRetries,
          fallbackModels: fallbacks.value
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean),
          customHeaders,
          extraBody: readJsonField(extraBody, message('models.extraBodyField')),
          systemPrompt: systemPrompt.value.trim() || undefined,
          supportsVision: vision.value === '' ? undefined : vision.value === 'true',
          rawUrl: rawUrl.value === 'true',
          allowUnauthorized: codexActive ? false : tls.value === 'true',
          circuitBreaker:
            breakerEnabled.value || breakerThreshold.value || breakerCooldown.value
              ? {
                  enabled: breakerEnabled.value !== 'false',
                  failureThreshold: readNumberField(breakerThreshold, message('models.failureThreshold'), 1),
                  cooldownMs: readNumberField(breakerCooldown, message('models.cooldownField'), 1),
                }
              : undefined,
          ...(existing?.name && mode === 'edit'
            ? { originalName: existing.name }
            : existing?.name
              ? { copyFrom: existing.name }
              : {}),
        };
      }
      interface ChoiceEndpointSnapshot {
        provider: string;
        apiUrl: string;
        apiFormat: string;
        codexActive: boolean;
        conn: Partial<CustomModelEntry>;
        formTemplate?: CustomModelEntry;
      }
      function selectedChoiceConfig(
        choice: ModelChoice,
        prior?: CustomModelEntry,
        snapshot?: ChoiceEndpointSnapshot,
      ): CustomModelEntry {
        const trimmedId = choice.id.trim();
        if (!trimmedId || /\s/.test(trimmedId)) throw new UiError(message('models.enterValidModelId'));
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
            if (useCodex) edited.authMode = 'codex-local';
            else if (existing.authMode === 'codex-local') edited.authMode = 'api-key';
            else delete edited.authMode;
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
        const formValues =
          mode === 'discover'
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
        const config: CustomModelEntry = {
          ...base,
          ...conn,
          ...(formValues || {}),
          name: localName,
          provider: useProvider,
          apiUrl: useApiUrl,
          apiKey:
            snapshot?.conn.apiKey !== undefined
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
        } else if (prior?.authMode === 'codex-local' || existing?.authMode === 'codex-local') {
          config.authMode = 'api-key';
        } else {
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
          if (prior?.pricing !== undefined) config.pricing = prior.pricing;
          else if (choice.pricing !== undefined) config.pricing = choice.pricing;
        }
        if (
          typeof config.contextWindow === 'number' &&
          typeof config.maxOutputTokens === 'number' &&
          config.maxOutputTokens >= config.contextWindow &&
          (mode !== 'discover' || !maxOutput.value.trim())
        ) {
          config.maxOutputTokens = config.contextWindow > 1 ? config.contextWindow - 1 : undefined;
        }
        delete config.originalName;
        delete config.copyFrom;
        if (prior) config.originalName = prior.name;
        else if (existing?.name) config.copyFrom = existing.name;
        return config;
      }
      function formatCompactTokens(tokens?: number): string {
        if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) return '';
        if (tokens >= 1_000_000) {
          const scaled = tokens / 1_000_000;
          return `${Number(scaled.toFixed(tokens % 1_000_000 === 0 ? 0 : 1))}M`;
        }
        if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
        return String(tokens);
      }
      function appendChoiceSpecs(target: HTMLElement, choice: ModelChoice): void {
        const specs: UiText[] = [];
        const ctxLabel = formatCompactTokens(choice.contextWindow);
        if (ctxLabel) specs.push(ctxLabel);
        if (choice.supportsVision) specs.push(message('models.specVision'));
        if (choice.supportsThinking) specs.push(message('models.specThinking'));
        for (let i = 0; i < specs.length; i++) {
          if (i > 0) target.append(document.createTextNode(' · '));
          const part = specs[i];
          if (typeof part === 'string') target.append(document.createTextNode(part));
          else target.append(element('span', '', part));
        }
      }
      function syncDiscoveryVisibility(): void {
        const hasChoices = choices.length > 0;
        discoveryFilter.hidden = !hasChoices;
        discoveryPanel.hidden = !hasChoices || discoveryCollapsed;
        toggleDiscoveryBtn.hidden = !hasChoices || !discoveryCollapsed;
        setUiElementText(
          toggleDiscoveryBtn,
          hasChoices ? message('models.showModelsCount', { count: choices.length }) : '',
        );
        discoveryTotal.textContent = hasChoices ? String(choices.length) : '';
      }
      function syncPickedHighlight(): void {
        const currentId = modelId.value.trim();
        for (const row of discovery.querySelectorAll<HTMLElement>('.agy-choice')) {
          const picked = currentId !== '' && row.dataset.modelId === currentId;
          row.dataset.picked = picked ? 'true' : 'false';
          const pickBtn = row.querySelector<HTMLButtonElement>('.agy-choice-pick');
          if (pickBtn) pickBtn.setAttribute('aria-pressed', String(picked));
          const cue = row.querySelector<HTMLElement>('.agy-choice-cue');
          if (cue) setUiElementText(cue, message(picked ? 'common.selected' : 'common.use'));
        }
      }
      modelId.addEventListener('input', syncPickedHighlight);
      function pickChoice(model: ModelChoice): void {
        const trimmedId = model.id.trim();
        modelId.value = trimmedId;
        const nextDisplayName = (model.displayName || trimmedId).trim();
        if (!displayName.value.trim() || (lastAutoDisplayName !== '' && displayName.value === lastAutoDisplayName)) {
          displayName.value = nextDisplayName;
          lastAutoDisplayName = nextDisplayName;
        }
        applyDiscoveredMetadata(model, true);
        syncPickedHighlight();
        setStatus(status, message('models.selectedStatus', { id: trimmedId }));
      }
      const discoveryPager = element('div', 'agy-discovery-pager');
      discoveryPager.hidden = true;
      const prevPageBtn = element(
        'button',
        'agy-btn agy-button agy-button-xs agy-btn-ghost agy-discovery-static-disabled',
        message('models.previous'),
      );
      prevPageBtn.type = 'button';
      bindUiAttribute(prevPageBtn, 'aria-label', message('models.previousPageAria'));
      const pageInfo = element('span', 'agy-discovery-page-info');
      const nextPageBtn = element(
        'button',
        'agy-btn agy-button agy-button-xs agy-btn-ghost agy-discovery-static-disabled',
        message('models.next'),
      );
      nextPageBtn.type = 'button';
      bindUiAttribute(nextPageBtn, 'aria-label', message('models.nextPageAria'));
      discoveryPager.append(prevPageBtn, pageInfo, nextPageBtn);
      const addSelectedBtn = button(
        message('models.addSelected'),
        async () => {
          if (!selected.size) throw new UiError(message('models.selectAtLeastOne'));
          if (mode !== 'discover') validateModelFormInputs();
          const connSnapshot = connection();
          delete connSnapshot.name;
          const endpointSnapshot: ChoiceEndpointSnapshot = {
            provider: provider.value,
            apiUrl: apiUrl.value.trim(),
            apiFormat: apiFormat.value,
            codexActive: isCodexAuthSelected(),
            conn: connSnapshot,
            formTemplate: mode === 'discover' ? modelConfig('placeholder', 'placeholder', 'placeholder') : undefined,
          };
          const toSave = choices.filter((model) => selected.has(model.id));
          let savedCount = 0;
          const savedConfigs: CustomModelEntry[] = [];
          try {
            for (const choice of toSave) {
              const trimmedChoiceId = choice.id.trim();
              const prior = state.modelList.find(
                (model) =>
                  model.provider === endpointSnapshot.provider &&
                  model.apiUrl === endpointSnapshot.apiUrl &&
                  model.externalModelName === trimmedChoiceId,
              );
              const config = selectedChoiceConfig(choice, prior, endpointSnapshot);
              requireSuccess(await storageAPI.saveCustomModel(config), message('models.saveFailed'));
              selected.delete(choice.id);
              savedConfigs.push(config);
              savedCount++;
            }
          } catch (error) {
            if (savedCount > 0) {
              if (body.isConnected) showChoices();
              throw new UiError(
                message('models.savedPartialBeforeError', {
                  saved: savedCount,
                  total: pluralModelsMessage(toSave.length),
                  error: formatErrorMessage(error, '') || message('models.saveFailed'),
                }),
              );
            }
            throw error;
          } finally {
            if (savedCount > 0) {
              await modelsChanged();
              const needsRestart = savedConfigs.some(hasRolesOrCompaction);
              state.onNotifyConfigChange(
                needsRestart ? 'restart-required' : 'new-session',
                message('models.savedCountNotice', { count: pluralModelsMessage(savedCount) }),
              );
            }
          }
          if (body.isConnected) {
            showChoices();
            setStatus(status, message('models.savedCountNotice', { count: pluralModelsMessage(savedCount) }));
          }
        },
        status,
        false,
        'xs',
      );
      prevPageBtn.addEventListener('click', () => {
        if (currentPage <= 1) return;
        currentPage--;
        showChoices(true);
      });
      nextPageBtn.addEventListener('click', () => {
        currentPage++;
        showChoices(true);
      });
      function showChoices(resetScroll = false): void {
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
        if (currentPage > totalPages) currentPage = totalPages;
        if (currentPage < 1) currentPage = 1;
        const start = (currentPage - 1) * DISCOVERY_PAGE_SIZE;
        const pageItems = visible.slice(start, start + DISCOVERY_PAGE_SIZE);
        const end = start + pageItems.length;
        const summaryMessage = (): UiText => {
          if (!visible.length) {
            return message('models.discoveryZeroModels', { total: choices.length, selected: selected.size });
          }
          if (hasQuery) {
            return totalPages > 1
              ? message('models.discoveryQueryPaged', {
                  start: start + 1,
                  end,
                  visible: visible.length,
                  total: choices.length,
                  selected: selected.size,
                })
              : message('models.discoveryQueryShort', {
                  visible: visible.length,
                  total: choices.length,
                  selected: selected.size,
                });
          }
          return totalPages > 1
            ? message('models.discoveryAllPaged', {
                start: start + 1,
                end,
                total: choices.length,
                selected: selected.size,
              })
            : message('models.discoveryAllShort', {
                visible: visible.length,
                total: choices.length,
                selected: selected.size,
              });
        };
        const toolbar = element('div', 'agy-discovery-toolbar');
        const count = element('span', 'agy-discovery-summary', summaryMessage());
        const selectVisibleBtn = element(
          'button',
          'agy-btn agy-button agy-button-xs agy-btn-ghost agy-discovery-static-disabled',
          hasQuery ? message('models.selectFiltered') : message('models.selectAll'),
        );
        selectVisibleBtn.type = 'button';
        selectVisibleBtn.disabled = visible.length === 0;
        selectVisibleBtn.addEventListener('click', () => {
          for (const model of visible) selected.add(model.id);
          showChoices();
        });
        const clearSelectionBtn = element(
          'button',
          'agy-btn agy-button agy-button-xs agy-btn-ghost agy-discovery-static-disabled',
          message('models.clearSelection'),
        );
        clearSelectionBtn.type = 'button';
        clearSelectionBtn.disabled = selected.size === 0;
        clearSelectionBtn.addEventListener('click', () => {
          selected.clear();
          showChoices();
        });
        const pickActions = element('div', 'agy-actions');
        pickActions.append(selectVisibleBtn, clearSelectionBtn);
        toolbar.append(count, pickActions);
        discovery.append(toolbar);

        const list = element('div', 'agy-discovery-list');
        if (!pageItems.length) {
          const empty = element('div', 'agy-discovery-empty');
          empty.append(element('p', '', message('models.noFetchedMatch')));
          if (hasQuery) {
            const clearSearchBtn = element('button', 'agy-btn agy-button agy-button-xs', message('models.clearSearch'));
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
        } else {
          const activeId = modelId.value.trim();
          for (const model of pageItems) {
            const trimmedId = model.id.trim();
            const isPicked = activeId !== '' && trimmedId === activeId;
            const row = element('div', 'agy-choice');
            row.dataset.modelId = trimmedId;
            row.dataset.picked = isPicked ? 'true' : 'false';
            const checkbox = element('input', 'no-focus-ring agy-choice-check');
            checkbox.type = 'checkbox';
            checkbox.checked = selected.has(model.id);
            bindUiAttribute(checkbox, 'aria-label', message('models.selectForBatchAria', { id: trimmedId }));
            checkbox.addEventListener('change', () => {
              if (checkbox.checked) selected.add(model.id);
              else selected.delete(model.id);
              setUiElementText(count, summaryMessage());
              clearSelectionBtn.disabled = selected.size === 0;
              addSelectedBtn.classList.toggle('agy-btn-role-on', selected.size > 0);
            });
            const pickBtn = element('button', 'agy-choice-pick');
            pickBtn.type = 'button';
            pickBtn.setAttribute('aria-pressed', String(isPicked));
            const main = element('span', 'agy-choice-main');
            if (model.displayName && model.displayName !== model.id) {
              main.append(
                element('span', 'agy-choice-name', model.displayName),
                element('span', 'agy-choice-id', model.id),
              );
            } else {
              main.append(element('span', 'agy-choice-id agy-choice-id-only', model.id));
            }
            const meta = element('span', 'agy-choice-meta');
            const specsSpan = element('span', 'agy-choice-specs');
            appendChoiceSpecs(specsSpan, model);
            if (specsSpan.childNodes.length > 0) meta.append(specsSpan);
            meta.append(element('span', 'agy-choice-cue', message(isPicked ? 'common.selected' : 'common.use')));
            pickBtn.append(main, meta);
            pickBtn.addEventListener('click', () => pickChoice(model));
            row.append(checkbox, pickBtn);
            list.append(row);
          }
        }
        discovery.append(list);
        if (resetScroll) list.scrollTop = 0;

        discoveryPager.hidden = totalPages <= 1;
        prevPageBtn.disabled = currentPage <= 1;
        nextPageBtn.disabled = currentPage >= totalPages;
        setUiElementText(pageInfo, message('models.pageOf', { page: currentPage, total: totalPages }));
        addSelectedBtn.classList.toggle('agy-btn-role-on', selected.size > 0);
      }
      const discoveryFoot = element('div', 'agy-discovery-foot');
      const discoveryFootActions = element('div', 'agy-discovery-foot-actions');
      discoveryFootActions.append(addSelectedBtn);
      discoveryFoot.append(discoveryPager, discoveryFootActions);
      discoveryPanel.append(discoveryHead, discoveryFilter, discovery, discoveryFoot);

      const runGuardedModalProbe = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
        const seq = ++modalProbeSeq;
        try {
          const result = await fn();
          if (seq !== modalProbeSeq || !body.isConnected || !status.isConnected) return undefined;
          return result;
        } catch (error) {
          if (seq !== modalProbeSeq || !body.isConnected || !status.isConnected) return undefined;
          throw error;
        }
      };

      const testConnBtn = button(
        message('models.testConnection'),
        async () => {
          modalProbeSeq++;
          const payload = connection();
          setStatus(status, message('models.testingStatus'));
          const raw = await runGuardedModalProbe(() => storageAPI.testModelConnection(payload));
          if (!raw) return;
          const result = requireSuccess(raw);
          setStatus(status, nonBlankText(result.message) || message('models.connectionOk'));
        },
        status,
        false,
        'xs',
      );
      testConnBtn.classList.add('agy-btn-ghost');
      attachTooltip(testConnBtn, message('models.testConnectionTip'));

      const testGenModalBtn = button(
        message('models.testGeneration'),
        async () => {
          modalProbeSeq++;
          const payload = connection();
          setStatus(status, message('models.testingGenerationStatus'));
          const raw = await runGuardedModalProbe(() => storageAPI.testModelGeneration(payload));
          if (!raw) return;
          const result = requireSuccess(raw);
          setStatus(status, nonBlankText(result.message) || message('models.generationOk'));
        },
        status,
        false,
        'xs',
      );
      testGenModalBtn.classList.add('agy-btn-ghost');
      attachTooltip(testGenModalBtn, message('models.testGenerationModalTip'));

      const testToolsModalBtn = button(
        message('models.testTools'),
        async () => {
          modalProbeSeq++;
          const payload = connection();
          setStatus(status, message('models.testingToolsStatus'));
          const raw = await runGuardedModalProbe(() => storageAPI.testModelTools(payload));
          if (!raw) return;
          const result = requireSuccess(raw);
          setStatus(status, nonBlankText(result.message) || message('models.toolsOk'));
        },
        status,
        false,
        'xs',
      );
      testToolsModalBtn.classList.add('agy-btn-ghost');
      testToolsModalBtn.append(element('span', 'agy-sr-only', message('models.mayIncurChargesSuffix')));
      attachTooltip(testToolsModalBtn, message('models.testToolsModalTip'));

      let lastDiscoveryApiUrl = apiUrl.value;
      function resetDiscoveryState(): void {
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

      const fetchModelsBtn = button(
        message('models.fetchProviderModels'),
        async () => {
          modalProbeSeq++;
          const seq = ++fetchSeq;
          const payload = connection();
          lastDiscoveryApiUrl = apiUrl.value;
          setStatus(status, message('models.fetchingModels'));
          let result: DiscoveryResult;
          try {
            result = await storageAPI.discoverModels(payload);
          } catch (error) {
            if (seq !== fetchSeq || !body.isConnected) return;
            throw error;
          }
          if (seq !== fetchSeq || !body.isConnected) return;
          requireSuccess(result);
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
          setStatus(
            status,
            choices.length
              ? message('models.loadedModelsHint', { count: pluralModelsMessage(choices.length) })
              : message('models.noModelsReturned'),
          );
        },
        status,
        false,
        'xs',
      );
      fetchModelsBtn.prepend(createNativeSvg(NATIVE_REFRESH_PATH, 14));
      modelSectionActions.append(toggleDiscoveryBtn, fetchModelsBtn);
      const footerLeft = element('div', 'agy-actions');
      footerLeft.append(testConnBtn, testGenModalBtn, testToolsModalBtn);
      const footerNote = element('p', 'agy-modal-foot-note', message('models.modalFooterNote'));
      const saveModelBtn = button(
        message('models.saveModel'),
        async () => {
          const payload = modelConfig(modelId.value, displayName.value.trim());
          requireSuccess(await storageAPI.saveCustomModel(payload), message('models.saveFailed'));
          const changeScope = classifyModelSaveScope(payload, existing, mode);
          state.onNotifyConfigChange(
            changeScope,
            message('models.savedModelNotice', { name: payload.displayName || payload.name }),
          );
          await modelsChanged();
          close();
        },
        status,
        true,
      );
      footer.append(footerLeft, footerNote, saveModelBtn);
      provider.addEventListener('change', () => {
        syncedFromProvider = false;
        apiUrl.value = preset().defaultUrl;
        apiFormat.value = preset().apiFormat;
        if (provider.value === 'openai-codex') {
          authMode.value = 'codex-local';
        } else if (authMode.value === 'codex-local' && existing?.authMode !== 'codex-local') {
          authMode.value = 'api-key';
        }
        updateEffortOptions();
        apiKey.value = '';
        bindUiAttribute(
          apiKey,
          'placeholder',
          preset().keyRequired
            ? message('models.apiKeyRequiredPlaceholder')
            : message('models.apiKeyOptionalPlaceholder'),
        );
        updateWorkersHint();
        updateGoogleVisibility();
        syncBackgroundGuardFields();
        syncCodexAuthControls();
        resetDiscoveryState();
      });
      apiUrl.addEventListener('input', () => {
        if (apiUrl.value !== lastDiscoveryApiUrl) resetDiscoveryState();
      });
      apiUrl.addEventListener('change', () => {
        if (apiUrl.value !== lastDiscoveryApiUrl) resetDiscoveryState();
      });
      apiFormat.addEventListener('change', resetDiscoveryState);
      authMode.addEventListener('change', resetDiscoveryState);
    } catch (error) {
      setStatus(status, formatErrorMessage(error, '') || message('models.openModalError'), true);
    }
  }

  async function openImportExport(kind: 'import' | 'export'): Promise<void> {
    const { body, status } = openModal(state, message(kind === 'export' ? 'models.exportTitle' : 'models.importTitle'));
    body.append(element('p', 'agy-muted', message(kind === 'export' ? 'models.exportDesc' : 'models.importDesc')));
    const input = jsonField(body, message('models.configurationField'), 'agy-config-json', undefined);
    input.rows = 14;
    if (kind === 'export') {
      input.readOnly = true;
      try {
        const exported = assertIpcValue<unknown>(
          await ipcRenderer.invoke('storage:export-custom-models'),
          message('models.exportError'),
        );
        if (!body.isConnected) return;
        input.value = JSON.stringify(exported, null, 2);
      } catch (error) {
        if (!body.isConnected) return;
        setStatus(status, formatErrorMessage(error, '') || message('models.exportError'), true);
      }
      const actions = element('div', 'agy-actions');
      actions.append(
        button(
          message('models.selectAll'),
          () => {
            input.focus();
            input.select();
          },
          status,
        ),
        button(
          message('models.copyJson'),
          async () => {
            if (!input.value.trim()) throw new UiError(message('models.nothingToCopy'));
            await navigator.clipboard.writeText(input.value);
            setStatus(status, message('models.configCopied'));
          },
          status,
        ),
      );
      body.append(actions);
    } else {
      const file = field(body, message('models.chooseJsonFile'), 'agy-import-file', '', 'file');
      file.accept = '.json,application/json';
      file.addEventListener('change', async () => {
        try {
          const selected = file.files?.[0];
          if (!selected) return;
          if (selected.size > 2 * 1024 * 1024) throw new UiError(message('models.fileTooLarge2Mb'));
          input.value = await selected.text();
        } catch (error) {
          setStatus(status, formatErrorMessage(error, '') || message('models.readFileError'), true);
        }
      });
      body.append(
        button(
          message('models.importConfigurationBtn'),
          async () => {
            if (!input.value.trim()) throw new UiError(message('models.importEmptyError'));
            const previousModels = new Map(state.modelList.map((entry) => [entry.name, entry]));
            const result = requireSuccess(
              assertIpcValue<ActionResult>(
                await ipcRenderer.invoke('storage:import-custom-models', input.value.trim()),
                message('models.importError'),
              ),
              message('models.importError'),
            );
            await modelsChanged();
            const importedCount = result.count ?? 0;
            if (result.count !== 0) {
              const needsRestart = state.modelList.some((entry) => {
                const prev = previousModels.get(entry.name);
                if (!prev) return hasRolesOrCompaction(entry);
                const rolesOrCompactionChanged =
                  !sameStringArray(entry.nativeRoles, prev.nativeRoles) ||
                  (entry.compactionThresholdPercent ?? undefined) !== (prev.compactionThresholdPercent ?? undefined) ||
                  (entry.compactionReasoningEffort || undefined) !== (prev.compactionReasoningEffort || undefined);
                return rolesOrCompactionChanged && (hasRolesOrCompaction(entry) || hasRolesOrCompaction(prev));
              });
              state.onNotifyConfigChange(
                needsRestart ? 'restart-required' : 'new-session',
                message('models.importedNotice', { count: pluralModelsMessage(importedCount) }),
              );
            }
            setStatus(status, message('models.importedStatus', { count: pluralModelsMessage(importedCount) }));
          },
          status,
          true,
        ),
      );
    }
  }
  async function discoverLocal(): Promise<void> {
    const mainStatus = document.getElementById('agy-main-status');
    if (mainStatus) setStatus(mainStatus, message('models.scanningLocal'));
    try {
      const result = requireSuccess(
        assertIpcValue<
          ActionResult & {
            servers?: { provider: string; apiUrl: string; models: ModelChoice[] }[];
          }
        >(await ipcRenderer.invoke('storage:discover-local'), message('models.discoverLocalError')),
        message('models.discoverLocalError'),
      );
      const servers = Array.isArray(result.servers) ? result.servers : [];
      const liveMainStatus = mainStatus?.isConnected ? mainStatus : document.getElementById('agy-main-status');
      if (!servers.length) {
        if (liveMainStatus?.isConnected) {
          setStatus(liveMainStatus, message('models.noLocalServers'));
        }
        return;
      }
      if (document.getElementById('agy-modal-overlay')) {
        if (liveMainStatus?.isConnected) {
          setStatus(
            liveMainStatus,
            message(servers.length === 1 ? 'models.foundServersBusyOne' : 'models.foundServersBusyMany', {
              count: servers.length,
            }),
          );
        }
        return;
      }
      if (liveMainStatus?.isConnected) setStatus(liveMainStatus, '');
      const { body, status } = openModal(state, message('models.localServersTitle'));
      if (!body.isConnected) return;
      setStatus(status, message('models.chooseServerStatus'));
      for (const server of servers) {
        const row = element('div', 'agy-row');
        const labelSpan = element('span', '');
        labelSpan.append(
          document.createTextNode(`${formatProviderDisplayName(server.provider)} · `),
          element('span', '', pluralModelsMessage(server.models.length)),
        );
        row.append(
          labelSpan,
          element('div', 'agy-muted', server.apiUrl),
          button(
            message('models.configure'),
            () =>
              openModelModal(
                {
                  name: '',
                  provider: server.provider,
                  apiUrl: server.apiUrl,
                  apiFormat: 'openai',
                  apiKey: 'none',
                  externalModelName: '',
                },
                'discover',
              ),
            status,
          ),
        );
        body.append(row);
      }
    } catch (error) {
      const errMsg: UiText = formatErrorMessage(error, '') || message('models.discoverLocalError');
      const liveMainStatus = mainStatus?.isConnected ? mainStatus : document.getElementById('agy-main-status');
      if (liveMainStatus?.isConnected) setStatus(liveMainStatus, errMsg, true);
    }
  }

  async function openDiagnostics(): Promise<void> {
    const { body, status, footer } = openModal(state, message('diagnostics.title'), {
      subtitle: message('diagnostics.subtitle'),
      size: 'lg',
    });
    const summary = element('div');
    summary.id = 'agy-diagnostics-summary';
    const search = field(body, message('diagnostics.filterLabel'), 'agy-diagnostics-search');
    bindUiAttribute(search, 'placeholder', message('diagnostics.filterPlaceholder'));
    const recent = element('div');
    const list = element('div');
    list.id = 'agy-diagnostics-requests';
    const output = element('textarea', 'no-focus-ring');
    output.id = 'agy-diagnostics-export';
    output.readOnly = true;
    output.rows = 8;
    output.hidden = true;
    bindUiAttribute(output, 'aria-label', message('diagnostics.exportAria'));
    let snapshot: DiagnosticsSnapshot | undefined;
    const tokenArg = (value: unknown): UiMessage | UiFormattedNumber =>
      typeof value === 'number' ? uiNumber(value) : message('common.unknown');
    const render = () => {
      if (!snapshot) return;
      const s = snapshot.summary;
      const statGrid = element('div', 'agy-stat-grid');
      const addStat = (label: UiText, val: string) => {
        const card = element('div', 'agy-stat-card');
        card.append(element('span', 'agy-stat-label', label), element('span', 'agy-stat-value', val));
        statGrid.append(card);
      };
      addStat(message('diagnostics.statCompleted'), String(s.requests));
      addStat(message('diagnostics.statActive'), String(snapshot.active));
      addStat(message('diagnostics.statSucceeded'), String(s.succeeded));
      addStat(message('diagnostics.statFailed'), String(s.failed));
      summary.replaceChildren(
        statGrid,
        element(
          'p',
          'agy-muted agy-sr-only',
          message('diagnostics.srSummary', {
            requests: s.requests,
            active: snapshot.active,
            succeeded: s.succeeded,
            failed: s.failed,
            cancelled: s.cancelled,
          }),
        ),
      );
      const cacheCreateSummary: UiMessage | '' =
        (s.measuredCacheCreateRequests ?? 0) > 0
          ? message('diagnostics.cacheCreate', { count: tokenArg(s.cacheCreateTokens) })
          : '';
      const unknownCacheSummary: UiMessage | '' =
        (s.cacheUnknownRequests ?? 0) > 0
          ? message('diagnostics.unknownCache', { count: s.cacheUnknownRequests ?? 0 })
          : '';
      summary.append(
        element(
          'p',
          'agy-muted',
          s.measuredRequests
            ? message('diagnostics.tokensMeasured', {
                input: tokenArg(s.measuredInputRequests ? s.inputTokens : undefined),
                output: tokenArg(s.measuredOutputRequests ? s.outputTokens : undefined),
                cached: tokenArg(s.measuredCachedRequests ? s.cachedTokens : undefined),
                cacheCreate: cacheCreateSummary,
                unknownCache: unknownCacheSummary,
                measured: s.measuredRequests,
                requests: s.requests,
              })
            : message('diagnostics.tokensUnknown', { unknownCache: unknownCacheSummary }),
        ),
      );
      const analyticsParts: UiText[] = [];
      if (typeof s.avgTtftMs === 'number') analyticsParts.push(message('diagnostics.avgTtft', { ms: s.avgTtftMs }));
      if (typeof s.avgLatencyMs === 'number')
        analyticsParts.push(message('diagnostics.avgLatency', { ms: s.avgLatencyMs }));
      if (typeof s.cacheHitRatePct === 'number')
        analyticsParts.push(message('diagnostics.cacheHitRate', { pct: s.cacheHitRatePct }));
      if (s.cancelled > 0) analyticsParts.push(message('diagnostics.cancelledCount', { count: s.cancelled }));
      if (analyticsParts.length) {
        const analyticsLine = element('p', 'agy-muted');
        for (let i = 0; i < analyticsParts.length; i++) {
          if (i > 0) analyticsLine.append(document.createTextNode(' · '));
          analyticsLine.append(element('span', '', analyticsParts[i]));
        }
        summary.append(analyticsLine);
      }
      if (snapshot.orchestratorRoles) {
        const roles = snapshot.orchestratorRoles;
        const routeMode = roles.aicodeMendelActive ? 'AICode Mendel' : 'CCPA';
        const fetchConfigSeen = message(roles.aicodeFetchConfigSeen ? 'common.yes' : 'common.no');
        const seedDrift = message(roles.seedDrift ? 'common.detected' : 'common.none');
        const rolesSummary = element('p', 'agy-muted');
        rolesSummary.id = 'agy-diagnostics-roles';
        rolesSummary.append(
          element(
            'span',
            '',
            message('diagnostics.rolesSummary', {
              routeMode,
              fetchConfigSeen,
              seedDrift,
              counts: '',
            }),
          ),
        );
        if (typeof roles.orchestratorCount === 'number' || typeof roles.executorCount === 'number') {
          rolesSummary.append(
            document.createTextNode(' · '),
            element(
              'span',
              '',
              message('diagnostics.rolesCounts', {
                orch: roles.orchestratorCount ?? 0,
                exec: roles.executorCount ?? 0,
              }),
            ),
          );
        }
        if (roles.counters) {
          rolesSummary.append(
            document.createTextNode(' · '),
            element(
              'span',
              '',
              message('diagnostics.rolesCounters', {
                ccpa: roles.counters.cloudCodeMerged,
                aicode: roles.counters.aicodeMerged,
                synth: roles.counters.synthesized,
                drift: roles.counters.seedDrift,
                warn: roles.counters.parseWarnings,
              }),
            ),
          );
        }
        summary.append(rolesSummary);
      }
      recent.replaceChildren();
      if (snapshot.recentModels.length) {
        recent.append(
          element('p', 'agy-muted', message('diagnostics.recent', { models: snapshot.recentModels.join(' · ') })),
        );
      }
      list.replaceChildren();
      const query = search.value.trim().toLowerCase();
      const rows = snapshot.requests.filter((r) => `${r.model} ${r.provider}`.toLowerCase().includes(query));
      if (!rows.length) list.append(element('p', 'agy-muted', message('diagnostics.noMatchingRequests')));
      for (const r of rows) {
        const row = element('div', 'agy-row agy-diag-row-stack');
        const top = element('div', 'agy-toolbar');
        top.append(
          element('span', 'agy-row-name', `${r.model} · ${r.provider}`),
          element(
            'span',
            'agy-muted',
            message('diagnostics.rowTop', {
              outcome: r.outcome,
              status: r.status ? message('diagnostics.httpStatus', { status: r.status }) : '',
              latencyMs: r.latencyMs,
            }),
          ),
        );
        row.append(top);
        const kindLabel =
          r.kind === 'tool-test'
            ? message('diagnostics.kindToolTest')
            : r.kind === 'generation-test'
              ? message('diagnostics.kindGenTest')
              : r.stream
                ? message('diagnostics.kindStreaming')
                : message('diagnostics.kindRequest');
        const routeReason = typeof r.routeReason === 'string' ? r.routeReason.trim() : '';
        const routeMeta: UiText[] =
          r.fallbackUsed === true
            ? [
                routeReason && routeReason !== 'fallback'
                  ? message('diagnostics.fallbackWithReason', { reason: routeReason })
                  : message('diagnostics.fallback'),
              ]
            : routeReason && routeReason !== r.kind
              ? [routeReason]
              : [];
        const timeEl = element('span');
        bindUiTimestamp(timeEl, r.timestamp, 'time');
        const detail = element('div', 'agy-muted');
        detail.append(timeEl);
        const metaParts: UiText[] = [
          ...(typeof r.ttftMs === 'number' ? [message('diagnostics.ttftMs', { ms: r.ttftMs })] : []),
          kindLabel,
          ...routeMeta,
        ];
        for (const part of metaParts) {
          detail.append(document.createTextNode(' · '));
          if (typeof part === 'string') detail.append(document.createTextNode(part));
          else detail.append(element('span', '', part));
        }
        const cacheSegment: UiMessage =
          r.cacheUnknown === true && typeof r.cachedTokens !== 'number'
            ? message('diagnostics.cacheUnknown')
            : message('diagnostics.cachedTokens', { count: tokenArg(r.cachedTokens) });
        const cacheCreateSegment: UiMessage | '' =
          typeof r.cacheCreateTokens === 'number' && r.cacheCreateTokens > 0
            ? message('diagnostics.cacheCreate', { count: uiNumber(r.cacheCreateTokens) })
            : '';
        detail.append(
          document.createTextNode(' · '),
          element(
            'span',
            '',
            message('diagnostics.rowTokens', {
              input: tokenArg(r.inputTokens),
              output: tokenArg(r.outputTokens),
              cache: cacheSegment,
              cacheCreate: cacheCreateSegment,
            }),
          ),
        );
        row.append(detail);
        list.append(row);
      }
    };
    let diagSeq = 0;
    const refresh = async (): Promise<boolean> => {
      const seq = ++diagSeq;
      const next = requireSuccess(
        assertIpcValue<DiagnosticsSnapshot>(
          await ipcRenderer.invoke('storage:get-diagnostics'),
          message('diagnostics.loadError'),
        ),
        message('diagnostics.loadError'),
      );
      if (seq !== diagSeq || !body.isConnected) return false;
      snapshot = next;
      render();
      return true;
    };
    search.addEventListener('input', render);
    const leftActions = element('div', 'agy-actions');
    leftActions.append(
      button(
        message('diagnostics.refresh'),
        async () => {
          if (await refresh()) setStatus(status, '');
        },
        status,
        false,
        'xs',
      ),
      button(
        message('diagnostics.export'),
        () => {
          if (!snapshot) throw new UiError(message('diagnostics.noSnapshot'));
          output.value = JSON.stringify(snapshot, null, 2);
          output.hidden = false;
          output.focus();
          output.select();
        },
        status,
        false,
        'xs',
      ),
      button(
        message('diagnostics.resetCircuits'),
        async () => {
          const result = (await ipcRenderer.invoke('storage:reset-circuits')) as ActionResult & { reset?: number };
          requireSuccess(result);
          setStatus(status, message('diagnostics.circuitsReset', { count: result.reset ?? 0 }));
        },
        status,
        false,
        'xs',
      ),
    );
    const clearBtn = button(
      message('diagnostics.clearHistory'),
      () => {
        openConfirmModal(state, {
          title: message('diagnostics.clearConfirmTitle'),
          message: message('diagnostics.clearConfirmMessage'),
          detail: message('diagnostics.clearConfirmDetail'),
          confirmLabel: message('diagnostics.clearConfirmBtn'),
          tone: 'danger',
          stacked: true,
          onConfirm: async (_confirmStatus, closeConfirm) => {
            const seq = ++diagSeq;
            requireSuccess(
              assertIpcValue<ActionResult>(
                await ipcRenderer.invoke('storage:clear-diagnostics'),
                message('diagnostics.clearError'),
              ),
              message('diagnostics.clearError'),
            );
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
                setStatus(status, message('diagnostics.clearedStatus'));
              }
            } catch (error) {
              if (status.isConnected) {
                setStatus(status, formatErrorMessage(error, '') || message('diagnostics.refreshError'), true);
              }
            }
          },
        });
      },
      status,
      false,
      'xs',
    );
    clearBtn.classList.add('agy-btn-ghost', 'agy-btn-danger');
    footer.append(leftActions, clearBtn);
    body.prepend(summary, recent);
    body.append(output, list);
    try {
      await refresh();
    } catch (error) {
      if (body.isConnected) {
        setStatus(status, formatErrorMessage(error, '') || message('diagnostics.loadError'), true);
      }
    }
  }

  async function openGateway(): Promise<void> {
    const { body, status, footer } = openModal(state, message('gateway.title'), {
      subtitle: message('gateway.subtitle'),
    });
    try {
      const saved = assertIpcValue<GatewayConfig>(
        await ipcRenderer.invoke('storage:get-gateway'),
        message('gateway.loadError'),
      );
      if (Array.isArray(saved)) {
        throw new UiError(message('gateway.loadError'));
      }
      if (!body.isConnected) return;
      const url = field(body, message('gateway.url'), 'agy-gateway-url', saved?.url || '', 'url');
      const token = field(body, message('gateway.token'), 'agy-gateway-token', saved?.token || '', 'password');
      const dashboard = field(
        body,
        message('gateway.dashboardUrl'),
        'agy-dashboard-url',
        saved?.dashboardUrl || '',
        'url',
      );
      let persistedAutoSync = typeof saved?.autoSync === 'boolean' ? saved.autoSync : undefined;
      let autoSyncTouched = false;
      const autoSyncRow = element('label', 'agy-check-row');
      const autoSyncInput = element('input', 'no-focus-ring');
      autoSyncInput.type = 'checkbox';
      autoSyncInput.id = 'agy-gateway-auto-sync';
      autoSyncInput.checked = persistedAutoSync === true;
      autoSyncInput.addEventListener('change', () => {
        autoSyncTouched = true;
      });
      autoSyncRow.append(autoSyncInput, element('span', '', message('gateway.autoSync')));
      attachTooltip(autoSyncRow, message('gateway.autoSyncTooltip'));
      body.append(autoSyncRow);
      const config = (): GatewayConfig => ({
        url: validUrl(url.value),
        token: token.value.trim(),
        dashboardUrl: dashboard.value.trim() ? validUrl(dashboard.value) : '',
        ...(autoSyncTouched || typeof persistedAutoSync === 'boolean' ? { autoSync: autoSyncInput.checked } : {}),
      });
      const save = async () => {
        const nextConfig = config();
        requireSuccess(await ipcRenderer.invoke('storage:save-gateway', nextConfig));
        if (typeof nextConfig.autoSync === 'boolean') {
          persistedAutoSync = nextConfig.autoSync;
          autoSyncTouched = false;
        }
      };
      const left = element('div', 'agy-actions');
      left.append(
        button(
          message('gateway.test'),
          async () => {
            setStatus(status, message('gateway.connecting'));
            const result = requireSuccess(await ipcRenderer.invoke('storage:test-gateway', config()));
            setStatus(status, nonBlankText(result.message) || message('gateway.reachable'));
          },
          status,
          false,
          'xs',
        ),
        button(
          message('gateway.importAliases'),
          async () => {
            await save();
            const result = requireSuccess(await ipcRenderer.invoke('storage:import-gateway-models'));
            if (!autoSyncTouched && persistedAutoSync === undefined) {
              persistedAutoSync = true;
              autoSyncInput.checked = true;
            }
            await modelsChanged();
            const importedCount = result.count ?? 0;
            const importedMsg = message(importedCount === 1 ? 'gateway.importedOne' : 'gateway.importedMany', {
              count: importedCount,
            });
            state.onNotifyConfigChange('new-session', importedMsg);
            setStatus(status, importedMsg);
          },
          status,
          false,
          'xs',
        ),
        button(
          message('gateway.openDashboard'),
          async () => {
            await save();
            requireSuccess(await ipcRenderer.invoke('storage:open-gateway-dashboard'));
          },
          status,
          false,
          'xs',
        ),
      );
      footer.append(
        left,
        button(
          message('gateway.saveConnection'),
          async () => {
            await save();
            setStatus(status, message('gateway.saved'));
          },
          status,
          true,
        ),
      );
    } catch (error) {
      if (body.isConnected) {
        setStatus(status, formatErrorMessage(error, '') || message('gateway.loadError'), true);
      }
    }
  }

  async function openOrchestratorRoles(): Promise<void> {
    await openRolesSwarmModal({ state, modelsChanged });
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
