import type { Onboarding } from '@/modules/onboarding';
import { SEEDED_MISMATCH_TITLES } from '@/modules/onboarding';
import type { SessionUser } from '@/modules/identity';

/** A real 1x1 PNG: it passes the file signature check. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from(`%PDF-1.4\n% synthetic NID scan for the demo ${'.'.repeat(60)}\n%%EOF\n`);

/**
 * The hired employee gets one document in each state: an NID the fake verifier confirmed, a certificate on its
 * mismatch list waiting for HR, and a certificate nobody has checked yet. Everything goes through the services,
 * and the verify job runs inline because a seed has no worker. Synthetic data only.
 */
export async function seedDocuments(onboarding: Onboarding, employee: SessionUser): Promise<void> {
  const put = async (input: Parameters<Onboarding['documents']['upload']>[1]) => {
    const r = await onboarding.documents.upload(employee, input);
    if (!r.ok) throw new Error(`Seeding a document failed: ${r.error.message}`);
    return r.value.id;
  };
  const verified = await put({
    type: 'nid',
    slot: 1,
    nidNumber: '1987654321098',
    file: { bytes: PDF, fileName: 'nid.pdf' },
  });
  const flagged = await put({
    type: 'certificate',
    slot: 1,
    claim: { title: SEEDED_MISMATCH_TITLES[0], year: 2019 },
    file: { bytes: PNG, fileName: 'certificate.png' },
  });
  await put({
    type: 'certificate',
    slot: 2,
    claim: { title: 'BSc in Nursing', year: 2020 },
    file: { bytes: PNG, fileName: 'certificate.png' },
  });
  await onboarding.documents.verifyNow(verified);
  await onboarding.documents.verifyNow(flagged);
}
