import { createHash } from 'node:crypto';
import OpenAI, { APIConnectionTimeoutError, toFile, type ClientOptions } from 'openai';
import { DomainError, err, ok, type Clock, type Locale, type Result } from '@/shared/kernel';
import { logger } from '@/shared/observability/logger';
import { createDbStore, type AiStore } from './gateway';
import { nextReset } from './quota';
import { STT_PURPOSE, type AiError, type BudgetClass, type ApiKeyEnv, type ProviderConfig } from './types';
import type { Db } from '@/shared/db/client';

const TIMEOUT_MS = 60_000;
/** Taken before the call; the real duration replaces it afterwards (ADR-007). */
export const RESERVED_AUDIO_SECONDS = 120;

export type SttResult = {
  text: string;
  language: string;
  durationSec: number;
  aiCallId: string;
  provider: string;
  model: string;
};

export interface SttPort {
  transcribe(req: {
    audio: Uint8Array;
    mime: string;
    languageHint: Locale;
    correlationId: string;
    /** Whose budget the call spends; live voice answers use the default, practice passes 'practice'. */
    budgetClass?: BudgetClass;
  }): Promise<Result<SttResult, AiError>>;
}

export interface SttTransport {
  transcribe(
    p: ProviderConfig,
    req: { audio: Uint8Array; mime: string; language: Locale; timeoutMs: number },
  ): Promise<{ text: string; language: string; durationSec: number }>;
}

const EXTENSION: Record<string, string> = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4' };

/** Groq's OpenAI-compatible transcription endpoint, through the installed SDK. */
export function createOpenAiSttTransport(deps: {
  keys: Partial<Record<ApiKeyEnv, string | undefined>>;
  fetch?: ClientOptions['fetch'];
}): SttTransport {
  return {
    async transcribe(p, req) {
      const client = new OpenAI({
        baseURL: p.baseUrl,
        apiKey: (p.apiKeyEnv && deps.keys[p.apiKeyEnv]) || 'none',
        organization: null,
        project: null,
        maxRetries: 0,
        timeout: req.timeoutMs,
        fetch: deps.fetch,
        logLevel: 'off',
      });
      const r = await client.audio.transcriptions
        .create({
          model: p.model,
          file: await toFile(req.audio, `answer.${EXTENSION[req.mime] ?? 'webm'}`, { type: req.mime }),
          language: req.language,
          temperature: 0,
          response_format: 'verbose_json',
        })
        .catch((e: unknown) => {
          if (e instanceof APIConnectionTimeoutError) e.name = 'APIConnectionTimeoutError';
          throw e;
        });
      return { text: r.text, language: r.language, durationSec: r.duration };
    },
  };
}

/** For dev and tests only: refuses to exist anywhere else, like AI_FAKE. */
export function createFakeSttTransport(
  appEnv: string,
  script: (audio: Uint8Array, language: Locale) => { text: string; durationSec: number } = (
    audio,
    language,
  ) => ({
    text:
      language === 'bn' ? 'আমি রোগীর কথা মন দিয়ে শুনি এবং শান্ত থাকি' : 'I listen to the patient and stay calm',
    durationSec: Math.max(1, Math.ceil(audio.length / 4000)),
  }),
): SttTransport {
  if (appEnv !== 'dev' && appEnv !== 'test')
    throw new Error('The fake STT is only allowed when APP_ENV is dev or test');
  return {
    async transcribe(_p, req) {
      return { ...script(req.audio, req.language), language: req.language };
    },
  };
}

export function createSttPort(deps: {
  store: AiStore;
  provider: ProviderConfig;
  dataClass: 'synthetic' | 'real';
  clock: Clock;
  transport: SttTransport;
}): SttPort {
  const { store, provider: p, clock, transport } = deps;
  // ADR-006: real data may only go to an approved, paid provider.
  if (deps.dataClass === 'real' && (!p.approvedForRealData || p.freeTier))
    throw new DomainError(
      'validation_failed',
      `AI_DATA_CLASS=real, but provider ${p.id} is not approved for real data.`,
    );

  return {
    async transcribe({ audio, mime, languageHint, correlationId, budgetClass = 'evaluation' }) {
      const base = {
        purpose: STT_PURPOSE,
        promptVersion: '1',
        inputHash: createHash('sha256').update(audio).digest('hex'),
        correlationId,
        provider: p.id,
        model: p.model,
        inputTokens: 0,
        outputTokens: 0,
      };
      const now = clock.now();
      const reservation = await store.reserve(p, budgetClass, 0, now, RESERVED_AUDIO_SECONDS);
      if (!reservation) {
        await store.log({ ...base, latencyMs: 0, outcome: 'quota_deferred' });
        return err(
          new DomainError('quota_deferred', 'STT quota is used up.', { retryAt: nextReset(p, now) }),
        );
      }
      const started = clock.now().getTime();
      try {
        const r = await transport.transcribe(p, {
          audio,
          mime,
          language: languageHint,
          timeoutMs: TIMEOUT_MS,
        });
        const durationSec = Math.ceil(r.durationSec);
        await store.commit(reservation, 0, durationSec);
        const aiCallId = await store.log({
          ...base,
          latencyMs: clock.now().getTime() - started,
          outcome: 'ok',
        });
        return ok({
          text: r.text,
          language: r.language,
          durationSec,
          aiCallId,
          provider: p.id,
          model: p.model,
        });
      } catch (e) {
        // The reservation stays spent: the provider may have counted the request.
        const { name, status } = e as { name?: string; status?: number };
        const timeout = name === 'APIConnectionTimeoutError';
        logger.warn({ provider: p.id, purpose: STT_PURPOSE, errorType: name, status }, 'STT call failed');
        await store.log({
          ...base,
          latencyMs: clock.now().getTime() - started,
          outcome: timeout ? 'timeout' : 'error',
        });
        const kind = timeout ? 'timeout' : 'provider_error';
        return err(new DomainError('conflict', `STT call failed: ${kind}`, { kind }));
      }
    },
  };
}

export const createSttGateway = (deps: Omit<Parameters<typeof createSttPort>[0], 'store'> & { db: Db }) =>
  createSttPort({ ...deps, store: createDbStore(deps.db) });
