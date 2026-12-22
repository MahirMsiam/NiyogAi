import { createFormatter, createTranslator } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import bn from '../../../../../../messages/bn.json';
import en from '../../../../../../messages/en.json';
import { compare } from '@/modules/trust/domain/fairness';
import { buildFunnel } from '@/modules/trust/domain/funnel';
import Page from './page';

const FIRST = '7b0f3f0e-2a53-4a3c-9d0e-0c1a2b3c4d5e';
const EMPTY = '11111111-2222-4333-8444-555555555555';
const UNKNOWN = '99999999-2222-4333-8444-555555555555';
const state = vi.hoisted(() => ({ role: 'hr_admin', locale: 'en' as 'en' | 'bn' }));
const jobsWithApplications = vi.fn();
const analyticsForJob = vi.fn();
const fairnessForJob = vi.fn();
const stats = vi.fn();
const listPauses = vi.fn();
vi.mock('@/container', () => ({
  getContainer: () => ({
    analytics: { jobsWithApplications, forJob: analyticsForJob },
    fairness: { forJob: fairnessForJob },
    oversight: { stats },
    pauses: { list: listPauses },
    jobs: {
      getJobTitles: async (ids: string[]) =>
        new Map(
          ids
            .filter((id) => id === FIRST || id === EMPTY)
            .map((id) => [id, { titleBn: 'কাজ', titleEn: id === FIRST ? 'First job' : 'Empty job' }]),
        ),
    },
  }),
}));
vi.mock('next-intl/server', () => ({
  setRequestLocale: () => {},
  getTranslations: async (namespace: 'staff.dashboard') =>
    createTranslator({ locale: state.locale, messages: state.locale === 'bn' ? bn : en, namespace }),
  getFormatter: async () => createFormatter({ locale: state.locale, timeZone: 'Asia/Dhaka' }),
}));
vi.mock('../_guard', () => ({ staffUser: async () => ({ id: 'u', role: state.role }) }));
vi.mock('../_tabs', () => ({ StaffTabs: () => null }));

const ok = <T>(value: T) => ({ ok: true, value });
// Women pass 2 of 10, men 9 of 10: a warning. Nobody else, so the other groups are too few.
const comparison = compare(
  [
    { dimension: 'gender', group: 'female', n: 10, passed: 2 },
    { dimension: 'gender', group: 'male', n: 10, passed: 9 },
  ],
  80,
);
const pause = (reason: string, liftedAt: Date | null) => ({
  id: reason,
  jobPostingId: FIRST,
  stage: 'screening',
  reason,
  metric: {},
  startedAt: new Date('2026-12-01T00:00:00Z'),
  liftedAt,
  liftReason: liftedAt ? 'checked' : null,
});
const render = async (query: Record<string, string | string[]> = {}) =>
  renderToStaticMarkup(
    await Page({ params: Promise.resolve({ locale: state.locale }), searchParams: Promise.resolve(query) }),
  );

