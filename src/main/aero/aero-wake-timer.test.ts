import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createAeroWakeTimer } from './aero-wake-timer'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('it sleeps when told to, wakes early, and keeps a wake that arrives during a run', async () => {
  let runs = 0,
    next: number | null = null,
    release = () => {}
  const timer = createAeroWakeTimer('Test', async () => {
    runs++
    await new Promise<void>((resolve) => (release = resolve))
    return next
  })
  timer.wake(1000)
  timer.wake(5000)
  await vi.advanceTimersByTimeAsync(1000)
  expect(runs).toBe(1)
  // Switched off, but changed again before the run ended.
  timer.wake()
  release()
  await vi.advanceTimersByTimeAsync(1)
  expect(runs).toBe(2)
  release()
  await vi.advanceTimersByTimeAsync(24 * 60 * 60_000)
  expect(runs).toBe(2)
  next = 1000
  timer.wake()
  await vi.advanceTimersByTimeAsync(0)
  release()
  await vi.advanceTimersByTimeAsync(1000)
  expect(runs).toBe(4)
  release()
  timer.dispose()
  await vi.advanceTimersByTimeAsync(5000)
  expect(runs).toBe(4)
})
