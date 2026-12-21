import { createFakeTransport } from './fake-provider';
import { fakeScript } from './fake-script';
import type { ChatMessage, ChatTransport, Purpose, ProviderConfig } from './types';

export type RecordedCall = { purpose: Purpose; messages: ChatMessage[] };

/** Test utility: a fake transport that keeps the FULL messages array of every call, for "no text above the level in the prompt" tests. */
export function createRecordingTransport(
  script: (purpose: Purpose, input: string, provider: ProviderConfig) => string = fakeScript,
): { transport: ChatTransport; calls: RecordedCall[] } {
  const inner = createFakeTransport(script);
  const calls: RecordedCall[] = [];
  return {
    calls,
    transport: {
      chat(p, messages, opts) {
        calls.push({ purpose: opts.purpose, messages: messages.map((m) => ({ ...m })) });
        return inner.chat(p, messages, opts);
      },
    },
  };
}
