import * as path from 'node:path';
import type { ToolSchemas } from './translators/utils';

type JsonObject = Record<string, unknown>;
interface AbsolutePath {
  readonly style: 'windows' | 'posix';
  readonly value: string;
}

/** Native context is rebuilt for every request; it is never inferred from model history. */
export interface ArtifactContext {
  readonly artifactDirectory: AbsolutePath;
  readonly workspaces: readonly AbsolutePath[];
  readonly tools: ReadonlySet<string>;
}

const object = (value: unknown): JsonObject | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : undefined;
const owns = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);
const typed = (value: unknown, type: string): boolean => {
  const declared = object(value)?.type;
  return typeof declared === 'string' && declared.toLowerCase() === type;
};
const WORKSPACE_HEADER =
  /^The user has ([1-9]\d{0,2}) active workspaces, each defined by a URI and a CorpusName\. Multiple URIs potentially map to the same CorpusName\. The mapping is shown as follows in the format \[URI\] -> \[CorpusName\]:$/;
const METADATA_DESCRIPTIONS = new Set([
  'Metadata that defines artifact properties. Required when creating an artifact file.',
  'Metadata updates if updating an artifact file, leave blank if not updating an artifact. Should be updated if the content is changing meaningfully.',
  'Metadata that defines artifact properties. ONLY provide when creating an artifact file in the artifact directory. Omit this field when creating non-artifact files.',
  'Metadata updates if updating an artifact file in the artifact directory. Omit this field when editing non-artifact files. Should be updated if the content is changing meaningfully.',
]);
const V1_FILE_TOOLS = new Set(['write_to_file', 'replace_file_content', 'multi_replace_file_content']);
const V2_FILE_TOOLS = new Set(['write_file', 'edit_file']);