describe('hiring dashboard page', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    state.role = 'hr_admin';
    state.locale = 'en';
    jobsWithApplications.mockResolvedValue(ok([{ id: FIRST, titleBn: 'কাজ', titleEn: 'First job' }]));
    analyticsForJob.mockResolvedValue(
      ok({
        funnel: buildFunnel([
          { status: 'declined', screening: false, assessment: false, viva: false, n: 1 },
          { status: 'screening', screening: false, assessment: false, viva: false, n: 3 },
        ]),
        toShortlist: { medianDays: 12.3456, n: 4 },
        toOffer: { medianDays: null, n: 0 },
      }),
    );
    fairnessForJob.mockResolvedValue(ok({ screening: comparison, assessment: comparison, viva: comparison }));
    stats.mockResolvedValue(
      ok({
        agreement: [
          { stage: 'screening', drawn: 5, reviewed: 4, agreed: 3 },
          { stage: 'assessment', drawn: 0, reviewed: 0, agreed: 0 },
        ],
        overrides: 7,
        reviews: { open: 1, upheld: 2, overturned: 3 },
      }),
    );
    listPauses.mockResolvedValue(ok([]));
  });

  it('shows HR admin the figures in order, the admin links and the fairness monitor', async () => {
    const html = await render();
    const order = [
      'title',
      'pausesTitle',
      'funnelTitle',
      'timesTitle',
      'oversightTitle',
      'fairnessTitle',
    ].map((k) => html.indexOf(`>${en.staff.dashboard[k as 'title']}</h`));
    expect(order.every((at, i) => at > (order[i - 1] ?? -1))).toBe(true);
    expect(html).toContain('12.3 days');
    expect(html).toContain(en.staff.dashboard.noneYet);
    expect(html).toContain('25%'); // drop-off at screening: 1 of 4
    expect(html).toContain('75%'); // agreement: 3 of 4
    expect(html).toContain(`href="/en/staff/dashboard/overrides?jobId=${FIRST}"`);
    expect(html).toContain('href="/en/staff/dashboard/groups"');
    expect(html).toContain(en.staff.dashboard.state.warning);
    expect(html).toContain(en.staff.dashboard.group.unmapped);
    expect(html).not.toContain('NaN');
  });

  it('gives a recruiter no fairness figures and no admin links', async () => {
    state.role = 'hr_recruiter';
    const html = await render();
    expect(fairnessForJob).not.toHaveBeenCalled();
    expect(html).not.toContain('/dashboard/overrides');
    expect(html).not.toContain('/dashboard/groups');
    expect(html).not.toContain(en.staff.dashboard.fairnessTitle);
    expect(html).toContain(en.staff.dashboard.funnelTitle);
  });

  it.each<Record<string, string | string[]>>([
    { jobId: UNKNOWN },
    { jobId: 'x' },
    { jobId: [EMPTY, EMPTY] },
    {},
  ])('uses the first job for %j', async (query) => {
    await render(query);
    expect(analyticsForJob).toHaveBeenCalledWith(expect.anything(), FIRST);
  });

  it('keeps a linked job without applications, and lists it in the picker', async () => {
    const html = await render({ jobId: EMPTY });
    expect(analyticsForJob).toHaveBeenCalledWith(expect.anything(), EMPTY);
    expect(html).toContain(`<option value="${EMPTY}" selected="">Empty job</option>`);
  });

  it('shows one message and no picker when no job has an application', async () => {
    jobsWithApplications.mockResolvedValue(ok([]));
    const html = await render();
    expect(html).toContain(en.staff.dashboard.empty);
    expect(html).not.toContain('<select');
    expect(analyticsForJob).not.toHaveBeenCalled();
    expect(fairnessForJob).not.toHaveBeenCalled();
  });

  it('lists active pauses with a link, and the lift date of a fairness pause only', async () => {
    listPauses.mockResolvedValue(ok([pause('audit_agreement', new Date('2026-12-05T00:00:00Z'))]));
    expect(await render()).not.toContain('Dec 5, 2026');
    listPauses.mockResolvedValue(
      ok([pause('audit_agreement', null), pause('adverse_impact', new Date('2026-12-07T00:00:00Z'))]),
    );
    const html = await render();
    expect(html).toContain('Dec 7, 2026');
    expect(html).toContain(`href="/en/staff/jobs/${FIRST}/pauses"`);
    expect(html).toContain(en.staff.pauses.cause.audit_agreement);
  });

  it('says forbidden when a service refuses', async () => {
    jobsWithApplications.mockResolvedValue({ ok: false, error: { code: 'forbidden' } });
    expect(await render()).toContain(en.staff.dashboard.forbidden);
  });

  it('renders in Bangla without missing messages', async () => {
    state.locale = 'bn';
    const html = await render();
    expect(html).toContain(bn.staff.dashboard.fairnessTitle);
    expect(html).toContain('১২.৩');
    expect(html).not.toMatch(/staff\.|NaN/);
  });
});
