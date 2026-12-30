import { useEffect, useRef, useState } from 'react'
import { FiEdit3, FiX } from 'react-icons/fi'

import { reader, useReaderSnapshot } from '../models'

import { TeachPanel } from './TeachPanel'
import { connectPractice, type PracticeView } from './teachRuntime'

export function usePractice(enabled: boolean) {
  const { focusedBookTab: tab } = useReaderSnapshot()
  const [view, setView] = useState<PracticeView>()
  useEffect(() => {
    const current = reader.focusedBookTab
    if (
      !enabled ||
      !current?.renditionAttached ||
      !current.rendition ||
      !current.epub
    )
      return
    const dispose = connectPractice(current, setView)
    return () => {
      dispose()
      setView(undefined)
    }
  }, [
    enabled,
    tab?.id,
    tab?.book.id,
    tab?.rendition,
    tab?.renditionAttached,
    tab?.epub,
  ])
  return enabled && tab ? view : undefined
}

export function PracticeToggle({ view }: { view: PracticeView }) {
  return (
    <div className="teach-tool" data-inviting={!!view.invitation || undefined}>
      <button
        type="button"
        className="illus-toggle"
        data-teach-open
        aria-label="Teach it back"
        title={
          view.invitation ? 'Practice ' + view.invitation : 'Teach it back'
        }
        onClick={() => view.open()}
      >
        <FiEdit3 size={18} aria-hidden />
        <span className="illus-toggle-label">
          Teach it back
          {view.invitation && <small>{view.invitation}</small>}
        </span>
      </button>
      {view.invitation && (
        <button
          type="button"
          aria-label="Dismiss practice invitation"
          title="Dismiss practice invitation"
          onClick={view.dismiss}
        >
          <FiX aria-hidden />
        </button>
      )}
    </div>
  )
}

export function PracticePanel({ view }: { view: PracticeView }) {
  const back = useRef<HTMLButtonElement>(null)
  const reviewing = !!view.back
  useEffect(() => {
    if (reviewing) back.current?.focus()
  }, [reviewing])
  if (view.back)
    return (
      <aside className="teach-review">
        <button
          ref={back}
          type="button"
          className="illus-toggle"
          onClick={view.back}
        >
          Back to my answer
        </button>
        <p>{view.reviewing}</p>
      </aside>
    )
  return view.panel ? <TeachPanel {...view.panel} /> : null
}
