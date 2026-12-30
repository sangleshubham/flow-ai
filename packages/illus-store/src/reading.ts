import { liveQuery } from 'dexie'
import { z } from 'zod'
import type { IllusDb } from './db.ts'

// This bounded history lives in settings, outside the cache file and the AI request log.
const point = z
  .string()
  .max(4096)
  .regex(/^epubcfi\(\/[^!,]+!\/[^,]+:\d+\)$/)
const span = z.object({ start: point, end: point })
export type ReadingSpan = z.infer<typeof span>
const memory = z.object({
  version: z.literal(1),
  revision: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  previous: z.array(span).max(20),
  current: z.array(span).max(20),
  manual: z.array(span).min(1).max(2).nullable(),
})
export type ReadingRecord = z.infer<typeof memory>
const question = z.object({
  id: z.string().min(1),
  text: z.string().trim().min(1).max(1000),
  span,
})
export type SavedQuestion = z.infer<typeof question>

export function emptyMemory(): ReadingRecord {
  return {
    version: 1,
    revision: 0,
    updatedAt: 0,
    previous: [],
    current: [],
    manual: null,
  }
}
export function freezeSession(record: ReadingRecord): ReadingRecord {
  return record.current.length
    ? { ...record, previous: record.current, current: [] }
    : record
}
export function recapSpans(record: ReadingRecord): ReadingSpan[] {
  return (
    record.manual ?? (record.previous.length ? record.previous : record.current)
  )
}

export function advanceMemory(
  record: ReadingRecord,
  next: ReadingSpan,
  now: number,
): ReadingRecord {
  if (record.manual) return record
  const history =
    now - record.updatedAt >= 30 * 60_000 ? freezeSession(record) : record
  const current = history.current.slice()
  const last = current.at(-1)
  if (last?.end === next.start)
    current[current.length - 1] = { start: last.start, end: next.end }
  else current.push(next)
  return { ...history, current: current.slice(-20), updatedAt: now }
}

export function markMemory(
  record: ReadingRecord,
  selected: ReadingSpan,
  pageStart: string | undefined,
  now: number,
): ReadingRecord {
  // Never infer the unselected stretch between the start of the page and the mark.
  const last = record.current.at(-1)
  const manual =
    last && last.end === pageStart && now - record.updatedAt < 30 * 60_000
      ? [last, selected]
      : [selected]
  return { ...record, manual, updatedAt: now }
}

const prefix = (id: string) => 'reading:' + encodeURIComponent(id) + ':'
export async function clearBookMemory(db: IllusDb, ids: readonly string[]) {
  await db.settings.where('key').startsWithAnyOf(ids.map(prefix)).delete()
}

export function readingStore(db: IllusDb, localId: string, edition: string) {
  const key = prefix(localId) + encodeURIComponent(edition)
  const questionPrefix = key + ':questions:'
  const questionKey = (account: string) => {
    if (!account) throw new Error('No account')
    return questionPrefix + encodeURIComponent(account)
  }
  async function value(key: string) {
    return ((await db.settings.get(key)) as { value: unknown } | undefined)
      ?.value
  }
  async function read() {
    const data = await value(key)
    return data === undefined ? emptyMemory() : memory.parse(data)
  }
  async function questions(account: string) {
    return z
      .array(question)
      .max(3)
      .parse((await value(questionKey(account))) ?? [])
  }
  function save(next: ReadingRecord, erase = false) {
    return db.transaction('rw', db.settings, async () => {
      if ((await read()).revision !== next.revision) return null
      const value = memory.parse({ ...next, revision: next.revision + 1 })
      if (erase)
        await db.settings.where('key').startsWith(questionPrefix).delete()
      await db.settings.put({ key, value })
      return value
    })
  }
  return {
    read,
    save,
    // Keep a revision tombstone so another tab cannot re-save the cleared record.
    clear: (revision: number) => save({ ...emptyMemory(), revision }, true),
    watch: (next: (record: ReadingRecord) => void, error: () => void) =>
      liveQuery(read).subscribe({ next, error }),
    questions,
    saveQuestion(account: string, revision: number, item: SavedQuestion) {
      return db.transaction('rw', db.settings, async () => {
        if ((await read()).revision !== revision) return false
        const value = [
          question.parse(item),
          ...(await questions(account)),
        ].slice(0, 3)
        await db.settings.put({ key: questionKey(account), value })
        return true
      })
    },
    deleteQuestion(account: string, id: string) {
      return db.transaction('rw', db.settings, async () => {
        const value = (await questions(account)).filter((q) => q.id !== id)
        const key = questionKey(account)
        if (value.length) await db.settings.put({ key, value })
        else await db.settings.delete(key)
      })
    },
  }
}
