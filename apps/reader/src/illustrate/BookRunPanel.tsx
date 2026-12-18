import type { SectionNode } from '@illus/core'
import React from 'react'
import {
  FiAlertCircle,
  FiBookOpen,
  FiCheckCircle,
  FiChevronDown,
  FiCircle,
  FiClock,
  FiCrosshair,
  FiLayers,
  FiLoader,
  FiMinusCircle,
  FiPause,
  FiPlay,
  FiRefreshCw,
  FiSearch,
  FiSquare,
} from 'react-icons/fi'

import {
  bookRunBreakdown,
  bookRunEtaMs,
  bookRunPercent,
  bookRunText,
  filterBookRunGroups,
  formatElapsed,
  formatEta,
  groupBookRunSections,
} from './book-run-view'
import type { BookRunFilter, BookRunRow } from './book-run-view'
import type { BookRunState, PaneState } from './state'

export interface BookRunCommands {
  bookConfirm(): void
  bookStart(): void
  bookCancel(): void
  bookPause(): void
  bookResume(): void
  bookRetry(): void
  bookStop(): void
  goToSection(id: string): void
}
const EMPTY_SECTIONS: readonly SectionNode[] = []
const EXPANDED_KEY = 'illus.bookRun.sectionsExpanded'

/** Shared by the pane and Settings; the timer is isolated from the section rows. */
export function BookRunSummary({
  bookRun: b,
  confirmInPane = false,
}: {
  bookRun: BookRunState
  confirmInPane?: boolean
}) {
  const [now, setNow] = React.useState(Date.now)
  const active = [
    'preparing',
    'stopping',
    'understanding',
    'illustrating',
  ].includes(b.status)
  React.useEffect(() => {
    setNow(Date.now())
    if (!active || b.startedAt === null) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active, b.startedAt])
  const countId = React.useId()
  const hasCount = b.total > 0 && b.status !== 'idle'
  // In these states the heading already includes the count. Keep the full units on the progress bar.
  const headingIncludesCount =
    b.status === 'illustrating' || b.status === 'paused'
  const counts = bookRunBreakdown(b)
  const eta = bookRunEtaMs(b)
  return (
    <div className="illus-book-run-summary">
      {confirmInPane && (
        <h3>
          <FiBookOpen aria-hidden />
          Whole-book illustrations
        </h3>
      )}
      <p className="illus-book-run-status" aria-live="polite">
        {confirmInPane && b.status === 'confirm'
          ? 'Confirm the whole-book run in the Illustrate pane.'
          : bookRunText(b)}
      </p>
      {b.message && <p className="illus-book-run-note">{b.message}</p>}
      <BookRunProgress
        bookRun={b}
        countId={hasCount && headingIncludesCount ? countId : undefined}
      />
      {b.total > 0 && (
        <>
          {hasCount && (
            <p
              id={countId}
              className="illus-book-run-count"
              hidden={headingIncludesCount}
            >
              {Math.max(b.finished, b.cachedCount)} of {b.total} sections
            </p>
          )}
          <ul
            className="illus-book-run-breakdown"
            aria-label="Section breakdown"
          >
            <li data-status="done">
              <FiCheckCircle aria-hidden /> {counts.new} new
            </li>
            <li data-status="cached">
              <FiClock aria-hidden /> {counts.cached} cached
            </li>
            <li data-status="no-visual">
              <FiMinusCircle aria-hidden /> {counts.noVisual} no visual
            </li>
            <li data-status="failed">
              <FiAlertCircle aria-hidden /> {counts.failed} failed
            </li>
          </ul>
        </>
      )}
      {(b.startedAt !== null || eta !== null) && (
        <p className="illus-book-run-timing">
          {b.startedAt !== null &&
            `${formatElapsed(now - b.startedAt)} elapsed`}
          {eta !== null && (
            <span>
              {b.startedAt !== null ? ' · ' : ''}
              {formatEta(eta)}
            </span>
          )}
        </p>
      )}
    </div>
  )
}

