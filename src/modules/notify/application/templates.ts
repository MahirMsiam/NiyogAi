import bn from '../../../../messages/bn.json';
import en from '../../../../messages/en.json';
import type { Locale } from '@/shared/kernel';

export const TEMPLATE_PLACEHOLDERS = {
  otp: ['code'],
  application_received: ['jobTitle'],
  screening_advance: ['jobTitle', 'portalUrl', 'deadline'],
  screening_review: ['jobTitle', 'portalUrl'],
  screening_decline: ['jobTitle', 'portalUrl'],
  needs_text_cv: ['jobTitle', 'deadline', 'portalUrl'],
  assessment_reminder: ['jobTitle', 'deadline', 'portalUrl'],
  assessment_advance: ['jobTitle', 'portalUrl'],
  assessment_review: ['jobTitle', 'portalUrl'],
  assessment_decline: ['jobTitle', 'portalUrl'],
  review_outcome: ['jobTitle', 'outcome', 'portalUrl'],
  feedback_ready: ['jobTitle', 'portalUrl'],
  viva_booked: ['jobTitle', 'startsAt', 'location', 'room'],
  viva_rescheduled: ['jobTitle', 'startsAt', 'location', 'room'],
  viva_reminder: ['jobTitle', 'startsAt', 'location', 'room'],
  offer_ready: ['jobTitle', 'expiresAt', 'portalUrl'],
  offer_withdrawn: ['jobTitle', 'portalUrl'],
  offer_expired: ['jobTitle', 'portalUrl'],
  onboarding_welcome: ['jobTitle', 'joiningDate', 'location', 'managerName', 'managerEmail', 'portalUrl'],
  document_review: ['portalUrl'],
  document_reupload: ['portalUrl'],
  checkin_due: ['day', 'portalUrl'],
  checkin_alert: ['employeeName', 'day'],
} as const;

export type TemplateId = keyof typeof TEMPLATE_PLACEHOLDERS;
export const TEMPLATE_IDS = Object.keys(TEMPLATE_PLACEHOLDERS) as TemplateId[];

const CATALOGUES = { bn: bn.email, en: en.email } as const;

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function fill(template: string, data: Record<string, string>, escape: boolean): string {
  return template.replace(/\{([a-zA-Z]+)\}/g, (_, key: string) => {
    const v = data[key];
    if (v === undefined) throw new Error(`Missing template value: ${key}`);
    return escape ? escapeHtml(v) : v;
  });
}

export function renderTemplate(id: TemplateId, locale: Locale, data: Record<string, string>) {
  for (const key of TEMPLATE_PLACEHOLDERS[id]) {
    if (data[key] === undefined) throw new Error(`Missing template value: ${key}`);
  }
  const cat = CATALOGUES[locale];
  const t = cat[id];
  const lines = t.body.split('\n');
  return {
    subject: fill(t.subject, data, false),
    text: [...lines.map((l) => fill(l, data, false)), '', cat.footer].join('\n'),
    html: `<!doctype html><html lang="${locale}"><body style="font-family:'Noto Sans Bengali','Noto Sans',sans-serif;font-size:16px;line-height:1.6">${lines
      .map((l) => `<p>${fill(l, data, true)}</p>`)
      .join('')}<p style="color:#475569;font-size:13px">${escapeHtml(cat.footer)}</p></body></html>`,
  };
}
