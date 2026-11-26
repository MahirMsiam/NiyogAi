const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025';

type Summary = { ID: string; To: { Address: string }[]; Subject: string; Created: string };

/** Latest message to `to` received after `since`, polling up to 15 s. */
export async function latestEmail(to: string, since: Date): Promise<{ subject: string; text: string }> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
    const { messages } = (await res.json()) as { messages: Summary[] };
    const m = messages.find((x) => new Date(x.Created) >= since);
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

export const otpFrom = (text: string): string => /\b(\d{6})\b/.exec(text)?.[1] ?? '';
