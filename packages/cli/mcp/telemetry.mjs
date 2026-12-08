#!/usr/bin/env node
// Read-only BYOM telemetry for IDEs with MCP support. Never starts or mutates the proxy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const DEFAULT_PROXY_PORT = 50999;
const DEFAULT_TIMEOUT_MS = 2000;
const MAX_STATE_BYTES = 8192;
const MAX_MODELS_BYTES = 4 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_OVERVIEW_BYTES = 4 * 1024 * 1024;
const MAX_RECENT_REQUESTS = 25;
const API_FORMATS = new Set(['openai', 'openai-responses', 'anthropic', 'google']);
const PROVIDER_FORMATS = {
  'openai-responses': 'openai-responses',
  'openai-codex': 'openai-responses',
  anthropic: 'anthropic',
  minimax: 'anthropic',
  wafer: 'anthropic',
  zai: 'anthropic',
  google: 'google',
  'google-cloudcode': 'google',
};

function readPackageVersion() {
  try {
    const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'package.json');
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return typeof parsed?.version === 'string' && parsed.version.trim() ? parsed.version.trim() : '2.0.0';
  } catch {
    return '2.0.0';
  }
}
const PACKAGE_VERSION = readPackageVersion();
const ANTHROPIC_BY_DEFAULT = new Set(['deepseek', 'kimi', 'fireworks', 'lmstudio', 'llamacpp']);
const SAFE_REQUEST_KEYS = [
  'id',
  'timestamp',
  'model',
  'provider',
  'stream',
  'kind',
  'outcome',
  'status',
  'latencyMs',
  'headerLatencyMs',
  'ttftMs',
  'inputTokens',
  'outputTokens',
  'cachedTokens',
  'cacheCreateTokens',
  'cacheUnknown',
  'thoughtTokens',
  'routeReason',
  'fallbackUsed',
];

class TelemetryError extends Error {}

const textResult = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });
const safeString = (value) => (typeof value === 'string' && value.trim().length > 0 ? value : undefined);
const safeList = (value) =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim().length > 0) : [];
const emptyCircuits = () => ({ tracked: 0, open: 0, probing: 0 });

export function parseTelemetryOptions(args) {
  const options = {
    dataDirectory: path.join(os.homedir(), '.gemini', 'antigravity'),
    proxyPort: DEFAULT_PROXY_PORT,
  };
  const usage = 'Usage: custgrav mcp telemetry [--data-dir DIRECTORY] [--proxy-port PORT]';
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--data-dir') {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new TelemetryError(usage);
      options.dataDirectory = path.resolve(value);
    } else if (arg === '--proxy-port') {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new TelemetryError(usage);
      const port = Number(value);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new TelemetryError(usage);
      options.proxyPort = port;
    } else {
      throw new TelemetryError(usage);
    }
  }
  return options;
}

function isValidState(value) {
  return Boolean(
    value &&
      value.version === 1 &&
      typeof value.token === 'string' &&
      /^[a-f0-9]{64}$/.test(value.token) &&
      typeof value.instance === 'string' &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.instance) &&
      Number.isInteger(value.port) &&
      value.port >= 1 &&
      value.port <= 65535 &&
      Number.isInteger(value.pid) &&
      value.pid >= 1,
  );
}

