/** Settings model list, Add/Edit model modal, discovery, import/export, probes, diagnostics, and gateway modals. */
import { ipcRenderer } from 'electron';
import {
  ActionResult,
  CustomModelEntry,
  DiagnosticsSnapshot,
  GatewayConfig,
  GoogleAccountEntry,
  GoogleFleetPanel,
  ModelChoice,
  ModelManagerPanel,
  NORMAL_REASONING_EFFORTS,
  PreloadState,
  requireSuccess,
  storageAPI,
} from './types';
import {
  NATIVE_CHEVRON_RIGHT_PATH,
  button,
  captureScrollPosition,
  createNativeSvg,
  element,
  field,
  findRefreshButton,
  formatProviderDisplayName,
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
        actions.append(button('Discover models', () => openModelModal(first, 'discover'), groupStatus, false, 'xs'));
        const allEnabled = groupModels.every((model) => model.enabled !== false);
        actions.append(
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
          primaryActions.append(
            toggleEnabledBtn,
            button('Edit', () => openModelModal(model, 'edit'), rowStatus, false, 'xs'),
          );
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
          const testGenBtn = button('Test generation', () => openGenerationTest(model), rowStatus, false, 'xs');
          testGenBtn.classList.add('agy-btn-ghost');
          const testToolsBtn = button('Test tools', () => openToolTest(model), rowStatus, false, 'xs');
          testToolsBtn.classList.add('agy-btn-ghost');
          const dupBtn = button('Duplicate', () => openModelModal(model, 'duplicate'), rowStatus, false, 'xs');
          dupBtn.classList.add('agy-btn-ghost');
          const deleteBtn = button('Delete', () => openDeleteModelModal(model), rowStatus, false, 'xs');
          deleteBtn.classList.add('agy-btn-ghost', 'agy-btn-danger');
          const effortButtons =
            model.supportsThinking === false
              ? []
              : [
                  (() => {
                    const effortBtn = button(
                      'Effort variants',
                      () => {
                        const { body, status, close } = openModal(state, 'Create reasoning variants');
                        const resolvedFormat = resolveModelApiFormat(model);
                        const declaredOpenAi =
                          (resolvedFormat === 'openai' || resolvedFormat === 'openai-responses') &&
                          supportsReasoningEffort(model) &&
                          !!model.supportedReasoningEfforts?.length;
                        body.append(
                          element(
                            'p',
                            'agy-muted',
                            declaredOpenAi
                              ? 'Creates up to three copies using thinking levels declared for this model.'
                              : 'Creates three copies with low, medium and high reasoning effort. The provider must support reasoning. For Google and Anthropic formats the thinking budgets are 1,024 / 4,096 / 8,192 tokens; output limits increase if needed to fit the budget. Existing models and credentials are preserved.',
                          ),
                        );
                        body.append(
                          button(
                            declaredOpenAi ? 'Create variants' : 'Create three variants',
                            async () => {
                              requireSuccess(await ipcRenderer.invoke('storage:create-effort-variants', model.name));
                              close();
                              await modelsChanged();
                            },
                            status,
                            true,
                          ),
                        );
                      },
                      rowStatus,
                      false,
                      'xs',
                    );
                    effortBtn.classList.add('agy-btn-ghost');
                    return effortBtn;
                  })(),
                ];
          secondaryActions.append(testBtn, testGenBtn, testToolsBtn, dupBtn, ...effortButtons, deleteBtn);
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
    const { body, status, close } = openModal(
      state,
      mode === 'duplicate'
        ? 'Duplicate model'
        : mode === 'discover'
          ? 'Discover provider models'
          : existing
            ? 'Edit model'
            : 'Add custom model',
    );
    try {
      const presets = await storageAPI.getPresets();
      if (!body.isConnected) return;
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
      const stripTransientNativeFields = (entry: Partial<CustomModelEntry>): Record<string, unknown> => {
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
        return copy;
      };
      const provider = selectField(
        body,
        'Provider',
        'agy-provider',
        providers.map((preset) => [preset.id, preset.label]),
        existing?.provider || providers[0].id,
      );
      const preset = () => providers.find((value) => value.id === provider.value) || providers[0];
      const apiUrl = field(body, 'API URL', 'agy-api-url', existing?.apiUrl || preset().defaultUrl, 'url');
      const workersHint = element(
        'p',
        'agy-muted',
        'Cloudflare: replace ACCOUNT_ID in the API URL with your 32-character Account ID. Use the Workers AI API token template, or keep your existing authentication headers. Model discovery verifies catalog access; generation is not tested.',
      );
      body.append(workersHint);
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
      const apiKey = field(
        body,
        'API key',
        'agy-api-key',
        existing?.apiKey === 'none' ? '' : existing?.apiKey || '',
        'password',
      );
      apiKey.placeholder = preset().keyRequired ? 'Enter provider API key' : 'Optional for local servers';
      const opencodeAuth = selectField(
        body,
        'OpenCode authentication',
        'agy-opencode-auth',
        [
          ['auth', 'API key'],
          ['noAuth', 'Keyless request'],
        ],
        existing?.apiKey && existing.apiKey !== 'none' ? 'auth' : 'noAuth',
      );
      const opencodeHint = element(
        'p',
        'agy-muted',
        'OpenCode may restrict keyless free models to its own app. If the service rejects this client, add an API key or choose another model/provider.',
      );
      body.append(opencodeHint);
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
      const keylessOpencode = () => isOpencode() && opencodeAuth.value === 'noAuth';
      const updateOpencodeAuth = () => {
        opencodeAuth.closest('label')!.hidden = !isOpencode();
        opencodeHint.hidden = !isOpencode();
        apiKey.closest('label')!.hidden = provider.value === 'google-cloudcode' || keylessOpencode();
      };
      opencodeAuth.addEventListener('change', updateOpencodeAuth);
      apiUrl.addEventListener('input', updateOpencodeAuth);
      updateOpencodeAuth();
      const initialResolvedFormat = existing ? resolveModelApiFormat(existing, providers) : preset().apiFormat;
      const apiFormat = selectField(
        body,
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
      const grid = element('div', 'agy-grid');
      const modelId = field(grid, 'Provider model ID', 'agy-model-id', seedModel?.externalModelName || '');
      const displayName = field(
        grid,
        'Display name',
        'agy-display-name',
        mode === 'duplicate'
          ? `${existing?.displayName || existing?.externalModelName || ''} copy`
          : seedModel?.displayName || '',
      );
      body.append(grid);
      const name = field(
        body,
        'Configuration name (unique)',
        'agy-model-name',
        mode === 'duplicate' ? uniqueName(`${existing?.name}-copy`) : seedModel?.name || '',
      );
      name.placeholder = 'Generated from provider and model ID when left blank';
      const description = field(body, 'Description', 'agy-description', String(seedModel?.description || ''));
      const googleConfig = element('div');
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
        'Maximum requests per account',
        'agy-google-pool-concurrency',
        String(initialPool?.maxConcurrency || 2),
        'number',
      );
      const poolCooldown = field(
        poolGrid,
        'Account cooldown (milliseconds)',
        'agy-google-pool-cooldown',
        String(initialPool?.cooldownMs || 60000),
        'number',
      );
      const nativeFailover = selectField(
        poolGrid,
        'Native Google request fallback',
        'agy-google-native-failover',
        [
          ['false', 'Off'],
          ['true', 'Use this pool for matching native models'],
        ],
        String(initialPool?.nativeFailoverEnabled === true),
      );
      googleConfig.append(poolGrid);
      googleConfig.append(
        element(
          'p',
          'agy-muted',
          'Optional fallback uses this saved Google account pool only when a native request for the exact provider model fails. It does not change your signed-in IDE account.',
        ),
      );
      const readAccounts = createGoogleAccountPanel(
        state,
        googleConfig,
        Array.isArray(existing?.googleAccounts) ? (existing.googleAccounts as GoogleAccountEntry[]) : [],
        existing?.name,
      );
      const updateGoogleVisibility = () => {
        const isGoogle = provider.value === 'google-cloudcode';
        googleConfig.hidden = !isGoogle;
        updateOpencodeAuth();
        apiFormat.closest('label')!.hidden = isGoogle;
      };
      updateGoogleVisibility();
      body.append(googleConfig);
      const advanced = element('details');
      advanced.append(element('summary', '', 'Advanced settings'));
      const advancedGrid = element('div', 'agy-grid');
      const thinkingSupport = selectField(
        advancedGrid,
        'Reasoning / thinking',
        'agy-supports-thinking',
        [
          ['', 'Auto detect'],
          ['true', 'Supported'],
          ['false', 'Unsupported'],
        ],
        seedModel?.supportsThinking == null ? '' : String(seedModel.supportsThinking),
      );
      const effort = selectField(
        advancedGrid,
        'Reasoning effort',
        'agy-reasoning-effort',
        reasoningOptions(
          seedModel || { provider: provider.value, apiUrl: apiUrl.value.trim(), apiFormat: apiFormat.value },
          providers,
        ),
        String(seedModel?.reasoningEffort || ''),
      );
      const defaultEffort = selectField(
        advancedGrid,
        'Default reasoning effort',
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
      const supportedEffortsField = element('div', 'agy-effort-field');
      const supportedEffortsLabel = element('span', '', 'Supported reasoning efforts (optional)');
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
      supportedEffortsField.append(
        supportedEffortsLabel,
        supportedEffortsBox,
        element('p', 'agy-muted', 'Leave all unchecked to use provider defaults.'),
      );
      const isExistingTarget = (id: string): boolean =>
        !!seedModel &&
        provider.value === seedModel.provider &&
        apiUrl.value.trim() === seedModel.apiUrl &&
        apiFormat.value === resolveModelApiFormat(seedModel, providers) &&
        id.trim() === seedModel.externalModelName;
      const updateEffortOptions = (): void => {
        const declared = readSupportedEfforts();
        const currentTarget: Partial<CustomModelEntry> = {
          provider: provider.value,
          apiUrl: apiUrl.value.trim(),
          apiFormat: apiFormat.value,
          externalModelName: modelId.value.trim(),
          supportedReasoningEfforts: declared,
          defaultReasoningEffort: defaultEffort.value || undefined,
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
      for (const controlInput of [apiUrl, apiFormat, modelId, defaultEffort, ...supportedCheckboxes]) {
        controlInput.addEventListener('input', updateEffortOptions);
        controlInput.addEventListener('change', updateEffortOptions);
      }
      const thinking = field(
        advancedGrid,
        'Thinking budget (tokens)',
        'agy-thinking-budget',
        seedModel?.thinkingBudget != null ? String(seedModel.thinkingBudget) : '',
        'number',
      );
      const compactionEffort = selectField(
        advancedGrid,
        'Compaction reasoning effort',
        'agy-compaction-effort',
        ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'].map((value) => [
          value,
          value || 'Use normal model settings',
        ]),
        String(seedModel?.compactionReasoningEffort || ''),
      );
      advancedGrid.append(
        element(
          'p',
          'agy-muted',
          'Only recognized IDE continuation summaries use this effort. Choose low for faster summaries, or none if your model supports disabling reasoning. Normal chat keeps its settings.',
        ),
      );
      const maxOutput = field(
        advancedGrid,
        'Maximum output tokens',
        'agy-max-output',
        seedModel?.maxOutputTokens != null ? String(seedModel.maxOutputTokens) : '',
        'number',
      );
      const context = field(
        advancedGrid,
        'Context window (tokens)',
        'agy-context-window',
        seedModel?.contextWindow != null ? String(seedModel.contextWindow) : '',
        'number',
      );
      const compactionThreshold = field(
        advancedGrid,
        'IDE compaction threshold (%)',
        'agy-compaction-threshold',
        seedModel?.compactionThresholdPercent != null ? String(seedModel.compactionThresholdPercent) : '',
        'number',
      );
      compactionThreshold.min = '10';
      compactionThreshold.max = '90';
      compactionThreshold.placeholder = 'IDE default';
      advancedGrid.append(
        element(
          'p',
          'agy-muted',
          'Optional, 10–90% of the actual context window in new tokens since the previous checkpoint. Native counts may differ from provider totals. With many tools, start at 50%; higher values can trim older history before a full checkpoint. Leave blank for IDE defaults. The threshold is capped to reserve the model output limit plus 1,024 tokens. Set accurate context and output limits, then fully quit and reopen the IDE; the model cache may take an additional turn to refresh.',
        ),
      );
      advancedGrid.append(
        element(
          'p',
          'agy-muted',
          'IDE 2.5.5 needs at least 50,000 input tokens after those reserves. Its native picker may show a compatibility context, for example 90,000 for a real 85,000-token model. Your saved context and provider limit remain 85,000 in that example, and the custom checkpoint policy uses that real limit.',
        ),
      );
      const timeout = field(
        advancedGrid,
        'Request timeout (milliseconds)',
        'agy-timeout',
        seedModel?.timeout != null ? String(seedModel.timeout) : '',
        'number',
      );
      const retries = field(
        advancedGrid,
        'Maximum retries (0–5)',
        'agy-max-retries',
        seedModel?.maxRetries != null ? String(seedModel.maxRetries) : '',
        'number',
      );
      retries.max = '5';
      const vision = selectField(
        advancedGrid,
        'Image input',
        'agy-vision',
        [
          ['', 'Auto detect'],
          ['true', 'Supported'],
          ['false', 'Unsupported'],
        ],
        seedModel?.supportsVision == null ? '' : String(seedModel.supportsVision),
      );
      const rawUrl = selectField(
        advancedGrid,
        'Endpoint path',
        'agy-raw-url',
        [
          ['false', 'Normalize for provider'],
          ['true', 'Use exactly as entered'],
        ],
        String(existing?.rawUrl === true),
      );
      const tls = selectField(
        advancedGrid,
        'TLS certificates',
        'agy-tls',
        [
          ['false', 'Verify certificates'],
          ['true', 'Allow self-signed certificates'],
        ],
        String(existing?.allowUnauthorized === true),
      );
      const enabled = selectField(
        advancedGrid,
        'Model state',
        'agy-enabled',
        [
          ['true', 'Enabled'],
          ['false', 'Disabled'],
        ],
        String(seedModel?.enabled !== false),
      );
      const initialNativeRoles = Array.isArray(seedModel?.nativeRoles) ? seedModel.nativeRoles : [];
      const initialHasOrch = initialNativeRoles.includes('orchestrator');
      const initialHasExec = initialNativeRoles.includes('executor');
      const nativeRoles = selectField(
        advancedGrid,
        'Orchestrator / Executor dropdowns',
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
      advancedGrid.append(
        element(
          'p',
          'agy-muted',
          'Optional opt-in to advertise this model in the native Orchestrator Model and/or Executor Model dropdowns on CCPA-routed accounts. Accounts routed to AICode do not list custom models in those dropdowns.',
        ),
      );
      advanced.append(advancedGrid, supportedEffortsField);
      const fallbacks = field(
        advanced,
        'Fallback model configuration names (comma separated)',
        'agy-fallback-models',
        Array.isArray(seedModel?.fallbackModels) ? seedModel.fallbackModels.join(', ') : '',
      );
      const headers = jsonField(advanced, 'Custom headers (JSON)', 'agy-custom-headers', existing?.customHeaders);
      const extraBody = jsonField(advanced, 'Additional request fields (JSON)', 'agy-extra-body', seedModel?.extraBody);
      const systemPrompt = textAreaField(
        advanced,
        'System prompt (added after Antigravity’s own instructions)',
        'agy-system-prompt',
        seedModel?.systemPrompt,
        'For example: Always answer in Turkish.',
      );
      const breaker = seedModel?.circuitBreaker as
        | { enabled?: boolean; failureThreshold?: number; cooldownMs?: number }
        | undefined;
      const breakerGrid = element('div', 'agy-grid');
      const breakerEnabled = selectField(
        breakerGrid,
        'Circuit breaker',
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
        'Failures before cooldown',
        'agy-breaker-threshold',
        breaker?.failureThreshold != null ? String(breaker.failureThreshold) : '',
        'number',
      );
      const breakerCooldown = field(
        breakerGrid,
        'Cooldown (milliseconds)',
        'agy-breaker-cooldown',
        breaker?.cooldownMs != null ? String(breaker.cooldownMs) : '',
        'number',
      );
      advanced.append(breakerGrid);
      body.append(advanced);
      const discovery = element('div', 'agy-discovery');
      const discoveryFilter = element('div');
      discoveryFilter.hidden = true;
      const discoverySearch = field(discoveryFilter, 'Search provider models', 'agy-discovery-search', '', 'search');
      discoverySearch.placeholder = 'Filter by model name or ID';
      discoverySearch.addEventListener('input', () => showChoices());
      let choices: ModelChoice[] = [];
      const selected = new Set<string>();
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
        return {
          provider: provider.value,
          apiUrl: endpoint,
          apiKey: keylessOpencode() ? 'none' : apiKey.value.trim() || 'none',
          apiFormat: apiFormat.value,
          name: existing?.name,
          allowUnauthorized: tls.value === 'true',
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
        if (preset().keyRequired && !keylessOpencode() && !apiKey.value.trim() && !workersConnection())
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
        return { maxRetries, compactionThresholdPercent, customHeaders };
      }
      function modelConfig(id: string, title: string, localName?: string): CustomModelEntry {
        if (!id.trim() || /\s/.test(id.trim())) throw new Error('Enter a model ID without spaces.');
        const { maxRetries, compactionThresholdPercent, customHeaders } = validateModelFormInputs();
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
        return {
          ...preservedHidden,
          ...connection(),
          name: localName || name.value.trim() || uniqueName(`models/${provider.value}/${id}`),
          provider: provider.value,
          apiUrl: apiUrl.value.trim(),
          apiKey: keylessOpencode() ? 'none' : apiKey.value.trim() || 'none',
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
          allowUnauthorized: tls.value === 'true',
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
          apiKey: keylessOpencode() ? 'none' : apiKey.value.trim() || 'none',
          apiFormat: apiFormat.value,
          externalModelName: choice.id.trim(),
          displayName: choice.displayName || choice.id.trim(),
          enabled: formValues ? formValues.enabled : prior ? prior.enabled !== false : true,
        };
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
      function showChoices(): void {
        discovery.replaceChildren();
        discoveryFilter.hidden = !choices.length;
        if (!choices.length) return;
        const query = discoverySearch.value.trim().toLowerCase();
        const visible = choices.filter((model) =>
          `${model.displayName || ''} ${model.id}`.toLowerCase().includes(query),
        );
        const toolbar = element('div', 'agy-actions');
        const count = element(
          'span',
          'agy-muted',
          `${visible.length} of ${choices.length} models · ${selected.size} selected`,
        );
        toolbar.append(
          count,
          button(
            query ? 'Select filtered' : 'Select all',
            () => {
              for (const model of visible) selected.add(model.id);
              showChoices();
            },
            status,
          ),
          button(
            'Clear selection',
            () => {
              selected.clear();
              showChoices();
            },
            status,
          ),
        );
        discovery.append(toolbar);
        if (!visible.length) discovery.append(element('p', 'agy-muted', 'No provider models match this search.'));
        for (const model of visible) {
          const label = element('label', 'agy-choice');
          const checkbox = element('input', 'no-focus-ring');
          checkbox.type = 'checkbox';
          checkbox.checked = selected.has(model.id);
          checkbox.addEventListener('change', () => {
            if (checkbox.checked) selected.add(model.id);
            else selected.delete(model.id);
            count.textContent = `${visible.length} of ${choices.length} models · ${selected.size} selected`;
          });
          label.append(
            checkbox,
            element(
              'span',
              '',
              model.displayName && model.displayName !== model.id ? `${model.displayName} · ${model.id}` : model.id,
            ),
          );
          discovery.append(label);
        }
      }
      const actions = element('div', 'agy-actions');
      actions.append(
        button(
          'Test connection',
          async () => {
            setStatus(status, 'Testing…');
            const result = requireSuccess(await storageAPI.testModelConnection(connection()));
            setStatus(status, result.message || 'Connection successful.');
          },
          status,
        ),
        button(
          'Test generation (may incur charges)',
          async () => {
            setStatus(status, 'Sending a short generation test…');
            const result = requireSuccess(await storageAPI.testModelGeneration(connection()));
            setStatus(status, result.message || 'Generation succeeded.');
          },
          status,
        ),
        button(
          'Test tools (may incur charges)',
          async () => {
            setStatus(status, 'Testing tool calling…');
            const result = requireSuccess(await storageAPI.testModelTools(connection()));
            setStatus(status, result.message || 'Tool calling succeeded.');
          },
          status,
        ),
        button(
          'Fetch provider models',
          async () => {
            setStatus(status, 'Fetching models…');
            const result = await storageAPI.discoverModels(connection());
            requireSuccess(result);
            choices = result.models || [];
            discoverySearch.value = '';
            selected.clear();
            showChoices();
            setStatus(
              status,
              choices.length
                ? 'Select models below, then choose Add selected.'
                : 'This provider returned no models. You can enter a model ID manually.',
            );
          },
          status,
        ),
        button(
          'Save model',
          async () => {
            requireSuccess(await storageAPI.saveCustomModel(modelConfig(modelId.value, displayName.value.trim())));
            await modelsChanged();
            close();
          },
          status,
          true,
        ),
      );
      body.append(actions, discoveryFilter, discovery);
      body.append(
        button(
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
        ),
      );
      provider.addEventListener('change', () => {
        apiUrl.value = preset().defaultUrl;
        apiFormat.value = preset().apiFormat;
        updateEffortOptions();
        apiKey.value = '';
        apiKey.placeholder = preset().keyRequired ? 'Enter provider API key' : 'Optional for local servers';
        updateWorkersHint();
        choices = [];
        selected.clear();
        discoverySearch.value = '';
        showChoices();
        updateGoogleVisibility();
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
    const { body, status } = openModal(state, 'Local model servers');
    setStatus(status, 'Checking Ollama, LM Studio and llama.cpp on this computer…');
    try {
      const result = (await ipcRenderer.invoke('storage:discover-local')) as ActionResult & {
        servers?: { provider: string; apiUrl: string; models: ModelChoice[] }[];
      };
      requireSuccess(result);
      if (!body.isConnected) return;
      setStatus(
        status,
        result.servers?.length
          ? 'Choose a server to configure its models.'
          : 'No local model servers were found. Start a server or add its URL manually.',
      );
      for (const server of result.servers || []) {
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
      setStatus(status, String(error), true);
    }
  }
  function openGenerationTest(model: CustomModelEntry): void {
    const { body, status } = openModal(state, 'Test model generation');
    body.append(element('p', '', `Model: ${model.displayName || model.externalModelName || model.name}`));
    body.append(
      element(
        'p',
        'agy-muted',
        'Sends one “Reply with OK.” request with a 1024-token output limit using this model’s saved settings. Your provider may charge for the request. No conversation content is sent.',
      ),
    );
    body.append(
      button(
        'Run generation test',
        async () => {
          setStatus(status, 'Sending a short generation test…');
          const result = requireSuccess(await storageAPI.testModelGeneration(model));
          setStatus(status, result.message || 'Generation succeeded.');
        },
        status,
        true,
      ),
    );
  }
  function openToolTest(model: CustomModelEntry): void {
    const { body, status } = openModal(state, 'Test model tool calling');
    body.append(element('p', '', `Model: ${model.displayName || model.externalModelName || model.name}`));
    body.append(
      element(
        'p',
        'agy-muted',
        'Sends a synthetic, side-effect-free ping_check tool call and verifies a 2-turn tool-result round trip using this model’s saved settings. Your provider may charge for the request. No conversation content is sent.',
      ),
    );
    body.append(
      button(
        'Run tool test',
        async () => {
          setStatus(status, 'Testing tool calling…');
          const result = await storageAPI.testModelTools(model);
          requireSuccess(result);
          const latencySuffix = typeof result.latencyMs === 'number' ? `, ${result.latencyMs} ms` : '';
          const fallbackSummary = result.roundTripVerified
            ? `Tool calling verified (round-trip OK${latencySuffix}).`
            : `Tool calling succeeded${typeof result.latencyMs === 'number' ? ` (${result.latencyMs} ms)` : ''}.`;
          setStatus(status, result.message || fallbackSummary);
        },
        status,
        true,
      ),
    );
  }

  async function openDiagnostics(): Promise<void> {
    const { body, status } = openModal(state, 'Proxy diagnostics');
    body.append(
      element(
        'p',
        'agy-muted',
        'Measured requests from this proxy process only; restarting clears the history. Up to 200 completed requests are retained. Prompts, responses, URLs and credentials are not recorded. Gateway requests have separate history in its dashboard.',
      ),
    );
    const summary = element('div');
    summary.id = 'agy-diagnostics-summary';
    const search = field(body, 'Filter by model or provider', 'agy-diagnostics-search');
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
      summary.replaceChildren(
        element(
          'p',
          '',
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
            ? `Provider-reported tokens: ${token(s.measuredInputRequests ? s.inputTokens : undefined)} input · ${token(s.measuredOutputRequests ? s.outputTokens : undefined)} output · ${token(s.measuredCachedRequests ? s.cachedTokens : undefined)} cached${cacheCreateSummary}${unknownCacheSummary}. Usage received for ${s.measuredRequests} of ${s.requests} requests; totals exclude unknown usage.`
            : `Token usage: unknown. No provider-reported usage received yet.${unknownCacheSummary}`,
        ),
      );
      const analyticsParts: string[] = [];
      if (typeof s.avgTtftMs === 'number') analyticsParts.push(`Avg TTFT ${s.avgTtftMs} ms`);
      if (typeof s.avgLatencyMs === 'number') analyticsParts.push(`Avg latency ${s.avgLatencyMs} ms`);
      if (typeof s.cacheHitRatePct === 'number') analyticsParts.push(`Cache hit ${s.cacheHitRatePct}%`);
      if (analyticsParts.length) {
        summary.append(element('p', 'agy-muted', analyticsParts.join(' · ')));
      }
      recent.replaceChildren();
      if (snapshot.recentModels.length)
        recent.append(element('p', 'agy-muted', `Recently used: ${snapshot.recentModels.join(' · ')}`));
      list.replaceChildren();
      const query = search.value.trim().toLowerCase();
      const rows = snapshot.requests.filter((r) => `${r.model} ${r.provider}`.toLowerCase().includes(query));
      if (!rows.length) list.append(element('p', 'agy-muted', 'No matching requests recorded.'));
      for (const r of rows) {
        const row = element('div', 'agy-row');
        row.append(element('strong', '', `${r.model} · ${r.provider}`));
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
          `${r.outcome}${r.status ? ` (HTTP ${r.status})` : ''}`,
          `${r.latencyMs} ms`,
          ...(typeof r.ttftMs === 'number' ? [`TTFT ${r.ttftMs} ms`] : []),
          kindLabel,
          ...routeMeta,
        ];
        row.append(element('div', 'agy-muted', metaParts.join(' · ')));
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
            `Tokens: ${token(r.inputTokens)} input · ${token(r.outputTokens)} output · ${cacheSegment}${cacheCreateSegment}`,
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
    const actions = element('div', 'agy-actions');
    actions.append(
      button('Refresh diagnostics', refresh, status),
      button(
        'Export diagnostics',
        () => {
          output.value = JSON.stringify(snapshot, null, 2);
          output.hidden = false;
          output.focus();
          output.select();
        },
        status,
      ),
      button(
        'Reset circuit breakers',
        async () => {
          const result = (await ipcRenderer.invoke('storage:reset-circuits')) as ActionResult & { reset?: number };
          requireSuccess(result);
          setStatus(status, `Circuit breakers reset (${result.reset ?? 0} cleared).`);
        },
        status,
      ),
      button(
        'Clear diagnostic history',
        async () => {
          requireSuccess(await ipcRenderer.invoke('storage:clear-diagnostics'));
          output.value = '';
          output.hidden = true;
          await refresh();
        },
        status,
      ),
    );
    body.append(summary, recent, actions, output, list);
    await refresh();
  }

  async function openGateway(): Promise<void> {
    const { body, status } = openModal(state, 'Remote gateway');
    try {
      const saved = (await ipcRenderer.invoke('storage:get-gateway')) as GatewayConfig;
      if (!body.isConnected) return;
      body.append(
        element(
          'p',
          'agy-muted',
          'Connect to your proxy gateway to import its model aliases and open its management dashboard.',
        ),
      );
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
      const actions = element('div', 'agy-actions');
      actions.append(
        button(
          'Save connection',
          async () => {
            await save();
            setStatus(status, 'Gateway connection saved.');
          },
          status,
          true,
        ),
        button(
          'Test gateway',
          async () => {
            setStatus(status, 'Connecting…');
            const result = requireSuccess(await ipcRenderer.invoke('storage:test-gateway', config()));
            setStatus(status, result.message || 'Gateway reachable and authentication accepted.');
          },
          status,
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
        ),
        button(
          'Open dashboard',
          async () => {
            await save();
            requireSuccess(await ipcRenderer.invoke('storage:open-gateway-dashboard'));
          },
          status,
        ),
      );
      body.append(actions);
    } catch (error) {
      setStatus(status, String(error), true);
    }
  }

  return {
    modelsChanged,
    renderCustomModelsList,
    openModelModal,
    openImportExport,
    discoverLocal,
    openGenerationTest,
    openToolTest,
    openDiagnostics,
    openGateway,
  };
}
