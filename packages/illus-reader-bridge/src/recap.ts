import { EpubCFI } from '@flow/epubjs'
import { blockTextOfRange } from '@illus/book-index'
import type { Block } from '@illus/core'
import { quoteRange } from './range.ts'

type Span = { start: string; end: string }
type Position = { spine: number; range: Range; base: object }
const comparator = new EpubCFI()

function parse(value: string, isRange: boolean) {
  const cfi = new EpubCFI(value)
  if (
    cfi.range !== isRange ||
    !Number.isSafeInteger(cfi.spinePos) ||
    cfi.spinePos < 0 ||
    cfi.toString() !== value ||
    !/:\d+\)$/.test(value)
  )
    return null
  return cfi
}

/** For tab navigation where only point CFIs are available. */
export function compareRecapPoints(a: string, b: string): number | undefined {
  try {
    const left = parse(a, false)
    const right = parse(b, false)
    if (left && right) return comparator.compare(left, right)
  } catch {
    // Corrupt stored CFIs break continuity.
  }
}

function order(a: Position, b: Position) {
  // epub.js numbers text and element siblings separately. Inline elements need DOM order.
  return (
    Math.sign(a.spine - b.spine) || a.range.compareBoundaryPoints(0, b.range)
  )
}

function overlaps(a: Range, b: Range) {
  return a.compareBoundaryPoints(1, b) > 0 && a.compareBoundaryPoints(3, b) < 0
}

/** Resolve against the loaded spine documents, even if their pages are off screen. */
export function createRecapMapper(
  documentAt: (index: number) => Document | null | undefined,
) {
  function resolve(value: string, isRange = false): Position | null {
    try {
      const cfi = parse(value, isRange)
      if (!cfi) return null
      const doc = documentAt(cfi.spinePos)
      if (!doc) return null
      const range = cfi.toRange(doc)
      // epub.js can silently recover a missing offset. Only exact round trips count.
      if (
        !range ||
        range.collapsed === isRange ||
        range.startContainer.nodeType !== 3 ||
        range.endContainer.nodeType !== 3 ||
        new EpubCFI(range, cfi.base).toString() !== value
      )
        return null
      return { range, spine: cfi.spinePos, base: cfi.base }
    } catch {
      return null
    }
  }

  function compare(a: string, b: string) {
    const left = resolve(a)
    const right = resolve(b)
    return left && right ? order(left, right) : undefined
  }

  /** A question remains eligible as a continuous span grows, but never beyond the cutoff. */
  function contains(span: Span, question: Span, cutoff: string) {
    const start = resolve(span.start)
    const end = resolve(span.end)
    const from = resolve(question.start)
    const to = resolve(question.end)
    const limit = resolve(cutoff)
    if (!start || !end || !from || !to || !limit) return false
    return (
      order(start, from) <= 0 &&
      order(from, to) < 0 &&
      order(to, end) <= 0 &&
      order(to, limit) <= 0
    )
  }

  function window(span: Span, cutoff: string, highlights: readonly string[]) {
    const from = resolve(span.start)
    const to = resolve(span.end)
    const limit = cutoff === span.end ? to : resolve(cutoff)
    if (!from || !to || !limit) return null
    const until = order(to, limit) < 0 ? to : limit
    if (order(from, until) >= 0) return null
    const marks = highlights.map((cfi) => resolve(cfi, true))

    return (block: Block) => {
      if (!block.text) return null
      // Skip unrelated spines before constructing DOM ranges.
      const spineStep = /^epubcfi\(\/\d+\/(\d+)/.exec(block.cfiRange)
      if (!spineStep) return null
      const spine = Number(spineStep[1]) / 2 - 1
      if (spine < from.spine || spine > until.spine) return null
      const source = resolve(block.cfiRange, true)
      if (!source) return null
      const { range, base } = source
      if (
        spine === from.spine &&
        range.compareBoundaryPoints(1, from.range) <= 0
      )
        return null
      if (
        spine === until.spine &&
        range.compareBoundaryPoints(0, until.range) >= 0
      )
        return null
      if (blockTextOfRange(range, block.kind) !== block.text) return null
      if (
        spine === from.spine &&
        range.compareBoundaryPoints(0, from.range) < 0
      ) {
        range.setStart(from.range.startContainer, from.range.startOffset)
      }
      if (
        spine === until.spine &&
        range.compareBoundaryPoints(1, until.range) > 0
      ) {
        range.setEnd(until.range.startContainer, until.range.startOffset)
      }
      const text = blockTextOfRange(range, block.kind)
      if (!text || !block.text.includes(text)) return null
      const highlighted = marks.some(
        (mark) => mark?.spine === spine && overlaps(mark.range, range),
      )
      return {
        text,
        highlighted,
        cfiRange: new EpubCFI(range, base).toString(),
      }
    }
  }

  function quote(cfiRange: string, text: string) {
    const source = resolve(cfiRange, true)
    if (!source) return null
    const range = quoteRange(source.range, text)
    if (
      !range ||
      (blockTextOfRange(range) !== text &&
        blockTextOfRange(range, 'code') !== text)
    )
      return null
    return new EpubCFI(range, source.base).toString()
  }

  /** A local tail for the reader's return marker. No index or model call required. */
  function preview(span: Span) {
    const from = resolve(span.start)
    const to = resolve(span.end)
    if (!from || !to || order(from, to) >= 0) return null
    const marker = tail(from, to)
    if (marker || from.spine + 1 !== to.spine) return marker

    // A turn to the first word of a new spine leaves no local prefix on that page.
    const doc = from.range.startContainer.ownerDocument!
    const last = doc.createTreeWalker(doc.body, 4).lastChild()
    if (!last) return null
    const range = doc.createRange()
    range.setStart(last, last.textContent!.length)
    range.collapse(true)
    return tail(from, { ...from, range })
  }

  function tail(from: Position, to: Position) {
    const range = to.range.cloneRange()
    const doc = range.endContainer.ownerDocument!
    const walker = doc.createTreeWalker(doc.body, 4)
    walker.currentNode = range.endContainer
    let remaining = 100
    let node: Node | null = walker.currentNode
    while (node && remaining > 0) {
      const end =
        node === range.endContainer ? range.endOffset : node.textContent!.length
      const start = Math.max(0, end - remaining)
      range.setStart(node, start)
      if (
        from.spine === to.spine &&
        range.compareBoundaryPoints(0, from.range) <= 0
      ) {
        range.setStart(from.range.startContainer, from.range.startOffset)
        break
      }
      remaining -= end - start
      node = walker.previousNode()
    }
    const text = blockTextOfRange(range)
    return text
      ? { text, cfiRange: new EpubCFI(range, to.base).toString() }
      : null
  }

  return { compare, contains, window, quote, preview }
}
