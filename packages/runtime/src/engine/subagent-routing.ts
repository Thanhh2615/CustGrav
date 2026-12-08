import { createHash, randomUUID } from 'crypto';
import log from 'electron-log';
import type { GeminiBody } from './request-options';

type JsonObject = Record<string, unknown>;
export type SubagentModelResolver = (selector: string) => string | undefined;
export interface SwarmModelIdentity {
  catalogId: string;
  placeholderId?: string;
}
export type SwarmModelIdentityResolver = (modelName: string) => SwarmModelIdentity | undefined;
export interface RewriteCandidateOptions {
  resolveSwarmIdentity?: SwarmModelIdentityResolver;
  warn?: (message: string) => void;
}

export class SubagentRoutingError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
    this.name = 'SubagentRoutingError';
  }
}

export interface SubagentRoutingContext {
  readonly scope: string;
  readonly stable: boolean;
  readonly requestId: string;
  /** Set to the actual configured provider attempt before emitting its output. */
  modelName?: string;
  /** The incoming HTTP request's matched custom model before subagent override. */
  httpModelName?: string;
  /** Lazily resolves allocated catalogId + placeholderId for swarm omitted-model routing. */
  resolveSwarmIdentity?: SwarmModelIdentityResolver;
  /** Opt-in default custom model saved name for omitted swarm{action:"add"} calls (default OFF). */
  swarmDefaultWorkerModel?: string;
}

interface SpawnIntent {
  selector?: string;
  modelName?: string;
  inherited?: boolean;
  token?: string;
}
interface CallState {
  scope: string;
  toolId: string;
  requestId: string;
  intents: SpawnIntent[];
  originalDigest: string;
  clientDigest: string;
  touched: number;
}
interface TokenState {
  scope: string;
  toolId: string;
  selector: string;
  modelName: string;
  inherited?: boolean;
  parentHttpModelName?: string;
  childScope?: string;
  touched: number;
}
interface Binding {
  token: string;
  modelName: string;
  httpModelName?: string;
  touched: number;
}

const TIERS = new Set(['inherit', 'flash_lite', 'flash', 'pro']);
const MARKER = /\[antigravity-subagent-route:([0-9a-f-]{36})\]/g;
const MARKER_LITERAL_PREFIX = '[antigravity-subagent-route:';
const SYSTEM_MESSAGE_HEADER =
  'The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.';
const SYSTEM_MESSAGE_PREFIX = `${SYSTEM_MESSAGE_HEADER}\n\n<SYSTEM_MESSAGE>\n`;
const SYSTEM_MESSAGE_SUFFIX = '\n</SYSTEM_MESSAGE>';
const DELIVERED_MESSAGE_PREFIX = /^\[Message\] (?:timestamp=\S+ )?sender=\S+ priority=\S+ content=/;
const DESCRIPTION =
  'Model for this subagent: inherit (default), flash_lite, flash, or pro, or the exact saved name of an enabled custom model configured in Antigravity. Display labels and unconfigured model names are not accepted.';

function extractSystemMessageBody(text: string): string | undefined {
  if (!text.startsWith(SYSTEM_MESSAGE_HEADER)) return undefined;
  const normalized = text.includes('\r') ? text.replace(/\r\n/g, '\n') : text;
  if (!normalized.startsWith(SYSTEM_MESSAGE_PREFIX) || !normalized.endsWith(SYSTEM_MESSAGE_SUFFIX)) {
    return undefined;
  }
  const bodyEnd = normalized.length - SYSTEM_MESSAGE_SUFFIX.length;
  if (bodyEnd < SYSTEM_MESSAGE_PREFIX.length) return undefined;
  return normalized.slice(SYSTEM_MESSAGE_PREFIX.length, bodyEnd);
}

