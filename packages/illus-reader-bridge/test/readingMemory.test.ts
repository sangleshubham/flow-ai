import { EpubCFI } from '@flow/epubjs'
import { describe, expect, it } from 'vitest'
import { selectionSpan, trackPage } from '../src/readingMemory.ts'
import type { PageEvent, PageState } from '../src/readingMemory.ts'

const point = (page: number, spine = 0) =>
  `epubcfi(/6/${2 * (spine + 1)}!/4/2/1:${page * 100})`
const viewport = (page: number, spine = 0, last = page, total = 4) => ({
  start: { cfi: point(page, spine), index: spine, displayed: { page, total } },
  end: {
    cfi: point(last + 1, spine),
    index: spine,
    displayed: { page: last, total },
  },
})
function event(
  kind: PageEvent['kind'],
  now: number,
  page = viewport(1),
): PageEvent {
  return { kind, now, page, visible: true, focused: true, tab: 'first' }
}
const open = trackPage(undefined, event('relocated', 0))
const next = trackPage(open, event('next', 5000))
const arrived = event('relocated', 5500, viewport(2))

describe('intentional page turns', () => {
  it('credits only the previous page after five active seconds, once', () => {
    const credited = trackPage(next, arrived)
    expect(credited.span).toEqual({ start: point(1), end: point(2) })
    expect(trackPage(credited, arrived).span).toBeUndefined()
  })
  it('accepts spreads and adjacent spine boundaries', () => {
    const turn = (from: PageEvent['page'], to: PageEvent['page']) => {
      const initial = trackPage(undefined, event('relocated', 0, from))
      const intent = trackPage(initial, event('next', 5500, from))
      return trackPage(intent, event('relocated', 6000, to)).span
    }
    expect(turn(viewport(1, 0, 2), viewport(3, 0, 4))).toEqual({
      start: point(1),
      end: point(3),
    })
    expect(turn(viewport(4), viewport(1, 1))).toEqual({
      start: point(4),
      end: point(1, 1),
    })
    expect(turn(viewport(3), viewport(1, 1))).toBeUndefined()
    expect(turn(viewport(4), viewport(1, 2))).toBeUndefined()
  })
  it.each([
    ['a relocation alone', open],
    ['a skim', trackPage(open, event('next', 4999))],
    ['an ambiguous double turn', trackPage(next, event('next', 5100))],
    [
      'a different current page',
      trackPage(open, event('next', 5000, viewport(3))),
    ],
    ['an intervening jump/resize', trackPage(next, event('reset', 5100))],
    [
      'an inactive interval',
      trackPage({ ...open, since: -1800000 }, event('next', 5000)),
    ],
    [
      'a different tab',
      trackPage(open, { ...event('next', 5000), tab: 'other' }),
    ],
    [
      'a hidden tab',
      trackPage(open, { ...event('next', 5000), visible: false }),
    ],
    [
      'an unfocused tab',
      trackPage(open, { ...event('next', 5000), focused: false }),
    ],
  ] as [string, PageState][])('rejects %s', (_, state) => {
    expect(trackPage(state, arrived).span).toBeUndefined()
  })
  it.each([
    { tab: 'different' },
    { focused: false },
    { visible: false },
    { now: 9000 },
    { now: 4950 },
    { page: viewport(3) },
    { page: viewport(2, 0, 2, 5) },
    { page: undefined },
    { page: { ...viewport(2), start: { ...viewport(2).start, cfi: 'bogus' } } },
    {
      page: { ...viewport(2), start: { ...viewport(2).start, cfi: point(1) } },
    },
  ])('rejects a nonmatching relocation %j', (changes) => {
    expect(trackPage(next, { ...arrived, ...changes }).span).toBeUndefined()
  })
  it('returns ordered points even for a backwards selection, ending after the last character', () => {
    document.body.innerHTML = '<p>Leader heartbeats. Elections.</p>'
    const text = document.querySelector('p')!.firstChild!
    const selection = document.getSelection()!
    selection.setBaseAndExtent(text, 18, text, 7)
    const range = selection.getRangeAt(0)
    const span = selectionSpan(range, (r) => new EpubCFI(r, '/6/2').toString())
    expect(span).toEqual({
      start: 'epubcfi(/6/2!/4/2/1:7)',
      end: 'epubcfi(/6/2!/4/2/1:18)',
    })
    expect(range.toString()).toBe('heartbeats.')
  })
})

it('normalizes a selection bounded by elements to its first and last text offsets', () => {
  document.body.innerHTML = '<p><b>Leader</b> heartbeats.</p><p>Elections.</p>'
  const range = document.createRange()
  range.selectNodeContents(document.querySelector('p')!)
  const span = selectionSpan(range, (r) => new EpubCFI(r, '/6/2').toString())
  expect(span).toEqual({
    start: 'epubcfi(/6/2!/4/2/2/1:0)',
    end: 'epubcfi(/6/2!/4/2/1:12)',
  })
})
