import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';

export const DELETE = vivaRoute({
  post: true,
  input: z.object({ newChairId: z.string().max(64).optional() }).optional(),
  run: ({ c, user, params, input }) =>
    c.scheduling.slots.removeMember(user, {
      slotId: params.id!,
      memberId: params.memberId!,
      newChairId: input?.newChairId,
    }),
});
