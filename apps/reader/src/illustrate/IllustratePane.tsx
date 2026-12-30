import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FiMessageCircle } from 'react-icons/fi'
import { RiMagicLine } from 'react-icons/ri'
import { useSnapshot } from 'valtio'

import { useSplitViewItem } from '../components/base'
import { reader, useReaderSnapshot } from '../models'

import { BookChat } from './BookChat'
import type { Conversations } from './BookChat'
import { BookRunBadge } from './BookRunPanel'
import { PaneContent } from './PaneContent'
import { PracticePanel, PracticeToggle, usePractice } from './Practice'
import { RecordView } from './RecordView'
import { bookRunText } from './book-run-view'
import {
  activate,
  activeSections,
  approveIndexing,
  cancelBookRunConfirm,
  confirmBookRun,
  deactivate,
  goPrevious,
  goToSection,
  illustrateSelection,
  loadPreferences,
  networkChanged,
  paneClosed,
  paneOpened,
  pauseBookRun,
  reportError,
  requestVisual,
  retryVisual,
  resumeBookRun,
  retryActivate,
  setChatOpen,
  setPinned,
  startBookRun,
  stopBookRun,
  togglePane,
} from './runtime'
import { pane } from './state'
import type { PaneState } from './state'

const navigateToSection = (id: string) => {
  void goToSection(id)
}

