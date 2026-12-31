# Task 1 — Catch Me Up

**Implemented locally · Off by default · [ADR 0074](adr/0074-catch-me-up.md)**

Give a returning reader a 30-second refresher and a reliable way back to the sentence where they stopped. This task can ship independently. Stop after its acceptance checks before starting [Task 2](explain-this-plan.md).

## What the reader sees

On reopening a book, offer a quiet **Catch me up** action beside **Continue reading**. Do not open a dialog or spend a model request on launch. Show the saved section, a short local excerpt ending at the cutoff and either **Estimated from page turns** or **Marked by you**. Let the reader adjust the cutoff before generating.

For example, a reader finishes the sentence describing leader heartbeats, then looks ahead to a diagram. On return, the recap explains why leaders send heartbeats. It leaves out the next sentence about elections, even if both sentences share one paragraph. **Continue here** returns to the saved location and briefly marks it. A source visit offers **Back to my place**.

The card contains up to three short, cited points covering the last reading session, one key idea to carry forward and an optional saved question. Aim for 60–90 words total. A connection to the next topic can use a relationship already introduced in the eligible text. Never read ahead to manufacture one.

## How Flow knows where to stop

[BookTab](../apps/reader/src/models/reader.ts) already saves the start of the visible page as an EPUB Canonical Fragment Identifier (CFI) and estimates percentage on relocation. Its timeline lives in memory. A CFI points into the book's text, so the same position can survive font and viewport changes within the same EPUB. Neither a page number nor screen time establishes which words someone read.

Keep Flow's ordinary reopen location separate from the recap boundary. Use the following rules in order.

| Reader action                                                                                    | Recap behavior                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Select text and choose **Read up to here**                                                       | Save the ordered range's end, including the last selected character, even for a backwards selection. Preview the last few words and offer Undo. This explicit boundary wins until changed or switched back to automatic. |
| Turn forward through consecutive pages                                                           | Estimate through the start of the newly displayed page. Count only the previous visible span after an intentional forward turn in the focused, visible tab. Never include the newly displayed page automatically.        |
| Skim rapidly, resize, reopen, go back, search, follow a footnote, open a source or jump chapters | Do not advance the estimate. Break continuity on jumps. Later consecutive turns form a new span and never fill a gap.                                                                                                    |
| Existing bookmark only, first page, invalid location or no eligible span                         | Offer Continue and **Set my stopping point**. Never infer a reading history from the saved percentage.                                                                                                                   |

**Precision limit.** An automatic cutoff is an estimate. A reader halfway down a page can select the final word they finished. Marking in a new chapter includes the selected passage plus any continuous tracked span leading into it. Never fill gaps. If there is too little context, offer to select a larger passage. Moving the mark earlier invalidates any later recap immediately.

## Research behind the design

