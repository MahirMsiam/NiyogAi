# ADR-014: Access-filtered retrieval with local embeddings

**Status:** Accepted (verify memory and latency on the chosen host in the spike) · **Date:** 2026-11-27

## Context
The assistant must answer from company documents, but only those the user's level allows (PRD AST-03): a field officer must never get senior-only content.

## Decision drivers
Leak-proof by construction; $0; Bangla + English.

## Options considered
1. Put all documents in the prompt and tell the model what not to reveal.
2. **Filter at retrieval, on the server**, before any text reaches the model.
3. Separate vector indexes per level.

## Decision
Option 2.
- Each `KnowledgeDocument` has `min_access_level` (0 public, 1 candidate, 2 entry employee, 3 officer, 4 manager, 5 senior) and `audience` tags; chunks inherit the level.
- Query: `WHERE min_access_level <= :sessionLevel AND published` **then** vector similarity (pgvector HNSW, cosine), top 5, then a minimum-similarity cut-off; if nothing passes, answer "I don't know" + offer HR.
- The user's level comes from the session (identity + employee record), never from the request or the model.
- Embeddings: `multilingual-e5-small` (384 dimensions) via `@huggingface/transformers`, run in-process (quantised ≈ 120 MB RAM), lazy-loaded; documents embedded at publish time, queries at chat time.
- Tools available to the model: `get_my_application_status()` (candidate mode; no arguments, uses the session's user). No write tools.
- Retrieved text is wrapped as quoted data in the prompt, with an instruction that it can't change rules (prompt-injection defence for uploaded documents).

## Reasons and trade-offs
- Option 1 leaks under adversarial prompts; option 3 multiplies indexes without adding safety over a WHERE clause.
- Trade-off: a local model costs RAM/CPU on small free hosts; fallback is Gemini's free embedding endpoint through `EmbeddingPort` (verify quota) or Postgres trigram search for the small demo knowledge base.

## Implications
- **Security:** leakage is prevented by SQL, then tested with a red-team prompt set (0 leaks target).
- **Performance:** query embedding ≈ tens of ms on a normal CPU; slower on 0.1-CPU free hosts (spike).
