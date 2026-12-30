import { EpubCFI } from '@flow/epubjs'

interface Edge {
  index: number
  cfi: string
  displayed: { page: number; total: number }
}
interface Viewport {
  start: Edge
  end: Edge
}
interface Span {
  start: string
  end: string
}
export interface PageEvent {
  kind: 'next' | 'reset' | 'relocated'
  now: number
  page?: Viewport
  focused: boolean
  visible: boolean
  tab: string
}
export interface PageState {
  tab: string
  page?: Viewport
  since: number
  pending?: number
  span?: Span
}

function point(cfi: string, spine: number) {
  if (!/^epubcfi\(\/[^!,]+!\/[^,]+:\d+\)$/.test(cfi)) return false
  return new EpubCFI(cfi).spinePos === spine
}
function valid(page: Viewport): boolean {
  const { start, end } = page
  return (
    [start, end].every(
      (edge) =>
        edge?.displayed &&
        Number.isInteger(edge.index) &&
        edge.index >= 0 &&
        Number.isInteger(edge.displayed.page) &&
        edge.displayed.page >= 1 &&
        Number.isInteger(edge.displayed.total) &&
        edge.displayed.page <= edge.displayed.total &&
        point(edge.cfi, edge.index),
    ) &&
    start.index === end.index &&
    start.displayed.total === end.displayed.total &&
    start.displayed.page <= end.displayed.page
  )
}
function adjacent(before: Viewport, after: Viewport): boolean {
  const { end } = before
  const { start } = after
  if (start.index === end.index + 1)
    return (
      start.displayed.page === 1 && end.displayed.page === end.displayed.total
    )
  return (
    start.index === end.index &&
    start.displayed.page === end.displayed.page + 1 &&
    start.displayed.total === end.displayed.total &&
    new EpubCFI().compare(before.start.cfi, start.cfi) < 0
  )
}

/** One outstanding intent, consumed by exactly one relocation. A reset starts a new dwell. */
export function trackPage(
  previous: PageState | undefined,
  event: PageEvent,
): PageState {
  const { tab, page, now, focused, visible, kind } = event
  const reset = { tab, since: now }
  if (!focused || !visible || !page) return reset
  try {
    if (!valid(page)) return reset
    const current = { ...reset, page }
    if (!previous?.page || previous.tab !== tab || kind === 'reset')
      return current
    const before = previous.page
    if (kind === 'next') {
      const dwell = now - previous.since
      if (
        previous.pending !== undefined ||
        dwell < 5000 ||
        dwell >= 30 * 60_000 ||
        page.start.cfi !== before.start.cfi ||
        page.end.cfi !== before.end.cfi ||
        page.start.displayed.page !== before.start.displayed.page ||
        page.end.displayed.page !== before.end.displayed.page ||
        page.end.displayed.total !== before.end.displayed.total
      )
        return reset
      return { ...current, pending: now }
    }
    if (
      previous.pending === undefined ||
      now < previous.pending ||
      now - previous.pending > 3000 ||
      !adjacent(before, page)
    )
      return current
    return {
      ...current,
      span: { start: before.start.cfi, end: page.start.cfi },
    }
  } catch {
    // Invalid EPUB points cannot determine a safe boundary.
    return reset
  }
}

/** A DOM Range is ordered even when the Selection's anchor comes after its focus. */
export function selectionSpan(
  range: Range,
  toCfi: (point: Range) => string,
): Span {
  const start = selectionTextRange(range)
  const end = start.cloneRange()
  start.collapse(true)
  end.collapse(false)
  return { start: toCfi(start), end: toCfi(end) }
}

/** Convert whole-element selections to character endpoints before making an EPUB CFI. */
export function selectionTextRange(range: Range): Range {
  const selected = range.cloneRange()
  // A whole paragraph can have element endpoints. Their offsets count
  // children, whereas epub.js expects character offsets in a text node.
  if (
    range.startContainer.nodeType !== 3 ||
    range.endContainer.nodeType !== 3
  ) {
    const root = range.commonAncestorContainer
    const walker = root.ownerDocument!.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT,
    )
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!range.intersectsNode(node) || !node.textContent) continue
      if (selected.startContainer.nodeType !== 3) selected.setStart(node, 0)
      if (range.endContainer.nodeType !== 3)
        selected.setEnd(node, node.textContent.length)
    }
  }
  return selected
}
