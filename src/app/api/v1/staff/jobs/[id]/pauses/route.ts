import { getContainer } from '@/container';
import { requireUser } from '@/modules/identity';
import { route } from '@/shared/http/handler';

export function GET(request: Request, ctx: RouteContext<'/api/v1/staff/jobs/[id]/pauses'>) {
  return route({
    handler: async () => {
      const c = getContainer();
      const user = requireUser(await c.identity.getSessionUser(request.headers));
      if (!user.ok) return user;
      const { id } = await ctx.params;
      return c.pauses.list(user.value, { jobPostingId: id });
    },
  })(request);
}
