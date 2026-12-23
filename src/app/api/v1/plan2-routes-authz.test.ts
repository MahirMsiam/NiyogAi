import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { accommodationsService } from '@/modules/evaluation/assessment/application/accommodations';
import { assessmentAudioService } from '@/modules/evaluation/assessment/application/audio';
import { feedbackService } from '@/modules/evaluation/feedback/application/feedback';
import { createAuditSampling } from '@/modules/pipeline/application/audit-sampling';
import { reviewRequestService } from '@/modules/pipeline/application/review-requests';
import { createPauses } from '@/modules/trust/application/pauses';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';

import { GET as getAccommodation, POST as postAccommodation } from './applications/[id]/accommodations/route';
import { PUT as putAudio } from './applications/[id]/assessment/stages/3/responses/[qid]/audio/route';
import { POST as postReview } from './applications/[id]/review-requests/route';
import { GET as getFeedback } from './feedback/[applicationId]/route';
import { POST as decideAccommodation } from './staff/accommodations/[id]/route';
import { POST as reviewSample } from './staff/audit-samples/[id]/review/route';
import { POST as liftPause } from './staff/jobs/[id]/pauses/[pauseId]/lift/route';
import { GET as listPauses } from './staff/jobs/[id]/pauses/route';
import { POST as decideReview } from './staff/review-requests/[id]/decision/route';
import { GET as listReviews } from './staff/review-requests/route';

const ME = '00000000-0000-4000-8000-0000000000c1';
const OTHER = '00000000-0000-4000-8000-0000000000c2';
const ID = '00000000-0000-4000-8000-0000000000a9';
let session: SessionUser | null;
const user = (role: string, id = ME, mfaVerified = true) =>
  ({ id, role, mfaVerified, accessLevel: 1 }) as unknown as SessionUser;

// Any database touch fails the test: a denied request must be refused before storage is read.
const noDb = new Proxy(
  {},
  {
    get: () => {
      throw new Error('database touched');
    },
  },
) as never;
const deps = {
  db: noDb,
  clock: { now: () => new Date(0) },
  audit: noDb,
  publisher: noDb,
  // Application belongs to ME.
  pipeline: { getForAssessment: async () => ({ userId: ME }), lockStatus: noDb },
  files: noDb,
  stt: noDb,
} as never;
const pauses = createPauses(deps);
let replays = 0;
const container = {
  identity: { getSessionUser: async () => session },
  // P2-09: a route reaches the replay store only with a session, and only under that session's user id.
  idempotent: (_k: string | null, userId: string, fn: () => Promise<Response>) => {
    replays++;
    if (userId !== session?.id) throw new Error('replay store reached for another user');
    return fn();
  },
  pauses,
  auditSampling: createAuditSampling(deps),
  reviewRequests: reviewRequestService(deps),
  accommodations: accommodationsService(deps),
  assessment: { putAudio: assessmentAudioService(deps).putAudio },
  feedback: { getForUser: feedbackService(deps).getForUser },
} as unknown as Container;
(globalThis as unknown as { __niyogContainer: Container }).__niyogContainer = container;
afterAll(() => {
  delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
});
beforeEach(() => {
  session = null;
});

const base = 'http://localhost:3000/api/v1';
const json = (method: string, b: unknown) => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(b),
});
const p = (o: Record<string, string>) => ({ params: Promise.resolve(o) }) as never;
const audio = () => {
  const fd = new FormData();
  fd.append('audio', new Blob([new Uint8Array([1, 2, 3])]), 'a.webm');
  return { method: 'PUT', body: fd, headers: { 'content-length': '200' } };
};

