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
  const local = /\b(this (?:section|chapter|passage|page)|here)\b/i.test(
    question,
  )
  const keywords = terms(question).slice(0, 32)
  const previous = history.at(-1)
  if (
    previous &&
    !local &&
    /\b(it|its|they|them|their|that|those|these|more|what about|how about|an example)\b|^\s*(why|how|and)\s*\??\s*$/i.test(
      question,
    )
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
  if (!keywords.length && /\bbook\b/i.test(question)) {
    // Sample throughout the book instead of using only the opening pages.
    const chapters = sections.filter((section) => section.blockIds.length)
    const stride = Math.max(1, chapters.length / MAX_PASSAGES)
    for (let i = 0; i < chapters.length; i += stride)
      ids.add(chapters[Math.floor(i)]!.blockIds[0]!)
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
