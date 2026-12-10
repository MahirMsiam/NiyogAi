# Risk acceptances

A finding is suppressed only with an entry here. Policy (docs/05 section 5): ID, finding, reason, compensating control, owner, expiry no more than 90 days. Expired entries are findings again.

Recorded: 2026-12-10. RA-01 and RA-02 expire 2027-03-10 (90 days).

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

## RA-03: licence exceptions to the allow-list (control S37)

Recorded: 2026-12-10. Expires 2027-03-10.

| Package | Licence | Reason | Compensating control |
| --- | --- | --- | --- |
| @img/sharp-* (platform binaries of an optional image dependency) | Apache-2.0 AND LGPL-3.0-or-later | Prebuilt libvips binary, dynamically loaded, unmodified; not distributed with the app | Not bundled in the deployable image; review before any distribution |
| caniuse-lite | CC-BY-4.0 | Browser-support data used by build tooling, not shipped code | Attribution kept in the package |
| duck | BSD (unspecified variant) | Transitive of the docx parser; BSD family is permissive | Re-check variant on upgrade |
| nodemailer | MIT-0 | MIT-0 is more permissive than MIT | None needed |
| pako | MIT AND Zlib | Zlib licence is permissive | None needed |

Owner: repo owner. Review trigger: when any package is added to the exceptions or before distributing the app as a product.
