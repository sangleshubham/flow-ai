import {
  buildTeachFeedbackRequest,
  buildTeachPromptRequest,
  selectTeachPassages,
  verifyTeachFeedback,
  verifyTeachPrompt,
} from '@illus/context'
import { LlmError, makeBookId, type SectionNode } from '@illus/core'
import {
  explainSourceCfi,
  practiceSections,
  resolveExplainSelection,
} from '@illus/reader-bridge'
import { v4 as uuid } from 'uuid'
import { subscribe } from 'valtio'

import { EpubCFI } from '@flow/epubjs'

import { db } from '../db'
import { reader, type BookTab } from '../models'
import { GUEST_COOKIE, guestMode } from '../security/guest'

import type { TeachPanelProps } from './TeachPanel'
import { refreshUsage, structuralResources } from './runtime'
import { pane } from './state'

type Selection = { cfi: string; selection: string }
type Resources = Awaited<ReturnType<typeof prepare>>
type Passages = ReturnType<typeof selectTeachPassages>
type Guide = ReturnType<typeof verifyTeachPrompt>
type Feedback = ReturnType<typeof verifyTeachFeedback>
export interface PracticeView {
  open(): void
  dismiss(): void
  invitation?: string
  panel?: TeachPanelProps
  back?: () => void
  reviewing?: string
}

function available() {
  const prefix = GUEST_COOKIE + '='
  const cookie = document.cookie.split(/;\s*/).find((c) => c.startsWith(prefix))
  return (
    pane.preferences.flags.teachItBack &&
    !guestMode(cookie?.slice(prefix.length))
  )
}

// The local index can offer an invitation without activating Illustrate or asking a model.
async function prepare(tab: BookTab, signal: AbortSignal) {
  const book = tab.epub
  const file = await db?.files.get(tab.book.id)
  if (!book || !file)
    throw new Error('Reopen the book from your library to practice.')
  const edition = await makeBookId(
    new Uint8Array(await file.file.arrayBuffer()),
  )
  signal.throwIfAborted()
  return { edition, ...(await structuralResources(book, edition, signal)) }
}

function failure(error: unknown) {
  if (error instanceof LlmError) {
    if (error.code === 'auth' || error.code === 'signin-required')
      return 'Sign in with ChatGPT to practice.'
    if (error.code === 'plan-limit')
      return 'Your usage limit has been reached. Try again later.'
    if (
      error.code === 'upstream' &&
      error.message.startsWith('replay: no fixture')
    )
      return 'No replay example is available for this passage or response.'
    if (error.code === 'schema')
      return 'Could not verify this response. Review the passage or try again.'
  } else if (error instanceof Error && !(error instanceof DOMException))
    return error.message
  return 'Could not finish this request. Try again.'
}

function scopeFor(
  tab: BookTab,
  resources: Resources,
  start: string,
  end: string,
  selected?: Selection,
) {
  const { blocks, sections } = resources
  if (!selected) {
    const { choices } = practiceSections(sections, start, end)
    if (!choices.length)
      throw new Error('Select a passage on a page with readable text.')
    return { choices, spans: undefined }
  }
  const spine = new EpubCFI(selected.cfi).spinePos
  const contents = tab.rendition
    ?.getContents()
    .find((c) => c.sectionIndex === spine)
  if (!contents) throw new Error('Select the passage again.')
  const spans = resolveExplainSelection(
    contents,
    selected.cfi,
    selected.selection,
    blocks,
  )
  const section = sections.find((s) => s.blockIds.includes(spans[0]!.blockId))
  if (
    !section ||
    spans.some((span) => !section.blockIds.includes(span.blockId))
  )
    throw new Error('Select a passage within a single section.')
  return { choices: [section], spans }
}

