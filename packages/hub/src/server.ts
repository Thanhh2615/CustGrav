import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { modelResolver } from './models.js';
import { createDashboardHandler } from './console-api.js';
import { mapContentsToMessages, mapTools, mapGenerationConfig } from './mapper.js';
import { streamResponse, extractConvId, injectReasoning, saveReasoning, getRouter, reloadRouter } from './engine.js';
import { clearAnthropicCompatOptOuts } from './adapters/anthropic.js';
import type { StreamUsage } from './adapters/types.js';
import { injectContext } from './context/context-injector.js';
import { compactIfNeeded } from './context/compaction.js';
import { getContextWindow, loadContextWindowsFromModels } from './support.js';
import { getSessionId, setSessionId } from './storage/session-store.js';
import { checkBlocked } from './blocklist.js';
import { setRateLimitConfig } from './rate-limiter.js';
import { requestStore } from './storage/request-store.js';
import { calculateCost } from './pricing.js';
import { httpPool } from './http-pool.js';
import { dataFile, USER_DATA_DIR, writeFileAtomic } from './storage/data-paths.js';
import { logger } from './logger.js';
import * as db from './storage/db.js';

const MAX_REQUEST_BYTES = 16 * 1024 * 1024;
const isLoopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host);
const isLoopbackRemoteAddress = (address?: string) =>
  address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
const estimateTokens = (text: string) => (text ? Math.ceil(text.length / 4) : 0);

export function waitForStreamDrain(
  stream: Pick<http.ServerResponse, 'once' | 'off' | 'destroyed' | 'writableEnded'>,
): Promise<void> {
  if (stream.destroyed || stream.writableEnded) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const onDone = () => {
      stream.off('drain', onDone);
      stream.off('close', onDone);
      resolve();
    };
    stream.once('drain', onDone);
    stream.once('close', onDone);
  });
}

const SECURITY_HEADERS: Record<string, string> = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

function matchesIfNoneMatch(header: string | string[] | undefined, etag: string): boolean {
  if (!header) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token === '*' || token.replace(/^W\//, '') === etag) return true;
  }
  return false;
}

function json(res: http.ServerResponse, status: number, value: unknown, extraHeaders?: Record<string, string>): void {
  res.writeHead(status, {
    'content-type': 'application/json',
    ...SECURITY_HEADERS,
    ...extraHeaders,
  });
  res.end(JSON.stringify(value));
}

function constantTimeMatch(provided: unknown, expected: string): boolean {
  if (typeof provided !== 'string' || !expected) return false;
  const a = createHash('sha256').update(provided, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

function authorized(req: http.IncomingMessage): boolean {
  const key = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7)
    : req.headers['x-goog-api-key'];
  const expected = process.env.AG_GATEWAY_TOKEN || '';
  return constantTimeMatch(key, expected);
}

function authorizedAdmin(req: http.IncomingMessage): boolean {
  const adminToken = process.env.AG_GATEWAY_ADMIN_TOKEN || '';
  if (!adminToken) return authorized(req);
  const headerToken =
    (typeof req.headers['x-ag-admin-token'] === 'string' ? req.headers['x-ag-admin-token'] : undefined) ??
    (req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7)
      : req.headers['x-goog-api-key']);
  return constantTimeMatch(headerToken, adminToken);
}

function countRawHeader(req: http.IncomingMessage, target: string): number {
  const raw = req.rawHeaders;
  if (!Array.isArray(raw)) return 0;
  let count = 0;
  for (let i = 0; i < raw.length; i += 2) {
    if (raw[i]?.toLowerCase() === target) count++;
  }
  return count;
}

