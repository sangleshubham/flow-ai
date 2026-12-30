import { join } from 'node:path'

import { expect, test, type Page } from '@playwright/test'

import { signIn } from './env'

const phrase = 'halves the range on every step'
const sentence = 'The search in Listing 1.1 ' + phrase + '.'
const chapter = (page: Page) => page.frameLocator('.epub-view iframe').first()
const card = (page: Page) => page.getByRole('dialog', { name: 'Explain this' })
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })

test.use({ viewport: { width: 1440, height: 900 } })
test.beforeEach(async ({ page, context }) => {
  test.setTimeout(60_000)
  await signIn(context)
  await page.goto('/')
  await button(page, 'Settings').click()
  const flag = page.getByRole('checkbox', { name: /^Explain this/ })
  await expect(flag).not.toBeChecked()
  await flag.check()
  await page.locator('.back-library').click()
  await page
    .locator('input[type=file]')
    .setInputFiles(join(__dirname, '../../../fixtures/books/synthetic.epub'))
  await page.locator('.featured-book').click()
  await expect(chapter(page).locator('body')).toContainText(
    'This synthetic book exists',
  )
})

async function jump(page: Page, target: string) {
  await page.evaluate(
    (target) => window.reader.focusedBookTab!.display(target, false),
    target,
  )
  await page.waitForFunction(
    (href) => window.reader.focusedBookTab?.location?.start.href.endsWith(href),
    target.split('#')[0]!,
  )
}

async function selectBackwards(page: Page) {
  await jump(page, 'ch01.xhtml#s1-2')
  const paragraph = chapter(page).locator('#s1-2 + p')
  await expect(paragraph).toContainText(sentence)
  await paragraph.evaluate((p, text) => {
    const node = p.firstChild!
    const start = node.textContent!.indexOf(text)
    window
      .getSelection()!
      .setBaseAndExtent(node, start + text.length, node, start)
    p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  }, phrase)
  await expect(button(page, 'Explain')).toBeVisible()
}

async function markerText(page: Page, kind: 'source' | 'return') {
  const mark = page.locator('.epub-view svg g.illus-explain-' + kind)
  await expect(mark).toBeVisible()
  return mark.evaluate((el) =>
    window.reader
      .focusedBookTab!.rendition!.getRange(el.getAttribute('data-epubcfi')!)
      .toString(),
  )
}

test('Explain replays only the chosen perspectives and returns to a backward selection', async ({
  page,
}) => {
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/api/llm')) requests.push(r.postData()!)
  })
  await expect(button(page, 'Open Illustrate')).toBeVisible()
  await selectBackwards(page)
  const selected = await page
    .locator('.epub-view iframe')
    .first()
    .evaluate((frame: HTMLIFrameElement) => {
      const rect = frame
        .contentWindow!.getSelection()!
        .getRangeAt(0)
        .getBoundingClientRect()
      const offset = frame.getBoundingClientRect()
      return {
        left: offset.left + rect.left,
        right: offset.left + rect.right,
        top: offset.top + rect.top,
        bottom: offset.top + rect.bottom,
      }
    })
  expect(requests).toHaveLength(0)
  await button(page, 'Explain').press('Enter')
  await expect(card(page).locator('blockquote')).toHaveText(phrase)
  await expect(card(page)).toContainText('Each step rules out half')
  const box = (await card(page).boundingBox())!
  expect(
    box.x >= selected.right ||
      box.x + box.width <= selected.left ||
      box.y >= selected.bottom ||
      box.y + box.height <= selected.top,
  ).toBe(true)
  expect(requests).toHaveLength(1)
  const first = JSON.parse(requests[0]!)
  expect(first).toMatchObject({
    role: 'explain-selection',
    schemaName: 'ExplainSelectionAnswer',
    prefix: '',
  })
  expect(JSON.parse(first.body)).toMatchObject({
    mode: 'simplify',
    selection: phrase,
    // The paragraph ends with an inline footnote reference.
    excerpts: [{ blockId: 's1', text: sentence + '1' }],
  })
  await card(page)
    .getByRole('button', { name: /^Source 1/ })
    .press('Enter')
  expect(await markerText(page, 'source')).toBe(sentence)
  await button(page, 'Back to selection').press('Enter')
  expect(await markerText(page, 'return')).toBe(phrase)
  await button(page, 'Example').click()
  await expect(card(page)).toContainText('Generated example')
  await expect(card(page)).toContainText('Start with 16 possible positions')
  await button(page, 'Previous answer').click()
  await expect(card(page)).toContainText('Each step rules out half')
  await button(page, 'Example').click()
  await expect(card(page)).toContainText('Generated example')
  await button(page, 'Analogy').click()
  await expect(card(page)).toContainText('Where the analogy breaks down')
  await button(page, 'Prerequisites').click()
  await expect(card(page)).toContainText('Range means')
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)
  expect(requests.map((raw) => JSON.parse(JSON.parse(raw).body).mode)).toEqual([
    'simplify',
    'example',
    'analogy',
    'prerequisites',
  ])
})

test('a fabricated quote leaves the selection available to retry', async ({
  page,
}) => {
  await page.route(
    '**/api/llm',
    async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      json.data.explanation = 'Unsupported claim'
      json.data.citations[0].quote = 'Words that never appeared.'
      await route.fulfill({ response, json })
    },
    { times: 1 },
  )
  await selectBackwards(page)
  await button(page, 'Explain').click()
  await expect(card(page).getByRole('alert')).toBeVisible()
  await expect(card(page)).not.toContainText('Unsupported claim')
  await expect(card(page).locator('blockquote')).toHaveText(phrase)
  await button(page, 'Retry').click()
  await expect(card(page)).toContainText('Each step rules out half')
})

test.describe('touch reader', () => {
  test.use({ hasTouch: true, colorScheme: 'dark' })
  test('the mobile sheet explains the indexed MathML formula in section 2.1', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await jump(page, 'ch02.xhtml#s2-1')
    await chapter(page)
      .locator('math[display=block]')
      .evaluate((math) => {
        const first = math.querySelector('mi')!.firstChild!
        const last = Array.from(math.querySelectorAll('mn')).at(-1)!.firstChild!
        window
          .getSelection()!
          .setBaseAndExtent(first, 0, last, last.textContent!.length)
      })
    await button(page, 'Explain').tap()
    await expect(card(page)).toHaveAttribute('aria-modal', 'true')
    await expect(card(page).locator('blockquote')).toHaveText('steps=⌊log2n⌋+1')
    await expect(card(page)).toContainText('The formula gives an upper limit')
    await button(page, 'Explain equation').tap()
    await expect(card(page)).toContainText('the floor of log base two of n')
    expect(
      await card(page).evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true)
    await card(page).getByRole('button', { name: 'Close' }).tap()
    await expect(card(page)).toHaveCount(0)
  })
})
