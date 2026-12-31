import {
  buildExplainRequest,
  selectExplainPassages,
  verifyExplainAnswer,
} from '@illus/context'
import { LlmError, makeBookId } from '@illus/core'
import type { ExplainMode } from '@illus/core'
import { explainSourceCfi, resolveExplainSelection } from '@illus/reader-bridge'
import { v4 as uuid } from 'uuid'
import { subscribe } from 'valtio'

import { EpubCFI } from '@flow/epubjs'

import { db } from '../db'
import { reader, type BookTab } from '../models'
import { GUEST_COOKIE, guestMode } from '../security/guest'

import type { ExplainCardProps } from './ExplainCard'
import { refreshUsage, structuralResources } from './runtime'
import { pane } from './state'

export interface ExplainTarget {
  tab: BookTab
  bookId: string
  requestId: string
  cfi: string
  selection: string
  page?: string
  anchor: ExplainCardProps['anchor']
}

type Answer = ReturnType<typeof verifyExplainAnswer>
const reselect = 'Could not locate this passage. Select it again.'

function available() {
  const prefix = GUEST_COOKIE + '='
  const cookie = document.cookie.split(/;\s*/).find((c) => c.startsWith(prefix))
  return (
    pane.preferences.flags.explainThis &&
    !guestMode(cookie?.slice(prefix.length))
  )
}

async function prepare(target: ExplainTarget, signal: AbortSignal) {
  const { tab, bookId, selection, cfi } = target
  const book = tab.epub
  if (!book || !cfi) throw new Error(reselect)
  if (selection.length > 2000)
    throw new Error('Select a smaller passage of up to 2,000 characters.')
  const file = await db?.files.get(bookId)
  if (!file)
    throw new Error(
      'Reopen the book from the library and select the passage again.',
    )
  const edition = await makeBookId(
    new Uint8Array(await file.file.arrayBuffer()),
  )
  signal.throwIfAborted()
  const { blocks, llm } = await structuralResources(book, edition, signal)
  signal.throwIfAborted()
  const spine = new EpubCFI(cfi).spinePos
  const contents = tab.rendition
    ?.getContents()
    .find((c) => c.sectionIndex === spine)
  if (!contents) throw new Error(reselect)
  const spans = resolveExplainSelection(contents, cfi, selection, blocks)
  return {
    llm,
    edition,
    passages: selectExplainPassages({ blocks, selection, spans }),
  }
}

function failure(error: unknown) {
  if (error instanceof LlmError) {
    if (error.code === 'auth' || error.code === 'signin-required')
      return 'Sign in with ChatGPT to explain this passage.'
    if (error.code === 'plan-limit')
      return 'Your usage limit has been reached. Try again later.'
    if (
      error.code === 'upstream' &&
      error.message.startsWith('replay: no fixture')
    )
      return 'No replay explanation is available for this selection and mode.'
    if (error.code === 'schema')
      return 'Could not verify the explanation. Try again.'
  } else if (error instanceof Error && !(error instanceof DOMException))
    return error.message
  return 'Could not explain this passage. Try again.'
}

