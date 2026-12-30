import { useLayoutEffect, useRef, useState } from 'react'
import FocusLock from 'react-focus-lock'
import {
  FiArrowRight,
  FiArrowUpRight,
  FiBookOpen,
  FiEdit3,
  FiRefreshCw,
  FiMic,
  FiSquare,
} from 'react-icons/fi'

import styles from './TeachPanel.module.css'
import { useLocalDictation } from './useLocalDictation'

const answerLimit = 3000

const headings = {
  supported: 'What you got right',
  contradicted: 'Revisit',
  missing: 'One idea to add',
  unclear: 'A question for you',
  unverified: "I couldn't verify that here",
}

export interface TeachItem {
  category: keyof typeof headings
  feedback: string
  answerSpan: string | null
  citation: { quote: string }
}

export interface TeachPanelProps {
  stage:
    | 'loading'
    | 'choose'
    | 'asking'
    | 'writing'
    | 'checking'
    | 'feedback'
    | 'error'
  sections: readonly { id: string; title: string }[]
  sectionId: string
  selection?: string
  question?: string
  topic?: string
  draft: string
  error?: string
  feedback?: readonly TeachItem[]
  navigationKey: string
  onChoose: (id: string) => void
  onStart: () => void
  onDraft: (text: string) => void
  onCheck: () => void
  onRetry: () => void
  onRevise: () => void
  onReview: () => void
  onCitation: (index: number) => void
  onDone: () => void
}

const status = {
  loading: 'Finding your section…',
  choose: '',
  asking: 'Preparing a question…',
  writing: '',
  checking: 'Checking your explanation against the book…',
  feedback: 'Feedback is ready.',
  error: '',
}

