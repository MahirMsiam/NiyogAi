import { describe, expect, it } from 'vitest';
import { STT_PROVIDER } from '../../../ai.config';
import type { Clock } from '@/shared/kernel';
import type { AiCallRecord, AiStore } from './gateway';
import { createFakeSttTransport, createSttPort, RESERVED_AUDIO_SECONDS, type SttTransport } from './stt';

const clock: Clock = { now: () => new Date('2026-12-01T10:00:00Z') };

function setup(opts: { quota?: boolean; transport?: SttTransport } = {}) {
  const calls: AiCallRecord[] = [];
  const events: string[] = [];
  const classes: string[] = [];
  const store: AiStore = {
    reserve: async (p, budgetClass, estTokens, _now, audio) => {
      events.push(`reserve:${audio}`);
      classes.push(budgetClass);
      return opts.quota === false
        ? null
        : { providerId: p.id, day: '2026-12-01', budgetClass, estTokens, estAudioSeconds: audio };
    },
    commit: async (_r, _t, usedAudio) => void events.push(`commit:${usedAudio}`),
    log: async (c) => (calls.push(c), `call-${calls.length}`),
  };
  const transport =
    opts.transport ?? createFakeSttTransport('test', () => ({ text: 'one two three', durationSec: 29.4 }));
  const port = createSttPort({ store, provider: STT_PROVIDER, dataClass: 'synthetic', clock, transport });
  const run = (budgetClass?: 'practice') =>
    port.transcribe({
      audio: new Uint8Array(10),
      mime: 'audio/webm',
      languageHint: 'en',
      correlationId: 'c',
      budgetClass,
    });
  return { run, calls, events, classes };
}

describe('STT port (UNIT-STT)', () => {
  it('reserves 120 s, commits the real duration and logs voice.stt', async () => {
    const { run, calls, events } = setup();
    const r = await run();
    expect(r).toMatchObject({
      ok: true,
      value: { text: 'one two three', durationSec: 30, provider: 'groq-whisper' },
    });
    expect(events).toEqual([`reserve:${RESERVED_AUDIO_SECONDS}`, 'commit:30']);
    expect(calls).toMatchObject([{ purpose: 'voice.stt', outcome: 'ok', model: 'whisper-large-v3' }]);
  });

  it('charges the evaluation class unless the caller names another', async () => {
    const { run, classes } = setup();
    await run();
    await run('practice');
    expect(classes).toEqual(['evaluation', 'practice']);
  });

  it('defers, never fails, when the request or audio-seconds limit is used up', async () => {
    const { run, calls } = setup({ quota: false });
    const r = await run();
    expect(r).toMatchObject({ ok: false, error: { code: 'quota_deferred' } });
    expect(calls[0]!.outcome).toBe('quota_deferred');
  });

  it('keeps the reservation and logs an error when the provider fails', async () => {
    const { run, calls, events } = setup({
      transport: {
        transcribe: async () => {
          throw new Error('boom');
        },
      },
    });
    expect(await run()).toMatchObject({ ok: false, error: { details: { kind: 'provider_error' } } });
    expect(events).toEqual([`reserve:${RESERVED_AUDIO_SECONDS}`]);
    expect(calls[0]!.outcome).toBe('error');
  });

  it('refuses the fake outside dev and test', () => {
    expect(() => createFakeSttTransport('staging')).toThrow();
    expect(() => createFakeSttTransport('demo')).toThrow();
    expect(() => createFakeSttTransport('dev')).not.toThrow();
  });

  it('refuses a free-tier provider for real data', () => {
    expect(() =>
      createSttPort({
        store: {} as AiStore,
        provider: STT_PROVIDER,
        dataClass: 'real',
        clock,
        transport: createFakeSttTransport('test'),
      }),
    ).toThrow();
  });
});
