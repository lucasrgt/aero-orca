import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { readGuardedFile } from '../aero-workspace-files'
import { readString, readTables, setKnownKey } from '../../../shared/aero/aero-kanban-tables'
import { isAeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { aeroTomlToJson } from '../../../shared/aero/aero-kanban-view'
import { aeroOutcomeToTable } from '../../../shared/aero/aero-kanban-outcome'
import { aeroKanbanKeyOrder } from '../../../shared/aero/aero-kanban-schema'
import { moveAeroKanbanCard } from '../../../shared/aero/aero-kanban-card-ops'
import { prepareAeroAutopilotEvaluation } from './aero-autopilot-evaluation-context'
import { reserveAeroAutopilotStart } from './aero-autopilot-run'
import { AeroUnappliedMergeError } from './aero-autopilot-merge'
import { settleAeroEvaluationRemote } from './aero-autopilot-evaluation-remote'

/** The merge nobody approved by hand: the same path, refused as soon as the owner withdraws it. */
export type AeroAutomaticMerge = { assertAllowed: () => Promise<void> }

export async function evaluateAeroAutopilotDelivery(
  given: unknown,
  authorize: (path: string) => Promise<string>,
  dataDirectory: string,
  automatic?: AeroAutomaticMerge
) {
  const release = reserveAeroAutopilotStart()
  try {
    const context = await prepareAeroAutopilotEvaluation(given, authorize, dataDirectory)
    await withFileTransactionLock(
      join(context.root, 'recovery'),
      async () => {
        await context.assertIdle()
        await context.assertInitial()
        const { input, receipt, source } = context
        const target = join(context.directory, 'evaluation.json')
        const intent = {
          action: input.action,
          comment: input.comment,
          waiveCi: input.waiveCi,
          pr: receipt.pr,
          sha: receipt.verification.verified_sha
        }
        const previous = await readGuardedFile(context.root, target)
        if (previous.status === 'skipped') {
          throw new Error('The saved evaluation is unreadable; reconcile it before retrying')
        }
        if (previous.status === 'read') {
          const record = z
            .object({ intent: z.unknown(), state: z.string() })
            .parse(JSON.parse(previous.text))
          if (
            record.state !== 'refused' &&
            JSON.stringify(record.intent) !== JSON.stringify(intent)
          ) {
            throw new Error(
              'An earlier evaluation must be retried with the same action and comment before choosing another action'
            )
          }
        }
        let preparedMerge = context.saved?.prepared_merge
        const save = (state: string, details: Record<string, unknown> = {}) =>
          writePluginFileAtomically(
            target,
            JSON.stringify(
              {
                id: input.id,
                source,
                board: context.stem,
                card: input.card,
                intent,
                state,
                at: new Date().toISOString(),
                ...(preparedMerge ? { prepared_merge: preparedMerge } : {}),
                ...(automatic ? { automatic: true } : {}),
                ...details
              },
              null,
              2
            ),
            { mode: 0o600 }
          )
        await save('pending')
        let touched = false
        let mergeCommit: string
        let deliveryChanged = false
        try {
          const result = await settleAeroEvaluationRemote(
            automatic
              ? {
                  ...context,
                  automatic: true,
                  assertCurrent: async () => {
                    await context.assertCurrent()
                    await automatic.assertAllowed()
                  }
                }
              : context,
            () => {
              touched = true
            },
            async (sha) => {
              preparedMerge = sha
              await save('pending')
            }
          )
          mergeCommit = result.mergeCommit
          deliveryChanged = result.deliveryChanged
        } catch (error) {
          if (
            error instanceof AeroUnappliedMergeError ||
            (!touched && !context.resuming && !context.saved?.prepared_merge)
          ) {
            await save('refused', {
              reason: error instanceof Error ? error.message : String(error)
            })
          }
          throw error
        }
        await save('remote-settled', { merge_commit: mergeCommit })
        await context.assertCurrent()
        const now = new Date().toISOString()
        await context.store.transact({ required: [context.stem] }, (boards) => {
          const doc = boards.get(context.stem),
            card =
              doc && readTables(doc.tree, 'card').find((c) => readString(c, 'id') === input.card)
          if (
            !doc ||
            !card ||
            JSON.stringify(aeroTomlToJson(card)) !== context.cardText ||
            !isAeroTomlTable(card.autopilot_run)
          ) {
            throw new Error(
              'The card changed after evaluation; the private receipt preserves the remote result'
            )
          }
          const changedTask = context.taskChanged || deliveryChanged
          const outcome = {
            ...context.outcome,
            evaluation: {
              action: input.action,
              via: automatic ? 'autopilot' : 'app',
              comment: input.comment,
              at: now
            }
          }
          if (changedTask) {
            outcome.fully_proven = false
            outcome.evidence = [
              ...outcome.evidence,
              'The previous delivery was settled after the task or remote PR changed; this current task requires fresh triage and proof.'
            ]
          }
          if (input.action === 'merge') {
            outcome.merge = {
              state: 'merged',
              reason: automatic
                ? 'Merged automatically: fully proven and authorized at level merge'
                : input.waiveCi
                  ? 'Human approved local proof with CI waived'
                  : 'Human approved merge',
              pr_number: Number(context.number),
              strategy: context.policy.merge.strategy,
              merge_commit: mergeCommit,
              at: now
            }
          }
          if (input.action === 'discard') {
            outcome.status = 'discarded'
          }
          setKnownKey(card, 'outcome', aeroOutcomeToTable(outcome, now), aeroKanbanKeyOrder('card'))
          setKnownKey(
            card,
            'autopilot_run',
            {
              ...card.autopilot_run,
              state: changedTask
                ? 'changes_requested'
                : input.action === 'merge'
                  ? 'merged'
                  : input.action === 'discard'
                    ? 'discarded'
                    : 'changes_requested',
              reason: input.comment || input.action
            },
            aeroKanbanKeyOrder('card')
          )
          if (input.action === 'request_changes' || changedTask) {
            setKnownKey(
              card,
              'clarifications',
              [
                ...readTables(card, 'clarifications'),
                {
                  id: `chg${randomUUID().slice(0, 8)}`,
                  question: changedTask
                    ? 'Previous Autopilot delivery settled after the task changed'
                    : 'Changes requested after Autopilot delivery',
                  answer: changedTask
                    ? `Previous delivery: ${input.action}. ${input.comment}`
                    : input.comment,
                  asked_at: now,
                  answered_at: now,
                  via: 'app',
                  options: []
                }
              ],
              aeroKanbanKeyOrder('card')
            )
          }
          const destination = input.action === 'request_changes' || changedTask ? 'backlog' : 'done'
          if (
            readTables(doc.tree, 'column').some(
              (column) => readString(column, 'id') === destination
            )
          ) {
            moveAeroKanbanCard(doc, input.card, { column: destination }, now)
          }
          return { changed: [context.stem], result: null }
        })
        await save('done', { merge_commit: mergeCommit })
      },
      { retries: 0 }
    )
    return context.source
  } finally {
    release()
  }
}
