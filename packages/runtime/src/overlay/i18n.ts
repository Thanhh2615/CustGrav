/** Renderer-side CustGrav locale resolution, message formatting, and weak DOM bindings. */
import { UiMessageKey, enMessages, viMessages } from './ui-messages';

export type UiLanguagePref = 'auto' | 'vi' | 'en';
export type UiLocale = 'vi' | 'en';
export interface UiFormattedNumber {
  readonly number: number;
}
export type UiMessageArg = string | number | UiMessage | UiFormattedNumber;

export interface UiMessage {
  key: UiMessageKey;
  args?: Readonly<Record<string, UiMessageArg>>;
}

export type UiText = UiMessage | string;
export type UiBindableAttribute = 'aria-label' | 'placeholder' | 'title';

export class UiError extends Error {
  readonly uiMessage: UiMessage;

  constructor(uiMessage: UiMessage) {
    super(formatUiMessage(uiMessage));
    this.name = 'UiError';
    this.uiMessage = uiMessage;
    Object.setPrototypeOf(this, UiError.prototype);
  }
}

export function isUiError(error: unknown): error is UiError {
  return (
    error instanceof UiError ||
    Boolean(
      error &&
      typeof error === 'object' &&
      'uiMessage' in error &&
      isUiMessage((error as { uiMessage?: unknown }).uiMessage),
    )
  );
}

interface WeakTextRef {
  deref(): Text | undefined;
}
declare const WeakRef: (new (value: Text) => WeakTextRef) | undefined;

interface BoundAttributes {
  ariaLabel?: UiMessage;
  placeholder?: UiMessage;
  title?: UiMessage;
}

const BOUND_MARKER_ATTR = 'data-agy-i18n-bound';
const ROOT_MARKER_ATTR = 'data-agy-i18n-root';

const textBindings = new WeakMap<Text, UiMessage>();
const attrBindings = new WeakMap<HTMLElement, BoundAttributes>();
const tooltipBindings = new WeakMap<HTMLElement, UiMessage>();
const timestampBindings = new WeakMap<HTMLElement, { timeMs: number; mode: 'datetime' | 'time'; attr?: 'title' }>();
const pendingParentlessTextRefs = new Set<WeakTextRef>();

let currentPref: UiLanguagePref = 'auto';
let currentLocale: UiLocale = 'en';
let disposed = false;
let langObserver: MutationObserver | undefined;
let languageChangeBound = false;
let pageHideBound = false;
let tooltipSyncHandler: ((locale: UiLocale) => void) | undefined;

function readHtmlLang(): string {
  try {
    if (typeof document === 'undefined' || !document?.documentElement) return '';
    return document.documentElement.getAttribute?.('lang') || document.documentElement.lang || '';
  } catch {
    return '';
  }
}

function readNavigatorLang(): string {
  try {
    if (typeof navigator === 'undefined') return '';
    return typeof navigator.language === 'string' ? navigator.language : '';
  } catch {
    return '';
  }
}

function parseValidPrimaryLang(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i.test(trimmed)) return null;
  const primary = trimmed.split('-', 1)[0].toLowerCase();
  if (primary === 'und') return null;
  if (typeof Intl !== 'undefined' && typeof Intl.getCanonicalLocales === 'function') {
    try {
      const canonical = Intl.getCanonicalLocales(trimmed);
      if (!canonical.length) return null;
    } catch {
      return null;
    }
  }
  return primary;
}

export function normalizeUiLanguage(value: unknown): UiLanguagePref {
  if (value === 'vi' || value === 'en' || value === 'auto') return value;
  return 'auto';
}

export function resolveUiLocale(pref: UiLanguagePref, htmlLang: string, navigatorLang: string): UiLocale {
  if (pref === 'vi') return 'vi';
  if (pref === 'en') return 'en';
  const primary = parseValidPrimaryLang(htmlLang) ?? parseValidPrimaryLang(navigatorLang);
  return primary === 'vi' ? 'vi' : 'en';
}

export function getUiLocale(): UiLocale {
  return currentLocale;
}

export function getUiLanguagePreference(): UiLanguagePref {
  return currentPref;
}

export function uiNumber(value: number): UiFormattedNumber {
  return { number: value };
}

function formatLocaleNumber(value: number): string {
  const bcp = currentLocale === 'vi' ? 'vi-VN' : 'en-US';
  try {
    return value.toLocaleString(bcp);
  } catch {
    return String(value);
  }
}

export function isUiMessage(value: unknown): value is UiMessage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as { key?: unknown };
  return typeof candidate.key === 'string' && Object.prototype.hasOwnProperty.call(enMessages, candidate.key);
}

export function message(key: UiMessageKey, args?: Readonly<Record<string, UiMessageArg>>): UiMessage {
  return args ? { key, args } : { key };
}

