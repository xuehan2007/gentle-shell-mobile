export const USER_LINES = 8;
export const USER_SLACK = 2;

/**
 * A message you sent folds to its first `USER_LINES` lines when that hides more than `USER_SLACK`;
 * trailing blank lines are not lines to hide.
 */
export function foldMessage(text: string): { head: string; hidden: number } | null {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '').split('\n');
  if (lines.length <= USER_LINES + USER_SLACK) return null;
  const head = lines.slice(0, USER_LINES);
  while (head.length && !head[head.length - 1].trim()) head.pop();
  return { head: head.join('\n'), hidden: lines.length - head.length };
}

export function formatDuration(ms: number): string {
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m${Math.floor((ms % 60_000) / 1000)}s`;
}

/** Local 24-hour HH:MM for a Unix-ms timestamp. */
export function formatHhmm(ms: number): string {
  const at = new Date(ms);
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

export function clock(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  return secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`;
}

export type ContextTone = 'success' | 'warning' | 'danger';

export function contextTone(percent: number | null): ContextTone {
  const p = percent ?? 0;
  return p >= 90 ? 'danger' : p >= 70 ? 'warning' : 'success';
}

export function costText(cost: number | null): string | null {
  return cost != null && cost > 0 ? `$${cost.toFixed(2)}` : null;
}

/**
 * A provider's stable dot color, the index into [petal, info, success, champagne, warning] by a
 * 31-hash of its name's bytes.
 */
export function providerTone(provider: string): number {
  // usize on a 64-bit desktop: wrapping arithmetic modulo 2^64.
  const mask = (BigInt(1) << BigInt(64)) - BigInt(1);
  let hash = BigInt(0);
  for (const byte of utf8(provider)) hash = (hash * BigInt(31) + BigInt(byte)) & mask;
  return Number(hash % BigInt(5));
}

function utf8(text: string): number[] {
  return [...unescape(encodeURIComponent(text))].map((c) => c.charCodeAt(0));
}

export function languageLabel(lang: string): string {
  return lang ? lang.charAt(0).toUpperCase() + lang.slice(1) : '';
}

export function effortGlyph(level: string): 'moon' | 'feather' | 'leaf' | 'atom' | 'zap' | 'flame' | 'lightbulb' {
  switch (level) {
    case 'off':
      return 'moon';
    case 'minimal':
      return 'feather';
    case 'low':
      return 'leaf';
    case 'high':
      return 'atom';
    case 'xhigh':
      return 'zap';
    case 'max':
      return 'flame';
    default:
      return 'lightbulb';
  }
}

export function oneLine(text: string): string {
  return text.split(/\s+/).filter(Boolean).join(' ');
}
