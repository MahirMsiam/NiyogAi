import { vivaRoute } from '@/app/api/v1/viva-route';

export const DELETE = vivaRoute({
  post: true,
  run: ({ c, user, params }) => c.scheduling.slots.remove(user, params.id!),
});
