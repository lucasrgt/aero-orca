// Fork: AeroFortress scheduled steering, as `/later <when> <message>` in a chat's composer.

/** A later send further out than this is refused: the chat it targets may be long gone. */
export const AERO_LATER_MAX_MS = 7 * 24 * 60 * 60_000

const COMMAND = /^\/later(?:\s+|$)/i
// `2h`, `90m`, `1h30m` and `1h30` are delays; a one-digit hour before `h` is never a clock time.
const RELATIVE = /^(?:(\d{1,3})h)?(?:(\d{1,4})(?:m|min)?)?$/i
// A clock time carries its minutes: `14:30`, `9:05`, or `14h30` with a two-digit hour.
const CLOCK = /^(?:(\d{1,2}):|(\d{2})h)(\d{2})$/i

export type AeroLaterCommand =
  | { kind: 'scheduled'; runAt: number; text: string }
  | { kind: 'invalid'; reason: 'missing-text' | 'bad-time' | 'too-far' }

function relativeMs(token: string): number | null {
  const match = RELATIVE.exec(token)
  // Bare digits (`30`) name no unit; minutes without `m` only follow an hour (`1h30`).
  if (!match || (!match[1] && !match[2]) || (!match[1] && /^\d+$/.test(token))) {
    return null
  }
  // `14h30` is a clock time; `36h30` can only be a delay.
  if (/^\d{2}h\d{2}$/i.test(token) && Number(token.slice(0, 2)) < 24) {
    return null
  }
  return (Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0)) * 60_000
}

/** `14:30`, `9:05` or `14h30`: the next time the local clock reads it, today or tomorrow. */
function clockRunAt(token: string, now: number): number | null {
  const match = CLOCK.exec(token)
  if (!match) {
    return null
  }
  const hours = Number(match[1] ?? match[2])
  const minutes = Number(match[3])
  if (hours > 23 || minutes > 59) {
    return null
  }
  const at = new Date(now)
  at.setHours(hours, minutes, 0, 0)
  if (at.getTime() <= now) {
    at.setDate(at.getDate() + 1)
  }
  return at.getTime()
}

/** Null when the draft is not a `/later` command; the rest of the draft, trimmed, is the message. */
export function parseAeroLaterCommand(draft: string, now: number): AeroLaterCommand | null {
  const trimmed = draft.trim()
  if (!COMMAND.test(trimmed)) {
    return null
  }
  const rest = trimmed.replace(COMMAND, '')
  const space = rest.search(/\s/)
  const token = space < 0 ? rest : rest.slice(0, space)
  const text = space < 0 ? '' : rest.slice(space).trim()
  const relative = relativeMs(token)
  const runAt = relative !== null ? now + relative : clockRunAt(token, now)
  if (runAt === null || runAt <= now) {
    return { kind: 'invalid', reason: 'bad-time' }
  }
  if (runAt - now > AERO_LATER_MAX_MS) {
    return { kind: 'invalid', reason: 'too-far' }
  }
  if (!text) {
    return { kind: 'invalid', reason: 'missing-text' }
  }
  return { kind: 'scheduled', runAt, text }
}

export type AeroScheduledMessage = {
  id: string
  sessionId: string
  worktreeId: string
  text: string
  runAt: number
  createdAt: number
  /** A retry after a chat that was not ready; runAt keeps the time the user asked for. */
  retryAt?: number
  /** The first send attempt, from which a chat that never takes it is given up. */
  firstTriedAt?: number
}

/** When the message is next tried. */
export const aeroScheduledDueAt = (m: AeroScheduledMessage): number => m.retryAt ?? m.runAt

function isScheduledMessage(value: unknown): value is AeroScheduledMessage {
  if (!value || typeof value !== 'object') {
    return false
  }
  const v = value as Record<string, unknown>
  return (
    typeof v.id === 'string' &&
    typeof v.sessionId === 'string' &&
    typeof v.worktreeId === 'string' &&
    typeof v.text === 'string' &&
    typeof v.runAt === 'number' &&
    Number.isFinite(v.runAt) &&
    typeof v.createdAt === 'number' &&
    (v.retryAt === undefined || typeof v.retryAt === 'number') &&
    (v.firstTriedAt === undefined || typeof v.firstTriedAt === 'number')
  )
}

export function parseAeroScheduledMessages(raw: string | null): AeroScheduledMessage[] {
  try {
    const value: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(value) ? value.filter(isScheduledMessage) : []
  } catch {
    return []
  }
}

export type AeroScheduledFinish =
  | { kind: 'sent' }
  | { kind: 'retry'; at: number }
  | { kind: 'failed' }

export type AeroScheduledMessagesApi = {
  list: () => Promise<AeroScheduledMessage[]>
  add: (message: AeroScheduledMessage) => Promise<boolean>
  remove: (id: string) => Promise<void>
  sendNow: (id: string) => Promise<void>
  /** The due message, claimed for this window's send; null when another window holds it. */
  claim: (id: string) => Promise<AeroScheduledMessage | null>
  finish: (id: string, outcome: AeroScheduledFinish) => Promise<void>
  onChanged: (callback: (list: AeroScheduledMessage[]) => void) => () => void
}
