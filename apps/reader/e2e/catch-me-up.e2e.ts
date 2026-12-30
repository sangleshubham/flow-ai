import { join } from 'node:path'

import { expect, test, type Page } from '@playwright/test'

import { signIn } from './env'

const book = join(__dirname, '../../../fixtures/books/synthetic.epub')
const excerpt = [
  'A replicated log keeps every server in agreement about the order of commands.',
  'Each server applies committed commands to its state machine in log order.',
  'The leader sends heartbeats so that followers know it is still alive.',
].join(' ')
const later =
  'When a follower misses heartbeats it starts an election for a new term.'
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })
const chapter = (page: Page) => page.frameLocator('.epub-view iframe').first()

test.use({ viewport: { width: 1440, height: 900 } })
test.beforeEach(async ({ page, context }) => {
  test.setTimeout(60_000)
  await signIn(context)
  await page.goto('/')
  await button(page, 'Settings').click()
  const flag = page.getByRole('checkbox', { name: /^Catch me up/ })
  await expect(flag).not.toBeChecked()
  await flag.check()
  await page.locator('.back-library').click()
  await page.locator('input[type=file]').setInputFiles(book)
  await page.locator('.featured-book').click()
  await expect(chapter(page).locator('body')).toContainText(
    'This synthetic book exists',
  )
})

async function jump(page: Page, href: string) {
  await page.evaluate(
    (href) => window.reader.focusedBookTab!.display(href, false),
    href,
  )
  await page.waitForFunction(
    (href) => window.reader.focusedBookTab?.location?.start.href.endsWith(href),
    href,
  )
}

async function reopen(page: Page) {
  await page.reload()
  await page.locator('.featured-book').click()
  await expect(chapter(page).locator('body')).toBeVisible()
}

async function selectBackwards(page: Page) {
  await jump(page, 'ch03.xhtml')
  const paragraph = chapter(page).locator('#s3-1 + p')
  await expect(paragraph).toContainText(excerpt + ' ' + later)
  await paragraph.evaluate((p, end) => {
    const node = p.firstChild!
    window.getSelection()!.setBaseAndExtent(node, end, node, 0)
    p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  }, excerpt.length)
}

async function mark(page: Page) {
  await selectBackwards(page)
  await button(page, 'Read up to here').click()
  await expect(button(page, 'Undo')).toBeVisible()
}

async function generate(page: Page) {
  await button(page, 'Catch me up').click()
  await expect(page.getByText('Marked by you', { exact: true })).toBeVisible()
  await expect(page.getByText(/still alive\./).first()).toBeVisible()
  await button(page, 'Generate recap').click()
}

test('a backward mark survives reflow and reopening, with only the marked text sent to replay', async ({
  page,
}) => {
  const requests: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/llm')) requests.push(request.postData()!)
  })
  await mark(page)
  await page.evaluate(() =>
    window.reader.focusedBookTab!.updateBook({
      configuration: { typography: { fontSize: '24px' } },
    }),
  )
  await expect(chapter(page).locator('#s3-1 + p')).toHaveCSS(
    'font-size',
    '24px',
  )
  // The ordinary bookmark and the reader's explicit stopping point are independent.
  await jump(page, 'ch01.xhtml')
  await reopen(page)
  await expect(chapter(page).locator('#ch1')).toBeVisible()
  expect(requests).toEqual([])
  await generate(page)
  await expect(
    page.getByText(/^The servers use a replicated log/),
  ).toBeVisible()
  expect(requests).toHaveLength(1)
  const raw = requests[0]!
  expect(raw).not.toMatch(
    /election|oversized|chapter|Section Without Subheadings|misses heartbeats/i,
  )
  expect(JSON.parse(raw)).toMatchObject({
    role: 'catch-me-up',
    promptVersion: '1.0.0',
    schemaName: 'CatchMeUpAnswer',
    prefix: '',
    body: JSON.stringify({ excerpts: [{ blockId: 'r1', text: excerpt }] }),
  })
  await page.getByRole('button', { name: /^Source 1/ }).press('Enter')
  const source = page.locator('.epub-view svg g.illus-recap-source')
  await expect(source).toBeVisible()
  expect(
    await source.evaluate((el) =>
      window.reader
        .focusedBookTab!.rendition!.getRange(el.getAttribute('data-epubcfi')!)
        .toString(),
    ),
  ).toBe(excerpt.split('. ')[0] + '.')
  await button(page, 'Back to my place').press('Enter')
  const marker = page.locator('.epub-view svg g.illus-recap-return')
  await expect(marker).toBeVisible()
  expect(
    await marker.evaluate(
      (el) =>
        window.reader.focusedBookTab!.rendition!.getRange(
          el.getAttribute('data-epubcfi')!,
        ).endOffset,
    ),
  ).toBe(excerpt.length)
  expect(requests).toHaveLength(1)
})

