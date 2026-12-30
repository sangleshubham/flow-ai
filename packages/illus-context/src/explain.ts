import type { Block, ExplainMode, ExplainSelectionAnswer } from '@illus/core'
import { verifyChatAnswer } from './chat.ts'

type Offsets = { start: number; end: number }
type ExplainQuery = {
  /** Indexed blocks in reading order. The bridge resolves offsets in Block.text. */
  blocks: readonly Block[]
  selection: string
  spans: readonly (Offsets & { blockId: string })[]
}

export type ExplainPassage = Pick<
  Block,
  'blockId' | 'sectionId' | 'cfiRange' | 'kind' | 'text'
> & {
  /** Start of the excerpt within the original block. */
  offset: number
  /** UTF-16 offsets within this excerpt, or null for supporting context. */
  selected: Offsets | null
  notation?: string
}

const MAX_BLOCKS = 4
const MAX_BODY = 6000
const SMALLER = 'Please select a smaller passage within one section.'
const RESELECT = 'Could not match the passage. Please select it again.'
const NOTATION =
  'The formula notation is unavailable. Select nearby text instead.'
const UNVERIFIED =
  'Could not verify the explanation against the selected text. Please try again.'

const alias = (index: number) => 's' + (index + 1)
const normalize = (s: string) =>
  s
    .normalize('NFC')
    .replace(/\u00ad/g, '')
    .replace(/\s+/gu, ' ')
    .trim()

function checkSelection(
  selection: string,
  passages: readonly ExplainPassage[],
) {
  const fragments = passages.flatMap(({ text, selected }) =>
    selected ? [text.slice(selected.start, selected.end)] : [],
  )
  if (selection.length > 2000 || passages.length > MAX_BLOCKS)
    throw new Error(SMALLER)
  // Range.toString() can omit separators between adjacent block elements.
  const target = normalize(selection)
  if (
    !target ||
    (target !== normalize(fragments.join(' ')) &&
      target !== normalize(fragments.join('')))
  )
    throw new Error(RESELECT)
}

function request(
  mode: ExplainMode,
  selection: string,
  passages: readonly ExplainPassage[],
) {
  const excerpts = passages.map(({ kind, text, selected, notation }, i) => ({
    blockId: alias(i),
    kind,
    text,
    selected,
    notation,
  }))
  return { prefix: '', body: JSON.stringify({ mode, selection, excerpts }) }
}

/** A fresh request contains just one perspective and the referenceable excerpts. */
export function buildExplainRequest(
  mode: ExplainMode,
  selection: string,
  passages: readonly ExplainPassage[],
) {
  checkSelection(selection, passages)
  if (mode === 'equation' && !passages.some((p) => p.selected && p.notation))
    throw new Error(NOTATION)
  const ctx = request(mode, selection, passages)
  if (ctx.body.length > MAX_BODY) throw new Error(SMALLER)
  return ctx
}

// Cut only at sentence boundaries (or source line breaks), never at decimal points.
function* sentences(text: string) {
  let start = 0
  for (const match of text.matchAll(/[.!?](?=\s|$)|[。！？]/gu)) {
    const end = match.index + 1
    yield { start, end }
    start = end
    while (/\s/u.test(text.charAt(start))) start++
  }
  if (start < text.length) yield { start, end: text.length }
}

function windowFor({ kind, text }: Block, { start, end }: Offsets) {
  if (kind === 'math') return { start: 0, end: text.length }
  if (kind === 'code') {
    const newline = text.indexOf('\n', end - 1)
    return {
      start: text.lastIndexOf('\n', start - 1) + 1,
      end: newline < 0 ? text.length : newline,
    }
  }
  let left = 0
  for (const sentence of sentences(text)) {
    if (sentence.start <= start) left = sentence.start
    if (sentence.end >= end) return { start: left, end: sentence.end }
  }
  return { start: left, end: text.length }
}

function excerpt(block: Block, range: Offsets, span?: Offsets): ExplainPassage {
  const { blockId, sectionId, cfiRange, kind, text } = block
  const offset = range.start
  const notation =
    kind === 'math'
      ? block.math?.tex?.trim() || block.math?.mathml?.trim()
      : undefined
  if (kind === 'figure' || (kind === 'math' && !notation))
    throw new Error(NOTATION)
  return {
    blockId,
    sectionId,
    cfiRange,
    kind,
    offset,
    notation,
    text: text.slice(offset, range.end),
    selected: span
      ? { start: span.start - offset, end: span.end - offset }
      : null,
  }
}

