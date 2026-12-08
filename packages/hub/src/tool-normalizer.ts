/**
 * Tool Normalizer
 *
 * Validates and fixes tool calls from external LLMs before forwarding them
 * to Antigravity. Handles:
 *
 * 1. **Name normalization** — `manageTask` → `manage_task`, aliases → canonical
 * 2. **Missing required params** — fills with defaults (e.g. Action → "list")
 * 3. **Type coercion** — string "true" → boolean true, "123" → 123
 * 4. **Param alias resolution** — `command` → `CommandLine`, `file` → `TargetFile`
 * 5. **Unknown param stripping** — removes params not in the tool's schema
 * 6. **Warning collection** — surfaces what was fixed for logging/debugging
 */

import { logger } from './logger.js';
import { toolCapabilityRegistry, type ToolCapabilityRegistry, type ToolParamDef } from './tool-capabilities.js';
import type { NormalizedToolCall } from './tool-capabilities.js';

const INTERNAL_PARAM_KEYS = new Set(['toolaction', 'toolsummary']);

function isInternalParamKey(key: string): boolean {
  return INTERNAL_PARAM_KEYS.has(key.toLowerCase());
}

function hasDeclaredParam(params: Record<string, ToolParamDef> | undefined, key: string): boolean {
  if (!params) return false;
  if (Object.prototype.hasOwnProperty.call(params, key)) return true;
  const lower = key.toLowerCase();
  return Object.keys(params).some((declared) => declared.toLowerCase() === lower);
}

/**
 * Strip Antigravity internal params (toolAction/toolSummary) only when they are
 * NOT declared in the live request schema for the resolved tool.
 */
export function stripUndeclaredInternalParams(
  args: Record<string, unknown>,
  toolName: string,
  registry: ToolCapabilityRegistry = toolCapabilityRegistry,
): Record<string, unknown> {
  if (!args || typeof args !== 'object') return {};
  const canonicalName = registry.resolveName(toolName);
  const params = registry.getSchema(canonicalName)?.params;
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (isInternalParamKey(key) && !hasDeclaredParam(params, key)) continue;
    cleaned[key] = value;
  }
  return cleaned;
}

// ─── Type coercion ─────────────────────────────────────────────────────

/**
 * Coerce a value to the target type.
 * Handles common model mistakes like string booleans and string numbers.
 */
function coerceValue(value: unknown, targetType: ToolParamDef['type']): unknown {
  if (value === null || value === undefined) return value;
  if (typeof targetType !== 'string') return value;

  switch (targetType) {
    case 'boolean': {
      if (typeof value === 'boolean') return value;
      if (typeof value === 'string') {
        const lower = value.toLowerCase().trim();
        if (['true', '1', 'yes', 'on'].includes(lower)) return true;
        if (['false', '0', 'no', 'off'].includes(lower)) return false;
      }
      if (typeof value === 'number') return value !== 0;
      return value;
    }
    case 'number':
    case 'integer': {
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) return value;
        return targetType === 'integer' ? Math.floor(value) : value;
      }
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed === '') return value;
        const num = Number(trimmed);
        if (Number.isFinite(num)) {
          return targetType === 'integer' ? Math.floor(num) : num;
        }
      }
      return value;
    }
    case 'array': {
      if (Array.isArray(value)) return value;
      if (typeof value === 'string') {
        // Try JSON array parse first
        try {
          const parsed = JSON.parse(value);
          if (Array.isArray(parsed)) return parsed;
        } catch {
          /* not JSON */
        }
        // Comma-separated → split into array
        if (value.includes(',')) {
          return value
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        }
        // Single value → wrap in array
        return [value];
      }
      return value;
    }
    case 'object': {
      if (typeof value === 'object' && !Array.isArray(value)) return value;
      if (typeof value === 'string') {
        try {
          const parsed = JSON.parse(value);
          if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) return parsed;
        } catch {
          /* not JSON */
        }
      }
      return value;
    }
    case 'string': {
      if (typeof value === 'string') return value;
      if (typeof value === 'number' || typeof value === 'boolean') return String(value);
      return value;
    }
    default:
      return value;
  }
}

// ─── Param alias resolution ───────────────────────────────────────────

