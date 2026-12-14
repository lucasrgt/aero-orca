import { useSyncExternalStore } from 'react'
import {
  defaultAeroChatCleanupSettings,
  normalizeAeroChatCleanupSettings,
  parseAeroChatCleanupSettings,
  type AeroChatCleanupSettings
} from '../../../../../shared/aero/aero-chat-cleanup'

// The sweep reads the window's own Activity threads, so its two settings live with the window's profile.
const STORAGE_KEY = 'aero.chatCleanup.v1'

const listeners = new Set<() => void>()
let cached: { raw: string | null; settings: AeroChatCleanupSettings } | null = null

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

/** The saved settings; a missing, corrupt or unreadable value is the default (off). */
export function readAeroChatCleanupSettings(): AeroChatCleanupSettings {
  const raw = readRaw()
  if (cached?.raw !== raw) {
    cached = { raw, settings: parseAeroChatCleanupSettings(raw) }
  }
  return cached.settings
}

export function writeAeroChatCleanupSettings(next: Partial<AeroChatCleanupSettings>): void {
  const merged = normalizeAeroChatCleanupSettings({ ...readAeroChatCleanupSettings(), ...next })
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged))
  } catch {
    // Storage refused the write: the setting stays as it was.
    return
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  // Another window of the same profile can change the value.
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

export function useAeroChatCleanupSettings(): AeroChatCleanupSettings {
  return useSyncExternalStore(
    subscribe,
    readAeroChatCleanupSettings,
    defaultAeroChatCleanupSettings
  )
}