function readState(dataDirectory) {
  const directory = path.join(dataDirectory, '.ide-proxy');
  const filename = path.join(directory, 'state.json');
  for (const entry of [dataDirectory, directory, filename]) {
    let stat;
    try {
      stat = fs.lstatSync(entry);
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return undefined;
      throw new TelemetryError('Cannot read proxy state.');
    }
    if (stat.isSymbolicLink()) throw new TelemetryError('Linked proxy state is not supported.');
  }
  let fd;
  try {
    fd = fs.openSync(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_STATE_BYTES) throw new TelemetryError('Invalid proxy state.');
    const buffer = Buffer.alloc(MAX_STATE_BYTES + 1);
    const bytes = fs.readSync(fd, buffer, 0, buffer.length, 0);
    if (bytes > MAX_STATE_BYTES) throw new TelemetryError('Invalid proxy state.');
    const value = JSON.parse(buffer.subarray(0, bytes).toString('utf8'));
    if (!isValidState(value)) throw new TelemetryError('Invalid proxy state.');
    return value;
  } catch (error) {
    if (error instanceof TelemetryError) throw error;
    throw new TelemetryError('Cannot read valid proxy state.');
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function readDiskModels(dataDirectory) {
  const filename = path.join(dataDirectory, 'custom_models.json');
  try {
    if (fs.lstatSync(dataDirectory).isSymbolicLink()) return [];
    const stat = fs.lstatSync(filename);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_MODELS_BYTES) return [];
    const fd = fs.openSync(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const fstat = fs.fstatSync(fd);
      if (!fstat.isFile() || fstat.size > MAX_MODELS_BYTES) return [];
      const buffer = Buffer.alloc(MAX_MODELS_BYTES + 1);
      const bytes = fs.readSync(fd, buffer, 0, buffer.length, 0);
      if (bytes > MAX_MODELS_BYTES) return [];
      const value = JSON.parse(buffer.subarray(0, bytes).toString('utf8'));
      return Array.isArray(value?.models) ? value.models : Array.isArray(value) ? value : [];
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
}

function requestJson(port, route, { method = 'GET', body, timeoutMs = DEFAULT_TIMEOUT_MS, limit = MAX_RESPONSE_BYTES, token } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let request;
    let timer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    timer = setTimeout(() => {
      finish(new TelemetryError('Service request timed out.'));
      request?.destroy();
    }, timeoutMs);
    request = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: route,
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      },
      (response) => {
        if (response.statusCode !== 200) {
          finish(
            Object.assign(new TelemetryError(`Service returned HTTP ${response.statusCode || 0}.`), {
              statusCode: response.statusCode || 0,
            }),
          );
          response.destroy();
          request.destroy();
          return;
        }
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > limit) {
            finish(new TelemetryError('Service response exceeds the allowed size.'));
            response.destroy();
            request.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          try {
            finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            finish(new TelemetryError('Service returned invalid JSON.'));
          }
        });
        response.on('error', () => finish(new TelemetryError('Service response was interrupted.')));
        response.on('aborted', () => finish(new TelemetryError('Service response was interrupted.')));
      },
    );
    request.on('error', () => finish(new TelemetryError('Service is unreachable.')));
    request.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

function sanitizeCircuitUrl(value) {
  try {
    const url = new URL(value);
    url.username = '';
    url.password = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/key|token|secret|password|sig|auth|credential/i.test(key)) url.searchParams.set(key, '[redacted]');
    }
    if (url.hash) url.hash = '#[redacted]';
    return url.toString();
  } catch {
    return value.replace(/\/\/[^/@\s]+@/, '//[redacted]@');
  }
}

function sanitizeCircuitKey(key) {
  if (typeof key !== 'string') return key;
  try {
    const parts = JSON.parse(key);
    if (Array.isArray(parts)) {
      return JSON.stringify(parts.map((part, index) => (index === 1 && typeof part === 'string' ? sanitizeCircuitUrl(part) : part)));
    }
  } catch {
    // Not a structured key; fall through to best-effort URL sanitization.
  }
  return sanitizeCircuitUrl(key);
}

function sanitizeMetrics(metrics) {
  const copy = metrics && typeof metrics === 'object' && !Array.isArray(metrics) ? { ...metrics } : {};
  if (Array.isArray(copy.circuitDetails)) {
    copy.circuitDetails = copy.circuitDetails.map((detail) =>
      detail && typeof detail === 'object' && !Array.isArray(detail) ? { ...detail, key: sanitizeCircuitKey(detail.key) } : detail,
    );
  }
  return copy;
}

