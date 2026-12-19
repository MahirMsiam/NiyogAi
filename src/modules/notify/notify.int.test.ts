import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { fixedClock } from '@/shared/kernel';
import { withTx } from '@/shared/db/client';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { eventually } from '../../../tests/helpers/eventually';
import { createFakeEmailPort, createNotify, emails } from './index';

let t: TestDb;
let rt: JobsRuntime | undefined;
const clock = fixedClock('2026-11-27T10:00:00.000Z');

beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => t?.stop());
afterEach(async () => {
  await rt?.stop();
  rt = undefined;
  await t.db.execute(sql`DELETE FROM notify.emails`);
});

function setup(opts: { allowlist?: string[]; failTimes?: number } = {}) {
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl, pollingIntervalSeconds: 0.5 });
  const port = createFakeEmailPort({ failTimes: opts.failTimes });
  const notify = createNotify({
    db: t.db,
    publisher: rt.publisher,
    email: port,
    clock,
    allowlist: opts.allowlist,
  });
  notify.register(rt);
  return { notify, port, rt };
}

const msg = (key: string, to = 'rahim@candidate.test') => ({
  to,
  template: 'application_received' as const,
  locale: 'en' as const,
  data: { jobTitle: 'Medical Information Officer' },
  idempotencyKey: key,
});

describe('notify', () => {
  it('same idempotency key sends once (INT-NTF-01)', async () => {
    const { notify, port, rt } = setup();
    await rt.start({ worker: true });
    await withTx(t.db, (tx) => notify.enqueueEmail(tx, msg('app-1:received')));
    await withTx(t.db, (tx) => notify.enqueueEmail(tx, msg('app-1:received')));
    await eventually(() => expect(port.sent).toHaveLength(1));
    expect(port.sent[0]!.subject).toContain('Medical Information Officer');
    await eventually(async () => {
      const rows = await t.db.select().from(emails);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.status).toBe('sent');
    });
  });

  it('allow-list suppresses other recipients', async () => {
    const { notify, port, rt } = setup({ allowlist: ['qa@shapla.test'] });
    await rt.start({ worker: true });
    await withTx(t.db, (tx) => notify.enqueueEmail(tx, msg('k-supp', 'someone@else.test')));
    await eventually(async () => {
      const [row] = await t.db.select().from(emails).where(eq(emails.idempotencyKey, 'k-supp'));
      expect(row?.status).toBe('suppressed');
    });
    expect(port.sent).toHaveLength(0);
  });

  it('failed SMTP keeps the row pending, and a retry sends it', async () => {
    const { notify, port, rt } = setup({ failTimes: 1 });
    await rt.start({ worker: false });
    await withTx(t.db, (tx) => notify.enqueueEmail(tx, msg('k-retry')));
    const [row] = await t.db.select().from(emails).where(eq(emails.idempotencyKey, 'k-retry'));
    const event = {
      id: crypto.randomUUID(),
      type: 'email.queued',
      version: 1 as const,
      occurredAt: clock.now().toISOString(),
      actor: { type: 'system' as const, id: null },
      correlationId: 'c',
      payload: { emailId: row!.id },
    };
    await expect(rt.deliver('notify.send', event)).rejects.toThrow();
    const [still] = await t.db.select().from(emails).where(eq(emails.idempotencyKey, 'k-retry'));
    expect(still!.status).toBe('pending');
    await rt.deliver('notify.send', event);
    expect(port.sent).toHaveLength(1);
  });

  it('sendNow delivers immediately and stores no template data', async () => {
    const { notify, port } = setup();
    await notify.sendNow({
      to: 'rahim@candidate.test',
      template: 'otp',
      locale: 'bn',
      data: { code: '482913' },
      idempotencyKey: 'otp-1',
    });
    expect(port.sent).toHaveLength(1);
    expect(port.sent[0]!.text).toContain('482913');
    const [row] = await t.db.select().from(emails).where(eq(emails.idempotencyKey, 'otp-1'));
    expect(row!.status).toBe('sent');
    expect(JSON.stringify(row!.data)).not.toContain('482913');
  });

  it('delivers attachments to the port without treating them as template data', async () => {
    const { notify, port, rt } = setup();
    await rt.start({ worker: true });
    const attachments = [{ filename: 'a.ics', contentType: 'text/calendar', content: 'BEGIN:VCALENDAR' }];
    await withTx(t.db, (tx) => notify.enqueueEmail(tx, { ...msg('k-att'), attachments }));
    await eventually(() => expect(port.sent).toHaveLength(1));
    expect(port.sent[0]!.attachments).toEqual(attachments);
  });
});