/** Levenshtein edit distance — used for fuzzy param matching */
function levenshtein(a: string, b: string): number {
  const al = a.length;
  const bl = b.length;
  if (al === 0) return bl;
  if (bl === 0) return al;
  const dp: number[][] = Array.from({ length: al + 1 }, () => Array(bl + 1).fill(0));
  for (let i = 0; i <= al; i++) dp[i][0] = i;
  for (let j = 0; j <= bl; j++) dp[0][j] = j;
  for (let i = 1; i <= al; i++) {
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[al][bl];
}

/**
 * Try to resolve a param name to its canonical form for a given tool.
 * For dynamic tools (MCP tools), only exact and case-insensitive matching
 * is used — no fuzzy substring matching, since MCP tool param names are
 * defined by the server and the model is given those exact names.
 */
function resolveParamName(
  toolName: string,
  paramName: string,
  registry: ToolCapabilityRegistry = toolCapabilityRegistry,
): string {
  const schema = registry.getSchema(toolName);
  if (!schema) return paramName;

  // Direct match
  if (schema.params[paramName]) return paramName;

  const lower = paramName.toLowerCase();

  // Check if this is a dynamic tool (MCP tools). If so, only do exact
  // case-insensitive matching — no fuzzy substring matching.
  if (registry.isDynamicTool(toolName)) {
    for (const [canonical] of Object.entries(schema.params)) {
      if (canonical.toLowerCase() === lower) return canonical;
    }
    return paramName;
  }

  // Check aliases in the schema (well-known tools)
  for (const [canonical, def] of Object.entries(schema.params)) {
    if (canonical.toLowerCase() === lower) return canonical;
    for (const alias of def.aliases || []) {
      if (alias.toLowerCase() === lower) return canonical;
    }
  }

  // Fuzzy match: check if any param name contains or is contained
  for (const canonical of Object.keys(schema.params)) {
    const cl = canonical.toLowerCase();
    if (lower.includes(cl) || cl.includes(lower)) return canonical;
  }

  // Levenshtein fuzzy match — for close misspellings (max 2 edits, min 4 chars)
  if (paramName.length >= 4) {
    let bestMatch: string | null = null;
    let bestDist = Infinity;
    for (const canonical of Object.keys(schema.params)) {
      if (canonical.length < 4) continue;
      const dist = levenshtein(lower, canonical.toLowerCase());
      if (dist <= 2 && dist < bestDist) {
        bestDist = dist;
        bestMatch = canonical;
      }
    }
    if (bestMatch) return bestMatch;
  }

  return paramName; // Unknown — pass through
}

// ─── ask_question shape normalization ──────────────────────────────────

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

const ASK_QUESTION_NON_SCHEMA_KEYS = [
  'text',
  'prompt',
  'q',
  'choices',
  'multiSelect',
  'multiple',
  'multi_select',
  'allowMultiple',
  'header',
] as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function coerceAskQuestionBool(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') return true;
    if (lower === 'false' || lower === '0' || lower === 'no') return false;
  }
  if (typeof value === 'number') return value !== 0;
  return undefined;
}

function normalizeAskQuestionOption(option: unknown): { value: string | null; changed: boolean } {
  if (typeof option === 'string') return { value: option, changed: false };
  if (typeof option === 'number' || typeof option === 'boolean') return { value: String(option), changed: true };
  if (isPlainRecord(option)) {
    const rawLabel =
      (typeof option.label === 'string' && option.label.trim()) ||
      (typeof option.text === 'string' && option.text.trim()) ||
      (typeof option.title === 'string' && option.title.trim()) ||
      (typeof option.value === 'string' && option.value.trim()) ||
      (typeof option.name === 'string' && option.name.trim()) ||
      '';
    const rawDesc = typeof option.description === 'string' ? option.description.trim() : '';
    if (!rawLabel && !rawDesc) return { value: null, changed: true };
    if (rawLabel && rawDesc && !rawLabel.includes(rawDesc)) {
      return { value: `${rawLabel} — ${rawDesc}`, changed: true };
    }
    return { value: rawLabel || rawDesc, changed: true };
  }
  return { value: null, changed: true };
}