const candidateRoutes: [string, () => Promise<Response>][] = [
  [
    'accommodation request',
    () => postAccommodation(new Request(`${base}/x`, json('POST', { note: 'n' })), p({ id: ID })),
  ],
  ['accommodation status', () => getAccommodation(new Request(`${base}/x`), p({ id: ID }))],
  ['audio upload', () => putAudio(new Request(`${base}/x`, audio()), p({ id: ID, qid: 'q' }))],
  ['feedback', () => getFeedback(new Request(`${base}/x`), p({ applicationId: ID }))],
  [
    'review request',
    () => postReview(new Request(`${base}/x`, json('POST', { message: 'm' })), p({ id: ID })),
  ],
];
const staffRoutes: [string, () => Promise<Response>][] = [
  [
    'accommodation decide',
    () =>
      decideAccommodation(
        new Request(`${base}/x`, json('POST', { approve: true, reason: 'ok' })),
        p({ id: ID }),
      ),
  ],
  [
    'audit review',
    () => reviewSample(new Request(`${base}/x`, json('POST', { agree: true, reason: 'ok' })), p({ id: ID })),
  ],
  [
    'pause lift',
    () =>
      liftPause(
        new Request(`${base}/x`, json('POST', { reason: 'long enough reason' })),
        p({ id: ID, pauseId: ID }),
      ),
  ],
  ['pause list', () => listPauses(new Request(`${base}/x`), p({ id: ID }))],
  [
    'review decision',
    () =>
      decideReview(
        new Request(`${base}/x`, json('POST', { outcome: 'uphold', reason: 'ok' })),
        p({ id: ID }),
      ),
  ],
  ['review list', () => listReviews(new Request(`${base}/x`))],
];

describe('Plan 2 routes: authentication and role', () => {
  it.each([...candidateRoutes, ...staffRoutes])('%s: no session -> 401', async (_n, call) => {
    expect((await call()).status).toBe(401);
  });

  // Ownership is checked by the service from the application row, so another candidate and staff both get 404.
  it.each(candidateRoutes.filter(([n]) => n !== 'review request'))(
    '%s: not the owner -> 404',
    async (_n, call) => {
      for (const u of [user('candidate', OTHER), user('hr_admin', OTHER)]) {
        session = u;
        expect((await call()).status).toBe(404);
      }
    },
  );

  it.each(staffRoutes)('%s: candidate, or staff without a second factor -> 403', async (_n, call) => {
    for (const u of [user('candidate'), user('hr_admin', ME, false)]) {
      session = u;
      expect((await call()).status).toBe(403);
    }
  });

  it('pause lift is hr_admin only: a recruiter gets 403', async () => {
    session = user('hr_recruiter');
    expect((await staffRoutes[2]![1]()).status).toBe(403);
  });

  const review = (message: string) =>
    postReview(new Request(`${base}/x`, json('POST', { message })), p({ id: ID }));
  const emptyReview = () => review('');

  it('review request: a message over 2000 characters -> 400', async () => {
    session = user('candidate', '00000000-0000-4000-8000-0000000000c5');
    expect((await review('x'.repeat(2001))).status).toBe(400);
  });

  it('audio upload and review request go through the replay store', async () => {
    session = user('candidate', '00000000-0000-4000-8000-0000000000c5');
    for (const call of [candidateRoutes[2]![1], emptyReview]) {
      const before = replays;
      await call();
      expect(replays).toBe(before + 1);
    }
  });

  it.each<[string, number, number, () => Promise<Response>]>([
    ['accommodation request', 10, 404, candidateRoutes[0]![1]],
    ['audio upload', 20, 404, candidateRoutes[2]![1]],
    ['review request', 10, 400, emptyReview],
  ])('%s: over %i requests in a minute -> 429 for that user only', async (_n, limit, before, call) => {
    session = user('candidate', '00000000-0000-4000-8000-0000000000c3');
    for (let i = 0; i < limit; i++) expect((await call()).status).toBe(before);
    expect((await call()).status).toBe(429);
    session = user('candidate', '00000000-0000-4000-8000-0000000000c4');
    expect((await call()).status).toBe(before);
  });
});
// With a database: 'review request' ownership 404 in review-requests.int.test.ts, and replays with the real
// store in groups.int.test.ts, staff-routes.int.test.ts and assistant-routes.int.test.ts.
