import { useSyncExternalStore } from 'react'

let open = false
const listeners = new Set<() => void>()

/** Opens or closes this window's review of what was saved to run by itself. */
export function setAeroUnattendedReviewOpen(next: boolean): void {
  if (open !== next) {
    open = next
    listeners.forEach((listener) => listener())
  }
}

export function useAeroUnattendedReviewOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => open
  )
}
