import type { Block } from '@illus/core'
import { verifyChatAnswer } from './chat.ts'

type Span = { start: string; end: string }
type Fragment = { text: string; cfiRange: string; highlighted: boolean }
type Clip = (block: Block) => Fragment | null
interface RecapQuery {
  /** Reading order within each span. Spans run from oldest to newest. */
  blocks: readonly Block[]
  spans: readonly Span[]
  cutoff: string
  highlights?: readonly string[]
  mapper: {
    window(
      span: Span,
      cutoff: string,
      highlights: readonly string[],
    ): Clip | null
  }
}
export type RecapPassage = Pick<
  Block,
  'blockId' | 'sectionId' | 'cfiRange' | 'text'
>
type Claim = {
  text: string
  citations: readonly { blockId: string; quote: string }[]
}
export interface VerifiedRecapPart {
  text: string
  citations: (Omit<RecapPassage, 'text'> & { quote: string })[]
}

const MAX_EXCERPTS = 8
const MAX_BODY = 8000
const alias = (index: number) => 'r' + (index + 1)

/** Block IDs embed heading slugs. Only request-local handles can cross this boundary. */
export function buildRecapRequest(passages: readonly RecapPassage[]) {
  const excerpts = passages.map(({ text }, i) => ({ blockId: alias(i), text }))
  return { prefix: '', body: JSON.stringify({ excerpts }) }
}

function tail(text: string) {
  if (text.length <= 2000) return text
  const fragment = text.slice(-2000)
  const boundary = fragment.search(/(?<=[.!?])\s+|(?<=[。！？])/u)
  return boundary >= 0
    ? fragment.slice(boundary).trimStart()
    : fragment.replace(/^\S*\s+/u, '')
}

/** No lexical fallback. Each independent fragment retains its own range and citation handle. */
export function selectRecapPassages({
  blocks,
  spans,
  cutoff,
  mapper,
  highlights = [],
}: RecapQuery): RecapPassage[] {
  const candidates = new Map<
    string,
    { passage: RecapPassage; priority: number; order: number }
  >()
  let order = 0
  for (const span of spans) {
    const clip = mapper.window(span, cutoff, highlights)
    if (!clip) continue
    for (const block of blocks) {
      const fragment = clip(block)
      if (!fragment || !block.text.includes(fragment.text)) continue
      const text = tail(fragment.text.trim())
      // Don't send a lone selected word as the entire context for a recap.
      if (
        !/\S\s+\S|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{4}/u.test(
          text,
        )
      )
        continue
      const { blockId, sectionId } = block
      const { cfiRange, highlighted } = fragment
      const priority =
        (highlighted ? 2 : 0) + (/[.!?。！？]["'’”)]?$/u.test(text) ? 1 : 0)
      candidates.set(cfiRange, {
        passage: { blockId, sectionId, cfiRange, text },
        priority,
        order: order++,
      })
    }
  }
  const ranked = [...candidates.values()].sort(
    (a, b) => b.priority - a.priority || b.order - a.order,
  )
  const selected: typeof ranked = []
  for (const candidate of ranked) {
    const next = [...selected, candidate]
    if (
      buildRecapRequest(next.map((item) => item.passage)).body.length > MAX_BODY
    )
      continue
    selected.push(candidate)
    if (selected.length === MAX_EXCERPTS) break
  }
  return selected.sort((a, b) => a.order - b.order).map((item) => item.passage)
}

/** Verify the gateway-parsed response against exactly the same clipped excerpts. */
export function verifyRecapAnswer(
  answer: { points: readonly Claim[]; keyIdea: Claim | null },
  passages: readonly RecapPassage[],
) {
  const sources = passages.map(({ text, sectionId }, i) => ({
    blockId: alias(i),
    text,
    sectionId,
    title: '',
  }))
  const originals = new Map(passages.map((p, i) => [alias(i), p]))
  function verify(parts: readonly Claim[]): VerifiedRecapPart[] {
    return verifyChatAnswer({ parts }, sources).map(({ text, citations }) => ({
      text,
      citations: citations.map((citation) => {
        const { blockId, sectionId, cfiRange } = originals.get(
          citation.blockId,
        )!
        return { blockId, sectionId, cfiRange, quote: citation.quote }
      }),
    }))
  }
  return {
    points: verify(answer.points),
    keyIdea: answer.keyIdea ? verify([answer.keyIdea])[0] ?? null : null,
  }
}
