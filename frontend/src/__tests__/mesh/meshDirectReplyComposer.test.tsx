import React from 'react';
import * as fs from 'fs';
import * as path from 'path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MeshDirectTargetChip } from '@/components/MeshChat/MeshDirectTargetChip';

afterEach(cleanup);

describe('meshtastic direct reply composer', () => {
  it('names the direct target and clears it on click', () => {
    const onClear = vi.fn();
    render(<MeshDirectTargetChip target="!abcd1234" onClear={onClear} />);
    const chip = screen.getByRole('button', { name: /DIRECT TO !ABCD1234/ });
    fireEvent.click(chip);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('keeps the text input when a direct target is set', () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, '../../components/MeshChat/index.tsx'),
      'utf-8',
    );
    expect(source).not.toMatch(/activeTab === 'meshtastic' && meshDirectTarget \? \(/);
    expect(source).toMatch(/<MeshDirectTargetChip/);
  });

  it('lets the composer row wrap and keeps a minimum width on the text input', () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, '../../components/MeshChat/index.tsx'),
      'utf-8',
    );
    expect(source).toMatch(/flex flex-wrap items-center gap-2 px-3 pb-2 pt-1/);
    expect(source).toMatch(/relative flex-1 min-w-\[12rem\]/);
  });

  it('lets the direct target chip shrink instead of crowding the input', () => {
    render(<MeshDirectTargetChip target="!abcd1234" onClear={() => {}} />);
    const chip = screen.getByRole('button', { name: /DIRECT TO !ABCD1234/ });
    expect(chip.className).toContain('min-w-0');
    expect(chip.className).not.toContain('shrink-0');
  });
});
