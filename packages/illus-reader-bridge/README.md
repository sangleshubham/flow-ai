# @illus/reader-bridge

epub.js adapters implementing `ReaderBridge`: location → section, quote → CFI, highlights, selection, theme tokens. Marks are drawn by epub.js in an SVG over the chapter iframe; because epub.js keys marks by CFI, a step highlight never displaces an evidence mark on the same passage.

- Owner: W9
- Spec: §14
- Status: implemented; grounding-offset and lifecycle tests run in jsdom, reader flow verified in the app E2E.

## Public API

Everything public is exported from `src/index.ts`. Deep imports are rejected by the boundary lint rules (`tooling/eslint-config`).

`createReaderBridge({bookId,rendition,sections,blocks,themeRoot?})` implements the frozen core ReaderBridge contract plus `dispose()` and `refreshLocation()`. The callbacks return unsubscribe functions. Sections and blocks are read through supplied getters so structural indexing can update without reconnecting the rendition. Location updates debounce 40ms, resolve `mergedInto` and suppress repeated sections. `quoteRange(range,quote)` uses the shared grounding matcher and maps offsets to text nodes inside one block. Script/style/nav and annotation text is excluded.

`quoteToCfi` returns null for a block outside the rendered spine. The caller displays the block CFI first and retries; it never guesses a quote from another block. Evidence and step annotations use separate classes; disposal clears listeners and marks. Theme events follow Flow's root and injected theme style.

## Catch me up

Use `createRecapMapper(index => tab.sections?.[index]?.document)` with loaded EPUB spine documents. Its `window(span, cutoff, highlightRanges)` returns a block clipper for `selectRecapPassages`. Points and ranges must round-trip to their original CFIs. Clipping uses DOM order before applying the same text normalization as the structural index.

`mapper.preview({start, end})` gives local text and a short marker CFI. `mapper.quote(cfiRange, quote)` resolves only within the clipped range. Both return null on missing text. Use `mapper.compare(a, b)` for accurate point order across inline elements or `compareRecapPoints(a, b)` for provisional navigation before the documents load.

## Example

```ts
const bridge = createReaderBridge({
  bookId,
  rendition,
  sections: () => sections,
  blocks: () => blocks,
})
const off = bridge.onLocationChange(({ sectionId }) =>
  requestSection(sectionId),
)
// On book close:
off()
bridge.dispose()
```

## Scripts

- `pnpm lint` · `pnpm typecheck` · `pnpm test`

## Reading memory

For Catch Me Up, pass each focused viewport, explicit forward intent, and
interruption into `trackPage(previous, event)`. Only a matched relocation
after five seconds of active dwell emits a `span`. `selectionSpan(range, toCfi)` converts an ordered DOM Range to two point CFIs without changing the
selection. Neither function persists anything or opens the Illustrate pane.

## Explain this

Use `selectionTextRange(range)` to snapshot an ordered selection with character endpoints. Pass its CFI, exact text and the indexed blocks in reading order to `resolveExplainSelection(contents, cfi, text, blocks)`. This checks the live document and returns exclusive offsets into each block’s indexed text. It rejects stale, unindexed and ambiguous selections. `explainSourceCfi(document, citation)` checks the quote and its original offsets before jumping, even if two sentences have the same text (§14).

Use `practiceSections(sections, startCfi, endCfi)` to get the nonempty sections on a page and the first one ending there. Practice uses the original section boundaries even for sections grouped for illustrations.
