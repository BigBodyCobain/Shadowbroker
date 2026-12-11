import { describe, expect, it } from 'vitest';

import { newsTitleAction } from '@/lib/newsArticles';

describe('newsTitleAction', () => {
  it('locates geocoded articles on the map', () => {
    expect(newsTitleAction({ coords: [31.5, 34.4], link: 'https://example.com/a' })).toEqual({
      kind: 'locate',
      lat: 31.5,
      lng: 34.4,
    });
  });

  it.each([undefined, null])('opens the article when coords are %s', (coords) => {
    expect(newsTitleAction({ coords, link: 'https://www.twz.com/air/some-story' })).toEqual({
      kind: 'open',
      url: 'https://www.twz.com/air/some-story',
    });
  });

  it('does nothing without a usable link or coords', () => {
    expect(newsTitleAction({ coords: null, link: '' })).toEqual({ kind: 'none' });
    expect(newsTitleAction({ coords: null, link: 'javascript:alert(1)' })).toEqual({ kind: 'none' });
    expect(newsTitleAction({ coords: null })).toEqual({ kind: 'none' });
  });
});
