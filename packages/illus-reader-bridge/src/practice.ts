import { EpubCFI } from '@flow/epubjs'
import type { SectionNode } from '@illus/core'

/** Offer a choice on shared pages. The illustration target may already be
 * the next heading or a merged child. Neither proves anything was read. */
export function practiceSections(
  sections: readonly SectionNode[],
  start: string,
  end: string,
): { choices: SectionNode[]; ending?: SectionNode } {
  const cmp = new EpubCFI()
  if (!start || !end || cmp.compare(start, end) > 0) return { choices: [] }
  const choices = sections.filter(
    (section) =>
      section.blockIds.length > 0 &&
      cmp.compare(section.cfiEnd, start) > 0 &&
      cmp.compare(section.cfiStart, end) <= 0,
  )
  const ending = choices.find(
    (section) => cmp.compare(section.cfiEnd, end) <= 0,
  )
  return { choices, ending }
}
