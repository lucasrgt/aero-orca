import { createAeroStoredPref } from './aero-stored-pref'

// Closed chats count too, so this stays far above what a strip shows.
const MAX_KEPT = 1000

const formatSwitch = (on: boolean): string => (on ? 'on' : 'off')

export const aeroSessionStripEnabled = createAeroStoredPref(
  'aero.sessionStrip.v1',
  (stored) => stored !== 'off',
  formatSwitch
)

/** Idle agents too, as the strip showed before it listed only running ones. */
export const aeroSessionStripShowsIdle = createAeroStoredPref(
  'aero.sessionStripIdle.v1',
  (stored) => stored === 'on',
  formatSwitch
)

function parseKept(stored: string | null): ReadonlySet<string> {
  try {
    const keys: unknown = JSON.parse(stored ?? '[]')
    return new Set(
      Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string') : []
    )
  } catch {
    return new Set()
  }
}

/** Pane keys the user keeps in the strip. A closed chat stays listed, so reopening it brings it back. */
export const aeroSessionStripKept = createAeroStoredPref<ReadonlySet<string>>(
  'aero.sessionStripKept.v1',
  parseKept,
  (kept) => JSON.stringify([...kept].slice(-MAX_KEPT))
)

export function toggleAeroSessionStripKept(paneKey: string): void {
  const kept = new Set(aeroSessionStripKept.read())
  if (!kept.delete(paneKey)) {
    kept.add(paneKey)
  }
  aeroSessionStripKept.write(kept)
}
