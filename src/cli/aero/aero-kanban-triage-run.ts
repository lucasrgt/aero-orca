// One readiness triage of a card (autopilot.rs `triage`), shared by the app's Triage button and the
// kanban_card_triage tool: ask the user's own judge, compute the verdict and store it on the board.
import { join } from 'node:path'
import type { AeroDataLocation } from '../../main/aero/data-store/aero-data-location'
import { readGuardedFile } from '../../main/aero/aero-workspace-files'
import { AeroAutonomyLevel } from '../../shared/aero/aero-autonomy-control'
import type { AeroKanbanDocument } from '../../shared/aero/aero-kanban-document'
import { hasActiveAeroAutopilotRun } from '../../shared/aero/aero-autopilot-run'
import {
  absentAeroAutopilotReading,
  parseAeroAutopilotPolicy,
  type AeroAutopilotReading
} from '../../shared/aero/aero-autopilot-policy'
import { findAeroKanbanCard } from '../../shared/aero/aero-kanban-card-ops'
import { aeroKanbanTimestamp } from '../../shared/aero/aero-kanban-identifiers'
import { mirrorAeroKanbanBlockers } from '../../shared/aero/aero-kanban-link-ops'
import {
  applyAeroKanbanTriage,
  noteAeroKanbanUnlinkedPieces,
  type AeroKanbanSplitPlan
} from '../../shared/aero/aero-kanban-refinement'
import { cleanAeroKanbanSplit } from '../../shared/aero/aero-kanban-split'
import { AeroKanbanError, readString } from '../../shared/aero/aero-kanban-tables'
import { aeroKanbanCardTextHash } from '../../shared/aero/aero-kanban-text-hash'
import {
  aeroKanbanTriageContext,
  buildAeroKanbanTriagePrompt,
  parseAeroKanbanTriageAnswer
} from '../../shared/aero/aero-kanban-triage'
import { aeroKanbanTriageSchema } from '../../shared/aero/aero-kanban-triage-schema'
import type { AeroKanbanTriageAnswer } from '../../shared/aero/aero-kanban-verdict'
import { isAeroTomlTable, type AeroTomlTable } from '../../shared/aero/aero-toml-document-writer'
import { withAeroNyaOutputSchema } from '../../shared/aero/aero-nya-judge'
import { createAeroJudge, type AeroJudge } from './aero-judge-process'
import type { AeroKanbanStore } from './aero-kanban-store'
import { withAeroKanbanTriageClaim } from './aero-knowledge-lock'
import { readAeroUserJudgeConfig } from './aero-nya-judge-config'
import { runAeroNyaGit } from './aero-nya-git'

/** autopilot.rs `TRIAGE_TIMEOUT`. */
const TRIAGE_TIMEOUT_SECONDS = 180
const NO_JUDGE =
  'triage needs a judge: run `nya setup --judge claude|codex|hermes`. It is read only from your own configuration, never from a repository.'

const MEASURED_JUDGE =
  'a triage an agent asks for needs the built-in Claude judge, so its quota can be measured; ask the user to press Triage on the card'
/** autopilot.rs `triage_waiting`: as long as the triage that is running may still take. */
const WAIT_MS = TRIAGE_TIMEOUT_SECONDS * 1000 + 5000
const LINK_RETRY_DELAYS_MS = [0, 250, 1000]

/** What a triage may spend: with `env`, only the built-in Claude judge, run in that environment. */
export type AeroKanbanTriageAdmission = {
  env?: NodeJS.ProcessEnv
  /** Counts the judge about to run, or refuses it. */
  charge?: () => Promise<void>
}

/** What the user allows now: the project's grant, and whether Stop is engaged. */
export type AeroKanbanTriageGrant = { level: AeroAutonomyLevel; stopped: boolean }

