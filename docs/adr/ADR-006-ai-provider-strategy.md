# ADR-006: Provider-agnostic AI gateway on free tiers; synthetic data only

**Status:** Accepted · **Date:** 2026-11-27

## Context
The product must cost $0. The proposal promises open-source models hosted in Bangladesh for real data. Free tiers in late 2026 (third-party readings; verify in each console): Groq free chat models ≈ 30 req/min, 1,000 req/day and 200k tokens/day **per model** (e.g. GPT-OSS 120B / 20B, Qwen); Gemini free Flash-Lite ≈ 500 req/day, Flash ≈ 20/day; OpenRouter `:free` models 50 req/day without credits. Free tiers can use prompts for training and change without notice.

## Decision drivers
$0; Bangla quality; ability to switch to paid, self-hosted or in-country models by configuration; never send real PII to a free tier.

## Options considered
1. Hard-code one provider SDK.
2. **One OpenAI-compatible client** (Groq, Gemini's OpenAI-compatible endpoint, OpenRouter and Ollama all speak it) behind an `LlmPort`, with purpose-based routing, an ordered fallback chain and quota accounting.
3. Local models only (Ollama).

## Decision
Option 2.
- `LlmPort.complete({ purpose, system, input, schema, maxTokens })` returns a Zod-validated object or a typed error.
- Routing per `purpose` (`screening.fit`, `written.score`, `voice.score`, `feedback.write`, `assistant.chat`, `practice.feedback`) to an ordered list of `{provider, model}` from config.
- **Quota guard:** per provider/model daily request and token counters in Postgres. Budget split: evaluation 60%, assistant 20%, practice 10%, offline evaluation runs 10%. Evaluation is never starved by chat. When exhausted, jobs are delayed to the next reset (`quota_deferred`), never failed.
- Unhealthy provider: 3 consecutive failures → skip for 60 s.
- Temperature 0 for scoring; one "repair" retry on invalid JSON, then the item goes to retry/HR.
- **Data rule (enforced in code):** `AI_DATA_CLASS=synthetic` is required to use any provider flagged `freeTier: true`. With `AI_DATA_CLASS=real`, startup fails unless every configured provider is flagged `approvedForRealData`.
- **Local models stay within 2 GB of memory** (owner requirement, 2026-11-27). The dev machine (GTX 1650, 4 GB VRAM) must not be exhausted, so the local Ollama option uses a small multilingual model (`qwen3:1.7b`, ≈ 1.4 GB), loads one model at a time, caps context at 4,096 tokens and unloads after 5 minutes idle. Local models are for development and fallback only; scoring quality gates (04 §7) still apply to them.
- Seed data ships **pre-scored**, so the demo never depends on quota for the seeded 500 applications.
- A model may be used for a scoring purpose only after it passes the evaluation gates in 04 §7.

## Reasons and trade-offs
- Option 1 locks us into a provider whose free tier may vanish. Option 3 depends on local hardware we can't assume and isn't hostable for free.
- Trade-off: ≈ 200k tokens/day per Groq model, 60% of it (≈ 120k) for evaluation, at ≈ 15k tokens per candidate (04 §8) ≈ 8 live candidates per model per day. With three free models that's ≈ 24, plus Gemini Flash-Lite as fallback, meeting PRD §8's ≥ 20/day.
- If a model fails an evaluation gate for a scoring purpose, that purpose runs in **shadow mode**: the AI still scores, but every result is banded `borderline` and goes to HR, labelled "AI not yet verified". The demo keeps working; nothing is auto-decided by an unverified model. Raising this is a config change to a paid or self-hosted endpoint.
- Trade-off: free models' Bangla quality is unproven, so evaluation gates are mandatory.

## Implications
- **Security/privacy:** only `RedactedText` and assessment answers go to providers; the data-class guard stops real PII reaching free tiers.
- **Performance:** Groq is fast; fallbacks add latency only on failure.
- **Reliability:** quota exhaustion degrades to "results within 24 h", which matches PRD SCR-07.
- **Cost:** $0; usage logged per purpose for future cost planning.

## Consequences and migration
For a real employer: point the config at a self-hosted OpenAI-compatible server (e.g. vLLM or Ollama on an in-country GPU) or a paid provider with a data-processing agreement, set `approvedForRealData`, re-run the evaluation gates, then switch `AI_DATA_CLASS=real`.
