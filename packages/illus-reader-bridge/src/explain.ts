import { EpubCFI } from '@flow/epubjs'
import { blockTextOfRange } from '@illus/book-index'
import type { Block } from '@illus/core'
import type { BridgeContents } from './bridge.ts'
import { quoteRange } from './range.ts'

const reselect =
  'This passage could not be matched to the book. Select it again.'
const notation =
  'The notation is unavailable here. Select the surrounding prose instead.'

/** Compute offsets from the indexed prefix, never by searching the book for the selected words. */
export function resolveExplainSelection(
  contents: BridgeContents,
  cfi: string,
  selection: string,
  blocks: readonly Block[],
) {
  const selected = contents.range(cfi)
  if (
    !selected ||
    selected.collapsed ||
    selected.toString() !== selection ||
    new EpubCFI(cfi).spinePos !== contents.sectionIndex ||
    contents.cfiFromRange(selected) !== cfi
  )
    throw new Error(reselect)
  if (selected.cloneContents().querySelector('img,svg'))
    throw new Error(notation)
  const spans: { blockId: string; start: number; end: number }[] = []
  let covered = ''
  for (const block of blocks) {
    const spine = /^epubcfi\(\/\d+\/(\d+)/.exec(block.cfiRange)
    if (Number(spine?.[1]) !== (contents.sectionIndex + 1) * 2 || !block.text)
      continue
    const source = contents.range(block.cfiRange)
    if (
      !source ||
      selected.compareBoundaryPoints(1, source) <= 0 ||
      selected.compareBoundaryPoints(3, source) >= 0
    )
      continue
    if (
      contents.cfiFromRange(source) !== block.cfiRange ||
      blockTextOfRange(source, block.kind) !== block.text
    )
      throw new Error(reselect)
    const part = source.cloneRange()
    if (selected.compareBoundaryPoints(0, source) > 0)
      part.setStart(selected.startContainer, selected.startOffset)
    if (selected.compareBoundaryPoints(2, source) < 0)
      part.setEnd(selected.endContainer, selected.endOffset)
    if (
      block.kind !== 'math' &&
      (part.startContainer.parentElement?.closest('math') ||
        part.cloneContents().querySelector('math'))
    )
      throw new Error(notation)
    const text = blockTextOfRange(part, block.kind)
    if (!text) continue
    const prefix = source.cloneRange()
    prefix.setEnd(part.endContainer, part.endOffset)
    const end = blockTextOfRange(prefix, block.kind).length
    const start = end - text.length
    if (start < 0 || block.text.slice(start, end) !== text)
      throw new Error(reselect)
    spans.push({ blockId: block.blockId, start, end })
    covered += part.toString()
  }
  if (
    !spans.length ||
    covered.replace(/\s/g, '') !== selection.replace(/\s/g, '')
  )
    throw new Error(reselect)
  return spans
}

/** Verify the exact indexed occurrence again against the source document before navigating. */
export function explainSourceCfi(
  doc: Document,
  {
    cfiRange,
    quote,
    start,
    end,
  }: { cfiRange: string; quote: string; start: number; end: number },
) {
  try {
    const cfi = new EpubCFI(cfiRange)
    const source = cfi.toRange(doc)
    if (!source || new EpubCFI(source, cfi.base).toString() !== cfiRange)
      return null
    for (const kind of ['paragraph', 'code'] as const) {
      const text = blockTextOfRange(source, kind)
      if (text.slice(start, end) !== quote) continue
      const range = quoteRange(source, quote, text.slice(0, end))
      if (range && blockTextOfRange(range, kind) === quote)
        return new EpubCFI(range, cfi.base).toString()
    }
  } catch {
    // A stale source must never cause a jump to another occurrence.
  }
  return null
}
