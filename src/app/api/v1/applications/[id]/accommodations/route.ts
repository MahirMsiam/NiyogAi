import { z } from 'zod';
import { getContainer } from '@/container';
import { requireUser } from '@/modules/identity';
import { route } from '@/shared/http/handler';
import { createRateLimiter } from '@/shared/http/rate-limit';
import { DomainError, err, ok } from '@/shared/kernel';

const limiter = createRateLimiter({ limit: 10, windowMs: 60_000 });
const body = z.object({ note: z.string().max(1000) });

/** Ask for a written alternative to the voice stage. */
export async function POST(request: Request, ctx: RouteContext<'/api/v1/applications/[id]/accommodations'>) {
  const { id } = await ctx.params;
  return route({
    input: body,
    status: 201,
    handler: async ({ note }) => {
      const c = getContainer();
      const user = requireUser(await c.identity.getSessionUser(request.headers));
      if (!user.ok) return user;
      if (!limiter(user.value.id)) return err(new DomainError('rate_limited', 'Too many requests'));
      return c.accommodations.request(user.value, id, note);
    },
  })(request);
}

export async function GET(request: Request, ctx: RouteContext<'/api/v1/applications/[id]/accommodations'>) {
  const { id } = await ctx.params;
  return route({
    handler: async () => {
      const user = requireUser(await getContainer().identity.getSessionUser(request.headers));
      if (!user.ok) return user;
      const status = await getContainer().accommodations.statusFor(user.value, id);
      return status.ok ? ok({ status: status.value }) : status;
    },
  })(request);
}
