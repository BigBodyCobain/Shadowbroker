import { useEffect, useSyncExternalStore } from 'react';
import {
  getAdminSessionState,
  hasAdminSession,
  subscribeAdminSession,
} from '@/lib/adminSession';
import { isNativeProtectedSettingsReady } from '@/lib/nativeProtectedSettings';

export function useOperatorSession(): boolean {
  const session = useSyncExternalStore(
    subscribeAdminSession,
    getAdminSessionState,
    () => null,
  );
  useEffect(() => {
    if (getAdminSessionState() === null) void hasAdminSession();
  }, []);
  return session === true || isNativeProtectedSettingsReady();
}
