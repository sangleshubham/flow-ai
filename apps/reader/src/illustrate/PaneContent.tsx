import type { SectionNode, VisualRecord } from '@illus/core'
import React from 'react'
import type { ReactNode } from 'react'
import {
  FiBookOpen,
  FiMessageCircle,
  FiX,
  FiMousePointer,
  FiChevronDown,
  FiInfo,
} from 'react-icons/fi'
import { RiMagicLine, RiPushpinLine, RiPushpinFill } from 'react-icons/ri'

import { BookRunPanel, BookRunBadge } from './BookRunPanel'
import type { BookRunCommands } from './BookRunPanel'
import {
  catchUpText,
  dwellSecondsLeft,
  PLANNING_TEXT,
  stageLabel,
} from './state'
import type { PaneState } from './state'

export { bookRunText } from './book-run-view'

export interface PaneCommands extends BookRunCommands {
  close(): void
  pin(): void
  approve(): void
  retry(): void
  force(): void
  report(): void
  previous(): void
  selection(): void
  select(id: string): void
  /** Skip the dwell and illustrate the open section now. */
  now(): void
}
export interface PaneContentProps {
  state: PaneState
  commands: PaneCommands
  sections?: readonly SectionNode[]
  chat?: { active: boolean; select(open: boolean): void; content: ReactNode }
  renderVisual(
    record: VisualRecord,
    controls: { expanded: boolean; onExpand(): void },
  ): ReactNode
}

function visualState(s: PaneState) {
  // A stored record wins; a preview (ADR 0054) fills in while its item finishes.
  const record =
    s.records.find((r) => r.planItemId === s.selectedItem) ??
    s.previews[s.selectedItem] ??
    s.records[0] ??
    Object.values(s.previews)[0]
  const previewing = !!record && !s.records.includes(record)
  const caption = s.items.find(
    (i) => i.planItemId === record?.planItemId,
  )?.caption
  const blocked = s.status === 'plan-limit' || s.status === 'signin-required'
  const showVisual =
    (s.status === 'ready' || s.status === 'offline' || blocked) && !!record
  // The player already displays narration. Keep the live region available to screen readers.
  const alreadyVisible = showVisual
    ? record?.animation?.steps.some((step) => step.narration === s.announcement)
    : s.announcement === s.reason || s.announcement === s.message
  return { record, previewing, caption, blocked, showVisual, alreadyVisible }
}

