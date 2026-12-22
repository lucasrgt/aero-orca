// One readiness triage of a card (autopilot.rs `triage`), shared by the app's Triage button and the
// kanban_card_triage tool: ask the user's own judge, compute the verdict and store it on the board.
import { join } from 'node:path'
import type { AeroDataLocation } from '../../main/aero/data-store/aero-data-location'
import { readGuardedFile } from '../../main/aero/aero-workspace-files'
import type { AeroAutonomyLevel } from '../../shared/aero/aero-autonomy-control'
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
  type AeroKanbanSplitPlan
} from '../../shared/aero/aero-kanban-refinement'
import { cleanAeroKanbanSplit } from '../../shared/aero/aero-kanban-split'
import { AeroKanbanError } from '../../shared/aero/aero-kanban-tables'
import { aeroKanbanCardTextHash } from '../../shared/aero/aero-kanban-text-hash'
import {
  aeroKanbanTriageContext,
  buildAeroKanbanTriagePrompt,
  parseAeroKanbanTriageAnswer
} from '../../shared/aero/aero-kanban-triage'
import { aeroKanbanTriageSchema } from '../../shared/aero/aero-kanban-triage-schema'
import type { AeroKanbanTriageAnswer } from '../../shared/aero/aero-kanban-verdict'
import { withAeroNyaOutputSchema } from '../../shared/aero/aero-nya-judge'
import { createAeroJudge, type AeroJudge } from './aero-judge-process'
import type { AeroKanbanStore } from './aero-kanban-store'
import { readAeroUserJudgeConfig } from './aero-nya-judge-config'
import { runAeroNyaGit } from './aero-nya-git'

/** autopilot.rs `TRIAGE_TIMEOUT`. */
const TRIAGE_TIMEOUT_SECONDS = 180
const NO_JUDGE =
  'triage needs a judge: run `nya setup --judge claude|codex|hermes`. It is read only from your own configuration, never from a repository.'

/** Cards being triaged by this process: at most one triage per card at a time (autopilot.rs `in_flight`). */
const inFlight = new Set<string>()

export type AeroKanbanTriageRequest = {
  store: AeroKanbanStore
  location: AeroDataLocation
  stem: string
  cardId: string
  /** The language of the translations (`aeroKanbanLanguage`); absent for English. */
  language?: string
  /** What the user granted this project; a card is cut only from `suggest` up, as in AeroFortress. */
  grant: AeroAutonomyLevel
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
async function resolveUserTriageJudge(schema: Record<string, unknown>): Promise<AeroJudge> {
  const config = await readAeroUserJudgeConfig()
  if (config === undefined) {
    throw new AeroKanbanError(NO_JUDGE)
  }
  return createAeroJudge(config, TRIAGE_TIMEOUT_SECONDS, schema)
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

/**
 * Stores the answer in one locked transaction, the pieces of a split and their links included, so a
 * card is never left half cut. A split that cannot be written (a blocker's board that may not be
 * rewritten, say) is recorded as a note instead of losing the triage.
 */
async function storeAnswer(
  request: AeroKanbanTriageRequest,
  answer: AeroKanbanTriageAnswer,
  textHash: string,
  maySplit: boolean
): Promise<void> {
  const { store, stem, cardId } = request
  const stamp = aeroKanbanTimestamp((request.now ?? (() => new Date()))())
  const write = (split: AeroKanbanSplitPlan, all: boolean) =>
    store.transact({ required: [stem], all }, (boards) => {
      const current = boards.get(stem)
      if (current === undefined) {
        throw new AeroKanbanError('the board disappeared while the card was being triaged')
      }
      const pieces = applyAeroKanbanTriage(current, cardId, answer, textHash, stamp, { split })
      return {
        changed: [stem, ...mirrorAeroKanbanBlockers(boards, stem, pieces)],
        result: undefined
      }
    })
  if (!maySplit || cleanAeroKanbanSplit(answer.split).length === 0) {
    await write('suggest', false)
    return
  }
  try {
    await write('split', true)
  } catch (error) {
    await write({ failed: reasonOf(error) }, false)
  }
}

/**
 * Asks the judge for the eight checks and a spec proposal, computes the verdict here, and stores the
 * readiness, the proposal and the questions through the board's locked transaction. The readiness is
 * bound to the text the judge saw, so an edit made while it thinks leaves the result stale. A failure
 * leaves the card as it was.
 */
export async function runAeroKanbanTriage(request: AeroKanbanTriageRequest): Promise<void> {
  const { store, location, stem, cardId, language } = request
  const key = `${location.repo}\0${stem}\0${cardId}`
  if (inFlight.has(key)) {
    throw new AeroKanbanError('a triage of this card is already running')
  }
  inFlight.add(key)
  try {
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
    const policy = await readPolicy(location)
    const proof = policy.valid ? policy.policy.checks : absentAeroAutopilotReading().policy.checks
    const commits = await readCommitSubjects(location.repo)
    const context = aeroKanbanTriageContext(document.tree, cardId, commits)
    const prompt = buildAeroKanbanTriagePrompt(card, proof, context, language)
    const textHash = aeroKanbanCardTextHash(card)
    const judge = await (request.judge?.() ??
      resolveUserTriageJudge(aeroKanbanTriageSchema(language)))
    const answer = await askJudge(judge, prompt, language)
    const maySplit =
      request.splitRequested === true || (request.grant !== 'off' && policy.level !== 'off')
    await storeAnswer(request, answer, textHash, maySplit)
  } finally {
    inFlight.delete(key)
  }
}
