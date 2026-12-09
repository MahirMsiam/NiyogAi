# Risk acceptances

A finding is suppressed only with an entry here. Policy (docs/05 section 5): ID, finding, reason, compensating control, owner, expiry no more than 90 days. Expired entries are findings again.

Recorded: 2026-12-10. Both entries expire 2027-03-10 (90 days).

## RA-01: no malware scanning in the demo (control S22)

| Field | Value |
| --- | --- |
| Finding | Uploaded CVs are not scanned for malware. |
| Reason | In the demo, files are never executed or rendered server-side; text is extracted only. ClamAV is deferred (ADR-018). |
| Compensating controls | Extension, MIME, signature, size and name checks on upload; files stored outside the web root and served only through authorised download; no server-side rendering or execution of uploads. |
| Owner | Repo owner |
| Expiry | 2027-03-10 |
| Review trigger | Before any real candidate data, or when the plan changes. |

## RA-02: no enforced branch protection or deploy reviewers

| Field | Value |
| --- | --- |
| Finding | The private repo is on GitHub Free, so branch protection and required deploy reviewers cannot be enforced. |
| Reason | Cost; single-developer team. |
| Compensating controls | gitleaks on every push; PR-only merge as a team rule; a manual deploy gate; only staging-tested image digests are promoted. |
| Owner | Repo owner |
| Expiry | 2027-03-10 |
| Review trigger | When the plan changes or a second developer joins. |
