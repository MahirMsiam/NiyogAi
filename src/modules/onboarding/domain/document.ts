export const DOCUMENT_TYPES = ['nid', 'certificate'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_STATUSES = ['pending', 'verified', 'needs_review', 'accepted', 'replaced'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const OUTCOMES = ['match', 'mismatch', 'unreadable'] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** NID scans are encrypted (28 bytes added) and the file store caps a file at 5 MB, so the upload cap leaves room. */
export const MAX_DOCUMENT_BYTES = 5_242_880 - 28;

/** Slots per type: one NID, one to three certificates (highest degree first). */
export const SLOTS: Record<DocumentType, number> = { nid: 1, certificate: 3 };

const TRANSITIONS: Record<DocumentStatus, readonly DocumentStatus[]> = {
  pending: ['verified', 'needs_review', 'replaced'],
  needs_review: ['accepted', 'replaced'],
  verified: ['replaced'],
  accepted: ['replaced'],
  replaced: [],
};

export const canTransition = (from: DocumentStatus, to: DocumentStatus): boolean =>
  TRANSITIONS[from].includes(to);

/** Bangla digits to ASCII, so "১২৩" and "123" are the same number. */
export const normaliseDigits = (s: string): string =>
  s.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));

/** 10, 13 or 17 digits, nothing else (no spaces: the form trims, the rule does not). */
export const isValidNid = (s: string): boolean => /^(\d{10}|\d{13}|\d{17})$/.test(normaliseDigits(s));

export const nidLast4 = (s: string): string => normaliseDigits(s).slice(-4);
