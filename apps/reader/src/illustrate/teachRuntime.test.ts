// @vitest-environment jsdom
import { LlmError } from '@illus/core'
import { make } from '@illus/core/testing'
import { proxy, ref } from 'valtio'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EpubCFI } from '@flow/epubjs'

import { reader, type BookTab } from '../models'

import { structuralResources } from './runtime'
import { pane } from './state'
import { connectPractice, type PracticeView } from './teachRuntime'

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

const text = 'A leader sends heartbeats to followers.'
const next = 'This sentence belongs to another section.'
const citation = { blockId: 't1', quote: 'sends heartbeats to followers' }
const prompt = {
  question: 'What does the leader send?',
  topic: 'Messages',
  ideas: [{ id: 'signal', idea: 'Heartbeat', citation }],
}
const draft = 'The leader sends heartbeats.'
const answer = {
  items: [
    {
      ideaId: 'signal',
      category: 'supported',
      feedback: 'You identified the signal.',
      answerSpan: 'sends heartbeats',
      citation,
    },
  ],
}
const call = vi.fn()
let view: PracticeView
let dispose: () => void
const panel = () => view.panel!

function setup() {
  const doc = document.implementation.createHTMLDocument()
  doc.body.innerHTML = '<p>' + text + '</p><p>' + next + '</p>'
  const cfi = (i: number, start: number, end = start) => {
    const node = doc.body.children[i]!.firstChild!
    const range = doc.createRange()
    range.setStart(node, start)
    range.setEnd(node, end)
    return new EpubCFI(range, '/6/2').toString()
  }
  const blocks = [text, next].map((value, i) =>
    make.block({
      blockId: 'b' + i,
      sectionId: 's' + i,
      text: value,
      cfiRange: cfi(i, 0, value.length),
    }),
  )
  const sections = blocks.map((block, i) =>
    make.sectionNode({
      sectionId: block.sectionId,
      title: 'Section ' + i,
      blockIds: [block.blockId],
      cfiStart: cfi(i, 0),
      cfiEnd: cfi(i, block.text.length),
    }),
  )
  vi.mocked(structuralResources).mockResolvedValue({
    blocks,
    sections,
    llm: { call },
  })
  const location = { start: { cfi: cfi(0, 0) }, end: { cfi: cfi(1, 6) } }
  const events = new Map<string, (v?: unknown) => void>()
  const rendition = ref({
    getContents: () => [
      {
        document: doc,
        sectionIndex: 0,
        range: (value: string) => new EpubCFI(value).toRange(doc),
        cfiFromRange: (r: Range) => new EpubCFI(r, '/6/2').toString(),
      },
    ],
    on: (name: string, fn: (v?: unknown) => void) => events.set(name, fn),
    off: (name: string) => events.delete(name),
    emit: (name: string, v?: unknown) => events.get(name)?.(v),
    display: vi.fn(async () => {}),
    annotations: { underline: vi.fn(), remove: vi.fn() },
  })
  const tab = proxy({
    book: { id: 'local' },
    epub: {},
    location,
    rendition,
    sections: ref([{ document: doc }]),
  }) as unknown as BookTab
  Object.assign(reader, { focusedBookTab: tab })
  dispose = connectPractice(tab, (v) => {
    view = v
  })
  return { rendition, location, cfi }
}

async function write() {
  view.open()
  await vi.waitFor(() => expect(panel().stage).toBe('choose'))
  panel().onStart()
  await vi.waitFor(() => expect(panel().question).toBe(prompt.question))
}

beforeEach(() => {
  pane.preferences.flags = {
    ...pane.preferences.flags,
    teachItBack: true,
    bookChat: false,
    explainThis: false,
    catchMeUp: false,
  }
  call.mockImplementation(async (role) => ({
    data: role === 'teach-prompt' ? prompt : answer,
  }))
})
afterEach(() => {
  dispose()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  document.cookie = 'flow_guest=; Max-Age=0'
})