export function BookRunProgress({
  bookRun: b,
  countId,
}: {
  bookRun: BookRunState
  countId?: string
}) {
  const progress =
    b.status === 'preparing'
      ? b.preparing
      : b.status === 'understanding'
      ? { done: b.indexed?.indexed, total: b.indexed?.total }
      : { done: b.finished || b.cachedCount, total: b.total }
  if (!progress && b.status !== 'preparing') return null
  if (
    !progress?.total &&
    b.status !== 'preparing' &&
    b.status !== 'understanding'
  )
    return null
  const known = progress?.total !== undefined && progress.total >= 0
  return (
    <progress
      aria-describedby={countId}
      aria-label={
        b.status === 'preparing'
          ? 'Preparing the book'
          : b.status === 'understanding'
          ? 'Understanding the book'
          : b.status === 'illustrating'
          ? 'Illustrating the book'
          : 'Sections illustrated'
      }
      {...(known
        ? {
            max: Math.max(1, progress.total!),
            value: Math.min(progress.total!, Math.max(0, progress.done ?? 0)),
          }
        : {})}
    />
  )
}

export function BookRunPanel({
  state: s,
  commands: c,
  sections = EMPTY_SECTIONS,
  defaultExpanded = false,
  confirmInPane = false,
  openPane,
}: {
  state: PaneState
  commands: BookRunCommands
  sections?: readonly SectionNode[]
  defaultExpanded?: boolean
  confirmInPane?: boolean
  openPane?: () => void
}) {
  const b = s.bookRun
  const online = useOnline()
  const working =
    b.status === 'understanding' ||
    b.status === 'illustrating' ||
    b.status === 'stopping'
  const paused = b.status === 'paused' || b.status === 'paused-limit'
  return (
    <div
      className="illus-book-run"
      role="region"
      aria-label="Whole book"
      data-run={b.status}
    >
      <div className="illus-run-overview">
        <BookRunSummary bookRun={b} confirmInPane={confirmInPane} />
        {b.status === 'confirm' ? (
          confirmInPane ? (
            <div className="illus-book-run-actions">
              {s.open ? (
                <button onClick={c.bookCancel}>Cancel</button>
              ) : (
                <button onClick={openPane}>Open Illustrate pane</button>
              )}
            </div>
          ) : (
            <div className="illus-book-run-confirm">
              <p>
                This uses {b.estimate === null ? 'some' : `about ${b.estimate}`}{' '}
                requests from your ChatGPT plan (the 5-hour window is shared
                with ChatGPT). It runs while this book is open, even with this
                pane closed. Your current section goes first. If you reach your
                plan limit, the run pauses until you resume it.
              </p>
              <button onClick={c.bookStart}>
                <FiPlay aria-hidden /> Start
              </button>
              <button onClick={c.bookCancel}>Cancel</button>
            </div>
          )
        ) : (
          <div className="illus-book-run-actions">
            {(b.status === 'idle' ||
              (b.status === 'preparing' && !b.queued)) && (
              <button
                onClick={c.bookConfirm}
                disabled={!canStartBookRun(s, online)}
              >
                <FiLayers aria-hidden /> Illustrate whole book
              </button>
            )}
            {working && (
              <button onClick={c.bookPause}>
                <FiPause aria-hidden /> Pause
              </button>
            )}
            {paused && (
              <button onClick={c.bookResume}>
                <FiPlay aria-hidden /> Resume
              </button>
            )}
            {b.status === 'error' && (
              <button onClick={c.bookRetry}>
                <FiRefreshCw aria-hidden /> Retry
              </button>
            )}
            {b.status === 'done' && b.failedItems > 0 && (
              <button onClick={c.bookStart}>
                <FiRefreshCw aria-hidden /> Retry failed
              </button>
            )}
            {(working ||
              paused ||
              (b.status === 'preparing' && b.queued !== null)) && (
              <StopControl key={`${s.bookId}:${b.status}`} stop={c.bookStop} />
            )}
          </div>
        )}
      </div>
      {!confirmInPane && (
        <BookRunSections
          sections={sections}
          defaultExpanded={defaultExpanded}
          currentId={s.section?.sectionId}
          bookRun={b}
          navigate={c.goToSection}
        />
      )}
    </div>
  )
}

