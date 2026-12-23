import { API_BASE } from '@/lib/api';
import { isNativeProtectedSettingsReady } from '@/lib/nativeProtectedSettings';

let hasPrimedSessionHint = false;
let sessionState: boolean | null = null;
const sessionListeners = new Set<() => void>();

function publishSessionState(next: boolean): void {
  if (sessionState === next) return;
  sessionState = next;
  sessionListeners.forEach((listener) => listener());
}

export function getAdminSessionState(): boolean | null {
  return sessionState;
}

export function subscribeAdminSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

function takeLegacyAdminKey(): string {
  if (typeof window === 'undefined') return '';
  const sessionValue = sessionStorage.getItem('sb_admin_key') || '';
  const legacyValue = localStorage.getItem('sb_admin_key') || '';
  const candidate = sessionValue || legacyValue;
  try {
    sessionStorage.removeItem('sb_admin_key');
    localStorage.removeItem('sb_admin_key');
  } catch {
    /* ignore */
  }
  return candidate;
}

export async function hasAdminSession(): Promise<boolean> {
  try {
    const existing = await fetch(`${API_BASE}/api/admin/session`, { cache: 'no-store' });
    const existingData = await existing.json().catch(() => ({}));
    const present = Boolean(existing.ok && existingData?.hasSession);
    publishSessionState(present);
    return present;
  } catch {
    return false;
  }
}

export async function operatorSessionActive(): Promise<boolean> {
  if (isNativeProtectedSettingsReady()) return true;
  if (sessionState !== null) return sessionState;
  return hasAdminSession();
}

export async function primeAdminSession(adminKey?: string): Promise<void> {
  if (!adminKey) {
    if (await hasAdminSession()) return;
  }
  const candidate = String(adminKey || takeLegacyAdminKey() || '').trim();
  if (!candidate) throw new Error('admin_session_required');
  if (hasPrimedSessionHint && (await hasAdminSession())) return;
  const res = await fetch(`${API_BASE}/api/admin/session`, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ adminKey: candidate }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.detail || data?.message || 'admin_session_failed');
  }
  hasPrimedSessionHint = true;
  publishSessionState(true);
}

export async function clearAdminSession(): Promise<void> {
  hasPrimedSessionHint = false;
  publishSessionState(false);
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.removeItem('sb_admin_key');
      localStorage.removeItem('sb_admin_key');
    } catch {
      /* ignore */
    }
  }
  await fetch(`${API_BASE}/api/admin/session`, {
    method: 'DELETE',
    cache: 'no-store',
  }).catch(() => null);
}