function isLeadingSystemPreamble(content: NonNullable<GeminiBody['contents']>[number]): boolean {
  const parts = content.parts;
  if (!Array.isArray(parts) || parts.length === 0) return false;
  for (const part of parts) {
    if (!part || typeof part !== 'object') return false;
    if (typeof part.text !== 'string') return false;
    if (part.functionCall || part.functionResponse || part.inlineData || part.fileData || part.thought) return false;
    const body = extractSystemMessageBody(part.text);
    if (body === undefined) return false;
    if (body.includes('</SYSTEM_MESSAGE>')) return false;
    if (body.startsWith('[Message] ')) return false;
    if (body.includes('<USER_REQUEST>')) return false;
    if (body.includes(MARKER_LITERAL_PREFIX)) return false;
  }
  return true;
}

function isLeadingDeveloperOrSystemPreamble(content: NonNullable<GeminiBody['contents']>[number]): boolean {
  if (content.role !== 'developer' && content.role !== 'system') return false;
  const parts = content.parts;
  if (!Array.isArray(parts) || parts.length === 0) return false;
  for (const part of parts) {
    if (!part || typeof part !== 'object') return false;
    if (typeof part.text !== 'string') return false;
    if (part.functionCall || part.functionResponse || part.inlineData || part.fileData || part.thought) return false;
    if (part.text.includes(MARKER_LITERAL_PREFIX)) return false;
  }
  return true;
}

function isDeliveredSystemMessage(text: string): boolean {
  const body = extractSystemMessageBody(text);
  return body !== undefined && DELIVERED_MESSAGE_PREFIX.test(body);
}

function object(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : undefined;
}
function identifier(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value
    ? value
    : undefined;
}
function clone<T>(value: T): T {
  return structuredClone(value);
}
function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function tokens(text: string): string[] {
  return [...text.matchAll(MARKER)].map((match) => match[1]);
}
function stripMarker(text: string, token: string): string {
  const marker = `[antigravity-subagent-route:${token}]`;
  return text.split(`\n\n${marker}`).join('').split(marker).join('');
}
function nextSubagentCallId(): string {
  return `subagent_${randomUUID().replace(/-/g, '').slice(0, 28)}`;
}
function setEntryModel(entry: JsonObject, value: string | undefined, callArgs?: JsonObject): void {
  if (value === undefined) {
    delete entry.Model;
    delete entry.model;
    return;
  }
  const hasUpper = 'Model' in entry;
  const hasLower = 'model' in entry;
  if (hasUpper) entry.Model = value;
  if (hasLower) entry.model = value;
  if (!hasUpper && !hasLower) {
    const usesLower =
      ('prompt' in entry || 'typeName' in entry || Array.isArray(callArgs?.subagents)) &&
      !('Prompt' in entry || 'TypeName' in entry || Array.isArray(callArgs?.Subagents));
    entry[usesLower ? 'model' : 'Model'] = value;
  }
}
function stripEntryPromptMarkers(entry: JsonObject, token: string): void {
  if (typeof entry.Prompt === 'string') entry.Prompt = stripMarker(entry.Prompt, token);
  if (typeof entry.prompt === 'string') entry.prompt = stripMarker(entry.prompt, token);
}
function appendEntryPromptMarker(entry: JsonObject, token: string): void {
  const suffix = `\n\n[antigravity-subagent-route:${token}]`;
  if (typeof entry.Prompt === 'string') entry.Prompt += suffix;
  if (typeof entry.prompt === 'string') entry.prompt += suffix;
}

/**
 * Compaction can quote child snapshots as JSON inside an ordinary user message.
 * Their initialPrompt is history, not the current child's routing instruction.
 * Only edit values in complete valid JSON objects; preserve all surrounding prose
 * and leave malformed JSON or markers in other fields subject to normal guards.
 */
