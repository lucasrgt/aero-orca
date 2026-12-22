const listeners = new Set<() => void>()

/** Tells the schedulers of this process that Stop, a grant, a budget or a switch changed. */
export function onAeroAutonomyControlChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function announceAeroAutonomyControlChange(): void {
  listeners.forEach((listener) => listener())
}
