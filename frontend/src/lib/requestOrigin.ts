import type { NextRequest } from 'next/server';

const HOST_HEADER = /^[a-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-f:.]+\](:\d{1,5})?$/i;

/**
 * The origin the browser used to reach this server. The Host header comes
 * from the browser and a cross-site page cannot set it. nextUrl.origin is
 * not enough: a standalone server bound with HOSTNAME=0.0.0.0 (the Docker
 * image) reports http://0.0.0.0:3000 there, so every browser POST from
 * http://localhost:3000 looked cross-origin.
 */
export function requestOwnOrigin(request: NextRequest): string {
  const host = (request.headers.get('host') || '').trim();
  if (host && HOST_HEADER.test(host)) {
    try {
      return new URL((request.nextUrl.protocol || 'http:') + '//' + host).origin;
    } catch {
      // fall back to the server's own idea of its origin
    }
  }
  return request.nextUrl.origin;
}

export function isAllowedBrowserRequest(request: NextRequest): boolean {
  const site = (request.headers.get('sec-fetch-site') || '').toLowerCase();
  const origin = request.headers.get('origin');
  if (!origin) return !site || site === 'same-origin';
  try {
    const source = new URL(origin);
    if (!['http:', 'https:'].includes(source.protocol) || source.username || source.password) {
      return false;
    }
    if (source.href !== source.origin + '/' && source.href !== source.origin) return false;
    const ownOrigin = requestOwnOrigin(request);
    const allowed = (process.env.SHADOWBROKER_ALLOWED_ORIGINS || '').split(',')
      .map((value) => value.trim()).filter(Boolean);
    // Public reverse-proxy origins must be configured; forwarding headers are untrusted.
    return source.origin === ownOrigin || allowed.includes(source.origin);
  } catch {
    return false;
  }
}