function normalizeAskQuestionEntry(entry: unknown): { value: unknown; changed: boolean } {
  if (typeof entry === 'string') {
    return { value: { question: entry }, changed: true };
  }
  if (!isPlainRecord(entry)) {
    return { value: entry, changed: false };
  }
  const out: Record<string, unknown> = { ...entry };
  let changed = false;

  if (out.question === undefined) {
    if (typeof out.text === 'string') {
      out.question = out.text;
      changed = true;
    } else if (typeof out.prompt === 'string') {
      out.question = out.prompt;
      changed = true;
    } else if (typeof out.q === 'string') {
      out.question = out.q;
      changed = true;
    }
  }

  let rawOptions = hasOwn(out, 'options') ? out.options : undefined;
  if (rawOptions === undefined && hasOwn(out, 'choices')) {
    rawOptions = out.choices;
    changed = true;
  }
  if (typeof rawOptions === 'string') {
    try {
      const parsed: unknown = JSON.parse(rawOptions);
      if (Array.isArray(parsed)) {
        rawOptions = parsed;
        changed = true;
      }
    } catch {
      /* keep non-JSON string untouched */
    }
  }
  if (Array.isArray(rawOptions)) {
    const normalizedOptions: string[] = [];
    for (const item of rawOptions) {
      const mapped = normalizeAskQuestionOption(item);
      if (mapped.changed) changed = true;
      if (mapped.value !== null) normalizedOptions.push(mapped.value);
    }
    out.options = normalizedOptions;
  }

  const rawMulti = hasOwn(out, 'is_multi_select')
    ? out.is_multi_select
    : hasOwn(out, 'multiSelect')
      ? out.multiSelect
      : hasOwn(out, 'multiple')
        ? out.multiple
        : hasOwn(out, 'multi_select')
          ? out.multi_select
          : hasOwn(out, 'allowMultiple')
            ? out.allowMultiple
            : undefined;
  if (rawMulti === null) {
    if (hasOwn(out, 'is_multi_select')) {
      delete out.is_multi_select;
      changed = true;
    }
  } else if (rawMulti !== undefined) {
    const coerced = coerceAskQuestionBool(rawMulti);
    if (coerced !== undefined) {
      if (out.is_multi_select !== coerced) changed = true;
      out.is_multi_select = coerced;
    }
  }

  for (const key of ASK_QUESTION_NON_SCHEMA_KEYS) {
    if (hasOwn(out, key)) {
      delete out[key];
      changed = true;
    }
  }

  return { value: out, changed };
}

function tryParseJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

function buildFlatQuestionEntry(args: Record<string, unknown>, questionValue: unknown): Record<string, unknown> {
  const flat: Record<string, unknown> = { question: questionValue };
  for (const key of [
    'options',
    'choices',
    'is_multi_select',
    'multiSelect',
    'multiple',
    'multi_select',
    'allowMultiple',
    'header',
  ] as const) {
    if (hasOwn(args, key) && args[key] !== undefined) flat[key] = args[key];
  }
  return flat;
}

