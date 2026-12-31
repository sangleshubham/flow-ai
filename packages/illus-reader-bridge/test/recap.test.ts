import { EpubCFI } from '@flow/epubjs'
import { blockTextOfRange } from '@illus/book-index'
import { make } from '@illus/core/testing'
import { describe, expect, it } from 'vitest'
import { compareRecapPoints, createRecapMapper } from '../src/index.ts'

function setup() {
  const docs = Array.from({ length: 3 }, () => {
    const doc = document.implementation.createHTMLDocument()
    doc.body.innerHTML =
      '<p>Earlier. <b>The  leader</b> is still alive. The election begins.</p>'
    return doc
  })
  function point(index: number, node: number, offset: number) {
    const range = docs[index]!.createRange()
    range.setStart(
      docs[index]!.querySelector('p')!.childNodes[node]!.firstChild ??
        docs[index]!.querySelector('p')!.childNodes[node]!,
      offset,
    )
    range.collapse(true)
    return new EpubCFI(range, '/6/' + (index + 1) * 2).toString()
  }
  function block(index: number) {
    const range = docs[index]!.createRange()
    const p = docs[index]!.querySelector('p')!
    range.setStart(p.firstChild!, 0)
    range.setEnd(p.lastChild!, p.lastChild!.textContent!.length)
    return make.block({
      text: blockTextOfRange(range),
      cfiRange: new EpubCFI(range, '/6/' + (index + 1) * 2).toString(),
    })
  }
  const mapper = createRecapMapper((i) => docs[i])
  const span = { start: point(0, 1, 0), end: point(0, 2, 16) }
  const cutoff = point(0, 2, 16)
  return { docs, point, block, mapper, span, cutoff }
}

describe('reading span mapping', () => {
  it('clips a paragraph at both endpoints before normalizing, with exact source and return CFIs', () => {
    const { docs, point, block, mapper, span, cutoff } = setup()
    const clip = mapper.window({ ...span, end: point(0, 2, 29) }, cutoff, [])!
    const source = clip(block(0))!
    expect(source.text).toBe('The leader is still alive.')
    expect(new EpubCFI(source.cfiRange).toRange(docs[0]).toString()).toBe(
      'The  leader is still alive.',
    )
    expect(mapper.quote(source.cfiRange, 'election')).toBeNull()
    const quote = mapper.quote(source.cfiRange, 'leader is still')!
    expect(new EpubCFI(quote).toRange(docs[0]).toString()).toBe(
      'leader is still',
    )
    const preview = mapper.preview(span)!
    expect(preview.text).toBe('The leader is still alive.')
    expect(new EpubCFI(preview.cfiRange).toRange(docs[0]).endOffset).toBe(16)
    expect(clip(block(1))).toBeNull()
  })
  it('keeps a marker on the completed page when the new spine begins at offset zero', () => {
    const { mapper, span, point, docs } = setup()
    const marker = mapper.preview({ ...span, end: point(1, 0, 0) })!
    expect(marker.text).toBe('The leader is still alive. The election begins.')
    const cfi = new EpubCFI(marker.cfiRange)
    expect(cfi.spinePos).toBe(0)
    expect(cfi.toRange(docs[0]).toString()).toMatch(/election begins\.$/)
  })
  it('ignores a later highlight within the same block and finds repeated text only after the marked start', () => {
    const { mapper, span, block, docs } = setup()
    const later = mapper.quote(block(0).cfiRange, 'election begins')!
    expect(mapper.window(span, span.end, [later])!(block(0))?.highlighted).toBe(
      false,
    )
    const first = docs[0]!.querySelector('p')!.firstChild!
    first.textContent = 'The leader is still alive.'
    const source = mapper.window(span, span.end, [])!(block(0))!
    const range = new EpubCFI(
      mapper.quote(source.cfiRange, 'The leader')!,
    ).toRange(docs[0])
    expect(range.startContainer.parentElement?.tagName).toBe('B')
  })
  it('retains a question after another turn but hides it across a gap or an earlier cutoff', () => {
    const { mapper, point, span } = setup()
    const extended = { ...span, end: point(0, 2, 30) }
    expect(mapper.contains(extended, span, extended.end)).toBe(true)
    expect(mapper.contains(span, extended, extended.end)).toBe(false)
    expect(mapper.contains(extended, span, point(0, 2, 4))).toBe(false)
    expect(
      mapper.contains(
        extended,
        { ...span, start: point(0, 0, 1) },
        extended.end,
      ),
    ).toBe(false)
    expect(
      mapper.contains(extended, { ...span, start: 'bad' }, extended.end),
    ).toBe(false)
  })
  it('never falls back to an entire block if points or indexed text are stale', () => {
    const { block, mapper, span, cutoff } = setup()
    expect(mapper.window(span, 'bad', [])).toBeNull()
    expect(mapper.window(span, cutoff.replace(':16)', ':999)'), [])).toBeNull()
    expect(
      mapper.window({ start: span.end, end: span.start }, cutoff, []),
    ).toBeNull()
    const clip = mapper.window(span, cutoff, [])!
    expect(clip({ ...block(0), text: 'stale' })).toBeNull()
    expect(clip({ ...block(0), cfiRange: 'bad' })).toBeNull()
    expect(mapper.preview({ ...span, end: block(0).cfiRange })).toBeNull()
    expect(compareRecapPoints('bad', cutoff)).toBeUndefined()
  })
  it('compares numeric spine locations and resolves inline order using the source DOM', () => {
    const { mapper, point, span, cutoff } = setup()
    expect(compareRecapPoints(cutoff, point(1, 0, 0))).toBe(-1)
    expect(mapper.compare(span.start, cutoff)).toBe(-1)
    expect(mapper.compare(cutoff, cutoff)).toBe(0)
    expect(mapper.compare('bad', cutoff)).toBeUndefined()
  })
  it('clips across a spine transition, checks actual highlight overlap and rejects a later span', () => {
    const { mapper, point, block, span } = setup()
    const end = point(1, 0, 8)
    const clip = mapper.window({ ...span, end }, end, [
      block(1).cfiRange,
      'bad',
    ])!
    expect(clip(block(0))?.highlighted).toBe(false)
    expect(clip(block(1))).toMatchObject({
      text: 'Earlier.',
      highlighted: true,
    })
    expect(clip(block(2))).toBeNull()
    expect(
      mapper.window({ start: point(2, 0, 0), end: point(2, 0, 8) }, end, []),
    ).toBeNull()
    expect(
      mapper.window(span, span.end, [block(1).cfiRange])!(block(0))
        ?.highlighted,
    ).toBe(false)
  })
})