/** Select a local definition only if its subject occurs in the selected context. */
function definition(block: Block, words: Set<string>, beforeFormula = false) {
  for (const range of sentences(block.text)) {
    const sentence = block.text.slice(range.start, range.end)
    if (beforeFormula && /\b(?:formula|equation) below\b/i.test(sentence))
      return excerpt(block, range)
    const subject =
      /([\p{L}\p{N}_]+)\s+(?:is|are|means|denotes|refers to)\b/iu.exec(
        sentence,
      )?.[1]
    if (subject && /\p{L}/u.test(subject) && words.has(subject.toLowerCase()))
      return excerpt(block, range)
  }
}

/** Stay within four adjacent blocks. No retrieval index, history or model-generated summaries. */
export function selectExplainPassages({
  blocks,
  selection,
  spans,
}: ExplainQuery): ExplainPassage[] {
  if (selection.length > 2000 || spans.length > MAX_BLOCKS)
    throw new Error(SMALLER)
  if (!spans.length) throw new Error(RESELECT)
  const first = blocks.findIndex((b) => b.blockId === spans[0]!.blockId)
  const passages = spans.map((span, i) => {
    const block = blocks[first + i]
    const { start, end } = span
    if (
      !block ||
      span.blockId !== block.blockId ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end <= start ||
      end > block.text.length ||
      (i > 0 && block.text.slice(0, start).trim()) ||
      (i < spans.length - 1 && block.text.slice(end).trim())
    )
      throw new Error(RESELECT)
    if (block.sectionId !== blocks[first]!.sectionId) throw new Error(SMALLER)
    return excerpt(block, windowFor(block, span), span)
  })
  checkSelection(selection, passages)
  const fits = (items: ExplainPassage[]) =>
    request('prerequisites', selection, items).body.length <= MAX_BODY
  if (!fits(passages)) throw new Error(SMALLER)

  const words = new Set(
    passages.flatMap(
      (p) =>
        [p.text, p.notation]
          .join(' ')
          .toLowerCase()
          .match(/[\p{L}\p{N}_]+/gu) ?? [],
    ),
  )
  const section = passages[0]!.sectionId
  const after = blocks[first + spans.length]
  // A display equation often defines symbols in the sentence immediately following it.
  if (
    passages.some((p) => p.notation) &&
    spans.length < MAX_BLOCKS &&
    after?.sectionId === section &&
    after.kind === 'paragraph'
  ) {
    const symbols = definition(after, words)
    if (symbols && fits([...passages, symbols])) passages.push(symbols)
  }
  const earliest = Math.max(0, first + passages.length - MAX_BLOCKS)
  for (let i = first - 1; i >= earliest; i--) {
    const block = blocks[i]!
    if (block.sectionId !== section) break
    if (block.kind !== 'paragraph' && block.kind !== 'aside') continue
    const support = definition(
      block,
      words,
      i === first - 1 && !!passages[0]!.notation,
    )
    if (support && fits([...passages, support])) passages.push(support)
    if (passages.length === spans.length + 2) break
  }
  return passages
}

/** Check exact quotes first, then resolve each to the selected occurrence when possible. */
export function verifyExplainAnswer(
  answer: ExplainSelectionAnswer,
  mode: ExplainMode,
  passages: readonly ExplainPassage[],
) {
  if (answer.mode !== mode) throw new Error(UNVERIFIED)
  const sources = passages.map(({ text, sectionId }, i) => ({
    text,
    sectionId,
    blockId: alias(i),
    title: '',
  }))
  const [part] = verifyChatAnswer(
    { parts: [{ text: answer.explanation, citations: answer.citations }] },
    sources,
  )
  if (!part) throw new Error(UNVERIFIED)
  let supported = false
  const citations = part.citations.map(({ blockId, quote }) => {
    const p = passages[sources.findIndex((s) => s.blockId === blockId)]!
    let index = p.text.indexOf(quote)
    if (p.selected) {
      const match = p.text.indexOf(
        quote,
        Math.max(0, p.selected.start - quote.length + 1),
      )
      if (match >= 0 && match < p.selected.end) {
        index = match
        supported = true
      }
    }
    const start = p.offset + index
    return {
      blockId: p.blockId,
      sectionId: p.sectionId,
      cfiRange: p.cfiRange,
      quote,
      start,
      end: start + quote.length,
    }
  })
  if (!supported) throw new Error(UNVERIFIED)
  return { ...answer, citations }
}
