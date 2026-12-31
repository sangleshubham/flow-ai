import { make } from '@illus/core/testing'
import { describe, expect, test, vi } from 'vitest'

import {
  replayChatCitations,
  selectChatPassages,
  verifyChatAnswer,
} from '../src/index.ts'

const sections = [
  make.sectionNode({
    sectionId: 'a',
    title: 'Starting out',
    ordinal: 0,
    blockIds: ['a0'],
  }),
  make.sectionNode({
    sectionId: 'b',
    title: 'Consensus',
    ordinal: 10,
    blockIds: ['b0', 'b1'],
  }),
]
const blocks = [
  make.block({ blockId: 'a0', sectionId: 'a', text: 'An introduction.' }),
  make.block({
    blockId: 'b0',
    sectionId: 'b',
    text: 'The quorum is a majority.',
  }),
  make.block({
    blockId: 'b1',
    sectionId: 'b',
    text: 'For five servers this means three.',
  }),
]
const search = vi.fn((query: string, _opts: { beforeOrdinal: number }) =>
  query.includes('quorum')
    ? [
        { blockId: 'b0', score: 5 },
        { blockId: 'unknown', score: 2 },
      ]
    : [],
)
const input = {
  blocks,
  sections,
  lexical: { search },
  currentSectionId: 'a',
  history: [],
}

describe('selectChatPassages', () => {
  test('finds later chapters, includes nearby context and ignores stale hits', () => {
    const question = 'What is the quorum?'
    const passages = selectChatPassages({ ...input, question })
    expect(search).toHaveBeenCalledWith(
      'quorum',
      expect.objectContaining({ beforeOrdinal: expect.any(Number) }),
    )
    expect(search.mock.calls[0]?.[1].beforeOrdinal).toBeGreaterThan(10)
    expect(passages.map((p) => p.blockId)).toEqual(['b0', 'b1'])
    expect(passages[0]).toEqual({
      blockId: 'b0',
      sectionId: 'b',
      title: 'Consensus',
      text: blocks[1]!.text,
    })
    expect(
      selectChatPassages({ ...input, question, blocks: [...blocks].reverse() }),
    ).toEqual(passages)
  })

  test('matches a section title without a block hit and prioritizes explicit local questions', () => {
    expect(
      selectChatPassages({ ...input, question: 'Explain consensus' })[0]
        ?.blockId,
    ).toBe('b0')
    expect(
      selectChatPassages({ ...input, question: 'Summarize this section' }).map(
        (p) => p.blockId,
      ),
    ).toEqual(['a0'])
  })

  test.each([
    'What are the main ideas of this book?',
    'Give me an overview of the book',
    'What is this book about?',
  ])('samples the beginning and end for "%s"', (question) => {
    const sections = Array.from({ length: 25 }, (_, ordinal) =>
      make.sectionNode({
        ordinal,
        sectionId: String(ordinal),
        blockIds: ['block' + ordinal],
      }),
    )
    const blocks = sections.map(({ sectionId }) =>
      make.block({
        sectionId,
        blockId: 'block' + sectionId,
        text: 'Chapter ' + sectionId + ' long paragraph'.repeat(200),
      }),
    )
    const passages = selectChatPassages({
      ...input,
      question,
      sections,
      blocks,
    })
    expect(passages.map((p) => p.sectionId)).toEqual(
      expect.arrayContaining(['0', '24']),
    )
  })

  test.each(['What does this mean?', 'Summarize this'])(
    'interprets "%s" using the previous topic or current section',
    (question) => {
      expect(
        selectChatPassages({ ...input, question }).map((p) => p.blockId),
      ).toEqual(['a0'])
      const history = [{ question: 'What is a quorum?', answer: 'A majority.' }]
      expect(
        selectChatPassages({ ...input, question, history })[0]?.blockId,
      ).toBe('b0')
    },
  )

  test.each([
    'What does this book say about photosynthesis?',
    'What does this term photosynthesis mean?',
  ])('does not substitute unrelated excerpts for "%s"', (question) => {
    expect(selectChatPassages({ ...input, question })).toEqual([])
  })

  test('uses a prior topic for follow-ups but does not invent evidence for unrelated questions', () => {
    const history = [{ question: 'What is a quorum?', answer: 'A majority.' }]
    expect(
      selectChatPassages({ ...input, history, question: 'Why is that?' })[0]
        ?.blockId,
    ).toBe('b0')
    expect(
      selectChatPassages({
        ...input,
        history,
        question: 'What is photosynthesis?',
      }),
    ).toEqual([])
    expect(
      selectChatPassages({ ...input, history, question: 'Give an example' })[0]
        ?.blockId,
    ).toBe('b0')
    expect(selectChatPassages({ ...input, history, question: ' ' })).toEqual([])
  })

  test('returns bounded verbatim excerpts around matches even near the end of large blocks', () => {
    const text = 'prefix '.repeat(3000) + 'quorum.'
    const blocks = Array.from({ length: 50 }, (_, i) =>
      make.block({ blockId: 'item' + i, sectionId: 'b', text }),
    )
    const lexical = {
      search: () => blocks.map((b) => ({ blockId: b.blockId, score: 2 })),
    }
    const passages = selectChatPassages({
      ...input,
      blocks,
      lexical,
      question: 'quorum',
    })
    expect(passages[0]?.text).toContain('quorum')
    expect(passages.every((p) => text.includes(p.text))).toBe(true)
    expect(JSON.stringify(passages).length).toBeLessThanOrEqual(18000)
  })
})

