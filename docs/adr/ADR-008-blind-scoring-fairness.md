# ADR-008: Blind scoring, counterfactual testing, adverse-impact monitor

**Status:** Accepted · **Date:** 2026-11-27

## Context
The product's thesis is "a fair chance for every candidate". LLMs can pick up bias from names, universities, districts and gender cues.

## Decision drivers
Measurable fairness; enforcement by construction, not by policy text.

## Options considered
1. Tell the model in the prompt to ignore protected attributes.
2. **Remove the attributes before the model sees anything, and verify with tests and live monitoring.**

## Decision
Option 2, in three layers:
1. **Redaction** (`evaluation/screening/redactor`): replace the candidate's own known values (name parts, email, phone, university, district from the form) and pattern matches (emails, phone numbers, NID-like digit runs, postal addresses), plus dictionaries of Bangladeshi universities, districts/upazilas, and gendered honorifics in English and Bangla (Mr/Ms/Mrs, মো./মোছা./জনাব/জনাবা, etc.) with tokens like `[UNIVERSITY]`. Output is the branded type `RedactedText`; AI scoring functions accept only that type.
2. **No protected inputs:** eligibility is rule-based on form fields (education level/subject/experience), not on the institution. Voice scoring is on transcript content; prompts contain no accent, fluency or grammar criterion.
3. **Verification:**
   - *Redaction test set:* ≥ 98% of seeded PII tokens removed.
   - *Counterfactual test:* each evaluation CV/answer is scored in pairs differing only in name, gender cue and university/district; the score delta must be ≤ 3/100 for every pair (in CI with the fake provider for plumbing; in the evaluation suite against real models before a model is approved).
   - *Live monitor:* pass rate per stage by gender, district group and university group; adverse-impact ratio = group rate ÷ highest group rate; warning below 0.8 (the "four-fifths" heuristic); groups with n < 10 shown as "too few to compare". As built in Plan 7:
     - *Pass:* the first decision that is not borderline is an advance (or *selected* at the viva). A later reversal does not change it.
     - *Whole tens:* only complete batches of 10 decisions count, so nobody can read one candidate's group from a change.
     - *Rounding:* pages get rates in 5% steps, ratios in steps of 0.05 rounded down, and sizes as ranges. The comparison itself uses exact whole numbers.
     - *Pause (owner decision D1 = B):* automatic declines pause only when two groups of 10 or more are below the limit and at least 3 standard errors apart.
   - *Blind humans:* borderline and audit reviews are blind too.

## Reasons and trade-offs
- Option 1 is unverifiable and known to be leaky.
- Trade-off: redaction is best-effort on free text; residual leaks are caught by the test set and reported from blind audits ("I could see identity here" button).
- Trade-off: hiding the university can hide genuinely relevant signal (a specific degree). The degree **subject and level** remain visible; only the institution is hidden.

## Implications
- **Privacy:** fewer PII bytes leave the system.
- **Legal:** supports non-discrimination and explainability duties; still needs legal review per employer (PRD R8).

## Consequences and migration
Thresholds (0.8 is `FAIRNESS_RATIO_LIMIT_PCT`, ≤ 3 points) are config, so an employer's policy can tighten them.
