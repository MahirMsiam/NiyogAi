import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';

export const POST = vivaRoute({
  input: z.object({ expectedVersion: z.number().int() }),
  post: true,
  run: ({ c, user, params, input }) =>
    c.onboarding.offers.approve(user, { offerId: params.id!, expectedVersion: input.expectedVersion }),
});