test('a real sentence beyond the cutoff cannot support a recap', async ({
  page,
}) => {
  await mark(page)
  await reopen(page)
  await page.route('**/api/llm', (route) => {
    const claim = {
      text: 'Unsupported recap',
      citations: [{ blockId: 'r1', quote: later }],
    }
    return route.fulfill({
      json: {
        ok: true,
        model: 'test',
        effort: 'medium',
        latencyMs: 0,
        usage: { input: 1, output: 1, cachedInput: 0 },
        data: { points: [claim], keyIdea: claim },
      },
    })
  })
  await generate(page)
  await expect(page.locator('.recap-panel').getByRole('alert')).toContainText(
    /supporting passage/i,
  )
  await expect(page.getByText('Unsupported recap')).toHaveCount(0)
  await button(page, 'Continue here').click()
  await expect(page.locator('.illus-recap-return')).toBeVisible()
})

// Only read the persisted boundary. Exercise all writes through the reader.
async function memory(page: Page) {
  return page.evaluate(async () => {
    type Span = { start: string; end: string }
    type Memory = { current: Span[]; manual: Span[] | null }
    const id = window.reader.focusedBookTab!.book.id
    return new Promise<Memory | undefined>((resolve, reject) => {
      const open = indexedDB.open('illus')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const values = db
          .transaction('settings')
          .objectStore('settings')
          .getAll()
        values.onerror = () => reject(values.error)
        values.onsuccess = () =>
          resolve(
            values.result.find((row) =>
              row.key.startsWith('reading:' + id + ':'),
            )?.value,
          )
        db.close()
      }
    })
  })
}

test('with Illustrate closed only the deliberate turn counts, leaving the chapter gap unread', async ({
  page,
}) => {
  await jump(page, 'ch01.xhtml')
  await jump(page, 'ch03.xhtml')
  await expect(button(page, 'Open Illustrate')).toBeVisible()
  const location = () =>
    page.evaluate(() => window.reader.focusedBookTab!.location!.start.cfi)
  const start = await location()
  // The reader requires five seconds of active foreground reading before a turn.
  await page.waitForTimeout(5500)
  await button(page, 'Next page').click()
  await expect.poll(location).not.toBe(start)
  const end = await location()
  await button(page, 'Next page').click()
  await expect.poll(location).not.toBe(end)
  await expect
    .poll(async () => (await memory(page))?.current)
    .toEqual([{ start, end }])
  await reopen(page)
  await button(page, 'Catch me up').click()
  await expect(
    page.getByText('Estimated from page turns', { exact: true }),
  ).toBeVisible()
})

test('undo restores an empty boundary and clear leaves the ordinary bookmark usable', async ({
  page,
}) => {
  await mark(page)
  await button(page, 'Undo').click()
  await expect.poll(async () => (await memory(page))?.manual ?? null).toBeNull()
  await reopen(page)
  await button(page, 'Catch me up').click()
  await expect(button(page, 'Set my stopping point')).toBeVisible()
  await expect(button(page, 'Generate recap')).toHaveCount(0)
  await reopen(page)
  await mark(page)
  await reopen(page)
  await button(page, 'Catch me up').click()
  await button(page, 'Clear reading memory').click()
  await button(page, 'Confirm clear').click()
  await expect.poll(async () => (await memory(page))?.manual ?? null).toBeNull()
  await reopen(page)
  await expect(chapter(page).locator('#s3-1')).toBeVisible()
})

