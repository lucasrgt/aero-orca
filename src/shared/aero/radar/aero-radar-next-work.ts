import type { AeroRadarSettings } from './aero-radar-settings'
import {
  aeroRadarHeat,
  aeroRadarRanking,
  aeroRadarTime,
  hottestFirst,
  type AeroRadarGoal
} from './aero-radar-heat'
import {
  aeroRadarChildren,
  type AeroRadarFinding,
  type AeroRadarRound,
  type AeroRadarTree
} from './aero-radar-tree'

/** `dig` is one the owner asked for, `auto-dig` the radar's own. Only the owner starts a `pilot`. */
export type AeroRadarWork =
  | { origin: 'dig' | 'auto-dig' | 'board' | 'pilot'; target: string }
  | { origin: 'scan' | 'news' | 'adjacent' }
  | { origin: 'wait' }

/** Weight, in heat points, of giving a thin branch another chance. */
const EXPLORATION = 8
const SPECIAL_SCAN_EVERY = 3
const BOARD_TOP = 3
const BOARD_FAILURES_PER_DAY = 2
const BOARD_STREAK_BEFORE_SCAN = 3
/** The board at its best: autonomy 5, demand 5, no friction, verdict `pilot`. */
const MAX_BOARD_BOOST = 2.52

/** Whether a round falls on the local day of `now`. */
export function isSameAeroRadarDay(iso: string, now: Date): boolean {
  return new Date(aeroRadarTime(iso)).toDateString() === now.toDateString()
}

export function aeroRadarToday(rounds: readonly AeroRadarRound[], now: Date) {
  const today = rounds.filter((round) => isSameAeroRadarDay(round.at, now))
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return {
    /** Scans and digs; the board has a limit of its own. */
    rounds: today.filter(({ kind }) => kind === 'scan' || kind === 'dig').length,
    scans: today.filter(({ kind }) => kind === 'scan').length,
    autoDigs: today.filter(({ origin }) => origin === 'auto-dig').length,
    boards: today.filter(({ kind }) => kind === 'board').length,
    /** Later days count too, so a clock set back gives no other pilot. */
    pilots: rounds.filter(({ kind, at }) => kind === 'pilot' && aeroRadarTime(at) >= dayStart)
      .length
  }
}

/** Rounds on disk plus those of this session, whose own copy wins over an edited file. */
export function mergeAeroRadarRounds(
  saved: readonly AeroRadarRound[],
  remembered: ReadonlyMap<string, AeroRadarRound>
): AeroRadarRound[] {
  return [...saved.filter(({ id }) => !remembered.has(id)), ...remembered.values()].toSorted(
    (a, b) => aeroRadarTime(a.at) - aeroRadarTime(b.at)
  )
}

/** The root each finding hangs from; a missing parent or a cycle ends the walk. */
function rootsOf(tree: AeroRadarTree): Map<string, string> {
  const byId = new Map(tree.findings.map((finding) => [finding.id, finding]))
  const roots = new Map<string, string>()
  for (const finding of tree.findings) {
    const path: string[] = []
    const seen = new Set<string>()
    let current = finding
    while (!roots.has(current.id) && !seen.has(current.id)) {
      path.push(current.id)
      seen.add(current.id)
      current = byId.get(current.parent) ?? current
    }
    const root = roots.get(current.id) ?? current.id
    for (const id of path) {
      roots.set(id, root)
    }
  }
  return roots
}

/** What the radar digs by itself: hot, sent on by the board or a project, thin branches favoured. */
export function pickAeroRadarAutoDig(
  tree: AeroRadarTree,
  settings: AeroRadarSettings
): string | null {
  const roots = rootsOf(tree)
  const explored = new Map<string, number>()
  let total = 0
  for (const finding of tree.findings) {
    if (finding.explored) {
      const root = roots.get(finding.id) ?? finding.id
      total += 1
      explored.set(root, (explored.get(root) ?? 0) + 1)
    }
  }
  const best = tree.findings
    .filter(
      (finding) =>
        !finding.explored &&
        !finding.held &&
        finding.depth < settings.max_depth &&
        (finding.decision === 'project' ||
          (finding.decision === 'pending' &&
            (finding.board?.verdict === 'dig' || finding.board?.verdict === 'pilot')))
    )
    .map((finding) => [finding, aeroRadarHeat(finding, settings).heat] as const)
    .filter(([, heat]) => heat >= settings.auto_dig_min_heat)
    .map(([finding, heat]) => {
      const dug = explored.get(roots.get(finding.id) ?? finding.id) ?? 0
      return [finding, heat + EXPLORATION * Math.sqrt(Math.log(total + 1) / (dug + 1))] as const
    })
    .toSorted(hottestFirst)[0]
  return best?.[0].id ?? null
}