export function formatUiMessage(value: UiText): string {
  if (typeof value === 'string') return value;
  const dict = currentLocale === 'vi' ? viMessages : enMessages;
  const template = Object.prototype.hasOwnProperty.call(dict, value.key)
    ? dict[value.key]
    : Object.prototype.hasOwnProperty.call(enMessages, value.key)
      ? enMessages[value.key]
      : undefined;
  if (typeof template !== 'string') return String(value.key);
  const args = value.args;
  if (!args) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token: string) => {
    if (!Object.prototype.hasOwnProperty.call(args, token)) return match;
    const rawArg = args[token];
    if (rawArg === undefined || rawArg === null) return '';
    if (isUiMessage(rawArg)) return formatUiMessage(rawArg);
    if (typeof rawArg === 'object' && 'number' in rawArg && typeof (rawArg as UiFormattedNumber).number === 'number') {
      return formatLocaleNumber((rawArg as UiFormattedNumber).number);
    }
    return String(rawArg);
  });
}

function formatTimestampValue(timeMs: number, mode: 'datetime' | 'time'): string {
  const bcp = currentLocale === 'vi' ? 'vi-VN' : 'en-US';
  try {
    const date = new Date(timeMs);
    return mode === 'time' ? date.toLocaleTimeString(bcp) : date.toLocaleString(bcp);
  } catch {
    return new Date(timeMs).toISOString();
  }
}

function hasAnyBoundData(el: HTMLElement): boolean {
  if (attrBindings.has(el) || tooltipBindings.has(el) || timestampBindings.has(el)) return true;
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 3 && textBindings.has(child as Text)) return true;
  }
  return false;
}

function syncBoundMarker(el: HTMLElement | null): void {
  if (!el) return;
  if (hasAnyBoundData(el)) {
    if (el.getAttribute(BOUND_MARKER_ATTR) !== '1') el.setAttribute(BOUND_MARKER_ATTR, '1');
  } else if (el.hasAttribute(BOUND_MARKER_ATTR)) {
    el.removeAttribute(BOUND_MARKER_ATTR);
  }
}

export function bindUiText(node: Text, value: UiText): void {
  const formatted = formatUiMessage(value);
  if (node.data !== formatted) node.data = formatted;
  if (typeof value === 'string') {
    textBindings.delete(node);
    syncBoundMarker(node.parentElement);
    return;
  }
  textBindings.set(node, value);
  if (node.parentElement) {
    syncBoundMarker(node.parentElement);
  } else if (typeof WeakRef === 'function') {
    pendingParentlessTextRefs.add(new WeakRef(node));
  }
}

function applyUiElementText(el: HTMLElement, value: UiText, preserveTimestamp: boolean): void {
  if (!preserveTimestamp) {
    const existingTs = timestampBindings.get(el);
    if (existingTs && !existingTs.attr) {
      timestampBindings.delete(el);
    }
  }
  const formatted = formatUiMessage(value);
  let targetText: Text | undefined;
  const extraTextNodes: Text[] = [];
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType !== 3) continue;
    if (!targetText) targetText = child as Text;
    else extraTextNodes.push(child as Text);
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

export function setUiElementText(el: HTMLElement, value: UiText): void {
  applyUiElementText(el, value, false);
}

export function getBoundElementText(el: HTMLElement): UiText | undefined {
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 3) {
      const bound = textBindings.get(child as Text);
      if (bound) return bound;
    }
  }
  return el.textContent || undefined;
}

