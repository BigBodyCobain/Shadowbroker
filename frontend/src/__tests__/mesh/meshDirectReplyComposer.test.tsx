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
});
