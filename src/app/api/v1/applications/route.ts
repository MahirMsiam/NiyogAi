import { getContainer } from '@/container';
import { scopedKey } from '@/shared/http/idempotency';
import { requireRole, requireUser } from '@/modules/identity';
import { MAX_CV_BYTES } from '@/modules/pipeline';
import { guard, route } from '@/shared/http/handler';
import { toProblem } from '@/shared/http/problem';
import { createRateLimiter } from '@/shared/http/rate-limit';
import { readUpload } from '@/shared/http/upload';
import { DomainError, err, ok } from '@/shared/kernel';

const limiter = createRateLimiter({ limit: 10, windowMs: 60_000 });

async function candidate(request: Request) {
  const user = requireUser(await getContainer().identity.getSessionUser(request.headers));
  return user.ok ? requireRole(user.value, ['candidate']) : user;
}

export function POST(request: Request) {
  return guard(request, async (correlationId) => {
    const c = getContainer();
    const user = await candidate(request);
    if (!user.ok) return toProblem(user.error, correlationId);
    if (!limiter(user.value.id))
      return toProblem(new DomainError('rate_limited', 'Too many requests'), correlationId);
    const submit = route({
      status: (v: { created: boolean }) => (v.created ? 201 : 200),
      handler: async () => {
        const upload = await readUpload(request, 'cv', MAX_CV_BYTES);
        if (!upload.ok) return upload;
        const { form, file } = upload.value;
        let fields: unknown;
        try {
          fields = JSON.parse(String(form.get('form')));
        } catch {
          return err(new DomainError('validation_failed', 'The "form" field must be JSON'));
        }
        return c.pipeline.apply({
          user: user.value,
          jobSlug: String(form.get('jobSlug')),
          form: fields,
          cv: file,
          now: c.clock.now(),
        });
      },
    });
    return c.idempotent(scopedKey(request, user.value), user.value.id, () => submit(request));
  });
}

export const GET = route({
  handler: async (_, { request }) => {
    const user = await candidate(request);
    if (!user.ok) return user;
    // A candidate has few applications, so there is only ever one page.
    const data = await getContainer().pipeline.getApplicationsForUser(user.value.id);
    return ok({ data, nextCursor: null });
  },
});
