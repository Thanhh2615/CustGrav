import { dataFile, writeFileAtomic } from './storage/data-paths.js';
import { hasForbiddenKey, isPlainObject } from './support.js';
import fs from 'fs';
import { logger } from './logger.js';

const BLOCKLIST_PATH = dataFile('blocklist.json');
const MAX_ITEMS_PER_LIST = 200;
const MAX_PATTERN_LENGTH = 256;
const MAX_GLOB_WILDCARDS = 8;
const MAX_UNBOUNDED_DOT_WILDCARDS = 4;
const ALLOWED_BLOCKLIST_KEYS = new Set(['blockedProviders', 'blockedModels', 'contentPatterns']);

export class BlocklistValidationError extends Error {}

export interface BlocklistData {
  blockedProviders: string[];
  blockedModels: string[];
  contentPatterns: string[];
}

interface CompiledModelRule {
  raw: string;
  regex: RegExp | null;
}

interface CompiledContentRule {
  raw: string;
  regex: RegExp;
}

interface GroupFrame {
  bodyStart: number;
  hasRepeatingQuantifier: boolean;
  hasAlternation: boolean;
}

let blocklist: BlocklistData = { blockedProviders: [], blockedModels: [], contentPatterns: [] };
let compiledModels: CompiledModelRule[] = [];
let compiledContent: CompiledContentRule[] = [];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileModelGlob(pattern: string): RegExp | null {
  if (!pattern.includes('*')) return null;
  const collapsed = pattern.replace(/\*+/g, '*');
  const wildcardCount = (collapsed.match(/\*/g) || []).length;
  if (wildcardCount > MAX_GLOB_WILDCARDS) {
    throw new BlocklistValidationError(`Blocked model glob has too many wildcards (max ${MAX_GLOB_WILDCARDS})`);
  }
  const source = '^' + collapsed.split('*').map(escapeRegex).join('.*') + '$';
  try {
    return new RegExp(source);
  } catch {
    throw new BlocklistValidationError(`Invalid blocked model pattern: ${pattern}`);
  }
}

function readQuantifier(pattern: string, index: number): { end: number; repeating: boolean } | null {
  const ch = pattern[index];
  if (ch === '*' || ch === '+') {
    const end = pattern[index + 1] === '?' ? index + 2 : index + 1;
    return { end, repeating: true };
  }
  if (ch === '?') {
    const end = pattern[index + 1] === '?' ? index + 2 : index + 1;
    return { end, repeating: false };
  }
  if (ch === '{') {
    const match = /^\{(\d+)(?:,(\d*))?\}\??/.exec(pattern.slice(index));
    if (!match) return null;
    const min = Number.parseInt(match[1], 10);
    const hasComma = match[2] !== undefined;
    const max = hasComma ? (match[2] === '' ? Number.POSITIVE_INFINITY : Number.parseInt(match[2], 10)) : min;
    return { end: index + match[0].length, repeating: max > 1 };
  }
  return null;
}

function splitTopLevelAlternation(body: string): string[] {
  const branches: string[] = [];
  let depth = 0;
  let inClass = false;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (inClass) {
      if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch === '(') {
      depth++;
      continue;
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (ch === '|' && depth === 0) {
      branches.push(body.slice(start, i));
      start = i + 1;
    }
  }
  branches.push(body.slice(start));
  return branches;
}

function alternationMayOverlap(body: string): boolean {
  const branches = splitTopLevelAlternation(body);
  if (branches.length < 2) return false;
  const leadingChars = new Set<string>();
  for (const branch of branches) {
    if (!branch) return true;
    let lead = branch[0];
    if (lead === '\\') {
      if (branch.length < 2) return true;
      const esc = branch[1];
      if (/[dDwWsSpPbB]/.test(esc)) return true;
      lead = esc;
    } else if (lead === '.' || lead === '[' || lead === '(' || lead === '^' || lead === '$') {
      return true;
    }
    const normalized = lead.toLowerCase();
    if (leadingChars.has(normalized)) return true;
    leadingChars.add(normalized);
  }
  return false;
}

function canMatchEmpty(body: string): boolean {
  try {
    return new RegExp(`^(?:${body})$`, 'i').test('');
  } catch {
    return true;
  }
}

