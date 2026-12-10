/** VoiceRecorder states (02 §3). Pure, so it is testable without a browser. */

export const MAX_SECONDS = 120;

const MIME_TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];

/** A finished recording. The key travels with the blob so a retry, even after a reload, is the same request. */
export type Clip = { blob: Blob; idempotencyKey: string };

export type RecorderState =
  | { status: 'needs-permission' | 'permission-denied' | 'idle' | 'uploaded' }
  | { status: 'recording'; seconds: number }
  | { status: 'recorded' | 'uploading' | 'upload-failed'; clip: Clip };

export type RecorderEvent =
  | { type: 'granted' | 'denied' | 'record' | 'upload' | 'upload-ok' | 'upload-error' }
  | { type: 'tick'; seconds: number }
  | { type: 'stopped' | 'restored'; clip: Clip };

export const initialState: RecorderState = { status: 'needs-permission' };

/** Events that make no sense in the current state return it unchanged. */
export function reduce(state: RecorderState, event: RecorderEvent): RecorderState {
  const s = state.status;
  const noClip = s === 'needs-permission' || s === 'permission-denied' || s === 'idle';
  switch (event.type) {
    case 'granted':
      return s === 'needs-permission' || s === 'permission-denied' ? { status: 'idle' } : state;
    case 'denied':
      // Never drops a recording: with a clip in hand the candidate can still submit it.
      return noClip ? { status: 'permission-denied' } : state;
    case 'record':
      // From upload-failed too, so a file the server refuses cannot trap the candidate.
      return s === 'idle' || s === 'recorded' || s === 'upload-failed'
        ? { status: 'recording', seconds: 0 }
        : state;
    case 'tick':
      return s === 'recording' ? { status: s, seconds: Math.min(event.seconds, MAX_SECONDS) } : state;
    case 'stopped':
      if (s !== 'recording') return state;
      return event.clip.blob.size ? { status: 'recorded', clip: event.clip } : { status: 'idle' };
    case 'restored':
      return noClip ? { status: 'recorded', clip: event.clip } : state;
    case 'upload':
      return state.status === 'recorded' || state.status === 'upload-failed'
        ? { status: 'uploading', clip: state.clip }
        : state;
    case 'upload-ok':
      return state.status === 'uploading' ? { status: 'uploaded' } : state;
    case 'upload-error':
      return state.status === 'uploading' ? { status: 'upload-failed', clip: state.clip } : state;
  }
}

export const pickMimeType = (isSupported: (type: string) => boolean) => MIME_TYPES.find(isSupported);

/** Android reports `bn_BD`, desktop browsers `bn-BD`. */
export const voiceFor = <V extends { lang: string }>(voices: V[], locale: string) =>
  voices.find((v) => v.lang.toLowerCase().split(/[-_]/)[0] === locale);
