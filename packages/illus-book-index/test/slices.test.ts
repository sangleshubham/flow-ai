import { afterEach, expect, it, vi } from 'vitest'

import { IDLE_TIMEOUT_MS, runInSlices } from '../src/index-book.ts'

afterEach(() => vi.unstubAllGlobals())

function* steps(n: number): Generator<void, string> {
  for (let i = 0; i < n; i++) yield
  return 'done'
}

it('finishes on a page that never goes idle, using a whole slice per timeout', async () => {
  // Like a browser that is never idle: without a timeout the callback never runs.
  const idle = vi.fn((run: IdleRequestCallback, options?: IdleRequestOptions) => {
    if (options?.timeout) queueMicrotask(() => run({ didTimeout: true, timeRemaining: () => 0 }))
    return 1
  })
  vi.stubGlobal('requestIdleCallback', idle)
  await expect(runInSlices(steps(500))).resolves.toBe('done')
  expect(idle.mock.calls[0]![1]).toEqual({ timeout: IDLE_TIMEOUT_MS })
  expect(idle.mock.calls.length).toBeLessThan(50)
})

it('still yields as soon as an idle period runs out', async () => {
  const schedule = vi.fn((run: (deadline: { timeRemaining(): number }) => void) => run({ timeRemaining: () => 0 }))
  await runInSlices(steps(5), schedule)
  expect(schedule).toHaveBeenCalledTimes(6)
})
