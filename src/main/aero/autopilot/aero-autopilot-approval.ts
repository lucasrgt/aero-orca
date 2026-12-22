import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { parseAeroAutopilotPolicy } from '../../../shared/aero/aero-autopilot-policy'
import { aeroTomlToJson } from '../../../shared/aero/aero-kanban-view'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import { aeroKanbanCardTextHash } from '../../../shared/aero/aero-kanban-text-hash'
import { isAeroTomlTable, type AeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import type { AeroAutopilotRunInput } from '../../../shared/aero/aero-autopilot-run'
import { readStoredAeroOutcome } from '../../../shared/aero/aero-kanban-outcome'
import { aeroFactsOf, type AeroFact } from '../../../shared/aero/aero-facts'

const RunInput = z.strictObject({
  path: z.string().refine(isAbsolute),
  board: z.string().min(1).max(200),
  card: z.string().min(1).max(200),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  note: z.string().max(4000),
  maxMinutes: z.number().int().min(1).max(120),
  maxBudgetUsd: z.number().finite().min(0.01).max(100)
})

export function parseAeroAutopilotRunInput(given: unknown): AeroAutopilotRunInput {
  return RunInput.parse(given)
}

const COVERED_FIELDS = [
  'id',
  'title',
  'desc',
  'priority',
  'category',
  'subtasks',
  'attachments',
  'knowledge',
  'pipeline',
  'blocked_by',
  'spec',
  'clarifications',
  'readiness',
  'effort'
]
const coveredFields = (card: AeroTomlTable) =>
  COVERED_FIELDS.map((field) => ({
    field,
    value: card[field] === undefined ? null : aeroTomlToJson(card[field])
  }))

export function aeroAutopilotCardFingerprint(card: AeroTomlTable): string {
  const text = JSON.stringify(coveredFields(card).map(({ field, value }) => [field, value]))
  return createHash('sha256').update(text).digest('hex')
}

/** What an agent may be told of a card: only what the owner could read before letting it run. */
export function aeroAutopilotApprovedCard(card: AeroTomlTable): Record<string, unknown> {
  return Object.fromEntries(
    coveredFields(card).flatMap(({ field, value }) => (value === null ? [] : [[field, value]]))
  )
}

/** Everything the fingerprint covers, except what is empty and the hashes of the text itself. */
export function aeroAutopilotCardFacts(card: AeroTomlTable): AeroFact[] {
  const textHash = aeroKanbanCardTextHash(card)
  return coveredFields(card)
    .flatMap(({ field, value }) => aeroFactsOf(value, field))
    .filter(({ value }) => value !== '' && value !== textHash)
}

export function aeroAutopilotPanelFields(card: AeroTomlTable, runningHere = false) {
  const run = card.autopilot_run
  const outcome = readStoredAeroOutcome(card)
  return {
    fingerprint: aeroAutopilotCardFingerprint(card),
    ...(isAeroTomlTable(run)
      ? {
          autopilotRun: {
            id: readString(run, 'id'),
            runningHere,
            state: readString(run, 'state'),
            note: readString(run, 'note'),
            reason: readString(run, 'reason'),
            pr: readString(run, 'pr'),
            startedAt: readString(run, 'started_at'),
            maxMinutes: typeof run.max_minutes === 'bigint' ? Number(run.max_minutes) : 0,
            maxBudgetUsd: typeof run.max_budget_usd === 'number' ? run.max_budget_usd : 0
          }
        }
      : {}),
    ...(outcome
      ? {
          outcome: {
            summary: outcome.summary,
            pr: outcome.pr,
            status: outcome.status,
            branch: outcome.branch,
            fullyProven: outcome.fully_proven,
            verifiedSha: outcome.verified_sha,
            evaluation: outcome.evaluation,
            merge: outcome.merge
              ? { state: outcome.merge.state, commit: outcome.merge.merge_commit }
              : undefined
          }
        }
      : {})
  }
}

export function assertAeroAutopilotRunnable(card: AeroTomlTable, policyText: string) {
  if (card.suggested === true) {
    throw new Error('Accept this suggested card before running Autopilot')
  }
  const reading = parseAeroAutopilotPolicy(policyText)
  if (!reading.valid || !['pr', 'merge', 'deploy'].includes(reading.level)) {
    throw new Error('Autopilot requires a valid repository policy at level pr or above')
  }
  if (
    !isAeroTomlTable(card.readiness) ||
    readString(card.readiness, 'verdict') !== 'ready' ||
    readString(card.readiness, 'text_hash') !== aeroKanbanCardTextHash(card) ||
    !['low', 'medium'].includes(readString(card.readiness, 'risk'))
  ) {
    throw new Error('Autopilot requires current ready triage with low or medium risk')
  }
  if (
    !isAeroTomlTable(card.spec) ||
    readTables(card.spec, 'acceptance').length === 0 ||
    (card.spec.edited !== true &&
      readString(card.spec, 'text_hash') !== aeroKanbanCardTextHash(card))
  ) {
    throw new Error('Autopilot requires a current acceptance specification')
  }
  if (
    readTables(card, 'clarifications').some((question) => !readString(question, 'answer').trim())
  ) {
    throw new Error('Answer the card questions before running Autopilot')
  }
  return reading.policy
}
