/**
 * Catch-all proxy route — forwards /api/* requests from the browser to the
 * backend server. BACKEND_URL is a plain server-side env var (not NEXT_PUBLIC_),
 * so it is read at request time from the runtime environment, never baked into
 * the client bundle or the build manifest.
 *
 * Set BACKEND_URL in docker-compose `environment:` (e.g. http://backend:8000)
 * to use Docker internal networking. Defaults to http://127.0.0.1:8000 for
 * local development where both services run on the same host.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createHmac } from 'crypto';
import { isIP } from 'net';
import fs from 'fs';
import path from 'path';
import { resolveAdminSessionToken, verifyPresentedAdminKey } from '@/lib/server/adminSessionStore';
import { isAllowedBrowserRequest, requestOwnOrigin } from '@/lib/requestOrigin';
import { readRequestBody, RequestBodyTooLarge } from '@/lib/server/requestBody';

// Short-circuit repeated requests to an upstream that is known to be down.
// Without this, every poll retries for ~4.5s and floods the log with identical
// failures while the backend is starting or restarting.
const UPSTREAM_RETRY_MS = 3000;
const upstreamDownUntil = new Map<string, number>();
const upstreamLastLog = new Map<string, number>();

// Headers that must not be forwarded to the backend.
const STRIP_REQUEST = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'x-admin-key',
  'x-sb-operator-client',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
  'expect',
]);

// Headers that must not be forwarded back to the browser.
// content-encoding and content-length are stripped because Node.js fetch()
// automatically decompresses gzip/br responses — forwarding these headers
// would cause ERR_CONTENT_DECODING_FAILED in the browser.
const STRIP_RESPONSE = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'content-encoding',
  'content-length',
]);

const ADMIN_COOKIE = 'sb_admin_session';
const NO_STORE_PROXY_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const OPERATOR_OSINT_LOOKUPS = new Set([
  'ip', 'dns', 'whois', 'certs', 'threats', 'bgp', 'sanctions', 'cve', 'mac', 'github', 'leaks',
]);

function isSensitiveProxyPath(pathSegments: string[]): boolean {
  const joined = pathSegments.join('/');
  if (!joined) return false;
  if (['wormhole', 'voice', 'agent-shell'].includes(pathSegments[0])) return true;
  if (['radio', 'thermal', 'sigint', 'sentinel', 'sentinel2', 'liveuamap', 'prediction-markets', 'privacy'].includes(pathSegments[0])) return true;
  if (joined === 'refresh') return true;
  if (joined === 'debug-latest') return true;
  if (joined === 'system/update') return true;
  if (joined === 'layers') return true;
  if (joined === 'ais/feed') return true;
  if (pathSegments[0] === 'ai') return true;
  if (pathSegments[0] === 'sar' && (pathSegments[1] === 'mode-b' || pathSegments[1] === 'aois')) {
    return true;
  }
  if (pathSegments[0] === 'settings') return true;
  if (joined === 'mesh/infonet/ingest') return true;
  if (['mesh/infonet/session-stream', 'mesh/infonet/peer-registry', 'mesh/reputation/all', 'mesh/trust/vouches'].includes(joined)) return true;
  if (pathSegments[0] === 'mesh' && pathSegments[1] === 'oracle') return true;
  if (joined === 'mesh/meshtastic/send') return true;
  // mesh/peers and all tools/* use require_local_operator on the backend and
  // need X-Admin-Key injected on the server-side proxy leg.
  if (pathSegments[0] === 'mesh' && pathSegments[1] === 'peers') return true;
  if (pathSegments[0] === 'tools') return true;
  if (pathSegments[0] === 'osint' && pathSegments.length === 2 && OPERATOR_OSINT_LOOKUPS.has(pathSegments[1])) return true;
  return false;
}

/**
 * Token that tells the backend a request came through this proxy from the
 * operator's own UI (mirrors backend/auth.py operator_client_token). It is an
 * HMAC of the admin key, so the proxy can vouch for its own UI without giving
 * the admin key to a browser that has not logged in. The backend accepts it
 * only on routes the operator's UI needs before login (joining Infonet),
 * never for admin controls. A caller that reaches the backend directly is
 * still a stranger.
 */
