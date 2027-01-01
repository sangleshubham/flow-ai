import { join } from 'node:path'

import { expect, test, type Page } from '@playwright/test'

import { signIn } from './env'

const mistaken =
  "The leader sends heartbeats so followers know it's alive. A follower becomes leader as soon as it misses one."
const revised =
  'Heartbeats tell followers the leader is alive. If they stop, the follower starts an election.'
const election =
  'When a follower misses heartbeats it starts an election for a new term.'

const chapter = (page: Page) => page.frameLocator('.epub-view iframe').first()
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })
const rail = (page: Page) => page.locator('[data-teach-open]')
const answer = (page: Page) =>
  page.getByRole('textbox', { name: 'Your explanation' })

function capture(page: Page) {
  const requests: {
    role: string
    prefix: string
    requestId: string
    body: string
  }[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/llm'))
      requests.push(request.postDataJSON())
  })
  return requests
}

test.use({ viewport: { width: 1440, height: 900 } })
test.beforeEach(async ({ page, context }) => {
  test.setTimeout(60_000)
  await signIn(context)
  await page.goto('/')
  await button(page, 'Settings').click()
  const flag = page.getByRole('checkbox', { name: /^Teach it back/ })
  await expect(flag).toBeChecked()
  for (const name of [/^Catch me up/, /^Explain this/]) {
    await expect(page.getByRole('checkbox', { name })).not.toBeChecked()
  }
  await page.locator('.back-library').click()
  await page
    .locator('input[type=file]')
    .setInputFiles(join(__dirname, '../../../fixtures/books/synthetic.epub'))
  await page.locator('.featured-book').click()
  await expect(chapter(page).locator('body')).toContainText(
    'This synthetic book exists',
  )
  await expect(rail(page)).toBeVisible()
})

