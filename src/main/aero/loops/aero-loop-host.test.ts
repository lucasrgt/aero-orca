import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AeroChatLoop } from '../../../shared/aero/aero-chat-loop'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import {
  AGENT_JOURNAL_THREAD_SCOPE,
  type AgentJournalTurnLifecycle
} from '../../../shared/agent-session/journal/agent-session-journal-types'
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
import { aeroLoopChat, newAeroLoopOperationId } from './aero-loop-chat'
import { AeroLoopDriver } from './aero-loop-driver'
import { AeroLoopsStore } from './aero-loops-store'

let rig: QueuedMessageTestRig
let now: number
let store: AeroLoopsStore
let driver: AeroLoopDriver
let stopEngaged: boolean

async function boot(): Promise<void> {
  store = await AeroLoopsStore.open(join(rig.root, 'aero-chat-loops.json'), () => {})
  driver = new AeroLoopDriver({
    store,
    chat: aeroLoopChat(() => rig.host),
    globalStop: async () => stopEngaged,
    rotation: async () => true,
    overBudget: async () => false,
    now: () => now,
    mintOperationId: newAeroLoopOperationId
  })
}

const LOOP: AeroChatLoop = {
  id: 'loop',
  sessionId: SESSION,
  prompt: 'fix the next failing test',
  max: 5,
  turn: 0,
  createdAt: HOST_TEST_NOW,
  phase: { kind: 'waiting', why: 'idle', until: 0 },
  paused: null,
  seenTurn: null,
  stopHandledAt: 0,
  idleStreak: 0,
  errorStreak: 0
}

beforeEach(async () => {
  now = HOST_TEST_NOW
  stopEngaged = false
  rig = await createQueuedMessageTestRig({ restartable: true, now: () => now })
  await boot()
  store.add(LOOP)
})
afterEach(async () => {
  await store.saved()
  await rig.dispose()
})

/** The nth message the scripted agent was handed. */
async function handed(count: number): Promise<string> {
  await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(count))
  return rig.dispatch.mock.calls[count - 1]![0].clientMessageId
}

