import { getContainer } from '@/container';
import { requireUser } from '@/modules/identity';
import { route } from '@/shared/http/handler';

export const GET = route({
  handler: async (_, { request }) => {
    const c = getContainer();
    const user = requireUser(await c.identity.getSessionUser(request.headers));
    if (!user.ok) return user;
    return c.reviewRequests.list(user.value);
  },
});