let operatorClientCache: { key: string; token: string } | null = null;
function operatorClientToken(): string {
  const key = String(process.env.ADMIN_KEY || '').trim();
  if (!key) return '';
  if (operatorClientCache?.key !== key) {
    operatorClientCache = {
      key,
      token: createHmac('sha256', key).update('shadowbroker-operator-client-v1').digest('hex'),
    };
  }
  return operatorClientCache.token;
}

const LOCAL_HOST_SUFFIXES = ['.localhost', '.local', '.lan', '.internal', '.home.arpa', '.ts.net'];

/**
 * A web page on someone else's domain can point that domain at this machine
 * (DNS rebinding) and pass a same-origin check. Names like that are public
 * DNS names; the names people use to reach their own node are IPs,
 * localhost, single-label or LAN names, a Tailscale name, or a reverse-proxy
 * name they configured. Only those get the operator-client token.
 */
function lanModeEnabled(): boolean {
  return ['1', 'true', 'yes', 'on'].includes(
    String(process.env.SHADOWBROKER_LAN_MODE || '').trim().toLowerCase(),
  );
}

function hostIsOperatorReachable(req: NextRequest): boolean {
  // LAN mode shares the dashboard with other devices, which can send any
  // Host header; there every browser signs in with the admin key instead.
  if (lanModeEnabled()) return false;
  let host = '';
  try {
    host = new URL(requestOwnOrigin(req)).hostname.toLowerCase();
  } catch {
    return false;
  }
  host = host.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (host === 'localhost' || isIP(host)) return true;
  if (!host.includes('.') || LOCAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  const configured = [
    ...(process.env.SHADOWBROKER_ALLOWED_ORIGINS || '').split(','),
    ...(process.env.SHADOWBROKER_TRUSTED_FRONTEND_HOSTS || '').split(','),
  ];
  return configured.some((value) => {
    const entry = value.trim().toLowerCase();
    if (!entry) return false;
    try {
      return (entry.includes('://') ? new URL(entry).hostname : entry) === host;
    } catch {
      return false;
    }
  });
}

async function proxy(req: NextRequest, pathSegments: string[]): Promise<NextResponse> {
  try {
    if (!isAllowedBrowserRequest(req)) {
      return NextResponse.json({ detail: 'Cross-origin privileged request denied' }, { status: 403, headers: NO_STORE_PROXY_HEADERS });
    }
    const isMesh = pathSegments[0] === 'mesh';
    const meshSegments = pathSegments.slice(1);
    const isSensitiveMeshPath = isMesh && meshSegments[0] === 'dm';
    const isAnonymousMeshWritePath =
      isMesh &&
      !isSensitiveMeshPath &&
      ['POST', 'PUT', 'DELETE'].includes(req.method.toUpperCase()) &&
      (meshSegments.join('/') === 'vote' ||
        meshSegments.join('/') === 'report' ||
        meshSegments.join('/') === 'gate/create' ||
        (meshSegments[0] === 'gate' && meshSegments[2] === 'message') ||
        meshSegments.join('/') === 'oracle/predict' ||
        meshSegments.join('/') === 'oracle/resolve' ||
        meshSegments.join('/') === 'oracle/stake' ||
        meshSegments.join('/') === 'oracle/resolve-stakes');
    const backendUrl = process.env.BACKEND_URL ?? 'http://127.0.0.1:8000';
    let targetBase = backendUrl;

    if (isMesh) {
      const envEnabled = (process.env.WORMHOLE_ENABLED || '').toLowerCase();
      let wormholeEnabled = ['1', 'true', 'yes'].includes(envEnabled);
      let privacyProfile = (process.env.WORMHOLE_PRIVACY_PROFILE || '').toLowerCase();
      let anonymousMode = ['1', 'true', 'yes'].includes(
        (process.env.WORMHOLE_ANONYMOUS_MODE || '').toLowerCase(),
      );
      let wormholeReady = false;
      let effectiveTransport = '';

      if (!wormholeEnabled || !privacyProfile || !anonymousMode) {
        try {
          const cwd = process.cwd();
          const repoRoot = cwd.endsWith(path.sep + 'frontend') ? path.resolve(cwd, '..') : cwd;
          const wormholeFile = path.join(repoRoot, 'backend', 'data', 'wormhole.json');
          if (fs.existsSync(wormholeFile)) {
            const raw = fs.readFileSync(wormholeFile, 'utf8');
            const data = JSON.parse(raw);
            if (!wormholeEnabled) {
              wormholeEnabled = Boolean(data && data.enabled);
            }
            privacyProfile = privacyProfile || String(data?.privacy_profile || '').toLowerCase();
            if (!anonymousMode) {
              anonymousMode = Boolean(data?.anonymous_mode);
            }
          }
          const wormholeStatusFile = path.join(repoRoot, 'backend', 'data', 'wormhole_status.json');
          if (fs.existsSync(wormholeStatusFile)) {
            const raw = fs.readFileSync(wormholeStatusFile, 'utf8');
            const data = JSON.parse(raw);
            wormholeReady = Boolean(data?.running) && Boolean(data?.ready);
            effectiveTransport = String(data?.transport_active || data?.transport || '').toLowerCase();
          }
        } catch {
          wormholeEnabled = false;
        }
      }

      if (privacyProfile === 'high' && !wormholeEnabled && isSensitiveMeshPath) {
        return new NextResponse(
          JSON.stringify({
            ok: false,
            detail: 'High privacy requires Wormhole. Enable it in Settings and restart.',
          }),
          { status: 428, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (wormholeEnabled && isSensitiveMeshPath) {
        if (!wormholeReady) {
          return new NextResponse(
            JSON.stringify({
              ok: false,
              detail: 'Wormhole is enabled but not connected yet. Start Wormhole to use secure DM features.',
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } },
          );
        }
        targetBase = process.env.WORMHOLE_URL ?? 'http://127.0.0.1:8787';
      }

      if (anonymousMode && isAnonymousMeshWritePath) {
        if (!wormholeEnabled) {
          return new NextResponse(
            JSON.stringify({
              ok: false,
              detail: 'Anonymous mode requires Wormhole to be enabled before public posting.',
            }),
            { status: 428, headers: { 'Content-Type': 'application/json' } },
          );
        }
        const hiddenReady = wormholeReady && ['tor', 'i2p', 'mixnet'].includes(effectiveTransport);
        if (!hiddenReady) {
          return new NextResponse(
            JSON.stringify({
              ok: false,
              detail: 'Anonymous mode requires Wormhole hidden transport (Tor/I2P/Mixnet) to be ready.',
            }),
            { status: 428, headers: { 'Content-Type': 'application/json' } },
          );
        }
        targetBase = process.env.WORMHOLE_URL ?? 'http://127.0.0.1:8787';
      }
    }

    const targetUrl = new URL(`/api/${pathSegments.join('/')}`, targetBase);
    targetUrl.search = req.nextUrl.search;

    const forwardHeaders = new Headers();
    req.headers.forEach((value, key) => {
      if (!STRIP_REQUEST.has(key.toLowerCase())) {
        forwardHeaders.set(key, value);
      }
    });
    const cookieToken = req.cookies.get(ADMIN_COOKIE)?.value || '';
    const authenticatedKey = resolveAdminSessionToken(cookieToken) || verifyPresentedAdminKey(req.headers.get('x-admin-key') || '');
    if (authenticatedKey && (isSensitiveProxyPath(pathSegments) || isSensitiveMeshPath)) {
      forwardHeaders.set('X-Admin-Key', authenticatedKey);
    }
    const clientToken = hostIsOperatorReachable(req) ? operatorClientToken() : '';
    if (clientToken) forwardHeaders.set('X-SB-Operator-Client', clientToken);

    const isBodyless = req.method === 'GET' || req.method === 'HEAD';
    let upstream: Response | null = null;
    const requestInit: RequestInit & { duplex?: 'half' } = {
      method: req.method,
      headers: forwardHeaders,
      cache: 'no-store',
      redirect: 'manual',
    };
    if (!isBodyless) {
      const peerPath = pathSegments.join('/').replace(/\/+$/, '');
      const limit = ['mesh/infonet/peer-push', 'mesh/gate/peer-push'].includes(peerPath)
        ? 512 * 1024
        : ['mesh/infonet/peer-announce', 'mesh/dm/replicate'].includes(peerPath)
          ? 64 * 1024
          : 8 * 1024 * 1024;
      const body = await readRequestBody(req, limit);
      if (body.length > 0) {
        requestInit.body = body;
      }
    }
    const downUntil = upstreamDownUntil.get(targetBase) || 0;
    if (Date.now() < downUntil) {
      return new NextResponse(
        JSON.stringify({ error: 'Backend unavailable', retry_after_s: Math.ceil((downUntil - Date.now()) / 1000) }),
        {
          status: 502,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': String(Math.ceil((downUntil - Date.now()) / 1000) || 1),
            'X-Proxy-Error': 'upstream_circuit_open',
          },
        },
      );
    }

    const maxAttempts = isBodyless ? 18 : 1;
    let fetchError: unknown = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        upstream = await fetch(targetUrl.toString(), requestInit);
        fetchError = null;
        upstreamDownUntil.delete(targetBase);
        break;
      } catch (error) {
        fetchError = error;
        if (attempt >= maxAttempts) {
          upstreamDownUntil.set(targetBase, Date.now() + UPSTREAM_RETRY_MS);
          const lastLog = upstreamLastLog.get(targetBase) || 0;
          if (Date.now() - lastLog > UPSTREAM_RETRY_MS) {
            upstreamLastLog.set(targetBase, Date.now());
            console.error('api proxy upstream fetch failed', {
              method: req.method,
              target: targetUrl.toString(),
              error,
            });
          }
        }
        if (attempt >= maxAttempts) break;
        await sleep(250);
      }
    }
    if (!upstream) {
      const retryAfter = Math.ceil((upstreamDownUntil.get(targetBase) || Date.now()) - Date.now()) || 1;
      return new NextResponse(JSON.stringify({ error: 'Backend unavailable', retry_after_s: retryAfter }), {
        status: 502,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': String(retryAfter),
          'X-Proxy-Error': fetchError instanceof Error ? fetchError.name : 'fetch_failed',
        },
      });
    }

    const responseHeaders = new Headers();
    upstream.headers.forEach((value, key) => {
      if (!STRIP_RESPONSE.has(key.toLowerCase())) {
        responseHeaders.set(key, value);
      }
    });
    if (isSensitiveProxyPath(pathSegments) || isSensitiveMeshPath) {
      Object.entries(NO_STORE_PROXY_HEADERS).forEach(([key, value]) => {
        responseHeaders.set(key, value);
      });
    }

    if (upstream.status === 304) {
      return new NextResponse(null, { status: 304, headers: responseHeaders });
    }

    // Stream the upstream body directly instead of buffering the full response.
    // This reduces TTFB and memory pressure for large payloads (flights, ships).
    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (error) {
    if (error instanceof RequestBodyTooLarge) {
      return NextResponse.json({ detail: error.message }, {
        status: 413,
        headers: NO_STORE_PROXY_HEADERS,
      });
    }
    console.error('api proxy unexpected error', {
      pathSegments,
      method: req.method,
      error,
    });
    return new NextResponse(
      JSON.stringify({
        error: 'Proxy failed',
        detail: error instanceof Error ? error.message : 'unknown_error',
      }),
      {
        status: 500,
        headers: {
          'Content-Type': 'application/json',
          ...NO_STORE_PROXY_HEADERS,
        },
      },
    );
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await params).path);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await params).path);
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await params).path);
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  return proxy(req, (await params).path);
}