function stripHistoricalPromptMarkers(text: string): string {
  if (
    !text.includes('{') ||
    !text.includes('}') ||
    (!text.includes('antigravity-subagent-route:') && !text.includes('\\u'))
  ) {
    return text;
  }
  const lastClose = text.lastIndexOf('}');
  let result = '';
  let copied = 0;
  for (let start = text.indexOf('{'); start !== -1 && start < lastClose; start = text.indexOf('{', start + 1)) {
    let depth = 1;
    let quoted = false;
    let end = start + 1;
    for (; end < text.length && depth > 0; end++) {
      const char = text[end];
      if (quoted && char === '\\') end++;
      else if (char === '"') quoted = !quoted;
      else if (quoted && (char === '\n' || char === '\r')) {
        depth = -1;
        break;
      } else if (!quoted && char === '{') depth++;
      else if (!quoted && char === '}') depth--;
    }
    if (depth !== 0) continue;
    const json = text.slice(start, end);
    try {
      JSON.parse(json);
    } catch {
      continue;
    }
    const strings = /"(?:\\.|[^"\\])*"/g;
    const replacements: { start: number; end: number; value: string }[] = [];
    let match: RegExpExecArray;
    while ((match = strings.exec(json))) {
      if (JSON.parse(match[0]) !== 'initialPrompt') continue;
      const rest = json.slice(strings.lastIndex);
      const colon = /^\s*:\s*(?=")/.exec(rest);
      if (!colon) continue;
      strings.lastIndex += colon[0].length;
      const value = strings.exec(json)!;
      const decoded = JSON.parse(value[0]) as string;
      let cleaned = decoded;
      for (const token of tokens(decoded)) cleaned = stripMarker(cleaned, token);
      if (cleaned !== decoded)
        replacements.push({ start: value.index, end: strings.lastIndex, value: JSON.stringify(cleaned) });
    }
    if (replacements.length) {
      result += text.slice(copied, start);
      let offset = 0;
      for (const replacement of replacements) {
        result += json.slice(offset, replacement.start) + replacement.value;
        offset = replacement.end;
      }
      result += json.slice(offset);
      copied = end;
    }
    start = end - 1;
  }
  return result + text.slice(copied);
}
function subagents(call: JsonObject): JsonObject[] | undefined {
  const args = object(call.args);
  if (!args) return undefined;
  if (Array.isArray(args.Subagents)) return args.Subagents.map(object);
  if (Array.isArray(args.subagents)) return args.subagents.map(object);
  if (
    'Prompt' in args ||
    'prompt' in args ||
    'Model' in args ||
    'model' in args ||
    'TypeName' in args ||
    'typeName' in args
  ) {
    return [args];
  }
  return undefined;
}
function callKey(scope: string, id: string): string {
  return JSON.stringify([scope, id]);
}

/** Parse only structured tool output, never conversation IDs mentioned in arbitrary prose. */
function childIds(value: unknown, depth = 0): string[] | undefined {
  if (depth > 4) return undefined;
  if (typeof value === 'string') {
    try {
      return childIds(JSON.parse(value), depth + 1);
    } catch {
      return undefined;
    }
  }
  if (Array.isArray(value)) {
    const ids = value.map((entry) => identifier(object(entry)?.conversationId));
    return ids.length && ids.every(Boolean) ? ids : undefined;
  }
  const record = object(value);
  if (!record) return undefined;
  if (identifier(record.conversationId)) return [record.conversationId as string];
  if ('output' in record) return childIds(record.output, depth + 1);
  for (const key of ['Subagents', 'subagents', 'results', 'result', 'data']) {
    if (key in record) return childIds(record[key], depth + 1);
  }
  return undefined;
}

/**
 * Bridge the IDE's fixed subagent tiers at the common Gemini boundary. Provider
 * translators never own this state: history can switch providers at any turn.
 * Opaque, locally issued prompt markers route the very first child request,
 * before its parent receives the spawn tool result.
 */