function hasUnsafeRegex(pattern: string): boolean {
  const stack: GroupFrame[] = [];
  let inClass = false;
  let dotWildcardCount = 0;
  let prevWasUnboundedDot = false;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      const next = pattern[i + 1];
      if (next !== undefined && (/[1-9]/.test(next) || (next === 'k' && pattern[i + 2] === '<'))) {
        return true;
      }
      i++;
      prevWasUnboundedDot = false;
      const q = readQuantifier(pattern, i + 1);
      if (q) {
        if (q.repeating && stack.length > 0) stack[stack.length - 1].hasRepeatingQuantifier = true;
        i = q.end - 1;
      }
      continue;
    }
    if (inClass) {
      if (ch === ']') {
        inClass = false;
        prevWasUnboundedDot = false;
        const q = readQuantifier(pattern, i + 1);
        if (q) {
          if (q.repeating && stack.length > 0) stack[stack.length - 1].hasRepeatingQuantifier = true;
          i = q.end - 1;
        }
      }
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch === '(') {
      prevWasUnboundedDot = false;
      let bodyStart = i + 1;
      if (pattern[i + 1] === '?') {
        if (pattern[i + 2] === ':' || pattern[i + 2] === '=' || pattern[i + 2] === '!') {
          bodyStart = i + 3;
          i += 2;
        } else if (pattern[i + 2] === '<' && (pattern[i + 3] === '=' || pattern[i + 3] === '!')) {
          bodyStart = i + 4;
          i += 3;
        } else if (pattern[i + 2] === '<') {
          const closeAngle = pattern.indexOf('>', i + 3);
          if (closeAngle > i + 3) {
            bodyStart = closeAngle + 1;
            i = closeAngle;
          }
        }
      }
      stack.push({ bodyStart, hasRepeatingQuantifier: false, hasAlternation: false });
      continue;
    }
    if (ch === '|') {
      prevWasUnboundedDot = false;
      if (stack.length > 0) stack[stack.length - 1].hasAlternation = true;
      continue;
    }
    if (ch === ')') {
      const frame = stack.pop();
      prevWasUnboundedDot = false;
      const q = readQuantifier(pattern, i + 1);
      if (frame && q) {
        if (q.repeating) {
          const body = pattern.slice(frame.bodyStart, i);
          if (
            frame.hasRepeatingQuantifier ||
            canMatchEmpty(body) ||
            (frame.hasAlternation && alternationMayOverlap(body))
          ) {
            return true;
          }
          if (stack.length > 0) stack[stack.length - 1].hasRepeatingQuantifier = true;
        } else if (frame.hasRepeatingQuantifier && stack.length > 0) {
          stack[stack.length - 1].hasRepeatingQuantifier = true;
        }
        i = q.end - 1;
      } else if (frame && frame.hasRepeatingQuantifier && stack.length > 0) {
        stack[stack.length - 1].hasRepeatingQuantifier = true;
      }
      continue;
    }
    const q = readQuantifier(pattern, i + 1);
    if (ch === '.' && q && q.repeating) {
      if (prevWasUnboundedDot) return true;
      dotWildcardCount++;
      if (dotWildcardCount > MAX_UNBOUNDED_DOT_WILDCARDS) return true;
      prevWasUnboundedDot = true;
    } else {
      prevWasUnboundedDot = false;
    }
    if (q) {
      if (q.repeating && stack.length > 0) stack[stack.length - 1].hasRepeatingQuantifier = true;
      i = q.end - 1;
    }
  }
  return false;
}

function compileContentPattern(pattern: string): RegExp {
  let compiled: RegExp;
  try {
    compiled = new RegExp(pattern, 'i');
  } catch {
    throw new BlocklistValidationError(`Invalid content regex pattern: ${pattern}`);
  }
  if (hasUnsafeRegex(pattern)) {
    throw new BlocklistValidationError(`Unsafe or catastrophic backtracking regex rejected: ${pattern}`);
  }
  return compiled;
}

function validateStringList(raw: unknown, field: string): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new BlocklistValidationError(`${field} must be an array of strings`);
  }
  if (raw.length > MAX_ITEMS_PER_LIST) {
    throw new BlocklistValidationError(`${field} exceeds maximum of ${MAX_ITEMS_PER_LIST} items`);
  }
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (typeof item !== 'string') {
      throw new BlocklistValidationError(`${field}[${i}] must be a string`);
    }
    if (item.length > MAX_PATTERN_LENGTH) {
      throw new BlocklistValidationError(`${field}[${i}] exceeds maximum length of ${MAX_PATTERN_LENGTH} characters`);
    }
    if (item.includes('\0')) {
      throw new BlocklistValidationError(`${field}[${i}] contains invalid NUL character`);
    }
    const trimmed = item.trim();
    if (trimmed) out.push(trimmed);
  }
  return out;
}

export function validateBlocklistData(raw: unknown): {
  data: BlocklistData;
  models: CompiledModelRule[];
  content: CompiledContentRule[];
} {
  if (!isPlainObject(raw) || hasForbiddenKey(raw)) {
    throw new BlocklistValidationError('Blocklist payload must be a plain JSON object');
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_BLOCKLIST_KEYS.has(key)) {
      throw new BlocklistValidationError(`Unsupported blocklist field: ${key}`);
    }
  }
  const blockedProviders = validateStringList(raw.blockedProviders, 'blockedProviders');
  const blockedModels = validateStringList(raw.blockedModels, 'blockedModels');
  const contentPatterns = validateStringList(raw.contentPatterns, 'contentPatterns');

  const models = blockedModels.map((pattern) => ({ raw: pattern, regex: compileModelGlob(pattern) }));
  const content = contentPatterns.map((pattern) => ({ raw: pattern, regex: compileContentPattern(pattern) }));

  return {
    data: { blockedProviders, blockedModels, contentPatterns },
    models,
    content,
  };
}

