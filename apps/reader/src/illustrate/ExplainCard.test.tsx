// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { ExplainCard, type ExplainCardProps } from './ExplainCard'

function setup(overrides: Partial<ExplainCardProps> = {}) {
  const props: ExplainCardProps = {
    selection: 'halves the range',
    anchor: { left: 100, right: 200, top: 120, bottom: 140 },
    mode: 'simplify',
    answer: {
      mode: 'simplify',
      explanation: 'Half of the possible positions remain.',
      illustration: null,
      limitations: null,
      citations: [
        { blockId: 's1', quote: 'halves the range' },
        { blockId: 's2', quote: 'sorted' },
      ],
    },
    loading: false,
    error: null,
    atSource: false,
    onMode: vi.fn(),
    onSource: vi.fn(),
    onReturn: vi.fn(),
    onClose: vi.fn(),
    onStop: vi.fn(),
    onRetry: vi.fn(),
    ...overrides,
  }
  return { props, ...render(<ExplainCard {...props} />) }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('opens a nonmodal card beside the selection and offers five perspectives', () => {
  const { props } = setup()
  const dialog = screen.getByRole('dialog', { name: 'Explain this' })
  expect(dialog.getAttribute('aria-modal')).not.toBe('true')
  expect(parseFloat(dialog.style.left)).toBeGreaterThan(props.anchor.right)
  expect(dialog.contains(document.activeElement)).toBe(true)
  expect(screen.getByText(props.selection)).toBeTruthy()
  expect(screen.getByText(props.answer!.explanation)).toBeTruthy()
  expect(button('Simplify').getAttribute('aria-pressed')).toBe('true')
  for (const name of [
    'Analogy',
    'Example',
    'Prerequisites',
    'Explain equation',
  ]) {
    fireEvent.click(button(name))
  }
  expect(vi.mocked(props.onMode).mock.calls.flat()).toEqual([
    'analogy',
    'example',
    'prerequisites',
    'equation',
  ])
  expect(screen.queryByText('Previous answer')).toBeNull()
  expect(fireEvent.keyDown(dialog, { key: 'Escape' })).toBe(false)
  expect(props.onClose).toHaveBeenCalledTimes(1)
  fireEvent.click(button('Close'))
  expect(props.onClose).toHaveBeenCalledTimes(2)
})

it('shows a compact return control for a numbered source', () => {
  const { props, rerender } = setup()
  fireEvent.click(button(/^Source 2/))
  expect(props.onSource).toHaveBeenCalledWith(1)
  rerender(<ExplainCard {...props} atSource />)
  expect(screen.queryByText(props.answer!.explanation)).toBeNull()
  expect(document.activeElement).toBe(button('Back to selection'))
  fireEvent.click(button('Back to selection'))
  expect(props.onReturn).toHaveBeenCalledOnce()
})

it.each(['example', 'analogy'] as const)(
  'labels generated %s text and renders only plain text',
  (mode) => {
    const { props } = setup({
      mode,
      selection: 'if ok:\n    return "<b>"',
      answer: {
        mode,
        explanation: 'A smaller set remains.',
        illustration: '<img src="bad" />',
        limitations: 'Only when sorted.',
        citations: [{ blockId: 's1', quote: 'sorted' }],
      },
      onBack: vi.fn(),
    })
    expect(screen.getByText('Generated ' + mode)).toBeTruthy()
    expect(screen.getByText(props.answer!.illustration!)).toBeTruthy()
    expect(screen.getByText(props.answer!.limitations!)).toBeTruthy()
    expect(document.querySelector('blockquote')?.textContent).toBe(
      props.selection,
    )
    expect(document.querySelector('img, b')).toBeNull()
    fireEvent.click(button('Previous answer'))
    expect(props.onBack).toHaveBeenCalledOnce()
  },
)

it('retains the original passage through loading, stop, verification failure and retry', () => {
  const { props, rerender } = setup({ loading: true, answer: null })
  expect(screen.getByRole('status').textContent).toContain('Explaining')
  fireEvent.click(button('Stop'))
  expect(props.onStop).toHaveBeenCalledOnce()
  rerender(
    <ExplainCard
      {...props}
      loading={false}
      error="Cannot verify that quote."
    />,
  )
  expect(screen.getByRole('alert').textContent).toContain('Cannot verify')
  expect(screen.getByText(props.selection)).toBeTruthy()
  fireEvent.click(button('Retry'))
  expect(props.onRetry).toHaveBeenCalledOnce()
})

it('uses a modal sheet on a phone and releases it to show the source', () => {
  vi.stubGlobal('innerWidth', 360)
  vi.stubGlobal('innerHeight', 700)
  const show = vi.fn(function (this: HTMLDialogElement) {
    this.open = true
  })
  const close = vi.fn(function (this: HTMLDialogElement) {
    this.open = false
  })
  const proto = HTMLDialogElement.prototype
  const methods = { showModal: proto.showModal, close: proto.close }
  Object.assign(proto, { showModal: show, close })
  try {
    const { props, rerender } = setup()
    expect(show).toHaveBeenCalledOnce()
    expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBe('true')
    rerender(<ExplainCard {...props} atSource />)
    expect(close).toHaveBeenCalledOnce()
    expect(screen.getByRole('dialog').getAttribute('aria-modal')).not.toBe(
      'true',
    )
  } finally {
    Object.assign(proto, methods)
  }
})
