import { isValidNid } from '../domain/document';
import type { DocumentVerifier } from '../application/verifier-port';

/** Seeded so a demo and the tests can show a mismatch. Synthetic: these are not real people's numbers. */
export const SEEDED_MISMATCH_NIDS = ['1111111111', '2222222222222'];
export const SEEDED_MISMATCH_TITLES = ['forged degree', 'fake diploma'];
/** A PDF shorter than this has a header and no pages. */
const EMPTY_PDF_BELOW = 64;

/** Demo and test adapter. Config refuses it outside dev, test and demo and with real data. */
export function createFakeVerifier(): DocumentVerifier {
  return {
    name: 'fake',
    async verify({ type, claim, fileBytes, mime, nidNumber }) {
      if (mime === 'application/pdf' && fileBytes.length < EMPTY_PDF_BELOW)
        return { outcome: 'unreadable', reason: 'empty_file' };
      if (type === 'nid') {
        if (!nidNumber || !isValidNid(nidNumber)) return { outcome: 'unreadable', reason: 'nid_unreadable' };
        return SEEDED_MISMATCH_NIDS.includes(nidNumber)
          ? { outcome: 'mismatch', reason: 'nid_not_found' }
          : { outcome: 'match', reason: 'nid_ok' };
      }
      const title = typeof claim.title === 'string' ? claim.title.trim().toLowerCase() : '';
      return SEEDED_MISMATCH_TITLES.includes(title)
        ? { outcome: 'mismatch', reason: 'certificate_not_found' }
        : { outcome: 'match', reason: 'certificate_ok' };
    },
  };
}