describe('verifyChatAnswer', () => {
  const passage = {
    blockId: 'b0',
    sectionId: 'b',
    title: 'Consensus',
    text: 'The quorum is a majority.',
  }
  const citation = { blockId: 'b0', quote: 'quorum is a majority' }
  const part = { text: 'A majority.', citations: [citation] }
  test('takes source metadata only from the local passage and deduplicates repeated quotes', () => {
    const spoofed = { ...citation, sectionId: 'wrong', title: 'wrong' }
    expect(
      verifyChatAnswer(
        { parts: [{ ...part, citations: [spoofed, citation] }] },
        [passage],
      ),
    ).toEqual([
      {
        text: part.text,
        citations: [{ ...citation, title: 'Consensus', sectionId: 'b' }],
      },
    ])
  })

  test('drops entire unsupported parts, including slightly wrong quotes and mismatched IDs', () => {
    const parts = [
      { text: 'No source.', citations: [] },
      { ...part, citations: [citation, { ...citation, blockId: 'wrong' }] },
      {
        ...part,
        citations: [{ ...citation, quote: 'quorum is the majority' }],
      },
      { ...part, citations: [{ ...citation, quote: ' ' }] },
      { ...part, text: '  ' },
    ]
    expect(verifyChatAnswer({ parts }, [passage])).toEqual([])
    expect(
      verifyChatAnswer({ parts: [...parts, part] }, [passage]),
    ).toHaveLength(1)
    expect(verifyChatAnswer({ parts: [part] }, [])).toEqual([])
  })
})

describe('replayChatCitations', () => {
  const source = {
    blockId: 'a0',
    sectionId: 'a',
    title: 'Introduction',
    text: 'The leader sends heartbeats.',
  }
  test('ranks sentences within passages, dropping duplicates and unrelated neighbours', () => {
    const quote =
      'When a follower misses heartbeats it starts an election for a new term.'
    const paragraph = {
      ...source,
      blockId: 'b0',
      text:
        'A replicated log. '.repeat(22) +
        quote +
        ' The leader sends heartbeats.',
    }
    expect(
      replayChatCitations('What happens when a follower misses heartbeats?', [
        source,
        paragraph,
        { ...paragraph, blockId: 'c0' },
        { ...source, text: 'When a server starts, its clock resets.' },
      ]),
    ).toEqual([{ blockId: 'b0', quote }])
  })
  test('quotes at most 30 consecutive words including a late match in a long sentence', () => {
    const text = 'The quick brown fox '.repeat(15) + 'jumps over the  moon.'
    const [citation] = replayChatCitations('Where is the moon?', [
      { ...source, text },
    ])
    expect(citation?.quote).toContain('the  moon.')
    expect(citation!.quote.split(/\s+/).length).toBeLessThanOrEqual(30)
    expect(text).toContain(citation!.quote)
  })
  test('keeps short quotes for general questions and returns no unrelated sources for a specific question', () => {
    expect(replayChatCitations('Summarize this section', [source])).toEqual([
      { blockId: source.blockId, quote: source.text },
    ])
    expect(
      replayChatCitations('What is the subject of photosynthesis?', [source]),
    ).toEqual([])
  })
})
