import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';

export const GET = vivaRoute({
  run: ({ c, user, params }) => c.onboarding.checkIns.getMine(user, params.id!),
});

/** The service checks the four answers, the notice tick, the owner and the state. */
export const POST = vivaRoute({
  input: z.object({ answers: z.array(z.unknown()).max(10), understood: z.boolean().optional() }),
  post: true,
  run: ({ c, user, params, input }) => c.onboarding.checkIns.answer(user, params.id!, input),
});
