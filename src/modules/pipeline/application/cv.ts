import { fileTypeFromBuffer } from 'file-type';
import { DomainError, err, ok, type Result } from '@/shared/kernel';

export const MAX_CV_BYTES = 5_242_880;

const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export type CvUpload = { bytes: Uint8Array; fileName: string };

const reject = (reason: 'cv_size' | 'cv_type', message: string) =>
  err(new DomainError('validation_failed', message, { reason, errors: [{ path: 'cv', message }] }));

/** Size, then file signature, which must agree with the extension. The file name is never stored. */
export async function checkCv(cv: CvUpload): Promise<Result<{ mime: string }>> {
  if (cv.bytes.length === 0 || cv.bytes.length > MAX_CV_BYTES)
    return reject('cv_size', 'The CV must be between 1 byte and 5 MB');
  const expected = TYPES[cv.fileName.split('.').pop()!.toLowerCase()];
  // A damaged or hostile file can make the parser throw; that is a rejection, not a server error.
  const found = await fileTypeFromBuffer(cv.bytes).catch(() => undefined);
  if (!expected || found?.mime !== expected) return reject('cv_type', 'Upload a PDF or Word (.docx) file');
  return ok({ mime: expected });
}
