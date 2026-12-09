"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/** Independent sandbox-safe preload; deployment appends this module beside the settings preload. */
const electron_1 = require("electron");
window.addEventListener('DOMContentLoaded', () => {
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    const POWERTOOLS_RING_ATTR = 'data-agy-powertools-context-ring';
    const POWERTOOLS_RING_TRIGGER_SELECTOR = '[data-testid="agy-context-ring-trigger"]';
    const NATIVE_CONTEXT_INDICATOR_SELECTOR = '[data-testid="context-usage-indicator"]';
    const QUOTABLE_PANE_ID_ATTR = 'data-quotable-pane-cascade-id';
    const IGNORED_MUTATION_SELECTOR = '[data-agy-context-ring], [data-agy-powertools-root], .pt-tip-pop, [data-markdown-root], ' +
        '[data-testid="planner-response-text"], [contenteditable="true"], .agy-trigger-effort';
    const composerSelector = '[data-testid="agent-input-box"], .no-focus-agent-input, ' +
        '[role="combobox"][contenteditable="true"][aria-label="Message input"]';
    const triggerSelector = '[data-testid="model-selector-trigger"], button[aria-label*="Select model" i], ' +
        'button[aria-label*="Choose model" i], button[aria-label*="Switch model" i]';
    const states = new Map();
    const toolbarParents = new Set();
    const style = document.createElement('style');
    style.textContent =
        '[data-agy-context-toolbar]{display:inline-flex!important;align-items:center;gap:2px;max-width:100%}' +
            '[data-agy-context-toolbar]>[data-testid="model-selector-trigger"]{min-width:0;flex:0 1 auto}';
    document.head.append(style);
    const limits = new Map();
    let stopped = false;
    let yielded = false;
    let debounce;
    let coexistenceDebounce;
    let poll;
    let customNames = [];
    let namesAt = 0;
    let namesPending = false;
    const visible = (element) => {
        for (let current = element; current; current = current.parentElement) {
            if (current.hidden || current.getAttribute('aria-hidden') === 'true')
                return false;
            const computed = window.getComputedStyle(current);
            if (computed.display === 'none' || computed.visibility === 'hidden')
                return false;
        }
        return true;
    };
    const isExternalContextRingActive = () => document.documentElement.getAttribute(POWERTOOLS_RING_ATTR) === 'active' ||
        Boolean(document.querySelector(POWERTOOLS_RING_TRIGGER_SELECTOR)) ||
        Array.from(document.querySelectorAll(NATIVE_CONTEXT_INDICATOR_SELECTOR)).some(visible);
    const cleanText = (raw) => raw
        .replace(/[▾▲▼◂▸◀▶]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const readFilteredText = (node, includeOpacity70) => {
        let out = '';
        for (const child of Array.from(node.childNodes)) {
            if (child.nodeType === 3)
                out += child.textContent || '';
            else if (child.nodeType === 1) {
                const el = child;
                if (el.classList?.contains('agy-trigger-effort') ||
                    (!includeOpacity70 && el.classList?.contains('opacity-70'))) {
                    continue;
                }
                out += readFilteredText(el, includeOpacity70);
            }
        }
        return out;
    };
    const text = (element) => cleanText(readFilteredText(element, false)) || cleanText(readFilteredText(element, true));
    const idFrom = (value) => typeof value === 'string' && uuid.test(value) ? value : undefined;
    const titleFrom = (value) => {
        if (typeof value !== 'string')
            return undefined;
        const trimmed = value.replace(/\s+/g, ' ').trim();
        return trimmed && trimmed.length <= 512 ? trimmed : undefined;
    };
    const composers = () => {
        // Native 2.23 also puts .no-focus-agent-input on the model toolbar itself.
        // A composer must contain an editor; a styling class alone is not an editor.
        const editorSelector = 'textarea, [role="combobox"][contenteditable="true"]';
        const candidates = Array.from(document.querySelectorAll(composerSelector)).filter((candidate) => visible(candidate) && (candidate.matches(editorSelector) || candidate.querySelector(editorSelector)));
        return candidates
            .filter((candidate) => !candidates.some((other) => other !== candidate && candidate.contains(other)))
            .sort((a, b) => Number(b.matches(editorSelector)) - Number(a.matches(editorSelector)));
    };
    function conversationIdentity(element) {
        for (const attr of ['data-conversation-id', 'data-cascade-id', QUOTABLE_PANE_ID_ATTR]) {
            const id = idFrom(element.getAttribute(attr));
            if (id)
                return id;
        }
        return undefined;
    }
    function conversationTitle(element) {
        for (const attr of ['data-conversation-title', 'data-cascade-title']) {
            const value = titleFrom(element.getAttribute(attr));
            if (value)
                return value;
        }
        return undefined;
    }
    function readTarget(composer, composerCount) {
        if (!composer.isConnected || !visible(composer))
            return undefined;
        let scope = composer;
        let trigger = scope.querySelector(triggerSelector);
        // Standalone 2.23 uses a Lexical contenteditable. Its model toolbar is a sibling,
        // so stop at the closest container with one model control instead of searching the page.
        if (composer.matches('[data-lexical-editor], [contenteditable="true"]')) {
            for (let depth = 0; !trigger && depth < 6 && scope.parentElement && scope.parentElement !== document.body; depth++) {
                scope = scope.parentElement;
                const controls = Array.from(scope.querySelectorAll(triggerSelector)).filter(visible);
                if (controls.length > 1)
                    break;
                if (controls.length === 1)
                    trigger = controls[0];
            }
        }
        if (!trigger) {
            trigger = Array.from(scope.querySelectorAll('button, [role="button"]')).find((button) => {
                if (button.hasAttribute('data-agy-context-ring') || !visible(button))
                    return false;
                const name = text(button);
                if (!name ||
                    name.length > 120 ||
                    /attach|add context|mention|send|submit/i.test(button.getAttribute('aria-label') || ''))
                    return false;
                return (customNames.includes(name.toLowerCase()) ||
                    (/\b(gemini|claude|sonnet|opus|haiku|gpt|deepseek|qwen|llama|mistral)\b/i.test(name) &&
                        !!button.querySelector('svg, .codicon-chevron-down')));
            });
        }
        if (!trigger || !visible(trigger))
            return undefined;
        const modelName = text(trigger);
        if (!modelName)
            return undefined;
        let conversationId = conversationIdentity(composer) || conversationIdentity(trigger);
        const panel = composer.closest('[data-testid="conversation-view"], [data-testid="cascade-view"], [data-conversation-id], ' +
            `[data-cascade-id], [data-conversation-title], [data-cascade-title], [${QUOTABLE_PANE_ID_ATTR}]`);
        if (!conversationId && panel) {
            // The quotable pane can wrap a conversation view that has no ID of its own.
            const pane = panel.parentElement?.closest(`[${QUOTABLE_PANE_ID_ATTR}]`);
            conversationId = conversationIdentity(panel) ?? idFrom(pane?.getAttribute(QUOTABLE_PANE_ID_ATTR));
        }
        // A route identifies only the sole composer; multi-pane/subagent views need their own IDs.
        if (!conversationId && (composerCount ?? composers().length) === 1) {
            const route = `${window.location.pathname} ${window.location.hash}`;
            conversationId = idFrom(route.match(/(?:\/c\/|\/conversation\/)([a-f0-9-]{36})(?:[/?#\s]|$)/i)?.[1]);
        }
        const title = conversationTitle(composer) ||
            conversationTitle(trigger) ||
            (panel ? conversationTitle(panel) : undefined) ||
            titleFrom(panel?.querySelector('[data-testid="conversation-title"], [data-testid="cascade-title"]')
                ?.textContent);
        return {
            trigger,
            modelName,
            conversationId,
            ...(title ? { title } : {}),
            key: `${conversationId || ''}\n${title || ''}\n${modelName}`,
        };
    }
    function render(state) {
        if (stopped || yielded)
            return;
        const { usage, target, ring } = state;
        const limit = usage?.maxTokens;
        const validTokens = (usage?.source === 'measured' || usage?.source === 'estimated') &&
            typeof usage.currentTokens === 'number' &&
            Number.isFinite(usage.currentTokens)
            ? usage.currentTokens
            : undefined;
        const hasCount = validTokens !== undefined;
        const measured = hasCount && usage?.source === 'measured';
        const estimated = hasCount && usage?.source === 'estimated';
        const count = validTokens ?? 0;
        let description = measured
            ? `Measured context usage: ${count.toLocaleString('en-US')} input tokens`
            : estimated
                ? `Visible transcript estimate: ~${count.toLocaleString('en-US')} tokens`
                : 'Context usage unavailable';
        if (limit)
            description += ` / ${limit.toLocaleString('en-US')} context limit (${usage?.limitSource === 'configured' ? 'configured' : 'public catalog'})`;
        if (measured) {
            description += '. Measured from latest provider response.';
        }
        else {
            description += '. Hidden prompts, tool definitions and images are not included; actual usage can be higher.';
        }
        if (!target.conversationId && !usage?.conversationId)
            description += ' The open conversation could not be identified.';
        if (!limit)
            description += ' Click to look up the model limit in the public catalog.';
        if (ring.title !== description) {
            ring.title = description;
            ring.setAttribute('aria-label', description);
        }
        // Estimates are visibly marked with '~'; measured usage shows the arc without '~' or '?'.
        const fraction = hasCount && limit ? Math.max(0, Math.min(1, count / limit)) : 0;
        const glyph = measured ? '' : estimated ? '~' : '?';
        const svg = `<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" opacity=".25" stroke-width="2"/><circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="44" stroke-dashoffset="${(44 * (1 - fraction)).toFixed(2)}"/>${glyph ? `<text x="10" y="14" text-anchor="middle" font-size="12" fill="currentColor">${glyph}</text>` : ''}</svg>`;
        if (ring.innerHTML !== svg)
            ring.innerHTML = svg;
        const parent = target.trigger.parentElement;
        if (parent) {
            if (!parent.hasAttribute('data-agy-context-toolbar'))
                parent.setAttribute('data-agy-context-toolbar', '');
            toolbarParents.add(parent);
        }
        if (target.trigger.nextElementSibling !== ring)
            target.trigger.insertAdjacentElement('afterend', ring);
    }
    function cleanupToolbarParents() {
        for (const parent of Array.from(toolbarParents)) {
            if (!parent.isConnected || !parent.querySelector('[data-agy-context-ring]')) {
                parent.removeAttribute('data-agy-context-toolbar');
                toolbarParents.delete(parent);
            }
        }
    }
    async function request(state, force = false) {
        if (stopped || yielded || document.hidden || states.get(state.composer) !== state)
            return;
        if (state.inFlight) {
            if (force)
                state.queued = true;
            return;
        }
        if (!force && Date.now() - state.lastRequest < 3000)
            return;
        const requested = state.target;
        const discoverLimit = state.discover;
        state.discover = false;
        state.inFlight = true;
        state.lastRequest = Date.now();
        try {
            const response = await electron_1.ipcRenderer.invoke('storage:get-chat-context-usage', {
                conversationId: requested.conversationId,
                ...(requested.title ? { title: requested.title } : {}),
                modelName: requested.modelName,
                discoverLimit,
            });
            if (stopped || yielded)
                return;
            const current = readTarget(state.composer);
            if (stopped || yielded || !current || states.get(state.composer) !== state)
                return;
            if (current.key !== requested.key) {
                state.target = current;
                state.usage = undefined;
                state.lastRequest = 0;
                state.queued = true;
                render(state);
                return;
            }
            if (!response ||
                typeof response !== 'object' ||
                Array.isArray(response) ||
                ('success' in response && response.success === false)) {
                throw new Error('Context usage request failed.');
            }
            const rawSource = response.source;
            if (rawSource !== 'measured' && rawSource !== 'estimated' && rawSource !== 'unavailable') {
                throw new Error('Invalid context usage source.');
            }
            const usage = response;
            if (requested.conversationId && usage.conversationId && usage.conversationId !== requested.conversationId)
                return;
            state.target = current;
            let resolvedUsage = usage;
            if (typeof usage.maxTokens === 'number' && Number.isSafeInteger(usage.maxTokens) && usage.maxTokens > 0) {
                if (usage.limitSource === 'public-catalog')
                    limits.set(requested.modelName, {
                        maxTokens: usage.maxTokens,
                        limitSource: usage.limitSource,
                        expires: Date.now() + 300000,
                    });
            }
            else {
                const cached = limits.get(requested.modelName);
                if (cached && Date.now() < cached.expires) {
                    resolvedUsage = { ...usage, maxTokens: cached.maxTokens, limitSource: cached.limitSource };
                }
            }
            const hasValidCurrent = (resolvedUsage.source === 'measured' || resolvedUsage.source === 'estimated') &&
                typeof resolvedUsage.currentTokens === 'number' &&
                Number.isFinite(resolvedUsage.currentTokens);
            const previousUsage = state.usage;
            const canReusePrevious = previousUsage &&
                (previousUsage.source === 'measured' || previousUsage.source === 'estimated') &&
                typeof previousUsage.currentTokens === 'number' &&
                Number.isFinite(previousUsage.currentTokens) &&
                Boolean(resolvedUsage.conversationId &&
                    previousUsage.conversationId &&
                    resolvedUsage.conversationId === previousUsage.conversationId)
                ? previousUsage
                : undefined;
            if (!hasValidCurrent && canReusePrevious) {
                state.usage = {
                    ...canReusePrevious,
                    conversationId: resolvedUsage.conversationId,
                    ...(typeof resolvedUsage.maxTokens === 'number' &&
                        Number.isSafeInteger(resolvedUsage.maxTokens) &&
                        resolvedUsage.maxTokens > 0
                        ? { maxTokens: resolvedUsage.maxTokens, limitSource: resolvedUsage.limitSource }
                        : {}),
                };
            }
            else {
                state.usage = resolvedUsage;
            }
            render(state);
        }
        catch {
            if (stopped || yielded)
                return;
            const current = readTarget(state.composer);
            if (states.get(state.composer) === state && current && current.key === requested.key) {
                if (!state.usage || state.usage.source === 'unavailable')
                    state.usage = undefined;
                render(state);
            }
        }
        finally {
            state.inFlight = false;
            if (state.queued && !stopped && !yielded && !document.hidden && states.get(state.composer) === state) {
                state.queued = false;
                void request(state, true);
            }
        }
    }
    function refresh(force = false) {
        if (stopped)
            return;
        syncCoexistenceState();
        if (yielded || document.hidden)
            return;
        if (!namesPending && Date.now() - namesAt > 30000) {
            namesPending = true;
            void electron_1.ipcRenderer
                .invoke('storage:get-custom-models')
                .then((models) => {
                if (stopped || yielded || !Array.isArray(models))
                    return;
                namesAt = Date.now();
                customNames = models
                    .flatMap((model) => model && typeof model === 'object'
                    ? [model.displayName, model.name]
                    : [])
                    .filter((name) => typeof name === 'string')
                    .map((name) => name.toLowerCase());
                schedule();
            })
                .catch(() => { })
                .finally(() => {
                namesPending = false;
            });
        }
        // One trigger owns one ring, even if future native DOM changes provide
        // several plausible composer containers for the same model control.
        const activeComposers = composers();
        const targets = new Map();
        const triggers = new Set();
        for (const composer of activeComposers) {
            const target = readTarget(composer, activeComposers.length);
            if (target && !triggers.has(target.trigger)) {
                targets.set(composer, target);
                triggers.add(target.trigger);
            }
        }
        for (const [composer, state] of states) {
            if (!targets.has(composer)) {
                state.ring.remove();
                states.delete(composer);
            }
        }
        cleanupToolbarParents();
        for (const [composer, target] of targets) {
            let state = states.get(composer);
            let changed = false;
            if (!state) {
                const ring = document.createElement('button');
                ring.type = 'button';
                ring.dataset.agyContextRing = '';
                ring.className = 'agy-context-usage';
                ring.style.cssText =
                    'display:inline-flex;align-items:center;justify-content:center;flex:none;background:transparent;border:0;color:inherit;opacity:.75;padding:3px;cursor:help;';
                state = { composer, target, ring, inFlight: false, queued: false, discover: false, lastRequest: 0 };
                const ownState = state;
                ring.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    ownState.discover = !ownState.usage?.maxTokens;
                    void request(ownState, true);
                });
                ring.addEventListener('mousedown', (event) => event.stopPropagation());
                states.set(composer, state);
                changed = true;
            }
            else if (state.target.key !== target.key) {
                state.usage = undefined;
                state.lastRequest = 0;
                changed = true;
            }
            state.target = target;
            render(state);
            void request(state, force || changed);
        }
    }
    function schedule() {
        if (stopped || yielded || document.hidden || debounce)
            return;
        debounce = setTimeout(() => {
            debounce = undefined;
            refresh();
        }, 100);
    }
    const nodeTouchesExternalIndicator = (node) => node instanceof Element &&
        (node.matches(`${NATIVE_CONTEXT_INDICATOR_SELECTOR}, ${POWERTOOLS_RING_TRIGGER_SELECTOR}`) ||
            Boolean(node.querySelector(`${NATIVE_CONTEXT_INDICATOR_SELECTOR}, ${POWERTOOLS_RING_TRIGGER_SELECTOR}`)));
    const isRelevantMutationRecord = (record) => {
        if (record.target === document.documentElement && record.attributeName === POWERTOOLS_RING_ATTR) {
            return true;
        }
        for (const node of Array.from(record.addedNodes)) {
            if (nodeTouchesExternalIndicator(node))
                return true;
        }
        for (const node of Array.from(record.removedNodes)) {
            if (nodeTouchesExternalIndicator(node))
                return true;
        }
        const target = record.target instanceof Element
            ? record.target
            : record.target instanceof Node
                ? record.target.parentElement
                : null;
        if (!target)
            return false;
        if (nodeTouchesExternalIndicator(target))
            return true;
        return !target.closest(IGNORED_MUTATION_SELECTOR);
    };
    // Keep DOM observation alive while yielded so removing or hiding the external ring can resume ours.
    const observer = new MutationObserver((records) => {
        if (stopped || !records.some(isRelevantMutationRecord))
            return;
        if (yielded) {
            if (!coexistenceDebounce) {
                coexistenceDebounce = setTimeout(() => {
                    coexistenceDebounce = undefined;
                    if (stopped)
                        return;
                    const wasYielded = yielded;
                    syncCoexistenceState();
                    if (wasYielded && !yielded && !document.hidden) {
                        refresh(true);
                    }
                }, 50);
            }
            return;
        }
        syncCoexistenceState();
        if (yielded || document.hidden)
            return;
        schedule();
    });
    function startPolling() {
        if (stopped || yielded || poll)
            return;
        // Polling also catches transcript appends with no renderer DOM change and missed SPA route events.
        poll = setInterval(() => {
            if (!document.hidden && !yielded)
                refresh();
        }, 5000);
    }
    function teardownActiveRing() {
        if (debounce) {
            clearTimeout(debounce);
            debounce = undefined;
        }
        if (poll) {
            clearInterval(poll);
            poll = undefined;
        }
        for (const state of states.values())
            state.ring.remove();
        states.clear();
        for (const ring of Array.from(document.querySelectorAll('[data-agy-context-ring]')))
            ring.remove();
        for (const parent of toolbarParents)
            parent.removeAttribute('data-agy-context-toolbar');
        toolbarParents.clear();
        for (const toolbar of Array.from(document.querySelectorAll('[data-agy-context-toolbar]'))) {
            toolbar.removeAttribute('data-agy-context-toolbar');
        }
    }
    function syncCoexistenceState() {
        const active = isExternalContextRingActive();
        if (yielded === active)
            return;
        yielded = active;
        if (yielded)
            teardownActiveRing();
        else
            startPolling();
    }
    observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
            POWERTOOLS_RING_ATTR,
            'class',
            'style',
            'hidden',
            'aria-hidden',
            'data-testid',
            'data-conversation-id',
            'data-cascade-id',
            QUOTABLE_PANE_ID_ATTR,
            'data-conversation-title',
            'data-cascade-title',
            'data-model-label',
        ],
    });
    const refreshVisibleRing = () => refresh(true);
    const onVisibilityChange = () => {
        if (!document.hidden)
            refreshVisibleRing();
    };
    window.addEventListener('focus', refreshVisibleRing);
    window.addEventListener('popstate', refreshVisibleRing);
    window.addEventListener('hashchange', refreshVisibleRing);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', () => {
        stopped = true;
        if (coexistenceDebounce) {
            clearTimeout(coexistenceDebounce);
            coexistenceDebounce = undefined;
        }
        observer.disconnect();
        teardownActiveRing();
        window.removeEventListener('focus', refreshVisibleRing);
        window.removeEventListener('popstate', refreshVisibleRing);
        window.removeEventListener('hashchange', refreshVisibleRing);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        style.remove();
    }, { once: true });
    refresh();
    startPolling();
});
//# sourceMappingURL=context-usage-preload.js.map