import { getContainer } from '@/container';
import { requireUser } from '@/modules/identity';
import { MAX_CV_BYTES } from '@/modules/pipeline';
import { route } from '@/shared/http/handler';
import { createRateLimiter } from '@/shared/http/rate-limit';
import { readUpload } from '@/shared/http/upload';
import { DomainError, err } from '@/shared/kernel';

const limiter = createRateLimiter({ limit: 10, windowMs: 60_000 });

export async function PUT(request: Request, ctx: RouteContext<'/api/v1/applications/[id]/cv'>) {
  const { id } = await ctx.params;
  return route({
    handler: async () => {
      const c = getContainer();
      const user = requireUser(await c.identity.getSessionUser(request.headers));
      if (!user.ok) return user;
      if (!limiter(user.value.id)) return err(new DomainError('rate_limited', 'Too many requests'));
      const upload = await readUpload(request, 'cv', MAX_CV_BYTES);
      if (!upload.ok) return upload;
      return c.pipeline.reuploadCv({ user: user.value, applicationId: id, cv: upload.value.file });
    },
  })(request);
}
