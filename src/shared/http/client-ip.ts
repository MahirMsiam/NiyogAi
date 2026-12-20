/**
 * The address `src/proxy.ts` wrote to x-forwarded-for, or null when it is missing or implausible. It is the real
 * client only when TRUSTED_PROXY_HOPS matches the deployment; treat it as evidence, not identity.
 */
export function clientIp(request: Request): string | null {
  const v = request.headers.get('x-forwarded-for')?.trim();
  return v && v.length <= 45 && /^[0-9a-fA-F.:]+$/.test(v) ? v : null;
}
