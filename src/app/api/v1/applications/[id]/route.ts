import { getContainer } from '@/container';
import { requireUser } from '@/modules/identity';
import { route } from '@/shared/http/handler';
import { DomainError, err, ok } from '@/shared/kernel';

export async function GET(request: Request, ctx: RouteContext<'/api/v1/applications/[id]'>) {
  const { id } = await ctx.params;
  return route({
    handler: async () => {
      const c = getContainer();
      const user = requireUser(await c.identity.getSessionUser(request.headers));
      if (!user.ok) return user;
      const application = await c.pipeline.getApplicationForUser(user.value.id, id);
      // 404 for someone else's application too, so IDs reveal nothing.
      return application ? ok(application) : err(new DomainError('not_found', 'Application not found'));
    },
  })(request);
}
