// Fork: AeroFortress memory ROI, whether the notes put into every chat get used. A mirror only:
// nothing here ranks or changes a note.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const DAY_MS = 24 * 60 * 60_000
/** A note of the pack counts as used when an agent opened it on demand in this window. */
export const AERO_RETURNS_WINDOW_DAYS = 7
export const AERO_RETURNS_KEEP_DAYS = 30
export const AERO_RETURNS_MAX_IDS = 100

export const AERO_KNOWLEDGE_PULLS = ['query', 'explore', 'read', 'pack', 'nya_recall'] as const
export type AeroKnowledgePull = (typeof AERO_KNOWLEDGE_PULLS)[number]

const at = lazyZodSchema(() => z.number().finite().nonnegative())
const ids = lazyZodSchema(() => z.array(z.string().max(200)).max(AERO_RETURNS_MAX_IDS))
const AeroReturnsEvent = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    /** The pack a chat started with: its size and the notes in it. */
    z.object({ kind: z.literal('pack'), at, tokens: z.number().int().nonnegative(), ids }),
    /** One on-demand call, with the notes it handed over whole. */
    z.object({ kind: z.literal('pull'), at, op: z.enum(AERO_KNOWLEDGE_PULLS), ids })
  ])
)
export type AeroReturnsEvent = z.infer<typeof AeroReturnsEvent>

/** One event per line; a line cut by a crash is skipped, never the rest of the file. */
export function parseAeroReturnsEvents(text: string): AeroReturnsEvent[] {
  return text.split('\n').flatMap((line) => {
    try {
      const event = AeroReturnsEvent.safeParse(JSON.parse(line))
      return event.success ? [event.data] : []
    } catch {
      return []
    }
  })
}

export function aeroReturnsDay(time: number): string {
  return new Date(time).toISOString().slice(0, 10)
}

export type AeroKnowledgeReturns = {
  /** The newest pack; null before the first chat that got one. */
  pack: { tokens: number; notes: number; used: number } | null
  chats: number
  packTokens: number
  pulls: number
  previousPulls: number
  byPull: Partial<Record<AeroKnowledgePull, number>>
}

export function summarizeAeroReturns(
  events: readonly AeroReturnsEvent[],
  now: number
): AeroKnowledgeReturns {
  const week = AERO_RETURNS_WINDOW_DAYS * DAY_MS
  const result: AeroKnowledgeReturns = {
    pack: null,
    chats: 0,
    packTokens: 0,
    pulls: 0,
    previousPulls: 0,
    byPull: {}
  }
  const opened = new Set<string>()
  let newest: Extract<AeroReturnsEvent, { kind: 'pack' }> | null = null
  for (const event of events) {
    const age = now - event.at
    if (event.kind === 'pack') {
      newest = newest && newest.at > event.at ? newest : event
      if (age <= week) {
        result.chats += 1
        result.packTokens += event.tokens
      }
    } else if (age <= week) {
      result.pulls += 1
      result.byPull[event.op] = (result.byPull[event.op] ?? 0) + 1
      event.ids.forEach((id) => opened.add(id))
    } else if (age <= 2 * week) {
      result.previousPulls += 1
    }
  }
  if (newest) {
    const { ids: notes, tokens } = newest
    result.pack = { tokens, notes: notes.length, used: notes.filter((id) => opened.has(id)).length }
  }
  return result
}
