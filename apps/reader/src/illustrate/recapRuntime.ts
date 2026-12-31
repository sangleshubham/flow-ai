import {
  buildRecapRequest,
  selectRecapPassages,
  verifyRecapAnswer,
} from '@illus/context'
import type { VerifiedRecapPart } from '@illus/context'
import { LlmError, makeBookId } from '@illus/core'
import { createRecapMapper } from '@illus/reader-bridge'

import { EpubCFI } from '@flow/epubjs'

import { db } from '../db'
import { reader } from '../models'
import type { BookTab } from '../models'
import { GUEST_COOKIE, guestMode } from '../security/guest'

import { structuralResources, refreshUsage } from './runtime'
import { pane } from './state'

export type RecapMemory = {
  edition: string
  spans: readonly { start: string; end: string }[]
  cutoff: string | null
}
export type RecapResult = ReturnType<typeof verifyRecapAnswer>
export type RecapCitation = VerifiedRecapPart['citations'][number]
export type RecapPreview = { text: string; title: string; cfiRange: string }

const insufficient =
  'Select a larger passage and choose “Read up to here” to get a recap.'

function available() {
  if (!pane.preferences.flags.catchMeUp) return false
  const prefix = GUEST_COOKIE + '='
  const cookie = document.cookie.split(/;\s*/).find((c) => c.startsWith(prefix))
  return !guestMode(cookie?.slice(prefix.length))
}

function mapperFor(tab: BookTab) {
  return createRecapMapper((i) => tab.sections?.[i]?.document)
}

/** Read the heading at the mark, even when the reader has navigated elsewhere since. */
export function recapPreview(
  tab: BookTab,
  memory: RecapMemory,
): RecapPreview | null {
  const end = memory.cutoff
  if (!end || !available()) return null
  const mapper = mapperFor(tab)
  for (const span of [...memory.spans].reverse()) {
    if (span.end !== end && mapper.compare(span.end, end) !== 1) continue
    const marker = mapper.preview({ start: span.start, end })
    if (!marker) continue
    const cfi = new EpubCFI(marker.cfiRange)
    const section = tab.sections?.[cfi.spinePos]
    if (!section) return null
    const position = cfi.toRange(section.document).endContainer
    const heading = Array.from(
      section.document.querySelectorAll('h1,h2,h3,h4,h5,h6'),
    )
      .reverse()
      .find(
        (el) =>
          !el.contains(position) && el.compareDocumentPosition(position) & 4,
      )
    const title =
      heading?.textContent?.trim() ||
      section.navitem?.label ||
      'Section ' + (cfi.spinePos + 1)
    return { ...marker, title }
  }
  return null
}

export async function generateRecap(
  tab: BookTab,
  memory: RecapMemory,
  signal: AbortSignal,
): Promise<RecapResult> {
  const book = tab.epub
  const { edition, cutoff } = memory
  function check() {
    signal.throwIfAborted()
    if (
      !available() ||
      !book ||
      book !== tab.epub ||
      reader.focusedBookTab !== tab ||
      memory.cutoff !== cutoff ||
      memory.edition !== edition
    )
      throw new DOMException('Reading location changed', 'AbortError')
    if (!navigator.onLine)
      throw new Error('Connect to the internet to generate a recap.')
  }
  check()
  if (!book || !cutoff || !memory.spans.length) throw new Error(insufficient)
  const file = await db?.files.get(tab.book.id)
  if (
    !file ||
    (await makeBookId(new Uint8Array(await file.file.arrayBuffer()))) !==
      edition
  )
    throw new Error(
      'This stopping point belongs to another edition. Mark a new one.',
    )
  check()
  const { blocks, llm } = await structuralResources(book, edition, signal)
  check()
  const passages = selectRecapPassages({
    blocks,
    spans: memory.spans,
    cutoff,
    highlights: tab.book.annotations.map((a) => a.cfi),
    mapper: mapperFor(tab),
  })
  if (!passages.length) throw new Error(insufficient)
  let result
  try {
    result = await llm.call('catch-me-up', buildRecapRequest(passages), {
      bookId: edition,
      signal,
    })
  } catch (error) {
    check()
    if (error instanceof LlmError) {
      if (error.code === 'auth' || error.code === 'signin-required')
        throw new Error('Sign in with ChatGPT to generate a recap.')
      if (error.code === 'plan-limit')
        throw new Error('Your usage limit has been reached. Try again later.')
      if (
        error.code === 'upstream' &&
        error.message.startsWith('replay: no fixture')
      )
        throw new Error('No replay recap is available for this passage.')
    }
    throw new Error('Could not generate a recap. Try again.')
  } finally {
    void refreshUsage()
  }
  check()
  const recap = verifyRecapAnswer(result.data, passages)
  if (!recap.points.length || !recap.keyIdea)
    throw new Error(
      'No supporting passage was found for this recap. ' + insufficient,
    )
  return recap
}

// epub.js keys annotations by range and type. Underlines leave book and illustration highlights intact.
const markers = new WeakMap<BookTab, () => void>()
export function clearRecapMarker(tab: BookTab) {
  markers.get(tab)?.()
  markers.delete(tab)
}

async function navigate(
  tab: BookTab,
  target: string,
  cfiRange: string,
  kind: 'source' | 'return',
) {
  const rendition = tab.rendition
  if (!rendition || !available() || reader.focusedBookTab !== tab) return
  clearRecapMarker(tab)
  const pending = () => {}
  markers.set(tab, pending)
  rendition.emit('illus:navigate', target)
  await rendition.display(target)
  if (
    markers.get(tab) !== pending ||
    tab.rendition !== rendition ||
    reader.focusedBookTab !== tab ||
    !available()
  )
    return
  rendition.annotations.underline(
    cfiRange,
    {},
    undefined,
    'illus-recap-' + kind,
    {
      stroke: 'rgb(var(--md-sys-color-primary))',
      'stroke-opacity': '1',
      'stroke-width': '3',
      'mix-blend-mode': 'normal',
    },
  )
  const timer =
    kind === 'return'
      ? setTimeout(() => clearRecapMarker(tab), 3000)
      : undefined
  markers.set(tab, () => {
    clearTimeout(timer)
    if (tab.rendition === rendition)
      rendition.annotations.remove(cfiRange, 'underline')
  })
}

export async function visitRecapSource(tab: BookTab, citation: RecapCitation) {
  const cfi = mapperFor(tab).quote(citation.cfiRange, citation.quote)
  if (!cfi) throw new Error('This source is unavailable in this edition.')
  await navigate(tab, cfi, cfi, 'source')
}

export async function resumeRecap(tab: BookTab, memory: RecapMemory) {
  const marker = recapPreview(tab, memory)
  if (!marker || !memory.cutoff)
    throw new Error('Mark your stopping point again to return here.')
  await navigate(tab, memory.cutoff, marker.cfiRange, 'return')
}
