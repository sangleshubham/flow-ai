# Task 2 — Explain This

**Implemented locally · Off by default · [ADR 0075](adr/0075-explain-this.md)**

Let a reader select a difficult passage and get an explanation beside it without typing, leaving the page or disturbing Ask book. It works independently of [Catch Me Up](catch-me-up-plan.md) and needs no reading history.

## Reader experience

1. Select text, a code expression or a formula. Tap **Explain** in the existing selection menu. The default response uses plain language in a compact card, with the selected words visible above it.
2. Choose another perspective only if needed. Each action replaces the answer in the same card, keeps the original selection and offers a way back to the previous answer.
3. Open a numbered source to inspect its passage, then return to the selection. Escape or Close returns focus to the book. On a phone, use a bottom sheet that leaves the selection visible where space permits.

For example, selecting “halves the range on every step” in the synthetic book should yield something like “Each step rules out half of the remaining places the target could be.” **Example** could show 16 possible positions shrinking to 8, then 4. Label those numbers as an illustration created for the reader.

| Action               | Expected result                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Simplify**         | One to three sentences in everyday language, retaining the author's qualifications and technical terms where needed.                  |
| **Analogy**          | One familiar comparison, the exact correspondence and one limit of the comparison.                                                    |
| **Example**          | A small worked case with inputs, steps and outcome. Clearly identify invented example details.                                        |
| **Prerequisites**    | Up to three ideas that help with this passage. Explain each in one line and link to an earlier definition when available.             |
| **Explain equation** | Read a supported formula aloud in words, define symbols available in the passage and unpack one step at a time. Flag unknown symbols. |

## Research behind the design

- [Readwise Ghostreader](https://docs.readwise.io/reader/guides/ghostreader/default-prompts) uses a selected term in its surrounding sentence. Use the sentence to identify the author's meaning, especially for overloaded terms such as “term” in distributed systems.
- [Kindle's Ask this Book](https://www.aboutamazon.com/news/books-and-authors/kindle-recaps-feature-ebook-series-refreshers) gives readers suggested questions from a highlight. Flow can remove the typing step for common technical reading needs while preserving whole-book chat as a separate action.
- The [W3C modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) describes focus entry, containment, Escape and return. Apply it to the modal mobile sheet. Keep the desktop card nonmodal and keyboard reachable.

## Build this task in order

1. **Capture the intended text.** Start in [TextSelectionMenu](../apps/reader/src/components/TextSelectionMenu.tsx), which already has the DOM range, menu coordinates, text and `tab.rangeToCfi`. Before hiding the menu, snapshot the tab, local book ID, selection CFI, exact text, anchor and request ID. Do not keep a live DOM range across a render. Preserve copy, search, highlight, notes and the menu-disabled preference. Keep **Read up to here** independent if present.
2. **Resolve the passage without opening Illustrate.** The [current runtime](../apps/reader/src/illustrate/IllustratePane.tsx) can be inactive until its pane opens. Use the originating tab's rendition and a local structural index on demand. Reuse [bridge range resolution](../packages/illus-reader-bridge/src/bridge.ts) and isolate index preparation from diagram generation, concept indexing and chat. Verify the CFI resolves to the selected occurrence, including repeated phrases. If it cannot be verified, ask for a fresh selection.
3. **Choose bounded context locally.** Test a pure selector in `@illus/context` before wiring UI. Include the selection, its containing sentence or relevant code lines, and up to two earlier definitions when needed. Keep the containing sentence within the current section. Never perform [whole-book chat retrieval](adr/0073-book-chat.md) or send private notes. Start with 2,000 selected characters, four adjacent blocks and 6,000 total text characters. Ask for a smaller selection instead of silently truncating it. Preserve whitespace in code. For formulas prefer indexed TeX or structured text from [the EPUB indexer](../packages/illus-book-index/src/walk.ts). If a formula is image-only or loses essential structure, explain the limitation and allow nearby prose selection.
4. **Generate one perspective per request.** Register a default-off `explainThis` flag, an `explain-selection` role, versioned prompt and Zod result. Include the chosen mode, brief explanation, optional labeled illustration, limitations and exact block quotes. Use the existing authenticated gateway, explicit medium effort, usage handling and abort signal. Treat text, code and math as untrusted input. Render plain text only. Never execute selected code or generated markup. The first tap requests Simplify. Repeated taps on a completed mode for the same selection reuse its in-memory result.
5. **Verify and display.** Require at least one supporting quote overlapping the selected occurrence for the main explanation. Use [citation validation](../packages/illus-context/src/chat.ts) against only the supplied excerpts. Label analogies and worked examples as generated and tie them to a verified principle. Never attribute invented details to the author. If verification fails, show the original passage with a specific retry action. Keep close, stop, loading and error states accessible. Discard late results on new selection, page change, tab switch or dismissal. A deliberate source visit preserves a return anchor and the verified result.

## Try it in replay mode

Enable **Explain this** in Settings under Illustrations → Features. In [the synthetic EPUB](../fixtures/books/synthetic.epub), select “halves the range on every step” in section 1.2 without the period. Choose **Explain** to simplify the phrase, then try **Analogy**, **Example** or **Prerequisites**. In section 2.1, select the displayed formula from “steps” through “1” to try **Explain equation**. These six responses are handwritten. Other selections may have no matching replay.

The selector matches common English definitions in nearby paragraphs. It can miss other phrasings. The equation action needs a display formula with indexed TeX or MathML. For images and inline math that cannot be verified, select nearby prose. A quote confirms the location of the source. Readers still need to check the interpretation.

## Acceptance checks

- [x] With Ask book and Illustrate closed, select a phrase in section 1.2 of the synthetic EPUB. Get a cited explanation in one tap without triggering any diagram or chat calls. Closing restores the reading location.
- [x] Exercise all five modes. Check repeated phrases, reverse selections, inline markup, code indentation, MathML in section 2.1, an image-only formula and a selection spanning too many blocks. Unavailable notation produces no invented equation.
- [x] Inspect requests for the correct selection and book. Reject unknown block IDs, fabricated quotes and responses for stale selections. A passage containing instructions cannot change the chosen action. Review whether the example preserves the source's actual meaning.
- [ ] Test keyboard-only use, touch handles, a narrow screen, dark theme, enlarged text and switching books during loading. Confirm that annotations, the menu-disabled setting, guest reading and existing chat still work. Offline, canceled and rate-limited requests keep the text accessible.
- [ ] Add handwritten replay fixtures and component tests, then a browser scenario based on [book-chat.e2e.ts](../apps/reader/e2e/book-chat.e2e.ts). Run `pnpm contracts`, `pnpm turbo run lint typecheck test` and `pnpm e2e` without live model calls. Document spec changes in an ADR.

### Local verification on 2026-12-30

The [Chromium tests](../apps/reader/e2e/explain-this.e2e.ts) passed on desktop and in a dark, touch-enabled mobile viewport. Section 1.2's generated example correctly halves 16 positions to 8 and then 4. The numbers are labeled as generated. The [build log](build-log.md#explain-this--2026-12-30) records the automated checks and missing Linux renderer references. The mobile test sets a range programmatically. Physical touch handles, a complete keyboard-only walkthrough, enlarged text and live answer quality still need manual review.

**Outside this task** — automatic explanations on every selection, OCR, code execution, full chapter rewrites and persistent selection history. Stop here before scheduling [Teach It Back](teach-it-back-plan.md).
