import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import { isAeroTomlTable, type AeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { readStoredAeroOutcome } from '../../../shared/aero/aero-kanban-outcome'
import {
  aeroCheckList,
  decideAeroAutoMerge,
  type AeroAutoMergeVerdict
} from '../../../shared/aero/aero-autopilot-auto-merge'
import type { AeroAutopilotEvaluationInput } from '../../../shared/aero/aero-autopilot-run'
import { aeroAutopilotCardFingerprint } from './aero-autopilot-approval'
import type { AeroDispatchView } from './aero-autopilot-dispatch-gather'
import {
  readAeroDispatchLedger,
  recordAeroDispatchMerge,
  type AeroDispatchMergeRecord
} from './aero-autopilot-dispatch-store'
import type { AeroAutomaticMerge } from './aero-autopilot-evaluation'
import {
  AeroGitHubUnavailableError,
  AeroMergeNotReadyError,
  aeroEvaluationChangesRequested,
  type AeroEvaluationPullRequest
} from './aero-autopilot-evaluation-github'
import { readAeroEvaluationRecord } from './aero-autopilot-evaluation-record'
import { isAeroRunReceiptOwn, readAeroAutopilotRunReceipt } from './aero-autopilot-run-store'

/** A merge refused this many times is left to the owner. */
const MAX_ATTEMPTS = 3
/** The most one look adds to the time waited; a longer gap means nobody was looking. */
const MAX_STEP_MS = 2 * 60_000

const Receipt = lazyZodSchema(() =>
  z.object({
    state: z.literal('review'),
    automatic: z.literal(true),
    level_cap: z.literal('merge'),
    repository: z.string(),
    pr: z.string(),
    branch: z.string(),
    base_sha: z.string(),
    base_branch: z.string(),
    approval: z.object({ fingerprint: z.string() }),
    verification: z.object({ verified_sha: z.string(), fully_proven: z.literal(true) })
  })
)

export type AeroAutoMergeServices = {
  dataDirectory: string
  readPullRequest: (
    root: string,
    repository: string,
    number: string
  ) => Promise<AeroEvaluationPullRequest>
  /** Takes the draft out of draft after checking that the base branch may be merged into. */
  markReady: (root: string, repository: string, number: string, base: string) => Promise<void>
  evaluate: (input: AeroAutopilotEvaluationInput, automatic: AeroAutomaticMerge) => Promise<unknown>
  /** Refuses once Stop, the switch or the merge level no longer allows this. */
  assertAllowed: (root: string) => Promise<void>
  now: () => number
}

const numberOf = (receipt: { pr: string }) => receipt.pr.slice(receipt.pr.lastIndexOf('/') + 1)
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function judge(
  services: AeroAutoMergeServices,
  view: AeroDispatchView,
  receipt: z.infer<typeof Receipt>,
  fingerprint: string,
  record: AeroDispatchMergeRecord
): Promise<AeroAutoMergeVerdict> {
  const { waitedMs } = record,
    now = services.now()
  const { policy } = view
  if (!view.merges || !policy) {
    return { kind: 'stop', reason: 'The project no longer allows automatic merges' }
  }
  if (receipt.approval.fingerprint !== fingerprint) {
    return { kind: 'stop', reason: 'The card changed after the run' }
  }
  const timeoutMs = policy.merge.ci_timeout_min * 60_000
  let pr: AeroEvaluationPullRequest
  try {
    pr = await services.readPullRequest(view.root, receipt.repository, numberOf(receipt))
  } catch (error) {
    return { kind: waitedMs >= timeoutMs ? 'stop' : 'wait', reason: message(error) }
  }
  const previousChecks = record.checks ?? null,
    wasReady = record.readyAt !== undefined || record.openSince !== undefined
  if (!pr.isDraft) {
    // Saved with the verdict, so the wait starts at the first sighting, whoever marked it ready.
    record.openSince ??= now
    record.checks = aeroCheckList(pr.statusCheckRollup ?? [])
  }
  return decideAeroAutoMerge(
    {
      state: pr.state,
      isDraft: pr.isDraft,
      sameDelivery:
        pr.url === receipt.pr &&
        pr.headRefOid === receipt.verification.verified_sha &&
        pr.headRefName === receipt.branch &&
        pr.baseRefName === receipt.base_branch,
      baseMoved: pr.baseRefOid !== receipt.base_sha,
      changesRequested: aeroEvaluationChangesRequested(pr),
      mergeable: pr.mergeable,
      mergeStateStatus: pr.mergeStateStatus,
      checks: pr.statusCheckRollup ?? []
    },
    {
      requireCi: policy.merge.require_ci,
      requiredChecks: policy.merge.required_checks,
      strategy: policy.merge.strategy,
      waitedMs,
      timeoutMs,
      wasReady,
      readyForMs: now - (record.openSince ?? now),
      previousChecks
    }
  )
}

/** Moves one delivery a step. False when it is not, or no longer, the dispatcher's to merge. */
async function advance(
  services: AeroAutoMergeServices,
  view: AeroDispatchView,
  card: AeroTomlTable,
  run: string
): Promise<boolean> {
  const { dataDirectory } = services
  const id = readString(card, 'id'),
    now = services.now()
  const ledger = await readAeroDispatchLedger(dataDirectory)
  // The receipt sits next to the run; only this process's ledger says this run was started to be merged.
  const started = ledger.starts.some(
    (start) =>
      start.run === run &&
      start.state === 'started' &&
      start.levelCap === 'merge' &&
      start.source === view.root &&
      start.board === view.board &&
      start.card === id
  )
  if (!started) {
    return false
  }
  // A delivery of an earlier app session, or an edited receipt, is the owner's to merge.
  if (!(await isAeroRunReceiptOwn(dataDirectory, run))) {
    return false
  }
  const read = Receipt.safeParse(await readAeroAutopilotRunReceipt(dataDirectory, run))
  if (!read.success) {
    return false
  }
  const receipt = read.data
  const previous = ledger.merges.find((merge) => merge.run === run)
  if (previous && previous.state !== 'waiting') {
    return false
  }
  const saved = await readAeroEvaluationRecord(dataDirectory, run)
  // Any evaluation the owner began is theirs to finish.
  if (saved && saved.automatic !== true) {
    return false
  }
  const record: AeroDispatchMergeRecord = previous
    ? {
        ...previous,
        waitedMs: previous.waitedMs + Math.min(Math.max(0, now - previous.seenAt), MAX_STEP_MS),
        seenAt: now
      }
    : {
        run,
        source: view.root,
        card: id,
        title: readString(card, 'title'),
        waitedMs: 0,
        seenAt: now,
        attempts: 0,
        state: 'waiting',
        reason: '',
        at: ''
      }
  const save = (change: Partial<AeroDispatchMergeRecord>) =>
    recordAeroDispatchMerge(
      dataDirectory,
      Object.assign(record, change, { at: new Date(services.now()).toISOString() })
    )
  const timeoutMs = (view.policy?.merge.ci_timeout_min ?? 0) * 60_000
  /** An outage or an undecided GitHub is no refusal: it only waits, inside the same time limit. */
  const fail = (error: unknown) => {
    const undecided =
      error instanceof AeroGitHubUnavailableError || error instanceof AeroMergeNotReadyError
    const attempts = undecided ? record.attempts - 1 : record.attempts
    return save({
      attempts,
      state:
        attempts >= MAX_ATTEMPTS || (undecided && record.waitedMs >= timeoutMs)
          ? 'stopped'
          : 'waiting',
      reason: message(error).slice(0, 2000)
    })
  }
  const fingerprint = aeroAutopilotCardFingerprint(card)
  const verdict = await judge(services, view, receipt, fingerprint, record)
  if (verdict.kind === 'stop' || verdict.kind === 'wait') {
    await save({ state: verdict.kind === 'stop' ? 'stopped' : 'waiting', reason: verdict.reason })
    return true
  }
  // Counted before the attempt, so a crash inside it cannot reset the limit.
  await save({ attempts: record.attempts + 1, reason: '' })
  try {
    if (verdict.kind === 'ready') {
      await services.assertAllowed(view.root)
      await services.markReady(
        view.root,
        receipt.repository,
        numberOf(receipt),
        receipt.base_branch
      )
      await save({
        attempts: record.attempts - 1,
        waitedMs: 0,
        readyAt: services.now(),
        reason: verdict.reason
      })
      return true
    }
    await services.evaluate(
      {
        path: view.root,
        board: view.board,
        card: id,
        id: run,
        fingerprint,
        action: saved && saved.state !== 'refused' ? 'resume' : 'merge',
        comment: '',
        waiveCi: false
      },
      {
        assertAllowed: async () => {
          await services.assertAllowed(view.root)
          if (!(await isAeroRunReceiptOwn(dataDirectory, run))) {
            throw new Error('The run receipt changed after the run')
          }
        }
      }
    )
    await save({ state: 'merged' })
  } catch (error) {
    await fail(error)
  }
  return true
}

/** Moves every automatic, fully proven delivery of a project one step towards its merge. The caller
 *  already saw Stop released, the switch on and no run holding the slot. */
export async function advanceAeroAutoMerges(
  services: AeroAutoMergeServices,
  view: AeroDispatchView
): Promise<void> {
  if (!view.board) {
    return
  }
  const document = await createAeroKanbanStore(view.root).read(view.board)
  if (!document) {
    return
  }
  const pursued = new Set<string>()
  for (const card of readTables(document.tree, 'card')) {
    const outcome = readStoredAeroOutcome(card)
    if (
      !isAeroTomlTable(card.autopilot_run) ||
      readString(card.autopilot_run, 'state') !== 'review' ||
      readString(card.autopilot_run, 'level_cap') !== 'merge' ||
      !outcome?.fully_proven ||
      outcome.evaluation
    ) {
      continue
    }
    const run = readString(card.autopilot_run, 'id')
    try {
      if (await advance(services, view, card, run)) {
        pursued.add(run)
      }
    } catch (error) {
      pursued.add(run)
      console.error('[aero] An automatic merge could not advance', error)
    }
  }
  // A delivery the owner settled or reopened must not hold back new starts for ever.
  for (const merge of (await readAeroDispatchLedger(services.dataDirectory)).merges) {
    if (merge.source === view.root && merge.state === 'waiting' && !pursued.has(merge.run)) {
      await recordAeroDispatchMerge(services.dataDirectory, {
        ...merge,
        state: 'stopped',
        reason: "The delivery is now the owner's to decide",
        at: new Date(services.now()).toISOString()
      })
    }
  }
}