function setAttrEntry(entry: BoundAttributes, attribute: UiBindableAttribute, msg: UiMessage | undefined): boolean {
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

export function bindUiAttribute(node: HTMLElement, attribute: UiBindableAttribute, value: UiText): void {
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

export function clearUiAttributeBinding(node: HTMLElement, attribute: UiBindableAttribute): void {
  if (attribute === 'title' && timestampBindings.get(node)?.attr === 'title') {
    timestampBindings.delete(node);
  }
  const existing = attrBindings.get(node);
  if (!existing) return;
  if (!setAttrEntry(existing, attribute, undefined)) {
    attrBindings.delete(node);
  }
  syncBoundMarker(node);
}

export function registerTooltipBinding(node: HTMLElement, value: UiText): void {
  if (typeof value === 'string') {
    tooltipBindings.delete(node);
    syncBoundMarker(node);
    return;
  }
  tooltipBindings.set(node, value);
  syncBoundMarker(node);
}

export function registerTooltipSyncHandler(handler: ((locale: UiLocale) => void) | undefined): void {
  tooltipSyncHandler = handler;
}

export function bindUiTimestamp(node: HTMLElement, timeMs: number, mode: 'datetime' | 'time', attr?: 'title'): void {
  const formatted = formatTimestampValue(timeMs, mode);
  if (attr === 'title') {
    const existingAttr = attrBindings.get(node);
    if (existingAttr && !setAttrEntry(existingAttr, 'title', undefined)) {
      attrBindings.delete(node);
    }
    if (node.getAttribute('title') !== formatted) node.setAttribute('title', formatted);
  } else {
    applyUiElementText(node, formatted, true);
  }
  timestampBindings.set(node, { timeMs, mode, attr });
  syncBoundMarker(node);
}

export function protectUiRoot(node: HTMLElement): void {
  try {
    node.translate = false;
    node.setAttribute('translate', 'no');
    node.setAttribute('lang', currentLocale);
    node.setAttribute(ROOT_MARKER_ATTR, '1');
  } catch {
    /* ignore in minimal DOM shims */
  }
}

function refreshUiBindings(): void {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;

  for (const ref of Array.from(pendingParentlessTextRefs)) {
    const textNode = ref.deref();
    if (!textNode || !textBindings.has(textNode)) {
      pendingParentlessTextRefs.delete(ref);
      continue;
    }
    if (textNode.parentElement) {
      syncBoundMarker(textNode.parentElement);
      pendingParentlessTextRefs.delete(ref);
    } else if (textNode.isConnected) {
      const msg = textBindings.get(textNode);
      if (msg) {
        const next = formatUiMessage(msg);
        if (textNode.data !== next) textNode.data = next;
      }
    }
  }

  for (const root of Array.from(document.querySelectorAll<HTMLElement>(`[${ROOT_MARKER_ATTR}]`))) {
    if (!root.isConnected) continue;
    if (root.getAttribute('lang') !== currentLocale) {
      root.setAttribute('lang', currentLocale);
    }
    if (root.getAttribute('translate') !== 'no') {
      root.translate = false;
      root.setAttribute('translate', 'no');
    }
  }

  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[${BOUND_MARKER_ATTR}]`))) {
    if (!el.isConnected) continue;
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType !== 3) continue;
      const msg = textBindings.get(child as Text);
      if (!msg) continue;
      const next = formatUiMessage(msg);
      if ((child as Text).data !== next) (child as Text).data = next;
    }
    const attrs = attrBindings.get(el);
    if (attrs) {
      if (attrs.ariaLabel) {
        const next = formatUiMessage(attrs.ariaLabel);
        if (el.getAttribute('aria-label') !== next) el.setAttribute('aria-label', next);
      }
      if (attrs.placeholder) {
        const next = formatUiMessage(attrs.placeholder);
        if (el.getAttribute('placeholder') !== next) el.setAttribute('placeholder', next);
      }
      if (attrs.title) {
        const next = formatUiMessage(attrs.title);
        if (el.getAttribute('title') !== next) el.setAttribute('title', next);
      }
    }
    const tipMsg = tooltipBindings.get(el);
    if (tipMsg) {
      const next = formatUiMessage(tipMsg);
      if (el.dataset.agyTooltip !== next) el.dataset.agyTooltip = next;
      if (el.getAttribute('aria-description') !== next) el.setAttribute('aria-description', next);
    }
    const ts = timestampBindings.get(el);
    if (ts) {
      const next = formatTimestampValue(ts.timeMs, ts.mode);
      if (ts.attr === 'title') {
        if (el.getAttribute('title') !== next) el.setAttribute('title', next);
      } else {
        applyUiElementText(el, next, true);
      }
    }
    syncBoundMarker(el);
  }

  tooltipSyncHandler?.(currentLocale);
}

function applyAutoLocaleFromEnvironment(): void {
  if (disposed || currentPref !== 'auto') return;
  const nextLocale = resolveUiLocale('auto', readHtmlLang(), readNavigatorLang());
  if (nextLocale !== currentLocale) {
    currentLocale = nextLocale;
    refreshUiBindings();
  }
}

function onWindowLanguageChange(): void {
  applyAutoLocaleFromEnvironment();
}

function detachAutoLocaleWatchers(): void {
  if (langObserver) {
    langObserver.disconnect();
    langObserver = undefined;
  }
  if (languageChangeBound && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('languagechange', onWindowLanguageChange);
  }
  languageChangeBound = false;
}

function syncAutoLocaleWatchers(): void {
  if (disposed || currentPref !== 'auto') {
    detachAutoLocaleWatchers();
    return;
  }
  if (
    !langObserver &&
    typeof MutationObserver === 'function' &&
    typeof document !== 'undefined' &&
    document?.documentElement
  ) {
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

function onPageHide(): void {
  disposeUiLocale();
}

function ensurePageHideCleanup(): void {
  if (pageHideBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  pageHideBound = true;
  window.addEventListener('pagehide', onPageHide, { once: true });
}

export function initUiLocale(pref: UiLanguagePref): void {
  disposed = false;
  currentPref = normalizeUiLanguage(pref);
  currentLocale = resolveUiLocale(currentPref, readHtmlLang(), readNavigatorLang());
  syncAutoLocaleWatchers();
  ensurePageHideCleanup();
  refreshUiBindings();
}

export function setUiLanguagePreference(pref: UiLanguagePref): void {
  if (disposed) return;
  currentPref = normalizeUiLanguage(pref);
  const nextLocale = resolveUiLocale(currentPref, readHtmlLang(), readNavigatorLang());
  syncAutoLocaleWatchers();
  if (nextLocale !== currentLocale) {
    currentLocale = nextLocale;
    refreshUiBindings();
  }
}

export function disposeUiLocale(): void {
  disposed = true;
  detachAutoLocaleWatchers();
  pendingParentlessTextRefs.clear();
  if (pageHideBound && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('pagehide', onPageHide);
  }
  pageHideBound = false;
}
