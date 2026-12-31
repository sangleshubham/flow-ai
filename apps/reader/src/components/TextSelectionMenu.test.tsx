// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { proxy, ref } from 'valtio'
import { afterEach, expect, it, vi } from 'vitest'

import { pane } from '../illustrate/state'
import type { BookTab } from '../models'

import { TextSelectionMenu } from './TextSelectionMenu'

vi.mock('../models', () => ({ BookTab: class {} }))
vi.mock('../hooks/useGuest', () => ({ useGuest: () => false }))
vi.mock('./base', () => ({}))
vi.mock('../state', () => ({ useSettings: () => [{}] }))
vi.mock('../illustrate/readingMemory', () => ({ useReadingMemory: vi.fn() }))
vi.mock('../hooks', () => ({
  hasSelection: vi.fn(),
  isForwardSelection: vi.fn(),
  useMobile: vi.fn(),
  useSetAction: vi.fn(),
  useTextSelection: () => [undefined, vi.fn()],
  useTranslation: vi.fn(),
  useTypography: vi.fn(),
}))

afterEach(cleanup)

it('survives account and preference updates before epub.js attaches its stage', () => {
  // The manager exists from `started`; its `views` only from `attached`.
  const tab = proxy({
    rendition: ref({ manager: {} }),
  }) as unknown as BookTab
  render(<TextSelectionMenu tab={tab} />)
  expect(() =>
    act(() => {
      pane.signedIn = !pane.signedIn
      pane.preferences = {
        ...pane.preferences,
        flags: { ...pane.preferences.flags, teachItBack: true },
      }
    }),
  ).not.toThrow()
})
