import type { Band } from '@/shared/kernel';

export const bandFor = (score: number, t: { advanceMin: number; declineBelow: number }): Band =>
  score >= t.advanceMin ? 'advance' : score >= t.declineBelow ? 'borderline' : 'decline';