/** The heat a finding could reach after the best review: the board only advises while it is pending. */
export function aeroRadarHeatCeiling(finding: AeroRadarFinding, goal: AeroRadarGoal): number {
  const { heat, board } = aeroRadarHeat(finding, goal)
  return finding.decision !== 'pending' ? heat : board > 0 ? (heat / board) * MAX_BOARD_BOOST : 0
}

/** The top three is taken first, so a reviewed idea never makes the board reach for colder ones. */
export function aeroRadarBoardCandidates(
  tree: AeroRadarTree,
  goal: AeroRadarGoal,
  minHeat: number
): AeroRadarFinding[] {
  return aeroRadarRanking(tree, goal)
    .map(([finding]) => finding)
    .filter(
      (finding) => finding.evidence_strength > 0 && finding.decision !== 'park' && !finding.held
    )
    .slice(0, BOARD_TOP)
    .filter(
      (finding) =>
        (!finding.board ||
          aeroRadarChildren(tree, finding.id).length > finding.board.children_seen) &&
        aeroRadarHeatCeiling(finding, goal) >= minHeat
    )
}

/** Every third finished scan is a special one: the news, then the neighbours of what is hot. */
function scanAfter(done: number, anyHot: boolean): AeroRadarWork {
  if (done % SPECIAL_SCAN_EVERY !== SPECIAL_SCAN_EVERY - 1) {
    return { origin: 'scan' }
  }
  if (Math.floor(done / SPECIAL_SCAN_EVERY) % 2 === 0) {
    return { origin: 'news' }
  }
  return { origin: anyHot ? 'adjacent' : 'scan' }
}

/**
 * What the next round does: the oldest dig the owner asked for, a dig the board sent on, a board
 * review, then a scan. After three reviews in a row a scan goes first, so the board cannot starve them.
 */
export function nextAeroRadarWork(
  tree: AeroRadarTree,
  settings: AeroRadarSettings,
  now: Date
): AeroRadarWork {
  const today = aeroRadarToday(tree.rounds, now)
  const roundsOpen = today.rounds < settings.rounds_per_day
  if (roundsOpen) {
    const asked = tree.findings
      .filter((finding) => finding.decision === 'deeper' && !finding.explored && !finding.held)
      .map((finding) => [finding, 0] as const)
      .toSorted(hottestFirst)[0]
    if (asked) {
      return { origin: 'dig', target: asked[0].id }
    }
  }
  if (roundsOpen && today.autoDigs < settings.auto_digs_per_day) {
    const target = pickAeroRadarAutoDig(tree, settings)
    if (target) {
      return { origin: 'auto-dig', target }
    }
  }
  const scanOpen = roundsOpen && today.scans < settings.scans_per_day
  const latest = tree.rounds.slice(-BOARD_STREAK_BEFORE_SCAN)
  const scanOwed =
    scanOpen &&
    latest.length === BOARD_STREAK_BEFORE_SCAN &&
    latest.every(({ kind }) => kind === 'board')
  if (!scanOwed && today.boards < settings.board_reviews_per_day) {
    const failures = (id: string) =>
      tree.rounds.filter(
        (round) =>
          round.kind === 'board' &&
          round.target === id &&
          round.error !== '' &&
          isSameAeroRadarDay(round.at, now)
      ).length
    const candidate = aeroRadarBoardCandidates(tree, settings, settings.auto_dig_min_heat).find(
      ({ id }) => failures(id) < BOARD_FAILURES_PER_DAY
    )
    if (candidate) {
      return { origin: 'board', target: candidate.id }
    }
  }
  if (!scanOpen) {
    return { origin: 'wait' }
  }
  return scanAfter(
    tree.rounds.filter(({ kind, error }) => kind === 'scan' && error === '').length,
    aeroRadarRanking(tree, settings).some(([{ held }, heat]) => heat > 0 && !held)
  )
}

export function aeroRadarRoundKind(
  origin: Exclude<AeroRadarWork['origin'], 'wait'>
): AeroRadarRound['kind'] {
  if (origin === 'dig' || origin === 'auto-dig') {
    return 'dig'
  }
  return origin === 'board' || origin === 'pilot' ? origin : 'scan'
}
