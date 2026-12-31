import { EpubCFI } from '@flow/epubjs'
import { blockTextOfRange } from '@illus/book-index'
import { make } from '@illus/core/testing'
import { describe, expect, it } from 'vitest'
import {
  explainSourceCfi,
  resolveExplainSelection,
  selectionTextRange,
} from '../src/index.ts'

function setup(body: string) {
  const doc = document.implementation.createHTMLDocument()
  doc.body.innerHTML = body
  const contents = {
    document: doc,
    sectionIndex: 0,
    cfiFromRange: (range: Range) => new EpubCFI(range, '/6/2').toString(),
    range: (cfi: string) => new EpubCFI(cfi).toRange(doc),
  }
  const blocks = Array.from(doc.body.children, (el, i) => {
    const range = doc.createRange()
    range.selectNodeContents(el)
    const source = selectionTextRange(range)
    const kind = el.localName === 'pre' ? 'code' : 'paragraph'
    const text = blockTextOfRange(source, kind)
    return make.block({
      kind,
      text,
      blockId: 'b' + i,
      cfiRange: contents.cfiFromRange(source),
      ...(kind === 'code' && { code: { source: text } }),
    })
  })
  function resolve(selection: Range, text = selection.toString()) {
    return resolveExplainSelection(
      contents,
      contents.cfiFromRange(selection),
      text,
      blocks,
    )
  }
  return { doc, contents, blocks, resolve }
}

describe('Explain this selection mapping', () => {
  it('round-trips the second occurrence across inline tags and collapsed whitespace', () => {
    const { doc, blocks, resolve, contents } = setup(
      '<p>same words. <b>same</b>   words.</p>',
    )
    const range = doc.createRange()
    range.setStart(doc.querySelector('b')!.firstChild!, 0)
    range.setEnd(doc.querySelector('p')!.lastChild!, 8)
    const spans = resolve(range)
    expect(spans).toEqual([{ blockId: 'b0', start: 12, end: 22 }])
    const cfi = explainSourceCfi(doc, {
      ...spans[0]!,
      cfiRange: blocks[0]!.cfiRange,
      quote: 'same words',
    })
    expect(cfi).toBe(contents.cfiFromRange(range))
  })
  it('handles element endpoints and reverse selections without modifying the original range', () => {
    const { doc, resolve } = setup('<p>First</p><p><b>Second</b> part</p>')
    const range = doc.createRange()
    range.selectNodeContents(doc.body)
    const ordered = selectionTextRange(range)
    expect(ordered.startContainer.nodeType).toBe(3)
    expect(range.startContainer).toBe(doc.body)
    expect(resolve(ordered)).toEqual([
      { blockId: 'b0', start: 0, end: 5 },
      { blockId: 'b1', start: 0, end: 11 },
    ])
  })
  it('preserves indentation and newlines for code offsets', () => {
    const { doc, blocks, resolve, contents } = setup(
      '<pre>assert x\n    assert x</pre>',
    )
    const range = doc.createRange()
    range.setStart(doc.querySelector('pre')!.firstChild!, 13)
    range.setEnd(doc.querySelector('pre')!.firstChild!, 21)
    expect(resolve(range)).toEqual([{ blockId: 'b0', start: 13, end: 21 }])
    expect(
      explainSourceCfi(doc, {
        cfiRange: blocks[0]!.cfiRange,
        quote: 'assert x',
        start: 13,
        end: 21,
      }),
    ).toBe(contents.cfiFromRange(range))
  })
  it('rejects a stale range, an incorrect spine and changed index text', () => {
    const { doc, blocks, contents, resolve } = setup('<p>Claim one.</p>')
    const range = doc.createRange()
    range.selectNodeContents(doc.body)
    const selected = selectionTextRange(range)
    expect(() => resolve(selected, 'Claim two.')).toThrow(/select/i)
    contents.sectionIndex = 1
    expect(() => resolve(selected)).toThrow(/select/i)
    contents.sectionIndex = 0
    blocks[0]!.text = 'Changed'
    expect(() => resolve(selected)).toThrow(/select/i)
    expect(
      explainSourceCfi(doc, {
        cfiRange: blocks[0]!.cfiRange,
        quote: 'Claim',
        start: 3,
        end: 8,
      }),
    ).toBeNull()
  })
  it('never sends a flattened inline fraction as a literal expression', () => {
    const { doc, resolve } = setup(
      '<p>votes <math><mfrac><mi>n</mi><mn>2</mn></mfrac></math></p>',
    )
    const range = doc.createRange()
    range.selectNodeContents(doc.querySelector('math')!)
    expect(() => resolve(selectionTextRange(range))).toThrow(/notation/i)
  })
})
