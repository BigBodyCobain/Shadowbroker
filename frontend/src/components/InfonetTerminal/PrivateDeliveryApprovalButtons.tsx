'use client';

import React, { useState } from 'react';
import type {
  PrivateDeliveryActionCode,
  PrivateDeliveryApprovalAction,
} from '@/mesh/wormholeClient';

interface PrivateDeliveryApprovalButtonsProps {
  actions: PrivateDeliveryApprovalAction[];
  busy: boolean;
  onAction: (code: PrivateDeliveryActionCode) => void;
  /** Style family of the surrounding panel. */
  tone?: 'amber' | 'cyan';
}

/**
 * Approval buttons for a queued private item. An action that carries a
 * `confirm` text (such as "Don't ask me again") asks "Are you sure?" with that
 * text before anything is sent.
 */
export default function PrivateDeliveryApprovalButtons({
  actions,
  busy,
  onAction,
  tone = 'amber',
}: PrivateDeliveryApprovalButtonsProps) {
  const [confirming, setConfirming] = useState<PrivateDeliveryApprovalAction | null>(null);
  const primary =
    tone === 'amber'
      ? 'border border-amber-500/40 bg-amber-950/20 text-amber-200'
      : 'border border-cyan-500/40 bg-cyan-950/20 text-cyan-200';
  const base = 'px-3 py-1 text-[11px] uppercase tracking-[0.16em] disabled:opacity-60';

  if (confirming) {
    return (
      <div className="mt-2 border border-red-500/40 bg-red-950/20 px-3 py-2" role="alertdialog" aria-label="Are you sure?">
        <div className="text-[11px] leading-[1.6] text-red-200">{confirming.confirm}</div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirming(null)}
            className={`${base} ${primary}`}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const code = confirming.code;
              setConfirming(null);
              onAction(code);
            }}
            className={`${base} border border-red-500/50 bg-transparent text-red-200`}
          >
            Yes, don&apos;t ask again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {actions.map((action) => (
        <button
          key={action.code}
          type="button"
          disabled={busy}
          onClick={() => (action.confirm ? setConfirming(action) : onAction(action.code))}
          className={
            action.code === 'wait'
              ? `${base} ${primary}`
              : `${base} border border-gray-700 bg-transparent text-gray-200`
          }
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}
