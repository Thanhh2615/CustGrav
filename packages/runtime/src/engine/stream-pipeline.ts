/** SSE and JSON upstream response consumers with decompression, telemetry, and backpressure drain. */
import type * as http from 'http';
import * as zlib from 'zlib';
import { PassThrough, type Readable, type Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { StringDecoder } from 'string_decoder';
import type { CustomModel } from './server';
import type { ApiFormat } from '../catalog/providers';
import type { GoogleAccountLease } from '../fleet/google-accounts';
import type { GoogleRateLimitDecision } from '../fleet/google-pool-policy';
import * as registry from './registry';
import { activeStreamContexts } from './shared';
import type { ToolSchemas } from './translators/utils';
import type { ArtifactContext } from './artifact-metadata';
import { subagentRouting, type SubagentRoutingContext } from './subagent-routing';
import { createStreamTelemetry, normalizeModelVersion, type StreamResponseMetadata } from '@custgrav/kernel';
import { validateNonStreamingToolCalls, validateStreamingToolEvent } from './tool-validation';

const TERMINAL_EXPLICIT_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'MAX_TOKENS',
  'MALFORMED_FUNCTION_CALL',
]);

export type UpstreamErrorFactory = (
  message: string,
  status?: number,
  retryable?: boolean,
  retryAfter?: number,
  mayFallback?: boolean,
) => Error;

export type UpstreamFailureClassifier = (
  status: number,
  bodyOrObj: unknown,
  context: {
    cloudCode: boolean;
    opencode: boolean;
    decision?: GoogleRateLimitDecision;
    retryAfterMs: number;
    fromStreamOrInline?: boolean;
  },
) => Error;

export interface DecodedUpstream {
  stream: Readable;
  finish: () => Promise<void>;
}

export interface StreamPipelineParams {
  decoded: DecodedUpstream;
  res: http.ServerResponse;
  signal: AbortSignal;
  format: ApiFormat;
  model: CustomModel;
  effectiveModelName: string;
  externalName: string;
  stateKey: string;
  isStream: boolean;
  cloudCode: boolean;
  cloudEnvelope: boolean;
  opencode: boolean;
  kind: string;
  status: number;
  headerLatencyMs: number | undefined;
  upstreamStartedAt: number;
  toolSchemas: ToolSchemas;
  artifactContext: ArtifactContext;
  routingContext: SubagentRoutingContext;
  resolveSubagent: (selector: string) => string | undefined;
  accountLease: GoogleAccountLease | undefined;
  diagnostic: { observe: (payload: unknown, format: ApiFormat) => void };
  envelope: (value: unknown, cloud: boolean) => unknown;
  writeCandidate: (candidate: unknown, outerMeta?: Record<string, unknown> | StreamResponseMetadata) => void;
  observeReplayCandidate: (candidate: unknown) => void;
  createUpstreamError: UpstreamErrorFactory;
  classifyUpstreamFailure: UpstreamFailureClassifier;
  onUpstreamOutput: () => void;
  onFirstToken: (ttftMs: number) => void;
  onReplayEncryptedItems: (items: Record<string, unknown>[]) => void;
}

export function collectEncryptedReasoningItems(output: unknown): Record<string, unknown>[] | undefined {
  if (!Array.isArray(output)) return undefined;
  const items: Record<string, unknown>[] = [];
  for (const value of output) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const item = value as Record<string, unknown>;
    if (item.type !== 'reasoning' || typeof item.encrypted_content !== 'string' || !item.encrypted_content) continue;
    items.push({
      type: 'reasoning',
      ...(typeof item.id === 'string' && item.id ? { id: item.id } : {}),
      encrypted_content: item.encrypted_content,
      ...(Array.isArray(item.summary) ? { summary: item.summary } : {}),
    });
  }
  return items.length ? items : undefined;
}

