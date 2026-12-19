import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTx } from '@/shared/db/client';
import { SYSTEM, type Actor } from '@/shared/kernel';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import {
  ADMIN,
  ADMIN2,
  CAND,
  CAND2,
  createWorld,
  HR,
  SYS,
  type World,
} from '../../../tests/helpers/onboarding';
import { offers } from './infrastructure/schema';

let t: TestDb;
let rt: JobsRuntime;
let x: World;

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  x = createWorld(t, rt);
  await rt.start({ worker: false });
}, 180_000);
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(() => x.reset());

const FUTURE = new Date('2026-12-27T12:00:00.000Z');
const PAST = new Date('2026-12-19T12:00:00.000Z');
const human = (id: string): Actor => ({ type: 'human', id });
const candidate = (id: string): Actor => ({ type: 'candidate', id });
const REASON = 'Revising the salary band';

async function insertOffer(applicationId: string, over: Partial<typeof offers.$inferInsert> = {}) {
  await t.db.insert(offers).values({
    applicationId,
    status: 'approved',
    salary: 30000,
    joiningDate: '2027-01-15',
    location: 'Dhaka',
    reportingManagerName: 'Karim',
    reportingManagerEmail: 'karim@example.test',
    draftedBy: HR.id,
    approvedBy: ADMIN.id,
    approvedAt: x.w.now,
    expiresAt: FUTURE,
    letterSha256: 'a'.repeat(64),
    ...over,
  });
}

type Case = {
  name: string;
  event: 'send_offer' | 'accept_offer' | 'decline_offer' | 'withdraw_offer';
  app: string;
  offer?: Partial<typeof offers.$inferInsert> | null;
  extra?: Partial<typeof offers.$inferInsert>[];
  actor: Actor;
  expected: 'ok' | string;
};
const ACCEPTED = {
  status: 'accepted',
  acceptName: 'Rahim Uddin',
  acceptedAt: new Date('2026-12-21T12:00:00Z'),
};
const WITHDRAWN = { status: 'withdrawn', closedBy: ADMIN.id, closedReason: REASON, closedAt: new Date() };

const cases: Case[] = [
  {
    name: 'send ok for system + approved',
    event: 'send_offer',
    app: 'selected',
    actor: SYSTEM,
    expected: 'ok',
  },
  {
    name: 'send refused for a human',
    event: 'send_offer',
    app: 'selected',
    actor: human(ADMIN.id),
    expected: 'wrong_actor',
  },
  {
    name: 'send refused for ai',
    event: 'send_offer',
    app: 'selected',
    actor: { type: 'ai', id: null },
    expected: 'wrong_actor',
  },
  {
    name: 'send refused for a candidate',
    event: 'send_offer',
    app: 'selected',
    actor: candidate(CAND.id),
    expected: 'wrong_actor',
  },
  {
    name: 'send refused for a draft',
    event: 'send_offer',
    app: 'selected',
    offer: { status: 'draft', approvedBy: null, letterSha256: null, expiresAt: null },
    actor: SYSTEM,
    expected: 'offer_not_approved',
  },
  {
    name: 'send refused when expired',
    event: 'send_offer',
    app: 'selected',
    offer: { expiresAt: PAST },
    actor: SYSTEM,
    expected: 'offer_expired',
  },
  {
    name: 'send refused with no offer',
    event: 'send_offer',
    app: 'selected',
    offer: null,
    actor: SYSTEM,
    expected: 'no_offer',
  },
  {
    name: 'send refused with only a withdrawn offer',
    event: 'send_offer',
    app: 'selected',
    offer: WITHDRAWN,
    actor: SYSTEM,
    expected: 'no_offer',
  },
  {
    name: 'accept ok for the owner',
    event: 'accept_offer',
    app: 'offered',
    offer: ACCEPTED,
    actor: candidate(CAND.id),
    expected: 'ok',
  },
  {
    name: 'accept refused for another candidate',
    event: 'accept_offer',
    app: 'offered',
    offer: ACCEPTED,
    actor: candidate(CAND2.id),
    expected: 'not_owner',
  },
  {
    name: 'accept refused while approved (no name stored)',
    event: 'accept_offer',
    app: 'offered',
    actor: candidate(CAND.id),
    expected: 'offer_wrong_state',
  },
  {
    name: 'accept refused when accepted after expiry',
    event: 'accept_offer',
    app: 'offered',
    offer: { ...ACCEPTED, acceptedAt: new Date('2026-12-28T12:00:00Z') },
    actor: candidate(CAND.id),
    expected: 'offer_expired',
  },
  {
    name: 'accept refused for a system actor',
    event: 'accept_offer',
    app: 'offered',
    offer: ACCEPTED,
    actor: SYSTEM,
    expected: 'wrong_actor',
  },
  {
    name: 'decline ok for the owner + declined',
    event: 'decline_offer',
    app: 'offered',
    offer: { status: 'declined' },
    actor: candidate(CAND.id),
    expected: 'ok',
  },
  {
    name: 'decline refused for the owner + approved',
    event: 'decline_offer',
    app: 'offered',
    actor: candidate(CAND.id),
    expected: 'offer_wrong_state',
  },
  {
    name: 'decline refused for another candidate',
    event: 'decline_offer',
    app: 'offered',
    offer: { status: 'declined' },
    actor: candidate(CAND2.id),
    expected: 'not_owner',
  },
  {
    name: 'decline ok for system + expired + due',
    event: 'decline_offer',
    app: 'offered',
    offer: { status: 'expired', expiresAt: PAST },
    actor: SYSTEM,
    expected: 'ok',
  },
  {
    name: 'decline refused for system + expired + not yet due',
    event: 'decline_offer',
    app: 'offered',
    offer: { status: 'expired' },
    actor: SYSTEM,
    expected: 'offer_expired',
  },
  {
    name: 'decline refused for system + approved',
    event: 'decline_offer',
    app: 'offered',
    actor: SYSTEM,
    expected: 'offer_wrong_state',
  },
  {
    name: 'withdraw ok for hr_admin who closed the offer',
    event: 'withdraw_offer',
    app: 'offered',
    offer: WITHDRAWN,
    actor: human(ADMIN.id),
    expected: 'ok',
  },
  {
    name: 'withdraw refused for hr_recruiter',
    event: 'withdraw_offer',
    app: 'offered',
    offer: { ...WITHDRAWN, closedBy: HR.id },
    actor: human(HR.id),
    expected: 'not_hr_admin',
  },
  {
    name: 'withdraw refused for sys_admin',
    event: 'withdraw_offer',
    app: 'offered',
    offer: { ...WITHDRAWN, closedBy: SYS.id },
    actor: human(SYS.id),
    expected: 'not_hr_admin',
  },
  {
    name: 'withdraw refused while an approved offer remains',
    event: 'withdraw_offer',
    app: 'offered',
    actor: human(ADMIN.id),
    extra: [WITHDRAWN],
    expected: 'offer_wrong_state',
  },
  {
    name: 'withdraw refused when someone else closed it',
    event: 'withdraw_offer',
    app: 'offered',
    offer: WITHDRAWN,
    actor: human(ADMIN2.id),
    expected: 'not_closer',
  },
  {
    name: 'withdraw refused with a 9-character reason',
    event: 'withdraw_offer',
    app: 'offered',
    offer: { ...WITHDRAWN, closedReason: '123456789' },
    actor: human(ADMIN.id),
    expected: 'no_reason',
  },
  {
    name: 'withdraw refused with no offer at all',
    event: 'withdraw_offer',
    app: 'offered',
    offer: null,
    actor: human(ADMIN.id),
    expected: 'no_offer',
  },
];

