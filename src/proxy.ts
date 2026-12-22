import { NextResponse, type NextRequest } from 'next/server';
import { config as appConfig } from '@/shared/config/config';
import { buildCsp, isForbiddenCrossOrigin, securityHeaders } from '@/shared/http/security-headers';
import { createRateLimiter } from '@/shared/http/rate-limit';

let authLimiter: ReturnType<typeof createRateLimiter> | undefined;

const problem = (status: number, code: string, detail: string, correlationId: string) =>
  new NextResponse(
    JSON.stringify({ type: 'about:blank', title: code, status, code, detail, correlationId }),
    {
      status,
      headers: { 'content-type': 'application/problem+json' },
    },
  );

export function proxy(request: NextRequest) {
  const cfg = appConfig();
  const dev = cfg.APP_ENV === 'dev' || cfg.APP_ENV === 'test';
  const requestId = request.headers.get('x-request-id') || crypto.randomUUID();

  if (
    isForbiddenCrossOrigin(
      request.method,
      request.nextUrl.pathname,
      request.headers.get('origin'),
      cfg.APP_URL,
    )
  ) {
    return withHeaders(
      problem(403, 'forbidden', 'Cross-origin request refused', requestId),
      buildCsp('none', dev),
      dev,
      requestId,
    );
  }

  // Our own proxies append the entries at the end of x-forwarded-for; the client controls the rest.
  // TRUSTED_PROXY_HOPS says how many there are (required outside dev and test). A request without the entry
  // did not come through our proxies, so all of those share one 'unknown' limit on purpose (fail closed).
  const ip =
    request.headers
      .get('x-forwarded-for')
      ?.split(',')
      .at(-(cfg.TRUSTED_PROXY_HOPS ?? 1))
      ?.trim() || 'unknown';

  if (request.nextUrl.pathname.startsWith('/api/auth/')) {
    authLimiter ??= createRateLimiter({ limit: cfg.AUTH_RATE_LIMIT_PER_MIN, windowMs: 60_000 });
    if (!authLimiter(ip)) {
      return withHeaders(
        problem(429, 'rate_limited', 'Too many requests', requestId),
        buildCsp('none', dev),
        dev,
        requestId,
      );
    }
  }

  // Pages live under /bn or /en; anything else (except API and assets) gets the default locale.
  const { pathname, search } = request.nextUrl;
  if (!pathname.startsWith('/api/') && !/^\/(bn|en)(\/|$)/.test(pathname)) {
    const target = pathname === '/' ? '/bn/jobs' : `/bn${pathname}`;
    return withHeaders(
      NextResponse.redirect(new URL(target + search, request.url)),
      buildCsp('none', dev),
      dev,
      requestId,
    );
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = buildCsp(nonce, dev);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-forwarded-for', ip); // Better Auth rate-limits on this header too
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('x-request-id', requestId);
  requestHeaders.set('content-security-policy', csp);
  return withHeaders(NextResponse.next({ request: { headers: requestHeaders } }), csp, dev, requestId);
}

function withHeaders(res: NextResponse, csp: string, dev: boolean, requestId: string): NextResponse {
  res.headers.set('content-security-policy', csp);
  res.headers.set('x-request-id', requestId);
  for (const [k, v] of Object.entries(securityHeaders(dev))) res.headers.set(k, v);
  return res;
}

export const config = {
  // Skip Next internals and files with an extension (static assets); everything else gets headers.
  // API routes are listed separately so a path like /api/x.pdf cannot skip the origin check.
  matcher: [
    { source: '/((?!_next/static|_next/image|favicon.ico|.*\\.[a-z0-9]+$).*)' },
    { source: '/api/:path*' },
  ],
};
