import { useMediaQuery } from '@literal-ui/hooks'
import { useEffect, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'

import { useColorScheme, useTranslation } from '../hooks'

import styles from './ThemeSwitch.module.css'
import { animateEclipse, ECLIPSE_DURATION } from './animateEclipse'

export function ThemeSwitch() {
  const { dark, setScheme } = useColorScheme()
  const t = useTranslation('theme')
  const skipMotion = useMediaQuery(
    '(prefers-reduced-motion: reduce), (forced-colors: active)',
  )
  const sun = useRef<HTMLSpanElement>(null)
  const sky = useRef<HTMLCanvasElement>(null)
  const reveal = useRef<ViewTransition>()
  const [playing, setPlaying] = useState(false)
  const previous = useRef(dark)
  const startX = useRef(0)
  const dragged = useRef(false)
  const [phase, setPhase] = useState<number>()

  useEffect(() => {
    const from = previous.current
    previous.current = dark
    if (skipMotion !== false) {
      reveal.current?.skipTransition()
      setPlaying(false)
    } else if (from != null && dark != null && from !== dark) {
      // Also cover changes from Settings and the operating system.
      setPlaying(true)
    }
  }, [dark, skipMotion])

  useEffect(() => {
    if (!playing || skipMotion || !sky.current || !sun.current || dark == null)
      return
    const stop = animateEclipse(sky.current, sun.current, dark)
    const timer = window.setTimeout(() => setPlaying(false), ECLIPSE_DURATION)
    return () => {
      window.clearTimeout(timer)
      stop?.()
    }
  }, [playing, dark, skipMotion])

  useEffect(() => () => reveal.current?.skipTransition(), [])

  function changeScheme(next: boolean) {
    const update = () => setScheme(next ? 'dark' : 'light')
    if (skipMotion !== false || !document.startViewTransition || !sun.current) {
      update()
      return
    }

    // Capture the old page (including EPUB frames) before changing the shared
    // scheme. The switch and the canvas remain live above both page layers.
    const root = document.documentElement
    const rect = sun.current.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    root.style.setProperty('--eclipse-origin', `${x}px ${y}px`)
    root.dataset.eclipse = 'capture'
    const transition = document.startViewTransition(() => {
      root.dataset.eclipse = next ? 'night' : 'day'
      flushSync(() => {
        setPlaying(true)
        update()
      })
    })
    reveal.current = transition
    // Discard the snapshot as soon as the reader interacts with the page.
    const skip = () => transition.skipTransition()
    window.addEventListener('pointerdown', skip, true)
    window.addEventListener('wheel', skip, { capture: true, passive: true })
    void transition.finished.then(() => {
      window.removeEventListener('pointerdown', skip, true)
      window.removeEventListener('wheel', skip, true)
      if (reveal.current !== transition) return
      reveal.current = undefined
      delete root.dataset.eclipse
      root.style.removeProperty('--eclipse-origin')
    })
  }

  return (
    <>
      <button
        className={styles.switch}
        type="button"
        role="switch"
        aria-checked={!!dark}
        aria-label={t('dark_mode')}
        title={t(dark ? 'light_mode' : 'dark_mode')}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          startX.current = e.clientX
          dragged.current = false
        }}
        onPointerMove={(e) => {
          if (!e.isPrimary || !e.currentTarget.hasPointerCapture(e.pointerId))
            return
          const dx = e.clientX - startX.current
          if (!dragged.current && Math.abs(dx) < 4) return
          dragged.current = true
          const travel = e.currentTarget.clientWidth / 2
          setPhase(Math.max(0, Math.min(1, (dark ? 1 : 0) + dx / travel)))
        }}
        onPointerUp={(e) => {
          if (!e.isPrimary || phase == null) return
          const next = phase >= 0.5
          if (next !== dark) changeScheme(next)
          setPhase(undefined)
        }}
        onLostPointerCapture={() => setPhase(undefined)}
        onClick={(e) => {
          // Pointer capture also produces a click after a drag. Keyboard clicks
          // have no pointer sequence and should always toggle the switch.
          if (e.detail && dragged.current) return
          changeScheme(!dark)
        }}
      >
        <span
          aria-hidden="true"
          className={styles.track}
          data-dragging={phase != null}
          style={{ '--phase': phase } as React.CSSProperties}
        >
          <span className={styles.night} />
          <span ref={sun} className={styles.sun} />
          <span className={styles.moon} />
        </span>
      </button>
      {playing &&
        createPortal(
          <canvas
            ref={sky}
            className={styles.sky}
            aria-hidden="true"
            data-testid="eclipse-sky"
          />,
          document.body,
        )}
    </>
  )
}
