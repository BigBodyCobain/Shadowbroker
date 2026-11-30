'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchWormholeState,
  updatePrivateDeliveryAction,
  type PrivateDeliveryApprovalAction,
  type PrivateDeliveryItem,
  type PrivateDeliverySummary,
} from '@/mesh/wormholeClient';

// Re-check the outbox this often while a gate post is still waiting
// (/api/wormhole/status is rate limited to 30/minute per client).
export const QUEUED_GATE_POLL_MS = 8000;

const DEFAULT_APPROVAL_ACTIONS: PrivateDeliveryApprovalAction[] = [
  { code: 'wait', label: 'Keep waiting', emphasis: 'primary' },
  { code: 'relay', label: 'Send with weaker privacy', emphasis: 'secondary' },
];

/** Gate posts sealed on this node that have not been published yet. */
export function pendingGatePosts(summary: PrivateDeliverySummary | null | undefined): PrivateDeliveryItem[] {
  return (summary?.items || []).filter(
    (item) => item?.lane === 'gate' && item.release_state !== 'delivered',
  );
}

/** Approval buttons for an item, with "Keep waiting" always first. */
export function gateApprovalActions(item: PrivateDeliveryItem): PrivateDeliveryApprovalAction[] {
  const offered = (item.approval?.actions || []).filter(
    (action) => action?.code === 'wait' || action?.code === 'relay',
  );
  const actions = offered.length ? offered : DEFAULT_APPROVAL_ACTIONS;
  return [...actions].sort((a, b) => (a.code === 'wait' ? -1 : b.code === 'wait' ? 1 : 0));
}

interface QueuedGatePostsPanelProps {
  /** Bump after this view posts something, so the panel re-reads the outbox right away. */
  refreshSignal?: number;
}

/**
 * Shows gate posts still sealed in this node's private outbox, and asks the
 * user once per post when it can only leave with weaker privacy. Waiting is
 * the default; nothing is sent below the privacy floor without a click here.
 */
export default function QueuedGatePostsPanel({ refreshSignal = 0 }: QueuedGatePostsPanelProps) {
  const [items, setItems] = useState<PrivateDeliveryItem[]>([]);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const aliveRef = useRef(true);

  const load = useCallback(async (force: boolean) => {
    try {
      const state = await fetchWormholeState(force);
      if (!aliveRef.current) return [];
      const pending = pendingGatePosts(state?.private_delivery);
      setItems(pending);
      return pending;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // Read on mount and after each post from this view; keep polling only while
  // something is still waiting, so an idle gate view adds no traffic.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    const tick = async (force: boolean) => {
      const pending = await load(force);
      if (cancelled) return;
      if (pending === null || pending.length > 0) {
        timer = setTimeout(() => void tick(true), QUEUED_GATE_POLL_MS);
      }
    };
    void tick(refreshSignal > 0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [load, refreshSignal]);

  const handleAction = useCallback(
    async (itemId: string, action: 'wait' | 'relay') => {
      setBusyId(itemId);
      setError('');
      try {
        await updatePrivateDeliveryAction(itemId, action);
        await load(true);
      } catch (err) {
        setError(err instanceof Error && err.message ? err.message : 'Could not update the queued post.');
      } finally {
        if (aliveRef.current) setBusyId('');
      }
    },
    [load],
  );

  if (!items.length) return null;

  return (
    <div className="mb-3 space-y-2" data-testid="queued-gate-posts">
      {items.map((item) => {
        const approval = item.approval || {};
        const label = approval.status_label || item.status?.label || 'Queued for private delivery';
        const detail =
          approval.detail ||
          item.status?.reason ||
          'Your post is sealed on this node and will be published when the private lane is ready.';
        const busy = busyId === item.id;
        return (
          <div
            key={item.id}
            className="border border-amber-500/30 bg-amber-950/10 px-3 py-2"
            role={approval.required ? 'alertdialog' : 'status'}
            aria-label={label}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-amber-300">{label}</div>
              <div className="text-[10px] uppercase tracking-[0.18em] text-gray-500">queued gate post</div>
            </div>
            <div className="mt-1 text-[11px] leading-[1.6] text-gray-300">{detail}</div>
            {approval.required && (
              <div className="mt-2 flex flex-wrap gap-2">
                {gateApprovalActions(item).map((action) => (
                  <button
                    key={action.code}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAction(item.id, action.code)}
                    className={
                      action.code === 'wait'
                        ? 'border border-cyan-500/40 bg-cyan-950/20 px-3 py-1 text-[11px] uppercase tracking-[0.16em] text-cyan-200 disabled:opacity-60'
                        : 'border border-gray-700 bg-transparent px-3 py-1 text-[11px] uppercase tracking-[0.16em] text-gray-200 disabled:opacity-60'
                    }
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {error && <div className="text-[11px] text-red-400">{error}</div>}
    </div>
  );
}
