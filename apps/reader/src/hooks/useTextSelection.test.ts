// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { useTextSelection } from './useTextSelection'

vi.mock('../platform', () => ({ isTouchScreen: false }))

afterEach(() => {
  cleanup()
  window.getSelection()?.removeAllRanges()
  document.body.textContent = ''
})

it('reserves Shift+Arrow in the enabled book, leaving unmodified page keys alone', () => {
  const passage = document.createElement('p')
  passage.textContent = 'Selected text'
  document.body.append(passage)
  const range = document.createRange()
  range.selectNodeContents(passage)
  window.getSelection()!.addRange(range)
  const turn = vi.fn()
  window.addEventListener('keydown', turn)
  const { result, rerender } = renderHook(
    (on) => useTextSelection(window, on),
    {
      initialProps: false,
    },
  )
  function press(shiftKey: boolean) {
    passage.dispatchEvent(
      new KeyboardEvent('keydown', {
        code: 'ArrowRight',
        shiftKey,
        bubbles: true,
      }),
    )
    if (shiftKey)
      passage.dispatchEvent(
        new KeyboardEvent('keyup', { key: 'Shift', bubbles: true }),
      )
  }
  act(() => press(true))
  expect(result.current[0]).toBeUndefined()
  expect(turn).toHaveBeenCalledTimes(1)
  rerender(true)
  act(() => press(false))
  expect(turn).toHaveBeenCalledTimes(2)
  act(() => press(true))
  expect(turn).toHaveBeenCalledTimes(2)
  expect(result.current[0]?.toString()).toBe('Selected text')
  window.removeEventListener('keydown', turn)
})
