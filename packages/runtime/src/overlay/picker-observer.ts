/** Settings section mount, model picker search/reasoning-effort overlay, trigger badge sync, and MutationObserver. */
import {
  CustomModelEntry,
  NativeEffortStyle,
  PendingApplyScope,
  PickerObserver,
  PreloadState,
  ProviderPreset,
  UpstreamUpdateResult,
  assertIpcArray,
  formatErrorMessage,
  nonBlankText,
  requireSuccess,
  storageAPI,
} from './types';
import {
  DEFAULT_UPDATE_CMD,
  DEFAULT_UPSTREAM_REPO,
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
  hideUiTooltip,
  installStyles,
  isOwnedByMenu,
  isSettingsContent,
  mountCustomRowIcon,
  nativeSwitchRow,
  openConfirmModal,
  readPickerModelCache,
  readTextExcluding,
  readUiPrefs,
  reasoningUiOptions,
  renderReasoningLabel,
  rowOriginalText,
  sampleNativeMenuTokens,
  sampleNativeMutedEffortStyle,
  sanitizeUpdateCommand,
  savedEffortMessage,
  setStatus,
  statusNode,
  supportsReasoningEffort,
  syncConfigToolsVisibility,
  syncPickerCache,
  writePickerModelCache,
  writeUiPrefs,
} from './theme-and-dom';
import { hasHostMcpEvidence, isHostByokBadgeActive, matchesHostLabel, matchesHostLabelPrefix } from './host-dom-labels';
import {
  UiError,
  UiLanguagePref,
  UiMessage,
  UiText,
  bindUiAttribute,
  disposeUiLocale,
  formatUiMessage,
  getUiLanguagePreference,
  message,
  normalizeUiLanguage,
  protectUiRoot,
  setUiElementText,
  setUiLanguagePreference,
} from './i18n';

type UpdatePhase = 'idle' | 'checking' | 'applying' | 'staged' | 'restarting' | 'built' | 'up-to-date' | 'error';

interface SharedUpdateState {
  phase: UpdatePhase;
  result?: UpstreamUpdateResult;
  appliedCommit?: string;
  statusMessage?: UiText;
  manualCommand?: string;
  manualReason?: UiText;
  checkSeq: number;
  inFlightCheck?: Promise<void>;
  inFlightApply?: Promise<void>;
}

const APPLY_SCOPE_RANK: Record<PendingApplyScope, number> = {
  'next-request': 1,
  'new-session': 2,
  'restart-required': 3,
};

const APPLY_NOTICE_TITLE: Record<PendingApplyScope, UiMessage> = {
  'restart-required': message('settings.applyTitleRestart'),
  'new-session': message('settings.applyTitleNewSession'),
  'next-request': message('settings.applyTitleNextRequest'),
};

function appendMetaParts(container: HTMLElement, parts: (UiText | '')[]): void {
  const nonEmpty = parts.filter((part): part is UiText => part !== '');
  for (let i = 0; i < nonEmpty.length; i++) {
    if (i > 0) container.append(document.createTextNode(' · '));
    const part = nonEmpty[i];
    if (typeof part === 'string') {
      container.append(document.createTextNode(part));
    } else {
      container.append(element('span', '', part));
    }
  }
}

