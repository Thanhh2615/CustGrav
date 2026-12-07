/** Tool declarations belong to one request, never to a shared model/session cache. */
export type ToolSchemas = ReadonlyMap<string, unknown>;

export interface ToolCallBuffer {
  id?: string;
  name?: string;
  arguments: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function parseToolArgs(raw: string | object | null | undefined): Record<string, unknown> {
  if (raw === null || raw === undefined) return {};
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function collectToolSchemas(body: unknown): ToolSchemas {
  const schemas = new Map<string, unknown>();
  if (!body || typeof body !== 'object') return schemas;
  const tools = (body as { tools?: unknown }).tools;
  if (!Array.isArray(tools)) return schemas;
  for (const group of tools) {
    if (!group || typeof group !== 'object') continue;
    const declarations = (group as { functionDeclarations?: unknown }).functionDeclarations;
    if (!Array.isArray(declarations)) continue;
    for (const declaration of declarations) {
      if (!declaration || typeof declaration !== 'object') continue;
      const decl = declaration as { name?: unknown; parametersJsonSchema?: unknown; parameters?: unknown };
      if (typeof decl.name !== 'string') continue;
      schemas.set(
        decl.name,
        schemas.has(decl.name) ? undefined : (decl.parametersJsonSchema ?? decl.parameters),
      );
    }
  }
  return schemas;
}

function nextToolIndex(buffers: Map<number, ToolCallBuffer>): number {
  let max = -1;
  for (const key of buffers.keys()) {
    if (Number.isFinite(key) && key > max) max = key;
  }
  return max + 1;
}

/**
 * Resolves the target buffer index for an OpenAI streaming `tool_calls` delta chunk,
 * supporting providers that omit explicit `index` fields or interleave multiple calls.
 */
export function resolveDeltaToolIndex(
  buffers: Map<number, ToolCallBuffer>,
  lastIdx: number | undefined,
  tc: Record<string, unknown>,
  batchSize: number,
): number {
  if (typeof tc.index === 'number' && Number.isInteger(tc.index) && tc.index >= 0) {
    return tc.index;
  }
  if (typeof tc.id === 'string' && tc.id) {
    for (const [key, buf] of buffers) {
      if (buf.id === tc.id) return key;
    }
    return nextToolIndex(buffers);
  }
  const fn = isRecord(tc.function) ? tc.function : undefined;
  const fnName = typeof fn?.name === 'string' ? fn.name : '';
  if (fnName && lastIdx !== undefined) {
    const prev = buffers.get(lastIdx);
    if (prev?.name) {
      const prevArgs = prev.arguments.trim();
      if (batchSize > 1 || fnName !== prev.name || (prevArgs.startsWith('{') && prevArgs.endsWith('}'))) {
        return nextToolIndex(buffers);
      }
    }
  }
  return lastIdx ?? 0;
}