test('saved questions require explicit action and stay scoped to the signed-in account', async ({
  page,
}) => {
  let sub = 'alice'
  await page.route('**/auth/chatgpt/status', (route) =>
    route.fulfill({
      json: { ok: true, configured: true, signedIn: true, sub },
    }),
  )
  await reopen(page)
  await mark(page)
  const question = 'What happens when a follower misses heartbeats?'
  await button(page, 'Ask book').click()
  const input = page.getByRole('textbox', { name: 'Question about this book' })
  await input.fill(question)
  await button(page, 'Send question').click()
  await button(page, 'Save question for recap').click()
  await expect(
    page.getByText(/question saved|saved for recap/i).first(),
  ).toBeVisible()
  await reopen(page)
  await button(page, 'Catch me up').click()
  await expect(page.getByText(question, { exact: true })).toHaveCount(0)
  await button(page, 'Show saved questions').click({ timeout: 5000 })
  await expect(page.getByText(question, { exact: true })).toBeVisible()
  await expect(page.getByText(/starts an election/)).toHaveCount(0)
  sub = 'bob'
  await reopen(page)
  await button(page, 'Catch me up').click()
  await button(page, 'Show saved questions').click({ timeout: 5000 })
  await expect(page.getByText(/no saved questions/i)).toBeVisible()
  await expect(page.getByText(question, { exact: true })).toHaveCount(0)
})

test('a guest in the same browser cannot use the enabled recap controls', async ({
  page,
  context,
}) => {
  await mark(page)
  await context.clearCookies()
  await page.goto('/login')
  await page.getByRole('button', { name: /Skip sign-in/ }).click()
  await page.locator('.featured-book').click()
  await expect(chapter(page).locator('body')).toBeVisible()
  await expect(button(page, 'Catch me up')).toHaveCount(0)
  await selectBackwards(page)
  await expect(button(page, 'Copy')).toBeVisible()
  await expect(button(page, 'Read up to here')).toHaveCount(0)
})

test('the mobile library opens a local preview and supports keyboard navigation to and from a source', async ({
  page,
}) => {
  await mark(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(button(page, 'Continue reading')).toBeVisible()
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/api/llm')) requests.push(r.postData()!)
  })
  await button(page, 'Catch me up').press('Enter')
  await expect(page.locator('.recap-panel blockquote')).toContainText(
    'still alive.',
  )
  expect(requests).toHaveLength(0)
  await button(page, 'Generate recap').press('Enter')
  const source = page.getByRole('button', { name: /^Source 1/ })
  await expect(source).toBeVisible()
  expect(
    await page
      .locator('.recap-panel')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true)
  await source.press('Enter')
  await expect(page.locator('.illus-recap-source')).toBeVisible()
  await button(page, 'Back to my place').press('Enter')
  await expect(page.locator('.illus-recap-return')).toBeVisible()
  expect(requests).toHaveLength(1)
})

test('a mark moved earlier in a second tab invalidates the open recap', async ({
  page,
  context,
}) => {
  await mark(page)
  await generate(page)
  await expect(
    page.getByText(/^The servers use a replicated log/),
  ).toBeVisible()
  const second = await context.newPage()
  await second.goto('/')
  await button(second, 'Continue reading').click()
  const paragraph = chapter(second).locator('#s3-1 + p')
  await expect(paragraph).toContainText(excerpt)
  await paragraph.evaluate((p, end) => {
    const node = p.firstChild!
    window.getSelection()!.setBaseAndExtent(node, 0, node, end)
    p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  }, excerpt.indexOf('.') + 1)
  await button(second, 'Read up to here').click()
  await expect(button(second, 'Undo')).toBeVisible()
  await page.bringToFront()
  await expect(page.locator('.recap-panel blockquote')).toContainText(
    'order of commands.',
  )
  await expect(page.getByText(/^The servers use a replicated log/)).toHaveCount(
    0,
  )
  await expect(page.locator('.recap-panel')).not.toContainText('still alive.')
})

test('cancel and offline fallback leave the local return marker usable', async ({
  page,
  context,
}) => {
  await mark(page)
  let finish!: () => void
  const release = new Promise<void>((resolve) => {
    finish = resolve
  })
  await page.route('**/api/llm', async (route) => {
    await release
    await route.abort()
  })
  const requested = page.waitForRequest('**/api/llm')
  await generate(page)
  await requested
  await button(page, 'Cancel recap').click()
  finish()
  await expect(button(page, 'Generate recap')).toBeVisible()
  await context.setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  await button(page, 'Generate recap').click()
  await expect(page.locator('.recap-panel').getByRole('alert')).toContainText(
    /internet/,
  )
  await button(page, 'Continue here').click()
  await expect(page.locator('.illus-recap-return')).toBeVisible()
})
