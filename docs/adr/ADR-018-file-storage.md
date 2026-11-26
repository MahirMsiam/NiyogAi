# ADR-018: Files in Postgres for the demo

**Status:** Accepted (shortcut) · **Date:** 2026-11-27

## Context
Free app hosts have no persistent disk; free object storage usually needs a card.

## Decision
Store CVs, audio and documents in `storage.files` (`bytea`) behind the `FileStore` port. CV ≤ 5 MB; audio ≤ 2 min at 32 kbps Opus (≈ 0.5 MB); type checked by file signature; SHA-256 recorded; downloads only through authorised endpoints with `Content-Disposition: attachment` and the stored MIME type; files are never served from a public path.

## Trade-offs
Shortcut: fills the 1 GB free DB and bloats backups; move to S3-compatible storage (`FileStore` adapter) before any real use or past ~300 candidates with audio. No malware scanning in the demo (files are never executed or rendered server-side; text extraction runs in a time- and memory-limited child process); add ClamAV for real use.
