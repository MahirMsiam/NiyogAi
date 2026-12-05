import { describe, expect, it } from 'vitest';
import { createOpenAiTransport } from './openai-compatible';
import type { ProviderConfig } from './types';

const p: ProviderConfig = {
  id: 'groq',
  baseUrl: 'https://example.test/openai/v1',
  apiKeyEnv: 'GROQ_API_KEY',
  model: 'some-model',
  freeTier: true,
  approvedForRealData: false,
  dailyRequestLimit: 1,
  dailyTokenLimit: 1,
  resetTz: 'UTC',
};
const opts = { purpose: 'screening.fit', input: 'x', maxTokens: 70, timeoutMs: 30_000 } as const;

function stub(status: number, body: unknown) {
  const requests: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({
      url: String(url),
      auth: new Headers(init?.headers).get('authorization'),
      body: JSON.parse(String(init?.body)),
    });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  return { requests, transport: createOpenAiTransport({ keys: { GROQ_API_KEY: 'secret' }, fetch }) };
}

describe('OpenAI-compatible transport', () => {
  it('sends temperature 0 and JSON mode, and returns content with usage', async () => {
    const { requests, transport } = stub(200, {
      choices: [{ message: { content: '{"a":1}' } }],
      usage: { prompt_tokens: 11, completion_tokens: 4 },
    });
    const r = await transport.chat(p, [{ role: 'user', content: 'hi' }], opts);
    expect(r).toEqual({ content: '{"a":1}', usage: { input: 11, output: 4 } });
    expect(requests[0]!.url).toBe('https://example.test/openai/v1/chat/completions');
    expect(requests[0]!.auth).toBe('Bearer secret');
    expect(requests[0]!.body).toMatchObject({
      model: 'some-model',
      temperature: 0,
      max_tokens: 70,
      response_format: { type: 'json_object' },
    });
  });

  it('names a real SDK timeout, which the gateway records as timeout', async () => {
    const hang = (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')));
      });
    const transport = createOpenAiTransport({ keys: {}, fetch: hang });
    await expect(
      transport.chat(p, [{ role: 'user', content: 'hi' }], { ...opts, timeoutMs: 20 }),
    ).rejects.toMatchObject({ name: 'APIConnectionTimeoutError' });
  });

  it('does not retry on a server error', async () => {
    const { requests, transport } = stub(500, { error: { message: 'down' } });
    await expect(transport.chat(p, [{ role: 'user', content: 'hi' }], opts)).rejects.toThrow();
    expect(requests).toHaveLength(1);
  });
});
