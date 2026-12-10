import { describe, expect, it } from 'vitest';
import {
  MAX_SECONDS,
  initialState,
  pickMimeType,
  reduce,
  voiceFor,
  type RecorderEvent,
  type RecorderState,
} from './voice-recorder-state';

const clip = { blob: new Blob(['audio'], { type: 'audio/webm' }), idempotencyKey: 'k1' };
const run = (from: RecorderState, ...events: RecorderEvent[]) => events.reduce(reduce, from);
const recorded: RecorderState = { status: 'recorded', clip };
const failed: RecorderState = { status: 'upload-failed', clip };

describe('voice recorder state', () => {
  it('asks for the microphone first', () => {
    expect(initialState).toEqual({ status: 'needs-permission' });
    expect(run(initialState, { type: 'granted' })).toEqual({ status: 'idle' });
    expect(run(initialState, { type: 'denied' })).toEqual({ status: 'permission-denied' });
    expect(run({ status: 'permission-denied' }, { type: 'granted' })).toEqual({ status: 'idle' });
  });

  it('does not record while permission is denied', () => {
    expect(run({ status: 'permission-denied' }, { type: 'record' })).toEqual({ status: 'permission-denied' });
  });

  it('retries a failed upload with the same blob and idempotency key', () => {
    const next = run(failed, { type: 'upload' });
    expect(next).toEqual({ status: 'uploading', clip });
    expect(next.status === 'uploading' && next.clip.blob).toBe(clip.blob);
  });

  it('keeps the audio when an upload fails', () => {
    expect(run(recorded, { type: 'upload' }, { type: 'upload-error' })).toEqual(failed);
  });

  it('re-records from recorded', () => {
    expect(run(recorded, { type: 'record' })).toEqual({ status: 'recording', seconds: 0 });
  });

  it('ends at 120 seconds with a recorded answer', () => {
    expect(MAX_SECONDS).toBe(120);
    const full = run({ status: 'idle' }, { type: 'record' }, { type: 'tick', seconds: 121 });
    // The state stays "recording" until MediaRecorder hands over the blob; the count never passes the limit.
    expect(full).toEqual({ status: 'recording', seconds: MAX_SECONDS });
    expect(run(full, { type: 'stopped', clip })).toEqual(recorded);
  });

  it('goes back to idle when nothing was captured', () => {
    const empty = { blob: new Blob([]), idempotencyKey: 'k2' };
    expect(run({ status: 'recording', seconds: 1 }, { type: 'stopped', clip: empty })).toEqual({
      status: 'idle',
    });
  });

  it('ignores further record events once uploaded', () => {
    const uploaded = run(recorded, { type: 'upload' }, { type: 'upload-ok' });
    expect(uploaded).toEqual({ status: 'uploaded' });
    for (const e of [
      { type: 'record' },
      { type: 'tick', seconds: 3 },
      { type: 'stopped', clip },
      { type: 'restored', clip },
      { type: 'upload' },
      { type: 'denied' },
    ] satisfies RecorderEvent[]) {
      expect(run(uploaded, e)).toBe(uploaded);
    }
  });

  it('restores a saved answer after a reload without needing the microphone', () => {
    for (const status of ['needs-permission', 'permission-denied', 'idle'] as const) {
      expect(run({ status }, { type: 'restored', clip })).toEqual(recorded);
    }
  });

  it('does not let a late restore replace a newer recording', () => {
    const recording: RecorderState = { status: 'recording', seconds: 4 };
    expect(run(recording, { type: 'restored', clip })).toBe(recording);
  });

  it('keeps the recorded answer if the microphone is refused on re-record', () => {
    expect(run(recorded, { type: 'denied' })).toBe(recorded);
  });

  it('ignores a second submit while uploading', () => {
    const uploading: RecorderState = { status: 'uploading', clip };
    expect(run(uploading, { type: 'upload' })).toBe(uploading);
    expect(run(uploading, { type: 'record' })).toBe(uploading);
  });
});

describe('pickMimeType', () => {
  it('takes the first supported type in order', () => {
    expect(pickMimeType(() => true)).toBe('audio/webm;codecs=opus');
    expect(pickMimeType((t) => t !== 'audio/webm;codecs=opus')).toBe('audio/ogg;codecs=opus');
    expect(pickMimeType((t) => t === 'audio/mp4')).toBe('audio/mp4');
  });
  it('returns undefined when none is supported', () => {
    expect(pickMimeType(() => false)).toBeUndefined();
  });
});

describe('voiceFor', () => {
  const voices = [{ lang: 'en-US' }, { lang: 'bn_BD' }];
  it('matches the locale language, whatever the region separator', () => {
    expect(voiceFor(voices, 'bn')).toBe(voices[1]);
    expect(voiceFor(voices, 'en')).toBe(voices[0]);
  });
  it('finds nothing when there is no voice for the locale', () => {
    expect(voiceFor([{ lang: 'en-GB' }], 'bn')).toBeUndefined();
  });
});
