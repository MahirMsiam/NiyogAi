import type { z } from 'zod';
import { getContainer, type Container } from '@/container';
import { requireUser, type SessionUser } from '@/modules/identity';
import { guard, route } from '@/shared/http/handler';
import { scopedKey } from '@/shared/http/idempotency';
import { toProblem } from '@/shared/http/problem';
import { createRateLimiter } from '@/shared/http/rate-limit';
import { DomainError, ok, type Result } from '@/shared/kernel';

const limiter = createRateLimiter({ limit: 60, windowMs: 60_000 });

type Params = Record<string, string>;
type Args<I> = { c: Container; user: SessionUser; params: Params; input: I; request: Request };

/**
 * Session, rate limit, Zod shape, one service call. Roles, ownership and every business rule live in the
 * service, which answers 403/404/409. `post: true` (POST and DELETE) replays by Idempotency-Key; GET leaves it off.
 */
/** Session and rate limit, the first two steps of every route here. */
function signedIn(c: Container, headers: Headers, correlationId: string) {
  return c.identity.getSessionUser(headers).then((u) => {
    const user = requireUser(u);
    if (!user.ok) return { problem: toProblem(user.error, correlationId) };
    if (!limiter(user.value.id))
      return { problem: toProblem(new DomainError('rate_limited', 'Too many requests'), correlationId) };
    return { user: user.value };
  });
}

export function vivaRoute<I = undefined, O = unknown>(opts: {
  input?: z.ZodType<I>;
  status?: number;
  post?: boolean;
  run: (a: Args<I>) => Promise<Result<O>>;
}) {
  return (request: Request, ctx: { params: Promise<Params> }) =>
    guard(request, async (correlationId) => {
      const c = getContainer();
      const session = await signedIn(c, request.headers, correlationId);
      if (!session.user) return session.problem;
      const user = { value: session.user };
      const params = await ctx.params;
      const handle = route({
        input: opts.input,
        status: opts.status ?? 200,
        // Response.json(undefined) throws, so a service that returns nothing answers with {}.
        handler: async (input) => {
          const r = await opts.run({ c, user: user.value, params, input, request });
          return r.ok ? ok(r.value ?? {}) : r;
        },
      });
      return opts.post
        ? c.idempotent(scopedKey(request, user.value), user.value.id, () => handle(request))
        : handle(request);
    });
}

/** A file download: the service answers the bytes, which are sent as an attachment and never cached. */
export function vivaFileRoute(
  run: (a: {
    c: Container;
    user: SessionUser;
    params: Params;
  }) => Promise<Result<{ bytes: Uint8Array; mime: string }>>,
) {
  return (request: Request, ctx: { params: Promise<Params> }) =>
    guard(request, async (correlationId) => {
      const c = getContainer();
      const session = await signedIn(c, request.headers, correlationId);
      if (!session.user) return session.problem;
      const r = await run({ c, user: session.user, params: await ctx.params });
      if (!r.ok) return toProblem(r.error, correlationId);
      const ext =
        { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }[r.value.mime] ?? 'bin';
      return new Response(new Uint8Array(r.value.bytes), {
        headers: {
          'content-type': r.value.mime,
          'content-disposition': `attachment; filename="document.${ext}"`,
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    });
}