function resolveFormat(provider, explicit) {
  if (API_FORMATS.has(explicit)) return explicit;
  if (PROVIDER_FORMATS[provider]) return PROVIDER_FORMATS[provider];
  if (ANTHROPIC_BY_DEFAULT.has(provider)) return 'anthropic';
  return 'openai';
}

/** Whitelist model metadata, drop all credentials, and compute fallback warnings. */
function routeModels(records) {
  const models = (Array.isArray(records) ? records : [])
    .map((raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
      const name = safeString(raw.name);
      if (!name) return undefined;
      const provider = safeString(raw.provider) ?? '';
      return {
        name,
        ...(safeString(raw.displayName) !== undefined ? { displayName: safeString(raw.displayName) } : {}),
        provider,
        apiFormat: resolveFormat(provider, safeString(raw.apiFormat)),
        externalModelName: safeString(raw.externalModelName) ?? name,
        enabled: raw.enabled !== false,
        ...(safeString(raw.reasoningEffort) !== undefined ? { reasoningEffort: safeString(raw.reasoningEffort) } : {}),
        fallbackModels: safeList(raw.fallbackModels),
        nativeRoles: safeList(raw.nativeRoles),
        routingWarnings: [],
      };
    })
    .filter(Boolean);
  const byName = new Map(models.map((model) => [model.name, model]));
  for (const model of models) {
    for (const fallback of model.fallbackModels) {
      if (fallback === model.name) model.routingWarnings.push(`Self-referencing fallback: ${fallback}`);
      else if (!byName.has(fallback)) model.routingWarnings.push(`Missing fallback target: ${fallback}`);
      else if (!byName.get(fallback).enabled) model.routingWarnings.push(`Disabled fallback target: ${fallback}`);
    }
  }
  return models;
}

function sanitizeRequest(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return undefined;
  const sanitized = {};
  for (const key of SAFE_REQUEST_KEYS) {
    if (entry[key] !== undefined) sanitized[key] = entry[key];
  }
  return sanitized;
}

function normalizeDiagnostics(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { summary: {}, recentModels: [], recentRequests: [] };
  }
  return {
    summary: value.summary && typeof value.summary === 'object' && !Array.isArray(value.summary) ? value.summary : {},
    recentModels: Array.isArray(value.recentModels) ? value.recentModels.filter((name) => typeof name === 'string').slice(0, 50) : [],
    recentRequests: Array.isArray(value.requests)
      ? value.requests.slice(0, MAX_RECENT_REQUESTS).map(sanitizeRequest).filter(Boolean)
      : [],
  };
}

function deriveDiagnostics(metrics) {
  const value = metrics && typeof metrics === 'object' && !Array.isArray(metrics) ? metrics : {};
  const number = (key) => (Number.isFinite(value[key]) ? value[key] : 0);
  return {
    summary: {
      requests: number('requests'),
      succeeded: number('succeeded'),
      failed: number('failed'),
      cancelled: number('cancelled'),
    },
    recentModels: [],
    recentRequests: [],
  };
}

function buildSnapshot({ mode, endpoint, uptimeSec, metrics, models, diagnostics, hint }) {
  const safeMetrics = sanitizeMetrics(metrics);
  return {
    mode,
    endpoint,
    uptimeSec: Number.isFinite(uptimeSec) ? Math.max(0, Math.floor(uptimeSec)) : 0,
    active: Number.isFinite(safeMetrics.active) ? safeMetrics.active : 0,
    metrics: safeMetrics,
    circuits: safeMetrics.circuits && typeof safeMetrics.circuits === 'object' ? safeMetrics.circuits : emptyCircuits(),
    models,
    diagnostics,
    secrets: [],
    ...(hint ? { hint } : {}),
  };
}

