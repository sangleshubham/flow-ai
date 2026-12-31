import { selectionSpan, selectionTextRange } from '@illus/reader-bridge'
import { Overlay } from '@literal-ui/core'
import clsx from 'clsx'
import dynamic from 'next/dynamic'
import { useCallback, useEffect, useRef, useState } from 'react'
import FocusLock from 'react-focus-lock'
import {
  MdCopyAll,
  MdOutlineAddBox,
  MdOutlineEdit,
  MdOutlineIndeterminateCheckBox,
  MdSearch,
} from 'react-icons/md'
import { v4 as uuid } from 'uuid'
import { useSnapshot } from 'valtio'

import { typeMap, colorMap } from '../annotation'
import {
  isForwardSelection,
  useMobile,
  useSetAction,
  useTextSelection,
  useTranslation,
  useTypography,
} from '../hooks'
import { useGuest } from '../hooks/useGuest'
import type { ExplainTarget } from '../illustrate/explainRuntime'
import { useReadingMemory } from '../illustrate/readingMemory'
import { pane } from '../illustrate/state'
import { BookTab } from '../models'
import { isTouchScreen, scale } from '../platform'
import { useSettings } from '../state'
import { copy, keys, last } from '../utils'

import { Button, IconButton } from './Button'
import { TextField } from './Form'
import { layout, LayoutAnchorMode, LayoutAnchorPosition } from './base'

const ExplainThis = dynamic(
  () => import('../illustrate/ExplainThis').then((m) => m.ExplainThis),
  { ssr: false },
)

interface TextSelectionMenuProps {
  tab: BookTab
}
export const TextSelectionMenu: React.FC<TextSelectionMenuProps> = ({
  tab,
}) => {
  const { rendition, annotationRange } = useSnapshot(tab)
  const [settings] = useSettings()

  // `manager` is not reactive, so we need to use getter. Its `views` only exist once the stage is attached.
  const view = useCallback(() => {
    return rendition?.manager?.views?._views[0]
  }, [rendition])

  const win = view()?.window

  const [target, setTarget] = useState<ExplainTarget>()
  const dismiss = useCallback(() => setTarget(undefined), [])
  const snapshot = useSnapshot(pane)
  const flags = snapshot.preferences.flags
  const guest = useGuest()
  const explain =
    !guest && flags.explainThis && settings.enableTextSelectionMenu !== false
  const practice =
    !guest &&
    flags.teachItBack &&
    !snapshot.practicing &&
    settings.enableTextSelectionMenu !== false
  const [selection, setSelection] = useTextSelection(win, explain || practice)
  useEffect(() => {
    if (target && (!explain || selection || annotationRange)) dismiss()
  }, [target, explain, selection, annotationRange, dismiss])

  // If text selection menu is disabled, don't render it
  if (settings.enableTextSelectionMenu === false) {
    return null
  }

  if (target && explain && !selection && !annotationRange)
    return (
      <ExplainThis key={target.requestId} target={target} dismiss={dismiss} />
    )

  const el = view()?.element as HTMLElement
  if (!el) return null

  // it is possible that both `selection` and `tab.annotationRange`
  // are set when select end within an annotation
  const range = selection?.rangeCount
    ? selection.getRangeAt(0)
    : annotationRange
  if (!range) return null

  // prefer to display above the selection to avoid text selection helpers
  // https://stackoverflow.com/questions/68081757/hide-the-two-text-selection-helpers-in-mobile-browsers
  const forward = isTouchScreen
    ? false
    : selection
    ? isForwardSelection(selection)
    : true

  const rects = [...range.getClientRects()].filter((r) => Math.round(r.width))
  const anchorRect = rects && (forward ? last(rects) : rects[0])
  if (!anchorRect) return null

  const contents = range.cloneContents()
  const text = contents.textContent?.trim()
  if (!text) {
    if (!explain || !contents.querySelector('img,svg')) return null
    return (
      <button
        type="button"
        className="bg-surface text-on-surface shadow-1 absolute inset-x-2 bottom-2 z-50 rounded p-3 text-sm"
        onClick={() => {
          selection?.removeAllRanges()
          setSelection(undefined)
        }}
      >
        This image has no selectable notation. Select nearby text instead.
        Dismiss
      </button>
    )
  }

  return (
    // to reset inner state
    <TextSelectionMenuRenderer
      tab={tab}
      range={range as Range}
      onExplain={explain ? setTarget : undefined}
      practice={practice}
      anchorRect={anchorRect}
      containerRect={el.parentElement!.getBoundingClientRect()}
      viewRect={el.getBoundingClientRect()}
      text={text}
      forward={forward}
      hide={() => {
        if (selection) {
          selection.removeAllRanges()
          setSelection(undefined)
        }
        /**
         * {@link range}
         */
        if (tab.annotationRange) {
          tab.annotationRange = undefined
        }
      }}
    />
  )
}

