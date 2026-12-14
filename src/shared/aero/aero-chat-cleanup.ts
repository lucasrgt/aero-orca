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

/**
 * The Activity statuses a sweep may clear. `interrupted` (stopped mid-task) and `unconfirmed` (a turn whose end
 * was never proven, so its outcome is unknown) are unfinished work and stay, like AeroFortress's chats with
 * pending items; a failed turn is a concluded outcome.
 */
export const AERO_CHAT_CLEANUP_CLEARABLE_STATUSES: readonly string[] = ['done', 'failed']

export type AeroChatCleanupCandidate = {
  paneKey: string
  /** The Activity status of the chat (`done`, `failed`, `interrupted`, `unconfirmed`, or a live one). */
  status: string
  /** An agent is live in it: running, blocked or waiting on the user. */
  live: boolean
  /** When the chat's latest turn happened. */
  latestTimestamp: number
  /** A finished turn the user has not seen yet counts as pending: it is kept. */
  unread: boolean
  /** The chat's workspace or its tab is pinned. */
  pinned: boolean
  /** The chat is on screen right now. */
  focused: boolean
  /** The user restored it after a sweep and it has had no new activity since. */
  heldByUser: boolean
}

export function isAeroChatIdle(latestTimestamp: number, idleDays: number, now: number): boolean {
  // An unknown or future timestamp says nothing about age, so such a chat is never idle.
  if (!Number.isFinite(latestTimestamp) || latestTimestamp <= 0 || latestTimestamp > now) {
    return false
  }
  return now - latestTimestamp >= idleDays * 24 * 60 * 60 * 1000
}

/** The chats to clear: idle for `idleDays`, done or failed, read, unpinned, not on screen, not restored by the user. */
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
        !chat.live &&
        AERO_CHAT_CLEANUP_CLEARABLE_STATUSES.includes(chat.status) &&
        !chat.unread &&
        !chat.pinned &&
        !chat.focused &&
        !chat.heldByUser &&
        isAeroChatIdle(chat.latestTimestamp, settings.idleDays, now)
    )
    .map((chat) => chat.paneKey)
}

// What the last sweep did, kept so it can be undone after the toast is gone, and what the user restored.
const MAX_MARKS = 500

type Marks = Record<string, number | null>

export type AeroChatCleanupLastSweep = {
  at: number
  /** The cutoff the sweep stamped per chat; a restore only touches chats still carrying exactly this. */
  cutoffs: Record<string, number>
  /** What each chat's cutoff was before the sweep. */
  previous: Marks
  /** Each chat's latest turn when it was cleared. */
  latest: Record<string, number>
}

export type AeroChatCleanupMemory = {
  last: AeroChatCleanupLastSweep | null
  /** Chats the user restored: kept until they have newer activity than this. */
  held: Record<string, number>
}

export function emptyAeroChatCleanupMemory(): AeroChatCleanupMemory {
  return { last: null, held: {} }
}

function numberMap(value: unknown, allowNull: boolean): Marks {
  const out: Marks = {}
  if (!isRecord(value)) {
    return out
  }
  for (const [key, entry] of Object.entries(value).slice(0, MAX_MARKS)) {
    if (typeof entry === 'number' && Number.isFinite(entry)) {
      out[key] = entry
    } else if (allowNull && entry === null) {
      out[key] = null
    }
  }
  return out
}

function finiteOnly(map: Marks): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [key, value] of Object.entries(map)) {
    if (value !== null) {
      out[key] = value
    }
  }
  return out
}

export function normalizeAeroChatCleanupMemory(value: unknown): AeroChatCleanupMemory {
  if (!isRecord(value)) {
    return emptyAeroChatCleanupMemory()
  }
  const held = finiteOnly(numberMap(value.held, false))
  const raw = value.last
  if (!isRecord(raw) || typeof raw.at !== 'number' || !Number.isFinite(raw.at)) {
    return { last: null, held }
  }
  const cutoffs = finiteOnly(numberMap(raw.cutoffs, false))
  if (Object.keys(cutoffs).length === 0) {
    return { last: null, held }
  }
  return {
    last: {
      at: raw.at,
      cutoffs,
      previous: numberMap(raw.previous, true),
      latest: finiteOnly(numberMap(raw.latest, false))
    },
    held
  }
}

