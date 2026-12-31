import { join } from 'node:path'

import type { ChatPassage } from '@illus/context'
import { expect, test } from '@playwright/test'

import { signIn } from './env'

test('Ask book verifies quotes, opens a later chapter and sends bounded follow-up context', async ({
  page,
  context,
}) => {
  test.setTimeout(60_000)
  const question = 'How does binary search change the range on every step?'
  const answer = 'It halves the search range.'
  const quote = 'The search in Listing 1.1 halves the range on every step.'
  const calls: {
    question: string
    history: unknown[]
    passages: ChatPassage[]
  }[] = []
  const roles: string[] = []
  await signIn(context)
  await page.route('**/api/llm', async (route) => {
    const req = route.request().postDataJSON()
    roles.push(req.role)
    if (req.role !== 'book-chat') return route.continue()
    const body = JSON.parse(req.body)
    calls.push(body)
    const passage = calls[0]!.passages.find((p) => p.text.includes(quote))
    const valid = calls.length === 1
    // A schema-valid answer with fabricated evidence must never reach the reader.
    await route.fulfill({
      json: {
        ok: true,
        model: 'test',
        effort: 'medium',
        latencyMs: 0,
        usage: { input: 1, output: 1, cachedInput: 0 },
        data: {
          parts: [
            {
              text: valid ? answer : 'Unsupported claim',
              citations: [
                {
                  blockId: passage?.blockId ?? 'missing',
                  quote: valid ? quote : 'This quote was invented.',
                },
              ],
            },
          ],
        },
      },
    })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await page
    .locator('input[type=file]')
    .setInputFiles(join(__dirname, '../../../fixtures/books/synthetic.epub'))
  await page.locator('img[alt=Cover]').first().click()
  await expect(
    page.frameLocator('iframe').first().locator('body'),
  ).toContainText('This synthetic book exists')
  await page.getByRole('button', { name: 'Ask book' }).click()
  const input = page.getByRole('textbox', { name: 'Question about this book' })
  await input.fill(question)
  await page.getByRole('button', { name: 'Send question' }).click()
  await expect(
    page.getByRole('log', { name: 'Book conversation' }),
  ).toContainText(answer)
  const source = page.getByRole('button', { name: /^Source 1/ })
  await expect(source).toContainText(quote)
  await source.focus()
  await page.keyboard.press('Enter')
  const mark = page.locator('.epub-view svg g.illus-evidence')
  await expect(mark).toBeVisible()
  const cfi = await mark.getAttribute('data-epubcfi')
  expect(
    await page.evaluate(
      (c) =>
        (window as any).reader.focusedBookTab.rendition.getRange(c).toString(),
      cfi,
    ),
  ).toBe(quote)
  await input.fill('Why does it do that?')
  await input.press('Enter')
  await expect(
    page.getByText('I couldn’t find a supporting passage in this book.'),
  ).toBeVisible()
  await expect(page.getByText('Unsupported claim')).toHaveCount(0)
  expect(roles).toEqual(['book-chat', 'book-chat'])
  expect(calls[1]?.history).toEqual([{ question, answer }])
})