export function decompressBoundedBuffer(bytes: Buffer, encodingHeader: string | string[] | undefined): Buffer {
  const encoding = (Array.isArray(encodingHeader) ? encodingHeader[0] : encodingHeader || 'identity')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  let current = bytes;
  for (const enc of [...encoding].reverse()) {
    if (enc === 'identity') continue;
    if (enc === 'gzip' || enc === 'x-gzip') current = zlib.gunzipSync(current, { maxOutputLength: 64 * 1024 });
    else if (enc === 'deflate') current = zlib.inflateSync(current, { maxOutputLength: 64 * 1024 });
    else if (enc === 'br') current = zlib.brotliDecompressSync(current, { maxOutputLength: 64 * 1024 });
  }
  return current;
}

export function openDecodedStream(
  upstream: http.IncomingMessage,
  createUpstreamError: UpstreamErrorFactory,
): DecodedUpstream {
  const encoding = String(upstream.headers['content-encoding'] || '');
  const values = encoding
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .reverse();
  if (values.length > 4) throw createUpstreamError('Upstream returned too many content encodings.', 502, false);
  const transforms: Transform[] = values.flatMap((entry) => {
    if (entry === 'identity') return [];
    if (entry === 'gzip' || entry === 'x-gzip') return [zlib.createGunzip()];
    if (entry === 'deflate') return [zlib.createInflate()];
    if (entry === 'br') return [zlib.createBrotliDecompress()];
    throw createUpstreamError('Unsupported upstream content encoding.', 502, false);
  });
  if (!transforms.length) {
    return { stream: upstream, finish: async () => {} };
  }
  const decoded = new PassThrough();
  let pipelineError: unknown;
  const done = pipeline(upstream, ...transforms, decoded).catch((error) => {
    pipelineError = error;
    if (!decoded.destroyed) decoded.destroy(error as Error);
  });
  return {
    stream: decoded,
    finish: async () => {
      await done;
      if (pipelineError) throw pipelineError;
    },
  };
}

export function waitForDrain(res: http.ServerResponse, signal: AbortSignal): Promise<void> {
  if (signal.aborted || res.destroyed || res.writableEnded) return Promise.reject(new Error('Cancelled'));
  if (!res.writableNeedDrain) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      res.removeListener('drain', drain);
      res.removeListener('close', closed);
      res.removeListener('error', closed);
      signal.removeEventListener('abort', closed);
    };
    const drain = () => {
      cleanup();
      resolve();
    };
    const closed = () => {
      cleanup();
      reject(new Error('Cancelled'));
    };
    res.once('drain', drain);
    res.once('close', closed);
    res.once('error', closed);
    signal.addEventListener('abort', closed, { once: true });
  });
}

export class SseLineSplitter {
  private pending = '';
  private sawFirstChar = false;

  *push(chunkText: string, final = false): Generator<string> {
    let text = chunkText;
    if (!this.sawFirstChar && text.length > 0) {
      this.sawFirstChar = true;
      text = text.replace(/^\uFEFF/, '');
    }
    this.pending += text;
    let start = 0;
    for (let i = 0; i < this.pending.length; i++) {
      const ch = this.pending[i];
      if (ch !== '\r' && ch !== '\n') continue;
      if (ch === '\r' && i + 1 === this.pending.length && !final) break;
      const step = ch === '\r' && this.pending[i + 1] === '\n' ? 2 : 1;
      yield this.pending.slice(start, i);
      start = i + step;
      i = start - 1;
    }
    this.pending = this.pending.slice(start);
    if (final && this.pending.length > 0) {
      const last = this.pending;
      this.pending = '';
      yield last;
      yield '';
    }
  }