const ICON_SIZE = scale(22, 28)
const ANNOTATION_SIZE = scale(24, 30)

interface TextSelectionMenuRendererProps {
  tab: BookTab
  range: Range
  anchorRect: DOMRect
  containerRect: DOMRect
  viewRect: DOMRect
  text: string
  forward: boolean
  practice: boolean
  onExplain?: (target: ExplainTarget) => void
  hide: () => void
}
const TextSelectionMenuRenderer: React.FC<TextSelectionMenuRendererProps> = ({
  tab,
  range,
  anchorRect,
  containerRect,
  viewRect,
  forward,
  text,
  onExplain,
  practice,
  hide,
}) => {
  const memory = useReadingMemory(tab)
  const setAction = useSetAction()
  const ref = useRef<HTMLInputElement>(null)
  const [width, setWidth] = useState(0)
  const [height, setHeight] = useState(0)
  const mobile = useMobile()
  const t = useTranslation('menu')

  const cfi = tab.rangeToCfi(range)
  const annotation = tab.book.annotations.find((a) => a.cfi === cfi)
  const [annotate, setAnnotate] = useState(!!annotation)

  const position = forward
    ? LayoutAnchorPosition.Before
    : LayoutAnchorPosition.After

  const { zoom } = useTypography(tab)
  const endContainer = forward ? range.endContainer : range.startContainer
  const _lineHeight = parseFloat(
    getComputedStyle(endContainer.parentElement!).lineHeight,
  )
  // no custom line height and the origin is keyword, e.g. 'normal'.
  const lineHeight = isNaN(_lineHeight)
    ? anchorRect.height
    : _lineHeight * (zoom ?? 1)

  return (
    <FocusLock disabled={mobile}>
      <Overlay
        // cover `sash`
        className="!z-50 !bg-transparent"
        onMouseDown={hide}
      />
      <div
        ref={(el) => {
          if (!el) return
          setWidth(el.clientWidth)
          setHeight(el.clientHeight)
          if (!mobile) {
            el.focus()
          }
        }}
        className={clsx(
          'bg-surface text-on-surface-variant shadow-1 absolute z-50 p-2 focus:outline-none',
        )}
        style={{
          left: layout(containerRect.width, width, {
            offset: anchorRect.left + viewRect.left - containerRect.left,
            size: anchorRect.width,
            mode: LayoutAnchorMode.ALIGN,
            position,
          }),
          top: layout(containerRect.height, height, {
            offset: anchorRect.top - (lineHeight - anchorRect.height) / 2,
            size: lineHeight,
            position,
          }),
        }}
        tabIndex={-1}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'c' && e.ctrlKey) {
            copy(text)
          }
        }}
      >
        {annotate ? (
          <div className="mb-3">
            <TextField
              mRef={ref}
              as="textarea"
              name="notes"
              defaultValue={annotation?.notes}
              hideLabel
              className="h-40 w-72"
              autoFocus
            />
          </div>
        ) : (
          <div className="text-on-surface-variant -mx- mb-3 flex gap-1">
            <IconButton
              title={t('copy')}
              Icon={MdCopyAll}
              size={ICON_SIZE}
              onClick={() => {
                hide()
                copy(text)
              }}
            />
            <IconButton
              title={t('search_in_book')}
              Icon={MdSearch}
              size={ICON_SIZE}
              onClick={() => {
                hide()
                setAction('search')
                tab.setKeyword(text)
              }}
            />
            <IconButton
              title={t('annotate')}
              Icon={MdOutlineEdit}
              size={ICON_SIZE}
              onClick={() => {
                setAnnotate(true)
              }}
            />
            {tab.isDefined(text) ? (
              <IconButton
                title={t('undefine')}
                Icon={MdOutlineIndeterminateCheckBox}
                size={ICON_SIZE}
                onClick={() => {
                  hide()
                  tab.undefine(text)
                }}
              />
            ) : (
              <IconButton
                title={t('define')}
                Icon={MdOutlineAddBox}
                size={ICON_SIZE}
                onClick={() => {
                  hide()
                  tab.define([text])
                }}
              />
            )}
          </div>
        )}
        {!annotate && onExplain && (
          <button
            type="button"
            className="bg-primary text-on-primary mb-2 w-full rounded px-2 py-2 text-sm font-medium"
            onClick={() => {
              const selected = selectionTextRange(range)
              // Anchor the card around all lines, independent of drag direction.
              const bounds = selected.getBoundingClientRect()
              onExplain({
                tab,
                bookId: tab.book.id,
                page: tab.location?.start.cfi,
                requestId: uuid(),
                cfi: tab.rangeToCfi(selected),
                selection: selected.toString(),
                anchor: {
                  left: viewRect.left + bounds.left,
                  right: viewRect.left + bounds.right,
                  top: viewRect.top + bounds.top,
                  bottom: viewRect.top + bounds.bottom,
                },
              })
              hide()
            }}
          >
            Explain
          </button>
        )}
        {!annotate && practice && (
          <button
            type="button"
            className="text-primary hover:bg-surface-variant mb-2 w-full rounded px-2 py-2 text-sm font-medium"
            onClick={() => {
              const selected = selectionTextRange(range)
              tab.rendition?.emit('illus:practice', {
                cfi: tab.rangeToCfi(selected),
                selection: selected.toString(),
              })
              hide()
            }}
          >
            Teach it back
          </button>
        )}
        {!annotate && memory?.status === 'ready' && (
          <button
            type="button"
            className="text-primary hover:bg-surface-variant mb-2 w-full rounded px-2 py-2 text-sm font-medium"
            onClick={() => {
              const span = selectionSpan(range, (point) =>
                tab.rangeToCfi(point),
              )
              void memory.mark(span, text)
              hide()
            }}
          >
            Read up to here
          </button>
        )}
        <div className="space-y-2">
          {keys(typeMap).map((type) => (
            <div key={type} className="flex gap-2">
              {keys(colorMap).map((color) => (
                <div
                  key={color}
                  style={{
                    [typeMap[type].style]: colorMap[color],
                    width: ANNOTATION_SIZE,
                    height: ANNOTATION_SIZE,
                    fontSize: scale(16, 20),
                  }}
                  className={clsx(
                    'typescale-body-large text-on-surface-variant flex cursor-pointer items-center justify-center',
                    typeMap[type].class,
                  )}
                  onClick={() => {
                    tab.putAnnotation(
                      type,
                      cfi,
                      color,
                      text,
                      ref.current?.value,
                    )
                    hide()
                  }}
                >
                  A
                </div>
              ))}
            </div>
          ))}
        </div>
        {annotate && (
          <div className="mt-3 flex">
            {annotation && (
              <Button
                compact
                variant="secondary"
                onClick={() => {
                  tab.removeAnnotation(cfi)
                  hide()
                }}
              >
                {t('delete')}
              </Button>
            )}
            <Button
              className="ml-auto"
              compact
              onClick={() => {
                tab.putAnnotation(
                  annotation?.type ?? 'highlight',
                  cfi,
                  annotation?.color ?? 'yellow',
                  text,
                  ref.current?.value,
                )
                hide()
              }}
            >
              {t(annotation ? 'update' : 'create')}
            </Button>
          </div>
        )}
      </div>
    </FocusLock>
  )
}
