/** Native Antigravity theme sampling, SVG icon builders, picker cache, styles, and DOM/modal primitives. */
import {
  ADAPTIVE_ANTHROPIC_PATTERN,
  CustomModelEntry,
  CustomModelsUiPrefs,
  LEGACY_ANTHROPIC_PROVIDERS,
  NO_THINK_PREFIX_PATTERN,
  NativeEffortStyle,
  NativeMenuTokens,
  PICKER_CACHE_KEY,
  PROVIDER_DISPLAY_LABELS,
  PreloadState,
  ProviderPreset,
  STANDARD_DEFAULT_EFFORTS,
  STATIC_ANTHROPIC_PROVIDERS,
  STATIC_GOOGLE_PROVIDERS,
  UI_PREFS_KEY,
} from './types';

export function formatProviderDisplayName(provider: string | undefined): string {
  const raw = String(provider || 'custom').trim();
  if (!raw) return 'Custom Endpoint';
  const known = PROVIDER_DISPLAY_LABELS[raw.toLowerCase()];
  if (known) return known;
  return raw
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => (/^[A-Z0-9]{2,}$/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');
}
const ALLOWED_UPDATE_COMMANDS = new Set([
  'git pull --ff-only && npm run build && custgrav up',
  'git pull --ff-only && npm ci --ignore-scripts && npm run build && custgrav up',
  'npm ci --ignore-scripts && npm run build && custgrav up',
]);
export function sanitizeUpdateCommand(raw: unknown): string {
  if (typeof raw === 'string' && ALLOWED_UPDATE_COMMANDS.has(raw.trim())) return raw.trim();
  return 'git pull --ff-only && npm run build && custgrav up';
}
function isSafeGithubRepoUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    return (
      parsed.origin === 'https://github.com' &&
      !parsed.username &&
      !parsed.password &&
      (parsed.pathname === '/Thanhh2615/CustGrav' || parsed.pathname.startsWith('/Thanhh2615/CustGrav/'))
    );
  } catch {
    return false;
  }
}
function sanitizeCachedUpdateResult(raw: unknown): CustomModelsUiPrefs['lastUpdateResult'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  if (src.success !== true) return undefined;
  const sha = (value: unknown, maxLen = 40): string | undefined =>
    typeof value === 'string' && /^[a-f0-9]{7,40}$/i.test(value.trim()) ? value.trim().slice(0, maxLen) : undefined;
  const text = (value: unknown, maxLen: number): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLen) : undefined;
  const latestCommit = sha(src.latestCommit, 12);
  const currentCommit = sha(src.currentCommit, 12);
  if (!latestCommit && !currentCommit) return undefined;
  const commits = Array.isArray(src.commits)
    ? src.commits
        .slice(0, 8)
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const row = item as Record<string, unknown>;
          const rowSha = sha(row.sha, 12);
          const rowMsg = text(row.message, 200);
          if (!rowSha || !rowMsg) return null;
          const rowDate = text(row.date, 40);
          return { sha: rowSha, message: rowMsg, ...(rowDate ? { date: rowDate } : {}) };
        })
        .filter((item): item is { sha: string; message: string; date?: string } => item !== null)
    : undefined;
  const autoUpdateMode =
    src.autoUpdateMode === 'desktop-staged' ||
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
export function readUiPrefs(): CustomModelsUiPrefs {
  const defaults: CustomModelsUiPrefs = { showConfig: true, showDisabled: true, collapsedGroups: [] };
  try {
    const raw = window.localStorage?.getItem(UI_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<CustomModelsUiPrefs>;
    const prefs: CustomModelsUiPrefs = {
      showConfig: typeof parsed.showConfig === 'boolean' ? parsed.showConfig : true,
      showDisabled: typeof parsed.showDisabled === 'boolean' ? parsed.showDisabled : true,
      collapsedGroups: Array.isArray(parsed.collapsedGroups)
        ? parsed.collapsedGroups.filter((value): value is string => typeof value === 'string')
        : [],
    };
    if (typeof parsed.autoCheckUpdates === 'boolean') prefs.autoCheckUpdates = parsed.autoCheckUpdates;
    if (typeof parsed.skippedCommit === 'string' && /^[a-f0-9]{7,40}$/i.test(parsed.skippedCommit.trim())) {
      prefs.skippedCommit = parsed.skippedCommit.trim().slice(0, 7).toLowerCase();
    }
    if (typeof parsed.lastUpdateCheckAt === 'number' && Number.isFinite(parsed.lastUpdateCheckAt)) {
      prefs.lastUpdateCheckAt = parsed.lastUpdateCheckAt;
    }
    const sanitizedResult = sanitizeCachedUpdateResult(parsed.lastUpdateResult);
    if (sanitizedResult) prefs.lastUpdateResult = sanitizedResult;
    return prefs;
  } catch {
    return defaults;
  }
}
export function writeUiPrefs(prefs: CustomModelsUiPrefs): void {
  try {
    window.localStorage?.setItem(UI_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore localStorage quota/privacy errors */
  }
}
export function syncConfigToolsVisibility(section: HTMLElement, showConfig: boolean): void {
  section.dataset.configOpen = String(showConfig);
  const panel = document.getElementById('agy-config-tools-panel');
  if (panel) panel.hidden = !showConfig;
  for (const node of section.querySelectorAll<HTMLElement>('.agy-group-actions, .agy-row-secondary')) {
    node.hidden = !showConfig;
  }
}
export function nativeSwitchRow(
  id: string,
  labelText: string,
  descriptionText: string,
  checked: boolean,
  onToggle: (next: boolean) => void,
): { row: HTMLElement; button: HTMLButtonElement; desc: HTMLElement } {
  const row = element('div', 'agy-control-row');
  row.id = `${id}-row`;
  const copy = element('div', 'agy-control-copy');
  const label = element('span', 'agy-control-label', labelText);
  label.id = `${id}-label`;
  const desc = element('span', 'agy-muted agy-control-desc', descriptionText);
  desc.id = `${id}-desc`;
  copy.append(label, desc);
  const toggle = element('button', 'agy-switch no-focus-ring') as HTMLButtonElement;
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

const REASONING_EFFORT_DISPLAY: Record<string, string> = {
  '': 'Default',
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
  max: 'Max',
  ultra: 'Ultra',
};
export function isMaskedSecret(value: unknown): boolean {
  return typeof value === 'string' && (value === '********' || /^\*{3,}$/.test(value));
}
export function resolveModelApiFormat(
  model?: Partial<CustomModelEntry>,
  presets?: ProviderPreset[],
): 'openai' | 'openai-responses' | 'anthropic' | 'google' {
  const explicit = typeof model?.apiFormat === 'string' ? model.apiFormat.trim().toLowerCase() : '';
  if (explicit === 'openai' || explicit === 'openai-responses' || explicit === 'anthropic' || explicit === 'google')
    return explicit;
  const provider = typeof model?.provider === 'string' ? model.provider.trim().toLowerCase() : '';
  if (provider === 'openai-responses') return 'openai-responses';
  if (LEGACY_ANTHROPIC_PROVIDERS.has(provider)) return 'anthropic';
  const presetFormat = presets
    ?.find((p) => p.id === provider)
    ?.apiFormat?.trim()
    .toLowerCase();
  if (
    presetFormat === 'openai' ||
    presetFormat === 'openai-responses' ||
    presetFormat === 'anthropic' ||
    presetFormat === 'google'
  )
    return presetFormat;
  if (STATIC_ANTHROPIC_PROVIDERS.has(provider)) return 'anthropic';
  if (STATIC_GOOGLE_PROVIDERS.has(provider)) return 'google';
  return 'openai';
}
export function isOpenRouterModel(model?: Partial<CustomModelEntry>): boolean {
  const provider = typeof model?.provider === 'string' ? model.provider.trim().toLowerCase() : '';
  if (provider === 'openrouter') return true;
  const url = typeof model?.apiUrl === 'string' ? model.apiUrl.trim() : '';
  return /^https:\/\/openrouter\.ai(?:\/|$)/i.test(url);
}
export function reasoningEffortLabel(effort: unknown): string {
  const value = typeof effort === 'string' ? effort.trim() : '';
  return REASONING_EFFORT_DISPLAY[value.toLowerCase()] || value || 'Default';
}
function isAdaptiveAnthropicOverlayModel(
  model: Partial<CustomModelEntry> | undefined,
  presets?: ProviderPreset[],
): boolean {
  if (!model || resolveModelApiFormat(model, presets) !== 'anthropic') return false;
  const rawTarget = (
    (typeof model.externalModelName === 'string' && model.externalModelName.trim()) ||
    (typeof model.name === 'string' && model.name.trim()) ||
    ''
  )
    .trim()
    .replace(/^models\//i, '');
  if (!rawTarget || NO_THINK_PREFIX_PATTERN.test(rawTarget)) return false;
  return ADAPTIVE_ANTHROPIC_PATTERN.test(rawTarget);
}
export function reasoningEffortLevels(model?: Partial<CustomModelEntry>, presets?: ProviderPreset[]): string[] {
  const declared = Array.isArray(model?.supportedReasoningEfforts) ? model.supportedReasoningEfforts : undefined;
  if (declared?.length) {
    return [...new Set(declared)].filter(
      (value): value is string =>
        typeof value === 'string' &&
        value.length > 0 &&
        Object.prototype.hasOwnProperty.call(REASONING_EFFORT_DISPLAY, value),
    );
  }
  const effective = Array.isArray(model?.effectiveReasoningEfforts) ? model.effectiveReasoningEfforts : undefined;
  if (effective?.length) {
    const levels = [...new Set(effective)].filter(
      (value): value is string =>
        typeof value === 'string' &&
        value.length > 0 &&
        Object.prototype.hasOwnProperty.call(REASONING_EFFORT_DISPLAY, value),
    );
    for (const saved of [model?.reasoningEffort, model?.defaultReasoningEffort]) {
      if (
        typeof saved === 'string' &&
        saved &&
        !levels.includes(saved) &&
        Object.prototype.hasOwnProperty.call(REASONING_EFFORT_DISPLAY, saved)
      ) {
        levels.push(saved);
      }
    }
    return levels;
  }
  const format = resolveModelApiFormat(model, presets);
  const allowMax = format === 'anthropic' || isOpenRouterModel(model);
  const adaptiveAnthropic = isAdaptiveAnthropicOverlayModel(model, presets);
  return Object.keys(REASONING_EFFORT_DISPLAY).filter(
    (value) =>
      value &&
      (!adaptiveAnthropic || (value !== 'minimal' && value !== 'xhigh')) &&
      (STANDARD_DEFAULT_EFFORTS.has(value) ||
        (allowMax && value === 'max') ||
        model?.reasoningEffort === value ||
        model?.defaultReasoningEffort === value),
  );
}
export function reasoningOptions(model?: Partial<CustomModelEntry>, presets?: ProviderPreset[]): [string, string][] {
  const declared = Array.isArray(model?.supportedReasoningEfforts) ? model.supportedReasoningEfforts : undefined;
  const levels = reasoningEffortLevels(model, presets);
  return [
    [
      '',
      model?.defaultReasoningEffort
        ? `Default (${reasoningEffortLabel(model.defaultReasoningEffort)})`
        : 'Provider default',
    ],
    ...levels.map((value): [string, string] => [
      value,
      value === 'none' && declared?.length ? 'Off' : reasoningEffortLabel(value),
    ]),
  ];
}
export function savedEffortLabel(model: Partial<CustomModelEntry>): string {
  const current = model.reasoningEffort || model.defaultReasoningEffort;
  return current === 'none' && model.supportedReasoningEfforts?.length ? 'Off' : reasoningEffortLabel(current);
}
export function renderReasoningLabel(value: HTMLElement, trigger: HTMLElement, model: Partial<CustomModelEntry>): void {
  const label = savedEffortLabel(model);
  if (value.dataset.effortLabel !== label) {
    value.dataset.effortLabel = label;
    value.textContent = label;
  }
  if (trigger instanceof HTMLButtonElement) {
    trigger.setAttribute('aria-label', `Thinking effort for ${model.displayName || model.name}: ${label}`);
  } else {
    trigger.removeAttribute('aria-label');
  }
}
export const NATIVE_CHEVRON_RIGHT_PATH = 'M517.85-480l-184-184L376-706.15L602.15-480L376-253.85L333.85-296l184-184Z';
export const NATIVE_SEARCH_PATH =
  'M784-120L532-372q-30,24-69,38t-83,14q-109,0-184.5-75.5T120-580t75.5-184.5T380-840t184.5,75.5T640-580q0,44-14,83t-38,69l252,252l-56,56ZM380-400q75,0 127.5-52.5T560-580t-52.5-127.5T380-760t-127.5,52.5T200-580t52.5,127.5T380-400Z';
export const NATIVE_REFRESH_PATH =
  'M480-160q-134,0-227-93t-93-227t93-227t227-93q69,0 132,28.5T720-690v-110h80v280H520v-80h168q-32-56-87.5-88T480-720q-100,0-170,70t-70,170t70,170t170,70q77,0 139-44t87-116h84q-28,106-114,173t-196,67Z';
const NATIVE_CHECK_PATH =
  'M382-339.38L727.54-684.92q8.92-8.92 20.88-9.12t21.27,9.12T779-663.54t-9.31,21.38l-362.38,363Q396.46-268.31 382-268.31t-25.31-10.85l-167-167q-8.92-8.92-8.81-21.19t9.42-21.58t21.38-9.31t21.38,9.31L382-339.38Z';
const NATIVE_INFO_PATH =
  'M450-290h60V-520H450v230Zm52.92-307.75q9.38-9.29 9.38-23.02t-9.29-23.02T480-653.07t-23.02,9.29t-9.29,23.02t9.38,23.02T480-588.46t22.92-9.29ZM480.07-100q-78.84,0-148.2-29.92T211.18-211.13T129.93-331.76T100-479.93t29.92-148.2t81.21-120.68t120.63-81.25T479.93-860t148.2,29.92t120.68,81.21t81.25,120.63T860-480.07t-29.92,148.2T748.87-211.18T628.24-129.93T480.07-100ZM480-160q134,0 227-93t93-227T707-707T480-800T253-707T160-480t93,227t227,93Zm0-320Z';
let customModelIconSeq = 0;
export function createCustomModelIconSvg(size = 14): SVGSVGElement {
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
  stop1.setAttribute('stop-color', '#34D399');
  const stop2 = document.createElementNS(ns, 'stop');
  stop2.setAttribute('offset', '100%');
  stop2.setAttribute('stop-color', '#22D3EE');
  grad.append(stop1, stop2);
  defs.append(grad);
  svg.append(defs);
  const circles: [string, string, string][] = [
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
export function createCustomModelIconWrap(extraClass = ''): HTMLElement {
  const wrap = element('i', extraClass ? `agy-custom-model-icon ${extraClass}` : 'agy-custom-model-icon');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.append(createCustomModelIconSvg(14));
  return wrap;
}
export function mountCustomRowIcon(row: HTMLElement): () => void {
  const existing = row.querySelector<HTMLElement>('.agy-custom-model-icon');
  if (existing) {
    const existingSlot = existing.parentElement?.hasAttribute('data-agy-icon-slot') ? existing.parentElement : null;
    return () => {
      existing.remove();
      delete row.dataset.agyIconOverlay;
      if (existingSlot) delete existingSlot.dataset.agyIconSlot;
    };
  }
  const hasNativeLeadingMedia = Array.from(row.querySelectorAll<Element>('svg, img')).some(
    (media) =>
      !media.closest(
        '.agy-custom-model-icon, .agy-reasoning-control, .agy-reasoning-panel, [data-agy-effort-accessory], .ml-auto',
      ),
  );
  if (hasNativeLeadingMedia) return () => {};
  const firstChild = Array.from(row.children).find(
    (child): child is HTMLElement =>
      child instanceof HTMLElement &&
      !child.classList.contains('agy-custom-model-icon') &&
      !child.classList.contains('agy-reasoning-control') &&
      !child.classList.contains('agy-reasoning-panel'),
  );
  const isEmptySlot =
    Boolean(firstChild) &&
    !firstChild!.textContent?.trim() &&
    !firstChild!.querySelector('svg, img') &&
    !firstChild!.classList.contains('ml-auto') &&
    !firstChild!.hasAttribute('data-agy-effort-accessory');
  const wrap = createCustomModelIconWrap();
  let mountedSlot: HTMLElement | null = null;
  if (isEmptySlot && firstChild) {
    firstChild.dataset.agyIconSlot = 'true';
    mountedSlot = firstChild;
    firstChild.append(wrap);
  } else if (parseFloat(window.getComputedStyle(row).paddingLeft) >= 24) {
    row.dataset.agyIconOverlay = 'true';
    wrap.dataset.overlay = 'true';
    row.prepend(wrap);
  } else {
    row.prepend(wrap);
  }
  return () => {
    wrap.remove();
    delete row.dataset.agyIconOverlay;
    if (mountedSlot) delete mountedSlot.dataset.agyIconSlot;
  };
}
export function createNativeSvg(pathData: string, size = 14): SVGSVGElement {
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
export function hasNativeAntigravityTheme(): boolean {
  const rootStyle = window.getComputedStyle(document.documentElement);
  const bodyStyle = document.body ? window.getComputedStyle(document.body) : null;
  const secondaryFg =
    rootStyle.getPropertyValue('--secondary-foreground').trim() ||
    bodyStyle?.getPropertyValue('--secondary-foreground').trim() ||
    '';
  const foreground =
    rootStyle.getPropertyValue('--foreground').trim() || bodyStyle?.getPropertyValue('--foreground').trim() || '';
  return Boolean(secondaryFg && foreground);
}
export function isNativeMenuRowSelected(row: HTMLElement): boolean {
  if (row.getAttribute('aria-checked') === 'true' || row.hasAttribute('data-checked')) return true;
  if (row.classList.contains('text-foreground')) return true;
  if (row.querySelector(':scope > .ml-auto.shrink-0 svg, [data-testid="menu-item-check"]')) return true;
  const trailingIconSpans = Array.from(row.querySelectorAll<HTMLElement>(':scope > span')).filter(
    (span) => !span.textContent?.trim() && Boolean(span.querySelector('svg')),
  );
  return trailingIconSpans.length >= 2;
}
export function isOwnedByMenu(node: Element, menu: HTMLElement): boolean {
  return node !== menu && node.closest('[role="menu"], [role="listbox"]') === menu;
}
export function findNativeEffortRow(menu: HTMLElement, requireUnselected = false): HTMLElement | undefined {
  const effortGroupRows = Array.from(menu.querySelectorAll<HTMLElement>('[data-testid="model-selector-effort-group"]'))
    .map((el) => el.closest<HTMLElement>('[role="menuitem"], [role="menuitemradio"]'))
    .filter((row): row is HTMLElement =>
      Boolean(row && isOwnedByMenu(row, menu) && !row.closest('.agy-reasoning-control, .agy-reasoning-panel')),
    );
  const unselectedGroupRow = effortGroupRows.find((row) => !isNativeMenuRowSelected(row));
  if (unselectedGroupRow) return unselectedGroupRow;
  const popupRows = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')).filter(
    (node) =>
      isOwnedByMenu(node, menu) &&
      !node.closest('.agy-reasoning-control, .agy-reasoning-panel') &&
      node.getAttribute('aria-haspopup') === 'menu' &&
      !/^(?:View\s+Usage|Main\s+Agent|Orchestrator)$/i.test(rowOriginalText(node).trim()),
  );
  const unselectedPopupRow = popupRows.find((row) => !isNativeMenuRowSelected(row));
  if (unselectedPopupRow) return unselectedPopupRow;
  if (requireUnselected) return undefined;
  return effortGroupRows[0] || popupRows[0];
}
export function cloneNativeSvg(source: Element): SVGSVGElement | null {
  const svg =
    source.tagName.toLowerCase() === 'svg' ? (source as SVGSVGElement) : source.querySelector<SVGSVGElement>('svg');
  if (!svg) return null;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('aria-hidden', 'true');
  clone.removeAttribute('id');
  clone.removeAttribute('data-testid');
  for (const descendant of clone.querySelectorAll('[id], [data-testid]')) {
    descendant.removeAttribute('id');
    descendant.removeAttribute('data-testid');
  }
  return clone;
}
export function createChevronIcon(menu: HTMLElement): SVGSVGElement {
  const nativeSubRow =
    findNativeEffortRow(menu) ||
    Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')).find(
      (node) =>
        isOwnedByMenu(node, menu) &&
        !node.closest('.agy-reasoning-control, .agy-reasoning-panel') &&
        (node.getAttribute('aria-haspopup') === 'menu' || /^View\s+Usage/i.test(rowOriginalText(node).trim())),
    );
  const nativeSvgs = nativeSubRow ? Array.from(nativeSubRow.querySelectorAll('svg')) : [];
  const candidate = nativeSvgs[nativeSvgs.length - 1];
  const cloned = candidate ? cloneNativeSvg(candidate) : null;
  return cloned || createNativeSvg(NATIVE_CHEVRON_RIGHT_PATH, 14);
}
export function createCheckIcon(menu: HTMLElement): SVGSVGElement {
  const testIdCheck = Array.from(menu.querySelectorAll<Element>('[data-testid="menu-item-check"]')).find(
    (node) => isOwnedByMenu(node, menu) && !node.closest('.agy-reasoning-control, .agy-reasoning-panel'),
  );
  const clonedTestId = testIdCheck ? cloneNativeSvg(testIdCheck) : null;
  if (clonedTestId) return clonedTestId;
  const accessoryCheck = Array.from(menu.querySelectorAll<SVGSVGElement>('[data-agy-effort-accessory] svg')).find(
    (svg) => isOwnedByMenu(svg, menu) && !svg.closest('.agy-reasoning-control, .agy-reasoning-panel'),
  );
  if (accessoryCheck) {
    const clonedAccessory = cloneNativeSvg(accessoryCheck);
    if (clonedAccessory) return clonedAccessory;
  }
  const nativeSelectedRow = Array.from(
    menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]'),
  ).find((node) => {
    if (!isOwnedByMenu(node, menu)) return false;
    if (node.closest('.agy-reasoning-control, .agy-reasoning-panel')) return false;
    if (node.querySelector('.agy-reasoning-control')) return false;
    const hasPopup = node.getAttribute('aria-haspopup');
    if (hasPopup && hasPopup !== 'false') return false;
    const text = rowOriginalText(node).trim();
    if (/^(?:View\s+Usage|Main\s+Agent)$/i.test(text)) return false;
    return Boolean(
      node.querySelector(':scope > .ml-auto.shrink-0 svg') || node.querySelector(':scope > svg:last-child'),
    );
  });
  const nativeRowCheck =
    nativeSelectedRow?.querySelector<SVGSVGElement>(':scope > .ml-auto.shrink-0 svg') ||
    nativeSelectedRow?.querySelector<SVGSVGElement>(':scope > svg:last-child');
  if (nativeRowCheck) {
    const clonedRow = cloneNativeSvg(nativeRowCheck);
    if (clonedRow) return clonedRow;
  }
  const checkedRow = Array.from(menu.querySelectorAll<HTMLElement>('[aria-checked="true"]')).find(
    (node) => isOwnedByMenu(node, menu) && !node.closest('.agy-reasoning-control, .agy-reasoning-panel'),
  );
  const trailingWrap = checkedRow?.querySelector<HTMLElement>(':scope > .ml-auto.shrink-0');
  const trailingCheck = trailingWrap?.querySelector<SVGSVGElement>('svg');
  if (trailingCheck) {
    const clonedTrailing = cloneNativeSvg(trailingCheck);
    if (clonedTrailing) return clonedTrailing;
  }
  return createNativeSvg(NATIVE_CHECK_PATH, 14);
}

export function findFirstTextLeafBefore(root: HTMLElement, stopAt: HTMLElement): HTMLElement | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let current = walker.nextNode();
  while (current) {
    const el = current as HTMLElement;
    if (el === stopAt) break;
    if (!el.children.length && (el.textContent || '').trim()) {
      return el;
    }
    current = walker.nextNode();
  }
  return null;
}
export function sampleNativeMutedEffortStyle(menu: HTMLElement): NativeEffortStyle {
  const nativeSubRow = findNativeEffortRow(menu);
  if (!nativeSubRow) return {};
  const effortSpan = Array.from(nativeSubRow.querySelectorAll<HTMLElement>('span, div')).find(
    (el) =>
      !el.children.length &&
      /^(Minimal|Low|Medium|High|Extra High|Extra|XHigh|Max|Ultra|Off)$/i.test(el.textContent?.trim() || ''),
  );
  if (!effortSpan) return {};
  const computed = window.getComputedStyle(effortSpan);
  const rowComputed = window.getComputedStyle(nativeSubRow);
  let effectiveOpacity = 1;
  for (let node: HTMLElement | null = effortSpan; node && node !== nativeSubRow; node = node.parentElement) {
    const rawOpacity = Number(window.getComputedStyle(node).opacity);
    if (!Number.isNaN(rawOpacity)) {
      effectiveOpacity *= rawOpacity;
    }
  }
  const result: NativeEffortStyle = {};
  // Preserve color inheritance on custom rows unless the native effort label explicitly sets a distinct color.
  if (computed.color && rowComputed.color && computed.color !== rowComputed.color) {
    result.color = computed.color;
  }
  if (effectiveOpacity < 0.99) {
    result.opacity = String(Number(effectiveOpacity.toFixed(3)));
  }
  if (computed.fontSize) result.fontSize = computed.fontSize;
  if (computed.fontWeight) result.fontWeight = computed.fontWeight;
  if (computed.fontFamily) result.fontFamily = computed.fontFamily;
  if (computed.lineHeight) result.lineHeight = computed.lineHeight;
  if (computed.letterSpacing && computed.letterSpacing !== 'normal') result.letterSpacing = computed.letterSpacing;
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

export function readTextExcluding(node: Node, shouldSkip: (el: HTMLElement) => boolean): string {
  let text = '';
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      text += child.textContent || '';
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as HTMLElement;
      if (shouldSkip(el)) continue;
      text += readTextExcluding(el, shouldSkip);
    }
  }
  return text;
}
export function rowOriginalText(node: Node): string {
  return readTextExcluding(
    node,
    (el) =>
      el.classList.contains('agy-custom-model-icon') ||
      el.classList.contains('agy-trigger-effort') ||
      el.classList.contains('agy-reasoning-control') ||
      el.classList.contains('agy-reasoning-panel'),
  );
}

export function sampleNativeMenuTokens(menu: HTMLElement, headerEl: HTMLElement | undefined): NativeMenuTokens {
  const tokens: NativeMenuTokens = {};
  const menuStyle = window.getComputedStyle(menu);
  const allRows = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')).filter(
    (node) =>
      isOwnedByMenu(node, menu) &&
      !node.closest('.agy-reasoning-control, .agy-reasoning-panel') &&
      !node.querySelector('.agy-reasoning-control') &&
      !/^(?:View\s+Usage|Main\s+Agent)$/i.test(rowOriginalText(node).trim()),
  );
  const unselectedRow =
    findNativeEffortRow(menu, true) ||
    allRows.find((node) => !isNativeMenuRowSelected(node) && node.getAttribute('aria-haspopup') === 'menu') ||
    allRows.find((node) => !isNativeMenuRowSelected(node));
  if (unselectedRow) {
    const rowStyle = window.getComputedStyle(unselectedRow);
    if (rowStyle.paddingTop && rowStyle.paddingTop !== '0px') tokens.itemPaddingTop = rowStyle.paddingTop;
    if (rowStyle.paddingRight && rowStyle.paddingRight !== '0px') tokens.itemPaddingRight = rowStyle.paddingRight;
    if (rowStyle.paddingBottom && rowStyle.paddingBottom !== '0px') tokens.itemPaddingBottom = rowStyle.paddingBottom;
    if (rowStyle.paddingLeft && rowStyle.paddingLeft !== '0px') tokens.itemPaddingLeft = rowStyle.paddingLeft;
    if (rowStyle.borderRadius && rowStyle.borderRadius !== '0px') tokens.itemBorderRadius = rowStyle.borderRadius;
    const firstLeaf = Array.from(unselectedRow.querySelectorAll<HTMLElement>('span, div')).find(
      (el) => !el.children.length && (el.textContent || '').trim(),
    );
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
    const firstLeaf = Array.from(selectedRow.querySelectorAll<HTMLElement>('span, div')).find(
      (el) => !el.children.length && (el.textContent || '').trim(),
    );
    const leafStyle = firstLeaf ? window.getComputedStyle(firstLeaf) : null;
    tokens.selectedColor = leafStyle?.color || selStyle.color || undefined;
  }
  if (headerEl) {
    const hStyle = window.getComputedStyle(headerEl);
    if (hStyle.fontSize) tokens.headerFontSize = hStyle.fontSize;
    if (hStyle.fontWeight) tokens.headerFontWeight = hStyle.fontWeight;
    if (hStyle.fontFamily) tokens.headerFontFamily = hStyle.fontFamily;
    if (hStyle.lineHeight) tokens.headerLineHeight = hStyle.lineHeight;
    if (hStyle.color) tokens.headerColor = hStyle.color;
    if (hStyle.opacity && hStyle.opacity !== '1') tokens.headerOpacity = hStyle.opacity;
  }
  return tokens;
}
export function createInfoIcon(menu: HTMLElement): SVGSVGElement {
  const allSvgs = Array.from(menu.querySelectorAll<SVGSVGElement>('svg')).filter(
    (svg) =>
      isOwnedByMenu(svg, menu) && !svg.closest('.agy-custom-model-icon, .agy-reasoning-control, .agy-reasoning-panel'),
  );
  const nativeBadgeInfo = allSvgs.find((svg) => {
    if (svg.closest('[data-tooltip-id]')) return true;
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
  return createNativeSvg(NATIVE_INFO_PATH, 13);
}
export function projectPickerModel(model: CustomModelEntry): Omit<CustomModelEntry, 'apiKey'> {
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
      ? model.supportedReasoningEfforts.filter((value): value is string => typeof value === 'string')
      : undefined,
    effectiveReasoningEfforts: Array.isArray(model.effectiveReasoningEfforts)
      ? model.effectiveReasoningEfforts.filter((value): value is string => typeof value === 'string')
      : undefined,
    nativeCatalogId: model.nativeCatalogId,
    nativeModelId: model.nativeModelId,
    nativePickerAvailable: model.nativePickerAvailable,
  };
}
export function readPickerModelCache(): CustomModelEntry[] {
  try {
    const raw = window.sessionStorage?.getItem(PICKER_CACHE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: CustomModelEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const record = item as Record<string, unknown>;
      if (typeof record.name !== 'string' || !record.name.trim()) continue;
      if (
        typeof record.provider !== 'string' ||
        typeof record.apiUrl !== 'string' ||
        typeof record.externalModelName !== 'string'
      )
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
        defaultReasoningEffort:
          typeof record.defaultReasoningEffort === 'string' ? record.defaultReasoningEffort : undefined,
        supportedReasoningEfforts: Array.isArray(record.supportedReasoningEfforts)
          ? record.supportedReasoningEfforts.filter((value): value is string => typeof value === 'string')
          : undefined,
        effectiveReasoningEfforts: Array.isArray(record.effectiveReasoningEfforts)
          ? record.effectiveReasoningEfforts.filter((value): value is string => typeof value === 'string')
          : undefined,
        nativeCatalogId: typeof record.nativeCatalogId === 'string' ? record.nativeCatalogId : undefined,
        nativeModelId: typeof record.nativeModelId === 'string' ? record.nativeModelId : undefined,
        nativePickerAvailable:
          typeof record.nativePickerAvailable === 'boolean' ? record.nativePickerAvailable : undefined,
      });
    }
    return valid;
  } catch {
    return [];
  }
}
export function writePickerModelCache(models: CustomModelEntry[]): void {
  try {
    const projected = models
      .filter((entry) => entry && entry.enabled !== false)
      .map((entry) => projectPickerModel(entry));
    window.sessionStorage?.setItem(PICKER_CACHE_KEY, JSON.stringify(projected));
  } catch {
    /* ignore sessionStorage quota/privacy errors */
  }
}
export function syncPickerCache(state: PreloadState, models: CustomModelEntry[]): void {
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
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}
export function setStatus(target: HTMLElement, text: string, error = false): void {
  target.textContent = text;
  target.className = `agy-status${error ? ' agy-error' : ''}`;
}
export function statusNode(): HTMLElement {
  const node = element('div', 'agy-status');
  node.setAttribute('role', 'status');
  node.setAttribute('aria-live', 'polite');
  return node;
}
export function supportsReasoningEffort(model: Partial<CustomModelEntry>, presets?: ProviderPreset[]): boolean {
  if (model.enabled === false || model.nativePickerAvailable === false || model.supportsThinking === false)
    return false;
  const extName = typeof model.externalModelName === 'string' ? model.externalModelName.trim() : '';
  const rawName = typeof model.name === 'string' ? model.name.trim().replace(/^models\//i, '') : '';
  if (NO_THINK_PREFIX_PATTERN.test(extName) || NO_THINK_PREFIX_PATTERN.test(rawName)) return false;
  if (Array.isArray(model.effectiveReasoningEfforts) && model.effectiveReasoningEfforts.length === 0) return false;
  const format = resolveModelApiFormat(model, presets);
  return format === 'openai' || format === 'openai-responses' || format === 'anthropic' || format === 'google';
}
let isActionBusy: () => boolean = () => false;
export function setActionBusyGuard(guard: () => boolean): void {
  isActionBusy = guard;
}
export function button(
  label: string,
  action: () => void | Promise<void>,
  status?: HTMLElement,
  primary = false,
  size: 'sm' | 'xs' = 'sm',
): HTMLButtonElement {
  const node = element('button', `agy-btn agy-button agy-button-${size}${primary ? ' agy-primary' : ''}`, label);
  node.type = 'button';
  node.addEventListener('click', async () => {
    // Fleet saves read and replace complete model records. Other settings
    // actions must not submit an older record while that transaction is pending.
    if (node.disabled || isActionBusy()) return;
    node.disabled = true;
    try {
      await action();
    } catch (error) {
      const target = status || document.getElementById('agy-main-status');
      if (target) setStatus(target, error instanceof Error ? error.message : String(error), true);
    } finally {
      node.disabled = false;
    }
  });
  return node;
}
export function field(parent: HTMLElement, title: string, id: string, value = '', type = 'text'): HTMLInputElement {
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
export function selectField(
  parent: HTMLElement,
  title: string,
  id: string,
  options: [string, string][],
  value: string,
): HTMLSelectElement {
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
export function jsonField(parent: HTMLElement, title: string, id: string, value: unknown): HTMLTextAreaElement {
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
export function textAreaField(
  parent: HTMLElement,
  title: string,
  id: string,
  value: unknown,
  placeholder: string,
): HTMLTextAreaElement {
  const label = element('label', 'agy-field');
  label.htmlFor = id;
  label.append(element('span', '', title));
  const input = element('textarea', 'no-focus-ring');
  input.id = id;
  input.rows = 3;
  input.value = typeof value === 'string' ? value : '';
  input.placeholder = placeholder;
  label.append(input);
  parent.append(label);
  return input;
}
export function attachFieldInfo(control: HTMLElement, tipText: string): void {
  const label = control.closest('label.agy-field');
  const titleNode = label?.firstElementChild;
  if (!label || !titleNode) return;
  let head = label.querySelector<HTMLElement>(':scope > .agy-field-head');
  if (!head) {
    head = element('span', 'agy-field-head');
    label.insertBefore(head, titleNode);
    head.append(titleNode);
  }
  const infoBtn = element('button', 'agy-field-info') as HTMLButtonElement;
  infoBtn.type = 'button';
  infoBtn.setAttribute('aria-label', `About ${titleNode.textContent || 'field'}`);
  infoBtn.append(createNativeSvg(NATIVE_INFO_PATH, 14));
  infoBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  attachTooltip(infoBtn, tipText);
  head.append(infoBtn);
}
export function createFormSection(parent: HTMLElement, title: string, tipText?: string): HTMLElement {
  const section = element('section', 'agy-form-section');
  const head = element('div', 'agy-form-section-head');
  const heading = element('h3', 'agy-form-section-title', title);
  head.append(heading);
  if (tipText) {
    const infoBtn = element('button', 'agy-field-info') as HTMLButtonElement;
    infoBtn.type = 'button';
    infoBtn.setAttribute('aria-label', `About ${title}`);
    infoBtn.append(createNativeSvg(NATIVE_INFO_PATH, 14));
    attachTooltip(infoBtn, tipText);
    head.append(infoBtn);
  }
  section.append(head);
  parent.append(section);
  return section;
}
export interface SegmentedTabItem {
  id: string;
  label: string;
  panel: HTMLElement;
}
export function createSegmentedTabs(
  items: SegmentedTabItem[],
  initialId?: string,
): { nav: HTMLElement; select: (id: string, moveFocus?: boolean) => void; activeId: () => string } {
  const nav = element('div', 'agy-tabs');
  nav.setAttribute('role', 'tablist');
  const buttons: { id: string; btn: HTMLButtonElement; panel: HTMLElement }[] = [];
  let current = items.some((item) => item.id === initialId) ? (initialId as string) : items[0]?.id || '';
  const apply = (id: string, moveFocus = false) => {
    current = id;
    for (const entry of buttons) {
      const active = entry.id === id;
      entry.btn.setAttribute('aria-selected', String(active));
      entry.btn.tabIndex = active ? 0 : -1;
      entry.panel.hidden = !active;
      if (active && moveFocus) entry.btn.focus();
    }
  };
  for (const item of items) {
    const tabId = `agy-tab-${item.id}`;
    const panelId = `agy-tabpanel-${item.id}`;
    const btn = element('button', 'agy-tab') as HTMLButtonElement;
    btn.type = 'button';
    btn.id = tabId;
    btn.textContent = item.label;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-controls', panelId);
    item.panel.id = panelId;
    item.panel.setAttribute('role', 'tabpanel');
    item.panel.setAttribute('aria-labelledby', tabId);
    item.panel.classList.add('agy-tab-panel');
    btn.addEventListener('click', () => apply(item.id));
    btn.addEventListener('keydown', (event) => {
      const idx = buttons.findIndex((entry) => entry.id === item.id);
      if (idx < 0) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        apply(buttons[(idx + 1) % buttons.length].id, true);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        apply(buttons[(idx - 1 + buttons.length) % buttons.length].id, true);
      } else if (event.key === 'Home') {
        event.preventDefault();
        apply(buttons[0].id, true);
      } else if (event.key === 'End') {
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
export function readJson(input: HTMLTextAreaElement, title: string): Record<string, unknown> | undefined {
  if (!input.value.trim()) return undefined;
  try {
    const value = JSON.parse(input.value);
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error();
    return value;
  } catch {
    throw new Error(`${title} must be a JSON object.`);
  }
}
export function readNumber(input: HTMLInputElement, title: string, minimum = 0): number | undefined {
  if (!input.value.trim()) return undefined;
  const value = Number(input.value);
  if (!Number.isSafeInteger(value) || value < minimum)
    throw new Error(`${title} must be a whole number of at least ${minimum}.`);
  return value;
}
export function validUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Enter a complete http:// or https:// API URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Use an HTTP or HTTPS URL. Enter credentials in the API key field.');
  return value.trim();
}
export function installStyles(): void {
  if (document.getElementById('agy-manager-style')) return;
  const style = element('style');
  style.id = 'agy-manager-style';
  style.textContent = `
    #agy-custom-models-section,#agy-modal-overlay,#agy-update-toast{font-family:var(--font-sans,inherit);font-size:var(--text-base,14px);line-height:var(--text-base--line-height,1.428571);font-weight:var(--font-weight-normal,400);color:var(--foreground,#ededed);box-sizing:border-box}
    #agy-custom-models-section *,#agy-modal-overlay *,#agy-update-toast *{box-sizing:border-box}
    #agy-custom-models-section [hidden],#agy-modal-overlay [hidden],#agy-update-toast[hidden],#agy-update-toast [hidden]{display:none!important}
    .agy-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
    #agy-custom-models-section{margin:16px 0 0;padding:0;border:none;border-radius:0;background:transparent;min-width:0;display:flex;flex-direction:column;gap:16px}
    .agy-section-header{display:flex;flex-direction:column;gap:4px}
    #agy-custom-models-section h2,#agy-custom-models-section h3{font-size:var(--text-base,14px);line-height:var(--text-base--line-height,1.428571);margin:0;color:var(--foreground,#ededed);font-weight:var(--font-weight-medium,500);letter-spacing:0;--agy-gsf-wdth:94}
    #agy-modal-overlay h2{font-size:var(--text-lg,16px);line-height:var(--text-lg--line-height,1.5);margin:0;color:var(--foreground,#ededed);font-weight:var(--font-weight-medium,500);letter-spacing:0}
    .agy-toolbar,.agy-actions,.agy-group-heading,.agy-row,.agy-row-top{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
    .agy-toolbar{justify-content:space-between;margin:0}
    .agy-section-subtitle{margin:0;color:var(--muted-foreground,#8b8c94);font-size:var(--text-sm,12px);line-height:1.333333;font-weight:var(--font-weight-normal,400)}
    .agy-actions{margin:0;gap:8px}
    #agy-custom-models-section>.agy-actions{margin:0}
    .agy-muted{margin:0;color:var(--muted-foreground,#8b8c94);font-size:var(--text-sm,12px);line-height:1.4;font-weight:var(--font-weight-normal,400);overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
    .agy-controls-card,.agy-group-card,.agy-update-card,.agy-empty-card{border:1px solid var(--card-border,var(--border,rgb(255 255 255 / 0.08)));border-radius:var(--radius-xl,12px);background:color-mix(in srgb,var(--card,#161618) 65%,transparent);overflow:hidden}
    .agy-controls-card{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
    .agy-control-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 16px;border-left:1px solid var(--border,rgb(255 255 255 / 0.06))}
    .agy-controls-card>.agy-control-row:first-child{border-left:none}
    .agy-control-copy{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 auto}
    .agy-control-label{font-size:var(--text-compact,13px);line-height:1.38;font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed)}
    .agy-control-desc{font-size:var(--text-sm,12px);line-height:1.333333}
    .agy-switch{appearance:none;position:relative;display:inline-flex;align-items:center;width:32px;height:18px;padding:0;border:none;border-radius:9999px;background-color:var(--secondary,rgb(255 255 255 / 0.14));cursor:pointer;flex-shrink:0;transition:background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-switch[aria-checked="true"]{background-color:var(--primary,#2f71e3)}
    .agy-switch-thumb{display:inline-block;width:14px;height:14px;border-radius:9999px;background-color:#ffffff;box-shadow:0 1px 2px rgb(0 0 0 / 0.24);transform:translateX(2px);transition:transform 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-switch[aria-checked="true"] .agy-switch-thumb{transform:translateX(16px)}
    .agy-switch:focus-visible,.agy-group-toggle:focus-visible,.agy-tab:focus-visible,.agy-field-info:focus-visible{outline:2px solid var(--nux-focus-ring,var(--focus-ring-color,color-mix(in srgb,var(--primary,#2f71e3) 50%,transparent)));outline-offset:2px}
    #agy-config-tools-panel{display:flex;flex-direction:column;gap:12px}
    .agy-tools-bar{display:flex;align-items:center;flex-wrap:wrap;gap:4px;padding:4px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);background:color-mix(in srgb,var(--card,#161618) 45%,transparent)}
    #agy-custom-models-section[data-config-open="false"] .agy-group-actions,#agy-custom-models-section[data-config-open="false"] .agy-row-secondary{display:none!important}
    #agy-custom-models-content{display:flex;flex-direction:column;gap:16px}
    .agy-group{display:flex;flex-direction:column;gap:8px;margin:0;border-top:none;padding-top:0}
    .agy-group-heading{justify-content:space-between;align-items:center;margin:0;gap:12px;padding:0 4px}
    .agy-group-header-info{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 220px}
    .agy-group-title-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .agy-group-toggle{appearance:none;display:inline-flex;align-items:center;gap:8px;padding:0;margin:0;border:none;border-radius:4px;background:transparent;color:var(--foreground,#ededed);cursor:pointer;text-align:left}
    .agy-group-chevron{color:var(--muted-foreground,#8b8c94);transition:transform 140ms cubic-bezier(0.22,1,0.36,1);transform:rotate(90deg);flex-shrink:0}
    .agy-group-toggle[aria-expanded="false"] .agy-group-chevron{transform:rotate(0deg)}
    .agy-group-endpoint{padding-left:24px;font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:11px;letter-spacing:0.01em}
    .agy-badge{display:inline-flex;align-items:center;padding:0;border-radius:4px;border:none;background:transparent;color:var(--muted-foreground,#8b8c94);font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:11px;line-height:1.3;font-weight:var(--font-weight-normal,400);font-variant-numeric:tabular-nums}
    .agy-group-count::before{content:"·";margin-right:8px;opacity:0.45}
    .agy-empty-card{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 16px;flex-wrap:wrap}
    #agy-custom-models-content .agy-row{flex-direction:column;align-items:stretch;gap:8px;border:none;border-top:1px solid var(--border,rgb(255 255 255 / 0.06));border-radius:0;padding:12px 16px;margin:0;background:transparent;transition:background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-update-card>.agy-row{justify-content:space-between;align-items:center;gap:8px 16px;border:none;border-radius:0;padding:12px 16px;margin:0;background:transparent}
    .agy-row-top{justify-content:space-between;align-items:center;gap:8px 16px}
    .agy-group-card>.agy-row:first-child{border-top:none}
    .agy-row:hover{background:color-mix(in srgb,var(--foreground,#ededed) 2.5%,transparent)}
    #agy-modal-overlay .agy-row{border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);padding:8px 12px;margin-top:8px;background:var(--muted,rgb(255 255 255 / 0.04))}
    .agy-row-info{flex:1 1 240px;min-width:160px;display:flex;flex-direction:column;gap:4px;overflow-wrap:anywhere}
    .agy-row-title{display:flex;align-items:center;gap:8px;font-size:var(--text-base,14px);font-weight:var(--font-weight-medium,500);line-height:1.35;color:var(--foreground,#ededed)}
    .agy-row-name{font-weight:var(--font-weight-medium,500);color:inherit}
    .agy-row[data-enabled="false"] .agy-row-title{color:var(--muted-foreground,#8b8c94);font-weight:var(--font-weight-normal,400)}
    .agy-row[data-enabled="false"] .agy-row-name{font-weight:var(--font-weight-normal,400)}
    .agy-row-sub{display:flex;align-items:center;gap:0;flex-wrap:wrap;row-gap:4px}
    .agy-row-id{font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:var(--text-sm,12px);line-height:1.333333;margin:0;color:var(--muted-foreground,#8b8c94)}
    .agy-row-meta{display:inline-flex;align-items:center;gap:0;flex-wrap:wrap;row-gap:4px}
    .agy-pill{display:inline-flex;align-items:center;gap:4px;padding:0;border:none;border-radius:0;background:transparent;font-size:var(--text-sm,12px);line-height:1.333333;font-weight:var(--font-weight-normal,400);color:var(--secondary-foreground,#bcbdc6);font-variant-numeric:tabular-nums}
    .agy-row-meta>.agy-pill::before{content:"·";margin:0 8px;color:var(--muted-foreground,#8b8c94);opacity:0.45}
    .agy-pill-status[data-enabled="true"]{color:var(--success,#4cc38a)}
    .agy-pill-status[data-enabled="false"]{color:var(--muted-foreground,#8b8c94)}
    .agy-pill-accent{color:var(--primary,#4d8df6);font-weight:var(--font-weight-medium,500)}
    .agy-row-primary{flex-shrink:0;gap:8px}
    .agy-row-secondary{display:flex;align-items:center;gap:4px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--border,rgb(255 255 255 / 0.06))}
    .agy-action-sep{width:1px;height:12px;margin:0 4px;background:var(--border,rgb(255 255 255 / 0.1));flex-shrink:0}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:4px;font-family:var(--font-sans,inherit);font-size:var(--text-compact,13px);font-weight:var(--font-weight-medium,500);line-height:1;height:28px;padding:0 12px;color:var(--secondary-foreground,#bcbdc6);background-color:var(--secondary,rgb(255 255 255 / 0.075));border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-md,6px);cursor:pointer;white-space:nowrap;user-select:none;transition:background-color 140ms cubic-bezier(0.22,1,0.36,1),border-color 140ms cubic-bezier(0.22,1,0.36,1),color 140ms cubic-bezier(0.22,1,0.36,1),opacity 140ms cubic-bezier(0.22,1,0.36,1),transform 120ms cubic-bezier(0.22,1,0.36,1)}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn svg{width:14px;height:14px;flex-shrink:0;opacity:0.78}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn:active:not(:disabled){transform:scale(0.98)}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn.agy-button-xs{height:24px;padding:0 8px;font-size:var(--text-sm,12px);gap:4px}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-ghost{background-color:transparent;border-color:transparent;color:var(--muted-foreground,#8b8c94)}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-ghost:hover{background-color:color-mix(in srgb,var(--foreground,#ededed) 8%,transparent);border-color:var(--border,rgb(255 255 255 / 0.08));color:var(--foreground,#ededed)}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-state-on{background-color:color-mix(in srgb,var(--success,#4cc38a) 12%,transparent);border-color:color-mix(in srgb,var(--success,#4cc38a) 26%,transparent);color:var(--success,#4cc38a)}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-role-on{color:var(--primary,#4d8df6);border-color:color-mix(in srgb,var(--primary,#2f71e3) 34%,transparent);background-color:color-mix(in srgb,var(--primary,#2f71e3) 12%,transparent)}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-link{background:transparent;border-color:transparent;color:var(--muted-foreground,#8b8c94);padding:0 4px;font-weight:var(--font-weight-normal,400)}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-link:hover{background:transparent;border-color:transparent;color:var(--foreground,#ededed)}
    .agy-ui-tooltip{box-sizing:border-box;position:fixed;inset:auto;z-index:1000001;max-width:280px;padding:8px 12px;border:1px solid var(--glass-border,var(--border,rgb(255 255 255 / 0.12)));border-radius:var(--radius-lg,8px);background-color:var(--glass,var(--card,#161618));color:var(--secondary-foreground,#bcbdc6);font-family:var(--font-sans,inherit);font-size:var(--text-sm,12px);line-height:1.45;font-weight:var(--font-weight-normal,400);box-shadow:inset 0 1px 0 var(--glass-highlight,rgb(255 255 255 / 0.08)),var(--glass-shadow,0 8px 20px rgb(0 0 0 / 0.36));pointer-events:none;white-space:normal}
    .agy-ui-tooltip[hidden]{display:none!important}
    .agy-row-secondary .agy-btn-danger{margin-left:auto}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn:hover{color:var(--foreground,#ededed);background-color:color-mix(in srgb,var(--foreground,#ededed) 12%,transparent);border-color:color-mix(in srgb,var(--foreground,#ededed) 14%,transparent)}
    #agy-custom-models-section .agy-tools-bar .agy-btn.agy-button-xs{background-color:transparent;border-color:transparent;color:var(--secondary-foreground,#bcbdc6);height:28px;padding:0 12px;border-radius:4px}
    #agy-custom-models-section .agy-tools-bar .agy-btn.agy-button-xs:hover{background-color:color-mix(in srgb,var(--foreground,#ededed) 8%,transparent);border-color:transparent;color:var(--foreground,#ededed)}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-state-on:hover{background-color:color-mix(in srgb,var(--success,#4cc38a) 20%,transparent);border-color:color-mix(in srgb,var(--success,#4cc38a) 38%,transparent);color:var(--success,#4cc38a)}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn.agy-btn-ghost.agy-btn-role-on:hover{color:var(--primary,#4d8df6);border-color:color-mix(in srgb,var(--primary,#2f71e3) 48%,transparent);background-color:color-mix(in srgb,var(--primary,#2f71e3) 20%,transparent)}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn-danger:hover{color:var(--error,#e5484d)!important;border-color:color-mix(in srgb,var(--error,#e5484d) 28%,transparent)!important;background-color:color-mix(in srgb,var(--error,#e5484d) 12%,transparent)!important}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-primary{background-color:var(--primary,#2f71e3);border-color:color-mix(in srgb,var(--primary,#2f71e3) 80%,#ffffff 20%);color:var(--primary-foreground,#ffffff);box-shadow:inset 0 1px 0 rgb(255 255 255 / 0.14)}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-primary:hover{background-color:var(--primary,#2f71e3);border-color:color-mix(in srgb,var(--primary,#2f71e3) 80%,#ffffff 20%);color:var(--primary-foreground,#ffffff);opacity:0.92}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn-contrast{background-color:var(--foreground,#ededed);border-color:var(--foreground,#ededed);color:var(--card,#141415);box-shadow:inset 0 1px 0 rgb(255 255 255 / 0.25)}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn-contrast:hover{background-color:var(--foreground,#ededed);border-color:var(--foreground,#ededed);color:var(--card,#141415);opacity:0.9}
    :where(#agy-custom-models-section,#agy-modal-overlay,#agy-update-toast) .agy-btn:disabled{opacity:0.48;cursor:wait}
    #agy-custom-models-section :focus-visible:not(.no-focus-ring),#agy-modal-overlay :focus-visible:not(.no-focus-ring),#agy-update-toast :focus-visible:not(.no-focus-ring){outline:2px solid var(--nux-focus-ring,var(--focus-ring-color,color-mix(in srgb,var(--primary,#2f71e3) 50%,transparent)));outline-offset:2px}
    .agy-status{color:var(--success,#4cc38a);font-size:var(--text-sm,12px);line-height:1.4;margin-top:4px;white-space:pre-wrap;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.agy-status:empty{display:none;margin:0}.agy-error{color:var(--error,#e5484d)}
    .agy-update-card>.agy-row:first-child{border-top:none}
    .agy-update-auto{display:inline-flex;align-items:center;gap:8px;font-size:var(--text-sm,12px);color:var(--muted-foreground,#8b8c94);cursor:pointer;user-select:none}
    .agy-update-auto input{width:auto!important;height:auto!important;margin:0;accent-color:var(--primary,#2f71e3)}
    .agy-update-banner{display:flex;flex-direction:column;gap:0;margin:0;padding:0;border:none;border-top:1px solid var(--border,rgb(255 255 255 / 0.06));border-left:2px solid var(--success,#4cc38a);border-radius:0;background:color-mix(in srgb,var(--card,#161618) 80%,transparent);font-size:var(--text-sm,12px);line-height:1.4}
    .agy-update-banner:empty{display:none}
    .agy-update-banner[data-state="available"]{border-left-color:var(--primary,#2f71e3);background:color-mix(in srgb,var(--primary,#2f71e3) 5%,transparent)}
    .agy-update-banner[data-state="skipped"]{border-left-color:var(--muted-foreground,#8b8c94)}
    .agy-update-banner[data-state="error"]{border-left-color:var(--error,#e5484d);background:color-mix(in srgb,var(--error,#e5484d) 6%,transparent);color:var(--error,#e5484d)}
    .agy-update-body{display:flex;flex-direction:column;gap:8px;padding:12px 16px}
    .agy-update-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
    .agy-update-summary{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}
    .agy-update-label{font-size:var(--text-compact,13px);font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed)}
    .agy-update-banner[data-state="error"] .agy-update-label{color:var(--error,#e5484d)}
    .agy-update-dot{width:6px;height:6px;border-radius:9999px;flex-shrink:0;background:var(--success,#4cc38a)}
    .agy-update-banner[data-state="available"] .agy-update-dot{background:var(--primary,#2f71e3)}
    .agy-update-banner[data-state="skipped"] .agy-update-dot{background:var(--muted-foreground,#8b8c94)}
    .agy-update-banner[data-state="error"] .agy-update-dot{background:var(--error,#e5484d)}
    .agy-update-sha{display:inline-flex;align-items:center;padding:2px 8px;border:1px solid var(--border,rgb(255 255 255 / 0.1));border-radius:4px;background:var(--muted,rgb(255 255 255 / 0.04));font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:11px;line-height:1.3;color:var(--secondary-foreground,#bcbdc6);font-variant-numeric:tabular-nums;white-space:nowrap}
    .agy-update-msg{margin:0;color:var(--secondary-foreground,#bcbdc6);font-size:var(--text-sm,12px);line-height:1.45;overflow-wrap:anywhere}
    .agy-update-notes{display:flex;flex-direction:column;gap:4px;padding:8px 12px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-md,6px);background:var(--muted,rgb(255 255 255 / 0.03));max-height:160px;overflow-y:auto}
    .agy-update-notes-body{white-space:pre-wrap;margin-bottom:4px}
    .agy-update-commit{display:grid;grid-template-columns:64px minmax(0,1fr);gap:8px;align-items:baseline;font-size:11px;line-height:1.4}
    .agy-update-commit-sha{font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);color:var(--muted-foreground,#8b8c94);font-variant-numeric:tabular-nums}
    .agy-update-cmd{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-md,6px);background:color-mix(in srgb,var(--card,#161618) 90%,#000 10%);flex-wrap:wrap}
    .agy-update-cmd code{font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:11px;color:var(--foreground,#ededed);overflow-wrap:anywhere}
    .agy-update-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:8px 16px;border-top:1px solid var(--border,rgb(255 255 255 / 0.06));background:color-mix(in srgb,var(--foreground,#ededed) 2%,transparent)}
    .agy-update-foot-group{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap}
    #agy-update-toast{position:fixed;right:16px;bottom:16px;z-index:999990;width:408px;max-width:calc(100vw - 32px);border:1px solid var(--border,rgb(255 255 255 / 0.12));border-left:2px solid var(--primary,#2f71e3);border-radius:10px;background:var(--card,#161618);box-shadow:0 12px 32px rgb(0 0 0 / 0.44);overflow:hidden;opacity:1;transform:translateY(0);transition:opacity 180ms cubic-bezier(0.22,1,0.36,1),transform 180ms cubic-bezier(0.22,1,0.36,1)}
    #agy-update-toast[data-entering="true"]{opacity:0;transform:translateY(8px)}
    .agy-toast-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 12px 8px 16px;border-bottom:1px solid var(--border,rgb(255 255 255 / 0.06))}
    .agy-toast-title{font-size:var(--text-compact,13px);font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed);display:inline-flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
    .agy-toast-close{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:none;border-radius:4px;background:transparent;color:var(--muted-foreground,#8b8c94);cursor:pointer;font-size:16px;line-height:1;flex-shrink:0}
    .agy-toast-close:hover{background:color-mix(in srgb,var(--foreground,#ededed) 8%,transparent);color:var(--foreground,#ededed)}
    .agy-toast-body{padding:12px 16px;display:flex;flex-direction:column;gap:8px}
    .agy-toast-msg{margin:0;font-size:var(--text-sm,12px);line-height:1.45;color:var(--secondary-foreground,#bcbdc6);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    .agy-toast-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px 8px 16px;border-top:1px solid var(--border,rgb(255 255 255 / 0.06));background:color-mix(in srgb,var(--foreground,#ededed) 2.5%,transparent)}
    #agy-custom-models-section label.agy-field,#agy-modal-overlay label.agy-field{display:flex;flex-direction:column;gap:4px;margin-bottom:0;min-width:0;color:var(--secondary-foreground,#bcbdc6);font-size:var(--text-sm,12px);font-weight:var(--font-weight-medium,500);border-radius:0}
    #agy-modal-overlay label.agy-field{margin-bottom:12px}
    .agy-field-head{display:inline-flex;align-items:center;gap:4px;min-width:0}
    .agy-field-info{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;padding:0;margin:0;border:none;border-radius:4px;background:transparent;color:var(--muted-foreground,#8b8c94);cursor:help;flex-shrink:0;transition:color 140ms cubic-bezier(0.22,1,0.36,1),background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-field-info:hover{color:var(--foreground,#ededed);background:color-mix(in srgb,var(--foreground,#ededed) 8%,transparent)}
    .agy-field-info svg{width:14px;height:14px;display:block}
    #agy-custom-models-section input,#agy-modal-overlay input,#agy-modal-overlay select,#agy-modal-overlay textarea{font-family:var(--font-sans,inherit);font-size:var(--text-compact,13px);line-height:1.35;font-weight:var(--font-weight-normal,400);width:100%;height:32px;background-color:transparent;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);color:var(--foreground,#ededed);padding:0 12px;min-width:0;transition:border-color 140ms cubic-bezier(0.22,1,0.36,1),box-shadow 140ms cubic-bezier(0.22,1,0.36,1)}
    #agy-custom-models-section input:not([type=checkbox]):focus,#agy-custom-models-section select:focus,#agy-modal-overlay input:not([type=checkbox]):focus,#agy-modal-overlay select:focus,#agy-modal-overlay textarea:focus{outline:none;border-color:var(--primary,#2f71e3);box-shadow:0 0 0 1px var(--focus-ring-color,color-mix(in srgb,var(--primary,#2f71e3) 38%,transparent))}
    #agy-custom-models-section input[type=checkbox]:focus-visible,#agy-modal-overlay input[type=checkbox]:focus-visible{outline:2px solid var(--nux-focus-ring,var(--focus-ring-color,color-mix(in srgb,var(--primary,#2f71e3) 55%,transparent)));outline-offset:2px;box-shadow:none}
    #agy-custom-models-section input::placeholder,#agy-modal-overlay input::placeholder,#agy-modal-overlay textarea::placeholder{color:var(--placeholder,var(--muted-foreground,#8b8c94))}
    #agy-modal-overlay input,#agy-modal-overlay select,#agy-modal-overlay textarea{color:var(--foreground,#ededed);background-color:var(--muted,rgb(255 255 255 / 0.04));border-color:var(--border,rgb(255 255 255 / 0.08))}
    #agy-modal-overlay select option{background-color:var(--card,#161618);color:var(--foreground,#ededed)}
    #agy-modal-overlay textarea{height:auto;padding:8px 12px;font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:var(--text-sm,12px);line-height:1.45;resize:vertical}
    #agy-modal-overlay input[type=checkbox]{width:auto;height:auto;accent-color:var(--primary,#2f71e3)}
    #agy-modal-overlay{position:fixed;inset:0;z-index:999999;background:var(--scrim,rgb(0 0 0 / 0.66));backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:24px;color:var(--foreground,#ededed)}
    :where(#agy-modal-card){width:680px;max-width:100%;max-height:min(88vh,780px);display:flex;flex-direction:column;overflow:hidden;background-color:var(--card,#161618);border:1px solid var(--border,rgb(255 255 255 / 0.1));border-radius:16px;padding:0;box-shadow:var(--shadow-lg,0 16px 40px rgb(0 0 0 / 0.45))}
    :where(#agy-modal-card)[data-size="sm"]{width:480px}
    :where(#agy-modal-card)[data-size="lg"]{width:760px}
    .agy-modal-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:16px 20px;border-bottom:1px solid var(--border,rgb(255 255 255 / 0.08));flex-shrink:0}
    .agy-modal-head-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
    .agy-modal-subtitle{margin:0;font-size:var(--text-sm,12px);line-height:1.35;color:var(--muted-foreground,#8b8c94)}
    .agy-modal-subtitle:empty{display:none}
    .agy-modal-body{padding:16px 20px;overflow-y:auto;flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:0;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--foreground,#ededed) 20%,transparent) transparent}
    .agy-modal-body>p{margin:0 0 12px}
    #agy-diagnostics-summary{display:flex;flex-direction:column;gap:4px;margin-bottom:12px}
    #agy-diagnostics-summary .agy-stat-grid{margin:0 0 8px}
    .agy-modal-status{padding:8px 20px 12px;margin:0!important;flex-shrink:0;border-top:1px solid var(--border,rgb(255 255 255 / 0.06))}
    .agy-modal-status:empty{display:none!important;padding:0;border-top:none}
    .agy-modal-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:12px 20px;border-top:1px solid var(--border,rgb(255 255 255 / 0.08));background:color-mix(in srgb,var(--foreground,#ededed) 2%,transparent);flex-shrink:0}
    .agy-modal-foot:empty{display:none}
    .agy-tabs{display:flex;align-items:center;gap:4px;margin:0 0 16px;border-bottom:1px solid var(--border,rgb(255 255 255 / 0.08))}
    .agy-tab{appearance:none;position:relative;padding:8px 12px;margin:0;border:none;border-radius:6px 6px 0 0;background:transparent;color:var(--muted-foreground,#8b8c94);font-family:var(--font-sans,inherit);font-size:var(--text-compact,13px);font-weight:var(--font-weight-medium,500);cursor:pointer;transition:color 140ms cubic-bezier(0.22,1,0.36,1),background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-tab:hover{color:var(--foreground,#ededed);background:color-mix(in srgb,var(--foreground,#ededed) 4%,transparent)}
    .agy-tab[aria-selected="true"]{color:var(--foreground,#ededed)}
    .agy-tab[aria-selected="true"]::after{content:"";position:absolute;left:8px;right:8px;bottom:-1px;height:2px;border-radius:2px 2px 0 0;background:var(--primary,#2f71e3)}
    .agy-tab-panel{display:flex;flex-direction:column;gap:16px}
    .agy-form-section{display:flex;flex-direction:column;gap:0}
    .agy-form-section-head{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-bottom:12px;padding-bottom:8px;border-bottom:1px solid var(--border,rgb(255 255 255 / 0.06))}
    .agy-form-section-actions{display:inline-flex;align-items:center;gap:6px;margin-left:auto}
    .agy-form-section-title{margin:0;font-size:var(--text-sm,12px);line-height:1.333333;font-weight:var(--font-weight-medium,500);color:var(--secondary-foreground,#bcbdc6);letter-spacing:0}
    .agy-inline-note{margin:-4px 0 12px;font-size:var(--text-sm,12px);line-height:1.4;color:var(--muted-foreground,#8b8c94)}
    .agy-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}
    .agy-grid-3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 12px}
    .agy-span-all{grid-column:1 / -1}
    @keyframes agy-discovery-enter{from{opacity:0;transform:translateY(-2px)}to{opacity:1;transform:translateY(0)}}
    .agy-discovery-panel{display:flex;flex-direction:column;gap:6px;margin:0 0 12px;padding:10px 12px;border:1px solid var(--border,rgb(255 255 255 / 0.1));border-radius:var(--radius-lg,8px);background:var(--muted,rgb(255 255 255 / 0.025));animation:agy-discovery-enter 160ms cubic-bezier(0.22,1,0.36,1)}
    .agy-discovery-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
    .agy-discovery-title{display:inline-flex;align-items:baseline;gap:6px;font-size:var(--text-sm,12px);font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed)}
    .agy-discovery-total{font-size:var(--text-xs,11px);font-weight:var(--font-weight-normal,400);color:var(--muted-foreground,#8b8c94);font-variant-numeric:tabular-nums}
    .agy-discovery-search-wrap{position:relative;display:flex;align-items:center}
    #agy-modal-overlay .agy-discovery-search-wrap input{height:30px;padding:0 28px 0 30px;border-radius:var(--radius-md,6px);background-color:var(--card,#161618)}
    #agy-discovery-search::-webkit-search-cancel-button{-webkit-appearance:none;appearance:none}
    .agy-discovery-search-icon{position:absolute;left:9px;display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;color:var(--muted-foreground,#8b8c94);pointer-events:none;opacity:0.78}
    .agy-discovery-search-icon svg{width:14px;height:14px;display:block}
    .agy-discovery-search-clear{appearance:none;position:absolute;right:5px;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:none;border-radius:4px;background:transparent;color:var(--muted-foreground,#8b8c94);font-size:14px;line-height:1;cursor:pointer;transition:color 140ms cubic-bezier(0.22,1,0.36,1),background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-discovery-search-clear:hover{color:var(--foreground,#ededed);background:color-mix(in srgb,var(--foreground,#ededed) 8%,transparent)}
    .agy-discovery{display:flex;flex-direction:column;gap:6px;margin:0;min-width:0}
    .agy-discovery-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:0}
    .agy-discovery-summary{font-size:var(--text-xs,11px);color:var(--muted-foreground,#8b8c94);font-variant-numeric:tabular-nums}
    .agy-discovery-list{display:flex;flex-direction:column;gap:2px;max-height:176px;overflow-y:auto;padding:2px;margin:0;border:1px solid var(--border,rgb(255 255 255 / 0.06));border-radius:var(--radius-md,6px);background:color-mix(in srgb,var(--card,#161618) 65%,transparent);scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--foreground,#ededed) 20%,transparent) transparent}
    .agy-discovery-empty{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:12px;color:var(--muted-foreground,#8b8c94);font-size:var(--text-sm,12px)}
    .agy-discovery-empty p{margin:0}
    .agy-choice{display:flex;align-items:center;gap:8px;padding:0 4px 0 8px;border:1px solid transparent;border-radius:4px;min-width:0;transition:background-color 140ms cubic-bezier(0.22,1,0.36,1),border-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-choice:hover{background:color-mix(in srgb,var(--foreground,#ededed) 5%,transparent)}
    .agy-choice[data-picked="true"]{background:color-mix(in srgb,var(--primary,#2f71e3) 10%,transparent);border-color:color-mix(in srgb,var(--primary,#2f71e3) 30%,transparent)}
    .agy-choice-check{flex-shrink:0;margin:0;cursor:pointer}
    .agy-choice-pick{appearance:none;flex:1 1 auto;min-width:0;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px;border:none;border-radius:4px;background:transparent;color:var(--foreground,#ededed);font-family:var(--font-sans,inherit);font-size:var(--text-sm,12px);line-height:1.3;text-align:left;cursor:pointer}
    .agy-choice-main{display:flex;align-items:baseline;gap:8px;min-width:0;flex:1 1 auto;overflow:hidden}
    .agy-choice-name{font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex-shrink:0;max-width:48%}
    .agy-choice-id{font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:var(--text-xs,11px);color:var(--muted-foreground,#8b8c94);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
    .agy-choice-id-only{font-size:var(--text-sm,12px);color:var(--foreground,#ededed)}
    .agy-choice-meta{display:inline-flex;align-items:center;gap:8px;flex-shrink:0;font-size:var(--text-xs,11px);color:var(--muted-foreground,#8b8c94);font-variant-numeric:tabular-nums;white-space:nowrap}
    .agy-choice-cue{font-size:var(--text-xs,11px);font-weight:var(--font-weight-medium,500);color:var(--muted-foreground,#8b8c94);opacity:0;min-width:48px;text-align:right;transition:opacity 140ms cubic-bezier(0.22,1,0.36,1),color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-choice:hover .agy-choice-cue,.agy-choice-pick:focus-visible .agy-choice-cue{opacity:1;color:var(--foreground,#ededed)}
    .agy-choice[data-picked="true"] .agy-choice-cue{opacity:1;color:var(--primary,#4d8df6)}
    .agy-discovery-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--border,rgb(255 255 255 / 0.06))}
    .agy-discovery-pager{display:inline-flex;align-items:center;gap:4px}
    .agy-discovery-page-info{font-size:var(--text-xs,11px);color:var(--muted-foreground,#8b8c94);padding:0 6px;font-variant-numeric:tabular-nums;white-space:nowrap}
    .agy-discovery-foot-actions{display:inline-flex;align-items:center;gap:8px;margin-left:auto}
    :where(#agy-modal-overlay) .agy-btn.agy-discovery-static-disabled:disabled{cursor:default}
    .agy-effort-field{display:flex;flex-direction:column;gap:8px;margin-bottom:12px;color:var(--secondary-foreground,#bcbdc6);font-size:var(--text-sm,12px);font-weight:var(--font-weight-medium,500)}
    .agy-effort-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
    .agy-effort-checks{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
    .agy-effort-check{display:inline-flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-md,6px);background:var(--muted,rgb(255 255 255 / 0.03));color:var(--foreground,#ededed);font-size:var(--text-sm,12px);font-weight:var(--font-weight-normal,400);cursor:pointer;transition:border-color 140ms cubic-bezier(0.22,1,0.36,1),background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-effort-check:hover{border-color:color-mix(in srgb,var(--foreground,#ededed) 18%,transparent);background:color-mix(in srgb,var(--foreground,#ededed) 6%,transparent)}
    .agy-check-row{display:flex;align-items:center;gap:8px;padding:8px 12px;margin-bottom:8px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-md,6px);background:var(--muted,rgb(255 255 255 / 0.03));color:var(--foreground,#ededed);font-size:var(--text-sm,12px);cursor:pointer}
    .agy-stat-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:12px 0}
    .agy-stat-card{display:flex;flex-direction:column;gap:2px;padding:8px 12px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);background:var(--muted,rgb(255 255 255 / 0.03))}
    .agy-stat-label{font-size:11px;color:var(--muted-foreground,#8b8c94)}
    .agy-stat-value{font-size:16px;font-weight:var(--font-weight-medium,500);color:var(--foreground,#ededed);font-variant-numeric:tabular-nums}
    .agy-code-preview{margin:4px 0 0;padding:12px;max-height:280px;overflow:auto;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);background:color-mix(in srgb,var(--card,#161618) 85%,#000 15%);font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:11px;line-height:1.5;color:var(--secondary-foreground,#bcbdc6);white-space:pre-wrap;word-break:break-word}
    #agy-modal-overlay details{border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);margin:0;padding:12px;background:var(--muted,rgb(255 255 255 / 0.02))}
    #agy-modal-overlay summary{cursor:pointer;font-size:var(--text-compact,13px);font-weight:var(--font-weight-medium,500);color:var(--secondary-foreground,#bcbdc6);user-select:none}
    #agy-modal-overlay details[open]>summary{margin-bottom:12px;color:var(--foreground,#ededed)}
    .agy-subcard{padding:12px;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);background:var(--muted,rgb(255 255 255 / 0.025));margin-bottom:12px}
    .agy-fleet{margin:0;border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-xl,12px);padding:12px 16px;background:color-mix(in srgb,var(--card,#161618) 55%,transparent);min-width:0}.agy-fleet-table{width:100%;border-collapse:separate;border-spacing:0 8px;text-align:left;table-layout:fixed}.agy-fleet-table td{padding:0}.agy-fleet-card{background:transparent;border:none;border-top:1px solid var(--border,rgb(255 255 255 / 0.06));border-radius:0;padding:12px 0 0;min-width:0}.agy-fleet-card-header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.agy-fleet-card-header .agy-actions{margin:0}.agy-fleet-label{font-size:var(--text-base,14px);font-weight:var(--font-weight-medium,500);overflow-wrap:anywhere}.agy-fleet-pools{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:8px;margin-top:8px}.agy-fleet-pool{border:1px solid var(--border,rgb(255 255 255 / 0.06));border-radius:var(--radius-lg,8px);padding:12px;background:var(--muted,rgb(255 255 255 / 0.02));min-width:0}.agy-fleet-pool .agy-actions{margin-bottom:0}.agy-fleet-account-state{margin-top:4px}.agy-pool-badge{display:inline-block;padding:2px 8px;border-radius:4px;background:var(--secondary,rgb(255 255 255 / 0.075));color:var(--secondary-foreground,#bcbdc6);font-size:var(--text-xs,11px);font-weight:var(--font-weight-medium,500)}.agy-pool-preferred,.agy-plan-pro{color:var(--success,#4cc38a)}.agy-pool-disabled{color:var(--error,#e5484d)}.agy-fleet-quotas{display:grid;gap:8px;margin:8px 0}.agy-quota-group{display:grid;gap:4px}.agy-quota-group-title{font-size:var(--text-xs,11px);font-weight:var(--font-weight-medium,500);color:var(--secondary-foreground,#bcbdc6)}.agy-quota-bucket{min-width:0}.agy-quota-heading{display:flex;justify-content:space-between;gap:8px;font-size:var(--text-sm,12px);flex-wrap:wrap;font-variant-numeric:tabular-nums}.agy-quota-bucket progress{display:block;width:100%;height:6px;margin:4px 0;accent-color:var(--success,#4cc38a)}.agy-quota-bucket[data-exhausted="true"] progress{accent-color:var(--error,#e5484d)}.agy-quota-bucket[data-exhausted="true"] .agy-quota-value{color:var(--error,#e5484d)}.agy-quota-reset{font-size:var(--text-xs,11px);color:var(--muted-foreground,#8b8c94)}.agy-fleet-fallback{display:flex;align-items:center;gap:8px;font-size:var(--text-sm,12px)}.agy-fleet-fallback input{width:auto!important;accent-color:var(--success,#4cc38a)}.agy-fleet-details[hidden]{display:none}
    #agy-fleet-target-pool{font:inherit;color:inherit;background:var(--muted,rgb(255 255 255 / 0.04));border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);padding:4px 8px;max-width:240px}#agy-fleet-target-pool option{background:var(--card,#161618);color:var(--foreground,#ededed)}
    .agy-model-search-box{padding:4px 4px 8px}
    .agy-model-search-input{box-sizing:border-box;width:100%;font-family:var(--font-sans,inherit);font-size:var(--text-compact,13px);line-height:var(--text-compact--line-height,1.428571);color:var(--foreground,inherit);background:var(--muted,rgb(255 255 255 / 0.04));border:1px solid var(--border,rgb(255 255 255 / 0.08));border-radius:var(--radius-lg,8px);padding:6px 12px;outline:none;box-shadow:none;transition:border-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-model-search-input::placeholder{color:var(--placeholder,var(--muted-foreground,#8b8c94))}
    .agy-model-search-input:focus,.agy-model-search-input:focus-visible{outline:none;box-shadow:none;border-color:color-mix(in srgb,var(--foreground,#ffffff) 22%,transparent)}
    .agy-model-no-results{padding:8px;color:var(--muted-foreground,#8b8c94);font-size:var(--text-sm,12px)}
    .agy-trigger-effort{opacity:0.7;font-weight:inherit;flex-shrink:0;white-space:nowrap}
    .opacity-70>.agy-trigger-effort{opacity:1}
    .agy-custom-model-icon{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;flex:none;pointer-events:none;vertical-align:middle}
    .agy-custom-model-icon svg{width:14px;height:14px;display:block}
    [data-agy-icon-slot="true"]{display:inline-flex!important;align-items:center;justify-content:center;flex:none!important;line-height:0}
    [data-agy-icon-overlay="true"]{position:relative}
    .agy-custom-model-icon[data-overlay="true"]{position:absolute;left:8px;top:50%;transform:translateY(-50%)}
    .agy-custom-model-icon.agy-trigger-icon{margin-right:4px}
    .agy-reasoning-control{display:inline-flex;align-items:center;flex:1 1 auto;min-width:0;margin-left:0;gap:6px;pointer-events:none}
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
    .agy-reasoning-trigger:hover,.agy-reasoning-trigger[aria-expanded="true"],.agy-reasoning-trigger[data-expanded="true"],.agy-reasoning-trigger:focus-visible{opacity:0.85}
    .agy-reasoning-trigger[aria-disabled="true"],.agy-reasoning-trigger[data-disabled="true"],.agy-reasoning-trigger:disabled,.agy-reasoning-option:disabled{opacity:.45;cursor:wait}
    .agy-reasoning-panel{box-sizing:border-box;position:fixed;inset:auto;margin:0;z-index:6000;display:flex;flex-direction:column;gap:2px;min-width:160px;max-width:224px;padding:4px;border:1px solid var(--glass-border,var(--border,rgb(255 255 255 / 0.085)));border-radius:10px;background-color:var(--glass,var(--card,#161618));color:var(--foreground,inherit);font-family:var(--font-sans,inherit);font-size:var(--text-compact,13px);line-height:var(--text-compact--line-height,1.428571);font-weight:var(--font-weight-normal,400);box-shadow:inset 0 1px 0 var(--glass-highlight,rgb(255 255 255 / 0.085)),var(--glass-shadow,0 4px 6px -1px rgb(0 0 0 / 0.25));outline:none;overflow:visible;opacity:1;transform:translateX(0) scaleX(1);transition:opacity 150ms var(--ease-expo-out,cubic-bezier(0.16,1,0.3,1)),transform 150ms var(--ease-expo-out,cubic-bezier(0.16,1,0.3,1))}
    .agy-reasoning-panel[data-side="right"]{transform-origin:left top}
    .agy-reasoning-panel[data-side="left"]{transform-origin:right top}
    .agy-reasoning-panel[data-starting-style]{opacity:0;transform:translateY(-8px) scaleY(0.95)}
    .agy-reasoning-panel[data-side="right"][data-starting-style]{transform:translateX(-8px) scaleX(0.95)}
    .agy-reasoning-panel[data-side="left"][data-starting-style]{transform:translateX(8px) scaleX(0.95)}
    .agy-reasoning-panel[data-instant]{transition:none!important}
    .agy-reasoning-panel::before{content:"";position:absolute;top:0;bottom:0;width:12px}
    .agy-reasoning-panel[data-side="right"]::before{left:-12px}
    .agy-reasoning-panel[data-side="left"]::before{right:-12px}
    .agy-reasoning-header{position:relative;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;padding:4px 8px;font-size:var(--text-sm,12px);font-weight:var(--font-weight-medium,500);line-height:var(--text-sm--line-height,1.333333);color:var(--muted-foreground,#8b8c94);user-select:none}
    .agy-reasoning-info{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;margin:0;border:none;border-radius:4px;background:transparent;flex-shrink:0;color:var(--muted-foreground,#8b8c94);cursor:pointer;outline:none;transition:color 140ms cubic-bezier(0.22,1,0.36,1),background-color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-reasoning-info:hover,.agy-reasoning-info:focus-visible,.agy-reasoning-info[aria-expanded="true"]{color:var(--foreground,#ffffff);background-color:var(--secondary,rgb(255 255 255 / 0.075))}
    .agy-reasoning-tooltip{position:absolute;bottom:calc(100% + 8px);right:0;z-index:6010;width:max-content;max-width:224px;padding:8px 12px;border:1px solid var(--glass-border,var(--border,rgb(255 255 255 / 0.085)));border-radius:8px;background-color:var(--glass,var(--card,#161618));color:var(--secondary-foreground,#bcbdc6);font-family:var(--font-sans,inherit);font-size:var(--text-sm,12px);line-height:1.4;font-weight:var(--font-weight-normal,400);box-shadow:inset 0 1px 0 var(--glass-highlight,rgb(255 255 255 / 0.085)),var(--glass-shadow,0 4px 6px -1px rgb(0 0 0 / 0.25));white-space:normal;text-align:left;user-select:text;pointer-events:auto}
    .agy-reasoning-tooltip[data-placement="bottom"]{top:calc(100% + 4px);bottom:auto}
    .agy-reasoning-tooltip[hidden]{display:none!important}
    .agy-reasoning-options{display:flex;flex-direction:column;gap:2px;overflow-y:auto;min-height:0}
    .agy-reasoning-option{appearance:none;display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;box-sizing:border-box;font-family:inherit;font-size:var(--text-compact,1em);font-weight:var(--font-weight-normal,400);line-height:var(--text-compact--line-height,1.428571);color:var(--secondary-foreground,#bcbdc6);background:transparent;border:none;border-radius:var(--radius-md,6px);padding:4px 8px;cursor:pointer;text-align:left;white-space:nowrap;user-select:none;outline:none;transition:background-color 140ms cubic-bezier(0.22,1,0.36,1),color 140ms cubic-bezier(0.22,1,0.36,1)}
    .agy-reasoning-option:hover,.agy-reasoning-option:focus-visible{background-color:var(--secondary,rgb(255 255 255 / 0.075));color:var(--foreground,#ffffff)}
    .agy-reasoning-option[aria-checked="true"]{color:var(--foreground,#ffffff)}
    .agy-reasoning-check{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;margin-left:16px;flex-shrink:0;color:inherit;opacity:0}
    .agy-reasoning-check[data-selected="true"]{opacity:1}
    .agy-reasoning-error{flex-shrink:0;padding:4px 8px 2px;font-size:var(--text-sm,12px);color:var(--error,#e5484d);overflow-wrap:anywhere}.agy-reasoning-error:empty{display:none}
    @media(max-width:680px){.agy-controls-card{grid-template-columns:1fr}.agy-control-row{border-left:none;border-top:1px solid var(--border,rgb(255 255 255 / 0.06))}.agy-controls-card>.agy-control-row:first-child{border-top:none}.agy-grid,.agy-grid-3{grid-template-columns:1fr}.agy-effort-checks,.agy-stat-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.agy-modal-head,.agy-modal-body,.agy-modal-foot{padding-left:16px;padding-right:16px}.agy-row .agy-actions{width:100%}.agy-choice-specs{display:none}}
    @media(prefers-reduced-motion:reduce){#agy-custom-models-section *,#agy-modal-overlay *,#agy-update-toast,#agy-update-toast *,.agy-reasoning-panel,.agy-reasoning-panel *,.agy-reasoning-trigger,.agy-model-search-input{transition:none!important;animation:none!important}}
  `;
  document.head.append(style);
}
let tooltipGlobalListenersInstalled = false;
export function hideUiTooltip(): void {
  const tip = document.getElementById('agy-ui-tooltip');
  if (tip) tip.hidden = true;
}
function ensureUiTooltip(): HTMLElement {
  let tip = document.getElementById('agy-ui-tooltip');
  if (!tip) {
    tip = element('div', 'agy-ui-tooltip');
    tip.id = 'agy-ui-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    document.body.append(tip);
  }
  if (!tooltipGlobalListenersInstalled) {
    tooltipGlobalListenersInstalled = true;
    window.addEventListener('scroll', hideUiTooltip, true);
    window.addEventListener('pointerdown', hideUiTooltip, true);
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hideUiTooltip();
    });
    window.addEventListener('pagehide', hideUiTooltip);
  }
  return tip;
}
export function attachTooltip<T extends HTMLElement>(node: T, text: string): T {
  node.dataset.agyTooltip = text;
  node.setAttribute('aria-description', text);
  const show = () => {
    const content = node.dataset.agyTooltip;
    if (!content || !node.isConnected) return;
    const tip = ensureUiTooltip();
    tip.textContent = content;
    tip.hidden = false;
    const rect = node.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const width = tipRect.width || 220;
    const height = tipRect.height || 36;
    const top = rect.top >= height + 12 ? rect.top - height - 6 : rect.bottom + 6;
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
export function openModal(
  state: PreloadState,
  title: string,
  options?: { subtitle?: string; size?: 'sm' | 'md' | 'lg' },
): {
  body: HTMLElement;
  status: HTMLElement;
  footer: HTMLElement;
  close: () => void;
  setSubtitle: (text: string) => void;
} {
  hideUiTooltip();
  state.cancelModalOperation?.();
  state.cancelModalOperation = undefined;
  document.getElementById('agy-modal-overlay')?.remove();
  const previousFocus = document.activeElement as HTMLElement | null;
  const overlay = element('div');
  overlay.id = 'agy-modal-overlay';
  const card = element('div', 'agy-dialog');
  card.id = 'agy-modal-card';
  if (options?.size && options.size !== 'md') card.dataset.size = options.size;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'agy-modal-title');
  const header = element('div', 'agy-modal-head agy-toolbar');
  const headCopy = element('div', 'agy-modal-head-copy');
  const heading = element('h2', '', title);
  heading.id = 'agy-modal-title';
  const subtitle = element('p', 'agy-modal-subtitle', options?.subtitle || '');
  headCopy.append(heading, subtitle);
  const close = () => {
    if (!overlay.isConnected) return;
    hideUiTooltip();
    state.cancelModalOperation?.();
    state.cancelModalOperation = undefined;
    overlay.remove();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  };
  const closeBtn = button('Close', close, undefined, false, 'xs');
  closeBtn.classList.add('agy-btn-ghost');
  header.append(headCopy, closeBtn);
  const body = element('div', 'agy-modal-body');
  const status = statusNode();
  status.classList.add('agy-modal-status');
  const footer = element('div', 'agy-modal-foot');
  card.append(header, body, status, footer);
  overlay.append(card);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  overlay.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
    if (event.key !== 'Tab') return;
    const controls = Array.from(
      card.querySelectorAll<HTMLElement>(
        'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary',
      ),
    ).filter(
      (node) =>
        !node.closest('[hidden]') &&
        node.tabIndex !== -1 &&
        (!node.closest('details:not([open])') || Boolean(node.closest('summary'))),
    );
    const first = controls[0],
      last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  });
  document.body.append(overlay);
  closeBtn.focus();
  return {
    body,
    status,
    footer,
    close,
    setSubtitle: (text: string) => {
      subtitle.textContent = text;
    },
  };
}

const nonSettingsContent =
  '#agy-custom-models-section,#agy-modal-overlay,button,nav,[role="tablist"],article,[role="article"],pre,code,' +
  '[data-testid="conversation-view"],[data-testid="autoscroll-viewport"],[role="log"]';
export function isSettingsContent(node: HTMLElement): boolean {
  if (node.closest(nonSettingsContent)) return false;
  for (let ancestor: HTMLElement | null = node; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.hidden || ancestor.getAttribute('aria-hidden') === 'true') return false;
    const style = window.getComputedStyle(ancestor);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}
export function findRefreshButton(root: ParentNode): HTMLButtonElement | null {
  return (
    Array.from(root.querySelectorAll('button')).find(
      (node) =>
        !node.closest('#agy-custom-models-section') &&
        isSettingsContent(node.parentElement || node) &&
        (node.textContent?.trim() === 'Refresh' ||
          /refresh quota/i.test(`${node.getAttribute('aria-label') || ''} ${node.title || ''}`)),
    ) || null
  );
}

export function captureScrollPosition(node: HTMLElement): () => void {
  const positions = new Map<HTMLElement, { top: number; left: number }>();
  for (let parent: HTMLElement | null = node; parent; parent = parent.parentElement)
    positions.set(parent, { top: parent.scrollTop, left: parent.scrollLeft });
  const scrollingElement = document.scrollingElement as HTMLElement | null;
  if (scrollingElement && !positions.has(scrollingElement))
    positions.set(scrollingElement, { top: scrollingElement.scrollTop, left: scrollingElement.scrollLeft });
  return () => {
    for (const [element, position] of positions) {
      if (!element.isConnected) continue;
      element.scrollTop = position.top;
      element.scrollLeft = position.left;
    }
  };
}