/** One session per selection. No results or selection text enter reader state, storage or chat. */
export function startExplanation(
  target: ExplainTarget,
  update: (props: ExplainCardProps) => void,
  dismiss: () => void,
) {
  const { tab, bookId, selection, anchor, cfi } = target
  const { epub, rendition } = tab
  const cache = new Map<ExplainMode, Answer>()
  const history: ExplainMode[] = []
  let context: Awaited<ReturnType<typeof prepare>> | undefined
  let request: AbortController | undefined
  let mode: ExplainMode = 'simplify'
  let page = target.page
  let marker: string | undefined
  let atSource = false
  let navigating = false
  let disposed = false
  let error: string | null = null

  function current() {
    return (
      !disposed &&
      reader.focusedBookTab === tab &&
      tab.epub === epub &&
      tab.book.id === bookId &&
      tab.rendition === rendition &&
      available()
    )
  }

  function publish() {
    if (disposed) return
    update({
      selection,
      anchor,
      mode,
      answer: cache.get(mode) ?? null,
      loading: !!request,
      error,
      atSource,
      onMode: (next) => void show(next),
      onBack: history.length
        ? () => void show(history.pop()!, false)
        : undefined,
      onRetry: () => void show(mode),
      onStop() {
        request?.abort()
        request = undefined
        error = 'Explanation stopped. You can try again.'
        publish()
      },
      onSource: (index) => void navigate(index),
      onReturn: () => void navigate(),
      onClose: () => {
        if (atSource && current())
          void rendition
            ?.display(cfi)
            .then(() => {
              if (reader.focusedBookTab === tab) tab.iframe?.focus()
            })
            .catch(() => {})
        close()
        if (reader.focusedBookTab === tab) tab.iframe?.focus()
      },
    })
  }

  async function show(next: ExplainMode, remember = true, requestId = uuid()) {
    if (!current()) return close()
    if (request && mode === next) return
    request?.abort()
    request = undefined
    if (remember && mode !== next && cache.has(mode)) history.push(mode)
    mode = next
    error = null
    if (cache.has(mode)) return publish()
    const controller = new AbortController()
    request = controller
    const { signal } = controller
    publish()
    try {
      if (!navigator.onLine)
        throw new Error('Connect to the internet to explain this passage.')
      context ??= await prepare(target, signal)
      if (signal.aborted || !current()) return
      const { llm, edition, passages } = context
      const input = buildExplainRequest(next, selection, passages)
      const result = await llm
        .call('explain-selection', input, {
          bookId: edition,
          signal,
          requestId,
        })
        .finally(() => void refreshUsage())
      if (signal.aborted || !current()) return
      cache.set(next, verifyExplainAnswer(result.data, next, passages))
    } catch (cause) {
      if (!signal.aborted) error = failure(cause)
    } finally {
      if (request === controller) {
        request = undefined
        if (current()) publish()
        else close()
      }
    }
  }

  function clearMarker() {
    if (marker && tab.rendition === rendition)
      rendition?.annotations.remove(marker, 'underline')
    marker = undefined
  }

  async function navigate(index?: number) {
    if (navigating || !rendition || !current()) return
    navigating = true
    try {
      let destination = cfi
      if (index !== undefined) {
        const source = cache.get(mode)?.citations[index]
        if (!source) return
        const spine = new EpubCFI(source.cfiRange).spinePos
        const doc = tab.sections?.[spine]?.document
        const resolved = doc && explainSourceCfi(doc, source)
        if (!resolved) throw new Error(reselect)
        destination = resolved
      }
      clearMarker()
      rendition.emit('illus:navigate', destination)
      await rendition.display(destination)
      if (!current()) return
      // epub.js publishes relocated on a later animation frame.
      const location =
        (await rendition.currentLocation()) as unknown as BookTab['location']
      if (!current()) return
      page = location?.start?.cfi
      rendition.annotations.underline(
        destination,
        {},
        undefined,
        index === undefined ? 'illus-explain-return' : 'illus-explain-source',
        {
          stroke: 'rgb(var(--md-sys-color-primary))',
          'stroke-opacity': '1',
          'stroke-width': '3',
          'mix-blend-mode': 'normal',
        },
      )
      marker = destination
      atSource = index !== undefined
      error = null
    } catch {
      error = 'Could not open this passage. Select it again.'
    } finally {
      navigating = false
      publish()
    }
  }

  function relocated(location: BookTab['location']) {
    if (!navigating && location?.start.cfi !== page) close()
  }
  function selectionChanged() {
    if (tab.iframe?.getSelection()?.isCollapsed === false) close()
  }
  function close() {
    if (disposed) return
    dispose()
    dismiss()
  }
  function dispose() {
    disposed = true
    request?.abort()
    clearMarker()
    off()
    rendition?.off('relocated', relocated)
    doc?.removeEventListener('selectionchange', selectionChanged)
  }
  const doc = tab.iframe?.document
  const off = subscribe(
    reader,
    () => {
      if (!current()) close()
    },
    true,
  )
  rendition?.on('relocated', relocated)
  doc?.addEventListener('selectionchange', selectionChanged)
  if (tab.location?.start.cfi !== page) close()
  else void show('simplify', true, target.requestId)
  return dispose
}
