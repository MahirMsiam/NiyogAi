import { z } from 'zod';
import { scopedKey } from '@/shared/http/idempotency';
import { getContainer } from '@/container';
import { requireUser } from '@/modules/identity';
import { guard, route } from '@/shared/http/handler';
import { toProblem } from '@/shared/http/problem';
import { createRateLimiter } from '@/shared/http/rate-limit';
import { DomainError, ok } from '@/shared/kernel';

const limiter = createRateLimiter({ limit: 30, windowMs: 60_000 });
const body = z.object({
  agree: z.boolean(),
  reason: z.string().max(2000),
  reinstate: z.boolean().optional(),
});

export function POST(request: Request, ctx: RouteContext<'/api/v1/staff/audit-samples/[id]/review'>) {
  return guard(request, async (correlationId) => {
    const c = getContainer();
    const user = requireUser(await c.identity.getSessionUser(request.headers));
    if (!user.ok) return toProblem(user.error, correlationId);
    if (!limiter(user.value.id))
      return toProblem(new DomainError('rate_limited', 'Too many requests'), correlationId);
    const { id } = await ctx.params;
    const review = route({
      input: body,
      status: 200,
      handler: async (input) => {
        const r = await c.auditSampling.review(user.value, id, input);
        return r.ok ? ok({ reviewed: true }) : r;
      },
    });
    return c.idempotent(scopedKey(request, user.value), user.value.id, () => review(request));
  });
}