export function secureOrigin(req: http.IncomingMessage, host: string): boolean {
  try {
    if (
      countRawHeader(req, 'host') > 1 ||
      countRawHeader(req, 'origin') > 1 ||
      countRawHeader(req, 'sec-fetch-site') > 1 ||
      Array.isArray(req.headers.host) ||
      Array.isArray(req.headers.origin)
    ) {
      return false;
    }
    const authority = req.headers.host || '';
    if (!authority || /[\s,@]/.test(authority)) return false;
    const parsedHost = new URL(`http://${authority}`);
    if (parsedHost.username || parsedHost.password || parsedHost.pathname !== '/') return false;
    const hostname = parsedHost.hostname.replace(/^\[|\]$/g, '');
    if (isLoopback(host) && !isLoopback(hostname)) return false;

    if (req.headers.origin !== undefined) {
      if (!req.headers.origin || req.headers.origin === 'null') return false;
      const parsedOrigin = new URL(req.headers.origin);
      if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') return false;
      if (parsedOrigin.host !== parsedHost.host) return false;
    }

    const method = (req.method || 'GET').toUpperCase();
    const isMutating = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
    const fetchSite = req.headers['sec-fetch-site'];
    if (isMutating && fetchSite !== undefined) {
      if (typeof fetchSite !== 'string') return false;
      const normalizedSite = fetchSite.trim().toLowerCase();
      if (normalizedSite !== 'same-origin' && normalizedSite !== 'none') return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function readBody(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_REQUEST_BYTES) throw Object.assign(new Error('Request exceeds 16 MB limit'), { status: 413 });
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Request must be valid JSON'), { status: 400 });
  }
}

export function listGatewayModels(apiUrl: string): { models: Record<string, unknown>[] } {
  const aliases = new Set(
    [...Object.keys(modelResolver.getFlatMap()), ...Object.keys(modelResolver.getProviderMap())].filter(
      (k) => k !== 'default',
    ),
  );
  return {
    models: [...aliases].sort().map((alias) => ({
      name: `models/${alias}`,
      displayName: alias,
      description: 'Routed by the Antigravity model gateway',
      provider: 'google',
      apiUrl,
      externalModelName: alias,
      contextWindow: getContextWindow(alias),
      supportsVision: modelResolver.getAliasCapabilities(alias).supportsVision === true,
      supportsThinking: modelResolver.getAliasCapabilities(alias).supportsThinking === true,
      supportedGenerationMethods: ['generateContent', 'streamGenerateContent'],
    })),
  };
}

async function generate(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  model: string,
  streaming: boolean,
): Promise<void> {
  const controller = new AbortController();
  req.on('aborted', () => controller.abort());
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  const body = await readBody(req);
  const input = body.request || body;
  if (!Array.isArray(input.contents)) throw Object.assign(new Error('contents must be an array'), { status: 400 });
  const requestSnapshot = structuredClone(input);
  const blocked = checkBlocked([], model, JSON.stringify(input.contents));
  if (blocked.blocked) throw Object.assign(new Error(blocked.reason), { status: 403 });
  let system = (input.systemInstruction?.parts || input.system_instruction?.parts || [])
    .map((part: any) => part.text || '')
    .join('\n');
  let contents = input.contents;
  if (config.contextStripMode !== 'passthrough') {
    const strip = (text: string) => text.replace(/<(skills|plugins|user_rules)>[\s\S]*?<\/\1>/gi, '');
    system = strip(system);
    contents = contents.map((content: any) => ({
      ...content,
      parts: (content.parts || []).map((part: any) =>
        typeof part.text === 'string' ? { ...part, text: strip(part.text) } : part,
      ),
    }));
  }
  let mapped = mapContentsToMessages(contents, system);
  Object.assign(mapped, mapGenerationConfig(input.generationConfig));
  mapped.tools = mapTools(input.tools || []);
  const rawToolConfig = input.toolConfig ?? input.tool_config;
  if (rawToolConfig && typeof rawToolConfig === 'object' && !Array.isArray(rawToolConfig)) {
    mapped.toolConfig = rawToolConfig;
  }
  mapped = await compactIfNeeded(mapped, model, getRouter(), controller.signal);
  if (controller.signal.aborted) return;
  injectContext(mapped, config.contextStripMode);
  // Never share reasoning or sessions across unrelated clients/conversations.
  const suppliedId =
    req.headers['x-antigravity-conversation-id'] || body.conversationId || input.conversationId || body.requestId;
  const conversation = typeof suppliedId === 'string' && suppliedId ? extractConvId(suppliedId) : randomUUID();
  injectReasoning(mapped.messages, conversation);
  const session = getSessionId(conversation) || randomUUID();
  setSessionId(conversation, session);
  mapped.providerOptions ||= {} as any as NonNullable<typeof mapped.providerOptions>;
  (mapped.providerOptions as any).sessionId = session;
  const id = randomUUID(),
    start = Date.now(),
    now = new Date().toISOString();
  const hasDuplicateSystem =
    !!mapped.system &&
    mapped.messages.some((m) => m.role === 'system' && typeof m.content === 'string' && m.content === mapped.system);
  const estimatedPromptTokens = estimateTokens(
    JSON.stringify({
      messages: mapped.messages,
      ...(hasDuplicateSystem ? {} : { system: mapped.system }),
      ...(mapped.tools ? { tools: mapped.tools } : {}),
    }),
  );
  const fullPrompt = JSON.stringify(input.contents);
  db.upsertSession(conversation, { startedAt: now });
  requestStore.push({
    id: `${id}:in`,
    sessionId: conversation,
    timestamp: now,
    model,
    resolvedModel: '',
    direction: 'incoming',
    type: 'text',
    content: fullPrompt,
    promptTokens: 0,
    requestInput: requestSnapshot,
  });
  let text = '',
    thought = '',
    provider = '',
    resolvedModel = model;
  const thoughtParts: Record<string, unknown>[] = [];
  let openThoughtPart: Record<string, unknown> | null = null;
  let actualUsage: StreamUsage | undefined;
  let actualFinishReason: string | undefined;
  const calls: { id?: string; name: string; args: Record<string, unknown> }[] = [];
  const attempts: unknown[] = [];
  const emit = async (parts: unknown[], finish = false) => {
    const fallbackOutputTokens =
      actualUsage?.thoughtTokens !== undefined ? estimateTokens(text) : estimateTokens(text + thought);
    const usageMetadata = buildGeminiUsageMetadata(actualUsage, estimatedPromptTokens, fallbackOutputTokens);
    const chunk = {
      candidates: [
        {
          index: 0,
          content: { role: 'model', parts },
          ...(finish ? { finishReason: actualFinishReason || 'STOP' } : {}),
        },
      ],
      modelVersion: resolvedModel,
      responseId: id,
      ...(finish ? { usageMetadata } : {}),
    };
    if (streaming) {
      if (!res.headersSent)
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          'x-accel-buffering': 'no',
        });
      if (!res.write(`data: ${JSON.stringify(chunk)}\n\n`)) {
        await waitForStreamDrain(res);
      }
    } else if (finish) json(res, 200, chunk);
  };
  try {
    for await (const chunk of streamResponse(mapped, model, controller.signal)) {
      if (controller.signal.aborted) return;
      if (chunk.provider) provider = chunk.provider;
      if (chunk.resolvedModel) resolvedModel = chunk.resolvedModel;
      if ('sessionId' in chunk && chunk.sessionId) setSessionId(conversation, chunk.sessionId);
      if (chunk.type === 'attempt') {
        attempts.push(chunk);
        continue;
      }
      if (chunk.type === 'done') {
        if (chunk.finishReason) actualFinishReason = chunk.finishReason;
        if (chunk.usage) actualUsage = { ...actualUsage, ...chunk.usage };
        continue;
      }
      if (chunk.type === 'tool-call') {
        calls.push({
          ...(typeof chunk.id === 'string' && chunk.id ? { id: chunk.id } : {}),
          name: chunk.name,
          args: chunk.args,
        });
      }
      if (chunk.type === 'text') {
        text += chunk.content;
        if (streaming) await emit([{ text: chunk.content }]);
      }
      if (chunk.type === 'thought') {
        thought += chunk.content;
        const part: Record<string, unknown> = { thought: true, text: chunk.content };
        if (chunk.thoughtSignature) part.thoughtSignature = chunk.thoughtSignature;
        if (chunk.redactedThinking) part.redactedThinking = chunk.redactedThinking;
        if (streaming) {
          await emit([part]);
        } else if (chunk.redactedThinking) {
          openThoughtPart = null;
          thoughtParts.push(part);
        } else if (chunk.thoughtSignature) {
          if (openThoughtPart && !openThoughtPart.thoughtSignature) {
            if (chunk.content) openThoughtPart.text = `${String(openThoughtPart.text)}${chunk.content}`;
            openThoughtPart.thoughtSignature = chunk.thoughtSignature;
            openThoughtPart = null;
          } else {
            openThoughtPart = null;
            thoughtParts.push(part);
          }
        } else if (openThoughtPart) {
          openThoughtPart.text = `${String(openThoughtPart.text)}${chunk.content}`;
        } else {
          openThoughtPart = part;
          thoughtParts.push(openThoughtPart);
        }
      }
    }
    if (controller.signal.aborted) return;
    if (thought) saveReasoning(conversation, thought);
    const parts: unknown[] = [];
    if (!streaming && text) parts.push({ text });
    if (!streaming) {
      for (const thoughtPart of thoughtParts) {
        if (thoughtPart.text || thoughtPart.thoughtSignature || thoughtPart.redactedThinking) {
          parts.push(thoughtPart);
        }
      }
    }
    for (const call of calls) parts.push({ functionCall: call });
    await emit(parts, true);
    if (streaming) res.end();
    const promptTokens = actualUsage?.inputTokens ?? estimatedPromptTokens;
    const outputTokens = actualUsage?.outputTokens ?? estimateTokens(text + thought);
    requestStore.push({
      id: `${id}:out`,
      sessionId: conversation,
      timestamp: new Date().toISOString(),
      model,
      resolvedModel,
      provider,
      direction: 'outgoing',
      type: calls.length ? 'tool-call' : 'text',
      content: text,
      toolCalls: calls,
      promptTokens,
      outputTokens,
      finishReason: actualFinishReason || 'STOP',
      duration: Date.now() - start,
      cost: calculateCost(provider, resolvedModel, promptTokens, outputTokens),
      failoverEvents: JSON.stringify(attempts),
    });
    db.upsertSession(conversation, {
      endedAt: new Date().toISOString(),
      requestCount: db.getSessionContent(conversation).filter((r: any) => r.direction === 'outgoing').length,
    });
  } catch (error: any) {
    requestStore.push({
      id: `${id}:out`,
      sessionId: conversation,
      timestamp: new Date().toISOString(),
      model,
      resolvedModel,
      provider,
      direction: 'outgoing',
      type: 'error',
      content: '',
      error: controller.signal.aborted ? 'client_abort' : error.message,
      duration: Date.now() - start,
    });
    if (controller.signal.aborted) return;
    if (res.headersSent) {
      res.end(`data: ${JSON.stringify({ error: { code: error.status || 502, message: error.message } })}\n\n`);
    } else throw error;
  }
}

