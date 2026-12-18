import { expect, test } from '@playwright/test'
import { open } from './helpers.ts'

test('compact diagram controls show scale, reset, expand, and close the menu on Escape', async ({
  page,
}) => {
  await open(page, 'graph', 'light', 'compact')
  const fit = page.getByRole('button', { name: 'Fit to view' })
  const initial = await fit.textContent()
  expect(initial).toMatch(/^\d+%$/)
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(fit).not.toHaveText(initial!)
  await fit.click()
  await expect(fit).toHaveText(initial!)
  await page.getByRole('button', { name: 'Open large view' }).click()
  expect(await page.evaluate(() => window.__actions)).toEqual(['expand'])
  await page.getByLabel('More actions').click()
  const item = page.getByRole('menuitem', { name: 'Download PNG' })
  await item.focus()
  await page.keyboard.press('Escape')
  await expect(item).not.toBeVisible()
  await expect(page.getByLabel('More actions')).toBeFocused()
})

test('graph shape and inherited colours survive in standalone exports', async ({
  page,
}) => {
  await open(page, 'graph-shapes')
  const colors = await page.evaluate(() => {
    const svg = new DOMParser().parseFromString(
      window.__exportSvg(),
      'image/svg+xml',
    )
    return Object.fromEntries(
      Array.from(svg.querySelectorAll('.illus-node'), (el) => [
        el.getAttribute('data-ir-id'),
        el.getAttribute('data-color'),
      ]),
    )
  })
  expect(colors).toEqual({
    client: 'green',
    leader: 'blue',
    log: 'blue',
    outbox: 'purple',
    majority: 'red',
    note: 'orange',
  })
})

for (const kind of ['sequence', 'state', 'class', 'er']) {
  test(`${kind} gives distinct colors to different nodes and reuses them for repeated actors`, async ({
    page,
  }) => {
    await open(page, kind)
    const colors = await page
      .locator('g[data-target^="node:"]')
      .evaluateAll((nodes) =>
        nodes.map((node) => ({
          target: node.getAttribute('data-target'),
          fill: getComputedStyle(
            node.querySelector(
              'rect.actor, rect.label-container, g.outer-path > path',
            )!,
          ).fill,
        })),
      )
    expect(new Set(colors.map((c) => c.fill)).size).toBe(
      new Set(colors.map((c) => c.target)).size,
    )
    expect(new Set(colors.map((c) => c.fill)).size).toBeGreaterThan(1)
    if (kind === 'sequence') {
      for (const color of colors)
        expect(
          colors.filter(
            (c) => c.target === color.target && c.fill === color.fill,
          ),
        ).toHaveLength(2)
    }
  })
}

test('explicit fit brings an oversized graph into view without cropping', async ({
  page,
}) => {
  await open(page, 'graph-shapes', 'light', 'compact')
  await page.locator('#root').evaluate((el) => {
    el.style.width = '340px'
  })
  await page.getByRole('button', { name: 'Fit to view' }).click()
  const bounds = (await page.locator('.illus-surface').boundingBox())!
  const graph = (await page.locator('.illus-graph').boundingBox())!
  expect(graph.width).toBeLessThanOrEqual(bounds.width)
  expect(graph.x).toBeGreaterThanOrEqual(bounds.x)
  expect(graph.x + graph.width).toBeLessThanOrEqual(bounds.x + bounds.width)
})
