import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';

// Shape only; the 1-5 ratings and the recommendation are checked by the service.
const body = z.object({
  ratings: z.record(z.string(), z.unknown()),
  comment: z.string().max(2000),
  recommendation: z.string().max(20),
});

export const GET = vivaRoute({ run: ({ c, user, params }) => c.scheduling.scoring.read(user, params.id!) });

export const POST = vivaRoute({
  input: body,
  post: true,
  run: ({ c, user, params, input }) => c.scheduling.scoring.submit(user, { ...input, bookingId: params.id! }),
});
