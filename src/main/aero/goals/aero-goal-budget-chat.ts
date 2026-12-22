import type { AgentJournalThreadGoal } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { structuredAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import {
  structuredAgentSessionMessageSendMutation,
  structuredAgentSessionSendBody
} from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { AGENT_OWNED_THREAD_GOAL_CLEAR_COMMAND } from '../../../shared/agent-session/thread-goals/agent-session-thread-goal-report'
import type { AgentSessionThreadGoalChange } from '../../../shared/agent-session/thread-goals/agent-session-thread-goal-wire'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { structuredAgentSessionConversationFence } from '../../native-chat/agent-session-wire/host/structured-agent-session-provider-child'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'

const CALLER = { callerKey: 'trusted-local:aero-goal-budget' }
const TURN_END_MS = 30_000

type Host = StructuredAgentSessionHost

function envelope(
  host: Host,
  sessionId: string,
  method: 'agentSession.cancel' | 'agentSession.threadGoal',
  fields: Record<string, unknown>,
  now = Date.now()
) {
  return {
    sessionId,
    clientOperationId: mintAgentSessionOperationId(now),
    expectedRuntimeFence: structuredAgentSessionConversationFence(host.deps.store, sessionId),
    payloadFingerprint: structuredAgentSessionPayloadFingerprint({ method, sessionId, fields })
  }
}

export async function readAeroChatGoal(
  host: Host,
  sessionId: string
): Promise<{ agent: string; goal: AgentJournalThreadGoal | null } | null> {
  const record = host.deps.store.getRecord(sessionId)
  if (!record) {
    return null
  }
  const source = await (await host.journalReads(sessionId)).threadGoalSource()
  return { agent: record.provider, goal: source.goal }
}

/** Codex counts and stops its goal itself; the budget is the goal's whole spend. */
export async function setAeroCodexGoalBudget(
  host: Host,
  sessionId: string,
  goal: AgentJournalThreadGoal,
  tokens: number | null
): Promise<boolean> {
  const change: AgentSessionThreadGoalChange = {
    kind: 'status',
    status: goal.status === 'paused' ? 'paused' : 'active',
    tokenBudget: tokens === null ? null : goal.tokensUsed + tokens
  }
  const result = await host.changeThreadGoal(CALLER, {
    envelope: envelope(host, sessionId, 'agentSession.threadGoal', { change }),
    change
  })
  return result.ok
}

/** Claude pursues its goal inside one turn: stop that turn, then clear the goal so no later
 *  message picks it up again. */
export async function clearAeroClaudeGoal(
  host: Host,
  sessionId: string,
  now: () => number = Date.now
): Promise<void> {
  const reads = await host.journalReads(sessionId)
  if (await reads.runningTurn({ root: true })) {
    const stopped = await host.cancel(CALLER, {
      envelope: envelope(host, sessionId, 'agentSession.cancel', {}, now())
    })
    if (!stopped.ok) {
      throw new Error(`The goal's turn was not stopped: ${stopped.refusal.code}`)
    }
  }
  const deadline = Date.now() + TURN_END_MS
  while ((await reads.runningTurn({ root: true })) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  const sent = await host.send(
    CALLER,
    structuredAgentSessionMessageSendMutation({
      sessionId,
      clientOperationId: mintAgentSessionOperationId(now()),
      expectedRuntimeFence: structuredAgentSessionConversationFence(host.deps.store, sessionId),
      body: structuredAgentSessionSendBody(AGENT_OWNED_THREAD_GOAL_CLEAR_COMMAND, [])
    })
  )
  if (!sent.ok) {
    throw new Error(`The goal was not cleared: ${sent.refusal.code}`)
  }
}