function load(): void {
  try {
    if (!fs.existsSync(BLOCKLIST_PATH)) {
      blocklist = { blockedProviders: [], blockedModels: [], contentPatterns: [] };
      compiledModels = [];
      compiledContent = [];
      return;
    }
    const parsed: unknown = JSON.parse(fs.readFileSync(BLOCKLIST_PATH, 'utf-8'));
    if (!isPlainObject(parsed)) {
      throw new Error('Blocklist root is not an object');
    }
    const blockedProviders = Array.isArray(parsed.blockedProviders)
      ? parsed.blockedProviders
          .filter((x): x is string => typeof x === 'string' && x.length <= MAX_PATTERN_LENGTH && !x.includes('\0'))
          .slice(0, MAX_ITEMS_PER_LIST)
      : [];
    const blockedModels: string[] = [];
    const nextModels: CompiledModelRule[] = [];
    if (Array.isArray(parsed.blockedModels)) {
      for (const item of parsed.blockedModels.slice(0, MAX_ITEMS_PER_LIST)) {
        if (typeof item !== 'string' || !item.trim() || item.length > MAX_PATTERN_LENGTH || item.includes('\0'))
          continue;
        try {
          const trimmed = item.trim();
          nextModels.push({ raw: trimmed, regex: compileModelGlob(trimmed) });
          blockedModels.push(trimmed);
        } catch {
          logger.warn('[blocklist] Skipping invalid model pattern from disk');
        }
      }
    }
    const contentPatterns: string[] = [];
    const nextContent: CompiledContentRule[] = [];
    if (Array.isArray(parsed.contentPatterns)) {
      for (const item of parsed.contentPatterns.slice(0, MAX_ITEMS_PER_LIST)) {
        if (typeof item !== 'string' || !item.trim() || item.length > MAX_PATTERN_LENGTH || item.includes('\0'))
          continue;
        try {
          const trimmed = item.trim();
          nextContent.push({ raw: trimmed, regex: compileContentPattern(trimmed) });
          contentPatterns.push(trimmed);
        } catch {
          logger.warn('[blocklist] Skipping invalid or unsafe content pattern from disk');
        }
      }
    }
    blocklist = { blockedProviders, blockedModels, contentPatterns };
    compiledModels = nextModels;
    compiledContent = nextContent;
  } catch {
    blocklist = { blockedProviders: [], blockedModels: [], contentPatterns: [] };
    compiledModels = [];
    compiledContent = [];
  }
}

load();

export function reload(): void {
  load();
}

export function checkBlocked(
  providers: string | string[],
  model: string,
  content?: string,
): { blocked: boolean; reason?: string } {
  const providerList = Array.isArray(providers) ? providers : [providers];
  for (const p of providerList) {
    if (blocklist.blockedProviders.includes(p)) {
      return { blocked: true, reason: `Provider "${p}" is blocked` };
    }
  }
  for (const rule of compiledModels) {
    try {
      const matched = rule.regex ? rule.regex.test(model) : model === rule.raw || model.includes(rule.raw);
      if (matched) {
        return { blocked: true, reason: `Model "${model}" matches a blocked pattern` };
      }
    } catch {
      /* skip unexpected matching failure */
    }
  }
  if (content && compiledContent.length > 0) {
    for (const rule of compiledContent) {
      try {
        if (rule.regex.test(content)) {
          return { blocked: true, reason: `Content matches blocked pattern: ${rule.raw}` };
        }
      } catch {
        /* skip unexpected regex failure */
      }
    }
  }
  return { blocked: false };
}

export function getBlocklist(): BlocklistData {
  return {
    blockedProviders: [...blocklist.blockedProviders],
    blockedModels: [...blocklist.blockedModels],
    contentPatterns: [...blocklist.contentPatterns],
  };
}

export function saveBlocklist(raw: unknown): boolean {
  const validated = validateBlocklistData(raw);
  try {
    writeFileAtomic(BLOCKLIST_PATH, JSON.stringify(validated.data, null, 2), 0o600);
    blocklist = validated.data;
    compiledModels = validated.models;
    compiledContent = validated.content;
    logger.info('[blocklist] Saved');
    return true;
  } catch (e: any) {
    logger.error('[blocklist] Save failed', { error: e.message });
    return false;
  }
}
