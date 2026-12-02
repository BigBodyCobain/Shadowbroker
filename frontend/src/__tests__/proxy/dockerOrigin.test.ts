import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/[...path]/route';
import { isAllowedBrowserRequest, requestOwnOrigin } from '@/lib/requestOrigin';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

// The Docker image runs the standalone server with HOSTNAME=0.0.0.0, so the
// server's own URL is http://0.0.0.0:3000 while the browser is on
// http://localhost:3000 (or the node's LAN name).
const DOCKER_URL = 'http://0.0.0.0:3000/api/wormhole/join';

function dockerRequest(host: string, origin: string, site = 'same-origin') {
  return new NextRequest(DOCKER_URL, {
    method: 'POST',
    headers: { host, origin, 'sec-fetch-site': site, 'content-type': 'application/json' },
    body: '{}',
  });
}

describe('same-origin check behind a 0.0.0.0 bind', () => {
  it('uses the Host the browser connected to', () => {
    expect(requestOwnOrigin(dockerRequest('localhost:3000', 'http://localhost:3000'))).toBe('http://localhost:3000');
  });

  it.each(['localhost:3000', '127.0.0.1:3000', 'mynode.lan:3000', '[::1]:3000'])('allows the UI served from %s', (host) => {
    expect(isAllowedBrowserRequest(dockerRequest(host, 'http://' + host))).toBe(true);
  });

  it('still denies a foreign page', () => {
    expect(isAllowedBrowserRequest(dockerRequest('localhost:3000', 'https://attacker.example', 'cross-site'))).toBe(false);
  });

  it('ignores a malformed Host header', () => {
    expect(requestOwnOrigin(dockerRequest('evil.example/x', 'http://localhost:3000'))).toBe('http://0.0.0.0:3000');
  });
});

describe('operator-client token behind a 0.0.0.0 bind', () => {
  async function forwardedToken(host: string) {
    vi.stubEnv('ADMIN_KEY', 'docker-origin-test-key');
    const upstream = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', upstream);
    const res = await POST(dockerRequest(host, 'http://' + host), {
      params: Promise.resolve({ path: ['wormhole', 'join'] }),
    });
    expect(res.status).not.toBe(403);
    return new Headers(upstream.mock.calls[0][1].headers).get('x-sb-operator-client');
  }

  it('is sent when the browser is on localhost', async () => {
    expect(await forwardedToken('localhost:3000')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is not sent in LAN mode, where every browser signs in', async () => {
    vi.stubEnv('SHADOWBROKER_LAN_MODE', 'true');
    expect(await forwardedToken('localhost:3000')).toBeNull();
  });

  it('is not sent for a public DNS name pointed at the node', async () => {
    expect(await forwardedToken('rebind.attacker.example:3000')).toBeNull();
  });
});
