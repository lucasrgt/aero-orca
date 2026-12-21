const KEY = 'aero.sessionStrip.v1'
const listeners = new Set<() => void>()
// Holds the choice when storage refuses it, so the switch still works this session.
let unsaved: boolean | null = null

export function readAeroSessionStripEnabled(): boolean {
  if (unsaved !== null) {
    return unsaved
  }
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
}

export function setAeroSessionStripEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(KEY, enabled ? 'on' : 'off')
    unsaved = null
  } catch {
    unsaved = enabled
  }
  for (const listener of listeners) {
    listener()
  }
}

export function subscribeAeroSessionStrip(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent): void => {
    if (event.key === KEY) {
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}
