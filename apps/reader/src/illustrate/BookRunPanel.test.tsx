// @vitest-environment jsdom
import { make } from '@illus/core/testing'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { BookRunPanel } from './BookRunPanel'
import { createPaneState } from './state'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

function openPanel() {
  const state = createPaneState()
  state.bookRun.total = 4
  state.bookRun.sections = { a: 'done', b: 'pending', c: 'failed', d: 'cached' }
  const sections = ['Preface', 'Storage', 'Memory', 'Disk'].map(
    (title, ordinal) =>
      make.sectionNode({
        sectionId: Object.keys(state.bookRun.sections)[ordinal],
        title,
        ordinal,
        parentId: ordinal > 1 ? 'b' : undefined,
      }),
  )
  state.section = sections[2]!
  const goToSection = vi.fn()
  render(
    <BookRunPanel
      state={state}
      defaultExpanded
      sections={sections}
      commands={{
        bookConfirm: vi.fn(),
        bookStart: vi.fn(),
        bookCancel: vi.fn(),
        bookPause: vi.fn(),
        bookResume: vi.fn(),
        bookRetry: vi.fn(),
        bookStop: vi.fn(),
        goToSection,
      }}
    />,
  )
  return goToSection
}

it('lists each root once and finds sections within a status filter', () => {
  const goToSection = openPanel()
  expect(screen.getAllByText('Preface')).toHaveLength(1)
  expect(screen.getAllByText('Storage')).toHaveLength(1)
  const input = screen.getByRole('searchbox', { name: 'Search sections' })
  fireEvent.change(input, { target: { value: '  mEM  ' } })
  expect(screen.queryByText('Disk')).toBeNull()
  expect(screen.getByText('Storage')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Memory Failed' }))
  expect(goToSection).toHaveBeenCalledWith('c')
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  expect(screen.getByText('No sections match this filter.')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(screen.getByText('Disk')).toBeDefined()
  expect((input as HTMLInputElement).value).toBe('')
})

it('focuses the current section across filters without moving the book', () => {
  const goToSection = openPanel()
  fireEvent.click(screen.getByRole('button', { name: 'Pending' }))
  expect(screen.queryByText('Memory')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Find current section' }))
  const current = screen.getByRole('button', { name: 'Memory Failed' })
  expect(current.getAttribute('aria-current')).toBe('location')
  expect(document.activeElement).toBe(current)
  expect(goToSection).not.toHaveBeenCalled()
})

it('respects an explicitly collapsed list on a dedicated tab', () => {
  localStorage.setItem('illus.bookRun.sectionsExpanded', 'false')
  openPanel()
  expect(screen.queryByRole('searchbox')).toBeNull()
})
