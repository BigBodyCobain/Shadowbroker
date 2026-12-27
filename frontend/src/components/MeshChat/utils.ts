import { MSG_COLORS } from './types';
import type { InfoNetMessage, DmTransportMode } from './types';
export {
  buildGateAccessHeaders,
  gateAccessHeaderCache,
  invalidateGateAccessHeaders,
  pruneExpiredGateAccessHeaders,
} from '@/mesh/gateAccessProof';

// ─── Pure helpers ────────────────────────────────────────────────────────────

export function sortMeshRoots(
  roots: Iterable<string>,
  counts: Record<string, number> = {},
  currentRoot?: string,
): string[] {
  const unique = Array.from(
    new Set(
      Array.from(roots)
        .map((root) => String(root || '').trim())
        .filter(Boolean),
    ),
  );
  return unique.sort((a, b) => {
    if (a === currentRoot) return -1;
    if (b === currentRoot) return 1;
    const countDelta = (counts[b] || 0) - (counts[a] || 0);
    if (countDelta !== 0) return countDelta;
    return a.localeCompare(b);
  });
}

export function normalizeInfoNetMessage(message: InfoNetMessage): InfoNetMessage {
  const payload =
    message.payload && typeof message.payload === 'object'
      ? message.payload
      : undefined;
  if (!payload) {
    return message;
  }
  return {
    ...message,
    gate: String(message.gate ?? payload.gate ?? ''),
    reply_to: String(message.reply_to ?? payload.reply_to ?? ''),
    ciphertext: String(message.ciphertext ?? payload.ciphertext ?? ''),
    nonce: String(message.nonce ?? payload.nonce ?? ''),
    sender_ref: String(message.sender_ref ?? payload.sender_ref ?? ''),
    format: String(message.format ?? payload.format ?? ''),
    envelope_hash: String(message.envelope_hash ?? payload.envelope_hash ?? ''),
  };
}

export function gateDecryptCacheKey(message: InfoNetMessage): string {
  const eventId = String(message.event_id || '').trim();
  if (eventId) {
    return eventId;
  }
  return [
    String(message.gate || '').trim().toLowerCase(),
    String(message.ciphertext || '').trim(),
    String(message.sender_ref || '').trim(),
    String(message.nonce || '').trim(),
  ].join('|');
}

/** Seconds since the Unix epoch, from either form a mesh message carries:
 *  a number (seconds, or milliseconds when it is clearly too large to be
 *  seconds) or an ISO date string as the backend sends it. Null when the
 *  value is missing or unparseable. */
export function toEpochSeconds(ts: number | string | null | undefined): number | null {
  if (typeof ts === 'number') {
    if (!Number.isFinite(ts)) return null;
    return ts > 1e12 ? ts / 1000 : ts;
  }
  if (typeof ts === 'string' && ts.trim()) {
    const ms = Date.parse(ts);
    return Number.isFinite(ms) ? ms / 1000 : null;
  }
  return null;
}

export function sortMeshMessages<T extends { timestamp?: number | string }>(messages: T[]): T[] {
  return messages
    .map((message, index) => ({ message, index, at: toEpochSeconds(message.timestamp) ?? 0 }))
    .sort((a, b) => a.at - b.at || a.index - b.index)
    .map((entry) => entry.message);
}

export function meshMessageKeys(
  messages: { from?: string; timestamp?: number | string; text?: string }[],
): string[] {
  const seen = new Map<string, number>();
  return messages.map((message) => {
    const base = `${message.from}|${toEpochSeconds(message.timestamp) ?? ''}|${message.text}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count ? `${base}|${count}` : base;
  });
}

export function meshSenderColor(sender: string | undefined): string {
  let hash = 0;
  const name = sender ?? '';
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return MSG_COLORS[hash % MSG_COLORS.length];
}

export function meshAbsoluteTime(ts: number | string | null | undefined): string {
  const seconds = toEpochSeconds(ts);
  return seconds === null ? '' : new Date(seconds * 1000).toLocaleString();
}

export function timeAgo(ts: number | string | null | undefined): string {
  const seconds = toEpochSeconds(ts);
  if (seconds === null) return '—';
  // A clock slightly ahead of ours would give a negative age; show it as now.
  const diff = Math.max(0, Date.now() / 1000 - seconds);
  if (diff < 60) return `${Math.floor(diff)}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

export function dmTransportDisplay(mode: DmTransportMode): { label: string; className: string } {
  switch (mode) {
    case 'reticulum':
      return {
        label: 'DIRECT PRIVATE',
        className: 'border-green-500/30 text-green-400 bg-green-950/20',
      };
    case 'relay':
      return {
        label: 'RELAY FALLBACK',
        className: 'border-yellow-500/30 text-yellow-400 bg-yellow-950/20',
      };
    case 'ready':
      return {
        label: 'SECURE READY',
        className: 'border-cyan-500/30 text-cyan-400 bg-cyan-950/20',
      };
    case 'hidden':
      return {
        label: 'HIDDEN RELAY',
        className: 'border-cyan-500/30 text-cyan-300 bg-cyan-950/20',
      };
    case 'blocked':
      return {
        label: 'WORMHOLE BLOCKED',
        className: 'border-red-500/30 text-red-400 bg-red-950/20',
      };
    default:
      return {
        label: 'PUBLIC / DEGRADED',
        className: 'border-orange-500/30 text-orange-400 bg-orange-950/20',
      };
  }
}

export function randomHex(bytes: number = 16): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function jitterDelay(baseMs: number, spreadMs: number): number {
  const jitter = Math.floor((Math.random() * 2 - 1) * spreadMs);
  return Math.max(3000, baseMs + jitter);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function randomBase64(bytes: number = 64): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return btoa(String.fromCharCode(...buf));
}

/** True when the user has highlighted text inside `root`. */
export function selectsTextWithin(selection: Selection | null, root: Node): boolean {
  if (!selection || selection.isCollapsed || !selection.toString()) return false;
  return root.contains(selection.anchorNode) || root.contains(selection.focusNode);
}

// ─── Gate access header cache (module singleton) ─────────────────────────────


export function normalizeMeshDirectAddress(value: string): string {
  const compact = String(value || '').trim().replace(/^!/, '').toLowerCase();
  return /^[0-9a-f]{8}$/.test(compact) ? `!${compact}` : '';
}

export function resolveMeshDestination(
  directTarget: string,
): { ok: true; destination: string } | { ok: false } {
  const trimmed = String(directTarget || '').trim();
  if (!trimmed) return { ok: true, destination: 'broadcast' };
  const normalized = normalizeMeshDirectAddress(trimmed);
  return normalized ? { ok: true, destination: normalized } : { ok: false };
}
