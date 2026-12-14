import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

function handleSendSource(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const source = fs.readFileSync(
    path.resolve(here, '../../components/MeshChat/useMeshChatController.ts'),
    'utf-8',
  );
  const start = source.indexOf('const handleSend = async () => {');
  const end = source.indexOf('const sendDecoy = useCallback', start);
  return source.slice(start, end);
}

describe('MeshChat send releases the busy flag on every path', () => {
  it('clears busy in a finally block so no early return can strand it', () => {
    expect(handleSendSource()).toMatch(/\} finally \{\s*setBusy\(false\);\s*\}/);
  });

  it('has a single place that clears busy', () => {
    expect(handleSendSource().match(/setBusy\(false\)/g)).toHaveLength(1);
  });
});