async function collectStandalone(dataDirectory, timeoutMs) {
  const state = readState(dataDirectory);
  if (!state) return undefined;
  const health = await requestJson(state.port, '/_addon/health', { token: state.token, timeoutMs, limit: 8192 });
  if (
    health?.service !== 'custgrav-proxy' ||
    health.instance !== state.instance ||
    health.pid !== state.pid ||
    health.port !== state.port
  ) {
    throw new TelemetryError('Proxy identity does not match its saved state.');
  }
  const overview = await requestJson(state.port, '/_addon/rpc', {
    method: 'POST',
    token: state.token,
    body: { channel: 'storage:get-overview', args: [] },
    timeoutMs,
    limit: MAX_OVERVIEW_BYTES,
  });
  if (!overview || typeof overview !== 'object' || Array.isArray(overview)) {
    throw new TelemetryError('Proxy did not return an overview.');
  }
  return {
    ...buildSnapshot({
      mode: 'standalone',
      endpoint: `http://127.0.0.1:${state.port}`,
      uptimeSec: finiteOr(overview.uptimeSec, overview.metrics?.uptimeSec),
      metrics: overview.metrics,
      models: routeModels(overview.models),
      diagnostics: normalizeDiagnostics(overview.diagnostics),
    }),
    secrets: [state.token],
  };
}

function finiteOr(...values) {
  for (const value of values) if (Number.isFinite(value)) return value;
  return 0;
}

async function collectReadonly(options, timeoutMs) {
  const endpoint = `http://127.0.0.1:${options.proxyPort}`;
  const proxyToken = safeString(options.proxyToken) || safeString(process.env.CUSTGRAV_PROXY_TOKEN);
  const [healthResult, metricsResult] = await Promise.allSettled([
    requestJson(options.proxyPort, '/health', { timeoutMs, limit: MAX_RESPONSE_BYTES }),
    requestJson(options.proxyPort, '/metrics', {
      timeoutMs,
      limit: MAX_RESPONSE_BYTES,
      ...(proxyToken ? { token: proxyToken } : {}),
    }),
  ]);
  if (metricsResult.status === 'rejected' && metricsResult.reason?.statusCode === 401) {
    throw new TelemetryError(
      'Proxy /metrics authentication failed (HTTP 401). Set CUSTGRAV_PROXY_TOKEN for telemetry access.',
    );
  }
  const health = healthResult.status === 'fulfilled' ? healthResult.value : undefined;
  const metrics =
    metricsResult.status === 'fulfilled' && metricsResult.value && typeof metricsResult.value === 'object'
      ? metricsResult.value
      : undefined;
  const reachable = Boolean(health) || Boolean(metrics);
  const snapshot = buildSnapshot({
    mode: reachable ? 'desktop-readonly' : 'offline',
    endpoint,
    uptimeSec: finiteOr(health?.uptime, metrics?.uptimeSec),
    metrics,
    models: routeModels(readDiskModels(options.dataDirectory)),
    diagnostics: deriveDiagnostics(metrics),
    ...(reachable
      ? {}
      : { hint: 'Start the owned proxy with custgrav proxy start (or npm run proxy:start) to enable live telemetry.' }),
  });
  return proxyToken ? { ...snapshot, secrets: [proxyToken] } : snapshot;
}

async function collect(options, timeoutMs) {
  try {
    const standalone = await collectStandalone(options.dataDirectory, timeoutMs);
    if (standalone) return standalone;
  } catch {
    // A missing, linked, invalid or unreachable standalone service falls back
    // to read-only inspection; never crash and never expose its credentials.
  }
  return collectReadonly(options, timeoutMs);
}

function formatStatus(snapshot) {
  return {
    mode: snapshot.mode,
    endpoint: snapshot.endpoint,
    uptimeSec: snapshot.uptimeSec,
    active: snapshot.active,
    metrics: snapshot.metrics,
    circuits: snapshot.circuits,
    modelCount: snapshot.models.length,
    enabledCount: snapshot.models.filter((model) => model.enabled).length,
    models: snapshot.models,
    ...(snapshot.hint ? { hint: snapshot.hint } : {}),
  };
}