export type AeroKanbanTriageRequest = {
  store: AeroKanbanStore
  location: AeroDataLocation
  stem: string
  cardId: string
  /** The language of the translations (`aeroKanbanLanguage`); absent for English. */
  language?: string
  /**
   * What the user grants this project now; a card is cut only from `suggest` up, as in AeroFortress.
   * Read again after the judge, which can take minutes.
   */
  grant: () => Promise<AeroKanbanTriageGrant>
  /** Holds the caller's turn while the card is judged; not asked for when the verdict is current. */
  turn?: (task: () => Promise<boolean>) => Promise<boolean>
  /** Asked right before the judge; undefined (or an error) spends nothing. */
  admit?: () => Promise<AeroKanbanTriageAdmission | undefined>
  /** Wait for a triage of this card that is running, instead of refusing. */
  wait?: boolean
  /** Leave a card alone while its verdict still matches its text. */
  skipCurrent?: boolean
  /** The user asked for this card to be cut, whatever the level. */
  splitRequested?: boolean
  judge?: () => Promise<AeroJudge>
  now?: () => Date
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Whether the user configured a judge of their own; without one no triage can run. */
export async function hasAeroKanbanJudge(): Promise<boolean> {
  return (await readAeroUserJudgeConfig()) !== undefined
}

/**
 * The judge the user configured for themselves (the file NYA_CONFIG names, else nya/config.toml in
 * the user's config directory). A repository can never pick the command that reads its cards.
 */
async function resolveUserTriageJudge(
  schema: Record<string, unknown>,
  env: NodeJS.ProcessEnv | undefined
): Promise<AeroJudge> {
  const config = await readAeroUserJudgeConfig()
  if (config === undefined) {
    throw new AeroKanbanError(NO_JUDGE)
  }
  if (env !== undefined && (config.judge !== 'claude' || config.command.length > 0)) {
    throw new AeroKanbanError(MEASURED_JUDGE)
  }
  return createAeroJudge(config, TRIAGE_TIMEOUT_SECONDS, schema, { env })
}

/** The repo's policy: its proof commands are context for the judge, its level a ceiling for a split. */
async function readPolicy(location: AeroDataLocation): Promise<AeroAutopilotReading> {
  const read = await readGuardedFile(
    location.guard,
    join(location.dataDir, 'autopilot.toml')
  ).catch(() => undefined)
  if (read?.status === 'read') {
    return parseAeroAutopilotPolicy(read.text)
  }
  const absent = absentAeroAutopilotReading()
  // a policy that is there but cannot be read allows nothing
  return read?.status === 'missing' ? absent : { ...absent, level: 'off' }
}

/** The latest commit subjects, context for dependencies; a repo without history has none. */
async function readCommitSubjects(repo: string): Promise<string> {
  return runAeroNyaGit(repo, ['log', '-n', '30', '--no-merges', '--pretty=%s']).catch(() => '')
}

async function askJudge(judge: AeroJudge, prompt: string, language: string | undefined) {
  let output: string
  try {
    output = await judge(withAeroNyaOutputSchema(prompt, aeroKanbanTriageSchema(language)))
  } catch (error) {
    throw new AeroKanbanError(
      `triage got no usable answer (${reasonOf(error)}). The card was left unchanged.`
    )
  }
  try {
    return parseAeroKanbanTriageAnswer(output, language)
  } catch (error) {
    throw new AeroKanbanError(`${reasonOf(error)}. The card was left unchanged.`)
  }
}

/** A triage rewrites text the user approved for the run, which would end a run already paid for. */
function assertNoActiveRun(card: AeroTomlTable | undefined): void {
  if (card && hasActiveAeroAutopilotRun(card)) {
    throw new AeroKanbanError(
      'Autopilot is running this card: wait for the run to end, stop it, or recover it before a triage'
    )
  }
}

/**
 * Links the pieces of a cut card on their blockers' boards, for when the cut could not do it itself. A
 * failure that lasts is noted on the card; the next triage of the card links them and drops the note.
 */
async function linkPieces(
  store: AeroKanbanStore,
  stem: string,
  cardId: string,
  pieces: readonly string[]
): Promise<void> {
  if (pieces.length === 0) {
    return
  }
  let failure = ''
  for (const delay of LINK_RETRY_DELAYS_MS) {
    await new Promise((resolve) => setTimeout(resolve, delay))
    try {
      await store.transact({ required: [stem], all: true }, (boards) => ({
        changed: mirrorAeroKanbanBlockers(boards, stem, pieces),
        result: undefined
      }))
      return
    } catch (error) {
      failure = reasonOf(error)
    }
  }
  await store.transact({ required: [stem] }, (boards) => {
    const board = boards.get(stem)
    if (board === undefined) {
      throw new AeroKanbanError(`the pieces are not linked on their blockers' boards: ${failure}`)
    }
    noteAeroKanbanUnlinkedPieces(board, cardId, failure)
    return { changed: [stem], result: undefined }
  })
}

/**
 * Stores the answer in one locked transaction, the pieces of a split and their links included. A split
 * that cannot be written (a blocker's board that may not be rewritten, say) is recorded as a note
 * instead of losing the triage; one that was only half written gets its missing links afterwards.
 */
async function storeAnswer(
  request: AeroKanbanTriageRequest,
  answer: AeroKanbanTriageAnswer,
  textHash: string,
  maySplit: boolean
): Promise<void> {
  const { store, stem, cardId } = request
  const stamp = aeroKanbanTimestamp((request.now ?? (() => new Date()))())
  const write = async (split: AeroKanbanSplitPlan, all: boolean) => {
    const { result } = await store.transact({ required: [stem], all }, (boards) => {
      const current = boards.get(stem)
      if (current === undefined) {
        throw new AeroKanbanError('the board disappeared while the card was being triaged')
      }
      assertNoActiveRun(findAeroKanbanCard(current, cardId))
      const pieces = applyAeroKanbanTriage(current, cardId, answer, textHash, stamp, { split })
      return { changed: [stem, ...mirrorAeroKanbanBlockers(boards, stem, pieces)], result: pieces }
    })
    return result
  }
  if (maySplit && cleanAeroKanbanSplit(answer.split).length > 0) {
    try {
      await write('split', true)
      return
    } catch (error) {
      await linkPieces(store, stem, cardId, await write({ failed: reasonOf(error) }, false))
      return
    }
  }
  await linkPieces(store, stem, cardId, await write('suggest', false))
}

/** Whether the stored verdict still judges the card's text (`readiness.stale` is false). */
function isCurrent(card: AeroTomlTable): boolean {
  return (
    isAeroTomlTable(card.readiness) &&
    readString(card.readiness, 'text_hash') === aeroKanbanCardTextHash(card)
  )
}

/**
 * Asks the judge for the eight checks and a spec proposal, computes the verdict here, and stores the
 * readiness, the proposal and the questions through the board's locked transaction. The readiness is
 * bound to the text the judge saw, so an edit made while it thinks leaves the result stale. A failure
 * leaves the card as it was. False when `admit` declined.
 */
export async function runAeroKanbanTriage(request: AeroKanbanTriageRequest): Promise<boolean> {
  const { location, stem, cardId, wait } = request
  return withAeroKanbanTriageClaim(
    location.repo,
    { stem, id: cardId },
    () => triageClaimedCard(request),
    wait ? { timeoutMs: WAIT_MS } : {}
  )
}

async function triageClaimedCard(request: AeroKanbanTriageRequest): Promise<boolean> {
  const { store, stem, cardId } = request
  const document = await store.read(stem)
  const card = document && findAeroKanbanCard(document, cardId)
  if (document === undefined || card === undefined) {
    throw new AeroKanbanError(`card '${cardId}' not found on board '${stem}'`)
  }
  if (card.suggested === true) {
    throw new AeroKanbanError(
      'this card is a suggestion: accept or dismiss it first, it is not triaged until then'
    )
  }
  assertNoActiveRun(card)
  if (request.skipCurrent && isCurrent(card)) {
    return true
  }
  const judge = () => judgeCard(request, document, card)
  return request.turn ? request.turn(judge) : judge()
}

async function judgeCard(
  request: AeroKanbanTriageRequest,
  document: AeroKanbanDocument,
  card: AeroTomlTable
): Promise<boolean> {
  const { location, cardId, language } = request
  const admission = request.admit ? await request.admit() : {}
  if (admission === undefined) {
    return false
  }
  const readLevels = async () => {
    const policy = await readPolicy(location)
    // a level this version does not know allows nothing
    const ceiling = AeroAutonomyLevel.catch('off').parse(policy.level)
    const { level, stopped } = await request.grant()
    return { policy, stopped, levels: [level, ceiling] }
  }
  const before = await readLevels()
  const { policy } = before
  const proof = policy.valid ? policy.policy.checks : absentAeroAutopilotReading().policy.checks
  const commits = await readCommitSubjects(location.repo)
  const context = aeroKanbanTriageContext(document.tree, cardId, commits)
  const prompt = buildAeroKanbanTriagePrompt(card, proof, context, language)
  const textHash = aeroKanbanCardTextHash(card)
  const judge = await (request.judge?.() ??
    resolveUserTriageJudge(aeroKanbanTriageSchema(language), admission.env))
  await admission.charge?.()
  const answer = await askJudge(judge, prompt, language)
  const after = await readLevels()
  const rank = (level: AeroAutonomyLevel) => AeroAutonomyLevel.options.indexOf(level)
  // Stop counts by itself: where nothing was granted, it lowers no level
  const lowered =
    (after.stopped && !before.stopped) ||
    after.levels.some((level, index) => rank(level) < rank(before.levels[index]))
  const granted = !after.stopped && after.levels.every((level) => level !== 'off')
  await storeAnswer(
    request,
    answer,
    textHash,
    !lowered && (request.splitRequested === true || granted)
  )
  return true
}
