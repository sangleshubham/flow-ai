import React, { useEffect, useRef, useState } from 'react'
import { FiBookmark, FiX } from 'react-icons/fi'
import { useSnapshot } from 'valtio'

import { useReaderSnapshot } from '../models'
import type { BookTab } from '../models'

import { excerptTail, useReadingMemory } from './readingMemory'
import {
  clearRecapMarker,
  generateRecap,
  recapPreview,
  resumeRecap,
  visitRecapSource,
} from './recapRuntime'
import type { RecapCitation, RecapResult } from './recapRuntime'

type Memory = NonNullable<ReturnType<typeof useReadingMemory>>

export function CatchMeUp({ tab }: { tab: BookTab }) {
  const memory = useReadingMemory(tab)
  const focused = useReaderSnapshot().focusedBookTab?.id === tab.id
  if (!memory || !focused) return null
  // Discard every result and abort outstanding work when the boundary changes.
  return (
    <Recap
      key={[memory.edition, memory.revision, memory.cutoff].join(':')}
      tab={tab}
      memory={memory}
    />
  )
}

function Recap({ tab, memory }: { tab: BookTab; memory: Memory }) {
  const { recapOpen, sections } = useSnapshot(tab)
  const [answer, setAnswer] = useState<RecapResult>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [atSource, setAtSource] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [hint, setHint] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const request = useRef<AbortController>()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const { hideQuestions } = memory
  useEffect(
    () => () => {
      request.current?.abort()
      clearRecapMarker(tab)
      hideQuestions()
    },
    [tab, hideQuestions],
  )
  useEffect(() => {
    if (recapOpen) panel.current?.focus()
  }, [recapOpen])

  function cancel() {
    request.current?.abort()
    request.current = undefined
    setPending(false)
  }

  function close() {
    cancel()
    hideQuestions()
    setConfirm(false)
    setError('')
    tab.recapOpen = false
    trigger.current?.focus()
  }

  async function generate() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    setError('')
    try {
      const result = await generateRecap(tab, memory, controller.signal)
      if (!controller.signal.aborted) setAnswer(result)
    } catch (cause) {
      if (
        !controller.signal.aborted &&
        cause instanceof Error &&
        cause.name !== 'AbortError'
      )
        setError(cause.message)
    } finally {
      if (request.current === controller) cancel()
    }
  }

  async function navigate(source?: RecapCitation) {
    try {
      if (source) await visitRecapSource(tab, source)
      else await resumeRecap(tab, memory)
      setAtSource(!!source)
      close()
    } catch {
      setError('Couldn’t open this passage. Try marking your place again.')
    }
  }
  const ready = memory.status === 'ready' && !!sections
  const marker = ready && recapOpen ? recapPreview(tab, memory) : null
  let number = 0
  function part(item: RecapResult['points'][number]) {
    return (
      <>
        <span>{item.text}</span>
        {item.citations.map((source) => {
          const n = ++number
          return (
            <button
              key={n}
              className="recap-cite"
              title={source.quote}
              aria-label={'Source ' + n + '. ' + source.quote}
              onClick={() => void navigate(source)}
            >
              {n}
            </button>
          )
        })}
      </>
    )
  }
  return (
    <div className="recap">
      {atSource && (
        <button className="recap-link" onClick={() => void navigate()}>
          Back to my place
        </button>
      )}
      <button
        ref={trigger}
        aria-label="Catch me up"
        title="Catch me up"
        className="recap-link"
        aria-expanded={recapOpen}
        onClick={() => {
          if (recapOpen) close()
          else {
            setHint(false)
            setDismissed(true)
            tab.recapOpen = true
          }
        }}
      >
        <FiBookmark aria-hidden="true" /> <span>Catch me up</span>
      </button>
      {!recapOpen &&
        (hint ||
          (!dismissed && (memory.canUndo || memory.message)) ||
          error) && (
          <div className="recap-toast" role="status">
            <span>
              {error ||
                memory.message ||
                (hint
                  ? 'Select the passage you finished and choose “Read up to here”.'
                  : 'Marked at “…' + memory.preview + '”')}
            </span>
            {!hint && memory.canUndo && (
              <button className="recap-link" onClick={() => void memory.undo()}>
                Undo
              </button>
            )}
            <button
              aria-label="Dismiss"
              onClick={() => {
                setHint(false)
                setDismissed(true)
                setError('')
              }}
            >
              <FiX />
            </button>
          </div>
        )}
      {recapOpen && (
        <section
          className="recap-panel"
          ref={panel}
          tabIndex={-1}
          aria-label="Reading recap"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              close()
            }
          }}
        >
          <header>
            <h2>Catch me up</h2>
            <button aria-label="Close recap" onClick={close}>
              <FiX size={20} />
            </button>
          </header>
          {memory.message && <p role="status">{memory.message}</p>}
          {!ready && memory.status !== 'error' && (
            <p role="status">Finding your place…</p>
          )}
          {ready && (
            <>
              {marker ? (
                <>
                  <p className="recap-mode">
                    {memory.mode === 'manual'
                      ? 'Marked by you'
                      : 'Estimated from page turns'}
                  </p>
                  <h3>{marker.title}</h3>
                  <blockquote>…{excerptTail(marker.text)}</blockquote>
                  <div className="recap-actions">
                    {pending ? (
                      <button className="flow-button" onClick={cancel}>
                        Cancel recap
                      </button>
                    ) : (
                      !answer && (
                        <button
                          className="flow-button"
                          onClick={() => void generate()}
                        >
                          Generate recap
                        </button>
                      )
                    )}
                    <button
                      className="recap-link"
                      onClick={() => void navigate()}
                    >
                      Continue here
                    </button>
                  </div>
                  {pending && (
                    <p role="status">Checking the passages you read…</p>
                  )}
                  {answer && (
                    <div aria-live="polite">
                      <ul>
                        {answer.points.map((point, i) => (
                          <li key={i}>{part(point)}</li>
                        ))}
                      </ul>
                      {answer.keyIdea && (
                        <>
                          <h3>Key idea</h3>
                          <p>{part(answer.keyIdea)}</p>
                        </>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <p>
                  Keep reading or mark the last passage you finished to get a
                  recap.
                </p>
              )}
              {error && <p role="alert">{error}</p>}
              <div className="recap-actions">
                <button
                  className="recap-link"
                  onClick={() => {
                    close()
                    setHint(true)
                  }}
                >
                  {marker ? 'Adjust stopping point' : 'Set my stopping point'}
                </button>
                {memory.mode === 'manual' && (
                  <button
                    className="recap-link"
                    onClick={() => void memory.automatic()}
                  >
                    Use page turns
                  </button>
                )}
              </div>
              {memory.canSaveQuestion &&
                marker &&
                (memory.showingQuestions ? (
                  <>
                    <button className="recap-link" onClick={hideQuestions}>
                      Hide saved questions
                    </button>
                    {!memory.questions.length && (
                      <p>No saved questions for this passage.</p>
                    )}
                    {memory.questions.map((q) => (
                      <div key={q.id}>
                        <p>{q.text}</p>
                        <button
                          className="recap-link"
                          onClick={() => void memory.deleteQuestion(q.id)}
                        >
                          Delete question
                        </button>
                      </div>
                    ))}
                  </>
                ) : (
                  <button
                    className="recap-link"
                    onClick={() => void memory.showQuestions()}
                  >
                    Show saved questions
                  </button>
                ))}
              {memory.revision > 0 && (
                <footer>
                  {confirm ? (
                    <>
                      <p>
                        Remove this book’s reading history, mark and saved
                        questions from this browser?
                      </p>
                      <div className="recap-actions">
                        <button
                          className="recap-link"
                          onClick={() => void memory.clear()}
                        >
                          Confirm clear
                        </button>
                        <button onClick={() => setConfirm(false)}>
                          Cancel
                        </button>
                      </div>
                    </>
                  ) : (
                    <button onClick={() => setConfirm(true)}>
                      Clear reading memory
                    </button>
                  )}
                </footer>
              )}
            </>
          )}
        </section>
      )}
    </div>
  )
}
