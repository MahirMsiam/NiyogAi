import { z } from 'zod';
import { DomainError, err, ok, type Result } from '@/shared/kernel';
import { PURPOSES, type AiConfig } from './types';

const providerSchema = z.object({
  id: z.string().min(1),
  baseUrl: z.url(),
  apiKeyEnv: z.enum(['GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY']).nullable(),
  model: z.string().min(1),
  freeTier: z.boolean(),
  approvedForRealData: z.boolean(),
  dailyRequestLimit: z.number().int().positive().max(2_147_483_647),
  dailyTokenLimit: z.number().int().positive(),
  dailyAudioSecondsLimit: z.number().int().positive().optional(),
  resetTz: z.enum(['UTC', 'America/Los_Angeles']),
});

const schema = z.object({
  dataClass: z.enum(['synthetic', 'real']),
  providers: z.array(providerSchema),
  routes: z.record(z.enum(PURPOSES), z.array(z.string())),
  shadow: z.partialRecord(z.enum(PURPOSES), z.boolean()),
});

const invalid = (message: string) => err(new DomainError('validation_failed', message));

export function validateAiConfig(c: AiConfig, dataClass: AiConfig['dataClass']): Result<AiConfig> {
  const parsed = schema.safeParse(c);
  if (!parsed.success) return invalid(`Invalid AI config: ${z.prettifyError(parsed.error)}`);
  if (c.dataClass !== dataClass) return invalid('AI config data class does not match the environment.');
  const ids = new Set(c.providers.map((p) => p.id));
  const unknown = Object.values(c.routes)
    .flat()
    .find((id) => !ids.has(id));
  if (unknown) return invalid(`A route names an unknown provider: ${unknown}`);
  // ADR-006: with real data, every configured provider (routed or not) must be approved and paid.
  const unsafe = c.providers.find((p) => !p.approvedForRealData || p.freeTier);
  if (dataClass === 'real' && unsafe) {
    return invalid(`AI_DATA_CLASS=real, but provider ${unsafe.id} is not approved for real data.`);
  }
  return ok(c);
}
