import { z } from 'zod';
import { getContainer } from '@/container';
import { requireUser } from '@/modules/identity';
import { route } from '@/shared/http/handler';
import { DomainError, err } from '@/shared/kernel';

const Query = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  jobId: z.uuid().optional(),
  cursor: z.string().max(200).optional(),
});

export const GET = route({
  handler: async (_, { request }) => {
    const c = getContainer();
    const user = requireUser(await c.identity.getSessionUser(request.headers));
    if (!user.ok) return user;
    const q = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!q.success)
      return err(
        new DomainError('validation_failed', 'Invalid query', {
          errors: q.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        }),
      );
    return c.staffQueue.listReviewQueue(user.value, q.data);
  },
});
