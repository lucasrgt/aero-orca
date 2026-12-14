/**
 * Automatic chat cleanup (parity with AeroFortress's chat sweep, without a model judge).
 *
 * Orca's reversible "archive" of a chat is the Activity list's Clear: the row is hidden behind a cutoff
 * timestamp, comes back on new activity, and the clear can be undone. The sweep reuses it, so nothing is
 * ever deleted. There is no purge step: AeroFortress's `keep_archived_days` has nothing to apply to,
 * because a cleared chat is never removed for good.
 */

export const AERO_CHAT_CLEANUP_MIN_DAYS = 1
export const AERO_CHAT_CLEANUP_MAX_DAYS = 365
export const AERO_CHAT_CLEANUP_DEFAULT_DAYS = 3

export type AeroChatCleanupSettings = {
  enabled: boolean
  /** A chat untouched this long is cleared. */
  idleDays: number
}

export function defaultAeroChatCleanupSettings(): AeroChatCleanupSettings {
  return { enabled: false, idleDays: AERO_CHAT_CLEANUP_DEFAULT_DAYS }
}

export function clampAeroChatCleanupDays(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return AERO_CHAT_CLEANUP_DEFAULT_DAYS
  }
  return Math.min(
    AERO_CHAT_CLEANUP_MAX_DAYS,
    Math.max(AERO_CHAT_CLEANUP_MIN_DAYS, Math.round(value))
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Repairs each field on its own: anything missing or of the wrong type takes its default (off, 3 days). */
export function normalizeAeroChatCleanupSettings(value: unknown): AeroChatCleanupSettings {
  const defaults = defaultAeroChatCleanupSettings()
  if (!isRecord(value)) {
    return defaults
  }
  return {
    // Only a literal true turns it on; the feature never switches itself on from a malformed value.
    enabled: value.enabled === true,
    idleDays: clampAeroChatCleanupDays(value.idleDays ?? defaults.idleDays)
  }
}

export function parseAeroChatCleanupSettings(raw: string | null): AeroChatCleanupSettings {
  if (raw === null) {
    return defaultAeroChatCleanupSettings()
  }
  try {
    return normalizeAeroChatCleanupSettings(JSON.parse(raw))
  } catch {
    return defaultAeroChatCleanupSettings()
  }
}

export type AeroChatCleanupCandidate = {
  paneKey: string
  /** Finished with nothing live and nothing waiting on the user: the Activity list's own Clear rule. */
  clearable: boolean
  /** When the chat's latest turn happened. */
  latestTimestamp: number
  /** A finished turn the user has not seen yet counts as pending: it is kept. */
  unread: boolean
  /** The chat's workspace is pinned. */
  pinned: boolean
  /** The chat is on screen right now. */
  focused: boolean
}

export function isAeroChatIdle(latestTimestamp: number, idleDays: number, now: number): boolean {
  // An unknown or future timestamp says nothing about age, so such a chat is never idle.
  if (!Number.isFinite(latestTimestamp) || latestTimestamp <= 0 || latestTimestamp > now) {
    return false
  }
  return now - latestTimestamp >= idleDays * 24 * 60 * 60 * 1000
}

/** The chats to clear: idle for `idleDays`, finished, read, unpinned and not on screen. */
export function selectAeroChatsToClear(
  candidates: readonly AeroChatCleanupCandidate[],
  settings: Pick<AeroChatCleanupSettings, 'enabled' | 'idleDays'>,
  now: number
): string[] {
  if (!settings.enabled) {
    return []
  }
  return candidates
    .filter(
      (chat) =>
        chat.clearable &&
        !chat.unread &&
        !chat.pinned &&
        !chat.focused &&
        isAeroChatIdle(chat.latestTimestamp, settings.idleDays, now)
    )
    .map((chat) => chat.paneKey)
}

/** The first sweep waits for startup to settle; after that it runs a few times a day, never on a tight timer. */
export const AERO_CHAT_CLEANUP_FIRST_DELAY_MS = 3 * 60 * 1000
export const AERO_CHAT_CLEANUP_INTERVAL_MS = 3 * 60 * 60 * 1000
