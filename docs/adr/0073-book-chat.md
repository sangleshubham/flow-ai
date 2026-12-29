# 0073 — Book questions with linked evidence

- Status: accepted
- Date: 2026-12-29
- Workstreams: W0, W2, W3, W9
- Spec sections: §7, §9, §14, §16

## Context

The requested chat covers the open book. Illustration context follows reading order and cannot always answer questions about other chapters.

## Decision

Add an explicit Ask book action and a book-chat role behind the bookChat flag. On a question, allow retrieval throughout the active EPUB. Keep the existing reading-order rule for illustrations. Use only a bounded selection of passages and recent conversation. Treat book text as untrusted data. Require quoted evidence per answer part and verify it against the supplied passages before display. Derive titles and navigation from the local index.

## Consequences

Readers can encounter later material and can inspect sources without page numbers. Verification establishes where each quote occurs. Readers still judge whether the answer interprets it correctly. Chat history is temporary. This adds no external dependencies or new credentials.
