import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import ToolsPanel, { type ToolId } from '@/components/ToolsPanel';

const ids: ToolId[] = ['shodan', 'recon', 'scm', 'cyber', 'route', 'ai'];
const panels = Object.fromEntries(ids.map((id) => [id, <div key={id}>{id}</div>])) as Record<
  ToolId,
  React.ReactNode
>;

describe('ToolsPanel narrow header', () => {
  afterEach(cleanup);

  it('renders all six tabs including AI Intel', () => {
    render(<ToolsPanel panels={panels} />);
    expect(screen.getAllByRole('tab')).toHaveLength(6);
    expect(screen.getByRole('tab', { name: 'AI INTEL' })).toBeTruthy();
  });

  it('lets the tablist and every tab shrink instead of overflowing the card', () => {
    render(<ToolsPanel panels={panels} />);
    expect(screen.getByRole('tablist').classList.contains('min-w-0')).toBe(true);
    for (const tab of screen.getAllByRole('tab')) {
      expect(tab.classList.contains('shrink')).toBe(true);
      expect(tab.classList.contains('min-w-5')).toBe(true);
    }
  });
});
