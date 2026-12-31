import { describe, expect, it, vi } from 'vitest'

import { BookTab, type ISection } from './reader'

vi.mock('@literal-ui/hooks', () => ({ IS_SERVER: true }))
vi.mock('../db', () => ({ db: null }))
vi.mock('../file', () => ({ fileToEpub: vi.fn() }))
vi.mock('../styles', () => ({ defaultStyle: {} }))

const target = 'epubcfi(/6/2!/4/4)'
function setup() {
  const tab = Object.create(BookTab.prototype) as BookTab
  const events: unknown[][] = []
  const rendition = {
    emit: vi.fn((...args: unknown[]) => events.push(['emit', ...args])),
    display: vi.fn((cfi?: string) => events.push(['display', cfi])),
  }
  tab.rendition = rendition as unknown as BookTab['rendition']
  const showPrevious = vi
    .spyOn(tab, 'showPrevLocation')
    .mockImplementation(() => {})
  return { tab, rendition, events, showPrevious }
}

describe('reader navigation targets (ADR 0053)', () => {
  it('announces a selected heading CFI before display can relocate the reader', () => {
    const x = setup()
    const section = {
      document: { querySelector: vi.fn().mockReturnValue({}) },
      cfiFromElement: vi.fn().mockReturnValue(target),
    } as unknown as ISection
    x.tab.displayFromSelector('#heading', section)
    expect(x.events).toEqual([
      ['emit', 'illus:navigate', target],
      ['display', target],
    ])
    expect(x.showPrevious).toHaveBeenCalledOnce()
  })

  it.each(['chapter.xhtml', undefined])(
    'displays %s through the page rule',
    (href) => {
      const x = setup()
      x.tab.display(href, false)
      expect(x.rendition.emit).not.toHaveBeenCalled()
      expect(x.rendition.display).toHaveBeenCalledWith(href)
      expect(x.showPrevious).not.toHaveBeenCalled()
    },
  )

  it('allows navigation before a rendition is attached', () => {
    const tab = Object.create(BookTab.prototype) as BookTab
    expect(() => tab.display(target, false)).not.toThrow()
  })
})

describe('contents links', () => {
  it('uses a decoded literal ID and the correct relative chapter, even with a similar filename', () => {
    const { tab, events } = setup()
    const anchor = {}
    const getElementById = vi.fn().mockReturnValue(anchor)
    const section = {
      href: 'Text/one.xhtml',
      document: { getElementById },
      cfiFromElement: vi.fn().mockReturnValue(target),
    } as unknown as ISection
    tab.sections = [{ href: 'Text/stone.xhtml' } as ISection, section]
    const entry = {
      id: 'sub',
      label: 'Details',
      href: '../Text/one.xhtml#1%3A2.3',
    }
    expect(tab.displayNavItem(entry)).toBe(true)
    expect(getElementById).toHaveBeenCalledWith('1:2.3')
    expect(events).toEqual([
      ['emit', 'illus:navigate', target],
      ['display', target],
    ])
  })

  it('falls back to the chapter for a missing anchor and ignores an unlinked group', () => {
    const { tab, rendition } = setup()
    tab.sections = [
      {
        href: 'one.xhtml',
        document: { getElementById: () => null },
      } as unknown as ISection,
    ]
    const entry = { id: 'group', label: 'Part', href: '' }
    expect(tab.displayNavItem(entry)).toBe(false)
    expect(rendition.display).not.toHaveBeenCalled()
    expect(tab.displayNavItem({ ...entry, href: 'one.xhtml#missing' })).toBe(
      true,
    )
    expect(rendition.display).toHaveBeenCalledWith('one.xhtml')
  })
})

it('captures page intent before navigation and resets it before a jump', () => {
  const { tab, events } = setup()
  tab.rendition!.next = vi.fn(async () => {
    events.push(['next'])
  })
  tab.onReadingIntent = (intent) => events.push(['intent', intent])
  tab.next()
  tab.display('later.xhtml', false)
  expect(events).toEqual([
    ['intent', 'next'],
    ['next'],
    ['intent', 'reset'],
    ['display', 'later.xhtml'],
  ])
})

it('has no view until epub.js attaches its stage', () => {
  const { tab } = setup()
  expect(tab.view).toBeUndefined()
  Object.assign(tab.rendition!, { manager: {} })
  expect(tab.view).toBeUndefined()
  const view = {}
  Object.assign(tab.rendition!, { manager: { views: { _views: [view] } } })
  expect(tab.view).toBe(view)
})
