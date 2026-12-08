/** Settings section mount, model picker search/reasoning-effort overlay, trigger badge sync, and MutationObserver. */
import {
  ApplyUpdateResult,
  CustomModelEntry,
  NativeEffortStyle,
  PickerObserver,
  PreloadState,
  RestartRuntimeResult,
  UpstreamUpdateResult,
  requireSuccess,
  storageAPI,
} from './types';
import {
  attachTooltip,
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
  isOwnedByMenu,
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
  sanitizeUpdateCommand,
  savedEffortLabel,
  setStatus,
  statusNode,
  supportsReasoningEffort,
  syncConfigToolsVisibility,
  syncPickerCache,
  writePickerModelCache,
  writeUiPrefs,
} from './theme-and-dom';

export function createPickerObserver(state: PreloadState): PickerObserver {
  let fleetTimer: ReturnType<typeof setInterval> | undefined;
  let autoUpdateTimer: ReturnType<typeof setTimeout> | undefined;
  let copyFeedbackTimer: ReturnType<typeof setTimeout> | undefined;
  let dismissedUpdateCommit: string | undefined;
  const AUTO_UPDATE_DELAY_MS = 2500;
  const AUTO_UPDATE_TTL_MS = 6 * 60 * 60 * 1000;
  const DEFAULT_UPDATE_CMD = 'git pull --ff-only && npm run build && custgrav up';

  function findSettingsRoot(): HTMLElement | null {
    // Desktop settings are a modal over /c/...; older layouts use a settings route.
    // A chat span saying "MCP" is not evidence that the settings page is open.
    const settingsRoot = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[role="dialog"][aria-label="Settings"],.settings-modal-container,[data-testid="settings-view"],[data-testid="settings-panel"]',
      ),
    ).find(isSettingsContent);
    const settingsRoute =
      /^\/settings(?:\/|$)/i.test(window.location.pathname) || /^#\/?settings(?:\/|\?|$)/i.test(window.location.hash);
    return settingsRoot || (settingsRoute ? document.body : null);
  }
  function findSettingsMount(): HTMLElement | null {
    const root = findSettingsRoot();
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
  async function copyTextToClipboard(text: string): Promise<boolean> {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        /* fall through to execCommand fallback */
      }
    }
    try {
      const area = element('textarea');
      area.value = text;
      area.setAttribute('readonly', 'true');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      const copied = typeof document.execCommand === 'function' ? Boolean(document.execCommand('copy')) : false;
      area.remove();
      return copied;
    } catch {
      return false;
    }
  }
  function formatUpdateDiffChip(result: UpstreamUpdateResult): string {
    const ver = result.currentVersion ? `v${result.currentVersion}` : '';
    const current = result.currentCommit || '';
    const latest = result.latestCommit || current;
    if (result.upToDate) {
      return [ver, latest].filter(Boolean).join(' · ') || 'current';
    }
    const shaRange = current && latest && current !== latest ? `${current} → ${latest}` : latest || current;
    return [ver, shaRange].filter(Boolean).join(' · ') || 'new';
  }
  function isCommitSkipped(result: UpstreamUpdateResult): boolean {
    if (result.upToDate) return false;
    const skipped = readUiPrefs().skippedCommit?.toLowerCase();
    const latest = typeof result.latestCommit === 'string' ? result.latestCommit.toLowerCase() : '';
    return Boolean(skipped && latest && latest.startsWith(skipped));
  }
  function dismissUpdateToast(commit?: string): void {
    if (commit) dismissedUpdateCommit = commit.toLowerCase();
    document.getElementById('agy-update-toast')?.remove();
  }
  function skipUpdateVersion(result: UpstreamUpdateResult, inlineBanner?: HTMLElement): void {
    const sha = (result.latestCommit || '').trim().slice(0, 7).toLowerCase();
    if (!sha) return;
    writeUiPrefs({ ...readUiPrefs(), skippedCommit: sha });
    dismissUpdateToast(sha);
    if (inlineBanner?.isConnected) renderUpdateBanner(inlineBanner, result);
  }
  function unskipUpdateVersion(result: UpstreamUpdateResult, inlineBanner?: HTMLElement): void {
    const prefs = readUiPrefs();
    delete prefs.skippedCommit;
    writeUiPrefs(prefs);
    dismissedUpdateCommit = undefined;
    if (inlineBanner?.isConnected) renderUpdateBanner(inlineBanner, result);
  }
  function buildManualCommandRow(command: string, reason: string | undefined, statusTarget?: HTMLElement): HTMLElement {
    const safeCommand = sanitizeUpdateCommand(command);
    const wrap = element('div');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.gap = '4px';
    if (reason) wrap.append(element('div', 'agy-muted', reason));
    const cmdBar = element('div', 'agy-update-cmd');
    cmdBar.append(element('code', '', safeCommand));
    const baseCopyLabel = 'Copy command';
    const copyBtn = button(
      baseCopyLabel,
      async () => {
        const copied = await copyTextToClipboard(safeCommand);
        if (!copied) {
          if (statusTarget)
            setStatus(statusTarget, 'Could not copy automatically. Copy the command above manually.', true);
          return;
        }
        copyBtn.textContent = 'Copied';
        if (statusTarget) setStatus(statusTarget, 'Update command copied to clipboard.');
        if (copyFeedbackTimer !== undefined) clearTimeout(copyFeedbackTimer);
        copyFeedbackTimer = setTimeout(() => {
          copyFeedbackTimer = undefined;
          if (copyBtn.isConnected) copyBtn.textContent = baseCopyLabel;
        }, 1500);
      },
      undefined,
      false,
      'xs',
    );
    copyBtn.classList.add('agy-btn-ghost');
    cmdBar.append(copyBtn);
    wrap.append(cmdBar);
    return wrap;
  }
  async function runApplyUpdateAction(
    triggerBtn: HTMLButtonElement,
    result: UpstreamUpdateResult,
    inlineBanner?: HTMLElement,
    onManualFallback?: (command: string, reason?: string) => void,
  ): Promise<void> {
    const mainStatus = document.getElementById('agy-main-status') || undefined;
    const fallbackCmd = result.updateCommand || DEFAULT_UPDATE_CMD;
    if (result.canAutoUpdate === false) {
      if (onManualFallback) {
        onManualFallback(fallbackCmd, result.autoUpdateReason);
      } else if (mainStatus) {
        setStatus(mainStatus, result.autoUpdateReason || `Run: ${fallbackCmd}`);
      }
      return;
    }
    const origLabel = triggerBtn.textContent || 'Update now';
    triggerBtn.textContent = 'Updating…';
    try {
      const outcome = (await storageAPI.applyUpstreamUpdate()) as ApplyUpdateResult;
      if (!outcome?.success) {
        const msg = outcome?.error || 'Could not apply update automatically.';
        const cmd = outcome?.updateCommand || fallbackCmd;
        if (onManualFallback) onManualFallback(cmd, msg);
        if (mainStatus) setStatus(mainStatus, msg, true);
        return;
      }
      dismissUpdateToast();
      if (outcome.mode === 'up-to-date') {
        const currentResult: UpstreamUpdateResult = {
          ...result,
          upToDate: true,
          currentCommit: outcome.toCommit || result.latestCommit,
          latestCommit: outcome.toCommit || result.latestCommit,
        };
        writeUiPrefs({ ...readUiPrefs(), lastUpdateResult: currentResult });
        if (inlineBanner?.isConnected) renderUpdateBanner(inlineBanner, currentResult);
      }
      if (mainStatus) setStatus(mainStatus, outcome.message || 'Update applied.');
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Update failed.';
      if (onManualFallback) onManualFallback(fallbackCmd, msg);
      if (mainStatus) setStatus(mainStatus, msg, true);
    } finally {
      if (triggerBtn.isConnected) triggerBtn.textContent = origLabel;
    }
  }
  function renderUpdateToast(result: UpstreamUpdateResult, inlineBanner?: HTMLElement): void {
    if (result.upToDate || isCommitSkipped(result)) {
      dismissUpdateToast();
      return;
    }
    const latestLower = typeof result.latestCommit === 'string' ? result.latestCommit.toLowerCase() : '';
    if (latestLower && dismissedUpdateCommit === latestLower) return;
    document.getElementById('agy-update-toast')?.remove();
    installStyles();
    const toast = element('aside');
    toast.id = 'agy-update-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.setAttribute('aria-label', 'CustGrav update available');
    toast.dataset.entering = 'true';

    const head = element('div', 'agy-toast-head');
    const title = element('div', 'agy-toast-title');
    const dot = element('span', 'agy-update-dot');
    dot.setAttribute('aria-hidden', 'true');
    dot.style.background = 'var(--primary,#2f71e3)';
    title.append(
      dot,
      element('span', '', 'CustGrav update'),
      element('span', 'agy-update-sha', formatUpdateDiffChip(result)),
    );
    const closeBtn = element('button', 'agy-toast-close') as HTMLButtonElement;
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Dismiss update notice');
    closeBtn.addEventListener('click', () => dismissUpdateToast(result.latestCommit));
    head.append(title, closeBtn);

    const body = element('div', 'agy-toast-body');
    const msg = element('p', 'agy-toast-msg', result.latestMessage || 'New commit available on main');
    const dateLabel = formatUpdateDate(result.latestDate);
    const metaItems = [
      typeof result.aheadBy === 'number' && result.aheadBy > 0
        ? `+${result.aheadBy} commit${result.aheadBy === 1 ? '' : 's'}`
        : '',
      dateLabel,
      `${result.repo || 'Thanhh2615/CustGrav'}@${result.branch || 'main'}`,
    ].filter(Boolean);
    body.append(msg);
    if (metaItems.length) body.append(element('div', 'agy-muted', metaItems.join(' · ')));
    const manualSlot = element('div');
    manualSlot.hidden = true;
    body.append(manualSlot);

    const foot = element('div', 'agy-toast-foot');
    const skipBtn = button('Skip version', () => skipUpdateVersion(result, inlineBanner), undefined, false, 'xs');
    skipBtn.classList.add('agy-btn-link');

    const rightGroup = element('div', 'agy-update-foot-group');
    const notesUrl =
      result.compareUrl || result.commitUrl || result.repoUrl || 'https://github.com/Thanhh2615/CustGrav';
    const notesBtn = button(
      'Release notes',
      async () => {
        requireSuccess(await storageAPI.openUpstreamUrl(notesUrl));
      },
      undefined,
      false,
      'xs',
    );
    const updateNowBtn = button(
      'Update now',
      async () => {
        await runApplyUpdateAction(updateNowBtn, result, inlineBanner, (cmd, reason) => {
          manualSlot.replaceChildren(buildManualCommandRow(cmd, reason));
          manualSlot.hidden = false;
        });
      },
      undefined,
      false,
      'xs',
    );
    updateNowBtn.classList.add('agy-btn-contrast');
    if (result.canAutoUpdate === false && result.autoUpdateReason) {
      attachTooltip(updateNowBtn, `${result.autoUpdateReason} Click to copy manual command`);
    } else {
      attachTooltip(updateNowBtn, 'Pull fast-forward, rebuild, and apply the latest CustGrav commit');
    }
    rightGroup.append(notesBtn, updateNowBtn);
    foot.append(skipBtn, rightGroup);
    toast.append(head, body, foot);
    document.body.append(toast);
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        if (toast.isConnected) delete toast.dataset.entering;
      });
    } else {
      delete toast.dataset.entering;
    }
  }
  function renderUpdateBanner(banner: HTMLElement, result: UpstreamUpdateResult): void {
    if (result.currentVersion) {
      const titleHost = banner
        .closest('.agy-update-card')
        ?.querySelector<HTMLElement>('.agy-update-row .agy-row-title');
      if (titleHost) {
        let verTag = titleHost.querySelector<HTMLElement>('#agy-update-current-version');
        if (!verTag) {
          verTag = element('span', 'agy-update-sha', `v${result.currentVersion}`);
          verTag.id = 'agy-update-current-version';
          titleHost.append(verTag);
        } else {
          verTag.textContent = `v${result.currentVersion}`;
        }
      }
    }
    banner.replaceChildren();
    const skipped = isCommitSkipped(result);
    banner.dataset.state = result.upToDate ? 'current' : skipped ? 'skipped' : 'available';
    const body = element('div', 'agy-update-body');
    const head = element('div', 'agy-update-head');
    const summary = element('div', 'agy-update-summary');
    const dot = element('span', 'agy-update-dot');
    dot.setAttribute('aria-hidden', 'true');
    const statusLabel = result.upToDate ? 'Up to date' : skipped ? 'Update skipped' : 'Update available';
    summary.append(
      dot,
      element('span', 'agy-update-label', statusLabel),
      element('span', 'agy-update-sha', formatUpdateDiffChip(result)),
    );
    const repoRef = `${result.repo || 'Thanhh2615/CustGrav'}@${result.branch || 'main'}`;
    const dateLabel = formatUpdateDate(result.latestDate);
    const rightMeta = [
      !result.upToDate && typeof result.aheadBy === 'number' && result.aheadBy > 0
        ? `+${result.aheadBy} commit${result.aheadBy === 1 ? '' : 's'}`
        : '',
      dateLabel,
      repoRef,
    ]
      .filter(Boolean)
      .join(' · ');
    head.append(summary, element('span', 'agy-muted', rightMeta));
    body.append(head);

    const hasInlineNotes = Boolean(result.latestNotes || (Array.isArray(result.commits) && result.commits.length > 0));
    const notesDrawer = element('div', 'agy-update-notes');
    notesDrawer.hidden = true;
    const manualSlot = element('div');
    manualSlot.hidden = true;

    if (!result.upToDate) {
      if (result.latestMessage) {
        body.append(element('p', 'agy-update-msg', result.latestMessage));
      }
      if (hasInlineNotes) {
        if (typeof result.latestNotes === 'string' && result.latestNotes.trim()) {
          notesDrawer.append(element('div', 'agy-muted agy-update-notes-body', result.latestNotes));
        }
        if (Array.isArray(result.commits) && result.commits.length > 0) {
          for (const commit of result.commits) {
            if (!commit || typeof commit.sha !== 'string' || typeof commit.message !== 'string') continue;
            const row = element('div', 'agy-update-commit');
            row.append(element('span', 'agy-update-commit-sha', commit.sha), element('span', '', commit.message));
            notesDrawer.append(row);
          }
        }
        body.append(notesDrawer);
      }
      body.append(manualSlot);
    }

    const mainStatus = document.getElementById('agy-main-status') || undefined;
    const foot = element('div', 'agy-update-foot');
    const leftGroup = element('div', 'agy-update-foot-group');
    const rightGroup = element('div', 'agy-update-foot-group');
    const compareUrl = result.compareUrl;
    const repoLink = result.repoUrl || 'https://github.com/Thanhh2615/CustGrav';

    if (result.upToDate) {
      leftGroup.append(element('span', 'agy-muted', result.latestMessage || `Synced with ${repoRef}`));
      rightGroup.append(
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
    } else {
      const skipBtn = button(
        skipped ? 'Unskip' : 'Skip version',
        () => (skipped ? unskipUpdateVersion(result, banner) : skipUpdateVersion(result, banner)),
        undefined,
        false,
        'xs',
      );
      skipBtn.classList.add('agy-btn-link');
      leftGroup.append(skipBtn);

      if (hasInlineNotes) {
        const notesToggle = button(
          'Release notes',
          () => {
            notesDrawer.hidden = !notesDrawer.hidden;
            notesToggle.setAttribute('aria-expanded', String(!notesDrawer.hidden));
          },
          undefined,
          false,
          'xs',
        );
        notesToggle.classList.add('agy-btn-link');
        notesToggle.setAttribute('aria-expanded', 'false');
        leftGroup.append(notesToggle);
      } else if (result.commitUrl) {
        const notesLink = button(
          'Release notes',
          async () => {
            requireSuccess(await storageAPI.openUpstreamUrl(result.commitUrl || repoLink));
          },
          mainStatus,
          false,
          'xs',
        );
        notesLink.classList.add('agy-btn-link');
        leftGroup.append(notesLink);
      }

      if (compareUrl) {
        rightGroup.append(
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
      const updateBtn = button(
        'Update now',
        async () => {
          await runApplyUpdateAction(updateBtn, result, banner, (cmd, reason) => {
            if (!manualSlot.hidden && manualSlot.childElementCount > 0 && result.canAutoUpdate === false) {
              manualSlot.hidden = true;
              return;
            }
            manualSlot.replaceChildren(buildManualCommandRow(cmd, reason, mainStatus));
            manualSlot.hidden = false;
          });
        },
        mainStatus,
        false,
        'xs',
      );
      updateBtn.classList.add('agy-btn-contrast');
      if (result.canAutoUpdate === false && result.autoUpdateReason) {
        attachTooltip(updateBtn, `${result.autoUpdateReason} Click for the manual command`);
      } else {
        attachTooltip(updateBtn, 'Pull fast-forward from main, rebuild, and apply the update');
      }
      rightGroup.append(updateBtn);
    }

    foot.append(leftGroup, rightGroup);
    banner.append(body, foot);
  }
  function renderUpdateError(banner: HTMLElement, message: string): void {
    banner.replaceChildren();
    banner.dataset.state = 'error';
    const body = element('div', 'agy-update-body');
    const summary = element('div', 'agy-update-summary');
    const dot = element('span', 'agy-update-dot');
    dot.setAttribute('aria-hidden', 'true');
    summary.append(dot, element('span', 'agy-update-label', message));
    body.append(summary);
    banner.append(body);
  }
  function scheduleAutoUpdateCheck(updateBanner: HTMLElement): void {
    if (autoUpdateTimer !== undefined) {
      clearTimeout(autoUpdateTimer);
      autoUpdateTimer = undefined;
    }
    const prefs = readUiPrefs();
    if (prefs.autoCheckUpdates !== true) return;
    const now = Date.now();
    if (prefs.lastUpdateResult && prefs.lastUpdateCheckAt && now - prefs.lastUpdateCheckAt < AUTO_UPDATE_TTL_MS) {
      if (updateBanner.isConnected) renderUpdateBanner(updateBanner, prefs.lastUpdateResult);
      if (!prefs.lastUpdateResult.upToDate && !isCommitSkipped(prefs.lastUpdateResult)) {
        renderUpdateToast(prefs.lastUpdateResult, updateBanner);
      }
      return;
    }
    autoUpdateTimer = setTimeout(async () => {
      autoUpdateTimer = undefined;
      if (!updateBanner.isConnected || readUiPrefs().autoCheckUpdates !== true) return;
      try {
        const result = await storageAPI.checkUpstreamUpdate();
        if (!result?.success) return;
        writeUiPrefs({ ...readUiPrefs(), lastUpdateCheckAt: Date.now(), lastUpdateResult: result });
        if (updateBanner.isConnected) renderUpdateBanner(updateBanner, result);
        if (!result.upToDate && !isCommitSkipped(result)) {
          renderUpdateToast(result, updateBanner);
        }
      } catch {
        /* ignore background auto-check failures */
      }
    }, AUTO_UPDATE_DELAY_MS);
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
    const status = statusNode();
    status.id = 'agy-main-status';
    const header = element('div', 'agy-toolbar');
    const restartBtn = button(
      'Restart',
      async () => {
        const original = restartBtn.textContent || 'Restart';
        restartBtn.textContent = 'Restarting…';
        try {
          const result = requireSuccess(await storageAPI.restartRuntime()) as RestartRuntimeResult;
          setStatus(status, result.message || 'Runtime reloaded.');
          if (result.mode !== 'app-relaunch') {
            await state.onModelsChanged();
          }
        } finally {
          if (restartBtn.isConnected) restartBtn.textContent = original;
        }
      },
      status,
    );
    restartBtn.id = 'agy-restart-runtime';
    attachTooltip(
      restartBtn,
      'Relaunch Antigravity (or reload the standalone proxy) so runtime, catalog, and role changes take effect immediately.',
    );
    const addModel = button('Add model', () => state.onOpenModelModal(), undefined, true);
    addModel.id = 'agy-add-model';
    attachTooltip(addModel, 'Configure a new provider model or fetch models from an endpoint.');
    const headerActions = element('div', 'agy-actions');
    headerActions.append(restartBtn, addModel);
    header.append(element('h2', '', 'Custom Models'), headerActions);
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
      'Updates, import/export, and row actions',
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
      'Include inactive models and groups',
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
        writeUiPrefs({ ...readUiPrefs(), lastUpdateCheckAt: Date.now(), lastUpdateResult: result });
        if (updateBanner.isConnected) renderUpdateBanner(updateBanner, result);
        if (!result.upToDate && !isCommitSkipped(result)) {
          dismissedUpdateCommit = undefined;
          renderUpdateToast(result, updateBanner);
        } else {
          dismissUpdateToast();
        }
      } catch (error) {
        if (updateBanner.isConnected) {
          renderUpdateError(updateBanner, error instanceof Error ? error.message : 'Could not check upstream updates.');
        }
      } finally {
        if (checkUpdateBtn.isConnected) checkUpdateBtn.textContent = originalLabel;
      }
    });
    checkUpdateBtn.id = 'agy-check-update';
    attachTooltip(checkUpdateBtn, 'Check GitHub for newer CustGrav commits without altering local files');
    const autoCheckLabel = element('label', 'agy-update-auto');
    const autoCheckInput = element('input', 'no-focus-ring') as HTMLInputElement;
    autoCheckInput.id = 'agy-toggle-auto-update';
    autoCheckInput.type = 'checkbox';
    autoCheckInput.checked = uiPrefs.autoCheckUpdates === true;
    autoCheckInput.addEventListener('change', () => {
      const next = autoCheckInput.checked;
      writeUiPrefs({ ...readUiPrefs(), autoCheckUpdates: next });
      if (next) scheduleAutoUpdateCheck(updateBanner);
      else if (autoUpdateTimer !== undefined) {
        clearTimeout(autoUpdateTimer);
        autoUpdateTimer = undefined;
      }
    });
    autoCheckLabel.append(autoCheckInput, element('span', '', 'Auto-check'));
    attachTooltip(autoCheckLabel, 'Automatically check GitHub every 6 hours while Settings is open');
    const updateCard = element('div', 'agy-card agy-update-card');
    const updateRow = element('div', 'agy-row agy-update-row');
    const updateInfo = element('div', 'agy-row-info');
    const updateTitle = element('div', 'agy-row-title');
    updateTitle.append(element('span', 'agy-row-name', 'CustGrav'));
    if (uiPrefs.lastUpdateResult?.currentVersion) {
      const verTag = element('span', 'agy-update-sha', `v${uiPrefs.lastUpdateResult.currentVersion}`);
      verTag.id = 'agy-update-current-version';
      updateTitle.append(verTag);
    }
    updateInfo.append(updateTitle, element('div', 'agy-row-id', 'Thanhh2615/CustGrav · main'));
    const updateActions = element('div', 'agy-actions');
    updateActions.append(autoCheckLabel, checkUpdateBtn);
    updateRow.append(updateInfo, updateActions);
    updateCard.append(updateRow, updateBanner);
    const actions = element('div', 'agy-actions agy-tools-bar');
    actions.append(
      attachTooltip(
        button('Discover local', () => state.onDiscoverLocal(), status, false, 'xs'),
        'Scan localhost for Ollama, LM Studio, or llama.cpp servers',
      ),
      attachTooltip(
        button('Import', () => state.onOpenImportExport('import'), undefined, false, 'xs'),
        'Import custom model definitions from JSON or base64 text',
      ),
      attachTooltip(
        button('Export', () => state.onOpenImportExport('export'), undefined, false, 'xs'),
        'Export saved models as redacted JSON without credentials',
      ),
      attachTooltip(
        button('Remote gateway', () => state.onOpenGateway(), undefined, false, 'xs'),
        'Connect to @custgrav/hub or a remote gateway for model aliases',
      ),
      attachTooltip(
        button('Orchestrator roles', () => state.onOpenOrchestratorRoles(), undefined, false, 'xs'),
        'Configure how custom models merge into Orchestrator and Executor roles',
      ),
      attachTooltip(
        button('Diagnostics', () => state.onOpenDiagnostics(), undefined, false, 'xs'),
        'Inspect proxy metrics, cache hits, Mendel routing, and circuit breakers',
      ),
    );
    const configPanel = element('div');
    configPanel.id = 'agy-config-tools-panel';
    configPanel.hidden = !uiPrefs.showConfig;
    configPanel.append(updateCard, actions);

    const search = field(section, 'Search models', 'agy-model-search', state.searchTerm, 'search');
    search.placeholder = 'Filter by name, ID, or provider';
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
    section.prepend(sectionHeader, controlsCard, configPanel);
    section.append(status, fleet, content);
    mount.append(section);
    if (uiPrefs.lastUpdateResult) {
      try {
        renderUpdateBanner(updateBanner, uiPrefs.lastUpdateResult);
      } catch {
        updateBanner.replaceChildren();
      }
    }
    scheduleAutoUpdateCheck(updateBanner);
    void state.onRenderCustomModelsList();
  }
  interface PickerMenuController {
    menu: HTMLElement;
    includeSearch: boolean;
    update: () => void;
    setModels: (models: CustomModelEntry[]) => void;
    refresh: () => Promise<void>;
    closePanel: (restoreFocus?: boolean) => void;
    cleanup: () => void;
  }
  const NATIVE_EFFORT_WORD_RE = /^(?:Minimal|Low|Medium|High|Extra\s+High|Extra|XHigh|Max|Ultra|Off)$/i;
  const ROLE_SUBMENU_LABEL_RE = /^(?:Orchestrator|Executor|Main\s+Agent|Subagent)$/i;
  const ROLE_SUBMENU_PREFIX_RE = /^(?:[Oo]rchestrator|[Ee]xecutor|[Mm]ain\s+[Aa]gent|[Ss]ubagent)(?:\b|[A-Z0-9])/;
  const MAX_ROW_LEAF_DEPTH = 16;
  const HOVER_OPEN_DELAY_MS = 100;
  let pickerSearch: PickerMenuController | undefined;
  const secondaryPickers = new Map<HTMLElement, PickerMenuController>();
  let pickerSessionSeq = 0;
  let savingReasoning = false;
  let reasoningSaveSeq = 0;
  function allActivePickers(): PickerMenuController[] {
    return [...(pickerSearch ? [pickerSearch] : []), ...secondaryPickers.values()];
  }
  function closeAllReasoningPanels(exceptMenu?: HTMLElement): void {
    if (savingReasoning) return;
    for (const controller of allActivePickers()) {
      if (controller.menu !== exceptMenu) controller.closePanel(false);
    }
  }
  function broadcastPickerModels(models: CustomModelEntry[]): void {
    for (const controller of allActivePickers()) {
      controller.setModels(models);
    }
  }
  function cleanupAllPickers(): void {
    pickerSearch?.cleanup();
    pickerSearch = undefined;
    for (const controller of Array.from(secondaryPickers.values())) {
      controller.cleanup();
    }
    secondaryPickers.clear();
  }
  function currentCachedEnabledModels(): CustomModelEntry[] {
    return state.customModelsCache.models.length
      ? state.customModelsCache.models.filter((entry) => entry && entry.enabled !== false)
      : readPickerModelCache();
  }
  function pickerVisible(menu: HTMLElement): boolean {
    if (!menu.isConnected) return false;
    for (let node: HTMLElement | null = menu; node; node = node.parentElement) {
      if (
        node.hidden ||
        node.getAttribute('aria-hidden') === 'true' ||
        node.getAttribute('data-state') === 'closed' ||
        node.hasAttribute('data-closed')
      )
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
  function isIgnoredRowChild(el: Element): boolean {
    return (
      el.tagName.toLowerCase() === 'svg' ||
      el.classList.contains('agy-custom-model-icon') ||
      el.classList.contains('agy-trigger-effort') ||
      el.classList.contains('agy-reasoning-control') ||
      el.classList.contains('agy-reasoning-panel')
    );
  }
  function rowLeafLabel(row: HTMLElement): string | null {
    const leaves: string[] = [];
    const visit = (container: Element, depth: number): boolean => {
      if (depth > MAX_ROW_LEAF_DEPTH) return false;
      let pendingText = '';
      const flushText = (): boolean => {
        const trimmed = pendingText.trim();
        pendingText = '';
        if (!trimmed) return true;
        leaves.push(trimmed);
        return leaves.length <= 1;
      };
      for (const child of Array.from(container.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          pendingText += child.textContent || '';
        } else if (child instanceof Element) {
          if (isIgnoredRowChild(child)) continue;
          if (!flushText()) return false;
          if (!visit(child, depth + 1)) return false;
        }
      }
      return flushText();
    };
    if (!visit(row, 0)) return null;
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
    if (!isOwnedByMenu(row, menu)) return false;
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
    options: { readOnly?: boolean; includeNonReasoning?: boolean } = {},
  ): Map<HTMLElement, CustomModelEntry> {
    const readOnly = options.readOnly === true;
    const includeNonReasoning = options.includeNonReasoning === true;
    const uniqueById = buildUniqueCustomIdMap(enabledModels);
    let learnedNativeLabel = false;
    let learnedCatalogLabel = false;
    const recordNativeLabel = (label: string | null | undefined) => {
      if (readOnly) return;
      const clean = label?.trim();
      if (clean && !state.knownNativeLabels.has(clean)) {
        state.knownNativeLabels.add(clean);
        learnedNativeLabel = true;
      }
    };
    const recordCatalogLabel = (modelName: string, label: string) => {
      if (readOnly) return;
      if (state.customCatalogLabels.get(modelName) !== label) {
        state.customCatalogLabels.set(modelName, label);
        learnedCatalogLabel = true;
      }
    };
    for (const row of rows) {
      if (row.closest('.agy-model-search-box, .agy-reasoning-control, .agy-reasoning-panel')) continue;
      if (!isOwnedByMenu(row, menu)) continue;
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
          if (!readOnly) state.ambiguousCustomModels.delete(matched.name);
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

      const confirmedItem = confirmedLabel ? numberedMatches.find((item) => item.label === confirmedLabel) : undefined;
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
        if (!readOnly) {
          if (!state.ambiguousCustomModels.has(entry.name)) {
            state.ambiguousCustomModels.add(entry.name);
            learnedCatalogLabel = true;
          }
          state.customCatalogLabels.delete(entry.name);
        }
        if (baseLabel) recordNativeLabel(baseLabel);
        recordNativeLabel(disambig);
        continue;
      }

      if (!readOnly) state.ambiguousCustomModels.delete(entry.name);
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
    if (!readOnly && (learnedNativeLabel || learnedCatalogLabel)) syncModelTriggerEffort(enabledModels);
    const result = new Map<HTMLElement, CustomModelEntry>();
    for (const [row, entry] of candidates) {
      if (
        rowCounts.get(entry.name) === 1 &&
        (includeNonReasoning || supportsReasoningEffort(entry, state.providersCache))
      ) {
        result.set(row, entry);
      }
    }
    return result;
  }
  function findMenuTrigger(candidate: HTMLElement): HTMLElement | null {
    const labelledBy = candidate.getAttribute('aria-labelledby')?.trim();
    if (labelledBy) {
      for (const id of labelledBy.split(/\s+/)) {
        const el = id ? document.getElementById(id) : null;
        if (el) return el;
      }
    }
    const menuId = candidate.id?.trim();
    if (!menuId) return null;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('[aria-controls]'))) {
      const controls = el.getAttribute('aria-controls')?.trim();
      if (controls && controls.split(/\s+/).includes(menuId)) return el;
    }
    return null;
  }
  function findFirstMenuLeafText(container: HTMLElement): string {
    const ownerMenu = container.matches('[role="menu"], [role="listbox"]')
      ? container
      : container.closest<HTMLElement>('[role="menu"], [role="listbox"]');
    for (const node of Array.from(container.querySelectorAll<HTMLElement>('*'))) {
      if (ownerMenu && !isOwnedByMenu(node, ownerMenu)) continue;
      if (node.closest('.agy-model-search-box, .agy-reasoning-control, .agy-reasoning-panel')) continue;
      if (node.tagName.toLowerCase() === 'svg' || node.children.length > 0) continue;
      const text = (node.textContent || '').trim();
      if (text) return text;
    }
    return '';
  }
  function menuItemRows(menu: HTMLElement): HTMLElement[] {
    return Array.from(
      menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"], [role="option"], button'),
    ).filter(
      (node) =>
        isOwnedByMenu(node, menu) &&
        !node.parentElement?.closest('[role="menuitem"], [role="menuitemradio"], [role="option"]') &&
        !node.closest(
          '.agy-model-search-box, .agy-reasoning-control, .agy-reasoning-panel, [data-testid="model-selector-view-usage"]',
        ) &&
        !/^View\s+Usage/i.test(rowOriginalText(node).trim()),
    );
  }
  function isRoleSelectorTrigger(node: HTMLElement): boolean {
    if (node.closest('#agy-modal-overlay, #agy-custom-models-section, [role="menu"], [role="listbox"]')) return false;
    if (
      node.matches(
        '[data-testid*="orchestrator"][data-testid*="model"], [data-testid*="executor"][data-testid*="model"]',
      ) ||
      Boolean(
        node.closest('[data-testid="orchestrator-model"], [data-testid="orchestrator-executor-model"]') &&
        (node.matches('button[aria-haspopup]:not([aria-haspopup="false"])') ||
          node.getAttribute('role') === 'combobox'),
      )
    ) {
      return true;
    }
    const ariaLabel = (node.getAttribute('aria-label') || '').trim();
    if (/^(?:Orchestrator|Executor)\s+Model\b/i.test(ariaLabel)) return true;
    const labelledBy = node.getAttribute('aria-labelledby')?.trim();
    if (labelledBy) {
      for (const id of labelledBy.split(/\s+/)) {
        const labelEl = id ? document.getElementById(id) : null;
        if (labelEl && /^(?:Orchestrator|Executor)\s+Model\b/i.test((labelEl.textContent || '').trim())) return true;
      }
    }
    const settingsRoot = findSettingsRoot();
    if (!settingsRoot || !settingsRoot.contains(node) || !isSettingsContent(node.parentElement || node)) return false;
    const hasPopup = node.getAttribute('aria-haspopup');
    if ((!hasPopup || hasPopup === 'false') && node.getAttribute('role') !== 'combobox') return false;
    let ancestor = node.parentElement;
    for (let depth = 0; depth < 4 && ancestor && settingsRoot.contains(ancestor); depth++) {
      if (ancestor.id === 'agy-custom-models-section') return false;
      const selectorCount = ancestor.querySelectorAll(
        'button[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"]',
      ).length;
      if (selectorCount !== 1) break;
      const hasRoleLabel = Array.from(ancestor.querySelectorAll<HTMLElement>('*')).some(
        (el) =>
          !el.children.length &&
          !node.contains(el) &&
          /^(?:Orchestrator|Executor)\s+Model$/i.test((el.textContent || '').trim()),
      );
      if (hasRoleLabel) return true;
      if (ancestor === settingsRoot) break;
      ancestor = ancestor.parentElement;
    }
    return false;
  }
  function findRoleSelectorTriggers(): HTMLElement[] {
    const found = new Set<HTMLElement>();
    for (const node of Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid*="orchestrator"][data-testid*="model"], [data-testid*="executor"][data-testid*="model"], [data-testid="orchestrator-model"] button[aria-haspopup]:not([aria-haspopup="false"]), [data-testid="orchestrator-executor-model"] button[aria-haspopup]:not([aria-haspopup="false"])',
      ),
    )) {
      if (!node.matches('[data-testid="model-selector-trigger"]') && isRoleSelectorTrigger(node)) found.add(node);
    }
    const settingsRoot = findSettingsRoot();
    if (settingsRoot) {
      for (const node of Array.from(
        settingsRoot.querySelectorAll<HTMLElement>(
          'button[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"]',
        ),
      )) {
        if (!node.matches('[data-testid="model-selector-trigger"]') && isRoleSelectorTrigger(node)) found.add(node);
      }
    }
    return Array.from(found);
  }
  function isExcludedMenu(candidate: HTMLElement): boolean {
    if (
      !pickerVisible(candidate) ||
      candidate.classList.contains('agy-reasoning-panel') ||
      Boolean(candidate.closest('#agy-modal-overlay, #agy-custom-models-section, .agy-reasoning-panel'))
    ) {
      return true;
    }
    const ariaLabel = (candidate.getAttribute('aria-label') || '').trim();
    if (/^(?:Thinking\s+effort|View\s+Usage)\b/i.test(ariaLabel)) return true;
    const trigger = findMenuTrigger(candidate);
    if (trigger?.matches('[data-testid="model-selector-view-usage"]')) return true;
    if (trigger && isRowNativeEffortTrigger(trigger)) return true;
    const triggerText = trigger ? rowOriginalText(trigger).trim() : '';
    if (/^(?:View\s+Usage|Thinking\s+effort)\b/i.test(triggerText)) return true;
    const hasNativeEffortMarker = Array.from(
      candidate.querySelectorAll<HTMLElement>(
        '[data-testid="orchestrator-picker-effort"], [data-testid="model-selector-effort-option"], [data-testid="model-selector-effort-header"]',
      ),
    ).some((node) => isOwnedByMenu(node, candidate));
    if (hasNativeEffortMarker) return true;
    const firstLeaf = findFirstMenuLeafText(candidate);
    return /^(?:Thinking\s+effort|Usage|Model\s+Usage)$/i.test(firstLeaf);
  }
  function isPrimaryModelMenu(candidate: HTMLElement): boolean {
    if (
      candidate.matches('[data-radix-menu-sub-content], [data-radix-dropdown-menu-sub-content]') ||
      candidate.hasAttribute('data-nested') ||
      Boolean(candidate.parentElement?.closest('[role="menu"], [role="listbox"]'))
    ) {
      return false;
    }
    const trigger = findMenuTrigger(candidate);
    if (trigger?.closest('[role="menuitem"], [role="menuitemradio"]')) return false;
    if (
      trigger?.matches('[data-testid="model-selector-trigger"][aria-expanded="true"]') &&
      candidate.id &&
      trigger.getAttribute('aria-controls') === candidate.id
    ) {
      return true;
    }
    const leaves = Array.from(candidate.querySelectorAll<HTMLElement>('*')).filter(
      (node) => isOwnedByMenu(node, candidate) && !node.children.length,
    );
    const labels = leaves.map((node) => node.textContent?.trim() || '').filter(Boolean);
    return labels.slice(0, 2).includes('Model') && labels.some((label) => /^View\s+Usage$/i.test(label));
  }
  function isRowNativeEffortTrigger(row: HTMLElement): boolean {
    if (row.closest('.agy-reasoning-control, .agy-reasoning-panel')) return false;
    if (!row.matches('[role="menuitem"], [role="menuitemradio"], [role="option"]')) return false;
    if (row.matches('[data-testid="model-selector-orchestrator"]')) return false;
    const effortGroup = row.querySelector<HTMLElement>('[data-testid="model-selector-effort-group"]');
    if (effortGroup && !effortGroup.closest('.agy-reasoning-control, .agy-reasoning-panel')) return true;
    if (row.getAttribute('aria-haspopup') !== 'menu') return false;
    const firstLeaf = findFirstMenuLeafText(row);
    if (/^View\s+Usage$/i.test(firstLeaf) || ROLE_SUBMENU_LABEL_RE.test(firstLeaf)) return false;
    const text = rowOriginalText(row).trim();
    if (/^View\s+Usage$/i.test(text) || ROLE_SUBMENU_LABEL_RE.test(text)) return false;
    return Array.from(row.querySelectorAll<HTMLElement>('span, div')).some(
      (el) =>
        !el.children.length &&
        !el.classList.contains('agy-trigger-effort') &&
        NATIVE_EFFORT_WORD_RE.test((el.textContent || '').trim()),
    );
  }
  function hasNativeModelEffortRow(menu: HTMLElement): boolean {
    const hasEffortGroup = Array.from(
      menu.querySelectorAll<HTMLElement>('[data-testid="model-selector-effort-group"]'),
    ).some((el) => isOwnedByMenu(el, menu) && !el.closest('.agy-reasoning-control, .agy-reasoning-panel'));
    if (hasEffortGroup) return true;
    for (const row of Array.from(
      menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"], [role="option"]'),
    )) {
      if (isOwnedByMenu(row, menu) && isRowNativeEffortTrigger(row)) return true;
    }
    return false;
  }
  function isSecondaryModelMenu(candidate: HTMLElement, enabledModels: CustomModelEntry[]): boolean {
    const rows = menuItemRows(candidate);
    if (!rows.length) return false;
    const trigger = findMenuTrigger(candidate);
    if (trigger) {
      if (trigger.matches('[data-testid="agent-selector-submenu"]')) return false;
      if (trigger.matches('[data-testid="model-selector-orchestrator"]')) return true;
      if (
        trigger.matches('[role="menuitem"], [role="menuitemradio"]') &&
        (ROLE_SUBMENU_LABEL_RE.test(findFirstMenuLeafText(trigger)) ||
          ROLE_SUBMENU_PREFIX_RE.test(rowOriginalText(trigger).trim()))
      ) {
        return true;
      }
      if (trigger.matches('[data-testid*="model-selector"]') || isRoleSelectorTrigger(trigger)) return true;
    }
    if (rows.some((row) => row.matches('[data-testid="orchestrator-picker-row"]'))) return true;
    if (hasNativeModelEffortRow(candidate)) return true;
    if (!enabledModels.length) return false;
    const inPortalOrPickerContext =
      candidate.matches(
        '[data-radix-menu-sub-content], [data-radix-dropdown-menu-sub-content], [data-radix-select-content]',
      ) ||
      candidate.hasAttribute('data-nested') ||
      Boolean(candidate.parentElement?.closest('[role="menu"], [role="listbox"]')) ||
      Boolean(candidate.closest('[data-radix-popper-content-wrapper]')) ||
      Boolean(pickerSearch) ||
      Boolean(findSettingsRoot());
    if (!inPortalOrPickerContext) return false;
    const eligibleRows = rows.filter((row) => isRowEligibleForReasoning(row, candidate));
    if (!eligibleRows.length) return false;
    const uniqueById = buildUniqueCustomIdMap(enabledModels);
    if (
      eligibleRows.some((row) => {
        const id = rowNativeIdentifier(row);
        return Boolean(id && uniqueById.has(id));
      })
    ) {
      return true;
    }
    const matched = matchPickerRows(rows, enabledModels, candidate, { readOnly: true, includeNonReasoning: true });
    return matched.size > 0 && matched.size === eligibleRows.length;
  }
  function mountPickerMenuController(menu: HTMLElement, includeSearch: boolean): PickerMenuController {
    installStyles();
    const sessionId = ++pickerSessionSeq;
    let disposed = false;
    const fallbackStyleMenu = (): HTMLElement | undefined =>
      pickerSearch && pickerSearch.menu !== menu && pickerVisible(pickerSearch.menu) ? pickerSearch.menu : undefined;
    const header = Array.from(menu.querySelectorAll<HTMLElement>('*')).find(
      (node) => isOwnedByMenu(node, menu) && !node.children.length && node.textContent?.trim() === 'Model',
    );
    let box: HTMLElement | undefined;
    let input: HTMLInputElement | undefined;
    let empty: HTMLElement | undefined;
    if (includeSearch) {
      box = element('div', 'agy-model-search-box');
      input = element('input', 'agy-model-search-input no-focus-ring');
      input.type = 'search';
      input.placeholder = 'Search models…';
      input.setAttribute('aria-label', 'Search models');
      empty = element('div', 'agy-model-no-results', 'No matching models');
      empty.hidden = true;
      box.append(input);
      (header || menu).insertAdjacentElement(header ? 'afterend' : 'afterbegin', box);
      box.after(empty);
    }
    const displays = new Map<HTMLElement, { value: string; priority: string }>();
    const items = () => menuItemRows(menu);
    const restore = (node: HTMLElement) => {
      const old = displays.get(node);
      if (!old) return;
      if (old.value) node.style.setProperty('display', old.value, old.priority);
      else node.style.removeProperty('display');
      displays.delete(node);
    };
    const cachedModels = currentCachedEnabledModels();
    let pickerModels: CustomModelEntry[] | null = cachedModels.length ? cachedModels : null;
    let activePanel: {
      row: HTMLElement;
      valueNode: HTMLElement;
      trigger: HTMLElement;
      panel: HTMLElement;
      modelName: string;
      returnFocusTarget: HTMLElement;
    } | null = null;
    let hoverOpenTimer: ReturnType<typeof setTimeout> | undefined;
    let hoverOpenRow: HTMLElement | undefined;
    let hoverCloseTimer: ReturnType<typeof setTimeout> | undefined;
    let enterFrameOuter: number | undefined;
    let enterFrameInner: number | undefined;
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
      const tokenSource = hasNativeModelEffortRow(menu) ? menu : fallbackStyleMenu() || menu;
      const menuStyle = window.getComputedStyle(menu);
      const tokens = sampleNativeMenuTokens(tokenSource, header);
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
      const panelWidth = panel.offsetWidth > 0 ? panel.offsetWidth : panelRect.width > 0 ? panelRect.width : 176;
      const panelHeight = panel.offsetHeight > 0 ? panel.offsetHeight : panelRect.height > 0 ? panelRect.height : 240;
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
      cancelHoverOpen();
      cancelHoverClose();
      cancelEnterAnimation();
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
      cancelHoverOpen();
      savingReasoning = true;
      const saveSeq = ++reasoningSaveSeq;
      const optionButtons = Array.from(panel.querySelectorAll<HTMLButtonElement>('.agy-reasoning-option'));
      for (const optionButton of optionButtons) optionButton.disabled = true;
      setTriggerDisabled(trigger, true);
      panel.setAttribute('aria-busy', 'true');
      errorNode.textContent = '';
      try {
        const model =
          state.customModelsCache.models.find((entry) => entry.name === modelName) ||
          pickerModels?.find((entry) => entry.name === modelName);
        if (!model) throw new Error('The selected model is unavailable');
        const nextEffort = effortValue || undefined;
        requireSuccess(await storageAPI.setReasoningEffort(model, nextEffort));
        const updated: CustomModelEntry = { ...model, reasoningEffort: nextEffort };
        const updateModel = (entry: CustomModelEntry) =>
          entry.name === modelName ? { ...entry, reasoningEffort: nextEffort } : entry;
        state.modelList = state.modelList.map(updateModel);
        const authoritativeBase = state.customModelsCache.models.length
          ? state.customModelsCache.models
          : pickerModels || [];
        const mergedModels = authoritativeBase.map(updateModel);
        const mergedEnabled = mergedModels.filter((entry) => entry && entry.enabled !== false);
        if (state.customModelsCache.models.length) {
          syncPickerCache(state, mergedModels);
        } else {
          writePickerModelCache(mergedEnabled);
          syncModelTriggerEffort(mergedEnabled);
        }
        const broadcastSource = state.customModelsCache.models.length ? state.customModelsCache.models : mergedEnabled;
        if (!disposed) pickerModels = broadcastSource;
        broadcastPickerModels(broadcastSource);
        syncSettingsCardEffortPill(updated);
        if (disposed) {
          if (allActivePickers().length > 0) {
            state.customModelsCache.ts = 0;
            void getCustomModelsForInjection().then((fresh) => {
              if (saveSeq === reasoningSaveSeq) {
                broadcastPickerModels(fresh.filter((entry) => entry && entry.enabled !== false));
              }
            });
          }
        } else {
          if (trigger.isConnected) renderReasoningLabel(valueNode, trigger, updated);
          const isSameActivePanel = activePanel?.panel === panel;
          if (isSameActivePanel) {
            closeReasoningPanel(false);
            if (pickerVisible(menu) && row.isConnected && pickerVisible(row)) {
              row.click();
            }
          }
        }
      } catch (error) {
        const message =
          error instanceof Error && error.message.trim()
            ? error.message.trim()
            : 'Could not save thinking effort. Try again.';
        if (!disposed && errorNode.isConnected) {
          errorNode.textContent = message;
        }
        if (/changed|unavailable|not found|no longer exists|stale/i.test(message)) {
          state.customModelsCache.ts = 0;
          if (!disposed) {
            void refresh();
          }
        }
      } finally {
        if (saveSeq === reasoningSaveSeq) savingReasoning = false;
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
      if (savingReasoning) return;
      cancelHoverOpen();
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
      closeAllReasoningPanels(menu);
      closeReasoningPanel(false);
      const entry = pickerModels?.find((item) => item.name === modelName);
      if (!entry) return;
      const currentEffort = typeof entry.reasoningEffort === 'string' ? entry.reasoningEffort.trim() : '';
      const panel = element('div', 'agy-overlay surface-glass animate-slideIn agy-reasoning-panel');
      panel.style.position = 'fixed';
      panel.setAttribute('role', 'menu');
      panel.setAttribute('data-open', '');
      panel.setAttribute('aria-label', `Thinking effort for ${entry.displayName || entry.name}`);
      const prefersReducedMotion = Boolean(
        typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      );
      if (prefersReducedMotion) {
        panel.setAttribute('data-instant', '');
      } else {
        panel.setAttribute('data-starting-style', '');
      }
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
      const iconSource = hasNativeModelEffortRow(menu) ? menu : fallbackStyleMenu() || menu;
      infoIcon.append(createInfoIcon(iconSource));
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
      for (const [value, caption] of reasoningOptions(entry, state.providersCache)) {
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
        if (isSelected) checkSpan.append(createCheckIcon(iconSource));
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
      if (!prefersReducedMotion) {
        void panel.offsetWidth;
        if (typeof window.requestAnimationFrame === 'function') {
          cancelEnterAnimation();
          enterFrameOuter = window.requestAnimationFrame(() => {
            enterFrameOuter = undefined;
            if (disposed || activePanel?.panel !== panel || !panel.isConnected) return;
            enterFrameInner = window.requestAnimationFrame(() => {
              enterFrameInner = undefined;
              if (disposed || activePanel?.panel !== panel || !panel.isConnected) return;
              panel.removeAttribute('data-starting-style');
            });
          });
        } else {
          panel.removeAttribute('data-starting-style');
        }
      }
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
      cancelHoverOpen();
      if (activePanel?.row === row && activePanel.returnFocusTarget === returnFocusTarget) {
        closeReasoningPanel(true);
        return;
      }
      openReasoningPanel(row, valueNode, trigger, modelName, true, returnFocusTarget);
    };
    const sampleStyle = (): NativeEffortStyle => {
      const own = sampleNativeMutedEffortStyle(menu);
      if (Object.keys(own).length) return own;
      const fallback = fallbackStyleMenu();
      return fallback ? sampleNativeMutedEffortStyle(fallback) : {};
    };
    let nativeEffortStyle: NativeEffortStyle = sampleStyle();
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
    const hasPrecedingVisibleText = (row: HTMLElement, target: HTMLElement): boolean => {
      for (const child of Array.from(row.childNodes)) {
        if (child === target) return false;
        if (child.nodeType === Node.TEXT_NODE && (child.textContent || '').trim()) return true;
        if (child instanceof Element && !isIgnoredRowChild(child) && rowOriginalText(child).trim().length > 0) {
          return true;
        }
      }
      return false;
    };
    const syncSelectedAccessory = (row: HTMLElement): HTMLElement | null => {
      let accessory =
        row.querySelector<HTMLElement>(':scope > .ml-auto.shrink-0') ||
        row.querySelector<HTMLElement>(':scope > [data-testid="menu-item-check"]');
      if (
        !accessory &&
        (row.getAttribute('aria-checked') === 'true' ||
          row.getAttribute('aria-selected') === 'true' ||
          row.getAttribute('data-state') === 'checked')
      ) {
        const directChildren = Array.from(row.children).filter(
          (child): child is HTMLElement =>
            child instanceof HTMLElement &&
            !child.classList.contains('agy-custom-model-icon') &&
            !child.classList.contains('agy-reasoning-control') &&
            !child.classList.contains('agy-reasoning-panel'),
        );
        const lastChild = directChildren.length ? directChildren[directChildren.length - 1] : undefined;
        if (
          lastChild &&
          !lastChild.textContent?.trim() &&
          lastChild.querySelector('svg') &&
          hasPrecedingVisibleText(row, lastChild)
        ) {
          accessory = lastChild;
        }
      }
      const hasNativeCheck = !!accessory && !accessory.textContent?.trim() && !!accessory.querySelector('svg');
      if (hasNativeCheck && accessory) {
        row.querySelectorAll<HTMLElement>(':scope > [data-agy-effort-accessory]').forEach((node) => {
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
    const syncReasoningControls = (forceLabels = false) => {
      if (!pickerModels || !pickerVisible(menu)) return;
      pruneDetachedAccessories();
      if (!Object.keys(nativeEffortStyle).length) {
        nativeEffortStyle = sampleStyle();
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
            if (forceLabels || !savingReasoning) {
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
        const chevronSource = hasNativeModelEffortRow(menu) ? menu : fallbackStyleMenu() || menu;
        trigger.append(createChevronIcon(chevronSource));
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
          if (savingReasoning) return;
          if (activePanel?.row === row) {
            cancelHoverOpen();
            return;
          }
          if (hoverOpenRow === row && hoverOpenTimer !== undefined) return;
          cancelHoverOpen();
          hoverOpenRow = row;
          hoverOpenTimer = setTimeout(() => {
            hoverOpenTimer = undefined;
            hoverOpenRow = undefined;
            if (disposed || savingReasoning || !row.isConnected || !pickerVisible(menu) || !pickerVisible(row)) return;
            openReasoningPanel(row, valueNode, trigger, entry.name, false, row);
          }, HOVER_OPEN_DELAY_MS);
        };
        const onRowMouseLeave = (e: MouseEvent) => {
          if (hoverOpenRow === row) cancelHoverOpen();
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
          if (hoverOpenRow === row) cancelHoverOpen();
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
      if (savingReasoning) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (!target) return;
      const otherItem = target.closest('[role="menuitem"], [role="menuitemradio"], [role="option"]');
      if (hoverOpenRow && otherItem && otherItem !== hoverOpenRow && !hoverOpenRow.contains(target)) {
        cancelHoverOpen();
      }
      if (!activePanel || activePanel.panel.contains(target) || activePanel.row.contains(target)) return;
      if (otherItem && otherItem !== activePanel.row) closeReasoningPanel(false);
    };
    const onDocumentPointerDown = (e: Event) => {
      if (savingReasoning) return;
      const target = e.target instanceof Node ? e.target : null;
      if (hoverOpenRow && (!target || !hoverOpenRow.contains(target))) cancelHoverOpen();
      if (!activePanel) return;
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
      if (disposed) return;
      if (input && empty) {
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
        const hidden = !query || matches > 0;
        if (empty.hidden !== hidden) empty.hidden = hidden;
      }
      if (hoverOpenRow && (!hoverOpenRow.isConnected || !pickerVisible(hoverOpenRow))) {
        cancelHoverOpen();
      }
      if (activePanel && (!activePanel.row.isConnected || !pickerVisible(activePanel.row))) {
        closeReasoningPanel(false);
      }
      syncReasoningControls();
      if (includeSearch && pickerModels) syncOrchestratorSummaryRow(menu, pickerModels);
      if (activePanel) positionReasoningPanel(activePanel.panel, activePanel.row);
    };
    if (box && input) {
      const searchInput = input;
      for (const event of ['pointerdown', 'mousedown', 'click'])
        box.addEventListener(event, (e) => e.stopPropagation());
      searchInput.addEventListener('input', update);
      searchInput.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !searchInput.value) return;
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          searchInput.value = '';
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
    }
    const setModels = (models: CustomModelEntry[]) => {
      if (disposed || !pickerVisible(menu)) return;
      pickerModels = models.filter((entry) => entry && entry.enabled !== false);
      syncReasoningControls(true);
      if (includeSearch) syncOrchestratorSummaryRow(menu, pickerModels);
    };
    const refresh = async () => {
      const models = await getCustomModelsForInjection();
      if (disposed || !pickerVisible(menu)) return;
      setModels(models);
    };
    let focusTimer: ReturnType<typeof setTimeout> | undefined;
    const controller: PickerMenuController = {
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
        for (const dispose of rowDisposers.values()) dispose();
        rowDisposers.clear();
        for (const dispose of accessoryDisposers.values()) dispose();
        accessoryDisposers.clear();
        for (const node of displays.keys()) restore(node);
        if (includeSearch) {
          menu.querySelectorAll<HTMLElement>('.agy-trigger-effort').forEach((node) => node.remove());
        }
        box?.remove();
        empty?.remove();
      },
    };
    // Mount reasoning controls synchronously from warm cache to eliminate visible pop-in flicker.
    if (pickerModels) {
      syncReasoningControls();
      if (includeSearch) syncOrchestratorSummaryRow(menu, pickerModels);
    }
    if (!state.customModelsCache.ts || Date.now() - state.customModelsCache.ts >= 30_000) {
      void refresh();
    }
    if (includeSearch && box && input) {
      const searchBox = box;
      const searchInput = input;
      focusTimer = setTimeout(() => {
        focusTimer = undefined;
        if (
          !disposed &&
          searchBox.isConnected &&
          pickerVisible(menu) &&
          !activePanel &&
          !document.activeElement?.closest('.agy-reasoning-control, .agy-reasoning-panel')
        ) {
          searchInput.focus();
        }
      }, 0);
    }
    return controller;
  }
  function checkModelPickerSearch(): void {
    if (pickerSearch) {
      if (pickerVisible(pickerSearch.menu) && !isExcludedMenu(pickerSearch.menu)) {
        pickerSearch.update();
      } else {
        pickerSearch.cleanup();
        pickerSearch = undefined;
      }
    }
    for (const [subMenu, controller] of Array.from(secondaryPickers.entries())) {
      if (subMenu !== pickerSearch?.menu && pickerVisible(subMenu) && !isExcludedMenu(subMenu)) {
        controller.update();
      } else {
        controller.cleanup();
        secondaryPickers.delete(subMenu);
      }
    }
    const menus = Array.from(document.querySelectorAll<HTMLElement>('[role="menu"], [role="listbox"]'));
    if (!pickerSearch) {
      const primary = menus.find(
        (candidate) => !secondaryPickers.has(candidate) && !isExcludedMenu(candidate) && isPrimaryModelMenu(candidate),
      );
      if (primary) {
        pickerSearch = mountPickerMenuController(primary, true);
      }
    }
    const enabledModels = currentCachedEnabledModels();
    for (const candidate of menus) {
      if (candidate === pickerSearch?.menu || secondaryPickers.has(candidate)) continue;
      if (isExcludedMenu(candidate) || isPrimaryModelMenu(candidate)) continue;
      if (isSecondaryModelMenu(candidate, enabledModels)) {
        secondaryPickers.set(candidate, mountPickerMenuController(candidate, false));
      }
    }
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
  function resolveCustomModelByLabel(
    rawLabel: string,
    uniqueByLabel: Map<string, CustomModelEntry>,
    enabledModels: CustomModelEntry[],
  ): CustomModelEntry | undefined {
    const label = rawLabel.trim();
    if (!label || state.knownNativeLabels.has(label)) return undefined;
    return uniqueByLabel.get(label) || matchUniqueNumberedDisambig(label, enabledModels);
  }
  function mountTriggerEffortBadge(container: HTMLElement, host: HTMLElement, matched: CustomModelEntry): void {
    const existingAll = Array.from(container.querySelectorAll<HTMLElement>('.agy-trigger-effort'));
    if (!supportsReasoningEffort(matched, state.providersCache)) {
      for (const el of existingAll) el.remove();
      return;
    }
    const effortText = ` ${savedEffortLabel(matched)}`;
    const reusable = existingAll.find((el) => el.parentElement === host);
    const effortEl = reusable || element('span', 'opacity-70 agy-trigger-effort');
    for (const el of existingAll) {
      if (el !== effortEl) el.remove();
    }
    if (effortEl.textContent !== effortText) effortEl.textContent = effortText;
    if (effortEl.parentElement !== host) host.append(effortEl);
  }
  function syncSettingsCardEffortPill(updated: CustomModelEntry): void {
    const cardRow = Array.from(
      document.querySelectorAll<HTMLElement>('#agy-custom-models-content [data-model-name]'),
    ).find((item) => item.dataset.modelName === updated.name);
    const metaRow = cardRow?.querySelector<HTMLElement>('.agy-row-meta');
    if (!metaRow) return;
    const existingPill = Array.from(metaRow.querySelectorAll<HTMLElement>('.agy-pill')).find((pill) =>
      /^Effort:\s/.test((pill.textContent || '').trim()),
    );
    if (updated.reasoningEffort || updated.defaultReasoningEffort) {
      const nextText = `Effort: ${savedEffortLabel(updated)}`;
      if (existingPill) {
        if (existingPill.textContent !== nextText) existingPill.textContent = nextText;
      } else {
        const nextPill = element('span', 'agy-pill', nextText);
        const statusPill = metaRow.querySelector<HTMLElement>('.agy-pill-status');
        if (statusPill) statusPill.after(nextPill);
        else metaRow.prepend(nextPill);
      }
    } else {
      existingPill?.remove();
    }
  }
  function syncOrchestratorCompositeHost(
    container: HTMLElement,
    uniqueByLabel: Map<string, CustomModelEntry>,
    enabledModels: CustomModelEntry[],
  ): boolean {
    const leafNodes = Array.from(container.querySelectorAll<HTMLElement>('span, div')).filter(
      (el) =>
        !el.classList.contains('agy-trigger-effort') &&
        !el.classList.contains('agy-custom-model-icon') &&
        Array.from(el.children).every(
          (child) => child.classList.contains('agy-trigger-effort') || child.tagName.toLowerCase() === 'svg',
        ) &&
        Boolean(triggerOriginalText(el).trim()),
    );
    const hasLeadingOrchestratorLeaf =
      leafNodes.length >= 2 && /^Orchestrator$/i.test(triggerOriginalText(leafNodes[0]).trim());
    const fullText = triggerOriginalText(container).trim();
    if (!hasLeadingOrchestratorLeaf && !/^Orchestrator\s+\S/i.test(fullText)) return false;
    let targetHost: HTMLElement | undefined;
    let matched: CustomModelEntry | undefined;
    for (let i = hasLeadingOrchestratorLeaf ? 1 : 0; i < leafNodes.length; i++) {
      const candidate = leafNodes[i];
      const text = triggerOriginalText(candidate).trim();
      if (!text || /^Orchestrator$/i.test(text)) continue;
      const found = resolveCustomModelByLabel(text, uniqueByLabel, enabledModels);
      if (!found) continue;
      const trailing = leafNodes.slice(i + 1);
      const hasTrailingEffort = trailing.some((el) => NATIVE_EFFORT_WORD_RE.test(triggerOriginalText(el).trim()));
      if (hasTrailingEffort) return false;
      targetHost = candidate;
      matched = found;
      break;
    }
    if (!matched || !targetHost) {
      const flatMatch = /^Orchestrator\s+(.+)$/i.exec(fullText);
      const remainder = flatMatch ? flatMatch[1].trim() : '';
      const found = remainder ? resolveCustomModelByLabel(remainder, uniqueByLabel, enabledModels) : undefined;
      if (!found) return false;
      matched = found;
      const textBearingChildSpan = Array.from(
        container.querySelectorAll<HTMLElement>(
          ':scope > span:not([data-icon]):not(.google-symbols):not(.agy-custom-model-icon)',
        ),
      ).find((span) => Boolean(triggerOriginalText(span).trim()));
      const whitespaceSpan = container.querySelector<HTMLElement>(':scope > span.whitespace-nowrap');
      targetHost =
        (whitespaceSpan && triggerOriginalText(whitespaceSpan).trim() ? whitespaceSpan : undefined) ||
        textBearingChildSpan ||
        container;
    }
    installStyles();
    container.querySelector<HTMLElement>('.agy-trigger-icon')?.remove();
    mountTriggerEffortBadge(container, targetHost, matched);
    return true;
  }
  function syncOrchestratorSummaryRow(menu: HTMLElement, enabledModels: CustomModelEntry[]): void {
    const uniqueByLabel = buildUniqueCustomLabelMap(enabledModels);
    for (const row of Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]'))) {
      if (!isOwnedByMenu(row, menu)) continue;
      if (row.closest('.agy-reasoning-control, .agy-reasoning-panel')) continue;
      if (row.getAttribute('aria-haspopup') !== 'menu') continue;
      const text = triggerOriginalText(row).trim();
      if (!/^Orchestrator/i.test(text)) continue;
      if (!syncOrchestratorCompositeHost(row, uniqueByLabel, enabledModels)) {
        row.querySelectorAll<HTMLElement>('.agy-trigger-effort').forEach((el) => el.remove());
      }
    }
  }
  function syncModelTriggerEffort(sourceModels?: CustomModelEntry[]): void {
    const composerTriggers = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="model-selector-trigger"]'),
    ).filter((node) => !node.closest('#agy-modal-overlay, #agy-custom-models-section'));
    const roleTriggers = findRoleSelectorTriggers();
    const triggers = [...composerTriggers, ...roleTriggers];
    const rawModels =
      sourceModels ?? (state.customModelsCache.models.length ? state.customModelsCache.models : readPickerModelCache());
    const enabledModels = rawModels.filter((entry) => entry && entry.enabled !== false);
    if (!enabledModels.length && !state.customModelsCache.ts && !sourceModels) return;
    if (pickerSearch && pickerVisible(pickerSearch.menu)) {
      syncOrchestratorSummaryRow(pickerSearch.menu, enabledModels);
    }
    if (!triggers.length) return;
    const uniqueById = buildUniqueCustomIdMap(enabledModels);
    const uniqueByLabel = buildUniqueCustomLabelMap(enabledModels);
    for (const trigger of triggers) {
      if (syncOrchestratorCompositeHost(trigger, uniqueByLabel, enabledModels)) continue;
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
      mountTriggerEffortBadge(trigger, labelHost, matched);
    }
  }
  const IGNORED_MUTATION_SELECTOR =
    '[data-agy-powertools-root], .pt-tip-pop, [data-markdown-root], [data-testid="planner-response-text"], ' +
    '[contenteditable="true"], #agy-update-toast, #agy-ui-tooltip, .agy-ui-tooltip, .agy-custom-model-icon, .agy-trigger-effort, .agy-reasoning-control, .agy-reasoning-panel, .agy-model-search-box, .agy-model-no-results';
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
    const settingsRoot = findSettingsRoot();
    for (const record of mutations) {
      const target = mutationTargetElement(record);
      if (target?.closest('[data-testid="model-selector-trigger"]')) return true;
      if (
        settingsRoot &&
        target &&
        settingsRoot.contains(target) &&
        target.closest('button[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"]')
      ) {
        return true;
      }
      if (record.type === 'childList') {
        for (const node of Array.from(record.addedNodes)) {
          if (
            !(node instanceof HTMLElement) ||
            node.classList.contains('agy-trigger-effort') ||
            node.classList.contains('agy-custom-model-icon')
          ) {
            continue;
          }
          if (
            node.matches('[data-testid="model-selector-trigger"]') ||
            node.querySelector('[data-testid="model-selector-trigger"]')
          ) {
            return true;
          }
          if (
            settingsRoot &&
            settingsRoot.contains(node) &&
            (node.matches('button[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"]') ||
              node.querySelector('button[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"]'))
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }
  function mutationTouchesPicker(mutations: MutationRecord[]): boolean {
    const trackedMenus = allActivePickers().map((controller) => controller.menu);
    for (const tracked of trackedMenus) {
      if (!tracked.isConnected) return true;
    }
    for (const record of mutations) {
      const target = mutationTargetElement(record);
      for (const tracked of trackedMenus) {
        if (target && (tracked.contains(target) || target.contains(tracked))) return true;
        if (record.type === 'childList') {
          for (const node of Array.from(record.removedNodes)) {
            if (node === tracked || (node instanceof HTMLElement && node.contains(tracked))) return true;
          }
        }
      }
      if (target?.closest('[role="menu"], [role="listbox"]')) return true;
      if (record.type === 'attributes') {
        if (target?.matches('[role="menu"], [role="listbox"]')) return true;
        if (
          (record.attributeName === 'hidden' ||
            record.attributeName === 'aria-hidden' ||
            record.attributeName === 'data-state' ||
            record.attributeName === 'data-open' ||
            record.attributeName === 'data-closed') &&
          target?.querySelector('[role="menu"], [role="listbox"]')
        ) {
          return true;
        }
      } else if (record.type === 'childList') {
        for (const node of Array.from(record.addedNodes)) {
          if (!(node instanceof HTMLElement) || node.classList.contains('agy-reasoning-panel')) continue;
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
      attributeFilter: ['hidden', 'aria-hidden', 'data-state', 'data-open', 'data-closed', 'data-model-label'],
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
        if (autoUpdateTimer !== undefined) {
          clearTimeout(autoUpdateTimer);
          autoUpdateTimer = undefined;
        }
        if (copyFeedbackTimer !== undefined) {
          clearTimeout(copyFeedbackTimer);
          copyFeedbackTimer = undefined;
        }
        dismissUpdateToast();
        if (pending) clearTimeout(pending);
        if (fleetTimer) clearInterval(fleetTimer);
        cleanupAllPickers();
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
      if (!state.providersCache.length) {
        try {
          const presets = await storageAPI.getPresets();
          if (Array.isArray(presets) && presets.length) state.providersCache = presets;
        } catch {
          /* ignore preset cache load failure */
        }
      }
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
