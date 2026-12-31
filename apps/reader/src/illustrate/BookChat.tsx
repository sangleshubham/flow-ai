import React, { useEffect, useRef, useState } from 'react'
import {
  FiArrowUp,
  FiArrowUpRight,
  FiBookOpen,
  FiSquare,
  FiTrash2,
} from 'react-icons/fi'

import { reader } from '../models'

import { useReadingMemory } from './readingMemory'
import { askBook, showChatCitation } from './runtime'

type Answer = Awaited<ReturnType<typeof askBook>>
type Turn = { question: string; answer: Answer }
export type Conversations = Map<string, Turn[]>

interface Props {
  bookId: string
  title: string
  conversations: Conversations
  ready: boolean
  progress: string
  failure: string
  retry(): void
}

/** Mounted for the focused book only. Only completed turns survive switching views. */
export function BookChat({
  bookId,
  title,
  conversations,
  ready,
  progress,
  failure,
  retry,
}: Props) {
  const memory = useReadingMemory(reader.focusedBookTab)
  const [turns, setTurns] = useState<Turn[]>(
    () => conversations.get(bookId) ?? [],
  )
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const request = useRef<AbortController | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)

  useEffect(() => {
    input.current?.focus()
    return () => request.current?.abort()
  }, [])
  useEffect(() => {
    const node = log.current
    if (node) node.scrollTop = node.scrollHeight
  }, [turns, pending, error])

  const stop = () => {
    request.current?.abort()
    request.current = null
    setDraft(pending)
    setPending('')
    input.current?.focus()
  }
  const clear = () => {
    stop()
    conversations.delete(bookId)
    setTurns([])
    setDraft('')
    setError('')
  }
  const send = async () => {
    const question = draft.trim()
    if (!ready || !question || request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(question)
    setDraft('')
    setError('')
    const history = turns
      .filter((turn) => turn.answer.length)
      .slice(-4)
      .map((turn) => ({
        question: turn.question,
        answer: turn.answer.map((part) => part.text).join(' '),
      }))
    try {
      const answer = await askBook(question, history, controller.signal)
      if (controller.signal.aborted) return
      const next = [...turns, { question, answer }]
      conversations.set(bookId, next)
      setTurns(next)
    } catch (cause) {
      if (controller.signal.aborted) return
      setDraft(question)
      setError(
        cause instanceof Error
          ? cause.message
          : 'Couldn’t answer this question. Try again.',
      )
    } finally {
      if (request.current === controller) {
        request.current = null
        setPending('')
      }
    }
  }

  const openSource = async (source: Answer[number]['citations'][number]) => {
    setError('')
    try {
      await showChatCitation(source)
      // In the narrow layout the panel covers the book. Keep the bridge and highlight alive.
      if (window.matchMedia?.('(max-width: 780px)').matches) setReading(true)
    } catch {
      setError('Couldn’t open this passage. Try selecting the source again.')
    }
  }

  return (
    <div className="book-chat" data-reading-source={reading || undefined}>
      {reading && (
        <button className="chat-return" onClick={() => setReading(false)}>
          Back to chat
        </button>
      )}
      <div className="chat-book">
        <FiBookOpen aria-hidden="true" />
        <span title={title}>{title}</span>
        {(!!turns.length || pending || error) && (
          <button onClick={clear} aria-label="Clear chat" title="Clear chat">
            <FiTrash2 />
          </button>
        )}
      </div>
      <div
        className="chat-log"
        role="log"
        aria-label="Book conversation"
        ref={log}
      >
        {!turns.length && !pending && (
          <div className="chat-intro">
            <h2>Ask about this book</h2>
            <p>
              Search all chapters, including those ahead. Select a quote in the
              answer to read it in context.
            </p>
          </div>
        )}
        {turns.map(({ question, answer }, i) => {
          let number = 0
          return (
            <article key={i}>
              <p className="chat-question">{question}</p>
              {!answer.length && (
                <p>I couldn’t find a supporting passage in this book.</p>
              )}
              {answer.map((part, j) => (
                <div key={j} className="chat-part">
                  <p>{part.text}</p>
                  {part.citations.map((source) => {
                    const n = ++number
                    return (
                      <button
                        key={n}
                        className="chat-source"
                        aria-label={`Source ${n}. ${source.title}. ${source.quote}`}
                        onClick={() => void openSource(source)}
                      >
                        <span>
                          <b>{n}</b> {source.title}
                          <FiArrowUpRight aria-hidden="true" />
                        </span>
                        <q>{source.quote}</q>
                      </button>
                    )
                  })}
                </div>
              ))}
              {memory?.canSaveQuestion && (
                <SaveQuestion
                  key={memory.revision}
                  save={() => memory.saveQuestion(question)}
                />
              )}
            </article>
          )
        })}
        {pending && (
          <article>
            <p className="chat-question">{pending}</p>
            <p role="status">Checking the book…</p>
          </article>
        )}
      </div>
      {!ready &&
        (failure ? (
          <p className="chat-notice" role="alert">
            {failure} <button onClick={retry}>Retry</button>
          </p>
        ) : (
          <p className="chat-notice" role="status">
            {progress || 'Preparing the book…'}
          </p>
        ))}
      {error && (
        <p className="chat-notice" role="alert">
          {error}
        </p>
      )}
      <form
        className="chat-composer"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <textarea
          ref={input}
          rows={2}
          maxLength={1000}
          aria-label="Question about this book"
          placeholder={turns.length ? 'Ask a follow-up…' : 'Ask a question…'}
          value={draft}
          readOnly={!!pending}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault()
              void send()
            }
          }}
        />
        {pending ? (
          <button
            key="stop"
            type="button"
            onClick={stop}
            aria-label="Stop answer"
            title="Stop answer"
          >
            <FiSquare />
          </button>
        ) : (
          <button
            key="send"
            type="submit"
            disabled={!ready || !draft.trim()}
            aria-label="Send question"
            title="Send question"
          >
            <FiArrowUp />
          </button>
        )}
      </form>
    </div>
  )
}

function SaveQuestion({ save }: { save(): Promise<boolean> }) {
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle',
  )
  return (
    <div className="recap-save">
      {status === 'saved' ? (
        <span role="status">Question saved for recap.</span>
      ) : (
        <>
          <button
            className="recap-link"
            disabled={status === 'saving'}
            onClick={async () => {
              setStatus('saving')
              setStatus((await save()) ? 'saved' : 'error')
            }}
          >
            Save question for recap
          </button>
          <p>
            Keep up to three questions in this browser for your account. Answers
            stay out of reading memory.
          </p>
          {status === 'error' && (
            <p role="alert">Couldn’t save this question.</p>
          )}
        </>
      )}
    </div>
  )
}