  pendingLength(): number {
    return this.pending.length;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function hasStreamContentSignal(chunk: Record<string, unknown>): boolean {
  const choices = Array.isArray(chunk.choices)
    ? (chunk.choices as Array<{ delta?: Record<string, unknown> }>)
    : undefined;
  const delta = choices?.[0]?.delta;
  const contentBlock = asRecord(chunk.content_block);
  const chunkDelta = asRecord(chunk.delta);
  const candidates = Array.isArray(chunk.candidates)
    ? (chunk.candidates as Array<{ content?: { parts?: unknown[] } }>)
    : undefined;
  return Boolean(
    delta?.content ||
    delta?.reasoning_content ||
    delta?.reasoning ||
    (Array.isArray(delta?.tool_calls) && delta.tool_calls.length > 0) ||
    contentBlock?.type === 'tool_use' ||
    chunkDelta?.text ||
    chunkDelta?.thinking ||
    chunkDelta?.partial_json ||
    (Array.isArray(candidates?.[0]?.content?.parts) && candidates[0].content!.parts!.length > 0) ||
    chunk.type === 'response.output_text.delta' ||
    chunk.type === 'response.refusal.delta' ||
    chunk.type === 'response.reasoning_text.delta' ||
    chunk.type === 'response.reasoning_summary_text.delta' ||
    chunk.type === 'response.function_call_arguments.delta' ||
    chunk.type === 'response.output_item.done',
  );
}

function isStreamTerminalSignal(chunk: Record<string, unknown>): boolean {
  const choices = Array.isArray(chunk.choices) ? (chunk.choices as Array<{ finish_reason?: unknown }>) : undefined;
  const candidates = Array.isArray(chunk.candidates)
    ? (chunk.candidates as Array<{ finishReason?: unknown }>)
    : undefined;
  return Boolean(
    chunk.type === 'message_stop' ||
    choices?.[0]?.finish_reason ||
    candidates?.[0]?.finishReason ||
    chunk.type === 'response.completed' ||
    chunk.type === 'response.incomplete',
  );
}

export async function consumeSseUpstream(params: StreamPipelineParams): Promise<void> {
  const {
    decoded,
    res,
    signal,
    format,
    model,
    effectiveModelName,
    externalName,
    stateKey,
    isStream,
    cloudCode,
    cloudEnvelope,
    opencode,
    kind,
    status,
    headerLatencyMs,
    upstreamStartedAt,
    toolSchemas,
    artifactContext,
    routingContext,
    resolveSubagent,
    accountLease,
    diagnostic,
    envelope,
    writeCandidate,
    observeReplayCandidate,
    createUpstreamError,
    classifyUpstreamFailure,
    onUpstreamOutput,
    onFirstToken,
    onReplayEncryptedItems,
  } = params;

  const decoder = new StringDecoder('utf8');
  const splitter = new SseLineSplitter();
  const streamTelemetry = createStreamTelemetry(format, externalName);
  let dataLines: string[] = [];
  let eventType = '';
  let emitted = false;
  let finalReason = false;
  let terminal = false;
  let pendingTerminalCandidate: {
    mapped: Record<string, unknown>;
    outerMeta: Record<string, unknown>;
  } | null = null;

  // Coalesced buffer when upstream returns SSE to a non-streaming caller (e.g. rawUrl + format:'google')
  const collectedParts: Record<string, unknown>[] = [];
  let collectedFinishReason: string | undefined;
  let collectedSafetyRatings: unknown[] | undefined;
  let collectedGrounding: unknown;
  let collectedCitation: unknown;
  let collectedUrlContext: unknown;
  let collectedUsageMetadata: Record<string, unknown> | undefined;
  let collectedPromptFeedback: unknown;
  let collectedModelVersion: string | undefined;
  let collectedIndex = 0;

  const collectMappedChunk = (mapped: Record<string, unknown>) => {
    if (typeof mapped.index === 'number') collectedIndex = mapped.index;
    if (Array.isArray(mapped.safetyRatings)) collectedSafetyRatings = mapped.safetyRatings;
    if (mapped.groundingMetadata !== undefined) collectedGrounding = mapped.groundingMetadata;
    if (mapped.citationMetadata !== undefined) collectedCitation = mapped.citationMetadata;
    if (mapped.urlContextMetadata !== undefined) collectedUrlContext = mapped.urlContextMetadata;
    if (mapped.usageMetadata && typeof mapped.usageMetadata === 'object') {
      collectedUsageMetadata = mapped.usageMetadata as Record<string, unknown>;
    }
    if (mapped.promptFeedback !== undefined) collectedPromptFeedback = mapped.promptFeedback;
    if (typeof mapped.modelVersion === 'string') collectedModelVersion = mapped.modelVersion;
    if (typeof mapped.finishReason === 'string' && mapped.finishReason !== 'OTHER') {
      collectedFinishReason = mapped.finishReason;
    }
    const parts = (mapped.content as { parts?: Record<string, unknown>[] } | undefined)?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (!part || typeof part !== 'object') continue;
        const prev = collectedParts[collectedParts.length - 1];
        const canCoalesceText =
          prev &&
          typeof prev.text === 'string' &&
          typeof part.text === 'string' &&
          Boolean(prev.thought) === Boolean(part.thought) &&
          !prev.thoughtSignature &&
          !part.thoughtSignature &&
          !prev.redactedThinking &&
          !part.redactedThinking &&
          !prev.functionCall &&
          !part.functionCall &&
          !prev.inlineData &&
          !part.inlineData;
        if (canCoalesceText) {
          prev.text = `${prev.text as string}${part.text as string}`;
        } else {
          collectedParts.push({ ...part });
        }
      }
    }
  };