function StopControl({ stop }: { stop(): void }) {
  const [confirm, setConfirm] = React.useState(false)
  return confirm ? (
    <div className="illus-book-run-stop" role="group" aria-label="Confirm stop">
      <p>Stop the run? Saved illustrations are kept.</p>
      <button
        onClick={() => {
          setConfirm(false)
          stop()
        }}
      >
        Stop run
      </button>
      <button onClick={() => setConfirm(false)}>Keep running</button>
    </div>
  ) : (
    <button onClick={() => setConfirm(true)}>
      <FiSquare aria-hidden /> Stop
    </button>
  )
}

function BookRunSections({
  defaultExpanded,
  currentId,
  sections,
  bookRun: b,
  navigate,
}: {
  defaultExpanded: boolean
  currentId?: string
  sections: readonly SectionNode[]
  bookRun: BookRunState
  navigate(id: string): void
}) {
  const [expanded, setExpanded] = React.useState(() => {
    try {
      const saved = localStorage.getItem(EXPANDED_KEY)
      return saved === null ? defaultExpanded : saved === 'true'
    } catch {
      return defaultExpanded
    }
  })
  const [filter, setFilter] = React.useState<BookRunFilter>('all')
  const [query, setQuery] = React.useState('')
  const search = query.trim().toLocaleLowerCase()
  const groups = React.useMemo(
    () => groupBookRunSections(sections, b.sections),
    [sections, b.sections],
  )
  const filtered = React.useMemo(() => {
    const matching = filterBookRunGroups(groups, filter)
    if (!search) return matching
    return matching
      .map((group) =>
        group.title.toLocaleLowerCase().includes(search)
          ? group
          : {
              ...group,
              rows: group.rows.filter((row) =>
                row.title.toLocaleLowerCase().includes(search),
              ),
            },
      )
      .filter((group) => group.rows.length)
  }, [groups, filter, search])
  const clearFilters = () => {
    setQuery('')
    setFilter('all')
  }
  const list = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [filter, search])
  const [findCurrent, setFindCurrent] = React.useState(false)
  React.useEffect(() => {
    if (findCurrent) {
      list.current?.querySelector<HTMLButtonElement>('[aria-current]')?.focus()
      setFindCurrent(false)
    }
  }, [findCurrent])
  const running = React.useMemo(() => new Set(b.inProgress), [b.inProgress])
  const listId = React.useId()
  return (
    <div className="illus-book-run-sections">
      <div className="illus-run-tools">
        <button
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => {
            const next = !expanded
            setExpanded(next)
            try {
              localStorage.setItem(EXPANDED_KEY, String(next))
            } catch {
              /* Storage can be unavailable. */
            }
          }}
        >
          <FiChevronDown aria-hidden /> Sections
        </button>
        {expanded && (
          <>
            <div className="illus-run-search">
              <FiSearch aria-hidden />
              <input
                aria-label="Search sections"
                placeholder="Search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && query) {
                    event.preventDefault()
                    setQuery('')
                  }
                }}
              />
            </div>
            {currentId && currentId in b.sections && (
              <button
                aria-label="Find current section"
                title="Find current section"
                onClick={() => {
                  clearFilters()
                  setFindCurrent(true)
                }}
              >
                <FiCrosshair aria-hidden />
              </button>
            )}
          </>
        )}
      </div>
      {expanded && (
        <div id={listId} className="illus-run-browser">
          <div
            className="illus-book-run-filters"
            role="group"
            aria-label="Filter sections"
          >
            {(['all', 'pending', 'done', 'failed'] as const).map((value) => (
              <button
                key={value}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {value[0]!.toUpperCase() + value.slice(1)}
              </button>
            ))}
          </div>
          <div
            ref={list}
            className="illus-book-run-list"
            aria-label="Run sections"
            role="region"
            tabIndex={0}
          >
            {filtered.length ? (
              filtered.map((group) => (
                <div key={group.id}>
                  {!group.rows.some((row) => row.id === group.id) &&
                    group.rows[0]?.title !== group.title && (
                      <h4>{group.title}</h4>
                    )}
                  <ul>
                    {group.rows.map((row) => (
                      <SectionRow
                        key={row.id}
                        id={row.id}
                        title={row.title}
                        status={row.status}
                        current={row.id === currentId}
                        root={row.id === group.id}
                        running={
                          running.has(row.id) || row.status === 'running'
                        }
                        cursor={b.cursor === row.id}
                        navigate={navigate}
                      />
                    ))}
                  </ul>
                </div>
              ))
            ) : (
              <div className="illus-run-empty">
                <p role="status">
                  {groups.length
                    ? 'No sections match this filter.'
                    : 'Sections appear when the book is ready.'}
                </p>
                {groups.length > 0 && (
                  <button onClick={clearFilters}>Clear filters</button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

const STATUS = {
  pending: { icon: FiCircle, text: 'Pending' },
  running: { icon: FiLoader, text: 'Running' },
  done: { icon: FiCheckCircle, text: 'Done' },
  cached: { icon: FiClock, text: 'Cached' },
  failed: { icon: FiAlertCircle, text: 'Failed' },
  'no-visual': { icon: FiMinusCircle, text: 'No visual' },
}
const SectionRow = React.memo(function SectionRow({
  id,
  title,
  status,
  current,
  root,
  running,
  cursor,
  navigate,
}: BookRunRow & {
  current: boolean
  root: boolean
  running: boolean
  cursor: boolean
  navigate(id: string): void
}) {
  const Icon = running ? FiLoader : STATUS[status].icon
  return (
    <li
      data-root={root || undefined}
      data-status={status}
      data-running={running || undefined}
      data-cursor={cursor || undefined}
    >
      <button
        aria-current={current ? 'location' : undefined}
        onClick={() => navigate(id)}
      >
        <Icon
          aria-hidden
          className={running ? 'illus-run-spinner' : undefined}
        />
        <span className="illus-run-section-title">{title}</span>{' '}
        <span className="illus-run-section-status">
          {STATUS[status].text}
          {cursor ? ' · Resume here' : ''}
        </span>
      </button>
    </li>
  )
})

/** Visible even in the narrow closed rail; text conveys paused/error states without colour. */
export function BookRunBadge({ bookRun: b }: { bookRun: BookRunState }) {
  const paused = b.status === 'paused' || b.status === 'paused-limit'
  const error = b.status === 'error' || b.failedItems > 0
  const preparing =
    b.status === 'preparing' ||
    b.status === 'understanding' ||
    b.status === 'stopping'
  return (
    <span
      className="illus-run-badge"
      data-status={error ? 'failed' : paused ? 'paused' : b.status}
      aria-hidden="true"
    >
      <span>{preparing ? '…' : `${bookRunPercent(b)}%`}</span>
      {paused && <span className="illus-run-dot">Ⅱ</span>}
      {error && (
        <span className="illus-run-dot" data-kind="error">
          !
        </span>
      )}
    </span>
  )
}

/** Tracks network changes for the start button. */
function useOnline(): boolean {
  const [online, setOnline] = React.useState(
    () => typeof navigator === 'undefined' || navigator.onLine !== false,
  )
  React.useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return online
}
function canStartBookRun(s: PaneState, online: boolean): boolean {
  return (
    online && s.status !== 'offline' && !(!s.signedIn && s.signinConfigured)
  )
}
