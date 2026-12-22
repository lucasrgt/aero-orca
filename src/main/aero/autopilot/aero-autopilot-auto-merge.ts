import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import { isAeroTomlTable, type AeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { readStoredAeroOutcome } from '../../../shared/aero/aero-kanban-outcome'
import {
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
import type { AeroEvaluationPullRequest } from './aero-autopilot-evaluation-github'
import { readAeroEvaluationRecord } from './aero-autopilot-evaluation-record'
import { readAeroAutopilotRunReceipt } from './aero-autopilot-run-store'

/** A merge refused this many times is left to the owner: retrying would flip the PR in and out of draft. */
const MAX_ATTEMPTS = 3

const Receipt = lazyZodSchema(() =>
  z.object({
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
  evaluate: (input: AeroAutopilotEvaluationInput, automatic: AeroAutomaticMerge) => Promise<unknown>
  /** Refuses once Stop, the switch or the merge level no longer allows this. */
  assertAllowed: (root: string) => Promise<void>
  now: () => number
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function judge(
  services: AeroAutoMergeServices,
  view: AeroDispatchView,
  receipt: z.infer<typeof Receipt>,
  fingerprint: string,
  waitedMs: number
): Promise<AeroAutoMergeVerdict> {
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
    pr = await services.readPullRequest(
      view.root,
      receipt.repository,
      receipt.pr.slice(receipt.pr.lastIndexOf('/') + 1)
    )
  } catch (error) {
    return { kind: waitedMs >= timeoutMs ? 'stop' : 'wait', reason: message(error) }
  }
  return decideAeroAutoMerge(
    {
      state: pr.state,
      sameDelivery:
        pr.url === receipt.pr &&
        pr.headRefOid === receipt.verification.verified_sha &&
        pr.headRefName === receipt.branch &&
        pr.baseRefName === receipt.base_branch,
      baseMoved: pr.baseRefOid !== receipt.base_sha,
      mergeable: pr.mergeable,
      checks: pr.statusCheckRollup ?? []
    },
    {
      requireCi: policy.merge.require_ci,
      strategy: policy.merge.strategy,
      waitedMs,
      timeoutMs
    }
  )
}

async function advance(
  services: AeroAutoMergeServices,
  view: AeroDispatchView,
  card: AeroTomlTable,
  run: string
): Promise<void> {
  const { dataDirectory } = services
  const read = Receipt.safeParse(await readAeroAutopilotRunReceipt(dataDirectory, run))
  if (!read.success) {
    return
  }
  const previous = (await readAeroDispatchLedger(dataDirectory)).merges.find(
    (merge) => merge.run === run
  )
  if (previous && previous.state !== 'waiting') {
    return
  }
  const saved = await readAeroEvaluationRecord(dataDirectory, run)
  // Any evaluation the owner began is theirs to finish.
  if (saved && saved.automatic !== true) {
    return
  }
  const id = readString(card, 'id'),
    now = services.now()
  const record: AeroDispatchMergeRecord = previous ?? {
    run,
    source: view.root,
    card: id,
    title: readString(card, 'title'),
    firstSeen: now,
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
  const fingerprint = aeroAutopilotCardFingerprint(card)
  const verdict = await judge(services, view, read.data, fingerprint, now - record.firstSeen)
  if (verdict.kind !== 'merge') {
    const state = verdict.kind === 'stop' ? 'stopped' : 'waiting'
    if (!previous || record.state !== state || record.reason !== verdict.reason) {
      await save({ state, reason: verdict.reason })
    }
    return
  }
  // Counted before the attempt, so a crash inside it cannot reset the limit.
  await save({ attempts: record.attempts + 1, reason: '' })
  try {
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
      { assertAllowed: () => services.assertAllowed(view.root) }
    )
    await save({ state: 'merged' })
  } catch (error) {
    await save({
      state: record.attempts >= MAX_ATTEMPTS ? 'stopped' : 'waiting',
      reason: message(error).slice(0, 2000)
    })
  }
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
  for (const card of document ? readTables(document.tree, 'card') : []) {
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
    try {
      await advance(services, view, card, readString(card.autopilot_run, 'id'))
    } catch (error) {
      console.error('[aero] An automatic merge could not advance', error)
    }
  }
}
