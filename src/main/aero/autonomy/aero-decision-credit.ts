import {
  aeroAutonomyRepoKey,
  mutateAeroAutonomyControl,
  readAeroAutonomyControl
} from './aero-autonomy-store'
import { recordAeroDecision, reopenAeroDecision } from './aero-decision-log'
import { aeroCreditSource, type AeroDecisionServices } from './aero-decision-inbox'
import {
  aeroCreditApprovalUntil,
  aeroDecisionReopen,
  currentAeroCreditRequest,
  deriveAeroPendingDecisions,
  isSameAeroCreditRequest
} from '../../../shared/aero/aero-decision-rules'
import type { z } from 'zod'
import {
  AERO_GLOBAL_DECISION_REPO,
  type AeroCreditRequest,
  type AeroDecisionEntry,
  type AeroDecisionInput
} from '../../../shared/aero/aero-decisions'

type CreditInput = Extract<z.infer<typeof AeroDecisionInput>, { kind: 'credit' }>

/** Ends the block `entry` started, inside the control lock, and only while it is still that block. */
function endAeroCreditBlock(
  services: AeroDecisionServices,
  root: string,
  block: string,
  note: string
) {
  return mutateAeroAutonomyControl(services.dataDirectory, root, {
    action: 'work-block',
    until: null,
    onlyIf: block,
    note
  })
}

/**
 * Approves or denies the account-wide credit request that is pending now. Approval is the work-block
 * mutation of the Autonomy controls, bound to the verified account and reset; it is withdrawn again
 * when its decision cannot be logged.
 */
export async function decideAeroCredit(
  services: AeroDecisionServices,
  root: string,
  input: CreditInput
): Promise<AeroDecisionEntry> {
  const now = () => services.now?.() ?? Date.now()
  return recordAeroDecision(
    services.dataDirectory,
    async (log) => {
      // Read under the log lock: a decision another window just logged has already changed the
      // controls, so a request it settled is no longer pending here.
      const snapshot = await services.readSnapshot(root)
      const credit = aeroCreditSource(snapshot)
      const current = deriveAeroPendingDecisions({
        repo: aeroAutonomyRepoKey(root),
        panel: { root, boards: [], skipped: [] },
        credit,
        control: snapshot.control,
        log,
        now: now()
      }).find((item) => item.kind === 'credit')
      if (!credit.reading.known || !current || !isSameAeroCreditRequest(input, current)) {
        throw new Error('This credit request is no longer pending; refresh the inbox')
      }
      const decision = {
        kind: 'credit' as const,
        repo: AERO_GLOBAL_DECISION_REPO,
        ref: `credit/${current.day}`,
        reset: current.reset,
        day: current.day,
        comment: input.comment
      }
      if (input.choice === 'deny') {
        return { ...decision, choice: 'deny' }
      }
      const control = await mutateAeroAutonomyControl(
        services.dataDirectory,
        root,
        {
          action: 'work-block',
          until: aeroCreditApprovalUntil(now(), credit.reading.resetsAt, input.until),
          note: input.comment || 'Approved from the decisions inbox'
        },
        credit.reading
      )
      const until = control.credit?.approvedUntil,
        block = control.credit?.approvedEntry
      if (until === null || until === undefined || block === undefined) {
        throw new Error('The approved work block was not saved')
      }
      return { ...decision, choice: 'approve', until, block }
    },
    {
      undo: async (record) => {
        if (record.block !== undefined) {
          await endAeroCreditBlock(
            services,
            root,
            record.block,
            'Withdrawn: the decision could not be logged'
          )
        }
      },
      stopRuns: services.stopRuns
    }
  )
}

const REOPEN_REFUSALS = {
  reopened: 'That decision was already reopened',
  'not-applied': 'That decision was not applied, so there is nothing to reopen',
  merged: 'A merged delivery cannot be reopened',
  'delivery-closed': 'The delivery PR was closed; triage the card again instead',
  answered: 'The answer is stored on the card; ask a new question instead',
  'suggestion-dismissed': 'You can restore it under Dismissed while its card is on the board',
  'suggestion-settled': 'The suggestion was settled on the card; edit the card to change it',
  'request-passed': 'That credit request has passed; a new one appears when credit is needed'
} as const

/**
 * Reopens a decision seen from `root`. Credit decisions are account-wide and reopen from any project;
 * the others only from their own. Reopening an approval ends its block only if it is still running.
 */
export async function reopenAeroInboxDecision(
  services: AeroDecisionServices,
  root: string,
  id: string
): Promise<AeroDecisionEntry> {
  const repo = aeroAutonomyRepoKey(root),
    now = services.now?.() ?? Date.now()
  let request: AeroCreditRequest | null = null
  try {
    request = currentAeroCreditRequest(aeroCreditSource(await services.readSnapshot(root)), now)
  } catch {
    // Without a verified reading only a block that is still running can be reopened.
  }
  return reopenAeroDecision(services.dataDirectory, id, async (entry) => {
    if (entry.kind !== 'credit' && entry.repo !== repo) {
      throw new Error('That decision belongs to another project')
    }
    const control = await readAeroAutonomyControl(services.dataDirectory)
    const rule = aeroDecisionReopen(entry, {
      request,
      approvedEntry: control.credit?.approvedEntry ?? null,
      approvedUntil: control.credit?.approvedUntil ?? null,
      now
    })
    if (!rule.allowed) {
      throw new Error(REOPEN_REFUSALS[rule.reason])
    }
    if (entry.block !== undefined) {
      await endAeroCreditBlock(services, root, entry.block, `Reopened decision ${entry.id}`)
    }
  })
}
