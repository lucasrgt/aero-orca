import { useSyncExternalStore } from 'react'
import type { AeroScheduledMessage } from '../../../../../shared/aero/aero-later-command'

const EMPTY: AeroScheduledMessage[] = []
const listeners = new Set<() => void>()
let list: AeroScheduledMessage[] = EMPTY
let unsubscribe: (() => void) | null = null

function publish(next: AeroScheduledMessage[]): void {
  list = next
  listeners.forEach((listener) => listener())
}

// Main keeps the list; this window mirrors it from the first reader on.
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const api = window.api.aeroScheduledMessages
  if (!unsubscribe && api) {
    unsubscribe = api.onChanged(publish)
    void api
      .list()
      .then(publish)
      .catch(() => {})
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && unsubscribe) {
      unsubscribe()
      unsubscribe = null
    }
  }
}

export function useAeroScheduledMessages(): AeroScheduledMessage[] {
  return useSyncExternalStore(
    subscribe,
    () => list,
    () => EMPTY
  )
}

/** False where the desktop host's list is out of reach (a web client), or when main refused it. */
export async function addAeroScheduledMessage(message: AeroScheduledMessage): Promise<boolean> {
  const api = window.api.aeroScheduledMessages
  return api ? api.add(message).catch(() => false) : false
}

export function removeAeroScheduledMessage(id: string): void {
  void window.api.aeroScheduledMessages?.remove(id).catch(() => {})
}

export function sendAeroScheduledMessageNow(id: string): void {
  void window.api.aeroScheduledMessages?.sendNow(id).catch(() => {})
}
