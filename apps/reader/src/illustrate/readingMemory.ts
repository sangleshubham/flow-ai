import { makeBookId, sha256Hex } from '@illus/core'
import { createRecapMapper, trackPage } from '@illus/reader-bridge'
import type { PageEvent, PageState } from '@illus/reader-bridge'
import {
  advanceMemory,
  clearBookMemory,
  emptyMemory,
  freezeSession,
  markMemory,
  openIllusDb,
  readingStore,
  recapSpans,
} from '@illus/store'
import type { ReadingRecord, ReadingSpan } from '@illus/store'
import { useEffect } from 'react'
import { v4 as uuid } from 'uuid'
import { proxy, subscribe, useSnapshot } from 'valtio'

import { db } from '../db'
import { useGuest } from '../hooks/useGuest'
import { reader } from '../models'
import type { BookTab } from '../models'

import { pane } from './state'

export interface ReadingMemory {
  status: 'loading' | 'ready' | 'error'
  edition: string
  revision: number
  mode: 'manual' | 'automatic'
  spans: readonly ReadingSpan[]
  cutoff: string | null
  message: string
  preview: string
  canUndo: boolean
  canSaveQuestion: boolean
  questions: readonly { id: string; text: string }[]
  showingQuestions: boolean
  mark(span: ReadingSpan, text: string): Promise<boolean>
  undo(): Promise<boolean>
  automatic(): Promise<boolean>
  clear(): Promise<boolean>
  saveQuestion(text: string): Promise<boolean>
  deleteQuestion(id: string): Promise<boolean>
  showQuestions(): Promise<boolean>
  hideQuestions(): void
}

// Keep private text out of the serialised reader, tab snapshots and pane preferences.
interface Slot {
  memory?: ReadingMemory
}
const slots = new WeakMap<BookTab, Slot>()
const none = proxy<Slot>({})
function slot(tab: BookTab | undefined) {
  if (!tab) return none
  if (!slots.has(tab)) slots.set(tab, proxy<Slot>({}))
  return slots.get(tab)!
}

// Keep the exact end of the selection and avoid starting mid-word.
export function excerptTail(text: string) {
  if (text.length < 90) return text
  const tail = text.slice(-90)
  return tail.replace(/^\S*\s+(?=\S)/u, '')
}

export function useRecapEnabled() {
  const flags = useSnapshot(pane).preferences.flags
  return !useGuest() && flags.catchMeUp
}

export function useReadingMemory(tab: BookTab | undefined) {
  const enabled = useRecapEnabled()
  const value = useSnapshot(slot(tab))
  // A closed panel doesn't read every property. Subscribe here so a later
  // child render sees identity and question changes that arrived while closed.
  return enabled && value.memory ? { ...value.memory } : undefined
}

/** Attach to each rendition without keeping the illustration runtime open. */
export function useTrackReading(tab: BookTab) {
  const enabled = useRecapEnabled()
  const { rendition } = useSnapshot(tab)
  useEffect(() => {
    if (enabled && rendition && tab.rendition)
      return connect(tab, tab.rendition)
  }, [enabled, rendition, tab])
}

export async function forgetReadingMemory(ids: string[]) {
  const storage = openIllusDb()
  try {
    await clearBookMemory(storage, ids)
  } finally {
    storage.close()
  }
}

async function identity() {
  try {
    const res = await fetch('/auth/chatgpt/status', { cache: 'no-store' })
    if (!res.ok) return
    const status = await res.json()
    if (
      status.signedIn === true &&
      typeof status.sub === 'string' &&
      status.sub.trim()
    )
      return await sha256Hex(status.sub)
  } catch {
    // Offline and anonymous reading still support local stopping points.
  }
}