describe('offer guards', () => {
  it.each(cases)('$name', async (c) => {
    const id = await x.seedApp(c.app);
    if (c.offer !== null) await insertOffer(id, c.offer);
    for (const e of c.extra ?? []) await insertOffer(id, e);
    const before = (await x.auditRows('application.transitioned')).length;
    const guard = x.pipeline.guards.get(c.event)!;
    const direct = await withTx(t.db, (tx) =>
      guard(tx, { applicationId: id, event: c.event, actor: c.actor }),
    );
    if (c.expected === 'ok') expect(direct.ok).toBe(true);
    else {
      expect(direct.ok).toBe(false);
      expect(!direct.ok && direct.error.code).toBe('forbidden');
      expect(!direct.ok && direct.error.details?.reason).toBe(c.expected);
    }
    const before0 = await x.statusOf(id);
    const via = await withTx(t.db, (tx) =>
      x.pipeline.transitionInTx(tx, { applicationId: id, event: c.event, actor: c.actor, reason: REASON }),
    );
    expect(via.ok).toBe(c.expected === 'ok');
    if (c.expected !== 'ok') {
      expect(await x.statusOf(id)).toBe(before0);
      expect(await x.auditRows('application.transitioned')).toHaveLength(before);
    }
  });

  it('the pipeline refuses a guarded event for an ai or system actor with no guard involved', async () => {
    const id = await x.seedApp('selected');
    await insertOffer(id);
    for (const actor of [human(ADMIN.id), { type: 'ai', id: null } as Actor, candidate(CAND.id)]) {
      const r = await withTx(t.db, (tx) =>
        x.pipeline.transitionInTx(tx, { applicationId: id, event: 'send_offer', actor }),
      );
      expect(r.ok).toBe(false);
    }
    expect(await x.statusOf(id)).toBe('selected');
  });

  it('an old withdrawn row cannot satisfy withdraw_offer while the current offer is approved', async () => {
    const id = await x.seedApp('offered');
    await insertOffer(id, WITHDRAWN);
    await insertOffer(id, { applicationId: id });
    const r = await withTx(t.db, (tx) =>
      x.pipeline.transitionInTx(tx, {
        applicationId: id,
        event: 'withdraw_offer',
        actor: human(ADMIN.id),
        reason: REASON,
      }),
    );
    expect(r.ok).toBe(false);
    expect(await x.statusOf(id)).toBe('offered');
  });
});