  const mergeTelemetryMeta = (meta: Record<string, unknown>): Record<string, unknown> => {
    const snap = streamTelemetry.snapshot();
    return {
      ...meta,
      ...(snap.usageMetadata ? { usageMetadata: snap.usageMetadata } : {}),
      ...(snap.modelVersion ? { modelVersion: snap.modelVersion } : {}),
    };
  };

  const flushPendingTerminal = () => {
    if (!pendingTerminalCandidate) return;
    const held = pendingTerminalCandidate;
    pendingTerminalCandidate = null;
    const merged = mergeTelemetryMeta(held.outerMeta);
    if (isStream) writeCandidate(held.mapped, merged);
    else collectMappedChunk({ ...held.mapped, ...merged });
  };

  const event = () => {
    const data = dataLines.join('\n');
    const currentEventType = eventType;
    dataLines = [];
    eventType = '';
    if (!data) return;
    let chunk: Record<string, unknown>;
    if (data.trim() === '[DONE]') {
      terminal = true;
      flushPendingTerminal();
      // Some compatible endpoints omit finish_reason. Flush remaining
      // text/tools through validation, but never replay a finalized context.
      if (format !== 'openai' || !activeStreamContexts.has(stateKey)) return;
      chunk = { choices: [{ delta: {}, finish_reason: 'stop' }] };
    } else {
      try {
        const parsed = JSON.parse(data) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('non-object SSE chunk');
        }
        chunk = parsed as Record<string, unknown>;
      } catch {
        throw createUpstreamError('Upstream sent malformed SSE JSON.');
      }
    }
    if (currentEventType === 'error' || chunk.error || chunk.type === 'error') {
      throw classifyUpstreamFailure(200, chunk, {
        cloudCode,
        opencode,
        retryAfterMs: 0,
        fromStreamOrInline: true,
      });
    }
    if (chunk.type === 'response.failed') {
      throw classifyUpstreamFailure(200, chunk.response ?? chunk, {
        cloudCode,
        opencode,
        retryAfterMs: 0,
        fromStreamOrInline: true,
      });
    }
    const responseRecord = asRecord(chunk.response);
    if (format === 'openai-responses' && responseRecord) {
      if (chunk.type === 'response.completed' || chunk.type === 'response.incomplete') {
        const encryptedItems = collectEncryptedReasoningItems(responseRecord.output);
        if (encryptedItems) onReplayEncryptedItems(encryptedItems);
      }
    }
    if (cloudCode && responseRecord) chunk = responseRecord;
    diagnostic.observe(chunk, format);
    streamTelemetry.observe(chunk);

    const pendingTools = activeStreamContexts.get(stateKey)?.toolCalls || {};
    if (hasStreamContentSignal(chunk)) {
      onUpstreamOutput();
      onFirstToken(Math.max(0, Date.now() - upstreamStartedAt));
    }
    if (isStreamTerminalSignal(chunk)) terminal = true;

