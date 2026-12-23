import { z } from 'zod';
import { scopedKey } from '@/shared/http/idempotency';
import { getContainer } from '@/container';
import { requireUser } from '@/modules/identity';
import { guard, route } from '@/shared/http/handler';
import { toProblem } from '@/shared/http/problem';
import { createRateLimiter } from '@/shared/http/rate-limit';
import { DomainError, ok } from '@/shared/kernel';

const limiter = createRateLimiter({ limit: 10, windowMs: 60_000 });
const body = z.object({ reason: z.string().max(2000) });

export function POST(request: Request, ctx: RouteContext<'/api/v1/staff/jobs/[id]/pauses/[pauseId]/lift'>) {
  return guard(request, async (correlationId) => {
    const c = getContainer();
    const user = requireUser(await c.identity.getSessionUser(request.headers));
    if (!user.ok) return toProblem(user.error, correlationId);
    if (!limiter(user.value.id))
      return toProblem(new DomainError('rate_limited', 'Too many requests'), correlationId);
    const { id, pauseId } = await ctx.params;
    const lift = route({
      input: body,
      status: 200,
      handler: async (input) => {
        const r = await c.pauses.lift(user.value, pauseId, input.reason, id);
        return r.ok ? ok({ lifted: true }) : r;
      },
    });
    return c.idempotent(scopedKey(request, user.value), user.value.id, () => lift(request));
  });
}
