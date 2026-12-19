import type { ZodType } from 'zod';
import type { DomainError, Result } from '@/shared/kernel';

export const PURPOSES = [
  'screening.fit',
  'written.score',
  'voice.score',
  'feedback.write',
  'assistant.chat',
  'practice.feedback',
  'eval.run',
] as const;
export type Purpose = (typeof PURPOSES)[number];

export type BudgetClass = 'evaluation' | 'assistant' | 'practice' | 'offline_eval';

export const BUDGET_SHARES: Record<BudgetClass, number> = {
  evaluation: 0.6,
  assistant: 0.2,
  practice: 0.1,
  offline_eval: 0.1,
};

export const BUDGET_CLASS: Record<Purpose, BudgetClass> = {
  'screening.fit': 'evaluation',
  'written.score': 'evaluation',
  'voice.score': 'evaluation',
  'feedback.write': 'evaluation',
  'assistant.chat': 'assistant',
  'practice.feedback': 'practice',
  'eval.run': 'offline_eval',
};

export type ApiKeyEnv = 'GROQ_API_KEY' | 'GEMINI_API_KEY' | 'OPENROUTER_API_KEY';

export type ProviderConfig = {
  id: string;
  baseUrl: string;
  apiKeyEnv: ApiKeyEnv | null;
  model: string;
  freeTier: boolean;
  approvedForRealData: boolean;
  dailyRequestLimit: number;
  dailyTokenLimit: number;
  /** Speech-to-text providers only (ADR-007). */
  dailyAudioSecondsLimit?: number;
  resetTz: 'UTC' | 'America/Los_Angeles';
};

export type AiConfig = {
  dataClass: 'synthetic' | 'real';
  providers: ProviderConfig[];
  /** Provider ids, in fallback order. */
  routes: Record<Purpose, string[]>;
  shadow: Partial<Record<Purpose, boolean>>;
};

/** Not in PURPOSES: it has its own provider and no prompt (04 §6). Budget class `evaluation`. */
export const STT_PURPOSE = 'voice.stt';

export type Prompt = { id: string; version: number; purpose: Purpose; system: string };

/** `quota_deferred` carries details.retryAt; every other failure is `conflict` with details.kind. */
export type AiError = DomainError;
export type AiFailureKind = 'invalid_output' | 'timeout' | 'provider_error' | 'all_providers_exhausted';

export interface LlmPort {
  complete<T>(req: {
    purpose: Purpose;
    prompt: Prompt;
    input: string;
    schema: ZodType<T>;
    maxTokens: number;
    correlationId: string;
    jobId?: string;
  }): Promise<
    Result<{ value: T; aiCallId: string; provider: string; model: string; promptVersion: string }, AiError>
  >;
}

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export interface ChatTransport {
  chat(
    p: ProviderConfig,
    messages: ChatMessage[],
    opts: { purpose: Purpose; input: string; maxTokens: number; timeoutMs: number },
  ): Promise<{ content: string; usage: { input: number; output: number } }>;
}
