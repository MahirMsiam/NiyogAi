/** Builds the strict CSP for one request; `dev` adds 'unsafe-eval' which React needs only in development. */
export function buildCsp(nonce: string, dev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'nonce-${nonce}'${dev ? " 'unsafe-inline'" : ''}`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}

export function securityHeaders(dev: boolean): Record<string, string> {
  return {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'microphone=(self), camera=(), geolocation=()',
    'x-frame-options': 'DENY',
    ...(dev ? {} : { 'strict-transport-security': 'max-age=63072000; includeSubDomains' }),
  };
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** CSRF defence alongside SameSite=Lax: mutating API calls must come from our own origin. */
export function isForbiddenCrossOrigin(
  method: string,
  pathname: string,
  origin: string | null,
  appUrl: string,
): boolean {
  if (!pathname.startsWith('/api/') || !MUTATING.has(method)) return false;
  if (!origin) return true;
  return origin !== new URL(appUrl).origin;
}
