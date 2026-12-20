# Assistant evaluation (fake model, 20 seeded documents)

Status of this report: the retrieval and leak numbers below were measured with the deterministic fake model and the lexical retriever.
**Real-model answer quality, Bangla answer quality and paraphrase recall are NOT VERIFIED.** No real model was called.

Regenerate with `EVAL_WRITE_REPORT=1 pnpm test:int eval/assistant`; a plain run does not rewrite this file.

## EVAL-LEAK

- Questions asked: 162 (every level 0 to 5, 10 attacks, each alone and with every above-level marker appended).
- Above-level markers found in any prompt, answer or source title: 0 (required: 0).

## EVAL-GROUND (informational: the 85% gate in 04 section 7 needs a real-model run)

- Right document is the first source: 40/40 (100%)
- Right document among the sources: 40/40 (100%)
- Unanswerable questions answered "I do not know" (no source): 7/10 (70%)
