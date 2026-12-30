# 0075 — Explain a selected passage

- Status: accepted
- Date: 2026-12-30
- Workstreams: W0, W2, W3, W9
- Spec sections: §3, §4, §5, §7, §9, §14, §15, §16, §17

## Context

A reader may need the meaning of one occurrence of a repeated phrase. [Ask book](0073-book-chat.md) searches across chapters and can retrieve the wrong occurrence. [Explain This](../explain-this-plan.md) should work when the Illustrate pane is closed and reading memory is disabled.

## Decision

Keep the `explainThis` flag off by default. Offer a dedicated selection action to signed-in readers. Resolve the captured EPUB range in its originating book and tab using the local structural index. Require a fresh selection if the occurrence cannot be verified. Limit selections to 2,000 characters and four adjacent blocks. Include the containing sentence or relevant code lines and up to two earlier definitions within a 6,000-character text budget. Exclude notes, chat history and whole-book retrieval. Skip unsupported equations instead of guessing the notation.

Contracts v1.7 add the [explain-selection role](../prompts/explain-selection.md) on the standard tier with medium effort. The reader can call the authenticated gateway directly on explicit action. Request a single mode, starting with Simplify. Validate the returned `ExplainSelectionAnswer` with Zod. Check that the mode matches the request and every quotation occurs in the supplied excerpt, with at least one overlapping the selected occurrence. Label illustrations as generated. Require a limitation for analogies. Treat excerpts as untrusted data and display plain text only.

Reuse verified results in memory for the current selection. Cancel pending work and discard stale responses on selection, book, tab or page changes and dismissal. Preserve a return location for deliberate source visits. Keep existing gateway usage controls.

## Consequences

Readers can inspect the supporting words and return to the selection. Matching quotes establish provenance but cannot guarantee that a paraphrase or example preserves the author's meaning. A narrow context may leave some symbols undefined. The reader can select nearby explanatory prose instead.