export function parseAeroChatCleanupMemory(raw: string | null): AeroChatCleanupMemory {
  if (raw === null) {
    return emptyAeroChatCleanupMemory()
  }
  try {
    return normalizeAeroChatCleanupMemory(JSON.parse(raw))
  } catch {
    return emptyAeroChatCleanupMemory()
  }
}

/**
 * Remembers a sweep. Until it is restored the record accumulates, so one Restore undoes everything cleared since
 * (a weekend's sweeps, not just the latest): cutoffs are unioned, the first `previous` per chat is kept (what it
 * was before any sweep touched it), the newest `latest` wins, and `at` stays the oldest sweep's time.
 */
export function recordAeroChatCleanupSweep(
  memory: AeroChatCleanupMemory,
  sweep: AeroChatCleanupLastSweep
): AeroChatCleanupMemory {
  const earlier = memory.last
  if (!earlier) {
    return { last: sweep, held: memory.held }
  }
  const cutoffs = { ...earlier.cutoffs, ...sweep.cutoffs }
  // Past the stored cap the oldest cutoffs fall out, as the saved record would drop them on the next read.
  const keys = Object.keys(cutoffs)
    .sort((x, y) => (cutoffs[y] ?? 0) - (cutoffs[x] ?? 0))
    .slice(0, MAX_MARKS)
  const kept = new Set(keys)
  const pick = <T>(source: Record<string, T>): Record<string, T> =>
    Object.fromEntries(Object.entries(source).filter(([key]) => kept.has(key)))
  return {
    last: {
      at: Math.min(earlier.at, sweep.at),
      cutoffs: pick(cutoffs),
      // What a chat was before any sweep touched it wins over what the later sweep saw.
      previous: pick({ ...sweep.previous, ...earlier.previous }),
      latest: pick({ ...earlier.latest, ...sweep.latest })
    },
    held: memory.held
  }
}

/**
 * Undoing the last sweep: restores only chats whose cutoff is still the one the sweep wrote (a chat the user
 * cleared again, or that moved on, is left alone), and holds them so the next sweep does not clear them again
 * until they have new activity.
 */
export function planAeroChatCleanupRestore(
  memory: AeroChatCleanupMemory,
  currentCutoffs: Readonly<Record<string, number | undefined>>
): { restorePatch: Marks; memory: AeroChatCleanupMemory; restored: number } {
  const last = memory.last
  if (!last) {
    return { restorePatch: {}, memory, restored: 0 }
  }
  const restorePatch: Marks = {}
  const held = { ...memory.held }
  for (const [paneKey, cutoff] of Object.entries(last.cutoffs)) {
    if (currentCutoffs[paneKey] === cutoff) {
      restorePatch[paneKey] = last.previous[paneKey] ?? null
      held[paneKey] = last.latest[paneKey] ?? cutoff
    }
  }
  const trimmed = Object.fromEntries(Object.entries(held).slice(-MAX_MARKS))
  return {
    restorePatch,
    memory: { last: null, held: trimmed },
    restored: Object.keys(restorePatch).length
  }
}

/** A restored chat stays kept until something newer than what it held when restored. */
export function isAeroChatHeld(
  memory: AeroChatCleanupMemory,
  paneKey: string,
  latestTimestamp: number
): boolean {
  const heldAt = memory.held[paneKey]
  return heldAt !== undefined && latestTimestamp <= heldAt
}

/** The first sweep waits for startup to settle; after that it runs a few times a day, never on a tight timer. */
export const AERO_CHAT_CLEANUP_FIRST_DELAY_MS = 3 * 60 * 1000
export const AERO_CHAT_CLEANUP_INTERVAL_MS = 3 * 60 * 60 * 1000
