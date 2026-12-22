import { createFormatter, createTranslator } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../../messages/en.json';
import { compare } from '@/modules/trust/domain/fairness';
import Page from './page';

const JOB = '7b0f3f0e-2a53-4a3c-9d0e-0c1a2b3c4d5e';
const state = vi.hoisted(() => ({ role: 'hr_admin' }));
const forJob = vi.fn();
const list = vi.fn();
vi.mock('@/container', () => ({
  getContainer: () => ({
    fairness: { forJob },
    pauses: { list },
    jobs: { getJobTitles: async () => new Map([[JOB, { titleBn: 'কাজ', titleEn: 'Officer' }]]) },
  }),
}));
vi.mock('next-intl/server', () => ({
  setRequestLocale: () => {},
  getTranslations: async (namespace: 'staff.pauses') =>
    createTranslator({ locale: 'en', messages: en, namespace }),
  getFormatter: async () => createFormatter({ locale: 'en', timeZone: 'Asia/Dhaka' }),
}));
vi.mock('../../../_guard', () => ({ staffUser: async () => ({ id: 'u', role: state.role }) }));
vi.mock('./LiftForm', () => ({ LiftForm: () => 'LIFT' }));

const warned = compare(
  [
    { dimension: 'gender', group: 'female', n: 10, passed: 2 },
    { dimension: 'gender', group: 'male', n: 10, passed: 9 },
  ],
  80,
);
const quiet = compare([], 80);
const active = {
  id: 'p',
  jobPostingId: JOB,
  stage: 'screening',
  reason: 'audit_agreement',
  metric: {},
  startedAt: new Date('2026-12-01T00:00:00Z'),
  liftedAt: null,
  liftReason: null,
};
const notice = en.staff.pauses.fairnessWarning.replace('{stage}', en.staff.pauses.stage.screening);
const render = async () =>
  renderToStaticMarkup(
    await Page({
      params: Promise.resolve({ locale: 'en', id: JOB }),
      searchParams: Promise.resolve({}),
    }),
  );

describe('pause page fairness notice', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    state.role = 'hr_admin';
    list.mockResolvedValue({ ok: true, value: [active] });
    forJob.mockResolvedValue({ ok: true, value: { screening: warned, assessment: quiet, viva: quiet } });
  });

  it('tells HR admin above the lift form when the paused stage has a warning', async () => {
    const html = await render();
    expect(html.indexOf(notice)).toBeGreaterThan(-1);
    expect(html.indexOf(notice)).toBeLessThan(html.indexOf('LIFT'));
  });

  it('says nothing when the stage has no warning', async () => {
    forJob.mockResolvedValue({ ok: true, value: { screening: quiet, assessment: warned, viva: quiet } });
    expect(await render()).not.toContain(notice);
  });

  it('never loads fairness figures for a recruiter', async () => {
    state.role = 'hr_recruiter';
    expect(await render()).not.toContain(notice);
    expect(forJob).not.toHaveBeenCalled();
  });
});