export interface GeminiUsageMetadata {
  promptTokenCount: number;
  candidatesTokenCount: number;
  totalTokenCount: number;
  cachedContentTokenCount?: number;
  thoughtsTokenCount?: number;
  toolUsePromptTokenCount?: number;
}

export function buildGeminiUsageMetadata(
  actualUsage: StreamUsage | undefined,
  estimatedPromptTokens: number,
  fallbackOutputTokens: number,
): GeminiUsageMetadata {
  const finalPromptTokens = actualUsage?.inputTokens ?? estimatedPromptTokens;
  const finalOutputTokens = actualUsage?.outputTokens ?? fallbackOutputTokens;
  const thoughtTokens = actualUsage?.thoughtTokens;
  const toolUseTokens = actualUsage?.toolUseTokens;
  const totalTokenCount =
    actualUsage?.totalTokens ?? finalPromptTokens + finalOutputTokens + (thoughtTokens ?? 0) + (toolUseTokens ?? 0);
  return {
    promptTokenCount: finalPromptTokens,
    candidatesTokenCount: finalOutputTokens,
    totalTokenCount,
    ...(actualUsage?.cachedTokens !== undefined ? { cachedContentTokenCount: actualUsage.cachedTokens } : {}),
    ...(thoughtTokens !== undefined ? { thoughtsTokenCount: thoughtTokens } : {}),
    ...(toolUseTokens !== undefined ? { toolUsePromptTokenCount: toolUseTokens } : {}),
  };
}

