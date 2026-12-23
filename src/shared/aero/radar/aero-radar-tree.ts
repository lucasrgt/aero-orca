import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { radarText } from './aero-radar-text'

/** `deeper`, `project` and `discard` are AeroFortress's; `park` is the board's verdict given by hand. */
export const AERO_RADAR_DECISIONS = ['pending', 'deeper', 'park', 'project', 'discard'] as const
export type AeroRadarDecision = (typeof AERO_RADAR_DECISIONS)[number]
export const AERO_RADAR_VERDICTS = ['kill', 'park', 'dig', 'pilot'] as const
export const AERO_RADAR_ROLES = [
  'investor',
  'operator',
  'market_skeptic',
  'ai_lead',
  'ethics_legal'
] as const

export const AERO_RADAR_PILOT_STATUSES = ['ready', 'approved', 'discarded', 'failed'] as const

export const AERO_RADAR_MAX_NOTE = 1000
/** Past this many findings nothing new is looked for, since every page load and round reads them all. */
export const AERO_RADAR_MAX_FINDINGS = 300
const KEEP_ROUNDS = 200
/** The scan prompt names this many discarded findings, so those are never dropped. */
export const AERO_RADAR_KNOWN_DISCARDED = 60
const MAX_CHAIN = 12

const text = () => z.string().default('')
const number = (value = 0) => z.number().default(value)

const Scores = lazyZodSchema(() =>
  z.object({
    autonomy: number(3),
    saturation: number(3),
    user_effort: number(3),
    credential_barrier: number(3),
    legal_risk: number(2),
    demand: number(3)
  })
)
export type AeroRadarScores = z.infer<typeof Scores>

const Board = lazyZodSchema(() =>
  z.object({
    at: text(),
    verdict: z.enum(AERO_RADAR_VERDICTS),
    rationale: text(),
    next_question: text(),
    scores: Scores,
    advisors: z.array(z.object({ role: z.enum(AERO_RADAR_ROLES), take: text() })).default([]),
    /** The children there were when the board met: a new one asks for a new review. */
    children_seen: number()
  })
)
export type AeroRadarBoard = z.infer<typeof Board>

const Pilot = lazyZodSchema(() =>
  z.object({
    /** `failed` with the error `interrupted` while it is being written. */
    status: z.enum(AERO_RADAR_PILOT_STATUSES),
    /** The name of its folder among the pilots; empty when it has none. */
    folder: text(),
    started_at: text(),
    finished_at: text(),
    decided_at: text(),
    summary: text(),
    how_to_run: text(),
    /** What only the owner can provide. */
    needs: z.array(z.string()).default([]),
    error: text()
  })
)
/** An example project written to show an idea's potential. Nothing in it was ever run. */
export type AeroRadarPilot = z.infer<typeof Pilot>

/** One opportunity. `depth` 0 is the tip; a child is one level under its `parent`. */
const Finding = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    parent: text(),
    depth: number(),
    lens: text(),
    title: z.string(),
    summary: text(),
    sources: z.array(z.object({ title: text(), url: text() })).default([]),
    confidence: z.enum(['low', 'medium', 'high']).default('low'),
    potential: text(),
    effort: text(),
    next_step: text(),
    created_at: text(),
    decision: z.enum(AERO_RADAR_DECISIONS).default('pending'),
    decided_at: text(),
    note: text(),
    /** It was dug, by the owner's `deeper` or by the radar. */
    explored: z.boolean().default(false),
    origin: text(),
    /** Realistic monthly net income after the ramp-up. */
    monthly_brl_low: number(),
    monthly_brl_high: number(),
    months_to_first_income: number(),
    hours_per_week: number(),
    capital_brl: number(),
    /** 1 trivial to 5 very hard; 0 = not estimated. */
    complexity: number(),
    /** 1 the model's own guess to 5 several sources with figures; 0 = nothing was estimated. */
    evidence_strength: number(),
    board: Board.nullable().default(null),
    pilot: Pilot.nullable().default(null),
    /** Imported, and the radar does not work on it until the owner decides. */
    held: z.boolean().default(false)
  })
)
export type AeroRadarFinding = z.infer<typeof Finding>

const Round = lazyZodSchema(() =>
  z.object({
    id: text(),
    /** When it ended; while it runs, when it started. */
    at: z.string(),
    kind: z.enum(['scan', 'dig', 'board', 'pilot']),
    origin: text(),
    target: text(),
    finding_count: number(),
    cost_usd: z.number().nullable().default(null),
    /** Empty when it worked. */
    error: text(),
    manual: z.boolean().default(false)
  })
)
export type AeroRadarRound = z.infer<typeof Round>

const Tree = lazyZodSchema(() =>
  z.object({ findings: z.array(Finding).default([]), rounds: z.array(Round).default([]) })
)
export type AeroRadarTree = z.infer<typeof Tree>

export function emptyAeroRadarTree(): AeroRadarTree {
  return { findings: [], rounds: [] }
}

/** A file without a version is AeroFortress's or older than versions: 1. */
const FIRST_VERSION = 1
/** Pilots and held findings, which an app that only knows version 1 would drop. */
const TREE_VERSION = 2
const Version = lazyZodSchema(() => z.object({ version: z.number().default(FIRST_VERSION) }))

