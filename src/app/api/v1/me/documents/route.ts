import { vivaRoute } from '@/app/api/v1/viva-route';
import { MAX_DOCUMENT_BYTES } from '@/modules/onboarding';
import { readUpload } from '@/shared/http/upload';

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v : undefined;
};

export const GET = vivaRoute({ run: ({ c, user }) => c.onboarding.documents.listMine(user) });

/** multipart: type, slot, file, and nidNumber (NID) or title and year (certificate). The service checks all of it. */
export const POST = vivaRoute({
  status: 201,
  post: true,
  run: async ({ c, user, request }) => {
    const upload = await readUpload(request, 'file', MAX_DOCUMENT_BYTES);
    if (!upload.ok) return upload;
    const { form, file } = upload.value;
    return c.onboarding.documents.upload(user, {
      type: text(form, 'type') ?? '',
      slot: Number(text(form, 'slot')),
      nidNumber: text(form, 'nidNumber'),
      claim: { title: text(form, 'title'), year: Number(text(form, 'year')) },
      file,
    });
  },
});
