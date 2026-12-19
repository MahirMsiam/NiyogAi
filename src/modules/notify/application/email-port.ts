export type EmailAttachment = { filename: string; contentType: string; content: string };
export type OutgoingEmail = {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: EmailAttachment[];
};

export interface EmailPort {
  send(msg: OutgoingEmail): Promise<void>;
}

/** Test/dev double: records messages; can fail the first N sends to exercise retries. */
export function createFakeEmailPort(
  opts: { failTimes?: number } = {},
): EmailPort & { sent: OutgoingEmail[] } {
  let failures = opts.failTimes ?? 0;
  const sent: OutgoingEmail[] = [];
  return {
    sent,
    async send(msg) {
      if (failures > 0) {
        failures -= 1;
        throw new Error('fake SMTP failure');
      }
      sent.push(msg);
    },
  };
}
