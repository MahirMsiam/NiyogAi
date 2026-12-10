'use client';

import { Mic, Square, Volume2 } from 'lucide-react';
import { useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from './Button';
import { pendingAudio } from './pending-audio';
import { MAX_SECONDS, initialState, pickMimeType, reduce, voiceFor, type Clip } from './voice-recorder-state';

type Props = {
  applicationId: string;
  questionId: string;
  question: string;
  locale: string;
  /** Resolves `ok` only when the server has the audio: the local copy is deleted on that signal. */
  upload: (
    blob: Blob,
    idempotencyKey: string,
    onProgress: (percent: number) => void,
  ) => Promise<{ ok: boolean }>;
  onUploaded?: () => void;
  /** Shows "ask for a written alternative" when the microphone cannot be used (ASM-06). */
  onRequestWritten?: () => void;
  labels: {
    listen: string;
    needsPermission: string;
    allow: string;
    denied: string;
    tryAgain: string;
    requestWritten: string;
    record: string;
    stop: string;
    reRecord: string;
    ready: string;
    recording: string;
    elapsed: (seconds: number, max: number) => string;
    level: string;
    recorded: string;
    playback: string;
    submit: string;
    uploading: string;
    uploaded: string;
    failed: string;
    retry: string;
    micError: string;
    notSaved: string;
  };
};

/** One instance per question: the key resets all state when the question changes. */
export function VoiceRecorder(props: Props) {
  return <Recorder key={`${props.applicationId}:${props.questionId}`} {...props} />;
}

const subscribeVoices = (onChange: () => void) => {
  window.speechSynthesis?.addEventListener('voiceschanged', onChange);
  return () => window.speechSynthesis?.removeEventListener('voiceschanged', onChange);
};

function Recorder({
  applicationId,
  questionId,
  question,
  locale,
  upload,
  onUploaded,
  onRequestWritten,
  labels,
}: Props) {
  const [state, dispatch] = useReducer(reduce, initialState);
  const [level, setLevel] = useState(0);
  const [progress, setProgress] = useState(0);
  const [micError, setMicError] = useState(false);
  const [notSaved, setNotSaved] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const starting = useRef(false);
  const mounted = useRef(true);
  const audio = useRef<HTMLAudioElement>(null);
  const recordButton = useRef<HTMLButtonElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const canSpeak = useSyncExternalStore(
    subscribeVoices,
    () => !!voiceFor(window.speechSynthesis?.getVoices() ?? [], locale),
    () => false,
  );
  const clip = 'clip' in state ? state.clip : null;

  useEffect(() => {
    pendingAudio.get(applicationId, questionId).then(
      (saved) => saved && dispatch({ type: 'restored', clip: saved }),
      () => {}, // no IndexedDB (some private modes): nothing was saved, so there is nothing to restore
    );
  }, [applicationId, questionId]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.speechSynthesis?.cancel();
      if (recorder.current?.state === 'recording') recorder.current.stop();
    };
  }, []);

  useEffect(() => {
    if (!clip || !audio.current) return;
    const url = URL.createObjectURL(clip.blob);
    audio.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [clip]);

  // The focused button unmounts after "allow" and is disabled while uploading: put keyboard focus back.
  useEffect(() => {
    if (state.status === 'idle') recordButton.current?.focus();
    if (state.status === 'upload-failed') submitButton.current?.focus();
  }, [state.status]);

  const stop = () => {
    if (recorder.current?.state === 'recording') recorder.current.stop();
  };

  /** Returns the microphone stream, or null after telling the candidate why not. */
  async function openMic() {
    setMicError(false);
    try {
      if (!pickMimeType((t) => MediaRecorder.isTypeSupported(t))) throw new Error('unsupported');
      return await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setMicError(true);
      dispatch({ type: 'denied' });
      return null;
    }
  }

  async function allow() {
    const stream = await openMic();
    if (!stream) return;
    stream.getTracks().forEach((t) => t.stop());
    dispatch({ type: 'granted' });
  }

  async function start() {
    if (starting.current) return;
    starting.current = true;
    // Otherwise the question being read aloud ends up in the answer.
    window.speechSynthesis?.cancel();
    const stream = await openMic();
    starting.current = false;
    if (!stream) return;
    const release = () => stream.getTracks().forEach((t) => t.stop());
    if (!mounted.current) return release();

    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, {
        mimeType: pickMimeType((t) => MediaRecorder.isTypeSupported(t)),
        audioBitsPerSecond: 32000,
      });
      rec.start(1000);
    } catch {
      release();
      setMicError(true);
      return;
    }
    recorder.current = rec;
    dispatch({ type: 'record' });

    // The level meter is decoration: recording goes on without it.
    let context: AudioContext | undefined;
    let analyser: AnalyserNode | undefined;
    try {
      context = new AudioContext();
      analyser = context.createAnalyser();
      context.createMediaStreamSource(stream).connect(analyser);
      void context.resume();
    } catch {
      analyser = undefined;
    }
    const samples = new Uint8Array(analyser?.fftSize ?? 0);
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const seconds = Math.floor((Date.now() - startedAt) / 1000);
      dispatch({ type: 'tick', seconds });
      if (analyser) {
        analyser.getByteTimeDomainData(samples);
        setLevel(samples.reduce((max, v) => Math.max(max, Math.abs(v - 128)), 0) / 128);
      }
      if (seconds >= MAX_SECONDS && rec.state === 'recording') rec.stop();
    }, 200);

    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    // Also fires when the browser ends the track itself (call, phone sleep), so that audio is kept too.
    rec.onstop = async () => {
      clearInterval(timer);
      release();
      void context?.close();
      // Leaving the screen mid-answer must not overwrite an earlier saved recording with a fragment.
      if (!mounted.current) return;
      const next: Clip = {
        blob: new Blob(chunks, { type: rec.mimeType }),
        idempotencyKey: crypto.randomUUID(),
      };
      // Saved before it can be submitted.
      if (next.blob.size) {
        await pendingAudio.put(applicationId, questionId, next).then(
          () => setNotSaved(false),
          () => {
            setNotSaved(true);
            // An earlier take still saved would come back after a reload and pass for this one.
            void pendingAudio.delete(applicationId, questionId).catch(() => {});
          },
        );
      }
      dispatch({ type: 'stopped', clip: next });
    };
  }

  async function submit(current: Clip) {
    // A re-record is waiting on the microphone prompt: uploading now would leave its recorder running unseen.
    if (starting.current) return;
    setProgress(0);
    dispatch({ type: 'upload' });
    try {
      const { ok } = await upload(current.blob, current.idempotencyKey, setProgress);
      if (!ok) return dispatch({ type: 'upload-error' });
    } catch {
      return dispatch({ type: 'upload-error' });
    }
    // If this fails the answer is offered again after a reload, and the same key makes the resend harmless.
    await pendingAudio.delete(applicationId, questionId).catch(() => {});
    dispatch({ type: 'upload-ok' });
    onUploaded?.();
  }

  function speak() {
    const utterance = new SpeechSynthesisUtterance(question);
    utterance.voice = voiceFor(window.speechSynthesis.getVoices(), locale) ?? null;
    utterance.lang = utterance.voice?.lang ?? locale;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  const { status } = state;
  const recording = status === 'recording';
  const hasRecordButton =
    status === 'idle' || recording || status === 'recorded' || status === 'upload-failed';
  const recordLabel = recording ? labels.stop : clip ? labels.reRecord : labels.record;
  const message = {
    'needs-permission': labels.needsPermission,
    'permission-denied': labels.denied,
    idle: labels.ready,
    recording: labels.recording,
    recorded: labels.recorded,
    uploading: labels.uploading,
    uploaded: labels.uploaded,
    'upload-failed': '', // announced by the alert below
  }[status];

  return (
    <div className="grid gap-4">
      <p lang={locale} className="text-h3 font-medium">
        {question}
      </p>
      {canSpeak ? (
        <div>
          <Button variant="ghost" type="button" onClick={speak} disabled={recording}>
            <Volume2 className="size-5" aria-hidden />
            {labels.listen}
          </Button>
        </div>
      ) : null}

      <p role="status">{message}</p>
      <div role="alert" className="font-medium text-danger">
        {status === 'upload-failed' ? <p>{labels.failed}</p> : null}
        {micError && status !== 'permission-denied' ? <p>{labels.micError}</p> : null}
        {notSaved && clip ? <p>{labels.notSaved}</p> : null}
      </div>

      {status === 'needs-permission' || status === 'permission-denied' ? (
        <div className="flex flex-wrap gap-3">
          <Button type="button" onClick={allow}>
            {status === 'needs-permission' ? labels.allow : labels.tryAgain}
          </Button>
          {status === 'permission-denied' && onRequestWritten ? (
            <Button variant="secondary" type="button" onClick={onRequestWritten}>
              {labels.requestWritten}
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* One native button for start and stop, so Space and Enter toggle it and focus stays put. */}
      {hasRecordButton ? (
        <div className="flex items-center gap-3">
          <button
            ref={recordButton}
            type="button"
            onClick={recording ? stop : start}
            aria-label={recordLabel}
            className="flex size-16 shrink-0 items-center justify-center rounded-full bg-danger text-on-primary hover:opacity-90"
          >
            {recording ? <Square className="size-7" aria-hidden /> : <Mic className="size-7" aria-hidden />}
          </button>
          <span aria-hidden="true">{recordLabel}</span>
        </div>
      ) : null}

      {state.status === 'recording' ? (
        <div className="grid gap-2">
          <p>{labels.elapsed(state.seconds, MAX_SECONDS)}</p>
          <meter aria-label={labels.level} min={0} max={1} value={level} className="h-3 w-full" />
        </div>
      ) : null}

      {clip ? (
        <>
          <audio ref={audio} controls aria-label={labels.playback} className="w-full" />
          <div>
            <Button
              ref={submitButton}
              type="button"
              onClick={() => submit(clip)}
              loading={status === 'uploading'}
            >
              {status === 'upload-failed' ? labels.retry : labels.submit}
            </Button>
          </div>
        </>
      ) : null}

      {status === 'uploading' ? (
        <progress aria-label={labels.uploading} max={100} value={progress} className="h-3 w-full" />
      ) : null}
    </div>
  );
}
