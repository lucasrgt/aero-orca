import { afterEach, expect, it } from 'vitest'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import {
  AGENT_JOURNAL_THREAD_SCOPE,
  type AgentJournalStatusItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { codexThreadGoalRequests } from '../../codex/structured/threads/codex-structured-thread-goal'
import {
  HOST_TEST_NOW,
  HOST_TEST_SESSION as SESSION,
  HOST_TEST_THREAD as THREAD
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { clearAeroClaudeGoal } from './aero-goal-budget-chat'

let rig: QueuedMessageTestRig | undefined
afterEach(() => rig?.dispose())

it('stops the running turn of a spent Claude goal, then clears the goal', async () => {
  rig = await createQueuedMessageTestRig({ agent: 'claude', restartable: true })
  const current = rig
  const id = await current.workingSend()
  await current.host.mutations.settleLateDispatch({
    sessionId: SESSION,
    clientMessageId: id,
    providerIdentity: { provider: 'claude', sessionId: THREAD, uuid: 'goal-prompt' }
  })
  const turn = (state: 'running' | 'completed') =>
    current.journal().appendItem(
      { provider: 'claude', sessionId: THREAD, uuid: 'goal-turn' },
      {
        kind: 'turn',
        turnId: 'goal-turn',
        startedAt: HOST_TEST_NOW,
        userItemId: agentJournalSubmissionKey(id),
        ...(state === 'running'
          ? { state }
          : { state, outcome: 'cancellation', completedAt: HOST_TEST_NOW })
      },
      {
        fence: current.store.requireWritableRecord(SESSION).lease.runtimeFence,
        turnScope: AGENT_JOURNAL_THREAD_SCOPE
      }
    )
  const goal = (uuid: string, threadGoal: NonNullable<AgentJournalStatusItem['threadGoal']>) =>
    current.journal().appendItem(
      { provider: 'claude', sessionId: THREAD, uuid },
      { kind: 'status', text: uuid, threadGoal },
      {
        fence: current.store.requireWritableRecord(SESSION).lease.runtimeFence,
        turnScope: AGENT_JOURNAL_THREAD_SCOPE
      }
    )
  await turn('running')
  await goal('goal-set', {
    state: 'set',
    goal: {
      objective: 'all green',
      status: 'active',
      tokenBudget: null,
      tokensUsed: 0,
      timeUsedSeconds: 0,
      createdAt: HOST_TEST_NOW,
      updatedAt: HOST_TEST_NOW
    }
  })
  let read = false
  const cleared = clearAeroClaudeGoal(current.host, SESSION, 'all green', () => HOST_TEST_NOW).then(
    () => {
      read = true
    }
  )
  await eventually(() => expect(current.cancelTurn).toHaveBeenCalledTimes(1))
  expect(current.dispatch).toHaveBeenCalledTimes(1)
  await turn('completed')
  await eventually(() => expect(current.dispatch).toHaveBeenCalledTimes(2))
  // Sent is not cleared: the goal still reads as active.
  const reads = await current.host.journalReads(SESSION)
  for (let round = 0; round < 5; round += 1) {
    expect((await reads.threadGoalSource()).goal?.status).toBe('active')
  }
  expect(read).toBe(false)
  await goal('goal-cleared', { state: 'cleared' })
  await cleared
  expect(JSON.stringify(current.dispatch.mock.calls[1]![0])).toContain('/goal clear')
})

it('changes a Codex budget without a status, so a paused goal stays paused', () => {
  expect(
    codexThreadGoalRequests('t', { kind: 'status', status: 'active', tokenBudget: 90_000 }, false)
  ).toEqual([
    { method: 'thread/goal/set', params: { threadId: 't', origin: 'user', tokenBudget: 90_000 } }
  ])
})