/** Compare client paths without consulting the proxy host's filesystem or operating system. */
function absolutePath(value: unknown, uri = false): AbsolutePath | undefined {
  if (typeof value !== 'string' || !value || value.length > 32_768 || value.trim() !== value) return undefined;
  if (uri && value.startsWith('file:')) {
    try {
      if (value.split('/').some((segment) => segment === '.' || segment === '..') || value.includes('\\'))
        return undefined;
      const parsed = new URL(value);
      if (
        parsed.protocol !== 'file:' ||
        parsed.username ||
        parsed.password ||
        parsed.port ||
        parsed.search ||
        parsed.hash
      )
        return undefined;
      // Encoded separators and dot segments have ambiguous URI/path interpretations.
      if (/%(?:2f|5c|2e)/i.test(value)) return undefined;
      const pathname = decodeURIComponent(parsed.pathname);
      value =
        parsed.hostname && parsed.hostname !== 'localhost'
          ? `\\\\${parsed.hostname}${pathname.replace(/\//g, '\\')}`
          : /^\/[A-Za-z]:\//.test(pathname)
            ? pathname.slice(1)
            : pathname;
    } catch {
      return undefined;
    }
  }
  if (typeof value !== 'string' || /[\x00-\x1f\x7f<>]/.test(value)) return undefined;
  const windows = /^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(value);
  if (windows) {
    if (/^\\\\[?.][\\/]/.test(value)) return undefined;
    const rest = /^[A-Za-z]:/.test(value) ? value.slice(2) : value;
    if (/[|"?:*]/.test(rest)) return undefined;
    const segments = rest.split(/[\\/]+/).filter(Boolean);
    if (segments.some((segment) => segment === '.' || segment === '..' || /[ .]$/.test(segment))) return undefined;
    return {
      style: 'windows',
      value: path.win32
        .normalize(value)
        .replace(/[\\/]+$/, '')
        .toLowerCase(),
    };
  }
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return undefined;
  if (value.split('/').some((segment) => segment === '.' || segment === '..')) return undefined;
  return { style: 'posix', value: path.posix.normalize(value).replace(/\/+$/, '') || '/' };
}

function contains(directory: AbsolutePath, target: AbsolutePath): boolean {
  if (directory.style !== target.style) return false;
  const separator = directory.style === 'windows' ? '\\' : '/';
  return target.value === directory.value || target.value.startsWith(directory.value.replace(/[\\/]$/, '') + separator);
}

function nativeOptionalMetadata(name: string, value: unknown): boolean {
  const isV1 = V1_FILE_TOOLS.has(name);
  const isV2 = V2_FILE_TOOLS.has(name);
  if (!isV1 && !isV2) return false;
  const schema = object(value),
    properties = object(schema?.properties);
  if (!schema || !properties || !typed(schema, 'object') || !Array.isArray(schema.required)) return false;
  // Do not guess whether metadata is optional through references/conditional schemas.
  if (
    [
      '$ref',
      'allOf',
      'anyOf',
      'oneOf',
      'not',
      'if',
      'then',
      'else',
      'dependencies',
      'dependentRequired',
      'dependentSchemas',
    ].some((key) => owns(schema, key))
  )
    return false;
  const pathKey = isV2 ? 'Path' : 'TargetFile';
  if (
    !schema.required.includes(pathKey) ||
    schema.required.includes('ArtifactMetadata') ||
    !typed(properties[pathKey], 'string')
  )
    return false;
  const metadata = object(properties.ArtifactMetadata),
    fields = object(metadata?.properties);
  if (!metadata || !fields || !typed(metadata, 'object') || !METADATA_DESCRIPTIONS.has(String(metadata.description)))
    return false;
  if (
    !typed(fields.Summary, 'string') ||
    !typed(fields.UserFacing, 'boolean') ||
    !typed(fields.RequestFeedback, 'boolean')
  )
    return false;
  const metadataRequired = metadata.required,
    required = schema.required;
  if (
    !Array.isArray(metadataRequired) ||
    !['Summary', 'UserFacing', 'RequestFeedback'].every((key) => metadataRequired.includes(key))
  )
    return false;
  if (name === 'write_file') {
    return required.includes('Content') && typed(properties.Content, 'string');
  }
  if (name === 'edit_file') {
    const hasSingleEdit = typed(properties.Target, 'string') && typed(properties.Replacement, 'string');
    const hasBatchEdits = typed(properties.Edits, 'array');
    return hasSingleEdit || hasBatchEdits;
  }
  const payloadFields =
    name === 'write_to_file'
      ? ['CodeContent']
      : name === 'replace_file_content'
        ? ['TargetContent', 'ReplacementContent']
        : ['ReplacementChunks'];
  return payloadFields.every(
    (key) => required.includes(key) && typed(properties[key], key === 'ReplacementChunks' ? 'array' : 'string'),
  );
}

function parseV2SystemContext(
  lines: string[],
  artifactStarts: number[],
  artifactEnds: number[],
): { artifactDirectory: AbsolutePath; workspaces: AbsolutePath[] } | undefined {
  const userStarts = lines.flatMap((line, index) => (line === '<user_information>' ? [index] : []));
  const userEnds = lines.flatMap((line, index) => (line === '</user_information>' ? [index] : []));
  if (userStarts.length !== 1 || userEnds.length !== 1 || userEnds[0] <= userStarts[0]) return undefined;
  if (artifactStarts.length > 1 || artifactEnds.length > 1) return undefined;
  if (artifactStarts.length !== artifactEnds.length) return undefined;
  if (artifactStarts.length === 1) {
    if (artifactEnds[0] <= artifactStarts[0]) return undefined;
    const artifactRoots = lines
      .slice(artifactStarts[0] + 1, artifactEnds[0])
      .filter((line) => line.startsWith('Artifact Directory Path: '));
    if (artifactRoots.length > 0) return undefined;
  }

  const block = lines.slice(userStarts[0] + 1, userEnds[0]);
  const roots = block.filter((line) => line.startsWith('Artifact Directory Path: '));
  if (roots.length !== 1) return undefined;
  const artifactDirectory = absolutePath(roots[0].slice('Artifact Directory Path: '.length));
  if (!artifactDirectory) return undefined;

  const wsHeaders = block.flatMap((line, index) => (line === 'Active Workspaces:' ? [index] : []));
  if (wsHeaders.length !== 1) return undefined;
  const workspaces: AbsolutePath[] = [];
  for (let i = wsHeaders[0] + 1; i < block.length; i++) {
    const line = block[i];
    if (!line.startsWith('- ')) break;
    const workspace = absolutePath(line.slice(2), true);
    if (!workspace || workspace.style !== artifactDirectory.style) return undefined;
    workspaces.push(workspace);
  }
  return workspaces.length > 0 ? { artifactDirectory, workspaces } : undefined;
}

function parseV1SystemContext(
  lines: string[],
  starts: number[],
  ends: number[],
): { artifactDirectory: AbsolutePath; workspaces: AbsolutePath[] } | undefined {
  if (starts.length !== 1 || ends.length !== 1 || ends[0] <= starts[0]) return undefined;
  const roots = lines.slice(starts[0] + 1, ends[0]).filter((line) => line.startsWith('Artifact Directory Path: '));
  if (roots.length !== 1) return undefined;
  const artifactDirectory = absolutePath(roots[0].slice('Artifact Directory Path: '.length));
  if (!artifactDirectory) return undefined;
  const headers = lines.flatMap((line, index) => (WORKSPACE_HEADER.test(line) ? [index] : []));
  if (headers.length !== 1) return undefined;
  const header = headers[0],
    count = Number(WORKSPACE_HEADER.exec(lines[header])![1]);
  const mappings = lines
    .slice(header + 1)
    .filter((line) => line.trim())
    .slice(0, count);
  if (mappings.length !== count) return undefined;
  const workspaces: AbsolutePath[] = [];
  for (const mapping of mappings) {
    const pieces = mapping.split(' -> ');
    if (pieces.length !== 2 || !pieces[1].trim()) return undefined;
    const workspace = absolutePath(pieces[0], true);
    if (!workspace || workspace.style !== artifactDirectory.style) return undefined;
    workspaces.push(workspace);
  }
  return { artifactDirectory, workspaces };
}

export function collectArtifactContext(body: unknown, schemas: ToolSchemas): ArtifactContext | undefined {
  const parts = object(object(body)?.systemInstruction)?.parts;
  if (!Array.isArray(parts)) return undefined;
  const text = parts.map((part) => (typeof object(part)?.text === 'string' ? object(part)!.text : '')).join('');
  if (text.length > 2 * 1024 * 1024) return undefined;
  const lines = text.split(/\r?\n/);
  const starts = lines.flatMap((line, index) => (line === '<artifacts>' ? [index] : []));
  const ends = lines.flatMap((line, index) => (line === '</artifacts>' ? [index] : []));
  const hasUserInfoTag = lines.some((line) => line === '<user_information>' || line === '</user_information>');
  const parsed = hasUserInfoTag ? parseV2SystemContext(lines, starts, ends) : parseV1SystemContext(lines, starts, ends);
  if (!parsed) return undefined;
  const tools = new Set(
    [...schemas].filter(([name, schema]) => nativeOptionalMetadata(name, schema)).map(([name]) => name),
  );
  return tools.size ? { artifactDirectory: parsed.artifactDirectory, workspaces: parsed.workspaces, tools } : undefined;
}

export function normalizeArtifactCandidate(candidate: unknown, context?: ArtifactContext): unknown {
  const record = object(candidate),
    content = object(record?.content);
  if (!context || !record || !content || !Array.isArray(content.parts)) return candidate;
  let changed = false;
  const parts = content.parts.map((part) => {
    const item = object(part),
      call = object(item?.functionCall),
      args = object(call?.args);
    if (
      !item ||
      !call ||
      typeof call.name !== 'string' ||
      !context.tools.has(call.name) ||
      !args ||
      !owns(args, 'ArtifactMetadata')
    )
      return part;
    const pathKey = V2_FILE_TOOLS.has(call.name) ? 'Path' : 'TargetFile';
    const rawPath = args[pathKey];
    const target = absolutePath(rawPath),
      metadata = object(args.ArtifactMetadata);
    if (!target || !metadata || typeof rawPath !== 'string' || /[\\/]$/.test(rawPath)) return part;
    if (
      Object.keys(metadata).some((key) => !['Summary', 'UserFacing', 'RequestFeedback'].includes(key)) ||
      typeof metadata.Summary !== 'string' ||
      typeof metadata.UserFacing !== 'boolean' ||
      typeof metadata.RequestFeedback !== 'boolean'
    )
      return part;
    if (
      contains(context.artifactDirectory, target) ||
      !context.workspaces.some((workspace) => target.value !== workspace.value && contains(workspace, target))
    )
      return part;
    const normalized = { ...args };
    delete normalized.ArtifactMetadata;
    changed = true;
    return { ...item, functionCall: { ...call, args: normalized } };
  });
  return changed ? { ...record, content: { ...content, parts } } : candidate;
}

export function normalizeArtifactResponse(response: unknown, context?: ArtifactContext): unknown {
  const record = object(response);
  if (!context || !record || !Array.isArray(record.candidates)) return response;
  const original = record.candidates;
  const candidates = original.map((candidate) => normalizeArtifactCandidate(candidate, context));
  return candidates.some((candidate, index) => candidate !== original[index]) ? { ...record, candidates } : response;
}
