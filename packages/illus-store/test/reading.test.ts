import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { createDexieRepos, exportCache, openIllusDb } from '../src/index.ts'
import {
  advanceMemory,
  clearBookMemory,
  emptyMemory,
  freezeSession,
  markMemory,
  readingStore,
  recapSpans,
} from '../src/reading.ts'

const span = (a: number, b: number) => ({
  start: `epubcfi(/6/2!/4/2/1:${a})`,
  end: `epubcfi(/6/2!/4/2/1:${b})`,
})
const a = span(0, 10)
const b = span(10, 20)
const c = span(500, 550)
const auto = advanceMemory(emptyMemory(), a, 50)
const fresh = () => openIllusDb({ indexedDB: new IDBFactory(), IDBKeyRange })
const edition = 'fedcba9876543210'

describe('reading sessions', () => {
  it('merges only matching edges, preserving gaps and at most 20 spans', () => {
    const twice = advanceMemory(auto, b, 100)
    expect(recapSpans(twice)).toEqual([span(0, 20)])
    expect(recapSpans(advanceMemory(twice, c, 110))).toEqual([span(0, 20), c])
    let many = auto
    for (let i = 1; i <= 25; i++)
      many = advanceMemory(many, span(i * 100, i * 100 + 10), 200 + i)
    expect(many.current).toHaveLength(20)
    expect(many.current[0]).toEqual(span(600, 610))
  })
  it('freezes one nonempty session on reopen or after 30 minutes away', () => {
    const reopened = freezeSession(freezeSession(auto))
    expect(recapSpans(reopened)).toEqual([a])
    const later = advanceMemory(auto, c, 50 + 30 * 60_000)
    expect(later.previous).toEqual([a])
    expect(later.current).toEqual([c])
    expect(recapSpans(later)).toEqual([a])
    expect(recapSpans(freezeSession(later))).toEqual([c])
  })
  it('pins the ordered selection and only continuous prior tracking until reset', () => {
    const marked = markMemory(auto, span(13, 18), a.end, 500)
    expect(recapSpans(marked)).toEqual([a, span(13, 18)])
    expect(advanceMemory(marked, c, 900)).toEqual(marked)
    expect(recapSpans(markMemory(marked, c, c.start, 1000))).toEqual([c])
    expect(recapSpans(markMemory(marked, span(2, 5), a.start, 1000))).toEqual([
      span(2, 5),
    ])
    expect(recapSpans({ ...marked, manual: null })).toEqual([a])
  })
})
describe('private local reading settings', () => {
  it('isolates editions, rejects overlapping writes and retains a revision after clear', async () => {
    const db = fresh()
    const store = readingStore(db, 'local', edition)
    const results = await Promise.all([store.save(auto), store.save(auto)])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await readingStore(db, 'local', 'other').read()).toEqual(
      emptyMemory(),
    )
    const saved = await store.read()
    expect(saved.revision).toBe(1)
    expect(await store.clear(saved.revision)).toMatchObject({
      revision: 2,
      current: [],
    })
    expect(await store.save(saved)).toBeNull()
    expect(await store.save(auto)).toBeNull()
  })
  it('stores only three explicit questions per account with a span and excludes them from cache export', async () => {
    const db = fresh()
    const store = readingStore(db, 'local', edition)
    const saved = (await store.save(auto))!
    expect(await store.questions('alice')).toEqual([])
    for (const id of ['1', '2', '3', '4']) {
      expect(
        await store.saveQuestion('alice', saved.revision, {
          id,
          text: 'Secret ' + id,
          span: a,
        }),
      ).toBe(true)
    }
    expect(await store.questions('bob')).toEqual([])
    expect((await store.questions('alice')).map((q) => q.id)).toEqual([
      '4',
      '3',
      '2',
    ])
    expect(
      await (await exportCache(createDexieRepos(db), edition)).text(),
    ).not.toContain('Secret')
    await store.deleteQuestion('alice', '3')
    expect((await store.questions('alice')).map((q) => q.id)).toEqual([
      '4',
      '2',
    ])
    await store.clear(saved.revision)
    expect(await store.questions('alice')).toEqual([])
    expect(
      await store.saveQuestion('alice', saved.revision, {
        id: '5',
        text: 'Secret',
        span: a,
      }),
    ).toBe(false)
  })
  it('removes all editions and questions when deleting a book, leaving others alone', async () => {
    const db = fresh()
    for (const [local, version] of [
      ['local', edition],
      ['local', 'other'],
      ['local2', edition],
    ] as const) {
      const store = readingStore(db, local, version)
      await store.save(auto)
      await store.saveQuestion('alice', 1, { id: '1', text: 'Secret', span: a })
    }
    await clearBookMemory(db, ['local'])
    expect(await db.settings.count()).toBe(2)
    expect(
      await readingStore(db, 'local2', edition).questions('alice'),
    ).toHaveLength(1)
  })
})
