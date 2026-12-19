import { getContainer } from '@/container';
import { requireUser } from '@/modules/identity';
import { route } from '@/shared/http/handler';

export async function GET(request: Request, ctx: RouteContext<'/api/v1/feedback/[applicationId]'>) {
  const { applicationId } = await ctx.params;
  return route({
    handler: async () => {
      const c = getContainer();
      const user = requireUser(await c.identity.getSessionUser(request.headers));
      if (!user.ok) return user;
      // not_found for someone else's application too, so IDs reveal nothing.
      return c.feedback.getForUser(user.value.id, applicationId);
    },
  })(request);
}
