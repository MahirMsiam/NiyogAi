export const OFFER_STATUSES = ['draft', 'approved', 'accepted', 'declined', 'expired', 'withdrawn'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

const DAY_MS = 86_400_000;

export const salaryInBand = (salary: number, band: { salaryMin: number; salaryMax: number }) =>
  salary >= band.salaryMin && salary <= band.salaryMax;

export const expiresAt = (approvedAt: Date, days: number) => new Date(approvedAt.getTime() + days * DAY_MS);

export const isExpired = (now: Date, at: Date) => now.getTime() >= at.getTime();
