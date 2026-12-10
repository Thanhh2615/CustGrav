/** Host-side Antigravity DOM label normalization and English/Vietnamese recognition. */

export type HostLabelKind =
  | 'settings'
  | 'modelsUsage'
  | 'mcpServers'
  | 'refresh'
  | 'refreshQuota'
  | 'orchestratorModel'
  | 'executorModel'
  | 'viewUsage'
  | 'thinkingEffort'
  | 'modelUsage'
  | 'model';

const HOST_LABEL_MAP = new Map<HostLabelKind, readonly string[]>([
  ['settings', ['settings', 'cài đặt']],
  [
    'modelsUsage',
    ['models & usage', 'models and usage', 'model settings', 'mô hình & mức sử dụng', 'mô hình và mức sử dụng'],
  ],
  ['mcpServers', ['mcp servers', 'mcp', 'máy chủ mcp']],
  ['refresh', ['refresh', 'làm mới']],
  ['refreshQuota', ['refresh quota', 'làm mới quota', 'làm mới dữ liệu quota và credit']],
  ['orchestratorModel', ['orchestrator model', 'model orchestrator']],
  ['executorModel', ['executor model', 'model executor']],
  ['viewUsage', ['view usage', 'xem mức sử dụng']],
  ['thinkingEffort', ['thinking effort', 'mức độ suy luận']],
  ['modelUsage', ['usage', 'model usage', 'mức sử dụng']],
  ['model', ['model', 'mô hình']],
]);

export function normalizeHostLabel(text: string | null | undefined): string {
  if (typeof text !== 'string') return '';
  return text
    .normalize('NFC')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function matchesHostLabel(kind: HostLabelKind, text: string | null | undefined): boolean {
  const normalized = normalizeHostLabel(text);
  if (!normalized) return false;
  const aliases = HOST_LABEL_MAP.get(kind);
  return aliases ? aliases.includes(normalized) : false;
}

export function matchesHostLabelPrefix(kind: HostLabelKind, text: string | null | undefined): boolean {
  const normalized = normalizeHostLabel(text);
  if (!normalized) return false;
  const aliases = HOST_LABEL_MAP.get(kind);
  if (!aliases) return false;
  for (const alias of aliases) {
    if (normalized === alias) return true;
    if (!normalized.startsWith(alias)) continue;
    const boundary = normalized.charAt(alias.length);
    if (
      boundary === ' ' ||
      boundary === ':' ||
      boundary === '-' ||
      boundary === '–' ||
      boundary === '—' ||
      boundary === '('
    ) {
      return true;
    }
  }
  return false;
}

export function hasHostMcpEvidence(text: string | null | undefined): boolean {
  const normalized = normalizeHostLabel(text);
  if (!normalized) return false;
  return (
    /\bmcp\b/i.test(normalized) || normalized.includes('model context protocol') || normalized.includes('máy chủ mcp')
  );
}

export function isHostByokBadgeActive(text: string | null | undefined): boolean {
  const normalized = normalizeHostLabel(text);
  if (!normalized) return false;
  if (/\binactive\b/i.test(normalized) || /(?:không|chưa|ngừng)\s+(?:hoạt động|kích hoạt)/i.test(normalized)) {
    return false;
  }
  return /\bactive\b/i.test(normalized) || /(?:đang\s+hoạt động|hoạt động|(?:đang|đã)\s+kích hoạt)/i.test(normalized);
}
