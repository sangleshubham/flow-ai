import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from '@playwright/test'
import JSZip from 'jszip'

import { E2E_ENV, signIn } from './env'

const book = join(__dirname, '../../../fixtures/books/synthetic.epub')

for (const width of [1440, 390]) {
  test(`skip sign-in, import and read without illustrations at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 860 })
    const requests: string[] = []
    page.on('request', (r) => {
      if (/\/api\/llm|\/auth\/chatgpt/.test(r.url())) requests.push(r.url())
    })
    await page.goto('/login?next=%2F_')
    const chatgpt = page.getByRole('link', { name: 'Continue with ChatGPT' })
    const offersChatGPT = !!process.env.ILLUS_TOKEN_ENC_KEY
    if (offersChatGPT) await expect(chatgpt).toBeVisible()
    await page.getByRole('button', { name: /Skip sign-in/ }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(
      page.getByText(
        offersChatGPT
          ? 'Sign in with ChatGPT to enable illustrations.'
          : 'Sign in to enable illustrations.',
      ),
    ).toBeVisible()
    await page.locator('input[type=file]').setInputFiles(book)
    await expect(page.locator('.featured-book')).toBeVisible()
    await page.reload()
    await page.locator('.featured-book').click()
    await expect(
      page.frameLocator('iframe').first().locator('body'),
    ).toContainText('This synthetic book exists to test an EPUB indexer')
    await page.keyboard.press('Alt+i')
    await expect(page.locator('.illus-toggle, .illus-pane')).toHaveCount(0)
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.locator('.settings-page')).toBeVisible()
    await expect(page.locator('.illus-settings')).toHaveCount(0)
    expect(requests).toEqual([])
    expect((await page.request.post('/api/llm', { data: {} })).status()).toBe(
      401,
    )
    expect((await page.request.get('/api/llm/usage')).status()).toBe(401)

    await page.getByRole('link', { name: /Sign in/ }).click()
    await expect(page).toHaveURL(/\/login$/)
    if (offersChatGPT)
      await expect(chatgpt).toHaveAttribute(
        'href',
        '/auth/chatgpt/start?next=%2F',
      )
    if (width === 1440) {
      // Both sign-in methods clear guest mode. Use the local one for replay.
      await page.getByLabel('Password').fill(E2E_ENV.ILLUS_LOGIN_PASSWORD)
      await page.getByRole('button', { name: 'Continue with password' }).click()
      await page.locator('.featured-book').click()
      await expect(
        page.getByRole('button', { name: 'Open Illustrate' }),
      ).toBeVisible()
      await expect(page.locator('.guest-signin')).toHaveCount(0)
    }
  })
}

test('a live session resumes the library, with search, selection and flat covers', async ({
  page,
  context,
}) => {
  await signIn(context)
  await page.goto('/login')
  await expect(page).toHaveURL(/\/$/)
  await page.locator('input[type=file]').setInputFiles(book)
  const featured = page.locator('.featured-book')
  await expect(featured).toContainText('Open book')
  await expect(featured.locator('.book-cover')).toHaveCSS('box-shadow', 'none')
  await page.getByRole('searchbox').fill('no matches in the fixture')
  await expect(page.getByText(/No books found/)).toBeVisible()
  await page.getByRole('searchbox').clear()
  await page.getByRole('button', { name: 'Select', exact: true }).click()
  await page.locator('.shelf-book').click()
  await expect(page.locator('.shelf-book')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.getByRole('button', { name: 'Cancel' }).click()
  await featured.click()
  await expect(page.locator('.epub-view iframe').first()).toBeVisible()
  await page.locator('.back-library').click()
  await expect(featured).toContainText('Continue reading')
})

for (const width of [1440, 390]) {
  test(
    'nested contents expand and navigate at ' + width,
    async ({ page, context }) => {
      await page.setViewportSize({ width, height: 860 })
      await signIn(context)
      await page.goto('/')
      const zip = await JSZip.loadAsync(readFileSync(book))
      const path = 'OEBPS/nav.xhtml'
      const nav = await zip.file(path)!.async('string')
      zip.file(
        path,
        nav.replace(
          '1.1 Lists and Tables</a></li>',
          '1.1 Lists and Tables</a><ol><li><a href="ch01.xhtml#s1-2">Nested code example</a></li></ol></li>',
        ),
      )
      await page.locator('input[type=file]').setInputFiles({
        buffer: await zip.generateAsync({ type: 'nodebuffer' }),
        mimeType: 'application/epub+zip',
        name: 'nested.epub',
      })
      await expect(page.locator('.library')).toHaveJSProperty(
        'scrollWidth',
        await page.locator('.library').evaluate((el) => el.clientWidth),
      )
      await page.locator('.featured-book').click()
      await expect(page.locator('.epub-view iframe').first()).toBeVisible()
      const contents = page.getByRole('button', {
        name: 'Contents',
        exact: true,
      })
      if (width < 1100) await contents.first().click()
      const toc = page.locator('.toc-list')
      await toc.getByText('Chapter 1 Basics').click()
      const child = toc.getByText('1.1 Lists and Tables')
      await expect(child).toBeVisible()
      await toc
        .getByRole('button', { name: 'Expand 1.1 Lists and Tables' })
        .click()
      const nested = toc.getByText('Nested code example')
      await expect(nested).toBeVisible()
      await child.press('ArrowLeft')
      await expect(nested).toHaveCount(0)
      await child.press('ArrowRight')
      await nested.click()
      await expect(page.locator('.chapter-bar')).toContainText(
        'Nested code example',
      )
      if (width < 1100) {
        await expect(toc).not.toBeVisible()
        await contents.first().click()
      }
      await expect(nested).toHaveAttribute('aria-current', 'location')
      await toc
        .getByRole('button', { name: 'Collapse Chapter 1 Basics' })
        .click()
      await expect(child).toHaveCount(0)
    },
  )
}
