"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.REASONING_EFFORT_PATTERNS = exports.LEGACY_ANTHROPIC_EFFORT_BUDGETS = exports.RUNTIME_EFFORT_BUDGETS = exports.COMPACTION_EFFORTS = exports.VALID_REASONING_EFFORTS = exports.VALID_API_FORMATS = void 0;
exports.isApiFormat = isApiFormat;
exports.validateCompactionEffort = validateCompactionEffort;
exports.resolveGoogleThinkingLevel = resolveGoogleThinkingLevel;
exports.isAntigravityCompactionRequest = isAntigravityCompactionRequest;
exports.supportsReasoningEffort = supportsReasoningEffort;
exports.getReasoningLabel = getReasoningLabel;
/**
 * Pure reasoning-effort enums, Gemini string ThinkingLevel mapping (INV-06),
 * model reasoning pattern labels, and compaction request fingerprinting.
 */
const capabilities_js_1 = require("./capabilities.js");
exports.VALID_API_FORMATS = ['openai', 'openai-responses', 'anthropic', 'google'];
function isApiFormat(value) {
    return typeof value === 'string' && exports.VALID_API_FORMATS.some((entry) => entry === value);
}
exports.VALID_REASONING_EFFORTS = [
    'default',
    'none',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
];
exports.COMPACTION_EFFORTS = ['inherit', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'];
function validateCompactionEffort(value) {
    if (typeof value === 'string') {
        const match = exports.COMPACTION_EFFORTS.find((entry) => entry === value);
        if (match)
            return match;
    }
    throw new Error('Invalid compaction reasoning effort');
}
exports.RUNTIME_EFFORT_BUDGETS = {
    none: 0,
    minimal: 1024,
    low: 1024,
    medium: 4096,
    high: 8192,
    xhigh: 16384,
    max: 32768,
    ultra: 32768,
};
exports.LEGACY_ANTHROPIC_EFFORT_BUDGETS = {
    minimal: 1024,
    low: 2048,
    medium: 8192,
    high: 16384,
    xhigh: 24576,
    max: 32768,
    ultra: 32768,
};
const GEMINI_3_MINIMAL_LEVEL_PATTERN = /(?:^|\/)gemini-(?:3-flash|3[.-]1-flash-lite|3[.-]5-flash|3[.-]6-flash|3[.-]8-flash)(?:-|$)/;
const GEMINI_3_EXTENDED_LEVEL_PATTERN = /(?:^|\/)gemini-3[.-]1-pro(?:-|$)/;
const GEMINI_3_PRO_PATTERN = /(?:^|\/)gemini-3-pro(?:-|$)/;
// INV-06: Always emit string ThinkingLevel enum names on JSON wire because
// generativelanguage.v1main swaps XHIGH=6/MAX=7 vs aiplatform.master (MAX=6/XHIGH=7).
function resolveGoogleThinkingLevel(name, majorVersion, effort) {
    const isGemini4 = majorVersion === 4;
    const supportsExtended = isGemini4 || GEMINI_3_EXTENDED_LEVEL_PATTERN.test(name);
    if (effort === 'max' || effort === 'ultra')
        return supportsExtended ? 'MAX' : 'HIGH';
    if (effort === 'xhigh')
        return supportsExtended ? 'XHIGH' : 'HIGH';
    if (effort === 'high')
        return 'HIGH';
    if (effort === 'medium')
        return GEMINI_3_PRO_PATTERN.test(name) ? 'HIGH' : 'MEDIUM';
    const supportsMinimal = isGemini4 || GEMINI_3_MINIMAL_LEVEL_PATTERN.test(name);
    if (supportsMinimal && (effort === 'none' || effort === 'minimal'))
        return 'MINIMAL';
    return 'LOW';
}
const CONTINUATION_TEMPLATE_PREFIX = 'You have been working on the task described above but have not yet completed it. Write a continuation summary that will allow you (or another instance of yourself) to resume work efficiently in a future context window where the full conversation history will NOT be available';
const CONTINUATION_TEMPLATE_INFIX = 'Do not call any tools, simply just provide the summary based on the information available in the current context window.';
const CONTINUATION_TEMPLATE_SUFFIX = 'Wrap your response in <summary></summary> tags.';
const CONTINUATION_6_SECTION_MARKERS = [
    '1. **Task Overview**',
    '2. **Progress**',
    '3. **Key Findings**',
    '4. **Active Context**',
    '5. **Next Steps**',
    '6. **Commitments & Constraints**',
];
const CONTINUATION_7_SECTION_MARKERS = [
    '1. **Task Overview**',
    '2. **Progress**',
    '3. **Key Findings**',
    '4. **Errors & Fixes**',
    '5. **Active Context**',
    '6. **Next Steps**',
    '7. **Commitments & Constraints**',
];
const CONTINUATION_8_SECTION_MARKERS = [
    '1. **Task Overview**',
    '2. **Done**',
    '3. **Files Already Read**',
    '4. **Code Map**',
    '5. **Key Findings**',
    '6. **Active Context**',
    '7. **Commitments & Constraints**',
    '8. **Next Steps**',
];
const SESSION_SUMMARY_MARKERS = [
    '1. Outstanding User Requests',
    '2. User Knowledge',
    '3. Work Accomplished',
    '4. Model Knowledge',
    '5. Files and Code',
    '6. Current Work and Next Steps',
];
function hasOrderedMarkers(text, markers) {
    let cursor = 0;
    for (const marker of markers) {
        const index = text.indexOf(marker, cursor);
        if (index === -1)
            return false;
        cursor = index + marker.length;
    }
    return true;
}
/**
 * Fingerprints Antigravity IDE 2.5.5+ / Standalone 2.38.0 checkpoint & session
 * compaction requests. Only the final plain-text user turn can match.
 */
function isAntigravityCompactionRequest(body) {
    const last = body.contents?.[body.contents.length - 1];
    if (last?.role !== 'user' || !last.parts?.length)
        return false;
    if (last.parts.some((part) => typeof part.text !== 'string' || Object.keys(part).some((key) => key !== 'text'))) {
        return false;
    }
    const text = last.parts
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .join('\n')
        .replace(/\s+/g, ' ')
        .trim();
    const isContinuationTemplate = text.startsWith(CONTINUATION_TEMPLATE_PREFIX) &&
        text.includes(CONTINUATION_TEMPLATE_INFIX) &&
        text.endsWith(CONTINUATION_TEMPLATE_SUFFIX) &&
        (hasOrderedMarkers(text, CONTINUATION_8_SECTION_MARKERS) ||
            hasOrderedMarkers(text, CONTINUATION_7_SECTION_MARKERS) ||
            hasOrderedMarkers(text, CONTINUATION_6_SECTION_MARKERS));
    const isSessionTemplate = text.startsWith('Your main task now is to generate a continuation summary of this session.') &&
        text.includes('Another agent will read ONLY this summary to continue the work.') &&
        hasOrderedMarkers(text, SESSION_SUMMARY_MARKERS) &&
        text.endsWith('Do not call any tools. You must respond directly with the summary without calling any tools or attempting further investigation.');
    return isContinuationTemplate || isSessionTemplate;
}
/** Ordered most-specific first so labels reflect the best match. */
exports.REASONING_EFFORT_PATTERNS = [
    { pattern: /deepseek[-/.]?r1(?:$|[^0-9])/i, provider: 'deepseek', label: 'DeepSeek R1' },
    { pattern: /deepseek[-/.]?r2(?:$|[^0-9])/i, provider: 'deepseek', label: 'DeepSeek R2' },
    { pattern: /deepseek[-/.]?r[0-9]/i, provider: 'deepseek', label: 'DeepSeek R-series' },
    { pattern: /deepseek[-/.]?reasoner/i, provider: 'deepseek', label: 'DeepSeek Reasoner' },
    { pattern: /deepseek[-/.]?v3[.-][2-9](?:$|[^0-9])/i, provider: 'deepseek', label: 'DeepSeek V3.2+' },
    { pattern: /(?:^|\/|-)codex(?:$|[.-])/i, provider: 'openai', label: 'OpenAI Codex' },
    { pattern: /(?:^|\/)gpt-[5-9](?:$|[.-])/i, provider: 'openai', label: 'OpenAI GPT-5+' },
    { pattern: /^o[1-9][-\s]/i, provider: 'openai', label: 'OpenAI o-series' },
    { pattern: /^o[1-9]$/i, provider: 'openai', label: 'OpenAI o-series' },
    { pattern: /openai\/o[1-9]/i, provider: 'openai', label: 'OpenAI o-series (OpenRouter)' },
    { pattern: /o4-mini/i, provider: 'openai', label: 'OpenAI o4-mini' },
    { pattern: /o3-mini/i, provider: 'openai', label: 'OpenAI o3-mini' },
    { pattern: /o1-mini/i, provider: 'openai', label: 'OpenAI o1-mini' },
    { pattern: capabilities_js_1.ADAPTIVE_ANTHROPIC_PATTERN, provider: 'anthropic', label: 'Claude Adaptive' },
    { pattern: /(?:^|\/)gemini-(?:2\.5|[3-9](?:\.\d+)?)(?:$|[.-])/i, provider: 'google', label: 'Gemini Thinking' },
    { pattern: /(?:^|\/)grok-3-mini(?:$|[.-])/i, provider: 'xai', label: 'Grok 3 Mini' },
    { pattern: /(?:^|\/)grok-[4-9](?:$|[.-])/i, provider: 'xai', label: 'Grok 4+' },
    { pattern: /stepfun/i, provider: 'nvidia', label: 'NVIDIA stepfun' },
    { pattern: /step-[0-9]/i, provider: 'nvidia', label: 'NVIDIA stepfun' },
    { pattern: /qwen.*think/i, provider: 'qwen', label: 'Qwen Thinking' },
    { pattern: /qwq/i, provider: 'qwen', label: 'QwQ (Qwen reasoning)' },
    { pattern: /glm.*think/i, provider: 'zhipu', label: 'GLM Thinking' },
    { pattern: /kimi.*think/i, provider: 'moonshot', label: 'Kimi Thinking' },
    { pattern: /-thinking$/i, provider: 'generic', label: 'Thinking model' },
    { pattern: /[-/]thinking[-/]/i, provider: 'generic', label: 'Thinking model' },
    { pattern: /[-/]reasoner/i, provider: 'generic', label: 'Reasoning model' },
];
function supportsReasoningEffort(resolvedModel) {
    const lower = resolvedModel.trim().toLowerCase();
    if (!lower || capabilities_js_1.NO_THINK_PREFIX_PATTERN.test(lower))
        return false;
    return exports.REASONING_EFFORT_PATTERNS.some((entry) => entry.pattern.test(lower));
}
function getReasoningLabel(resolvedModel) {
    const lower = resolvedModel.trim().toLowerCase();
    if (!lower || capabilities_js_1.NO_THINK_PREFIX_PATTERN.test(lower))
        return null;
    const match = exports.REASONING_EFFORT_PATTERNS.find((entry) => entry.pattern.test(lower));
    return match ? match.label : null;
}
//# sourceMappingURL=reasoning.js.map