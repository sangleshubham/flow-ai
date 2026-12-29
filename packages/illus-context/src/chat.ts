import type { Block, SectionNode } from '@illus/core'

import type { LexicalSearch } from './pack.ts'

export interface ChatPassage {
  blockId: string
  sectionId: string
  title: string
  text: string
}

interface ChatQuery {
  question: string
  history: readonly { question: string; answer: string }[]
  blocks: readonly Block[]
  sections: readonly SectionNode[]
  currentSectionId?: string
  lexical: LexicalSearch
}

const MAX_PASSAGES = 12
const MAX_EXCERPT = 1800
const MAX_CONTEXT = 18000
const FILLER = new Set(
  'a an the and or but if as at by on from in of for to with about are is was were be been will can could would should have has had do does did what why where when how which who tell show me us i you we your author book chapter section passage page say says explain describe define summarize summary this that these those here there it its they them their more please'.split(
    ' ',
  ),
)

const OVERVIEW_WORDS = new Set(
  'give provide overview main key central big idea ideas point points theme themes takeaway takeaways overall brief short whole entire'.split(
    ' ',
  ),
)

function terms(text: string): string[] {
  return [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu))].filter(
    (word) => !FILLER.has(word),
  )
}

// Keep a contiguous slice of the original block so even the ends remain verifiable.
function excerpt(text: string, keywords: string[]): string {
  if (text.length <= MAX_EXCERPT) return text
  const lower = text.toLowerCase()
  const match =
    keywords.map((word) => lower.indexOf(word)).find((offset) => offset >= 0) ??
    0
  const start = Math.max(
    0,
    Math.min(match - MAX_EXCERPT / 3, text.length - MAX_EXCERPT),
  )
  return text.slice(start, start + MAX_EXCERPT)
}

/** Whole-book lookup is explicit in chat (ADR 0073). Illustration packing keeps its ordinal gate. */
export function selectChatPassages(input: ChatQuery): ChatPassage[] {
  const { question, history, blocks, sections, currentSectionId, lexical } =
    input
  if (!question.trim()) return []
  const byId = new Map(blocks.map((block) => [block.blockId, block]))
  const bySection = new Map(
    sections.map((section) => [section.sectionId, section]),
  )
  const current = currentSectionId && bySection.get(currentSectionId)
  const previous = history.at(-1)
  const words = terms(question)
  const overview =
    /\bbook\b/i.test(question) &&
    words.every((word) => OVERVIEW_WORDS.has(word))
  const refersToThis =
    !overview &&
    /\bthis\b/i.test(question) &&
    words.every((word) => word === 'mean')
  const local =
    /\b(this (?:section|chapter|passage|page)|here)\b/i.test(question) ||
    (refersToThis && !previous)
  const keywords = overview || refersToThis ? [] : words.slice(0, 32)
  if (
    previous &&
    !local &&
    !overview &&
    (refersToThis ||
      /\b(it|its|they|them|their|that|those|these|more|what about|how about|an example)\b|^\s*(why|how|and)\s*\??\s*$/i.test(
        question,
      ))
  ) {
    keywords.push(
      ...terms(previous.question).slice(0, 16),
      ...terms(previous.answer).slice(0, 8),
    )
  }

  // The insertion order is the retrieval priority. Keep direct matches ahead of neighbours.
  const ids = new Set<string>()
  if (local && current)
    current.blockIds.slice(0, 2).forEach((id) => ids.add(id))
  if (keywords.length) {
    const hits = lexical.search([...new Set(keywords)].join(' '), {
      beforeOrdinal: Number.MAX_SAFE_INTEGER,
      limit: MAX_PASSAGES,
    })
    for (const hit of hits) if (byId.has(hit.blockId)) ids.add(hit.blockId)
    // MiniSearch indexes body text only. Some books introduce a term solely in a heading.
    for (const section of sections) {
      if (ids.size >= MAX_PASSAGES) break
      if (
        section.blockIds[0] &&
        terms(section.title).some((word) => keywords.includes(word))
      )
        ids.add(section.blockIds[0])
    }
  }
  if (local && current)
    current.blockIds.slice(0, MAX_PASSAGES).forEach((id) => ids.add(id))
  if (overview) {
    // Include both ends of the book, skipping sections without quotable text.
    const starts = sections.flatMap((section) => {
      const id = section.blockIds.find((id) => byId.get(id)?.text.trim())
      return id ? [id] : []
    })
    const count = Math.min(MAX_PASSAGES, starts.length)
    const stride = (starts.length - 1) / Math.max(1, count - 1)
    // Prioritize the endpoints in case the serialized size cap cuts the sample short.
    if (count) {
      ids.add(starts[0]!)
      ids.add(starts[starts.length - 1]!)
    }
    for (let i = 1; i < count - 1; i++) ids.add(starts[Math.round(i * stride)]!)
  }

  for (const id of [...ids]) {
    if (ids.size >= MAX_PASSAGES) break
    const block = byId.get(id)
    const siblings = block && bySection.get(block.sectionId)?.blockIds
    if (!siblings) continue
    const index = siblings.indexOf(id)
    if (index < 0) continue
    for (const neighbor of [siblings[index + 1], siblings[index - 1]])
      if (neighbor) ids.add(neighbor)
  }

  const passages: ChatPassage[] = []
  let remaining = MAX_CONTEXT - 2
  for (const blockId of ids) {
    const block = byId.get(blockId)
    if (!block?.text.trim()) continue
    const section = bySection.get(block.sectionId)
    if (!section) continue
    const passage = {
      blockId,
      sectionId: block.sectionId,
      title: section.title || section.spineHref,
      text: excerpt(block.text, keywords),
    }
    const size = JSON.stringify(passage).length + 1
    if (size > remaining) continue
    passages.push(passage)
    remaining -= size
    if (passages.length === MAX_PASSAGES) break
  }
  return passages
}

