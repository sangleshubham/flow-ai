import type { ExplainMode, ExplainSelectionAnswer } from '@illus/core'
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { FiArrowLeft, FiX } from 'react-icons/fi'

export interface ExplainCardProps {
  selection: string
  anchor: { left: number; right: number; top: number; bottom: number }
  mode: ExplainMode
  answer: ExplainSelectionAnswer | null
  loading: boolean
  error: string | null
  atSource: boolean
  onMode: (mode: ExplainMode) => void
  onBack?: () => void
  onSource: (index: number) => void
  onReturn: () => void
  onClose: () => void
  onStop: () => void
  onRetry: () => void
}

const labels: Record<ExplainMode, string> = {
  simplify: 'Simplify',
  analogy: 'Analogy',
  example: 'Example',
  prerequisites: 'Prerequisites',
  equation: 'Explain equation',
}

const sheetWidth = 780
const viewport = () => ({
  width: window.innerWidth,
  height: window.innerHeight,
})

// Keep a gutter around the selection. When neither side fits, use the larger
// space above or below the text. Never resize the EPUB to make room.
function placement(
  { left, right, top, bottom }: ExplainCardProps['anchor'],
  { width, height }: ReturnType<typeof viewport>,
): CSSProperties {
  const gap = 12
  const cardWidth = 396
  if (width <= sheetWidth) {
    // Clear the original selection when it leaves at least half the screen.
    return {
      maxHeight: Math.max(
        height / 2,
        Math.min(height * 0.7, height - bottom - gap),
      ),
    }
  }
  const fitsRight = right + cardWidth <= width - 2 * gap
  if (fitsRight || left >= cardWidth + 2 * gap) {
    const y = Math.max(gap, Math.min(top, height - gap - 480))
    return {
      width: cardWidth,
      left: fitsRight ? right + gap : left - cardWidth - gap,
      top: y,
      maxHeight: height - y - gap,
    }
  }
  const above = top > height - bottom
  const offset = Math.min(
    Math.max(gap, (above ? height - top : bottom) + gap),
    Math.max(gap, height - gap - 150),
  )
  return {
    width: cardWidth,
    left: Math.min(Math.max(gap, left), width - cardWidth - gap),
    ...(above ? { bottom: offset } : { top: offset }),
    maxHeight: height - offset - gap,
  }
}

export function ExplainCard({
  selection,
  anchor,
  mode,
  answer,
  loading,
  error,
  atSource,
  onMode,
  onBack,
  onSource,
  onReturn,
  onClose,
  onStop,
  onRetry,
}: ExplainCardProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(viewport)
  const sheet = !atSource && size.width <= sheetWidth

  useLayoutEffect(() => {
    const resize = () => setSize(viewport())
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])

  useLayoutEffect(() => {
    const el = dialog.current!
    if (sheet && el.showModal) el.showModal()
    else el.open = true
    el.querySelector('button')?.focus({ preventScroll: true })
    return () => {
      if (el.close) el.close()
      else el.open = false
    }
  }, [sheet, atSource, selection])

  useLayoutEffect(() => {
    // A Stop or Retry button can disappear while it has keyboard focus.
    if (document.activeElement === document.body)
      dialog.current?.querySelector('button')?.focus({ preventScroll: true })
    if (body.current) body.current.scrollTop = 0
  }, [mode, loading, selection])

  return createPortal(
    <dialog
      ref={dialog}
      aria-label="Explain this"
      aria-modal={sheet || undefined}
      className="explain-card"
      data-source={atSource || undefined}
      style={atSource ? undefined : placement(anchor, size)}
      onKeyDown={(event) => {
        // Do not let the reader's navigation shortcuts turn pages in the card.
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
        }
      }}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <header>
        {atSource ? (
          <button onClick={onReturn}>
            <FiArrowLeft aria-hidden />
            Back to selection
          </button>
        ) : (
          <h2>Explain this</h2>
        )}
        {!atSource && onBack && (
          <button onClick={onBack}>
            <FiArrowLeft aria-hidden />
            Previous answer
          </button>
        )}
        <button aria-label="Close" onClick={onClose}>
          <FiX aria-hidden size={20} />
        </button>
      </header>
      {!atSource && (
        <div className="explain-body" ref={body}>
          <blockquote dir="auto" tabIndex={0}>
            {selection}
          </blockquote>
          {error ? (
            <div role="alert">
              <p>{error}</p>
              <button onClick={onRetry}>Retry</button>
            </div>
          ) : loading ? (
            <div className="explain-pending">
              <p role="status">Explaining selection…</p>
              <button onClick={onStop}>Stop</button>
            </div>
          ) : answer ? (
            <div aria-live="polite">
              <p dir="auto">{answer.explanation}</p>
              {answer.illustration && (
                <div className="explain-illustration">
                  <h3>
                    {mode === 'analogy'
                      ? 'Generated analogy'
                      : 'Generated example'}
                  </h3>
                  <p dir="auto">{answer.illustration}</p>
                </div>
              )}
              {answer.limitations && (
                <>
                  <h3>
                    {mode === 'analogy'
                      ? 'Where the analogy breaks down'
                      : 'Limitations'}
                  </h3>
                  <p dir="auto">{answer.limitations}</p>
                </>
              )}
              <div className="explain-sources">
                Sources
                {answer.citations.map(({ quote }, index) => (
                  <button
                    key={index}
                    aria-label={`Source ${index + 1} — ${quote}`}
                    title={quote}
                    onClick={() => onSource(index)}
                  >
                    {index + 1}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <button onClick={onRetry}>Retry</button>
          )}
          <div className="explain-modes" role="group" aria-label="Perspective">
            {(Object.keys(labels) as ExplainMode[]).map((option) => (
              <button
                key={option}
                aria-pressed={mode === option}
                onClick={() => onMode(option)}
              >
                {labels[option]}
              </button>
            ))}
          </div>
        </div>
      )}
    </dialog>,
    document.body,
  )
}
