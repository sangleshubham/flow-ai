import { make } from '@illus/core/testing'
import type { Block } from '@illus/core'
import { describe, expect, test } from 'vitest'
import {
  buildRecapRequest,
  selectRecapPassages,
  verifyRecapAnswer,
} from '../src/index.ts'

const eligible =
  'The leader sends heartbeats so that followers know it is still alive.'
const excluded =
  'When a follower misses heartbeats it starts an election for a new term.'
const block = make.block({
  text: 'Earlier. ' + eligible + ' ' + excluded,
  blockId: 'chapter:future-elections#b0',
  sectionId: 'chapter:future-elections',
  label: 'Secret label',
  cfiRange: 'chapter-3',
})
const span = { start: 'here', end: 'stop' }
const input = {
  blocks: [block],
  spans: [span],
  cutoff: span.end,
  mapper: {
    window: () => () => ({
      text: eligible,
      cfiRange: 'local-only',
      highlighted: false,
    }),
  },
}

describe('Catch me up request and citations', () => {
  test('serializes only the clipped text under an opaque alias, with no metadata or prefix', () => {
    const passages = selectRecapPassages(input)
    expect(buildRecapRequest(passages)).toEqual({
      prefix: '',
      body: JSON.stringify({ excerpts: [{ blockId: 'r1', text: eligible }] }),
    })
    expect(passages[0]).toMatchObject({
      blockId: block.blockId,
      cfiRange: 'local-only',
    })
  })
  test('rejects a post-cutoff citation and any point that includes it, even in the same paragraph', () => {
    const passages = selectRecapPassages(input)
    const valid = { blockId: 'r1', quote: 'sends heartbeats' }
    const invalid = { blockId: 'r1', quote: excluded }
    const supported = { text: 'Signals liveness.', citations: [valid] }
    const keyIdea = { text: 'Elections follow.', citations: [invalid] }
    const points = [
      supported,
      { ...keyIdea, citations: [valid, invalid] },
      { ...supported, citations: [{ ...valid, blockId: block.blockId }] },
    ]
    expect(verifyRecapAnswer({ points, keyIdea }, passages)).toEqual({
      points: [
        {
          text: supported.text,
          citations: [
            {
              blockId: block.blockId,
              sectionId: block.sectionId,
              cfiRange: 'local-only',
              quote: valid.quote,
            },
          ],
        },
      ],
      keyIdea: null,
    })
    expect(
      verifyRecapAnswer({ points: [], keyIdea: supported }, passages).keyIdea
        ?.text,
    ).toBe(supported.text)
  })
  test('never promotes empty, ambiguous or single-word fragments to a request', () => {
    expect(selectRecapPassages({ ...input, spans: [] })).toEqual([])
    expect(
      selectRecapPassages({ ...input, mapper: { window: () => null } }),
    ).toEqual([])
    expect(
      selectRecapPassages({ ...input, mapper: { window: () => () => null } }),
    ).toEqual([])
    expect(
      selectRecapPassages({
        ...input,
        mapper: {
          window: () => () => ({
            ...input.mapper.window()(),
            text: 'heartbeats',
          }),
        },
      }),
    ).toEqual([])
  })
  test('does not bridge a gap or merge two excerpts from the same block', () => {
    const a = 'This is the earlier reading.'
    const b = 'Now we jump here.'
    const passages = selectRecapPassages({
      ...input,
      blocks: [{ ...block, text: a + ' gap ' + b }],
      spans: [{ start: 'a', end: 'e' }, span],
      mapper: {
        window: (s: typeof span) => () => ({
          text: s.start === 'a' ? a : b,
          cfiRange: s.start,
          highlighted: false,
        }),
      },
    })
    expect(passages.map((p) => p.text)).toEqual([a, b])
    expect(buildRecapRequest(passages).body).not.toContain('gap')
    const answer = {
      points: [{ text: 'first', citations: [{ blockId: 'r1', quote: b }] }],
      keyIdea: null,
    }
    expect(verifyRecapAnswer(answer, passages).points).toEqual([])
  })
  test('prefers recent complete ideas and highlights, deduplicates and enforces both caps', () => {
    const blocks = Array.from({ length: 14 }, (_, i) =>
      make.block({
        blockId: String(i),
        text: 'This is a full sentence ' + i + '.',
        cfiRange: String(i),
      }),
    )
    const mapper = {
      window:
        () =>
        ({ text, cfiRange }: Block) => ({
          text,
          cfiRange,
          highlighted: cfiRange === '0',
        }),
    }
    const passages = selectRecapPassages({
      ...input,
      blocks,
      mapper,
      spans: [span, span],
    })
    expect(passages.map((p) => p.blockId)).toEqual([
      '0',
      '7',
      '8',
      '9',
      '10',
      '11',
      '12',
      '13',
    ])
    const big = selectRecapPassages({
      ...input,
      blocks: blocks.map((b) => ({ ...b, text: b.text.repeat(580) })),
      mapper,
    })
    expect(big.length).toBeGreaterThan(0)
    expect(buildRecapRequest(big).body.length).toBeLessThanOrEqual(8000)
    expect(big.every((p) => p.text.endsWith('.'))).toBe(true)
  })
})