/** One transient session per focused rendition. The tab, settings and chat never hold an answer. */
export function connectPractice(
  tab: BookTab,
  update: (value: PracticeView) => void,
) {
  const { rendition, epub } = tab
  const bookId = tab.book.id
  const lifetime = new AbortController()
  let location = tab.location
  let index: Promise<Resources> | undefined
  let ending: SectionNode | undefined
  const dismissed = new Set<string>()
  let attempt: ReturnType<typeof exercise> | undefined

  function current() {
    return (
      !lifetime.signal.aborted &&
      reader.focusedBookTab === tab &&
      tab.book.id === bookId &&
      tab.epub === epub &&
      tab.rendition === rendition &&
      available()
    )
  }
  function resources() {
    return (index ??= prepare(tab, lifetime.signal).catch((error) => {
      index = undefined
      throw error
    }))
  }
  function idle() {
    update({
      open,
      dismiss,
      invitation:
        ending && !dismissed.has(ending.sectionId) ? ending.title : undefined,
    })
  }
  function dismiss() {
    if (ending) dismissed.add(ending.sectionId)
    idle()
  }
  function relocated(page: BookTab['location']) {
    location = page
    if (attempt) return attempt.publish()
    if (!current() || !page?.start.cfi || !page.end?.cfi) return
    void resources()
      .then(({ sections }) => {
        if (!current() || page !== location || attempt) return
        ending = practiceSections(sections, page.start.cfi, page.end.cfi).ending
        idle()
      })
      .catch(() => {
        /* Manual practice shows an error and a retry if indexing failed. */
      })
  }
  function open(selected?: Selection) {
    if (attempt || !current() || !location?.start.cfi || !rendition) return
    pane.practicing = true
    if (ending) dismissed.add(ending.sectionId)
    attempt = exercise(
      rendition,
      location.start.cfi,
      location.end?.cfi ?? location.start.cfi,
      selected,
    )
    void attempt.load()
  }

  function exercise(
    book: NonNullable<BookTab['rendition']>,
    start: string,
    end: string,
    selected?: Selection,
  ) {
    const controller = new AbortController()
    const { signal } = controller
    let stage: TeachPanelProps['stage'] = 'loading'
    let scope: ReturnType<typeof scopeFor> | undefined
    let section: SectionNode | undefined
    let passages: Passages | undefined
    let guide: Guide | undefined
    let feedback: Feedback | undefined
    let draft = ''
    let error: string | undefined
    let marker: string | undefined
    let reviewing: string | undefined
    let navigating = false

    const active = () => !signal.aborted && current()
    function publish() {
      if (!active()) return
      update({
        open,
        dismiss,
        reviewing,
        back: reviewing ? () => void navigate() : undefined,
        panel: {
          stage,
          sections:
            scope?.choices.map((s) => ({ id: s.sectionId, title: s.title })) ??
            [],
          sectionId: section?.sectionId ?? '',
          selection: selected?.selection,
          question: guide?.question,
          topic: guide?.topic,
          draft,
          error,
          feedback,
          navigationKey: location?.start.cfi ?? '',
          onChoose(id) {
            if (stage !== 'choose') return
            section = scope?.choices.find((s) => s.sectionId === id) ?? section
            publish()
          },
          onStart: () => {
            if (stage === 'choose') void generate()
          },
          onDraft(value) {
            if (!guide || (stage !== 'writing' && stage !== 'error')) return
            draft = value
            error = undefined
            stage = 'writing'
            publish()
          },
          onCheck: () => {
            if (stage === 'writing' || (stage === 'error' && guide))
              void generate()
          },
          onRetry: () => {
            if (stage === 'error') void (scope ? generate() : load())
          },
          onRevise() {
            if (stage !== 'feedback') return
            feedback = undefined
            stage = 'writing'
            error = undefined
            publish()
          },
          onReview: () => void navigate('review'),
          onCitation: (i) => void navigate(i),
          onDone: done,
        },
      })
    }

    async function load() {
      stage = 'loading'
      error = undefined
      publish()
      try {
        const data = await resources()
        if (!active()) return
        scope = scopeFor(tab, data, start, end, selected)
        section = scope.choices[0]
        stage = 'choose'
      } catch (cause) {
        stage = 'error'
        error = failure(cause)
      }
      publish()
    }

    async function generate() {
      if (
        !active() ||
        !section ||
        !scope ||
        (guide && (!draft.trim() || draft.length > 3000))
      )
        return
      stage = guide ? 'checking' : 'asking'
      error = undefined
      publish()
      const requestId = uuid()
      try {
        if (!navigator.onLine)
          throw new Error('Connect to the internet to practice.')
        const { llm, edition, blocks } = await resources()
        if (!active()) return
        passages ??= selectTeachPassages({
          section,
          blocks,
          spans: scope.spans,
        })
        if (!passages.length)
          throw new Error('Choose a passage with more text to practice.')
        const options = { bookId: edition, requestId, signal }
        if (!guide) {
          const input = buildTeachPromptRequest(passages)
          const result = await llm
            .call('teach-prompt', input, options)
            .finally(() => void refreshUsage())
          if (!active()) return
          guide = verifyTeachPrompt(result.data, passages)
          stage = 'writing'
        } else {
          const input = buildTeachFeedbackRequest(passages, guide, draft)
          const result = await llm
            .call('teach-feedback', input, options)
            .finally(() => void refreshUsage())
          if (!active()) return
          feedback = verifyTeachFeedback(result.data, passages, guide, draft)
          stage = 'feedback'
        }
      } catch (cause) {
        stage = 'error'
        error = failure(cause)
      }
      publish()
    }
    function clearMarker() {
      if (marker && tab.rendition === book)
        book.annotations.remove(marker, 'underline')
      marker = undefined
    }
    async function navigate(target?: number | 'review') {
      if (!active() || navigating || !section) return
      navigating = true
      try {
        const source =
          typeof target === 'number' ? feedback?.[target]?.citation : undefined
        let destination = start
        if (target === 'review') destination = selected?.cfi ?? section.cfiStart
        if (typeof target === 'number') {
          if (!source) return
          const doc =
            tab.sections?.[new EpubCFI(source.cfiRange).spinePos]?.document
          const exact = doc && explainSourceCfi(doc, source)
          if (!exact) throw new Error()
          destination = exact
        }
        clearMarker()
        book.emit('illus:navigate', destination)
        await book.display(destination)
        if (!active()) return
        if (source || (selected && target === 'review')) {
          book.annotations.underline(
            destination,
            {},
            undefined,
            'illus-teach-source',
            {
              stroke: 'rgb(var(--md-sys-color-primary))',
              'stroke-opacity': '1',
              'stroke-width': '3',
              'mix-blend-mode': 'normal',
            },
          )
          marker = destination
        }
        reviewing =
          target === undefined
            ? undefined
            : source?.quote ?? selected?.selection ?? section.title
      } catch {
        reviewing = undefined
        error = 'Could not open this passage. Your answer is still here.'
      } finally {
        navigating = false
        publish()
      }
    }
    function stop() {
      controller.abort()
      clearMarker()
      draft = ''
      feedback = undefined
      pane.practicing = false
    }
    function done() {
      if (!active()) return
      stop()
      attempt = undefined
      idle()
      book.emit('illus:navigate', start)
      void book.display(start).catch(() => {})
      requestAnimationFrame(() => {
        if (!current() || attempt) return
        const button =
          document.querySelector<HTMLButtonElement>('[data-teach-open]')
        if (!selected && button) button.focus()
        else tab.iframe?.focus()
      })
    }
    return { load, publish, stop }
  }

  function clear() {
    attempt?.stop()
    attempt = undefined
    idle()
  }
  function dispose() {
    lifetime.abort()
    clear()
    off()
    rendition?.off('relocated', relocated)
    rendition?.off('illus:practice', open)
    window.removeEventListener('illus:logout', dispose)
    window.removeEventListener('pagehide', clear)
  }
  const off = subscribe(
    reader,
    () => {
      if (!current()) dispose()
    },
    true,
  )
  rendition?.on('relocated', relocated)
  rendition?.on('illus:practice', open)
  window.addEventListener('illus:logout', dispose)
  window.addEventListener('pagehide', clear)
  idle()
  relocated(location)
  return dispose
}
