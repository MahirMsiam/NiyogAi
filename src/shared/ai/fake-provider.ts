import type { ChatTransport, ProviderConfig, Purpose } from './types';

/** Deterministic transport for tests: the script returns the reply text, or throws. */
export function createFakeTransport(
  script: (purpose: Purpose, input: string, provider: ProviderConfig) => string,
): ChatTransport {
  return {
    async chat(p, messages, opts) {
      const content = script(opts.purpose, opts.input, p);
      const sent = messages.reduce((n, m) => n + m.content.length, 0);
      return {
        content,
        usage: { input: Math.ceil(sent / 4), output: Math.ceil(content.length / 4) },
      };
    },
  };
}
