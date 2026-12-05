import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import type { ServerResponse } from 'node:http';
import type { CustomModel } from './proxy';
import { runCustomModelRequest } from './proxy/customRequest';

/**
 * Output budget for "Test generation". Reasoning models (for example Qwen3 or
 * DeepSeek-R1 behind llama.cpp) spend tokens on reasoning before the answer, so a
 * tiny budget fails them even though they work in chat (issue #42). Other models
 * still stop after replying "OK", so the larger limit does not raise their cost.
 */
export const GENERATION_PROBE_OUTPUT_TOKENS = 1024;

const PROBE_RESPONSE_LIMIT_BYTES = 256 * 1024;
const TOOL_NAME = 'ping_check';

export interface ToolProbeOptions {
  stream?: boolean;
  roundTrip?: boolean;
}

export interface ToolProbeResult {
  success: boolean;
  status: number;
  toolCalled: boolean;
  toolName?: string;
  roundTripVerified?: boolean;
  latencyMs: number;
  message?: string;
  error?: string;
}

/** A bounded response sink exercises the real request path without opening another listening port. */
class ProbeResponse extends Writable {
  statusCode = 200;
  headersSent = false;
  bytes = 0;
  private readonly capture: boolean;
  private readonly captured: Buffer[] = [];
  constructor(capture = false) {
    super();
    this.capture = capture;
  }
  writeHead(status: number) {
    this.statusCode = status;
    this.headersSent = true;
    return this;
  }
  _write(chunk: Buffer, encoding: BufferEncoding, done: (error?: Error | null) => void) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding);
    this.bytes += buffer.length;
    if (this.bytes > PROBE_RESPONSE_LIMIT_BYTES) return done(new Error('Probe response exceeds limit'));
    if (this.capture) this.captured.push(buffer);
    done();
  }
  text(): string {
    return Buffer.concat(this.captured).toString('utf8');
  }
}

function probeModel(input: CustomModel): CustomModel {
  return {
    ...input,
    enabled: true,
    maxRetries: 0,
    fallbackModels: [],
    timeout: 30000,
    retryBudgetMs: 30000,
    maxOutputTokens: GENERATION_PROBE_OUTPUT_TOKENS,
    extraBody: undefined,
    thinkingBudget: undefined,
    circuitBreaker: { enabled: false },
  } as CustomModel;
}

/** Explicitly invoked only. One short generation; no retries, tools, user prompt or fallback models. */
export async function runGenerationProbe(input: CustomModel) {
  const startedAt = Date.now();
  const response = new ProbeResponse();
  response.on('error', () => {});
  const model = probeModel(input);
  await runCustomModelRequest(
    response as unknown as ServerResponse,
    model,
    {
      contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }],
      generationConfig: { maxOutputTokens: GENERATION_PROBE_OUTPUT_TOKENS },
    },
    false,
    [model],
    false,
    'generation-test',
  );
  if (response.statusCode < 200 || response.statusCode >= 300 || response.errored)
    return {
      success: false,
      status: response.statusCode,
      error: `Generation failed (HTTP ${response.statusCode}). Check model access, provider quota, configuration and the ${GENERATION_PROBE_OUTPUT_TOKENS}-token test output limit.`,
    };
  return {
    success: true,
    status: response.statusCode,
    message: `Generation succeeded (HTTP ${response.statusCode}, ${Date.now() - startedAt} ms).`,
  };
}

const asObject = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

function responsePayloads(text: string): unknown[] {
  const payloads: unknown[] = [];
  const trimmed = text.trim();
  if (!trimmed) return payloads;
  try {
    payloads.push(JSON.parse(trimmed));
    return payloads;
  } catch {
    // A streaming response is a sequence of `data:` lines; parse each event below.
  }
  for (const line of trimmed.split(/\r?\n/)) {
    const match = /^data:\s?(.*)$/.exec(line);
    if (!match) continue;
    const data = match[1].trim();
    if (!data || data === '[DONE]') continue;
    try {
      payloads.push(JSON.parse(data));
    } catch {
      // Ignore malformed probe events; a missing tool call is reported safely below.
    }
  }
  return payloads;
}

function responseParts(payloads: unknown[]): Record<string, unknown>[] {
  const parts: Record<string, unknown>[] = [];
  for (const payload of payloads) {
    const raw = asObject(payload) ?? {};
    const body = asObject(raw.response) ?? raw;
    const candidates = Array.isArray(body.candidates) ? body.candidates : [];
    for (const candidate of candidates) {
      const content = asObject(asObject(candidate)?.content);
      const candidateParts = Array.isArray(content?.parts) ? content.parts : [];
      for (const part of candidateParts) {
        const object = asObject(part);
        if (object) parts.push(object);
      }
    }
  }
  return parts;
}

interface EmittedCall {
  part: Record<string, unknown>;
  args: Record<string, unknown>;
  id?: string;
}