test('remembers turning off practice after the reader reloads', async ({
  page,
}) => {
  await button(page, 'Settings').click()
  const flag = page.getByRole('checkbox', { name: /^Teach it back/ })
  await flag.uncheck()
  await page.locator('.back-library').click()
  await page.reload()
  await button(page, 'Settings').click()
  await expect(flag).not.toBeChecked()
  await page.locator('.back-library').click()
  await page.locator('.featured-book').click()
  await expect(button(page, 'Ask book')).toBeVisible()
  await expect(rail(page)).toHaveCount(0)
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

async function practiceSection(page: Page) {
  await jump(page, 'ch03.xhtml')
  await rail(page).press('Enter')
  const region = page.getByRole('region', { name: 'Teach it back' })
  await expect(region).toContainText('3.1 An Oversized Section')
  await button(page, 'Practice this whole section').press('Enter')
  await expect(answer(page)).toBeFocused()
  await expect(region).toContainText('How does the leader use heartbeats')
}

async function sourceText(page: Page) {
  const mark = page.locator('.epub-view svg g.illus-teach-source')
  await expect(mark).toBeVisible()
  return mark.evaluate((el) =>
    window.reader
      .focusedBookTab!.rendition!.getRange(el.getAttribute('data-epubcfi')!)
      .toString(),
  )
}

test('practice checks one section, returns from a source and reuses the question on revision', async ({
  page,
}) => {
  const requests = capture(page)
  await practiceSection(page)
  const check = button(page, 'Check my explanation')
  await expect(check).toBeDisabled()
  await expect(page.getByText(election)).toHaveCount(0)
  // Compare each request-local alias with text from the chosen section itself.
  const excerpts = await chapter(page)
    .locator('#s3-1 ~ p')
    .evaluateAll((nodes) =>
      nodes
        .slice(0, 8)
        .map((p, i) => ({ blockId: 't' + (i + 1), text: p.textContent })),
    )
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({
    role: 'teach-prompt',
    prefix: '',
    body: JSON.stringify({ excerpts }),
  })
  await page.keyboard.insertText(mistaken)
  await expect(answer(page)).toHaveValue(mistaken)
  expect(requests).toHaveLength(1)
  await check.press('Enter')
  await expect(
    page.getByRole('heading', { name: 'What you got right' }),
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Revisit' })).toBeVisible()
  await button(page, 'Open source 2').press('Enter')
  expect(await sourceText(page)).toBe(election)
  await button(page, 'Back to my answer').press('Enter')
  await expect(page.locator('.illus-teach-source')).toHaveCount(0)
  await button(page, 'Try again').press('Enter')
  await expect(answer(page)).toBeFocused()
  await expect(answer(page)).toHaveValue(mistaken)
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText(revised)
  await check.press('Enter')
  await expect(
    page.getByRole('heading', { name: 'What you got right' }),
  ).toHaveCount(2)
  await expect(page.getByRole('heading', { name: 'Revisit' })).toHaveCount(0)
  await button(page, 'Done').press('Enter')
  await expect(rail(page)).toBeFocused()
  await expect(button(page, 'Ask book')).toBeVisible()
  await expect(button(page, 'Open Illustrate')).toBeVisible()
  expect(requests.map((r) => r.role)).toEqual([
    'teach-prompt',
    'teach-feedback',
    'teach-feedback',
  ])
  expect(new Set(requests.map((r) => r.requestId)).size).toBe(3)
  const { prompt } = JSON.parse(requests[1]!.body)
  expect(prompt.question).toMatch(/^How does the leader use heartbeats/)
  for (const [index, answer] of [mistaken, revised].entries()) {
    const request = requests[index + 1]!
    expect(request.prefix).toBe('')
    expect(JSON.parse(request.body)).toEqual({ excerpts, prompt, answer })
  }
})

test('a fabricated reader quote yields no verdict, retaining the draft for review and retry', async ({
  page,
  context,
}) => {
  const requests = capture(page)
  await practiceSection(page)
  await answer(page).fill(revised)
  await context.setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  await button(page, 'Check my explanation').click()
  await expect(
    page.getByRole('region', { name: 'Teach it back' }).getByRole('alert'),
  ).toContainText(/internet/)
  await expect(answer(page)).toHaveValue(revised)
  expect(requests).toHaveLength(1)
  await context.setOffline(false)
  await page.waitForFunction(() => navigator.onLine)
  await page.route(
    '**/api/llm',
    async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      json.data.items[0].answerSpan = 'I never wrote this.'
      await route.fulfill({ response, json })
    },
    { times: 1 },
  )
  await button(page, 'Retry').click()
  await expect(
    page.getByRole('region', { name: 'Teach it back' }).getByRole('alert'),
  ).toContainText(/verify/)
  await expect(page.getByText('What you got right')).toHaveCount(0)
  await expect(answer(page)).toHaveValue(revised)
  await button(page, 'Review passage').click()
  await button(page, 'Back to my answer').click()
  await expect(answer(page)).toHaveValue(revised)
  await button(page, 'Retry').click()
  await expect(
    page.getByRole('heading', { name: 'What you got right' }),
  ).toHaveCount(2)
  expect(requests.map((r) => r.role)).toEqual([
    'teach-prompt',
    'teach-feedback',
    'teach-feedback',
  ])
})

test('dismissal and correcting the proposed section on a shared page spend no requests', async ({
  page,
}) => {
  const requests = capture(page)
  await jump(page, 'ch01.xhtml')
  await button(page, 'Dismiss practice invitation').click()
  await expect(button(page, 'Dismiss practice invitation')).toHaveCount(0)
  await rail(page).click()
  const sections = page.getByRole('combobox', { name: 'Section to practice' })
  await expect(sections.locator('option:checked')).toContainText(
    'Chapter 1 Basics',
  )
  await sections.selectOption({ label: '1.1 Lists and Tables' })
  await expect(sections.locator('option:checked')).toContainText(
    '1.1 Lists and Tables',
  )
  await page.keyboard.press('Escape')
  await expect(rail(page)).toBeFocused()
  const location = () =>
    page.evaluate(() => window.reader.focusedBookTab!.location!.start.cfi)
  const before = await location()
  await button(page, 'Next page').click()
  await expect.poll(location).not.toBe(before)
  expect(requests).toEqual([])
})

test('a guest sharing the browser cannot practice a section or a selection', async ({
  page,
  context,
}) => {
  const requests = capture(page)
  await context.clearCookies()
  await page.goto('/login')
  await page.getByRole('button', { name: /Skip sign-in/ }).click()
  await page.locator('.featured-book').click()
  const paragraph = chapter(page).locator('p').first()
  await expect(paragraph).toBeVisible()
  await paragraph.evaluate((p) => {
    window.getSelection()!.selectAllChildren(p)
    p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await expect(button(page, 'Copy')).toBeVisible()
  await expect(button(page, 'Teach it back')).toHaveCount(0)
  expect(requests).toHaveLength(0)
})

test.describe('touch reader', () => {
  test.use({ hasTouch: true, colorScheme: 'dark' })
  test('a selected paragraph is the only context in a narrow, dark practice sheet', async ({
    page,
  }) => {
    const requests = capture(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await jump(page, 'ch03.xhtml')
    const paragraph = chapter(page).locator('#s3-1 + p')
    await expect(paragraph).toContainText(election)
    const text = await paragraph.evaluate((p) => {
      const node = p.firstChild!
      window
        .getSelection()!
        .setBaseAndExtent(node, 0, node, node.textContent!.length)
      return node.textContent!
    })
    await button(page, 'Teach it back')
      .and(page.locator('button[type=button]:not([data-teach-open])'))
      .tap()
    const sheet = page.getByRole('dialog', { name: 'Teach it back' })
    await expect(sheet).toHaveAttribute('aria-modal', 'true')
    await expect(sheet.locator('blockquote')).toHaveText(text)
    expect(requests).toHaveLength(0)
    await button(page, 'Practice this passage').tap()
    await answer(page).fill(revised)
    await button(page, 'Check my explanation').tap()
    await expect(
      sheet.getByRole('heading', { name: 'What you got right' }),
    ).toHaveCount(2)
    expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    )
    expect(requests.map((r) => r.role)).toEqual([
      'teach-prompt',
      'teach-feedback',
    ])
    for (const request of requests) {
      expect(JSON.parse(request.body).excerpts).toEqual([
        { blockId: 't1', text },
      ])
    }
    await button(page, 'Open source 2').tap()
    expect(await sourceText(page)).toBe(election)
    await button(page, 'Back to my answer').tap()
    await button(page, 'Done').tap()
    await expect(sheet).toHaveCount(0)
  })
})
