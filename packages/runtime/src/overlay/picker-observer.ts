/** Settings section mount, model picker search/reasoning-effort overlay, trigger badge sync, and MutationObserver. */
import {
  CustomModelEntry,
  NativeEffortStyle,
  PickerObserver,
  PreloadState,
  UpstreamUpdateResult,
  requireSuccess,
  storageAPI,
} from './types';
import {
  button,
  createCheckIcon,
  createChevronIcon,
  createCustomModelIconWrap,
  createInfoIcon,
  element,
  field,
  findRefreshButton,
  hasNativeAntigravityTheme,
  installStyles,
  isSettingsContent,
  mountCustomRowIcon,
  nativeSwitchRow,
  readPickerModelCache,
  readTextExcluding,
  readUiPrefs,
  reasoningOptions,
  renderReasoningLabel,
  rowOriginalText,
  sampleNativeMenuTokens,
  sampleNativeMutedEffortStyle,
  savedEffortLabel,
  statusNode,
  supportsReasoningEffort,
  syncConfigToolsVisibility,
  syncPickerCache,
  writePickerModelCache,
  writeUiPrefs,
} from './theme-and-dom';

export function createPickerObserver(state: PreloadState): PickerObserver {
  let fleetTimer: ReturnType<typeof setInterval> | undefined;

  function findSettingsMount(): HTMLElement | null {
    // Desktop settings are a modal over /c/...; older layouts use a settings route.
    // A chat span saying "MCP" is not evidence that the settings page is open.
    const settingsRoot = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[role="dialog"][aria-label="Settings"],.settings-modal-container,[data-testid="settings-view"],[data-testid="settings-panel"]',
      ),
    ).find(isSettingsContent);
    const settingsRoute =
      /^\/settings(?:\/|$)/i.test(window.location.pathname) || /^#\/?settings(?:\/|\?|$)/i.test(window.location.hash);
    const root = settingsRoot || (settingsRoute ? document.body : null);
    if (!root) return null;
    const headings = Array.from(root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,[role="heading"],div,span'));
    const heading = headings.find(
      (node) =>
        node.children.length === 0 &&
        /^(Models\s*(?:&|and)\s*Usage|Model Settings|MCP Servers|MCP)$/i.test(node.textContent?.trim() || '') &&
        isSettingsContent(node),
    );
    if (heading) {
      const section = heading.closest('section');
      if (section && root.contains(section)) return section;
      const panel = heading.closest('[role="tabpanel"]');
      if (panel && root.contains(panel)) return panel as HTMLElement;
      let content: HTMLElement = heading;
      while (content.parentElement && content.parentElement !== root) {
        if (content.parentElement.classList.contains('overflow-y-auto')) return content;
        content = content.parentElement;
      }
      const fallback = heading.parentElement?.parentElement || heading.parentElement;
      return fallback && root.contains(fallback) ? fallback : root;
    }
    const refresh = findRefreshButton(root);
    const legacy = refresh?.parentElement?.parentElement?.parentElement;
    if (
      legacy &&
      root.contains(legacy) &&
      isSettingsContent(legacy) &&
      /MCP|Model Context Protocol/i.test(legacy.textContent || '')
    )
      return legacy;
    return null;
  }
  function formatUpdateDate(iso: string | undefined): string {
    if (!iso) return '';
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return '';
    return parsed.toISOString().slice(0, 10);
  }
  function renderUpdateBanner(banner: HTMLElement, result: UpstreamUpdateResult): void {
    banner.replaceChildren();
    banner.dataset.state = result.upToDate ? 'current' : 'available';
    const summary = element('div', 'agy-update-summary');
    const dot = element('span', 'agy-update-dot');
    dot.setAttribute('aria-hidden', 'true');
    const textWrap = element('div');
    const repoRef = `${result.repo || 'Thanhh2615/CustGrav'}@${result.branch || 'main'}`;
    const shortSha = result.latestCommit || result.currentCommit || '';
    const dateLabel = formatUpdateDate(result.latestDate);
    const meta = [shortSha, dateLabel].filter(Boolean).join(' · ');
    if (result.upToDate) {
      textWrap.append(
        element('span', '', `Up to date with ${repoRef} (`),
        element('span', 'agy-update-sha', meta || shortSha),
        element('span', '', ')'),
      );
    } else {
      const headline = element('div');
      headline.append(element('span', '', `Update available on ${repoRef}`));
      textWrap.append(headline);
      const detail = element('div', 'agy-muted');
      detail.append(
        element('span', 'agy-update-sha', meta || shortSha),
        element('span', '', result.latestMessage ? ` — ${result.latestMessage}` : ''),
      );
      textWrap.append(detail);
    }
    summary.append(dot, textWrap);
    const linkActions = element('div', 'agy-actions');
    const mainStatus = document.getElementById('agy-main-status') || undefined;
    const compareUrl = result.compareUrl;
    if (!result.upToDate && compareUrl) {
      linkActions.append(
        button(
          'View changes',
          async () => {
            requireSuccess(await storageAPI.openUpstreamUrl(compareUrl));
          },
          mainStatus,
          false,
          'xs',
        ),
      );
    }
    const repoLink = result.repoUrl || 'https://github.com/Thanhh2615/CustGrav';
    linkActions.append(
      button(
        'Open repo',
        async () => {
          requireSuccess(await storageAPI.openUpstreamUrl(repoLink));
        },
        mainStatus,
        false,
        'xs',
      ),
    );
    banner.append(summary, linkActions);
  }
  function renderUpdateError(banner: HTMLElement, message: string): void {
    banner.replaceChildren();
    banner.dataset.state = 'error';
    const summary = element('div', 'agy-update-summary');
    const dot = element('span', 'agy-update-dot');
    dot.setAttribute('aria-hidden', 'true');
    summary.append(dot, element('span', '', message));
    banner.append(summary);
  }
  function injectCustomModelsSection(): void {
    const mount = findSettingsMount();
    const existing = document.getElementById('agy-custom-models-section');
    if (existing && mount && existing.parentElement === mount) return;
    existing?.remove();
    if (!mount) return;
    installStyles();
    const uiPrefs = readUiPrefs();
    const section = element('section');
    section.id = 'agy-custom-models-section';
    section.setAttribute('aria-label', 'Custom Models');
    section.dataset.configOpen = String(uiPrefs.showConfig);
    const header = element('div', 'agy-toolbar');
    const addModel = button('Add model', () => state.onOpenModelModal(), undefined, true);
    addModel.id = 'agy-add-model';
    header.append(element('h2', '', 'Custom Models'), addModel);
    const sectionHeader = element('div', 'agy-section-header');
    sectionHeader.append(
      header,
      element('p', 'agy-section-subtitle', 'Provider connections, local models, and remote gateways'),
    );

    const controlsCard = element('div', 'agy-card agy-controls-card');
    controlsCard.id = 'agy-controls-card';
    const configSwitch = nativeSwitchRow(
      'agy-toggle-config',
      'Configuration tools',
      'Show update check, discovery, import/export, and per-model utility controls',
      uiPrefs.showConfig,
      (next) => {
        const updated = { ...readUiPrefs(), showConfig: next };
        writeUiPrefs(updated);
        syncConfigToolsVisibility(section, next);
      },
    );
    const disabledSwitch = nativeSwitchRow(
      'agy-toggle-disabled',
      'Show disabled models',
      'Display disabled presets and inactive provider groups',
      uiPrefs.showDisabled,
      (next) => {
        const updated = { ...readUiPrefs(), showDisabled: next };
        writeUiPrefs(updated);
        void state.onRenderCustomModelsList();
      },
    );
    controlsCard.append(configSwitch.row, disabledSwitch.row);

    const updateBanner = element('div', 'agy-update-banner');
    updateBanner.id = 'agy-update-status';
    updateBanner.setAttribute('role', 'status');
    updateBanner.setAttribute('aria-live', 'polite');
    const checkUpdateBtn = button('Check update', async () => {
      const originalLabel = checkUpdateBtn.textContent || 'Check update';
      checkUpdateBtn.textContent = 'Checking…';
      try {
        const result = await storageAPI.checkUpstreamUpdate();
        requireSuccess(result);
        if (updateBanner.isConnected) renderUpdateBanner(updateBanner, result);
      } catch (error) {
        if (updateBanner.isConnected) {
          renderUpdateError(updateBanner, error instanceof Error ? error.message : 'Could not check upstream updates.');
        }
      } finally {
        if (checkUpdateBtn.isConnected) checkUpdateBtn.textContent = originalLabel;
      }
    });
    checkUpdateBtn.id = 'agy-check-update';
    const updateCard = element('div', 'agy-card agy-update-card');
    const updateRow = element('div', 'agy-row agy-update-row');
    const updateInfo = element('div', 'agy-row-info');
    const updateTitle = element('div', 'agy-row-title');
    updateTitle.append(element('span', 'agy-row-name', 'Antigravity Add Model'));
    updateInfo.append(updateTitle, element('div', 'agy-row-id', 'Upstream: Thanhh2615/CustGrav (main)'));
    const updateActions = element('div', 'agy-actions');
    updateActions.append(checkUpdateBtn);
    updateRow.append(updateInfo, updateActions);
    updateCard.append(updateRow, updateBanner);
    const actions = element('div', 'agy-actions agy-tools-bar');
    actions.append(
      button('Discover local', () => state.onDiscoverLocal(), undefined, false, 'xs'),
      button('Import', () => state.onOpenImportExport('import'), undefined, false, 'xs'),
      button('Export', () => state.onOpenImportExport('export'), undefined, false, 'xs'),
      button('Remote gateway', () => state.onOpenGateway(), undefined, false, 'xs'),
      button('Diagnostics', () => state.onOpenDiagnostics(), undefined, false, 'xs'),
    );
    const configPanel = element('div');
    configPanel.id = 'agy-config-tools-panel';
    configPanel.hidden = !uiPrefs.showConfig;
    configPanel.append(updateCard, actions);

    const search = field(section, 'Search models', 'agy-model-search', state.searchTerm, 'search');
    search.placeholder = 'Search by name, model ID or provider';
    search.addEventListener('input', () => {
      state.searchTerm = search.value.trim().toLowerCase();
      void state.onRenderCustomModelsList();
    });
    const content = element('div');
    content.id = 'agy-custom-models-content';
    const fleet = element('div', 'agy-fleet');
    fleet.id = 'agy-google-account-pool-section';
    fleet.setAttribute('aria-label', 'Google account fleet and quotas');
    fleet.hidden = true;
    const status = statusNode();
    status.id = 'agy-main-status';
    section.prepend(sectionHeader, controlsCard, configPanel);
    section.append(status, fleet, content);
    mount.append(section);
    void state.onRenderCustomModelsList();
  }
  let pickerSearch:
    | { menu: HTMLElement; update: () => void; refresh: () => Promise<void>; cleanup: () => void }
    | undefined;
  let pickerSessionSeq = 0;
  function pickerVisible(menu: HTMLElement): boolean {
    if (!menu.isConnected) return false;
    for (let node: HTMLElement | null = menu; node; node = node.parentElement) {
      if (node.hidden || node.getAttribute('aria-hidden') === 'true' || node.getAttribute('data-state') === 'closed')
        return false;
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  }
  function legacyModelSlug(model: Partial<CustomModelEntry>): string {
    return (
      'custom-' +
      String(model.externalModelName || model.name || '')
        .replace(/^models\//, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase()
    );
  }
  function rowLeafLabel(row: HTMLElement): string | null {
    const directElements = Array.from(row.children).filter(
      (child) =>
        !child.classList.contains('agy-custom-model-icon') &&
        !child.classList.contains('agy-reasoning-control') &&
        !child.classList.contains('agy-reasoning-panel'),
    );
    if (!directElements.length) {
      const label = rowOriginalText(row).trim();
      return label || null;
    }
    const leaves: string[] = [];
    const stack = [...directElements];
    while (stack.length) {
      const current = stack.pop();
      if (!current) continue;
      const childEls = Array.from(current.children).filter(
        (child) =>
          !child.classList.contains('agy-custom-model-icon') &&
          !child.classList.contains('agy-reasoning-control') &&
          !child.classList.contains('agy-reasoning-panel'),
      );
      if (childEls.length) {
        for (const child of childEls) stack.push(child);
      } else {
        const text = (current.textContent || '').trim();
        if (text) leaves.push(text);
      }
    }
    return leaves.length === 1 ? leaves[0] : null;
  }
  function rowNativeIdentifier(row: HTMLElement): string | null {
    for (const attr of ['data-model', 'data-model-id', 'data-catalog-id', 'data-item-id', 'data-value']) {
      const value = row.getAttribute(attr)?.trim();
      if (value) return value;
    }
    return null;
  }
  function isRowEligibleForReasoning(row: HTMLElement, menu: HTMLElement): boolean {
    if (row.closest('.agy-model-search-box, .agy-reasoning-control, .agy-reasoning-panel')) return false;
    if (row.parentElement?.closest('[role="menu"], [role="listbox"]') !== menu) return false;
    if (
      row.getAttribute('aria-disabled') === 'true' ||
      row.hasAttribute('disabled') ||
      (row as HTMLButtonElement).disabled ||
      row.getAttribute('data-disabled') === '' ||
      row.getAttribute('data-disabled') === 'true'
    ) {
      return false;
    }
    const hasPopup = row.getAttribute('aria-haspopup');
    if ((hasPopup && hasPopup !== 'false') || row.hasAttribute('aria-expanded')) return false;
    return !/^View\s+Usage/i.test(rowOriginalText(row).trim());
  }
  function buildUniqueCustomIdMap(enabledModels: CustomModelEntry[]): Map<string, CustomModelEntry> {
    const idCandidates = new Map<string, CustomModelEntry[]>();
    const addIdCandidate = (key: unknown, entry: CustomModelEntry) => {
      if (typeof key !== 'string' || !key.trim()) return;
      const trimmed = key.trim();
      const list = idCandidates.get(trimmed) || [];
      if (!list.includes(entry)) list.push(entry);
      idCandidates.set(trimmed, list);
    };
    for (const entry of enabledModels) {
      addIdCandidate(entry.name, entry);
      addIdCandidate(entry.nativeCatalogId, entry);
      addIdCandidate(entry.nativeModelId, entry);
      addIdCandidate(legacyModelSlug(entry), entry);
    }
    const uniqueById = new Map<string, CustomModelEntry>();
    for (const [id, list] of idCandidates) {
      if (list.length === 1) uniqueById.set(id, list[0]);
    }
    return uniqueById;
  }
  function parseNumberedDisambig(label: string, baseLabel: string, shortName: string): number | null {
    const prefix = `${baseLabel} (${shortName} #`;
    if (!label.startsWith(prefix) || !label.endsWith(')')) return null;
    const raw = label.slice(prefix.length, -1);
    if (!/^[1-9]\d*$/.test(raw)) return null;
    const index = Number(raw);
    return Number.isSafeInteger(index) && index >= 2 ? index : null;
  }
  function matchUniqueNumberedDisambig(label: string, enabledModels: CustomModelEntry[]): CustomModelEntry | undefined {
    if (!label || state.knownNativeLabels.has(label)) return undefined;
    let found: CustomModelEntry | undefined;
    for (const entry of enabledModels) {
      if (state.ambiguousCustomModels.has(entry.name)) continue;
      const baseLabel = String(entry.displayName || entry.name).trim();
      const shortName = String(entry.name).replace(/^models\//, '');
      const confirmed =
        (typeof entry.catalogDisplayName === 'string' && entry.catalogDisplayName.trim()) ||
        state.customCatalogLabels.get(entry.name);
      if (!confirmed || confirmed !== label) continue;
      if (parseNumberedDisambig(label, baseLabel, shortName) !== null) {
        if (found) return undefined;
        found = entry;
      }
    }
    return found;
  }
  function matchPickerRows(
    rows: HTMLElement[],
    enabledModels: CustomModelEntry[],
    menu: HTMLElement,
  ): Map<HTMLElement, CustomModelEntry> {
    const uniqueById = buildUniqueCustomIdMap(enabledModels);
    let learnedNativeLabel = false;
    let learnedCatalogLabel = false;
    const recordNativeLabel = (label: string | null | undefined) => {
      const clean = label?.trim();
      if (clean && !state.knownNativeLabels.has(clean)) {
        state.knownNativeLabels.add(clean);
        learnedNativeLabel = true;
      }
    };
    const recordCatalogLabel = (modelName: string, label: string) => {
      if (state.customCatalogLabels.get(modelName) !== label) {
        state.customCatalogLabels.set(modelName, label);
        learnedCatalogLabel = true;
      }
    };
    for (const row of rows) {
      if (row.closest('.agy-model-search-box, .agy-reasoning-control, .agy-reasoning-panel')) continue;
      if (row.parentElement?.closest('[role="menu"], [role="listbox"]') !== menu) continue;
      const effortGroup = row.querySelector<HTMLElement>('[data-testid="model-selector-effort-group"]');
      if (effortGroup) {
        recordNativeLabel(effortGroup.textContent);
        continue;
      }
      const hasPopup = row.getAttribute('aria-haspopup');
      if (hasPopup && hasPopup !== 'false') {
        const label = rowLeafLabel(row);
        if (label && !/^View\s+Usage/i.test(label)) recordNativeLabel(label);
      }
    }
    const baseLabelCounts = new Map<string, number>();
    const disambigCounts = new Map<string, number>();
    for (const entry of enabledModels) {
      const baseLabel = String(entry.displayName || entry.name).trim();
      if (baseLabel) baseLabelCounts.set(baseLabel, (baseLabelCounts.get(baseLabel) || 0) + 1);
      const disambig = `${baseLabel} (${String(entry.name).replace(/^models\//, '')})`;
      disambigCounts.set(disambig, (disambigCounts.get(disambig) || 0) + 1);
    }
    const candidates: [HTMLElement, CustomModelEntry][] = [];
    const rowCounts = new Map<string, number>();
    const matchedEntries = new Set<string>();
    const unlabeledRows: [HTMLElement, string][] = [];
    for (const row of rows) {
      if (!isRowEligibleForReasoning(row, menu)) continue;
      const nativeId = rowNativeIdentifier(row);
      if (nativeId) {
        const matched = uniqueById.get(nativeId);
        if (matched) {
          candidates.push([row, matched]);
          rowCounts.set(matched.name, (rowCounts.get(matched.name) || 0) + 1);
          matchedEntries.add(matched.name);
          state.ambiguousCustomModels.delete(matched.name);
          const leaf = rowLeafLabel(row);
          if (leaf) recordCatalogLabel(matched.name, leaf);
        } else {
          recordNativeLabel(rowLeafLabel(row));
        }
        continue;
      }
      const label = rowLeafLabel(row);
      if (label) unlabeledRows.push([row, label]);
    }
    const unlabeledLabelSet = new Set(unlabeledRows.map(([, label]) => label));
    const consumedRows = new Set<HTMLElement>();
    for (const entry of enabledModels) {
      if (matchedEntries.has(entry.name)) continue;
      const baseLabel = String(entry.displayName || entry.name).trim();
      const shortName = String(entry.name).replace(/^models\//, '');
      const disambig = `${baseLabel} (${shortName})`;
      if (disambigCounts.get(disambig) !== 1) continue;
      const confirmedLabel =
        (typeof entry.catalogDisplayName === 'string' && entry.catalogDisplayName.trim()) ||
        state.customCatalogLabels.get(entry.name) ||
        '';
      const numberedMatches: { row: HTMLElement; label: string; suffix: number }[] = [];
      for (const [row, label] of unlabeledRows) {
        if (consumedRows.has(row) || baseLabelCounts.has(label) || state.knownNativeLabels.has(label)) continue;
        const suffix = parseNumberedDisambig(label, baseLabel, shortName);
        if (suffix === null) continue;
        numberedMatches.push({ row, label, suffix });
      }
      if (!numberedMatches.length) continue;

      const confirmedItem = confirmedLabel
        ? numberedMatches.find((item) => item.label === confirmedLabel)
        : undefined;
      // When multiple #N candidates exist without native IDs or a confirmed catalog label
      // (for example native #3 alongside catalog-assigned #2), identity is ambiguous: fail closed.
      const singleUnambiguous =
        !confirmedItem &&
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
        if (!state.ambiguousCustomModels.has(entry.name)) {
          state.ambiguousCustomModels.add(entry.name);
          learnedCatalogLabel = true;
        }
        state.customCatalogLabels.delete(entry.name);
        if (baseLabel) recordNativeLabel(baseLabel);
        recordNativeLabel(disambig);
        continue;
      }

      state.ambiguousCustomModels.delete(entry.name);
      for (const item of numberedMatches) {
        consumedRows.add(item.row);
        if (item.row === winner.row) {
          candidates.push([item.row, entry]);
          rowCounts.set(entry.name, (rowCounts.get(entry.name) || 0) + 1);
          matchedEntries.add(entry.name);
        } else {
          recordNativeLabel(item.label);
        }
      }
      recordCatalogLabel(entry.name, winner.label);
      if (baseLabel) recordNativeLabel(baseLabel);
      recordNativeLabel(disambig);
    }
    const uniqueBaseByLabel = new Map<string, CustomModelEntry>();
    const uniqueDisambigByLabel = new Map<string, CustomModelEntry>();
    for (const entry of enabledModels) {
      if (matchedEntries.has(entry.name)) continue;
      const baseLabel = String(entry.displayName || entry.name).trim();
      const disambig = `${baseLabel} (${String(entry.name).replace(/^models\//, '')})`;
      const catalogLabel = state.customCatalogLabels.get(entry.name);
      if (
        disambigCounts.get(disambig) === 1 &&
        !baseLabelCounts.has(disambig) &&
        !state.knownNativeLabels.has(disambig) &&
        (!catalogLabel || catalogLabel === disambig)
      ) {
        uniqueDisambigByLabel.set(disambig, entry);
      }
      if (catalogLabel && catalogLabel !== baseLabel && !state.knownNativeLabels.has(catalogLabel)) {
        uniqueDisambigByLabel.set(catalogLabel, entry);
      } else if (baseLabel && baseLabelCounts.get(baseLabel) === 1 && (!catalogLabel || catalogLabel === baseLabel)) {
        uniqueBaseByLabel.set(baseLabel, entry);
      }
    }
    const pendingPlainRows: [HTMLElement, string][] = [];
    for (const [row, label] of unlabeledRows) {
      if (consumedRows.has(row) || state.knownNativeLabels.has(label)) continue;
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
      if (state.knownNativeLabels.has(label)) continue;
      const matched = uniqueBaseByLabel.get(label);
      if (!matched || matchedEntries.has(matched.name)) {
        if (matched) recordNativeLabel(label);
        continue;
      }
      candidates.push([row, matched]);
      rowCounts.set(matched.name, (rowCounts.get(matched.name) || 0) + 1);
    }
    if (learnedNativeLabel || learnedCatalogLabel) syncModelTriggerEffort(enabledModels);
    const result = new Map<HTMLElement, CustomModelEntry>();
    for (const [row, entry] of candidates) {
      if (rowCounts.get(entry.name) === 1 && supportsReasoningEffort(entry)) {
        result.set(row, entry);
      }
    }
    return result;
  }
  function checkModelPickerSearch(): void {
    if (pickerSearch) {
      if (pickerVisible(pickerSearch.menu)) {
        pickerSearch.update();
        return;
      }
      pickerSearch.cleanup();
      pickerSearch = undefined;
    }
    const menus = Array.from(document.querySelectorAll<HTMLElement>('[role="menu"], [role="listbox"]'));
    const menu = menus.find((candidate) => {
      if (
        !pickerVisible(candidate) ||
        candidate.closest('#agy-modal-overlay, #agy-custom-models-section') ||
        candidate.parentElement?.closest('[role="menu"], [role="listbox"]') ||
        candidate.matches('[data-radix-menu-sub-content], [data-radix-dropdown-menu-sub-content]')
      )
        return false;
      const trigger = document.getElementById(candidate.getAttribute('aria-labelledby') || '');
      if (trigger?.closest('[role="menuitem"], [role="menuitemradio"]')) return false;
      if (
        trigger?.matches('[data-testid="model-selector-trigger"][aria-expanded="true"]') &&
        candidate.id &&
        trigger.getAttribute('aria-controls') === candidate.id
      )
        return true;
      const leaves = Array.from(candidate.querySelectorAll<HTMLElement>('*')).filter((node) => !node.children.length);
      const labels = leaves.map((node) => node.textContent?.trim() || '').filter(Boolean);
      return labels.slice(0, 2).includes('Model') && labels.some((label) => /^View\s+Usage$/i.test(label));
    });
    if (!menu) return;
    installStyles();
    const sessionId = ++pickerSessionSeq;
    const box = element('div', 'agy-model-search-box');
    const input = element('input', 'agy-model-search-input no-focus-ring');
    input.type = 'search';
    input.placeholder = 'Search models…';
    input.setAttribute('aria-label', 'Search models');
    const empty = element('div', 'agy-model-no-results', 'No matching models');
    empty.hidden = true;
    box.append(input);
    const header = Array.from(menu.querySelectorAll<HTMLElement>('*')).find(
      (node) => !node.children.length && node.textContent?.trim() === 'Model',
    );
    (header || menu).insertAdjacentElement(header ? 'afterend' : 'afterbegin', box);
    box.after(empty);
    const displays = new Map<HTMLElement, { value: string; priority: string }>();
    const items = () =>
      Array.from(
        menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"], [role="option"], button'),
      ).filter(
        (node) =>
          !node.parentElement?.closest('[role="menuitem"], [role="menuitemradio"], [role="option"]') &&
          !node.closest(
            '.agy-model-search-box, .agy-reasoning-control, .agy-reasoning-panel, [data-testid="model-selector-view-usage"]',
          ) &&
          !/^View\s+Usage/i.test(rowOriginalText(node).trim()),
      );
    const restore = (node: HTMLElement) => {
      const old = displays.get(node);
      if (!old) return;
      if (old.value) node.style.setProperty('display', old.value, old.priority);
      else node.style.removeProperty('display');
      displays.delete(node);
    };
    const cachedModels = state.customModelsCache.models.length
      ? state.customModelsCache.models.filter((entry) => entry && entry.enabled !== false)
      : readPickerModelCache();
    let pickerModels: CustomModelEntry[] | null = cachedModels.length ? cachedModels : null;
    let activePanel: {
      row: HTMLElement;
      valueNode: HTMLElement;
      trigger: HTMLElement;
      panel: HTMLElement;
      modelName: string;
      returnFocusTarget: HTMLElement;
    } | null = null;
    let savingReasoning = false;
    let hoverCloseTimer: ReturnType<typeof setTimeout> | undefined;
    const rowDisposers = new Map<HTMLElement, () => void>();
    const setTriggerDisabled = (trigger: HTMLElement, disabled: boolean) => {
      if (trigger instanceof HTMLButtonElement) {
        trigger.disabled = disabled;
      } else if (disabled) {
        trigger.dataset.disabled = 'true';
      } else {
        delete trigger.dataset.disabled;
      }
    };
    const setTriggerExpanded = (trigger: HTMLElement, expanded: boolean) => {
      if (trigger instanceof HTMLButtonElement) {
        trigger.setAttribute('aria-expanded', String(expanded));
      } else if (expanded) {
        trigger.dataset.expanded = 'true';
      } else {
        delete trigger.dataset.expanded;
      }
    };
    const ensureBodyPanelZIndex = (panel: HTMLElement) => {
      let maxZ = 0;
      for (let node: HTMLElement | null = menu; node && node !== document.body; node = node.parentElement) {
        const z = Number(window.getComputedStyle(node).zIndex);
        if (Number.isFinite(z) && z > maxZ) maxZ = z;
      }
      if (maxZ >= 6000) panel.style.zIndex = String(maxZ + 1);
    };
    const cancelHoverClose = () => {
      if (hoverCloseTimer) {
        clearTimeout(hoverCloseTimer);
        hoverCloseTimer = undefined;
      }
    };
    const applyPanelTheme = (panel: HTMLElement, panelHeader: HTMLElement, optionButtons: HTMLButtonElement[]) => {
      if (hasNativeAntigravityTheme()) {
        // Real Antigravity already provides authoritative CSS custom properties
        // (--glass, --glass-border, --secondary-foreground, --foreground, --muted-foreground,
        // --font-weight-normal/medium) and .agy-overlay/.surface-glass/.agy-overlay-item rules.
        // Avoid inline color/fontWeight overrides that would freeze unselected colors or break :hover.
        return;
      }
      let current: HTMLElement | null = menu;
      while (current) {
        const bg = window.getComputedStyle(current).backgroundColor;
        if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') {
          panel.style.backgroundColor = bg;
          break;
        }
        current = current.parentElement;
      }
      const menuStyle = window.getComputedStyle(menu);
      const tokens = sampleNativeMenuTokens(menu, header);
      if (menuStyle.color) panel.style.color = menuStyle.color;
      panel.style.fontFamily = tokens.itemFontFamily || menuStyle.fontFamily || '';
      panel.style.fontSize = tokens.itemFontSize || '13px';
      if (tokens.itemLineHeight) panel.style.lineHeight = tokens.itemLineHeight;
      if (menuStyle.padding && menuStyle.padding !== '0px') {
        panel.style.padding = menuStyle.padding;
      }
      if (menuStyle.borderRadius && menuStyle.borderRadius !== '0px') {
        panel.style.borderRadius = menuStyle.borderRadius;
      }
      if (
        menuStyle.borderColor &&
        menuStyle.borderColor !== 'transparent' &&
        menuStyle.borderColor !== 'rgba(0, 0, 0, 0)'
      ) {
        panel.style.borderColor = menuStyle.borderColor;
      }
      if (menuStyle.boxShadow && menuStyle.boxShadow !== 'none') {
        panel.style.boxShadow = menuStyle.boxShadow;
      }
      if (tokens.headerFontSize) panelHeader.style.fontSize = tokens.headerFontSize;
      if (tokens.headerFontWeight) panelHeader.style.fontWeight = tokens.headerFontWeight;
      if (tokens.headerFontFamily) panelHeader.style.fontFamily = tokens.headerFontFamily;
      if (tokens.headerLineHeight) panelHeader.style.lineHeight = tokens.headerLineHeight;
      if (tokens.headerColor) panelHeader.style.color = tokens.headerColor;
      if (tokens.headerOpacity) panelHeader.style.opacity = tokens.headerOpacity;
      if (tokens.itemPaddingLeft) panelHeader.style.paddingLeft = tokens.itemPaddingLeft;
      if (tokens.itemPaddingRight) panelHeader.style.paddingRight = tokens.itemPaddingRight;
      for (const optionButton of optionButtons) {
        if (tokens.itemPaddingTop) optionButton.style.paddingTop = tokens.itemPaddingTop;
        if (tokens.itemPaddingRight) optionButton.style.paddingRight = tokens.itemPaddingRight;
        if (tokens.itemPaddingBottom) optionButton.style.paddingBottom = tokens.itemPaddingBottom;
        if (tokens.itemPaddingLeft) optionButton.style.paddingLeft = tokens.itemPaddingLeft;
        if (tokens.itemBorderRadius) optionButton.style.borderRadius = tokens.itemBorderRadius;
        if (tokens.itemLineHeight) optionButton.style.lineHeight = tokens.itemLineHeight;
        if (optionButton.getAttribute('aria-checked') === 'true') {
          if (tokens.selectedColor) optionButton.style.color = tokens.selectedColor;
        } else {
          if (tokens.itemColor) optionButton.style.color = tokens.itemColor;
          if (tokens.itemFontWeight) optionButton.style.fontWeight = tokens.itemFontWeight;
        }
      }
    };
    const positionReasoningPanel = (panel: HTMLElement, row: HTMLElement) => {
      const margin = 8;
      const gap = 0;
      const menuRect = menu.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const panelWidth = panelRect.width > 0 ? panelRect.width : 176;
      const panelHeight = panelRect.height > 0 ? panelRect.height : 240;
      const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1024;
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 768;
      const rightX = menuRect.right + gap;
      const leftX = menuRect.left - gap - panelWidth;
      let side: 'right' | 'left' = 'right';
      let left = rightX;
      if (rightX + panelWidth <= viewportWidth - margin) {
        side = 'right';
        left = rightX;
      } else if (leftX >= margin) {
        side = 'left';
        left = leftX;
      } else {
        side = viewportWidth - menuRect.right >= menuRect.left ? 'right' : 'left';
        left = Math.max(margin, Math.min(viewportWidth - margin - panelWidth, side === 'right' ? rightX : leftX));
      }
      const maxHeight = Math.max(120, viewportHeight - margin * 2);
      const effectiveHeight = Math.min(panelHeight, maxHeight);
      const top = Math.max(margin, Math.min(viewportHeight - margin - effectiveHeight, rowRect.top - 5));
      const nextLeft = `${Math.round(left)}px`;
      const nextTop = `${Math.round(top)}px`;
      const nextMaxHeight = `${Math.round(maxHeight)}px`;
      if (panel.dataset.side !== side) panel.dataset.side = side;
      if (panel.style.left !== nextLeft) panel.style.left = nextLeft;
      if (panel.style.top !== nextTop) panel.style.top = nextTop;
      if (panel.style.maxHeight !== nextMaxHeight) panel.style.maxHeight = nextMaxHeight;
    };
    const closeReasoningPanel = (restoreFocus = false) => {
      cancelHoverClose();
      if (!activePanel) return;
      const { row, trigger, panel, returnFocusTarget } = activePanel;
      activePanel = null;
      delete row.dataset.agyEffortOpen;
      const popoverPanel = panel as HTMLElement & { hidePopover?: () => void };
      if (typeof popoverPanel.hidePopover === 'function') {
        try {
          popoverPanel.hidePopover();
        } catch {
          // Ignore if popover was already closed or disconnected.
        }
      }
      panel.remove();
      setTriggerExpanded(trigger, false);
      if (restoreFocus && returnFocusTarget.isConnected) returnFocusTarget.focus({ preventScroll: true });
    };
    const scheduleHoverClose = (relatedTarget: EventTarget | null) => {
      cancelHoverClose();
      if (!activePanel || savingReasoning) return;
      const nextNode = relatedTarget instanceof Node ? relatedTarget : null;
      if (nextNode && (activePanel.panel.contains(nextNode) || activePanel.row.contains(nextNode))) return;
      hoverCloseTimer = setTimeout(() => {
        hoverCloseTimer = undefined;
        if (!activePanel || savingReasoning) return;
        if (document.activeElement && activePanel.panel.contains(document.activeElement)) return;
        closeReasoningPanel(false);
      }, 160);
    };
    const saveReasoningEffort = async (
      modelName: string,
      effortValue: string,
      row: HTMLElement,
      valueNode: HTMLElement,
      trigger: HTMLElement,
      panel: HTMLElement,
      errorNode: HTMLElement,
    ) => {
      if (savingReasoning) return;
      savingReasoning = true;
      const optionButtons = Array.from(panel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option'));
      for (const optionButton of optionButtons) optionButton.disabled = true;
      setTriggerDisabled(trigger, true);
      panel.setAttribute('aria-busy', 'true');
      errorNode.textContent = '';
      try {
        const model = pickerModels?.find((entry) => entry.name === modelName);
        if (!model) throw new Error('The selected model is unavailable');
        const nextEffort = effortValue || undefined;
        requireSuccess(await storageAPI.setReasoningEffort(model, nextEffort));
        const updated: CustomModelEntry = { ...model, reasoningEffort: nextEffort };
        const updateModel = (entry: CustomModelEntry) =>
          entry.name === modelName ? { ...entry, reasoningEffort: nextEffort } : entry;
        state.modelList = state.modelList.map(updateModel);
        pickerModels = pickerModels?.map(updateModel) ?? null;
        if (state.customModelsCache.models.length) {
          syncPickerCache(state, state.customModelsCache.models.map(updateModel));
        } else {
          writePickerModelCache(pickerModels || []);
          syncModelTriggerEffort(pickerModels || []);
        }
        if (sessionId !== pickerSessionSeq) void pickerSearch?.refresh();
        if (sessionId === pickerSessionSeq && pickerSearch?.menu === menu) {
          if (trigger.isConnected) renderReasoningLabel(valueNode, trigger, updated);
          closeReasoningPanel(false);
          if (pickerVisible(menu) && row.isConnected && pickerVisible(row)) {
            row.click();
          }
        }
      } catch (error) {
        const message =
          error instanceof Error && error.message.trim()
            ? error.message.trim()
            : 'Could not save thinking effort. Try again.';
        if (sessionId === pickerSessionSeq && errorNode.isConnected) {
          errorNode.textContent = message;
        }
        if (/changed|unavailable|not found|no longer exists|stale/i.test(message)) {
          state.customModelsCache.ts = 0;
          if (sessionId === pickerSessionSeq && pickerSearch?.menu === menu) {
            void pickerSearch.refresh();
          }
        }
      } finally {
        savingReasoning = false;
        if (panel.isConnected) {
          panel.removeAttribute('aria-busy');
          for (const optionButton of optionButtons) optionButton.disabled = false;
        }
        if (trigger.isConnected) setTriggerDisabled(trigger, false);
      }
    };
    const openReasoningPanel = (
      row: HTMLElement,
      valueNode: HTMLElement,
      trigger: HTMLElement,
      modelName: string,
      focusOption: boolean,
      returnFocusTarget: HTMLElement,
    ) => {
      cancelHoverClose();
      if (activePanel?.row === row) {
        activePanel.returnFocusTarget = returnFocusTarget;
        if (focusOption) {
          const currentButtons = Array.from(
            activePanel.panel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option'),
          );
          const target = currentButtons.find((btn) => btn.getAttribute('aria-checked') === 'true') || currentButtons[0];
          target?.focus({ preventScroll: true });
        }
        return;
      }
      closeReasoningPanel(false);
      const entry = pickerModels?.find((item) => item.name === modelName);
      if (!entry) return;
      const currentEffort = typeof entry.reasoningEffort === 'string' ? entry.reasoningEffort.trim() : '';
      const panel = element('div', 'agy-overlay surface-glass agy-reasoning-panel');
      panel.style.position = 'fixed';
      panel.setAttribute('role', 'menu');
      panel.setAttribute('aria-label', `Thinking effort for ${entry.displayName || entry.name}`);
      const popoverPanel = panel as HTMLElement & { showPopover?: () => void };
      const canUsePopover = typeof popoverPanel.showPopover === 'function';
      if (canUsePopover) {
        panel.setAttribute('popover', 'manual');
      }
      for (const evt of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
        panel.addEventListener(evt, (e) => e.stopPropagation());
      }
      panel.addEventListener('mouseenter', cancelHoverClose);
      panel.addEventListener('mouseleave', (e) => scheduleHoverClose(e.relatedTarget));
      const panelHeader = element('div', 'agy-reasoning-header');
      const headerTitle = element('span', '', 'Thinking effort');
      const tooltipId = `agy-reasoning-tooltip-${sessionId}`;
      const infoIcon = element('button', 'agy-reasoning-info no-focus-ring') as HTMLButtonElement;
      infoIcon.type = 'button';
      infoIcon.setAttribute('aria-label', 'About thinking effort');
      infoIcon.setAttribute('aria-expanded', 'false');
      infoIcon.setAttribute('aria-describedby', tooltipId);
      infoIcon.append(createInfoIcon(menu));
      const infoTooltip = element(
        'div',
        'agy-overlay surface-glass agy-reasoning-tooltip',
        'Higher thinking effort lets the model spend more time reasoning before responding. Higher levels may be slower and use more tokens.',
      );
      infoTooltip.id = tooltipId;
      infoTooltip.setAttribute('role', 'tooltip');
      infoTooltip.hidden = true;
      let tooltipPinned = false;
      const setTooltipVisible = (visible: boolean) => {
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
        if (tooltipPinned || (next && infoTooltip.contains(next))) return;
        setTooltipVisible(false);
      });
      infoIcon.addEventListener('focus', () => setTooltipVisible(true));
      infoIcon.addEventListener('blur', () => {
        if (!tooltipPinned) setTooltipVisible(false);
      });
      infoIcon.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        tooltipPinned = !tooltipPinned;
        setTooltipVisible(tooltipPinned);
      });
      infoTooltip.addEventListener('mouseleave', (e) => {
        const next = e.relatedTarget instanceof Node ? e.relatedTarget : null;
        if (tooltipPinned || (next && infoIcon.contains(next))) return;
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
      const optionsWrap = element('div', 'agy-reasoning-options');
      const errorNode = element('div', 'agy-reasoning-error');
      errorNode.setAttribute('role', 'status');
      errorNode.setAttribute('aria-live', 'polite');
      const optionButtons: HTMLButtonElement[] = [];
      for (const [value, caption] of reasoningOptions(entry)) {
        const isSelected = currentEffort === value;
        const optionButton = element('button', 'agy-overlay-item agy-reasoning-option no-focus-ring');
        optionButton.type = 'button';
        optionButton.setAttribute('role', 'menuitemradio');
        optionButton.dataset.effort = value;
        optionButton.setAttribute('aria-checked', String(isSelected));
        const optionLabel = value || entry.defaultReasoningEffort ? caption : 'Default';
        const labelSpan = element('span', 'agy-reasoning-option-label', optionLabel);
        const checkSpan = element('span', 'agy-reasoning-check');
        checkSpan.setAttribute('aria-hidden', 'true');
        checkSpan.dataset.selected = String(isSelected);
        if (isSelected) checkSpan.append(createCheckIcon(menu));
        optionButton.append(labelSpan, checkSpan);
        const activate = (e: Event) => {
          e.preventDefault();
          e.stopPropagation();
          void saveReasoningEffort(modelName, value, row, valueNode, trigger, panel, errorNode);
        };
        optionButton.addEventListener('click', activate);
        optionButton.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') activate(e);
        });
        optionButtons.push(optionButton);
        optionsWrap.append(optionButton);
      }
      panel.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' || e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          closeReasoningPanel(true);
          return;
        }
        if (
          (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') &&
          optionButtons.length
        ) {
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
          const currentIndex = optionButtons.indexOf(document.activeElement as HTMLButtonElement);
          const delta = e.key === 'ArrowDown' ? 1 : -1;
          const nextIndex = currentIndex < 0 ? 0 : (currentIndex + delta + optionButtons.length) % optionButtons.length;
          optionButtons[nextIndex]?.focus({ preventScroll: true });
        }
      });
      panel.append(panelHeader, optionsWrap, errorNode);
      if (canUsePopover) {
        menu.append(panel);
      } else {
        (document.body || menu).append(panel);
      }
      applyPanelTheme(panel, panelHeader, optionButtons);
      if (canUsePopover) {
        try {
          popoverPanel.showPopover!();
        } catch {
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
      if (focusOption) {
        const initialFocus =
          optionButtons.find((btn) => btn.getAttribute('aria-checked') === 'true') || optionButtons[0];
        initialFocus?.focus({ preventScroll: true });
      }
    };
    const toggleReasoningPanel = (
      row: HTMLElement,
      valueNode: HTMLElement,
      trigger: HTMLElement,
      modelName: string,
      returnFocusTarget: HTMLElement,
    ) => {
      if (activePanel?.row === row && activePanel.returnFocusTarget === returnFocusTarget) {
        closeReasoningPanel(true);
        return;
      }
      openReasoningPanel(row, valueNode, trigger, modelName, true, returnFocusTarget);
    };
    let nativeEffortStyle: NativeEffortStyle = sampleNativeMutedEffortStyle(menu);
    let sampledRowColGap: number | undefined;
    const applyEffortValueStyle = (valueNode: HTMLElement, row: HTMLElement) => {
      if (!hasNativeAntigravityTheme()) {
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
        if (valueNode.style.marginLeft !== nextMarginLeft) valueNode.style.marginLeft = nextMarginLeft;
      }
    };
    const accessoryDisposers = new Map<HTMLElement, () => void>();
    const pruneDetachedAccessories = () => {
      for (const [node, dispose] of accessoryDisposers) {
        if (!node.isConnected) {
          dispose();
          accessoryDisposers.delete(node);
        }
      }
    };
    const disposeRowAccessories = (row: HTMLElement) => {
      row.querySelectorAll<HTMLElement>(':scope > [data-agy-effort-accessory]').forEach((node) => {
        accessoryDisposers.get(node)?.();
        accessoryDisposers.delete(node);
      });
    };
    const syncSelectedAccessory = (row: HTMLElement): HTMLElement | null => {
      const accessory = row.querySelector<HTMLElement>(':scope > .ml-auto.shrink-0');
      const hasNativeCheck = !!accessory && !accessory.textContent?.trim() && !!accessory.querySelector('svg');
      if (hasNativeCheck && accessory) {
        accessory.setAttribute('data-agy-effort-accessory', '');
        row.dataset.agyEffortSelected = 'true';
        return accessory;
      }
      disposeRowAccessories(row);
      delete row.dataset.agyEffortSelected;
      return null;
    };
    const bindAccessoryToggle = (
      accessory: HTMLElement | null,
      row: HTMLElement,
      valueNode: HTMLElement,
      trigger: HTMLElement,
      modelName: string,
    ) => {
      if (!accessory || accessoryDisposers.has(accessory)) return;
      const onAccessoryClick = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (!savingReasoning) toggleReasoningPanel(row, valueNode, trigger, modelName, row);
      };
      const stopAccessoryPointer = (e: Event) => e.stopPropagation();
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
    const syncReasoningControls = () => {
      if (!pickerModels || !pickerVisible(menu)) return;
      pruneDetachedAccessories();
      if (!Object.keys(nativeEffortStyle).length) {
        nativeEffortStyle = sampleNativeMutedEffortStyle(menu);
      }
      const matched = matchPickerRows(items(), pickerModels, menu);
      for (const [row, dispose] of rowDisposers) {
        const entry = matched.get(row);
        if (
          entry &&
          row.querySelector(':scope > .agy-reasoning-control')?.getAttribute('data-model-name') === entry.name
        )
          continue;
        if (activePanel?.row === row) closeReasoningPanel();
        dispose();
        rowDisposers.delete(row);
      }
      for (const [row, entry] of matched) {
        if (row.getAttribute('data-agy-reasoning-row') !== '1') row.setAttribute('data-agy-reasoning-row', '1');
        const selectedAccessory = syncSelectedAccessory(row);
        const existingControl = row.querySelector<HTMLElement>(':scope > .agy-reasoning-control');
        if (existingControl && existingControl.dataset.modelName === entry.name) {
          const valueNode = existingControl.querySelector<HTMLElement>('.agy-reasoning-value');
          const trigger = existingControl.querySelector<HTMLElement>('.agy-reasoning-trigger');
          if (valueNode && trigger) {
            bindAccessoryToggle(selectedAccessory, row, valueNode, trigger, entry.name);
            if (!savingReasoning) {
              applyEffortValueStyle(valueNode, row);
              renderReasoningLabel(valueNode, trigger, entry);
            }
          }
          continue;
        }
        const control = element('span', 'agy-reasoning-control');
        control.dataset.modelName = entry.name;
        const valueNode = element('span', 'agy-reasoning-value');
        applyEffortValueStyle(valueNode, row);
        const insideNativeButton = row.tagName === 'BUTTON' || Boolean(row.closest('button'));
        const trigger = insideNativeButton
          ? element('span', 'agy-reasoning-trigger no-focus-ring')
          : element('button', 'agy-reasoning-trigger no-focus-ring');
        if (trigger instanceof HTMLButtonElement) {
          trigger.type = 'button';
          trigger.setAttribute('aria-haspopup', 'menu');
          trigger.setAttribute('aria-expanded', 'false');
        } else {
          // Never nest interactive role="button" / tabindex inside a native <button>;
          // mouse clicks still hit this trigger while the outer <button> owns keyboard focus (ArrowRight).
          trigger.setAttribute('aria-hidden', 'true');
        }
        renderReasoningLabel(valueNode, trigger, entry);
        trigger.append(createChevronIcon(menu));
        for (const evt of ['pointerdown', 'mousedown', 'mouseup']) {
          trigger.addEventListener(evt, (e) => e.stopPropagation());
        }
        trigger.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!savingReasoning) toggleReasoningPanel(row, valueNode, trigger, entry.name, trigger);
        });
        bindAccessoryToggle(selectedAccessory, row, valueNode, trigger, entry.name);
        trigger.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            if (!savingReasoning) toggleReasoningPanel(row, valueNode, trigger, entry.name, trigger);
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            e.stopPropagation();
            if (!savingReasoning) openReasoningPanel(row, valueNode, trigger, entry.name, true, trigger);
          } else if ((e.key === 'Escape' || e.key === 'ArrowLeft') && activePanel?.row === row) {
            e.preventDefault();
            e.stopPropagation();
            closeReasoningPanel(true);
          }
        });
        const disposeRowIcon = mountCustomRowIcon(row);
        const onRowMouseEnter = () => {
          cancelHoverClose();
          if (!savingReasoning) openReasoningPanel(row, valueNode, trigger, entry.name, false, row);
        };
        const onRowMouseLeave = (e: MouseEvent) => {
          if (!savingReasoning && activePanel?.row === row) scheduleHoverClose(e.relatedTarget);
        };
        const onRowKeyDown = (e: KeyboardEvent) => {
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
    const onMenuMouseOver = (e: MouseEvent) => {
      if (!activePanel || savingReasoning) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (!target || activePanel.panel.contains(target) || activePanel.row.contains(target)) return;
      const otherItem = target.closest('[role="menuitem"], [role="menuitemradio"], [role="option"]');
      if (otherItem && otherItem !== activePanel.row) closeReasoningPanel(false);
    };
    const onDocumentPointerDown = (e: Event) => {
      if (!activePanel || savingReasoning) return;
      const target = e.target instanceof Node ? e.target : null;
      if (target && (activePanel.panel.contains(target) || activePanel.row.contains(target))) return;
      closeReasoningPanel(false);
    };
    const onViewportChange = () => {
      if (!activePanel) return;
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
      const query = input.value.trim().toLowerCase();
      let matches = 0;
      for (const node of items()) {
        const matched = !query || rowOriginalText(node).toLowerCase().includes(query);
        if (matched) {
          if (displays.has(node)) restore(node);
          if (pickerVisible(node)) matches++;
        } else if (!displays.has(node)) {
          displays.set(node, {
            value: node.style.getPropertyValue('display'),
            priority: node.style.getPropertyPriority('display'),
          });
          node.style.setProperty('display', 'none', 'important');
        }
      }
      if (activePanel && (!activePanel.row.isConnected || !pickerVisible(activePanel.row))) {
        closeReasoningPanel(false);
      }
      const hidden = !query || matches > 0;
      if (empty.hidden !== hidden) empty.hidden = hidden;
      syncReasoningControls();
      if (activePanel) positionReasoningPanel(activePanel.panel, activePanel.row);
    };
    for (const event of ['pointerdown', 'mousedown', 'click']) box.addEventListener(event, (e) => e.stopPropagation());
    input.addEventListener('input', update);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !input.value) return;
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        input.value = '';
        update();
      } else if (event.key === 'Enter' || event.key === 'ArrowDown') {
        event.preventDefault();
        const first = items().find(
          (node) =>
            pickerVisible(node) &&
            node.getAttribute('aria-disabled') !== 'true' &&
            !(node as HTMLButtonElement).disabled,
        );
        if (event.key === 'Enter') first?.click();
        else first?.focus();
      }
    });
    const refresh = async () => {
      const models = await getCustomModelsForInjection();
      if (sessionId !== pickerSessionSeq || pickerSearch?.menu !== menu || !pickerVisible(menu)) return;
      pickerModels = models.filter((entry) => entry && entry.enabled !== false);
      syncReasoningControls();
    };
    let focusTimer: ReturnType<typeof setTimeout> | undefined;
    pickerSearch = {
      menu,
      update,
      refresh,
      cleanup: () => {
        pickerSessionSeq++;
        if (focusTimer) {
          clearTimeout(focusTimer);
          focusTimer = undefined;
        }
        closeReasoningPanel(false);
        menu.removeEventListener('mouseover', onMenuMouseOver);
        document.removeEventListener('pointerdown', onDocumentPointerDown);
        window.removeEventListener('resize', onViewportChange);
        window.removeEventListener('scroll', onViewportChange, true);
        for (const dispose of rowDisposers.values()) dispose();
        rowDisposers.clear();
        for (const dispose of accessoryDisposers.values()) dispose();
        accessoryDisposers.clear();
        for (const node of displays.keys()) restore(node);
        box.remove();
        empty.remove();
      },
    };
    // Mount reasoning controls synchronously from warm cache to eliminate visible pop-in flicker.
    if (pickerModels) syncReasoningControls();
    if (!state.customModelsCache.ts || Date.now() - state.customModelsCache.ts >= 30_000) {
      void refresh();
    }
    focusTimer = setTimeout(() => {
      focusTimer = undefined;
      if (
        box.isConnected &&
        pickerVisible(menu) &&
        !activePanel &&
        !document.activeElement?.closest('.agy-reasoning-control, .agy-reasoning-panel')
      ) {
        input.focus();
      }
    }, 0);
  }
  function buildUniqueCustomLabelMap(enabledModels: CustomModelEntry[]): Map<string, CustomModelEntry> {
    const baseLabelCounts = new Map<string, number>();
    const disambigCounts = new Map<string, number>();
    for (const entry of enabledModels) {
      const baseLabel = String(entry.displayName || entry.name).trim();
      if (baseLabel) baseLabelCounts.set(baseLabel, (baseLabelCounts.get(baseLabel) || 0) + 1);
      const disambig = `${baseLabel} (${String(entry.name).replace(/^models\//, '')})`;
      disambigCounts.set(disambig, (disambigCounts.get(disambig) || 0) + 1);
    }
    const uniqueByLabel = new Map<string, CustomModelEntry>();
    for (const entry of enabledModels) {
      if (state.ambiguousCustomModels.has(entry.name)) continue;
      const baseLabel = String(entry.displayName || entry.name).trim();
      const resolved =
        (typeof entry.catalogDisplayName === 'string' && entry.catalogDisplayName.trim()) ||
        state.customCatalogLabels.get(entry.name);
      if (
        baseLabel &&
        baseLabelCounts.get(baseLabel) === 1 &&
        !state.knownNativeLabels.has(baseLabel) &&
        (!resolved || resolved === baseLabel)
      ) {
        uniqueByLabel.set(baseLabel, entry);
      }
    }
    for (const entry of enabledModels) {
      if (state.ambiguousCustomModels.has(entry.name)) continue;
      const baseLabel = String(entry.displayName || entry.name).trim();
      const disambig = `${baseLabel} (${String(entry.name).replace(/^models\//, '')})`;
      const resolved =
        (typeof entry.catalogDisplayName === 'string' && entry.catalogDisplayName.trim()) ||
        state.customCatalogLabels.get(entry.name);
      if (
        disambigCounts.get(disambig) === 1 &&
        !baseLabelCounts.has(disambig) &&
        !state.knownNativeLabels.has(disambig) &&
        (!resolved || resolved === disambig)
      ) {
        uniqueByLabel.set(disambig, entry);
      }
      if (
        resolved &&
        resolved !== baseLabel &&
        !state.knownNativeLabels.has(resolved) &&
        !uniqueByLabel.has(resolved)
      ) {
        uniqueByLabel.set(resolved, entry);
      }
    }
    return uniqueByLabel;
  }
  function triggerOriginalText(node: Node): string {
    return readTextExcluding(node, (el) => el.classList.contains('agy-trigger-effort'));
  }
  function syncModelTriggerEffort(sourceModels?: CustomModelEntry[]): void {
    const triggers = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="model-selector-trigger"]'),
    ).filter((node) => !node.closest('#agy-modal-overlay, #agy-custom-models-section'));
    if (!triggers.length) return;
    const rawModels =
      sourceModels ?? (state.customModelsCache.models.length ? state.customModelsCache.models : readPickerModelCache());
    const enabledModels = rawModels.filter((entry) => entry && entry.enabled !== false);
    if (!enabledModels.length && !state.customModelsCache.ts && !sourceModels) return;
    const uniqueById = buildUniqueCustomIdMap(enabledModels);
    const uniqueByLabel = buildUniqueCustomLabelMap(enabledModels);
    for (const trigger of triggers) {
      const labelHost =
        trigger.querySelector<HTMLElement>(':scope > span.whitespace-nowrap') ||
        trigger.querySelector<HTMLElement>(
          ':scope > span:not([data-icon]):not(.google-symbols):not(.agy-custom-model-icon)',
        ) ||
        trigger.querySelector<HTMLElement>(':scope > span:not(.agy-custom-model-icon)') ||
        trigger;
      const existingEffort = trigger.querySelector<HTMLElement>('.agy-trigger-effort');
      const existingIcon = trigger.querySelector<HTMLElement>('.agy-trigger-icon');
      const hasNativeEffort = Array.from(labelHost.querySelectorAll<HTMLElement>('.opacity-70')).some(
        (el) => !el.classList.contains('agy-trigger-effort'),
      );
      if (hasNativeEffort) {
        existingEffort?.remove();
        existingIcon?.remove();
        continue;
      }
      const triggerNativeId = rowNativeIdentifier(trigger);
      const attrLabel = trigger.getAttribute('data-model-label')?.trim() || '';
      const textLabel = triggerOriginalText(labelHost).trim();
      let matched: CustomModelEntry | undefined;
      if (triggerNativeId) {
        matched = uniqueById.get(triggerNativeId);
      } else if (
        !(attrLabel && state.knownNativeLabels.has(attrLabel)) &&
        !(textLabel && state.knownNativeLabels.has(textLabel))
      ) {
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
      installStyles();
      const hasNativeLeadingIcon = Array.from(trigger.children).some(
        (child) =>
          child !== labelHost &&
          child !== existingIcon &&
          child.compareDocumentPosition(labelHost) === Node.DOCUMENT_POSITION_FOLLOWING &&
          Boolean(child.querySelector('svg') || child.tagName.toLowerCase() === 'svg'),
      );
      if (!hasNativeLeadingIcon && !existingIcon) {
        const iconWrap = createCustomModelIconWrap('agy-trigger-icon');
        if (labelHost !== trigger && labelHost.parentElement === trigger) {
          trigger.insertBefore(iconWrap, labelHost);
        } else {
          trigger.prepend(iconWrap);
        }
      }
      if (!supportsReasoningEffort(matched)) {
        existingEffort?.remove();
        continue;
      }
      const effortText = ` ${savedEffortLabel(matched)}`;
      const effortEl =
        existingEffort && existingEffort.parentElement === labelHost
          ? existingEffort
          : element('span', 'opacity-70 agy-trigger-effort');
      if (existingEffort && existingEffort !== effortEl) existingEffort.remove();
      if (effortEl.textContent !== effortText) effortEl.textContent = effortText;
      if (effortEl.parentElement !== labelHost) labelHost.append(effortEl);
    }
  }
  const IGNORED_MUTATION_SELECTOR =
    '[data-agy-powertools-root], .pt-tip-pop, [data-markdown-root], [data-testid="planner-response-text"], ' +
    '[contenteditable="true"], .agy-custom-model-icon, .agy-trigger-effort, .agy-reasoning-control, .agy-reasoning-panel, .agy-model-search-box, .agy-model-no-results';
  function mutationTargetElement(record: MutationRecord): HTMLElement | null {
    return record.target instanceof HTMLElement
      ? record.target
      : record.target instanceof Node
        ? record.target.parentElement
        : null;
  }
  function isOnlyTriggerEffortMutation(record: MutationRecord): boolean {
    if (record.type !== 'childList') return false;
    const added = Array.from(record.addedNodes);
    const removed = Array.from(record.removedNodes);
    if (!added.length && !removed.length) return false;
    return [...added, ...removed].every(
      (node) =>
        node instanceof HTMLElement &&
        (node.classList.contains('agy-trigger-effort') || node.classList.contains('agy-custom-model-icon')),
    );
  }
  function isIgnoredMutationRecord(record: MutationRecord): boolean {
    if (isOnlyTriggerEffortMutation(record)) return true;
    const target = mutationTargetElement(record);
    if (!target || target.closest(IGNORED_MUTATION_SELECTOR)) return true;
    if (record.type === 'childList') {
      const nodes = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
      if (
        nodes.length > 0 &&
        nodes.every((node) => node instanceof HTMLElement && Boolean(node.closest(IGNORED_MUTATION_SELECTOR)))
      ) {
        return true;
      }
    }
    return false;
  }
  function mutationTouchesTrigger(mutations: MutationRecord[]): boolean {
    for (const record of mutations) {
      const target = mutationTargetElement(record);
      if (target?.closest('[data-testid="model-selector-trigger"]')) return true;
      if (record.type === 'childList') {
        for (const node of Array.from(record.addedNodes)) {
          if (!(node instanceof HTMLElement) || node.classList.contains('agy-trigger-effort')) continue;
          if (
            node.matches('[data-testid="model-selector-trigger"]') ||
            node.querySelector('[data-testid="model-selector-trigger"]')
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }
  function mutationTouchesPicker(mutations: MutationRecord[]): boolean {
    const activeMenu = pickerSearch?.menu;
    for (const record of mutations) {
      const target = mutationTargetElement(record);
      if (activeMenu) {
        if (!activeMenu.isConnected) return true;
        if (target && (activeMenu.contains(target) || target.contains(activeMenu))) return true;
        if (record.type === 'childList') {
          for (const node of Array.from(record.removedNodes)) {
            if (node === activeMenu || (node instanceof HTMLElement && node.contains(activeMenu))) return true;
          }
        }
        continue;
      }
      if (target?.closest('[role="menu"], [role="listbox"]')) return true;
      if (record.type === 'attributes') {
        if (target?.matches('[role="menu"], [role="listbox"]')) return true;
        if (
          (record.attributeName === 'hidden' ||
            record.attributeName === 'aria-hidden' ||
            record.attributeName === 'data-state') &&
          target?.querySelector('[role="menu"], [role="listbox"]')
        ) {
          return true;
        }
      } else if (record.type === 'childList') {
        for (const node of Array.from(record.addedNodes)) {
          if (!(node instanceof HTMLElement)) continue;
          if (
            node.matches('[role="menu"], [role="listbox"]') ||
            node.querySelector('[role="menu"], [role="listbox"]')
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }
  function setupInjectionObserver(): void {
    injectCustomModelsSection();
    if (!document.body) return;
    syncModelTriggerEffort();
    if (!state.customModelsCache.ts && !document.getElementById('agy-custom-models-section')) {
      void getCustomModelsForInjection();
    }
    checkModelPickerSearch();
    let pending: ReturnType<typeof setTimeout> | undefined;
    let dirtyTrigger = false;
    let dirtyPicker = false;
    let pendingSectionCatchUp = false;
    let fleetRefreshDeferred = false;
    let fastSyncFrame: number | undefined;
    let fastSyncTimer: ReturnType<typeof setTimeout> | undefined;
    const observedStyleTargets = new Set<HTMLElement>();
    const scheduleSectionCheck = () => {
      if (document.hidden) {
        pendingSectionCatchUp = true;
        return;
      }
      if (pending) clearTimeout(pending);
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
    const styleObserver = new MutationObserver(() => {
      scheduleSectionCheck();
    });
    const syncSettingsStyleWatchers = () => {
      const section = document.getElementById('agy-custom-models-section');
      const dialog = section?.closest<HTMLElement>('[role="dialog"]');
      if (dialog && !observedStyleTargets.has(dialog)) {
        observedStyleTargets.add(dialog);
        styleObserver.observe(dialog, { attributes: true, attributeFilter: ['style'] });
      }
      for (const node of Array.from(observedStyleTargets)) {
        if (!node.isConnected) observedStyleTargets.delete(node);
      }
    };
    syncSettingsStyleWatchers();

    const flushFastSync = () => {
      fastSyncFrame = undefined;
      fastSyncTimer = undefined;
      if (document.hidden) return;
      const runTrigger = dirtyTrigger;
      const runPicker = dirtyPicker;
      dirtyTrigger = false;
      dirtyPicker = false;
      if (runTrigger) syncModelTriggerEffort();
      if (runPicker) checkModelPickerSearch();
    };
    const scheduleFastSync = (touchTrigger: boolean, touchPicker: boolean) => {
      if (touchTrigger) dirtyTrigger = true;
      if (touchPicker) dirtyPicker = true;
      if (
        (!dirtyTrigger && !dirtyPicker) ||
        document.hidden ||
        fastSyncFrame !== undefined ||
        fastSyncTimer !== undefined
      ) {
        return;
      }
      if (typeof window.requestAnimationFrame === 'function') {
        fastSyncFrame = window.requestAnimationFrame(() => flushFastSync());
      } else {
        fastSyncTimer = setTimeout(() => flushFastSync(), 16);
      }
    };

    fleetTimer = setInterval(() => {
      if (document.hidden) {
        fleetRefreshDeferred = true;
        return;
      }
      void state.onRefreshFleetQuotas();
    }, 30_000);

    const observer = new MutationObserver((mutations) => {
      const relevant = mutations.filter((record) => !isIgnoredMutationRecord(record));
      if (!relevant.length) return;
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
      attributeFilter: ['hidden', 'aria-hidden', 'data-state', 'data-model-label'],
    });
    const onVisibilityChange = () => {
      if (document.hidden) return;
      if (pendingSectionCatchUp) {
        pendingSectionCatchUp = false;
        injectCustomModelsSection();
        syncSettingsStyleWatchers();
      }
      if (dirtyTrigger || dirtyPicker) flushFastSync();
      if (fleetRefreshDeferred) {
        fleetRefreshDeferred = false;
        void state.onRefreshFleetQuotas();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener(
      'pagehide',
      () => {
        observer.disconnect();
        styleObserver.disconnect();
        observedStyleTargets.clear();
        document.removeEventListener('visibilitychange', onVisibilityChange);
        if (fastSyncFrame !== undefined && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(fastSyncFrame);
          fastSyncFrame = undefined;
        }
        if (fastSyncTimer !== undefined) {
          clearTimeout(fastSyncTimer);
          fastSyncTimer = undefined;
        }
        if (pending) clearTimeout(pending);
        if (fleetTimer) clearInterval(fleetTimer);
        pickerSearch?.cleanup();
        pickerSearch = undefined;
      },
      { once: true },
    );
  }

  // --- Cached Custom Models for Picker Observer -------------------------
  // Catalog injection happens authoritatively in src/proxy.ts; under Electron
  // contextIsolation: true the preload never monkey-patches window.fetch or XHR.

  async function getCustomModelsForInjection(): Promise<CustomModelEntry[]> {
    if (Date.now() - state.customModelsCache.ts < 30000) return state.customModelsCache.models;
    if (document.hidden && state.customModelsCache.models.length > 0) return state.customModelsCache.models;
    try {
      const models = await storageAPI.getCustomModels();
      syncPickerCache(state, models);
    } catch {
      /* ignore */
    }
    return state.customModelsCache.models;
  }

  return {
    findSettingsMount,
    injectCustomModelsSection,
    checkModelPickerSearch,
    syncModelTriggerEffort,
    setupInjectionObserver,
    getCustomModelsForInjection,
  };
}
