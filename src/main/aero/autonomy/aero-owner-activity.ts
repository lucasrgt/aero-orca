import type { StructuredAgentSessionDeliveryLoopDeps } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-delivery-loop-deps'
import type { StructuredAgentSessionHostSession } from '../../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import type { AgentJournalSubmission } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { agentSessionAccountHomePath } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { isNativeLocalLocation } from '../../../shared/execution-host/execution-host'
import { aeroAutonomyRuntime } from './aero-autonomy-runtime'
import { currentAeroClaudeBinding, pathKey } from './aero-claude-binding'
import { aeroClaudeWeeklyReading } from '../../../shared/aero/aero-autonomy-control'
import { noteAeroOwnerActivity } from './aero-autonomy-store'

export async function recordAeroInteractiveActivity(
  record: AgentSessionRecord,
  at: number
): Promise<void> {
  if (record.provider !== 'claude' || !isNativeLocalLocation(record.location)) {
    return
  }
  if (record.launchedAccount?.fence !== record.lease.runtimeFence) {
    return
  }
  const runtime = aeroAutonomyRuntime()
  const current = await currentAeroClaudeBinding(runtime.rateLimits)
  const home = agentSessionAccountHomePath(
    record.launchedAccount?.accountHome ?? record.accountHome
  )
  if (!home || pathKey(home) !== pathKey(current.binding.configDir)) {
    return
  }
  const limits = await runtime.rateLimits.getState()
  current.assertReading(limits.claude)
  const expected =
    current.binding.route === 'account' && current.binding.accountId
      ? current.binding.accountId
      : { key: current.binding.key, system: true as const }
  const reading = aeroClaudeWeeklyReading(limits.claude, Date.now(), expected)
  if (reading.known) {
    await noteAeroOwnerActivity(runtime.dataDirectory, reading.accountId, at, {
      resetsAt: reading.resetsAt,
      weekStartsAt: reading.weekStartsAt
    })
  }
}

/** Only a direct send typed in the local window counts, stamped with when it was submitted. Queued
 *  cards do not: the host can recreate one (a bot Chat carrying its queue, input recovery) long after
 *  it was typed, so its delivery proves nothing about who started this week. Called without await
 *  from the handover; it settles its own failures and never delays a send. */
export async function recordAeroDeliveredActivity(
  deps: Pick<StructuredAgentSessionDeliveryLoopDeps, 'record' | 'logger'>,
  session: Pick<StructuredAgentSessionHostSession, 'journal'>,
  sessionId: string,
  next: AgentJournalSubmission
): Promise<void> {
  if (next.queuedMessageId !== undefined || next.origin !== 'client') {
    return
  }
  try {
    const original = await session.journal.reads.itemBody(
      agentJournalSubmissionKey(next.clientMessageId)
    )
    const record = deps.record(sessionId)
    if (
      record &&
      original?.kind === 'message' &&
      original.typedBy?.by === 'host' &&
      !original.from
    ) {
      await recordAeroInteractiveActivity(record, next.submittedAt)
    }
  } catch (error) {
    deps.logger.warn(
      'Autonomy could not record interactive activity; the new-week gate stays closed',
      {
        scope: 'aero-owner-activity',
        sessionId,
        error
      }
    )
  }
}