export function IllustratePane({
  toggleSlot,
}: { toggleSlot?: HTMLDivElement | null } = {}) {
  const s = useSnapshot(pane) as unknown as PaneState
  const r = useReaderSnapshot()
  const practice = usePractice(s.preferences.flags.teachItBack)
  const practicing = !!practice?.panel
  const currentPractice = useRef(practice)
  currentPractice.current = practice
  const { size } = useSplitViewItem('IllustratePane', {
    preferredSize:
      typeof window === 'undefined'
        ? 560
        : Math.round(window.innerWidth * 0.45),
    minSize: 320,
    visible: (s.open || practicing) && !!r.focusedBookTab,
  })
  useEffect(() => {
    void loadPreferences().catch((e) => {
      pane.message = e.message
    })
  }, [])
  // ADR 0057: the runtime lives while the pane is open, or while the focused book's whole-book run
  // is running (even with the pane closed). Opening and closing the pane over it only resets the
  // reader's own section work.
  const focusedBookId = r.focusedBookTab?.book.id
  const [ask, setAsk] = useState(false)
  const conversations = useRef<Conversations>(new Map())
  const hasChat = s.preferences.flags.bookChat && !!focusedBookId
  const chatting = s.open && ask && hasChat && s.bookRun.status !== 'confirm'
  // Chat uses the same runtime without opting the reader into automatic illustrations.
  useEffect(() => {
    setChatOpen(chatting)
    if (!chatting) setAsk(false)
  }, [chatting])
  const closePane = React.useCallback(() => {
    if (chatting) pane.open = false
    else togglePane()
  }, [chatting])
  const keepAlive =
    s.open || (!!focusedBookId && s.runningBooks.includes(focusedBookId))
  useEffect(() => {
    const tab = reader.focusedBookTab
    if (keepAlive && tab?.renditionAttached && tab.rendition && tab.epub)
      void activate(tab as any)
    else {
      deactivate()
      if (!pane.pinned) pane.status = 'idle'
    }
    return deactivate
  }, [
    r.focusedBookTab?.id,
    r.focusedBookTab?.rendition,
    r.focusedBookTab?.renditionAttached,
    keepAlive,
  ])
  useEffect(() => {
    if (!s.open) return paneClosed()
    // Over a live runtime this only reopens the pane (`activate` is idempotent per tab). It also retries
    // an activation that failed while the pane was closed, which the effect above would not redo.
    const tab = reader.focusedBookTab
    if (tab?.renditionAttached && tab.rendition && tab.epub)
      void activate(tab as any)
    else paneOpened()
  }, [s.open])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!reader.focusedBookTab) return
      const practice = currentPractice.current
      if (practice?.panel) {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault()
          if (practice.back) practice.back()
          else practice.panel.onDone()
        }
        return
      }
      if (e.altKey && e.key.toLowerCase() === 'i') {
        e.preventDefault()
        closePane()
      }
      if (e.key === 'Escape' && pane.open && !e.defaultPrevented) {
        closePane()
      }
    }
    window.addEventListener('keydown', key)
    window.addEventListener('online', networkChanged)
    window.addEventListener('offline', networkChanged)
    const rendition = reader.focusedBookTab?.rendition
    const documents = new Set<Document>()
    const attach = () =>
      rendition?.getContents().forEach((contents) => {
        if (!documents.has(contents.document)) {
          contents.document.addEventListener('keydown', key)
          documents.add(contents.document)
        }
      })
    rendition?.on('rendered', attach)
    attach()
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('online', networkChanged)
      window.removeEventListener('offline', networkChanged)
      rendition?.off('rendered', attach)
      documents.forEach((doc) => doc.removeEventListener('keydown', key))
    }
  }, [r.focusedBookTab?.rendition, closePane])
  if (!r.focusedTab && !r.focusedBookTab) return null
  if (!s.open && !practicing) {
    if (!r.focusedBookTab) return null
    const b = s.bookRun
    const showRun = !!s.bookId && s.preferences.flags.wholeBook
    const label = showRun
      ? `Open Illustrate. ${bookRunText(b)}${b.message ? ` ${b.message}` : ''}`
      : 'Open Illustrate'
    const toggle = (
      <div className="illus-rail">
        {practice && <PracticeToggle view={practice} />}
        {hasChat && (
          <button
            className="illus-toggle chat-toggle"
            aria-label="Ask book"
            title="Ask book"
            onClick={() => {
              setAsk(true)
              pane.open = true
            }}
          >
            <FiMessageCircle size={18} />
            <span className="illus-toggle-label">Ask book</span>
          </button>
        )}
        <button
          className="illus-toggle"
          onClick={togglePane}
          aria-label={label}
          title={label}
          aria-keyshortcuts="Alt+I"
        >
          <RiMagicLine size={18} />{' '}
          <span className="illus-toggle-label">Illustrate</span>
          {showRun && <BookRunBadge bookRun={b} />}
        </button>
      </div>
    )
    return toggleSlot ? createPortal(toggle, toggleSlot) : toggle
  }
  if (!r.focusedBookTab && s.bookRun.status !== 'confirm') return null
  return (
    <div className="illus-pane-slot" style={{ width: size }}>
      {practice?.panel ? (
        <PracticePanel view={practice} />
      ) : (
        practice &&
        toggleSlot &&
        createPortal(<PracticeToggle view={practice} />, toggleSlot)
      )}
      {s.open && (
        <PaneContent
          key={focusedBookId ?? 'preparing'}
          chat={
            hasChat && focusedBookId
              ? {
                  active: chatting,
                  select: setAsk,
                  content: (
                    <BookChat
                      conversations={conversations.current}
                      bookId={focusedBookId}
                      title={
                        r.focusedBookTab?.book.metadata?.title ||
                        r.focusedBookTab?.book.name ||
                        'This book'
                      }
                      ready={s.chatReadyBookId === focusedBookId}
                      progress={s.progress}
                      failure={
                        s.bookRun.status === 'error' ? s.bookRun.message : ''
                      }
                      retry={() => void retryActivate()}
                    />
                  ),
                }
              : undefined
          }
          state={s}
          sections={activeSections()}
          commands={{
            close: closePane,
            pin: () => {
              void setPinned(!pane.pinned)
            },
            approve: () => {
              void approveIndexing()
            },
            retry: retryVisual,
            force: () => requestVisual({ force: true }),
            report: () => {
              void reportError()
            },
            previous: () => {
              void goPrevious()
            },
            selection: illustrateSelection,
            select: (id) => {
              pane.selectedItem = id
            },
            now: () => requestVisual(),
            bookConfirm: () => {
              void confirmBookRun()
            },
            bookStart: () => {
              void startBookRun()
            },
            bookCancel: cancelBookRunConfirm,
            bookPause: pauseBookRun,
            bookResume: () => {
              void resumeBookRun()
            },
            bookStop: () => {
              void stopBookRun()
            },
            goToSection: navigateToSection,
            bookRetry: () => {
              void retryActivate()
            },
          }}
          renderVisual={(record, controls) => (
            <RecordView key={record.cacheKey} record={record} {...controls} />
          )}
        />
      )}
    </div>
  )
}
