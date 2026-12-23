import {
  AERO_RADAR_MAX_TITLE,
  aeroRadarFindingContent,
  fieldsOf,
  numberOf,
  parseAeroRadarBoard,
  parseAeroRadarPilot
} from './aero-radar-answer'
import { AERO_RADAR_LENSES } from './aero-radar-settings'
import { radarLine, radarText } from './aero-radar-text'
import {
  AERO_RADAR_DECISIONS,
  AERO_RADAR_MAX_FINDINGS,
  AERO_RADAR_MAX_NOTE,
  AERO_RADAR_PILOT_STATUSES,
  newAeroRadarFinding,
  type AeroRadarFinding,
  type AeroRadarPilot,
  type AeroRadarTree
} from './aero-radar-tree'

const MAX_READ = 5000
const ID = /^[a-z0-9-]{1,64}$/i
const ORIGINS = ['scan', 'news', 'adjacent', 'dig', 'auto-dig']
/** A pilot's folder is one plain name, so joining it to the pilots' folder never leaves it. */
export const AERO_RADAR_PILOT_FOLDER = /^[a-z0-9][a-z0-9-]{0,79}$/
const HOW_TO_RUN = ' How to run: '
const PILOT_PATH = /[\\/]radar-pilots[\\/]([^\\/]+)[\\/]?$/

function time(value: unknown): string {
  const at = typeof value === 'string' && value.length <= 40 ? Date.parse(value) : Number.NaN
  return Number.isNaN(at) ? '' : new Date(at).toISOString()
}

function pilotOf(value: unknown): AeroRadarPilot | null {
  const fields = fieldsOf(value)
  if (typeof fields.status !== 'string') {
    return null
  }
  const status = AERO_RADAR_PILOT_STATUSES.find((known) => known === fields.status) ?? 'failed'
  // AeroFortress keeps the way to run it at the end of the summary.
  const [summary, run] = typeof fields.summary === 'string' ? fields.summary.split(HOW_TO_RUN) : []
  const name =
    typeof fields.path === 'string' ? (PILOT_PATH.exec(fields.path.slice(-300))?.[1] ?? '') : ''
  return {
    ...(parseAeroRadarPilot({ ...fields, summary, how_to_run: run }) ?? {
      summary: '',
      how_to_run: '',
      needs: []
    }),
    status,
    folder: AERO_RADAR_PILOT_FOLDER.test(name) ? name : '',
    started_at: time(fields.started_at),
    finished_at: time(fields.finished_at),
    decided_at: time(fields.decided_at),
    error: status === 'failed' ? radarLine(fields.error, 300) || 'interrupted' : ''
  }
}

function findingOf(item: Record<string, unknown>): AeroRadarFinding | null {
  const id = typeof item.id === 'string' && ID.test(item.id) ? item.id : ''
  const title = radarLine(item.title, AERO_RADAR_MAX_TITLE)
  const lens = AERO_RADAR_LENSES.find((known) => known === item.lens)
  if (!id || !title || !lens) {
    return null
  }
  const board = fieldsOf(item.board)
  const seen = Math.max(0, Math.round(numberOf(board.children_seen) ?? 0))
  // AeroFortress stores 0 for a finding that was never estimated.
  const estimated = (numberOf(item.evidence_strength) ?? 0) > 0
  const decision = AERO_RADAR_DECISIONS.find((known) => known === item.decision) ?? 'pending'
  return newAeroRadarFinding({
    ...aeroRadarFindingContent(item),
    ...(estimated ? {} : { evidence_strength: 0 }),
    id,
    title,
    lens,
    parent: typeof item.parent === 'string' ? item.parent : '',
    created_at: time(item.created_at),
    decision,
    decided_at: decision === 'pending' ? '' : time(item.decided_at),
    note: decision === 'pending' ? '' : radarText(item.note, AERO_RADAR_MAX_NOTE),
    explored: item.explored === true,
    origin: ORIGINS.find((known) => known === item.origin) ?? '',
    board: parseAeroRadarBoard(board, time(board.at), seen),
    pilot: pilotOf(item.pilot),
    held: true
  })
}

/** The depth comes from the parents: a pilot asks for depth, so what the file claims is not used. */
function rooted(findings: readonly AeroRadarFinding[]): AeroRadarFinding[] {
  const byId = new Map(findings.map((finding) => [finding.id, finding]))
  const depths = new Map<string, number>()
  for (const finding of findings) {
    const path: AeroRadarFinding[] = []
    const walked = new Set<string>()
    let current: AeroRadarFinding | undefined = finding
    while (current && !depths.has(current.id) && !walked.has(current.id)) {
      path.push(current)
      walked.add(current.id)
      current = byId.get(current.parent)
    }
    // A cycle ends at a finding without a depth yet, and its last link is cut.
    let depth = (current && depths.get(current.id)) ?? -1
    for (const step of path.toReversed()) {
      depth += 1
      depths.set(step.id, depth)
    }
  }
  return findings.map((finding) => {
    const depth = depths.get(finding.id) ?? 0
    return { ...finding, depth, parent: depth === 0 ? '' : finding.parent }
  })
}

/** AeroFortress's `tree.json`, as untrusted text: every finding is rebuilt from validated fields. */
export function parseAeroFortressRadar(raw: string): {
  findings: AeroRadarFinding[]
  invalid: number
} {
  let list: unknown
  try {
    list = raw.trim() === '' ? [] : fieldsOf(JSON.parse(raw)).findings
  } catch {
    list = null
  }
  if (!Array.isArray(list) || list.length > MAX_READ) {
    throw new Error("AeroFortress's Radar file is not valid")
  }
  const findings = new Map<string, AeroRadarFinding>()
  for (const finding of list.map(fieldsOf).map(findingOf)) {
    if (finding && !findings.has(finding.id)) {
      findings.set(finding.id, finding)
    }
  }
  return { findings: rooted([...findings.values()]), invalid: list.length - findings.size }
}

/** What an import adds: nothing twice, parents before children while there is room. */
export function planAeroRadarImport(
  tree: AeroRadarTree,
  given: readonly AeroRadarFinding[]
): { add: AeroRadarFinding[]; known: number; noRoom: number } {
  const known = new Set(tree.findings.map(({ id }) => id))
  const fresh = given.filter(({ id }) => !known.has(id))
  const room = Math.max(0, AERO_RADAR_MAX_FINDINGS - tree.findings.length)
  const chosen = new Set(fresh.toSorted((a, b) => a.depth - b.depth).slice(0, room))
  return {
    add: fresh.filter((finding) => chosen.has(finding)),
    known: given.length - fresh.length,
    noRoom: fresh.length - chosen.size
  }
}

/** The imported ones go first, since the tree is kept oldest first. */
export const importAeroRadarFindings = (
  tree: AeroRadarTree,
  given: readonly AeroRadarFinding[]
): AeroRadarTree => ({
  ...tree,
  findings: [...planAeroRadarImport(tree, given).add, ...tree.findings]
})
