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
export function vivaRoute<I = undefined, O = unknown>(opts: {
  input?: z.ZodType<I>;
  status?: number;
  post?: boolean;
  run: (a: Args<I>) => Promise<Result<O>>;
}) {
  return (request: Request, ctx: { params: Promise<Params> }) =>
    guard(request, async (correlationId) => {
      const c = getContainer();
      const user = requireUser(await c.identity.getSessionUser(request.headers));
      if (!user.ok) return toProblem(user.error, correlationId);
      if (!limiter(user.value.id))
        return toProblem(new DomainError('rate_limited', 'Too many requests'), correlationId);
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
        ? c.idempotent(scopedKey(request), user.value.id, () => handle(request))
        : handle(request);
    });
}
