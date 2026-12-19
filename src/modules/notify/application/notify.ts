import { eq } from 'drizzle-orm';
import type { Db, Tx } from '@/shared/db/client';
import type { EventPublisher, JobsRuntime } from '@/shared/jobs';
import { makeEvent } from '@/shared/jobs';
import { SYSTEM, type Clock, type Locale } from '@/shared/kernel';
import { logger } from '@/shared/observability/logger';
import { emails } from '../infrastructure/schema';
import type { EmailAttachment, EmailPort } from './email-port';
import { renderTemplate, type TemplateId } from './templates';

export type EmailRequest = {
  to: string;
  template: TemplateId;
  locale: Locale;
  data: Record<string, string>;
  idempotencyKey: string;
  attachments?: EmailAttachment[];
};

// Attachments ride in the row's `data` json under this key, so no column is needed.
const ATTACHMENTS = '__attachments';

const QUEUED = 'email.queued';

export function createNotify(deps: {
  db: Db;
  publisher: EventPublisher;
  email: EmailPort;
  clock: Clock;
  allowlist?: string[];
}) {
  const allowed = (to: string) => !deps.allowlist || deps.allowlist.includes(to.trim().toLowerCase());

  async function deliver(id: string, data: Record<string, string>, tx: Tx | Db) {
    const [row] = await tx.select().from(emails).where(eq(emails.id, id));
    if (!row || row.status !== 'pending') return;
    if (!allowed(row.to)) {
      await tx.update(emails).set({ status: 'suppressed' }).where(eq(emails.id, id));
      return;
    }
    const { [ATTACHMENTS]: packed, ...vars } = data;
    const msg = renderTemplate(row.template as TemplateId, row.locale as Locale, vars);
    const attachments = packed ? (JSON.parse(packed) as EmailAttachment[]) : undefined;
    await deps.email.send({ to: row.to, ...msg, ...(attachments ? { attachments } : {}) });
    await tx.update(emails).set({ status: 'sent', sentAt: deps.clock.now() }).where(eq(emails.id, id));
  }

  return {
    /** Records the email in the caller's transaction; it's sent by the worker only if that commits. */
    async enqueueEmail(tx: Tx, e: EmailRequest): Promise<void> {
      renderTemplate(e.template, e.locale, e.data); // fail fast on missing placeholders
      const [row] = await tx
        .insert(emails)
        .values({
          idempotencyKey: e.idempotencyKey,
          to: e.to,
          template: e.template,
          locale: e.locale,
          data: e.attachments ? { ...e.data, [ATTACHMENTS]: JSON.stringify(e.attachments) } : e.data,
        })
        .onConflictDoNothing({ target: emails.idempotencyKey })
        .returning({ id: emails.id });
      if (row) await deps.publisher.publish(tx, makeEvent(QUEUED, SYSTEM, { emailId: row.id }, deps.clock));
    },

    /** Sends right away (sign-in codes can't wait for the queue). The row keeps no template data. */
    async sendNow(e: EmailRequest): Promise<void> {
      const [row] = await deps.db
        .insert(emails)
        .values({
          idempotencyKey: e.idempotencyKey,
          to: e.to,
          template: e.template,
          locale: e.locale,
          data: {},
        })
        .onConflictDoNothing({ target: emails.idempotencyKey })
        .returning({ id: emails.id });
      if (row) await deliver(row.id, e.data, deps.db);
    },

    register(jobs: JobsRuntime): void {
      jobs.registerHandler(
        'notify.send',
        QUEUED,
        async (event, tx) => {
          const { emailId } = event.payload as { emailId: string };
          const [row] = await tx.select({ data: emails.data }).from(emails).where(eq(emails.id, emailId));
          if (row) await deliver(emailId, row.data, tx);
        },
        { concurrency: 5 },
      );
      jobs.onDeadLetter('notify.send', async (event) => {
        logger.error({ eventId: event.id }, 'email could not be sent after retries');
      });
    },
  };
}

export type Notify = ReturnType<typeof createNotify>;