function connect(tab: BookTab, rendition: NonNullable<BookTab['rendition']>) {
  const holder = slot(tab)
  const id = uuid()
  let session = emptyMemory()
  let beforeMark: ReadingRecord | undefined
  let page: PageState | undefined
  let account: string | undefined
  let storage: ReturnType<typeof openIllusDb> | undefined
  let store: ReturnType<typeof readingStore> | undefined
  let watcher: { unsubscribe(): void } | undefined
  let writing = false
  let closed = false
  let request = 0
  let focused = reader.focusedBookTab === tab
  const state = proxy<ReadingMemory>({
    status: 'loading',
    edition: '',
    revision: 0,
    mode: 'automatic',
    spans: [],
    cutoff: null,
    preview: '',
    canUndo: false,
    message: '',
    questions: [],
    showingQuestions: false,
    canSaveQuestion: false,
    mark(span, text) {
      tab.recapOpen = false
      return persist(
        markMemory(session, span, tab.location?.start.cfi, Date.now()),
        excerptTail(text.trim()),
      )
    },
    undo: () =>
      beforeMark
        ? persist({ ...beforeMark, revision: session.revision })
        : Promise.resolve(false),
    automatic: () => persist({ ...session, manual: null }),
    clear: () => persist(null),
    saveQuestion: (text) => questionAction('save', text),
    deleteQuestion: (id) => questionAction('delete', id),
    showQuestions: () => questionAction('show'),
    hideQuestions,
  })
  holder.memory = state
  function hideQuestions() {
    request++
    state.questions = []
    state.showingQuestions = false
  }
  function activeSpan() {
    return (
      session.manual?.at(-1) ??
      session.current.at(-1) ??
      session.previous.at(-1)
    )
  }
  function publish(record: ReadingRecord, preview = '') {
    hideQuestions()
    beforeMark = preview ? session : undefined
    session = record
    const spans = recapSpans(session)
    Object.assign(state, {
      status: 'ready',
      revision: session.revision,
      mode: session.manual ? 'manual' : 'automatic',
      spans,
      cutoff: spans.at(-1)?.end ?? null,
      preview,
      canUndo: !!beforeMark,
      message: '',
      canSaveQuestion: !!account && !!activeSpan(),
    })
  }
  function unavailable() {
    state.status = 'error'
    state.message = 'Reading memory is unavailable. You can keep reading.'
    state.canSaveQuestion = false
    hideQuestions()
  }
  async function persist(next: ReadingRecord | null, preview = '') {
    if (!store || state.status !== 'ready' || writing || closed) return false
    writing = true
    try {
      const saved = next
        ? await store.save(next)
        : await store.clear(session.revision)
      if (!saved) {
        publish(freezeSession(await store.read()))
        state.message = 'Your place changed in another tab. Try again.'
        return false
      }
      publish(saved, preview)
      return true
    } catch {
      unavailable()
      return false
    } finally {
      writing = false
    }
  }
  async function questionAction(
    action: 'save' | 'show' | 'delete',
    value = '',
  ) {
    const span = activeSpan()
    if (!account || !span || !store || closed || !state.canSaveQuestion)
      return false
    hideQuestions()
    const own = request
    const current = await identity()
    if (own !== request || closed) return false
    if (current !== account) {
      state.message =
        'Sign in again and reopen this book to access saved questions.'
      state.canSaveQuestion = false
      return false
    }
    try {
      if (action === 'save') {
        const ok = await store.saveQuestion(account, session.revision, {
          id: uuid(),
          text: value,
          span,
        })
        if (!ok)
          state.message = 'Your place changed. Try saving the question again.'
        return ok
      }
      if (action === 'delete') await store.deleteQuestion(account, value)
      const saved = await store.questions(account)
      if (own !== request || closed) return false
      const mapper = createRecapMapper((i) => tab.sections?.[i]?.document)
      const spans = recapSpans(session)
      const cutoff = spans.at(-1)?.end
      state.questions = saved
        .filter(
          (q) =>
            cutoff && spans.some((s) => mapper.contains(s, q.span, cutoff)),
        )
        .map(({ id, text }) => ({ id, text }))
      state.showingQuestions = true
      return true
    } catch {
      state.message = 'Could not access saved questions on this device.'
      return false
    }
  }
  async function load() {
    const file = await db?.files.get(tab.book.id)
    if (!file) return unavailable()
    const edition = await makeBookId(
      new Uint8Array(await file.file.arrayBuffer()),
    )
    if (closed) return
    state.edition = edition
    storage = openIllusDb()
    store = readingStore(storage, tab.book.id, edition)
    const record = await store.read()
    if (closed) return
    publish(freezeSession(record))
    watcher = store.watch((latest) => {
      if (!closed && !writing && latest.revision !== session.revision) {
        page = undefined
        publish(freezeSession(latest))
      }
    }, unavailable)
    account = await identity()
    if (!closed) state.canSaveQuestion = !!account && !!activeSpan()
  }
  void load().catch(unavailable)

  function track(kind: PageEvent['kind'], viewport = tab.location) {
    if (closed) return
    const now = Date.now()
    const active = reader.focusedBookTab === tab && document.hasFocus()
    const visible = document.visibilityState === 'visible'
    if (!active || !visible) hideQuestions()
    if (
      active &&
      visible &&
      session.current.length &&
      now - session.updatedAt >= 30 * 60_000 &&
      !session.manual
    )
      publish(freezeSession(session))
    page = trackPage(page, {
      kind,
      now,
      tab: id,
      focused: active,
      visible,
      page: viewport,
    })
    if (page.span && !session.manual)
      void persist(advanceMemory(session, page.span, now))
  }
  tab.onReadingIntent = (intent) => track(intent)
  const reset = () => track('reset')
  const relocated = (location: BookTab['location']) =>
    track('relocated', location)
  const off = subscribe(
    reader,
    () => {
      if (focused !== (reader.focusedBookTab === tab)) {
        focused = !focused
        reset()
      }
    },
    true,
  )
  const interruptions = ['resized', 'displayed', 'illus:navigate']
  interruptions.forEach((event) => rendition.on(event, reset))
  rendition.on('relocated', relocated)
  window.addEventListener('focus', reset)
  window.addEventListener('blur', reset)
  document.addEventListener('visibilitychange', reset)
  reset()
  return () => {
    closed = true
    off()
    watcher?.unsubscribe()
    storage?.close()
    holder.memory = undefined
    interruptions.forEach((event) => rendition.off(event, reset))
    tab.onReadingIntent = undefined
    rendition.off('relocated', relocated)
    window.removeEventListener('focus', reset)
    window.removeEventListener('blur', reset)
    document.removeEventListener('visibilitychange', reset)
  }
}
