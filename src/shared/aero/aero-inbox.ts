import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const AERO_INBOX_PRIORITIES = ['low', 'normal', 'high'] as const
export type AeroInboxPriority = (typeof AERO_INBOX_PRIORITIES)[number]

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

export type AeroInboxApi = {
  list: (input: { path: string }) => Promise<AeroInboxNote[]>
  /** Marks these notes, or every one, read. */
  ack: (input: { path: string; ids: string[] | 'all' }) => Promise<AeroInboxNote[]>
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

function clip(value: string, limit: number): string {
  // A cut never leaves half a surrogate pair behind.
  return value.length <= limit
    ? value
    : `${value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
}

/** Newest first; past the cap the oldest read notes go before any unread one. */
function capped(notes: AeroInboxNote[]): AeroInboxNote[] {
  const sorted = notes.toSorted((a, b) => b.at - a.at)
  let excess = sorted.length - MAX_NOTES
  for (const readOnly of [true, false]) {
    for (let index = sorted.length - 1; index >= 0 && excess > 0; index -= 1) {
      if (!readOnly || sorted[index].read) {
        sorted.splice(index, 1)
        excess -= 1
      }
    }
  }
  return sorted
}

/** The inbox with the note in it, and the id it lives under (an existing note's when it adds nothing). */
export function depositAeroInboxNote(
  notes: readonly AeroInboxNote[],
  deposit: AeroInboxDeposit,
  given: { id: string; at: number }
): { notes: AeroInboxNote[]; id: string } {
  const summary = clip(deposit.summary.trim(), LIMITS.summary)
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
    source: clip(deposit.source?.trim() || 'agent', LIMITS.source),
    kind: clip(deposit.kind?.trim() || 'note', LIMITS.kind),
    summary,
    body: clip(deposit.body?.trim() ?? '', LIMITS.body),
    priority: deposit.priority ?? 'normal',
    ...(dedupeKey ? { dedupeKey } : {}),
    ...(coalesceKey ? { coalesceKey } : {}),
    count: replaced ? replaced.count + 1 : 1,
    at: given.at,
    read: false
  }
  return { notes: capped([note, ...notes.filter((entry) => entry.id !== note.id)]), id: note.id }
}

export function ackAeroInboxNotes(
  notes: readonly AeroInboxNote[],
  ids: readonly string[] | 'all'
): AeroInboxNote[] {
  return notes.map((note) =>
    !note.read && (ids === 'all' || ids.includes(note.id)) ? { ...note, read: true } : note
  )
}