function ChooseScope({
  sections,
  sectionId,
  onChoose,
  selection,
  onStart,
}: TeachPanelProps) {
  return (
    <>
      <h3 className={styles.question}>Explain it in your own words</h3>
      <p>
        Try one question from memory. Then compare your explanation with the
        book.
      </p>
      {selection ? (
        <blockquote className={styles.passage}>{selection}</blockquote>
      ) : (
        sections.length > 1 && (
          <label className={styles.field}>
            Section to practice
            <select
              value={sectionId}
              onChange={(event) => onChoose(event.target.value)}
            >
              {sections.map(({ id, title }) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
          </label>
        )
      )}
      <button
        className={styles.primary}
        onClick={onStart}
        disabled={!sectionId}
      >
        {selection ? 'Practice this passage' : 'Practice this whole section'}{' '}
        <FiArrowRight aria-hidden />
      </button>
    </>
  )
}

function Answer({
  stage,
  draft,
  onDraft,
  onCheck,
  onReview,
  onRetry,
}: TeachPanelProps) {
  const voice = useLocalDictation(draft, onDraft, answerLimit)
  const listening = voice.state === 'listening' || voice.state === 'stopping'
  const checking = stage === 'checking'
  const retry = stage === 'error'
  return (
    <>
      <label htmlFor="teach-answer" className={styles.label}>
        Your explanation
      </label>
      <textarea
        id="teach-answer"
        aria-describedby="teach-question teach-length"
        value={draft}
        readOnly={checking}
        maxLength={answerLimit}
        autoComplete="off"
        rows={6}
        placeholder="Imagine explaining this to a friend…"
        onChange={(event) => onDraft(event.target.value)}
      />
      <div className={styles.tools}>
        <span id="teach-length">{draft.length} / 3,000 characters</span>
        {!checking && voice.state === 'ready' && (
          <button
            onClick={voice.start}
            disabled={draft.length >= answerLimit}
            title="Dictate on this device"
          >
            <FiMic aria-hidden /> Dictate
          </button>
        )}
        {listening && (
          <button onClick={voice.stop} disabled={voice.state === 'stopping'}>
            <FiSquare aria-hidden fill="currentColor" /> Stop
          </button>
        )}
      </div>
      {!checking && (
        <p aria-live="polite" className={styles.voice}>
          {voice.state === 'listening' && 'Listening on this device…'}
          {voice.state === 'stopping' && 'Finishing dictation…'}
          {voice.state === 'unavailable' &&
            'On-device speech unavailable. Type or use your keyboard dictation.'}
        </p>
      )}
      {!checking && (
        <>
          <button
            className={styles.primary}
            disabled={listening || !draft.trim()}
            onClick={retry ? onRetry : onCheck}
          >
            {retry ? 'Retry' : 'Check my explanation'}{' '}
            <FiArrowRight aria-hidden />
          </button>
          <button className={styles.review} onClick={onReview}>
            <FiBookOpen aria-hidden /> Review passage
          </button>
          <p className={styles.hint}>
            Only checking sends your answer. Done clears this draft.
          </p>
        </>
      )}
    </>
  )
}

function Feedback({ feedback, onCitation, onRevise, draft }: TeachPanelProps) {
  return (
    <>
      <details className={styles.answer}>
        <summary>Your explanation</summary>
        <p>{draft}</p>
      </details>
      {feedback?.map(({ category, feedback, answerSpan, citation }, i) => (
        <article key={i} className={styles.item}>
          <h4>{headings[category]}</h4>
          {answerSpan && (
            <p className={styles.span}>
              <b>You wrote</b> <q>{answerSpan}</q>
            </p>
          )}
          <p>{feedback}</p>
          <button
            className={styles.source}
            onClick={() => onCitation(i)}
            aria-label={`Open source ${i + 1}`}
            aria-describedby={`teach-quote-${i}`}
          >
            <span>
              Open source {i + 1} <FiArrowUpRight aria-hidden />
            </span>
            <q id={`teach-quote-${i}`}>{citation.quote}</q>
          </button>
        </article>
      ))}
      <button className={styles.primary} onClick={onRevise}>
        <FiRefreshCw aria-hidden /> Try again
      </button>
    </>
  )
}

export function TeachPanel(props: TeachPanelProps) {
  const { stage, sections, sectionId, question, topic, error, onDone } = props
  const title = sections.find((section) => section.id === sectionId)?.title
  const body = useRef<HTMLDivElement>(null)
  const [mobile, setMobile] = useState(false)
  useLayoutEffect(() => {
    const query = window.matchMedia?.('(max-width: 780px)')
    if (!query) return
    const update = () => setMobile(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  useLayoutEffect(() => {
    const el = body.current!
    el.scrollTop = 0
    const answer = stage === 'writing' && el.querySelector('textarea')
    ;(answer || el).focus()
  }, [stage])
  return (
    <FocusLock disabled={!mobile} className={styles.lock}>
      <section
        className={`illus-pane ${styles.panel}`}
        role={mobile ? 'dialog' : 'region'}
        aria-label="Teach it back"
        aria-modal={mobile || undefined}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            onDone()
          }
        }}
      >
        <header className={styles.bar}>
          <h2>
            <FiEdit3 aria-hidden /> Teach it back
          </h2>
          <button onClick={onDone} aria-keyshortcuts="Escape">
            Done
          </button>
        </header>
        <div ref={body} tabIndex={-1} className={styles.scroll}>
          <div className={styles.content}>
            {title && <p className={styles.title}>{title}</p>}
            {topic && topic !== title && (
              <p className={styles.topic}>{topic}</p>
            )}
            {question && (
              <h3 id="teach-question" className={styles.question}>
                {question}
              </h3>
            )}
            <p
              role="status"
              className={stage === 'feedback' ? 'sr-only' : styles.status}
            >
              {status[stage]}
            </p>
            {error && (
              <p role="alert" className={styles.error}>
                {error}
              </p>
            )}
            {stage === 'choose' && <ChooseScope {...props} />}
            {stage === 'error' && !question && (
              <button className={styles.primary} onClick={props.onRetry}>
                Retry
              </button>
            )}
            {question && stage !== 'feedback' && (
              <Answer key={props.navigationKey} {...props} />
            )}
            {stage === 'feedback' && <Feedback {...props} />}
          </div>
        </div>
      </section>
    </FocusLock>
  )
}
