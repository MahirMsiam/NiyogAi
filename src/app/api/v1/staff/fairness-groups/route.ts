import { vivaRoute } from '@/app/api/v1/viva-route';
import { groupInput } from '@/modules/trust';

export const POST = vivaRoute({
  input: groupInput,
  post: true,
  run: ({ c, user, input }) => c.groups.set(user, input),
});
