import { StateLayer } from '@literal-ui/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FiChevronDown, FiChevronRight } from 'react-icons/fi'
import { VscCollapseAll, VscExpandAll } from 'react-icons/vsc'

import {
  useLibrary,
  useSetAction,
  useMobile,
  useTranslation,
} from '@flow/reader/hooks'
import { INavItem, reader, useReaderSnapshot } from '@flow/reader/models'

import { PaneViewProps, PaneView, Pane } from '../base'

export const TocView: React.FC<PaneViewProps> = (props) => {
  const mobile = useMobile()
  const { focusedBookTab } = useReaderSnapshot()
  return (
    <PaneView {...props}>
      {mobile || <LibraryPane />}
      <TocPane key={focusedBookTab?.id} />
    </PaneView>
  )
}

const LibraryPane: React.FC = () => {
  const books = useLibrary()
  const t = useTranslation('toc')
  return (
    <Pane headline={t('library')} preferredSize={108}>
      {books?.map((book) => (
        <button
          key={book.id}
          className="relative w-full truncate py-1 pl-5 pr-3 text-left"
          title={book.metadata?.title || book.name}
          draggable
          onClick={() => reader.addTab(book)}
          onDragStart={(e) => {
            e.dataTransfer.setData('text/plain', book.id)
          }}
        >
          <StateLayer />
          {book.metadata?.title || book.name}
        </button>
      ))}
    </Pane>
  )
}

// EPUBs can repeat IDs or use unlinked group headings. Use tree positions for disclosure.
function indexContents(
  items: INavItem[],
  ancestors: string[] = [],
): {
  item: INavItem
  key: string
  ancestors: string[]
}[] {
  return items.flatMap((item, index) => {
    const key = (ancestors.at(-1) ?? '') + '/' + index
    return [
      { item, key, ancestors },
      ...indexContents(item.subitems ?? [], [...ancestors, key]),
    ]
  })
}

const TocPane: React.FC = () => {
  const t = useTranslation()
  const setAction = useSetAction()
  const { focusedBookTab } = useReaderSnapshot()
  const toc = focusedBookTab?.nav?.toc as INavItem[] | undefined
  const rows = useMemo(() => indexContents(toc ?? []), [toc])
  const [open, setOpen] = useState(new Set<string>())
  const active = rows.find(
    ({ item }) => item.href === focusedBookTab?.currentNavItem?.href,
  )
  const current = useRef<HTMLDivElement>(null)
  const allOpen = rows.every(
    ({ item, key }) => !item.subitems?.length || open.has(key),
  )

  useEffect(() => {
    if (!active) return
    setOpen(
      (previous) => new Set([...previous, ...active.ancestors, active.key]),
    )
  }, [active])

  const activeVisible = active?.ancestors.every((key) => open.has(key))
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' })
  }, [active, activeVisible])

  function toggle(key: string, show: boolean) {
    setOpen((previous) => {
      const next = new Set(previous)
      if (show) next.add(key)
      else next.delete(key)
      return next
    })
  }

  return (
    <Pane
      headline={t('toc.title')}
      actions={[
        {
          id: allOpen ? 'collapse-all' : 'expand-all',
          title: t(allOpen ? 'action.collapse_all' : 'action.expand_all'),
          Icon: allOpen ? VscCollapseAll : VscExpandAll,
          handle: () => setOpen(new Set(allOpen ? [] : rows.map((r) => r.key))),
        },
      ]}
    >
      <div className="toc-list">
        {rows.map((row) => {
          const { item, key, ancestors } = row
          if (!ancestors.every((parent) => open.has(parent))) return null
          const branch = !!item.subitems?.length
          const expanded = open.has(key)
          const label = item.label.trim() || t('untitled')
          const Chevron = expanded ? FiChevronDown : FiChevronRight
          return (
            <div
              key={key}
              className={row === active ? 'toc-entry current-row' : 'toc-entry'}
              ref={row === active ? current : undefined}
              style={{ marginLeft: Math.min(ancestors.length, 5) * 14 }}
              onKeyDown={(e) => {
                if (!branch || !['ArrowLeft', 'ArrowRight'].includes(e.key))
                  return
                e.preventDefault()
                toggle(key, e.key === 'ArrowRight')
              }}
            >
              {branch && (
                <button
                  className="toc-disclosure"
                  aria-label={`${expanded ? 'Collapse' : 'Expand'} ${label}`}
                  aria-expanded={expanded}
                  onClick={() => toggle(key, !expanded)}
                >
                  <Chevron size={16} />
                </button>
              )}
              <button
                className="toc-link"
                aria-current={row === active ? 'location' : undefined}
                onClick={() => {
                  if (branch) toggle(key, !item.href ? !expanded : true)
                  if (!item.href) return
                  const narrow = window.innerWidth < 1100
                  if (narrow && branch && !expanded) return
                  if (reader.focusedBookTab?.displayNavItem(item) && narrow)
                    setAction(undefined)
                }}
              >
                {label}
              </button>
            </div>
          )
        })}
      </div>
    </Pane>
  )
}
