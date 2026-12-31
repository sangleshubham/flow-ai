// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { TeachPanel, type TeachPanelProps } from './TeachPanel'

function setup(overrides: Partial<TeachPanelProps> = {}) {
  const props: TeachPanelProps = {
    stage: 'choose',
    sections: [
      { id: 'a', title: 'Heartbeats' },
      { id: 'b', title: 'Elections' },
    ],
    sectionId: 'a',
    navigationKey: 'here',
    draft: '',
    onChoose: vi.fn(),
    onStart: vi.fn(),
    onDraft: vi.fn(),
    onCheck: vi.fn(),
    onRetry: vi.fn(),
    onRevise: vi.fn(),
    onReview: vi.fn(),
    onCitation: vi.fn(),
    onDone: vi.fn(),
    ...overrides,
  }
  return { props, ...render(<TeachPanel {...props} />) }
}

const button = (name: string) => screen.getByRole('button', { name })
const question = 'What does the leader send?'
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('confirms the section before starting, and lets readers exit by keyboard', () => {
  const { props } = setup()
  const pane = screen.getByRole('region', { name: 'Teach it back' })
  expect(pane.contains(document.activeElement)).toBe(true)
  expect(props.onStart).not.toHaveBeenCalled()
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'b' } })
  expect(props.onChoose).toHaveBeenCalledWith('b')
  fireEvent.click(button('Practice this whole section'))
  expect(props.onStart).toHaveBeenCalledOnce()
  expect(fireEvent.keyDown(pane, { key: 'Escape' })).toBe(false)
  expect(props.onDone).toHaveBeenCalledOnce()
})

it('keeps a selection confined to one passage and announces loading', () => {
  const { props, rerender } = setup({
    selection: 'The leader sends heartbeats.',
  })
  expect(screen.getByText(props.selection!)).toBeTruthy()
  expect(screen.queryByRole('combobox')).toBeNull()
  fireEvent.click(button('Practice this passage'))
  for (const stage of ['loading', 'asking'] as const) {
    rerender(<TeachPanel {...props} stage={stage} />)
    expect(screen.getByRole('status').textContent).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
  }
  rerender(
    <TeachPanel {...props} stage="error" error="Choose a different passage." />,
  )
  fireEvent.click(button('Retry'))
  expect(props.onRetry).toHaveBeenCalledOnce()
})

it('keeps the answer private until explicit submission and prevents duplicate checks', () => {
  const { props, rerender } = setup({
    stage: 'writing',
    question,
    topic: 'Leadership',
    draft: '   ',
  })
  const answer = screen.getByRole('textbox', { name: 'Your explanation' })
  expect(answer).toBe(document.activeElement)
  expect(answer.getAttribute('maxlength')).toBe('3000')
  expect(screen.getByText('Leadership')).toBeTruthy()
  fireEvent.click(button('Check my explanation'))
  expect(props.onCheck).not.toHaveBeenCalled()
  fireEvent.change(answer, { target: { value: 'Heartbeats' } })
  expect(props.onDraft).toHaveBeenCalledWith('Heartbeats')
  expect(props.onCheck).not.toHaveBeenCalled()
  rerender(<TeachPanel {...props} draft="Heartbeats" />)
  fireEvent.click(button('Review passage'))
  expect(props.onReview).toHaveBeenCalledOnce()
  fireEvent.click(button('Check my explanation'))
  expect(props.onCheck).toHaveBeenCalledOnce()
  rerender(<TeachPanel {...props} stage="checking" draft="Heartbeats" />)
  expect(screen.getByRole('status').textContent).toMatch(/Checking/)
  expect(
    screen.queryByRole('button', { name: 'Check my explanation' }),
  ).toBeNull()
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).readOnly).toBe(
    true,
  )
  rerender(
    <TeachPanel {...props} stage="error" error="Offline" draft="Heartbeats" />,
  )
  expect(screen.getByRole('alert').textContent).toContain('Offline')
  expect(screen.getByDisplayValue('Heartbeats')).toBeTruthy()
  fireEvent.click(button('Retry'))
  expect(props.onRetry).toHaveBeenCalledOnce()
})

it('pairs exact answer spans and book quotes, distinguishes omissions and uncertainty, and permits revision', () => {
  const { props, rerender } = setup({
    stage: 'feedback',
    question,
    draft: 'Heartbeats. I win instantly.',
    feedback: [
      {
        category: 'supported',
        feedback: 'Right signal.',
        answerSpan: 'Heartbeats',
        citation: { quote: 'a heartbeat' },
      },
      {
        category: 'contradicted',
        feedback: 'An election comes first.',
        answerSpan: 'I win instantly.',
        citation: { quote: 'starts an election' },
      },
      {
        category: 'missing',
        feedback: 'Consider the timeout.',
        answerSpan: null,
        citation: { quote: 'the timeout' },
      },
      {
        category: 'unclear',
        feedback: 'Who wins?',
        answerSpan: null,
        citation: { quote: 'votes' },
      },
      {
        category: 'unverified',
        feedback: 'No duration is given.',
        answerSpan: null,
        citation: { quote: 'waits' },
      },
    ],
  })
  for (const name of [
    'What you got right',
    'Revisit',
    'One idea to add',
    'A question for you',
    "I couldn't verify that here",
  ]) {
    expect(screen.getByRole('heading', { name })).toBeTruthy()
  }
  expect(screen.getByText('I win instantly.')).toBeTruthy()
  expect(screen.getByText('starts an election')).toBeTruthy()
  expect(screen.getAllByText('You wrote')).toHaveLength(2)
  fireEvent.click(button('Open source 2'))
  expect(props.onCitation).toHaveBeenCalledWith(1)
  fireEvent.click(button('Try again'))
  expect(props.onRevise).toHaveBeenCalledOnce()
  rerender(<TeachPanel {...props} stage="writing" />)
  expect(screen.getByDisplayValue(props.draft)).toBe(document.activeElement)
  expect(screen.getByText(question)).toBeTruthy()
  expect(screen.queryByText('starts an election')).toBeNull()
  fireEvent.click(button('Done'))
  expect(props.onDone).toHaveBeenCalledOnce()
})

