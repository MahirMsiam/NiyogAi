import { getContainer } from '@/container';
import { scopedKey } from '@/shared/http/idempotency';
import { MAX_AUDIO_BYTES } from '@/modules/evaluation';
import { requireUser } from '@/modules/identity';
import { guard, route } from '@/shared/http/handler';
import { toProblem } from '@/shared/http/problem';
import { createRateLimiter } from '@/shared/http/rate-limit';
import { readUpload } from '@/shared/http/upload';
import { DomainError, err, ok } from '@/shared/kernel';

const limiter = createRateLimiter({ limit: 20, windowMs: 60_000 });

export function PUT(
  request: Request,
  ctx: RouteContext<'/api/v1/applications/[id]/assessment/stages/3/responses/[qid]/audio'>,
) {
  return guard(request, async (correlationId) => {
    const c = getContainer();
    const user = requireUser(await c.identity.getSessionUser(request.headers));
    if (!user.ok) return toProblem(user.error, correlationId);
    if (!limiter(user.value.id))
      return toProblem(new DomainError('rate_limited', 'Too many requests'), correlationId);
    const { id, qid } = await ctx.params;
    const put = route({
      handler: async () => {
        const upload = await readUpload(request, 'audio', MAX_AUDIO_BYTES);
        if (!upload.ok) return upload;
        const r = await c.assessment.putAudio(user.value, id, qid, { bytes: upload.value.file.bytes });
        return r.ok ? ok(r.value) : err(r.error);
      },
    });
    // The same key replays the first answer instead of storing a second file.
    return c.idempotent(scopedKey(request, user.value), user.value.id, () => put(request));
  });
}
