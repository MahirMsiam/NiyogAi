import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';

export const POST = vivaRoute({
  input: z.object({ slotId: z.string().max(64) }),
  post: true,
  run: ({ c, user, params, input }) =>
    c.scheduling.bookings.reschedule(user, { bookingId: params.id!, slotId: input.slotId }),
});
