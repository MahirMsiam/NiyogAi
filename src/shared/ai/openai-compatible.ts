import OpenAI, { APIConnectionTimeoutError, type ClientOptions } from 'openai';
import type { ApiKeyEnv, ChatTransport } from './types';

/** One client for every OpenAI-compatible provider (ADR-006). Retries belong to the job. */
export function createOpenAiTransport(deps: {
  keys: Partial<Record<ApiKeyEnv, string | undefined>>;
  fetch?: ClientOptions['fetch'];
}): ChatTransport {
  return {
    async chat(p, messages, opts) {
      const client = new OpenAI({
        baseURL: p.baseUrl,
        // The SDK insists on a key; Ollama ignores it. Null stops it reading OPENAI_* env vars.
        apiKey: (p.apiKeyEnv && deps.keys[p.apiKeyEnv]) || 'none',
        organization: null,
        project: null,
        maxRetries: 0,
        timeout: opts.timeoutMs,
        fetch: deps.fetch,
        logLevel: 'off',
      });
      const r = await client.chat.completions
        .create({
          model: p.model,
          messages,
          temperature: 0,
          max_tokens: opts.maxTokens,
          response_format: { type: 'json_object' },
        })
        .catch((e: unknown) => {
          // The SDK leaves `name` as "Error", and a minified build can rename its classes.
          if (e instanceof APIConnectionTimeoutError) e.name = 'APIConnectionTimeoutError';
          throw e;
        });
      return {
        content: r.choices[0]?.message.content ?? '',
        usage: { input: r.usage?.prompt_tokens ?? 0, output: r.usage?.completion_tokens ?? 0 },
      };
    },
  };
}
