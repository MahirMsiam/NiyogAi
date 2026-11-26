import nodemailer from 'nodemailer';
import type { EmailPort } from '../application/email-port';

export function createSmtpEmailPort(cfg: {
  host: string;
  port: number;
  user?: string;
  pass?: string;
  from: string;
}): EmailPort {
  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    ...(cfg.user ? { auth: { user: cfg.user, pass: cfg.pass } } : {}),
  });
  return {
    async send(msg) {
      await transport.sendMail({ from: cfg.from, ...msg });
    },
  };
}
