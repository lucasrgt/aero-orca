import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { AERO_LINK_KINDS } from './aero-knowledge-edits'

const id = lazyZodSchema(() => z.string().min(1).max(200))
const revision = lazyZodSchema(() => z.string().length(64))
const line = lazyZodSchema(() => z.string().max(300))
const Draft = lazyZodSchema(() =>
  z.strictObject({
    cell: z.string().min(1).max(120),
    type: z.string().max(40),
    title: line.min(1),
    body: z.string().min(1).max(8000),
    tags: z.array(z.string().max(80)).max(30),
    provenance: z.string().max(40),
    evidence: z.string().max(4000),
    decay: z.string().max(40)
  })
)
/** One change to the notes. `revision` is what the curator read: a note that moved on refuses it. */
export const AeroCuratorChange = lazyZodSchema(() =>
  z.discriminatedUnion('op', [
    z.strictObject({ op: z.literal('create'), draft: Draft }),
    z.strictObject({ op: z.literal('update'), id, revision, draft: Draft }),
    z.strictObject({ op: z.literal('validate'), id, revision }),
    z.strictObject({ op: z.literal('link'), from: id, to: id, kind: z.enum(AERO_LINK_KINDS) })
  ])
)
export type AeroCuratorChange = z.infer<typeof AeroCuratorChange>

export const AeroCuratorProposal = lazyZodSchema(() =>
  z.strictObject({
    id: z.uuid(),
    at: z.string().max(100),
    change: AeroCuratorChange
  })
)
export type AeroCuratorProposal = z.infer<typeof AeroCuratorProposal>

/** Why the last look proposed nothing, or that it did. */
export type AeroCuratorOutcome =
  | 'proposed'
  | 'nothing'
  | 'trivial'
  | 'full'
  | 'stopped'
  | 'no-grant'
  | 'usage'
  | 'off'
  | 'failed'

export type AeroCuratorNoteView = {
  title: string
  body: string
  type: string
  provenance: string
  tags: string[]
  evidence: string
}

/** A waiting proposal with the notes it touches as they are now; null means the note is gone. */
export type AeroCuratorCard = AeroCuratorProposal & {
  note: AeroCuratorNoteView | null
  other: AeroCuratorNoteView | null
  /** The note changed after the curator read it, so accepting is refused. */
  outdated: boolean
}

export type AeroCuratorState = {
  enabled: boolean
  running: boolean
  last: { at: string; outcome: AeroCuratorOutcome; detail: string } | null
  cards: AeroCuratorCard[]
}

export type AeroCuratorApi = {
  curator: (args: { path: string }) => Promise<AeroCuratorState>
  /** Watch this project's chats, or stop; off until the owner turns it on. */
  setCurator: (args: { path: string; enabled: boolean }) => Promise<AeroCuratorState>
  /** One look at the last finished chat turn of this workspace, paid for by the click. */
  runCurator: (args: { path: string }) => Promise<AeroCuratorState>
  decideProposal: (args: { path: string; id: string; accept: boolean }) => Promise<AeroCuratorState>
  onCuratorChanged: (listener: () => void) => () => void
}
