// @vitest-environment jsdom
import { emptyMemory, readingStore } from '@illus/store'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { proxy, ref } from 'valtio'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useGuest } from '../hooks/useGuest'
import { BookTab, reader } from '../models'

import { useReadingMemory, useTrackReading } from './readingMemory'
import { pane } from './state'

vi.mock('../models', async () => ({
  reader: (await import('valtio')).proxy({}),
}))
vi.mock('../db', () => ({
  db: {
    files: {
      get: async () => ({
        file: { arrayBuffer: async () => new ArrayBuffer(2) },
      }),
    },
  },
}))
vi.mock('../hooks/useGuest', () => ({ useGuest: vi.fn() }))
vi.mock('@illus/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@illus/store')>()),
  openIllusDb: () => ({ close: vi.fn() }),
  readingStore: vi.fn(),
}))

const span = { start: 'epubcfi(/6/2!/4/2/1:7)', end: 'epubcfi(/6/2!/4/2/1:18)' }
const store = {
  read: vi.fn(async () => emptyMemory()),
  save: vi.fn(async (next: ReturnType<typeof emptyMemory>) => ({
    ...next,
    revision: next.revision + 1,
  })),
  watch: () => ({ unsubscribe: vi.fn() }),
  clear: vi.fn(async (revision: number) => ({
    ...emptyMemory(),
    revision: revision + 1,
  })),
  saveQuestion: vi.fn(async () => true),
  questions: vi.fn(async () => [{ id: 'one', text: 'My question', span }]),
  deleteQuestion: vi.fn(),
}
let sub: string | null
function setup() {
  const doc = document.implementation.createHTMLDocument()
  doc.body.innerHTML = '<p>The leader sends heartbeats.</p>'
  const tab = proxy({
    sections: ref([{ document: doc }]),
    book: { id: 'book' },
    rendition: { on: vi.fn(), off: vi.fn() },
  }) as unknown as BookTab
  Object.assign(reader, { focusedBookTab: tab })
  return renderHook(() => {
    useTrackReading(tab)
    const memory = useReadingMemory(tab)
    return memory && { ...memory }
  }).result
}
beforeEach(() => {
  Object.assign(pane.preferences.flags, { catchMeUp: true })
  vi.mocked(readingStore).mockReturnValue(
    store as unknown as ReturnType<typeof readingStore>,
  )
  vi.mocked(useGuest).mockReturnValue(null)
  sub = 'alice'
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ signedIn: !!sub, sub }),
    })),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
describe('Catch Me Up reader binding', () => {
  it('does not open storage for guests or a disabled feature', () => {
    vi.mocked(useGuest).mockReturnValue('local')
    expect(setup().current).toBeUndefined()
    vi.mocked(useGuest).mockReturnValue(null)
    Object.assign(pane.preferences.flags, { catchMeUp: false })
    expect(setup().current).toBeUndefined()
    expect(readingStore).not.toHaveBeenCalled()
  })
  it('keeps storage failure local', async () => {
    store.read.mockRejectedValueOnce(new Error('unavailable'))
    const result = setup()
    await waitFor(() => expect(result.current?.status).toBe('error'))
    expect(result.current?.cutoff).toBeNull()
  })
  it('previews an explicit mark and supports undo, automatic mode and clear', async () => {
    const result = setup()
    await waitFor(() => expect(result.current?.status).toBe('ready'))
    await act(async () => {
      await result.current!.mark(span, 'heartbeats.')
    })
    expect(result.current).toMatchObject({
      cutoff: span.end,
      preview: 'heartbeats.',
      canUndo: true,
      mode: 'manual',
    })
    await act(async () => {
      await result.current!.undo()
    })
    expect(result.current).toMatchObject({
      cutoff: null,
      canUndo: false,
      mode: 'automatic',
    })
    await act(async () => {
      await result.current!.mark(span, 'heartbeats.')
    })
    await act(async () => {
      await result.current!.automatic()
    })
    expect(result.current?.mode).toBe('automatic')
    await act(async () => {
      await result.current!.clear()
    })
    expect(store.clear).toHaveBeenCalledWith(4)
  })
  it('requires explicit save and reveal, rechecks identity and filters questions against the span', async () => {
    store.read.mockResolvedValueOnce({ ...emptyMemory(), manual: [span] })
    const result = setup()
    await waitFor(() => expect(result.current?.canSaveQuestion).toBe(true))
    expect(store.saveQuestion).not.toHaveBeenCalled()
    expect(store.questions).not.toHaveBeenCalled()
    await act(async () => {
      await result.current!.saveQuestion('Why?')
    })
    expect(store.saveQuestion).toHaveBeenCalledWith(
      expect.stringMatching(/^[0-9a-f]{64}$/),
      0,
      expect.objectContaining({ text: 'Why?', span }),
    )
    expect(result.current?.questions).toEqual([])
    store.questions.mockResolvedValueOnce([
      { id: 'other', text: 'Future?', span: { ...span, end: span.start } },
    ])
    await act(async () => {
      await result.current!.showQuestions()
    })
    expect(result.current?.questions).toEqual([])
    await act(async () => {
      await result.current!.showQuestions()
    })
    expect(result.current?.questions[0]?.text).toBe('My question')
    sub = 'bob'
    await act(async () => {
      await result.current!.showQuestions()
    })
    expect(result.current?.questions).toEqual([])
    expect(store.questions).toHaveBeenCalledTimes(2)
  })
})