export class SubagentRoutingBridge {
  private readonly calls = new Map<string, CallState>();
  private readonly markers = new Map<string, TokenState>();
  private readonly bindings = new Map<string, Binding>();
  /** Bounded scope-only tombstones prevent silent fallback after cache expiry. */
  private readonly expiredScopes = new Set<string>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: { ttlMs?: number; maxEntries?: number; now?: () => number } = {}) {
    this.ttlMs = options.ttlMs ?? 60 * 60 * 1000;
    this.maxEntries = options.maxEntries ?? 4096;
    this.now = options.now ?? Date.now;
    if (this.ttlMs <= 0 || this.maxEntries < 1) throw new Error('Invalid subagent routing cache limits.');
  }

  clear(): void {
    this.calls.clear();
    this.markers.clear();
    this.bindings.clear();
    this.expiredScopes.clear();
  }

  private touch<K, V extends { touched: number }>(map: Map<K, V>, key: K, entry: V): void {
    entry.touched = this.now();
    map.delete(key);
    map.set(key, entry);
  }

  private markExpiredScope(scope: string): void {
    this.expiredScopes.delete(scope);
    this.expiredScopes.add(scope);
  }

  private prune(): void {
    const time = this.now();
    for (const map of [this.calls, this.markers] as Map<string, { touched: number }>[]) {
      for (const [key, entry] of map) if (time - entry.touched >= this.ttlMs) map.delete(key);
      while (map.size > this.maxEntries) map.delete(map.keys().next().value!);
    }
    for (const [scope, binding] of this.bindings) {
      if (time - binding.touched >= this.ttlMs || !this.markers.has(binding.token)) {
        this.bindings.delete(scope);
        this.markExpiredScope(scope);
      }
    }
    while (this.bindings.size > this.maxEntries) {
      const scope = this.bindings.keys().next().value!;
      this.bindings.delete(scope);
      this.markExpiredScope(scope);
    }
    while (this.expiredScopes.size > this.maxEntries)
      this.expiredScopes.delete(this.expiredScopes.values().next().value!);
  }

  private requireMarker(token: string): TokenState {
    const intent = this.markers.get(token);
    if (!intent)
      throw new SubagentRoutingError(
        'Subagent model routing has expired or is unknown. Start a new subagent from its parent.',
      );
    return intent;
  }

  private requireModel(name: string, resolve: SubagentModelResolver): string {
    const selected = resolve(name);
    if (!selected)
      throw new SubagentRoutingError('The requested subagent model is not an enabled configured custom model.', 400);
    return selected;
  }

  private requireBoundModel(name: string, resolve: SubagentModelResolver): string {
    if (this.requireModel(name, resolve) !== name)
      throw new SubagentRoutingError(
        'The configured subagent model has changed. Start a new subagent with its current saved name.',
        400,
      );
    return name;
  }

  private validateBinding(scope: string, token: string): TokenState {
    const intent = this.requireMarker(token);
    if (scope === intent.scope)
      throw new SubagentRoutingError('A subagent route cannot replace its parent conversation model.');
    if (intent.childScope && intent.childScope !== scope)
      throw new SubagentRoutingError('This subagent route is already assigned to another conversation.');
    const existing = this.bindings.get(scope);
    if (existing && existing.token !== token)
      throw new SubagentRoutingError('Ambiguous subagent model routing for this conversation.');
    return intent;
  }

  private bind(scope: string, token: string, httpModelName?: string): void {
    const intent = this.validateBinding(scope, token);
    intent.childScope = scope;
    this.touch(this.markers, token, intent);
    this.expiredScopes.delete(scope);
    const prevHttpModel = this.bindings.get(scope)?.httpModelName;
    this.touch(this.bindings, scope, {
      token,
      modelName: intent.modelName,
      httpModelName: httpModelName ?? prevHttpModel,
      touched: this.now(),
    });
  }

  prepareRequest(
    body: GeminiBody,
    resolve: SubagentModelResolver,
    requestModelName?: string,
  ): {
    body: GeminiBody;
    context: SubagentRoutingContext;
    modelName?: string;
  } {
    this.prune();
    const prepared = clone(body);
    const conversation = identifier(object(prepared.labels)?.cascade_id) ?? identifier(prepared.conversationId);
    const context: SubagentRoutingContext = {
      scope: conversation ? `conversation:${conversation}` : `request:${randomUUID()}`,
      stable: Boolean(conversation),
      requestId: randomUUID(),
      httpModelName: requestModelName,
    };
    const contents = prepared.contents || [];
    let firstUser = -1;
    let skippedSystemPreamble = false;
    for (let i = 0; i < contents.length; i++) {
      const content = contents[i];
      if (content.role === 'developer' || content.role === 'system') {
        if (!isLeadingDeveloperOrSystemPreamble(content)) break;
        skippedSystemPreamble = true;
        continue;
      }
      if (content.role !== 'user') break;
      if (content.parts?.some((part) => part.functionResponse || part.functionCall)) break;
      if (!content.parts?.some((part) => typeof part.text === 'string')) continue;
      if (isLeadingSystemPreamble(content)) {
        skippedSystemPreamble = true;
        continue;
      }
      firstUser = i;
      break;
    }
    const routingTokens = new Set<string>();
    for (let index = 0; index < contents.length; index++) {
      const content = contents[index];
      if (content.role !== 'user') continue;
      for (const part of content.parts || []) {
        if (typeof part.text !== 'string' || part.functionCall || part.functionResponse) continue;
        const text = stripHistoricalPromptMarkers(part.text);
        part.text = text;
        const issued = tokens(text);
        for (const token of issued) {
          this.requireMarker(token);
          if (index !== firstUser || (skippedSystemPreamble && !isDeliveredSystemMessage(text)))
            throw new SubagentRoutingError('A subagent routing marker must belong to the initial child prompt.');
          routingTokens.add(token);
          part.text = stripMarker(part.text as string, token);
        }
      }
    }
    if (routingTokens.size > 1)
      throw new SubagentRoutingError('Multiple subagent model routes were found in one child prompt.');
    let modelName: string | undefined;
    for (const token of routingTokens) {
      const intent = this.requireMarker(token);
      if (intent.scope === context.scope)
        throw new SubagentRoutingError('A subagent route cannot replace its parent conversation model.');
      if (
        intent.inherited &&
        requestModelName &&
        requestModelName !== intent.modelName &&
        requestModelName !== intent.parentHttpModelName
      ) {
        intent.modelName = this.requireBoundModel(requestModelName, resolve);
      }
      modelName = this.requireBoundModel(intent.modelName, resolve);
      if (context.stable) this.bind(context.scope, token, requestModelName);
      this.touch(this.markers, token, intent);
    }
    if (!modelName && context.stable) {
      if (this.expiredScopes.has(context.scope))
        throw new SubagentRoutingError('This subagent model route has expired. Start a new subagent from its parent.');
      const binding = this.bindings.get(context.scope);
      if (binding) {
        const markerState = this.requireMarker(binding.token);
        this.touch(this.markers, binding.token, markerState);
        modelName = this.requireBoundModel(binding.modelName, resolve);
        if (binding.httpModelName) context.httpModelName = binding.httpModelName;
        this.touch(this.bindings, context.scope, binding);
      }
    }

    this.restoreHistory(prepared, context);
    this.relaxTools(prepared);
    this.prune();
    context.modelName = modelName;
    return { body: prepared, context, modelName };
  }

  private relaxTools(body: GeminiBody): void {
    if (!Array.isArray(body.tools)) return;
    for (const group of body.tools) {
      const declarations = object(group)?.functionDeclarations;
      if (!Array.isArray(declarations)) continue;
      for (const value of declarations) {
        const declaration = object(value);
        if (declaration?.name !== 'invoke_subagent') continue;
        for (const key of ['parameters', 'parametersJsonSchema']) {
          const parameters = object(clone(declaration[key]));
          if (!parameters) continue;
          let changed = false;

          // Batched form: parameters.properties.Subagents.items.properties.Model
          const array =
            object(object(parameters.properties)?.Subagents) ?? object(object(parameters.properties)?.subagents);
          const arrayModel =
            object(object(object(array?.items)?.properties)?.Model) ??
            object(object(object(array?.items)?.properties)?.model);
          if (arrayModel) {
            delete arrayModel.enum;
            arrayModel.description = DESCRIPTION;
            changed = true;
          }

          // Flat form: parameters.properties.Model
          const directModel =
            object(object(parameters.properties)?.Model) ?? object(object(parameters.properties)?.model);
          if (directModel) {
            delete directModel.enum;
            directModel.description = DESCRIPTION;
            changed = true;
          }

          if (changed) declaration[key] = parameters;
        }
      }
    }
  }

  private restoreHistory(body: GeminiBody, context: SubagentRoutingContext): void {
    const pending = new Map<string, CallState>();
    for (const content of body.contents || []) {
      for (const part of content.parts || []) {
        const call = object(part.functionCall);
        if (call?.name === 'invoke_subagent') {
          const entries = subagents(call);
          if (!entries) continue;
          const markerStates: TokenState[] = [];
          const entryMarkers = new Map<number, string>();
          let expired = false;
          const callArgs = object(call.args);
          for (let index = 0; index < entries.length; index++) {
            const entry = entries[index];
            if (!entry) continue;
            const entryTokens = [
              ...new Set([
                ...(typeof entry.Prompt === 'string' ? tokens(entry.Prompt) : []),
                ...(typeof entry.prompt === 'string' ? tokens(entry.prompt) : []),
              ]),
            ];
            if (!entryTokens.length) continue;
            if (entryTokens.length > 1)
              throw new SubagentRoutingError('Ambiguous subagent routing in conversation history.');
            for (const token of entryTokens) {
              stripEntryPromptMarkers(entry, token);
              const state = this.markers.get(token);
              // Restarted/expired history must not lock the parent out of
              // starting a fresh child. Only current child ingress fails closed.
              if (!state) {
                expired = true;
                continue;
              }
              if (context.stable && state.scope !== context.scope) {
                // Side-question (/btw) or forked conversations inherit a copy of the
                // parent's invoke_subagent history under a new scope. Strip the marker
                // and skip routing/binding it instead of rejecting the conversation.
                expired = true;
                continue;
              }
              markerStates.push(state);
              entryMarkers.set(index, token);
              setEntryModel(entry, state.selector, callArgs);
              this.touch(this.markers, token, state);
            }
          }
          const ids = new Set(markerStates.map((state) => callKey(state.scope, state.toolId)));
          if (ids.size > 1) throw new SubagentRoutingError('Subagent tool history contains unrelated spawn markers.');
          const id = identifier(call.id);
          const key = ids.size ? [...ids][0] : id ? callKey(context.scope, id) : undefined;
          const saved = key ? this.calls.get(key) : undefined;
          if (expired || !saved || saved.intents.length !== entries.length) continue;
          // With no marker, only an exact copy of the emitted arguments may
          // use the scoped ID. Reused builtin IDs must not inherit old intent.
          if (
            !markerStates.length &&
            digest(call.args) !== saved.clientDigest &&
            digest(call.args) !== saved.originalDigest
          )
            continue;
          if (saved.intents.some((intent) => intent.token && !this.markers.has(intent.token))) continue;
          for (const [index, token] of entryMarkers) {
            if (saved.intents[index]?.token !== token)
              throw new SubagentRoutingError('Subagent tool history changed the order of its spawn markers.');
          }
          if (!id) call.id = saved.toolId;
          const wireId = identifier(call.id);
          if (wireId) pending.set(wireId, saved);
          for (let index = 0; index < entries.length; index++) {
            const entry = entries[index];
            const intent = saved.intents[index];
            if (!entry || !intent.token) continue;
            const state = this.requireMarker(intent.token);
            setEntryModel(entry, intent.selector, callArgs);
            stripEntryPromptMarkers(entry, intent.token);
            this.touch(this.markers, intent.token, state);
          }
          if (key) this.touch(this.calls, key, saved);
        }
        const response = object(part.functionResponse);
        if (response?.name !== 'invoke_subagent') continue;
        const id = identifier(response.id);
        const pair = id ? pending.get(id) : pending.size === 1 ? [...pending.values()][0] : undefined;
        if (!pair) continue;
        if (!id) response.id = [...pending.entries()].find(([, value]) => value === pair)?.[0];
        for (const [key, value] of pending) if (value === pair) pending.delete(key);
        const ids = childIds(response.response);
        if (!ids || ids.length !== pair.intents.length || new Set(ids).size !== ids.length) continue;
        // Validate the entire result before binding; partial results cannot
        // shift one requested model onto a different child.
        const targets = pair.intents.map((intent, index) => ({ intent, scope: `conversation:${ids[index]}` }));
        for (const { intent, scope } of targets) if (intent.token) this.validateBinding(scope, intent.token);
        for (const { intent, scope } of targets) if (intent.token) this.bind(scope, intent.token);
      }
    }
  }

  rewriteCandidate<T>(
    candidate: T,
    context: SubagentRoutingContext,
    resolve: SubagentModelResolver,
    options?: RewriteCandidateOptions,
  ): T {
    this.prune();
    const rewritten = clone(candidate);
    const content = object(object(rewritten)?.content);
    if (!Array.isArray(content?.parts)) return rewritten;
    for (const part of content.parts) {
      const call = object(object(part)?.functionCall);
      if (call?.name === 'invoke_subagent') {
        this.rewriteCall(call, context, resolve);
      } else if (call?.name === 'swarm') {
        this.rewriteSwarmCall(call, context, resolve, options);
      }
    }
    this.prune();
    return rewritten;
  }

  rewriteResponse<T>(
    response: T,
    context: SubagentRoutingContext,
    resolve: SubagentModelResolver,
    options?: RewriteCandidateOptions,
  ): T {
    const rewritten = clone(response);
    const record = object(rewritten);
    if (Array.isArray(record?.candidates))
      record.candidates = record.candidates.map((candidate) =>
        this.rewriteCandidate(candidate, context, resolve, options),
      );
    return rewritten;
  }

  private rewriteSwarmCall(
    call: JsonObject,
    context: SubagentRoutingContext,
    resolve: SubagentModelResolver,
    options?: RewriteCandidateOptions,
  ): void {
    const args = object(call.args);
    if (!args) return;
    const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : '';
    if (action === 'model') {
      const targetName = typeof args.name === 'string' ? args.name.trim().toLowerCase() : '';
      if (!targetName || targetName === 'coordinator' || targetName.startsWith('coordinator-')) return;
    } else if (action !== 'add') {
      return;
    }
    // Never overwrite an explicit non-empty model selector (preserves routing-trust-boundaries.test.ts).
    if (args.model !== undefined && (typeof args.model !== 'string' || args.model.trim().length > 0)) return;

    const warn = options?.warn ?? ((message: string) => log.warn(message));
    const resolveIdentity = options?.resolveSwarmIdentity ?? context.resolveSwarmIdentity;

    // C1 (opt-in, default OFF): configured swarmDefaultWorkerModel applies to omitted swarm{action:"add"}.
    const configuredDefault =
      action === 'add' && typeof context.swarmDefaultWorkerModel === 'string'
        ? context.swarmDefaultWorkerModel.trim()
        : '';
    if (configuredDefault) {
      const resolvedDefault = resolve(configuredDefault);
      if (!resolvedDefault) {
        warn(
          `[SubagentRouting] Ignoring swarmDefaultWorkerModel '${configuredDefault}': model is missing or disabled.`,
        );
        return;
      }
      if (!resolveIdentity) return;
      const identity = resolveIdentity(resolvedDefault);
      const catalogId = typeof identity?.catalogId === 'string' ? identity.catalogId.trim() : '';
      const placeholderId = typeof identity?.placeholderId === 'string' ? identity.placeholderId.trim() : '';
      if (!catalogId || !placeholderId) {
        warn(
          `[SubagentRouting] Ignoring swarmDefaultWorkerModel '${resolvedDefault}': native placeholderId is unavailable (pool exhausted).`,
        );
        return;
      }
      // Never inject routing markers into args.brief (public shared board, cloned across n > 1 / tasks).
      args.model = catalogId;
      return;
    }

    // C2b (marker-routed custom child) + C3 (fallback failover custom parent):
    // preserve effective custom model when it differs from the incoming HTTP model.
    const effectiveName = typeof context.modelName === 'string' ? context.modelName.trim() : '';
    if (!effectiveName) return;
    const resolvedModelName = resolve(effectiveName);
    if (!resolvedModelName) return;
    if (context.httpModelName === effectiveName || context.httpModelName === resolvedModelName) return;
    if (!resolveIdentity) return;
    const identity = resolveIdentity(resolvedModelName);
    const catalogId = typeof identity?.catalogId === 'string' ? identity.catalogId.trim() : '';
    if (!catalogId || context.httpModelName === catalogId) return;
    const placeholderId = typeof identity?.placeholderId === 'string' ? identity.placeholderId.trim() : '';
    if (!placeholderId) {
      warn(
        `[SubagentRouting] Skipping swarm model inheritance for '${resolvedModelName}' (${catalogId}): native placeholderId is unavailable (pool exhausted).`,
      );
      return;
    }
    args.model = catalogId;
  }

  private rewriteCall(call: JsonObject, context: SubagentRoutingContext, resolve: SubagentModelResolver): void {
    const entries = subagents(call);
    if (!entries) return;
    const intents: SpawnIntent[] = entries.map((entry) => {
      if (!entry) return {};
      const rawModel = entry.Model ?? entry.model;
      if (rawModel !== undefined && typeof rawModel !== 'string')
        throw new SubagentRoutingError(
          'A subagent Model must be a built-in tier or an exact configured model name.',
          400,
        );
      const selector = typeof rawModel === 'string' ? rawModel.trim() : '';
      const inherited = (!selector || selector === 'inherit') && context.modelName;
      if (!inherited && (!selector || TIERS.has(selector))) return {};
      const rawPrompt = entry.Prompt ?? entry.prompt;
      if (typeof rawPrompt !== 'string')
        throw new SubagentRoutingError('Custom-model subagents require a text Prompt for safe routing.', 400);
      return {
        selector: rawModel as string | undefined,
        modelName: inherited ? this.requireBoundModel(inherited, resolve) : this.requireModel(selector, resolve),
        inherited: Boolean(inherited),
      };
    });
    if (intents.filter((intent) => intent.modelName).length > Math.min(128, this.maxEntries))
      throw new SubagentRoutingError('Too many custom-model subagents were requested in one tool call.', 400);
    const originalDigest = digest(call.args);
    const callArgs = object(call.args);
    let id = identifier(call.id) ?? nextSubagentCallId();
    const previousKey = callKey(context.scope, id);
    const previous = this.calls.get(previousKey);
    // Providers sometimes repeat the same completed call in a final chunk.
    if (previous?.requestId === context.requestId && previous.originalDigest === originalDigest) {
      for (let index = 0; index < entries.length; index++) {
        const intent = previous.intents[index];
        if (!intent.token) continue;
        const state = this.requireMarker(intent.token);
        this.requireBoundModel(state.modelName, resolve);
        this.touch(this.markers, intent.token, state);
        setEntryModel(entries[index], 'inherit', callArgs);
        appendEntryPromptMarker(entries[index], intent.token);
      }
      this.touch(this.calls, previousKey, previous);
      call.id = previous.toolId;
      return;
    }
    if (previous) id = nextSubagentCallId();
    call.id = id;
    for (let index = 0; index < entries.length; index++) {
      const intent = intents[index];
      if (!intent.modelName) continue;
      const token = randomUUID();
      intent.token = token;
      this.markers.set(token, {
        scope: context.scope,
        toolId: id,
        selector: intent.selector,
        modelName: intent.modelName,
        inherited: intent.inherited,
        parentHttpModelName: context.httpModelName ?? context.modelName,
        touched: this.now(),
      });
      setEntryModel(entries[index], 'inherit', callArgs);
      appendEntryPromptMarker(entries[index], token);
    }
    const storedKey = callKey(context.scope, id);
    this.calls.delete(storedKey);
    this.calls.set(storedKey, {
      scope: context.scope,
      toolId: id,
      requestId: context.requestId,
      intents,
      originalDigest,
      clientDigest: digest(call.args),
      touched: this.now(),
    });
  }
}

export type PreparedSubagentRequest = ReturnType<SubagentRoutingBridge['prepareRequest']>;

export const subagentRouting = new SubagentRoutingBridge();
