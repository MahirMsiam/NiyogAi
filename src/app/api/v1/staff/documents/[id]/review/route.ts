import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';

export const POST = vivaRoute({
  input: z.object({ action: z.string().max(20), reason: z.string().max(1000).optional() }),
  post: true,
  run: ({ c, user, params, input }) => c.onboarding.review.resolve(user, params.id!, input),
});
