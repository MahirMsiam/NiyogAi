import { DomainError, err, ok, type Result } from '@/shared/kernel';

export type Upload = { form: FormData; file: { bytes: Uint8Array; fileName: string } };

const reject = (message: string) => err(new DomainError('validation_failed', message));

/** Reads a multipart body with one file field, refusing oversized bodies before buffering them. */
export async function readUpload(
  request: Request,
  field: string,
  maxFileBytes: number,
): Promise<Result<Upload>> {
  // 64 KB covers the multipart framing and the text fields.
  if (Number(request.headers.get('content-length') ?? 0) > maxFileBytes + 65_536)
    return reject('The upload is too large');
  const form = await request.formData().catch(() => null);
  const file = form?.get(field);
  if (!form || !(file instanceof File)) return reject(`Send multipart form data with a "${field}" file`);
  if (file.size > maxFileBytes) return reject('The upload is too large');
  return ok({ form, file: { bytes: new Uint8Array(await file.arrayBuffer()), fileName: file.name } });
}
