import { z } from 'zod';
import { scopedKey } from '@/shared/http/idempotency';
import { getContainer } from '@/container';
import { requireUser } from '@/modules/identity';
import { guard, route } from '@/shared/http/handler';
import { toProblem } from '@/shared/http/problem';
import { createRateLimiter } from '@/shared/http/rate-limit';
import { DomainError } from '@/shared/kernel';

const limiter = createRateLimiter({ limit: 30, windowMs: 60_000 });
const body = z.object({
  outcome: z.enum(['advance', 'decline']),
  reason: z.string().max(2000),
  expectedVersion: z.number().int().positive(),
});

export function POST(request: Request, ctx: RouteContext<'/api/v1/staff/applications/[id]/decisions'>) {
  return guard(request, async (correlationId) => {
    const c = getContainer();
    const user = requireUser(await c.identity.getSessionUser(request.headers));
    if (!user.ok) return toProblem(user.error, correlationId);
    if (!limiter(user.value.id))
      return toProblem(new DomainError('rate_limited', 'Too many requests'), correlationId);
    const { id } = await ctx.params;
    const decide = route({
      input: body,
      status: 200,
      handler: (input) => c.staffQueue.decideReview(user.value, { applicationId: id, ...input }),
    });
    return c.idempotent(scopedKey(request, user.value), user.value.id, () => decide(request));
  });
}
