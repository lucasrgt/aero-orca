const RETRY_MS = 10 * 60_000

/**
 * Runs `run` once per wake, one at a time. It answers how long to sleep, or null to stay asleep until
 * the next `wake`, so a feature that is switched off holds no timer.
 */
export function createAeroWakeTimer(name: string, run: () => Promise<number | null>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let dueAt = Infinity,
    running = false,
    disposed = false

  const arm = (delay: number) => {
    clearTimeout(timer)
    dueAt = Date.now() + delay
    timer = setTimeout(() => void fire(), delay)
    timer.unref()
  }
  const fire = async () => {
    dueAt = Infinity
    running = true
    let next: number | null
    try {
      next = await run()
    } catch (error) {
      console.error(`[aero] ${name} failed`, error)
      next = RETRY_MS
    }
    running = false
    // A wake that arrived meanwhile left its time in `dueAt`.
    const delay = Math.min(next ?? Infinity, dueAt - Date.now())
    if (!disposed && delay !== Infinity) {
      arm(Math.max(0, delay))
    }
  }
  return {
    /** Brings the next run forward to `delay` from now; never pushes it back. */
    wake: (delay = 0): void => {
      const at = Date.now() + delay
      if (disposed || at >= dueAt) {
        return
      }
      if (running) {
        dueAt = at
      } else {
        arm(delay)
      }
    },
    dispose: (): void => {
      disposed = true
      clearTimeout(timer)
    }
  }
}
