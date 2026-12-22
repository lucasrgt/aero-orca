// Fork: AeroFortress loops, as `/repeat [max] <prompt>` in a chat's composer.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const MAX_TURNS = 500
export const AERO_LOOP_DEFAULT_TURNS = 10
const MAX_PROMPT_CHARS = 20_000

const COMMAND = /^\/repeat(?:\s+|$)/i
/** AeroFortress's own spelling for a loop saved in `.aerofortress/loops`. */
const SAVED_NAME = /^loop:(\S+)$/i

const phaseSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    /** One message, under one durable operation id until its turn settles. */
    z.object({
      kind: z.literal('turn'),
      operationId: z.string().min(1),
      /** The host took the message; before that, a restart sends it again under the same id. */
      sent: z.boolean(),
      /** The turn was cut or refused before, so its message says to check what is already done. */
      retry: z.boolean()
    }),
    /** The chat is being cleared under one operation id; the next message carries the handoff. */
    z.object({
      kind: z.literal('rotating'),
      operationId: z.string().min(1),
      retry: z.boolean(),
      handoff: z.string()
    }),
    z.object({
      kind: z.literal('waiting'),
      why: z.enum(['idle', 'limit', 'error', 'held', 'budget']),
      until: z.number().finite(),
      /** Held back by a dollar budget while about to repeat a turn that was cut. */
      retry: z.boolean().optional()
    }),
    z.object({ kind: z.literal('ended'), why: z.enum(['done', 'cap']) })
  ])
)

const loopSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    sessionId: z.string().min(1),
    /** The saved loop it came from, when it did. */
    name: z.string().optional(),
    prompt: z.string().min(1).max(MAX_PROMPT_CHARS),
    max: z.number().int().min(1).max(MAX_TURNS),
    /** Messages sent so far; a retry repeats its number. */
    turn: z.number().int().min(0),
    createdAt: z.number().finite(),
    phase: phaseSchema,
    /** What a chat cleared to make room needs to go on, until a turn that carried it succeeds. */
    handoff: z.string().optional(),
    paused: z.enum(['user', 'stopped', 'removed', 'global-stop', 'errors', 'closed']).nullable(),
    /** The newest turn already judged, so one turn never counts twice. */
    seenTurn: z.string().nullable(),
    /** A personal Stop after this pauses the loop. One saved without it starts from its loading. */
    stopHandledAt: z
      .number()
      .finite()
      .default(() => Date.now()),
    idleStreak: z.number().int().min(0),
    errorStreak: z.number().int().min(0)
  })
)

export type AeroChatLoop = z.infer<typeof loopSchema>
export type AeroChatLoopPhase = AeroChatLoop['phase']
export type AeroChatLoopPause = NonNullable<AeroChatLoop['paused']>

export function readAeroChatLoop(value: unknown): AeroChatLoop | null {
  return loopSchema.safeParse(value).data ?? null
}

export type AeroRepeatCommand =
  | { kind: 'prompt'; prompt: string; max: number }
  | { kind: 'saved'; name: string; max: number | null }
  | { kind: 'invalid'; reason: 'missing-prompt' | 'too-many-turns' | 'too-long' }

/** Null when the draft is not a `/repeat` command. A leading number is the turn limit. */
export function parseAeroRepeatCommand(draft: string): AeroRepeatCommand | null {
  const trimmed = draft.trim()
  if (!COMMAND.test(trimmed)) {
    return null
  }
  const rest = trimmed.replace(COMMAND, '')
  const limit = /^(\d+)(?:\s+|$)/.exec(rest)
  const max = limit ? Number(limit[1]) : null
  if (max !== null && (max < 1 || max > MAX_TURNS)) {
    return { kind: 'invalid', reason: 'too-many-turns' }
  }
  const prompt = (limit ? rest.slice(limit[0].length) : rest).trim()
  if (!prompt) {
    return { kind: 'invalid', reason: 'missing-prompt' }
  }
  const saved = SAVED_NAME.exec(prompt)
  if (saved) {
    return { kind: 'saved', name: saved[1]!.toLowerCase(), max }
  }
  return prompt.length > MAX_PROMPT_CHARS
    ? { kind: 'invalid', reason: 'too-long' }
    : { kind: 'prompt', prompt, max: max ?? AERO_LOOP_DEFAULT_TURNS }
}

export type AeroLoopStartResult =
  | { ok: true }
  | {
      ok: false
      reason:
        | 'invalid'
        | 'too-long'
        | 'chat-unavailable'
        | 'already-looping'
        | 'global-stop'
        | 'saved-not-found'
        | 'not-saved'
    }

export type AeroLoopAction = 'pause' | 'resume' | 'now' | 'stop'
export const AERO_LOOP_ACTIONS: readonly AeroLoopAction[] = ['pause', 'resume', 'now', 'stop']

export type AeroLoopsApi = {
  list: () => Promise<AeroChatLoop[]>
  /** `command` is the whole `/repeat` draft: main parses it and reads a saved loop from disk. */
  start: (sessionId: string, command: string) => Promise<AeroLoopStartResult>
  act: (id: string, action: AeroLoopAction) => Promise<boolean>
  /** Whether loops clear a nearly full chat and go on from a handoff; off by default. */
  rotation: () => Promise<boolean>
  setRotation: (enabled: boolean) => Promise<boolean>
  onChanged: (callback: (list: AeroChatLoop[]) => void) => () => void
}
