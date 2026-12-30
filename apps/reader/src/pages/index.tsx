import { useBoolean } from '@literal-ui/hooks'
import { useLiveQuery } from 'dexie-react-hooks'
import Head from 'next/head'
import { useRouter } from 'next/router'
import React, { useEffect } from 'react'
import {
  FiArrowRight,
  FiBookOpen,
  FiCheck,
  FiCheckSquare,
  FiDownload,
  FiPlus,
  FiSearch,
  FiTrash2,
  FiUpload,
} from 'react-icons/fi'
import { useSet } from 'react-use'

import { ReaderGridView, DropZone } from '../components'
import { BookRecord, CoverRecord, db } from '../db'
import { handleFiles } from '../file'
import {
  useDisablePinchZooming,
  useLibrary,
  useMobile,
  useTranslation,
} from '../hooks'
import { useGuest } from '../hooks/useGuest'
import {
  forgetReadingMemory,
  useRecapEnabled,
} from '../illustrate/readingMemory'
import { reader, useReaderSnapshot } from '../models'
import { pack } from '../sync'

const placeholder = `data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect fill="gray" fill-opacity="0" width="1" height="1"/></svg>`

export default function Index() {
  const { focusedTab } = useReaderSnapshot()
  const router = useRouter()

  useDisablePinchZooming()

  useEffect(() => {
    if ('launchQueue' in window && 'LaunchParams' in window) {
      window.launchQueue.setConsumer((params) => {
        console.log('launchQueue', params)
        if (params.files.length) {
          Promise.all(params.files.map((f) => f.getFile()))
            .then((files) => handleFiles(files))
            .then((books) => books.forEach((b) => reader.addTab(b)))
        }
      })
    }
  }, [])

  useEffect(() => {
    router.beforePopState(({ url }) => {
      if (url === '/') {
        reader.clear()
      }
      return true
    })
  }, [router])

  return (
    <>
      <Head>
        {/* https://github.com/microsoft/vscode/blob/36fdf6b697cba431beb6e391b5a8c5f3606975a1/src/vs/code/browser/workbench/workbench.html#L16 */}
        {/* Disable pinch zooming */}
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0, user-scalable=no"
        />
        <title>{focusedTab?.title ?? 'Flow AI'}</title>
      </Head>
      <ReaderGridView />
      <Library />
    </>
  )
}

const Library: React.FC = () => {
  const guest = useGuest()
  const books = useLibrary()
  const covers = useLiveQuery(() => db?.covers.toArray() ?? [])
  const t = useTranslation('home')

  const [search, setSearch] = React.useState('')
  const [error, setError] = React.useState('')
  const [select, toggleSelect] = useBoolean(false)
  const [selectedBookIds, { add, has, toggle, reset }] = useSet<string>()

  const { groups } = useReaderSnapshot()

  useEffect(() => {
    if (!select) reset()
  }, [reset, select])

  if (groups.length) return null
  if (!books) return null

  const results = books
    .filter((b) =>
      [b.name, b.metadata?.title, b.metadata?.creator]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))

  const featured =
    !select && !search.trim()
      ? results.find((book) => book.cfi && (book.percentage ?? 0) < 1) ??
        results[0]
      : undefined
  const remaining = results.filter((book) => book !== featured)
  const allSelected =
    results.length > 0 && results.every((book) => has(book.id))

  async function upload(files: FileList) {
    if (!files.length) return
    setSearch('')
    setError('')
    try {
      const added = await handleFiles(files)
      if (
        !added.length &&
        !Array.from(files).some((f) => f.name.toLowerCase().endsWith('.zip'))
      )
        setError('Choose an EPUB book or an exported ZIP library.')
    } catch {
      setError(
        'Could not open this file. Check that it’s a valid EPUB or library export.',
      )
    }
  }
  const picker = (
    <label className="flow-button library-picker">
      {books.length ? <FiPlus size={18} /> : <FiUpload size={18} />}{' '}
      {t('import')} EPUB
      <input
        type="file"
        multiple
        accept=".epub,.zip,application/epub+zip,application/epub,application/zip"
        onChange={async (e) => {
          const input = e.currentTarget
          if (input.files) await upload(input.files)
          input.value = ''
        }}
      />
    </label>
  )
  return (
    <DropZone
      className="library scroll h-full"
      onDrop={(e) => void upload(e.dataTransfer.files)}
    >
      <main>
        <div className="shelf-bar">
          <div className="shelf-title">
            <h1>My library</h1>
            {!!books.length && (
              <span aria-live="polite">
                {results.length} {results.length === 1 ? 'book' : 'books'}
              </span>
            )}
          </div>
          {books.length > 0 && (
            <div className="shelf-actions">
              <label className="shelf-search">
                <FiSearch size={17} />
                <input
                  type="search"
                  aria-label="Search books"
                  placeholder="Search title or author"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    reset()
                  }}
                />
              </label>
              {select ? (
                <>
                  <button
                    onClick={() =>
                      allSelected ? reset() : results.forEach((b) => add(b.id))
                    }
                  >
                    {t(allSelected ? 'deselect_all' : 'select_all')}
                  </button>
                  <button
                    disabled={!selectedBookIds.size}
                    onClick={async () => {
                      const ids = [...selectedBookIds]
                      if (
                        !db ||
                        !window.confirm(
                          `Delete ${ids.length} selected book(s) and their annotations from this device?`,
                        )
                      )
                        return
                      await db.transaction(
                        'rw',
                        db.books,
                        db.covers,
                        db.files,
                        async () => {
                          await db!.books.bulkDelete(ids)
                          await db!.covers.bulkDelete(ids)
                          await db!.files.bulkDelete(ids)
                        },
                      )
                      try {
                        await forgetReadingMemory(ids)
                      } catch {
                        setError(
                          'Books deleted. Could not clear their reading memory.',
                        )
                      }
                      toggleSelect()
                    }}
                  >
                    <FiTrash2 />
                    {t('delete')} ({selectedBookIds.size})
                  </button>
                </>
              ) : (
                <button onClick={pack}>
                  <FiDownload />
                  {t('export')}
                </button>
              )}
              <button onClick={toggleSelect}>
                <FiCheckSquare />
                {t(select ? 'cancel' : 'select')}
              </button>
              {!select && picker}
            </div>
          )}
        </div>
        {guest && guest !== 'local' && (
          <p className="guest-note">
            {guest === 'chatgpt'
              ? 'Sign in with ChatGPT to enable illustrations.'
              : 'Sign in to enable illustrations.'}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {books.length ? (
          <>
            {featured && (
              <Book
                book={featured}
                covers={covers}
                featured
                select={false}
                selected={false}
                toggle={toggle}
              />
            )}
            {featured && remaining.length > 0 && (
              <h2 className="shelf-heading">More books</h2>
            )}
            <ul className="shelf">
              {remaining.map((book) => (
                <Book
                  key={book.id}
                  book={book}
                  covers={covers}
                  select={!!select}
                  selected={has(book.id)}
                  toggle={toggle}
                />
              ))}
            </ul>
            {!results.length && (
              <p>No books found. Try a different title or author.</p>
            )}
          </>
        ) : (
          <section className="empty-shelf">
            <div className="shelf-art" aria-hidden="true" />
            <div className="empty-copy">
              <h2>
                Open your
                <br />
                <em>first book.</em>
              </h2>
              <p>
                Drop an EPUB here to start reading.{' '}
                {!guest &&
                  'Choose Illustrate in the reader to turn a passage into an interactive diagram.'}
              </p>
              {picker}
              <small>Books are stored in this browser.</small>
            </div>
          </section>
        )}
      </main>
    </DropZone>
  )
}

