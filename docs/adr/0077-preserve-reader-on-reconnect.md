# 0077 — Preserve the reader on reconnect

- Status: accepted
- Date: 2026-12-30
- Workstreams: W9, W11
- Spec sections: §14, §15

## Context

After a reader tried to check a practice draft offline, the offline alert correctly preserved the answer. On reconnect the default `next-pwa` online listener reloaded the page and returned to the library. This discarded the in-memory draft before the reader could retry.

## Decision

Disable `reloadOnOnline` in the production PWA configuration. Let the existing reader network listeners handle reconnects. Keep drafts in memory only and retry the check on explicit request.

## Consequences

Reconnecting leaves the current reader view in place across the app. An intentional reload still clears the draft. The [browser regression](../../apps/reader/e2e/teach-it-back.e2e.ts) goes offline during practice, reconnects, recovers from a fabricated quote, and checks the original draft again.
