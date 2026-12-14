import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import ReconResults from '@/components/ReconResults';

afterEach(cleanup);

// Shapes returned by the backend's offline IP database (DB-IP Lite).
const offlineGeo = {
  city: 'Mountain View',
  region: 'California',
  country: 'United States',
  isp: 'Google LLC',
  org: 'Google LLC',
  as_number: 'AS15169',
  attribution: 'IP Geolocation by DB-IP',
  attribution_url: 'https://db-ip.com',
};

describe('IP dossier with the offline database', () => {
  it('shows location, network and the DB-IP credit link', () => {
    render(<ReconResults tabId="ip" results={{ ip: '8.8.8.8', geo: offlineGeo }} />);
    expect(screen.getByText('Mountain View, California, United States')).toBeTruthy();
    expect(screen.getByText('AS15169')).toBeTruthy();
    const credit = screen.getByText('IP Geolocation by DB-IP').closest('a');
    expect(credit?.getAttribute('href')).toBe('https://db-ip.com');
    // ORG repeats ISP for this data, so it is shown once.
    expect(screen.queryByText('ORG')).toBeNull();
  });

  it('does not claim a risk level or proxy flags it does not have', () => {
    render(<ReconResults tabId="ip" results={{ ip: '8.8.8.8', geo: offlineGeo }} />);
    expect(screen.queryByText('RISK')).toBeNull();
    expect(screen.queryByText('PROXY')).toBeNull();
    expect(screen.queryByText('HOSTING')).toBeNull();
  });

  it('explains when the database is still downloading', () => {
    const note = 'The offline IP database is downloading (one time, about 65 MB). Try again in a minute.';
    render(<ReconResults tabId="ip" results={{ ip: '8.8.8.8', geo_note: note }} />);
    expect(screen.getByText(note)).toBeTruthy();
  });
});

describe('IP dossier with the VPNDetection opt-in on', () => {
  it('shows the flags and says the IP was sent to VPNDetection', () => {
    const reputation = {
      is_vpn: false,
      is_tor: false,
      is_relay: true,
      relay_provider: 'Apple iCloud Private Relay',
      source: 'VPNDetection',
      source_url: 'https://vpndetection.io',
    };
    render(<ReconResults tabId="ip" results={{ ip: '172.225.46.10', geo: offlineGeo, reputation }} />);
    expect(screen.getByText('VPN')).toBeTruthy();
    expect(screen.getByText('TOR')).toBeTruthy();
    expect(screen.getByText('Apple iCloud Private Relay')).toBeTruthy();
    const sent = screen.getByText('IP sent to VPNDetection').closest('a');
    expect(sent?.getAttribute('href')).toBe('https://vpndetection.io');
    expect(screen.queryByText('RISK')).toBeNull();
  });

  it('still says the IP was sent when VPNDetection did not answer', () => {
    const reputation = { source: 'VPNDetection', source_url: 'https://vpndetection.io' };
    render(<ReconResults tabId="ip" results={{ ip: '8.8.8.8', geo: offlineGeo, reputation }} />);
    expect(screen.getByText('IP sent to VPNDetection, no answer')).toBeTruthy();
    expect(screen.queryByText('VPN')).toBeNull();
  });
});

describe('DarkEye dossier', () => {
  it('lists each record with its product and category and says the domain was sent', () => {
    const results = {
      domain: 'example.com',
      source: 'DarkEye',
      source_url: 'https://darkeye.io',
      configured: true,
      total: 2,
      products: [
        { product: 'HaveIBeenRansom', status: 'ok', count: 1, truncated: false },
        { product: 'Breach House', status: 'ok', count: 1, truncated: true },
      ],
      records: [
        { product: 'HaveIBeenRansom', category: 'ransomware', id: '101', title: 'Example Corp', group: 'akira', discovered: '2026-11-02 10:00:00' },
        { product: 'Breach House', category: 'stealer', id: 'st-1', website: 'example.com' },
      ],
    };
    render(<ReconResults tabId="darkeye" results={results} />);
    expect(screen.getByText('RANSOMWARE · HaveIBeenRansom')).toBeTruthy();
    expect(screen.getByText('Example Corp · akira · 2026-11-02')).toBeTruthy();
    expect(screen.getByText('STEALER · Breach House')).toBeTruthy();
    expect(screen.getByText('1 record(s), more available')).toBeTruthy();
    const sent = screen.getByText('Domain sent to DarkEye').closest('a');
    expect(sent?.getAttribute('href')).toBe('https://darkeye.io');
  });

  it('says which key is missing and does not claim the domain was sent', () => {
    const results = {
      domain: 'example.com',
      source: 'DarkEye',
      configured: false,
      total: 0,
      products: [
        { product: 'HaveIBeenRansom', status: 'not configured', env_key: 'DARKEYE_HIBR_API_KEY' },
        { product: 'Breach House', status: 'not configured', env_key: 'DARKEYE_BREACHHOUSE_API_KEY' },
      ],
      records: [],
    };
    render(<ReconResults tabId="darkeye" results={results} />);
    expect(screen.getByText('Not configured (DARKEYE_HIBR_API_KEY)')).toBeTruthy();
    expect(screen.queryByText('Domain sent to DarkEye')).toBeNull();
  });
});

describe('sweep dossier', () => {
  it('shows the location and credit when there is one', () => {
    render(
      <ReconResults
        tabId="sweep"
        results={{
          center: { city: 'Sydney', region: 'New South Wales', country: 'Australia', isp: 'Cloudflare, Inc.', asn: 'AS13335' },
          attribution: 'IP Geolocation by DB-IP',
          summary: { total_hosts: 256, total_responsive: 0 },
        }}
      />,
    );
    expect(screen.getByText('Sydney, New South Wales, Australia')).toBeTruthy();
    expect(screen.getByText('Cloudflare, Inc. AS13335')).toBeTruthy();
    expect(screen.getByText('IP Geolocation by DB-IP')).toBeTruthy();
  });

  it('still shows the scan when there is no location', () => {
    render(
      <ReconResults
        tabId="sweep"
        results={{ center: null, geo_note: 'not available yet', summary: { total_hosts: 256, total_responsive: 2 } }}
      />,
    );
    expect(screen.getByText('not available yet')).toBeTruthy();
    expect(screen.getByText('256')).toBeTruthy();
    expect(screen.queryByText('LOCATION')).toBeNull();
  });
});
