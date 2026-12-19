import type { ZodType } from 'zod';
import { DomainError, newId, type Result } from '@/shared/kernel';
import { logger } from '@/shared/observability/logger';
import { runWithContext } from '@/shared/observability/request-context';
import { problemResponse, toProblem } from './problem';

export type RequestCtx = { request: Request; correlationId: string };

type RouteOptions<I, O> = {
  input?: ZodType<I>;
  status?: number | ((value: O) => number);
  handler: (input: I, ctx: RequestCtx) => Promise<Result<O>>;
};

/** Runs `fn` in the request context and turns anything thrown into an opaque 500 problem. */
export function guard(request: Request, fn: (correlationId: string) => Promise<Response>): Promise<Response> {
  const correlationId = request.headers.get('x-request-id') ?? newId();
  return runWithContext({ correlationId }, async () => {
    try {
      return await fn(correlationId);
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
}

const MAX_JSON_BYTES = 65_536;

/** Parses a JSON body, counting bytes as they stream so a chunked body cannot be buffered whole. */
async function readJson(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_JSON_BYTES || !request.body) return undefined;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true as const, value: undefined }));
    if (done || !value) break;
    size += value.byteLength;
    if (size > MAX_JSON_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

/** Wraps a route handler: parse JSON input with Zod, run in request context, map Result to HTTP. */
export function route<I = undefined, O = unknown>(opts: RouteOptions<I, O>) {
  return (request: Request): Promise<Response> =>
    guard(request, async (correlationId) => {
      let input = undefined as I;
      if (opts.input) {
        const raw = await readJson(request);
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
      const status = typeof opts.status === 'function' ? opts.status(result.value) : (opts.status ?? 200);
      return Response.json(result.value, { status });
    });
}
