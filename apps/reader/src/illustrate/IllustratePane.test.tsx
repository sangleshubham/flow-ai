// @vitest-environment jsdom
import { make } from '@illus/core/testing'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { reader } from '../models'

import { IllustratePane } from './IllustratePane'
import {
  askBook,
  showChatCitation,
  setChatOpen,
  goToSection,
  stopBookRun,
  togglePane,
} from './runtime'
import { createPaneState, pane } from './state'

vi.mock('../components/base', () => ({
  useSplitViewItem: () => ({ size: 320 }),
}))
vi.mock('../models', () => {
  const reader = { focusedBookTab: { id: 'tab', book: { id: 'flow-book' } } }
  return { reader, useReaderSnapshot: () => reader }
})
vi.mock('./RecordView', () => ({ RecordView: () => null }))
vi.mock('./runtime', () => ({
  activate: vi.fn(),
  askBook: vi.fn(),
  showChatCitation: vi.fn(async () => {}),
  setChatOpen: vi.fn(),
  activeSections: () => [
    make.sectionNode({ sectionId: 'target', title: 'A target section' }),
  ],
  approveIndexing: vi.fn(),
  cancelBookRunConfirm: vi.fn(),
  confirmBookRun: vi.fn(),
  deactivate: vi.fn(),
  goPrevious: vi.fn(),
  goToSection: vi.fn(),
  illustrateSelection: vi.fn(),
  loadPreferences: vi.fn(async () => {}),
  networkChanged: vi.fn(),
  paneClosed: vi.fn(),
  paneOpened: vi.fn(),
  pauseBookRun: vi.fn(),
  reportError: vi.fn(),
  requestVisual: vi.fn(),
  retryVisual: vi.fn(),
  resumeBookRun: vi.fn(),
  retryActivate: vi.fn(),
  setPinned: vi.fn(),
  startBookRun: vi.fn(),
  stopBookRun: vi.fn(),
  togglePane: vi.fn(),
}))

beforeEach(() => {
  Object.assign(pane, createPaneState())
  reader.focusedBookTab!.book.id = 'flow-book'
  pane.bookId = 'book'
  pane.bookRun.total = 100
  pane.bookRun.finished = 42
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.clearAllMocks()
})

describe('closed book progress rail', () => {
  it('shows a visible percentage and exposes the status on the toggle', () => {
    pane.bookRun.status = 'illustrating'
    render(<IllustratePane />)
    expect(screen.getByText('42%')).toBeDefined()
    const toggle = screen.getByRole('button', {
      name: /Open Illustrate. Illustrating book: 42 \/ 100/,
    })
    fireEvent.click(toggle)
    expect(togglePane).toHaveBeenCalledOnce()
  })
  it.each(['paused', 'paused-limit', 'error'] as const)(
    'shows a visible status marker for %s',
    (status) => {
      pane.bookRun.status = status
      pane.bookRun.message =
        status === 'error' ? 'The file is unavailable.' : ''
      const { container } = render(<IllustratePane />)
      expect(screen.getByText('42%')).toBeDefined()
      expect(container.querySelector('.illus-run-dot')!.textContent).toBe(
        status === 'error' ? '!' : 'Ⅱ',
      )
      const toggle = screen.getByRole('button', { name: /Open Illustrate/ })
      expect(toggle.getAttribute('aria-label')).toContain(
        status === 'error' ? 'The file is unavailable.' : 'Paused',
      )
    },
  )
  it('keeps both paused and error markers when a paused run has failed items', () => {
    pane.bookRun.status = 'paused'
    pane.bookRun.failedItems = 2
    const { container } = render(<IllustratePane />)
    const badge = container.querySelector('.illus-run-badge')!
    expect(badge.getAttribute('data-status')).toBe('failed')
    expect(badge.textContent).toContain('Ⅱ')
    expect(badge.textContent).toContain('!')
    expect(
      badge.querySelector('.illus-run-dot[data-kind="error"]')!.textContent,
    ).toBe('!')
  })
  it('shows preparation while counts are not ready and hides the badge when disabled', () => {
    pane.bookRun.status = 'preparing'
    pane.bookRun.preparing = { label: 'Opening the book' }
    const { container } = render(<IllustratePane />)
    expect(container.querySelector('.illus-run-badge')!.textContent).toBe('…')
    cleanup()
    pane.preferences.flags = { ...pane.preferences.flags, wholeBook: false }
    render(<IllustratePane />)
    expect(screen.queryByText('…')).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Open Illustrate' }),
    ).toBeDefined()
  })
})

