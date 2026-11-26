# ADR-007: Record-then-upload voice interview, Whisper STT, browser TTS

**Status:** Accepted · **Date:** 2026-11-27

## Context
Stage 3 is a voice interview in Bangla or English, taken on cheap phones with patchy data, at $0.

## Decision drivers
Works on weak networks; fair (same questions for all); free; Bangla support.

## Options considered
1. Real-time conversational voice agent (streaming STT + LLM + TTS, with adaptive follow-ups).
2. **Structured, asynchronous:** fixed questions, each answer recorded on the device, uploaded, then transcribed.
3. Telephone/IVR interview.

## Decision
Option 2.
- Question shown as text and read aloud by the browser's `speechSynthesis` (falls back to text only if no Bangla voice exists on the device).
- `MediaRecorder` with Opus at 32 kbps, max 2 min; unsent blobs kept in IndexedDB until upload succeeds; resumable retry.
- STT: Groq `whisper-large-v3` (free tier ≈ 20 req/min, 2,000 req/day, 28,800 audio-seconds/day; 25 MB file cap), language hint from the candidate's choice; fallback is to queue until quota resets.
- Scoring uses the transcript only, on content criteria (ADR-008).

## Reasons and trade-offs
- Option 1 needs a constant connection, costs more calls, and adaptive follow-ups make interviews unequal across candidates, which is bad for fairness. This deliberately differs from the earlier Phase 2 design (6 questions with one AI follow-up each): we use 5 fixed questions and no follow-ups.
- Option 3 needs a paid telephony provider (later, P2).
- Trade-off: less "conversational" feel; accepted for fairness and reliability.
- Trade-off: Whisper's Bangla accuracy is a known risk; the transcript is shown to HR, the written accommodation exists, and a recorded Bangla evaluation set gates go-live (04 §7).

## Implications
- **Security:** audio is PII; stored with the application, deleted at retention, never sent anywhere except the STT provider (synthetic/demo only on free tiers, per ADR-006).
- **Performance:** about 0.5–1 MB per answer; transcription p95 ≤ 30 s.
- **Reliability:** an upload failure never loses an answer that was recorded.

## Consequences and migration
Swap STT via `SttPort` to a self-hosted Whisper for real data.
