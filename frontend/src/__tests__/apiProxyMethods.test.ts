import { describe, expect, it } from 'vitest';

import * as route from '@/app/api/[...path]/route';

describe('catch-all API proxy method coverage', () => {
  it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])(
    'exports a %s handler',
    (method) => {
      expect(typeof (route as Record<string, unknown>)[method]).toBe('function');
    },
  );

  it('uses one shared handler for every method', () => {
    expect(route.PATCH).toBe(route.GET);
    expect(route.PATCH).toBe(route.DELETE);
  });
});
