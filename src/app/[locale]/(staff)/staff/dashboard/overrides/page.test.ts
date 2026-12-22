import { createFormatter, createTranslator } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import Page from './page';

const JOB = '7b0f3f0e-2a53-4a3c-9d0e-0c1a2b3c4d5e';
const EMPTY_JOB = '8b0f3f0e-2a53-4a3c-9d0e-0c1a2b3c4d5e';
const overrides = vi.fn();
vi.mock('@/container', () => ({
  getContainer: () => ({
    oversight: { overrides },
    jobs: { getJobTitles: async () => new Map([[EMPTY_JOB, { titleBn: 'নতুন', titleEn: 'New job' }]]) },
    analytics: {
      jobsWithApplications: async () => ({
        ok: true,
        value: [{ id: JOB, titleBn: 'কাজ', titleEn: 'Decided job' }],
      }),
    },
  }),
}));
vi.mock('next-intl/server', () => ({
  setRequestLocale: () => {},
  getTranslations: async (namespace: 'staff.overrides') =>
    createTranslator({ locale: 'en', messages: en, namespace }),
  getFormatter: async () => createFormatter({ locale: 'en', timeZone: 'Asia/Dhaka' }),
}));
vi.mock('../../_guard', () => ({ staffUser: async () => ({ id: 'u', role: 'hr_admin' }) }));
vi.mock('../../_tabs', () => ({ StaffTabs: () => null }));

const row = {
  id: 'd1',
  candidateCode: 'C-1',
  jobTitleBn: 'কাজ',
  jobTitleEn: 'Officer',
  stage: 'screening',
  aiBand: 'decline',
  outcome: 'advance',
  reason: '<img src=x onerror=alert(1)>',
  decidedAt: new Date('2026-12-01T00:00:00Z'),
};
const render = async (query: Record<string, string | string[]>) =>
  renderToStaticMarkup(
    await Page({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve(query) }),
  );

describe('override list page', () => {
  beforeEach(() => {
    overrides.mockReset();
    overrides.mockResolvedValue({ ok: true, value: { data: [row], nextCursor: 'next' } });
  });

  it('shows the reason as text and keeps the filters on the next page', async () => {
    const html = await render({ jobId: JOB, stage: 'screening', outcome: 'advance' });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    expect(html).toContain(`?jobId=${JOB}&amp;stage=screening&amp;outcome=advance&amp;cursor=next`);
    expect(html).toContain(`<option value="${JOB}" selected="">Decided job</option>`);
  });

  it('keeps a linked job selected when no application is on it yet', async () => {
    const html = await render({ jobId: EMPTY_JOB });
    expect(html).toContain(`<option value="${EMPTY_JOB}" selected="">New job</option>`);
  });

  it('ignores malformed query values', async () => {
    await render({ jobId: 'x', stage: 'viva', outcome: ['advance', 'decline'] });
    expect(overrides).toHaveBeenCalledWith(expect.anything(), {});
  });

  it('ignores a bad cursor', async () => {
    overrides.mockResolvedValueOnce({ ok: false, error: { code: 'validation_failed' } });
    const html = await render({ cursor: 'junk', stage: 'screening' });
    expect(overrides).toHaveBeenLastCalledWith(expect.anything(), { stage: 'screening' });
    expect(html).toContain('C-1');
  });

  it('says forbidden when the service refuses', async () => {
    overrides.mockResolvedValue({ ok: false, error: { code: 'forbidden' } });
    expect(await render({})).toContain(en.staff.overrides.forbidden);
  });
});
