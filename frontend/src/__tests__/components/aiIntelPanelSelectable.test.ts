import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

describe('AI Intel panel text selection', () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, '../../components/AIIntelPanel.tsx'),
    'utf-8',
  );

  it('does not disable text selection on the panel root', () => {
    const root = source.match(/<div className=\{embedded \? [^\n]*\}>/);
    expect(root).not.toBeNull();
    expect(root![0]).not.toContain('select-none');
  });
});