/** Throws on a file that is damaged or newer than this app, which the caller must then leave alone. */
export function parseAeroRadarTree(raw: string): AeroRadarTree {
  const saved: unknown = JSON.parse(raw)
  if (Version.parse(saved).version > TREE_VERSION) {
    throw new Error('saved by a newer version of the app')
  }
  return Tree.parse(saved)
}

export function formatAeroRadarTree(tree: AeroRadarTree): string {
  const needsLatest = tree.findings.some(({ pilot, held }) => pilot !== null || held)
  const version = needsLatest ? TREE_VERSION : FIRST_VERSION
  return `${JSON.stringify({ version, ...tree }, null, 1)}\n`
}

export const newAeroRadarFinding = (
  fields: Partial<AeroRadarFinding> & Pick<AeroRadarFinding, 'id' | 'title'>
): AeroRadarFinding => ({ ...Finding.parse({ id: fields.id, title: fields.title }), ...fields })

/** The discarded findings that may go: not the newest ones, and nothing hangs from them. */
function spareFindings({ findings }: AeroRadarTree): AeroRadarFinding[] {
  const parents = new Set(findings.map((finding) => finding.parent))
  return findings
    .filter((finding) => finding.decision === 'discard')
    .slice(0, -AERO_RADAR_KNOWN_DISCARDED)
    .filter((finding) => !parents.has(finding.id))
}

export const isAeroRadarTreeFull = (tree: AeroRadarTree): boolean =>
  tree.findings.length >= AERO_RADAR_MAX_FINDINGS && spareFindings(tree).length === 0

/** Drops old rounds and, past the cap, the oldest discarded findings. */
export function trimAeroRadarTree(tree: AeroRadarTree): AeroRadarTree {
  const excess = Math.max(0, tree.findings.length - AERO_RADAR_MAX_FINDINGS)
  const dropped = new Set(spareFindings(tree).slice(0, excess))
  return {
    findings: tree.findings.filter((finding) => !dropped.has(finding)),
    rounds: tree.rounds.slice(-KEEP_ROUNDS)
  }
}

/** The owner's decision. `deeper` makes a finding that was already dug wait for another dig, and
 *  `discard` closes a pilot that waits for the owner. */
export function decideAeroRadarFinding(
  tree: AeroRadarTree,
  id: string,
  decision: AeroRadarDecision,
  note: string,
  now: string
): AeroRadarTree {
  if (!tree.findings.some((finding) => finding.id === id)) {
    throw new Error('This finding no longer exists')
  }
  return {
    ...tree,
    findings: tree.findings.map((finding) =>
      finding.id === id
        ? {
            ...finding,
            decision,
            decided_at: decision === 'pending' ? '' : now,
            note: decision === 'pending' ? '' : radarText(note, AERO_RADAR_MAX_NOTE),
            explored: decision === 'deeper' ? false : finding.explored,
            held: false,
            pilot:
              decision === 'discard' && finding.pilot?.status === 'ready'
                ? { ...finding.pilot, status: 'discarded', decided_at: now }
                : finding.pilot
          }
        : finding
    )
  }
}

/**
 * Stores what a dig found and says what was kept. A dig the owner asked for counts only while the
 * finding is still `deeper`, and settles it only when that decision is the one the round started from:
 * asked again meanwhile, it is still owed. The radar's own dig is dropped when the finding was
 * discarded or parked meanwhile, and never settles a `deeper` given meanwhile.
 */
export function applyAeroRadarDig(
  tree: AeroRadarTree,
  target: string,
  startedDecidedAt: string,
  found: readonly AeroRadarFinding[],
  auto: boolean
): { tree: AeroRadarTree; kept: readonly AeroRadarFinding[] } {
  const parent = tree.findings.find((finding) => finding.id === target)
  const wanted = auto
    ? parent !== undefined && parent.decision !== 'discard' && parent.decision !== 'park'
    : parent?.decision === 'deeper'
  if (!parent || !wanted) {
    return { tree, kept: [] }
  }
  const settled = auto ? parent.decision !== 'deeper' : parent.decided_at === startedDecidedAt
  return {
    tree: {
      ...tree,
      findings: [
        ...tree.findings.map((finding) =>
          finding === parent && settled ? { ...finding, explored: true } : finding
        ),
        ...found
      ]
    },
    kept: found
  }
}

/** A finding and its ancestors, root first; a cycle in an edited file ends the walk. */
export function aeroRadarChain(tree: AeroRadarTree, id: string): AeroRadarFinding[] {
  const byId = new Map(tree.findings.map((finding) => [finding.id, finding]))
  const chain: AeroRadarFinding[] = []
  let current = byId.get(id)
  while (current && chain.length < MAX_CHAIN && !chain.includes(current)) {
    chain.push(current)
    current = byId.get(current.parent)
  }
  return chain.toReversed()
}

export const aeroRadarChildren = (tree: AeroRadarTree, id: string): AeroRadarFinding[] =>
  tree.findings.filter((finding) => finding.parent === id)
