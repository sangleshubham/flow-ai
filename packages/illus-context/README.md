# @illus/context

Browser compatibility: cross-reference arrays are awaited into locals before `Map.set`, preserving empty and multiple references under Next 12's async compiler (ADR 0037).

DOM-free context packer (spec §7): deterministic slot packing into a cacheable `prefix` and a per-call `body`.

- Owner: W3
- Spec: §7

## Public API

- `packContext(input): Promise<PackedContext>`: fills the nine §7 slots in priority order (`bookPrefix`, `current`, `subsections`, `referenced`, `definitions`, `path`, `previous`, `conceptModel`, `lexicalFallback`) under their caps (`SLOT_CAPS`) and the role's `budgetTokens`. Returns `{ prefix, body, usedBlockIds, dropped, tokens }`.
  - `current` is never truncated; any other slot that loses an item to its cap or the budget is listed in `dropped`.
  - Reading-position gating: concepts with `firstOrdinal` after the section, definitions from later sections and cross-references to later sections never enter.
  - Lexical fallback runs only when a non-code block has a back-reference phrase ("as we saw", "recall", "earlier", "previous chapter", "the approach above") and no resolved cross-reference; it queries `repo.lexical` (W1's `buildLexicalIndex`) with the sentence's content words, earlier ordinals only, top 3.
  - Byte-identical output for the same inputs, whatever order the store returns records in (tested).
  - `planItem` is appended as `<plan_item>`; `synthetic` packs a selection section that is not in the store.
- `ContextRepo`: the read-only store view it needs; `IllusRepos` plus an optional `lexical` satisfies it.
- `CONTEXT_VERSION`: part of the plan cache key; bump it when the packed format changes.
- Format helpers shared with `@illus/concepts`: `renderSection`, `renderBlock` (a caption-less figure with empty `text` carries its `figure.alt` as an `alt` attribute, ADR 0025), `escapeText` (escapes only a `<` that could open a tag, so code stays quotable), `estimateTokens` (`ceil(chars / 3.6)`), `clipTokens`.

Deliberate simplifications: a definition is its block clipped to 150 tokens around the quote (no ±1 neighbouring paragraph); the default concept-model state is the model's earlier patches, until W8 passes `conceptModelState`.

## Example

```ts
import { packContext } from '@illus/context'

const { prefix, body, usedBlockIds } = await packContext({
  role: 'planner',
  sectionId,
  budgetTokens: 12_000,
  repo: { ...repos, lexical: buildLexicalIndex(blocks, sections) },
})
```

## Book chat

Pass the active book’s blocks, sections and lexical index to `selectChatPassages` (ADR 0073). It searches all chapters, supplements direct hits with headings and neighbours, and uses the latest turn for follow-ups. Retrieval is lexical and can miss paraphrases. It returns at most twelve contiguous excerpts within 18,000 serialized characters. Illustration context keeps its reading-position limits.

```ts
import { selectChatPassages, verifyChatAnswer } from '@illus/context'

const passages = selectChatPassages({
  question,
  history,
  currentSectionId,
  blocks,
  sections,
  lexical,
})
// Use the same passages that were sent to the book-chat role.
const parts = verifyChatAnswer(parsedAnswer, passages)
```

Each returned part has at least one citation. A mismatched ID or non-verbatim quote invalidates the entire part. Section names and IDs come from the supplied passages. An empty result means there is no verified answer. The caller handles the Zod schema check and the insufficient-evidence message.

## Scripts

- `pnpm lint` · `pnpm typecheck` · `pnpm test`

For a missing replay fixture, `replayChatCitations(question, passages)` selects up to three distinct verbatim quotes with the strongest query overlap. Each quote is limited to 30 words. A request such as “Summarize this section” samples the retrieved text in order. The reader runs the resulting citations through `verifyChatAnswer`.

## Catch me up

Supply the active edition’s indexed blocks in reading order, saved spans from oldest to newest, a point CFI cutoff and optional highlight range CFIs. The reader bridge supplies the mapper for exact DOM clipping. Unresolvable fragments and isolated single words are skipped. Skip the model call when no passages remain.

```ts
import {
  buildRecapRequest,
  selectRecapPassages,
  verifyRecapAnswer,
} from '@illus/context'

const passages = selectRecapPassages({
  blocks,
  spans,
  cutoff,
  highlights,
  mapper,
})
if (passages.length) {
  const result = await llm.call('catch-me-up', buildRecapRequest(passages), {
    bookId,
    signal,
  })
  const { points, keyIdea } = verifyRecapAnswer(result.data, passages)
}
```

The selector favors highlights, complete sentences and recent spans. The serialized body is limited to eight excerpts and 8,000 characters. Request aliases keep IDs containing heading text local and distinguish disjoint selections of the same paragraph. Each point and key idea must cite exact quotes from the corresponding excerpt. The caller can navigate using the returned local CFI range and quote. These checks establish provenance, but cannot guarantee that a paraphrase correctly represents its source.

## Explain This

Pass the selected text, the section's indexed blocks in reading order and the bridge's verified, end-exclusive offsets in each selected block to `selectExplainPassages` ([ADR 0075](../../docs/adr/0075-explain-this.md), §7 and §16).

```ts
import {
  selectExplainPassages,
  buildExplainRequest,
  verifyExplainAnswer,
} from '@illus/context'

const passages = selectExplainPassages({ blocks, selection, spans })
const ctx = buildExplainRequest(mode, selection, passages)
const { data } = await llm.call('explain-selection', ctx, { bookId, signal })
const answer = verifyExplainAnswer(data, mode, passages)
```

The selector keeps the selected sentences or code lines intact and can include up to two nearby definitions. It matches common English definitions by subject, including symbol definitions following display math. It can miss other wordings. Display math requires indexed TeX or MathML. The selection is limited to 2,000 characters, the local window to four adjacent blocks and the JSON body to 6,000 characters. Selection errors throw before a request is made.

Only request-local aliases such as `s1` leave the device with the excerpts. On a mismatched mode, an invalid quote or a missing citation overlapping the selected occurrence, verification throws. Validated citations carry the local block ID, section ID, block CFI range and exact UTF-16 offsets in the full block text.

## Teach It Back

Use an indexed section and its blocks in reading order. Pass verified, end-exclusive selection spans for a passage. Omit spans only when the reader chooses the section. The selector limits the window to eight excerpts totaling 8,000 characters. Long sections use the opening blocks. The question identifies the specific topic. See [ADR 0076](../../docs/adr/0076-teach-it-back.md).

```ts
const passages = selectTeachPassages({ section, blocks, spans })
const question = await llm.call('teach-prompt', buildTeachPromptRequest(passages), { signal })
const guide = verifyTeachPrompt(question.data, passages)
// Show only guide.question and guide.topic. Submit the editable draft on request.
const check = buildTeachFeedbackRequest(passages, guide, draft)
const result = await llm.call('teach-feedback', check, { signal })
const items = verifyTeachFeedback(result.data, passages, guide, draft)
```

Keep the passages and guide local to one attempt. Verification throws on invalid evidence. Preserve the draft when that happens. Each verified item carries the original block ID, CFI and absolute UTF-16 offsets for navigation. Matching the source and answer text cannot establish whether the model interpreted them correctly.
