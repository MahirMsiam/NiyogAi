const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025';

type Summary = { ID: string; To: { Address: string }[]; Subject: string; Created: string };

/** Latest message to `to` received after `since` (and, if given, with a matching subject), polling up to 15 s. */
export async function latestEmail(
  to: string,
  since: Date,
  subject?: RegExp,
): Promise<{ subject: string; text: string }> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
    const { messages } = (await res.json()) as { messages: Summary[] };
    const m = messages.find((x) => new Date(x.Created) >= since && (!subject || subject.test(x.Subject)));
    if (m) {
      const full = (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as {
        Subject: string;
        Text: string;
      };
      return { subject: full.Subject, text: full.Text };
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`No email to ${to} within 15 s`);
}

/** The sign-in code email, in either language, so a notice sent to the same inbox is never read as a code. */
export const SIGN_IN_CODE = /sign-in code|সাইন-ইন কোড/;

export const otpFrom = (text: string): string => /\b(\d{6})\b/.exec(text)?.[1] ?? '';

/**
 * A `since` just after the newest sign-in code already in the inbox, by Mailpit's own clock. For shared inboxes:
 * looking back a fixed second can pick up the code of a sign-in that has only just finished.
 */
export async function afterLastCode(to: string): Promise<Date> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
  const { messages } = (await res.json()) as { messages: Summary[] };
  const last = messages.find((x) => SIGN_IN_CODE.test(x.Subject));
  return new Date(last ? Date.parse(last.Created) + 1 : 0);
}

/** First message to `to` after `since` whose subject matches `subject`, polling up to 30 s. */
export async function emailWithSubject(to: string, since: Date, subject: RegExp): Promise<string> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
    const { messages } = (await res.json()) as { messages: Summary[] };
    const m = messages.find((x) => new Date(x.Created) >= since && subject.test(x.Subject));
    if (m) return m.Subject;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email to ${to} matching ${subject} within 30 s`);
}

/** Like `emailWithSubject`, but returns the subject and the text, so a test can check what the body leaves out. */
export async function messageWithSubject(
  to: string,
  since: Date,
  subject: RegExp,
): Promise<{ subject: string; text: string }> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
    const { messages } = (await res.json()) as { messages: Summary[] };
    const m = messages.find((x) => new Date(x.Created) >= since && subject.test(x.Subject));
    if (m) {
      const full = (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as {
        Subject: string;
        Text: string;
      };
      return { subject: full.Subject, text: full.Text };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email to ${to} matching ${subject} within 30 s`);
}
