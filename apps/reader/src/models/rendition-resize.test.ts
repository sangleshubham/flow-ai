import { describe, expect, it, vi } from 'vitest'

// The class itself: the public types omit the private resize handler.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import Rendition from '@flow/epubjs/src/rendition'

const old = { start: { cfi: 'epubcfi(/6/2!/4/2)' }, end: {} }
const arrived = { start: { cfi: 'epubcfi(/6/6!/4/2)' }, end: {} }

/** A rendition on `old`, with navigation left pending until the test finishes it. */
function setup() {
  const rendition = Object.create(Rendition.prototype)
  const calls: { target: string; finish: () => void; fail: () => void }[] = []
  Object.assign(rendition, {
    location: old,
    emit: vi.fn(),
    reportLocation: vi.fn(),
    epubcfi: { isCfiString: () => false },
    book: {
      locations: { length: () => 0 },
      spine: { get: (target: string) => target !== 'gone' && { target } },
    },
    manager: {
      display: (_: unknown, target: string) => ({
        then: (finish: () => void, fail: () => void) =>
          calls.push({ target, finish, fail }),
      }),
    },
    q: {
      enqueue: (task: (...args: unknown[]) => unknown, ...args: unknown[]) =>
        task.apply(rendition, args),
    },
  })
  const resize = () => rendition.onResized({ width: 390, height: 844 })
  return { rendition, calls, resize }
}

describe('resizing during navigation', () => {
  it('resumes the requested chapter before and after it is displayed, until its location is reported', () => {
    const { rendition, calls, resize } = setup()
    rendition.display('ch02.xhtml')
    resize()
    expect(calls.map((c) => c.target)).toEqual(['ch02.xhtml', 'ch02.xhtml'])
    calls[1]!.finish()
    resize()
    expect(calls.at(-1)!.target).toBe('ch02.xhtml')
    calls.at(-1)!.finish()
    rendition.settle(arrived)
    resize()
    expect(calls.at(-1)!.target).toBe(arrived.start.cfi)
  })

  it.each(['ch01.xhtml', undefined])(
    'redraws a book that is still opening at %s, before any location exists',
    (target) => {
      const { rendition, calls, resize } = setup()
      rendition.location = undefined
      resize()
      expect(calls).toHaveLength(0)
      rendition.display(target)
      resize()
      expect(calls.map((c) => c.target)).toEqual([target, target])
    },
  )

  it('ignores a late report of the previous page', () => {
    const { rendition, calls, resize } = setup()
    rendition.display('ch02.xhtml')
    rendition.settle(old)
    resize()
    expect(calls.at(-1)!.target).toBe('ch02.xhtml')
  })

  it('keeps only the latest request, and restores the page when a target fails', async () => {
    const { rendition, calls, resize } = setup()
    rendition.display('ch02.xhtml')
    rendition.display('ch03.xhtml')
    calls[0]!.finish()
    rendition.settle(old)
    resize()
    expect(calls.at(-1)!.target).toBe('ch03.xhtml')
    calls.at(-1)!.fail()
    resize()
    expect(calls.at(-1)!.target).toBe(old.start.cfi)
    await expect(rendition.display('gone')).rejects.toThrow('No Section Found')
    resize()
    expect(calls.at(-1)!.target).toBe(old.start.cfi)
  })
})