    validateStreamingToolEvent({ format, stateKey, chunk, pendingTools });

    const outerMeta: Record<string, unknown> = {};
    for (const key of ['usageMetadata', 'promptFeedback', 'modelVersion'] as const) {
      if (chunk[key] !== undefined) outerMeta[key] = chunk[key];
    }
    const mapped = registry.translateStreamChunk(
      model.provider,
      chunk,
      stateKey,
      format,
      stateKey,
      toolSchemas,
      artifactContext,
    ) as
      | ({
          content?: { parts?: unknown[] };
          finishReason?: string;
          usageMetadata?: Record<string, unknown>;
          promptFeedback?: unknown;
          modelVersion?: string;
        } & Record<string, unknown>)
      | null;
    if (mapped) {
      for (const key of ['usageMetadata', 'promptFeedback', 'modelVersion'] as const) {
        if (outerMeta[key] === undefined && mapped[key] !== undefined) outerMeta[key] = mapped[key];
      }
      const hasParts = Boolean(mapped.content?.parts?.length);
      const isExplicitNonStopFinish =
        typeof mapped.finishReason === 'string' && TERMINAL_EXPLICIT_FINISH_REASONS.has(mapped.finishReason);
      if (hasParts || isExplicitNonStopFinish) {
        emitted = true;
        onFirstToken(Math.max(0, Date.now() - upstreamStartedAt));
      }
      const isTerminalChunk = Boolean(mapped.finishReason && mapped.finishReason !== 'OTHER');
      if (isTerminalChunk) finalReason = true;
      const hasUsageNow = streamTelemetry.hasUsage() || outerMeta.usageMetadata !== undefined;
      // A role-only or empty completion must not commit headers and prevent fallback.
      if (emitted) {
        if (isStream) {
          if (pendingTerminalCandidate && !hasParts && !isTerminalChunk && hasUsageNow) {
            Object.assign(pendingTerminalCandidate.outerMeta, outerMeta);
            flushPendingTerminal();
          } else if (isTerminalChunk) {
            if ((format === 'openai' || format === 'google') && !hasUsageNow) {
              flushPendingTerminal();
              pendingTerminalCandidate = { mapped, outerMeta };
            } else {
              flushPendingTerminal();
              writeCandidate(mapped, mergeTelemetryMeta(outerMeta));
            }
          } else {
            const intermediateMeta =
              format === 'google' && (chunk.usageMetadata || chunk.modelVersion)
                ? mergeTelemetryMeta(outerMeta)
                : Object.keys(outerMeta).length > 0
                  ? outerMeta
                  : undefined;
            writeCandidate(mapped, intermediateMeta);
          }
        } else {
          collectMappedChunk({ ...mapped, ...outerMeta });
        }
      }
    } else if (pendingTerminalCandidate && (streamTelemetry.hasUsage() || Object.keys(outerMeta).length > 0)) {
      Object.assign(pendingTerminalCandidate.outerMeta, outerMeta);
      if (streamTelemetry.hasUsage() || pendingTerminalCandidate.outerMeta.usageMetadata !== undefined) {
        flushPendingTerminal();
      }
    } else if (emitted && Object.keys(outerMeta).length > 0) {
      if (isStream) writeCandidate({ content: { parts: [], role: 'model' }, index: 0 }, outerMeta);
      else collectMappedChunk(outerMeta);
    }
  };

  const processLines = (textChunk: string, final = false) => {
    for (const line of splitter.push(textChunk, final)) {
      if (!line) event();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
      else if (line === 'data') dataLines.push('');
      else if (line.startsWith('event:')) eventType = line.slice(6).trim().toLowerCase();
    }
  };

  for await (const bytes of decoded.stream) {
    if (signal.aborted) throw new Error('Cancelled');
    const decodedChunk = decoder.write(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes));
    if (splitter.pendingLength() + decodedChunk.length + dataLines.join('').length > 2 * 1024 * 1024) {
      throw createUpstreamError('Upstream SSE event is too large.', 502, false);
    }
    processLines(decodedChunk, false);
    if (isStream) await waitForDrain(res, signal);
  }
  processLines(decoder.end(), true);
  event();
  await decoded.finish();
  flushPendingTerminal();
  if (!emitted) throw createUpstreamError('Upstream returned an empty stream.');
  if (!terminal) throw createUpstreamError('Upstream stream ended before completion.', 502, false);

  if (isStream) {
    if (!finalReason) {
      writeCandidate(
        { content: { parts: [], role: 'model' }, finishReason: 'STOP', index: 0 },
        streamTelemetry.snapshot(),
      );
    }
    return;
  }

  const candidate: Record<string, unknown> = {
    content: { parts: collectedParts, role: 'model' },
    finishReason: collectedFinishReason || 'STOP',
    index: collectedIndex,
  };
  if (collectedSafetyRatings !== undefined) candidate.safetyRatings = collectedSafetyRatings;
  if (collectedGrounding !== undefined) candidate.groundingMetadata = collectedGrounding;
  if (collectedCitation !== undefined) candidate.citationMetadata = collectedCitation;
  if (collectedUrlContext !== undefined) candidate.urlContextMetadata = collectedUrlContext;
  const assembled: Record<string, unknown> = { candidates: [candidate] };
  const finalTelemetry = streamTelemetry.snapshot();
  const resolvedUsageMetadata = finalTelemetry.usageMetadata ?? collectedUsageMetadata;
  const resolvedModelVersion = finalTelemetry.modelVersion ?? collectedModelVersion;
  if (resolvedUsageMetadata !== undefined) assembled.usageMetadata = resolvedUsageMetadata;
  if (collectedPromptFeedback !== undefined) assembled.promptFeedback = collectedPromptFeedback;
  if (resolvedModelVersion !== undefined) assembled.modelVersion = resolvedModelVersion;
  if (
    kind === 'generation-test' &&
    !collectedParts.some((part) => part?.thought !== true && typeof part?.text === 'string' && part.text.trim())
  ) {
    accountLease?.release({ status, latencyMs: headerLatencyMs });
    throw createUpstreamError(
      'The provider did not return generated text. Check the model and test output budget.',
      502,
      false,
      0,
      false,
    );
  }
  routingContext.modelName = effectiveModelName;
  const routed = subagentRouting.rewriteResponse(assembled, routingContext, resolveSubagent) as {
    candidates?: unknown[];
  };
  if (format === 'openai' || format === 'openai-responses' || format === 'anthropic') {
    for (const item of routed.candidates || []) observeReplayCandidate(item);
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(envelope(routed, cloudEnvelope)));
}

