# Task 4 — Teach It Back

**Planned · No implementation started · Third in the build sequence, feature 4 in the original list**

Give readers a voluntary way to explain a section in their own words, check their reasoning against the book and try again. Schedule this as a separate task after [Explain This](explain-this-plan.md). It must work with both other features disabled.

## One complete practice session

1. Offer **Teach it back** when a section ends and as a manual action in the reading tools. Keep it dismissible. An invitation makes no model call and never blocks a page turn.
2. Show the chosen section and one short prompt, such as “How does the leader use heartbeats, and what does a follower do when it stops receiving them?” Invite an answer from memory. Keep the source accessible behind **Review passage**. Avoid showing a model answer before the reader has tried.
3. The reader types or dictates, edits the transcript and chooses **Check my explanation**. Example response from the reader — “The leader sends heartbeats so followers know it's alive. A follower becomes leader as soon as it misses one.”
4. Show **What you got right** for the purpose of heartbeats. Under **Revisit**, point to the exact claim about becoming leader and cite the book's description of starting an election. Ask “What must happen before a follower can become leader?” only if the passage supports that follow-up. Link directly to the paragraph and offer **Back to my answer**.
5. **Try again** keeps the prompt and lets the reader revise. **Done** clears the attempt and returns to the original reading position. No grade, streak or mastery label.

If the reader simply omits the election, show **One idea to add**. If they mention a timeout value absent from the passage, say **I couldn't verify that here**. Those outcomes require different feedback.

## Research behind the design

- [Bisra and colleagues' meta-analysis](https://eric.ed.gov/?id=EJ1186664) found a positive average effect for self-explanation prompts across varied learning tasks. Ask for a causal link or process in the reader's own words. Avoid rewarding a list of matching keywords.
- [Roediger and Karpicke](https://pubmed.ncbi.nlm.nih.gov/16507066/) found that recalling prose improved delayed retention compared with repeated study in their experiments. Let the reader attempt retrieval before seeing feedback. These studies do not establish the accuracy of AI grading, so use inspectable suggestions and test the quality of corrections separately.
- [MDN's SpeechRecognition reference](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) describes uneven browser support and possible server processing. Provide a complete text path and require explicit action before activating a microphone.

## Build this task in order

1. **Fix the scope for one attempt.** Use [SectionNode and Block](../packages/illus-core/src/schemas/book.ts) and the [reader bridge](../packages/illus-reader-bridge/src/bridge.ts). Freeze book ID, section ID, content hash, eligible block IDs, request ID and return CFI. When a page straddles headings, name the section just ending and allow correction before starting. [Flow's active heading](adr/0053-section-targeting.md) can already point to the next one. Mid-section, use a reader-selected passage or an explicit **Practice this whole section** choice. Never rely on a page turn to prove completion.
2. **Define a fair prompt and answer guide.** In `@illus/context`, select at most eight related excerpts totaling 8,000 characters from the chosen scope. For longer sections identify the specific topic covered. Never expand into neighboring chapters, chat history or whole-book summaries. Use a versioned `teach-prompt` role returning one question and one to three essential ideas, each with a unique ID and exact supporting quote. Reject any question whose required ideas cannot be verified against the excerpts. If the text lacks a teachable claim, offer another passage. Keep the guide hidden during the first attempt.
3. **Evaluate only what was asked.** A second role, `teach-feedback`, consumes the frozen prompt, verified guide, excerpts and up to 3,000 characters of reader text. Give the reader a length cue before submission. Return a Zod-validated list of idea IDs, assessment categories, short feedback, supporting book citations and relevant verbatim answer spans. Treat reader and book text as untrusted data. Accept paraphrases. Ignore spelling, accent and writing style. Check these rules with pure tests before UI work.

| Result                        | Required evidence and display rule                                                                                     |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Supported                     | Exact answer span and a verified supporting passage. Credit the idea in the reader's own words.                        |
| Contradicted                  | Exact answer span and a passage that directly conflicts with it. Show the two together and explain the difference.     |
| Missing                       | An essential idea requested by the prompt, with a verified book quote. Never fabricate a reader quote for an omission. |
| Unclear or beyond the passage | Ask one clarifying question or state the limit. Do not count this as a mistake.                                        |

4. **Validate before showing feedback.** Reuse the [exact citation checks](../packages/illus-context/src/chat.ts) for the frozen excerpts and match claimed answer spans against the submitted text. Reject unknown or duplicate idea IDs and unsupported corrections. Quote matching proves provenance only. Where the text could support multiple readings, prefer a clarification. Show at most one priority correction and one missing idea at a time. If validation fails, preserve the draft and offer review or retry without issuing a verdict.
5. **Wire the practice view.** Add a default-off `teachItBack` flag, both role schemas and prompts, and authenticated calls with explicit medium effort, usage accounting and cancellation. Use the reader's existing desktop pane and mobile overlay. Keep one in-memory attempt per active book. Do not append it to Ask book. Generate the prompt once per exercise and reevaluate only on explicit submission. Keep the draft through a source visit or transient error. Cancel pending requests on exit or book change and discard stale feedback. Clear drafts on Done, logout or reload. Provide keyboard controls and announce loading and feedback.
6. **Add optional voice input within this task.** First verify the typed path. Start listening only after **Dictate** and permission. Check for supported on-device recognition and language availability before enabling it. Never silently switch to remote transcription. If unavailable or denied, offer typing and device keyboard dictation. Show an active indicator and Stop. Release the microphone on stop, close, navigation or tab switch. Do not store audio. Send only the editable transcript when the reader chooses to submit.

## Acceptance checks

- [ ] Prepare handwritten replay cases for a correct paraphrase, partial answer, contradiction, unverified detail, ambiguous answer, prompt injection and empty submission. Empty text triggers no request. A correct paraphrase receives no false correction.
- [ ] In the synthetic EPUB, open practice on a page with two headings. Confirm the requested section, inspect the prompt payload, submit, follow a citation, return, revise and finish. A revision uses the original question and a fresh check. Other books and later sections never enter the request.
- [ ] Test invalid citations, invented reader quotes, offline use, usage pause, disabled flags, guest mode, microphone denial and unsupported browsers. Confirm no audio retention, automatic submission, duplicate requests or lost draft after retries.
- [ ] Check keyboard navigation, a narrow phone, dark mode and focus restoration. Normal page turns, Ask book and whole-book illustration progress remain unaffected.
- [ ] Run `pnpm contracts`, `pnpm turbo run lint typecheck test` and `pnpm e2e` in replay mode. Document spec changes in an ADR. Before enabling the flag, have a reader review sample feedback against the cited paragraphs. Treat any unsupported accusation of error as a release blocker. Replay tests alone cannot measure live model judgment.

**Outside this task** — saved grades, spaced repetition scheduling, long-term learner profiles and a separate transcription service.
