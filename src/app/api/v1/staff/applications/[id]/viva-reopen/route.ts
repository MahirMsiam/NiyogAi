import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';

export const POST = vivaRoute({
  input: z.object({ reason: z.string().max(2000) }),
  post: true,
  run: ({ c, user, params, input }) =>
    c.scheduling.outcome.reopen(user, { applicationId: params.id!, reason: input.reason }),
});
