// AI providers, fallback order and daily limits (ADR-006). Keys come from the environment only.
// Model ids checked against the providers' public docs on 2026-12-05, not in any account console.
import {
  PURPOSES,
  type AiConfig,
  type ApiKeyEnv,
  type ProviderConfig,
  type Purpose,
} from './src/shared/ai/types';

const GROQ = {
  baseUrl: 'https://api.groq.com/openai/v1',
  apiKeyEnv: 'GROQ_API_KEY',
  freeTier: true,
  approvedForRealData: false,
  dailyRequestLimit: 1000,
  dailyTokenLimit: 200_000,
  resetTz: 'UTC',
} as const;

const UNLIMITED_TOKENS = Number.MAX_SAFE_INTEGER;
/** quota_usage.requests is a 4-byte integer, and so is the cap compared with it. */
const UNLIMITED_REQUESTS = 2_147_483_647;

/** In fallback order. */
const PROVIDERS: ProviderConfig[] = [
  { ...GROQ, id: 'groq-gpt-oss-120b', model: 'openai/gpt-oss-120b' },
  { ...GROQ, id: 'groq-gpt-oss-20b', model: 'openai/gpt-oss-20b' },
  // A Groq "preview" model: may be withdrawn at short notice.
  { ...GROQ, id: 'groq-qwen', model: 'qwen/qwen3.8-27b' },
  {
    id: 'gemini-flash-lite',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    apiKeyEnv: 'GEMINI_API_KEY',
    model: 'gemini-3.5-flash-lite',
    freeTier: true,
    approvedForRealData: false,
    dailyRequestLimit: 500,
    dailyTokenLimit: UNLIMITED_TOKENS, // no daily token limit recorded in ADR-006
    resetTz: 'America/Los_Angeles',
  },
];

/**
 * Local model, opt-in (dev only, when OLLAMA_BASE_URL is set), at most 2 GB (qwen3:1.7b ≈ 1.4 GB). Its memory limits are Ollama
 * server settings, not request fields: see .env.example.
 */
const ollama = (baseUrl: string): ProviderConfig => ({
  id: 'ollama',
  baseUrl,
  apiKeyEnv: null,
  model: 'qwen3:1.7b',
  freeTier: false,
  approvedForRealData: false,
  dailyRequestLimit: UNLIMITED_REQUESTS,
  dailyTokenLimit: UNLIMITED_TOKENS,
  resetTz: 'UTC',
});

export function buildAiConfig(env: {
  dataClass: AiConfig['dataClass'];
  appEnv: 'dev' | 'test' | 'staging' | 'demo';
  keys: Partial<Record<ApiKeyEnv, string | undefined>>;
  ollamaBaseUrl?: string;
  /** The fake transport needs no keys, so every provider is routed (E2E runs in APP_ENV=test with no keys). */
  fake?: boolean;
}): AiConfig {
  const providers = [
    ...PROVIDERS,
    // Opt-in: a small local model times out and returns no JSON often enough to hurt more than help as a default fallback.
    ...(env.appEnv === 'dev' && env.ollamaBaseUrl ? [ollama(env.ollamaBaseUrl)] : []),
  ];
  // A provider without its key is never routed.
  const routed = providers.filter((p) => env.fake || !p.apiKeyEnv || env.keys[p.apiKeyEnv]).map((p) => p.id);
  return {
    dataClass: env.dataClass,
    providers,
    routes: Object.fromEntries(PURPOSES.map((p) => [p, routed])) as Record<Purpose, string[]>,
    // Shadow mode until each purpose passes its evaluation gate (ADR-006).
    shadow: { 'screening.fit': true, 'written.score': true, 'voice.score': true },
  };
}

/** Speech-to-text (ADR-007): Groq's free tier is about 2,000 requests and 28,800 audio-seconds a day. */
export const STT_PROVIDER: ProviderConfig = {
  ...GROQ,
  id: 'groq-whisper',
  model: 'whisper-large-v3',
  dailyRequestLimit: 2000,
  dailyTokenLimit: UNLIMITED_TOKENS,
  dailyAudioSecondsLimit: 28_800,
};
