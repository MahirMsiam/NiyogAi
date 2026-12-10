import type { DomainError, ErrorCode } from '@/shared/kernel';

const STATUS: Record<ErrorCode, number> = {
  validation_failed: 400,
  unauthenticated: 401,
  forbidden: 403,
  human_decision_required: 403,
  not_found: 404,
  conflict_version: 409,
  conflict: 409,
  rate_limited: 429,
  quota_deferred: 202,
};

type ProblemBody = {
  type: 'about:blank';
  title: string;
  status: number;
  detail?: string;
  code: ErrorCode | 'internal';
  correlationId: string;
  errors?: { path: string; message: string }[];
  /** Machine-readable cause for a refusal, e.g. mfa_required, so clients can route to the second step. */
  reason?: string;
};

export const problemResponse = (body: ProblemBody): Response =>
  new Response(JSON.stringify(body), {
    status: body.status,
    headers: { 'content-type': 'application/problem+json' },
  });

export function toProblem(error: DomainError, correlationId: string): Response {
  const status = STATUS[error.code];
  const errors = Array.isArray(error.details?.errors)
    ? (error.details.errors as { path: string; message: string }[])
    : undefined;
  return problemResponse({
    type: 'about:blank',
    title: error.code,
    status,
    detail: error.message,
    code: error.code,
    correlationId,
    ...(errors ? { errors } : {}),
    ...(typeof error.details?.reason === 'string' ? { reason: error.details.reason } : {}),
  });
}