async function turn(
  id: string,
  reply: string | null,
  over: Partial<AgentJournalTurnLifecycle> = {}
): Promise<void> {
  const fence = rig.store.requireWritableRecord(SESSION).lease.runtimeFence
  const identity = { provider: 'codex' as const, threadId: THREAD, turnId: id }
  const turnItemId = `turn-${id}`
  await rig.settleAccepted(id, id)
  const row = {
    kind: 'turn' as const,
    turnId: turnItemId,
    startedAt: now,
    userItemId: agentJournalSubmissionKey(id)
  }
  await rig
    .journal()
    .appendItem(
      { ...identity, ordinal: 0 },
      { ...row, state: 'running' },
      { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
  if (reply === null) {
    return
  }
  const running = await (await rig.host.journalReads(SESSION)).runningTurn({ root: true })
  await rig
    .journal()
    .appendItem(
      { ...identity, ordinal: 1 },
      { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: reply }] },
      { fence, turnScope: { kind: 'turn', turnItemId: running!.item.itemId } }
    )
  await rig
    .journal()
    .appendItem(
      { ...identity, ordinal: 0 },
      { ...row, state: 'completed', outcome: 'success', completedAt: now, ...over },
      { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
}

it('loops a real chat until its last line says stop', async () => {
  await driver.tick()
  const first = await handed(1)
  await driver.tick()
  await turn(first, 'one fixed\n⟦LOOP-CONTINUE⟧')
  await driver.tick()
  const second = await handed(2)
  expect(second).not.toBe(first)
  await turn(second, 'all green\n⟦LOOP-STOP⟧')
  await driver.tick()
  expect(store.get('loop')).toMatchObject({ turn: 2, phase: { kind: 'ended', why: 'done' } })
  expect(rig.dispatch).toHaveBeenCalledTimes(2)
})

it('after a crash mid-turn, waits, then repeats that turn once', async () => {
  await driver.tick()
  await turn(await handed(1), null)
  await store.saved()
  await rig.crashRestartHostFromDisk()
  await boot()
  await driver.tick()
  expect(store.get('loop')).toMatchObject({ turn: 1, phase: { kind: 'waiting', why: 'error' } })
  expect(rig.dispatch).toHaveBeenCalledTimes(1)
  now += 60_000
  await driver.tick()
  await handed(2)
  await driver.tick()
  expect(store.get('loop')).toMatchObject({ turn: 1, phase: { kind: 'turn', retry: true } })
  expect(rig.dispatch).toHaveBeenCalledTimes(2)
})

it('a message the chat took before the app died is not sent again', async () => {
  await driver.tick()
  const first = await handed(1)
  await store.saved()
  // The crash fell between the send and saving that it was sent.
  store.update('loop', (loop) =>
    loop.phase.kind === 'turn' ? { ...loop, phase: { ...loop.phase, sent: false } } : loop
  )
  await store.saved()
  await boot()
  await driver.tick()
  await turn(first, '⟦LOOP-STOP⟧')
  await driver.tick()
  expect(store.get('loop')?.phase).toEqual({ kind: 'ended', why: 'done' })
  expect(rig.dispatch).toHaveBeenCalledTimes(1)
})

it('moves a full chat to a cleared context twice and keeps what the user asked for', async () => {
  const fullContext = {
    contextUsage: { used: { kind: 'percentage' as const, percentage: 90, capturedAt: now } }
  }
  await driver.tick()
  await turn(await handed(1), 'one fixed\n⟦LOOP-CONTINUE⟧')
  const steering = rig.send('never touch the lexer')
  await steering.result
  await turn(await handed(2), 'understood', fullContext)
  for (const count of [3, 4]) {
    await driver.tick()
    const id = await handed(count)
    const sent = JSON.stringify(rig.dispatch.mock.calls[count - 1]![0])
    expect(sent).toContain('it was cleared after turn')
    // In the user's own section, not only somewhere in the copied chat.
    expect(sent).toMatch(/still apply:(?:(?!The end of the chat)[^])*never touch the lexer/)
    expect(rig.store.getRecord(SESSION)?.providerContextBoundary).toBeDefined()
    now += 1_000
    await turn(id, `step ${count}\n⟦LOOP-CONTINUE⟧`, fullContext)
  }
})

it('repeats a message a quit took back while the agent was starting', async () => {
  await store.saved()
  await rig.dispose()
  rig = await createQueuedMessageTestRig({ restartable: true, starting: true, now: () => now })
  await boot()
  store.add(LOOP)
  await driver.tick()
  await eventually(() => expect(rig.starts).toHaveBeenCalled())
  await store.saved()
  await rig.quitRestartHostProcess()
  await boot()
  await driver.tick()
  expect(store.get('loop')).toMatchObject({
    paused: null,
    phase: { kind: 'waiting', why: 'error' }
  })
})

it('sees a Stop although the user has a message waiting in the queue', async () => {
  await driver.tick()
  const id = await handed(1)
  await turn(id, null)
  await rig.send('and then the docs', 'queue-if-active').result
  await turn(id, '', { outcome: 'cancellation' })
  await rig.stop()
  await driver.tick()
  expect(store.get('loop')?.paused).toBe('stopped')
})

it('ends its own running turn on the global Stop, by its name', async () => {
  await driver.tick()
  await turn(await handed(1), null)
  stopEngaged = true
  await driver.stopTurns()
  expect(rig.cancelTurn).toHaveBeenCalledTimes(1)
  expect(store.get('loop')).toMatchObject({ paused: 'global-stop', phase: { kind: 'waiting' } })
})

it('goes on when the user steers its turn, and pauses only when a Stop took the steer back', async () => {
  const steered = { state: 'interrupted', outcome: 'cancellation', steered: true } as const
  await driver.tick()
  const first = await handed(1)
  await turn(first, null)
  await rig.send('never touch the lexer').result
  await turn(first, '', steered)
  const steer = await handed(2)
  await turn(steer, null)
  await driver.tick()
  expect(store.get('loop')).toMatchObject({ paused: null, phase: { kind: 'turn' } })
  await turn(steer, 'Understood.')
  await driver.tick()
  const second = await handed(3)
  expect(store.get('loop')).toMatchObject({ paused: null, turn: 2 })

  await turn(second, null)
  await rig.send('and the docs').result
  await turn(second, '', steered)
  await handed(4)
  await rig.stop()
  await driver.tick()
  expect(store.get('loop')?.paused).toBe('stopped')
})

it('sees a Stop on the message the user sent after its turn ended, before that one opened', async () => {
  await driver.tick()
  await turn(await handed(1), '⟦LOOP-CONTINUE⟧')
  await rig.send('and the docs').result
  await handed(2)
  await rig.stop()
  await driver.tick()
  expect(store.get('loop')).toMatchObject({ paused: 'stopped', turn: 1 })
  expect(rig.dispatch).toHaveBeenCalledTimes(2)
})

it('sees a Stop that took a steer back although the user has sent another message since', async () => {
  await driver.tick()
  const first = await handed(1)
  await turn(first, null)
  await rig.send('never touch the lexer').result
  await turn(first, '', { state: 'interrupted', outcome: 'cancellation', steered: true })
  await handed(2)
  await rig.stop()
  await rig.send('only the docs').result
  await turn(await handed(3), null)
  await driver.tick()
  expect(store.get('loop')?.paused).toBe('stopped')
})

it('goes on when a message sent now to another agent cut its turn without a Stop', async () => {
  await driver.tick()
  const first = await handed(1)
  await turn(first, null)
  await rig.send('you take this').result
  await turn(first, '', { state: 'interrupted', outcome: 'cancellation' })
  const picked = await handed(2)
  await driver.tick()
  expect(store.get('loop')?.paused).toBeNull()
  await turn(picked, 'Taken.')
  await driver.tick()
  await handed(3)
  expect(store.get('loop')).toMatchObject({ paused: null, turn: 2 })
})

it('never cancels the user turn its queued message waits behind', async () => {
  const user = rig.send('mine')
  await user.result
  await turn(await handed(1), null)
  const operationId = newAeroLoopOperationId(now)
  store.update('loop', (loop) => ({
    ...loop,
    turn: 1,
    phase: { kind: 'turn', operationId, sent: true, retry: false }
  }))
  await aeroLoopChat(() => rig.host).send(store.get('loop')!, operationId)
  expect(await rig.drafts()).toHaveLength(1)
  stopEngaged = true
  const refused = vi.spyOn(rig.host.queued, 'queuedMessageDelete').mockResolvedValueOnce({
    ok: false,
    refusal: { code: 'agent_session_operation_invalid', message: 'busy' }
  })
  await driver.stopTurns()
  expect(refused).toHaveBeenCalledTimes(1)
  expect(store.get('loop')?.paused).toBeNull()
  await driver.tick()
  expect(await rig.drafts()).toEqual([])
  expect(store.get('loop')?.paused).toBe('global-stop')
  expect(rig.cancelTurn).not.toHaveBeenCalled()
})