/** Presentational state table; runtime effects stay outside component tests and SSR. */
export function PaneContent({
  state: s,
  commands: c,
  sections,
  chat,
  renderVisual,
}: PaneContentProps) {
  const { record, previewing, caption, blocked, showVisual, alreadyVisible } =
    visualState(s)
  const path = s.section?.headingPath ?? []
  const hasBook = !!s.bookId && s.preferences.flags.wholeBook
  const [bookView, setBookView] = React.useState(s.bookRun.status === 'confirm')
  React.useEffect(() => {
    if (s.bookRun.status === 'confirm') setBookView(true)
  }, [s.bookRun.status])
  const asking = chat?.active === true
  const whole = hasBook && bookView && !asking
  // A redraw replaces the cache key and unmounts RecordView while it runs. Keep the
  // dialog on the section instead so the busy state and replacement share one surface.
  const [expanded, setExpanded] = React.useState(false)
  const panel = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    setExpanded(false)
  }, [s.section?.sectionId, whole, asking])
  React.useEffect(() => {
    if (!expanded) return
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      setExpanded(false)
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [expanded])
  React.useEffect(() => {
    if (expanded && !panel.current?.contains(document.activeElement))
      panel.current?.focus({ preventScroll: true })
  }, [expanded, showVisual, record?.cacheKey])

  const Pin = s.pinned ? RiPushpinFill : RiPushpinLine
  const pinLabel = s.pinned ? 'Unpin visual' : 'Pin visual'
  return (
    <section
      className="illus-pane"
      aria-label="Illustrate"
      style={s.practicing ? { display: 'none' } : undefined}
      data-state={s.status}
    >
      <header className="illus-pane-header">
        <div className="illus-switch" role="group" aria-label="Reader views">
          <button
            aria-pressed={!whole && !asking}
            onClick={() => {
              chat?.select(false)
              setBookView(false)
            }}
          >
            <RiMagicLine /> Illustration
          </button>
          {hasBook && (
            <button
              aria-label="Whole book"
              aria-pressed={whole}
              onClick={() => {
                chat?.select(false)
                setBookView(true)
              }}
            >
              <FiBookOpen /> Whole book <BookRunBadge bookRun={s.bookRun} />
            </button>
          )}
          {chat && (
            <button
              aria-pressed={chat.active}
              onClick={() => chat.select(true)}
            >
              <FiMessageCircle /> Ask book
            </button>
          )}
        </div>
        {!whole && !asking && (
          <button
            onClick={c.pin}
            aria-label={pinLabel}
            title={pinLabel}
            aria-pressed={s.pinned}
          >
            <Pin />
          </button>
        )}
        <button
          onClick={c.close}
          aria-label={asking ? 'Close chat' : 'Close Illustrate'}
          title={asking ? 'Close chat' : 'Close Illustrate (Alt+I)'}
        >
          <FiX />
        </button>
      </header>
      {asking ? (
        chat.content
      ) : whole ? (
        <BookRunPanel
          state={s}
          defaultExpanded
          commands={{
            ...c,
            goToSection(id) {
              setBookView(false)
              c.goToSection(id)
            },
          }}
          sections={sections}
        />
      ) : (
        <>
          <h2 title={path.join(' / ') || undefined}>
            {path.at(-1) || 'Your reading companion'}
          </h2>
          {!showVisual && (
            <div className="illus-meta">
              <span>{s.progress || 'Open a book to begin'}</span>
              {s.usage && (
                <span title="Local request caps">
                  {s.usage.used5h} requests in 5 h · {s.usage.usedDay} today
                </span>
              )}
            </div>
          )}
          {expanded && (
            <div
              className="illus-backdrop"
              aria-hidden="true"
              onClick={() => setExpanded(false)}
            />
          )}
          <div
            ref={panel}
            data-expanded={expanded || undefined}
            role={expanded ? 'dialog' : undefined}
            aria-modal={expanded || undefined}
            aria-label={expanded ? path.at(-1) ?? 'Illustration' : undefined}
            tabIndex={expanded ? -1 : undefined}
            className={`illus-pane-body${
              showVisual ? ' illus-pane-body-visual' : ''
            }`}
          >
            {expanded && !showVisual && (
              <button
                type="button"
                className="illus-close-large"
                aria-label="Close large view"
                onClick={() => setExpanded(false)}
              >
                <FiX />
              </button>
            )}
            {!showVisual && (
              <div className="illus-motif" aria-hidden="true">
                <svg viewBox="0 0 180 92" fill="none">
                  <path
                    d="M42 26H88V67H141M88 26H141"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeDasharray="4 4"
                  />
                  <rect
                    x="11"
                    y="7"
                    width="43"
                    height="38"
                    rx="10"
                    fill="#ffc296"
                    stroke="#bb5024"
                    strokeWidth="1.5"
                  />
                  <circle
                    cx="144"
                    cy="25"
                    r="18"
                    fill="#bad9fc"
                    stroke="#5175a9"
                    strokeWidth="1.5"
                  />
                  <rect
                    x="120"
                    y="55"
                    width="48"
                    height="26"
                    rx="13"
                    fill="#abdfcc"
                    stroke="#337c67"
                    strokeWidth="1.5"
                  />
                  <circle cx="88" cy="26" r="4" fill="currentColor" />
                </svg>
              </div>
            )}
            {s.status === 'idle' && (
              <div className="illus-state">
                <h3>See what you’re reading</h3>
                <p>
                  Open a book and navigate to a section. Diagrams link directly
                  to their supporting passages.
                </p>
              </div>
            )}
            {s.status === 'indexing-required' && (
              <div className="illus-state">
                <h3>
                  {s.estimate ? 'Understand this book' : 'Indexing this book…'}
                </h3>
                <p>
                  {s.estimate
                    ? `Concept indexing is estimated to use ${
                        s.estimate.requests
                      } index requests and ${s.estimate.tokens.toLocaleString()} input tokens. Summary and glossary calls add a few more requests.`
                    : 'Preparing section boundaries and passages on this device.'}
                </p>
                {s.estimate && (
                  <button onClick={c.approve}>
                    Start indexing and illustrate
                  </button>
                )}
              </div>
            )}
            {s.status === 'waiting' && (
              <div className="illus-state illus-waiting">
                <h3>Stay on this section to illustrate it</h3>
                <p>
                  <Countdown until={s.dwellUntil} /> Moving on cancels it, so
                  sections you skim past cost nothing.
                </p>
                <button onClick={c.now}>Illustrate now</button>
              </div>
            )}
            {s.status === 'planning' && (
              <div className="illus-state" aria-busy="true">
                <p>{PLANNING_TEXT}</p>
                <div className="illus-skeleton" />
              </div>
            )}
            {s.status === 'generating' && (
              <div aria-busy="true">
                {s.items.map((i) => (
                  <div className="illus-state" key={i.planItemId}>
                    <h3>{i.intent}</h3>
                    {i.planItemId in s.catchingUp && (
                      <p className="illus-catch-up">
                        {catchUpText(s.catchingUp[i.planItemId]!)}
                      </p>
                    )}
                    <div className="illus-skeleton" />
                    <p className="illus-stage" aria-live="polite">
                      {stageLabel(s.stages[i.planItemId])}
                    </p>
                  </div>
                ))}
              </div>
            )}
            {s.status === 'no-visual' && (
              <div className="illus-state">
                <h3>No diagram needed</h3>
                <p>{s.reason}</p>
                <button onClick={c.force}>Illustrate anyway</button>
                {s.previousSectionId && (
                  <button onClick={c.previous}>
                    Previous section’s visual
                  </button>
                )}
              </div>
            )}
            {s.status === 'error' && (
              <div className="illus-state" role="alert">
                <h3>Couldn’t finish this illustration</h3>
                <p>{s.message}</p>
                <button onClick={c.retry}>Retry</button>
                <button onClick={c.report}>Report</button>
              </div>
            )}
            {blocked && (
              <div className="illus-state" role="alert">
                <h3>
                  {s.status === 'plan-limit'
                    ? 'Plan requests are paused'
                    : s.signinConfigured
                    ? 'Connect your ChatGPT account'
                    : 'ChatGPT sign-in is not configured'}
                </h3>
                <p>
                  {s.status === 'signin-required' && !s.signinConfigured
                    ? 'This server has no ChatGPT sign-in set up, so new illustrations cannot be generated. Your cached illustrations remain available.'
                    : s.message ||
                      'Your cached illustrations remain available.'}
                </p>
                {s.status === 'plan-limit' && s.usage?.pausedUntil && (
                  <p>
                    Local pause until{' '}
                    {new Date(s.usage.pausedUntil).toLocaleString()}. This is
                    not a confirmed ChatGPT reset time.
                  </p>
                )}
                {s.status === 'plan-limit' && (
                  <p>
                    Retry checks your access again if your allowance has
                    recovered.
                  </p>
                )}
                {s.status === 'plan-limit' ? (
                  <a
                    href="https://chatgpt.com/#settings"
                    target="_blank"
                    rel="noreferrer"
                  >
                    ChatGPT Settings › Usage
                  </a>
                ) : (
                  s.signinConfigured && (
                    <a className="illus-button" href="/auth/chatgpt/start">
                      Continue with ChatGPT
                    </a>
                  )
                )}
                <button onClick={c.retry}>Retry</button>
              </div>
            )}
            {s.status === 'offline' && (
              <div className="illus-state" role="status">
                <h3>You’re offline</h3>
                <p>
                  {record
                    ? 'Showing an illustration saved on this device.'
                    : 'There is no saved illustration for this section. Reconnect to generate one.'}
                </p>
              </div>
            )}
            {showVisual && record && (
              <>
                {s.items.length > 1 && (
                  <div
                    className="illus-tabs"
                    role="tablist"
                    aria-label="Illustrations"
                  >
                    {s.items.map((i, index) => (
                      <button
                        role="tab"
                        id={`illus-tab-${index}`}
                        aria-controls="illus-visual"
                        aria-selected={i.planItemId === s.selectedItem}
                        tabIndex={i.planItemId === s.selectedItem ? 0 : -1}
                        key={i.planItemId}
                        title={i.intent}
                        onClick={() => c.select(i.planItemId)}
                        onKeyDown={(e) => {
                          const next =
                            e.key === 'ArrowRight'
                              ? (index + 1) % s.items.length
                              : e.key === 'ArrowLeft'
                              ? (index + s.items.length - 1) % s.items.length
                              : e.key === 'Home'
                              ? 0
                              : e.key === 'End'
                              ? s.items.length - 1
                              : -1
                          if (next >= 0) {
                            e.preventDefault()
                            c.select(s.items[next]!.planItemId)
                            ;(
                              e.currentTarget.parentElement?.children[
                                next
                              ] as HTMLElement
                            )?.focus()
                          }
                        }}
                      >
                        {i.intent}
                      </button>
                    ))}
                  </div>
                )}
                <div
                  id="illus-visual"
                  className="illus-visual-panel"
                  role={s.items.length > 1 ? 'tabpanel' : 'group'}
                  aria-label={
                    s.items.find((i) => i.planItemId === record.planItemId)
                      ?.intent ?? 'Illustration'
                  }
                >
                  {previewing ? (
                    <p className="illus-stage" aria-live="polite">
                      {stageLabel(s.stages[record.planItemId]) ?? 'Finishing…'}
                    </p>
                  ) : (
                    <QualityWarning record={record} />
                  )}
                  {renderVisual(record, {
                    expanded,
                    onExpand: () => setExpanded((open) => !open),
                  })}
                </div>
                {(caption || s.overview) && (
                  <details className="illus-about">
                    <summary>
                      <FiInfo />
                      About this diagram
                      <FiChevronDown />
                    </summary>
                    {caption && <p className="illus-caption">{caption}</p>}
                    {s.overview && (
                      <p className="illus-overview">{s.overview}</p>
                    )}
                  </details>
                )}
                {s.message && !blocked && <p role="status">{s.message}</p>}
              </>
            )}
            {s.selection?.blockIds.length ? (
              <button onClick={c.selection}>Illustrate selection</button>
            ) : null}
          </div>
          <div
            className={alreadyVisible ? 'illus-sr' : 'illus-live'}
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {showVisual && s.announcement.endsWith(' ready.') ? (
              <>
                <span className="illus-sr">{s.announcement}</span>
                <span className="illus-guide">
                  <FiMousePointer /> Select a diagram element to find its
                  passage in the book.
                </span>
              </>
            ) : (
              s.announcement
            )}
          </div>
        </>
      )}
    </section>
  )
}

/** Seconds until the dwell ends, ticking each second. */
function Countdown({ until }: { until: number }) {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [until])
  const left = dwellSecondsLeft(until, now)
  return (
    <span className="illus-countdown" aria-live="off">
      {left > 0 ? `Starting in ${left} s.` : 'Starting…'}
    </span>
  )
}

/**
 * §16 L4/L5 (ADR 0043): render-check findings are warnings and a failing critic report stays on the
 * record; flag either with the warning badge, never hide the visual.
 */
export function QualityWarning({ record }: { record: VisualRecord }) {
  const failed = record.critic?.pass === false
  const notes = [
    ...(failed ? record.critic!.issues.map((i) => i.note) : []),
    ...record.validation.issues
      .filter((i) => i.layer === 'render')
      .map((i) => i.message),
  ]
  if (!failed && !notes.length) return null
  return (
    <details className="illus-quality-warning" data-testid="quality-warning">
      <summary>
        <span className="illus-warning-badge" role="img" aria-label="Warning">
          !
        </span>{' '}
        {failed
          ? 'Quality review flagged this visual'
          : 'Layout checks found issues'}
      </summary>
      {notes.length > 0 && (
        <ul>
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </details>
  )
}
