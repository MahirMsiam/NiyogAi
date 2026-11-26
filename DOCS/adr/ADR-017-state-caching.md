# ADR-017: State management and caching

**Status:** Accepted · **Date:** 2026-11-27

## Decision
As in 03 §D: the database is the only source of truth; server components read fresh; TanStack Query for interactive client views; the URL for filters and paging; React Hook Form + shared Zod schemas for forms; no global client store.

Caching is limited to: (1) the public job list and job pages (Next.js data cache, `revalidate` 60 s + on-demand revalidation on publish/close); (2) the in-memory embedding model; (3) per-request memoisation. Everything personal is `no-store`.

Assessment state: the server autosaves; the server timer is authoritative; the browser keeps only unsent audio in IndexedDB.

## Trade-offs
Slightly more DB reads than aggressive caching; no cache-invalidation bugs on personal or decision data, which matters more here.
