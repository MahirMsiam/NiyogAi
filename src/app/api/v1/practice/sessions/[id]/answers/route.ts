import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';
import { MAX_AUDIO_BYTES, sniffAudio } from '@/modules/evaluation';
import { readUpload } from '@/shared/http/upload';
import { DomainError, err } from '@/shared/kernel';

const fields = z.object({ questionId: z.string().uuid(), lang: z.enum(['bn', 'en']) }).strict();
const invalid = (message: string) => err(new DomainError('validation_failed', message));

/** Multipart: an `audio` file, `questionId` and `lang`. The audio is transcribed in memory and never stored. */
export const POST = vivaRoute({
  post: true,
  run: async ({ c, user, params, request }) => {
    const id = z.string().uuid().safeParse(params.id);
    if (!id.success) return err(new DomainError('not_found', 'Practice session not found'));
    const upload = await readUpload(request, 'audio', MAX_AUDIO_BYTES);
    if (!upload.ok) return upload;
    const parsed = fields.safeParse(
      Object.fromEntries([...upload.value.form].filter(([, v]) => typeof v === 'string')),
    );
    if (!parsed.success) return invalid('Send questionId and lang with the audio');
    const mime = sniffAudio(upload.value.file.bytes);
    if (!mime) return invalid('Upload a webm, ogg or mp4 recording');
    return c.assistant.practice.answer(user, id.data, {
      ...parsed.data,
      audio: upload.value.file.bytes,
      mime,
    });
  },
});
