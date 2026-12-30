// @vitest-environment jsdom
import { makeBookId, LlmError } from '@illus/core'
import { make } from '@illus/core/testing'
import { proxy, ref } from 'valtio'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EpubCFI } from '@flow/epubjs'

import { reader, type BookTab } from '../models'

import type { ExplainCardProps } from './ExplainCard'
import { startExplanation } from './explainRuntime'
import { structuralResources } from './runtime'
import { pane } from './state'

vi.mock('../models', async () => ({
  reader: (await import('valtio')).proxy({}),
}))
vi.mock('../db', () => ({
  db: {
    files: {
      get: async () => ({
        file: { arrayBuffer: async () => new ArrayBuffer(0) },
      }),
    },
  },
}))
vi.mock('./runtime', () => ({
  structuralResources: vi.fn(),
  refreshUsage: vi.fn(),
}))

const phrase = 'halves the range on every step'
const text = 'Search ' + phrase + '.'
const dismiss = vi.fn()
const call = vi.fn()
let card: ExplainCardProps
let dispose: () => void
function reply(mode = 'simplify', quote = phrase) {
  return {
    data: {
      mode,
      explanation: 'The search area shrinks by half.',
      illustration: null,
      limitations: null,
      citations: [{ blockId: 's1', quote }],
    },
  }
}

function start() {
  const doc = document.implementation.createHTMLDocument()
  doc.body.innerHTML = '<p>' + text + '</p>'
  const node = doc.body.firstChild!.firstChild!
  function cfi(start: number, end: number) {
    const r = doc.createRange()
    r.setStart(node, start)
    r.setEnd(node, end)
    return new EpubCFI(r, '/6/2').toString()
  }
  const selected = cfi(7, 7 + phrase.length)
  const contents = {
    document: doc,
    sectionIndex: 0,
    range: (value: string) => new EpubCFI(value).toRange(doc),
    cfiFromRange: (r: Range) => new EpubCFI(r, '/6/2').toString(),
  }
  const blocks = [make.block({ text, cfiRange: cfi(0, text.length) })]
  vi.mocked(structuralResources).mockResolvedValue({
    blocks,
    sections: [],
    llm: { call },
  })
  const callbacks = new Map<string, (v: unknown) => void>()
  const rendition = ref({
    getContents: () => [contents],
    on: (event: string, cb: (v: unknown) => void) => callbacks.set(event, cb),
    off: (event: string) => callbacks.delete(event),
    emit: vi.fn(),
    display: vi.fn(),
    currentLocation: () => ({ start: { cfi: 'source' } }),
    annotations: { underline: vi.fn(), remove: vi.fn() },
  })
  const tab = proxy({
    book: { id: 'local' },
    epub: {},
    rendition,
    sections: ref([{ document: doc }]),
  }) as unknown as BookTab
  Object.assign(reader, { focusedBookTab: tab })
  dispose = startExplanation(
    {
      tab,
      bookId: 'local',
      requestId: 'request',
      selection: phrase,
      cfi: selected,
      anchor: { left: 1, right: 40, top: 10, bottom: 30 },
    },
    (next) => {
      card = next
    },
    dismiss,
  )
  return { tab, rendition, selected, callbacks }
}

beforeEach(() => {
  pane.preferences.flags = {
    ...pane.preferences.flags,
    explainThis: true,
    catchMeUp: false,
  }
  call.mockResolvedValue(reply())
})
afterEach(() => {
  dispose()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  document.cookie = 'flow_guest=; Max-Age=0'
})

describe('Explain this session', () => {
  it('requests Simplify once for this book, reuses modes and returns to the exact selection', async () => {
    const { rendition, selected, callbacks } = start()
    await vi.waitFor(() => expect(card.answer?.mode).toBe('simplify'))
    expect(call).toHaveBeenCalledWith(
      'explain-selection',
      expect.objectContaining({ prefix: '' }),
      expect.objectContaining({
        bookId: await makeBookId(new Uint8Array()),
        requestId: 'request',
      }),
    )
    expect(pane.open).toBe(false)
    call.mockResolvedValueOnce(reply('prerequisites'))
    card.onMode('prerequisites')
    await vi.waitFor(() => expect(card.answer?.mode).toBe('prerequisites'))
    card.onBack!()
    expect(card.answer?.mode).toBe('simplify')
    expect(call).toHaveBeenCalledTimes(2)
    card.onSource(0)
    await vi.waitFor(() => expect(card.atSource).toBe(true))
    callbacks.get('relocated')!({ start: { cfi: 'source' } })
    expect(dismiss).not.toHaveBeenCalled()
    expect(rendition.display).toHaveBeenCalledWith(selected)
    card.onReturn()
    await vi.waitFor(() => expect(card.atSource).toBe(false))
    expect(rendition.annotations.remove).toHaveBeenCalledWith(
      selected,
      'underline',
    )
    expect(rendition.display).toHaveBeenLastCalledWith(selected)
    expect(card.answer?.mode).toBe('simplify')
  })
  it.each(['tab', 'page', 'stop', 'dismiss'] as const)(
    'aborts on %s and ignores a late result',
    async (action) => {
      let finish!: (r: unknown) => void
      call.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      const { callbacks } = start()
      await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1))
      if (action === 'tab') Object.assign(reader, { focusedBookTab: undefined })
      if (action === 'page')
        callbacks.get('relocated')!({ start: { cfi: 'next' } })
      if (action === 'stop') card.onStop()
      if (action === 'dismiss') card.onClose()
      expect(call.mock.calls[0]![2].signal.aborted).toBe(true)
      finish(reply())
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(card.answer).toBeNull()
      if (action !== 'stop') expect(dismiss).toHaveBeenCalled()
      else expect(card.loading).toBe(false)
    },
  )
  it('keeps the text on unverifiable output, plan limits and retry', async () => {
    call
      .mockResolvedValueOnce(reply('simplify', 'made up'))
      .mockRejectedValueOnce(new LlmError('plan-limit', 'limit'))
    start()
    await vi.waitFor(() => expect(card.error).toMatch(/verify/i))
    expect(card.selection).toBe(phrase)
    card.onRetry()
    await vi.waitFor(() => expect(card.error).toMatch(/limit/i))
    card.onRetry()
    await vi.waitFor(() => expect(card.answer?.mode).toBe('simplify'))
  })
  it('does not send offline requests or guest selections', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    start()
    await vi.waitFor(() => expect(card.error).toMatch(/internet|offline/i))
    vi.stubGlobal('navigator', { onLine: true })
    document.cookie = 'flow_guest=local'
    card.onRetry()
    expect(call).not.toHaveBeenCalled()
  })
})