export interface GatewayInstance {
  generationPort: number;
  dashboardPort: number;
  host: string;
  close(): Promise<void>;
}

export async function startGateway(): Promise<GatewayInstance> {
  const host = process.env.AG_GATEWAY_HOST || '127.0.0.1';
  if (!isLoopback(host) && process.env.AG_GATEWAY_REMOTE !== 'true')
    throw new Error('Non-loopback binding requires AG_GATEWAY_REMOTE=true');
  if ((process.env.AG_GATEWAY_TOKEN || '').length < 16)
    throw new Error('AG_GATEWAY_TOKEN must contain at least 16 characters');
  if (!config.dashboardUser || config.dashboardPassword.length < 16)
    throw new Error('Dashboard credentials are required (password at least 16 characters)');
  for (const value of [config.proxyPort, config.apiPort])
    if (!Number.isInteger(value) || value < 0 || value > 65535) throw new Error('Invalid listening port');
  setRateLimitConfig({
    globalMax: config.rateLimitGlobal,
    providerMax: config.rateLimitProvider,
    windowMs: config.rateLimitWindow,
  });
  try {
    const models = JSON.parse(fs.readFileSync(dataFile('models.json'), 'utf8'));
    loadContextWindowsFromModels(models._context_windows || {});
  } catch {
    /* optional */
  }
  let instance: GatewayInstance;
  const endpoint = http.createServer(async (req, res) => {
    try {
      if (!secureOrigin(req, host)) {
        json(res, 403, { error: 'Origin or host rejected' });
        return;
      }
      const url = new URL(req.url || '/', 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/health') {
        json(res, 200, { status: 'ok', service: 'custgrav-hub', uptime: process.uptime() });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/admin/shutdown') {
        if (!isLoopbackRemoteAddress(req.socket?.remoteAddress)) {
          json(res, 403, { error: 'Shutdown endpoint requires a loopback client' });
          return;
        }
        if (!authorizedAdmin(req)) {
          json(res, 401, {
            error: process.env.AG_GATEWAY_ADMIN_TOKEN
              ? 'Gateway admin token required'
              : 'Gateway bearer token required',
          });
          return;
        }
        json(res, 200, { ok: true });
        setTimeout(() => void instance.close(), 25).unref();
        return;
      }
      if (!authorized(req)) {
        json(res, 401, { error: 'Gateway bearer token required' });
        return;
      }
      if (req.method === 'GET' && (url.pathname === '/models' || url.pathname === '/v1beta/models')) {
        const body = JSON.stringify(listGatewayModels(`http://${req.headers.host}`));
        const etag = `"${createHash('sha256').update(body, 'utf8').digest('hex')}"`;
        if (matchesIfNoneMatch(req.headers['if-none-match'], etag)) {
          res.writeHead(304, { etag, ...SECURITY_HEADERS });
          res.end();
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json', etag, ...SECURITY_HEADERS });
        res.end(body);
        return;
      }
      const match = /^\/v1(?:beta)?\/models\/(.+):(streamGenerateContent|generateContent)$/.exec(url.pathname);
      if (req.method !== 'POST' || !match) {
        json(res, 404, { error: 'Unknown gateway endpoint' });
        return;
      }
      await generate(req, res, decodeURIComponent(match[1]), match[2] === 'streamGenerateContent');
    } catch (error: any) {
      if (!res.headersSent && !res.destroyed)
        json(res, error.status || 502, { error: { message: error.message, code: error.status || 502 } });
      else if (!res.writableEnded) res.end();
    }
  });
  const dashboardHandler = createDashboardHandler({
    replay: async (input, model, signal) => {
      const targetHost = host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host;
      const authority = `${targetHost.includes(':') ? `[${targetHost}]` : targetHost}:${instance.generationPort}`;
      const response = await fetch(`http://${authority}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${process.env.AG_GATEWAY_TOKEN}`,
          'x-antigravity-conversation-id': `replay-${randomUUID()}`,
        },
        body: JSON.stringify(input),
      });
      const value = (await response.json()) as any;
      if (!response.ok)
        throw Object.assign(new Error(value.error?.message || 'Replay generation failed'), { status: response.status });
      return value;
    },
  });
  const dashboard = http.createServer(async (req, res) => {
    try {
      if (!secureOrigin(req, host)) {
        json(res, 403, { error: 'Origin or host rejected' });
        return;
      }
      if (!config.dashboardUser || config.dashboardPassword.length < 16) {
        json(res, 503, { error: 'Dashboard credentials need repair in the local gateway config' });
        return;
      }
      await dashboardHandler(req, res);
    } catch (error: any) {
      if (!res.headersSent && !res.destroyed) json(res, 400, { error: 'Invalid dashboard request' });
      else if (!res.writableEnded) res.end();
    }
  });
  const listen = (server: http.Server, port: number) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve((server.address() as any).port);
      });
    });
  let generationPort: number, dashboardPort: number;
  try {
    generationPort = await listen(endpoint, config.proxyPort);
    dashboardPort = await listen(dashboard, config.apiPort);
  } catch (error) {
    endpoint.close();
    dashboard.close();
    throw error;
  }
  let closed = false;
  instance = {
    generationPort,
    dashboardPort,
    host,
    async close() {
      if (closed) return;
      closed = true;
      for (const server of [endpoint, dashboard]) {
        server.closeAllConnections();
        server.close();
      }
      await httpPool.closeAll();
      clearAnthropicCompatOptOuts();
      try {
        fs.unlinkSync(path.join(USER_DATA_DIR, 'runtime.json'));
      } catch {
        /* no runtime record */
      }
      db.close();
    },
  };
  writeFileAtomic(
    path.join(USER_DATA_DIR, 'runtime.json'),
    JSON.stringify({ pid: process.pid, generationPort, dashboardPort, host, startedAt: new Date().toISOString() }),
    0o600,
  );
  if (!isLoopback(host)) {
    logger.warn(
      `[Hub] Plaintext HTTP listener bound to non-loopback host "${host}" (gateway :${generationPort}, dashboard :${dashboardPort}). Bearer tokens and dashboard logins are NOT encrypted; place Hub behind a TLS reverse proxy or encrypted tunnel.`,
    );
  }
  logger.info(`Gateway http://${host}:${generationPort}; dashboard http://${host}:${dashboardPort}`);
  return instance;
}