- The [EPUB CFI specification](https://idpf.org/epub/linking/cfi/) defines text offsets and range endpoints. Store points in the EPUB and resolve them back to text before clipping a passage.
- [Cane and colleagues](https://www.interruptions.net/literature/Cane-QJExpPsychol12.pdf) found that a visual cue helped readers relocate their place after brief interruptions. Include a return marker. The experiment does not establish a useful timeout for long reading breaks.
- [Kindle's Story So Far](https://www.aboutamazon.com/news/books-and-authors/kindle-recaps-feature-ebook-series-refreshers) offers a recap scoped to reading position. Flow should also show the cutoff and make it editable because technical readers often jump between chapters.

## Build this task in order

1. **Prove position tracking locally.** Write tests for a pure reducer over navigation intent, previous and current viewport CFIs, tab identity, focus and elapsed active time. Capture intent in `BookTab.next()` and reconcile it with the next matching relocation. Reject stale, ambiguous or nonadjacent events. Start with a five-second minimum active dwell to filter skims and tune it during reader testing. For the final page, offer the manual mark because there may be no next page turn. Record from the book tab even when Illustrate is closed. The [pane runtime](../apps/reader/src/illustrate/IllustratePane.tsx) can be inactive while someone reads.
2. **Add explicit control and persistence.** Extend [TextSelectionMenu](../apps/reader/src/components/TextSelectionMenu.tsx) with the mark action. Save a versioned record in `@illus/store` settings per local book and edition. Store a small rolling list of CFI spans, timestamp, manual point and mode. Freeze the previous session on reopen or after 30 minutes away, keeping the last nonempty session through quick reopens. Treat time thresholds as trial defaults. Bound history to two sessions and 20 spans each. Exclude overlapping tab writes using a revision check. Offer **Clear reading memory** and remove records on book deletion.
3. **Build a bounded excerpt selector.** In `@illus/context`, intersect indexed blocks with the saved spans and cutoff using EPUB point order and the bridge's text mapping. Clip both ends before constructing the request. Skip ambiguous fragments. Prefer the most recent complete ideas and overlapping highlights. Limit to eight excerpts and 8,000 characters. Exclude global summaries, future headings, uncited notes, chat history and whole-book search. If empty, keep the local return marker and skip generation.
4. **Generate the recap on demand.** Add a default-off `catchMeUp` flag and versioned `catch-me-up` prompt with a Zod response in `@illus/core`. Use the authenticated model gateway with explicit medium effort, usage reporting and cancellation. Treat EPUB text as data. Validate every point against the exact clipped excerpts using the [chat citation checks](../packages/illus-context/src/chat.ts). Reject unsupported points. Clear stale results on book, edition or cutoff change. Make source links and return controls keyboard accessible on desktop and mobile.
5. **Add saved questions deliberately.** [Ask book](adr/0073-book-chat.md) currently forgets conversations on reload and may use later chapters. Offer **Save question for recap** on a completed turn, with explicit local-storage disclosure. Keep up to three questions, each tied to the active reading span. Show only an eligible question on request, separately from model input and claims. Never store answers. Allow individual deletion and clear with memory. [Browser profiles can be shared](adr/0070-guest-reading.md), so isolate question text by account and book or disable saving if identity is unavailable. Keep AI actions out of guest mode.

## Acceptance checks

- [x] In the synthetic EPUB, mark between two sentences in one block. Inspect the serialized request for zero post-cutoff text, including titles and metadata. An invented citation to the second sentence fails.
- [x] Turn pages with the pane closed, change font size, reload and resume at the same text. A jump from chapter 1 to 3 never includes chapter 2. Rapid turns, two tabs and citation round trips cannot overwrite a manual mark.
- [x] Undo, clear, deletion, changed edition, disabled flag, guest mode, missing storage, offline use and failed generation all preserve ordinary reading. No request runs on reopen.
- [x] A saved question survives a reload only when explicitly saved. Verify clearing, account switching and cache export do not expose it.
- [ ] Use synthetic handwritten replay fixtures, run `pnpm contracts` for changed contracts, `pnpm turbo run lint typecheck test` and `pnpm e2e`. Record any spec changes in an ADR. Review a sample recap for meaning and reading time, since matching quotes alone cannot guarantee accuracy.

### Local verification on 2026-12-30

The [reader tests](../apps/reader/e2e/catch-me-up.e2e.ts) use the synthetic EPUB and replay mode. The 60-word example takes about 20 seconds at 180 words per minute. Its two points cover command order and heartbeats. The key idea connects log order to state machine updates. All three quotes appear before the election sentence. Live model quality remains untested.

Contract regeneration and all 44 lint, typecheck and test tasks passed. All 38 reader browser tests passed. The repository-wide browser gate remains open because the renderer lacks 30 Linux screenshot references, as described in [ADR 0030](adr/0030-w0-wave3-contracts.md). No reference images were approved or replaced.

**Outside this task** — eye tracking, cross-device sync, automatic full chat retention and whole-book summaries.
