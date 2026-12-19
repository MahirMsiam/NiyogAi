import type { z } from 'zod';
import { getContainer } from '@/container';
import type { Assessment, Stage } from '@/modules/evaluation';
import { requireRole, requireUser } from '@/modules/identity';
import { route } from '@/shared/http/handler';
import { createRateLimiter } from '@/shared/http/rate-limit';
import { DomainError, err, type Result } from '@/shared/kernel';

// Autosave runs every 10 s, so this leaves room for several tabs and retries.
const limiter = createRateLimiter({ limit: 120, windowMs: 60_000 });

export type AssessmentCtx = { params: Promise<{ id: string; n?: string }> };

/**
 * Candidate-only assessment route: 401, 403 for staff, rate limit by user id, `n` outside 1-3 -> 400.
 * No business logic here; the service answers 404 for someone else's application.
 */
export function candidateRoute<I = undefined, O = unknown>(opts: {
  input?: z.ZodType<I>;
  run: (
    a: Assessment,
    ids: { userId: string; applicationId: string; stage: Stage },
    input: I,
  ) => Promise<Result<O>>;
}) {
  return async (request: Request, ctx: AssessmentCtx) => {
    const { id, n } = await ctx.params;
    return route({
      input: opts.input,
      handler: async (input: I) => {
        const c = getContainer();
        const user = requireUser(await c.identity.getSessionUser(request.headers));
        if (!user.ok) return user;
        const role = requireRole(user.value, ['candidate']);
        if (!role.ok) return role;
        if (!limiter(user.value.id)) return err(new DomainError('rate_limited', 'Too many requests'));
        const stage = n === undefined ? 0 : /^[123]$/.test(n) ? Number(n) : -1;
        if (stage < 0) return err(new DomainError('validation_failed', 'Stage must be 1, 2 or 3'));
        return opts.run(
          c.assessment,
          { userId: user.value.id, applicationId: id, stage: stage as Stage },
          input,
        );
      },
    })(request);
  };
}