export async function consumeJsonUpstream(params: StreamPipelineParams): Promise<void> {
  const {
    decoded,
    res,
    signal,
    format,
    model,
    effectiveModelName,
    externalName,
    stateKey,
    isStream,
    cloudCode,
    cloudEnvelope,
    opencode,
    kind,
    status,
    headerLatencyMs,
    upstreamStartedAt,
    toolSchemas,
    artifactContext,
    routingContext,
    resolveSubagent,
    accountLease,
    diagnostic,
    envelope,
    writeCandidate,
    observeReplayCandidate,
    createUpstreamError,
    classifyUpstreamFailure,
    onUpstreamOutput,
    onFirstToken,
    onReplayEncryptedItems,
  } = params;

  let size = 0;
  const chunks: Buffer[] = [];
  for await (const bytes of decoded.stream) {
    if (signal.aborted) throw new Error('Cancelled');
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    size += buf.length;
    if (size > 20 * 1024 * 1024) throw createUpstreamError('Upstream response exceeds 20 MB.', 502, false);
    chunks.push(buf);
  }
  await decoded.finish();
  let parsedRaw: unknown;
  try {
    const jsonText = Buffer.concat(chunks)
      .toString('utf8')
      .replace(/^\uFEFF/, '');
    parsedRaw = JSON.parse(jsonText);
    if (!parsedRaw || typeof parsedRaw !== 'object') {
      throw new Error('non-object JSON');
    }
  } catch {
    throw createUpstreamError('Upstream returned invalid JSON.');
  }
  const initialRecord = asRecord(parsedRaw);
  if (initialRecord && (initialRecord.error || initialRecord.type === 'error')) {
    throw classifyUpstreamFailure(200, initialRecord, {
      cloudCode,
      opencode,
      retryAfterMs: 0,
      fromStreamOrInline: true,
    });
  }
  const cloudResponse = initialRecord ? asRecord(initialRecord.response) : undefined;
  const effectivePayload: unknown = cloudCode && cloudResponse ? cloudResponse : parsedRaw;
  const parsed = asRecord(effectivePayload);
  diagnostic.observe(effectivePayload, format);
  if (format === 'openai-responses' && parsed) {
    const encryptedItems = collectEncryptedReasoningItems(parsed.output);
    if (encryptedItems) onReplayEncryptedItems(encryptedItems);
  }
  const choices =
    parsed && Array.isArray(parsed.choices) ? (parsed.choices as Array<{ message?: unknown }>) : undefined;
  if (
    (format === 'openai' && !choices?.[0]?.message) ||
    (format === 'openai-responses' && (!parsed || !Array.isArray(parsed.output))) ||
    (format === 'anthropic' && (!parsed || !Array.isArray(parsed.content)))
  ) {
    throw createUpstreamError('Upstream returned an invalid completion.');
  }
  if (parsed) {
    validateNonStreamingToolCalls(format, parsed, onUpstreamOutput);
  }
  // Some compatible endpoints return a complete JSON response even when stream=true.
  const mapped = registry.translateResponse(
    model.provider,
    effectivePayload,
    stateKey,
    format,
    toolSchemas,
    artifactContext,
  ) as {
    candidates?: unknown[];
    usageMetadata?: Record<string, unknown>;
    promptFeedback?: unknown;
    modelVersion?: string;
  };
  if (!mapped?.candidates?.length) throw createUpstreamError('Upstream returned no candidates.');
  onFirstToken(Math.max(0, Date.now() - upstreamStartedAt));
  if (
    kind === 'generation-test' &&
    !mapped.candidates.some((candidate) => {
      const content = (candidate as { content?: { parts?: { text?: unknown; thought?: boolean }[] } })?.content;
      return (
        Array.isArray(content?.parts) &&
        content.parts.some((part) => part?.thought !== true && typeof part?.text === 'string' && part.text.trim())
      );
    })
  ) {
    // The short test can exhaust its output budget despite a healthy account.
    // Record the accepted upstream response before the logical test failure.
    accountLease?.release({ status, latencyMs: headerLatencyMs });
    throw createUpstreamError(
      'The provider did not return generated text. Check the model and test output budget.',
      502,
      false,
      0,
      false,
    );
  }
  const resolvedModelVersion = normalizeModelVersion(
    mapped.modelVersion ?? parsed?.model ?? parsed?.modelVersion,
    externalName,
  );
  if (isStream) {
    const outerMeta: Record<string, unknown> = {};
    if (mapped.usageMetadata !== undefined) outerMeta.usageMetadata = mapped.usageMetadata;
    if (mapped.promptFeedback !== undefined) outerMeta.promptFeedback = mapped.promptFeedback;
    if (resolvedModelVersion !== undefined) outerMeta.modelVersion = resolvedModelVersion;
    for (let i = 0; i < mapped.candidates.length; i++) {
      writeCandidate(mapped.candidates[i], i === mapped.candidates.length - 1 ? outerMeta : undefined);
    }
  } else {
    routingContext.modelName = effectiveModelName;
    const enriched = resolvedModelVersion ? { ...mapped, modelVersion: resolvedModelVersion } : mapped;
    const routed = subagentRouting.rewriteResponse(enriched, routingContext, resolveSubagent) as {
      candidates?: unknown[];
    };
    if (format === 'openai' || format === 'openai-responses' || format === 'anthropic') {
      for (const candidate of routed.candidates || []) observeReplayCandidate(candidate);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(envelope(routed, cloudEnvelope)));
  }
}
