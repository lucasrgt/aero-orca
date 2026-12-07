import { isAbsolute, join } from 'node:path'
import { createAeroJudge, type AeroJudge } from '../../cli/aero/aero-judge-process'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import { createAeroKanbanStore } from '../../cli/aero/aero-kanban-store'
import { readAeroUserJudgeConfig } from '../../cli/aero/aero-nya-judge-config'
import { runAeroNyaGit } from '../../cli/aero/aero-nya-git'
import {
  absentAeroAutopilotReading,
  parseAeroAutopilotPolicy
} from '../../shared/aero/aero-autopilot-policy'
import { aeroKanbanTimestamp, slugifyAeroKanban } from '../../shared/aero/aero-kanban-identifiers'
import type { AeroKanbanPanelSnapshot } from '../../shared/aero/aero-kanban-panel'
import { applyAeroKanbanTriage } from '../../shared/aero/aero-kanban-refinement'
import { AeroKanbanError, readString, readTables } from '../../shared/aero/aero-kanban-tables'
import { aeroKanbanCardTextHash } from '../../shared/aero/aero-kanban-text-hash'
import {
  AERO_KANBAN_TRIAGE_SCHEMA,
  aeroKanbanTriageContext,
  buildAeroKanbanTriagePrompt,
  parseAeroKanbanTriageAnswer,
  type AeroKanbanProofCommands
} from '../../shared/aero/aero-kanban-triage'
import { withAeroNyaOutputSchema } from '../../shared/aero/aero-nya-judge'
import type { AeroTomlTable } from '../../shared/aero/aero-toml-document-writer'
import { readAeroKanbanPanel } from './aero-kanban-panel'
import { resolveAeroDataLocation } from './data-store/aero-data-location'
import { readGuardedFile } from './aero-workspace-files'

type Authorize = (path: string) => Promise<string>

/** autopilot.rs `TRIAGE_TIMEOUT`. */
const TRIAGE_TIMEOUT_SECONDS = 180
const NO_JUDGE =
  'triage needs a judge: run `nya setup --judge claude|codex|hermes`. It is read only from your own configuration, never from a repository.'

/** Cards being triaged right now: at most one triage per card at a time (autopilot.rs `in_flight`). */
const inFlight = new Set<string>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The judge the user configured for themselves (the file NYA_CONFIG names, else nya/config.toml in
 * the user's config directory). A repository can never pick the command that reads its cards.
 */
async function resolveUserTriageJudge(): Promise<AeroJudge> {
  const config = await readAeroUserJudgeConfig()
  if (config === undefined) {
    throw new AeroKanbanError(NO_JUDGE)
  }
  return createAeroJudge(config, TRIAGE_TIMEOUT_SECONDS, AERO_KANBAN_TRIAGE_SCHEMA)
}

/** The repo's proof commands, context for the judge; an absent or unusable policy has none. */
async function readProofCommands(root: string): Promise<AeroKanbanProofCommands> {
  const location = await resolveAeroDataLocation(root)
  const read = await readGuardedFile(
    location.guard,
    join(location.dataDir, 'autopilot.toml')
  ).catch(() => undefined)
  const reading =
    read?.status === 'read' ? parseAeroAutopilotPolicy(read.text) : absentAeroAutopilotReading()
  return reading.valid ? reading.policy.checks : absentAeroAutopilotReading().policy.checks
}

/** The latest commit subjects, context for dependencies; a repo without history has none. */
async function readCommitSubjects(root: string): Promise<string> {
  return runAeroNyaGit(root, ['log', '-n', '30', '--no-merges', '--pretty=%s']).catch(() => '')
}

function findCard(tree: AeroTomlTable, id: string): AeroTomlTable | undefined {
  return readTables(tree, 'card').find((card) => readString(card, 'id') === id)
}

/**
 * The Triage button (autopilot.rs `triage`): ask the user's judge for the eight checks and a spec
 * proposal, compute the verdict here, and store the readiness, the proposal and the questions on the
 * card through the board's locked transaction. The readiness is bound to the text the judge saw, so
 * an edit made while it thinks leaves the result stale. A failure leaves the card as it was.
 */
export async function triageAeroKanbanPanel(
  given: unknown,
  authorize: Authorize,
  options: { judge?: () => Promise<AeroJudge>; now?: () => Date } = {}
): Promise<AeroKanbanPanelSnapshot> {
  if (!isRecord(given) || typeof given.path !== 'string' || !isAbsolute(given.path)) {
    throw new AeroKanbanError('Kanban requires an absolute project path.')
  }
  if (typeof given.board !== 'string' || given.board.trim() === '') {
    throw new AeroKanbanError('board is required')
  }
  if (typeof given.card !== 'string' || given.card.trim() === '') {
    throw new AeroKanbanError('card is required')
  }
  const cardId = given.card
  const requested = await authorize(given.path)
  const root = await authorize(await resolveAeroKanbanRoot(requested))
  const stem = slugifyAeroKanban(given.board)
  const key = `${root}\0${stem}\0${cardId}`
  if (inFlight.has(key)) {
    throw new AeroKanbanError('a triage of this card is already running')
  }
  inFlight.add(key)
  try {
    const store = createAeroKanbanStore(root)
    const document = await store.read(stem)
    const card = document === undefined ? undefined : findCard(document.tree, cardId)
    if (document === undefined || card === undefined) {
      throw new AeroKanbanError(`card '${cardId}' not found on board '${given.board}'`)
    }
    if (card.suggested === true) {
      throw new AeroKanbanError(
        'this card is a suggestion: accept or dismiss it first, it is not triaged until then'
      )
    }
    const context = aeroKanbanTriageContext(document.tree, cardId, await readCommitSubjects(root))
    const prompt = buildAeroKanbanTriagePrompt(card, await readProofCommands(root), context)
    const textHash = aeroKanbanCardTextHash(card)
    const judge = await (options.judge ?? resolveUserTriageJudge)()
    let output: string
    try {
      output = await judge(withAeroNyaOutputSchema(prompt, AERO_KANBAN_TRIAGE_SCHEMA))
    } catch (error) {
      throw new AeroKanbanError(
        `triage got no usable answer (${reasonOf(error)}). The card was left unchanged.`
      )
    }
    let answer: ReturnType<typeof parseAeroKanbanTriageAnswer>
    try {
      answer = parseAeroKanbanTriageAnswer(output)
    } catch (error) {
      throw new AeroKanbanError(`${reasonOf(error)}. The card was left unchanged.`)
    }
    const stamp = aeroKanbanTimestamp((options.now ?? (() => new Date()))())
    await store.transact({ required: [stem] }, (boards) => {
      const current = boards.get(stem)
      if (current === undefined) {
        throw new AeroKanbanError('the board disappeared while the card was being triaged')
      }
      applyAeroKanbanTriage(current, cardId, answer, textHash, stamp)
      return { changed: [stem], result: undefined }
    })
  } finally {
    inFlight.delete(key)
  }
  return readAeroKanbanPanel(root, authorize)
}
