import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/map/HudAwarePopup', () => ({
  HudAwarePopup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key, locale: 'en' }),
}));

import {
  TelegramOsintPopup,
  formatFetchedAt,
} from '@/components/MaplibreViewer/popups/TelegramOsintPopup';

describe('Telegram OSINT circle layer', () => {
  const viewer = readFileSync(
    join(process.cwd(), 'src/components/MaplibreViewer.tsx'),
    'utf8',
  );

  it('is part of the interactive layer list so clicks resolve to the popup', () => {
    const start = viewer.indexOf('const activeInteractiveLayerIds = [');
    const end = viewer.indexOf('].filter', start);
    expect(start).toBeGreaterThan(-1);
    expect(viewer.slice(start, end)).toContain("'telegram-osint-layer'");
  });

  it('passes the fetch time to the popup', () => {
    expect(viewer).toContain('fetchedAt={data.telegram_osint.timestamp}');
  });
});

describe('Telegram OSINT popup source line', () => {
  const post = { id: 'p1', title: 'Report', source: 'channel', coords: [51.5, -0.12] as [number, number] };

  it('names the source and the fetch time', () => {
    render(<TelegramOsintPopup posts={[post]} lat={51.5} lng={-0.12} fetchedAt="2026-12-16T09:30:00Z" onClose={() => {}} />);
    const footer = screen.getByTestId('telegram-source-footer');
    expect(footer.textContent).toContain('Source: Telegram channel scrape');
    expect(footer.textContent).toContain('fetched');
  });

  it('still names the source when the fetch time is unknown', () => {
    render(<TelegramOsintPopup posts={[post]} lat={51.5} lng={-0.12} fetchedAt={null} onClose={() => {}} />);
    expect(screen.getByTestId('telegram-source-footer').textContent).toBe('Source: Telegram channel scrape');
  });

  it('formats only valid timestamps', () => {
    expect(formatFetchedAt(undefined)).toBe('');
    expect(formatFetchedAt('not a date')).toBe('');
    expect(formatFetchedAt('2026-12-16T09:30:00Z')).not.toBe('');
  });
});
