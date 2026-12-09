'use client';

import React from 'react';
import { Send } from 'lucide-react';

interface MeshDirectTargetChipProps {
  target: string;
  onClear: () => void;
}

export function MeshDirectTargetChip({ target, onClear }: MeshDirectTargetChipProps) {
  return (
    <button
      type="button"
      onClick={onClear}
      title="Return to channel broadcast"
      className="min-w-0 max-w-full inline-flex items-center gap-1.5 px-2 py-1 border border-amber-700/40 bg-amber-950/10 text-amber-200 hover:bg-amber-950/20 hover:border-amber-500/50 transition-colors text-[11px] font-mono tracking-[0.15em]"
    >
      <Send size={10} />
      <span className="truncate">DIRECT TO {target.toUpperCase()}</span>
      <span aria-label="Return to channel" className="text-amber-200/70">
        ×
      </span>
    </button>
  );
}
