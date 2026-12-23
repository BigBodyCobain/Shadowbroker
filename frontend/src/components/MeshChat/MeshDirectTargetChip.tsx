'use client';

import React from 'react';
import { Send } from 'lucide-react';

interface MeshDirectTargetChipProps {
  target: string;
  onClear: () => void;
}

export function MeshDirectTargetChip({ target, onClear }: MeshDirectTargetChipProps) {
  return (
    <span className="min-w-0 max-w-full inline-flex items-center gap-1.5 px-2 py-1 border border-amber-700/40 bg-amber-950/10 text-amber-200 text-[11px] font-mono tracking-[0.15em]">
      <Send size={10} />
      <span className="truncate">DIRECT TO {target.toUpperCase()}</span>
      <button
        type="button"
        onClick={onClear}
        aria-label="Return to channel broadcast"
        title="Return to channel broadcast"
        className="px-1 text-amber-200/70 hover:text-amber-100 transition-colors"
      >
        ×
      </button>
    </span>
  );
}