function formatStats(snapshot) {
  const diagnostics = snapshot.diagnostics || {};
  return {
    summary: diagnostics.summary || {},
    recentModels: diagnostics.recentModels || [],
    recentRequests: Array.isArray(diagnostics.recentRequests)
      ? diagnostics.recentRequests.slice(0, MAX_RECENT_REQUESTS)
      : [],
    ...(snapshot.hint ? { hint: snapshot.hint } : {}),
  };
}

function formatRoutes(snapshot) {
  const models = snapshot.models.map((model) => ({
    name: model.name,
    ...(model.displayName !== undefined ? { displayName: model.displayName } : {}),
    provider: model.provider,
    apiFormat: model.apiFormat,
    externalModelName: model.externalModelName,
    enabled: model.enabled,
    ...(model.reasoningEffort !== undefined ? { reasoningEffort: model.reasoningEffort } : {}),
    fallbackModels: model.fallbackModels,
    nativeRoles: model.nativeRoles,
    routingWarnings: model.routingWarnings,
  }));
  return {
    models,
    warningsCount: models.reduce((sum, model) => sum + model.routingWarnings.length, 0),
  };
}

function jsonResult(payload, secrets = []) {
  let text = JSON.stringify(payload);
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret) text = text.split(secret).join('[redacted]');
  }
  return textResult(text);
}

export const TELEMETRY_TOOLS = [
  {
    name: 'byom_status',
    description:
      'Read-only BYOM proxy status: mode (standalone, desktop-readonly or offline), endpoint, uptime, in-flight requests, metrics, circuit breakers and saved model counts. Never returns credentials.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'byom_stats',
    description:
      'Read-only BYOM usage statistics: token/cache summary, recent models and up to 25 sanitized recent requests. Never returns credentials or prompt/response text.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'byom_routes',
    description:
      'Read-only BYOM routing map: saved models, wire formats, fallback chains, native roles and fallback routing warnings. Never returns credentials.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

function validateArguments(name, args) {
  if (!TELEMETRY_TOOLS.some((tool) => tool.name === name)) throw new TelemetryError('Unknown telemetry tool.');
  if (args === undefined || args === null) return;
  if (typeof args !== 'object' || Array.isArray(args)) throw new TelemetryError('Tool arguments must be an object.');
  if (Object.keys(args).length > 0) throw new TelemetryError('This telemetry tool accepts no arguments.');
}

export function createTelemetryServer(options, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const server = new Server(
    { name: 'custgrav-telemetry', version: PACKAGE_VERSION },
    {
      capabilities: { tools: {} },
      instructions:
        'Read-only BYOM telemetry. Prefer standalone mode when the owned proxy is running; otherwise this server reports desktop-readonly or offline status without credentials.',
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: TELEMETRY_TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      validateArguments(params.name, params.arguments);
      const snapshot = await collect(options, timeoutMs);
      const secrets = snapshot.secrets || [];
      if (params.name === 'byom_status') return jsonResult(formatStatus(snapshot), secrets);
      if (params.name === 'byom_stats') return jsonResult(formatStats(snapshot), secrets);
      return jsonResult(formatRoutes(snapshot), secrets);
    } catch (error) {
      return textResult(
        error instanceof TelemetryError
          ? error.message
          : 'Telemetry collection failed. Check the local proxy and data directory.',
        true,
      );
    }
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const server = createTelemetryServer(parseTelemetryOptions(process.argv.slice(2)));
    server.onerror = () => process.stderr.write('MCP protocol error.\n');
    const close = () => {
      void server.close();
    };
    process.stdin.once('end', close);
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
    await server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: MAX_OVERVIEW_BYTES }));
  } catch {
    process.stderr.write('Unable to start BYOM telemetry MCP. Check --data-dir, --proxy-port and the Node installation.\n');
    process.exitCode = 1;
  }
}
