import { TeachFeedbackAnswer, TeachPromptAnswer } from '@illus/core'
import type { Block, SectionNode } from '@illus/core'
import { verifyChatAnswer } from './chat.ts'

const MAX_EXCERPTS = 8
const MAX_TEXT = 8000
const MAX_ANSWER = 3000
const RESELECT = 'Choose a passage within one section and try again.'
const SMALLER = 'Choose a shorter passage to practice.'
const INVALID_GUIDE =
  'Could not verify a question for this passage. Try another passage.'
const INVALID_FEEDBACK =
  'Could not verify the feedback. Review the passage or try again.'

type Span = { blockId: string; start: number; end: number }
type Query = {
  section: Pick<SectionNode, 'sectionId' | 'blockIds'>
  blocks: readonly Block[]
  /** Omit only after the reader chooses a whole section. */
  spans?: readonly Span[]
}
export type TeachPassage = Pick<
  Block,
  'blockId' | 'sectionId' | 'text' | 'cfiRange'
> & { offset: number }
export type TeachCitation = Span &
  Pick<Block, 'sectionId' | 'cfiRange'> & { quote: string }
type Feedback = TeachFeedbackAnswer['items'][number]
export type VerifiedTeachItem = Omit<Feedback, 'citation'> & {
  citation: TeachCitation
}

function excerpt(block: Block, start: number, end: number): TeachPassage {
  const { blockId, sectionId, cfiRange } = block
  const slice = block.text.slice(start, end)
  const text = slice.trim()
  return {
    blockId,
    sectionId,
    cfiRange,
    text,
    offset: start + slice.indexOf(text),
  }
}

/** Only the section's own blocks, in indexed order. A selection must resolve in full. */
export function selectTeachPassages({
  section,
  blocks,
  spans,
}: Query): TeachPassage[] {
  const local = new Map(
    blocks
      .filter((b) => b.sectionId === section.sectionId)
      .map((b) => [b.blockId, b]),
  )
  if (spans) {
    if (!spans.length) throw new Error(RESELECT)
    if (spans.length > MAX_EXCERPTS) throw new Error(SMALLER)
    const first = section.blockIds.indexOf(spans[0]!.blockId)
    const selected = spans.map(({ blockId, start, end }, i) => {
      const block = local.get(blockId)
      if (
        !block ||
        section.blockIds[first + i] !== blockId ||
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        end <= start ||
        end > block.text.length ||
        (i > 0 && block.text.slice(0, start).trim()) ||
        (i < spans.length - 1 && block.text.slice(end).trim())
      )
        throw new Error(RESELECT)
      return excerpt(block, start, end)
    })
    checkScope(selected)
    return selected
  }

  const passages: TeachPassage[] = []
  let remaining = MAX_TEXT
  for (const id of section.blockIds) {
    const block = local.get(id)
    if (!block) throw new Error(RESELECT)
    if (!block.text.trim()) continue
    // Prefer adjacent complete blocks. For one very long block keep a complete sentence or line.
    let end = block.text.length
    if (end > remaining) {
      if (passages.length) break
      const prefix = block.text.slice(0, remaining)
      const boundary = Math.max(
        ...['.', '!', '?', '。', '！', '？', '\n'].map((ch) =>
          prefix.lastIndexOf(ch),
        ),
      )
      if (boundary < 0) throw new Error(SMALLER)
      end = boundary + 1
    }
    const p = excerpt(block, 0, end)
    passages.push(p)
    remaining -= p.text.length
    if (
      end < block.text.length ||
      passages.length === MAX_EXCERPTS ||
      !remaining
    )
      break
  }
  checkScope(passages)
  return passages
}

function checkScope(passages: readonly TeachPassage[]) {
  if (
    !passages.length ||
    passages.some(
      (p) => !p.text.trim() || p.sectionId !== passages[0]!.sectionId,
    )
  )
    throw new Error(RESELECT)
  if (
    passages.length > MAX_EXCERPTS ||
    passages.reduce((total, p) => total + p.text.length, 0) > MAX_TEXT
  )
    throw new Error(SMALLER)
}

// Block IDs may encode private section names. Resolve the short aliases locally.
function excerptsFor(passages: readonly TeachPassage[]) {
  checkScope(passages)
  return passages.map(({ text }, i) => ({ blockId: 't' + (i + 1), text }))
}

export function buildTeachPromptRequest(passages: readonly TeachPassage[]) {
  return {
    prefix: '',
    body: JSON.stringify({ excerpts: excerptsFor(passages) }),
  }
}

/** Reject the entire question if even one required idea lacks exact evidence. */
export function verifyTeachPrompt(
  answer: TeachPromptAnswer,
  passages: readonly TeachPassage[],
): TeachPromptAnswer {
  const result = TeachPromptAnswer.safeParse(answer)
  if (!result.success || !result.data.ideas.length)
    throw new Error(INVALID_GUIDE)
  const parts = result.data.ideas.map(({ idea, citation }) => ({
    text: idea,
    citations: [citation],
  }))
  const sources = excerptsFor(passages).map((p, i) => ({
    ...p,
    sectionId: passages[i]!.sectionId,
    title: '',
  }))
  if (verifyChatAnswer({ parts }, sources).length !== parts.length)
    throw new Error(INVALID_GUIDE)
  return result.data
}

function checkAnswer(answer: string) {
  if (!answer.trim()) throw new Error('Write an explanation first.')
  if (answer.length > MAX_ANSWER)
    throw new Error('Shorten your explanation to 3,000 characters.')
}

export function buildTeachFeedbackRequest(
  passages: readonly TeachPassage[],
  guide: TeachPromptAnswer,
  answer: string,
) {
  checkAnswer(answer)
  const prompt = verifyTeachPrompt(guide, passages)
  return {
    prefix: '',
    body: JSON.stringify({ excerpts: excerptsFor(passages), prompt, answer }),
  }
}

/** Require the same evidence as the verified guide. Never accept an unrelated true quotation. */
export function verifyTeachFeedback(
  response: TeachFeedbackAnswer,
  passages: readonly TeachPassage[],
  guide: TeachPromptAnswer,
  answer: string,
): VerifiedTeachItem[] {
  checkAnswer(answer)
  const { ideas } = verifyTeachPrompt(guide, passages)
  const result = TeachFeedbackAnswer.safeParse(response)
  if (!result.success || result.data.items.length !== ideas.length)
    throw new Error(INVALID_FEEDBACK)
  const excerpts = excerptsFor(passages)
  const items = result.data.items.map(({ citation, ...item }) => {
    const idea = ideas.find((i) => i.id === item.ideaId)
    const { blockId, quote } = citation
    if (
      !idea ||
      idea.citation.blockId !== blockId ||
      idea.citation.quote !== quote ||
      (item.answerSpan !== null && !answer.includes(item.answerSpan)) ||
      // A fragment of the same book quote cannot establish disagreement.
      (item.category === 'contradicted' &&
        item.answerSpan !== null &&
        quote.includes(item.answerSpan)) ||
      (item.category === 'missing' && answer.includes(quote))
    )
      throw new Error(INVALID_FEEDBACK)
    const p = passages[excerpts.findIndex((e) => e.blockId === blockId)]!
    const start = p.offset + p.text.indexOf(quote)
    return {
      ...item,
      citation: {
        blockId: p.blockId,
        sectionId: p.sectionId,
        cfiRange: p.cfiRange,
        quote,
        start,
        end: start + quote.length,
      },
    }
  })
  return items.filter(
    ({ category }, i) =>
      (category !== 'contradicted' && category !== 'missing') ||
      items.findIndex((item) => item.category === category) === i,
  )
}
