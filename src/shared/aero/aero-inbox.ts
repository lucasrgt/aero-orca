import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const AERO_INBOX_PRIORITIES = ['low', 'normal', 'high'] as const
export type AeroInboxPriority = (typeof AERO_INBOX_PRIORITIES)[number]

/** The note that says earlier ones could not be read; its body is where that file was kept. */
export const AERO_INBOX_SET_ASIDE_KIND = 'inbox-set-aside'

const MAX_NOTES = 200
const LIMITS = { summary: 300, body: 4000, source: 60, kind: 60, key: 200 } as const

const NoteSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    source: z.string(),
    kind: z.string(),
    summary: z.string(),
    body: z.string(),
    priority: z.enum(AERO_INBOX_PRIORITIES),
    dedupeKey: z.string().optional(),
    coalesceKey: z.string().optional(),
    /** How many notes this one stands for. */
    count: z.number().int().positive(),
    at: z.number(),
    read: z.boolean()
  })
)

const FileSchema = lazyZodSchema(() =>
  z.object({ schema: z.literal(1), project: z.string(), notes: z.array(NoteSchema) })
)

export type AeroInboxNote = z.infer<typeof NoteSchema>
export type AeroInboxFile = z.infer<typeof FileSchema>

export type AeroInboxDeposit = {
  summary: string
  body?: string
  source?: string
  kind?: string
  priority?: AeroInboxPriority
  /** An unread note with this key makes the new one redundant. */
  dedupeKey?: string
  /** An unread note with this key is replaced by the new one, counting it. */
  coalesceKey?: string
}

/** `unreadable`: there is an inbox, but not one that can be read; never to be shown as an empty one. */
export type AeroInboxListing = { notes: AeroInboxNote[]; unreadable: boolean }

export type AeroInboxApi = {
  list: (input: { path: string }) => Promise<AeroInboxListing>
  /** Marks these notes, or every one, read. */
  ack: (input: { path: string; ids: string[] | 'all' }) => Promise<AeroInboxListing>
  systemNotices: () => Promise<boolean>
  setSystemNotices: (enabled: boolean) => Promise<boolean>
  onChanged: (callback: () => void) => () => void
}

/** Null when the text is not an inbox this version can read. */
export function parseAeroInboxFile(raw: string): AeroInboxFile | null {
  try {
    return FileSchema.parse(JSON.parse(raw))
  } catch {
    return null
  }
}

/** Agents write these, and control or direction characters could make a note read as something else. */
function lines(value: string): string {
  return value
    .replace(/\r\n?|[\u2028\u2029]/g, '\n')
    .replace(/(?![\n\t])[\p{Cc}\p{Bidi_Control}]/gu, '')
    .trim()
}

const oneLine = (value: string): string => lines(value).replace(/\s+/g, ' ')

function clip(value: string, limit: number): string {
  // A cut never leaves half a surrogate pair behind.
  return value.length <= limit
    ? value
    : `${value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
}

const worth = (note: AeroInboxNote): number =>
  note.read ? -1 : AERO_INBOX_PRIORITIES.indexOf(note.priority)

/** Newest first; past the cap read notes go, then low, normal and high ones, the oldest of each first. */
function capped(notes: AeroInboxNote[]): AeroInboxNote[] {
  const sorted = notes.toSorted((a, b) => b.at - a.at)
  const dropped = new Set(
    sorted
      .toReversed()
      .toSorted((a, b) => worth(a) - worth(b))
      .slice(0, Math.max(0, sorted.length - MAX_NOTES))
  )
  return sorted.filter((note) => !dropped.has(note))
}

/** The inbox with the note in it and the id it lives under (an existing note's when it adds nothing); null when every kept one matters more. */
export function depositAeroInboxNote(
  notes: readonly AeroInboxNote[],
  deposit: AeroInboxDeposit,
  given: { id: string; at: number }
): { notes: AeroInboxNote[]; id: string | null } {
  const summary = clip(oneLine(deposit.summary), LIMITS.summary)
  if (summary === '') {
    throw new Error('summary is required')
  }
  const dedupeKey = deposit.dedupeKey?.slice(0, LIMITS.key) || undefined
  const coalesceKey = deposit.coalesceKey?.slice(0, LIMITS.key) || undefined
  const unread = notes.filter((note) => !note.read)
  const same = dedupeKey && unread.find((note) => note.dedupeKey === dedupeKey)
  if (same) {
    return { notes: [...notes], id: same.id }
  }
  const replaced = coalesceKey && unread.find((note) => note.coalesceKey === coalesceKey)
  const note: AeroInboxNote = {
    id: replaced ? replaced.id : given.id,
    source: clip(oneLine(deposit.source ?? '') || 'agent', LIMITS.source),
    kind: clip(oneLine(deposit.kind ?? '') || 'note', LIMITS.kind),
    summary,
    body: clip(lines(deposit.body ?? ''), LIMITS.body),
    priority: deposit.priority ?? 'normal',
    ...(dedupeKey ? { dedupeKey } : {}),
    ...(coalesceKey ? { coalesceKey } : {}),
    count: replaced ? replaced.count + 1 : 1,
    at: given.at,
    read: false
  }
  const kept = capped([note, ...notes.filter((entry) => entry.id !== note.id)])
  return { notes: kept, id: kept.includes(note) ? note.id : null }
}

export function ackAeroInboxNotes(
  notes: readonly AeroInboxNote[],
  ids: readonly string[] | 'all'
): AeroInboxNote[] {
  return notes.map((note) =>
    !note.read && (ids === 'all' || ids.includes(note.id)) ? { ...note, read: true } : note
  )
}