type Quote = { blockId: string; quote: string }
export type ChatCitation = Quote & { sectionId: string; title: string }
export type VerifiedChatPart = { text: string; citations: ChatCitation[] }

/** Only displayed excerpts can authorize a citation. Never repair IDs or accept near matches. */
export function verifyChatAnswer(
  answer: { parts: readonly { text: string; citations: readonly Quote[] }[] },
  passages: readonly ChatPassage[],
): VerifiedChatPart[] {
  const sources = new Map(passages.map((p) => [p.blockId, p]))
  const verified: VerifiedChatPart[] = []
  for (const part of answer.parts) {
    const text = part.text.trim()
    if (!text || !part.citations.length) continue
    const citations: ChatCitation[] = []
    const valid = part.citations.every(({ blockId, quote }) => {
      const source = sources.get(blockId)
      quote = quote.trim()
      if (!source || !quote || !source.text.includes(quote)) return false
      if (!citations.some((c) => c.blockId === blockId && c.quote === quote))
        citations.push({
          blockId,
          quote,
          sectionId: source.sectionId,
          title: source.title,
        })
      return true
    })
    if (valid) verified.push({ text, citations })
  }
  return verified
}

/** Missing replay fixture: rank verbatim sentence excerpts, never synthesize a claim. */
export function replayChatCitations(
  question: string,
  passages: readonly ChatPassage[],
): Quote[] {
  const words = terms(question)
  const overview =
    /\bbook\b/i.test(question) &&
    words.every((word) => OVERVIEW_WORDS.has(word))
  const keywords = new Set(overview ? [] : words)
  // Ties retain the search order. An overview has no keywords and takes one sample per passage.
  const best = new Map<string, Quote>()
  let highest = keywords.size ? 1 : 0
  for (const { blockId, text } of passages) {
    for (const sentence of text
      .trim()
      .split(/(?<=[.!?])\s+|(?<=[。！？])|\n+/u)) {
      const tokens = Array.from(sentence.matchAll(/\S+/gu))
      if (!tokens.length) continue
      // Slide across long sentences, keeping the original punctuation and whitespace.
      let score = -1
      let quote = ''
      for (let i = 0; i <= Math.max(0, tokens.length - 30); i++) {
        const end = tokens[Math.min(i + 29, tokens.length - 1)]!
        const window = sentence
          .slice(tokens[i]!.index, end.index + end[0].length)
          .slice(0, 500)
          .trim()
        const hits = terms(window).filter((word) => keywords.has(word)).length
        if (hits > score) {
          score = hits
          quote = window
        }
        if (score === keywords.size) break
      }
      if (score < highest) continue
      if (score > highest) {
        best.clear()
        highest = score
      }
      const key = quote.toLowerCase().replace(/\s+/g, ' ')
      if (!best.has(key) && best.size < 3) best.set(key, { blockId, quote })
      if (!keywords.size) break
    }
  }
  return [...best.values()]
}
