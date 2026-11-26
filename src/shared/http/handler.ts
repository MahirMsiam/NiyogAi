import type { ZodType } from 'zod';
import { DomainError, newId, type Result } from '@/shared/kernel';
import { logger } from '@/shared/observability/logger';
import { runWithContext } from '@/shared/observability/request-context';
import { problemResponse, toProblem } from './problem';

export type RequestCtx = { request: Request; correlationId: string };

type RouteOptions<I, O> = {
  input?: ZodType<I>;
  status?: number;
  handler: (input: I, ctx: RequestCtx) => Promise<Result<O>>;
};

/** Wraps a route handler: parse JSON input with Zod, run in request context, map Result to HTTP. */
export function route<I = undefined, O = unknown>(opts: RouteOptions<I, O>) {
  return async (request: Request): Promise<Response> => {
    const correlationId = request.headers.get('x-request-id') ?? newId();
    return runWithContext({ correlationId }, async () => {
      try {
        let input = undefined as I;
        if (opts.input) {
          const raw: unknown = await request.json().catch(() => undefined);
          const parsed = opts.input.safeParse(raw);
          if (!parsed.success) {
            const errors = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
            return toProblem(
              new DomainError('validation_failed', 'Invalid request', { errors }),
              correlationId,
            );
          }
          input = parsed.data;
        }
        const result = await opts.handler(input, { request, correlationId });
        if (!result.ok) return toProblem(result.error, correlationId);
        return Response.json(result.value, { status: opts.status ?? 200 });
      } catch (e) {
        logger.error({ err: e }, 'unhandled route error');
        return problemResponse({
          type: 'about:blank',
          title: 'internal',
          status: 500,
          code: 'internal',
          correlationId,
        });
      }
    });
  };
}
