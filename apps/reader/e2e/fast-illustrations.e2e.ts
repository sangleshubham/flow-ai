import { join } from 'node:path'

import { expect, test } from '@playwright/test'

import { signIn } from './env'

test('fast illustrations draw a graph in one request, finish the book and reopen from cache', async ({
  page,
  context,
}) => {
  test.setTimeout(60_000)
  const calls: { role: string; schemaName: string; body: string }[] = []
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('request', (req) => {
    if (req.url().endsWith('/api/llm')) calls.push(req.postDataJSON())
  })
  page.on('response', (res) => {
    if (res.url().endsWith('/api/llm') && !res.ok())
      errors.push(`Gateway returned ${res.status()}`)
  })
  await signIn(context)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await page
    .locator('input[type=file]')
    .setInputFiles(join(__dirname, '../../../fixtures/books/synthetic.epub'))
  await page.locator('img[alt=Cover]').first().click()
  await expect(
    page.frameLocator('iframe').first().locator('body'),
  ).toContainText('This synthetic book exists to test an EPUB indexer')
  await page.getByRole('button', { name: 'Open Illustrate' }).click()
  const pane = page.locator('.illus-pane')
  await expect(pane).toHaveAttribute('data-state', 'no-visual')
  expect(calls.map((c) => c.role)).toEqual(['planner'])
  const book = pane.getByRole('button', { name: 'Whole book' })
  await book.click()
  await pane.getByRole('button', { name: /1\.2 Code/ }).click()
  const mid = pane.locator('[data-ir-id="mid"]').first()
  await expect(mid).toBeVisible()
  expect(calls.map((c) => c.schemaName)).toEqual([
    'IllustratedPlan',
    'IllustratedPlan',
  ])
  await book.click()
  await pane.getByRole('button', { name: 'Illustrate whole book' }).click()
  await pane.getByRole('button', { name: 'Start', exact: true }).click()
  await expect(pane.locator('[data-run="done"]')).toBeVisible({
    timeout: 20_000,
  })
  await expect(pane.getByLabel('Section breakdown')).toContainText('0 failed')
  await expect(pane.locator('progress')).toHaveAttribute('value', '13')
  const plans = calls.filter((c) => c.role === 'planner')
  expect(plans).toHaveLength(13)
  expect(
    new Set(plans.map((c) => /<section id="([^"]+)"/.exec(c.body)?.[1])).size,
  ).toBe(13)
  expect(calls).toHaveLength(18)
  expect(
    calls.every((c) => c.role === 'planner' || c.role.startsWith('extractor.')),
  ).toBe(true)
  await pane.getByRole('button', { name: /Lists and Tables/ }).click()
  await expect(
    pane.locator('[data-target="node:message"]').first(),
  ).toBeVisible()
  await book.click()
  await pane.getByRole('button', { name: /1\.2 Code/ }).click()
  await expect(mid).toBeVisible()
  expect(calls).toHaveLength(18)
  expect(errors).toEqual([])
})
