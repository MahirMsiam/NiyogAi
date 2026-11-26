export { createNotify, type Notify, type EmailRequest } from './application/notify';
export { createFakeEmailPort, type EmailPort, type OutgoingEmail } from './application/email-port';
export { renderTemplate, TEMPLATE_IDS, type TemplateId } from './application/templates';
export { createSmtpEmailPort } from './infrastructure/smtp';
export { emails } from './infrastructure/schema';