export function createPickerObserver(state: PreloadState): PickerObserver {
  let autoUpdateTimer: ReturnType<typeof setTimeout> | undefined;
  let dismissedUpdateCommit: string | undefined;
  let toastPreviousFocus: HTMLElement | null = null;
  let restartPhase: 'idle' | 'restarting' | 'relaunching' = 'idle';
  let activeCheckManual = false;
  let manualSlotsExpanded = false;
  let teardownInjectionObserver: (() => void) | undefined;
  const activeCopyTimers = new Set<ReturnType<typeof setTimeout>>();
  const buttonCopyTimer = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();
  const updateState: SharedUpdateState = {
    phase: 'idle',
    checkSeq: 0,
  };
  const AUTO_UPDATE_DELAY_MS = 2500;
  const AUTO_UPDATE_TTL_MS = 6 * 60 * 60 * 1000;
  const DEFAULT_UPSTREAM_REPO_URL = `https://github.com/${DEFAULT_UPSTREAM_REPO}`;

  function matchesSettingsDialogLabel(dialog: HTMLElement): boolean {
    const ariaLabel = dialog.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.trim()) {
      return matchesHostLabel('settings', ariaLabel);
    }
    const labelledBy = dialog.getAttribute('aria-labelledby')?.trim();
    if (labelledBy) {
      for (const id of labelledBy.split(/\s+/)) {
        const labelEl = id ? document.getElementById(id) : null;
        if (labelEl && matchesHostLabel('settings', labelEl.textContent)) return true;
      }
    }
    return false;
  }
  function findSettingsRoot(): HTMLElement | null {
    // Desktop settings are a modal over /c/...; older layouts use a settings route.
    // A chat span saying "MCP" is not evidence that the settings page is open.
    const containerRoot = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.settings-modal-container,[data-testid="settings-view"],[data-testid="settings-panel"]',
      ),
    ).find(isSettingsContent);
    if (containerRoot) return containerRoot;
    const dialogRoot = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).find(
      (dialog) => isSettingsContent(dialog) && matchesSettingsDialogLabel(dialog),
    );
    if (dialogRoot) return dialogRoot;
    const settingsRoute =
      /^\/settings(?:\/|$)/i.test(window.location.pathname) || /^#\/?settings(?:\/|\?|$)/i.test(window.location.hash);
    return settingsRoute ? document.body : null;
  }
  function findSettingsMount(): HTMLElement | null {
    const root = findSettingsRoot();
    if (!root) return null;
    const isVisibleSettingsHeading = (node: HTMLElement): boolean => {
      if (node.children.length !== 0) return false;
      const text = node.textContent?.trim() || '';
      if (!text) return false;
      return (matchesHostLabel('modelsUsage', text) || matchesHostLabel('mcpServers', text)) && isSettingsContent(node);
    };
    const heading =
      Array.from(root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,[role="heading"]')).find(isVisibleSettingsHeading) ||
      Array.from(root.querySelectorAll<HTMLElement>('div,span')).find(isVisibleSettingsHeading);
    if (heading) {
      const section = heading.closest('section');
      if (section && root.contains(section)) return section;
      const panel = heading.closest<HTMLElement>('[role="tabpanel"]');
      if (panel && root.contains(panel)) return panel;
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
    if (legacy && root.contains(legacy) && isSettingsContent(legacy) && hasHostMcpEvidence(legacy.textContent))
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
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const area = element('textarea', 'agy-clipboard-proxy');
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
    } catch {
      copied = false;
    } finally {
      area.remove();
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    }
    return copied;
  }
  function shortCommit(sha: string | undefined): string {
    return (sha || '').trim().slice(0, 7).toLowerCase();
  }
  function isBusyUpdatePhase(phase = updateState.phase): boolean {
    return phase === 'applying' || phase === 'staged' || phase === 'restarting';
  }
  function isApplyActionLocked(phase = updateState.phase): boolean {
    return isBusyUpdatePhase(phase) || phase === 'built';
  }
  function clearCachedUpdateCheckPrefs(): void {
    const prefs = readUiPrefs();
    delete prefs.lastUpdateResult;
    delete prefs.lastUpdateCheckAt;
    writeUiPrefs(prefs);
  }
  function formatUpdateDiffChip(result: UpstreamUpdateResult): UiText {
    const ver = result.currentVersion ? `v${result.currentVersion}` : '';
    const current = shortCommit(result.currentCommit) || result.currentCommit || '';
    const latest = shortCommit(result.latestCommit) || result.latestCommit || current;
    if (result.upToDate) {
      return [ver, latest].filter(Boolean).join(' · ') || message('updates.diffCurrent');
    }
    const shaRange = current && latest && current !== latest ? `${current} → ${latest}` : latest || current;
    return [ver, shaRange].filter(Boolean).join(' · ') || message('updates.diffNew');
  }
  function isCommitSkipped(result: UpstreamUpdateResult): boolean {
    if (result.upToDate) return false;
    const skipped = shortCommit(readUiPrefs().skippedCommit);
    const latest = shortCommit(result.latestCommit);
    return Boolean(skipped && latest && latest.startsWith(skipped));
  }
  function dismissUpdateToast(commit?: string): void {
    const normalized = shortCommit(commit);
    if (normalized) dismissedUpdateCommit = normalized;
    hideUiTooltip();
    const toast = document.getElementById('agy-update-toast');
    if (!toast) return;
    const hadFocus = Boolean(document.activeElement && toast.contains(document.activeElement));
    toast.remove();
    if (hadFocus) {
      const target =
        (toastPreviousFocus?.isConnected ? toastPreviousFocus : null) ||
        document.getElementById('agy-check-update') ||
        document.getElementById('agy-restart-runtime');
      toastPreviousFocus = null;
      if (target instanceof HTMLElement && target.isConnected) {
        target.focus({ preventScroll: true });
      }
    } else {
      toastPreviousFocus = null;
    }
  }
  function setButtonLockState(btn: HTMLButtonElement, options: { text: UiText; locked: boolean; busy: boolean }): void {
    setUiElementText(btn, options.text);
    btn.disabled = options.locked;
    if (options.locked) btn.dataset.agyLocked = 'true';
    else delete btn.dataset.agyLocked;
    if (options.busy) {
      btn.dataset.agyBusy = 'true';
      btn.setAttribute('aria-busy', 'true');
    } else {
      delete btn.dataset.agyBusy;
      btn.removeAttribute('aria-busy');
    }
  }
  function syncRestartButton(): void {
    const restartBtn = document.getElementById('agy-restart-runtime');
    if (!(restartBtn instanceof HTMLButtonElement)) return;
    if (restartPhase !== 'idle') {
      setButtonLockState(restartBtn, { text: message('settings.restarting'), locked: true, busy: true });
    } else {
      setButtonLockState(restartBtn, { text: message('settings.restart'), locked: false, busy: false });
    }
  }
  function syncUpdateControls(): void {
    const checkBtn = document.getElementById('agy-check-update');
    if (checkBtn instanceof HTMLButtonElement) {
      if (updateState.phase === 'checking') {
        setButtonLockState(checkBtn, { text: message('updates.checking'), locked: true, busy: true });
      } else if (isBusyUpdatePhase()) {
        setButtonLockState(checkBtn, { text: message('updates.check'), locked: true, busy: false });
      } else {
        setButtonLockState(checkBtn, { text: message('updates.check'), locked: false, busy: false });
      }
    }
    const applyButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '#agy-update-status [data-agy-update-action="apply"], #agy-update-toast [data-agy-update-action="apply"]',
      ),
    );
    for (const btn of applyButtons) {
      if (updateState.phase === 'applying') {
        setButtonLockState(btn, { text: message('updates.updating'), locked: true, busy: true });
      } else if (updateState.phase === 'staged' || updateState.phase === 'restarting') {
        setButtonLockState(btn, { text: message('updates.restarting'), locked: true, busy: true });
      } else if (updateState.phase === 'built') {
        setButtonLockState(btn, { text: message('updates.built'), locked: true, busy: false });
      } else {
        setButtonLockState(btn, { text: message('updates.updateNow'), locked: false, busy: false });
      }
    }
    const skipButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '#agy-update-status [data-agy-update-action="skip"], #agy-update-toast [data-agy-update-action="skip"]',
      ),
    );
    const lockSkip = isApplyActionLocked();
    for (const btn of skipButtons) {
      if (lockSkip) {
        btn.disabled = true;
        btn.dataset.agyLocked = 'true';
      } else {
        delete btn.dataset.agyLocked;
        btn.disabled = false;
      }
    }
    syncRestartButton();
  }
  function skipUpdateVersion(result: UpstreamUpdateResult): void {
    const sha = shortCommit(result.latestCommit);
    if (!sha) return;
    manualSlotsExpanded = false;
    writeUiPrefs({ ...readUiPrefs(), skippedCommit: sha });
    dismissUpdateToast(sha);
    const liveBanner = document.getElementById('agy-update-status');
    if (liveBanner?.isConnected) renderUpdateBanner(liveBanner, result);
  }
  function unskipUpdateVersion(result: UpstreamUpdateResult): void {
    manualSlotsExpanded = false;
    const prefs = readUiPrefs();
    delete prefs.skippedCommit;
    writeUiPrefs(prefs);
    dismissedUpdateCommit = undefined;
    const liveBanner = document.getElementById('agy-update-status');
    if (liveBanner?.isConnected) renderUpdateBanner(liveBanner, result);
  }
  function buildManualCommandRow(
    command: string,
    reason: UiText | undefined,
    getStatusTarget?: () => HTMLElement | undefined,
  ): HTMLElement {
    const safeCommand = sanitizeUpdateCommand(command);
    const wrap = element('div', 'agy-update-manual');
    if (reason) wrap.append(element('div', 'agy-muted', reason));
    const cmdBar = element('div', 'agy-update-cmd');
    cmdBar.append(element('code', '', safeCommand));
    const baseCopyLabel = message('updates.copyCommand');
    const copyBtn = button(
      baseCopyLabel,
      async () => {
        const statusTarget = getStatusTarget?.();
        const copied = await copyTextToClipboard(safeCommand);
        if (!copied) {
          if (statusTarget) setStatus(statusTarget, message('updates.copyFailed'), true);
          return;
        }
        setUiElementText(copyBtn, message('updates.copied'));
        if (statusTarget) setStatus(statusTarget, message('updates.copySuccess'));
        const prevTimer = buttonCopyTimer.get(copyBtn);
        if (prevTimer !== undefined) {
          clearTimeout(prevTimer);
          activeCopyTimers.delete(prevTimer);
        }
        const timer = setTimeout(() => {
          activeCopyTimers.delete(timer);
          if (buttonCopyTimer.get(copyBtn) === timer) buttonCopyTimer.delete(copyBtn);
          if (copyBtn.isConnected) setUiElementText(copyBtn, baseCopyLabel);
        }, 1500);
        buttonCopyTimer.set(copyBtn, timer);
        activeCopyTimers.add(timer);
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
  function syncManualFallbackSlots(mode: 'toggle' | 'show' | 'hide', command?: string, reason?: UiText): void {
    const slots = Array.from(
      document.querySelectorAll<HTMLElement>(
        '#agy-update-status [data-agy-manual-slot="true"], #agy-update-toast [data-agy-manual-slot="true"]',
      ),
    );
    const currentlyOpen = slots.some((slot) => !slot.hidden && slot.childElementCount > 0);
    const nextVisible = mode === 'toggle' ? !currentlyOpen : mode === 'show';
    manualSlotsExpanded = nextVisible;
    for (const slot of slots) {
      if (!nextVisible) {
        slot.hidden = true;
        continue;
      }
      const toastHost = slot.closest<HTMLElement>('#agy-update-toast');
      const getStatusTarget = () =>
        document.getElementById('agy-main-status') ||
        toastHost?.querySelector<HTMLElement>('.agy-toast-status') ||
        undefined;
      slot.replaceChildren(buildManualCommandRow(command || DEFAULT_UPDATE_CMD, reason, getStatusTarget));
      slot.hidden = false;
    }
  }
  function updateToastTerminalState(
    mode: 'up-to-date' | 'desktop-staged' | 'standalone-restart' | 'built',
    result: UpstreamUpdateResult,
    statusText: UiText,
    manualCommand?: string,
  ): void {
    const toast = document.getElementById('agy-update-toast');
    if (!toast) return;
    const shaEl = toast.querySelector<HTMLElement>('.agy-update-sha');
    if (shaEl) setUiElementText(shaEl, formatUpdateDiffChip(result));
    const msgEl = toast.querySelector<HTMLElement>('.agy-toast-msg');
    if (msgEl) setUiElementText(msgEl, statusText);
    const body = toast.querySelector<HTMLElement>('.agy-toast-body');
    const manualSlot = toast.querySelector<HTMLElement>('[data-agy-manual-slot="true"]');
    const toastStatus = toast.querySelector<HTMLElement>('.agy-toast-status');
    const foot = toast.querySelector<HTMLElement>('.agy-toast-foot');
    if (toastStatus) setStatus(toastStatus, '');
    body?.querySelector<HTMLElement>('[data-agy-restart-note="true"]')?.remove();

    const getToastStatus = () =>
      document.getElementById('agy-main-status') || toast.querySelector<HTMLElement>('.agy-toast-status') || undefined;

    if (mode === 'standalone-restart' && body) {
      const note = element('div', 'agy-muted', message('updates.standaloneReloadNote'));
      note.dataset.agyRestartNote = 'true';
      if (manualSlot) manualSlot.before(note);
      else body.append(note);
    }

    if (manualSlot) {
      if (mode === 'built') {
        manualSlot.replaceChildren(
          buildManualCommandRow(manualCommand || result.updateCommand || DEFAULT_UPDATE_CMD, undefined, getToastStatus),
        );
        manualSlot.hidden = false;
      } else {
        manualSlot.replaceChildren();
        manualSlot.hidden = true;
      }
    }

    if (!foot) return;
    const dismissCommit = updateState.appliedCommit || result.latestCommit;
    if (mode === 'up-to-date') {
      const closeBtn = button(
        message('common.close'),
        () => dismissUpdateToast(dismissCommit),
        undefined,
        false,
        'xs',
        {
          bypassBusyGuard: true,
        },
      );
      foot.replaceChildren(element('span'), closeBtn);
      return;
    }

    const leftSlot =
      mode === 'built'
        ? (() => {
            const closeLink = button(
              message('common.close'),
              () => dismissUpdateToast(dismissCommit),
              undefined,
              false,
              'xs',
              {
                bypassBusyGuard: true,
              },
            );
            closeLink.classList.add('agy-btn-link');
            return closeLink;
          })()
        : element('span');

    const statusBtn = button(
      mode === 'built' ? message('updates.built') : message('updates.restarting'),
      () => {},
      undefined,
      false,
      'xs',
      {
        keepDisabled: () => isApplyActionLocked(),
      },
    );
    statusBtn.classList.add('agy-btn-contrast');
    statusBtn.dataset.agyUpdateAction = 'apply';
    foot.replaceChildren(leftSlot, statusBtn);
    syncUpdateControls();
  }
  async function runApplyUpdateAction(result: UpstreamUpdateResult): Promise<void> {
    if (isBusyUpdatePhase()) return;
    if (updateState.inFlightApply) return updateState.inFlightApply;

    const fallbackCmd = result.updateCommand || DEFAULT_UPDATE_CMD;
    if (result.canAutoUpdate === false) {
      updateState.manualCommand = fallbackCmd;
      updateState.manualReason = result.autoUpdateReason;
      syncManualFallbackSlots('toggle', fallbackCmd, result.autoUpdateReason);
      const mainStatus = document.getElementById('agy-main-status');
      if (mainStatus && !manualSlotsExpanded && result.autoUpdateReason) {
        setStatus(mainStatus, result.autoUpdateReason);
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
        const outcome = await storageAPI.applyUpstreamUpdate();
        if (!outcome?.success) {
          const msg: UiText = nonBlankText(outcome?.error) || message('updates.applyFailed');
          const cmd = outcome?.updateCommand || fallbackCmd;
          updateState.phase = 'error';
          updateState.statusMessage = msg;
          updateState.manualCommand = cmd;
          updateState.manualReason = msg;
          syncUpdateControls();
          syncManualFallbackSlots('show', cmd, msg);
          const statusTarget =
            document.getElementById('agy-main-status') ||
            document.querySelector<HTMLElement>('#agy-update-toast .agy-toast-status');
          if (statusTarget) setStatus(statusTarget, msg, true);
          return;
        }

        const toSha = shortCommit(outcome.toCommit || result.latestCommit);
        const latestSha = shortCommit(result.latestCommit);
        dismissedUpdateCommit = toSha || latestSha || undefined;
        updateState.appliedCommit = toSha || latestSha || undefined;
        hideUiTooltip();

        const mainStatus = document.getElementById('agy-main-status');
        const liveBanner = document.getElementById('agy-update-status');
        const mainStatusConnected = Boolean(mainStatus?.isConnected);

        if (outcome.mode === 'up-to-date') {
          const currentResult: UpstreamUpdateResult = {
            ...result,
            upToDate: true,
            currentCommit: outcome.toCommit || result.latestCommit,
            latestCommit: outcome.toCommit || result.latestCommit,
          };
          const msg: UiText = nonBlankText(outcome.message) || message('updates.alreadyUpToDate');
          updateState.phase = 'up-to-date';
          updateState.result = currentResult;
          updateState.statusMessage = msg;
          writeUiPrefs({ ...readUiPrefs(), lastUpdateCheckAt: Date.now(), lastUpdateResult: currentResult });
          if (liveBanner?.isConnected) renderUpdateBanner(liveBanner, currentResult);
          if (mainStatusConnected && mainStatus) {
            dismissUpdateToast(dismissedUpdateCommit);
            setStatus(mainStatus, msg);
          } else {
            updateToastTerminalState('up-to-date', currentResult, msg);
          }
          return;
        }

        clearCachedUpdateCheckPrefs();

        if (outcome.mode === 'desktop-staged') {
          const msg: UiText = nonBlankText(outcome.message) || message('updates.desktopStaged');
          updateState.phase = 'staged';
          updateState.statusMessage = msg;
          if (liveBanner?.isConnected) renderUpdateBanner(liveBanner, result);
          if (mainStatusConnected && mainStatus) {
            dismissUpdateToast(dismissedUpdateCommit);
            setStatus(mainStatus, msg);
          } else {
            updateToastTerminalState('desktop-staged', result, msg);
          }
          return;
        }

        if (outcome.mode === 'standalone-restart') {
          const msg: UiText = nonBlankText(outcome.message) || message('updates.standaloneRestart');
          updateState.phase = 'restarting';
          updateState.statusMessage = msg;
          if (liveBanner?.isConnected) renderUpdateBanner(liveBanner, result);
          if (mainStatusConnected && mainStatus) {
            dismissUpdateToast(dismissedUpdateCommit);
            setStatus(mainStatus, msg);
          } else {
            updateToastTerminalState('standalone-restart', result, msg);
          }
          return;
        }

        const cmd = outcome.updateCommand || fallbackCmd;
        const msg: UiText = nonBlankText(outcome.message) || message('updates.builtManualRestart');
        updateState.phase = 'built';
        updateState.statusMessage = msg;
        updateState.manualCommand = cmd;
        if (liveBanner?.isConnected) renderUpdateBanner(liveBanner, result);
        if (mainStatusConnected && mainStatus) {
          dismissUpdateToast(dismissedUpdateCommit);
          setStatus(mainStatus, msg);
        } else {
          updateToastTerminalState('built', result, msg, cmd);
        }
      } catch (error) {
        const msg: UiText = formatErrorMessage(error, '') || message('updates.updateFailed');
        updateState.phase = 'error';
        updateState.statusMessage = msg;
        updateState.manualCommand = fallbackCmd;
        updateState.manualReason = msg;
        syncUpdateControls();
        syncManualFallbackSlots('show', fallbackCmd, msg);
        const statusTarget =
          document.getElementById('agy-main-status') ||
          document.querySelector<HTMLElement>('#agy-update-toast .agy-toast-status');
        if (statusTarget) setStatus(statusTarget, msg, true);
      } finally {
        if (updateState.inFlightApply === task) {
          updateState.inFlightApply = undefined;
        }
        syncUpdateControls();
      }
    })();

    updateState.inFlightApply = task;
    return task;
  }
  function renderUpdateToast(result: UpstreamUpdateResult): void {
    if (isBusyUpdatePhase() || updateState.phase === 'built') return;
    if (result.upToDate || isCommitSkipped(result)) {
      dismissUpdateToast();
      return;
    }
    const latestLower = shortCommit(result.latestCommit);
    if (latestLower && dismissedUpdateCommit === latestLower) return;
    const currentFocus = document.activeElement;
    if (
      !document.getElementById('agy-update-toast') &&
      currentFocus instanceof HTMLElement &&
      currentFocus !== document.body &&
      !currentFocus.closest('#agy-update-toast')
    ) {
      toastPreviousFocus = currentFocus;
    }
    document.getElementById('agy-update-toast')?.remove();
    installStyles();
    const toast = element('aside');
    toast.id = 'agy-update-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    bindUiAttribute(toast, 'aria-label', message('updates.toastAria'));
    protectUiRoot(toast);
    toast.dataset.entering = 'true';
    toast.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('#agy-modal-overlay, .agy-modal-overlay')) return;
      event.preventDefault();
      event.stopPropagation();
      dismissUpdateToast(updateState.appliedCommit || updateState.result?.latestCommit || result.latestCommit);
    });

    const head = element('div', 'agy-toast-head');
    const title = element('div', 'agy-toast-title');
    const dot = element('span', 'agy-update-dot agy-toast-dot');
    dot.setAttribute('aria-hidden', 'true');
    title.append(
      dot,
      element('span', '', message('updates.toastTitle')),
      element('span', 'agy-update-sha', formatUpdateDiffChip(result)),
    );
    const closeBtn = element('button', 'agy-toast-close');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    bindUiAttribute(closeBtn, 'aria-label', message('updates.toastDismissAria'));
    closeBtn.addEventListener('click', () =>
      dismissUpdateToast(updateState.appliedCommit || updateState.result?.latestCommit || result.latestCommit),
    );
    head.append(title, closeBtn);

    const body = element('div', 'agy-toast-body');
    const msg = element('p', 'agy-toast-msg', result.latestMessage || message('updates.toastDefaultMessage'));
    const dateLabel = formatUpdateDate(result.latestDate);
    const aheadPart: UiText | '' =
      typeof result.aheadBy === 'number' && result.aheadBy > 0
        ? message(result.aheadBy === 1 ? 'updates.aheadCommit' : 'updates.aheadCommits', { count: result.aheadBy })
        : '';
    const metaParts: (UiText | '')[] = [
      aheadPart,
      dateLabel,
      `${result.repo || DEFAULT_UPSTREAM_REPO}@${result.branch || 'main'}`,
    ];
    body.append(msg);
    if (metaParts.some((item) => item !== '')) {
      const metaEl = element('div', 'agy-muted');
      appendMetaParts(metaEl, metaParts);
      body.append(metaEl);
    }
    const manualSlot = element('div');
    manualSlot.dataset.agyManualSlot = 'true';
    manualSlot.hidden = true;
    const toastStatus = statusNode();
    toastStatus.classList.add('agy-toast-status');
    body.append(manualSlot, toastStatus);

    const foot = element('div', 'agy-toast-foot');
    let skipBtn: HTMLButtonElement | undefined;
    if (latestLower) {
      skipBtn = button(message('updates.skipVersion'), () => skipUpdateVersion(result), undefined, false, 'xs', {
        keepDisabled: () => isApplyActionLocked(),
      });
      skipBtn.classList.add('agy-btn-link');
      skipBtn.dataset.agyUpdateAction = 'skip';
    }

    const rightGroup = element('div', 'agy-update-foot-group');
    const notesUrl = result.compareUrl || result.commitUrl || result.repoUrl || DEFAULT_UPSTREAM_REPO_URL;
    const notesBtn = button(
      message('updates.releaseNotes'),
      async () => {
        try {
          requireSuccess(await storageAPI.openUpstreamUrl(notesUrl), message('updates.releaseNotesError'));
        } catch (error) {
          const statusTarget =
            document.getElementById('agy-main-status') ||
            toast.querySelector<HTMLElement>('.agy-toast-status') ||
            toastStatus;
          setStatus(statusTarget, formatErrorMessage(error, '') || message('updates.releaseNotesError'), true);
        }
      },
      toastStatus,
      false,
      'xs',
    );
    const updateNowBtn = button(
      message('updates.updateNow'),
      () => runApplyUpdateAction(result),
      toastStatus,
      false,
      'xs',
      {
        keepDisabled: () => isApplyActionLocked(),
      },
    );
    updateNowBtn.classList.add('agy-btn-contrast');
    updateNowBtn.dataset.agyUpdateAction = 'apply';
    if (result.canAutoUpdate === false && result.autoUpdateReason) {
      attachTooltip(updateNowBtn, message('updates.manualCommandTooltip', { reason: result.autoUpdateReason }));
    } else {
      attachTooltip(updateNowBtn, message('updates.autoApplyToastTooltip'));
    }
    rightGroup.append(notesBtn, updateNowBtn);
    foot.append(skipBtn || element('span'), rightGroup);
    toast.append(head, body, foot);
    document.body.append(toast);
    if (manualSlotsExpanded && updateState.manualCommand) {
      syncManualFallbackSlots('show', updateState.manualCommand, updateState.manualReason);
    }
    syncUpdateControls();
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
    const terminalPhase =
      updateState.phase === 'staged' || updateState.phase === 'restarting' || updateState.phase === 'built'
        ? updateState.phase
        : null;
    const skipped = !terminalPhase && isCommitSkipped(result);
    banner.dataset.state = terminalPhase || (result.upToDate ? 'current' : skipped ? 'skipped' : 'available');
    const body = element('div', 'agy-update-body');
    const head = element('div', 'agy-update-head');
    const summary = element('div', 'agy-update-summary');
    const dot = element('span', 'agy-update-dot');
    dot.setAttribute('aria-hidden', 'true');
    const statusLabel: UiText =
      terminalPhase === 'staged'
        ? message('updates.statusStaged')
        : terminalPhase === 'restarting'
          ? message('updates.statusRestarting')
          : terminalPhase === 'built'
            ? message('updates.statusBuilt')
            : result.upToDate
              ? message('updates.statusUpToDate')
              : skipped
                ? message('updates.statusSkipped')
                : message('updates.statusAvailable');
    summary.append(
      dot,
      element('span', 'agy-update-label', statusLabel),
      element('span', 'agy-update-sha', formatUpdateDiffChip(result)),
    );
    const repoRef = `${result.repo || DEFAULT_UPSTREAM_REPO}@${result.branch || 'main'}`;
    const dateLabel = formatUpdateDate(result.latestDate);
    const aheadPart: UiText | '' =
      !terminalPhase && !result.upToDate && typeof result.aheadBy === 'number' && result.aheadBy > 0
        ? message(result.aheadBy === 1 ? 'updates.aheadCommit' : 'updates.aheadCommits', { count: result.aheadBy })
        : '';
    const rightMetaEl = element('span', 'agy-muted');
    appendMetaParts(rightMetaEl, [aheadPart, dateLabel, repoRef]);
    head.append(summary, rightMetaEl);
    body.append(head);

    if (terminalPhase) {
      const terminalMsg: UiText =
        updateState.statusMessage ||
        (terminalPhase === 'staged'
          ? message('updates.desktopStaged')
          : terminalPhase === 'restarting'
            ? message('updates.standaloneRestart')
            : message('updates.builtBannerMsg'));
      body.append(element('p', 'agy-update-msg', terminalMsg));
      if (terminalPhase === 'restarting') {
        body.append(element('div', 'agy-muted', message('updates.standaloneReloadNote')));
      }
      if (terminalPhase === 'built') {
        const manualSlot = element('div');
        manualSlot.dataset.agyManualSlot = 'true';
        manualSlot.append(
          buildManualCommandRow(
            updateState.manualCommand || result.updateCommand || DEFAULT_UPDATE_CMD,
            undefined,
            () => document.getElementById('agy-main-status') || undefined,
          ),
        );
        body.append(manualSlot);
      }
      const foot = element('div', 'agy-update-foot');
      const leftHint: UiText =
        terminalPhase === 'staged'
          ? message('updates.hintStaged')
          : terminalPhase === 'restarting'
            ? message('updates.hintRestarting')
            : message('updates.hintBuilt');
      const stateBtn = button(
        terminalPhase === 'built' ? message('updates.built') : message('updates.restarting'),
        () => {},
        undefined,
        false,
        'xs',
        {
          keepDisabled: () => isApplyActionLocked(),
        },
      );
      stateBtn.classList.add('agy-btn-contrast');
      stateBtn.dataset.agyUpdateAction = 'apply';
      foot.append(element('span', 'agy-muted', leftHint), stateBtn);
      banner.append(body, foot);
      syncUpdateControls();
      return;
    }

    const hasInlineNotes = Boolean(result.latestNotes || (Array.isArray(result.commits) && result.commits.length > 0));
    const notesDrawer = element('div', 'agy-update-notes');
    notesDrawer.hidden = true;
    const manualSlot = element('div');
    manualSlot.dataset.agyManualSlot = 'true';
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

    const getMainStatus = () => document.getElementById('agy-main-status') || undefined;
    const foot = element('div', 'agy-update-foot');
    const leftGroup = element('div', 'agy-update-foot-group');
    const rightGroup = element('div', 'agy-update-foot-group');
    const compareUrl = result.compareUrl;
    const repoLink = result.repoUrl || DEFAULT_UPSTREAM_REPO_URL;

    if (result.upToDate) {
      leftGroup.append(
        element('span', 'agy-muted', result.latestMessage || message('updates.syncedWith', { repo: repoRef })),
      );
      rightGroup.append(
        button(
          message('updates.openRepo'),
          async () => {
            requireSuccess(await storageAPI.openUpstreamUrl(repoLink));
          },
          getMainStatus(),
          false,
          'xs',
        ),
      );
    } else {
      const hasSkipTarget = Boolean(shortCommit(result.latestCommit));
      if (hasSkipTarget) {
        const skipBtn = button(
          skipped ? message('updates.unskip') : message('updates.skipVersion'),
          () => (skipped ? unskipUpdateVersion(result) : skipUpdateVersion(result)),
          undefined,
          false,
          'xs',
          { keepDisabled: () => isApplyActionLocked() },
        );
        skipBtn.classList.add('agy-btn-link');
        skipBtn.dataset.agyUpdateAction = 'skip';
        leftGroup.append(skipBtn);
      }

      if (hasInlineNotes) {
        const notesToggle = button(
          message('updates.releaseNotes'),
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
          message('updates.releaseNotes'),
          async () => {
            requireSuccess(await storageAPI.openUpstreamUrl(result.commitUrl || repoLink));
          },
          getMainStatus(),
          false,
          'xs',
        );
        notesLink.classList.add('agy-btn-link');
        leftGroup.append(notesLink);
      }

      if (compareUrl) {
        rightGroup.append(
          button(
            message('updates.viewChanges'),
            async () => {
              requireSuccess(await storageAPI.openUpstreamUrl(compareUrl));
            },
            getMainStatus(),
            false,
            'xs',
          ),
        );
      }
      const updateBtn = button(
        message('updates.updateNow'),
        () => runApplyUpdateAction(result),
        getMainStatus(),
        false,
        'xs',
        {
          keepDisabled: () => isApplyActionLocked(),
        },
      );
      updateBtn.classList.add('agy-btn-contrast');
      updateBtn.dataset.agyUpdateAction = 'apply';
      if (result.canAutoUpdate === false && result.autoUpdateReason) {
        attachTooltip(updateBtn, message('updates.manualCommandTooltip', { reason: result.autoUpdateReason }));
      } else {
        attachTooltip(updateBtn, message('updates.autoApplyBannerTooltip'));
      }
      rightGroup.append(updateBtn);
    }

    foot.append(leftGroup, rightGroup);
    banner.append(body, foot);
    if (!result.upToDate && manualSlotsExpanded && updateState.manualCommand) {
      manualSlot.replaceChildren(
        buildManualCommandRow(updateState.manualCommand, updateState.manualReason, getMainStatus),
      );
      manualSlot.hidden = false;
    }
    syncUpdateControls();
  }
  function renderUpdateError(banner: HTMLElement, errorText: UiText): void {
    banner.replaceChildren();
    banner.dataset.state = 'error';
    const body = element('div', 'agy-update-body');
    const summary = element('div', 'agy-update-summary');
    const dot = element('span', 'agy-update-dot');
    dot.setAttribute('aria-hidden', 'true');
    summary.append(dot, element('span', 'agy-update-label', errorText));
    body.append(summary);
    banner.append(body);
  }
  async function checkUpstreamUpdate(manual: boolean): Promise<void> {
    if (isBusyUpdatePhase()) return;
    if (manual) activeCheckManual = true;
    if (updateState.inFlightCheck) {
      if (manual) {
        if (!isBusyUpdatePhase()) updateState.phase = 'checking';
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
        const result = await storageAPI.checkUpstreamUpdate();
        if (seq !== updateState.checkSeq || isBusyUpdatePhase()) return;
        if (!result?.success) {
          if (activeCheckManual) {
            const msg: UiText = nonBlankText(result?.error) || message('updates.checkError');
            updateState.phase = 'error';
            updateState.statusMessage = msg;
            const liveBanner = document.getElementById('agy-update-status');
            if (liveBanner?.isConnected) renderUpdateError(liveBanner, msg);
          }
          return;
        }
        updateState.result = result;
        updateState.statusMessage = undefined;
        updateState.manualCommand = undefined;
        updateState.manualReason = undefined;
        manualSlotsExpanded = false;
        updateState.phase = result.upToDate ? 'up-to-date' : 'idle';
        writeUiPrefs({ ...readUiPrefs(), lastUpdateCheckAt: Date.now(), lastUpdateResult: result });
        const liveBanner = document.getElementById('agy-update-status');
        if (liveBanner?.isConnected) renderUpdateBanner(liveBanner, result);
        if (!result.upToDate && !isCommitSkipped(result)) {
          if (activeCheckManual) dismissedUpdateCommit = undefined;
          renderUpdateToast(result);
        } else {
          dismissUpdateToast();
        }
      } catch (error) {
        if (seq !== updateState.checkSeq || isBusyUpdatePhase()) return;
        if (activeCheckManual) {
          const msg: UiText = formatErrorMessage(error, '') || message('updates.checkError');
          updateState.phase = 'error';
          updateState.statusMessage = msg;
          const liveBanner = document.getElementById('agy-update-status');
          if (liveBanner?.isConnected) renderUpdateError(liveBanner, msg);
        }
      } finally {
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
  function scheduleAutoUpdateCheck(updateBanner: HTMLElement): void {
    if (autoUpdateTimer !== undefined) {
      clearTimeout(autoUpdateTimer);
      autoUpdateTimer = undefined;
    }
    if (isApplyActionLocked()) return;
    const prefs = readUiPrefs();
    if (prefs.autoCheckUpdates !== true) return;
    const now = Date.now();
    if (prefs.lastUpdateResult && prefs.lastUpdateCheckAt && now - prefs.lastUpdateCheckAt < AUTO_UPDATE_TTL_MS) {
      if (updateState.phase === 'idle' || updateState.phase === 'up-to-date') {
        updateState.result = prefs.lastUpdateResult;
      }
      if (updateBanner.isConnected) renderUpdateBanner(updateBanner, prefs.lastUpdateResult);
      if (!prefs.lastUpdateResult.upToDate && !isCommitSkipped(prefs.lastUpdateResult)) {
        renderUpdateToast(prefs.lastUpdateResult);
      }
      return;
    }
    autoUpdateTimer = setTimeout(() => {
      autoUpdateTimer = undefined;
      if (!document.getElementById('agy-update-status')?.isConnected || readUiPrefs().autoCheckUpdates !== true) {
        return;
      }
      void checkUpstreamUpdate(false);
    }, AUTO_UPDATE_DELAY_MS);
  }
  function renderApplyNotice(): void {
    const notice = document.getElementById('agy-apply-notice');
    if (!notice) return;
    const pending = state.pendingApplyNotice;
    if (!pending) {
      notice.hidden = true;
      delete notice.dataset.scope;
      notice.replaceChildren();
      return;
    }
    const section = document.getElementById('agy-custom-models-section');
    const mount = section?.parentElement || findSettingsMount();
    const isStandalone = Boolean(document.getElementById('connection-status')) || !mount || !findRefreshButton(mount);

    notice.dataset.scope = pending.scope;
    notice.hidden = false;

    const copy = element('div', 'agy-apply-notice-copy');
    const dot = element('span', 'agy-apply-notice-dot');
    dot.setAttribute('aria-hidden', 'true');
    const title = element('span', 'agy-apply-notice-title', APPLY_NOTICE_TITLE[pending.scope]);
    let guidance: UiMessage;
    if (pending.scope === 'restart-required') {
      guidance = isStandalone
        ? message('settings.applyGuidanceRestartStandalone')
        : message('settings.applyGuidanceRestartDesktop');
    } else if (pending.scope === 'new-session') {
      guidance = isStandalone
        ? message('settings.applyGuidanceSessionStandalone')
        : message('settings.applyGuidanceSessionDesktop');
    } else {
      guidance = message('settings.applyGuidanceNextRequest');
    }
    const reasonText = pending.reasonMessage ?? (pending.reason || undefined);
    const detailMsg = reasonText
      ? message('settings.applyDetailWithReason', { reason: reasonText, guidance })
      : guidance;
    copy.append(dot, title, element('span', 'agy-muted', detailMsg));

    const actions = element('div', 'agy-apply-notice-actions');
    const dismissBtn = button(
      message('settings.dismiss'),
      () => {
        state.pendingApplyNotice = undefined;
        renderApplyNotice();
      },
      undefined,
      false,
      'xs',
      { bypassBusyGuard: true },
    );
    dismissBtn.classList.add('agy-btn-link');
    const restartActionBtn = button(
      message('settings.restartEllipsis'),
      () => requestRestart(),
      undefined,
      false,
      'xs',
    );
    actions.append(dismissBtn, restartActionBtn);

    notice.replaceChildren(copy, actions);
  }
  function notifyConfigChange(scope: PendingApplyScope, reason: UiText): void {
    const current = state.pendingApplyNotice;
    if (current && APPLY_SCOPE_RANK[current.scope] > APPLY_SCOPE_RANK[scope]) {
      return;
    }
    const formatted = formatUiMessage(reason).trim();
    state.pendingApplyNotice =
      typeof reason === 'string' ? { scope, reason: formatted } : { scope, reason: formatted, reasonMessage: reason };
    renderApplyNotice();
  }
  function requestRestart(): void {
    const mainStatus = document.getElementById('agy-main-status');
    if (updateState.phase === 'applying') {
      if (mainStatus) {
        setStatus(mainStatus, message('settings.restartBlockedUpdating'), true);
      }
      return;
    }
    if (restartPhase !== 'idle') return;
    const isStandalone = Boolean(document.getElementById('connection-status'));
    openConfirmModal(state, {
      title: message('settings.confirmRestartTitle'),
      message: message('settings.confirmRestartMessage'),
      detail: isStandalone
        ? message('settings.confirmRestartDetailStandalone')
        : message('settings.confirmRestartDetailDesktop'),
      confirmLabel: message('settings.restartNow'),
      cancelLabel: message('common.cancel'),
      tone: 'danger',
      onConfirm: async (modalStatus, close) => {
        if (updateState.phase === 'applying') {
          setStatus(modalStatus, message('settings.restartBlockedUpdating'), true);
          return;
        }
        restartPhase = 'restarting';
        syncRestartButton();
        try {
          const result = requireSuccess(await storageAPI.restartRuntime(), message('settings.restartError'));
          state.pendingApplyNotice = undefined;
          renderApplyNotice();
          close();
          const liveStatus = document.getElementById('agy-main-status');
          if (liveStatus) setStatus(liveStatus, nonBlankText(result.message) || message('settings.runtimeReloaded'));
          if (result.mode === 'app-relaunch') {
            restartPhase = 'relaunching';
            syncRestartButton();
          } else {
            restartPhase = 'idle';
            syncRestartButton();
            await state.onModelsChanged();
          }
        } catch (error) {
          restartPhase = 'idle';
          syncRestartButton();
          setStatus(modalStatus, formatErrorMessage(error, '') || message('settings.restartError'), true);
        }
      },
    });
  }
  function isByokGeminiKeyActive(): boolean {
    const settingsRoot = findSettingsRoot();
    if (!settingsRoot) return false;
    const badges = settingsRoot.querySelectorAll<HTMLElement>(
      '[data-testid="api-keys-section"] [data-testid="api-keys-status-badge"]',
    );
    for (const badge of Array.from(badges)) {
      if (isHostByokBadgeActive(badge.textContent)) {
        return true;
      }
    }
    return false;
  }
  function syncByokNotice(): void {
    const notice = document.getElementById('agy-byok-notice');
    if (!notice) return;
    if (!isByokGeminiKeyActive()) {
      if (notice.hidden && notice.childElementCount === 0 && !notice.dataset.state) return;
      notice.hidden = true;
      delete notice.dataset.state;
      notice.replaceChildren();
      return;
    }
    notice.dataset.state = 'active';
    notice.hidden = false;
    if (notice.childElementCount > 0) return;
    const copy = element('div', 'agy-apply-notice-copy');
    const dot = element('span', 'agy-apply-notice-dot');
    dot.setAttribute('aria-hidden', 'true');
    const title = element('span', 'agy-apply-notice-title', message('settings.byokTitle'));
    const detail = element('span', 'agy-muted', message('settings.byokDetail'));
    copy.append(dot, title, detail);
    notice.replaceChildren(copy);
  }
  function injectCustomModelsSection(): void {
    const mount = findSettingsMount();
    const existing = document.getElementById('agy-custom-models-section');
    if (existing && mount && existing.parentElement === mount) {
      syncByokNotice();
      return;
    }
    existing?.remove();
    if (!mount) return;
    installStyles();
    const uiPrefs = readUiPrefs();
    const section = element('section');
    section.id = 'agy-custom-models-section';
    bindUiAttribute(section, 'aria-label', message('settings.sectionAria'));
    protectUiRoot(section);
    section.dataset.configOpen = String(uiPrefs.showConfig);
    const byokNotice = element('div', 'agy-apply-notice agy-byok-notice');
    byokNotice.id = 'agy-byok-notice';
    byokNotice.setAttribute('role', 'status');
    byokNotice.setAttribute('aria-live', 'polite');
    byokNotice.hidden = true;
    const applyNotice = element('div', 'agy-apply-notice');
    applyNotice.id = 'agy-apply-notice';
    applyNotice.setAttribute('role', 'status');
    applyNotice.setAttribute('aria-live', 'polite');
    applyNotice.hidden = true;
    const status = statusNode();
    status.id = 'agy-main-status';
    const header = element('div', 'agy-toolbar');
    const restartBtn = button(message('settings.restart'), () => requestRestart(), status, false, 'sm', {
      keepDisabled: () => restartPhase !== 'idle',
    });
    restartBtn.id = 'agy-restart-runtime';
    attachTooltip(restartBtn, message('settings.restartTooltip'));
    const addModel = button(message('settings.addModel'), () => state.onOpenModelModal(), undefined, true);
    addModel.id = 'agy-add-model';
    attachTooltip(addModel, message('settings.addModelTooltip'));
    const headerActions = element('div', 'agy-actions');
    headerActions.append(restartBtn, addModel);
    header.append(element('h2', '', message('settings.title')), headerActions);
    const sectionHeader = element('div', 'agy-section-header');
    sectionHeader.append(header, element('p', 'agy-section-subtitle', message('settings.subtitle')));

    const controlsCard = element('div', 'agy-card agy-controls-card');
    controlsCard.id = 'agy-controls-card';
    const configSwitch = nativeSwitchRow(
      'agy-toggle-config',
      message('settings.configToolsLabel'),
      message('settings.configToolsDesc'),
      uiPrefs.showConfig,
      (next) => {
        const updated = { ...readUiPrefs(), showConfig: next };
        writeUiPrefs(updated);
        syncConfigToolsVisibility(section, next);
      },
    );
    const disabledSwitch = nativeSwitchRow(
      'agy-toggle-disabled',
      message('settings.showDisabledLabel'),
      message('settings.showDisabledDesc'),
      uiPrefs.showDisabled,
      (next) => {
        const updated = { ...readUiPrefs(), showDisabled: next };
        writeUiPrefs(updated);
        void state.onRenderCustomModelsList();
      },
    );
    const langRow = element('div', 'agy-control-row agy-span-all');
    langRow.id = 'agy-ui-language-row';
    const langCopy = element('label', 'agy-control-copy') as HTMLLabelElement;
    langCopy.htmlFor = 'agy-ui-language';
    const langLabel = element('span', 'agy-control-label', message('settings.languageLabel'));
    langLabel.id = 'agy-ui-language-label';
    const langDesc = element('span', 'agy-muted agy-control-desc', message('settings.languageDesc'));
    langDesc.id = 'agy-ui-language-desc';
    langCopy.append(langLabel, langDesc);
    const langSelect = element('select', 'no-focus-ring') as HTMLSelectElement;
    langSelect.id = 'agy-ui-language';
    langSelect.dataset.agyBypassBusy = 'true';
    langSelect.setAttribute('aria-labelledby', langLabel.id);
    langSelect.setAttribute('aria-describedby', langDesc.id);
    const langChoices: [UiLanguagePref, UiText][] = [
      ['auto', message('settings.languageAuto')],
      ['vi', 'Tiếng Việt'],
      ['en', 'English'],
    ];
    for (const [optVal, optLabel] of langChoices) {
      const option = element('option', '', optLabel) as HTMLOptionElement;
      option.value = optVal;
      langSelect.append(option);
    }
    langSelect.value = getUiLanguagePreference();
    langSelect.addEventListener('change', () => {
      const nextLang = normalizeUiLanguage(langSelect.value);
      langSelect.value = nextLang;
      writeUiPrefs({ ...readUiPrefs(), language: nextLang });
      setUiLanguagePreference(nextLang);
    });
    langRow.append(langCopy, langSelect);
    controlsCard.append(configSwitch.row, disabledSwitch.row, langRow);

    const updateBanner = element('div', 'agy-update-banner');
    updateBanner.id = 'agy-update-status';
    updateBanner.setAttribute('role', 'status');
    updateBanner.setAttribute('aria-live', 'polite');
    const checkUpdateBtn = button(message('updates.check'), () => checkUpstreamUpdate(true), undefined, false, 'sm', {
      keepDisabled: () => updateState.phase === 'checking' || isBusyUpdatePhase(),
    });
    checkUpdateBtn.id = 'agy-check-update';
    attachTooltip(checkUpdateBtn, message('updates.checkTooltip'));
    const autoCheckLabel = element('label', 'agy-update-auto');
    const autoCheckInput = element('input', 'no-focus-ring');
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
    autoCheckLabel.append(autoCheckInput, element('span', '', message('updates.autoCheck')));
    attachTooltip(autoCheckLabel, message('updates.autoCheckTooltip'));
    const updateCard = element('div', 'agy-card agy-update-card');
    const updateRow = element('div', 'agy-row agy-update-row');
    const updateInfo = element('div', 'agy-row-info');
    const updateTitle = element('div', 'agy-row-title');
    updateTitle.append(element('span', 'agy-row-name', 'CustGrav'));
    const headerVersion = updateState.result?.currentVersion || uiPrefs.lastUpdateResult?.currentVersion;
    if (headerVersion) {
      const verTag = element('span', 'agy-update-sha', `v${headerVersion}`);
      verTag.id = 'agy-update-current-version';
      updateTitle.append(verTag);
    }
    updateInfo.append(updateTitle, element('div', 'agy-row-id', `${DEFAULT_UPSTREAM_REPO} · main`));
    const updateActions = element('div', 'agy-actions');
    updateActions.append(autoCheckLabel, checkUpdateBtn);
    updateRow.append(updateInfo, updateActions);
    updateCard.append(updateRow, updateBanner);
    const actions = element('div', 'agy-actions agy-tools-bar');
    actions.append(
      attachTooltip(
        button(message('settings.discoverLocal'), () => state.onDiscoverLocal(), status, false, 'xs'),
        message('settings.discoverLocalTooltip'),
      ),
      attachTooltip(
        button(message('settings.import'), () => state.onOpenImportExport('import'), undefined, false, 'xs'),
        message('settings.importTooltip'),
      ),
      attachTooltip(
        button(message('settings.export'), () => state.onOpenImportExport('export'), undefined, false, 'xs'),
        message('settings.exportTooltip'),
      ),
      attachTooltip(
        button(message('settings.remoteGateway'), () => state.onOpenGateway(), undefined, false, 'xs'),
        message('settings.remoteGatewayTooltip'),
      ),
      attachTooltip(
        button(message('settings.rolesSwarm'), () => state.onOpenOrchestratorRoles(), undefined, false, 'xs'),
        message('settings.rolesSwarmTooltip'),
      ),
      attachTooltip(
        button(message('settings.diagnostics'), () => state.onOpenDiagnostics(), undefined, false, 'xs'),
        message('settings.diagnosticsTooltip'),
      ),
    );
    const configPanel = element('div');
    configPanel.id = 'agy-config-tools-panel';
    configPanel.hidden = !uiPrefs.showConfig;
    configPanel.append(updateCard, actions);

    const search = field(section, message('settings.searchModels'), 'agy-model-search', state.searchTerm, 'search');
    bindUiAttribute(search, 'placeholder', message('settings.searchPlaceholder'));
    search.addEventListener('input', () => {
      state.searchTerm = search.value.trim().toLowerCase();
      void state.onRenderCustomModelsList();
    });
    const content = element('div');
    content.id = 'agy-custom-models-content';
    const fleet = element('div', 'agy-fleet');
    fleet.id = 'agy-google-account-pool-section';
    bindUiAttribute(fleet, 'aria-label', message('fleet.sectionAria'));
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
      } catch {
        updateBanner.replaceChildren();
      }
    } else if (updateState.phase === 'error' && updateState.statusMessage && !updateState.manualCommand) {
      renderUpdateError(updateBanner, updateState.statusMessage);
    } else if (updateState.result) {
      try {
        renderUpdateBanner(updateBanner, updateState.result);
      } catch {
        updateBanner.replaceChildren();
      }
    } else if (uiPrefs.lastUpdateResult) {
      updateState.result = uiPrefs.lastUpdateResult;
      try {
        renderUpdateBanner(updateBanner, uiPrefs.lastUpdateResult);
      } catch {
        updateBanner.replaceChildren();
      }
    }
    syncUpdateControls();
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
  let modelsCacheEpoch = 0;
  let inFlightModelsFetch: Promise<CustomModelEntry[]> | undefined;
  const GATEWAY_SYNC_COOLDOWN_MS = 15_000;
  let lastGatewaySyncAttemptAt = 0;
  let inFlightGatewaySync: Promise<void> | undefined;
  let pageDisposed = false;

  async function maybeSyncGatewayModels(): Promise<void> {
    if (pageDisposed || document.hidden) return;
    if (inFlightGatewaySync) return inFlightGatewaySync;
    const now = Date.now();
    if (lastGatewaySyncAttemptAt > 0 && now - lastGatewaySyncAttemptAt < GATEWAY_SYNC_COOLDOWN_MS) return;
    lastGatewaySyncAttemptAt = now;
    const task = (async () => {
      try {
        const result = await storageAPI.syncGatewayModels({ minIntervalMs: GATEWAY_SYNC_COOLDOWN_MS });
        if (pageDisposed || !result?.changed) return;
        state.customModelsCache.ts = 0;
        modelsCacheEpoch++;
        inFlightModelsFetch = undefined;
        await state.onModelsChanged();
        if (pageDisposed) return;
        const fresh = await getCustomModelsForInjection();
        if (pageDisposed) return;
        syncModelTriggerEffort(fresh);
        broadcastPickerModels(fresh);
        checkModelPickerSearch();
        const summaryParts: UiMessage[] = [];
        if (result.added > 0) summaryParts.push(message('picker.gatewayAdded', { count: result.added }));
        if (result.updated > 0) summaryParts.push(message('picker.gatewayUpdated', { count: result.updated }));
        if (result.removed > 0) summaryParts.push(message('picker.gatewayRemoved', { count: result.removed }));
        let joinedSummary: UiMessage | undefined;
        for (const part of summaryParts) {
          joinedSummary = joinedSummary ? message('common.joinComma', { first: joinedSummary, second: part }) : part;
        }
        const summary: UiText = joinedSummary
          ? message('picker.syncedGatewaySummary', { summary: joinedSummary })
          : message('picker.syncedGateway');
        notifyConfigChange('new-session', summary);
      } catch {
        /* fail-soft when hub or IPC is unavailable */
      }
    })();
    inFlightGatewaySync = task;
    try {
      await task;
    } finally {
      if (inFlightGatewaySync === task) {
        inFlightGatewaySync = undefined;
      }
    }
  }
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
    savingReasoning = false;
    reasoningSaveSeq++;
    pickerSearch?.cleanup();
    pickerSearch = undefined;
    for (const controller of Array.from(secondaryPickers.values())) {
      controller.cleanup();
    }
    secondaryPickers.clear();
    document.querySelectorAll<HTMLElement>('.agy-reasoning-panel').forEach((node) => node.remove());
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
    return !matchesHostLabel('viewUsage', rowOriginalText(row));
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
        if (label && !matchesHostLabel('viewUsage', label)) recordNativeLabel(label);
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
        !matchesHostLabel('viewUsage', rowOriginalText(node)),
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
    if (matchesHostLabelPrefix('orchestratorModel', ariaLabel) || matchesHostLabelPrefix('executorModel', ariaLabel))
      return true;
    const labelledBy = node.getAttribute('aria-labelledby')?.trim();
    if (labelledBy) {
      for (const id of labelledBy.split(/\s+/)) {
        const labelEl = id ? document.getElementById(id) : null;
        if (
          labelEl &&
          (matchesHostLabelPrefix('orchestratorModel', labelEl.textContent) ||
            matchesHostLabelPrefix('executorModel', labelEl.textContent))
        )
          return true;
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
          (matchesHostLabel('orchestratorModel', el.textContent) || matchesHostLabel('executorModel', el.textContent)),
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
    if (
      matchesHostLabelPrefix('thinkingEffort', ariaLabel) ||
      matchesHostLabelPrefix('viewUsage', ariaLabel) ||
      matchesHostLabelPrefix('modelUsage', ariaLabel)
    )
      return true;
    const trigger = findMenuTrigger(candidate);
    if (trigger?.matches('[data-testid="model-selector-view-usage"]')) return true;
    if (trigger && isRowNativeEffortTrigger(trigger)) return true;
    const triggerText = trigger ? rowOriginalText(trigger).trim() : '';
    if (matchesHostLabelPrefix('viewUsage', triggerText) || matchesHostLabelPrefix('thinkingEffort', triggerText))
      return true;
    const hasNativeEffortMarker = Array.from(
      candidate.querySelectorAll<HTMLElement>(
        '[data-testid="orchestrator-picker-effort"], [data-testid="model-selector-effort-option"], [data-testid="model-selector-effort-header"]',
      ),
    ).some((node) => isOwnedByMenu(node, candidate));
    if (hasNativeEffortMarker) return true;
    const firstLeaf = findFirstMenuLeafText(candidate);
    return (
      matchesHostLabel('thinkingEffort', firstLeaf) ||
      matchesHostLabel('modelUsage', firstLeaf) ||
      matchesHostLabel('viewUsage', firstLeaf)
    );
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
    return (
      labels.slice(0, 2).some((label) => matchesHostLabel('model', label)) &&
      labels.some((label) => matchesHostLabel('viewUsage', label))
    );
  }
  function isRowNativeEffortTrigger(row: HTMLElement): boolean {
    if (row.closest('.agy-reasoning-control, .agy-reasoning-panel')) return false;
    if (!row.matches('[role="menuitem"], [role="menuitemradio"], [role="option"]')) return false;
    if (row.matches('[data-testid="model-selector-orchestrator"]')) return false;
    const effortGroup = row.querySelector<HTMLElement>('[data-testid="model-selector-effort-group"]');
    if (effortGroup && !effortGroup.closest('.agy-reasoning-control, .agy-reasoning-panel')) return true;
    if (row.getAttribute('aria-haspopup') !== 'menu') return false;
    const firstLeaf = findFirstMenuLeafText(row);
    if (matchesHostLabel('viewUsage', firstLeaf) || ROLE_SUBMENU_LABEL_RE.test(firstLeaf)) return false;
    const text = rowOriginalText(row).trim();
    if (matchesHostLabel('viewUsage', text) || ROLE_SUBMENU_LABEL_RE.test(text)) return false;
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
      (node) =>
        isOwnedByMenu(node, menu) &&
        !node.children.length &&
        !node.closest('[role="menuitem"], [role="menuitemradio"], [role="option"]') &&
        matchesHostLabel('model', node.textContent),
    );
    let box: HTMLElement | undefined;
    let input: HTMLInputElement | undefined;
    let empty: HTMLElement | undefined;
    if (includeSearch) {
      box = element('div', 'agy-model-search-box');
      protectUiRoot(box);
      input = element('input', 'agy-model-search-input no-focus-ring');
      input.type = 'search';
      bindUiAttribute(input, 'placeholder', message('picker.searchPlaceholder'));
      bindUiAttribute(input, 'aria-label', message('picker.searchAria'));
      empty = element('div', 'agy-model-no-results', message('picker.noMatchingModels'));
      protectUiRoot(empty);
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
      let missingModel = false;
      try {
        const model =
          state.customModelsCache.models.find((entry) => entry.name === modelName) ||
          pickerModels?.find((entry) => entry.name === modelName);
        if (!model) {
          missingModel = true;
          throw new UiError(message('picker.modelUnavailable'));
        }
        const nextEffort = effortValue || undefined;
        requireSuccess(await storageAPI.setReasoningEffort(model, nextEffort), message('picker.saveEffortError'));
        modelsCacheEpoch++;
        inFlightModelsFetch = undefined;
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
            modelsCacheEpoch++;
            inFlightModelsFetch = undefined;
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
        const errMsg: UiText = formatErrorMessage(error, '') || message('picker.saveEffortError');
        const errText = formatUiMessage(errMsg);
        if (!disposed && errorNode.isConnected) {
          setUiElementText(errorNode, errMsg);
        }
        if (
          missingModel ||
          /changed|unavailable|not found|no longer exists|stale|không(?: còn)? khả dụng/i.test(errText)
        ) {
          state.customModelsCache.ts = 0;
          modelsCacheEpoch++;
          inFlightModelsFetch = undefined;
          if (!disposed) {
            void refresh();
          }
        }
      } finally {
        if (saveSeq === reasoningSaveSeq) savingReasoning = false;
        if (disposed && panel.isConnected) {
          panel.remove();
        } else if (panel.isConnected) {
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
      protectUiRoot(panel);
      panel.style.position = 'fixed';
      panel.setAttribute('role', 'menu');
      panel.setAttribute('data-open', '');
      bindUiAttribute(
        panel,
        'aria-label',
        message('picker.thinkingEffortForTitle', { model: entry.displayName || entry.name }),
      );
      const prefersReducedMotion = Boolean(
        typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      );
      if (prefersReducedMotion) {
        panel.setAttribute('data-instant', '');
      } else {
        panel.setAttribute('data-starting-style', '');
      }
      const popoverPanel = panel as HTMLElement & { showPopover?: () => void };
      const showPopover =
        typeof popoverPanel.showPopover === 'function' ? popoverPanel.showPopover.bind(popoverPanel) : undefined;
      if (showPopover) {
        panel.setAttribute('popover', 'manual');
      }
      for (const evt of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
        panel.addEventListener(evt, (e) => e.stopPropagation());
      }
      panel.addEventListener('mouseenter', cancelHoverClose);
      panel.addEventListener('mouseleave', (e) => scheduleHoverClose(e.relatedTarget));
      const panelHeader = element('div', 'agy-reasoning-header');
      const headerTitle = element('span', '', message('picker.thinkingEffort'));
      const tooltipId = `agy-reasoning-tooltip-${sessionId}`;
      const infoIcon = element('button', 'agy-reasoning-info no-focus-ring');
      infoIcon.type = 'button';
      bindUiAttribute(infoIcon, 'aria-label', message('picker.aboutThinkingEffort'));
      infoIcon.setAttribute('aria-expanded', 'false');
      infoIcon.setAttribute('aria-describedby', tooltipId);
      const iconSource = hasNativeModelEffortRow(menu) ? menu : fallbackStyleMenu() || menu;
      infoIcon.append(createInfoIcon(iconSource));
      const infoTooltip = element(
        'div',
        'agy-overlay surface-glass agy-reasoning-tooltip',
        message('picker.thinkingEffortTooltip'),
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
      for (const [value, caption] of reasoningUiOptions(entry, state.providersCache)) {
        const isSelected = currentEffort === value;
        const optionButton = element('button', 'agy-overlay-item agy-reasoning-option no-focus-ring');
        optionButton.type = 'button';
        optionButton.setAttribute('role', 'menuitemradio');
        optionButton.dataset.effort = value;
        optionButton.setAttribute('aria-checked', String(isSelected));
        const optionLabel = value || entry.defaultReasoningEffort ? caption : message('common.effortDefault');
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
      if (showPopover) {
        menu.append(panel);
      } else {
        (document.body || menu).append(panel);
      }
      applyPanelTheme(panel, panelHeader, optionButtons);
      if (showPopover) {
        try {
          showPopover();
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
      if (activePanel?.row === row) {
        activePanel.returnFocusTarget = returnFocusTarget;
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
        protectUiRoot(control);
        control.dataset.modelName = entry.name;
        const valueNode = element('span', 'agy-reasoning-value');
        applyEffortValueStyle(valueNode, row);
        const insideNativeButton = row.tagName === 'BUTTON' || Boolean(row.closest('button'));
        const trigger = insideNativeButton
          ? element('span', 'agy-reasoning-trigger no-focus-ring')
          : element('button', 'agy-reasoning-trigger no-focus-ring');
        const returnFocusTarget = insideNativeButton ? row : trigger;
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
          if (!savingReasoning) toggleReasoningPanel(row, valueNode, trigger, entry.name, returnFocusTarget);
        });
        bindAccessoryToggle(selectedAccessory, row, valueNode, trigger, entry.name);
        trigger.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            if (!savingReasoning) toggleReasoningPanel(row, valueNode, trigger, entry.name, returnFocusTarget);
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            e.stopPropagation();
            if (!savingReasoning) openReasoningPanel(row, valueNode, trigger, entry.name, true, returnFocusTarget);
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
      for (const node of Array.from(displays.keys())) {
        if (!node.isConnected) displays.delete(node);
      }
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
        for (const node of Array.from(displays.keys())) {
          if (node.isConnected) restore(node);
          else displays.delete(node);
        }
        displays.clear();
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
    const effortMsg = message('picker.triggerEffortBadge', { effort: savedEffortMessage(matched) });
    const reusable = existingAll.find((el) => el.parentElement === host);
    const effortEl = reusable || element('span', 'opacity-70 agy-trigger-effort');
    protectUiRoot(effortEl);
    for (const el of existingAll) {
      if (el !== effortEl) el.remove();
    }
    setUiElementText(effortEl, effortMsg);
    if (effortEl.parentElement !== host) host.append(effortEl);
  }
  function syncSettingsCardEffortPill(updated: CustomModelEntry): void {
    const cardRow = Array.from(
      document.querySelectorAll<HTMLElement>('#agy-custom-models-content [data-model-name]'),
    ).find((item) => item.dataset.modelName === updated.name);
    const metaRow = cardRow?.querySelector<HTMLElement>('.agy-row-meta');
    if (!metaRow) return;
    const existingPill =
      metaRow.querySelector<HTMLElement>('.agy-pill[data-custgrav-role="effort-pill"]') ||
      Array.from(metaRow.querySelectorAll<HTMLElement>('.agy-pill')).find((pill) =>
        /^(?:Effort|Mức suy luận):\s/i.test((pill.textContent || '').trim()),
      );
    if (updated.reasoningEffort || updated.defaultReasoningEffort) {
      const nextMsg = message('models.effortPill', { effort: savedEffortMessage(updated) });
      if (existingPill) {
        existingPill.dataset.custgravRole = 'effort-pill';
        setUiElementText(existingPill, nextMsg);
      } else {
        const nextPill = element('span', 'agy-pill', nextMsg);
        nextPill.dataset.custgravRole = 'effort-pill';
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
    if (sourceModels !== undefined) {
      modelsCacheEpoch++;
      inFlightModelsFetch = undefined;
    }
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
          (child.compareDocumentPosition(labelHost) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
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
    '[contenteditable="true"], #agy-byok-notice, #agy-modal-overlay, .agy-modal-overlay, #agy-update-toast, #agy-ui-tooltip, .agy-ui-tooltip, .agy-clipboard-proxy, .agy-custom-model-icon, .agy-trigger-effort, .agy-reasoning-control, .agy-reasoning-panel, .agy-model-search-box, .agy-model-no-results';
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
    if (!target || target.closest(IGNORED_MUTATION_SELECTOR) || target.closest('#agy-custom-models-section'))
      return true;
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
    teardownInjectionObserver?.();
    teardownInjectionObserver = undefined;
    pageDisposed = false;
    injectCustomModelsSection();
    if (!document.body) return;
    syncModelTriggerEffort();
    if (!state.customModelsCache.ts && !document.getElementById('agy-custom-models-section')) {
      void getCustomModelsForInjection();
    }
    checkModelPickerSearch();
    let pending: ReturnType<typeof setTimeout> | undefined;
    let fleetTimer: ReturnType<typeof setInterval> | undefined;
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
    const settingsScopedObserver = new MutationObserver((mutations) => {
      const relevant = mutations.filter((record) => !isIgnoredMutationRecord(record));
      if (!relevant.length) return;
      scheduleSectionCheck();
    });
    const syncSettingsStyleWatchers = () => {
      const settingsRoot = findSettingsRoot();
      const section = document.getElementById('agy-custom-models-section');
      const dialog = section?.closest<HTMLElement>('[role="dialog"]');
      const mount = settingsRoot === document.body ? findSettingsMount() : null;
      const candidates = [settingsRoot, dialog, mount].filter((node): node is HTMLElement =>
        Boolean(node && node !== document.body),
      );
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
      void maybeSyncGatewayModels();
    };
    const onWindowFocus = () => {
      if (document.hidden) return;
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
      disposeUiLocale();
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

  async function getCustomModelsForInjection(): Promise<CustomModelEntry[]> {
    if (Date.now() - state.customModelsCache.ts < 30000) return state.customModelsCache.models;
    if (document.hidden && state.customModelsCache.models.length > 0) return state.customModelsCache.models;
    if (inFlightModelsFetch) return inFlightModelsFetch;
    const epoch = ++modelsCacheEpoch;
    const task = (async (): Promise<CustomModelEntry[]> => {
      try {
        if (!state.providersCache.length) {
          try {
            const presets = assertIpcArray<ProviderPreset>(
              await storageAPI.getPresets(),
              message('models.presetsUnavailable'),
            );
            if (presets.length) state.providersCache = presets;
          } catch {
            /* ignore preset cache load failure */
          }
        }
        const models = assertIpcArray<CustomModelEntry>(
          await storageAPI.getCustomModels(),
          message('models.loadError'),
        );
        if (epoch === modelsCacheEpoch) {
          syncPickerCache(state, models);
          void maybeSyncGatewayModels();
        }
      } catch {
        /* ignore */
      } finally {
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