function normalizeAskQuestionArgs(
  args: Record<string, unknown>,
  warnings: string[],
): { args: Record<string, unknown>; fixed: boolean } {
  let fixed = false;
  let rawList: unknown;
  let listSource: 'questions' | 'items' | 'entries' | 'flat' | null = null;

  if (hasOwn(args, 'questions') && args.questions !== undefined) {
    rawList = args.questions;
    listSource = 'questions';
  } else if (hasOwn(args, 'items') && args.items !== undefined) {
    rawList = args.items;
    listSource = 'items';
    warnings.push('Param "items" → "questions"');
    fixed = true;
  } else if (hasOwn(args, 'entries') && args.entries !== undefined) {
    rawList = args.entries;
    listSource = 'entries';
    warnings.push('Param "entries" → "questions"');
    fixed = true;
  } else if (
    (hasOwn(args, 'question') && args.question !== undefined) ||
    (hasOwn(args, 'text') && args.text !== undefined) ||
    (hasOwn(args, 'prompt') && args.prompt !== undefined) ||
    (hasOwn(args, 'q') && args.q !== undefined)
  ) {
    listSource = 'flat';
  }

  if (listSource === null) {
    warnings.push('Missing required "questions" — no default available');
    return { args: {}, fixed: Object.keys(args).length > 0 };
  }

  let list: unknown[];
  if (listSource === 'flat') {
    const rawQ = hasOwn(args, 'question')
      ? args.question
      : hasOwn(args, 'text')
        ? args.text
        : hasOwn(args, 'prompt')
          ? args.prompt
          : args.q;
    if (Array.isArray(rawQ)) {
      list = rawQ;
      warnings.push('Mapped singular question array to questions');
    } else if (isPlainRecord(rawQ)) {
      list = [rawQ];
      warnings.push('Wrapped single question in array');
    } else if (typeof rawQ === 'string' && rawQ.trim().startsWith('[')) {
      const parsed = tryParseJson(rawQ);
      if (parsed.ok && Array.isArray(parsed.value)) {
        list = parsed.value;
        warnings.push('Parsed JSON array string for ask_question.questions');
      } else {
        list = [buildFlatQuestionEntry(args, rawQ)];
        warnings.push('Wrapped flat ask_question arguments in array');
      }
    } else {
      list = [buildFlatQuestionEntry(args, rawQ)];
      warnings.push('Wrapped flat ask_question arguments in array');
    }
    fixed = true;
  } else if (Array.isArray(rawList)) {
    list = rawList;
  } else if (typeof rawList === 'string') {
    const parsed = tryParseJson(rawList);
    if (parsed.ok && Array.isArray(parsed.value)) {
      list = parsed.value;
      warnings.push('Parsed JSON array string for ask_question.questions');
    } else if (parsed.ok && isPlainRecord(parsed.value)) {
      list = [parsed.value];
      warnings.push('Wrapped single question in array');
    } else {
      list = [buildFlatQuestionEntry(args, rawList)];
      warnings.push('Wrapped single question in array');
    }
    fixed = true;
  } else if (isPlainRecord(rawList)) {
    list = [rawList];
    warnings.push('Wrapped single question in array');
    fixed = true;
  } else {
    list = [rawList];
    warnings.push('Wrapped single question in array');
    fixed = true;
  }

  const normalizedList = list.map((item) => {
    const entry = normalizeAskQuestionEntry(item);
    if (entry.changed) fixed = true;
    return entry.value;
  });

  const knownTopKeys = new Set([
    'questions',
    'items',
    'entries',
    'question',
    'text',
    'prompt',
    'q',
    'options',
    'choices',
    'is_multi_select',
    'multiSelect',
    'multiple',
    'multi_select',
    'allowMultiple',
    'header',
  ]);
  for (const rawKey of Object.keys(args)) {
    if (!knownTopKeys.has(rawKey)) {
      warnings.push(`Unknown param "${rawKey}" for ask_question — stripped`);
      fixed = true;
    }
  }

  return { args: { questions: normalizedList }, fixed };
}

// ─── Normalizer ────────────────────────────────────────────────────────

/**
 * Normalize a tool call from an external LLM.
 *
 * Returns the normalized name, args, and any warnings.
 * If the tool is unknown, returns the input unchanged.
 */
