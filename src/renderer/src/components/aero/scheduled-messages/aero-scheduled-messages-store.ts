import { useSyncExternalStore } from 'react'
import {
  parseAeroScheduledMessages,
  type AeroScheduledMessage
} from '../../../../../shared/aero/aero-later-command'

// Kept with the window's profile, so a scheduled message survives a restart.
const STORAGE_KEY = 'aero.scheduledMessages.v1'
const EMPTY: AeroScheduledMessage[] = []

const listeners = new Set<() => void>()
let cached: { raw: string | null; list: AeroScheduledMessage[] } | null = null

export function readAeroScheduledMessages(): AeroScheduledMessage[] {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(STORAGE_KEY)
  } catch {
    // Unreadable storage holds nothing scheduled.
  }
  if (cached?.raw !== raw) {
    cached = { raw, list: parseAeroScheduledMessages(raw) }
  }
  return cached.list
}

function save(list: AeroScheduledMessage[]): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    return false
  }
  listeners.forEach((listener) => listener())
  return true
}

export function addAeroScheduledMessage(message: AeroScheduledMessage): boolean {
  return save([...readAeroScheduledMessages(), message])
}

export function removeAeroScheduledMessage(id: string): void {
  const list = readAeroScheduledMessages()
  if (list.some((m) => m.id === id)) {
    save(list.filter((m) => m.id !== id))
  }
}

/** Send now: the message is due at once. */
export function sendAeroScheduledMessageNow(id: string): void {
  const now = Date.now()
  save(
    readAeroScheduledMessages().map((m) => (m.id === id ? { ...m, runAt: now, retryAt: now } : m))
  )
}

export function retryAeroScheduledMessage(id: string, retryAt: number): void {
  save(readAeroScheduledMessages().map((m) => (m.id === id ? { ...m, retryAt } : m)))
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent): void => {
    if (event.key === STORAGE_KEY || event.key === null) {
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function useAeroScheduledMessages(): AeroScheduledMessage[] {
  return useSyncExternalStore(subscribe, readAeroScheduledMessages, () => EMPTY)
}
