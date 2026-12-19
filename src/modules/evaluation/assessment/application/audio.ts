import { and, eq } from 'drizzle-orm';
import type { Pipeline } from '@/modules/pipeline';
import type { SttPort } from '@/shared/ai';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { makeEvent, type DomainEvent, type EventPublisher } from '@/shared/jobs';
import { DomainError, err, ok, SYSTEM, type Clock, type Result } from '@/shared/kernel';
import type { FileStore } from '@/shared/storage';
import { countWords } from '../domain/words';
import { isOpen } from '../domain/timer';
import { assessmentAttempts, responses } from '../infrastructure/schema';
import { VOICE_GRACE_MS } from './attempts';

export const MAX_AUDIO_BYTES = 5_242_880;
/** A shorter transcript is treated as silence. */
const MIN_WORDS = 3;
const MAX_UPLOADS_PER_QUESTION = 3;

export type AudioDeps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  publisher: EventPublisher;
  pipeline: Pick<Pipeline, 'getForAssessment' | 'lockStatus'>;
  files: FileStore;
  stt: SttPort;
};

const ascii = (b: Uint8Array, from: number, text: string) =>
  b.length >= from + text.length && [...text].every((c, i) => b[from + i] === c.charCodeAt(0));

/** The container type by file signature: the client's Content-Type and file name are never trusted. */
export function sniffAudio(b: Uint8Array): 'audio/webm' | 'audio/ogg' | 'audio/mp4' | null {
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm';
  if (ascii(b, 0, 'OggS')) return 'audio/ogg';
  if (ascii(b, 4, 'ftyp')) return 'audio/mp4';
  return null;
}

const notFound = () => new DomainError('not_found', 'Question not found');
const invalid = (message: string) => new DomainError('validation_failed', message);

export function assessmentAudioService(deps: AudioDeps) {
  /** Stores a voice answer for stage 3, replacing an earlier one. Transcription happens later. */
  async function putAudio(
    user: { id: string },
    applicationId: string,
    questionId: string,
    upload: { bytes: Uint8Array },
  ): Promise<Result<{ status: 'received' }>> {
    const app = await deps.pipeline.getForAssessment(applicationId);
    if (!app || app.userId !== user.id) return err(notFound());
    const { bytes } = upload;
    if (bytes.length === 0 || bytes.length > MAX_AUDIO_BYTES)
      return err(invalid('The audio must be between 1 byte and 5 MB'));
    const mime = sniffAudio(bytes);
    if (!mime) return err(invalid('Upload a webm, ogg or mp4 recording'));

    try {
      return ok(
        await withTx(deps.db, async (tx) => {
          const status = await deps.pipeline.lockStatus(tx, applicationId);
          const [a] = await tx
            .select()
            .from(assessmentAttempts)
            .where(and(eq(assessmentAttempts.applicationId, applicationId), eq(assessmentAttempts.stage, 3)))
            .for('update');
          if (!a || !a.questionIds.includes(questionId)) throw notFound();
          const now = deps.clock.now();
          if (
            status !== 'assessment_in_progress' ||
            a.status !== 'in_progress' ||
            !isOpen(a.deadlineAt, now, VOICE_GRACE_MS)
          )
            throw new DomainError('conflict', 'This stage is closed');
          // D2: after the stage timer, the upload is accepted but flagged.
          const late = !isOpen(a.deadlineAt, now);
          // Each upload reserves speech-to-text budget shared by everyone, so a question takes only a few.
          const counts = (a.integrity.audioUploads ?? {}) as Record<string, number>;
          if ((counts[questionId] ?? 0) >= MAX_UPLOADS_PER_QUESTION)
            throw new DomainError('rate_limited', 'Too many recordings for this question');
          await tx
            .update(assessmentAttempts)
            .set({
              integrity: {
                ...a.integrity,
                audioUploads: { ...counts, [questionId]: (counts[questionId] ?? 0) + 1 },
                ...(late && { lateUploads: Number(a.integrity.lateUploads ?? 0) + 1 }),
              },
            })
            .where(eq(assessmentAttempts.id, a.id));

          const [old] = await tx
            .select({ audioFileId: responses.audioFileId })
            .from(responses)
            .where(and(eq(responses.attemptId, a.id), eq(responses.questionId, questionId)))
            .for('update');
          const { fileId } = await deps.files.put(tx, { ownerModule: 'evaluation', bytes, mime });
          const row = { audioFileId: fileId, transcript: null, status: 'received' as const };
          const [saved] = await tx
            .insert(responses)
            .values({ attemptId: a.id, questionId, ...row })
            .onConflictDoUpdate({ target: [responses.attemptId, responses.questionId], set: row })
            .returning({ id: responses.id });
          if (old?.audioFileId) await deps.files.delete(tx, old.audioFileId);
          const actor = { type: 'candidate' as const, id: user.id };
          await deps.publisher.publish(
            tx,
            makeEvent('AudioUploaded', actor, { applicationId, responseId: saved!.id }, deps.clock),
          );
          await deps.audit.append(tx, {
            actor,
            action: 'assessment.audio_received',
            entityType: 'application',
            entityId: applicationId,
            data: { questionId, late },
          });
          return { status: 'received' as const };
        }),
      );
    } catch (e) {
      if (e instanceof DomainError) return err(e);
      throw e;
    }
  }

  /** Handler `evaluation.transcribe`. The slow call comes first; writes on `tx` come last. */
  async function transcribe(event: DomainEvent, tx: Tx): Promise<void> {
    const { applicationId, responseId } = event.payload as { applicationId: string; responseId: string };
    const [r] = await deps.db.select().from(responses).where(eq(responses.id, responseId));
    if (r?.status !== 'received' || !r.audioFileId) return;
    const app = await deps.pipeline.getForAssessment(applicationId);
    const file = await deps.files.get(r.audioFileId);
    if (!app || !file) return;

    const result = await deps.stt.transcribe({
      audio: file.bytes,
      mime: file.mime,
      languageHint: app.locale,
      correlationId: event.correlationId,
    });
    if (!result.ok) {
      if (result.error.code !== 'quota_deferred') throw result.error;
      // A new event: this one is marked processed when we return. Never a failure.
      await deps.publisher.publish(
        tx,
        makeEvent('AudioTranscriptionDeferred', SYSTEM, { applicationId, responseId }, deps.clock),
        { startAfter: result.error.details!.retryAt as Date },
      );
      return;
    }

    const { text } = result.value;
    const status = countWords(text) < MIN_WORDS ? ('no_speech' as const) : ('transcribed' as const);
    // Only if the answer was not replaced while we were listening.
    const done = await tx
      .update(responses)
      .set({ transcript: text, status })
      .where(
        and(
          eq(responses.id, responseId),
          eq(responses.audioFileId, r.audioFileId),
          eq(responses.status, 'received'),
        ),
      )
      .returning({ id: responses.id });
    if (!done.length) return;
    await deps.publisher.publish(
      tx,
      makeEvent('AudioTranscribed', SYSTEM, { applicationId, responseId, status }, deps.clock),
    );
  }

  return { putAudio, transcribe };
}
