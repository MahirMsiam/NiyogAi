import type { Page, TestInfo } from '@playwright/test';
import { sql, vivaCase } from './viva';

const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025';

/** A candidate who has passed the viva: `vivaCase`, then the application is moved to `selected`. */
export async function selectedCase(page: Page, baseURL: string, info: TestInfo, tag: string) {
  const { applicationId } = await vivaCase(page, baseURL, info, tag, 40);
  await sql(`UPDATE pipeline.applications SET status = 'selected' WHERE id = $1`, [applicationId]);
  const [row] = await sql<{ email: string }>(
    `SELECT u.email FROM pipeline.applications a
       JOIN pipeline.candidates c ON c.id = a.candidate_id
       JOIN identity."user" u ON u.id = c.user_id WHERE a.id = $1`,
    [applicationId],
  );
  return { applicationId, candidateEmail: row!.email };
}

/** Number of messages to `to` whose subject matches `subject`. */
export async function countEmails(to: string, subject: RegExp): Promise<number> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
  const { messages } = (await res.json()) as { messages: { Subject: string }[] };
  return messages.filter((m) => subject.test(m.Subject)).length;
}
