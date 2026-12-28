import { join } from 'node:path'

import { expect, type Page, test } from '@playwright/test'

import { signIn } from './env'

async function expectFullScreenEclipse(page: Page) {
  const sky = page.getByTestId('eclipse-sky')
  await expect(sky).toBeVisible()
  await expect(sky).toHaveAttribute('aria-hidden', 'true')
  await expect(sky).toHaveCSS('position', 'fixed')
  await expect(sky).toHaveCSS('pointer-events', 'none')
  expect(await sky.boundingBox()).toEqual({
    x: 0,
    y: 0,
    ...page.viewportSize(),
  })

  // Look for a spark's edge well below the header, ignoring smooth gradients.
  const hasTrails = () =>
    sky.evaluate((canvas: HTMLCanvasElement) => {
      const { width, height } = canvas
      const { data } = canvas
        .getContext('2d')!
        .getImageData(0, height * 0.6, width, 32)
      const stride = width * 4
      for (let i = stride + 3; i < data.length; i += 4) {
        if (Math.abs(data[i]! - data[i - stride]!) > 12) return true
      }
      return false
    })
  await expect.poll(hasTrails, { intervals: [100] }).toBe(true)
}

test('the eclipse switch follows the system and persists manual choices', async ({
  page,
  context,
}) => {
  await signIn(context)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.goto('/')
  const toggle = page.getByRole('switch', { name: 'Dark mode' })
  const root = page.locator('html')
  await expect(toggle).toBeChecked()
  await expect(root).toHaveClass(/\bdark\b/)
  await toggle.press('Space')
  await expect(toggle).not.toBeChecked()
  await expect(root).not.toHaveClass(/\bdark\b/)
  await page.reload()
  await expect(page.locator('.library')).toBeVisible()
  await expect(toggle).not.toBeChecked()

  await page.getByRole('button', { name: 'Settings' }).click()
  const scheme = page.locator('select').filter({ hasText: 'System' }).first()
  await expect(scheme).toHaveValue('light')
  await scheme.selectOption('system')
  await expect(toggle).toBeChecked()
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(scheme).toHaveValue('dark')
  expect(await page.getByTestId('eclipse-sky').count()).toBe(0)
  expect(
    await toggle.evaluate((el) => el.getAnimations({ subtree: true }).length),
  ).toBe(0)
})

test('dragging the moon in a narrow reader changes the book theme', async ({
  page,
  context,
}) => {
  await signIn(context)
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto('/')
  await page
    .locator('input[type=file]')
    .setInputFiles(join(__dirname, '../../../fixtures/books/synthetic.epub'))
  await page.locator('.featured-book').click()
  const body = page.frameLocator('.epub-view iframe').first().locator('body')
  await expect(body).toBeVisible()
  const toggle = page.getByRole('switch', { name: 'Dark mode' })
  await expect(toggle).toBeInViewport({ ratio: 1 })
  const { x, y, width, height } = (await toggle.boundingBox())!
  await page.mouse.move(x + width / 4, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width * 0.75, y + height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(toggle).toBeChecked()
  await expectFullScreenEclipse(page)
  await expect(body).toHaveCSS('color', 'rgb(228, 225, 218)')
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect(body).toHaveCSS('color', 'rgb(48, 47, 44)')
})

test('a short drag snaps back and reversing an eclipse clears its sparks', async ({
  page,
  context,
}) => {
  await signIn(context)
  await page.goto('/')
  await expect(page.locator('.library')).toBeVisible()
  const sky = page.getByTestId('eclipse-sky')
  expect(await sky.count()).toBe(0)
  const toggle = page.getByRole('switch', { name: 'Dark mode' })
  const { x, y, width, height } = (await toggle.boundingBox())!
  await page.mouse.move(x + width / 4, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width * 0.4, y + height / 2, { steps: 4 })
  await page.mouse.up()
  await expect(toggle).not.toBeChecked()
  expect(await sky.count()).toBe(0)

  await toggle.click()
  await expectFullScreenEclipse(page)
  await toggle.press('Enter')
  await expect(toggle).not.toBeChecked()
  await expectFullScreenEclipse(page)
  await expect(sky).toHaveCount(0)
})

test('the reader stays interactive during a reveal', async ({
  page,
  context,
}) => {
  await signIn(context)
  await page.goto('/')
  await page.getByRole('switch', { name: 'Dark mode' }).click()
  await expect(page.getByTestId('eclipse-sky')).toBeVisible()
  // With an invalid @property rule the CSS animation runs but jumps in one step.
  await expect(page.locator('html')).toHaveCSS('--eclipse-wave', '0')
  const settings = page.getByRole('button', { name: 'Settings' })
  expect(
    await settings.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return el.contains(
        document.elementFromPoint(x + width / 2, y + height / 2),
      )
    }),
  ).toBe(true)
  await settings.click()
  await expect(page.locator('.settings-page')).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-eclipse')
})

test('without view transitions, reduced motion still stops the full-screen effect', async ({
  page,
  context,
}) => {
  await signIn(context)
  await page.addInitScript(() => {
    Object.defineProperty(document, 'startViewTransition', { value: undefined })
  })
  await page.goto('/')
  const toggle = page.getByRole('switch', { name: 'Dark mode' })
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expectFullScreenEclipse(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.getByTestId('eclipse-sky')).toHaveCount(0)
  await expect(toggle).toBeChecked()
})
