import { useSyncExternalStore } from 'react'
import {
  defaultAeroQuotaAlertSettings,
  normalizeAeroQuotaAlertSettings,
  parseAeroQuotaAlertFired,
  parseAeroQuotaAlertSettings,
  type AeroQuotaAlertSettings
} from '../../../../../shared/aero/aero-quota-alerts'

const STORAGE_KEY = 'aero.quotaAlerts.v1'
// Survives a restart, so a window above its threshold is not announced again on every launch.
const FIRED_KEY = 'aero.quotaAlerts.fired.v1'

const listeners = new Set<() => void>()
let cached: { raw: string | null; settings: AeroQuotaAlertSettings } | null = null

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function readAeroQuotaAlertSettings(): AeroQuotaAlertSettings {
  const raw = read(STORAGE_KEY)
  if (cached?.raw !== raw) {
    cached = { raw, settings: parseAeroQuotaAlertSettings(raw) }
  }
  return cached.settings
}

export function writeAeroQuotaAlertSettings(next: Partial<AeroQuotaAlertSettings>): void {
  const merged = normalizeAeroQuotaAlertSettings({ ...readAeroQuotaAlertSettings(), ...next })
  if (write(STORAGE_KEY, merged)) {
    listeners.forEach((listener) => listener())
  }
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

export function useAeroQuotaAlertSettings(): AeroQuotaAlertSettings {
  return useSyncExternalStore(subscribe, readAeroQuotaAlertSettings, defaultAeroQuotaAlertSettings)
}

// Storage that refused the last write must not make every reading warn again.
let unsavedFired: Set<string> | null = null

export function readAeroQuotaAlertFired(): Set<string> {
  return new Set(unsavedFired ?? parseAeroQuotaAlertFired(read(FIRED_KEY)))
}

export function writeAeroQuotaAlertFired(fired: ReadonlySet<string>): void {
  unsavedFired = write(FIRED_KEY, [...fired]) ? null : new Set(fired)
}
