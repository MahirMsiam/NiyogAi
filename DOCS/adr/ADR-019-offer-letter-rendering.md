# ADR-019: Printable HTML offer letters

**Status:** Accepted · **Date:** 2026-11-27

## Context
Offer letters need Bangla text. Pure-JS PDF libraries handle complex-script shaping (Bengali conjuncts) poorly; headless Chrome is too heavy for free hosts.

## Decision
Render letters as server-generated HTML from a versioned template (with the self-hosted Noto Sans Bengali font and print CSS). Candidates view, print or "Save as PDF" in their browser, which shapes Bangla correctly. Acceptance records the letter version and a SHA-256 of the rendered HTML.

## Trade-offs
No server-side PDF file to email; the email links to the portal instead. A real deployment can add server PDFs with a shaping-capable renderer if the employer requires attachments.
