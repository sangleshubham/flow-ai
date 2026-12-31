import { make } from '@illus/core/testing'
import { describe, expect, it } from 'vitest'
import { practiceSections } from '../src/index.ts'

const at = (n: number) => 'epubcfi(/6/2!/4/' + n + '/1:1)'
const a = make.sectionNode({
  sectionId: 'first',
  cfiStart: at(2),
  cfiEnd: at(6),
  blockIds: ['one'],
  mergedInto: 'next',
})
const b = make.sectionNode({
  sectionId: 'next',
  cfiStart: at(8),
  cfiEnd: at(14),
  blockIds: ['two'],
})

describe('practice section choices', () => {
  it('prefers the section just ending on a shared page even if it is merged for illustration', () => {
    expect(practiceSections([a, b], at(4), at(10))).toEqual({
      choices: [a, b],
      ending: a,
    })
  })
  it('offers a section mid-page without assuming completion, skipping empty headings', () => {
    expect(
      practiceSections([{ ...a, blockIds: [] }, b], at(2), at(12)),
    ).toEqual({ choices: [b] })
    expect(practiceSections([a, b], at(10), at(12))).toEqual({ choices: [b] })
  })
  it('invites at the end of the final section and rejects inverted pages', () => {
    expect(practiceSections([a, b], at(12), at(14))).toEqual({
      choices: [b],
      ending: b,
    })
    expect(practiceSections([a, b], at(14), at(10)).choices).toEqual([])
  })
})