it('wires Stop and section links from the open panel to runtime commands', () => {
  pane.open = true
  pane.bookRun.status = 'illustrating'
  pane.bookRun.sections = { target: 'running' }
  render(<IllustratePane />)
  fireEvent.click(screen.getByRole('button', { name: 'Whole book' }))
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(stopBookRun).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Stop run' }))
  expect(stopBookRun).toHaveBeenCalledOnce()
  fireEvent.click(
    screen.getByRole('button', { name: 'A target section Running' }),
  )
  expect(goToSection).toHaveBeenCalledWith('target')
  expect(
    screen
      .getByRole('button', { name: 'Illustration' })
      .getAttribute('aria-pressed'),
  ).toBe('true')
})

describe('book chat', () => {
  const citation = {
    blockId: 'b1',
    sectionId: 's1',
    title: 'Getting started',
    quote: 'Example text.',
  }
  const answer = [{ text: 'An example.', citations: [citation] }]
  const click = (name: string | RegExp) =>
    fireEvent.click(screen.getByRole('button', { name }))
  const input = () =>
    screen.getByRole('textbox', {
      name: 'Question about this book',
    }) as HTMLTextAreaElement
  const type = (value: string) =>
    fireEvent.change(input(), { target: { value } })
  beforeEach(() => {
    pane.preferences.flags = { ...pane.preferences.flags, bookChat: true }
    vi.mocked(askBook).mockReset()
    pane.chatReadyBookId = 'flow-book'
  })
  it('opens directly without changing the illustration preference and links verified quotes', async () => {
    vi.mocked(askBook).mockResolvedValueOnce(answer).mockResolvedValueOnce([])
    render(<IllustratePane />)
    click('Ask book')
    await screen.findByRole('textbox')
    expect(pane.preferences.enabled).toBe(false)
    expect(setChatOpen).toHaveBeenLastCalledWith(true)
    type('  Show an example  ')
    fireEvent.keyDown(input(), { key: 'Enter', shiftKey: true })
    expect(askBook).not.toHaveBeenCalled()
    fireEvent.keyDown(input(), { key: 'Enter' })
    await screen.findByText('An example.')
    expect(screen.getByText(/Example text/)).toBeDefined()
    click(/Source 1.*Getting started/)
    expect(showChatCitation).toHaveBeenCalledWith(citation)
    type('Why?')
    click('Send question')
    await screen.findByText(
      'I couldn’t find a supporting passage in this book.',
    )
    expect(askBook).toHaveBeenLastCalledWith(
      'Why?',
      [{ question: 'Show an example', answer: 'An example.' }],
      expect.any(AbortSignal),
    )
    click('Clear chat')
    expect(screen.queryByText('An example.')).toBeNull()
    click('Illustration')
    expect(setChatOpen).toHaveBeenLastCalledWith(false)
  })

  it('keeps drafts and answers inside the active book and cancels a pending question on switching', async () => {
    vi.mocked(askBook)
      .mockResolvedValueOnce(answer)
      .mockImplementationOnce(() => new Promise(() => {}))
    pane.open = true
    const { rerender } = render(<IllustratePane />)
    click('Ask book')
    type('A question')
    click('Send question')
    await screen.findByText('An example.')
    type('An unfinished question')
    click('Send question')
    const signal = vi.mocked(askBook).mock.calls[1]![2]
    reader.focusedBookTab!.book.id = 'other'
    rerender(<IllustratePane />)
    expect(signal.aborted).toBe(true)
    expect(input().value).toBe('')
    expect(screen.queryByText('An example.')).toBeNull()
    type('Another question')
    expect(
      (
        screen.getByRole('button', {
          name: 'Send question',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true)
    reader.focusedBookTab!.book.id = 'flow-book'
    rerender(<IllustratePane />)
    expect(screen.getByText('An example.')).toBeDefined()
    expect(input().value).toBe('')
  })

  it('restores the question on failure or cancellation, ignoring late results', async () => {
    let finish!: (value: typeof answer) => void
    vi.mocked(askBook)
      .mockRejectedValueOnce(new Error('No replay fixture.'))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
    pane.open = true
    render(<IllustratePane />)
    click('Ask book')
    type('Help')
    click('Send question')
    await screen.findByText('No replay fixture.')
    expect(input().value).toBe('Help')
    click('Send question')
    click('Stop answer')
    expect(input().value).toBe('Help')
    await act(async () => finish(answer))
    expect(screen.queryByText('An example.')).toBeNull()
  })

  it('hides both entry points when disabled', () => {
    pane.preferences.flags = { ...pane.preferences.flags, bookChat: false }
    render(<IllustratePane />)
    expect(screen.queryByText('Ask book')).toBeNull()
    cleanup()
    pane.open = true
    render(<IllustratePane />)
    expect(screen.queryByText('Ask book')).toBeNull()
  })
})

it('keeps the practice tool out of the toolbar when disabled', () => {
  pane.preferences.flags = { ...pane.preferences.flags, teachItBack: false }
  render(<IllustratePane />)
  expect(screen.queryByRole('button', { name: 'Teach it back' })).toBeNull()
})
