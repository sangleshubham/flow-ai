# Illustrate integration (W9)

Choose **Ask book** in the toolbar or the open pane. Ask a question with Enter (Shift+Enter adds a line), then select a numbered quote to jump to its passage. The search includes all chapters. Conversation history stays in memory per book until you clear it or reload. Closing chat cancels a pending question. The *Ask book with citations* setting controls both entry points.

The fixed right-hand Flow panel connects structural indexing, explicit concept-index approval, the section pipeline, saved visuals and evidence highlights. Material You tokens, a mobile overlay, keyboard tabs, Alt+I (including book iframe focus), pinning and all ten pane states are included. The visible Illustrate toggle enables local persisted preferences; the pane is closed initially. A clicked evidence mark stays until another evidence is shown; hover and focus marks are transient and only appear with auto-highlight on (`evidenceAction` in `state.ts`). The pane reads `/auth/chatgpt/status`; `configured: false` shows "ChatGPT sign-in is not configured" instead of the sign-in link. Concept indexing asks for confirmation only above `indexConfirmThresholdTokens` (default 200,000, ADR 0010).

`IllustratePane` is mounted as the last Layout SplitView child and loaded only in the browser. `IllustrateSettings` adds preferences/account/usage and book cache actions to Flow settings. `PaneContent` is presentational; `bindJob` subscribes synchronously and ignores stale job events. `runtime` owns the IndexedDB repositories, concept pass, bridge and pipeline lifecycle. `RecordView` draws validated cached IR; with the `conceptModels` flag, items with a concept model are drawn from the stored model instead (`ConceptModelView`: W8's `sectionView`, `conceptLayoutGraph`, toggles and `EvolutionScrubber`; positions saved with `withLayout`, ADR 0044). W10's `reviewHook` (L4 render checks, L5 critic, repair) runs as the pipeline's `review` only while the `critic` flag is on (`whenCritic`); `QualityWarning` shows the warning badge for a failing critic report or remaining render warnings (ADR 0043). The pipeline's `catching-up` stage shows "Catching up the concept model: N sections" under the generating item. `RecordView` also, persists layout and feedback, exposes kind override/regeneration and reports wrong elements using mouse or keyboard. Book text never enters an execution context; Flow sets scripted content false.

Animated visuals use W6's `Player` (one drawn frame at a time). With both the `animations` and `sceneAnimations` flags on (Settings → Features → "Scene animations for graphs (beta)", off by default, ADR 0050), a graph with more than one frame is played by `ScenePlayer` instead: `RecordView`'s `GraphScene` hands it the memoised `ir` and `frames` and a `renderScene` that draws the complete static visual (`renderFrame()` with no frame). `renderScene` changes identity only when the record, theme, expanded state, flags (compared by value) or math block change, because every new identity re-renders the scene and a new `ir`/`frames` rebuilds its GSAP timeline. Other kinds, concept models and the flag-off path are unchanged. `e2e/scene.e2e.ts` seeds a graph with the flag on and checks the scene player, step highlights and the large view in a real browser.

Settings live under `illustratePreferences` in `illus.settings`; concept-index approval is per book. Error reports are local settings rows; votes and element reports use the frozen VisualRecord contract for W10 feedback export. Cache imports use W2's atomic schema-validated importer.

```tsx
// Layout's browser-only SplitView child:
<IllustratePane />
// Existing settings page:
<IllustrateSettings />
```

Verify with `pnpm turbo run lint typecheck test --filter=@flow/reader --filter=@illus/reader-bridge` and `pnpm --filter @flow/reader e2e`. The production replay E2E imports only `fixtures/books/synthetic.epub`; request captures and screenshots are test artifacts. No live model calls or credentials are needed.

[ADR 0067](../../../../docs/adr/0067-fast-illustrations.md) updates the whole-book flow in ADR 0057. Fast illustrations start immediately and can draw the first diagram in the planning request. The whole-book confirmation estimates two requests per uncached section. Turn off Fast illustrations or enable Growing concept diagrams for the full indexing pass. Set a delay under “Wait on a new section before illustrating” to reduce requests when skimming.

### Teach it back

`TeachPanel` hosts practice in the reader pane. Its parent selects a section or passage and owns the temporary draft. Only **Check my explanation** or a deliberate retry submits the text. **Review passage** opens the book without clearing the attempt. **Try again** returns to the same question. **Done** or Escape closes practice.

**Dictate** requires browser support for on-device recognition and an installed pack for the browser language. The reader never downloads a model or switches to remote recognition. Stop to finish the transcript and edit before checking. Page changes, tab switches and close abort listening. No audio is stored.