function findPingCall(parts: Record<string, unknown>[]):
  | { call: EmittedCall }
  | { error: string } {
  for (const part of parts) {
    const functionCall = asObject(part.functionCall);
    if (!functionCall) continue;
    if (functionCall.name !== TOOL_NAME)
      return { error: 'The model emitted a different tool than the diagnostic ping_check tool.' };
    const args = asObject(functionCall.args);
    if (!args) return { error: 'The model emitted ping_check with invalid arguments.' };
    if (typeof args.nonce !== 'string' || !args.nonce)
      return { error: 'The model emitted ping_check without a nonce argument.' };
    return {
      call: {
        part,
        args,
        ...(typeof functionCall.id === 'string' && functionCall.id ? { id: functionCall.id } : {}),
      },
    };
  }
  return { error: 'Model accepted the request but did not emit a valid ping_check tool call.' };
}

function hasVisibleText(parts: Record<string, unknown>[]): boolean {
  return parts.some(
    (part) => part.thought !== true && typeof part.text === 'string' && part.text.trim().length > 0,
  );
}

interface ProbeTurn {
  status: number;
  payloads: unknown[];
}

async function sendProbeTurn(
  model: CustomModel,
  body: Record<string, unknown>,
  stream: boolean,
): Promise<ProbeTurn> {
  const response = new ProbeResponse(true);
  response.on('error', () => {});
  let thrown = false;
  try {
    await runCustomModelRequest(
      response as unknown as ServerResponse,
      model,
      body as Parameters<typeof runCustomModelRequest>[2],
      stream,
      [model],
      false,
      'tool-test',
    );
  } catch {
    thrown = true;
  }
  const status = thrown || response.errored
    ? response.statusCode >= 400
      ? response.statusCode
      : 502
    : response.statusCode;
  return { status, payloads: responsePayloads(response.text()) };
}

const tools = [
  {
    functionDeclarations: [
      {
        name: TOOL_NAME,
        description: 'Diagnostic connectivity check. Call with the supplied nonce.',
        parameters: {
          type: 'object',
          properties: { nonce: { type: 'string' } },
          required: ['nonce'],
        },
      },
    ],
  },
];

/** Strictly opt-in tool-calling probe. Synthetic, side-effect-free, bounded and never retried. */
export async function runToolCallingProbe(
  input: CustomModel,
  options?: ToolProbeOptions,
): Promise<ToolProbeResult> {
  const startedAt = Date.now();
  const nonce = randomUUID().slice(0, 8);
  const stream = options?.stream === true;
  const model = probeModel(input);
  const userContent = { role: 'user', parts: [{ text: `Call the ping_check tool with the nonce ${nonce}.` }] };
  const first = await sendProbeTurn(
    model,
    {
      contents: [userContent],
      tools,
      toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [TOOL_NAME] } },
      generationConfig: { maxOutputTokens: GENERATION_PROBE_OUTPUT_TOKENS },
    },
    stream,
  );
  if (first.status < 200 || first.status >= 300)
    return {
      success: false,
      status: first.status,
      toolCalled: false,
      latencyMs: Date.now() - startedAt,
      error: `Tool test failed (HTTP ${first.status}). Check model access, provider quota and tool-calling support.`,
    };
  const found = findPingCall(responseParts(first.payloads));
  if ('error' in found)
    return {
      success: false,
      status: first.status,
      toolCalled: false,
      latencyMs: Date.now() - startedAt,
      error: found.error,
    };
  if (options?.roundTrip === false)
    return {
      success: true,
      status: first.status,
      toolCalled: true,
      toolName: TOOL_NAME,
      latencyMs: Date.now() - startedAt,
      message: `Tool call emitted (HTTP ${first.status}, ${Date.now() - startedAt} ms).`,
    };
  const functionResponse = {
    name: TOOL_NAME,
    response: { ok: true, nonce: found.call.args.nonce },
    ...(found.call.id ? { id: found.call.id } : {}),
  };
  const second = await sendProbeTurn(
    model,
    {
      contents: [
        userContent,
        { role: 'model', parts: [found.call.part] },
        { role: 'user', parts: [{ functionResponse }] },
      ],
      tools,
      toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
      generationConfig: { maxOutputTokens: GENERATION_PROBE_OUTPUT_TOKENS },
    },
    stream,
  );
  const roundTripVerified =
    second.status >= 200 && second.status < 300 && hasVisibleText(responseParts(second.payloads));
  if (!roundTripVerified)
    return {
      success: false,
      status: second.status,
      toolCalled: true,
      toolName: TOOL_NAME,
      roundTripVerified: false,
      latencyMs: Date.now() - startedAt,
      error: `Tool result was not accepted (HTTP ${second.status}). The model did not return text after the ping_check result.`,
    };
  return {
    success: true,
    status: second.status,
    toolCalled: true,
    toolName: TOOL_NAME,
    roundTripVerified: true,
    latencyMs: Date.now() - startedAt,
    message: `Tool call round trip succeeded (HTTP ${second.status}, ${Date.now() - startedAt} ms).`,
  };
}
