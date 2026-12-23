import { z } from 'zod';
import { scopedKey } from '@/shared/http/idempotency';
import { getContainer } from '@/container';
import { requireUser } from '@/modules/identity';
import { guard, route } from '@/shared/http/handler';
import { toProblem } from '@/shared/http/problem';
import { createRateLimiter } from '@/shared/http/rate-limit';
import { DomainError } from '@/shared/kernel';

const limiter = createRateLimiter({ limit: 10, windowMs: 60_000 });
const body = z.object({ message: z.string().max(2000) });

export function POST(request: Request, ctx: RouteContext<'/api/v1/applications/[id]/review-requests'>) {
  return guard(request, async (correlationId) => {
    const c = getContainer();
    const user = requireUser(await c.identity.getSessionUser(request.headers));
    if (!user.ok) return toProblem(user.error, correlationId);
    if (!limiter(user.value.id))
      return toProblem(new DomainError('rate_limited', 'Too many requests'), correlationId);
    const { id } = await ctx.params;
    const create = route({
      input: body,
      status: 200,
      handler: (input) => c.reviewRequests.create(user.value, id, input.message),
    });
    return c.idempotent(scopedKey(request, user.value), user.value.id, () => create(request));
  });
}