describe('private practice', () => {
  it('offers the ending section without spending a request and allows correction', async () => {
    setup()
    await vi.waitFor(() => expect(view.invitation).toBe('Section 0'))
    view.dismiss()
    expect(view.invitation).toBeUndefined()
    view.open()
    await vi.waitFor(() => expect(panel().sectionId).toBe('s0'))
    panel().onChoose('s1')
    expect(panel().sectionId).toBe('s1')
    expect(call).not.toHaveBeenCalled()
    panel().onStart()
    await vi.waitFor(() => expect(call).toHaveBeenCalledOnce())
    expect(call.mock.calls[0]![1].body).toContain(next)
    expect(call.mock.calls[0]![1].body).not.toContain(text)
  })
  it('freezes the prompt, checks only explicit nonempty submissions, preserves drafts through sources and clears on Done', async () => {
    const { rendition, location } = setup()
    await write()
    expect(call.mock.calls[0]![1].body).not.toContain(next)
    panel().onDraft('  ')
    panel().onCheck()
    expect(call).toHaveBeenCalledOnce()
    panel().onDraft(draft)
    panel().onCheck()
    panel().onCheck()
    await vi.waitFor(() => expect(panel().stage).toBe('feedback'))
    panel().onCitation(0)
    await vi.waitFor(() => expect(view.back).toBeDefined())
    expect(rendition.annotations.underline).toHaveBeenCalledOnce()
    view.back!()
    await vi.waitFor(() => expect(view.back).toBeUndefined())
    expect(rendition.display).toHaveBeenLastCalledWith(location.start.cfi)
    expect(panel().draft).toBe(draft)
    panel().onRevise()
    expect(panel().feedback).toBeUndefined()
    panel().onCheck()
    await vi.waitFor(() => expect(panel().stage).toBe('feedback'))
    expect(call.mock.calls.map(([role]) => role)).toEqual([
      'teach-prompt',
      'teach-feedback',
      'teach-feedback',
    ])
    expect(
      new Set(call.mock.calls.map(([, , opts]) => opts.requestId)).size,
    ).toBe(3)
    panel().onDone()
    expect(view.panel).toBeUndefined()
    view.open()
    await vi.waitFor(() => expect(panel().draft).toBe(''))
  })
  it('isolates selected text even when the page crosses sections', async () => {
    const { rendition, cfi } = setup()
    const selection = 'sends heartbeats to followers'
    rendition.emit('illus:practice', {
      cfi: cfi(0, 9, 9 + selection.length),
      selection,
    })
    await vi.waitFor(() => expect(panel().stage).toBe('choose'))
    expect(panel().sections.length).toBe(1)
    panel().onStart()
    await vi.waitFor(() => expect(call).toHaveBeenCalledOnce())
    expect(call.mock.calls[0]![1].body).toContain(selection)
    expect(call.mock.calls[0]![1].body).not.toContain('A leader')
  })
  it('keeps the draft after offline, limit and invalid feedback, retrying only the answer', async () => {
    setup()
    await write()
    panel().onDraft(draft)
    vi.stubGlobal('navigator', { onLine: false })
    panel().onCheck()
    await vi.waitFor(() => expect(panel().error).toMatch(/offline|internet/i))
    expect(call).toHaveBeenCalledOnce()
    vi.stubGlobal('navigator', { onLine: true })
    call
      .mockRejectedValueOnce(new LlmError('plan-limit', 'limit'))
      .mockResolvedValueOnce({
        data: { items: [{ ...answer.items[0], answerSpan: 'invented' }] },
      })
    panel().onRetry()
    await vi.waitFor(() => expect(panel().error).toMatch(/limit/i))
    panel().onRetry()
    await vi.waitFor(() => expect(panel().stage).toBe('error'))
    expect(panel().draft).toBe(draft)
    expect(panel().feedback).toBeUndefined()
    panel().onRetry()
    await vi.waitFor(() => expect(panel().stage).toBe('feedback'))
  })
  it.each(['exit', 'book', 'logout'] as const)(
    'aborts a check and ignores late feedback after %s',
    async (reason) => {
      setup()
      await write()
      let finish!: (v: unknown) => void
      call.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      panel().onDraft(draft)
      panel().onCheck()
      await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2))
      if (reason === 'exit') panel().onDone()
      if (reason === 'book')
        Object.assign(reader, { focusedBookTab: undefined })
      if (reason === 'logout') window.dispatchEvent(new Event('illus:logout'))
      expect(call.mock.calls[1]![2].signal.aborted).toBe(true)
      finish({ data: answer })
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(view.panel).toBeUndefined()
    },
  )
  it.each(['guest', 'disabled'])(
    'makes no practice request when %s',
    async (reason) => {
      setup()
      if (reason === 'guest') document.cookie = 'flow_guest=local'
      else
        pane.preferences.flags = {
          ...pane.preferences.flags,
          teachItBack: false,
        }
      view.open()
      expect(view.panel).toBeUndefined()
      expect(call).not.toHaveBeenCalled()
    },
  )
})
