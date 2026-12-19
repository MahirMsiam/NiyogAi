import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';

const body = z.object({ applicationId: z.string().max(64), slotId: z.string().max(64) });

export const POST = vivaRoute({
  input: body,
  status: 201,
  post: true,
  run: ({ c, user, input }) => c.scheduling.bookings.book(user, input),
});