export function normalizeToolCall(
  name: string,
  args: Record<string, unknown>,
  registry: ToolCapabilityRegistry = toolCapabilityRegistry,
): NormalizedToolCall {
  // Guard against null/undefined args (can happen with malformed LLM output)
  if (!args || typeof args !== 'object') {
    args = {};
  }

  const warnings: string[] = [];
  let fixed = false;

  // Step 1: Resolve tool name
  const canonicalName = registry.resolveName(name);
  if (canonicalName !== name) {
    warnings.push(`Tool name "${name}" → "${canonicalName}"`);
    fixed = true;
  }

  // Get schema
  const schema = registry.getSchema(canonicalName);
  if (!schema) {
    // Unknown tool — pass through without modification
    return { name: canonicalName, args };
  }

  // Normalize ask_question shapes before generic alias/strip loop so flat
  // `{ question, options, is_multi_select }` is never comma-split or stripped.
  if (canonicalName === 'ask_question' && hasOwn(schema.params, 'questions')) {
    const normalized = normalizeAskQuestionArgs(args, warnings);
    return {
      name: canonicalName,
      args: normalized.args,
      warnings: warnings.length > 0 ? warnings : undefined,
      fixed: fixed || normalized.fixed,
    };
  }

  // Step 2: Resolve param aliases and coerce types
  const normalizedArgs: Record<string, unknown> = {};
  const seenParams = new Set<string>();

  for (const [rawKey, rawValue] of Object.entries(args)) {
    // Strip undeclared Antigravity internal params before fuzzy matching so
    // e.g. `toolAction` never overwrites `manage_task.Action`.
    if (isInternalParamKey(rawKey) && !hasDeclaredParam(schema.params, rawKey)) {
      warnings.push(`Unknown param "${rawKey}" for ${canonicalName} — stripped`);
      fixed = true;
      continue;
    }

    const canonicalKey = resolveParamName(canonicalName, rawKey, registry);
    const paramDef = schema.params[canonicalKey];

    if (!paramDef) {
      // Unknown param — skip it (but log warning)
      warnings.push(`Unknown param "${rawKey}" for ${canonicalName} — stripped`);
      fixed = true;
      continue;
    }

    // Track if param name was resolved via fuzzy/alias matching
    if (canonicalKey !== rawKey) {
      warnings.push(`Param "${rawKey}" → "${canonicalKey}"`);
      fixed = true;
    }

    // Type coercion
    const coerced = coerceValue(rawValue, paramDef.type);
    if (coerced !== rawValue) {
      warnings.push(`Coerced "${rawKey}" from ${typeof rawValue} to ${paramDef.type}`);
      fixed = true;
    }

    normalizedArgs[canonicalKey] = coerced;
    seenParams.add(canonicalKey);
  }

  // Step 3: Fill missing params with defaults (required AND optional with defaults).
  // Preserve declared internal params (e.g. v2 run_command.toolSummary) instead of skipping them.
  for (const [paramName, paramDef] of Object.entries(schema.params)) {
    if (canonicalName === 'run_command' && paramName === 'toolSummary' && paramDef.required) {
      const current = normalizedArgs[paramName];
      if (!seenParams.has(paramName) || typeof current !== 'string' || !current.trim()) {
        const fallback =
          typeof paramDef.default === 'string' && paramDef.default.trim() ? paramDef.default : 'Run shell command';
        normalizedArgs[paramName] = fallback;
        warnings.push(`Missing required "${paramName}" → default: ${JSON.stringify(fallback)}`);
        fixed = true;
      }
      continue;
    }
    if (!seenParams.has(paramName) && paramDef.default !== undefined) {
      normalizedArgs[paramName] = paramDef.default;
      if (paramDef.required) {
        warnings.push(`Missing required "${paramName}" → default: ${JSON.stringify(paramDef.default)}`);
      }
      fixed = true;
    } else if (paramDef.required && !seenParams.has(paramName)) {
      warnings.push(`Missing required "${paramName}" — no default available`);
    }
  }

  // Step 4: Handle special case — manage_task with TaskId but no Action
  if (
    canonicalName === 'manage_task' &&
    normalizedArgs['TaskId'] &&
    !normalizedArgs['Action'] &&
    seenParams.has('TaskId')
  ) {
    // We already set Action default above, but double-check
    if (!seenParams.has('Action')) {
      // The missing Action was already handled by the default above
    }
  }

  // Step 5: Post-process — wrap single objects in arrays for tools that expect arrays
  // Models sometimes pass {TypeName:"x",Role:"y",Prompt:"z"} instead of [{...}]
  // Note: coerceValue already wraps objects in arrays for array types, but we
  // also need to handle the case where the value was already an array from coerceValue
  // and check for the specific tools.
  if (canonicalName === 'invoke_subagent' && normalizedArgs.Subagents) {
    if (!Array.isArray(normalizedArgs.Subagents)) {
      normalizedArgs.Subagents = [normalizedArgs.Subagents];
      warnings.push('Wrapped single SubagentConfig in array');
      fixed = true;
    }
  }
  if (canonicalName === 'ask_question' && normalizedArgs.questions) {
    if (!Array.isArray(normalizedArgs.questions)) {
      normalizedArgs.questions = [normalizedArgs.questions];
      warnings.push('Wrapped single question in array');
      fixed = true;
    }
  }

  return {
    name: canonicalName,
    args: normalizedArgs,
    warnings: warnings.length > 0 ? warnings : undefined,
    fixed,
  };
}

/**
 * Normalize all tool calls from a stream response.
 * Applies normalizeToolCall to each tool call chunk.
 */
export function normalizeToolCalls(
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>,
): Array<{ name: string; args: Record<string, unknown>; warnings?: string[] }> {
  return toolCalls.map((tc) => normalizeToolCall(tc.name, tc.args));
}
