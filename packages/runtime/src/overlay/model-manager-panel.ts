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
  OrchestratorRolesConfigEntry,
  OrchestratorRolesPayload,
  PreloadState,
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
  openModal,
  readJson,
  readNumber,
  readUiPrefs,
  reasoningEffortLabel,
  reasoningEffortLevels,
  reasoningOptions,
  resolveModelApiFormat,
  savedEffortLabel,
  selectField,
  setStatus,
  statusNode,
  supportsReasoningEffort,
  syncPickerCache,
  textAreaField,
  validUrl,
  writeUiPrefs,
} from './theme-and-dom';
import { createGoogleAccountPanel } from './google-fleet-panel';

export function createModelManagerPanel(state: PreloadState, googleFleet: GoogleFleetPanel): ModelManagerPanel {
  let renderVersion = 0;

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

  function setRowStatusAfterRender(modelName: string, message: string, error = false): void {
    const rows = Array.from(document.querySelectorAll<HTMLElement>('#agy-custom-models-content [data-model-name]'));
    const row = rows.find((item) => item.dataset.modelName === modelName);
    const target = row?.querySelector<HTMLElement>('.agy-status');
    if (target) setStatus(target, message, error);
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
    const { body, status, close } = openModal(state, 'Delete model');
    body.append(
      element('p', '', `Delete “${model.displayName || model.name}”?`),
      element('p', 'agy-muted', 'This removes the saved model configuration from this app.'),
    );
    const actions = element('div', 'agy-actions');
    actions.append(
      button('Cancel', close),
      button(
        'Delete model',
        async () => {
          const visibleRows = Array.from(
            document.querySelectorAll<HTMLElement>('#agy-custom-models-content [data-model-name]'),
          );
          const deletedIndex = visibleRows.findIndex((row) => row.dataset.modelName === model.name);
          const adjacentNames = [
            ...visibleRows.slice(deletedIndex + 1),
            ...visibleRows.slice(0, deletedIndex).reverse(),
          ].map((row) => row.dataset.modelName);
          setStatus(status, 'Deleting model…');
          requireSuccess(await storageAPI.deleteCustomModel(model.name));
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
              Array.from(adjacentRow?.querySelectorAll<HTMLButtonElement>('button') || []).find(
                (button) => button.textContent === 'Delete',
              ) || document.getElementById('agy-add-model');
            nextFocus?.focus({ preventScroll: true });
          }
        },
        status,
        true,
      ),
    );
    body.append(actions);
  }

  async function renderCustomModelsList(): Promise<void> {
    hideUiTooltip();
    const target = document.getElementById('agy-custom-models-content');
    if (!target) return;
    const version = ++renderVersion;
    try {
      const models = await storageAPI.getCustomModels();
      if (version !== renderVersion || !target.isConnected) return;
      const restoreScroll = captureScrollPosition(target);
      state.modelList = models;
      syncPickerCache(state, models);
      googleFleet.renderGoogleFleet();
      void googleFleet.refreshFleetQuotas();
      const prefs = readUiPrefs();
      const sectionEl = document.getElementById('agy-custom-models-section');
      if (sectionEl) sectionEl.dataset.configOpen = String(prefs.showConfig);

      const content = document.createDocumentFragment();
      const groups = new Map<string, CustomModelEntry[]>();
      let hiddenDisabledCount = 0;
      let matchingCount = 0;
      for (const model of models) {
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
        const key = `${model.provider}\n${model.apiUrl}`;
        groups.set(key, [...(groups.get(key) || []), model]);
      }

      const disabledDesc = document.getElementById('agy-toggle-disabled-desc');
      if (disabledDesc) {
        disabledDesc.textContent =
          !prefs.showDisabled && hiddenDisabledCount > 0
            ? `Display disabled presets and inactive provider groups · ${hiddenDisabledCount} hidden`
            : 'Display disabled presets and inactive provider groups';
      }

      if (!groups.size) {
        if (!prefs.showDisabled && hiddenDisabledCount > 0) {
          const emptyCard = element('div', 'agy-card agy-empty-card');
          emptyCard.id = 'agy-disabled-empty-state';
          emptyCard.append(
            element(
              'p',
              'agy-muted',
              `${hiddenDisabledCount} disabled model${hiddenDisabledCount === 1 ? '' : 's'} hidden.`,
            ),
            button(
              'Show all models',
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
              matchingCount || models.length
                ? 'No models match this search.'
                : 'Add a provider model, discover a local server, or import a configuration to get started.',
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
        const enabledCount = groupModels.filter((model) => model.enabled !== false).length;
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
          `${enabledCount}/${groupModels.length} enabled`,
        );
        toggleBtn.append(chevron, groupTitle, groupCount);
        titleLine.append(toggleBtn);
        heading.append(titleLine, element('div', 'agy-muted agy-group-endpoint', first.apiUrl));

        const groupStatus = statusNode();
        const actions = element('div', 'agy-actions agy-group-actions');
        actions.hidden = !prefs.showConfig;
        actions.append(
          attachTooltip(
            button('Discover models', () => openModelModal(first, 'discover'), groupStatus, false, 'xs'),
            'Fetch and add models from this provider endpoint.',
          ),
        );
        const allEnabled = groupModels.every((model) => model.enabled !== false);
        actions.append(
          attachTooltip(
            button(
              allEnabled ? 'Disable group' : 'Enable group',
              async () => {
                for (const model of groupModels)
                  requireSuccess(await storageAPI.saveCustomModel({ ...model, enabled: !allEnabled }));
                await modelsChanged();
              },
              groupStatus,
              false,
              'xs',
            ),
            allEnabled
              ? 'Disable every model in this provider group without deleting credentials.'
              : 'Enable every model in this provider group.',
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
          const statePill = element('span', 'agy-pill agy-pill-status', isEnabled ? 'Enabled' : 'Disabled');
          statePill.dataset.enabled = String(isEnabled);
          metaRow.append(statePill);
          if (model.reasoningEffort || model.defaultReasoningEffort) {
            metaRow.append(element('span', 'agy-pill', `Effort: ${savedEffortLabel(model)}`));
          }
          if (Array.isArray(model.nativeRoles)) {
            if (model.nativeRoles.includes('orchestrator')) {
              metaRow.append(element('span', 'agy-pill agy-pill-accent', 'Orchestrator'));
            }
            if (model.nativeRoles.includes('executor')) {
              metaRow.append(element('span', 'agy-pill agy-pill-accent', 'Executor'));
            }
          }
          subRow.append(metaRow);
          info.append(titleRow, subRow);
          if (model.nativePickerAvailable === false)
            info.append(
              element(
                'div',
                'agy-muted',
                typeof model.nativePickerError === 'string'
                  ? model.nativePickerError
                  : 'Not currently available in the native model picker. Direct API access remains available.',
              ),
            );
          const rowStatus = statusNode();
          info.append(rowStatus);
          const primaryActions = element('div', 'agy-actions agy-row-primary');
          const toggleEnabledBtn = button(
            isEnabled ? 'Disable' : 'Enable',
            async () => {
              requireSuccess(await storageAPI.saveCustomModel({ ...model, enabled: !isEnabled }));
              await modelsChanged();
            },
            rowStatus,
            false,
            'xs',
          );
          toggleEnabledBtn.setAttribute('aria-pressed', String(isEnabled));
          if (isEnabled) toggleEnabledBtn.classList.add('agy-btn-state-on');
          attachTooltip(
            toggleEnabledBtn,
            isEnabled
              ? 'Disable this model in the Antigravity picker while preserving settings.'
              : 'Enable this model in the Antigravity picker.',
          );
          const editBtn = attachTooltip(
            button('Edit', () => openModelModal(model, 'edit'), rowStatus, false, 'xs'),
            'Edit endpoint, credentials, limits, and advanced settings.',
          );
          primaryActions.append(toggleEnabledBtn, editBtn);
          rowTop.append(info, primaryActions);

          const secondaryActions = element('div', 'agy-actions agy-row-secondary');
          secondaryActions.hidden = !prefs.showConfig;
          const testBtn = button(
            'Test',
            async () => {
              setStatus(rowStatus, 'Testing…');
              const result = requireSuccess(await storageAPI.testModelConnection(model));
              setStatus(rowStatus, result.message || 'Connection successful.');
            },
            rowStatus,
            false,
            'xs',
          );
          testBtn.classList.add('agy-btn-ghost');
          attachTooltip(testBtn, 'Verify endpoint authentication and model listing without running generation.');

          const testGenBtn = button(
            'Test generation',
            async () => {
              setStatus(rowStatus, 'Sending a short generation test…');
              const result = requireSuccess(await storageAPI.testModelGeneration(model));
              setStatus(rowStatus, result.message || 'Generation succeeded.');
            },
            rowStatus,
            false,
            'xs',
          );
          testGenBtn.classList.add('agy-btn-ghost');
          attachTooltip(
            testGenBtn,
            'Sends one “Reply with OK.” request with a 1024-token output limit using saved settings. Your provider may charge for the request; no conversation content is sent.',
          );

          const testToolsBtn = button(
            'Test tools',
            async () => {
              setStatus(rowStatus, 'Testing tool calling…');
              const result = await storageAPI.testModelTools(model);
              requireSuccess(result);
              const latencySuffix = typeof result.latencyMs === 'number' ? `, ${result.latencyMs} ms` : '';
              const fallbackSummary = result.roundTripVerified
                ? `Tool calling verified (round-trip OK${latencySuffix}).`
                : `Tool calling succeeded${typeof result.latencyMs === 'number' ? ` (${result.latencyMs} ms)` : ''}.`;
              setStatus(rowStatus, result.message || fallbackSummary);
            },
            rowStatus,
            false,
            'xs',
          );
          testToolsBtn.classList.add('agy-btn-ghost');
          attachTooltip(
            testToolsBtn,
            'Sends a synthetic, side-effect-free ping_check tool call and verifies a 2-turn tool-result round trip. Your provider may charge for the request; no conversation content is sent.',
          );

          const syncBtn = button(
            'Sync',
            async () => {
              setStatus(rowStatus, 'Syncing model metadata…');
              const refreshed = requireSuccess(
                await storageAPI.refreshModelMetadata(model.name),
              ) as ModelMetadataRefreshResult;
              const latest = state.modelList.find((entry) => entry.name === model.name);
              if (!row.isConnected || !latest) return;
              if (!refreshed.found) {
                setStatus(
                  rowStatus,
                  `Model "${model.externalModelName}" was not listed by the provider; existing settings kept.`,
                );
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
              requireSuccess(await storageAPI.saveCustomModel(updated));
              await modelsChanged();
              setRowStatusAfterRender(
                model.name,
                `Synced metadata for ${refreshed.externalModelName || model.externalModelName}.`,
              );
            },
            rowStatus,
            false,
            'xs',
          );
          syncBtn.classList.add('agy-btn-ghost');
          attachTooltip(syncBtn, 'Sync supported thinking levels, vision support, and token limits from the provider.');

          const roleToggleButton = (role: 'orchestrator' | 'executor', label: string, tip: string) => {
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
                requireSuccess(await storageAPI.saveCustomModel(payload));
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
            'Orchestrator',
            'Toggle inclusion in the native Orchestrator role selector.',
          );
          const execBtn = roleToggleButton(
            'executor',
            'Executor',
            'Toggle inclusion in the native Executor role selector.',
          );

          const dupBtn = button('Duplicate', () => openModelModal(model, 'duplicate'), rowStatus, false, 'xs');
          dupBtn.classList.add('agy-btn-ghost');
          attachTooltip(dupBtn, 'Open a pre-filled copy of this model to create another preset.');
          const deleteBtn = button('Delete', () => openDeleteModelModal(model), rowStatus, false, 'xs');
          deleteBtn.classList.add('agy-btn-ghost', 'agy-btn-danger');
          attachTooltip(deleteBtn, 'Delete this saved model configuration.');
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
                      'Effort variants',
                      async () => {
                        setStatus(rowStatus, 'Creating reasoning variants…');
                        const result = requireSuccess(
                          await ipcRenderer.invoke('storage:create-effort-variants', model.name),
                        );
                        await modelsChanged();
                        setRowStatusAfterRender(model.name, `Created ${result.count ?? 3} reasoning variants.`);
                      },
                      rowStatus,
                      false,
                      'xs',
                    );
                    effortBtn.classList.add('agy-btn-ghost');
                    attachTooltip(
                      effortBtn,
                      declaredOpenAi
                        ? 'Creates up to three copies using thinking levels declared for this model. Existing models and credentials are preserved.'
                        : 'Creates three copies with low, medium and high reasoning effort. For Google and Anthropic formats the thinking budgets are 1,024 / 4,096 / 8,192 tokens; existing models and credentials are preserved.',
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
            `${hiddenDisabledCount} disabled model${hiddenDisabledCount === 1 ? '' : 's'} hidden.`,
          ),
        );
      }
      target.replaceChildren(content);
      restoreScroll();
    } catch (error) {
      setStatus(target, error instanceof Error ? error.message : 'Could not load custom models.', true);
    }
  }

  async function openModelModal(
    existing?: CustomModelEntry,
    mode: 'edit' | 'duplicate' | 'discover' = 'edit',
  ): Promise<void> {
    const modalTitle =
      mode === 'duplicate'
        ? 'Duplicate model'
        : mode === 'discover'
          ? 'Discover provider models'
          : existing
            ? 'Edit model'
            : 'Add custom model';
    const modalSubtitle =
      mode === 'discover'
        ? 'Fetch models from this endpoint and select presets to add'
        : existing && mode === 'edit'
          ? existing.externalModelName || existing.name
          : 'Connect an external endpoint, set a model ID, and choose thinking effort';
    const { body, status, footer, close } = openModal(state, modalTitle, { subtitle: modalSubtitle, size: 'lg' });
    try {
      const presets = await storageAPI.getPresets();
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
      if (!providers.length) throw new Error('Provider presets are unavailable. Close this dialog and try again.');
      const seedModel = mode === 'discover' ? undefined : existing;

      // All three panels remain mounted in the DOM (inactive panels use `hidden`)
      // so form state, validation, and external selectors stay accessible without tab switching.
      const basicsPanel = element('div');
      const routingPanel = element('div');
      const advancedPanel = element('div');
      const tabs = createSegmentedTabs(
        [
          { id: 'model-basics', label: 'Basics', panel: basicsPanel },
          { id: 'model-routing', label: 'Routing & limits', panel: routingPanel },
          { id: 'model-advanced', label: 'Advanced', panel: advancedPanel },
        ],
        'model-basics',
      );
      body.append(tabs.nav, basicsPanel, routingPanel, advancedPanel);

      const endpointSection = createFormSection(basicsPanel, 'Endpoint');
      const endpointGrid = element('div', 'agy-grid');
      const provider = selectField(
        endpointGrid,
        'Provider',
        'agy-provider',
        providers.map((preset) => [preset.id, preset.label]),
        existing?.provider || providers[0].id,
      );
      const preset = () => providers.find((value) => value.id === provider.value) || providers[0];
      const apiUrl = field(endpointGrid, 'API URL', 'agy-api-url', existing?.apiUrl || preset().defaultUrl, 'url');
      endpointSection.append(endpointGrid);
      const workersHint = element(
        'p',
        'agy-inline-note',
        'Cloudflare: replace ACCOUNT_ID with your 32-char Account ID and use the Workers AI API token template.',
      );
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
        'API key',
        'agy-api-key',
        existing?.apiKey === 'none' ? '' : existing?.apiKey || '',
        'password',
      );
      apiKey.placeholder = preset().keyRequired ? 'Enter provider API key' : 'Optional for local servers';
      const opencodeAuth = selectField(
        authRow,
        'OpenCode authentication',
        'agy-opencode-auth',
        [
          ['auth', 'API key'],
          ['noAuth', 'Keyless request'],
        ],
        existing?.apiKey && existing.apiKey !== 'none' ? 'auth' : 'noAuth',
      );
      attachFieldInfo(
        opencodeAuth,
        'OpenCode may restrict keyless free models to its own app. Add an API key if keyless requests are rejected',
      );
      const authMode = selectField(
        authRow,
        'Authentication',
        'agy-auth-mode',
        [
          ['api-key', 'API key'],
          ['codex-local', 'Codex CLI OAuth (read-only)'],
        ],
        seedModel?.authMode === 'codex-local' ||
          (seedModel?.authMode === undefined && (seedModel?.provider || provider.value) === 'openai-codex')
          ? 'codex-local'
          : 'api-key',
      );
      attachFieldInfo(
        authMode,
        'Codex CLI OAuth reads ~/.codex/auth.json in read-only mode. Run `codex login` to sign in or refresh',
      );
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
      const modelSection = createFormSection(basicsPanel, 'Model');
      const modelSectionActions = element('div', 'agy-form-section-actions');
      modelSection.querySelector<HTMLElement>(':scope > .agy-form-section-head')?.append(modelSectionActions);
      const modelIdentityGrid = element('div', 'agy-grid');
      const modelId = field(modelIdentityGrid, 'Model ID', 'agy-model-id', seedModel?.externalModelName || '');
      modelId.placeholder = 'e.g. gpt-5.2 or claude-sonnet-4-5';
      const displayName = field(
        modelIdentityGrid,
        'Display name',
        'agy-display-name',
        mode === 'duplicate'
          ? `${existing?.displayName || existing?.externalModelName || ''} copy`
          : seedModel?.displayName || '',
      );
      displayName.placeholder = 'Shown in model pickers';
      const discoveryPanel = element('div', 'agy-discovery-panel');
      discoveryPanel.id = 'agy-discovery-panel';
      discoveryPanel.hidden = true;
      const modelOptionsGrid = element('div', 'agy-grid');
      const initialResolvedFormat = existing ? resolveModelApiFormat(existing, providers) : preset().apiFormat;
      const effort = selectField(
        modelOptionsGrid,
        'Thinking effort',
        'agy-reasoning-effort',
        reasoningOptions(
          seedModel || { provider: provider.value, apiUrl: apiUrl.value.trim(), apiFormat: initialResolvedFormat },
          providers,
        ),
        String(seedModel?.reasoningEffort || ''),
      );
      attachFieldInfo(effort, 'Default effort level sent for this model. Can also be switched from any model picker');
      const enabled = selectField(
        modelOptionsGrid,
        'Status',
        'agy-enabled',
        [
          ['true', 'Enabled'],
          ['false', 'Disabled'],
        ],
        String(seedModel?.enabled !== false),
      );
      modelSection.append(modelIdentityGrid, discoveryPanel, modelOptionsGrid);

      const googleConfig = element('div', 'agy-subcard');
      googleConfig.id = 'agy-google-account-config';
      const googleProject = field(
        googleConfig,
        'Default Cloud Code project (optional)',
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
        'Account selection',
        'agy-google-pool-strategy',
        [
          ['round-robin', 'Round robin'],
          ['least-loaded', 'Least loaded'],
          ['quota', 'Remaining quota'],
          ['adaptive', 'Adaptive health and load'],
        ],
        initialPool?.strategy || 'least-loaded',
      );
      const poolConcurrency = field(
        poolGrid,
        'Max requests per account',
        'agy-google-pool-concurrency',
        String(initialPool?.maxConcurrency || 2),
        'number',
      );
      const poolCooldown = field(
        poolGrid,
        'Cooldown (ms)',
        'agy-google-pool-cooldown',
        String(initialPool?.cooldownMs || 60000),
        'number',
      );
      const nativeFailover = selectField(
        poolGrid,
        'Native request fallback',
        'agy-google-native-failover',
        [
          ['false', 'Off'],
          ['true', 'Use pool on native failure'],
        ],
        String(initialPool?.nativeFailoverEnabled === true),
      );
      attachFieldInfo(
        nativeFailover,
        'Uses this Google account pool only when a native request for the exact model fails; never changes your IDE sign-in',
      );
      googleConfig.append(poolGrid);
      const readAccounts = createGoogleAccountPanel(
        state,
        googleConfig,
        Array.isArray(existing?.googleAccounts) ? (existing.googleAccounts as GoogleAccountEntry[]) : [],
        existing?.name,
      );
      basicsPanel.append(googleConfig);

      // Tab 2: Routing & limits
      const protocolSection = createFormSection(routingPanel, 'Protocol & roles');
      const protocolGrid = element('div', 'agy-grid');
      const apiFormat = selectField(
        protocolGrid,
        'API format',
        'agy-api-format',
        [
          ['openai', 'OpenAI compatible'],
          ['openai-responses', 'OpenAI Responses (/v1/responses)'],
          ['anthropic', 'Anthropic Messages'],
          ['google', 'Google Gemini'],
        ],
        initialResolvedFormat,
      );
      const initialNativeRoles = Array.isArray(seedModel?.nativeRoles) ? seedModel.nativeRoles : [];
      const initialHasOrch = initialNativeRoles.includes('orchestrator');
      const initialHasExec = initialNativeRoles.includes('executor');
      const nativeRoles = selectField(
        protocolGrid,
        'Role pickers',
        'agy-native-roles',
        [
          ['', 'Off (default)'],
          ['orchestrator', 'Orchestrator only'],
          ['executor', 'Executor only'],
          ['orchestrator,executor', 'Orchestrator and Executor'],
        ],
        initialHasOrch && initialHasExec
          ? 'orchestrator,executor'
          : initialHasOrch
            ? 'orchestrator'
            : initialHasExec
              ? 'executor'
              : '',
      );
      attachFieldInfo(
        nativeRoles,
        'Advertise this model in native Orchestrator and Executor dropdowns for CCPA and AICode Mendel accounts (AICODE_ENDPOINT_URL is wired automatically via custgrav up)',
      );
      protocolSection.append(
        protocolGrid,
        element(
          'p',
          'agy-inline-note',
          'Supports CCPA and AICode Mendel dropdowns (AICODE_ENDPOINT_URL wired via custgrav up).',
        ),
      );
      const fallbacks = field(
        protocolSection,
        'Fallback models',
        'agy-fallback-models',
        Array.isArray(seedModel?.fallbackModels) ? seedModel.fallbackModels.join(', ') : '',
      );
      fallbacks.placeholder = 'Comma-separated configuration names';
      attachFieldInfo(fallbacks, 'Ordered fallback configuration names tried automatically if this endpoint fails');

      const capSection = createFormSection(routingPanel, 'Capabilities & limits');
      const capGrid = element('div', 'agy-grid');
      const thinkingSupport = selectField(
        capGrid,
        'Reasoning / thinking',
        'agy-supports-thinking',
        [
          ['', 'Auto detect'],
          ['true', 'Supported'],
          ['false', 'Unsupported'],
        ],
        seedModel?.supportsThinking == null ? '' : String(seedModel.supportsThinking),
      );
      const vision = selectField(
        capGrid,
        'Image input',
        'agy-vision',
        [
          ['', 'Auto detect'],
          ['true', 'Supported'],
          ['false', 'Unsupported'],
        ],
        seedModel?.supportsVision == null ? '' : String(seedModel.supportsVision),
      );
      capSection.append(capGrid);

      const limitsGrid = element('div', 'agy-grid-3');
      const context = field(
        limitsGrid,
        'Context window',
        'agy-context-window',
        seedModel?.contextWindow != null ? String(seedModel.contextWindow) : '',
        'number',
      );
      context.placeholder = 'Tokens';
      const maxOutput = field(
        limitsGrid,
        'Max output',
        'agy-max-output',
        seedModel?.maxOutputTokens != null ? String(seedModel.maxOutputTokens) : '',
        'number',
      );
      maxOutput.placeholder = 'Tokens';
      const thinking = field(
        limitsGrid,
        'Thinking budget',
        'agy-thinking-budget',
        seedModel?.thinkingBudget != null ? String(seedModel.thinkingBudget) : '',
        'number',
      );
      thinking.placeholder = 'Tokens';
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
      const identitySection = createFormSection(advancedPanel, 'Identity');
      const identityGrid = element('div', 'agy-grid');
      const name = field(
        identityGrid,
        'Config ID',
        'agy-model-name',
        mode === 'duplicate' ? uniqueName(`${existing?.name}-copy`) : seedModel?.name || '',
      );
      name.placeholder = 'Auto-generated if blank';
      attachFieldInfo(name, 'Unique internal configuration identifier (e.g. models/openai/gpt-5.2)');
      const description = field(identityGrid, 'Description', 'agy-description', String(seedModel?.description || ''));
      description.placeholder = 'Optional internal note';
      identitySection.append(identityGrid);

      const compactionSection = createFormSection(advancedPanel, 'Compaction & defaults');
      const compactionGrid = element('div', 'agy-grid-3');
      const defaultEffort = selectField(
        compactionGrid,
        'Default effort',
        'agy-default-reasoning-effort',
        [
          ['', 'Provider default'],
          ...reasoningEffortLevels(
            seedModel || { provider: provider.value, apiUrl: apiUrl.value.trim(), apiFormat: apiFormat.value },
            providers,
          ).map((value): [string, string] => [value, reasoningEffortLabel(value)]),
        ],
        String(seedModel?.defaultReasoningEffort || ''),
      );
      const compactionEffort = selectField(
        compactionGrid,
        'Compaction effort',
        'agy-compaction-effort',
        ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'].map((value) => [
          value,
          value ? reasoningEffortLabel(value) : 'Model default',
        ]),
        String(seedModel?.compactionReasoningEffort || ''),
      );
      attachFieldInfo(
        compactionEffort,
        'Applied only to recognized IDE continuation summaries. Pick Low for faster summaries or None when supported',
      );
      const compactionThreshold = field(
        compactionGrid,
        'Compaction threshold (%)',
        'agy-compaction-threshold',
        seedModel?.compactionThresholdPercent != null ? String(seedModel.compactionThresholdPercent) : '',
        'number',
      );
      compactionThreshold.min = '10';
      compactionThreshold.max = '90';
      compactionThreshold.placeholder = '10–90 (default)';
      attachFieldInfo(
        compactionThreshold,
        'Optional 10–90% of actual context window since last checkpoint (start around 50% with many tools). Reserves max output + 1,024 tokens; restart IDE after changing',
      );
      compactionSection.append(compactionGrid);

      const supportedEffortsSection = createFormSection(
        routingPanel,
        'Supported thinking efforts',
        'Restrict options shown in the model picker Thinking effort menu. Leave all unchecked to use provider defaults',
      );
      const supportedEffortsField = element('div', 'agy-effort-field');
      const supportedEffortsLabel = element('span', 'agy-muted', 'Unchecked uses provider defaults');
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
        choice.append(checkbox, element('span', '', reasoningEffortLabel(level)));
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
        'Sync from provider',
        async () => {
          const rawId = modelId.value.trim().replace(/^models\//, '');
          if (!rawId) throw new Error('Enter the provider model ID before syncing metadata.');
          setStatus(status, 'Syncing model metadata…');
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
          const draftHeaders = readJson(headers, 'Custom headers');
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
              throw new Error(
                'Enter fresh credentials when changing the provider, API URL, or authentication mode before syncing metadata.',
              );
            }
            if (
              provider.value !== 'google-cloudcode' &&
              draftAuthMode === 'api-key' &&
              isOpencode() &&
              !draftIsKeyless &&
              (!trimmedKey || trimmedKey === 'none' || (isMaskedSecret(trimmedKey) && !existingHasStoredKey))
            ) {
              throw new Error('Enter an API key for OpenCode authentication or switch to Keyless request.');
            }
            if (
              provider.value !== 'google-cloudcode' &&
              draftAuthMode === 'api-key' &&
              !draftIsKeyless &&
              preset().keyRequired &&
              !trimmedKey &&
              !workersConnection()
            ) {
              throw new Error('Enter an API key for this provider.');
            }
            if (draftHeaders) {
              for (const [hKey, hVal] of Object.entries(draftHeaders)) {
                const storedMatches =
                  existingHeaders && Object.prototype.hasOwnProperty.call(existingHeaders, hKey)
                    ? existingHeaders[hKey] === hVal
                    : false;
                if (isMaskedSecret(hVal) && (targetRouteChanged || mode !== 'edit' || !storedMatches)) {
                  throw new Error(`Enter a fresh value for custom header "${hKey}" before syncing metadata.`);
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
            setStatus(status, `Model "${rawId}" was not listed by the provider; existing settings kept.`);
            return;
          }
          applyDiscoveredMetadata(synced, false);
          setStatus(status, `Synced metadata for ${rawId}. Save model to apply changes.`);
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
        }
        if (Array.isArray(meta.supportedReasoningEfforts)) {
          const nextSet = new Set(meta.supportedReasoningEfforts);
          for (const box of supportedCheckboxes) box.checked = nextSet.has(box.value);
        } else if (meta.supportsThinking === false) {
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
        } else if (meta.supportsThinking === false || (syncedDeclared && meta.defaultReasoningEffort)) {
          defaultEffort.value = '';
        }
        updateEffortOptions();
        if (meta.supportsVision !== undefined) {
          vision.value = String(meta.supportsVision);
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
        const canUpdateMaxOutput =
          !maxOutput.value.trim() ||
          (replaceAutoLimits && lastAutoMaxOutput !== '' && maxOutput.value === lastAutoMaxOutput);
        if (canUpdateMaxOutput) {
          if (typeof meta.maxOutputTokens === 'number') {
            const nextVal = String(meta.maxOutputTokens);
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
        const defaultChoices: [string, string][] = [
          ['', 'Provider default'],
          ...levels.map((value): [string, string] => [
            value,
            value === 'none' && declared?.length ? 'Off' : reasoningEffortLabel(value),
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
        const effortChoices = reasoningOptions(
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
      const networkSection = createFormSection(advancedPanel, 'Network & guardrails');
      const networkGrid = element('div', 'agy-grid');
      const timeout = field(
        networkGrid,
        'Timeout (ms)',
        'agy-timeout',
        seedModel?.timeout != null ? String(seedModel.timeout) : '',
        'number',
      );
      const retries = field(
        networkGrid,
        'Max retries (0–5)',
        'agy-max-retries',
        seedModel?.maxRetries != null ? String(seedModel.maxRetries) : '',
        'number',
      );
      retries.max = '5';
      const rawUrl = selectField(
        networkGrid,
        'Endpoint path',
        'agy-raw-url',
        [
          ['false', 'Normalize for provider'],
          ['true', 'Use exact URL'],
        ],
        String(existing?.rawUrl === true),
      );
      const tls = selectField(
        networkGrid,
        'TLS certificates',
        'agy-tls',
        [
          ['false', 'Verify certificates'],
          ['true', 'Allow self-signed'],
        ],
        String(existing?.allowUnauthorized === true),
      );
      const initialBackgroundGuard = seedModel?.backgroundGuard as
        { enabled?: boolean; effort?: string; maxApproxTokens?: number } | undefined;
      const backgroundGuardEffort = selectField(
        networkGrid,
        'Short-prompt effort cap',
        'agy-background-guard',
        [
          ['', 'Off (default)'],
          ['low', 'Cap at Low'],
          ['minimal', 'Cap at Minimal'],
          ['medium', 'Cap at Medium'],
        ],
        initialBackgroundGuard?.enabled &&
          ['minimal', 'low', 'medium'].includes(String(initialBackgroundGuard.effort || 'low'))
          ? (initialBackgroundGuard.effort as string) || 'low'
          : '',
      );
      attachFieldInfo(
        backgroundGuardEffort,
        'Caps effort on short tool-less, media-less OpenAI Responses requests (excludes compaction and MCP delegation)',
      );
      const backgroundGuardMaxTokens = field(
        networkGrid,
        'Max approx tokens',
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
      const breakerSection = createFormSection(advancedPanel, 'Circuit breaker');
      const breakerGrid = element('div', 'agy-grid-3');
      const breakerEnabled = selectField(
        breakerGrid,
        'State',
        'agy-breaker-enabled',
        [
          ['', 'Default'],
          ['true', 'Enabled'],
          ['false', 'Disabled'],
        ],
        breaker?.enabled == null ? '' : String(breaker.enabled),
      );
      const breakerThreshold = field(
        breakerGrid,
        'Failure threshold',
        'agy-breaker-threshold',
        breaker?.failureThreshold != null ? String(breaker.failureThreshold) : '',
        'number',
      );
      const breakerCooldown = field(
        breakerGrid,
        'Cooldown (ms)',
        'agy-breaker-cooldown',
        breaker?.cooldownMs != null ? String(breaker.cooldownMs) : '',
        'number',
      );
      breakerSection.append(breakerGrid);

      const payloadsDetails = element('details');
      payloadsDetails.open = Boolean(existing?.customHeaders || seedModel?.extraBody || seedModel?.systemPrompt);
      payloadsDetails.append(element('summary', '', 'System prompt & raw JSON payloads'));
      const systemPrompt = textAreaField(
        payloadsDetails,
        'System prompt',
        'agy-system-prompt',
        seedModel?.systemPrompt,
        'Appended after Antigravity instructions (optional)',
      );
      const headers = jsonField(
        payloadsDetails,
        'Custom headers (JSON)',
        'agy-custom-headers',
        existing?.customHeaders,
      );
      const extraBody = jsonField(
        payloadsDetails,
        'Extra request fields (JSON)',
        'agy-extra-body',
        seedModel?.extraBody,
      );
      advancedPanel.append(payloadsDetails);

      const discoveryHead = element('div', 'agy-discovery-head');
      const discoveryTitle = element('span', 'agy-discovery-title', 'Provider models');
      const discoveryTotal = element('span', 'agy-discovery-total');
      discoveryTitle.append(discoveryTotal);
      const hideDiscoveryBtn = element('button', 'agy-btn agy-button agy-button-xs agy-btn-ghost', 'Hide');
      hideDiscoveryBtn.type = 'button';
      discoveryHead.append(discoveryTitle, hideDiscoveryBtn);
      const discovery = element('div', 'agy-discovery');
      const discoveryFilter = element('div', 'agy-discovery-search-wrap');
      discoveryFilter.hidden = true;
      const discoverySearchLabel = element('label', 'agy-sr-only', 'Search fetched models');
      discoverySearchLabel.htmlFor = 'agy-discovery-search';
      const discoverySearchIcon = element('span', 'agy-discovery-search-icon');
      discoverySearchIcon.setAttribute('aria-hidden', 'true');
      discoverySearchIcon.append(createNativeSvg(NATIVE_SEARCH_PATH, 14));
      const discoverySearch = element('input', 'no-focus-ring');
      discoverySearch.id = 'agy-discovery-search';
      discoverySearch.type = 'search';
      discoverySearch.autocomplete = 'off';
      discoverySearch.placeholder = 'Search by model ID or display name';
      const discoverySearchClear = element('button', 'agy-discovery-search-clear', '×');
      discoverySearchClear.type = 'button';
      discoverySearchClear.hidden = true;
      discoverySearchClear.setAttribute('aria-label', 'Clear model search');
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
        const endpoint = validUrl(apiUrl.value);
        const customHeaders = readJson(headers, 'Custom headers');
        if (workersConnection()) {
          if (
            !/^\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/v1(?:\/chat\/completions)?\/?$/i.test(
              new URL(endpoint).pathname,
            )
          )
            throw new Error('Replace ACCOUNT_ID in the Cloudflare API URL with your 32-character Account ID.');
          if (apiFormat.value !== 'openai')
            throw new Error('Cloudflare Workers AI requires the OpenAI compatible API format.');
          if (!hasWorkersAuthentication(customHeaders))
            throw new Error('Enter a Cloudflare Workers AI API token or authentication headers.');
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
                  maxConcurrency: readNumber(poolConcurrency, 'Account concurrency', 1),
                  cooldownMs: readNumber(poolCooldown, 'Account cooldown', 1),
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
          throw new Error('Enter an API key for this provider.');
        if (provider.value === 'google-cloudcode' && !readAccounts().some((account) => account.enabled !== false))
          throw new Error('Add and enable at least one Google account.');
        const maxRetries = readNumber(retries, 'Maximum retries');
        if (maxRetries != null && maxRetries > 5) throw new Error('Maximum retries cannot exceed 5.');
        const compactionThresholdPercent = readNumber(compactionThreshold, 'IDE compaction threshold', 10);
        if (compactionThresholdPercent != null && compactionThresholdPercent > 90)
          throw new Error('IDE compaction threshold cannot exceed 90%.');
        if (compactionThresholdPercent != null && !context.value.trim())
          throw new Error('Set the actual context window before configuring the IDE compaction threshold.');
        const customHeaders = readJson(headers, 'Custom headers');
        if (customHeaders && Object.values(customHeaders).some((value) => typeof value !== 'string'))
          throw new Error('Custom header values must be strings.');
        const backgroundGuardMaxTokensNum =
          apiFormat.value === 'openai-responses' && backgroundGuardEffort.value
            ? readNumber(backgroundGuardMaxTokens, 'Short text-only max tokens', 64)
            : undefined;
        if (backgroundGuardMaxTokensNum != null && backgroundGuardMaxTokensNum > 64_000)
          throw new Error('Short text-only max tokens cannot exceed 64000.');
        return { maxRetries, compactionThresholdPercent, customHeaders, backgroundGuardMaxTokensNum };
      }
      function modelConfig(id: string, title: string, localName?: string): CustomModelEntry {
        if (!id.trim() || /\s/.test(id.trim())) throw new Error('Enter a model ID without spaces.');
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
          name: localName || name.value.trim() || uniqueName(`models/${provider.value}/${id}`),
          provider: provider.value,
          apiUrl: apiUrl.value.trim(),
          apiKey: codexActive ? '' : keylessOpencode() ? 'none' : apiKey.value.trim() || 'none',
          ...(codexActive
            ? { authMode: 'codex-local' as const }
            : existing?.authMode === 'codex-local'
              ? { authMode: 'api-key' as const }
              : {}),
          externalModelName: id.trim(),
          displayName: title || id.trim(),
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
                  maxConcurrency: readNumber(poolConcurrency, 'Account concurrency', 1),
                  cooldownMs: readNumber(poolCooldown, 'Account cooldown', 1),
                }
              : undefined,
          supportsThinking: thinkingSupport.value === '' ? undefined : thinkingSupport.value === 'true',
          reasoningEffort: effort.value || undefined,
          supportedReasoningEfforts: readSupportedEfforts(),
          defaultReasoningEffort: defaultEffort.value || undefined,
          pricing: isExistingTarget(id) ? existing?.pricing : undefined,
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
          thinkingBudget: readNumber(thinking, 'Thinking budget'),
          maxOutputTokens: readNumber(maxOutput, 'Maximum output tokens', 1),
          contextWindow: readNumber(context, 'Context window', 1),
          timeout: readNumber(timeout, 'Timeout', 1),
          maxRetries,
          fallbackModels: fallbacks.value
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean),
          customHeaders,
          extraBody: readJson(extraBody, 'Additional request fields'),
          systemPrompt: systemPrompt.value.trim() || undefined,
          supportsVision: vision.value === '' ? undefined : vision.value === 'true',
          rawUrl: rawUrl.value === 'true',
          allowUnauthorized: codexActive ? false : tls.value === 'true',
          circuitBreaker:
            breakerEnabled.value || breakerThreshold.value || breakerCooldown.value
              ? {
                  enabled: breakerEnabled.value !== 'false',
                  failureThreshold: readNumber(breakerThreshold, 'Failure threshold', 1),
                  cooldownMs: readNumber(breakerCooldown, 'Cooldown', 1),
                }
              : undefined,
          ...(existing?.name && mode === 'edit'
            ? { originalName: existing.name }
            : existing?.name
              ? { copyFrom: existing.name }
              : {}),
        };
      }
      function selectedChoiceConfig(choice: ModelChoice, prior?: CustomModelEntry): CustomModelEntry {
        const localName = prior?.name || uniqueName(`models/${provider.value}/${choice.id}`);
        if (prior && mode === 'edit' && existing && prior.name === existing.name) {
          return modelConfig(choice.id, choice.displayName || choice.id, prior.name);
        }
        const conn = connection();
        delete conn.name;
        const base = prior ? stripTransientNativeFields(prior) : {};
        const formValues =
          mode === 'discover' ? modelConfig(choice.id, choice.displayName || choice.id, localName) : undefined;
        const config: CustomModelEntry = {
          ...base,
          ...conn,
          ...(formValues || {}),
          name: localName,
          provider: provider.value,
          apiUrl: apiUrl.value.trim(),
          apiKey: isCodexAuthSelected() ? '' : keylessOpencode() ? 'none' : apiKey.value.trim() || 'none',
          apiFormat: apiFormat.value,
          ...(isCodexAuthSelected() ? { authMode: 'codex-local' as const } : {}),
          externalModelName: choice.id.trim(),
          displayName: choice.displayName || choice.id.trim(),
          enabled: formValues ? formValues.enabled : prior ? prior.enabled !== false : true,
        };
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
      function formatChoiceSpecs(model: ModelChoice): string {
        const specs: string[] = [];
        const ctxLabel = formatCompactTokens(model.contextWindow);
        if (ctxLabel) specs.push(ctxLabel);
        if (model.supportsVision) specs.push('Vision');
        if (model.supportsThinking) specs.push('Thinking');
        return specs.join(' · ');
      }
      function syncDiscoveryVisibility(): void {
        const hasChoices = choices.length > 0;
        discoveryFilter.hidden = !hasChoices;
        discoveryPanel.hidden = !hasChoices || discoveryCollapsed;
        toggleDiscoveryBtn.hidden = !hasChoices || !discoveryCollapsed;
        toggleDiscoveryBtn.textContent = hasChoices ? `Show models (${choices.length})` : '';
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
          if (cue) cue.textContent = picked ? 'Selected' : 'Use';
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
        setStatus(status, `Selected ${trimmedId}. Review fields and choose Save model.`);
      }
      const discoveryPager = element('div', 'agy-discovery-pager');
      discoveryPager.hidden = true;
      const prevPageBtn = element(
        'button',
        'agy-btn agy-button agy-button-xs agy-btn-ghost agy-discovery-static-disabled',
        'Previous',
      );
      prevPageBtn.type = 'button';
      prevPageBtn.setAttribute('aria-label', 'Previous page');
      const pageInfo = element('span', 'agy-discovery-page-info');
      const nextPageBtn = element(
        'button',
        'agy-btn agy-button agy-button-xs agy-btn-ghost agy-discovery-static-disabled',
        'Next',
      );
      nextPageBtn.type = 'button';
      nextPageBtn.setAttribute('aria-label', 'Next page');
      discoveryPager.append(prevPageBtn, pageInfo, nextPageBtn);
      const addSelectedBtn = button(
        'Add selected',
        async () => {
          if (!selected.size) throw new Error('Select at least one model from the fetched list.');
          if (mode !== 'discover') validateModelFormInputs();
          let saved = 0;
          for (const choice of choices.filter((model) => selected.has(model.id))) {
            const prior = state.modelList.find(
              (model) =>
                model.provider === provider.value &&
                model.apiUrl === apiUrl.value.trim() &&
                model.externalModelName === choice.id,
            );
            const config = selectedChoiceConfig(choice, prior);
            requireSuccess(await storageAPI.saveCustomModel(config));
            saved++;
          }
          await modelsChanged();
          setStatus(status, `Saved ${saved} models.`);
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
        const summaryText = (): string => {
          if (!visible.length) return `0 of ${choices.length} models · ${selected.size} selected`;
          if (hasQuery) {
            return totalPages > 1
              ? `Showing ${start + 1}–${end} of ${visible.length} matching (${choices.length} total) · ${selected.size} selected`
              : `${visible.length} of ${choices.length} matching · ${selected.size} selected`;
          }
          return totalPages > 1
            ? `Showing ${start + 1}–${end} of ${choices.length} models · ${selected.size} selected`
            : `${visible.length} of ${choices.length} models · ${selected.size} selected`;
        };
        const toolbar = element('div', 'agy-discovery-toolbar');
        const count = element('span', 'agy-discovery-summary', summaryText());
        const selectVisibleBtn = element(
          'button',
          'agy-btn agy-button agy-button-xs agy-btn-ghost agy-discovery-static-disabled',
          hasQuery ? 'Select filtered' : 'Select all',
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
          'Clear selection',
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
          empty.append(element('p', '', 'No provider models match this search.'));
          if (hasQuery) {
            const clearSearchBtn = element('button', 'agy-btn agy-button agy-button-xs', 'Clear search');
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
            checkbox.setAttribute('aria-label', `Select ${trimmedId} for batch import`);
            checkbox.addEventListener('change', () => {
              if (checkbox.checked) selected.add(model.id);
              else selected.delete(model.id);
              count.textContent = summaryText();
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
            const specs = formatChoiceSpecs(model);
            if (specs) meta.append(element('span', 'agy-choice-specs', specs));
            meta.append(element('span', 'agy-choice-cue', isPicked ? 'Selected' : 'Use'));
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
        pageInfo.textContent = `Page ${currentPage} of ${totalPages}`;
        addSelectedBtn.classList.toggle('agy-btn-role-on', selected.size > 0);
      }
      const discoveryFoot = element('div', 'agy-discovery-foot');
      const discoveryFootActions = element('div', 'agy-discovery-foot-actions');
      discoveryFootActions.append(addSelectedBtn);
      discoveryFoot.append(discoveryPager, discoveryFootActions);
      discoveryPanel.append(discoveryHead, discoveryFilter, discovery, discoveryFoot);

      const testConnBtn = button(
        'Test connection',
        async () => {
          setStatus(status, 'Testing…');
          const result = requireSuccess(await storageAPI.testModelConnection(connection()));
          setStatus(status, result.message || 'Connection successful.');
        },
        status,
        false,
        'xs',
      );
      testConnBtn.classList.add('agy-btn-ghost');
      attachTooltip(testConnBtn, 'Verify endpoint auth and list models without incurring generation charges');

      const testGenModalBtn = button(
        'Test generation',
        async () => {
          setStatus(status, 'Sending a short generation test…');
          const result = requireSuccess(await storageAPI.testModelGeneration(connection()));
          setStatus(status, result.message || 'Generation succeeded.');
        },
        status,
        false,
        'xs',
      );
      testGenModalBtn.classList.add('agy-btn-ghost');
      attachTooltip(testGenModalBtn, 'Send one short prompt (may incur provider charges)');

      const testToolsModalBtn = button(
        'Test tools',
        async () => {
          setStatus(status, 'Testing tool calling…');
          const result = requireSuccess(await storageAPI.testModelTools(connection()));
          setStatus(status, result.message || 'Tool calling succeeded.');
        },
        status,
        false,
        'xs',
      );
      testToolsModalBtn.classList.add('agy-btn-ghost');
      testToolsModalBtn.append(element('span', 'agy-sr-only', ' (may incur charges)'));
      attachTooltip(testToolsModalBtn, 'Send a synthetic ping_check tool call round-trip (may incur provider charges)');

      const fetchModelsBtn = button(
        'Fetch provider models',
        async () => {
          const seq = ++fetchSeq;
          setStatus(status, 'Fetching models…');
          let result: DiscoveryResult;
          try {
            result = await storageAPI.discoverModels(connection());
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
              ? `Loaded ${choices.length} models. Click a row to fill Model ID, or check multiple and choose Add selected.`
              : 'This provider returned no models. You can enter a model ID manually.',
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
      const saveModelBtn = button(
        'Save model',
        async () => {
          requireSuccess(await storageAPI.saveCustomModel(modelConfig(modelId.value, displayName.value.trim())));
          await modelsChanged();
          close();
        },
        status,
        true,
      );
      footer.append(footerLeft, saveModelBtn);
      provider.addEventListener('change', () => {
        apiUrl.value = preset().defaultUrl;
        apiFormat.value = preset().apiFormat;
        if (provider.value === 'openai-codex') {
          authMode.value = 'codex-local';
        } else if (authMode.value === 'codex-local' && existing?.authMode !== 'codex-local') {
          authMode.value = 'api-key';
        }
        updateEffortOptions();
        apiKey.value = '';
        apiKey.placeholder = preset().keyRequired ? 'Enter provider API key' : 'Optional for local servers';
        updateWorkersHint();
        fetchSeq++;
        choices = [];
        selected.clear();
        discoverySearch.value = '';
        currentPage = 1;
        discoveryCollapsed = false;
        lastAutoDisplayName = '';
        lastAutoContext = '';
        lastAutoMaxOutput = '';
        showChoices();
        updateGoogleVisibility();
        syncBackgroundGuardFields();
        syncCodexAuthControls();
      });
    } catch (error) {
      setStatus(status, error instanceof Error ? error.message : 'Could not open model settings.', true);
    }
  }

  async function openImportExport(kind: 'import' | 'export'): Promise<void> {
    const { body, status } = openModal(state, kind === 'export' ? 'Export models' : 'Import models');
    body.append(
      element(
        'p',
        'agy-muted',
        kind === 'export'
          ? 'Credentials are removed from this export. Add API keys on the destination device.'
          : 'Paste a model configuration as JSON or an exported base64 string. Existing configurations are merged by name.',
      ),
    );
    const input = jsonField(body, 'Configuration', 'agy-config-json', undefined);
    input.rows = 14;
    if (kind === 'export') {
      input.readOnly = true;
      try {
        input.value = JSON.stringify(await ipcRenderer.invoke('storage:export-custom-models'), null, 2);
      } catch (error) {
        setStatus(status, String(error), true);
      }
      const actions = element('div', 'agy-actions');
      actions.append(
        button(
          'Select all',
          () => {
            input.focus();
            input.select();
          },
          status,
        ),
        button(
          'Copy JSON',
          async () => {
            await navigator.clipboard.writeText(input.value);
            setStatus(status, 'Configuration copied.');
          },
          status,
        ),
      );
      body.append(actions);
    } else {
      const file = field(body, 'Or choose a JSON file', 'agy-import-file', '', 'file');
      file.accept = '.json,application/json';
      file.addEventListener('change', async () => {
        try {
          const selected = file.files?.[0];
          if (!selected) return;
          if (selected.size > 2 * 1024 * 1024) throw new Error('Configuration files must be smaller than 2 MB.');
          input.value = await selected.text();
        } catch (error) {
          setStatus(status, String(error), true);
        }
      });
      body.append(
        button(
          'Import configuration',
          async () => {
            if (!input.value.trim()) throw new Error('Paste a configuration or choose a file first.');
            const result = requireSuccess(await ipcRenderer.invoke('storage:import-custom-models', input.value.trim()));
            await modelsChanged();
            setStatus(status, `Imported ${result.count ?? 0} models. Add any missing API keys before use.`);
          },
          status,
          true,
        ),
      );
    }
  }
  async function discoverLocal(): Promise<void> {
    const mainStatus = document.getElementById('agy-main-status');
    if (mainStatus) setStatus(mainStatus, 'Checking Ollama, LM Studio and llama.cpp on this computer…');
    try {
      const result = (await ipcRenderer.invoke('storage:discover-local')) as ActionResult & {
        servers?: { provider: string; apiUrl: string; models: ModelChoice[] }[];
      };
      requireSuccess(result);
      const servers = Array.isArray(result.servers) ? result.servers : [];
      if (!servers.length) {
        if (mainStatus?.isConnected) {
          setStatus(mainStatus, 'No local model servers were found. Start a server or add its URL manually.');
        }
        return;
      }
      if (mainStatus?.isConnected) setStatus(mainStatus, '');
      const { body, status } = openModal(state, 'Local model servers');
      if (!body.isConnected) return;
      setStatus(status, 'Choose a server to configure its models.');
      for (const server of servers) {
        const row = element('div', 'agy-row');
        row.append(
          element('span', '', `${server.provider} · ${server.models.length} models`),
          element('div', 'agy-muted', server.apiUrl),
          button(
            'Configure',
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
      const message = error instanceof Error ? error.message : String(error);
      if (mainStatus?.isConnected) setStatus(mainStatus, message, true);
    }
  }

  async function openDiagnostics(): Promise<void> {
    const { body, status, footer } = openModal(state, 'Proxy diagnostics', {
      subtitle: 'In-memory metrics for this process (last 200 requests; prompts and secrets are never recorded)',
      size: 'lg',
    });
    const summary = element('div');
    summary.id = 'agy-diagnostics-summary';
    const search = field(body, 'Filter by model or provider', 'agy-diagnostics-search');
    search.placeholder = 'Model or provider name';
    const recent = element('div');
    const list = element('div');
    list.id = 'agy-diagnostics-requests';
    const output = element('textarea', 'no-focus-ring');
    output.id = 'agy-diagnostics-export';
    output.readOnly = true;
    output.rows = 8;
    output.hidden = true;
    output.setAttribute('aria-label', 'Exported diagnostic metadata');
    let snapshot: DiagnosticsSnapshot | undefined;
    const token = (value: unknown) => (typeof value === 'number' ? value.toLocaleString() : 'unknown');
    const render = () => {
      if (!snapshot) return;
      const s = snapshot.summary;
      const statGrid = element('div', 'agy-stat-grid');
      const addStat = (label: string, val: string) => {
        const card = element('div', 'agy-stat-card');
        card.append(element('span', 'agy-stat-label', label), element('span', 'agy-stat-value', val));
        statGrid.append(card);
      };
      addStat('Completed', String(s.requests));
      addStat('Active', String(snapshot.active));
      addStat('Succeeded', String(s.succeeded));
      addStat('Failed', String(s.failed));
      summary.replaceChildren(
        statGrid,
        element(
          'p',
          'agy-muted agy-sr-only',
          `${s.requests} completed · ${snapshot.active} active · ${s.succeeded} succeeded · ${s.failed} failed · ${s.cancelled} cancelled`,
        ),
      );
      const cacheCreateSummary =
        (s.measuredCacheCreateRequests ?? 0) > 0 ? ` · ${token(s.cacheCreateTokens)} cache create` : '';
      const unknownCacheSummary = (s.cacheUnknownRequests ?? 0) > 0 ? ` (${s.cacheUnknownRequests} unknown cache)` : '';
      summary.append(
        element(
          'p',
          'agy-muted',
          s.measuredRequests
            ? `Tokens: ${token(s.measuredInputRequests ? s.inputTokens : undefined)} input · ${token(s.measuredOutputRequests ? s.outputTokens : undefined)} output · ${token(s.measuredCachedRequests ? s.cachedTokens : undefined)} cached${cacheCreateSummary}${unknownCacheSummary} (${s.measuredRequests}/${s.requests} measured)`
            : `Token usage: unknown${unknownCacheSummary}`,
        ),
      );
      const analyticsParts: string[] = [];
      if (typeof s.avgTtftMs === 'number') analyticsParts.push(`Avg TTFT ${s.avgTtftMs} ms`);
      if (typeof s.avgLatencyMs === 'number') analyticsParts.push(`Avg latency ${s.avgLatencyMs} ms`);
      if (typeof s.cacheHitRatePct === 'number') analyticsParts.push(`Cache hit ${s.cacheHitRatePct}%`);
      if (s.cancelled > 0) analyticsParts.push(`${s.cancelled} cancelled`);
      if (analyticsParts.length) {
        summary.append(element('p', 'agy-muted', analyticsParts.join(' · ')));
      }
      if (snapshot.orchestratorRoles) {
        const roles = snapshot.orchestratorRoles;
        const routeMode = roles.aicodeMendelActive ? 'AICode Mendel' : 'CCPA';
        const fetchConfigSeen = roles.aicodeFetchConfigSeen ? 'yes' : 'no';
        const seedDrift = roles.seedDrift ? 'detected' : 'none';
        const countsParts: string[] = [];
        if (typeof roles.orchestratorCount === 'number' || typeof roles.executorCount === 'number') {
          countsParts.push(`${roles.orchestratorCount ?? 0} orchestrators, ${roles.executorCount ?? 0} executors`);
        }
        if (roles.counters) {
          countsParts.push(
            `ccpa=${roles.counters.cloudCodeMerged}, aicode=${roles.counters.aicodeMerged}, synth=${roles.counters.synthesized}, drift=${roles.counters.seedDrift}, warn=${roles.counters.parseWarnings}`,
          );
        }
        const rolesSummary = element(
          'p',
          'agy-muted',
          `Orchestrator roles / Mendel: ${routeMode} · :fetchConfig seen: ${fetchConfigSeen} · seedDrift: ${seedDrift}${countsParts.length ? ` · ${countsParts.join(' · ')}` : ''}`,
        );
        rolesSummary.id = 'agy-diagnostics-roles';
        summary.append(rolesSummary);
      }
      recent.replaceChildren();
      if (snapshot.recentModels.length)
        recent.append(element('p', 'agy-muted', `Recent: ${snapshot.recentModels.join(' · ')}`));
      list.replaceChildren();
      const query = search.value.trim().toLowerCase();
      const rows = snapshot.requests.filter((r) => `${r.model} ${r.provider}`.toLowerCase().includes(query));
      if (!rows.length) list.append(element('p', 'agy-muted', 'No matching requests recorded.'));
      for (const r of rows) {
        const row = element('div', 'agy-row');
        row.style.flexDirection = 'column';
        row.style.alignItems = 'stretch';
        row.style.gap = '4px';
        const top = element('div', 'agy-toolbar');
        top.append(
          element('span', 'agy-row-name', `${r.model} · ${r.provider}`),
          element('span', 'agy-muted', `${r.outcome}${r.status ? ` (HTTP ${r.status})` : ''} · ${r.latencyMs} ms`),
        );
        row.append(top);
        const kindLabel =
          r.kind === 'tool-test'
            ? 'tool test'
            : r.kind === 'generation-test'
              ? 'generation test'
              : r.stream
                ? 'streaming'
                : 'request';
        const routeReason = typeof r.routeReason === 'string' ? r.routeReason.trim() : '';
        const routeMeta =
          r.fallbackUsed === true
            ? [routeReason && routeReason !== 'fallback' ? `Fallback (${routeReason})` : 'Fallback']
            : routeReason && routeReason !== r.kind
              ? [routeReason]
              : [];
        const metaParts = [
          new Date(r.timestamp).toLocaleTimeString(),
          ...(typeof r.ttftMs === 'number' ? [`TTFT ${r.ttftMs} ms`] : []),
          kindLabel,
          ...routeMeta,
        ];
        const cacheSegment =
          r.cacheUnknown === true && typeof r.cachedTokens !== 'number' ? 'Cache ?' : `${token(r.cachedTokens)} cached`;
        const cacheCreateSegment =
          typeof r.cacheCreateTokens === 'number' && r.cacheCreateTokens > 0
            ? ` · ${r.cacheCreateTokens.toLocaleString()} cache create`
            : '';
        row.append(
          element(
            'div',
            'agy-muted',
            `${metaParts.join(' · ')} · Tokens: ${token(r.inputTokens)} input · ${token(r.outputTokens)} output · ${cacheSegment}${cacheCreateSegment}`,
          ),
        );
        list.append(row);
      }
    };
    const refresh = async () => {
      snapshot = await ipcRenderer.invoke('storage:get-diagnostics');
      requireSuccess(snapshot);
      if (body.isConnected) render();
    };
    search.addEventListener('input', render);
    const leftActions = element('div', 'agy-actions');
    leftActions.append(
      button('Refresh diagnostics', refresh, status, false, 'xs'),
      button(
        'Export diagnostics',
        () => {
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
        'Reset circuit breakers',
        async () => {
          const result = (await ipcRenderer.invoke('storage:reset-circuits')) as ActionResult & { reset?: number };
          requireSuccess(result);
          setStatus(status, `Circuit breakers reset (${result.reset ?? 0} cleared).`);
        },
        status,
        false,
        'xs',
      ),
    );
    const clearBtn = button(
      'Clear diagnostic history',
      async () => {
        requireSuccess(await ipcRenderer.invoke('storage:clear-diagnostics'));
        output.value = '';
        output.hidden = true;
        await refresh();
      },
      status,
      false,
      'xs',
    );
    clearBtn.classList.add('agy-btn-ghost', 'agy-btn-danger');
    footer.append(leftActions, clearBtn);
    body.prepend(summary, recent);
    body.append(output, list);
    await refresh();
  }

  async function openGateway(): Promise<void> {
    const { body, status, footer } = openModal(state, 'Remote gateway', {
      subtitle: 'Connect to a proxy gateway to import model aliases and open its dashboard',
    });
    try {
      const saved = (await ipcRenderer.invoke('storage:get-gateway')) as GatewayConfig;
      if (!body.isConnected) return;
      const url = field(body, 'Gateway URL', 'agy-gateway-url', saved?.url || '', 'url');
      const token = field(body, 'Gateway token', 'agy-gateway-token', saved?.token || '', 'password');
      const dashboard = field(body, 'Dashboard URL (optional)', 'agy-dashboard-url', saved?.dashboardUrl || '', 'url');
      const config = (): GatewayConfig => ({
        url: validUrl(url.value),
        token: token.value.trim(),
        dashboardUrl: dashboard.value.trim() ? validUrl(dashboard.value) : '',
      });
      const save = async () => {
        requireSuccess(await ipcRenderer.invoke('storage:save-gateway', config()));
      };
      const left = element('div', 'agy-actions');
      left.append(
        button(
          'Test gateway',
          async () => {
            setStatus(status, 'Connecting…');
            const result = requireSuccess(await ipcRenderer.invoke('storage:test-gateway', config()));
            setStatus(status, result.message || 'Gateway reachable and authentication accepted.');
          },
          status,
          false,
          'xs',
        ),
        button(
          'Import model aliases',
          async () => {
            await save();
            const result = requireSuccess(await ipcRenderer.invoke('storage:import-gateway-models'));
            await modelsChanged();
            setStatus(status, `Imported ${result.count ?? 0} gateway models.`);
          },
          status,
          false,
          'xs',
        ),
        button(
          'Open dashboard',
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
          'Save connection',
          async () => {
            await save();
            setStatus(status, 'Gateway connection saved.');
          },
          status,
          true,
        ),
      );
    } catch (error) {
      setStatus(status, String(error), true);
    }
  }

  async function openOrchestratorRoles(): Promise<void> {
    const { body, status, footer } = openModal(state, 'Orchestrator roles', {
      subtitle: 'Merge rules, seed overrides, and live role preview across CCPA and AICode Mendel',
      size: 'lg',
    });
    try {
      let current = await storageAPI.getOrchestratorRolesConfig();
      const savedModels = await storageAPI.getCustomModels().catch(() => []);
      if (!body.isConnected) return;

      const routingTab = element('div');
      const overridesTab = element('div');
      const previewTab = element('div');
      const tabs = createSegmentedTabs(
        [
          { id: 'orch-routing', label: 'Routing', panel: routingTab },
          { id: 'orch-overrides', label: 'Overrides', panel: overridesTab },
          { id: 'orch-preview', label: 'Preview', panel: previewTab },
        ],
        'orch-routing',
      );
      body.append(tabs.nav, routingTab, overridesTab, previewTab);

      const policySection = createFormSection(routingTab, 'Merge policy');
      const grid = element('div', 'agy-grid');
      const fallbackSynthesis = selectField(
        grid,
        'Missing flag synthesis',
        'agy-orch-fallback',
        [
          ['auto', 'Auto synthesize (default)'],
          ['never', 'Never synthesize'],
        ],
        current.config.fallbackSynthesis,
      );
      const mode = selectField(
        grid,
        'Merge mode',
        'agy-orch-mode',
        [
          ['merge', 'Merge with native seeds (default)'],
          ['replace', 'Replace native seeds'],
        ],
        current.config.mode,
      );
      const customPlacement = selectField(
        grid,
        'Custom placement',
        'agy-orch-placement',
        [
          ['append', 'Append after native (default)'],
          ['prepend', 'Prepend before native'],
        ],
        current.config.customPlacement,
      );
      const filterByUpstreamCatalog = selectField(
        grid,
        'Catalog filtering',
        'agy-orch-filter',
        [
          ['true', 'Filter by upstream catalog (default)'],
          ['false', 'Keep all configured seeds'],
        ],
        String(current.config.filterByUpstreamCatalog),
      );
      policySection.append(grid);
      const roleIdMode = selectField(
        policySection,
        'Role ID matching',
        'agy-orch-role-id-mode',
        [
          ['exact', 'Exact placeholder IDs (default)'],
          ['group', 'Capability group IDs'],
          ['both', 'Both exact and group IDs'],
        ],
        current.config.roleIdMode,
      );
      attachFieldInfo(
        roleIdMode,
        'Use group or both when pairing Effort variants with separate Orchestrator and Executor roles',
      );

      const swarmSection = createFormSection(routingTab, 'Swarm defaults (opt-in)');
      swarmSection.append(
        element(
          'p',
          'agy-muted',
          'Orchestrator/Executor toggles govern native role pickers only and do not automatically assign /swarm workers.',
        ),
      );
      const swarmModelOptions: [string, string][] = [['', 'Inherit coordinator (off)']];
      const seenSwarmModelNames = new Set<string>(['']);
      for (const model of Array.isArray(savedModels) ? savedModels : []) {
        if (!model || model.enabled === false || typeof model.name !== 'string' || !model.name) continue;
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
        const fallbackOpt = element('option', '', `${modelName} (unavailable)`);
        fallbackOpt.value = modelName;
        selectEl.append(fallbackOpt);
      };
      const swarmDefaultWorkerModel = selectField(
        swarmSection,
        'Default Swarm worker model',
        'agy-orch-swarm-default-model',
        swarmModelOptions,
        current.config.swarmDefaultWorkerModel ?? '',
      );
      ensureSwarmOption(swarmDefaultWorkerModel, current.config.swarmDefaultWorkerModel ?? '');
      attachFieldInfo(
        swarmDefaultWorkerModel,
        'When set, omitted swarm{action:"add"} model arguments use this enabled custom model; explicit model selections are always preserved.',
      );
      const swarmSuggestedRow = element('label', 'agy-check-row');
      const includeCustomInSwarmSuggestedModels = element('input', 'no-focus-ring');
      includeCustomInSwarmSuggestedModels.type = 'checkbox';
      includeCustomInSwarmSuggestedModels.id = 'agy-orch-swarm-suggested';
      includeCustomInSwarmSuggestedModels.checked = current.config.includeCustomInSwarmSuggestedModels === true;
      swarmSuggestedRow.append(
        includeCustomInSwarmSuggestedModels,
        element('span', '', 'Include custom models in Swarm suggested list'),
      );
      swarmSection.append(swarmSuggestedRow);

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
        overridesTab,
        'Native seed overrides',
        'Enable override to replace built-in native seeds (leave empty for an empty list)',
      );
      const checksGrid = element('div', 'agy-grid');
      const orchSeedsRow = element('label', 'agy-check-row');
      const overrideOrchSeeds = element('input', 'no-focus-ring');
      overrideOrchSeeds.type = 'checkbox';
      overrideOrchSeeds.id = 'agy-orch-override-seeds-orch';
      overrideOrchSeeds.checked = current.config.nativeSeeds?.orchestrators !== undefined;
      orchSeedsRow.append(overrideOrchSeeds, element('span', '', 'Override orchestrator seeds'));
      const execSeedsRow = element('label', 'agy-check-row');
      const overrideExecSeeds = element('input', 'no-focus-ring');
      overrideExecSeeds.type = 'checkbox';
      overrideExecSeeds.id = 'agy-orch-override-seeds-exec';
      overrideExecSeeds.checked = current.config.nativeSeeds?.executors !== undefined;
      execSeedsRow.append(overrideExecSeeds, element('span', '', 'Override executor seeds'));
      checksGrid.append(orchSeedsRow, execSeedsRow);
      const seedsGrid = element('div', 'agy-grid');
      const seedsOrch = textAreaField(
        seedsGrid,
        'Orchestrator seeds',
        'agy-orch-seeds-orch',
        formatList(current.config.nativeSeeds?.orchestrators),
        'Comma or newline separated IDs',
      );
      const seedsExec = textAreaField(
        seedsGrid,
        'Executor seeds',
        'agy-orch-seeds-exec',
        formatList(current.config.nativeSeeds?.executors),
        'Comma or newline separated IDs',
      );
      seedsSection.append(checksGrid, seedsGrid);

      const pinSection = createFormSection(overridesTab, 'Pinned & excluded IDs');
      const pinGrid = element('div', 'agy-grid');
      const pinnedOrch = textAreaField(
        pinGrid,
        'Pinned orchestrators',
        'agy-orch-pinned-orch',
        formatList(current.config.pinned?.orchestrators),
        'Always before custom models',
      );
      const pinnedExec = textAreaField(
        pinGrid,
        'Pinned executors',
        'agy-orch-pinned-exec',
        formatList(current.config.pinned?.executors),
        'Always before custom models',
      );
      const excludeOrch = textAreaField(
        pinGrid,
        'Excluded orchestrators',
        'agy-orch-exclude-orch',
        formatList(current.config.exclude?.orchestrators),
        'Strip from orchestrators',
      );
      const excludeExec = textAreaField(
        pinGrid,
        'Excluded executors',
        'agy-orch-exclude-exec',
        formatList(current.config.exclude?.executors),
        'Strip from executors',
      );
      pinSection.append(pinGrid);

      const previewSection = createFormSection(previewTab, 'Effective JSON');
      const preview = element('pre', 'agy-code-preview');
      preview.id = 'agy-orch-preview';
      previewSection.append(preview);

      const syncFormFromPayload = (payload: OrchestratorRolesPayload) => {
        current = payload;
        fallbackSynthesis.value = payload.config.fallbackSynthesis;
        mode.value = payload.config.mode;
        customPlacement.value = payload.config.customPlacement;
        filterByUpstreamCatalog.value = String(payload.config.filterByUpstreamCatalog);
        roleIdMode.value = payload.config.roleIdMode;
        const nextSwarmDefault = payload.config.swarmDefaultWorkerModel ?? '';
        ensureSwarmOption(swarmDefaultWorkerModel, nextSwarmDefault);
        swarmDefaultWorkerModel.value = nextSwarmDefault;
        includeCustomInSwarmSuggestedModels.checked = payload.config.includeCustomInSwarmSuggestedModels === true;
        overrideOrchSeeds.checked = payload.config.nativeSeeds?.orchestrators !== undefined;
        overrideExecSeeds.checked = payload.config.nativeSeeds?.executors !== undefined;
        seedsOrch.value = formatList(payload.config.nativeSeeds?.orchestrators);
        seedsExec.value = formatList(payload.config.nativeSeeds?.executors);
        pinnedOrch.value = formatList(payload.config.pinned?.orchestrators);
        pinnedExec.value = formatList(payload.config.pinned?.executors);
        excludeOrch.value = formatList(payload.config.exclude?.orchestrators);
        excludeExec.value = formatList(payload.config.exclude?.executors);
        preview.textContent = JSON.stringify(
          { configSource: payload.configSource, effectiveRoles: payload.effectiveRoles },
          null,
          2,
        );
      };
      syncFormFromPayload(current);

      const buildConfig = (): OrchestratorRolesConfigEntry => {
        const pinnedO = parseList(pinnedOrch.value);
        const pinnedE = parseList(pinnedExec.value);
        const excludeO = parseList(excludeOrch.value);
        const excludeE = parseList(excludeExec.value);
        const seedsO = parseList(seedsOrch.value);
        const seedsE = parseList(seedsExec.value);
        const includeOrchSeeds = overrideOrchSeeds.checked || seedsO.length > 0;
        const includeExecSeeds = overrideExecSeeds.checked || seedsE.length > 0;
        const cfg: OrchestratorRolesConfigEntry = {
          schemaVersion: 1,
          fallbackSynthesis: fallbackSynthesis.value === 'never' ? 'never' : 'auto',
          mode: mode.value === 'replace' ? 'replace' : 'merge',
          customPlacement: customPlacement.value === 'prepend' ? 'prepend' : 'append',
          filterByUpstreamCatalog: filterByUpstreamCatalog.value !== 'false',
          roleIdMode: roleIdMode.value === 'group' || roleIdMode.value === 'both' ? roleIdMode.value : 'exact',
          ...(swarmDefaultWorkerModel.value.trim()
            ? { swarmDefaultWorkerModel: swarmDefaultWorkerModel.value.trim() }
            : {}),
          ...(includeCustomInSwarmSuggestedModels.checked ? { includeCustomInSwarmSuggestedModels: true } : {}),
        };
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

      const resetBtn = button(
        'Reset defaults',
        async () => {
          const reset = await storageAPI.resetOrchestratorRolesConfig();
          requireSuccess(reset);
          syncFormFromPayload(reset);
          setStatus(status, 'Orchestrator roles configuration reset to defaults.');
        },
        status,
        false,
        'xs',
      );
      resetBtn.classList.add('agy-btn-ghost');
      footer.append(
        resetBtn,
        button(
          'Save',
          async () => {
            const saved = await storageAPI.saveOrchestratorRolesConfig(buildConfig());
            requireSuccess(saved);
            syncFormFromPayload(saved);
            setStatus(status, 'Orchestrator roles configuration saved.');
          },
          status,
          true,
        ),
      );
    } catch (error) {
      setStatus(status, error instanceof Error ? error.message : String(error), true);
    }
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
