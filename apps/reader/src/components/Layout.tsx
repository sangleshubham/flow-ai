import clsx from 'clsx'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/router'
import { ComponentProps, useEffect, useState } from 'react'
import { IconType } from 'react-icons'
import {
  FiAlignLeft,
  FiBookOpen,
  FiChevronLeft,
  FiClock,
  FiEdit3,
  FiImage,
  FiLogIn,
  FiMoon,
  FiSearch,
  FiSettings,
  FiSun,
  FiType,
  FiX,
} from 'react-icons/fi'

import {
  type Action,
  useAction,
  useBackground,
  useColorScheme,
  useMobile,
  useTranslation,
} from '../hooks'
import { GuestContext, useGuestPreference } from '../hooks/useGuest'
import { reader, useReaderSnapshot } from '../models'

import { FlowLogo } from './FlowLogo'
import { SplitView, useSplitViewItem } from './base'
import { Settings } from './pages'
import { AnnotationView } from './viewlets/AnnotationView'
import { ImageView } from './viewlets/ImageView'
import { SearchView } from './viewlets/SearchView'
import { ThemeView } from './viewlets/ThemeView'
import { TimelineView } from './viewlets/TimelineView'
import { TocView } from './viewlets/TocView'
import { TypographyView } from './viewlets/TypographyView'

const IllustratePane = dynamic(
  () => import('../illustrate/IllustratePane').then((m) => m.IllustratePane),
  {
    ssr: false,
    loading: ({ error }) =>
      error ? (
        <p role="alert">Illustrate could not load: {error.message}</p>
      ) : null,
  },
)

export const Layout: React.FC<React.PropsWithChildren> = ({ children }) => {
  const mobile = useMobile()
  const { locale, defaultLocale } = useRouter()
  const guest = useGuestPreference()
  const [toggleSlot, setToggleSlot] = useState<HTMLDivElement | null>(null)
  const { focusedTab, focusedBookTab } = useReaderSnapshot()
  const reading = !!focusedBookTab
  const { dark, setScheme } = useColorScheme()
  const t = useTranslation()
  const [action, setAction] = useAction()

  useEffect(() => {
    setAction(reading && window.innerWidth >= 1260 ? 'toc' : undefined)
  }, [reading, setAction])

  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 1099px)')
    const dismiss = () => setAction(undefined)
    narrow.addEventListener('change', dismiss)
    return () => narrow.removeEventListener('change', dismiss)
  }, [setAction])

  useEffect(() => {
    if (!action) return
    function close(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented) setAction(undefined)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [action, setAction])

  return (
    <div
      id="layout"
      className="select-none"
      data-reading={reading}
      data-sidebar={!!action && reading}
    >
      <header className="masthead">
        <div className="masthead-start">
          {focusedTab ? (
            <button className="back-library" onClick={() => reader.clear()}>
              <FlowLogo className="flow-logo" />
              <FiChevronLeft size={17} />
              {t('toc.library')}
            </button>
          ) : (
            <FlowLogo className="flow-logo" />
          )}
        </div>
        {focusedTab && (
          <div className="masthead-title">
            {reading && <FiBookOpen size={17} />}
            <span className="truncate">
              {focusedBookTab?.book.metadata?.title ||
                (reading ? focusedTab.title : t('settings.title'))}
            </span>
          </div>
        )}
        <div className="masthead-tools">
          <button
            className="tool"
            aria-label={dark ? 'Light mode' : 'Dark mode'}
            title={dark ? 'Light mode' : 'Dark mode'}
            onClick={() => setScheme(dark ? 'light' : 'dark')}
          >
            {dark ? <FiSun /> : <FiMoon />}
          </button>
          {!focusedTab || reading ? (
            <button
              className="tool"
              title={t('settings.title')}
              aria-label={t('settings.title')}
              onClick={() => reader.addTab(Settings)}
            >
              <FiSettings />
            </button>
          ) : (
            <button
              className="tool"
              title={t('action.close')}
              aria-label={t('action.close')}
              onClick={() =>
                reader.removeTab(reader.focusedGroup!.selectedIndex)
              }
            >
              <FiX />
            </button>
          )}
          {guest && guest !== 'local' && (
            <a
              className="guest-signin"
              aria-label={
                guest === 'chatgpt' ? 'Sign in with ChatGPT' : 'Sign in'
              }
              href={
                locale && locale !== defaultLocale
                  ? `/${locale}/login`
                  : '/login'
              }
              title={
                guest === 'chatgpt'
                  ? 'Sign in with ChatGPT to enable illustrations'
                  : 'Sign in'
              }
            >
              <FiLogIn aria-hidden="true" />
              <span>
                Sign in{guest === 'chatgpt' && <span> with ChatGPT</span>}
              </span>
            </a>
          )}
          {!guest && <div ref={setToggleSlot} />}
        </div>
      </header>
      {mobile !== undefined && guest !== undefined && (
        <GuestContext.Provider value={guest}>
          <SplitView>
            <ActivityBar />
            <SideBar />
            <Reader>{children}</Reader>
            {!guest && <IllustratePane toggleSlot={toggleSlot} />}
          </SplitView>
        </GuestContext.Provider>
      )}
    </div>
  )
}

