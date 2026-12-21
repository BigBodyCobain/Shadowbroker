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
    // DB-IP City Lite has no time zone.
    expect(screen.queryByText('TIMEZONE')).toBeNull();
  });

  it('explains when the database is still downloading', () => {
    const note = 'The offline IP database is downloading (one time, about 65 MB). Try again in a minute.';
    render(<ReconResults tabId="ip" results={{ ip: '8.8.8.8', geo_note: note }} />);
    expect(screen.getByText(note)).toBeTruthy();
  });
});

describe('IP dossier with the opt-in IP2Location LITE database', () => {
  const liteGeo = {
    ...offlineGeo,
    time_zone: 'America/Los_Angeles',
    attribution:
      'ShadowBroker uses the IP2Location LITE database for IP geolocation and the IP2Location ASN LITE database for autonomous system lookup (CC BY-SA 4.0)',
    attribution_url: 'https://www.ip2location.com',
  };

  it('shows the time zone and the CC BY-SA credit link', () => {
    render(<ReconResults tabId="ip" results={{ ip: '8.8.8.8', geo: liteGeo }} />);
    expect(screen.getByText('TIMEZONE')).toBeTruthy();
    expect(screen.getByText('America/Los_Angeles')).toBeTruthy();
    const credit = screen.getByText(liteGeo.attribution).closest('a');
    expect(credit?.getAttribute('href')).toBe('https://www.ip2location.com');
  });

  it('says so when IP2Location is selected but its files are missing', () => {
    const note =
      'IP2Location LITE is selected (SB_GEOIP_PROVIDER=ip2location) but its database files are missing, so no location is shown. DB-IP is not used instead. Set SB_IP2LOCATION_TOKEN (free account) to download them.';
    render(<ReconResults tabId="ip" results={{ ip: '8.8.8.8', geo_note: note }} />);
    expect(screen.getByText(note)).toBeTruthy();
    expect(screen.queryByText('SOURCE')).toBeNull();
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

  it('links the sweep credit to the default provider', () => {
    render(
      <ReconResults
        tabId="sweep"
        results={{
          center: { city: 'Sydney', region: 'New South Wales', country: 'Australia' },
          attribution: 'IP Geolocation by DB-IP',
          attribution_url: 'https://db-ip.com',
          summary: { total_hosts: 256, total_responsive: 0 },
        }}
      />,
    );
    expect(screen.getByText('IP Geolocation by DB-IP').closest('a')?.getAttribute('href')).toBe('https://db-ip.com');
  });

  it('links the sweep credit to IP2Location when IP2Location LITE is selected', () => {
    const attribution =
      'ShadowBroker uses the IP2Location LITE database for IP geolocation and the IP2Location ASN LITE database for autonomous system lookup (CC BY-SA 4.0)';
    render(
      <ReconResults
        tabId="sweep"
        results={{
          center: { city: 'Mountain View', region: 'California', country: 'United States of America' },
          attribution,
          attribution_url: 'https://www.ip2location.com',
          summary: { total_hosts: 256, total_responsive: 0 },
        }}
      />,
    );
    expect(screen.getByText(attribution).closest('a')?.getAttribute('href')).toBe('https://www.ip2location.com');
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
