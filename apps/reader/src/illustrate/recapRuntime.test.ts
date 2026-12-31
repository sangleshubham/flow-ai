// @vitest-environment jsdom
import { makeBookId } from '@illus/core'
import { make } from '@illus/core/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EpubCFI } from '@flow/epubjs'

import type { BookTab } from '../models'
import { reader } from '../models'

import {
  clearRecapMarker,
  generateRecap,
  recapPreview,
  resumeRecap,
  visitRecapSource,
} from './recapRuntime'
import type { RecapMemory } from './recapRuntime'
import { getRepos } from './runtime'
import { createPaneState, pane } from './state'

vi.mock('@illus/render', () => ({}))
vi.mock('@illus/tracer', () => ({}))
vi.mock('@illus/store', async () => {
  const { createMemoryRepos } = await import('@illus/core/testing')
  return { createDexieRepos: createMemoryRepos, openIllusDb: vi.fn() }
})
vi.mock('./prompt-files', async () => {
  const { readFileSync } = await import('node:fs')
  return {
    PROMPT_FILES: {
      'catch-me-up.md': readFileSync(
        '../../docs/prompts/catch-me-up.md',
        'utf8',
      ),
    },
  }
})
vi.mock('../db', () => ({
  db: {
    files: {
      get: async () => ({
        file: { arrayBuffer: async () => new ArrayBuffer(0) },
      }),
    },
  },
}))
vi.mock('../models', () => ({ reader: { focusedBookTab: undefined } }))

const eligible = 'The leader sends heartbeats to followers.'
const quote = 'sends heartbeats'
const future = 'Elections start later.'
const answer = (evidence = quote) => {
  const part = {
    text: 'The leader signals its presence.',
    citations: [{ blockId: 'r1', quote: evidence }],
  }
  return {
    ok: true,
    data: { points: [part], keyIdea: part },
    model: 'replay',
    effort: 'medium',
    latencyMs: 0,
    usage: { input: 1, output: 1, cachedInput: 0 },
  }
}

describe('on-demand Catch me up', () => {
  let tab: BookTab
  let memory: RecapMemory
  let controller: AbortController
  const fetchMock = vi.fn()
  const generate = () => generateRecap(tab, memory, controller.signal)

  beforeEach(async () => {
    controller = new AbortController()
    vi.stubGlobal(
      'fetch',
      fetchMock.mockImplementation(async (url: string) =>
        url === '/api/llm' ? { json: async () => answer() } : { ok: false },
      ),
    )
    Object.assign(pane, createPaneState())
    pane.preferences.flags = { ...pane.preferences.flags, catchMeUp: true }
    const doc = document.implementation.createHTMLDocument()
    doc.body.innerHTML =
      '<h2>Leader signals</h2><p>Earlier. ' +
      eligible +
      ' ' +
      future +
      '</p><h2>Future heading</h2>'
    const node = doc.querySelector('p')!.firstChild!
    const cfi = (start: number, end = start) => {
      const range = doc.createRange()
      range.setStart(node, start)
      range.setEnd(node, end)
      return new EpubCFI(range, '/6/2').toString()
    }
    const start = cfi(9)
    const cutoff = cfi(9 + eligible.length)
    const edition = await makeBookId(new Uint8Array())
    const sectionId = edition + ':0:future-heading:0'
    const blockId = sectionId + '#b0'
    const repos = await getRepos()
    await repos.books.put(
      make.bookMeta({
        bookId: edition,
        indexStatus: 'structural',
        indexVersion: 999,
      }),
    )
    await repos.sections.put(
      make.sectionNode({ sectionId, bookId: edition, blockIds: [blockId] }),
    )
    await repos.blocks.put(
      make.block({
        sectionId,
        blockId,
        text: node.textContent!,
        cfiRange: cfi(0, node.textContent!.length),
      }),
    )
    tab = {
      book: { id: 'local-id', annotations: [] },
      epub: {},
      sections: [{ document: doc }],
      rendition: {
        emit: vi.fn(),
        display: vi.fn(),
        annotations: { underline: vi.fn(), remove: vi.fn() },
      },
    } as unknown as BookTab
    Object.assign(reader, { focusedBookTab: tab })
    memory = { edition, spans: [{ start, end: cutoff }], cutoff }
  })
  afterEach(() => {
    clearRecapMarker(tab)
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
    document.cookie = 'flow_guest=; Max-Age=0'
  })

  it('previews locally then sends only clipped text, with no extra work when Illustrate is closed', async () => {
    expect(recapPreview(tab, memory)).toMatchObject({
      title: 'Leader signals',
      text: eligible,
    })
    expect(fetchMock).not.toHaveBeenCalled()
    const result = await generate()
    expect(result.points[0]?.citations[0]?.quote).toBe(quote)
    expect(pane.open).toBe(false)
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/llm',
      '/api/llm/usage',
    ])
    const { body, signal } = fetchMock.mock.calls[0]![1]
    expect(JSON.parse(body)).toMatchObject({
      role: 'catch-me-up',
      prefix: '',
      body: JSON.stringify({ excerpts: [{ blockId: 'r1', text: eligible }] }),
    })
    expect(body).not.toMatch(/elections|future|earlier|local-id/i)
    expect(signal).toBe(controller.signal)
  })

  it('rejects an invented later quote and still supports the local return marker', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => answer(future) })
    await expect(generate()).rejects.toThrow(/supporting passage/)
    await resumeRecap(tab, memory)
    expect(tab.rendition!.display).toHaveBeenCalledWith(memory.cutoff)
  })

  it('does no model work for disabled, guest, offline, stale, insufficient or cancelled input', async () => {
    pane.preferences.flags = { ...pane.preferences.flags, catchMeUp: false }
    await expect(generate()).rejects.toThrow()
    pane.preferences.flags = { ...pane.preferences.flags, catchMeUp: true }
    document.cookie = 'flow_guest=local'
    await expect(generate()).rejects.toThrow()
    document.cookie = 'flow_guest=; Max-Age=0'
    vi.stubGlobal('navigator', { onLine: false })
    await expect(generate()).rejects.toThrow(/internet|offline/i)
    vi.stubGlobal('navigator', { onLine: true })
    await expect(
      generateRecap(tab, { ...memory, edition: 'stale' }, controller.signal),
    ).rejects.toThrow()
    await expect(
      generateRecap(tab, { ...memory, spans: [] }, controller.signal),
    ).rejects.toThrow(/larger passage/i)
    controller.abort()
    await expect(generate()).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('navigates to an exact quote and briefly marks the return point without touching highlight annotations', async () => {
    const result = await generate()
    vi.useFakeTimers()
    const { annotations, display } = tab.rendition!
    await visitRecapSource(tab, result.points[0]!.citations[0]!)
    const range = vi.mocked(annotations.underline).mock.calls[0]![0]
    expect(
      new EpubCFI(range).toRange(tab.sections![0]!.document).toString(),
    ).toBe(quote)
    expect(display).toHaveBeenCalledWith(range)
    await resumeRecap(tab, memory)
    expect(annotations.remove).toHaveBeenCalledWith(range, 'underline')
    expect(vi.mocked(annotations.underline).mock.calls[1]![3]).toBe(
      'illus-recap-return',
    )
    vi.advanceTimersByTime(3001)
    expect(annotations.remove).toHaveBeenCalledTimes(2)
    expect(annotations.remove).not.toHaveBeenCalledWith(
      expect.anything(),
      'highlight',
    )
  })
})