interface BookProps {
  book: BookRecord
  covers?: CoverRecord[]
  featured?: boolean
  select: boolean
  selected: boolean
  toggle: (id: string) => void
}
const Book: React.FC<BookProps> = ({
  book,
  covers,
  featured,
  select,
  selected,
  toggle,
}) => {
  const router = useRouter()
  const mobile = useMobile()
  const cover = covers?.find((c) => c.id === book.id)?.cover
  const title = book.metadata?.title || book.name
  const percent = Math.round((book.percentage ?? 0) * 100)
  const started = !!book.cfi || percent > 0
  const Container = featured ? 'section' : 'li'
  const offerRecap = useRecapEnabled() && featured && started
  async function open(recap = false) {
    if (select) return toggle(book.id)
    if (mobile) await router.push('/_')
    reader.addTab(book)
    if (recap && reader.focusedBookTab) reader.focusedBookTab.recapOpen = true
  }
  const Tile = offerRecap ? 'div' : 'button'
  return (
    <Container>
      <Tile
        className={featured ? 'shelf-book featured-book' : 'shelf-book'}
        title={book.name}
        aria-pressed={select ? selected : undefined}
        onClick={offerRecap ? undefined : () => void open()}
      >
        <span className="book-cover">
          <img src={cover ?? placeholder} alt="Cover" draggable={false} />
          {!cover && <span>{title}</span>}
          {select && (
            <span className="book-check">{selected && <FiCheck />}</span>
          )}
        </span>
        <span className="book-details">
          {featured && (
            <span className="book-status">
              <FiBookOpen size={16} />
              {percent === 100
                ? 'Finished'
                : started
                ? 'Currently reading'
                : 'Recently added'}
            </span>
          )}
          <strong>{title}</strong>
          {book.metadata?.creator && (
            <span className="book-author">{book.metadata.creator}</span>
          )}
          {started && (
            <span className="book-progress">
              <progress
                aria-label="Reading progress"
                value={percent}
                max={100}
              />
              {percent}%
            </span>
          )}
        </span>
        {offerRecap ? (
          <div className="book-open recap-actions">
            <button className="flow-button" onClick={() => void open()}>
              Continue reading <FiArrowRight size={17} />
            </button>
            <button className="recap-link" onClick={() => void open(true)}>
              Catch me up
            </button>
          </div>
        ) : (
          featured && (
            <span className="flow-button book-open">
              {started && percent < 100 ? 'Continue reading' : 'Open book'}{' '}
              <FiArrowRight size={17} />
            </span>
          )
        )}
      </Tile>
    </Container>
  )
}