const viewActions: { name: Action; Icon: IconType; View: React.FC<any> }[] = [
  { name: 'toc', Icon: FiAlignLeft, View: TocView },
  { name: 'search', Icon: FiSearch, View: SearchView },
  { name: 'annotation', Icon: FiEdit3, View: AnnotationView },
  { name: 'image', Icon: FiImage, View: ImageView },
  { name: 'timeline', Icon: FiClock, View: TimelineView },
  { name: 'typography', Icon: FiType, View: TypographyView },
  { name: 'theme', Icon: FiSun, View: ThemeView },
]

const ActivityBar: React.FC = () => {
  const [action, setAction] = useAction()
  const t = useTranslation()
  const { focusedBookTab } = useReaderSnapshot()
  useSplitViewItem(ActivityBar, { preferredSize: 60, minSize: 60, maxSize: 60 })
  if (!focusedBookTab) return null
  return (
    <nav className="ActivityBar" aria-label="Reading tools">
      {viewActions.map(({ name, Icon }) => {
        const title = t(`${name}.title`)
        return (
          <button
            key={name}
            className="tool"
            title={title}
            aria-label={title}
            aria-pressed={action === name}
            onClick={() => setAction(action === name ? undefined : name)}
          >
            <Icon />
          </button>
        )
      })}
    </nav>
  )
}

const SideBar: React.FC = () => {
  const [action, setAction] = useAction()
  const t = useTranslation()
  const { focusedBookTab } = useReaderSnapshot()
  const { size } = useSplitViewItem(SideBar, {
    preferredSize: 258,
    minSize: 206,
    maxSize: 440,
    visible: !!action && !!focusedBookTab,
  })
  if (!focusedBookTab) return null
  return (
    <>
      {action && (
        <button
          className="sidebar-shade"
          aria-label="Dismiss sidebar"
          onClick={() => setAction(undefined)}
        />
      )}
      <aside
        className={clsx('SideBar flex flex-col', !action && '!hidden')}
        style={{ width: size }}
      >
        <button
          className="tool sidebar-close"
          aria-label="Close sidebar"
          onClick={() => setAction(undefined)}
        >
          <FiX />
        </button>
        {viewActions.map(({ name, View }) => (
          <View
            key={name}
            name={t(`${name}.title`)}
            title={t(`${name}.title`)}
            className={clsx(name !== action && '!hidden')}
          />
        ))}
      </aside>
    </>
  )
}

const Reader: React.FC<ComponentProps<'div'>> = ({ className, ...props }) => {
  useSplitViewItem(Reader)
  const [bg] = useBackground()
  return (
    <div
      className={clsx('Reader flex-1 overflow-hidden', bg, className)}
      {...props}
    />
  )
}