function mockSpeech(availability = 'available', supportsLocal = true) {
  class Recognition {
    static available = vi.fn().mockResolvedValue(availability)
    lang = ''
    continuous = false
    start = vi.fn(() => {
      started.push(this)
    })
    stop = vi.fn(() => this.onend())
    abort = vi.fn()
    onresult = (_event: unknown) => {}
    onend = () => {}
    onerror = (_event: unknown) => {}
  }
  const started: Recognition[] = []
  if (supportsLocal)
    Object.assign(Recognition.prototype, { processLocally: false })
  vi.stubGlobal('SpeechRecognition', Recognition)
  return { Recognition, current: () => started.at(-1) }
}

const dictation = () => screen.findByRole('button', { name: 'Dictate' })
const transcript = (text: string) => ({
  resultIndex: 0,
  results: [{ isFinal: true, 0: { transcript: text } }],
})

it('requires local recognition and an installed language, with no server fallback', async () => {
  for (const [available, local] of [
    ['available', false],
    ['downloadable', true],
  ] as const) {
    const { current } = mockSpeech(available, local)
    const { unmount } = setup({ stage: 'writing', question })
    expect(
      await screen.findByText(/type or use.*keyboard dictation/i),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Dictate' })).toBeNull()
    expect(current()).toBeUndefined()
    unmount()
  }
})

it('dictates only on request, requires Stop before checking and leaves the transcript editable', async () => {
  const { Recognition, current } = mockSpeech()
  const { props, rerender } = setup({
    stage: 'writing',
    question,
    draft: 'Leader sends',
  })
  const start = await dictation()
  expect(Recognition.available).toHaveBeenCalledWith(
    expect.objectContaining({
      processLocally: true,
      langs: [navigator.language],
    }),
  )
  expect(current()).toBeUndefined()
  fireEvent.click(start)
  const mic = current()!
  expect(mic).toMatchObject({ processLocally: true, lang: navigator.language })
  expect(screen.getByText(/Listening/)).toBeTruthy()
  fireEvent.click(button('Check my explanation'))
  expect(props.onCheck).not.toHaveBeenCalled()
  act(() => mic.onresult(transcript('heartbeats.')))
  expect(props.onDraft).toHaveBeenCalledWith('Leader sends heartbeats.')
  rerender(<TeachPanel {...props} draft="Leader sends heartbeats." />)
  fireEvent.click(button('Stop'))
  expect(mic.stop).toHaveBeenCalledOnce()
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'A leader sends heartbeats.' },
  })
  expect(props.onDraft).toHaveBeenLastCalledWith('A leader sends heartbeats.')
  expect(props.onCheck).not.toHaveBeenCalled()
})

it('offers typing after microphone denial and never sends a request', async () => {
  const { current } = mockSpeech()
  const { props } = setup({ stage: 'writing', question, draft: 'My answer' })
  fireEvent.click(await dictation())
  act(() => current()!.onerror({ error: 'not-allowed' }))
  expect(screen.getByText(/type or use.*keyboard dictation/i)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
  expect(screen.getByDisplayValue(props.draft)).toBeTruthy()
  expect(props.onCheck).not.toHaveBeenCalled()
})

it('aborts on navigation, backgrounding or close, ignoring delayed speech', async () => {
  const { current } = mockSpeech()
  const { props, rerender, unmount } = setup({ stage: 'writing', question })
  for (const reason of ['navigation', 'tab', 'close']) {
    fireEvent.click(await dictation())
    const mic = current()!
    const late = mic.onresult
    if (reason === 'navigation')
      rerender(<TeachPanel {...props} navigationKey="next" />)
    if (reason === 'tab') {
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
      fireEvent(document, new Event('visibilitychange'))
      hidden.mockRestore()
    }
    if (reason === 'close') unmount()
    expect(mic.abort).toHaveBeenCalledOnce()
    act(() => late(transcript('Too late')))
    expect(props.onDraft).not.toHaveBeenCalled()
    expect(props.onCheck).not.toHaveBeenCalled()
  }
})

it('skips the crashing availability probe in Chromium headless shell even with a desktop user agent', async () => {
  const { Recognition } = mockSpeech()
  vi.stubGlobal('navigator', {
    language: 'en-US',
    userAgent: 'Chrome/153',
    userAgentData: { brands: [{ brand: 'HeadlessChrome', version: '153' }] },
  })
  setup({ stage: 'writing', question })
  expect(
    await screen.findByText(/type or use.*keyboard dictation/i),
  ).toBeTruthy()
  expect(Recognition.available).not.toHaveBeenCalled()
})
