import { describe, expect, it } from 'vitest';
import { assistantChatReplySchema, practiceFeedbackSchema } from './assistant-schemas';
import { fakeScript } from './fake-script';
import { createRecordingTransport } from './recording-transport';

describe('fake script for assistant and practice', () => {
  it('cites the first chunk marker, or the status block', () => {
    const a = assistantChatReplySchema.parse(
      JSON.parse(fakeScript('assistant.chat', 'x [chunk:abc-1] y [chunk:z]')),
    );
    expect(a.usedChunkIds).toEqual(['abc-1']);
    const s = assistantChatReplySchema.parse(
      JSON.parse(fakeScript('assistant.chat', '[chunk:status]\nApplied')),
    );
    expect(s.usedChunkIds).toEqual(['status']);
  });
  it('says it does not know when there is no marker', () => {
    const a = assistantChatReplySchema.parse(JSON.parse(fakeScript('assistant.chat', 'hello')));
    expect(a.usedChunkIds).toEqual([]);
  });
  it('returns valid practice feedback', () => {
    expect(() =>
      practiceFeedbackSchema.parse(JSON.parse(fakeScript('practice.feedback', '{}'))),
    ).not.toThrow();
  });
  it('rejects feedback with the wrong shape', () => {
    expect(
      practiceFeedbackSchema.safeParse({
        strengths: ['a'],
        improvements: ['a', 'b'],
        ratings: { relevance: 5, reasoning: 0, example: 0 },
      }).success,
    ).toBe(false);
  });
});

describe('createRecordingTransport', () => {
  it('records the full messages of every call and still replies', async () => {
    const { transport, calls } = createRecordingTransport();
    const messages = [
      { role: 'system' as const, content: 'rules' },
      { role: 'user' as const, content: '[chunk:c1] text' },
    ];
    const r = await transport.chat({} as never, messages, {
      purpose: 'assistant.chat',
      input: '[chunk:c1] text',
      maxTokens: 10,
      timeoutMs: 10,
    });
    expect(JSON.parse(r.content).usedChunkIds).toEqual(['c1']);
    messages[1]!.content = 'changed';
    expect(calls).toEqual([
      {
        purpose: 'assistant.chat',
        messages: [
          { role: 'system', content: 'rules' },
          { role: 'user', content: '[chunk:c1] text' },
        ],
      },
    ]);
  });
});
