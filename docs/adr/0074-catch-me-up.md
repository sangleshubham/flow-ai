# 0074 — Catch me up at a saved reading boundary

- Status: accepted
- Date: 2026-12-29
- Workstreams: W0, W2, W3, W9
- Spec sections: §3, §4, §5, §7, §9, §14, §16, §17

## Context

Flow remembers the start of the visible page. A reader may stop in the middle of a paragraph, jump ahead, or revisit an earlier passage. A whole-book lookup such as [Ask book](0073-book-chat.md) can reveal unread material.

## Decision

Keep reading memory behind the `catchMeUp` flag, off by default. Track bounded spans of EPUB text using point CFIs in local settings, scoped to the library copy and edition. Label intentional, consecutive forward turns as estimates. A selection gives the reader an explicit stopping point that takes precedence. Keep ordinary reopen behavior independent. Protect concurrent writes with revisions and retain at most two sessions of twenty spans each. Five seconds of active reading before a forward turn and thirty minutes away between sessions are initial estimates.

Allow the reader to request a recap through the authenticated gateway. Opening a book or editing a mark spends no recap request. Use only locally clipped excerpts that intersect eligible spans, bounded to eight excerpts and 8,000 characters. Omit ambiguous text. Assign request-local aliases because real block IDs can contain headings. Send an empty prefix, no book metadata, summaries, notes or chat history. Skip generation if no excerpts remain.

The `catch-me-up` role uses the standard tier with medium effort. Contracts v1.6 add `CatchMeUpAnswer`. Each of up to three points and the key idea require quoted evidence. Empty points and a null key idea signal insufficient evidence. Verify each citation against the excerpt sent under its alias before display. Resolve navigation locally and discard stale results after a book, edition or boundary change.

Saving a question is a separate opt-in action. Keep at most three per account and book, bound to reading spans. Require a signed-in subject from the existing status endpoint and disable this action if identity is unavailable. Exclude questions from model input and cache exports. Never save answers in reading memory. Clear local memory on request or book deletion.

## Consequences

A conservative cutoff can leave too little text to summarize. The local return marker still works independently of generation. Exact citations establish where text appeared, while readers judge the interpretation. Account scoping prevents accidental disclosure through the reader on shared profiles. Anyone with direct access to that browser's local storage may still inspect saved questions.
